import { NodeHttpServer } from '@effect/platform-node';
import { HomeCertificateOutbound, HomeListenerInbound } from '@pocket-comms/comms-application';
import * as Cause from 'effect/Cause';
import * as Context from 'effect/Context';
import { homeServerLayer } from '@pocket-comms/comms-api';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { HttpMiddleware, HttpRouter, HttpServer } from 'effect/http';
import { createServer } from 'node:https';

// The home listener (spec 070, ADR 0032): a second server, HTTPS with the instance's own
// certificate, on every address of the machine so the home Wi-Fi reaches it. It serves only the
// voice messages of pocket buddies; without a port it is off and opens nothing.

/** All addresses: the pocket buddy comes from the home network. */
export const HOME_HOST = '0.0.0.0';

/**
 * The home listener's routes on a router of their own. `HttpRouter.serve` takes the shared
 * router layer, which a memo map of the main server can hand out again: the home listener would
 * then serve every route of the app. A router layer made here is never shared.
 */
const servedAlone = Layer.unwrap(
  Effect.gen(function* () {
    const ownRouter = Layer.effect(HttpRouter.HttpRouter)(HttpRouter.make);
    const context = yield* Layer.build(homeServerLayer.pipe(Layer.provideMerge(ownRouter)));
    const router = Context.get(context, HttpRouter.HttpRouter);
    return HttpServer.serve(router.asHttpEffect(), HttpMiddleware.logger);
  }),
);

/** The home listener on `port`, or nothing without one. */
export const homeListener = (port: number | undefined) =>
  port === undefined
    ? Layer.empty
    : Layer.unwrap(
        Effect.gen(function* () {
          const { key, cert } = yield* (yield* HomeCertificateOutbound).certificate;
          yield* Effect.logInfo('The home listener listens').pipe(
            Effect.annotateLogs({ url: `https://${HOME_HOST}:${port}` }),
          );
          return servedAlone.pipe(
            Layer.provide(
              NodeHttpServer.layer(() => createServer({ key, cert }), { port, host: HOME_HOST }),
            ),
          );
        }).pipe(
          // A taken port or a failed start keeps the home listener off; the app still runs.
          Effect.map(
            Layer.catchCause((cause) =>
              Layer.effectDiscard(
                Effect.logError('The home listener stays off: it cannot listen.').pipe(
                  Effect.annotateLogs({ port, cause: Cause.pretty(cause) }),
                ),
              ),
            ),
          ),
          // Without its certificate the home listener stays off; the app still runs.
          Effect.catchTag('HomeCertificateError', ({ reason }) =>
            Effect.logError('The home listener stays off: its certificate cannot be made.').pipe(
              Effect.annotateLogs({ reason }),
              Effect.as(Layer.empty),
            ),
          ),
        ),
      );

/**
 * The main server with the home listener next to it. The home listener takes only its two
 * services from the main server's layer, so both share one brainstorm. It never gets the rest of
 * that context: the main server's memo map would hand it the main server's router, and the
 * home listener would then serve every route of the app.
 */
export const withHomeListener = <A, E, R>(main: Layer.Layer<A, E, R>, port: number | undefined) =>
  homeListener(port).pipe(
    Layer.provide(
      Layer.effectContext(
        Effect.context<HomeListenerInbound | HomeCertificateOutbound>().pipe(
          Effect.map(Context.pick(HomeListenerInbound, HomeCertificateOutbound)),
        ),
      ),
    ),
    Layer.provideMerge(main),
  );

import { HomeListenerInbound } from '@pocket-comms/comms-application';
import { BuddyAccess, BuddyToken, CommsApi, HomeApi } from '@pocket-comms/comms-contract';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Redacted from 'effect/Redacted';
import { HttpRouter, HttpServerRequest, HttpServerResponse } from 'effect/http';
import { HttpApiBuilder } from 'effect/http-api';
import { validationMiddlewareLayer } from '@pocket-comms/backend-shared/http';
import { homeBodyLimit } from './home-body-limit.js';
import { problems } from './problems.js';

// The home listener (spec 070, ADR 0032): pocket buddies deliver voice messages with a buddy
// token and get their release firmware with it (spec 071). Its own server serves only this group; the main server has it behind the owner's
// access, so a buddy token alone never gets in there.

/** How long a pocket buddy waits before it asks again after a `503`. */
export const RETRY_AFTER_SECONDS = 30;

/** Hands the bearer token on to the handler, which checks it against the buddy tokens. */
export const buddyAccessLayer = Layer.succeed(BuddyAccess, {
  buddyToken: (httpEffect, { credential }) =>
    Effect.provideService(httpEffect, BuddyToken, credential),
});

/** The request's buddy token as the use case takes it: none when the header is missing. */
const buddyToken = Effect.gen(function* () {
  const token = Redacted.value(yield* BuddyToken);
  return token === '' ? undefined : token;
});

/** Delivers one voice message with the request's buddy token. */
const deliverWith =
  (homeListener: HomeListenerInbound['Service']) =>
  ({
    params,
    payload,
  }: {
    readonly params: { readonly id: string };
    readonly payload: Uint8Array;
  }) =>
    Effect.flatMap(buddyToken, (token) => homeListener.deliver(token, params.id, payload)).pipe(
      Effect.catchTags({
        BuddyTokenRefusedError: problems.buddyTokenRefused,
        VoiceMessageTooLargeError: problems.voiceMessageTooLarge,
        InvalidInputError: problems.invalidInput,
        TryAgainLaterError: problems.tryAgainLater,
      }),
    );

const firmwareProblems = {
  BuddyTokenRefusedError: problems.buddyTokenRefused,
  FirmwareNotFoundError: problems.firmwareNotFound,
  TryAgainLaterError: problems.firmwareTryAgain,
};

/** Names the newest release firmware of a board (spec 071). */
const latestFirmwareWith =
  (homeListener: HomeListenerInbound['Service']) =>
  ({ params }: { readonly params: { readonly board: string } }) =>
    Effect.flatMap(buddyToken, (token) => homeListener.latestFirmware(token, params.board)).pipe(
      Effect.catchTags(firmwareProblems),
    );

/** Answers the bytes of one version's release firmware (spec 071). */
const firmwareWith =
  (homeListener: HomeListenerInbound['Service']) =>
  ({ params }: { readonly params: { readonly board: string; readonly version: string } }) =>
    Effect.flatMap(buddyToken, (token) =>
      homeListener.firmware(token, params.board, params.version),
    ).pipe(Effect.catchTags(firmwareProblems));

/** The `home` group in the main API. */
export const homeHandlers = HttpApiBuilder.group(
  CommsApi,
  'home',
  Effect.fn(function* (handlers) {
    const homeListener = yield* HomeListenerInbound;
    return handlers
      .handle('deliverVoiceMessage', deliverWith(homeListener))
      .handle('latestFirmware', latestFirmwareWith(homeListener))
      .handle('firmware', firmwareWith(homeListener));
  }),
);

/** A `503` answer tells the pocket buddy when to send again. */
const retryAfter = HttpRouter.middleware(
  (httpEffect) =>
    Effect.map(httpEffect, (response) =>
      response.status === 503
        ? HttpServerResponse.setHeader(response, 'retry-after', String(RETRY_AFTER_SECONDS))
        : response,
    ),
  { global: true },
);

/** Every other path of the home listener is `404`: it serves only voice messages and firmware. */
const notFound = HttpRouter.use((router) =>
  router.add(
    '*',
    '*',
    Effect.gen(function* () {
      yield* HttpServerRequest.HttpServerRequest;
      return HttpServerResponse.empty({ status: 404 });
    }),
  ),
);

/** The home listener's routes; the caller provides `HomeListenerInbound`. */
export const homeServerLayer = Layer.mergeAll(
  HttpApiBuilder.layer(HomeApi).pipe(
    Layer.provide(
      HttpApiBuilder.group(
        HomeApi,
        'home',
        Effect.fn(function* (handlers) {
          const homeListener = yield* HomeListenerInbound;
          return handlers
            .handle('deliverVoiceMessage', deliverWith(homeListener))
            .handle('latestFirmware', latestFirmwareWith(homeListener))
            .handle('firmware', firmwareWith(homeListener));
        }),
      ),
    ),
    Layer.provide(buddyAccessLayer),
    Layer.provide(validationMiddlewareLayer),
  ),
  notFound,
  retryAfter,
  homeBodyLimit,
);

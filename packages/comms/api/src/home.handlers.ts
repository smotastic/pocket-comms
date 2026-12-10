import { HomeListenerInbound } from '@pocket-comms/comms-application';
import { BuddyAccess, BuddyToken, CommsApi, HomeApi } from '@pocket-comms/comms-contract';
import { MAX_VOICE_MESSAGE_BYTES } from '@pocket-comms/comms-domain';
import * as ByteSize from 'effect/ByteSize';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Redacted from 'effect/Redacted';
import {
  HttpIncomingMessage,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from 'effect/http';
import { HttpApiBuilder } from 'effect/http-api';
import { validationMiddlewareLayer } from '@pocket-comms/backend-shared/http';
import { problems } from './problems.js';

// The home listener (spec 070, ADR 0032): pocket buddies deliver voice messages with a buddy
// token. Its own server serves only this group; the main server has it behind the owner's
// access, so a buddy token alone never gets in there.

/** How long a pocket buddy waits before it sends a voice message again after a `503`. */
export const RETRY_AFTER_SECONDS = 30;

/** Hands the bearer token on to the handler, which checks it against the buddy tokens. */
export const buddyAccessLayer = Layer.succeed(BuddyAccess, {
  buddyToken: (httpEffect, { credential }) =>
    Effect.provideService(httpEffect, BuddyToken, credential),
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
    Effect.gen(function* () {
      const token = Redacted.value(yield* BuddyToken);
      return yield* homeListener.deliver(token === '' ? undefined : token, params.id, payload);
    }).pipe(
      Effect.catchTags({
        BuddyTokenRefusedError: problems.buddyTokenRefused,
        VoiceMessageTooLargeError: problems.voiceMessageTooLarge,
        InvalidInputError: problems.invalidInput,
        TryAgainLaterError: problems.tryAgainLater,
      }),
    );

/** The `home` group in the main API. */
export const homeHandlers = HttpApiBuilder.group(
  CommsApi,
  'home',
  Effect.fn(function* (handlers) {
    return handlers.handle('deliverVoiceMessage', deliverWith(yield* HomeListenerInbound));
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

/** Room above the limit, so a slightly larger voice message gets its `413` from the rules. */
const homeBodyLimit = HttpRouter.middleware(
  (httpEffect) =>
    httpEffect.pipe(
      Effect.provideService(
        HttpIncomingMessage.MaxBodySize,
        ByteSize.bytes(MAX_VOICE_MESSAGE_BYTES + 64 * 1024),
      ),
    ),
  { global: true },
);

/** Every other path of the home listener is `404`: it serves nothing but voice messages. */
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
          return handlers.handle('deliverVoiceMessage', deliverWith(yield* HomeListenerInbound));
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

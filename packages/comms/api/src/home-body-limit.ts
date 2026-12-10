import { problemType } from '@pocket-comms/backend-shared/http';
import { MAX_VOICE_MESSAGE_BYTES } from '@pocket-comms/comms-domain';
import * as ByteSize from 'effect/ByteSize';
import * as Effect from 'effect/Effect';
import {
  HttpIncomingMessage,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from 'effect/http';

// The body limit of the home listener (spec 070), next to the handlers as `body-limit.ts` is
// for the main server.

/** The most bytes the home listener reads of a body: room above the limit for the rules' `413`. */
const MAX_HOME_BODY_BYTES = MAX_VOICE_MESSAGE_BYTES + 64 * 1024;

const problemResponse = (status: number, slug: string, title: string, detail: string) =>
  HttpServerResponse.jsonUnsafe(
    { type: problemType(slug), title, status, detail },
    { status, contentType: 'application/problem+json' },
  );

/**
 * A body must say its length, and a length far over the limit is refused before a byte is read:
 * a body the server stopped reading would leave the pocket buddy waiting for an answer.
 */
export const homeBodyLimit = HttpRouter.middleware(
  (httpEffect) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      if (request.method !== 'PUT') return yield* httpEffect;
      const length = request.headers['content-length'];
      if (length === undefined || !/^\d+$/u.test(length)) {
        return problemResponse(
          411,
          'voice-message-length-required',
          'The voice message has no length',
          'Send the voice message with a Content-Length header.',
        );
      }
      if (Number(length) > MAX_HOME_BODY_BYTES) {
        return problemResponse(
          413,
          'voice-message-too-large',
          'The voice message is too large',
          `A voice message may have at most ${MAX_VOICE_MESSAGE_BYTES} bytes; do not send it again.`,
        );
      }
      return yield* httpEffect.pipe(
        Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(MAX_HOME_BODY_BYTES)),
      );
    }),
  { global: true },
);

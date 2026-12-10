import { afterEach, describe, expect, it } from '@effect/vitest';
import {
  BuddyTokenRefusedError,
  HomeListenerInbound,
  TryAgainLaterError,
  VoiceMessageTooLargeError,
} from '@pocket-comms/comms-application';
import { MAX_VOICE_MESSAGE_BYTES } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { HttpRouter, HttpServer } from 'effect/http';
import { homeServerLayer, RETRY_AFTER_SECONDS } from './home.handlers.js';

const ID = '0b6e2f4a-9c1d-4e8b-a7f3-2d5c6b1a9e00';
const WAV = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]);

let dispose: (() => Promise<void>) | undefined;
afterEach(async () => {
  await dispose?.();
  dispose = undefined;
});

/** The home listener on a mock of its use case; it remembers what it got. */
const serve = (deliver: HomeListenerInbound['Service']['deliver']) => {
  const app = HttpRouter.toWebHandler(
    homeServerLayer.pipe(
      Layer.provide(Layer.mock(HomeListenerInbound, { deliver })),
      Layer.provide(HttpServer.layerServices),
    ),
    { disableLogger: true },
  );
  dispose = app.dispose;
  return (path: string, init: RequestInit = {}) =>
    app.handler(new Request(`https://mini.fritz.box:4431${path}`, init));
};

const put = (
  body: Uint8Array<ArrayBuffer>,
  token: string | undefined = 'good-token',
): RequestInit => ({
  method: 'PUT',
  headers: {
    'content-type': 'audio/wav',
    // A web Request leaves the length out; a pocket buddy over HTTP always sends it.
    'content-length': String(body.byteLength),
    ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
  },
  body,
});

describe('the home listener (spec 070)', () => {
  it('delivers a voice message with its buddy token', async () => {
    const got: Array<[string | undefined, string, number]> = [];
    const call = serve((token, id, bytes) =>
      Effect.sync(() => {
        got.push([token, id, bytes.length]);
        return { delivered: true as const };
      }),
    );
    const response = await call(`/home/v1/voice-messages/${ID}`, put(WAV));
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ delivered: true });
    expect(got).toEqual([['good-token', ID, WAV.length]]);
  });

  it('answers 401 for a refused token', async () => {
    const got: Array<string | undefined> = [];
    const call = serve((token) =>
      Effect.sync(() => got.push(token)).pipe(
        Effect.andThen(Effect.fail(new BuddyTokenRefusedError())),
      ),
    );
    const response = await call(`/home/v1/voice-messages/${ID}`, put(WAV, undefined));
    expect(response.status).toBe(401);
    expect(response.headers.get('content-type')).toContain('application/problem+json');
  });

  it('answers 413 for a voice message over the limit', async () => {
    const call = serve(() => Effect.fail(new VoiceMessageTooLargeError({ maxBytes: 1 })));
    const response = await call(
      `/home/v1/voice-messages/${ID}`,
      put(new Uint8Array(MAX_VOICE_MESSAGE_BYTES + 1)),
    );
    expect(response.status).toBe(413);
  });

  it('answers 503 with Retry-After when it cannot deliver now', async () => {
    const call = serve(() => Effect.fail(new TryAgainLaterError({ reason: 'busy' })));
    const response = await call(`/home/v1/voice-messages/${ID}`, put(WAV));
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe(String(RETRY_AFTER_SECONDS));
  });

  it.each(['/', '/api/v1/agents', '/api/v1/settings', '/docs', '/login', '/home/v1/other'])(
    'serves nothing else: %s is 404',
    async (path) => {
      const call = serve(() => Effect.die('not called'));
      const response = await call(path, {
        headers: { authorization: 'Bearer good-token' },
      });
      expect(response.status).toBe(404);
    },
  );
});

import { afterEach, describe, expect, it } from '@effect/vitest';
import {
  BuddyTokenRefusedError,
  FirmwareNotFoundError,
  HomeListenerInbound,
  TryAgainLaterError,
  VoiceMessageTooLargeError,
} from '@pocket-comms/comms-application';
import { InvalidInputError, MAX_VOICE_MESSAGE_BYTES } from '@pocket-comms/comms-domain';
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
const serveWith = (inbound: Partial<HomeListenerInbound['Service']>) => {
  const app = HttpRouter.toWebHandler(
    homeServerLayer.pipe(
      Layer.provide(Layer.mock(HomeListenerInbound, inbound)),
      Layer.provide(HttpServer.layerServices),
    ),
    { disableLogger: true },
  );
  dispose = app.dispose;
  return (path: string, init: RequestInit = {}) =>
    app.handler(new Request(`https://mini.fritz.box:4431${path}`, init));
};

const serve = (deliver: HomeListenerInbound['Service']['deliver']) => serveWith({ deliver });

const GOOD: RequestInit = { headers: { authorization: 'Bearer good-token' } };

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

  it('answers 422 without Retry-After for a voice message that is not a usable WAV', async () => {
    const issues = [{ field: 'file', message: 'The WAV holds no sound.' }];
    const call = serve(() => Effect.fail(new InvalidInputError({ issues })));
    const response = await call(`/home/v1/voice-messages/${ID}`, put(WAV));
    expect(response.status).toBe(422);
    expect(response.headers.get('content-type')).toContain('application/problem+json');
    expect(response.headers.get('retry-after')).toBeNull();
    expect(await response.json()).toMatchObject({ errors: issues });
  });

  it('hands an empty body to the use case, which refuses it', async () => {
    const got: Array<number> = [];
    const call = serve((_token, _id, bytes) =>
      Effect.sync(() => got.push(bytes.length)).pipe(
        Effect.andThen(Effect.fail(new InvalidInputError({ issues: [] }))),
      ),
    );
    const response = await call(`/home/v1/voice-messages/${ID}`, put(new Uint8Array()));
    expect(response.status).toBe(422);
    expect(got).toEqual([0]);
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

describe('release firmware on the home listener (spec 071)', () => {
  const LATEST = { version: '0.1.3', size: 1_434_144, sha256: 'ab'.repeat(32) };
  const FIRMWARE = Uint8Array.from([0xe9, 0x06, 0x02, 0x4f, 0x00, 0xff]);

  it('names the newest release firmware as JSON', async () => {
    const got: Array<ReadonlyArray<string | undefined>> = [];
    const call = serveWith({
      latestFirmware: (token, board) =>
        Effect.sync(() => {
          got.push([token, board]);
          return LATEST;
        }),
      firmware: () => Effect.die('latest is not a version'),
    });
    const response = await call('/home/v1/firmware/m5-stopwatch/latest', GOOD);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(await response.json()).toEqual(LATEST);
    expect(got).toEqual([['good-token', 'm5-stopwatch']]);
  });

  it('answers the bytes of a version as application/octet-stream', async () => {
    const got: Array<ReadonlyArray<string | undefined>> = [];
    const call = serveWith({
      firmware: (token, board, version) =>
        Effect.sync(() => {
          got.push([token, board, version]);
          return FIRMWARE;
        }),
    });
    const response = await call('/home/v1/firmware/m5-stopwatch/0.1.3', GOOD);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/octet-stream');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(FIRMWARE);
    expect(got).toEqual([['good-token', 'm5-stopwatch', '0.1.3']]);
  });

  it('hands a request without a token to the use case, which answers 401', async () => {
    const got: Array<string | undefined> = [];
    const refuse = (token: string | undefined) =>
      Effect.sync(() => got.push(token)).pipe(
        Effect.andThen(Effect.fail(new BuddyTokenRefusedError())),
      );
    const call = serveWith({ latestFirmware: refuse, firmware: refuse });
    for (const path of ['latest', '0.1.3']) {
      const response = await call(`/home/v1/firmware/m5-stopwatch/${path}`, {});
      expect(response.status).toBe(401);
      expect(response.headers.get('content-type')).toContain('application/problem+json');
    }
    expect(got).toEqual([undefined, undefined]);
  });

  it('answers 404 when there is no such release firmware', async () => {
    const none = (_token: string | undefined, board: string, version?: string) =>
      Effect.fail(new FirmwareNotFoundError({ board, version }));
    const call = serveWith({ latestFirmware: none, firmware: none });
    for (const path of ['m5-stopwatch/latest', 'm5-stopwatch/9.9.9', 'other-board/latest']) {
      const response = await call(`/home/v1/firmware/${path}`, GOOD);
      expect(response.status).toBe(404);
      expect(response.headers.get('content-type')).toContain('application/problem+json');
    }
  });

  it('answers 404, not 422, for a version of another shape', async () => {
    const seen: Array<string> = [];
    const call = serveWith({
      firmware: (_token, board, version) =>
        Effect.sync(() => seen.push(version)).pipe(
          Effect.andThen(Effect.fail(new FirmwareNotFoundError({ board, version }))),
        ),
    });
    // The router itself finds no route for a very long name.
    for (const version of ['0.1', 'v0.1.2', 'x'.repeat(300)]) {
      const response = await call(`/home/v1/firmware/m5-stopwatch/${version}`, GOOD);
      expect(response.status).toBe(404);
    }
    expect(seen).toEqual(['0.1', 'v0.1.2']);
  });

  it('answers 503 with Retry-After when Gitea does not answer', async () => {
    const later = () => Effect.fail(new TryAgainLaterError({ reason: 'Gitea is down.' }));
    const call = serveWith({ latestFirmware: later, firmware: later });
    for (const path of ['latest', '0.1.3']) {
      const response = await call(`/home/v1/firmware/m5-stopwatch/${path}`, GOOD);
      expect(response.status).toBe(503);
      expect(response.headers.get('retry-after')).toBe(String(RETRY_AFTER_SECONDS));
      // The reason names the forge's address and login; it stays in the server's log.
      expect(await response.json()).toMatchObject({
        title: 'The release firmware cannot be read now',
        detail: 'Ask again later.',
      });
    }
  });

  it.each(['/home/v1/firmware', '/home/v1/firmware/m5-stopwatch', '/home/v1/firmware/a/b/c'])(
    'serves no other firmware path: %s is 404',
    async (path) => {
      const call = serveWith({});
      expect((await call(path, GOOD)).status).toBe(404);
    },
  );

  it('takes no firmware: a POST or DELETE is not served', async () => {
    const call = serveWith({});
    for (const method of ['POST', 'DELETE']) {
      const response = await call('/home/v1/firmware/m5-stopwatch/0.1.3', {
        ...GOOD,
        method,
      });
      expect(response.status).toBe(404);
    }
  });
});

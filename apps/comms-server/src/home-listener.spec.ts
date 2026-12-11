import { afterEach, describe, expect, it } from '@effect/vitest';
import {
  BuddyTokenRefusedError,
  FirmwareNotFoundError,
  HomeListenerInbound,
} from '@pocket-comms/comms-application';
import { MAX_VOICE_MESSAGE_BYTES } from '@pocket-comms/comms-domain';
import { HomeCertificate } from '@pocket-comms/comms-infrastructure';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as Layer from 'effect/Layer';
import * as Scope from 'effect/Scope';
import { request } from 'node:https';
import { createServer, type Server } from 'node:net';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, X509Certificate } from 'node:crypto';
import type { TLSSocket } from 'node:tls';
import { NodeHttpServer } from '@effect/platform-node';
import { HomeCertificateOutbound } from '@pocket-comms/comms-application';
import { HttpRouter, HttpServerResponse } from 'effect/http';
import { createServer as createHttpServer } from 'node:http';
import { homeListener, withHomeListener } from './home-listener.js';

const ID = '0b6e2f4a-9c1d-4e8b-a7f3-2d5c6b1a9e00';

/** A stand-in for a release firmware: 1.4 MB, as large as a real one, so it spans many TLS records. */
const FIRMWARE = new Uint8Array(1_434_144).map((_, index) => (index * 31 + 7) % 256);

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

const freePort = () =>
  new Promise<number>((resolve) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() => resolve(typeof address === 'object' && address ? address.port : 0));
    });
  });

/** Starts the home listener on `port` with a certificate in a new settings folder. */
const start = async (port: number | undefined) => {
  const folder = join(mkdtempSync(join(tmpdir(), 'comms-home-')), 'settings');
  const delivered: Array<string> = [];
  const layer = homeListener(port).pipe(
    Layer.provide(HomeCertificate.layerFile({ folder })),
    Layer.provide(
      Layer.mock(HomeListenerInbound, {
        deliver: (token, id) =>
          token === 'good-token'
            ? Effect.sync(() => {
                delivered.push(id);
                return { delivered: true as const };
              })
            : Effect.die('unexpected token'),
        latestFirmware: (token) =>
          token === 'good-token'
            ? Effect.succeed({
                version: '0.1.3',
                size: FIRMWARE.length,
                sha256: createHash('sha256').update(FIRMWARE).digest('hex'),
              })
            : Effect.fail(new BuddyTokenRefusedError()),
        firmware: (token, board, version) =>
          token !== 'good-token'
            ? Effect.fail(new BuddyTokenRefusedError())
            : version === '0.1.3'
              ? Effect.succeed(FIRMWARE)
              : Effect.fail(new FirmwareNotFoundError({ board, version })),
      }),
    ),
  );
  const scope = Effect.runSync(Scope.make());
  await Effect.runPromise(Layer.buildWithScope(layer, scope));
  close = () => Effect.runPromise(Scope.close(scope, Exit.void));
  return { folder, delivered };
};

/** A client that trusts only the certificate with `fingerprint`, as the pocket buddy does. */
const deliver = (port: number, fingerprint: string) =>
  new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        method: 'PUT',
        path: `/home/v1/voice-messages/${ID}`,
        headers: { authorization: 'Bearer good-token', 'content-type': 'audio/wav' },
        // Self-signed: trusted by its pinned fingerprint alone, checked below.
        rejectUnauthorized: false,
      },
      (response) => {
        let body = '';
        response.on('data', (chunk: Buffer) => (body += chunk.toString()));
        response.on('end', () => resolve({ status: response.statusCode ?? 0, body }));
      },
    );
    req.on('socket', (socket: TLSSocket) =>
      socket.on('secureConnect', () => {
        if (socket.getPeerCertificate().fingerprint256 !== fingerprint) {
          req.destroy(new Error('not the pinned certificate'));
        }
      }),
    );
    req.on('error', reject);
    req.end(Buffer.from('RIFF\0\0\0\0WAVE'));
  });

/** A GET over HTTPS that trusts any certificate; for paths that must not exist. */
const get = (port: number, path: string) =>
  new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port, method: 'GET', path, rejectUnauthorized: false },
      (response) => {
        let body = '';
        response.on('data', (chunk: Buffer) => (body += chunk.toString()));
        response.on('end', () => resolve({ status: response.statusCode ?? 0, body }));
      },
    );
    req.on('error', reject);
    req.end();
  });

/**
 * A GET as the pocket buddy sends it for firmware: a buddy token, `Connection: close`, and the
 * raw bytes and headers of the answer.
 */
const download = (port: number, path: string, token: string | null = 'good-token') =>
  new Promise<{
    status: number;
    headers: Record<string, string | ReadonlyArray<string> | undefined>;
    body: Buffer;
  }>((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        method: 'GET',
        path,
        headers: {
          connection: 'close',
          ...(token === null ? {} : { authorization: `Bearer ${token}` }),
        },
        rejectUnauthorized: false,
      },
      (response) => {
        const chunks: Array<Buffer> = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () =>
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: Buffer.concat(chunks),
          }),
        );
      },
    );
    req.on('error', reject);
    req.end();
  });

/** A PUT of `body` with the good token over HTTPS that trusts any certificate. */
const put = (port: number, body: Buffer, chunked = false) =>
  new Promise<{ status: number }>((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        method: 'PUT',
        path: `/home/v1/voice-messages/${ID}`,
        headers: {
          authorization: 'Bearer good-token',
          'content-type': 'audio/wav',
          ...(chunked ? { 'transfer-encoding': 'chunked' } : {}),
        },
        rejectUnauthorized: false,
      },
      (response) => {
        response.resume();
        response.on('end', () => resolve({ status: response.statusCode ?? 0 }));
      },
    );
    // The server may answer and close before it reads the whole body.
    req.on('error', (error: NodeJS.ErrnoException) =>
      error.code === 'EPIPE' || error.code === 'ECONNRESET' ? undefined : reject(error),
    );
    req.end(body);
  });

describe('the home listener server (spec 070)', () => {
  it('answers 413 to a voice message far over the limit, so the pocket buddy does not retry', async () => {
    const port = await freePort();
    const { delivered } = await start(port);
    const response = await put(port, Buffer.alloc(MAX_VOICE_MESSAGE_BYTES + 256 * 1024));
    expect(response.status).toBe(413);
    expect(delivered).toEqual([]);
  });

  it('answers 411 to a voice message without its length', async () => {
    const port = await freePort();
    const { delivered } = await start(port);
    expect((await put(port, Buffer.from('RIFF'), true)).status).toBe(411);
    expect(delivered).toEqual([]);
  });

  it('keeps the app running when its port is taken', async () => {
    const port = await freePort();
    const taken: Server = await new Promise((resolve) => {
      const server = createServer().listen(port, '0.0.0.0', () => resolve(server));
    });
    try {
      await expect(start(port)).resolves.toBeDefined();
    } finally {
      await new Promise((resolve) => taken.close(resolve));
    }
  });

  it('opens no port without a home listener port', async () => {
    const port = await freePort();
    await start(undefined);
    await expect(deliver(port, 'x')).rejects.toThrow(/ECONNREFUSED/u);
  });

  it('delivers over HTTPS to a client that pins its certificate', async () => {
    const port = await freePort();
    const { folder, delivered } = await start(port);
    const fingerprint = new X509Certificate(readFileSync(join(folder, 'home-listener.crt')))
      .fingerprint256;
    const response = await deliver(port, fingerprint);
    expect(response.status).toBe(201);
    expect(JSON.parse(response.body)).toEqual({ delivered: true });
    expect(delivered).toEqual([ID]);
  });

  it('is refused by a client that pins another certificate', async () => {
    const port = await freePort();
    await start(port);
    await expect(deliver(port, 'AB:CD')).rejects.toThrow(/pinned/u);
  });

  it('serves nothing of the main server it runs next to', async () => {
    const [mainPort, port] = [await freePort(), await freePort()];
    const folder = join(mkdtempSync(join(tmpdir(), 'comms-home-')), 'settings');
    // A stand-in for the main server, providing the use cases the home listener needs.
    const main = HttpRouter.serve(
      HttpRouter.add('GET', '/api/v1/settings', Effect.succeed(HttpServerResponse.text('secret'))),
      { disableLogger: true },
    ).pipe(
      Layer.provide(NodeHttpServer.layer(createHttpServer, { port: mainPort, host: '127.0.0.1' })),
      Layer.provideMerge(
        Layer.mergeAll(
          HomeCertificate.layerFile({ folder }),
          Layer.mock(HomeListenerInbound, {
            deliver: () => Effect.succeed({ delivered: true as const }),
          }),
        ),
      ),
    );
    const scope = Effect.runSync(Scope.make());
    await Effect.runPromise(Layer.buildWithScope(withHomeListener(main, port), scope));
    close = () => Effect.runPromise(Scope.close(scope, Exit.void));
    const fingerprint = await Effect.runPromise(
      HomeCertificateOutbound.use((outbound) => outbound.certificate).pipe(
        Effect.provide(HomeCertificate.layerFile({ folder })),
        Effect.map((certificate) => certificate.fingerprint),
      ),
    );

    const onMain = await fetch(`http://127.0.0.1:${mainPort}/api/v1/settings`);
    expect(await onMain.text()).toBe('secret');
    const onHome = await get(port, '/api/v1/settings');
    expect(onHome.status).toBe(404);
    expect((await deliver(port, fingerprint)).status).toBe(201);
  });
});

describe('release firmware on the home listener server (spec 071)', () => {
  it('names the newest release firmware as JSON with its length', async () => {
    const port = await freePort();
    await start(port);
    const response = await download(port, '/home/v1/firmware/m5-stopwatch/latest');
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('application/json');
    expect(response.headers['content-length']).toBe(String(response.body.length));
    expect(response.headers['transfer-encoding']).toBeUndefined();
    expect(JSON.parse(response.body.toString())).toEqual({
      version: '0.1.3',
      size: FIRMWARE.length,
      sha256: createHash('sha256').update(FIRMWARE).digest('hex'),
    });
  });

  it('sends the bytes of a version with their exact length and no chunks', async () => {
    const port = await freePort();
    await start(port);
    const response = await download(port, '/home/v1/firmware/m5-stopwatch/0.1.3');
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('application/octet-stream');
    expect(response.headers['content-length']).toBe(String(FIRMWARE.length));
    expect(response.headers['transfer-encoding']).toBeUndefined();
    expect(response.body.equals(Buffer.from(FIRMWARE))).toBe(true);
  });

  it('answers 401 without a valid buddy token and 404 for an unknown version', async () => {
    const port = await freePort();
    await start(port);
    for (const token of [null, 'bad-token']) {
      expect((await download(port, '/home/v1/firmware/m5-stopwatch/latest', token)).status).toBe(
        401,
      );
      expect((await download(port, '/home/v1/firmware/m5-stopwatch/0.1.3', token)).status).toBe(
        401,
      );
    }
    expect((await download(port, '/home/v1/firmware/m5-stopwatch/9.9.9')).status).toBe(404);
  });
});

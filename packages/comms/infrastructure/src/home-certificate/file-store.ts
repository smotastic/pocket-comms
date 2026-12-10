import { HomeCertificateError, HomeCertificateOutbound } from '@pocket-comms/comms-application';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Semaphore from 'effect/Semaphore';
import { execFile } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { access, chmod, mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';

// The home listener's self-signed certificate (spec 070, ADR 0032), kept in the settings folder.
// `openssl` makes it, as on every macOS and Linux machine, so no certificate library is needed;
// the pocket buddy pins it by its fingerprint, so its name and lifetime only need to be long.

const KEY_FILE = 'home-listener.key';
const CERT_FILE = 'home-listener.crt';

export interface FileStoreOptions {
  /** The settings folder. */
  readonly folder: string;
}

const failed = (reason: string) => new HomeCertificateError({ reason });

const openssl = (args: ReadonlyArray<string>) =>
  Effect.callback<void, HomeCertificateError>((resume) => {
    const child = execFile('openssl', [...args], { timeout: 30_000 }, (error, _stdout, stderr) => {
      resume(
        error === null
          ? Effect.void
          : Effect.fail(failed(`openssl failed: ${(stderr || error.message).trim()}`)),
      );
    });
    return Effect.sync(() => void child.kill());
  });

const read = (folder: string) =>
  Effect.tryPromise({
    try: async () => {
      const [key, cert] = await Promise.all([
        readFile(join(folder, KEY_FILE), 'utf-8'),
        readFile(join(folder, CERT_FILE), 'utf-8'),
      ]);
      return { key, cert, fingerprint: new X509Certificate(cert).fingerprint256 };
    },
    catch: (error) => failed(`The certificate does not read: ${String(error)}`),
  });

/** Both files are there; a key or certificate alone is made again with its pair. */
const exists = (folder: string) =>
  Effect.promise(() =>
    Promise.all([access(join(folder, KEY_FILE)), access(join(folder, CERT_FILE))]).then(
      () => true,
      () => false,
    ),
  );

/** Makes the key and certificate in a new folder first, then moves both in place. */
const make = (folder: string) =>
  Effect.gen(function* () {
    const work = yield* Effect.tryPromise({
      try: async () => {
        await mkdir(folder, { recursive: true, mode: 0o700 });
        return mkdtemp(join(folder, '.home-cert-'));
      },
      catch: (error) => failed(`The settings folder cannot be written: ${String(error)}`),
    });
    const name = hostname().replace(/[^A-Za-z0-9.-]/gu, '') || 'pocket-comms';
    yield* openssl([
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:prime256v1',
      '-nodes',
      '-days',
      '3650',
      '-subj',
      `/CN=${name}`,
      '-keyout',
      join(work, KEY_FILE),
      '-out',
      join(work, CERT_FILE),
    ]);
    yield* Effect.tryPromise({
      try: async () => {
        await chmod(join(work, KEY_FILE), 0o600);
        await rename(join(work, KEY_FILE), join(folder, KEY_FILE));
        await rename(join(work, CERT_FILE), join(folder, CERT_FILE));
      },
      catch: (error) => failed(`The certificate cannot be kept: ${String(error)}`),
    }).pipe(Effect.ensuring(Effect.promise(() => rm(work, { recursive: true, force: true }))));
  });

export const layerFile = (options: FileStoreOptions) =>
  Layer.effect(
    HomeCertificateOutbound,
    Effect.gen(function* () {
      const lock = yield* Semaphore.make(1);
      const certificate = lock.withPermits(1)(
        Effect.gen(function* () {
          if (!(yield* exists(options.folder))) yield* make(options.folder);
          return yield* read(options.folder);
        }),
      );
      return { certificate };
    }),
  );

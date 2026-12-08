import { describe, expect, it } from '@effect/vitest';
import { ImagesOutbound } from '@pocket-comms/comms-application';
import { isImageId } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CliRunner } from '../forge/cli.js';
import { layerFolder } from './folder-store.js';
import { tailnetAddress } from './tailnet.js';

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 7]);

const stateDir = () => mkdtempSync(join(tmpdir(), 'comms-images-'));

const store = (dir: string) => ImagesOutbound.pipe(Effect.provide(layerFolder({ stateDir: dir })));

describe('the image folder store', () => {
  it.effect('saves an image under a new id and reads it back', () =>
    Effect.gen(function* () {
      const dir = stateDir();
      const images = yield* store(dir);

      const id = yield* images.save({ kind: 'png', bytes: PNG });

      expect(isImageId(id)).toBe(true);
      expect(images.folder).toBe(join(dir, 'images'));
      expect(yield* images.path(id)).toEqual(Option.some(join(dir, 'images', `${id}.png`)));
      expect(yield* images.read(id)).toEqual(Option.some({ kind: 'png', bytes: PNG }));
      expect(readdirSync(join(dir, 'images'))).toEqual([`${id}.png`]);
    }),
  );

  it.effect('gives a JPEG the jpg extension and every image its own id', () =>
    Effect.gen(function* () {
      const dir = stateDir();
      const images = yield* store(dir);

      const first = yield* images.save({ kind: 'jpeg', bytes: JPEG });
      const second = yield* images.save({ kind: 'jpeg', bytes: JPEG });

      expect(first).not.toBe(second);
      expect(yield* images.path(first)).toEqual(Option.some(join(dir, 'images', `${first}.jpg`)));
    }),
  );

  it.effect('knows no id of another shape, nor a symlink', () =>
    Effect.gen(function* () {
      const dir = stateDir();
      mkdirSync(join(dir, 'images'));
      writeFileSync(join(dir, 'secret.png'), PNG);
      const linked = 'a'.repeat(26);
      symlinkSync(join(dir, 'secret.png'), join(dir, 'images', `${linked}.png`));
      const images = yield* store(dir);

      expect(yield* images.path('../secret')).toEqual(Option.none());
      expect(yield* images.read(linked)).toEqual(Option.none());
      expect(yield* images.path('b'.repeat(26))).toEqual(Option.none());
    }),
  );

  it.effect('removes only the images saved before the time', () =>
    Effect.gen(function* () {
      const dir = stateDir();
      const images = yield* store(dir);
      const old = yield* images.save({ kind: 'png', bytes: PNG });
      const fresh = yield* images.save({ kind: 'png', bytes: PNG });
      writeFileSync(join(dir, 'images', 'notes.txt'), 'keep');
      const past = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
      utimesSync(join(dir, 'images', `${old}.png`), past, past);
      utimesSync(join(dir, 'images', 'notes.txt'), past, past);

      const removed = yield* images.removeOlderThan(Date.now() - 30 * 24 * 60 * 60 * 1000);

      expect(removed).toBe(1);
      expect(readdirSync(join(dir, 'images')).sort()).toEqual([`${fresh}.png`, 'notes.txt'].sort());
    }),
  );

  it.effect('fails to save when the folder cannot be made, leaving nothing behind', () =>
    Effect.gen(function* () {
      const dir = stateDir();
      // A file where the folder belongs fails for every user, root included.
      writeFileSync(join(dir, 'images'), 'not a folder');
      const images = yield* store(dir);

      const error = yield* images.save({ kind: 'png', bytes: PNG }).pipe(Effect.flip);

      expect(error._tag).toBe('ImageNotSavedError');
      expect(readdirSync(dir)).toEqual(['images']);
    }),
  );

  it.effect('sweeps an old temporary file a crash left behind', () =>
    Effect.gen(function* () {
      const dir = stateDir();
      mkdirSync(join(dir, 'images'));
      writeFileSync(join(dir, 'images', '.left.tmp'), 'half');
      const past = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
      utimesSync(join(dir, 'images', '.left.tmp'), past, past);
      const images = yield* store(dir);

      yield* images.removeOlderThan(Date.now() - 30 * 24 * 60 * 60 * 1000);

      expect(readdirSync(join(dir, 'images'))).toEqual([]);
    }),
  );

  it.effect('removes nothing before the folder exists', () =>
    Effect.gen(function* () {
      const images = yield* store(stateDir());

      expect(yield* images.removeOlderThan(Date.now())).toBe(0);
    }),
  );

  it.effect("links a kept image on the machine's tailnet address, and none without one", () =>
    Effect.gen(function* () {
      const dir = stateDir();
      const images = yield* ImagesOutbound.pipe(
        Effect.provide(
          layerFolder({ stateDir: dir, address: Effect.succeed('https://mini.tail1.ts.net') }),
        ),
      );
      const id = yield* images.save({ kind: 'png', bytes: PNG });

      expect(yield* images.link(id)).toEqual(
        Option.some(`https://mini.tail1.ts.net/api/v1/images/${id}`),
      );
      expect(yield* images.link(`image${'b'.repeat(21)}`)).toEqual(Option.none());
      const none = yield* store(dir);
      expect(yield* none.link(id)).toEqual(Option.none());
    }),
  );

  it.effect('keeps a linked image from the cleanup, as an issue links to it', () =>
    Effect.gen(function* () {
      const dir = stateDir();
      const images = yield* ImagesOutbound.pipe(
        Effect.provide(
          layerFolder({ stateDir: dir, address: Effect.succeed('https://mini.tail1.ts.net') }),
        ),
      );
      const linked = yield* images.save({ kind: 'png', bytes: PNG });
      const other = yield* images.save({ kind: 'png', bytes: PNG });
      yield* images.link(linked);

      expect(yield* images.removeOlderThan(Date.now() + 60_000)).toBe(1);

      expect(yield* images.read(linked)).toEqual(Option.some({ kind: 'png', bytes: PNG }));
      expect(yield* images.read(other)).toEqual(Option.none());
    }),
  );
});

describe("the machine's tailnet address", () => {
  const status =
    (stdout: string, code = 0): CliRunner =>
    () =>
      Effect.succeed({ code, stdout: Buffer.from(stdout), stderr: '', missing: false });

  it.effect('is the DNS name tailscale gives for this machine, read once', () =>
    Effect.gen(function* () {
      let reads = 0;
      const run: CliRunner = (program, args) => {
        reads += 1;
        expect([program, ...args]).toEqual(['tailscale', 'status', '--json']);
        return status(JSON.stringify({ Self: { DNSName: 'mini.tail1.ts.net.' } }))(program, args);
      };
      const address = yield* tailnetAddress({ run });

      expect(yield* address).toBe('https://mini.tail1.ts.net');
      expect(yield* address).toBe('https://mini.tail1.ts.net');
      expect(reads).toBe(1);
    }),
  );

  it.effect('is none without tailscale or a name, and is asked again then', () =>
    Effect.gen(function* () {
      expect(yield* yield* tailnetAddress({ run: status('', 1) })).toBeUndefined();
      expect(yield* yield* tailnetAddress({ run: status('{"Self":{}}') })).toBeUndefined();
    }),
  );
});

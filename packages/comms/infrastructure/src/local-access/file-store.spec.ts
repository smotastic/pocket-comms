import { describe, expect, it } from '@effect/vitest';
import { LocalAccessOutbound } from '@pocket-comms/comms-application';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as TestClock from 'effect/testing/TestClock';
import { mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { layerFile } from './file-store.js';

const folder = () => join(mkdtempSync(join(tmpdir(), 'comms-access-')), 'settings');

const access = (path: string) =>
  LocalAccessOutbound.pipe(Effect.provide(layerFile({ folder: path })));

describe('the local access file store', () => {
  it.effect('makes a local access token only its user can read, and keeps it', () =>
    Effect.gen(function* () {
      const path = folder();
      yield* access(path);
      const token = readFileSync(join(path, 'access-token'), 'utf-8').trim();
      expect(token).toMatch(/^[0-9a-f]{64}$/u);
      expect(statSync(join(path, 'access-token')).mode & 0o777).toBe(0o600);

      const again = yield* access(path);
      expect(yield* again.isAccessToken(token)).toBe(true);
      expect(yield* again.isAccessToken(`${token.slice(0, -1)}0`)).toBe(token.endsWith('0'));
      expect(yield* again.isAccessToken('')).toBe(false);
    }),
  );

  it.effect('turns a login token into a cookie once', () =>
    Effect.gen(function* () {
      const store = yield* access(folder());
      const token = yield* store.newLoginToken;
      const cookie = Option.getOrThrow(yield* store.redeem(token));
      expect(yield* store.hasSession(cookie)).toBe(true);
      expect(Option.isNone(yield* store.redeem(token))).toBe(true);
      expect(Option.isNone(yield* store.redeem('unknown'))).toBe(true);
      expect(yield* store.hasSession('unknown')).toBe(false);
    }),
  );

  it.effect('lets a login token run out after 10 minutes', () =>
    Effect.gen(function* () {
      const store = yield* access(folder());
      const token = yield* store.newLoginToken;
      yield* TestClock.adjust('11 minutes');
      expect(Option.isNone(yield* store.redeem(token))).toBe(true);
    }),
  );

  it.effect('keeps a session across a new store for 30 days, by its hash only', () =>
    Effect.gen(function* () {
      const path = folder();
      const store = yield* access(path);
      const cookie = Option.getOrThrow(yield* store.redeem(yield* store.newLoginToken));
      for (const name of readdirSync(path)) {
        expect(readFileSync(join(path, name), 'utf-8')).not.toContain(cookie);
      }

      const again = yield* access(path);
      expect(yield* again.hasSession(cookie)).toBe(true);
      yield* TestClock.adjust('31 days');
      expect(yield* again.hasSession(cookie)).toBe(false);
    }),
  );
});

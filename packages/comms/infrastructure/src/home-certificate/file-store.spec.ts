import { describe, expect, it } from '@effect/vitest';
import { HomeCertificateOutbound } from '@pocket-comms/comms-application';
import * as Effect from 'effect/Effect';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { layerFile } from './file-store.js';

const folder = () => join(mkdtempSync(join(tmpdir(), 'comms-home-cert-')), 'settings');

const certificateIn = (path: string) =>
  HomeCertificateOutbound.pipe(
    Effect.flatMap((outbound) => outbound.certificate),
    Effect.provide(layerFile({ folder: path })),
  );

describe('the home listener certificate (spec 070)', () => {
  it.effect('makes a certificate once, with its key only its user can read, and keeps it', () =>
    Effect.gen(function* () {
      const path = folder();
      const made = yield* certificateIn(path);
      expect(made.cert).toContain('BEGIN CERTIFICATE');
      expect(made.key).toContain('PRIVATE KEY');
      expect(statSync(join(path, 'home-listener.key')).mode & 0o777).toBe(0o600);
      expect(made.fingerprint).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/u);

      const again = yield* certificateIn(path);
      expect(again).toEqual(made);
    }),
  );

  it.effect('makes a new certificate when its key is gone', () =>
    Effect.gen(function* () {
      const path = folder();
      const made = yield* certificateIn(path);
      rmSync(join(path, 'home-listener.key'));
      const again = yield* certificateIn(path);
      expect(again.key).toContain('PRIVATE KEY');
      expect(again.fingerprint).not.toBe(made.fingerprint);
    }),
  );

  it.effect('reports the fingerprint openssl reports', () =>
    Effect.gen(function* () {
      const path = folder();
      const made = yield* certificateIn(path);
      const openssl = execFileSync(
        'openssl',
        ['x509', '-noout', '-fingerprint', '-sha256', '-in', join(path, 'home-listener.crt')],
        { encoding: 'utf-8' },
      );
      expect(openssl.trim().split('=')[1]).toBe(made.fingerprint);
    }),
  );
});

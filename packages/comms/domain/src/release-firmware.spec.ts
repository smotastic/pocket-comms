import { describe, expect, it } from '@effect/vitest';
import {
  firmwareBoardOf,
  MAX_FIRMWARE_BYTES,
  parseFirmwareVersion,
  releaseFirmwares,
  type FirmwareBoard,
  type ForgeRelease,
} from './release-firmware.js';

const board = firmwareBoardOf('m5-stopwatch') as FirmwareBoard;

const release = (version: string, patch: Partial<ForgeRelease> = {}): ForgeRelease => ({
  tag: `buddy-m5-v${version}`,
  draft: false,
  prerelease: false,
  assets: [{ name: `pocket-buddy-m5-${version}.bin`, size: 1_434_144 }],
  ...patch,
});

describe('firmwareBoardOf', () => {
  it('knows the M5Stack Stopwatch and its planet', () => {
    expect(board).toEqual({
      planet: 'pocket-buddy-m5',
      tagPrefix: 'buddy-m5-v',
      assetPrefix: 'pocket-buddy-m5-',
    });
  });

  it.each(['other-board', '', 'M5-STOPWATCH', 'toString', '__proto__'])('knows no %j', (name) => {
    expect(firmwareBoardOf(name)).toBeUndefined();
  });
});

describe('parseFirmwareVersion', () => {
  it('reads X.Y.Z as three numbers', () => {
    expect(parseFirmwareVersion('0.10.3')).toEqual([0, 10, 3]);
  });

  it.each(['0.1', '0.1.2.3', 'v0.1.2', '0.1.2-rc1', '01.2.3', '0.1.x', '', ' 0.1.2', '1.2.3\n'])(
    'refuses %j',
    (raw) => {
      expect(parseFirmwareVersion(raw)).toBeUndefined();
    },
  );

  it('refuses a number too long to count', () => {
    expect(parseFirmwareVersion(`1.2.${'9'.repeat(10)}`)).toBeUndefined();
  });
});

describe('releaseFirmwares', () => {
  it('answers the release firmwares newest first, with tag, asset and size', () => {
    const found = releaseFirmwares(board, [release('0.1.1'), release('0.1.2'), release('0.1.0')]);
    expect(found.served.map((each) => each.version)).toEqual(['0.1.2', '0.1.1', '0.1.0']);
    expect(found.served[0]).toEqual({
      version: '0.1.2',
      tag: 'buddy-m5-v0.1.2',
      asset: 'pocket-buddy-m5-0.1.2.bin',
      size: 1_434_144,
    });
    expect(found.tooLarge).toEqual([]);
  });

  it('orders versions as numbers, not as text', () => {
    const found = releaseFirmwares(board, [release('0.9.0'), release('0.10.0'), release('0.2.11')]);
    expect(found.served.map((each) => each.version)).toEqual(['0.10.0', '0.9.0', '0.2.11']);
  });

  it('leaves out a draft, a pre-release and a release without its asset', () => {
    const found = releaseFirmwares(board, [
      release('0.5.0', { draft: true }),
      release('0.4.0', { prerelease: true }),
      release('0.3.0', { assets: [] }),
      release('0.2.0', { assets: [{ name: 'pocket-buddy-m5-0.1.0.bin', size: 5 }] }),
      release('0.1.2'),
    ]);
    expect(found.served.map((each) => each.version)).toEqual(['0.1.2']);
  });

  it('leaves out a tag of another shape', () => {
    const found = releaseFirmwares(board, [
      { ...release('0.1.2'), tag: 'comms-v0.1.2' },
      { ...release('0.1.2'), tag: 'buddy-m5-v0.1' },
      { ...release('0.1.2'), tag: 'buddy-m5-v0.1.2-rc1' },
    ]);
    expect(found.served).toEqual([]);
  });

  it('puts a release firmware over the OTA slot apart', () => {
    const big = { name: 'pocket-buddy-m5-0.2.0.bin', size: MAX_FIRMWARE_BYTES + 1 };
    const fits = { name: 'pocket-buddy-m5-0.1.9.bin', size: MAX_FIRMWARE_BYTES };
    const found = releaseFirmwares(board, [
      release('0.2.0', { assets: [big] }),
      release('0.1.9', { assets: [fits] }),
    ]);
    expect(found.served.map((each) => each.version)).toEqual(['0.1.9']);
    expect(found.tooLarge.map((each) => each.version)).toEqual(['0.2.0']);
  });

  it('counts one version once, the first release the forge lists', () => {
    const found = releaseFirmwares(board, [
      release('0.1.2', { assets: [{ name: 'pocket-buddy-m5-0.1.2.bin', size: 1 }] }),
      release('0.1.2', { assets: [{ name: 'pocket-buddy-m5-0.1.2.bin', size: 2 }] }),
    ]);
    expect(found.served.map((each) => each.size)).toEqual([1]);
  });

  it('has 3 MB as the OTA slot', () => {
    expect(MAX_FIRMWARE_BYTES).toBe(3 * 1024 * 1024);
  });
});

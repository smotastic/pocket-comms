import { describe, expect, it } from '@effect/vitest';
import {
  InvalidInputError,
  MAX_FIRMWARE_BYTES,
  MAX_VOICE_MESSAGE_BYTES,
  type ForgeRelease,
} from '@pocket-comms/comms-domain';
import { TranscriberNotSetUp, TranscriberUnavailable } from '@smotastic/pocket-agent';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Logger from 'effect/Logger';
import * as Option from 'effect/Option';
import * as Redacted from 'effect/Redacted';
import * as Stream from 'effect/Stream';
import {
  BrainstormBusyError,
  BrainstormNotSetUpError,
  ForgeNotReachableError,
  ForgeUnavailableError,
  HomeCertificateError,
} from '../errors.js';
import { BrainstormInbound } from '../ports/brainstorm.inbound.port.js';
import { ForgeOutbound, type RepositoryFinding } from '../ports/forge.outbound.port.js';
import { PlanetsOutbound } from '../ports/planets.outbound.port.js';
import { RepositoriesOutbound } from '../ports/repositories.outbound.port.js';
import { DeliveredVoiceMessagesOutbound } from '../ports/delivered-voice-messages.outbound.port.js';
import { HomeCertificateOutbound } from '../ports/home-certificate.outbound.port.js';
import { HomeListenerInbound } from '../ports/home-listener.inbound.port.js';
import {
  InstanceSettingsOutbound,
  type StoredInstanceSettings,
} from '../ports/instance-settings.outbound.port.js';
import { SpeechInbound } from '../ports/speech.inbound.port.js';

const ID = '0b6e2f4a-9c1d-4e8b-a7f3-2d5c6b1a9e00';

/** A WAV as the pocket buddy records it; `promised` is the size its header gives the sound. */
const wavOf = (sound: ReadonlyArray<number>, promised = sound.length) => {
  const bytes = new Uint8Array(44 + sound.length);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode('RIFF'), 0);
  view.setUint32(4, 36 + promised, true);
  bytes.set(new TextEncoder().encode('WAVEfmt '), 8);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16_000, true);
  view.setUint32(28, 32_000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  bytes.set(new TextEncoder().encode('data'), 36);
  view.setUint32(40, promised, true);
  bytes.set(sound, 44);
  return bytes;
};
const WAV = wavOf([1, 2, 3, 4]);

interface World {
  values: StoredInstanceSettings['values'];
  buddyTokens: Record<string, Redacted.Redacted<string>>;
  transcribe: (bytes: Uint8Array) => Effect.Effect<{ text: string }, unknown>;
  send: (text: string) => Effect.Effect<void, unknown>;
  certificate: Effect.Effect<{ key: string; cert: string; fingerprint: string }, unknown>;
  readonly heard: Array<Uint8Array>;
  readonly sent: Array<string>;
  readonly delivered: Set<string>;
  /** The registered planets, each with a folder below the root. */
  planets: ReadonlyArray<string>;
  /** The `origin` of the firmware planet. */
  origin: string | undefined;
  /** The forge the origin names. */
  finding: RepositoryFinding;
  releases: ReadonlyArray<ForgeRelease>;
  /** The bytes of the release assets, by `<tag>/<asset>`. */
  readonly assets: Map<string, Uint8Array>;
  forgeFailure: ForgeNotReachableError | ForgeUnavailableError | undefined;
  /** Every call to the forge, such as `releases` and `asset <tag>/<name>`. */
  readonly forgeCalls: Array<string>;
}

const FIRMWARE_REPOSITORY = {
  forge: 'gitea',
  host: 'localhost',
  owner: 'smotastic',
  name: 'pocket-buddy-m5',
  url: 'http://localhost:3000/smotastic/pocket-buddy-m5',
} as const;

const firmwareOf = (version: string) => new TextEncoder().encode(`firmware ${version}`);

const release = (version: string, patch: Partial<ForgeRelease> = {}): ForgeRelease => ({
  tag: `buddy-m5-v${version}`,
  draft: false,
  prerelease: false,
  assets: [{ name: `pocket-buddy-m5-${version}.bin`, size: firmwareOf(version).length }],
  ...patch,
});

/** The releases of these versions, each with its asset's bytes. */
const released = (...versions: ReadonlyArray<string>) => ({
  releases: versions.map((version) => release(version)),
  assets: new Map(
    versions.map((version) => [
      `buddy-m5-v${version}/pocket-buddy-m5-${version}.bin`,
      firmwareOf(version),
    ]),
  ),
});

const sha256Of = (bytes: Uint8Array) =>
  Effect.promise(async () =>
    Buffer.from(await crypto.subtle.digest('SHA-256', bytes as BufferSource)).toString('hex'),
  );

const world = (patch: Partial<World> = {}): World => {
  const heard: Array<Uint8Array> = [];
  const sent: Array<string> = [];
  return {
    values: { homeListenerPort: '4431' },
    buddyTokens: { m5: Redacted.make('good-token') },
    transcribe: (bytes) =>
      Effect.sync(() => {
        heard.push(bytes);
        return { text: 'An idea for the brainstorm' };
      }),
    send: (text) => Effect.sync(() => void sent.push(text)),
    certificate: Effect.succeed({ key: 'k', cert: 'c', fingerprint: 'AB:CD' }),
    heard,
    sent,
    delivered: new Set(),
    planets: ['pocket-buddy-m5', 'pocket-comms'],
    origin: 'gitea:smotastic/pocket-buddy-m5.git',
    finding: { _tag: 'Found', repository: FIRMWARE_REPOSITORY, user: 'smotastic' },
    releases: [],
    assets: new Map(),
    forgeFailure: undefined,
    forgeCalls: [],
    ...patch,
  };
};

const layerOf = (w: World) =>
  HomeListenerInbound.layerOnUseCases.pipe(
    Layer.provide([
      Layer.succeed(InstanceSettingsOutbound, {
        home: '/home/me',
        current: Effect.sync(() => ({
          values: w.values,
          secrets: {},
          unreadable: [],
          botTokens: {},
          unreadableBotTokens: [],
          buddyTokens: w.buddyTokens,
          unreadableBuddyTokens: [],
          toolTokens: {},
          unreadableToolTokens: [],
          problem: undefined,
        })),
        changes: Stream.empty,
        save: () => Effect.die('not used'),
      }),
      Layer.mock(SpeechInbound, {
        transcribe: (bytes) => w.transcribe(bytes) as never,
      }),
      Layer.mock(BrainstormInbound, { send: (text) => w.send(text) as never }),
      Layer.succeed(HomeCertificateOutbound, { certificate: w.certificate as never }),
      Layer.succeed(DeliveredVoiceMessagesOutbound, {
        has: (id) => Effect.sync(() => w.delivered.has(id)),
        remember: (id) => Effect.sync(() => void w.delivered.add(id)),
      }),
      Layer.mock(PlanetsOutbound, {
        load: Effect.sync(() =>
          Option.some({
            planets: w.planets.map((name) => ({ name, autonomy: 'manual' as const })),
          }),
        ),
      }),
      Layer.mock(RepositoriesOutbound, {
        named: (names) => Effect.succeed(names.map((name) => ({ name, path: `/work/${name}` }))),
        originUrl: (planet) =>
          Effect.sync(() =>
            planet.name === 'pocket-buddy-m5' ? Option.fromNullishOr(w.origin) : Option.none(),
          ),
      }),
      Layer.mock(ForgeOutbound, {
        repositoryOf: () => Effect.sync(() => w.finding),
        releases: (repository) =>
          Effect.suspend(() => {
            w.forgeCalls.push(`releases ${repository.owner}/${repository.name}`);
            return w.forgeFailure === undefined
              ? Effect.succeed(w.releases)
              : Effect.fail(w.forgeFailure);
          }),
        releaseAsset: (_repository, tag, name, maxBytes) =>
          Effect.suspend(() => {
            w.forgeCalls.push(`asset ${tag}/${name}`);
            if (w.forgeFailure !== undefined) return Effect.fail(w.forgeFailure);
            return Effect.succeed(
              Option.filter(
                Option.fromNullishOr(w.assets.get(`${tag}/${name}`)),
                (bytes) => bytes.length <= maxBytes,
              ),
            );
          }),
      }),
    ]),
  );

const GOOD = 'good-token';

const latestAs = (token: string | undefined, board = 'm5-stopwatch') =>
  HomeListenerInbound.use((inbound) => inbound.latestFirmware(token, board));
const latest = () => latestAs(GOOD);

const firmwareAs = (token: string | undefined, version: string, board = 'm5-stopwatch') =>
  HomeListenerInbound.use((inbound) => inbound.firmware(token, board, version));
const firmware = (version: string) => firmwareAs(GOOD, version);

const downloads = (w: World) => w.forgeCalls.filter((call) => call.startsWith('asset '));

const deliver = (token: string | undefined, id: string, bytes: Uint8Array) =>
  HomeListenerInbound.use((inbound) => inbound.deliver(token, id, bytes));

describe('HomeListenerInbound.state (spec 070)', () => {
  it.effect('is off without a port', () => {
    const w = world({ values: {} });
    return Effect.gen(function* () {
      expect(yield* HomeListenerInbound.use((inbound) => inbound.state)).toEqual({ on: false });
    }).pipe(Effect.provide(layerOf(w)));
  });

  it.effect('names the port and the fingerprint the pocket buddy pins', () => {
    const w = world();
    return Effect.gen(function* () {
      expect(yield* HomeListenerInbound.use((inbound) => inbound.state)).toEqual({
        on: true,
        port: 4431,
        fingerprint: 'AB:CD',
      });
    }).pipe(Effect.provide(layerOf(w)));
  });

  it.effect('fails when the certificate cannot be made', () => {
    const w = world({ certificate: Effect.fail(new HomeCertificateError({ reason: 'no' })) });
    return Effect.gen(function* () {
      const error = yield* HomeListenerInbound.use((inbound) => inbound.state).pipe(Effect.flip);
      expect(error._tag).toBe('HomeCertificateError');
    }).pipe(Effect.provide(layerOf(w)));
  });
});

describe('HomeListenerInbound.deliver (spec 070)', () => {
  it.effect('sends the transcription to the brainstorm once and remembers the id', () => {
    const w = world();
    return Effect.gen(function* () {
      expect(yield* deliver('good-token', ID.toUpperCase(), WAV)).toEqual({ delivered: true });
      expect(w.heard).toEqual([WAV]);
      expect(w.sent).toEqual(['An idea for the brainstorm']);
      expect([...w.delivered]).toEqual([ID]);
    }).pipe(Effect.provide(layerOf(w)));
  });

  it.effect('answers a delivered id as delivered without hearing or sending it again', () => {
    const w = world();
    w.delivered.add(ID);
    return Effect.gen(function* () {
      expect(yield* deliver('good-token', ID, WAV)).toEqual({ delivered: true });
      expect(w.heard).toEqual([]);
      expect(w.sent).toEqual([]);
    }).pipe(Effect.provide(layerOf(w)));
  });

  it.effect.each([undefined, '', 'bad-token', 'good-token-'])(
    'refuses the token %j before hearing anything',
    (token) => {
      const w = world();
      return Effect.gen(function* () {
        const error = yield* deliver(token, ID, WAV).pipe(Effect.flip);
        expect(error._tag).toBe('BuddyTokenRefusedError');
        expect(w.heard).toEqual([]);
      }).pipe(Effect.provide(layerOf(w)));
    },
  );

  it.effect('refuses a revoked token', () => {
    const w = world({ buddyTokens: {} });
    return Effect.gen(function* () {
      const error = yield* deliver('good-token', ID, WAV).pipe(Effect.flip);
      expect(error._tag).toBe('BuddyTokenRefusedError');
    }).pipe(Effect.provide(layerOf(w)));
  });

  it.effect('refuses a voice message over the limit as not to retry', () => {
    const w = world();
    return Effect.gen(function* () {
      const error = yield* deliver(
        'good-token',
        ID,
        new Uint8Array(MAX_VOICE_MESSAGE_BYTES + 1),
      ).pipe(Effect.flip);
      expect(error._tag).toBe('VoiceMessageTooLargeError');
      expect(w.heard).toEqual([]);
    }).pipe(Effect.provide(layerOf(w)));
  });

  it.effect('refuses an id that is no UUID', () => {
    const w = world();
    return Effect.gen(function* () {
      const error = yield* deliver('good-token', 'x', WAV).pipe(Effect.flip);
      expect(error._tag).toBe('InvalidInputError');
    }).pipe(Effect.provide(layerOf(w)));
  });

  it.effect.each([
    [
      'the speech service is down',
      { transcribe: () => Effect.fail(new TranscriberUnavailable({ reason: 'down' })) },
    ],
    [
      'the speech service is not set up',
      { transcribe: () => Effect.fail(new TranscriberNotSetUp()) },
    ],
    ['the brainstorm is busy', { send: () => Effect.fail(new BrainstormBusyError()) }],
    [
      'the brainstorm is not set up',
      { send: () => Effect.fail(new BrainstormNotSetUpError({ reason: 'no model' })) },
    ],
  ] as const)('asks to try again later when %s, and remembers nothing', ([, patch]) => {
    const w = world(patch as Partial<World>);
    return Effect.gen(function* () {
      const error = yield* deliver('good-token', ID, WAV).pipe(Effect.flip);
      expect(error._tag).toBe('TryAgainLaterError');
      expect(w.delivered.size).toBe(0);
    }).pipe(Effect.provide(layerOf(w)));
  });

  it.effect.each([
    ['an empty body', new Uint8Array()],
    ['only the start of a WAV', WAV.slice(0, 12)],
    ['a WAV without sound', wavOf([])],
    ['WebM', Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4])],
  ] as const)('refuses %s before hearing it, and remembers nothing', ([, bytes]) => {
    const w = world();
    return Effect.gen(function* () {
      const error = yield* deliver('good-token', ID, bytes).pipe(Effect.flip);
      expect(error).toBeInstanceOf(InvalidInputError);
      expect(error).toMatchObject({ issues: [{ field: 'file' }] });
      expect(w.heard).toEqual([]);
      expect(w.sent).toEqual([]);
      expect(w.delivered.size).toBe(0);
    }).pipe(Effect.provide(layerOf(w)));
  });

  it.effect('says in the log why it refused a voice message', () => {
    const w = world();
    const logged: Array<unknown> = [];
    const logger = Logger.make(({ message }) => void logged.push(message));
    return Effect.gen(function* () {
      yield* deliver('good-token', ID, wavOf([])).pipe(Effect.flip);
      expect(logged.flat()).toEqual([
        'The home listener refused a voice message: The WAV holds no sound.',
      ]);
    }).pipe(Effect.provide([layerOf(w), Logger.layer([logger])]));
  });

  it.effect('transcribes a WAV that is cut short', () => {
    const w = world();
    const cut = wavOf([1, 2, 3, 4], 32_000);
    return Effect.gen(function* () {
      expect(yield* deliver('good-token', ID, cut)).toEqual({ delivered: true });
      expect(w.heard).toEqual([cut]);
    }).pipe(Effect.provide(layerOf(w)));
  });

  it.effect('answers a delivered id as delivered, even with an unusable WAV', () => {
    const w = world();
    w.delivered.add(ID);
    return Effect.gen(function* () {
      expect(yield* deliver('good-token', ID, wavOf([]))).toEqual({ delivered: true });
    }).pipe(Effect.provide(layerOf(w)));
  });

  it.effect('passes on a voice message that is not audio as invalid input', () => {
    const w = world({
      transcribe: () =>
        Effect.fail(new InvalidInputError({ issues: [{ field: 'file', message: 'Only audio.' }] })),
    });
    return Effect.gen(function* () {
      const error = yield* deliver('good-token', ID, WAV).pipe(Effect.flip);
      expect(error._tag).toBe('InvalidInputError');
    }).pipe(Effect.provide(layerOf(w)));
  });

  it.effect('remembers an empty transcription as delivered without sending it', () => {
    const w = world({ transcribe: () => Effect.succeed({ text: '' }) });
    return Effect.gen(function* () {
      expect(yield* deliver('good-token', ID, WAV)).toEqual({ delivered: true });
      expect(w.sent).toEqual([]);
      expect([...w.delivered]).toEqual([ID]);
    }).pipe(Effect.provide(layerOf(w)));
  });
});

describe('HomeListenerInbound.latestFirmware (spec 071)', () => {
  it.effect('names the newest release firmware with its size and SHA-256', () => {
    const w = world({
      ...released('0.1.1', '0.1.2'),
    });
    w.releases = [release('0.2.0', { assets: [] }), ...w.releases];
    return Effect.gen(function* () {
      expect(yield* latest()).toEqual({
        version: '0.1.2',
        size: firmwareOf('0.1.2').length,
        sha256: yield* sha256Of(firmwareOf('0.1.2')),
      });
      expect(w.forgeCalls).toEqual([
        'releases smotastic/pocket-buddy-m5',
        'asset buddy-m5-v0.1.2/pocket-buddy-m5-0.1.2.bin',
      ]);
    }).pipe(Effect.provide(layerOf(w)));
  });

  it.effect('orders versions as numbers', () => {
    const w = world(released('0.9.0', '0.10.0'));
    return Effect.gen(function* () {
      expect((yield* latest()).version).toBe('0.10.0');
    }).pipe(Effect.provide(layerOf(w)));
  });

  it.effect('does not count a draft or a pre-release', () => {
    const w = world(released('0.1.2', '0.3.0', '0.4.0'));
    w.releases = [
      release('0.1.2'),
      release('0.3.0', { draft: true }),
      release('0.4.0', { prerelease: true }),
    ];
    return Effect.gen(function* () {
      expect((yield* latest()).version).toBe('0.1.2');
      expect((yield* firmware('0.3.0').pipe(Effect.flip))._tag).toBe('FirmwareNotFoundError');
    }).pipe(Effect.provide(layerOf(w)));
  });

  it.effect('reads the release list each time and downloads a kept version only once', () => {
    const w = world(released('0.1.2'));
    return Effect.gen(function* () {
      yield* latest();
      yield* latest();
      yield* latest();
      expect(w.forgeCalls.filter((call) => call.startsWith('releases'))).toHaveLength(3);
      expect(downloads(w)).toHaveLength(1);
    }).pipe(Effect.provide(layerOf(w)));
  });

  it.effect('names a new release once it has its asset', () => {
    const w = world(released('0.1.2'));
    return Effect.gen(function* () {
      expect((yield* latest()).version).toBe('0.1.2');
      const next = released('0.1.2', '0.1.3');
      w.releases = next.releases;
      for (const [key, bytes] of next.assets) w.assets.set(key, bytes);
      expect((yield* latest()).version).toBe('0.1.3');
    }).pipe(Effect.provide(layerOf(w)));
  });

  it.effect('does not count a release firmware over the OTA slot', () => {
    const w = world(released('0.1.2'));
    const big = new Uint8Array(MAX_FIRMWARE_BYTES + 1);
    w.releases = [
      release('0.2.0', { assets: [{ name: 'pocket-buddy-m5-0.2.0.bin', size: big.length }] }),
      ...w.releases,
    ];
    w.assets.set('buddy-m5-v0.2.0/pocket-buddy-m5-0.2.0.bin', big);
    return Effect.gen(function* () {
      expect((yield* latest()).version).toBe('0.1.2');
      expect((yield* firmware('0.2.0').pipe(Effect.flip))._tag).toBe('FirmwareNotFoundError');
      expect(downloads(w)).toEqual(['asset buddy-m5-v0.1.2/pocket-buddy-m5-0.1.2.bin']);
    }).pipe(Effect.provide(layerOf(w)));
  });

  it.effect('goes on to the next release when the newest asset is gone or grew too large', () => {
    const w = world(released('0.1.1', '0.1.2', '0.1.3'));
    w.assets.delete('buddy-m5-v0.1.3/pocket-buddy-m5-0.1.3.bin');
    // The forge listed a small size, but the bytes are over the OTA slot.
    w.assets.set(
      'buddy-m5-v0.1.2/pocket-buddy-m5-0.1.2.bin',
      new Uint8Array(MAX_FIRMWARE_BYTES + 1),
    );
    return Effect.gen(function* () {
      expect((yield* latest()).version).toBe('0.1.1');
    }).pipe(Effect.provide(layerOf(w)));
  });

  it.effect('asks again later for bytes that are not as long as the forge listed', () => {
    const w = world(released('0.1.1', '0.1.2'));
    // A download that was cut off, or an asset that changed after the list was read.
    w.assets.set('buddy-m5-v0.1.2/pocket-buddy-m5-0.1.2.bin', firmwareOf('0.1.2').slice(0, 5));
    return Effect.gen(function* () {
      expect((yield* latest().pipe(Effect.flip))._tag).toBe('TryAgainLaterError');
      expect((yield* firmware('0.1.2').pipe(Effect.flip))._tag).toBe('TryAgainLaterError');
      // Nothing of it was kept: the whole bytes are served once the forge gives them.
      w.assets.set('buddy-m5-v0.1.2/pocket-buddy-m5-0.1.2.bin', firmwareOf('0.1.2'));
      expect(yield* firmware('0.1.2')).toEqual(firmwareOf('0.1.2'));
    }).pipe(Effect.provide(layerOf(w)));
  });

  it.effect.each([
    ['no release has the asset', { releases: [release('0.2.0', { assets: [] })] }],
    ['the planet is not registered', { ...released('0.1.2'), planets: ['pocket-comms'] }],
    ['the planet has no origin', { ...released('0.1.2'), origin: undefined }],
    [
      'the origin has no forge',
      {
        ...released('0.1.2'),
        finding: {
          _tag: 'NoForge',
          host: 'git.example.test',
          reason: 'no-login',
          message: undefined,
        },
      },
    ],
  ] as ReadonlyArray<readonly [string, Partial<World>]>)(
    'finds no release firmware when %s',
    ([, patch]) => {
      const w = world(patch);
      return Effect.gen(function* () {
        expect((yield* latest().pipe(Effect.flip))._tag).toBe('FirmwareNotFoundError');
        expect((yield* firmware('0.1.2').pipe(Effect.flip))._tag).toBe('FirmwareNotFoundError');
      }).pipe(Effect.provide(layerOf(w)));
    },
  );

  it.effect('knows no other board, and asks no forge for it', () => {
    const w = world(released('0.1.2'));
    return Effect.gen(function* () {
      const error = yield* latestAs(GOOD, 'other-board').pipe(Effect.flip);
      expect(error._tag).toBe('FirmwareNotFoundError');
      const bytes = yield* firmwareAs(GOOD, '0.1.2', 'other-board').pipe(Effect.flip);
      expect(bytes._tag).toBe('FirmwareNotFoundError');
      expect(w.forgeCalls).toEqual([]);
    }).pipe(Effect.provide(layerOf(w)));
  });

  it.effect.each([undefined, '', 'bad-token'])(
    'refuses the token %j before asking the forge',
    (token) => {
      const w = world(released('0.1.2'));
      return Effect.gen(function* () {
        expect((yield* latestAs(token).pipe(Effect.flip))._tag).toBe('BuddyTokenRefusedError');
        expect((yield* firmwareAs(token, '0.1.2').pipe(Effect.flip))._tag).toBe(
          'BuddyTokenRefusedError',
        );
        // Also for a board or a version that does not exist.
        expect((yield* latestAs(token, 'other-board').pipe(Effect.flip))._tag).toBe(
          'BuddyTokenRefusedError',
        );
        expect((yield* firmwareAs(token, 'nope').pipe(Effect.flip))._tag).toBe(
          'BuddyTokenRefusedError',
        );
        expect(w.forgeCalls).toEqual([]);
      }).pipe(Effect.provide(layerOf(w)));
    },
  );

  it.effect.each([
    new ForgeUnavailableError({ reason: 'Gitea did not answer in time.' }),
    new ForgeNotReachableError({ reason: 'tea has no login for localhost.' }),
    new ForgeNotReachableError({}),
  ])('asks to try again later when the forge fails with %o', (forgeFailure) => {
    const w = world({ ...released('0.1.2'), forgeFailure });
    return Effect.gen(function* () {
      expect((yield* latest().pipe(Effect.flip))._tag).toBe('TryAgainLaterError');
      expect((yield* firmware('0.1.2').pipe(Effect.flip))._tag).toBe('TryAgainLaterError');
    }).pipe(Effect.provide(layerOf(w)));
  });
});

describe('HomeListenerInbound.firmware (spec 071)', () => {
  it.effect('answers the bytes of any version with a release firmware', () => {
    const w = world(released('0.1.1', '0.1.2'));
    return Effect.gen(function* () {
      expect(yield* firmware('0.1.1')).toEqual(firmwareOf('0.1.1'));
      expect(yield* firmware('0.1.2')).toEqual(firmwareOf('0.1.2'));
    }).pipe(Effect.provide(layerOf(w)));
  });

  it.effect('answers the bytes whose size and SHA-256 `latest` named, without the forge', () => {
    const w = world(released('0.1.2'));
    return Effect.gen(function* () {
      const named = yield* latest();
      w.forgeCalls.length = 0;
      // A changed asset under the same version does not show until a restart.
      w.assets.set('buddy-m5-v0.1.2/pocket-buddy-m5-0.1.2.bin', firmwareOf('changed'));
      const bytes = yield* firmware(named.version);
      expect(bytes.length).toBe(named.size);
      expect(yield* sha256Of(bytes)).toBe(named.sha256);
      expect(w.forgeCalls).toEqual([]);
    }).pipe(Effect.provide(layerOf(w)));
  });

  it.effect.each(['0.1', 'v0.1.2', '0.1.2-rc1', '01.1.2', 'latest', '', '9.9.9'])(
    'finds no version %j',
    (version) => {
      const w = world(released('0.1.2'));
      return Effect.gen(function* () {
        expect((yield* firmware(version).pipe(Effect.flip))._tag).toBe('FirmwareNotFoundError');
        expect(downloads(w)).toEqual([]);
      }).pipe(Effect.provide(layerOf(w)));
    },
  );

  it.effect('asks no forge for a version of another shape', () => {
    const w = world(released('0.1.2'));
    return Effect.gen(function* () {
      yield* firmware('../0.1.2').pipe(Effect.flip);
      expect(w.forgeCalls).toEqual([]);
    }).pipe(Effect.provide(layerOf(w)));
  });

  it.effect('serves a kept version while the forge does not answer', () => {
    const w = world(released('0.1.1', '0.1.2'));
    return Effect.gen(function* () {
      yield* firmware('0.1.2');
      w.forgeFailure = new ForgeUnavailableError({ reason: 'Gitea is down.' });
      expect(yield* firmware('0.1.2')).toEqual(firmwareOf('0.1.2'));
      expect((yield* latest().pipe(Effect.flip))._tag).toBe('TryAgainLaterError');
      expect((yield* firmware('0.1.1').pipe(Effect.flip))._tag).toBe('TryAgainLaterError');
    }).pipe(Effect.provide(layerOf(w)));
  });

  it.effect('downloads one version once for requests at the same time', () => {
    const w = world(released('0.1.2'));
    return Effect.gen(function* () {
      const all = yield* Effect.all([firmware('0.1.2'), firmware('0.1.2'), firmware('0.1.2')], {
        concurrency: 'unbounded',
      });
      expect(all).toEqual([firmwareOf('0.1.2'), firmwareOf('0.1.2'), firmwareOf('0.1.2')]);
      expect(downloads(w)).toHaveLength(1);
    }).pipe(Effect.provide(layerOf(w)));
  });

  it.effect('keeps at most 4 versions and drops the one it kept first', () => {
    const w = world(released('0.1.1', '0.1.2', '0.1.3', '0.1.4', '0.1.5'));
    return Effect.gen(function* () {
      for (const version of ['0.1.1', '0.1.2', '0.1.3', '0.1.4', '0.1.5']) {
        yield* firmware(version);
      }
      w.forgeCalls.length = 0;
      for (const version of ['0.1.2', '0.1.3', '0.1.4', '0.1.5']) yield* firmware(version);
      expect(w.forgeCalls).toEqual([]);
      yield* firmware('0.1.1');
      expect(downloads(w)).toEqual(['asset buddy-m5-v0.1.1/pocket-buddy-m5-0.1.1.bin']);
    }).pipe(Effect.provide(layerOf(w)));
  });
});

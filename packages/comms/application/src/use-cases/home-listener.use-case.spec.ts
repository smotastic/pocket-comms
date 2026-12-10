import { describe, expect, it } from '@effect/vitest';
import { InvalidInputError, MAX_VOICE_MESSAGE_BYTES } from '@pocket-comms/comms-domain';
import { TranscriberNotSetUp, TranscriberUnavailable } from '@smotastic/pocket-agent';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Redacted from 'effect/Redacted';
import * as Stream from 'effect/Stream';
import { BrainstormBusyError, BrainstormNotSetUpError, HomeCertificateError } from '../errors.js';
import { BrainstormInbound } from '../ports/brainstorm.inbound.port.js';
import { DeliveredVoiceMessagesOutbound } from '../ports/delivered-voice-messages.outbound.port.js';
import { HomeCertificateOutbound } from '../ports/home-certificate.outbound.port.js';
import { HomeListenerInbound } from '../ports/home-listener.inbound.port.js';
import {
  InstanceSettingsOutbound,
  type StoredInstanceSettings,
} from '../ports/instance-settings.outbound.port.js';
import { SpeechInbound } from '../ports/speech.inbound.port.js';

const ID = '0b6e2f4a-9c1d-4e8b-a7f3-2d5c6b1a9e00';
const WAV = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]);

interface World {
  values: StoredInstanceSettings['values'];
  buddyTokens: Record<string, Redacted.Redacted<string>>;
  transcribe: (bytes: Uint8Array) => Effect.Effect<{ text: string }, unknown>;
  send: (text: string) => Effect.Effect<void, unknown>;
  certificate: Effect.Effect<{ key: string; cert: string; fingerprint: string }, unknown>;
  readonly heard: Array<Uint8Array>;
  readonly sent: Array<string>;
  readonly delivered: Set<string>;
}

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
    ]),
  );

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

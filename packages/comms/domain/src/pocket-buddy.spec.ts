import { describe, expect, it } from '@effect/vitest';
import * as Result from 'effect/Result';
import {
  BUDDY_TOKEN_PREFIX,
  buddyTokenNameOf,
  homeListenerPortIssue,
  MAX_VOICE_MESSAGE_BYTES,
  sameToken,
  validateBuddyTokenName,
  validateVoiceMessageId,
  validateVoiceMessageWav,
} from './pocket-buddy.js';

describe('validateBuddyTokenName', () => {
  it('answers a name of lowercase letters, digits and dashes, trimmed', () => {
    expect(validateBuddyTokenName('  m5-stopwatch ')).toEqual(Result.succeed('m5-stopwatch'));
  });

  it.each(['', 'M5', 'm5 stopwatch', '-m5', 'm5-', 'a'.repeat(41), 'm5@home'])(
    'refuses %j',
    (name) => {
      const result = validateBuddyTokenName(name);
      expect(Result.isFailure(result) && result.failure.issues[0]?.field).toBe('name');
    },
  );
});

describe('buddyTokenNameOf', () => {
  it('reads the name back from a sealed secret name', () => {
    expect(buddyTokenNameOf(`${BUDDY_TOKEN_PREFIX}m5-stopwatch`)).toBe('m5-stopwatch');
  });

  it('answers none for another secret or a bad name', () => {
    expect(buddyTokenNameOf('missionBotToken@github.com')).toBeUndefined();
    expect(buddyTokenNameOf(`${BUDDY_TOKEN_PREFIX}Bad Name`)).toBeUndefined();
  });
});

describe('validateVoiceMessageId', () => {
  it('answers a UUID lowercased', () => {
    expect(validateVoiceMessageId('0B6E2F4A-9C1D-4E8B-A7F3-2D5C6B1A9E00')).toEqual(
      Result.succeed('0b6e2f4a-9c1d-4e8b-a7f3-2d5c6b1a9e00'),
    );
  });

  it('refuses anything else', () => {
    expect(Result.isFailure(validateVoiceMessageId('42'))).toBe(true);
    expect(Result.isFailure(validateVoiceMessageId('../etc'))).toBe(true);
  });
});

const ascii = (text: string) => Array.from(text, (char) => char.charCodeAt(0));
const u16 = (value: number) => [value & 0xff, value >>> 8];
const u32 = (value: number) => [...u16(value & 0xffff), ...u16(value >>> 16)];

/** One part of a WAV: its name, the size its header gives, and its bytes. */
const part = (name: string, bytes: ReadonlyArray<number>, size = bytes.length) => [
  ...ascii(name),
  ...u32(size),
  ...bytes,
];
const riff = (...parts: ReadonlyArray<ReadonlyArray<number>>) =>
  Uint8Array.from([...ascii('RIFF'), ...u32(0), ...ascii('WAVE'), ...parts.flat()]);

/** The format part of the pocket buddy's WAV, with some of its fields changed. */
const format = (
  { encoding = 1, channels = 1, rate = 16_000, byteRate = 32_000, frame = 2, bits = 16 } = {},
  extra: ReadonlyArray<number> = [],
) =>
  part('fmt ', [
    ...u16(encoding),
    ...u16(channels),
    ...u32(rate),
    ...u32(byteRate),
    ...u16(frame),
    ...u16(bits),
    ...extra,
  ]);

describe('validateVoiceMessageWav', () => {
  it.each([
    ['of the pocket buddy', riff(format(), part('data', [1, 2, 3, 4]))],
    ['with one sample', riff(format(), part('data', [1, 2]))],
    ['with a longer format part', riff(format({}, [0, 0]), part('data', [1, 2]))],
    ['with another part first', riff(part('LIST', [1, 2, 3, 0]), format(), part('data', [1, 2]))],
    [
      'with a padded part of odd size',
      riff(format(), part('LIST', [1, 2, 3], 3), [0], part('data', [1, 2])),
    ],
    ['that is cut short but holds a sample', riff(format(), part('data', [1, 2], 32_000))],
  ])('takes a WAV %s as it came', (_, bytes) => {
    const result = validateVoiceMessageWav(bytes);
    expect(Result.isSuccess(result) && result.success).toBe(bytes);
  });

  it('reads a WAV that is a view into a larger buffer', () => {
    const wav = riff(format(), part('data', [1, 2]));
    const buffer = new Uint8Array(wav.length + 7);
    buffer.set(wav, 7);
    expect(Result.isSuccess(validateVoiceMessageWav(buffer.subarray(7)))).toBe(true);
  });

  const NOT_WAV = 'The voice message is not a WAV.';
  const BROKEN = 'The WAV is broken: it has no complete format and data parts.';
  const OTHER_FORMAT = 'The WAV is not 16 kHz 16-bit mono PCM.';
  const NO_SOUND = 'The WAV holds no sound.';

  it.each([
    ['an empty body', new Uint8Array(), NOT_WAV],
    ['text', Uint8Array.from(ascii('hello there, this is text')), NOT_WAV],
    ['WebM', Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]), NOT_WAV],
    [
      'RIFF that is not WAVE',
      Uint8Array.from([...ascii('RIFF'), ...u32(0), ...ascii('AVI ')]),
      NOT_WAV,
    ],
    ['only the first 12 bytes', riff(), BROKEN],
    ['zeros after the first 12 bytes', riff(new Array<number>(64).fill(0)), BROKEN],
    ['a cut format part', riff(part('fmt ', [1, 0, 1, 0], 16)), BROKEN],
    ['a format part that is too small', riff(part('fmt ', [1, 0]), part('data', [1, 2])), BROKEN],
    ['no data part', riff(format()), BROKEN],
    ['a data part before the format', riff(part('data', [1, 2]), format()), BROKEN],
    ['a part whose size goes past the end', riff(format(), part('LIST', [], 0xffffffff)), BROKEN],
    ['another encoding', riff(format({ encoding: 3 }), part('data', [1, 2])), OTHER_FORMAT],
    ['no channels', riff(format({ channels: 0 }), part('data', [1, 2])), OTHER_FORMAT],
    ['stereo', riff(format({ channels: 2 }), part('data', [1, 2])), OTHER_FORMAT],
    ['another rate', riff(format({ rate: 44_100 }), part('data', [1, 2])), OTHER_FORMAT],
    ['a wrong byte rate', riff(format({ byteRate: 0 }), part('data', [1, 2])), OTHER_FORMAT],
    ['a wrong frame size', riff(format({ frame: 0 }), part('data', [1, 2])), OTHER_FORMAT],
    ['8 bits', riff(format({ bits: 8 }), part('data', [1, 2])), OTHER_FORMAT],
    ['a data part of size 0', riff(format(), part('data', [])), NO_SOUND],
    ['a data size of 0 with bytes after it', riff(format(), part('data', [1, 2], 0)), NO_SOUND],
    ['half a sample', riff(format(), part('data', [1], 32_000)), NO_SOUND],
  ])('refuses %s', (_, bytes, message) => {
    const result = validateVoiceMessageWav(bytes);
    expect(Result.isFailure(result) && result.failure.issues).toEqual([{ field: 'file', message }]);
  });
});

describe('MAX_VOICE_MESSAGE_BYTES', () => {
  it('holds 2 minutes of 16 kHz 16-bit mono WAV and its header room', () => {
    expect(MAX_VOICE_MESSAGE_BYTES).toBe(16_000 * 2 * 120 + 64 * 1024);
  });
});

describe('homeListenerPortIssue', () => {
  it('refuses the main port', () => {
    expect(homeListenerPortIssue('4410', '4410')?.field).toBe('homeListenerPort');
  });

  it('accepts another port or none', () => {
    expect(homeListenerPortIssue('4431', '4410')).toBeUndefined();
    expect(homeListenerPortIssue(undefined, '4410')).toBeUndefined();
  });
});

describe('sameToken', () => {
  it('matches only the same token', () => {
    expect(sameToken('abc', 'abc')).toBe(true);
    expect(sameToken('abd', 'abc')).toBe(false);
    expect(sameToken('ab', 'abc')).toBe(false);
    expect(sameToken('', '')).toBe(false);
  });
});

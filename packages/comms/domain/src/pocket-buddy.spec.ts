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

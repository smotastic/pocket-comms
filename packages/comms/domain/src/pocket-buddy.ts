import type { FieldIssue } from '@pocket-comms/backend-shared';
import * as Result from 'effect/Result';
import { InvalidInputError } from './errors.js';

// The rules of pocket buddies on the home listener (ADR 0032): the names of buddy tokens, the ids
// and size of the voice messages they deliver, and the home listener's port.

/** The secret name a buddy token is sealed under, such as `buddyToken@m5-stopwatch`. */
export const BUDDY_TOKEN_PREFIX = 'buddyToken@';

const NAME = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/u;

const fail = (field: string, message: string) =>
  Result.fail(new InvalidInputError({ issues: [{ field, message }] }));

/** Checks the name the owner gives a buddy token, such as `m5-stopwatch`. */
export const validateBuddyTokenName = (raw: string): Result.Result<string, InvalidInputError> => {
  const name = raw.trim();
  return NAME.test(name)
    ? Result.succeed(name)
    : fail('name', 'Give 1 to 40 lowercase letters, digits or dashes, such as m5-stopwatch.');
};

/** The buddy token's name a sealed secret name keeps; none for another secret. */
export const buddyTokenNameOf = (secretName: string): string | undefined => {
  if (!secretName.startsWith(BUDDY_TOKEN_PREFIX)) return undefined;
  const name = secretName.slice(BUDDY_TOKEN_PREFIX.length);
  return NAME.test(name) ? name : undefined;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/** Checks the id a pocket buddy gives a voice message: a UUID, answered lowercased. */
export const validateVoiceMessageId = (raw: string): Result.Result<string, InvalidInputError> => {
  const id = raw.trim().toLowerCase();
  return UUID.test(id) ? Result.succeed(id) : fail('id', 'Give the voice message id as a UUID.');
};

/** 2 minutes of 16 kHz 16-bit mono WAV, with room for its header. */
export const MAX_VOICE_MESSAGE_BYTES = 16_000 * 2 * 120 + 64 * 1024;

const SAMPLE_RATE = 16_000;
const SAMPLE_BYTES = 2;
const PCM = 1;

/** Whether the format part at `at` says 16 kHz 16-bit mono PCM. */
const isVoiceFormat = (view: DataView, at: number) =>
  view.getUint16(at, true) === PCM &&
  view.getUint16(at + 2, true) === 1 &&
  view.getUint32(at + 4, true) === SAMPLE_RATE &&
  view.getUint32(at + 8, true) === SAMPLE_RATE * SAMPLE_BYTES &&
  view.getUint16(at + 12, true) === SAMPLE_BYTES &&
  view.getUint16(at + 14, true) === SAMPLE_BYTES * 8;

/**
 * Checks that a voice message is a WAV the speech service can read: 16 kHz 16-bit mono PCM with
 * at least one sample. One that is cut short passes, so the words that arrived are kept.
 */
export const validateVoiceMessageWav = (
  bytes: Uint8Array,
): Result.Result<Uint8Array, InvalidInputError> => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const nameAt = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (nameAt(0) !== 'RIFF' || nameAt(8) !== 'WAVE') {
    return fail('file', 'The voice message is not a WAV.');
  }
  let formatAt: number | undefined;
  let at = 12;
  while (at + 8 <= bytes.length) {
    const name = nameAt(at);
    const size = view.getUint32(at + 4, true);
    const start = at + 8;
    if (name === 'fmt ' && size >= 16 && start + 16 <= bytes.length) formatAt = start;
    if (name === 'data' && formatAt !== undefined) {
      if (!isVoiceFormat(view, formatAt)) {
        return fail('file', 'The WAV is not 16 kHz 16-bit mono PCM.');
      }
      return Math.min(size, bytes.length - start) >= SAMPLE_BYTES
        ? Result.succeed(bytes)
        : fail('file', 'The WAV holds no sound.');
    }
    // A part of odd size has one more byte, so the next one starts at an even place.
    at = start + size + (size % 2);
  }
  return fail('file', 'The WAV is broken: it has no complete format and data parts.');
};

/** The issue of a home listener port equal to the main port; none otherwise. */
export const homeListenerPortIssue = (
  homePort: string | undefined,
  mainPort: string,
): FieldIssue | undefined =>
  homePort !== undefined && homePort === mainPort
    ? { field: 'homeListenerPort', message: 'Give a port other than the main port.' }
    : undefined;

/** Whether a token equals a kept one, in a time that does not depend on where they differ. */
export const sameToken = (given: string, kept: string): boolean => {
  if (given.length !== kept.length || kept === '') return false;
  let difference = 0;
  for (let index = 0; index < kept.length; index += 1) {
    difference |= given.charCodeAt(index) ^ kept.charCodeAt(index);
  }
  return difference === 0;
};

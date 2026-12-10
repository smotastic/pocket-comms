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

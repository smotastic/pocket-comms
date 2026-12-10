import {
  MAX_VOICE_MESSAGE_BYTES,
  sameToken,
  validateVoiceMessageId,
} from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Redacted from 'effect/Redacted';
import * as Semaphore from 'effect/Semaphore';
import type { HomeListenerDto, VoiceMessageDeliveredDto } from '../dto/home-listener.dto.js';
import {
  BuddyTokenRefusedError,
  TryAgainLaterError,
  VoiceMessageTooLargeError,
} from '../errors.js';
import { BrainstormInbound } from '../ports/brainstorm.inbound.port.js';
import { DeliveredVoiceMessagesOutbound } from '../ports/delivered-voice-messages.outbound.port.js';
import { HomeCertificateOutbound } from '../ports/home-certificate.outbound.port.js';
import { InstanceSettingsOutbound } from '../ports/instance-settings.outbound.port.js';
import { SpeechInbound } from '../ports/speech.inbound.port.js';

// The home listener (spec 070, ADR 0032): a pocket buddy delivers a voice message with its buddy
// token; its transcription goes to the brainstorm once per id, so the pocket buddy may retry.

const DELIVERED: VoiceMessageDeliveredDto = { delivered: true };

export const makeHomeListener = Effect.gen(function* () {
  const settings = yield* InstanceSettingsOutbound;
  const certificates = yield* HomeCertificateOutbound;
  const delivered = yield* DeliveredVoiceMessagesOutbound;
  const speech = yield* SpeechInbound;
  const brainstorm = yield* BrainstormInbound;
  // One delivery at a time, so a retry that overtakes its first try is not sent twice.
  const lock = yield* Semaphore.make(1);

  const state = Effect.gen(function* () {
    const port = (yield* settings.current).values.homeListenerPort;
    if (port === undefined) return { on: false } satisfies HomeListenerDto;
    const { fingerprint } = yield* certificates.certificate;
    return { on: true, port: Number(port), fingerprint } satisfies HomeListenerDto;
  }).pipe(Effect.withSpan('HomeListener.state'));

  /** The name of the buddy token that matches, checking every token. */
  const tokenName = (token: string | undefined) =>
    settings.current.pipe(
      Effect.map((stored) => {
        let name: string | undefined;
        for (const [candidate, kept] of Object.entries(stored.buddyTokens)) {
          if (sameToken(token ?? '', Redacted.value(kept))) name = candidate;
        }
        return name;
      }),
    );

  const tryAgain = (reason: string) => Effect.fail(new TryAgainLaterError({ reason }));

  /** Delivers for a checked buddy token; the caller names the token in the log, never shows it. */
  const deliverAs = (rawId: string, bytes: Uint8Array) =>
    Effect.gen(function* () {
      if (bytes.length > MAX_VOICE_MESSAGE_BYTES) {
        yield* Effect.logWarning('The home listener refused a voice message: too large.');
        return yield* new VoiceMessageTooLargeError({ maxBytes: MAX_VOICE_MESSAGE_BYTES });
      }
      const id = yield* Effect.fromResult(validateVoiceMessageId(rawId));
      return yield* lock.withPermits(1)(
        Effect.gen(function* () {
          if (yield* delivered.has(id)) return DELIVERED;
          const { text } = yield* speech.transcribe(bytes).pipe(
            Effect.catchTags({
              TranscriberNotSetUp: () => tryAgain('The speech service is not set up.'),
              TranscriberUnavailable: ({ reason }) => tryAgain(reason),
            }),
          );
          if (text !== '') {
            yield* brainstorm.send(text).pipe(
              Effect.catchTags({
                BrainstormNotSetUpError: ({ reason }) => tryAgain(reason),
                BrainstormBusyError: () => tryAgain('The brainstorm is answering.'),
              }),
            );
          }
          yield* delivered.remember(id);
          yield* Effect.logInfo('The home listener delivered a voice message.');
          return DELIVERED;
        }),
      );
    });

  const deliver = (token: string | undefined, rawId: string, bytes: Uint8Array) =>
    Effect.gen(function* () {
      const name = yield* tokenName(token);
      if (name === undefined) {
        yield* Effect.logWarning('The home listener refused a voice message: unknown token.');
        return yield* new BuddyTokenRefusedError();
      }
      return yield* deliverAs(rawId, bytes).pipe(Effect.annotateLogs({ buddyToken: name }));
    }).pipe(Effect.withSpan('HomeListener.deliver'));

  return { state, deliver };
});

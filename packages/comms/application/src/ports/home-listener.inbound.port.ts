import type { InvalidInputError } from '@pocket-comms/comms-domain';
import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type { HomeListenerDto, VoiceMessageDeliveredDto } from '../dto/home-listener.dto.js';
import type {
  BuddyTokenRefusedError,
  HomeCertificateError,
  TryAgainLaterError,
  VoiceMessageTooLargeError,
} from '../errors.js';
import { BrainstormInbound } from './brainstorm.inbound.port.js';
import { SpeechInbound } from './speech.inbound.port.js';
import { makeHomeListener } from '../use-cases/home-listener.use-case.js';

// The inbound port of the home listener (spec 070, ADR 0032): what Settings shows of it, and the
// voice messages pocket buddies deliver to it.

export class HomeListenerInbound extends Context.Service<
  HomeListenerInbound,
  {
    /** Whether the home listener is set, with its port and certificate fingerprint. */
    readonly state: Effect.Effect<HomeListenerDto, HomeCertificateError>;
    /**
     * Delivers a voice message once per id: checks the buddy token, makes its transcription and
     * sends it to the brainstorm.
     */
    readonly deliver: (
      token: string | undefined,
      id: string,
      bytes: Uint8Array,
    ) => Effect.Effect<
      VoiceMessageDeliveredDto,
      BuddyTokenRefusedError | VoiceMessageTooLargeError | InvalidInputError | TryAgainLaterError
    >;
  }
>()('comms/application/HomeListenerInbound') {
  /** On the speech and brainstorm use cases the caller provides, as tests do. */
  static readonly layerOnUseCases = Layer.effect(HomeListenerInbound, makeHomeListener);
  // It delivers through the speech and brainstorm use cases: the same layers the server
  // provides, built once.
  static readonly layer = HomeListenerInbound.layerOnUseCases.pipe(
    Layer.provide(Layer.mergeAll(SpeechInbound.layer, BrainstormInbound.layer)),
  );
}

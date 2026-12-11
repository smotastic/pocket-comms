import type { InvalidInputError } from '@pocket-comms/comms-domain';
import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type {
  FirmwareLatestDto,
  HomeListenerDto,
  VoiceMessageDeliveredDto,
} from '../dto/home-listener.dto.js';
import type {
  BuddyTokenRefusedError,
  FirmwareNotFoundError,
  HomeCertificateError,
  TryAgainLaterError,
  VoiceMessageTooLargeError,
} from '../errors.js';
import { BrainstormInbound } from './brainstorm.inbound.port.js';
import { SpeechInbound } from './speech.inbound.port.js';
import { makeHomeListener } from '../use-cases/home-listener.use-case.js';

// The inbound port of the home listener (spec 070, ADR 0032): what Settings shows of it, the
// voice messages pocket buddies deliver to it, and the release firmware they get from it
// (spec 071).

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
    /**
     * The newest release firmware of a board, such as `m5-stopwatch` (spec 071): checks the
     * buddy token, then names the version, size and SHA-256 of the bytes `firmware` answers.
     */
    readonly latestFirmware: (
      token: string | undefined,
      board: string,
    ) => Effect.Effect<
      FirmwareLatestDto,
      BuddyTokenRefusedError | FirmwareNotFoundError | TryAgainLaterError
    >;
    /** The bytes of one version's release firmware (spec 071), after the buddy token check. */
    readonly firmware: (
      token: string | undefined,
      board: string,
      version: string,
    ) => Effect.Effect<
      Uint8Array,
      BuddyTokenRefusedError | FirmwareNotFoundError | TryAgainLaterError
    >;
  }
>()('comms/application/HomeListenerInbound') {
  /** On the speech and brainstorm use cases and the outbound ports the caller provides. */
  static readonly layerOnUseCases = Layer.effect(HomeListenerInbound, makeHomeListener);
  // It delivers through the speech and brainstorm use cases: the same layers the server
  // provides, built once.
  static readonly layer = HomeListenerInbound.layerOnUseCases.pipe(
    Layer.provide(Layer.mergeAll(SpeechInbound.layer, BrainstormInbound.layer)),
  );
}

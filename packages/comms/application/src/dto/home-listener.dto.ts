/** The home listener as Settings shows it (spec 070): its port and certificate when it is on. */
export interface HomeListenerDto {
  readonly on: boolean;
  readonly port?: number;
  /** The certificate's SHA-256 fingerprint that the pocket buddy pins. */
  readonly fingerprint?: string;
}

/** A voice message the home listener delivered, now or before. */
export interface VoiceMessageDeliveredDto {
  readonly delivered: true;
}

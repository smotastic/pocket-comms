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

/** The newest release firmware of a pocket buddy's board (spec 071). */
export interface FirmwareLatestDto {
  /** The version `X.Y.Z`. */
  readonly version: string;
  /** The size of the firmware in bytes. */
  readonly size: number;
  /** The SHA-256 of its bytes, as 64 lowercase hex characters. */
  readonly sha256: string;
}

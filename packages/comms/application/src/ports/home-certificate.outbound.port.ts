import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import type { HomeCertificateError } from '../errors.js';

/** The home listener's self-signed certificate (spec 070, ADR 0032). */
export interface HomeCertificate {
  /** The private key, PEM. */
  readonly key: string;
  /** The certificate, PEM. */
  readonly cert: string;
  /** The SHA-256 fingerprint of the certificate, as `AB:CD:…`; the pocket buddy pins it. */
  readonly fingerprint: string;
}

/** The home listener's certificate, made once in the settings folder and kept. */
export class HomeCertificateOutbound extends Context.Service<
  HomeCertificateOutbound,
  {
    /** The kept certificate, made first when there is none. */
    readonly certificate: Effect.Effect<HomeCertificate, HomeCertificateError>;
  }
>()('comms/application/HomeCertificateOutbound') {}

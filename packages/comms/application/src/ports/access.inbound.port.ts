import type { AccessDecision } from '@pocket-comms/comms-domain';
import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type * as Option from 'effect/Option';
import { makeAccess, type AccessRequest } from '../use-cases/access.use-case.js';

// The inbound port of access (ADR 0029): the server's guard asks it for each request; the login
// link's route and `pocket-comms open` use it for login links.

export class AccessInbound extends Context.Service<
  AccessInbound,
  {
    readonly decide: (request: AccessRequest) => Effect.Effect<AccessDecision>;
    /** A login cookie for a valid login token, opened on the machine itself; none otherwise. */
    readonly login: (
      token: string,
      request: Omit<AccessRequest, 'cookie' | 'bearer'>,
    ) => Effect.Effect<Option.Option<string>>;
    readonly newLoginLink: Effect.Effect<{ readonly url: string }>;
  }
>()('comms/application/AccessInbound') {
  static readonly layer = Layer.effect(AccessInbound, makeAccess);
}

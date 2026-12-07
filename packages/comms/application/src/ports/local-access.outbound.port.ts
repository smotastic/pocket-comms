import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import type * as Option from 'effect/Option';

/**
 * Access on the machine itself (ADR 0029): one-time login tokens of login links, the login
 * cookies they become, and the local access token of programs of the same OS user.
 */
export class LocalAccessOutbound extends Context.Service<
  LocalAccessOutbound,
  {
    /** A new login token, valid once and for 10 minutes. */
    readonly newLoginToken: Effect.Effect<string>;
    /** Uses up a valid login token and answers a new login cookie, valid for 30 days. */
    readonly redeem: (token: string) => Effect.Effect<Option.Option<string>>;
    readonly hasSession: (cookie: string) => Effect.Effect<boolean>;
    readonly isAccessToken: (token: string) => Effect.Effect<boolean>;
  }
>()('comms/application/LocalAccessOutbound') {}

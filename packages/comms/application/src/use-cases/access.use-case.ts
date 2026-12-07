import { decideAccess, type AccessDecision } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { InstanceSettingsOutbound } from '../ports/instance-settings.outbound.port.js';
import { LocalAccessOutbound } from '../ports/local-access.outbound.port.js';
import { ServerLifecycleOutbound } from '../ports/server-lifecycle.outbound.port.js';

// Who may use the app (ADR 0029): the allowed Tailscale login, a browser with a login cookie, or a
// program with the local access token. The allowed login is read at each request, so a change in
// Settings applies at once.

/** What a request shows of who sends it. */
export interface AccessRequest {
  readonly login: string | undefined;
  readonly host: string | undefined;
  readonly origin: string | undefined;
  /** The request came through a proxy, such as `tailscale serve` without a login, or Funnel. */
  readonly proxied: boolean;
  readonly cookie: string | undefined;
  readonly bearer: string | undefined;
}

export const makeAccess = Effect.gen(function* () {
  const instanceSettingsOutbound = yield* InstanceSettingsOutbound;
  const localAccessOutbound = yield* LocalAccessOutbound;
  const serverLifecycleOutbound = yield* ServerLifecycleOutbound;
  const { port } = serverLifecycleOutbound;

  const rules = Effect.map(instanceSettingsOutbound.current, (stored) => ({
    allowedLogin: stored.values.allowedLogin,
    port,
  }));

  const decide = (request: AccessRequest): Effect.Effect<AccessDecision> =>
    Effect.gen(function* () {
      const validCookie =
        request.cookie === undefined
          ? false
          : yield* localAccessOutbound.hasSession(request.cookie);
      const validToken =
        request.bearer === undefined
          ? false
          : yield* localAccessOutbound.isAccessToken(request.bearer);
      return decideAccess({ ...request, validCookie, validToken }, yield* rules);
    });

  /** A login cookie for a valid login token, only on the machine itself. */
  const login = (token: string, request: Omit<AccessRequest, 'cookie' | 'bearer'>) =>
    Effect.gen(function* () {
      const local = decideAccess(
        { ...request, origin: undefined, validCookie: false, validToken: true },
        yield* rules,
      );
      if (local !== 'token') return Option.none<string>();
      return yield* localAccessOutbound.redeem(token);
    }).pipe(Effect.withSpan('Access.login'));

  const newLoginLink = Effect.map(localAccessOutbound.newLoginToken, (token) => ({
    url: `http://127.0.0.1:${port}/login?token=${token}`,
  })).pipe(Effect.withSpan('Access.newLoginLink'));

  return { decide, login, newLoginLink };
});

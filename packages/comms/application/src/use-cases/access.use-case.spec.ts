import { describe, expect, it } from '@effect/vitest';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Stream from 'effect/Stream';
import { AccessInbound } from '../ports/access.inbound.port.js';
import { InstanceSettingsOutbound } from '../ports/instance-settings.outbound.port.js';
import { LocalAccessOutbound } from '../ports/local-access.outbound.port.js';
import { ServerLifecycleOutbound } from '../ports/server-lifecycle.outbound.port.js';

const setup = (allowedLogin: string | undefined) => {
  const redeemed: Array<string> = [];
  const layer = AccessInbound.layer.pipe(
    Layer.provide([
      Layer.succeed(InstanceSettingsOutbound, {
        home: '/home/me',
        current: Effect.succeed({
          values: allowedLogin === undefined ? {} : { allowedLogin },
          secrets: {},
          unreadable: [],
          botTokens: {},
          unreadableBotTokens: [],
          buddyTokens: {},
          unreadableBuddyTokens: [],
          toolTokens: {},
          unreadableToolTokens: [],
          problem: undefined,
        }),
        changes: Stream.empty,
        save: () => Effect.die('not used'),
      }),
      Layer.succeed(LocalAccessOutbound, {
        newLoginToken: Effect.succeed('login-token'),
        redeem: (token) =>
          Effect.sync(() => {
            redeemed.push(token);
            return token === 'login-token' ? Option.some('cookie') : Option.none();
          }),
        hasSession: (cookie) => Effect.succeed(cookie === 'cookie'),
        isAccessToken: (token) => Effect.succeed(token === 'access'),
      }),
      Layer.succeed(ServerLifecycleOutbound, {
        port: 4410,
        canRestart: false,
        restart: Effect.void,
      }),
    ]),
  );
  return { layer, redeemed };
};

const request = {
  login: undefined,
  host: '127.0.0.1:4410',
  origin: undefined,
  proxied: false,
  cookie: undefined,
  bearer: undefined,
};

describe('AccessInbound', () => {
  it.effect('checks the cookie and the token, and the live allowed login', () =>
    Effect.gen(function* () {
      const access = yield* AccessInbound;
      expect(yield* access.decide({ ...request, cookie: 'cookie' })).toBe('cookie');
      expect(yield* access.decide({ ...request, bearer: 'access' })).toBe('token');
      expect(yield* access.decide({ ...request, bearer: 'wrong' })).toBe('refused');
      expect(
        yield* access.decide({ ...request, host: 'mini.tail.ts.net', login: 'smotastic@github' }),
      ).toBe('tailscale');
    }).pipe(Effect.provide(setup('smotastic@').layer)),
  );

  it.effect('makes a login link on the loopback address and the port', () =>
    Effect.gen(function* () {
      expect(yield* (yield* AccessInbound).newLoginLink).toEqual({
        url: 'http://127.0.0.1:4410/login?token=login-token',
      });
    }).pipe(Effect.provide(setup(undefined).layer)),
  );

  it.effect('logs in only on the machine itself, never through Tailscale', () => {
    const { layer, redeemed } = setup('smotastic@');
    return Effect.gen(function* () {
      const access = yield* AccessInbound;
      const through = yield* access.login('login-token', {
        login: 'smotastic@github',
        host: 'mini.tail.ts.net',
        origin: undefined,
        proxied: true,
      });
      expect(Option.isNone(through)).toBe(true);
      expect(redeemed).toEqual([]);
      const local = yield* access.login('login-token', {
        login: undefined,
        host: 'localhost:4410',
        origin: undefined,
        proxied: false,
      });
      expect(Option.getOrUndefined(local)).toBe('cookie');
    }).pipe(Effect.provide(layer));
  });
});

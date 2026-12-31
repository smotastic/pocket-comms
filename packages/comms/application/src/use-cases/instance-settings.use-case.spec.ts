import { describe, expect, it } from '@effect/vitest';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Redacted from 'effect/Redacted';
import * as Result from 'effect/Result';
import * as Stream from 'effect/Stream';
import type { InstanceSettingsChange } from '../ports/instance-settings.outbound.port.js';
import {
  InstanceSettingsOutbound,
  type StoredInstanceSettings,
} from '../ports/instance-settings.outbound.port.js';
import { InstanceSettingsStoreError } from '../errors.js';
import { InstanceSettingsInbound } from '../ports/instance-settings.inbound.port.js';
import { ServerLifecycleOutbound } from '../ports/server-lifecycle.outbound.port.js';

const setup = (
  initial: Partial<StoredInstanceSettings> = {},
  canRestart = true,
  failingSaves = 0,
): {
  readonly layer: Layer.Layer<InstanceSettingsInbound>;
  readonly saved: Array<InstanceSettingsChange>;
  readonly restarts: Array<true>;
} => {
  let stored: StoredInstanceSettings = {
    values: {},
    secrets: {},
    unreadable: [],
    botTokens: {},
    unreadableBotTokens: [],
    buddyTokens: {},
    unreadableBuddyTokens: [],
    toolTokens: {},
    unreadableToolTokens: [],
    problem: undefined,
    ...initial,
  };
  let failuresLeft = failingSaves;
  const saved: Array<InstanceSettingsChange> = [];
  const restarts: Array<true> = [];
  const outbound = Layer.succeed(InstanceSettingsOutbound, {
    home: '/home/me',
    current: Effect.sync(() => stored),
    changes: Stream.empty,
    save: Effect.fnUntraced(function* (change: InstanceSettingsChange) {
      // The real store writes a file here, so another request can run in between.
      yield* Effect.yieldNow;
      if (failuresLeft > 0) {
        failuresLeft -= 1;
        return yield* new InstanceSettingsStoreError({ reason: 'The disk is full.' });
      }
      return yield* Effect.sync(() => {
        saved.push(change);
        const values: Record<string, string> = { ...stored.values };
        for (const [key, value] of Object.entries(change.values ?? {})) {
          if (value === null || value === undefined) delete values[key];
          else values[key] = value;
        }
        const secrets: Record<string, Redacted.Redacted<string>> = { ...stored.secrets };
        for (const [key, value] of Object.entries(change.secrets ?? {})) {
          if (value === null || value === undefined) delete secrets[key];
          else secrets[key] = value;
        }
        const botTokens: Record<string, Redacted.Redacted<string>> = { ...stored.botTokens };
        for (const [host, value] of Object.entries(change.botTokens ?? {})) {
          if (value === null) delete botTokens[host];
          else botTokens[host] = value;
        }
        const buddyTokens: Record<string, Redacted.Redacted<string>> = { ...stored.buddyTokens };
        for (const [name, value] of Object.entries(change.buddyTokens ?? {})) {
          if (value === null) delete buddyTokens[name];
          else buddyTokens[name] = value;
        }
        const toolTokens: Record<string, Redacted.Redacted<string>> = { ...stored.toolTokens };
        for (const [name, value] of Object.entries(change.toolTokens ?? {})) {
          if (value === null) delete toolTokens[name];
          else toolTokens[name] = value;
        }
        stored = {
          ...stored,
          values,
          secrets,
          botTokens,
          buddyTokens,
          toolTokens,
          problem: undefined,
        };
        return stored;
      });
    }),
  });
  const lifecycle = Layer.succeed(ServerLifecycleOutbound, {
    port: 4410,
    canRestart,
    restart: Effect.sync(() => void restarts.push(true)),
  });
  return {
    layer: InstanceSettingsInbound.layer.pipe(Layer.provide([outbound, lifecycle])),
    saved,
    restarts,
  };
};

describe('InstanceSettingsInbound', () => {
  it.effect('shows each setting with its value or default, and a secret only by its status', () => {
    const { layer } = setup({
      values: { speechUrl: 'http://localhost:3000' },
      secrets: { brainstormApiKey: Redacted.make('brainstorm-secret') },
      unreadable: ['databaseUrl'],
    });
    return Effect.gen(function* () {
      const view = yield* (yield* InstanceSettingsInbound).read;
      const byKey = new Map(view.settings.map((setting) => [setting.key, setting]));
      expect(byKey.get('speechUrl')).toMatchObject({
        value: 'http://localhost:3000',
        group: 'voice',
      });
      expect(byKey.has('giteaUrl')).toBe(false);
      expect(byKey.get('port')).toMatchObject({ defaultValue: '4410', needsRestart: true });
      expect(byKey.get('projectsFolder')?.defaultValue).toBe('/home/me/Development/projects');
      expect(byKey.get('multiplexer')?.choices).toEqual(['herdr', 'hc']);
      expect(byKey.get('brainstormApiKey')).toMatchObject({ secret: true, status: 'set' });
      expect(byKey.get('databaseUrl')?.status).toBe('unreadable');
      expect(byKey.has('missionBotToken')).toBe(false);
      expect(JSON.stringify(view)).not.toContain('brainstorm-secret');
      expect(view).toMatchObject({ restartNeeded: false, canRestart: true });
    }).pipe(Effect.provide(layer));
  });

  it.effect('keeps a valid change, cleaned, and says when a restart is needed', () => {
    const { layer, saved } = setup();
    return Effect.gen(function* () {
      const inbound = yield* InstanceSettingsInbound;
      const view = yield* inbound.change({
        values: { speechUrl: 'http://localhost:3000/', port: '4500', speechModel: null },
        secrets: { brainstormApiKey: ' token ' },
      });
      expect(saved).toHaveLength(1);
      expect(saved[0]?.values).toEqual({
        speechUrl: 'http://localhost:3000',
        port: '4500',
        speechModel: null,
      });
      const token = saved[0]?.secrets?.brainstormApiKey;
      expect(token === null || token === undefined ? undefined : Redacted.value(token)).toBe(
        'token',
      );
      expect(view.restartNeeded).toBe(true);
    }).pipe(Effect.provide(layer));
  });

  it.effect('names every setting that fails its check, and keeps nothing', () => {
    const { layer, saved } = setup();
    return Effect.gen(function* () {
      const error = yield* (yield* InstanceSettingsInbound)
        .change({
          values: { port: 'abc', brainstormApiKey: 'x', nothing: 'y' },
          secrets: { speechUrl: 'http://x', databaseUrl: 'http://not-postgres' },
        })
        .pipe(Effect.flip);
      const issues = error._tag === 'InvalidInputError' ? error.issues : [];
      expect(issues.map((issue) => issue.field)).toEqual([
        'port',
        'brainstormApiKey',
        'nothing',
        'speechUrl',
        'databaseUrl',
      ]);
      expect(saved).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect('refuses a home listener port equal to the main port (spec 070)', () => {
    const { layer, saved } = setup({ values: { port: '4500' } });
    return Effect.gen(function* () {
      const inbound = yield* InstanceSettingsInbound;
      const error = yield* inbound
        .change({ values: { homeListenerPort: '4500' } })
        .pipe(Effect.flip);
      expect(error._tag === 'InvalidInputError' ? error.issues[0]?.field : error._tag).toBe(
        'homeListenerPort',
      );
      const both = yield* inbound
        .change({ values: { port: '4431', homeListenerPort: '4431' } })
        .pipe(Effect.flip);
      expect(both._tag).toBe('InvalidInputError');
      expect(saved).toEqual([]);
      yield* inbound.change({ values: { homeListenerPort: '4431' } });
      expect(saved).toHaveLength(1);
    }).pipe(Effect.provide(layer));
  });

  it.effect('restarts under a service manager', () => {
    const { layer, restarts } = setup();
    return Effect.gen(function* () {
      yield* (yield* InstanceSettingsInbound).restart;
      expect(restarts).toEqual([true]);
    }).pipe(Effect.provide(layer));
  });

  it.effect('refuses a restart without a service manager', () => {
    const { layer, restarts } = setup({}, false);
    return Effect.gen(function* () {
      const error = yield* (yield* InstanceSettingsInbound).restart.pipe(Effect.flip);
      expect(error._tag).toBe('RestartUnavailableError');
      expect(restarts).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect('lists the forge hosts with a mission bot token', () => {
    const { layer } = setup({
      botTokens: { 'github.com': Redacted.make('gh-bot-secret') },
      unreadableBotTokens: ['gitlab.example.com'],
    });
    return Effect.gen(function* () {
      const view = yield* (yield* InstanceSettingsInbound).botTokens;
      expect(view.hosts).toEqual([
        { host: 'github.com', status: 'set' },
        { host: 'gitlab.example.com', status: 'unreadable' },
      ]);
      expect(JSON.stringify(view)).not.toContain('gh-bot-secret');
    }).pipe(Effect.provide(layer));
  });

  it.effect('replaces and removes the mission bot token of a host', () => {
    const { layer, saved } = setup();
    return Effect.gen(function* () {
      const settings = yield* InstanceSettingsInbound;
      const replaced = yield* settings.replaceBotToken(' GitHub.com ', ' token ');
      expect(replaced.hosts).toEqual([{ host: 'github.com', status: 'set' }]);
      const token = saved[0]?.botTokens?.['github.com'];
      expect(token === null || token === undefined ? undefined : Redacted.value(token)).toBe(
        'token',
      );
      const removed = yield* settings.removeBotToken('github.com');
      expect(removed.hosts).toEqual([]);
      expect(saved[1]).toEqual({ botTokens: { 'github.com': null } });
    }).pipe(Effect.provide(layer));
  });

  it.effect('names the host and the token that fail their check, and keeps nothing', () => {
    const { layer, saved } = setup();
    return Effect.gen(function* () {
      const error = yield* (yield* InstanceSettingsInbound)
        .replaceBotToken('http://github.com', '  ')
        .pipe(Effect.flip);
      const issues = error._tag === 'InvalidInputError' ? error.issues : [];
      expect(issues.map((issue) => issue.field)).toEqual(['host', 'token']);
      expect(saved).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  describe('buddy tokens (spec 070)', () => {
    it.effect('makes a token, shows it once and keeps it only sealed by its name', () => {
      const { layer, saved } = setup({ unreadableBuddyTokens: ['old'] });
      return Effect.gen(function* () {
        const inbound = yield* InstanceSettingsInbound;
        const made = yield* inbound.makeBuddyToken(' m5-stopwatch ');
        expect(made.name).toBe('m5-stopwatch');
        expect(made.token).toMatch(/^[A-Za-z0-9_-]{43}$/u);
        const kept = saved[0]?.buddyTokens?.['m5-stopwatch'];
        expect(kept === null || kept === undefined ? undefined : Redacted.value(kept)).toBe(
          made.token,
        );
        const listed = yield* inbound.buddyTokens;
        expect(listed).toEqual({
          names: [
            { name: 'm5-stopwatch', status: 'set' },
            { name: 'old', status: 'unreadable' },
          ],
        });
        expect(JSON.stringify(listed)).not.toContain(made.token);
      }).pipe(Effect.provide(layer));
    });

    it.effect('makes a new token each time', () => {
      const { layer } = setup();
      return Effect.gen(function* () {
        const inbound = yield* InstanceSettingsInbound;
        const a = yield* inbound.makeBuddyToken('a');
        const b = yield* inbound.makeBuddyToken('b');
        expect(a.token).not.toBe(b.token);
      }).pipe(Effect.provide(layer));
    });

    it.effect('refuses a bad name or a name in use, and keeps nothing', () => {
      const { layer, saved } = setup({ buddyTokens: { m5: Redacted.make('x') } });
      return Effect.gen(function* () {
        const inbound = yield* InstanceSettingsInbound;
        const bad = yield* inbound.makeBuddyToken('Bad Name').pipe(Effect.flip);
        const taken = yield* inbound.makeBuddyToken('m5').pipe(Effect.flip);
        expect(bad._tag === 'InvalidInputError' ? bad.issues[0]?.field : bad._tag).toBe('name');
        expect(taken._tag === 'InvalidInputError' ? taken.issues[0]?.message : taken._tag).toMatch(
          /in use/u,
        );
        expect(saved).toEqual([]);
      }).pipe(Effect.provide(layer));
    });

    it.effect('revokes a token by its name', () => {
      const { layer, saved } = setup({ buddyTokens: { m5: Redacted.make('x') } });
      return Effect.gen(function* () {
        const listed = yield* (yield* InstanceSettingsInbound).revokeBuddyToken('m5');
        expect(saved[0]?.buddyTokens).toEqual({ m5: null });
        expect(listed.names).toEqual([]);
      }).pipe(Effect.provide(layer));
    });
  });

  describe('tool tokens', () => {
    it.effect('makes a token, shows it once and keeps it only sealed by its name', () => {
      const { layer, saved } = setup({ unreadableToolTokens: ['old'] });
      return Effect.gen(function* () {
        const inbound = yield* InstanceSettingsInbound;
        const made = yield* inbound.makeToolToken(' pocket-bridge ');
        expect(made.name).toBe('pocket-bridge');
        expect(made.token).toMatch(/^[A-Za-z0-9_-]{43}$/u);
        const kept = saved[0]?.toolTokens?.['pocket-bridge'];
        expect(kept === null || kept === undefined ? undefined : Redacted.value(kept)).toBe(
          made.token,
        );
        expect(saved[0]?.buddyTokens).toBeUndefined();
        const listed = yield* inbound.toolTokens;
        expect(listed).toEqual({
          names: [
            { name: 'old', status: 'unreadable' },
            { name: 'pocket-bridge', status: 'set' },
          ],
        });
        expect(JSON.stringify(listed)).not.toContain(made.token);
      }).pipe(Effect.provide(layer));
    });

    it.effect('makes a new token each time', () => {
      const { layer } = setup();
      return Effect.gen(function* () {
        const inbound = yield* InstanceSettingsInbound;
        const a = yield* inbound.makeToolToken('a');
        const b = yield* inbound.makeToolToken('b');
        expect(a.token).not.toBe(b.token);
      }).pipe(Effect.provide(layer));
    });

    it.effect('refuses a bad name or a name in use, and keeps nothing', () => {
      const { layer, saved } = setup({ toolTokens: { bridge: Redacted.make('x') } });
      return Effect.gen(function* () {
        const inbound = yield* InstanceSettingsInbound;
        const bad = yield* inbound.makeToolToken('Bad Name').pipe(Effect.flip);
        const taken = yield* inbound.makeToolToken('bridge').pipe(Effect.flip);
        expect(bad._tag === 'InvalidInputError' ? bad.issues[0]?.field : bad._tag).toBe('name');
        expect(taken._tag === 'InvalidInputError' ? taken.issues[0]?.message : taken._tag).toMatch(
          /in use/u,
        );
        expect(saved).toEqual([]);
      }).pipe(Effect.provide(layer));
    });

    it.effect('revokes a token by its name', () => {
      const { layer, saved } = setup({ toolTokens: { bridge: Redacted.make('x') } });
      return Effect.gen(function* () {
        const listed = yield* (yield* InstanceSettingsInbound).revokeToolToken('bridge');
        expect(saved[0]?.toolTokens).toEqual({ bridge: null });
        expect(listed.names).toEqual([]);
      }).pipe(Effect.provide(layer));
    });
  });

  describe.each([
    { kind: 'buddy', make: 'makeBuddyToken', list: 'buddyTokens' },
    { kind: 'tool', make: 'makeToolToken', list: 'toolTokens' },
  ] as const)('two requests for a $kind token at once', ({ make, list }) => {
    it.effect('gives one name to one request only and keeps the token it answered', () => {
      const { layer, saved } = setup();
      return Effect.gen(function* () {
        const inbound = yield* InstanceSettingsInbound;
        const results = yield* Effect.all(
          [Effect.result(inbound[make]('m5')), Effect.result(inbound[make]('m5'))],
          { concurrency: 'unbounded' },
        );
        const made = results.filter(Result.isSuccess).map((result) => result.success);
        const refused = results.filter(Result.isFailure).map((result) => result.failure);
        expect(made).toHaveLength(1);
        expect(refused).toMatchObject([
          {
            _tag: 'InvalidInputError',
            issues: [{ field: 'name', message: 'This name is in use: revoke its token first.' }],
          },
        ]);
        expect(saved).toHaveLength(1);
        const kept = saved[0]?.[list]?.['m5'];
        expect(kept === null || kept === undefined ? undefined : Redacted.value(kept)).toBe(
          made[0]?.token,
        );
      }).pipe(Effect.provide(layer));
    });

    it.effect('gives each of two names its token', () => {
      const { layer } = setup();
      return Effect.gen(function* () {
        const inbound = yield* InstanceSettingsInbound;
        yield* Effect.all([inbound[make]('a'), inbound[make]('b')], { concurrency: 'unbounded' });
        expect(yield* inbound[list]).toEqual({
          names: [
            { name: 'a', status: 'set' },
            { name: 'b', status: 'set' },
          ],
        });
      }).pipe(Effect.provide(layer));
    });

    it.effect('makes the token after a save that failed', () => {
      const { layer } = setup({}, true, 1);
      return Effect.gen(function* () {
        const inbound = yield* InstanceSettingsInbound;
        const failed = yield* inbound[make]('m5').pipe(Effect.flip);
        expect(failed._tag).toBe('InstanceSettingsStoreError');
        expect((yield* inbound[make]('m5')).name).toBe('m5');
      }).pipe(Effect.provide(layer));
    });
  });
});

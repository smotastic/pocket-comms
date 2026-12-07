import { describe, expect, it } from '@effect/vitest';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Redacted from 'effect/Redacted';
import * as Stream from 'effect/Stream';
import type { InstanceSettingsChange } from '../ports/instance-settings.outbound.port.js';
import {
  InstanceSettingsOutbound,
  type StoredInstanceSettings,
} from '../ports/instance-settings.outbound.port.js';
import { InstanceSettingsInbound } from '../ports/instance-settings.inbound.port.js';
import { ServerLifecycleOutbound } from '../ports/server-lifecycle.outbound.port.js';

const setup = (
  initial: Partial<StoredInstanceSettings> = {},
  canRestart = true,
): {
  readonly layer: Layer.Layer<InstanceSettingsInbound>;
  readonly saved: Array<InstanceSettingsChange>;
  readonly restarts: Array<true>;
} => {
  let stored: StoredInstanceSettings = {
    values: {},
    secrets: {},
    unreadable: [],
    problem: undefined,
    ...initial,
  };
  const saved: Array<InstanceSettingsChange> = [];
  const restarts: Array<true> = [];
  const outbound = Layer.succeed(InstanceSettingsOutbound, {
    home: '/home/me',
    current: Effect.sync(() => stored),
    changes: Stream.empty,
    save: (change) =>
      Effect.sync(() => {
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
        stored = { ...stored, values, secrets, problem: undefined };
        return stored;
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
      values: { giteaUrl: 'http://localhost:3000' },
      secrets: { giteaToken: Redacted.make('gitea-secret') },
      unreadable: ['brainstormApiKey'],
    });
    return Effect.gen(function* () {
      const view = yield* (yield* InstanceSettingsInbound).read;
      const byKey = new Map(view.settings.map((setting) => [setting.key, setting]));
      expect(byKey.get('giteaUrl')).toMatchObject({
        value: 'http://localhost:3000',
        group: 'forge',
      });
      expect(byKey.get('port')).toMatchObject({ defaultValue: '4410', needsRestart: true });
      expect(byKey.get('projectsFolder')?.defaultValue).toBe('/home/me/Development/projects');
      expect(byKey.get('multiplexer')?.choices).toEqual(['herdr', 'hc']);
      expect(byKey.get('giteaToken')).toMatchObject({ secret: true, status: 'set' });
      expect(byKey.get('brainstormApiKey')?.status).toBe('unreadable');
      expect(byKey.get('missionBotToken')?.status).toBe('not-set');
      expect(JSON.stringify(view)).not.toContain('gitea-secret');
      expect(view).toMatchObject({ restartNeeded: false, canRestart: true });
    }).pipe(Effect.provide(layer));
  });

  it.effect('keeps a valid change, cleaned, and says when a restart is needed', () => {
    const { layer, saved } = setup();
    return Effect.gen(function* () {
      const inbound = yield* InstanceSettingsInbound;
      const view = yield* inbound.change({
        values: { giteaUrl: 'http://localhost:3000/', port: '4500', speechModel: null },
        secrets: { giteaToken: ' token ' },
      });
      expect(saved).toHaveLength(1);
      expect(saved[0]?.values).toEqual({
        giteaUrl: 'http://localhost:3000',
        port: '4500',
        speechModel: null,
      });
      const token = saved[0]?.secrets?.giteaToken;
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
          values: { port: 'abc', giteaToken: 'x', nothing: 'y' },
          secrets: { giteaUrl: 'http://x', databaseUrl: 'http://not-postgres' },
        })
        .pipe(Effect.flip);
      const issues = error._tag === 'InvalidInputError' ? error.issues : [];
      expect(issues.map((issue) => issue.field)).toEqual([
        'port',
        'giteaToken',
        'nothing',
        'giteaUrl',
        'databaseUrl',
      ]);
      expect(saved).toEqual([]);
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
});

import {
  defaultOf,
  homeListenerPortIssue,
  INSTANCE_SETTINGS,
  InvalidInputError,
  isInstanceSettingKey,
  isSecretSettingKey,
  validateForgeHost,
  validateSetting,
  type PlainSettingKey,
  type SecretSettingKey,
} from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Redacted from 'effect/Redacted';
import * as Result from 'effect/Result';
import type {
  InstanceSettingDto,
  InstanceSettingsChangeDto,
  InstanceSettingsDto,
  MissionBotTokenDto,
  MissionBotTokensDto,
} from '../dto/instance-settings.dto.js';
import { RestartUnavailableError } from '../errors.js';
import {
  InstanceSettingsOutbound,
  type InstanceSettingsChange,
  type StoredInstanceSettings,
} from '../ports/instance-settings.outbound.port.js';
import { ServerLifecycleOutbound } from '../ports/server-lifecycle.outbound.port.js';

// The instance's settings on the Settings screen (ADR 0028). A change is checked as a whole and
// kept only when every value passes. A secret's value never leaves this use case except towards
// the store.

/** What a setting that needs a restart is, to compare the start with now. */
const restartFingerprint = (stored: StoredInstanceSettings) =>
  JSON.stringify(
    INSTANCE_SETTINGS.filter((setting) => setting.needsRestart).map((setting) => {
      const key = setting.key;
      if (!isSecretSettingKey(key)) return stored.values[key] ?? null;
      const secret = stored.secrets[key];
      return secret === undefined ? null : Redacted.value(secret);
    }),
  );

type FieldIssue = InvalidInputError['issues'][number];

const issue = (field: string, message: string): FieldIssue => ({ field, message });

export const makeInstanceSettings = Effect.gen(function* () {
  const instanceSettingsOutbound = yield* InstanceSettingsOutbound;
  const serverLifecycleOutbound = yield* ServerLifecycleOutbound;
  const atStart = restartFingerprint(yield* instanceSettingsOutbound.current);

  const viewOf = (stored: StoredInstanceSettings): InstanceSettingsDto => ({
    settings: INSTANCE_SETTINGS.map((setting): InstanceSettingDto => {
      const { key } = setting;
      const shared = {
        key,
        group: setting.group,
        kind: setting.kind._tag,
        ...(setting.kind._tag === 'choice' ? { choices: setting.kind.choices } : {}),
        secret: setting.secret,
        needsRestart: setting.needsRestart,
        envName: setting.envName,
        defaultValue: defaultOf(key, instanceSettingsOutbound.home),
      };
      if (isSecretSettingKey(key)) {
        const status = stored.unreadable.includes(key)
          ? 'unreadable'
          : stored.secrets[key] === undefined
            ? 'not-set'
            : 'set';
        return { ...shared, status };
      }
      return { ...shared, value: stored.values[key] };
    }),
    restartNeeded: restartFingerprint(stored) !== atStart,
    canRestart: serverLifecycleOutbound.canRestart,
    problem: stored.problem,
  });

  const read = instanceSettingsOutbound.current.pipe(
    Effect.map(viewOf),
    Effect.withSpan('InstanceSettings.read'),
  );

  /** The checked change, or every issue it has. */
  const checkedChange = (input: InstanceSettingsChangeDto) => {
    const issues: Array<FieldIssue> = [];
    const values: Partial<Record<PlainSettingKey, string | null>> = {};
    const secrets: Partial<Record<SecretSettingKey, Redacted.Redacted<string> | null>> = {};
    const checked = (key: string, raw: string | null, secret: boolean) => {
      if (!isInstanceSettingKey(key)) return issues.push(issue(key, 'There is no such setting.'));
      if (isSecretSettingKey(key) !== secret) {
        return issues.push(
          issue(key, secret ? 'This setting is no secret.' : 'This setting is a secret.'),
        );
      }
      if (raw === null)
        return isSecretSettingKey(key) ? (secrets[key] = null) : (values[key] = null);
      const result = validateSetting(key, raw);
      if (Result.isFailure(result)) return issues.push(...result.failure.issues);
      return isSecretSettingKey(key)
        ? (secrets[key] = Redacted.make(result.success))
        : (values[key] = result.success);
    };
    for (const [key, raw] of Object.entries(input.values ?? {})) checked(key, raw, false);
    for (const [key, raw] of Object.entries(input.secrets ?? {})) checked(key, raw, true);
    return issues.length > 0
      ? Result.fail(new InvalidInputError({ issues }))
      : Result.succeed<InstanceSettingsChange>({ values, secrets });
  };

  const change = (input: InstanceSettingsChangeDto) =>
    Effect.gen(function* () {
      const checked = yield* Effect.fromResult(checkedChange(input));
      const current = (yield* instanceSettingsOutbound.current).values;
      // A value given wins, `null` falls back to the default, nothing keeps the current one.
      const after = (key: 'port' | 'homeListenerPort') => {
        const given = checked.values?.[key];
        return given === undefined ? current[key] : (given ?? undefined);
      };
      const samePort = homeListenerPortIssue(
        after('homeListenerPort'),
        after('port') ?? defaultOf('port', instanceSettingsOutbound.home) ?? '',
      );
      if (samePort !== undefined) return yield* new InvalidInputError({ issues: [samePort] });
      return viewOf(yield* instanceSettingsOutbound.save(checked));
    }).pipe(Effect.withSpan('InstanceSettings.change'));

  const restart = Effect.suspend(() =>
    serverLifecycleOutbound.canRestart
      ? serverLifecycleOutbound.restart
      : Effect.fail(
          new RestartUnavailableError({
            reason: 'No service manager runs this server: restart it by hand.',
          }),
        ),
  ).pipe(Effect.withSpan('InstanceSettings.restart'));

  /** The forge hosts of the mission bot's tokens: each host with a token, set or not readable. */
  const botTokensOf = (stored: StoredInstanceSettings): MissionBotTokensDto => {
    const statusOf = new Map<string, MissionBotTokenDto['status']>();
    for (const host of stored.unreadableBotTokens) statusOf.set(host, 'unreadable');
    for (const host of Object.keys(stored.botTokens)) statusOf.set(host, 'set');
    return {
      hosts: [...statusOf.entries()]
        .map(([host, status]) => ({ host, status }))
        .sort((a, b) => a.host.localeCompare(b.host)),
    };
  };

  const botTokens = instanceSettingsOutbound.current.pipe(
    Effect.map(botTokensOf),
    Effect.withSpan('InstanceSettings.botTokens'),
  );

  const MAX_TOKEN = 500;

  const replaceBotToken = (rawHost: string, rawToken: string) =>
    Effect.gen(function* () {
      const host = validateForgeHost(rawHost);
      const token = rawToken.trim();
      const issues = [
        ...(Result.isFailure(host) ? host.failure.issues : []),
        ...(token === '' || token.length > MAX_TOKEN
          ? [issue('token', `Give the token, at most ${MAX_TOKEN} characters.`)]
          : []),
      ];
      if (issues.length > 0 || Result.isFailure(host)) {
        return yield* new InvalidInputError({ issues });
      }
      const stored = yield* instanceSettingsOutbound.save({
        botTokens: { [host.success]: Redacted.make(token) },
      });
      return botTokensOf(stored);
    }).pipe(Effect.withSpan('InstanceSettings.replaceBotToken'));

  const removeBotToken = (rawHost: string) =>
    Effect.gen(function* () {
      const host = yield* Effect.fromResult(validateForgeHost(rawHost));
      const stored = yield* instanceSettingsOutbound.save({ botTokens: { [host]: null } });
      return botTokensOf(stored);
    }).pipe(Effect.withSpan('InstanceSettings.removeBotToken'));

  return { read, change, restart, botTokens, replaceBotToken, removeBotToken };
});

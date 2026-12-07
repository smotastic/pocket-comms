import {
  defaultOf,
  INSTANCE_SETTINGS,
  InvalidInputError,
  isInstanceSettingKey,
  isSecretSettingKey,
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

  return { read, change, restart };
});

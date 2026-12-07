import { InstanceSettings } from '@pocket-comms/comms-infrastructure';
import * as ConfigProvider from 'effect/ConfigProvider';
import * as Effect from 'effect/Effect';
import { readConfigFile } from './config-file.js';
import { bootstrapConfig } from './config.js';

type Environment = Readonly<Record<string, string | undefined>>;

/** The environment without its unset names. */
const definedOf = (environment: Environment) =>
  Object.fromEntries(
    Object.entries(environment).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );

/**
 * Opens the settings folder the environment names, with the one-time import of the environment
 * and the configuration file (ADR 0028), and logs what the import did. The server, the
 * migration step and the `pocket-comms` command all start here.
 */
export const openSettings = (environment: Environment, home: string) =>
  Effect.gen(function* () {
    const boot = yield* bootstrapConfig.pipe(
      Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: definedOf(environment) }))),
    );
    const file = yield* readConfigFile(environment, home);
    const opened = yield* InstanceSettings.openInstanceSettings({
      folder: boot.settingsDir,
      importFrom: { environment, configFile: file.values },
    });
    yield* InstanceSettings.logOpened(opened);
    return { boot, opened };
  });

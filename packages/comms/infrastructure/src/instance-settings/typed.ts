import type { StoredInstanceSettings } from '@pocket-comms/comms-application';
import { instanceSettingsOf, type InstanceSettings } from '@pocket-comms/comms-domain';
import * as Redacted from 'effect/Redacted';

/** The typed settings of the kept ones, with the defaults below `home`. */
export const typedSettings = (stored: StoredInstanceSettings, home: string): InstanceSettings =>
  instanceSettingsOf(
    stored.values,
    Object.fromEntries(
      Object.entries(stored.secrets).map(([name, value]) => [name, Redacted.value(value)]),
    ),
    home,
    Object.fromEntries(
      Object.entries(stored.botTokens).map(([host, value]) => [host, Redacted.value(value)]),
    ),
  );

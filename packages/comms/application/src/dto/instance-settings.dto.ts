/** One setting as the Settings screen shows it; a secret has a status and never a value. */
export interface InstanceSettingDto {
  readonly key: string;
  readonly group: string;
  readonly kind: string;
  readonly choices?: ReadonlyArray<string> | undefined;
  readonly secret: boolean;
  readonly needsRestart: boolean;
  readonly envName: string;
  readonly value?: string | undefined;
  readonly defaultValue?: string | undefined;
  readonly status?: 'set' | 'not-set' | 'unreadable' | undefined;
}

/** The instance's settings (ADR 0028). */
export interface InstanceSettingsDto {
  readonly settings: ReadonlyArray<InstanceSettingDto>;
  readonly restartNeeded: boolean;
  readonly canRestart: boolean;
  readonly problem?: string | undefined;
}

/** A change the owner sends: a value sets a setting, `null` removes it. */
export interface InstanceSettingsChangeDto {
  readonly values?: Readonly<Record<string, string | null>> | undefined;
  readonly secrets?: Readonly<Record<string, string | null>> | undefined;
}

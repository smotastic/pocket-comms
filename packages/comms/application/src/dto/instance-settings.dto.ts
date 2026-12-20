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

/** The mission bot's token of one forge host (spec 067): only whether it is set. */
export interface MissionBotTokenDto {
  readonly host: string;
  readonly status: 'set' | 'not-set' | 'unreadable';
}

/** The forge hosts a mission bot token can be set for, each with its status. */
export interface MissionBotTokensDto {
  readonly hosts: ReadonlyArray<MissionBotTokenDto>;
}

/** A buddy token by its name and status (spec 070); never the token. */
export interface BuddyTokenDto {
  readonly name: string;
  readonly status: 'set' | 'unreadable';
}

/** Every buddy token, sorted by name. */
export interface BuddyTokensDto {
  readonly names: ReadonlyArray<BuddyTokenDto>;
}

/** A new buddy token, shown this once. */
export interface MadeBuddyTokenDto {
  readonly name: string;
  readonly token: string;
}

/** A tool token by its name and status; never the token. */
export interface ToolTokenDto {
  readonly name: string;
  readonly status: 'set' | 'unreadable';
}

/** Every tool token, sorted by name. */
export interface ToolTokensDto {
  readonly names: ReadonlyArray<ToolTokenDto>;
}

/** A new tool token, shown this once. */
export interface MadeToolTokenDto {
  readonly name: string;
  readonly token: string;
}

/** A change the owner sends: a value sets a setting, `null` removes it. */
export interface InstanceSettingsChangeDto {
  readonly values?: Readonly<Record<string, string | null>> | undefined;
  readonly secrets?: Readonly<Record<string, string | null>> | undefined;
}

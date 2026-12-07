import type { GitHost, MemoryCoreAccess } from '@pocket-comms/comms-domain';

/** What the owner sends to set the memory core (spec 056); no token keeps the saved one. */
export interface MemoryCoreSettingInputDto {
  readonly host: string;
  readonly url: string;
  readonly access: string;
  readonly token?: string | undefined;
}

/** The memory core's setting, its author and its status; never the token. */
export interface MemoryCoreSettingsDto {
  readonly setting:
    | {
        readonly host: GitHost;
        readonly url: string;
        readonly access: MemoryCoreAccess;
        readonly tokenSet: boolean;
      }
    | undefined;
  readonly missionBotAvailable: boolean;
  readonly author: { readonly name: string; readonly email: string } | undefined;
  readonly status: {
    readonly state: 'none' | 'unchecked' | 'connected' | 'failing';
    readonly user?: string | undefined;
    readonly reason?: string | undefined;
    readonly at?: string | undefined;
  };
}

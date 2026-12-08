import type { GitHost, MemoryCoreAccess } from '@pocket-comms/comms-domain';

/**
 * What the owner sends to set the memory core (spec 056); no token keeps the saved one. The
 * access `local` (spec 066) takes no host, URL or token.
 */
export interface MemoryCoreSettingInputDto {
  readonly host?: string | undefined;
  readonly url?: string | undefined;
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
    | { readonly access: 'local' }
    | undefined;
  readonly missionBotAvailable: boolean;
  readonly author: { readonly name: string; readonly email: string } | undefined;
  readonly status: {
    readonly state: 'none' | 'unchecked' | 'connected' | 'failing' | 'local';
    readonly user?: string | undefined;
    readonly reason?: string | undefined;
    readonly at?: string | undefined;
  };
}

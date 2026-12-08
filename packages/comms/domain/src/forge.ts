import type { RemoteRepository } from './issue.js';

// The forge of a planet (spec 067): the git host of its `origin`, Gitea, GitHub or GitLab, which
// Pocket Comms reaches through the forge's CLI as it is logged in on the machine. This module
// only decides; reading the CLIs' logins and ssh's configuration is the adapters'.

export const FORGES = ['gitea', 'github', 'gitlab'] as const;

export type Forge = (typeof FORGES)[number];

/** A repository on a forge: the forge, its host (no port, lower case), the owner and the name. */
export interface ForgeRepository extends RemoteRepository {
  readonly forge: Forge;
}

/** The forge's name as the app shows it. */
export const FORGE_NAMES: Readonly<Record<Forge, string>> = {
  gitea: 'Gitea',
  github: 'GitHub',
  gitlab: 'GitLab',
};

/** The CLI of each forge. */
export const FORGE_CLIS: Readonly<Record<Forge, string>> = {
  gitea: 'tea',
  github: 'gh',
  gitlab: 'glab',
};

/**
 * Whether the forge can upload an image to an issue. GitHub has no API for it: an issue there
 * links the image on the Pocket Comms server instead (spec 067, requirement 11).
 */
export const uploadsImages = (forge: Forge): boolean => forge !== 'github';

/** One login of `tea`: its name, its server's URL and host, and its user. */
export interface TeaLogin {
  readonly name: string;
  readonly url: string;
  readonly host: string;
  readonly user: string;
}

/** A host that `gh` or `glab` is logged in to, and as whom. */
export interface HostLogin {
  readonly host: string;
  readonly user: string;
}

/** What the forge CLIs of the machine are logged in to. */
export interface ForgeLogins {
  readonly tea: { readonly installed: boolean; readonly logins: ReadonlyArray<TeaLogin> };
  readonly gh: { readonly installed: boolean; readonly hosts: ReadonlyArray<HostLogin> };
  readonly glab: { readonly installed: boolean; readonly hosts: ReadonlyArray<HostLogin> };
}

export const NO_LOGINS: ForgeLogins = {
  tea: { installed: false, logins: [] },
  gh: { installed: false, hosts: [] },
  glab: { installed: false, hosts: [] },
};

/** Why a host has no forge Pocket Comms can reach. */
export type NoForgeReason = 'unknown-host' | 'cli-missing' | 'not-logged-in';

/** The forge of a host, or why there is none, with the command that fixes it. */
export type ForgeFinding =
  | {
      readonly _tag: 'Found';
      readonly forge: Forge;
      readonly host: string;
      /** The user the CLI is logged in as. */
      readonly user: string;
      /** For Gitea: the `tea` login of the host and its server's URL. */
      readonly login?: string;
      readonly url?: string;
    }
  | {
      readonly _tag: 'NoForge';
      readonly host: string;
      readonly reason: NoForgeReason;
      readonly message: string;
    };

const INSTALL: Readonly<Record<Forge, string>> = {
  gitea: 'brew install tea',
  github: 'brew install gh',
  gitlab: 'brew install glab',
};

const loginCommand = (forge: Forge, host: string): string => {
  switch (forge) {
    case 'gitea':
      return `tea login add --url https://${host}`;
    case 'github':
      return `gh auth login --hostname ${host}`;
    case 'gitlab':
      return `glab auth login --hostname ${host}`;
  }
};

/** The hosts whose forge their name says. */
const NAMED_HOSTS: Readonly<Record<string, Forge>> = {
  'github.com': 'github',
  'gitlab.com': 'gitlab',
};

const found = (forge: Forge, host: string, logins: ForgeLogins): ForgeFinding | undefined => {
  if (forge === 'gitea') {
    const login = logins.tea.logins.find((each) => each.host === host);
    return login === undefined
      ? undefined
      : { _tag: 'Found', forge, host, user: login.user, login: login.name, url: login.url };
  }
  const hosts = forge === 'github' ? logins.gh.hosts : logins.glab.hosts;
  const login = hosts.find((each) => each.host === host);
  return login === undefined ? undefined : { _tag: 'Found', forge, host, user: login.user };
};

const installed = (forge: Forge, logins: ForgeLogins): boolean =>
  forge === 'gitea'
    ? logins.tea.installed
    : forge === 'github'
      ? logins.gh.installed
      : logins.glab.installed;

/**
 * The forge of `host` (spec 067, requirements 2 to 4): github.com and gitlab.com by their name;
 * any other host by the first CLI, in the order `tea`, `gh`, `glab`, that has a login for it.
 */
export const findForge = (rawHost: string, logins: ForgeLogins): ForgeFinding => {
  const host = rawHost.trim().toLowerCase();
  const named = NAMED_HOSTS[host];
  if (named !== undefined) {
    const name = FORGE_NAMES[named];
    const cli = FORGE_CLIS[named];
    if (!installed(named, logins)) {
      return {
        _tag: 'NoForge',
        host,
        reason: 'cli-missing',
        message: `${host} is ${name}, but ${cli} is not installed on this machine. Install it: ${INSTALL[named]}`,
      };
    }
    return (
      found(named, host, logins) ?? {
        _tag: 'NoForge',
        host,
        reason: 'not-logged-in',
        message: `${host} is ${name}, but ${cli} has no login for it. Log in: ${loginCommand(named, host)}`,
      }
    );
  }
  for (const forge of FORGES) {
    const finding = found(forge, host, logins);
    if (finding !== undefined) return finding;
  }
  return {
    _tag: 'NoForge',
    host,
    reason: 'unknown-host',
    message: `No forge CLI on this machine has a login for ${host}. Log in the CLI of its forge: ${loginCommand('gitea', host)}, ${loginCommand('github', host)} or ${loginCommand('gitlab', host)}`,
  };
};

/** The host name `ssh -G <alias>` prints, in lower case; none when it prints none. */
export const sshHostName = (output: string): string | undefined => {
  const line = output.split('\n').find((each) => /^hostname\s/iu.test(each));
  const host = line
    ?.replace(/^hostname\s+/iu, '')
    .trim()
    .toLowerCase();
  return host === undefined || host === '' ? undefined : host;
};

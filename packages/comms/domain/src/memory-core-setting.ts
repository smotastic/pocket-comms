import type { FieldIssue } from '@pocket-comms/backend-shared';
import * as Result from 'effect/Result';
import { InvalidInputError } from './errors.js';

// The memory core's setting (spec 056): the git host, the repository and the access the owner
// chooses in the app, or a local memory core with no remote (spec 066). The rules here are pure;
// the token is never part of them.

export const GIT_HOSTS = ['gitea', 'github', 'gitlab'] as const;

/** The server software that holds the memory core's repository. */
export type GitHost = (typeof GIT_HOSTS)[number];

export const MEMORY_CORE_ACCESSES = ['token', 'mission-bot'] as const;

/** How Pocket Comms reaches the repository: a token the owner gives, or the mission bot. */
export type MemoryCoreAccess = (typeof MEMORY_CORE_ACCESSES)[number];

/** A memory core on a git host (spec 056). */
export interface RemoteMemoryCoreSetting {
  readonly host: GitHost;
  /** The repository's HTTP or HTTPS clone URL, as the owner gave it. */
  readonly url: string;
  readonly access: MemoryCoreAccess;
}

/** A memory core with no remote: it commits in the state folder and never pushes (spec 066). */
export interface LocalMemoryCoreSetting {
  readonly access: 'local';
}

export type MemoryCoreSetting = RemoteMemoryCoreSetting | LocalMemoryCoreSetting;

/** Whether a setting is the local memory core. */
export const isLocalSetting = (setting: MemoryCoreSetting): setting is LocalMemoryCoreSetting =>
  setting.access === 'local';

/** The author of a local memory core's commits, which have no token user (spec 066, req. 3). */
export const LOCAL_AUTHOR = { name: 'Pocket Comms', email: 'pocket-comms@localhost' } as const;

/** Where a repository lives, read from its clone URL. */
export interface RepositoryAddress {
  /** The server's origin, such as `https://github.com`. */
  readonly server: string;
  /** The server's host name and port, such as `localhost:3000`. */
  readonly serverHost: string;
  /** The owner (or GitLab groups) and the name, such as `smotastic/memory-core`. */
  readonly path: string;
  /** The base of the host's REST API on this server. */
  readonly apiBase: string;
  /** The clone URL in one form: the server, the path and `.git`. */
  readonly cloneUrl: string;
}

const HOST_NAMES: Readonly<Record<GitHost, string>> = {
  gitea: 'Gitea',
  github: 'GitHub',
  gitlab: 'GitLab',
};

/** The name of a git host as the owner reads it, such as `GitHub`. */
export const gitHostName = (host: GitHost): string => HOST_NAMES[host];

const SEGMENT = /^[A-Za-z0-9_.-]+$/u;

const isGitHost = (value: string): value is GitHost => GIT_HOSTS.some((host) => host === value);

const isAccess = (value: string): value is MemoryCoreAccess =>
  MEMORY_CORE_ACCESSES.some((access) => access === value);

const urlIssue = (message: string): FieldIssue => ({ field: 'url', message });

const apiBaseOf = (host: GitHost, url: URL): string => {
  switch (host) {
    case 'gitea':
      return `${url.origin}/api/v1`;
    case 'github':
      return url.hostname === 'github.com' ? 'https://api.github.com' : `${url.origin}/api/v3`;
    case 'gitlab':
      return `${url.origin}/api/v4`;
  }
};

const readAddress = (host: GitHost, raw: string): RepositoryAddress | FieldIssue => {
  const trimmed = raw.trim();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return urlIssue('Give the HTTP or HTTPS clone URL of the repository.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return urlIssue('Give the HTTP or HTTPS clone URL of the repository, not an SSH URL.');
  }
  if (url.username !== '' || url.password !== '') {
    return urlIssue('Leave the user name and the password out of the URL; give the token alone.');
  }
  if (url.search !== '' || url.hash !== '') {
    return urlIssue('Give the clone URL without a query or a fragment.');
  }
  const segments = url.pathname
    .replace(/\/+$/u, '')
    .replace(/\.git$/u, '')
    .split('/')
    .filter((segment) => segment !== '');
  const shapeOk = host === 'gitlab' ? segments.length >= 2 : segments.length === 2;
  if (!shapeOk || segments.some((s) => !SEGMENT.test(s) || s === '.' || s === '..')) {
    return urlIssue(
      host === 'gitlab'
        ? 'Give the URL of a GitLab project, such as https://gitlab.com/group/name.git.'
        : `Give the URL of a ${gitHostName(host)} repository, such as ${url.origin}/owner/name.git.`,
    );
  }
  const path = segments.join('/');
  return {
    server: url.origin,
    serverHost: url.host,
    path,
    apiBase: apiBaseOf(host, url),
    cloneUrl: `${url.origin}/${path}.git`,
  };
};

/** Reads where a repository of `host` lives from its clone URL; an issue names the field `url`. */
export const parseRepositoryUrl = (
  host: GitHost,
  url: string,
): Result.Result<RepositoryAddress, InvalidInputError> => {
  const address = readAddress(host, url);
  return 'field' in address
    ? Result.fail(new InvalidInputError({ issues: [address] }))
    : Result.succeed(address);
};

/** What the instance offers: its own Gitea, and whether it has a mission bot. */
export interface MemoryCoreFacts {
  readonly appGiteaUrl?: string | undefined;
  readonly missionBot: boolean;
}

const originOf = (url: string | undefined): string | undefined => {
  if (url === undefined) return undefined;
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
};

const MISSION_BOT_ONLY_ON_GITEA =
  "The mission bot can be used only for a repository on the app's Gitea.";

/**
 * Checks a setting the owner sends, field by field (spec 056, requirement 1): a known git host, a
 * clone URL of that host, and the mission bot only for a repository on the app's Gitea when the
 * instance has one. Whether a token is needed is the use case's, which knows the saved token.
 */
export const validateMemoryCoreSetting = (
  input: { readonly host: string; readonly url: string; readonly access: string },
  facts: MemoryCoreFacts,
): Result.Result<
  { readonly setting: RemoteMemoryCoreSetting; readonly address: RepositoryAddress },
  InvalidInputError
> => {
  const issues: Array<FieldIssue> = [];
  const host = isGitHost(input.host) ? input.host : undefined;
  if (host === undefined) {
    issues.push({ field: 'host', message: 'Choose Gitea, GitHub or GitLab.' });
  }
  const address = readAddress(host ?? 'gitea', input.url);
  if ('field' in address) issues.push(address);
  const access = isAccess(input.access) ? input.access : undefined;
  if (access === undefined) {
    issues.push({ field: 'access', message: 'Choose a token or the mission bot.' });
  } else if (access === 'mission-bot' && host !== undefined) {
    const appGitea = originOf(facts.appGiteaUrl);
    if (!facts.missionBot) {
      issues.push({ field: 'access', message: 'This instance has no mission bot.' });
    } else if (
      host !== 'gitea' ||
      appGitea === undefined ||
      ('server' in address && address.server !== appGitea)
    ) {
      issues.push({ field: 'access', message: MISSION_BOT_ONLY_ON_GITEA });
    }
  }
  if (issues.length > 0 || host === undefined || access === undefined || 'field' in address) {
    return Result.fail(new InvalidInputError({ issues }));
  }
  return Result.succeed({ setting: { host, url: input.url.trim(), access }, address });
};

/**
 * Checks a local setting the owner sends (spec 066, requirement 16): a repository URL or a token
 * with it is an issue that names the field.
 */
export const validateLocalSetting = (input: {
  readonly host?: string | undefined;
  readonly url?: string | undefined;
  readonly token?: string | undefined;
}): Result.Result<LocalMemoryCoreSetting, InvalidInputError> => {
  const issues: Array<FieldIssue> = [];
  if ((input.url ?? '').trim() !== '') {
    issues.push(urlIssue('A local memory core has no repository URL; leave it out.'));
  }
  if ((input.token ?? '').trim() !== '') {
    issues.push({ field: 'token', message: 'A local memory core needs no token; leave it out.' });
  }
  return issues.length > 0
    ? Result.fail(new InvalidInputError({ issues }))
    : Result.succeed({ access: 'local' });
};

/** The user a token belongs to, as the git host's API gives it. */
export interface GitHostUser {
  readonly id?: number | undefined;
  readonly login: string;
  readonly name?: string | undefined;
  readonly email?: string | undefined;
}

/** Who the memory core's commits are by. */
export interface CommitAuthor {
  readonly name: string;
  readonly email: string;
}

const hostNameOnly = (serverHost: string) => serverHost.replace(/:\d+$/u, '');

/**
 * The commits' author (spec 056, requirement 9): the user's name, else its login, and its email,
 * else the host's no-reply address for that user.
 */
export const commitAuthor = (
  host: GitHost,
  serverHost: string,
  user: GitHostUser,
): CommitAuthor => {
  const name = user.name?.trim() || user.login;
  const given = user.email?.trim() ?? '';
  if (given !== '') return { name, email: given };
  const server = hostNameOnly(serverHost);
  const email =
    host === 'github'
      ? `${user.id === undefined ? '' : `${user.id}+`}${user.login}@users.noreply.${server}`
      : `${user.login}@noreply.${server}`;
  return { name, email };
};

/** The user name a git host takes together with a token over HTTP. */
export const gitUsername = (host: GitHost, login: string): string => {
  switch (host) {
    case 'github':
      return 'x-access-token';
    case 'gitlab':
      return 'oauth2';
    case 'gitea':
      return login;
  }
};

const normalized = (url: string): string => {
  const trimmed = url
    .trim()
    .replace(/\/+$/u, '')
    .replace(/\.git$/u, '');
  try {
    const parsed = new URL(trimmed);
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/u, '');
  } catch {
    return trimmed;
  }
};

/** Whether two clone URLs name one repository, whatever their trailing `.git` or slash. */
export const isSameRepository = (a: string, b: string): boolean => normalized(a) === normalized(b);

/**
 * The memory core's state (spec 056, requirement 18; `local` since spec 066), with the time it was
 * found, when known.
 */
export type MemoryCoreStatus =
  | {
      readonly state: 'none';
      readonly reason?: string | undefined;
      readonly at?: string | undefined;
    }
  | { readonly state: 'unchecked'; readonly at?: string | undefined }
  | { readonly state: 'local'; readonly at?: string | undefined }
  | { readonly state: 'connected'; readonly user: string; readonly at: string }
  | { readonly state: 'failing'; readonly reason: string; readonly at: string };

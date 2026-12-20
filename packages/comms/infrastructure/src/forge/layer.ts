import {
  ForgeNotReachableError,
  ForgeOutbound,
  type PullRequestAddress,
} from '@pocket-comms/comms-application';
import {
  FORGE_CLIS,
  FORGE_NAMES,
  parsePullRequestPath,
  type Forge,
  type ForgeRepository,
  type TeaLogin,
} from '@pocket-comms/comms-domain';
import type * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import { apiCli } from './api.js';
import type { CliRunner } from './cli.js';
import type { Detection } from './detect.js';
import { makeGitea, type ForgeOperations } from './gitea.js';
import { makeGithub } from './github.js';
import { glabConnection, makeGitlab } from './gitlab.js';
import { teaConnection } from './tea.js';

// The forge of every planet (spec 067): the detection says which forge a remote is on, and each
// call goes to the adapter of its repository's forge: Gitea through `tea`, GitHub through `gh`
// and GitLab through `glab`, each as it is logged in on the machine.

export interface ForgeOptions {
  readonly detection: Detection;
  readonly run?: CliRunner;
  /** tea's config file, for an image upload's token; default the one tea reads. */
  readonly teaConfigPath?: string;
  readonly timeout?: Duration.Input;
  readonly uploadTimeout?: Duration.Input;
  readonly diffTimeout?: Duration.Input;
}

const notLoggedIn = (forge: Forge, host: string) =>
  new ForgeNotReachableError({
    reason: `${FORGE_CLIS[forge]} has no login for ${host}; log in with ${FORGE_CLIS[forge]} first.`,
  });

/**
 * The path of a pull request page below a forge's root: `owner/name/pull/<n>` on GitHub and
 * `group/…/name/-/merge_requests/<n>` on GitLab, with the whole namespace as the owner; none
 * for any other page.
 */
export const pullRequestPathOf = (
  forge: 'github' | 'gitlab',
  pathname: string,
): { readonly owner: string; readonly name: string; readonly number: number } | undefined => {
  const pattern =
    forge === 'github'
      ? /^\/([^/]+)\/([^/]+)\/pull\/(\d+)(?:\/[^?#]*)?\/?$/u
      : /^\/((?:[^/]+\/)*[^/]+)\/([^/]+)\/-\/merge_requests\/(\d+)(?:\/[^?#]*)?\/?$/u;
  const match = pattern.exec(pathname);
  if (match === null) return undefined;
  const number = Number(match[3]);
  return Number.isSafeInteger(number) && number > 0
    ? {
        owner: (match[1] ?? '').split('/').map(decodeURIComponent).join('/'),
        name: decodeURIComponent(match[2] ?? ''),
        number,
      }
    : undefined;
};

/**
 * The `tea` login of a host. A repository stored before spec 067 has no host (`''`): it was on
 * the app's one Gitea, which is the only `tea` login.
 */
export const teaLoginOf = (
  host: string,
  logins: ReadonlyArray<TeaLogin>,
): Effect.Effect<TeaLogin, ForgeNotReachableError> => {
  if (host === '') {
    const [only, ...more] = logins;
    return only !== undefined && more.length === 0
      ? Effect.succeed(only)
      : Effect.fail(
          new ForgeNotReachableError({
            reason: `This was stored before Pocket Comms knew its forge's host, and tea has ${logins.length} logins.`,
          }),
        );
  }
  const login = logins.find((each) => each.host === host);
  return login === undefined
    ? Effect.fail(new ForgeNotReachableError({ reason: `tea has no login for ${host}.` }))
    : Effect.succeed(login);
};

export const makeForge = ({
  detection,
  run,
  teaConfigPath,
  timeout,
  uploadTimeout,
  diffTimeout,
}: ForgeOptions): ForgeOutbound['Service'] => {
  const gitea = makeGitea({
    connect: (host) =>
      Effect.flatMap(detection.logins, (logins) => teaLoginOf(host, logins.tea.logins)).pipe(
        Effect.map((login) =>
          teaConnection(login, {
            ...(run === undefined ? {} : { run }),
            ...(teaConfigPath === undefined ? {} : { configPath: teaConfigPath }),
          }),
        ),
      ),
    ...(timeout === undefined ? {} : { timeout }),
    ...(uploadTimeout === undefined ? {} : { uploadTimeout }),
    ...(diffTimeout === undefined ? {} : { diffTimeout }),
  });

  /** A GitHub or GitLab host's API, once its CLI has a login for it. */
  const hostApi = (forge: 'github' | 'gitlab', host: string) =>
    Effect.flatMap(detection.logins, (logins) => {
      const known = (forge === 'github' ? logins.gh.hosts : logins.glab.hosts).some(
        (login) => login.host === host,
      );
      return known
        ? Effect.succeed(
            apiCli({
              program: forge === 'github' ? 'gh' : 'glab',
              forgeName: FORGE_NAMES[forge],
              host,
              ...(run === undefined ? {} : { run }),
            }),
          )
        : Effect.fail(notLoggedIn(forge, host));
    });

  const github = makeGithub({
    connect: (host) => hostApi('github', host),
    ...(timeout === undefined ? {} : { timeout }),
    ...(diffTimeout === undefined ? {} : { diffTimeout }),
  });
  const gitlab = makeGitlab({
    connect: (host) =>
      Effect.map(hostApi('gitlab', host), (api) =>
        glabConnection(host, api, run === undefined ? {} : { run }),
      ),
    ...(timeout === undefined ? {} : { timeout }),
    ...(uploadTimeout === undefined ? {} : { uploadTimeout }),
    ...(diffTimeout === undefined ? {} : { diffTimeout }),
  });
  const adapters: Readonly<Record<Forge, ForgeOperations>> = { gitea, github, gitlab };

  // Each operation goes to the adapter of its repository's forge.
  const routed = <K extends keyof ForgeOperations>(key: K): ForgeOperations[K] =>
    ((repository: ForgeRepository, ...rest: ReadonlyArray<unknown>) =>
      (adapters[repository.forge][key] as (...args: ReadonlyArray<unknown>) => unknown)(
        repository,
        ...rest,
      )) as unknown as ForgeOperations[K];

  const repositoryOf = (remoteUrl: string) => detection.find(remoteUrl);

  const pullRequestOf = (address: string) =>
    Effect.map(detection.logins, (logins): PullRequestAddress => {
      if (!URL.canParse(address)) return { _tag: 'NotAPullRequest' };
      const url = new URL(address);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return { _tag: 'NotAPullRequest' };
      const host = url.hostname.toLowerCase();
      for (const forge of ['github', 'gitlab'] as const) {
        const hosts = forge === 'github' ? logins.gh.hosts : logins.glab.hosts;
        if (!hosts.some((login) => login.host === host)) continue;
        const found = pullRequestPathOf(forge, url.pathname);
        return found === undefined
          ? { _tag: 'NotAPullRequest' }
          : { _tag: 'PullRequest', ref: { forge, host, ...found } };
      }
      const own = logins.tea.logins.filter((login) => login.host === host);
      if (own.length === 0) return { _tag: 'OtherHost' };
      for (const login of own) {
        const base = URL.canParse(login.url) ? new URL(login.url).pathname : '';
        const name = parsePullRequestPath(url.pathname, base);
        if (Option.isSome(name)) {
          return { _tag: 'PullRequest', ref: { forge: 'gitea', host, ...name.value } };
        }
      }
      return { _tag: 'NotAPullRequest' };
    });

  return ForgeOutbound.of({
    repositoryOf,
    refresh: detection.refresh,
    pullRequestOf,
    defaultBranch: routed('defaultBranch'),
    repositoryDescription: routed('repositoryDescription'),
    fileText: routed('fileText'),
    entryNames: routed('entryNames'),
    pushRuns: routed('pushRuns'),
    tagRun: routed('tagRun'),
    commitStatus: routed('commitStatus'),
    openIssues: routed('openIssues'),
    issue: routed('issue'),
    closeIssue: routed('closeIssue'),
    markInProgress: routed('markInProgress'),
    createIssue: routed('createIssue'),
    updateIssue: routed('updateIssue'),
    attachImage: routed('attachImage'),
    pullRequest: routed('pullRequest'),
    pullRequestDiff: routed('pullRequestDiff'),
    pullRequestFiles: routed('pullRequestFiles'),
    // Release firmware comes from a Gitea planet only (spec 071, ADR 0032).
    releases: (repository) =>
      repository.forge === 'gitea' ? gitea.releases(repository) : Effect.succeed([]),
    releaseAsset: (repository, tag, name, maxBytes) =>
      repository.forge === 'gitea'
        ? gitea.releaseAsset(repository, tag, name, maxBytes)
        : Effect.succeed(Option.none()),
  });
};

/** The forge of every planet, as the detection finds it. */
export const layer = (options: ForgeOptions) => Layer.succeed(ForgeOutbound, makeForge(options));

import {
  ForgeNotReachableError,
  ForgeOutbound,
  type PullRequestAddress,
  type RepositoryFinding,
} from '@pocket-comms/comms-application';
import {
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
import type { CliRunner } from './cli.js';
import type { Detection } from './detect.js';
import { makeGitea, type ForgeOperations } from './gitea.js';
import { teaConnection } from './tea.js';

// The forge of every planet (spec 067): the detection says which forge a remote is on, and each
// call goes to the adapter of its repository's forge. Gitea is reached through `tea`; GitHub and
// GitLab are found, but answer that Pocket Comms does not reach them yet, so their planets stay
// at manual until their adapters come.

export interface ForgeOptions {
  readonly detection: Detection;
  readonly run?: CliRunner;
  /** tea's config file, for an image upload's token; default the one tea reads. */
  readonly teaConfigPath?: string;
  readonly timeout?: Duration.Input;
  readonly uploadTimeout?: Duration.Input;
  readonly diffTimeout?: Duration.Input;
}

const notYet = (forge: Forge) =>
  new ForgeNotReachableError({ reason: `Pocket Comms does not reach ${FORGE_NAMES[forge]} yet.` });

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

  // Each operation goes to the adapter of its repository's forge.
  const routed = <K extends keyof ForgeOperations>(key: K): ForgeOperations[K] =>
    ((repository: ForgeRepository, ...rest: ReadonlyArray<unknown>) =>
      repository.forge === 'gitea'
        ? (gitea[key] as (...args: ReadonlyArray<unknown>) => unknown)(repository, ...rest)
        : Effect.fail(notYet(repository.forge))) as unknown as ForgeOperations[K];

  const repositoryOf = (remoteUrl: string) =>
    Effect.map(detection.find(remoteUrl), (finding): RepositoryFinding => {
      if (finding._tag === 'NoForge' || finding.repository.forge === 'gitea') return finding;
      const { forge, host } = finding.repository;
      return {
        _tag: 'NoForge',
        host,
        reason: 'not-supported-yet',
        message: `${host} is ${FORGE_NAMES[forge]}, which Pocket Comms does not reach yet; the planet stays at manual.`,
      };
    });

  const pullRequestOf = (address: string) =>
    Effect.map(detection.logins, (logins): PullRequestAddress => {
      if (!URL.canParse(address)) return { _tag: 'NotAPullRequest' };
      const url = new URL(address);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return { _tag: 'NotAPullRequest' };
      const host = url.hostname.toLowerCase();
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
  });
};

/** The forge of every planet, as the detection finds it. */
export const layer = (options: ForgeOptions) => Layer.succeed(ForgeOutbound, makeForge(options));

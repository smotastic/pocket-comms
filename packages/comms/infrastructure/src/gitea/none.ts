import {
  GiteaNotConfiguredError,
  GiteaOutbound,
  type PullRequestAddress,
} from '@pocket-comms/comms-application';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';

// An instance without a forge (spec 044, ADR 0025): no remote is on the app's Gitea, so every
// planet is on an unsupported forge and stays at manual, and every call answers as a Gitea that
// is not configured.

const notConfigured = () => Effect.fail(new GiteaNotConfiguredError());

const pullRequestOf = (address: string): PullRequestAddress => {
  if (!URL.canParse(address)) return { _tag: 'NotAPullRequest' };
  const { protocol } = new URL(address);
  return protocol === 'http:' || protocol === 'https:'
    ? { _tag: 'OtherHost' }
    : { _tag: 'NotAPullRequest' };
};

export const layerNone = Layer.succeed(GiteaOutbound)(
  GiteaOutbound.of({
    repositoryOf: () => Option.none(),
    defaultBranch: notConfigured,
    fileText: notConfigured,
    entryNames: notConfigured,
    pushRuns: notConfigured,
    tagRun: notConfigured,
    commitStatus: notConfigured,
    openIssues: notConfigured,
    issue: notConfigured,
    closeIssue: notConfigured,
    markInProgress: notConfigured,
    createIssue: notConfigured,
    updateIssue: notConfigured,
    pullRequestOf,
    pullRequest: notConfigured,
    pullRequestDiff: notConfigured,
    pullRequestFiles: notConfigured,
    attachImage: notConfigured,
  }),
);

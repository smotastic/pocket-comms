import {
  type CommitStatus,
  ForgeNotReachableError,
  ForgeUnavailableError,
  IssueNotFoundError,
  PullRequestNotFoundError,
} from '@pocket-comms/comms-application';
import {
  IN_PROGRESS_LABEL,
  IN_PROGRESS_LABEL_STYLE,
  isInProgressLabel,
  pullRequestState,
  type ChangedFile,
  type ChangedFileKind,
  type CiRun,
  type ForgeRepository,
  type Issue,
  type IssueText,
  type PullRequestRef,
} from '@pocket-comms/comms-domain';
import type * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import type { ApiAnswer, ApiConnection, ApiMethod } from './api.js';
import type { ForgeOperations } from './gitea.js';

// GitHub's REST API through `gh api` as `gh` is logged in on the machine (spec 067), for
// github.com and GitHub Enterprise alike. It does what the Gitea adapter does, with GitHub's
// shapes: Actions runs and check runs for CI, `pull_request` entries left out of the issues.
// GitHub has no API to upload an image to an issue: the brainstorm links its images instead
// (requirement 11), so `attachImage` is never called for GitHub and refuses when it is.

export interface GithubOptions {
  /** The API of a host as `gh` reaches it; fails when `gh` cannot. */
  readonly connect: (host: string) => Effect.Effect<ApiConnection, ForgeNotReachableError>;
  /** How long one request may take. Default 30 seconds. */
  readonly timeout?: Duration.Input;
  /** How long reading a pull request's diff may take. Default 30 seconds. */
  readonly diffTimeout?: Duration.Input;
}

const PAGE_SIZE = 50;
const MAX_ISSUES = 500;
const MAX_LABEL_PAGES = 10;
/** GitHub lists at most this many changed files of a pull request. */
const MAX_FILES = 3000;
const FILES_PAGE = 100;
const MAX_FILE_BYTES = 256 * 1024;
const RUNS_PAGE = 20;
const TAG_RUNS_PAGE = 50;
const RAW = 'application/vnd.github.raw+json';
const DIFF = 'application/vnd.github.diff';

const NullableString = Schema.optional(Schema.NullOr(Schema.String));

const GithubIssue = Schema.Struct({
  number: Schema.Int,
  title: Schema.String,
  body: NullableString,
  state: Schema.String,
  html_url: Schema.String,
  updated_at: Schema.String,
  labels: Schema.optional(Schema.NullOr(Schema.Array(Schema.Struct({ name: Schema.String })))),
  pull_request: Schema.optional(Schema.NullOr(Schema.Unknown)),
});
const decodeIssue = Schema.decodeUnknownEffect(GithubIssue);
const decodeIssues = Schema.decodeUnknownEffect(Schema.Array(GithubIssue));
const decodeRepository = Schema.decodeUnknownEffect(
  Schema.Struct({ default_branch: Schema.String }),
);
const decodeDescription = Schema.decodeUnknownEffect(
  Schema.Struct({ description: Schema.optional(Schema.NullOr(Schema.String)) }),
);
const GithubEntry = Schema.Struct({ name: Schema.String });
const decodeEntries = Schema.decodeUnknownEffect(
  Schema.Union([Schema.Array(GithubEntry), GithubEntry]),
);
const GithubRun = Schema.Struct({
  status: Schema.String,
  conclusion: NullableString,
  path: NullableString,
  head_branch: NullableString,
});
const decodeRuns = Schema.decodeUnknownEffect(
  Schema.Struct({ workflow_runs: Schema.NullOr(Schema.Array(GithubRun)) }),
);
const decodeRef = Schema.decodeUnknownEffect(
  Schema.Struct({ object: Schema.Struct({ sha: Schema.String, type: Schema.String }) }),
);
const decodeCombined = Schema.decodeUnknownEffect(
  Schema.Struct({
    state: Schema.optional(Schema.String),
    statuses: Schema.optional(
      Schema.NullOr(
        Schema.Array(Schema.Struct({ state: Schema.String, target_url: NullableString })),
      ),
    ),
  }),
);
const decodeCheckRuns = Schema.decodeUnknownEffect(
  Schema.Struct({
    check_runs: Schema.Array(
      Schema.Struct({
        status: Schema.String,
        conclusion: NullableString,
        html_url: NullableString,
      }),
    ),
  }),
);
const GithubLabel = Schema.Struct({ name: Schema.String });
const decodeLabels = Schema.decodeUnknownEffect(Schema.Array(GithubLabel));
const decodePullRequest = Schema.decodeUnknownEffect(
  Schema.Struct({
    title: Schema.String,
    state: Schema.String,
    merged: Schema.optional(Schema.NullOr(Schema.Boolean)),
    merge_commit_sha: NullableString,
    html_url: Schema.String,
  }),
);
const GithubFile = Schema.Struct({
  filename: Schema.String,
  previous_filename: NullableString,
  status: Schema.String,
  additions: Schema.Int,
  deletions: Schema.Int,
});
const decodeFiles = Schema.decodeUnknownEffect(Schema.Array(GithubFile));

// GitHub says `removed` for a deleted file, and `modified`, `changed`, `copied` or `unchanged`
// for the rest.
const FILE_KINDS: Readonly<Record<string, ChangedFileKind>> = {
  added: 'added',
  removed: 'deleted',
  renamed: 'renamed',
};

/** The check run conclusions that fail a commit; `neutral` and `skipped` do not. */
const FAILED_CONCLUSIONS: ReadonlySet<string> = new Set([
  'failure',
  'timed_out',
  'cancelled',
  'action_required',
  'startup_failure',
]);
const FAILED_STATES: ReadonlySet<string> = new Set(['failure', 'error']);

const toIssue = (issue: typeof GithubIssue.Type): Issue => ({
  number: issue.number,
  title: issue.title,
  body: issue.body ?? '',
  labels: (issue.labels ?? []).map((label) => label.name),
  updatedAt: Date.parse(issue.updated_at),
  url: issue.html_url,
  state: issue.state === 'open' ? 'open' : 'closed',
  pull: issue.pull_request !== undefined && issue.pull_request !== null,
});

const toRun = (run: typeof GithubRun.Type): CiRun => ({
  status: run.status,
  ...(run.conclusion === undefined || run.conclusion === null
    ? {}
    : { conclusion: run.conclusion }),
});

const toChangedFile = (file: typeof GithubFile.Type): ChangedFile => {
  const kind = FILE_KINDS[file.status] ?? 'modified';
  const previous = file.previous_filename ?? undefined;
  return {
    path: file.filename,
    ...(kind === 'renamed' && previous !== undefined && previous !== ''
      ? { previousPath: previous }
      : {}),
    kind,
    additions: file.additions,
    deletions: file.deletions,
    // The file list carries no lines; it stands in for a diff too large to read.
    shown: { kind: 'too-large' },
  };
};

/** The forge operations of GitHub, each on the GitHub of its repository's host. */
export const makeGithub = ({
  connect,
  timeout = '30 seconds',
  diffTimeout = '30 seconds',
}: GithubOptions): ForgeOperations => {
  const unavailable = (reason: string) => new ForgeUnavailableError({ reason });
  const unknownShape = () => unavailable('GitHub answered in an unknown shape.');

  /** One request; a `404` is `undefined`, so the caller names what was missing. */
  const send = (
    connection: ApiConnection,
    method: ApiMethod,
    path: string,
    options: {
      readonly body?: unknown;
      readonly accept?: string;
      readonly maxBytes?: number;
      readonly deadline?: Duration.Input;
    } = {},
  ) =>
    Effect.gen(function* () {
      const answer = yield* connection.request(method, path, {
        deadline: options.deadline ?? timeout,
        ...(options.body === undefined ? {} : { body: options.body }),
        ...(options.accept === undefined ? {} : { accept: options.accept }),
        ...(options.maxBytes === undefined ? {} : { maxBytes: options.maxBytes }),
      });
      if ('tooLarge' in answer) return answer;
      if (answer.status === 404) return undefined;
      if (answer.status === 401 || answer.status === 403) {
        return yield* unavailable(`GitHub refused gh's login (${answer.status}).`);
      }
      if (answer.status >= 400) return yield* unavailable(`GitHub answered ${answer.status}.`);
      return answer;
    });

  const parsed = (answer: ApiAnswer) =>
    Effect.try({
      try: (): unknown => JSON.parse(answer.body.toString('utf-8')),
      catch: unknownShape,
    });

  const get = (connection: ApiConnection, path: string) =>
    Effect.gen(function* () {
      const answer = yield* send(connection, 'GET', path);
      if (answer === undefined) return undefined;
      if ('tooLarge' in answer)
        return yield* unavailable('GitHub answered more than Pocket Comms reads.');
      return yield* parsed(answer);
    });

  const repositoryPath = ({ owner, name }: { readonly owner: string; readonly name: string }) =>
    `repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
  // A path's segments are encoded one by one, so its slashes stay.
  const filePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');
  const noRepository = (repository: ForgeRepository, what: 'read' | 'write to') =>
    unavailable(
      `GitHub has no repository ${repository.owner}/${repository.name}, or gh's login cannot ${what} it.`,
    );

  const defaultBranch = (repository: ForgeRepository) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const answer = yield* get(c, repositoryPath(repository));
      if (answer === undefined) return Option.none<string>();
      const decoded = yield* decodeRepository(answer).pipe(Effect.mapError(unknownShape));
      return Option.some(decoded.default_branch);
    }).pipe(Effect.withSpan('GitHub.defaultBranch'));

  /** The repository's description on the forge; none when it is empty or cannot be read. */
  const repositoryDescription = (repository: ForgeRepository) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const answer = yield* get(c, repositoryPath(repository));
      if (answer === undefined) return Option.none<string>();
      const decoded = yield* decodeDescription(answer).pipe(Effect.mapError(unknownShape));
      const description = decoded.description?.trim() ?? '';
      return description === '' ? Option.none<string>() : Option.some(description);
    }).pipe(Effect.withSpan('GitHub.repositoryDescription'));

  const fileText = (repository: ForgeRepository, ref: string, path: string) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const answer = yield* send(
        c,
        'GET',
        `${repositoryPath(repository)}/contents/${filePath(path)}?ref=${encodeURIComponent(ref)}`,
        { accept: RAW, maxBytes: MAX_FILE_BYTES },
      );
      if (answer === undefined) return Option.none<string>();
      if ('tooLarge' in answer) {
        return yield* unavailable(`${path} on ${ref} is longer than GitHub reads for preflight.`);
      }
      return Option.some(answer.body.toString('utf-8'));
    }).pipe(Effect.withSpan('GitHub.fileText'));

  const entryNames = (repository: ForgeRepository, ref: string, path: string) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const answer = yield* get(
        c,
        `${repositoryPath(repository)}/contents/${filePath(path)}?ref=${encodeURIComponent(ref)}`,
      );
      if (answer === undefined) return [];
      const decoded = yield* decodeEntries(answer).pipe(Effect.mapError(unknownShape));
      const entries: ReadonlyArray<{ readonly name: string }> =
        'name' in decoded ? [decoded] : decoded;
      return entries.map((entry) => entry.name);
    }).pipe(Effect.withSpan('GitHub.entryNames'));

  const pushRuns = (repository: ForgeRepository, branch: string) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const query = `branch=${encodeURIComponent(branch)}&event=push&per_page=${RUNS_PAGE}`;
      const answer = yield* get(c, `${repositoryPath(repository)}/actions/runs?${query}`);
      if (answer === undefined) return Option.none<ReadonlyArray<CiRun>>();
      const decoded = yield* decodeRuns(answer).pipe(Effect.mapError(unknownShape));
      return Option.some<ReadonlyArray<CiRun>>((decoded.workflow_runs ?? []).map(toRun));
    }).pipe(Effect.withSpan('GitHub.pushRuns'));

  /** The commit a tag names; an annotated tag is followed to its commit. */
  const tagCommit = (c: ApiConnection, repository: ForgeRepository, tag: string) =>
    Effect.gen(function* () {
      const ref = yield* get(c, `${repositoryPath(repository)}/git/ref/tags/${filePath(tag)}`);
      if (ref === undefined) return undefined;
      const { object } = yield* decodeRef(ref).pipe(Effect.mapError(unknownShape));
      if (object.type !== 'tag') return object.sha;
      const annotated = yield* get(c, `${repositoryPath(repository)}/git/tags/${object.sha}`);
      if (annotated === undefined) return undefined;
      const decoded = yield* decodeRef(annotated).pipe(Effect.mapError(unknownShape));
      return decoded.object.sha;
    });

  // GitHub names a run's workflow by its file, such as `.github/workflows/release.yml`, and a tag
  // push's run by the tag as its `head_branch`. It is looked for among the runs of the tag's
  // commit, as on Gitea (issue 142).
  const tagRun = (repository: ForgeRepository, workflow: string, tag: string) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const sha = yield* tagCommit(c, repository, tag);
      if (sha === undefined) return Option.none<CiRun>();
      const query = `event=push&head_sha=${encodeURIComponent(sha)}&per_page=${TAG_RUNS_PAGE}`;
      const answer = yield* get(c, `${repositoryPath(repository)}/actions/runs?${query}`);
      if (answer === undefined) return Option.none<CiRun>();
      const decoded = yield* decodeRuns(answer).pipe(Effect.mapError(unknownShape));
      const run = (decoded.workflow_runs ?? []).find(
        (each) =>
          each.head_branch === tag &&
          (each.path === workflow || (each.path ?? '').endsWith(`/${workflow}`)),
      );
      return run === undefined ? Option.none<CiRun>() : Option.some(toRun(run));
    }).pipe(Effect.withSpan('GitHub.tagRun'));

  // GitHub keeps CI in two places: the statuses of the commit (older integrations) and its check
  // runs (GitHub Actions). A failed one of either fails the commit, its page the failed run; once
  // every one is done without a failure, and there is at least one, the commit passed.
  const commitStatus = (repository: ForgeRepository, sha: string) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const commit = `${repositoryPath(repository)}/commits/${encodeURIComponent(sha)}`;
      const [combinedAnswer, checksAnswer] = yield* Effect.all(
        [get(c, `${commit}/status`), get(c, `${commit}/check-runs?per_page=100`)],
        { concurrency: 'unbounded' },
      );
      if (combinedAnswer === undefined && checksAnswer === undefined) {
        return Option.none<CommitStatus>();
      }
      const combined =
        combinedAnswer === undefined
          ? { state: undefined, statuses: [] }
          : yield* decodeCombined(combinedAnswer).pipe(Effect.mapError(unknownShape));
      const checks =
        checksAnswer === undefined
          ? []
          : (yield* decodeCheckRuns(checksAnswer).pipe(Effect.mapError(unknownShape))).check_runs;
      const statuses = combined.statuses ?? [];
      const failedStatus = statuses.find((status) => FAILED_STATES.has(status.state));
      const failedCheck = checks.find((check) => FAILED_CONCLUSIONS.has(check.conclusion ?? ''));
      if (failedStatus !== undefined || failedCheck !== undefined) {
        const failedRun = failedCheck?.html_url ?? failedStatus?.target_url ?? undefined;
        return Option.some<CommitStatus>(
          failedRun === undefined || failedRun === null || failedRun === ''
            ? { state: 'failure' }
            : { state: 'failure', failedRun },
        );
      }
      const any = statuses.length > 0 || checks.length > 0;
      const done =
        statuses.every((status) => status.state === 'success') &&
        checks.every((check) => check.status === 'completed');
      return Option.some<CommitStatus>({ state: any && done ? 'success' : 'pending' });
    }).pipe(Effect.withSpan('GitHub.commitStatus'));

  // GitHub lists pull requests among the issues; they are left out, as Gitea's `type=issues` does.
  const openIssues = (repository: ForgeRepository) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const issues: Array<Issue> = [];
      for (let page = 1; issues.length < MAX_ISSUES; page += 1) {
        const query = `state=open&per_page=${PAGE_SIZE}&page=${page}`;
        const answer = yield* get(c, `${repositoryPath(repository)}/issues?${query}`);
        if (answer === undefined) return yield* noRepository(repository, 'read');
        const decoded = yield* decodeIssues(answer).pipe(Effect.mapError(unknownShape));
        issues.push(...decoded.map(toIssue).filter((each) => !each.pull));
        if (decoded.length < PAGE_SIZE) break;
      }
      return issues.slice(0, MAX_ISSUES);
    }).pipe(
      Effect.withSpan('GitHub.openIssues', {
        attributes: { owner: repository.owner, repository: repository.name },
      }),
    );

  const issue = (repository: ForgeRepository, number: number) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const answer = yield* get(c, `${repositoryPath(repository)}/issues/${number}`);
      if (answer === undefined) return yield* new IssueNotFoundError({ number });
      return toIssue(yield* decodeIssue(answer).pipe(Effect.mapError(unknownShape)));
    }).pipe(
      Effect.withSpan('GitHub.issue', {
        attributes: { owner: repository.owner, repository: repository.name, number },
      }),
    );

  /** A change of one issue whose answer the app does not need. */
  const patchIssue = (repository: ForgeRepository, number: number, body: unknown) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const answer = yield* send(c, 'PATCH', `${repositoryPath(repository)}/issues/${number}`, {
        body,
      });
      if (answer === undefined) return yield* new IssueNotFoundError({ number });
    });

  // The body sets the state only, so no other field of the issue changes.
  const closeIssue = (repository: ForgeRepository, number: number) =>
    patchIssue(repository, number, { state: 'closed' }).pipe(
      Effect.withSpan('GitHub.closeIssue', {
        attributes: { owner: repository.owner, repository: repository.name, number },
      }),
    );

  const updateIssue = (repository: ForgeRepository, number: number, { title, body }: IssueText) =>
    patchIssue(repository, number, { title, body }).pipe(
      Effect.withSpan('GitHub.updateIssue', {
        attributes: { owner: repository.owner, repository: repository.name, number },
      }),
    );

  const createIssue = (
    repository: ForgeRepository,
    { title, body }: { readonly title: string; readonly body: string },
  ) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const answer = yield* send(c, 'POST', `${repositoryPath(repository)}/issues`, {
        body: { title, body },
      });
      if (answer === undefined || 'tooLarge' in answer) {
        return yield* noRepository(repository, 'write to');
      }
      const created = yield* parsed(answer).pipe(
        Effect.flatMap((json) => decodeIssue(json).pipe(Effect.mapError(unknownShape))),
      );
      return { number: created.number, url: created.html_url };
    }).pipe(
      Effect.withSpan('GitHub.createIssue', {
        attributes: { owner: repository.owner, repository: repository.name },
      }),
    );

  // The name of the repository's in-progress label, found in any case or else created. GitHub
  // names a label's colour without `#`.
  const inProgressLabel = (c: ApiConnection, repository: ForgeRepository) =>
    Effect.gen(function* () {
      for (let page = 1; page <= MAX_LABEL_PAGES; page += 1) {
        const answer = yield* get(
          c,
          `${repositoryPath(repository)}/labels?per_page=${PAGE_SIZE}&page=${page}`,
        );
        if (answer === undefined) return yield* noRepository(repository, 'read');
        const labels = yield* decodeLabels(answer).pipe(Effect.mapError(unknownShape));
        const found = labels.find((label) => isInProgressLabel(label.name));
        if (found !== undefined) return found.name;
        if (labels.length < PAGE_SIZE) break;
      }
      const created = yield* send(c, 'POST', `${repositoryPath(repository)}/labels`, {
        body: {
          name: IN_PROGRESS_LABEL,
          color: IN_PROGRESS_LABEL_STYLE.color.replace(/^#/u, ''),
          description: IN_PROGRESS_LABEL_STYLE.description,
        },
      });
      if (created === undefined) return yield* noRepository(repository, 'write to');
      return IN_PROGRESS_LABEL;
    });

  // Adding with `POST` keeps the issue's other labels; a `PUT` would replace them.
  const markInProgress = (repository: ForgeRepository, number: number) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const label = yield* inProgressLabel(c, repository);
      const answer = yield* send(
        c,
        'POST',
        `${repositoryPath(repository)}/issues/${number}/labels`,
        {
          body: { labels: [label] },
        },
      );
      if (answer === undefined) return yield* new IssueNotFoundError({ number });
    }).pipe(
      Effect.withSpan('GitHub.markInProgress', {
        attributes: { owner: repository.owner, repository: repository.name, number },
      }),
    );

  const attachImage = () =>
    Effect.fail(unavailable('GitHub has no API to upload an image to an issue.'));

  const pullRequestPath = ({ owner, name, number }: PullRequestRef) =>
    `${repositoryPath({ owner, name })}/pulls/${number}`;
  const pullRequestSpan = (span: string, ref: PullRequestRef) =>
    Effect.withSpan(`GitHub.${span}`, {
      attributes: { owner: ref.owner, repository: ref.name, number: ref.number },
    });
  const notFound = (ref: PullRequestRef) =>
    new PullRequestNotFoundError({ owner: ref.owner, name: ref.name, number: ref.number });

  const pullRequest = (ref: PullRequestRef) =>
    Effect.gen(function* () {
      const c = yield* connect(ref.host);
      const answer = yield* get(c, pullRequestPath(ref));
      if (answer === undefined) return yield* notFound(ref);
      const decoded = yield* decodePullRequest(answer).pipe(Effect.mapError(unknownShape));
      const state = pullRequestState(decoded.state, decoded.merged === true);
      return {
        title: decoded.title,
        state,
        url: decoded.html_url,
        // Spec 046: an empty or missing merge commit names none.
        ...(state === 'merged' &&
        typeof decoded.merge_commit_sha === 'string' &&
        decoded.merge_commit_sha !== ''
          ? { mergeCommit: decoded.merge_commit_sha }
          : {}),
      };
    }).pipe(pullRequestSpan('pullRequest', ref));

  const pullRequestDiff = (ref: PullRequestRef, maxBytes: number) =>
    Effect.gen(function* () {
      const c = yield* connect(ref.host);
      const answer = yield* send(c, 'GET', pullRequestPath(ref), {
        accept: DIFF,
        maxBytes,
        deadline: diffTimeout,
      });
      if (answer === undefined) return yield* notFound(ref);
      if ('tooLarge' in answer) return Option.none<string>();
      return Option.some(answer.body.toString('utf-8'));
    }).pipe(pullRequestSpan('pullRequestDiff', ref));

  const pullRequestFiles = (ref: PullRequestRef) =>
    Effect.gen(function* () {
      const c = yield* connect(ref.host);
      const files: Array<ChangedFile> = [];
      for (let page = 1; files.length < MAX_FILES; page += 1) {
        const answer = yield* get(
          c,
          `${pullRequestPath(ref)}/files?per_page=${FILES_PAGE}&page=${page}`,
        );
        if (answer === undefined) return yield* notFound(ref);
        const decoded = yield* decodeFiles(answer).pipe(Effect.mapError(unknownShape));
        files.push(...decoded.map(toChangedFile));
        if (decoded.length < FILES_PAGE) break;
      }
      return files.slice(0, MAX_FILES);
    }).pipe(pullRequestSpan('pullRequestFiles', ref));

  return {
    defaultBranch,
    repositoryDescription,
    fileText,
    entryNames,
    pushRuns,
    tagRun,
    commitStatus,
    openIssues,
    issue,
    closeIssue,
    markInProgress,
    createIssue,
    updateIssue,
    attachImage,
    pullRequest,
    pullRequestDiff,
    pullRequestFiles,
  };
};

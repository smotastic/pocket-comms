import {
  type CommitStatus,
  ForgeNotReachableError,
  ForgeUnavailableError,
  IssueNotFoundError,
  PullRequestNotFoundError,
  type IssueImage,
} from '@pocket-comms/comms-application';
import {
  IN_PROGRESS_LABEL,
  IN_PROGRESS_LABEL_STYLE,
  isInProgressLabel,
  type ChangedFile,
  type ChangedFileKind,
  type CiRun,
  type ForgeRepository,
  type ImageKind,
  type Issue,
  type IssueText,
  type PullRequestRef,
  type PullRequestState,
} from '@pocket-comms/comms-domain';
import type * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import type { ApiAnswer, ApiConnection, ApiMethod } from './api.js';
import { runCli, type CliRunner } from './cli.js';
import type { ForgeOperations } from './gitea.js';

// GitLab's REST API (`/api/v4`) through `glab api` as `glab` is logged in on the machine (spec
// 067), for gitlab.com and a self-hosted GitLab alike. A project is named by its path, `owner/name`,
// encoded as one segment. GitLab calls an issue's number its `iid`, a pull request a merge
// request, and CI its pipelines; the in-progress label is added with `add_labels`, which keeps the
// issue's other labels. `glab api` sends only JSON, so an image upload reads the login's token
// with `glab config get token` and sends that one multipart request itself; the token never
// reaches a log, an error or an answer.

/** One GitLab host as `glab` reaches it: its API, and its multipart uploads. */
export interface GitlabConnection extends ApiConnection {
  readonly upload: (
    path: string,
    form: FormData,
    deadline: Duration.Input,
  ) => Effect.Effect<ApiAnswer, ForgeUnavailableError>;
}

export interface GitlabOptions {
  /** The API of a host as `glab` reaches it; fails when `glab` cannot. */
  readonly connect: (host: string) => Effect.Effect<GitlabConnection, ForgeNotReachableError>;
  /** How long one request may take. Default 30 seconds. */
  readonly timeout?: Duration.Input;
  /** How long one image upload may take. Default 60 seconds. */
  readonly uploadTimeout?: Duration.Input;
  /** How long reading a merge request's diff may take. Default 30 seconds. */
  readonly diffTimeout?: Duration.Input;
}

const PAGE_SIZE = 50;
const MAX_ISSUES = 500;
const MAX_LABEL_PAGES = 10;
const MAX_FILES = 3000;
const DIFFS_PAGE = 100;
const MAX_FILE_BYTES = 256 * 1024;
const RUNS_PAGE = 20;
const STATUS_PAGE = 100;

const NullableString = Schema.optional(Schema.NullOr(Schema.String));

const GitlabIssue = Schema.Struct({
  iid: Schema.Int,
  title: Schema.String,
  description: NullableString,
  state: Schema.String,
  web_url: Schema.String,
  updated_at: Schema.String,
  labels: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))),
});
const decodeIssue = Schema.decodeUnknownEffect(GitlabIssue);
const decodeIssues = Schema.decodeUnknownEffect(Schema.Array(GitlabIssue));
const decodeProject = Schema.decodeUnknownEffect(Schema.Struct({ default_branch: NullableString }));
const decodeDescription = Schema.decodeUnknownEffect(
  Schema.Struct({ description: NullableString }),
);
const decodeTree = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ name: Schema.String })));
const decodeFile = Schema.decodeUnknownEffect(Schema.Struct({ file_name: Schema.String }));
const decodePipelines = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ status: Schema.String })),
);
const decodeStatuses = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      status: Schema.String,
      target_url: NullableString,
      allow_failure: Schema.optional(Schema.NullOr(Schema.Boolean)),
    }),
  ),
);
const decodeLabels = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ name: Schema.String })),
);
const decodeMergeRequest = Schema.decodeUnknownEffect(
  Schema.Struct({
    title: Schema.String,
    state: Schema.String,
    merge_commit_sha: NullableString,
    squash_commit_sha: NullableString,
    web_url: Schema.String,
  }),
);
const GitlabDiff = Schema.Struct({
  old_path: Schema.String,
  new_path: Schema.String,
  diff: Schema.String,
  new_file: Schema.Boolean,
  renamed_file: Schema.Boolean,
  deleted_file: Schema.Boolean,
});
const decodeDiffs = Schema.decodeUnknownEffect(Schema.Array(GitlabDiff));
const decodeUpload = Schema.decodeUnknownEffect(
  Schema.Struct({ url: Schema.String, full_path: NullableString }),
);

const MEDIA_TYPES: Record<ImageKind, string> = { jpeg: 'image/jpeg', png: 'image/png' };

// A pipeline's or job's status as a CI run: GitLab's statuses before the end mean it is going.
const ENDED: Readonly<Record<string, string>> = {
  success: 'success',
  failed: 'failure',
  canceled: 'cancelled',
  skipped: 'skipped',
};

const toRun = (status: string): CiRun => {
  const conclusion = ENDED[status];
  return conclusion === undefined ? { status } : { status: 'completed', conclusion };
};

const toIssue = (issue: typeof GitlabIssue.Type): Issue => ({
  number: issue.iid,
  title: issue.title,
  body: issue.description ?? '',
  labels: [...(issue.labels ?? [])],
  updatedAt: Date.parse(issue.updated_at),
  url: issue.web_url,
  state: issue.state === 'opened' ? 'open' : 'closed',
  // GitLab lists merge requests apart from issues.
  pull: false,
});

const mergeRequestState = (state: string): PullRequestState =>
  state === 'merged' ? 'merged' : state === 'opened' ? 'open' : 'closed';

/** A file of a merge request's diffs as a changed file, its lines counted from its diff. */
const toChangedFile = (file: typeof GitlabDiff.Type): ChangedFile => {
  const kind: ChangedFileKind = file.new_file
    ? 'added'
    : file.deleted_file
      ? 'deleted'
      : file.renamed_file
        ? 'renamed'
        : 'modified';
  let additions = 0;
  let deletions = 0;
  for (const line of file.diff.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++')) additions += 1;
    if (line.startsWith('-') && !line.startsWith('---')) deletions += 1;
  }
  return {
    path: file.new_path,
    ...(kind === 'renamed' ? { previousPath: file.old_path } : {}),
    kind,
    additions,
    deletions,
    shown: { kind: 'too-large' },
  };
};

/** A merge request's file as a unified diff with git's headers, as Gitea's and GitHub's are. */
const unifiedDiff = (file: typeof GitlabDiff.Type): string => {
  const from = file.new_file ? '/dev/null' : `a/${file.old_path}`;
  const to = file.deleted_file ? '/dev/null' : `b/${file.new_path}`;
  const header = [
    `diff --git a/${file.old_path} b/${file.new_path}`,
    ...(file.new_file ? ['new file mode 100644'] : []),
    ...(file.deleted_file ? ['deleted file mode 100644'] : []),
    ...(file.renamed_file ? [`rename from ${file.old_path}`, `rename to ${file.new_path}`] : []),
    ...(file.diff === '' ? [] : [`--- ${from}`, `+++ ${to}`]),
  ];
  const body = file.diff === '' || file.diff.endsWith('\n') ? file.diff : `${file.diff}\n`;
  return `${header.join('\n')}\n${body}`;
};

/** The forge operations of GitLab, each on the GitLab of its repository's host. */
export const makeGitlab = ({
  connect,
  timeout = '30 seconds',
  uploadTimeout = '60 seconds',
  diffTimeout = '30 seconds',
}: GitlabOptions): ForgeOperations => {
  const unavailable = (reason: string) => new ForgeUnavailableError({ reason });
  const unknownShape = () => unavailable('GitLab answered in an unknown shape.');

  /** One request; a `404` is `undefined`, so the caller names what was missing. */
  const send = (
    connection: GitlabConnection,
    method: ApiMethod,
    path: string,
    options: {
      readonly body?: unknown;
      readonly maxBytes?: number;
      readonly deadline?: Duration.Input;
    } = {},
  ) =>
    Effect.gen(function* () {
      const answer = yield* connection.request(method, path, {
        deadline: options.deadline ?? timeout,
        ...(options.body === undefined ? {} : { body: options.body }),
        ...(options.maxBytes === undefined ? {} : { maxBytes: options.maxBytes }),
      });
      if ('tooLarge' in answer) return answer;
      return yield* checked(answer);
    });

  const checked = (answer: ApiAnswer) =>
    answer.status === 404
      ? Effect.succeed(undefined)
      : answer.status === 401 || answer.status === 403
        ? Effect.fail(unavailable(`GitLab refused glab's login (${answer.status}).`))
        : answer.status >= 400
          ? Effect.fail(unavailable(`GitLab answered ${answer.status}.`))
          : Effect.succeed(answer);

  const parsed = (answer: ApiAnswer) =>
    Effect.try({
      try: (): unknown => JSON.parse(answer.body.toString('utf-8')),
      catch: unknownShape,
    });

  const get = (connection: GitlabConnection, path: string) =>
    Effect.gen(function* () {
      const answer = yield* send(connection, 'GET', path);
      if (answer === undefined) return undefined;
      if ('tooLarge' in answer)
        return yield* unavailable('GitLab answered more than Pocket Comms reads.');
      return yield* parsed(answer);
    });

  const projectPath = ({ owner, name }: { readonly owner: string; readonly name: string }) =>
    `projects/${encodeURIComponent(`${owner}/${name}`)}`;
  const noProject = (repository: ForgeRepository, what: 'read' | 'write to') =>
    unavailable(
      `GitLab has no project ${repository.owner}/${repository.name}, or glab's login cannot ${what} it.`,
    );

  const defaultBranch = (repository: ForgeRepository) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const answer = yield* get(c, projectPath(repository));
      if (answer === undefined) return Option.none<string>();
      const decoded = yield* decodeProject(answer).pipe(Effect.mapError(unknownShape));
      // An empty project has no default branch yet.
      return Option.fromNullishOr(decoded.default_branch);
    }).pipe(Effect.withSpan('GitLab.defaultBranch'));

  /** The repository's description on the forge; none when it is empty or cannot be read. */
  const repositoryDescription = (repository: ForgeRepository) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const answer = yield* get(c, projectPath(repository));
      if (answer === undefined) return Option.none<string>();
      const decoded = yield* decodeDescription(answer).pipe(Effect.mapError(unknownShape));
      const description = decoded.description?.trim() ?? '';
      return description === '' ? Option.none<string>() : Option.some(description);
    }).pipe(Effect.withSpan('GitLab.repositoryDescription'));

  const fileText = (repository: ForgeRepository, ref: string, path: string) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const answer = yield* send(
        c,
        'GET',
        `${projectPath(repository)}/repository/files/${encodeURIComponent(path)}/raw?ref=${encodeURIComponent(ref)}`,
        { maxBytes: MAX_FILE_BYTES },
      );
      if (answer === undefined) return Option.none<string>();
      if ('tooLarge' in answer) {
        return yield* unavailable(`${path} on ${ref} is longer than GitLab reads for preflight.`);
      }
      return Option.some(answer.body.toString('utf-8'));
    }).pipe(Effect.withSpan('GitLab.fileText'));

  // A folder's entries come from the tree; a path that names a file gives that one name, as
  // Gitea's and GitHub's contents do.
  const entryNames = (repository: ForgeRepository, ref: string, path: string) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const query = `path=${encodeURIComponent(path)}&ref=${encodeURIComponent(ref)}&per_page=100`;
      const tree = yield* get(c, `${projectPath(repository)}/repository/tree?${query}`);
      const entries =
        tree === undefined ? [] : yield* decodeTree(tree).pipe(Effect.mapError(unknownShape));
      if (entries.length > 0) return entries.map((entry) => entry.name);
      const file = yield* get(
        c,
        `${projectPath(repository)}/repository/files/${encodeURIComponent(path)}?ref=${encodeURIComponent(ref)}`,
      );
      if (file === undefined) return [];
      const decoded = yield* decodeFile(file).pipe(Effect.mapError(unknownShape));
      return [decoded.file_name];
    }).pipe(Effect.withSpan('GitLab.entryNames'));

  const pushRuns = (repository: ForgeRepository, branch: string) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const query = `ref=${encodeURIComponent(branch)}&source=push&per_page=${RUNS_PAGE}`;
      const answer = yield* get(c, `${projectPath(repository)}/pipelines?${query}`);
      if (answer === undefined) return Option.none<ReadonlyArray<CiRun>>();
      const decoded = yield* decodePipelines(answer).pipe(Effect.mapError(unknownShape));
      return Option.some<ReadonlyArray<CiRun>>(decoded.map((pipeline) => toRun(pipeline.status)));
    }).pipe(Effect.withSpan('GitLab.pushRuns'));

  // GitLab runs one pipeline per push, so a tag's run is the newest pipeline of the tag; the
  // workflow's name does not choose among pipelines.
  const tagRun = (repository: ForgeRepository, _workflow: string, tag: string) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const query = `ref=${encodeURIComponent(tag)}&per_page=1`;
      const answer = yield* get(c, `${projectPath(repository)}/pipelines?${query}`);
      if (answer === undefined) return Option.none<CiRun>();
      const [newest] = yield* decodePipelines(answer).pipe(Effect.mapError(unknownShape));
      return newest === undefined ? Option.none<CiRun>() : Option.some(toRun(newest.status));
    }).pipe(Effect.withSpan('GitLab.tagRun'));

  // Every job and external status of the commit: a failed one that may not fail fails the
  // commit, its page the failed run; once every one succeeded (and there is one), it passed.
  const commitStatus = (repository: ForgeRepository, sha: string) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const answer = yield* get(
        c,
        `${projectPath(repository)}/repository/commits/${encodeURIComponent(sha)}/statuses?per_page=${STATUS_PAGE}`,
      );
      if (answer === undefined) return Option.none<CommitStatus>();
      const statuses = yield* decodeStatuses(answer).pipe(Effect.mapError(unknownShape));
      const failed = statuses.filter(
        (status) =>
          (status.status === 'failed' || status.status === 'canceled') &&
          status.allow_failure !== true,
      );
      if (failed.length > 0) {
        const failedRun = failed
          .map((status) => status.target_url ?? '')
          .find((url) => url.startsWith('http://') || url.startsWith('https://'));
        return Option.some<CommitStatus>(
          failedRun === undefined ? { state: 'failure' } : { state: 'failure', failedRun },
        );
      }
      const passed =
        statuses.length > 0 &&
        statuses.every(
          (status) =>
            status.status === 'success' ||
            status.status === 'skipped' ||
            (status.status === 'failed' && status.allow_failure === true),
        );
      return Option.some<CommitStatus>({ state: passed ? 'success' : 'pending' });
    }).pipe(Effect.withSpan('GitLab.commitStatus'));

  const openIssues = (repository: ForgeRepository) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const issues: Array<Issue> = [];
      for (let page = 1; issues.length < MAX_ISSUES; page += 1) {
        const query = `state=opened&per_page=${PAGE_SIZE}&page=${page}`;
        const answer = yield* get(c, `${projectPath(repository)}/issues?${query}`);
        if (answer === undefined) return yield* noProject(repository, 'read');
        const decoded = yield* decodeIssues(answer).pipe(Effect.mapError(unknownShape));
        issues.push(...decoded.map(toIssue));
        if (decoded.length < PAGE_SIZE) break;
      }
      return issues.slice(0, MAX_ISSUES);
    }).pipe(
      Effect.withSpan('GitLab.openIssues', {
        attributes: { owner: repository.owner, repository: repository.name },
      }),
    );

  const issue = (repository: ForgeRepository, number: number) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const answer = yield* get(c, `${projectPath(repository)}/issues/${number}`);
      if (answer === undefined) return yield* new IssueNotFoundError({ number });
      return toIssue(yield* decodeIssue(answer).pipe(Effect.mapError(unknownShape)));
    }).pipe(
      Effect.withSpan('GitLab.issue', {
        attributes: { owner: repository.owner, repository: repository.name, number },
      }),
    );

  /** A change of one issue whose answer the app does not need. */
  const putIssue = (repository: ForgeRepository, number: number, body: unknown) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const answer = yield* send(c, 'PUT', `${projectPath(repository)}/issues/${number}`, { body });
      if (answer === undefined) return yield* new IssueNotFoundError({ number });
    });

  const closeIssue = (repository: ForgeRepository, number: number) =>
    putIssue(repository, number, { state_event: 'close' }).pipe(
      Effect.withSpan('GitLab.closeIssue', {
        attributes: { owner: repository.owner, repository: repository.name, number },
      }),
    );

  const updateIssue = (repository: ForgeRepository, number: number, { title, body }: IssueText) =>
    putIssue(repository, number, { title, description: body }).pipe(
      Effect.withSpan('GitLab.updateIssue', {
        attributes: { owner: repository.owner, repository: repository.name, number },
      }),
    );

  const createIssue = (
    repository: ForgeRepository,
    { title, body }: { readonly title: string; readonly body: string },
  ) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const answer = yield* send(c, 'POST', `${projectPath(repository)}/issues`, {
        body: { title, description: body },
      });
      if (answer === undefined || 'tooLarge' in answer) {
        return yield* noProject(repository, 'write to');
      }
      const created = yield* parsed(answer).pipe(
        Effect.flatMap((json) => decodeIssue(json).pipe(Effect.mapError(unknownShape))),
      );
      return { number: created.iid, url: created.web_url };
    }).pipe(
      Effect.withSpan('GitLab.createIssue', {
        attributes: { owner: repository.owner, repository: repository.name },
      }),
    );

  // The name of the project's in-progress label, found in any case or else created.
  const inProgressLabel = (c: GitlabConnection, repository: ForgeRepository) =>
    Effect.gen(function* () {
      for (let page = 1; page <= MAX_LABEL_PAGES; page += 1) {
        const answer = yield* get(
          c,
          `${projectPath(repository)}/labels?per_page=${PAGE_SIZE}&page=${page}`,
        );
        if (answer === undefined) return yield* noProject(repository, 'read');
        const labels = yield* decodeLabels(answer).pipe(Effect.mapError(unknownShape));
        const found = labels.find((label) => isInProgressLabel(label.name));
        if (found !== undefined) return found.name;
        if (labels.length < PAGE_SIZE) break;
      }
      const created = yield* send(c, 'POST', `${projectPath(repository)}/labels`, {
        body: {
          name: IN_PROGRESS_LABEL,
          color: IN_PROGRESS_LABEL_STYLE.color,
          description: IN_PROGRESS_LABEL_STYLE.description,
        },
      });
      if (created === undefined) return yield* noProject(repository, 'write to');
      return IN_PROGRESS_LABEL;
    });

  // `add_labels` keeps the issue's other labels; `labels` would replace them.
  const markInProgress = (repository: ForgeRepository, number: number) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const label = yield* inProgressLabel(c, repository);
      const answer = yield* send(c, 'PUT', `${projectPath(repository)}/issues/${number}`, {
        body: { add_labels: label },
      });
      if (answer === undefined) return yield* new IssueNotFoundError({ number });
    }).pipe(
      Effect.withSpan('GitLab.markInProgress', {
        attributes: { owner: repository.owner, repository: repository.name, number },
      }),
    );

  // An upload only adds a file to the project's uploads; the issue's body links it, as on Gitea.
  const attachImage = (repository: ForgeRepository, number: number, image: IssueImage) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const form = new FormData();
      form.append(
        'file',
        new Blob([image.bytes.slice()], { type: MEDIA_TYPES[image.kind] }),
        image.name,
      );
      const answer = yield* c
        .upload(`${projectPath(repository)}/uploads`, form, uploadTimeout)
        .pipe(Effect.flatMap(checked));
      if (answer === undefined) return yield* noProject(repository, 'write to');
      const uploaded = yield* parsed(answer).pipe(
        Effect.flatMap((json) => decodeUpload(json).pipe(Effect.mapError(unknownShape))),
      );
      // `full_path` names the file from the server's root; an older GitLab gives only `url`,
      // relative to the project's page.
      return uploaded.full_path !== undefined && uploaded.full_path !== null
        ? `${c.web}${uploaded.full_path}`
        : `${c.web}/${repository.owner}/${repository.name}${uploaded.url}`;
    }).pipe(
      Effect.withSpan('GitLab.attachImage', {
        attributes: { owner: repository.owner, repository: repository.name, number },
      }),
    );

  const mergeRequestPath = ({ owner, name, number }: PullRequestRef) =>
    `${projectPath({ owner, name })}/merge_requests/${number}`;
  const pullRequestSpan = (span: string, ref: PullRequestRef) =>
    Effect.withSpan(`GitLab.${span}`, {
      attributes: { owner: ref.owner, repository: ref.name, number: ref.number },
    });
  const notFound = (ref: PullRequestRef) =>
    new PullRequestNotFoundError({ owner: ref.owner, name: ref.name, number: ref.number });

  const pullRequest = (ref: PullRequestRef) =>
    Effect.gen(function* () {
      const c = yield* connect(ref.host);
      const answer = yield* get(c, mergeRequestPath(ref));
      if (answer === undefined) return yield* notFound(ref);
      const decoded = yield* decodeMergeRequest(answer).pipe(Effect.mapError(unknownShape));
      const state = mergeRequestState(decoded.state);
      // A squashed merge request's commit on the target branch is its squash commit.
      const merged = decoded.squash_commit_sha ?? decoded.merge_commit_sha ?? '';
      return {
        title: decoded.title,
        state,
        url: decoded.web_url,
        ...(state === 'merged' && merged !== '' ? { mergeCommit: merged } : {}),
      };
    }).pipe(pullRequestSpan('pullRequest', ref));

  /** Every file of a merge request's diffs, page by page, up to `MAX_FILES`. */
  const diffs = (c: GitlabConnection, ref: PullRequestRef) =>
    Effect.gen(function* () {
      const files: Array<typeof GitlabDiff.Type> = [];
      for (let page = 1; files.length < MAX_FILES; page += 1) {
        const answer = yield* get(
          c,
          `${mergeRequestPath(ref)}/diffs?per_page=${DIFFS_PAGE}&page=${page}`,
        );
        if (answer === undefined) return yield* notFound(ref);
        const decoded = yield* decodeDiffs(answer).pipe(Effect.mapError(unknownShape));
        files.push(...decoded);
        if (decoded.length < DIFFS_PAGE) break;
      }
      return files.slice(0, MAX_FILES);
    });

  const pullRequestDiff = (ref: PullRequestRef, maxBytes: number) =>
    Effect.gen(function* () {
      const c = yield* connect(ref.host);
      const files = yield* diffs(c, ref);
      let size = 0;
      const parts: Array<string> = [];
      for (const file of files) {
        const part = unifiedDiff(file);
        size += Buffer.byteLength(part);
        if (size > maxBytes) return Option.none<string>();
        parts.push(part);
      }
      return Option.some(parts.join(''));
    }).pipe(
      Effect.timeoutOrElse({
        duration: diffTimeout,
        orElse: () => Effect.fail(unavailable('GitLab did not send the whole diff in time.')),
      }),
      pullRequestSpan('pullRequestDiff', ref),
    );

  const pullRequestFiles = (ref: PullRequestRef) =>
    Effect.gen(function* () {
      const c = yield* connect(ref.host);
      return (yield* diffs(c, ref)).map(toChangedFile);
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

export interface GlabOptions {
  readonly run?: CliRunner;
}

/**
 * The connection of one GitLab host through `glab`: its API through `glab api`, and an upload
 * with the login's token, read for that one request with `glab config get token`.
 */
export const glabConnection = (
  host: string,
  api: ApiConnection,
  { run = runCli }: GlabOptions = {},
): GitlabConnection => {
  const unavailable = (reason: string) => new ForgeUnavailableError({ reason });
  const config = (key: string) =>
    Effect.map(
      run('glab', ['config', 'get', key, '--host', host], { timeoutMs: 5_000 }),
      (answer) => (answer.code === 0 ? answer.stdout.toString('utf-8').trim() : ''),
    );

  const upload: GitlabConnection['upload'] = (path, form, deadline) =>
    Effect.gen(function* () {
      const token = yield* config('token');
      if (token === '') {
        return yield* unavailable(`glab's login for ${host} has no token to upload with.`);
      }
      const protocol = (yield* config('api_protocol')) === 'http' ? 'http' : 'https';
      const response = yield* Effect.tryPromise({
        // A redirect is not followed, so the token is never sent to another address.
        try: (signal) =>
          fetch(`${protocol}://${host}/api/v4/${path}`, {
            method: 'POST',
            headers: { accept: 'application/json', 'private-token': token },
            body: form,
            signal,
            redirect: 'manual',
          }),
        catch: () => unavailable(`GitLab cannot be reached at ${host}.`),
      }).pipe(
        Effect.timeoutOrElse({
          duration: deadline,
          orElse: () => Effect.fail(unavailable(`GitLab did not answer in time at ${host}.`)),
        }),
      );
      const body = Buffer.from(
        yield* Effect.tryPromise({
          try: () => response.arrayBuffer(),
          catch: () => unavailable(`GitLab stopped answering at ${host}.`),
        }),
      );
      return { status: response.status, body };
    });

  return { ...api, upload };
};

import {
  type CommitStatus,
  ForgeNotReachableError,
  ForgeOutbound,
  ForgeUnavailableError,
  IssueNotFoundError,
  PullRequestNotFoundError,
  type IssueImage,
} from '@pocket-comms/comms-application';
import {
  IN_PROGRESS_LABEL,
  IN_PROGRESS_LABEL_STYLE,
  isInProgressLabel,
  pullRequestState,
  type ChangedFile,
  type ChangedFileKind,
  type ForgeRelease,
  type ForgeRepository,
  type ImageKind,
  type Issue,
  type IssueText,
  type PullRequestRef,
  type CiRun,
} from '@pocket-comms/comms-domain';
import type * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';

// Gitea's REST API (`/api/v1`) through `tea api` as `tea` is logged in on the machine (spec 067).
// It reads with `GET`, and writes only the `PATCH` that closes an issue (spec 010), the `POST`
// that creates one (spec 013), the `POST`s that create the in-progress label and add it to an
// issue (spec 015), the `PATCH` of an issue's title and body (spec 022) and the multipart `POST`
// that attaches an image to an issue (spec 023). It reads pull requests, their diff and their
// changed files for the agents' attached pull requests (spec 031). It never replaces or removes
// labels or attachments. It lists a repository's releases and downloads one release asset from the
// repository's own download page (spec 071). Each repository is reached through the `tea` login of its host, which
// `connect` gives; no reason, log line or span carries a token.

/** How one repository's Gitea is reached: its server's URL and its requests. */
export interface GiteaConnection {
  /** The Gitea server, such as `http://localhost:3000`, for the pages it links relatively. */
  readonly base: string;
  /** One request with a JSON body or none, answered as Gitea answered it. */
  readonly request: (
    method: 'GET' | 'PATCH' | 'POST',
    path: string,
    body: unknown,
    deadline: Duration.Input,
  ) => Effect.Effect<Response, ForgeUnavailableError>;
  /** One multipart upload, answered as Gitea answered it. */
  readonly upload: (
    path: string,
    form: FormData,
    deadline: Duration.Input,
  ) => Effect.Effect<Response, ForgeUnavailableError>;
  /**
   * One `GET` of a page below the server's own address, such as a release asset's download
   * page, answered as Gitea answered it. The login is never sent to another address.
   */
  readonly download: (
    path: string,
    deadline: Duration.Input,
  ) => Effect.Effect<Response, ForgeUnavailableError>;
}

export interface GiteaOptions {
  /** The connection of a host's Gitea; fails when `tea` cannot reach it. */
  readonly connect: (host: string) => Effect.Effect<GiteaConnection, ForgeNotReachableError>;
  /** How long one request may take. Default 30 seconds. */
  readonly timeout?: Duration.Input;
  /** How long one image upload may take. Default 60 seconds. */
  readonly uploadTimeout?: Duration.Input;
  /** How long reading a pull request's diff may take, once Gitea answered. Default 30 seconds. */
  readonly diffTimeout?: Duration.Input;
  /** How long the download of a release asset may take. Default 60 seconds. */
  readonly downloadTimeout?: Duration.Input;
}

const PAGE_SIZE = 50;
const MAX_ISSUES = 500;
const MAX_LABEL_PAGES = 10;
/** Gitea lists at most this many changed files of a pull request. */
const MAX_FILES = 3000;
const MAX_RELEASES = 500;

const GiteaIssue = Schema.Struct({
  number: Schema.Int,
  title: Schema.String,
  body: Schema.optional(Schema.NullOr(Schema.String)),
  state: Schema.String,
  html_url: Schema.String,
  updated_at: Schema.String,
  labels: Schema.optional(Schema.NullOr(Schema.Array(Schema.Struct({ name: Schema.String })))),
  pull_request: Schema.optional(Schema.NullOr(Schema.Unknown)),
});
const GiteaPullRequest = Schema.Struct({
  title: Schema.String,
  state: Schema.String,
  merged: Schema.optional(Schema.NullOr(Schema.Boolean)),
  merge_commit_sha: Schema.optional(Schema.NullOr(Schema.String)),
  html_url: Schema.String,
});
const GiteaChangedFile = Schema.Struct({
  filename: Schema.String,
  previous_filename: Schema.optional(Schema.NullOr(Schema.String)),
  status: Schema.String,
  additions: Schema.Int,
  deletions: Schema.Int,
});
const GiteaRelease = Schema.Struct({
  tag_name: Schema.String,
  draft: Schema.optional(Schema.NullOr(Schema.Boolean)),
  prerelease: Schema.optional(Schema.NullOr(Schema.Boolean)),
  assets: Schema.optional(
    Schema.NullOr(Schema.Array(Schema.Struct({ name: Schema.String, size: Schema.Int }))),
  ),
});
const decodeReleases = Schema.decodeUnknownEffect(Schema.Array(GiteaRelease));
const decodePullRequest = Schema.decodeUnknownEffect(GiteaPullRequest);
const decodeChangedFiles = Schema.decodeUnknownEffect(Schema.Array(GiteaChangedFile));

// Gitea says `changed` for a modified file.
const FILE_KINDS: Readonly<Record<string, ChangedFileKind>> = {
  added: 'added',
  deleted: 'deleted',
  renamed: 'renamed',
};

const toChangedFile = (file: typeof GiteaChangedFile.Type): ChangedFile => {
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

/** The body as text, or none once it is longer than `maxBytes`; the rest is not read. */
const textUpTo = async (
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
): Promise<string | undefined> => {
  const reader = response.body?.getReader();
  if (reader === undefined) return '';
  // An interrupted read, such as one past its deadline, stops the download too.
  signal.addEventListener('abort', () => void reader.cancel().catch(() => undefined), {
    once: true,
  });
  const chunks: Array<Uint8Array> = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
};

const GiteaLabel = Schema.Struct({ id: Schema.Int, name: Schema.String });
const decodeLabel = Schema.decodeUnknownEffect(GiteaLabel);
const decodeRepository = Schema.decodeUnknownEffect(
  Schema.Struct({ default_branch: Schema.String }),
);
const decodeDescription = Schema.decodeUnknownEffect(
  Schema.Struct({ description: Schema.optional(Schema.NullOr(Schema.String)) }),
);
const GiteaEntry = Schema.Struct({ name: Schema.String });
const decodeEntries = Schema.decodeUnknownEffect(
  Schema.Union([Schema.Array(GiteaEntry), GiteaEntry]),
);
const decodeRuns = Schema.decodeUnknownEffect(
  Schema.Struct({
    workflow_runs: Schema.NullOr(
      Schema.Array(
        Schema.Struct({ status: Schema.String, conclusion: Schema.optional(Schema.String) }),
      ),
    ),
  }),
);

const decodeCommitStatus = Schema.decodeUnknownEffect(
  Schema.Struct({
    state: Schema.optional(Schema.String),
    // Each status on the commit; Gitea names its state `status`, older answers `state`.
    statuses: Schema.optional(
      Schema.NullOr(
        Schema.Array(
          Schema.Struct({
            status: Schema.optional(Schema.NullOr(Schema.String)),
            state: Schema.optional(Schema.NullOr(Schema.String)),
            target_url: Schema.optional(Schema.NullOr(Schema.String)),
          }),
        ),
      ),
    ),
  }),
);

const FAILED_STATES: ReadonlySet<string> = new Set(['failure', 'error']);

const decodeTag = Schema.decodeUnknownEffect(
  Schema.Struct({ commit: Schema.Struct({ sha: Schema.String }) }),
);

const decodeTagRuns = Schema.decodeUnknownEffect(
  Schema.Struct({
    workflow_runs: Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          path: Schema.optional(Schema.String),
          status: Schema.String,
          conclusion: Schema.optional(Schema.String),
        }),
      ),
    ),
  }),
);

/** The most of a file preflight reads, such as a `package.json`. */
const MAX_FILE_BYTES = 256 * 1024;
/** The push runs preflight looks back on. */
const RUNS_PAGE = 20;
const TAG_RUNS_PAGE = 50;
const decodeLabels = Schema.decodeUnknownEffect(Schema.Array(GiteaLabel));
const decodeIssue = Schema.decodeUnknownEffect(GiteaIssue);
const decodeIssues = Schema.decodeUnknownEffect(Schema.Array(GiteaIssue));
const decodeAttachment = Schema.decodeUnknownEffect(
  Schema.Struct({ browser_download_url: Schema.String }),
);
const decodeMessage = Schema.decodeUnknownOption(Schema.Struct({ message: Schema.String }));

const MEDIA_TYPES: Record<ImageKind, string> = { jpeg: 'image/jpeg', png: 'image/png' };

const toIssue = (issue: typeof GiteaIssue.Type): Issue => ({
  number: issue.number,
  title: issue.title,
  body: issue.body ?? '',
  labels: (issue.labels ?? []).map((label) => label.name),
  updatedAt: Date.parse(issue.updated_at),
  url: issue.html_url,
  state: issue.state === 'open' ? 'open' : 'closed',
  pull: issue.pull_request !== undefined && issue.pull_request !== null,
});

/** The forge operations of Gitea, each on the Gitea of its repository's host. */
export const makeGitea = ({
  connect,
  timeout = '30 seconds',
  uploadTimeout = '60 seconds',
  diffTimeout = '30 seconds',
  downloadTimeout = '60 seconds',
}: GiteaOptions) => {
  const unavailable = (reason: string) => new ForgeUnavailableError({ reason });
  const unknownShape = () => unavailable('Gitea answered in an unknown shape.');

  /**
   * One request; a `404` is `undefined`, so the caller names what was missing. A form is sent as
   * multipart, anything else as JSON. `refused` words another failed answer.
   */
  const send = (
    connection: GiteaConnection,
    method: 'GET' | 'PATCH' | 'POST',
    path: string,
    body?: unknown,
    refused: (response: Response) => Effect.Effect<string> = (response) =>
      Effect.succeed(`Gitea answered ${response.status}.`),
    deadline: Duration.Input = timeout,
  ) =>
    Effect.gen(function* () {
      const response =
        body instanceof FormData
          ? yield* connection.upload(path, body, deadline)
          : yield* connection.request(method, path, body, deadline);
      if (response.status === 404) return undefined;
      if (response.status === 401 || response.status === 403) {
        return yield* unavailable(`Gitea refused tea's login (${response.status}).`);
      }
      if (!response.ok) return yield* Effect.flatMap(refused(response), unavailable);
      return response;
    });

  const get = (connection: GiteaConnection, path: string) =>
    send(connection, 'GET', path).pipe(
      Effect.flatMap((response) =>
        response === undefined
          ? Effect.succeed(undefined)
          : Effect.tryPromise({
              try: () => response.json() as Promise<unknown>,
              catch: unknownShape,
            }),
      ),
    );

  const repositoryPath = ({ owner, name }: { readonly owner: string; readonly name: string }) =>
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;

  // A path's segments are encoded one by one, so its slashes stay.
  const filePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');

  const defaultBranch = (repository: ForgeRepository) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const answer = yield* get(c, repositoryPath(repository));
      if (answer === undefined) return Option.none<string>();
      const decoded = yield* decodeRepository(answer).pipe(Effect.mapError(unknownShape));
      return Option.some(decoded.default_branch);
    }).pipe(Effect.withSpan('Gitea.defaultBranch'));

  /** The repository's description on the forge; none when it is empty or cannot be read. */
  const repositoryDescription = (repository: ForgeRepository) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const answer = yield* get(c, repositoryPath(repository));
      if (answer === undefined) return Option.none<string>();
      const decoded = yield* decodeDescription(answer).pipe(Effect.mapError(unknownShape));
      const description = decoded.description?.trim() ?? '';
      return description === '' ? Option.none<string>() : Option.some(description);
    }).pipe(Effect.withSpan('Gitea.repositoryDescription'));

  const fileText = (repository: ForgeRepository, ref: string, path: string) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const answer = yield* send(
        c,
        'GET',
        `${repositoryPath(repository)}/raw/${filePath(path)}?ref=${encodeURIComponent(ref)}`,
      );
      if (answer === undefined) return Option.none<string>();
      const text = yield* Effect.tryPromise({
        try: (signal) => textUpTo(answer, MAX_FILE_BYTES, signal),
        catch: unknownShape,
      });
      if (text === undefined) {
        return yield* unavailable(`${path} on ${ref} is longer than Gitea reads for preflight.`);
      }
      return Option.some(text);
    }).pipe(Effect.withSpan('Gitea.fileText'));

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
    }).pipe(Effect.withSpan('Gitea.entryNames'));

  const pushRuns = (repository: ForgeRepository, branch: string) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const query = `branch=${encodeURIComponent(branch)}&event=push&limit=${RUNS_PAGE}`;
      const answer = yield* get(c, `${repositoryPath(repository)}/actions/runs?${query}`);
      if (answer === undefined) return Option.none<ReadonlyArray<CiRun>>();
      const decoded = yield* decodeRuns(answer).pipe(Effect.mapError(unknownShape));
      return Option.some<ReadonlyArray<CiRun>>(
        (decoded.workflow_runs ?? []).map(({ status, conclusion }) => ({
          status,
          ...(conclusion === undefined ? {} : { conclusion }),
        })),
      );
    }).pipe(Effect.withSpan('Gitea.pushRuns'));

  // Gitea names a tag's run by its path, `<workflow>@refs/tags/<tag>`. It is looked for among the
  // runs of the tag's commit, not the newest of the repository, which other pushes push out of
  // reach while the runner is busy (issue 142). A commit has few push runs, so one page holds them.
  const tagRun = (repository: ForgeRepository, workflow: string, tag: string) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const tagged = yield* get(c, `${repositoryPath(repository)}/tags/${encodeURIComponent(tag)}`);
      if (tagged === undefined) return Option.none<CiRun>();
      const { commit } = yield* decodeTag(tagged).pipe(Effect.mapError(unknownShape));
      const query = `event=push&head_sha=${encodeURIComponent(commit.sha)}&limit=${TAG_RUNS_PAGE}`;
      const answer = yield* get(c, `${repositoryPath(repository)}/actions/runs?${query}`);
      if (answer === undefined) return Option.none<CiRun>();
      const decoded = yield* decodeTagRuns(answer).pipe(Effect.mapError(unknownShape));
      const run = (decoded.workflow_runs ?? []).find(
        (each) => each.path === `${workflow}@refs/tags/${tag}`,
      );
      return run === undefined
        ? Option.none<CiRun>()
        : Option.some<CiRun>({
            status: run.status,
            ...(run.conclusion === undefined ? {} : { conclusion: run.conclusion }),
          });
    }).pipe(Effect.withSpan('Gitea.tagRun'));

  const releases = (repository: ForgeRepository) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const found: Array<ForgeRelease> = [];
      for (let page = 1; found.length < MAX_RELEASES; page += 1) {
        const answer = yield* get(
          c,
          `${repositoryPath(repository)}/releases?limit=${PAGE_SIZE}&page=${page}`,
        );
        if (answer === undefined) {
          return yield* unavailable(
            `Gitea has no repository ${repository.owner}/${repository.name}, or tea's login cannot read it.`,
          );
        }
        const decoded = yield* decodeReleases(answer).pipe(Effect.mapError(unknownShape));
        // Gitea may give fewer than asked for on a full page, so only an empty page is the end.
        if (decoded.length === 0) break;
        for (const release of decoded) {
          found.push({
            tag: release.tag_name,
            draft: release.draft ?? false,
            prerelease: release.prerelease ?? false,
            assets: (release.assets ?? []).map(({ name, size }) => ({ name, size })),
          });
        }
      }
      return found.slice(0, MAX_RELEASES);
    }).pipe(Effect.withSpan('Gitea.releases'));

  // The asset comes from the repository's own download page, built here from the names, never
  // from an address in one of Gitea's answers.
  const releaseAsset = (repository: ForgeRepository, tag: string, name: string, maxBytes: number) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const page = [repository.owner, repository.name, 'releases', 'download', tag, name]
        .map(encodeURIComponent)
        .join('/');
      const response = yield* c.download(`/${page}`, downloadTimeout);
      if (response.status === 404) return Option.none<Uint8Array>();
      if (!response.ok) {
        return yield* unavailable(`Gitea answered ${response.status} for a release asset.`);
      }
      const bytes = yield* Effect.tryPromise({
        try: async () => new Uint8Array(await response.arrayBuffer()),
        catch: unknownShape,
      });
      return bytes.length > maxBytes ? Option.none<Uint8Array>() : Option.some(bytes);
    }).pipe(Effect.withSpan('Gitea.releaseAsset'));

  // The combined state of every status on the commit: Gitea says `success` once all passed, and
  // `failure` or `error` once one failed; `pending` or nothing while it is going or not started.
  // A failed one's run is the first failing status that links a page (spec 040); Gitea Actions
  // links it relative to Gitea, such as `/owner/app/actions/runs/1689/jobs/4917`.
  const commitStatus = (repository: ForgeRepository, sha: string) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const answer = yield* get(
        c,
        `${repositoryPath(repository)}/commits/${encodeURIComponent(sha)}/status`,
      );
      if (answer === undefined) return Option.none<CommitStatus>();
      const decoded = yield* decodeCommitStatus(answer).pipe(Effect.mapError(unknownShape));
      if (decoded.state === 'success') return Option.some<CommitStatus>({ state: 'success' });
      if (!FAILED_STATES.has(decoded.state ?? '')) {
        return Option.some<CommitStatus>({ state: 'pending' });
      }
      const failedRun = (decoded.statuses ?? [])
        .filter((status) => FAILED_STATES.has(status.status ?? status.state ?? ''))
        .map((status) => runPage(c.base, status.target_url ?? ''))
        .find((url) => url !== undefined);
      return Option.some<CommitStatus>(
        failedRun === undefined ? { state: 'failure' } : { state: 'failure', failedRun },
      );
    }).pipe(Effect.withSpan('Gitea.commitStatus'));

  const openIssues = (repository: ForgeRepository) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const issues: Array<Issue> = [];
      for (let page = 1; issues.length < MAX_ISSUES; page += 1) {
        const query = `state=open&type=issues&limit=${PAGE_SIZE}&page=${page}`;
        const answer = yield* get(c, `${repositoryPath(repository)}/issues?${query}`);
        if (answer === undefined) {
          return yield* unavailable(
            `Gitea has no repository ${repository.owner}/${repository.name}, or tea's login cannot read it.`,
          );
        }
        const decoded = yield* decodeIssues(answer).pipe(Effect.mapError(unknownShape));
        issues.push(...decoded.map(toIssue));
        if (decoded.length < PAGE_SIZE) break;
      }
      return issues.slice(0, MAX_ISSUES);
    }).pipe(
      Effect.withSpan('Gitea.openIssues', {
        attributes: { owner: repository.owner, repository: repository.name },
      }),
    );

  const issue = (repository: ForgeRepository, number: number) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const answer = yield* get(c, `${repositoryPath(repository)}/issues/${number}`);
      if (answer === undefined) return yield* new IssueNotFoundError({ number });
      const decoded = yield* decodeIssue(answer).pipe(Effect.mapError(unknownShape));
      return toIssue(decoded);
    }).pipe(
      Effect.withSpan('Gitea.issue', {
        attributes: { owner: repository.owner, repository: repository.name, number },
      }),
    );

  // The body sets the state only, so no other field of the issue changes.
  const closeIssue = (repository: ForgeRepository, number: number) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const answer = yield* send(c, 'PATCH', `${repositoryPath(repository)}/issues/${number}`, {
        state: 'closed',
      });
      if (answer === undefined) return yield* new IssueNotFoundError({ number });
      // Gitea answers with the issue, which the app does not need.
      yield* Effect.promise(() => answer.body?.cancel() ?? Promise.resolve());
    }).pipe(
      Effect.withSpan('Gitea.closeIssue', {
        attributes: { owner: repository.owner, repository: repository.name, number },
      }),
    );

  // The body holds the title and the body only, so the issue's state, labels, assignees and
  // milestone stay as they are.
  const updateIssue = (repository: ForgeRepository, number: number, { title, body }: IssueText) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const answer = yield* send(c, 'PATCH', `${repositoryPath(repository)}/issues/${number}`, {
        title,
        body,
      });
      if (answer === undefined) return yield* new IssueNotFoundError({ number });
      // Gitea answers with the issue, which the app does not need.
      yield* Effect.promise(() => answer.body?.cancel() ?? Promise.resolve());
    }).pipe(
      Effect.withSpan('Gitea.updateIssue', {
        attributes: { owner: repository.owner, repository: repository.name, number },
      }),
    );

  // The body holds the title and the body only, so no label, assignee or milestone is set.
  const createIssue = (
    repository: ForgeRepository,
    { title, body }: { readonly title: string; readonly body: string },
  ) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const answer = yield* send(c, 'POST', `${repositoryPath(repository)}/issues`, {
        title,
        body,
      });
      if (answer === undefined) {
        return yield* unavailable(
          `Gitea has no repository ${repository.owner}/${repository.name}, or tea's login cannot write to it.`,
        );
      }
      const json = yield* Effect.tryPromise({
        try: () => answer.json() as Promise<unknown>,
        catch: unknownShape,
      });
      const created = yield* decodeIssue(json).pipe(Effect.mapError(unknownShape));
      return { number: created.number, url: created.html_url };
    }).pipe(
      Effect.withSpan('Gitea.createIssue', {
        attributes: { owner: repository.owner, repository: repository.name },
      }),
    );

  const json = (response: Response) =>
    Effect.tryPromise({ try: () => response.json() as Promise<unknown>, catch: unknownShape });

  // The id of the repository's in-progress label, found by name in any case or else created.
  const inProgressLabel = (repository: ForgeRepository) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      for (let page = 1; page <= MAX_LABEL_PAGES; page += 1) {
        const answer = yield* get(
          c,
          `${repositoryPath(repository)}/labels?limit=${PAGE_SIZE}&page=${page}`,
        );
        if (answer === undefined) {
          return yield* unavailable(
            `Gitea has no repository ${repository.owner}/${repository.name}, or tea's login cannot read it.`,
          );
        }
        const labels = yield* decodeLabels(answer).pipe(Effect.mapError(unknownShape));
        const found = labels.find((label) => isInProgressLabel(label.name));
        if (found !== undefined) return found.id;
        if (labels.length < PAGE_SIZE) break;
      }
      const created = yield* send(c, 'POST', `${repositoryPath(repository)}/labels`, {
        name: IN_PROGRESS_LABEL,
        ...IN_PROGRESS_LABEL_STYLE,
      });
      if (created === undefined) {
        return yield* unavailable(
          `Gitea has no repository ${repository.owner}/${repository.name}, or tea's login cannot write to it.`,
        );
      }
      const label = yield* json(created).pipe(
        Effect.flatMap((body) => decodeLabel(body).pipe(Effect.mapError(unknownShape))),
      );
      return label.id;
    });

  // Adding with `POST` keeps the issue's other labels; a `PUT` would replace them.
  const markInProgress = (repository: ForgeRepository, number: number) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const id = yield* inProgressLabel(repository);
      const answer = yield* send(
        c,
        'POST',
        `${repositoryPath(repository)}/issues/${number}/labels`,
        {
          labels: [id],
        },
      );
      if (answer === undefined) return yield* new IssueNotFoundError({ number });
      // Gitea answers with the issue's labels, which the app does not need.
      yield* Effect.promise(() => answer.body?.cancel() ?? Promise.resolve());
    }).pipe(
      Effect.withSpan('Gitea.markInProgress', {
        attributes: { owner: repository.owner, repository: repository.name, number },
      }),
    );

  // Gitea's reason, such as a type it does not allow, is shown to the owner (spec 023).
  const imageRefused = (name: string) => (response: Response) =>
    Effect.promise(() => response.json().catch(() => undefined)).pipe(
      Effect.map((answer) =>
        Option.match(decodeMessage(answer), {
          onNone: () => `Gitea refused ${name} (${response.status}).`,
          onSome: ({ message }) => `Gitea refused ${name} (${response.status}): ${message}`,
        }),
      ),
    );

  // An attachment only adds a file to the issue; its title, body and labels stay as they are.
  const attachImage = (repository: ForgeRepository, number: number, image: IssueImage) =>
    Effect.gen(function* () {
      const c = yield* connect(repository.host);
      const form = new FormData();
      form.append(
        'attachment',
        new Blob([image.bytes.slice()], { type: MEDIA_TYPES[image.kind] }),
        image.name,
      );
      const answer = yield* send(
        c,
        'POST',
        `${repositoryPath(repository)}/issues/${number}/assets`,
        form,
        imageRefused(image.name),
        uploadTimeout,
      );
      if (answer === undefined) return yield* new IssueNotFoundError({ number });
      const attachment = yield* json(answer).pipe(
        Effect.flatMap((body) => decodeAttachment(body).pipe(Effect.mapError(unknownShape))),
      );
      return attachment.browser_download_url;
    }).pipe(
      Effect.withSpan('Gitea.attachImage', {
        attributes: { owner: repository.owner, repository: repository.name, number },
      }),
    );

  const pullRequestPath = ({ owner, name, number }: PullRequestRef) =>
    `${repositoryPath({ owner, name })}/pulls/${number}`;
  /** A status's page as an absolute http(s) address, resolved against Gitea; none when it is not one. */
  const runPage = (base: string, target: string): string | undefined => {
    if (target === '' || !URL.canParse(target, `${base}/`)) return undefined;
    const page = new URL(target, `${base}/`);
    return page.protocol === 'http:' || page.protocol === 'https:' ? page.href : undefined;
  };

  const pullRequestSpan = (span: string, ref: PullRequestRef) =>
    Effect.withSpan(`Gitea.${span}`, {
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
      const answer = yield* send(c, 'GET', `${pullRequestPath(ref)}.diff`);
      if (answer === undefined) return yield* notFound(ref);
      const text = yield* Effect.tryPromise({
        try: (signal) => textUpTo(answer, maxBytes, signal),
        catch: () => unavailable('Gitea stopped sending the diff.'),
      }).pipe(
        Effect.timeoutOrElse({
          duration: diffTimeout,
          orElse: () => Effect.fail(unavailable('Gitea did not send the whole diff in time.')),
        }),
      );
      return Option.fromNullishOr(text);
    }).pipe(pullRequestSpan('pullRequestDiff', ref));

  const pullRequestFiles = (ref: PullRequestRef) =>
    Effect.gen(function* () {
      const c = yield* connect(ref.host);
      const files: Array<ChangedFile> = [];
      for (let page = 1; files.length < MAX_FILES; page += 1) {
        const answer = yield* get(
          c,
          `${pullRequestPath(ref)}/files?limit=${PAGE_SIZE}&page=${page}`,
        );
        if (answer === undefined) return yield* notFound(ref);
        const decoded = yield* decodeChangedFiles(answer).pipe(Effect.mapError(unknownShape));
        files.push(...decoded.map(toChangedFile));
        if (decoded.length < PAGE_SIZE) break;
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
    releases,
    releaseAsset,
  };
};

/** The operations of one forge, as `ForgeOutbound` has them, without finding repositories. */
export type ForgeOperations = Omit<
  ForgeOutbound['Service'],
  'repositoryOf' | 'pullRequestOf' | 'refresh' | 'releases' | 'releaseAsset'
>;

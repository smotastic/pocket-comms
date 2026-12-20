import type {
  CiRun,
  ChangedFile,
  ForgeRepository,
  ForgeFinding,
  ForgeRelease,
  ImageKind,
  Issue,
  IssueText,
  PullRequestRef,
  PullRequestState,
} from '@pocket-comms/comms-domain';
import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import type * as Option from 'effect/Option';
import type {
  ForgeNotReachableError,
  ForgeUnavailableError,
  IssueNotFoundError,
  PullRequestNotFoundError,
} from '../errors.js';

/** A repository on a planet's forge, with its page there. */
export interface LinkedRepository extends ForgeRepository {
  readonly url: string;
}

/**
 * The forge a git remote names (spec 067): the repository on it, with the user its CLI is logged
 * in as; or why there is none, with the command that fixes it. `host` is none when the remote is
 * not a repository URL.
 */
export type RepositoryFinding =
  | { readonly _tag: 'Found'; readonly repository: LinkedRepository; readonly user: string }
  | {
      readonly _tag: 'NoForge';
      readonly host: string | undefined;
      readonly reason: Extract<ForgeFinding, { _tag: 'NoForge' }>['reason'] | 'not-a-repository';
      readonly message: string | undefined;
    };

type Failure = ForgeNotReachableError | ForgeUnavailableError;

/** A commit's combined CI state, with the page of a failed run when the forge links one (spec 040). */
export interface CommitStatus {
  readonly state: 'pending' | 'success' | 'failure';
  readonly failedRun?: string | undefined;
}

/** A new issue: its number and its page on the forge. */
export interface CreatedIssue {
  readonly number: number;
  readonly url: string;
}

/** An image to attach to an issue, with the file name the forge shows. */
export interface IssueImage {
  readonly name: string;
  readonly kind: ImageKind;
  readonly bytes: Uint8Array;
}

/** What an address names: a pull request on a planet's forge, a page on another host, or neither. */
export type PullRequestAddress =
  | { readonly _tag: 'PullRequest'; readonly ref: PullRequestRef }
  | { readonly _tag: 'OtherHost' }
  | { readonly _tag: 'NotAPullRequest' };

/** A pull request as its forge has it now. */
export interface PullRequestInfo {
  readonly title: string;
  readonly state: PullRequestState;
  /** Its page on the forge. */
  readonly url: string;
  /** The commit its merge made on the base branch, once it is merged (spec 046). */
  readonly mergeCommit?: string | undefined;
}

/**
 * The planets' forges (spec 067), each reached through its CLI as it is logged in on the machine.
 * It reads issues, closes them, creates them, marks them in progress, changes their title and body
 * and attaches images to them; no other method writes.
 */
export class ForgeOutbound extends Context.Service<
  ForgeOutbound,
  {
    /** The forge and repository a git remote URL names, or why it has none (spec 067). */
    readonly repositoryOf: (remoteUrl: string) => Effect.Effect<RepositoryFinding>;
    /** Reads the CLIs' logins and the ssh hosts again, such as for a fresh preflight. */
    readonly refresh: Effect.Effect<void>;
    /** The repository's default branch; none when the forge has no such repository for the token. */
    readonly defaultBranch: (
      repository: ForgeRepository,
    ) => Effect.Effect<Option.Option<string>, Failure>;
    /**
     * The repository's description on the forge, trimmed; none when it is empty or the forge has
     * no such repository for the token.
     */
    readonly repositoryDescription: (
      repository: ForgeRepository,
    ) => Effect.Effect<Option.Option<string>, Failure>;
    /** The text of the file at `path` on `ref`; none when there is no such file. */
    readonly fileText: (
      repository: ForgeRepository,
      ref: string,
      path: string,
    ) => Effect.Effect<Option.Option<string>, Failure>;
    /**
     * The names in the folder at `path` on `ref`; a file alone names itself, and a missing path
     * names nothing.
     */
    readonly entryNames: (
      repository: ForgeRepository,
      ref: string,
      path: string,
    ) => Effect.Effect<ReadonlyArray<string>, Failure>;
    /**
     * The runs of CI for a push to `branch`, newest first, up to 20; none when the forge does not
     * list them (no Actions, or no such repository).
     */
    readonly pushRuns: (
      repository: ForgeRepository,
      branch: string,
    ) => Effect.Effect<Option.Option<ReadonlyArray<CiRun>>, Failure>;
    /**
     * The run of the release workflow `workflow` that the tag `tag` started (spec 036), found
     * among the runs of the tag's commit; none while the forge lists no such run, and a failure when
     * the forge cannot answer, which is not the same (issue 142).
     */
    readonly tagRun: (
      repository: ForgeRepository,
      workflow: string,
      tag: string,
    ) => Effect.Effect<Option.Option<CiRun>, Failure>;
    /**
     * The combined CI state of a commit (spec 037): `pending` while a status is still going or none
     * is there yet; none when the forge cannot say.
     */
    readonly commitStatus: (
      repository: ForgeRepository,
      sha: string,
    ) => Effect.Effect<Option.Option<CommitStatus>, Failure>;
    /** The open issues and pull requests, in the forge's order, up to 500. */
    readonly openIssues: (
      repository: ForgeRepository,
    ) => Effect.Effect<ReadonlyArray<Issue>, Failure>;
    readonly issue: (
      repository: ForgeRepository,
      number: number,
    ) => Effect.Effect<Issue, Failure | IssueNotFoundError>;
    /** Sets the issue's state to closed and changes nothing else. */
    readonly closeIssue: (
      repository: ForgeRepository,
      number: number,
    ) => Effect.Effect<void, Failure | IssueNotFoundError>;
    /**
     * Adds the repository's in-progress label to the issue, creating the label when the
     * repository has none, and keeps the issue's other labels.
     */
    readonly markInProgress: (
      repository: ForgeRepository,
      number: number,
    ) => Effect.Effect<void, Failure | IssueNotFoundError>;
    /** Creates an open issue with exactly this title and body, and nothing else. */
    readonly createIssue: (
      repository: ForgeRepository,
      issue: { readonly title: string; readonly body: string },
    ) => Effect.Effect<CreatedIssue, Failure>;
    /** Sets the issue's title and body to exactly these, and changes nothing else. */
    readonly updateIssue: (
      repository: ForgeRepository,
      number: number,
      text: IssueText,
    ) => Effect.Effect<void, Failure | IssueNotFoundError>;
    /** The pull request an address names, when it is a pull request page of a known forge host. */
    readonly pullRequestOf: (address: string) => Effect.Effect<PullRequestAddress>;
    readonly pullRequest: (
      ref: PullRequestRef,
    ) => Effect.Effect<PullRequestInfo, Failure | PullRequestNotFoundError>;
    /** The pull request's unified diff, or none when it is longer than `maxBytes`. */
    readonly pullRequestDiff: (
      ref: PullRequestRef,
      maxBytes: number,
    ) => Effect.Effect<Option.Option<string>, Failure | PullRequestNotFoundError>;
    /** The pull request's changed files with their counts and no lines, in the forge's order. */
    readonly pullRequestFiles: (
      ref: PullRequestRef,
    ) => Effect.Effect<ReadonlyArray<ChangedFile>, Failure | PullRequestNotFoundError>;
    /**
     * The repository's releases with the names and sizes of their assets, in the forge's order,
     * up to 500 (spec 071). Only Gitea lists them: a repository on another forge has none.
     */
    readonly releases: (
      repository: ForgeRepository,
    ) => Effect.Effect<ReadonlyArray<ForgeRelease>, Failure>;
    /**
     * The bytes of the asset `name` of the release with the tag `tag` (spec 071); none when
     * there is no such asset, when it is longer than `maxBytes`, or on a forge other than Gitea.
     */
    readonly releaseAsset: (
      repository: ForgeRepository,
      tag: string,
      name: string,
      maxBytes: number,
    ) => Effect.Effect<Option.Option<Uint8Array>, Failure>;
    /** Uploads the image as an attachment of the issue and answers its link in the forge. */
    readonly attachImage: (
      repository: ForgeRepository,
      number: number,
      image: IssueImage,
    ) => Effect.Effect<string, Failure | IssueNotFoundError>;
  }
>()('comms/application/ForgeOutbound') {}

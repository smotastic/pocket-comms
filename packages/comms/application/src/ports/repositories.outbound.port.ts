import type {
  CodeFile,
  CodeFileRead,
  CodeMatch,
  CodeRevision,
  ReleaseCommit,
  Repository,
  Worktree,
} from '@pocket-comms/comms-domain';
import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import type * as Option from 'effect/Option';
import type { RepositoryGitError } from '../errors.js';

/**
 * The git repositories below the repositories root, the git questions a new or closing worktree asks,
 * and the committed code the brainstorm inspects (spec 054).
 */
export class RepositoriesOutbound extends Context.Service<
  RepositoriesOutbound,
  {
    /** The primary checkouts directly below the root; none when the root does not exist. */
    readonly list: Effect.Effect<ReadonlyArray<Repository>>;
    /**
     * The primary checkouts below the root with these folder names, by name; it reads only those
     * folders, so it stays quick with many repositories below the root.
     */
    readonly named: (names: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<Repository>>;
    /** Whether git accepts `branch` as a branch name (`check-ref-format --branch`). */
    readonly isValidBranchName: (
      planet: Repository,
      branch: string,
    ) => Effect.Effect<boolean, RepositoryGitError>;
    /** Fetches `origin` and names its default branch, such as `origin/master`. */
    readonly defaultBase: (planet: Repository) => Effect.Effect<string, RepositoryGitError>;
    /** Whether `branch` exists locally or on `origin`, as of the last fetch. */
    readonly branchExists: (
      planet: Repository,
      branch: string,
    ) => Effect.Effect<boolean, RepositoryGitError>;
    /** The URL of the `origin` remote, or none when the planet has no such remote. */
    readonly originUrl: (planet: Repository) => Effect.Effect<Option.Option<string>>;
    /** Every worktree of the planet, the primary checkout first, with its branch. */
    readonly worktrees: (
      planet: Repository,
    ) => Effect.Effect<ReadonlyArray<Worktree>, RepositoryGitError>;
    /**
     * Adds a worktree on the new branch `branch`, started from `base`, in a folder of its own
     * below the worktrees root (ADR 0015). The branch must not exist yet.
     */
    readonly addWorktree: (
      planet: Repository,
      request: { readonly branch: string; readonly base: string },
    ) => Effect.Effect<{ readonly path: string; readonly branch: string }, RepositoryGitError>;
    /**
     * Removes the linked worktree of `planet` at `path` and its folder; the branch stays. Without
     * `force`, git refuses one with changes.
     */
    readonly removeWorktree: (
      planet: Repository,
      path: string,
      force: boolean,
    ) => Effect.Effect<void, RepositoryGitError>;
    /** Whether the worktree of `planet` at `path` has uncommitted or untracked changes. */
    readonly hasChanges: (
      planet: Repository,
      path: string,
    ) => Effect.Effect<boolean, RepositoryGitError>;
    /**
     * The commit the brainstorm's code tools read: `origin`'s default branch, after a fetch when
     * `fetch`. A failed fetch reads the last fetched commit with a note; a planet without `origin`
     * or its default branch reads `HEAD` with a note. Fails when there is no commit to read.
     */
    readonly codeRevision: (
      planet: Repository,
      fetch: boolean,
    ) => Effect.Effect<CodeRevision, RepositoryGitError>;
    /** The committed regular files of `commit` below `folder` ('' for the root), in path order. */
    readonly listCodeFiles: (
      planet: Repository,
      commit: string,
      folder: string,
    ) => Effect.Effect<ReadonlyArray<CodeFile>, RepositoryGitError>;
    /**
     * The lines of the committed text files of `commit` below `folder` that match `pattern`, an
     * extended regular expression; at most `MAX_RAW_MATCHES`, `cut` when git found more. An invalid
     * pattern or a search past its time limit fails.
     */
    readonly searchCode: (
      planet: Repository,
      commit: string,
      query: { readonly pattern: string; readonly folder: string; readonly ignoreCase: boolean },
    ) => Effect.Effect<
      { readonly matches: ReadonlyArray<CodeMatch>; readonly cut: boolean },
      RepositoryGitError
    >;
    /** The committed file at `path` of `commit`, read only when at most `maxBytes` long. */
    readonly readCodeFile: (
      planet: Repository,
      commit: string,
      path: string,
      maxBytes: number,
    ) => Effect.Effect<CodeFileRead, RepositoryGitError>;
    /** Fetches `origin` with its tags, so the tags and commits below are current (spec 036). */
    readonly fetchTags: (planet: Repository) => Effect.Effect<void, RepositoryGitError>;
    /** The planet's tags, as of the last fetch. */
    readonly tags: (planet: Repository) => Effect.Effect<ReadonlyArray<string>, RepositoryGitError>;
    /** The tags, as of the last fetch, whose history contains `commit` (spec 046). */
    readonly tagsContaining: (
      planet: Repository,
      commit: string,
    ) => Effect.Effect<ReadonlyArray<string>, RepositoryGitError>;
    /** The commit a ref names, such as `origin/master`. */
    readonly commitOf: (
      planet: Repository,
      ref: string,
    ) => Effect.Effect<string, RepositoryGitError>;
    /**
     * The commits after `from` up to `to`, oldest first, with the files each changed; every commit
     * up to `to` when `from` is none.
     */
    readonly commits: (
      planet: Repository,
      from: string | undefined,
      to: string,
    ) => Effect.Effect<ReadonlyArray<ReleaseCommit>, RepositoryGitError>;
  }
>()('comms/application/RepositoriesOutbound') {}

import { describe, expect, it } from '@effect/vitest';
import { RepositoryGitError, RepositoriesOutbound } from '@pocket-comms/comms-application';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitEnvironment, layerGit } from './git.js';

// The fixtures' git must never touch the repository these tests run in, also when they run in a
// git hook that sets `GIT_DIR`.
const run = (cwd: string, ...args: Array<string>) =>
  execFileSync('git', args, {
    cwd,
    env: {
      ...gitEnvironment(process.env),
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
    stdio: 'pipe',
  }).toString();

// A repositories root with `alpha` (cloned from a bare `origin` with `main` and `feat/taken`),
// `beta` (no remote), a plain folder, a file, and a linked worktree of `alpha`.
const repositoriesRoot = () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'planets-')));
  const root = join(base, 'root');
  const origin = join(base, 'origin.git');
  mkdirSync(root);
  run(base, 'init', '--quiet', '--bare', '--initial-branch=main', origin);
  const seed = join(base, 'seed');
  run(base, 'clone', '--quiet', origin, seed);
  writeFileSync(join(seed, 'README.md'), 'seed\n');
  run(seed, 'add', '.');
  run(seed, 'commit', '--quiet', '-m', 'seed');
  run(seed, 'push', '--quiet', 'origin', 'HEAD:main', 'HEAD:feat/taken');
  run(root, 'clone', '--quiet', origin, 'alpha');
  run(root, 'init', '--quiet', 'beta');
  mkdirSync(join(root, 'notes'));
  writeFileSync(join(root, 'file.txt'), 'x');
  run(join(root, 'alpha'), 'worktree', 'add', '--quiet', '-b', 'feat/linked', join(root, 'linked'));
  return { root, origin, seed };
};

// Where the tests' new worktrees go: beside the repositories root, as `~/.herdr/worktrees` is.
const worktreesOf = (root: string) => join(root, '..', 'worktrees');

describe('gitEnvironment', () => {
  it('drops the variables that pick a repository and turns prompts off', () => {
    expect(
      gitEnvironment({
        PATH: '/bin',
        GIT_DIR: '/elsewhere/.git',
        GIT_WORK_TREE: '/elsewhere',
        GIT_INDEX_FILE: '/elsewhere/.git/index',
        GIT_SSH_COMMAND: 'ssh -i key',
      }),
    ).toEqual({ PATH: '/bin', GIT_SSH_COMMAND: 'ssh -i key', GIT_TERMINAL_PROMPT: '0' });
  });
});

describe('Planets.layerGit', () => {
  it.live('lists the primary checkouts directly below the root', () =>
    Effect.gen(function* () {
      const { root } = repositoriesRoot();

      const listed = yield* RepositoriesOutbound.use((outbound) => outbound.list).pipe(
        Effect.provide(layerGit({ root, worktreesRoot: worktreesOf(root) })),
      );

      expect(listed).toEqual([
        { name: 'alpha', path: join(root, 'alpha') },
        { name: 'beta', path: join(root, 'beta') },
      ]);
    }),
  );

  it.live('finds only the named primary checkouts, by name', () =>
    Effect.gen(function* () {
      const { root } = repositoriesRoot();

      symlinkSync(join(root, 'alpha'), join(root, 'alias'));

      const found = yield* RepositoriesOutbound.use((outbound) =>
        outbound.named([
          'beta',
          'notes',
          'linked',
          'missing',
          'alpha',
          '../root',
          '.',
          'alias',
          'ALPHA',
        ]),
      ).pipe(Effect.provide(layerGit({ root, worktreesRoot: worktreesOf(root) })));

      expect(found).toEqual([
        { name: 'alpha', path: join(root, 'alpha') },
        { name: 'beta', path: join(root, 'beta') },
      ]);
    }),
  );

  it.live('finds nothing for a missing root', () =>
    Effect.gen(function* () {
      const found = yield* RepositoriesOutbound.use((outbound) => outbound.named(['alpha'])).pipe(
        Effect.provide(
          layerGit({
            root: join(tmpdir(), 'no-such-planets-root'),
            worktreesRoot: join(tmpdir(), 'no-such-worktrees'),
          }),
        ),
      );

      expect(found).toEqual([]);
    }),
  );

  it.live('lists nothing for a missing root', () =>
    Effect.gen(function* () {
      const listed = yield* RepositoriesOutbound.use((outbound) => outbound.list).pipe(
        Effect.provide(
          layerGit({
            root: join(tmpdir(), 'no-such-planets-root'),
            worktreesRoot: join(tmpdir(), 'no-such-worktrees'),
          }),
        ),
      );

      expect(listed).toEqual([]);
    }),
  );

  it.live('fetches origin and names its default branch', () =>
    Effect.gen(function* () {
      const { root, seed } = repositoriesRoot();
      run(seed, 'push', '--quiet', 'origin', 'HEAD:feat/later');
      const alpha = { name: 'alpha', path: join(root, 'alpha') };

      const base = yield* RepositoriesOutbound.use((outbound) => outbound.defaultBase(alpha)).pipe(
        Effect.provide(layerGit({ root, worktreesRoot: worktreesOf(root) })),
      );

      expect(base).toBe('origin/main');
      expect(run(alpha.path, 'branch', '--remotes')).toContain('origin/feat/later');
    }),
  );

  it.live('asks the remote for its default branch when origin/HEAD is not set', () =>
    Effect.gen(function* () {
      const { root, origin } = repositoriesRoot();
      const beta = { name: 'beta', path: join(root, 'beta') };
      run(beta.path, 'remote', 'add', 'origin', origin);

      const base = yield* RepositoriesOutbound.use((outbound) => outbound.defaultBase(beta)).pipe(
        Effect.provide(layerGit({ root, worktreesRoot: worktreesOf(root) })),
      );

      expect(base).toBe('origin/main');
    }),
  );

  it.live('fails when origin cannot be fetched', () =>
    Effect.gen(function* () {
      const { root } = repositoriesRoot();
      const beta = { name: 'beta', path: join(root, 'beta') };

      const error = yield* RepositoriesOutbound.use((outbound) => outbound.defaultBase(beta)).pipe(
        Effect.provide(layerGit({ root, worktreesRoot: worktreesOf(root) })),
        Effect.flip,
      );

      expect(error).toBeInstanceOf(RepositoryGitError);
      expect(error.reason).toMatch(/^git fetch failed/u);
    }),
  );

  it.live('works in the planet, also when the environment names another repository', () =>
    Effect.gen(function* () {
      const { root } = repositoriesRoot();
      const other = repositoriesRoot();
      const alpha = { name: 'alpha', path: join(root, 'alpha') };
      run(join(other.root, 'alpha'), 'branch', 'feat/only-elsewhere');
      const saved = process.env['GIT_DIR'];
      process.env['GIT_DIR'] = join(other.root, 'alpha', '.git');

      const found = yield* RepositoriesOutbound.use((outbound) =>
        outbound.branchExists(alpha, 'feat/only-elsewhere'),
      ).pipe(
        Effect.provide(layerGit({ root, worktreesRoot: worktreesOf(root) })),
        Effect.ensuring(
          Effect.sync(() => {
            if (saved === undefined) delete process.env['GIT_DIR'];
            else process.env['GIT_DIR'] = saved;
          }),
        ),
      );

      expect(found).toBe(false);
    }),
  );

  it.live('finds a branch locally or on origin', () =>
    Effect.gen(function* () {
      const { root } = repositoriesRoot();
      const alpha = { name: 'alpha', path: join(root, 'alpha') };

      const found = yield* RepositoriesOutbound.use((outbound) =>
        Effect.all([
          outbound.branchExists(alpha, 'feat/taken'),
          outbound.branchExists(alpha, 'feat/linked'),
          outbound.branchExists(alpha, 'feat/free'),
        ]),
      ).pipe(Effect.provide(layerGit({ root, worktreesRoot: worktreesOf(root) })));

      expect(found).toEqual([true, true, false]);
    }),
  );

  it.live("checks a branch name with git's rule", () =>
    Effect.gen(function* () {
      const { root } = repositoriesRoot();
      const alpha = { name: 'alpha', path: join(root, 'alpha') };

      const valid = yield* RepositoriesOutbound.use((outbound) =>
        Effect.all([
          outbound.isValidBranchName(alpha, 'feat/ok'),
          outbound.isValidBranchName(alpha, 'feat/a.lock'),
          outbound.isValidBranchName(alpha, 'feat/x..y'),
        ]),
      ).pipe(Effect.provide(layerGit({ root, worktreesRoot: worktreesOf(root) })));

      expect(valid).toEqual([true, false, false]);
    }),
  );
});

describe('Planets.layerGit for issues', () => {
  const planet = (root: string, name: string) => ({ name, path: join(root, name) });

  it.live('reads the origin URL, and none without a remote', () =>
    Effect.gen(function* () {
      const { root, origin } = repositoriesRoot();

      const urls = yield* RepositoriesOutbound.use((outbound) =>
        Effect.all([
          outbound.originUrl(planet(root, 'alpha')),
          outbound.originUrl(planet(root, 'beta')),
        ]),
      ).pipe(Effect.provide(layerGit({ root, worktreesRoot: worktreesOf(root) })));

      expect(urls).toEqual([Option.some(origin), Option.none()]);
    }),
  );

  it.live('lists the worktrees with their branches, the primary checkout first', () =>
    Effect.gen(function* () {
      const { root } = repositoriesRoot();
      run(join(root, 'alpha'), 'worktree', 'add', '--quiet', '--detach', join(root, 'detached'));

      const worktrees = yield* RepositoriesOutbound.use((outbound) =>
        outbound.worktrees(planet(root, 'alpha')),
      ).pipe(Effect.provide(layerGit({ root, worktreesRoot: worktreesOf(root) })));

      expect(worktrees).toEqual([
        { path: join(root, 'alpha'), branch: 'main' },
        { path: join(root, 'detached'), branch: undefined },
        { path: join(root, 'linked'), branch: 'feat/linked' },
      ]);
    }),
  );

  it.live('fails to list the worktrees of a folder that is no repository', () =>
    Effect.gen(function* () {
      const { root } = repositoriesRoot();

      const error = yield* RepositoriesOutbound.use((outbound) =>
        outbound.worktrees(planet(root, 'notes')),
      ).pipe(Effect.provide(layerGit({ root, worktreesRoot: worktreesOf(root) })), Effect.flip);

      expect(error).toBeInstanceOf(RepositoryGitError);
    }),
  );
});

describe('Planets.layerGit for closing a worktree', () => {
  const alpha = (root: string) => ({ name: 'alpha', path: join(root, 'alpha') });
  const hasChanges = (root: string) =>
    RepositoriesOutbound.use((outbound) =>
      outbound.hasChanges(alpha(root), join(root, 'linked')),
    ).pipe(Effect.provide(layerGit({ root, worktreesRoot: worktreesOf(root) })));

  it.live('sees no changes in a clean worktree', () =>
    Effect.gen(function* () {
      const { root } = repositoriesRoot();

      expect(yield* hasChanges(root)).toBe(false);
    }),
  );

  it.live('sees a modified file and an untracked file as changes', () =>
    Effect.gen(function* () {
      const { root } = repositoriesRoot();
      writeFileSync(join(root, 'linked', 'README.md'), 'changed\n');
      const modified = yield* hasChanges(root);
      run(join(root, 'linked'), 'checkout', '--quiet', '--', 'README.md');
      writeFileSync(join(root, 'linked', 'new.txt'), 'new\n');
      const untracked = yield* hasChanges(root);

      expect([modified, untracked]).toEqual([true, true]);
    }),
  );

  it.live('fails for a folder that is no worktree', () =>
    Effect.gen(function* () {
      const { root } = repositoriesRoot();

      const error = yield* RepositoriesOutbound.use((outbound) =>
        outbound.hasChanges(alpha(root), join(root, 'notes')),
      ).pipe(Effect.provide(layerGit({ root, worktreesRoot: worktreesOf(root) })), Effect.flip);

      expect(error).toBeInstanceOf(RepositoryGitError);
    }),
  );
});

describe('Planets.layerGit for a worktree of its own', () => {
  const alpha = (root: string) => ({ name: 'alpha', path: join(root, 'alpha') });
  const planets = (root: string) => layerGit({ root, worktreesRoot: worktreesOf(root) });

  it.live('adds a worktree on a new branch from the base, in a folder named by the branch', () =>
    Effect.gen(function* () {
      const { root } = repositoriesRoot();

      const added = yield* RepositoriesOutbound.use((outbound) =>
        outbound.addWorktree(alpha(root), { branch: 'feat/new-thing', base: 'origin/main' }),
      ).pipe(Effect.provide(planets(root)));

      const path = join(worktreesOf(root), 'alpha', 'feat-new-thing');
      expect(added).toEqual({ path, branch: 'feat/new-thing' });
      expect(run(path, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('feat/new-thing');
      expect(run(path, 'rev-parse', 'HEAD')).toBe(
        run(join(root, 'alpha'), 'rev-parse', 'origin/main'),
      );
    }),
  );

  it.live('fails to add a worktree on a branch that exists', () =>
    Effect.gen(function* () {
      const { root } = repositoriesRoot();

      const error = yield* RepositoriesOutbound.use((outbound) =>
        outbound.addWorktree(alpha(root), { branch: 'feat/linked', base: 'origin/main' }),
      ).pipe(Effect.provide(planets(root)), Effect.flip);

      expect(error).toBeInstanceOf(RepositoryGitError);
    }),
  );

  it.live('removes a clean worktree and keeps its branch', () =>
    Effect.gen(function* () {
      const { root } = repositoriesRoot();

      yield* RepositoriesOutbound.use((outbound) =>
        outbound.removeWorktree(alpha(root), join(root, 'linked'), false),
      ).pipe(Effect.provide(planets(root)));

      expect(existsSync(join(root, 'linked'))).toBe(false);
      expect(run(join(root, 'alpha'), 'branch', '--list', 'feat/linked')).toContain('feat/linked');
    }),
  );

  it.live('removes a worktree with changes only with force', () =>
    Effect.gen(function* () {
      const { root } = repositoriesRoot();
      writeFileSync(join(root, 'linked', 'new.txt'), 'new\n');
      const remove = (force: boolean) =>
        RepositoriesOutbound.use((outbound) =>
          outbound.removeWorktree(alpha(root), join(root, 'linked'), force),
        ).pipe(Effect.provide(planets(root)));

      const refused = yield* Effect.flip(remove(false));
      const keptAfterRefusal = existsSync(join(root, 'linked'));
      yield* remove(true);

      expect(refused).toBeInstanceOf(RepositoryGitError);
      expect(keptAfterRefusal).toBe(true);
      expect(existsSync(join(root, 'linked'))).toBe(false);
    }),
  );

  it.live('says so when removing the worktree takes longer than it may', () =>
    Effect.gen(function* () {
      const { root } = repositoriesRoot();
      // A git that never finishes in time, found first on the PATH while the test runs.
      const slow = mkdtempSync(join(tmpdir(), 'slow-git-'));
      writeFileSync(join(slow, 'git'), '#!/bin/sh\nsleep 5\n', { mode: 0o755 });
      const path = process.env['PATH'];
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          process.env['PATH'] = `${slow}:${path ?? ''}`;
        }),
        () =>
          Effect.sync(() => {
            process.env['PATH'] = path;
          }),
      );

      const error = yield* RepositoriesOutbound.use((outbound) =>
        outbound.removeWorktree(alpha(root), join(root, 'linked'), true),
      ).pipe(
        Effect.provide(layerGit({ root, worktreesRoot: worktreesOf(root), removeTimeoutMs: 100 })),
        Effect.flip,
      );

      expect(error.reason).toBe('git worktree remove failed: git ran out of time after 100 ms.');
    }).pipe(Effect.scoped),
  );
});

describe('Planets.layerGit for releases (spec 036)', () => {
  const planet = (root: string, name: string) => ({ name, path: join(root, name) });

  it.live('fetches the tags, names a ref’s commit, and lists the commits since a tag', () =>
    Effect.gen(function* () {
      const { root, seed } = repositoriesRoot();
      run(seed, 'tag', 'app-v0.1.0');
      mkdirSync(join(seed, 'apps'));
      writeFileSync(join(seed, 'apps', 'a.ts'), 'a\n');
      run(seed, 'add', '.');
      run(seed, 'commit', '--quiet', '-m', 'fix(app): a', '-m', 'BREAKING CHANGE: moved');
      writeFileSync(join(seed, 'README.md'), 'seed 2\n');
      run(seed, 'commit', '--quiet', '-am', 'docs: words');
      run(seed, 'push', '--quiet', '--tags', 'origin', 'HEAD:main');
      const head = run(seed, 'rev-parse', 'HEAD').trim();

      const found = yield* RepositoriesOutbound.use((outbound) =>
        Effect.gen(function* () {
          const alpha = planet(root, 'alpha');
          const base = yield* outbound.defaultBase(alpha);
          yield* outbound.fetchTags(alpha);
          return {
            tags: yield* outbound.tags(alpha),
            head: yield* outbound.commitOf(alpha, base),
            since: yield* outbound.commits(alpha, 'app-v0.1.0', base),
            all: yield* outbound.commits(alpha, undefined, base),
            bad: yield* outbound.commitOf(alpha, 'nope').pipe(Effect.flip),
          };
        }),
      ).pipe(Effect.provide(layerGit({ root, worktreesRoot: worktreesOf(root) })));

      expect(found.tags).toEqual(['app-v0.1.0']);
      expect(found.head).toBe(head);
      expect(found.since).toEqual([
        { subject: 'fix(app): a', body: 'BREAKING CHANGE: moved', files: ['apps/a.ts'] },
        { subject: 'docs: words', body: '', files: ['README.md'] },
      ]);
      expect(found.all.map((commit) => commit.subject)).toEqual([
        'seed',
        'fix(app): a',
        'docs: words',
      ]);
      expect(found.bad).toBeInstanceOf(RepositoryGitError);
    }),
  );

  it.live('lists the tags that contain a commit (spec 046)', () =>
    Effect.gen(function* () {
      const { root, seed } = repositoriesRoot();
      const merge = run(seed, 'rev-parse', 'HEAD').trim();
      run(seed, 'tag', 'app-v0.1.0');
      writeFileSync(join(seed, 'README.md'), 'seed 2\n');
      run(seed, 'commit', '--quiet', '-am', 'fix: later');
      run(seed, 'tag', 'app-v0.2.0');
      const later = run(seed, 'rev-parse', 'HEAD').trim();
      run(seed, 'push', '--quiet', '--tags', 'origin', 'HEAD:main');

      const found = yield* RepositoriesOutbound.use((outbound) =>
        Effect.gen(function* () {
          const alpha = planet(root, 'alpha');
          yield* outbound.fetchTags(alpha);
          return {
            merge: yield* outbound.tagsContaining(alpha, merge),
            later: yield* outbound.tagsContaining(alpha, later),
            bad: yield* outbound.tagsContaining(alpha, 'nope').pipe(Effect.flip),
          };
        }),
      ).pipe(Effect.provide(layerGit({ root, worktreesRoot: worktreesOf(root) })));

      expect([...found.merge].sort()).toEqual(['app-v0.1.0', 'app-v0.2.0']);
      expect(found.later).toEqual(['app-v0.2.0']);
      expect(found.bad).toBeInstanceOf(RepositoryGitError);
    }),
  );
});

describe('Planets.layerGit for reading code (spec 054)', () => {
  const planet = (root: string, name: string) => ({ name, path: join(root, name) });

  // `code` is cloned from a bare `origin` whose `main` has text, a symlink, a binary file, a
  // secret-like file and paths that look like git options; it has an ignored `.env` and an
  // uncommitted file on disk. `local` has a commit and no remote; `empty` has no commit.
  const codeRoot = () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'code-')));
    const root = join(base, 'root');
    const origin = join(base, 'origin.git');
    mkdirSync(root);
    run(base, 'init', '--quiet', '--bare', '--initial-branch=main', origin);
    const seed = join(base, 'seed');
    run(base, 'clone', '--quiet', origin, seed);
    mkdirSync(join(seed, 'src'));
    mkdirSync(join(seed, 'assets'));
    mkdirSync(join(seed, 'config'));
    writeFileSync(join(seed, 'README.md'), 'Birds\n');
    writeFileSync(
      join(seed, 'src', 'sound.ts'),
      'export const identify = () => birdnet();\nconst BirdNet = 1;\n',
    );
    writeFileSync(join(seed, 'assets', 'bird.png'), Buffer.from([0x89, 0x50, 0x00, 0x47, 0x0a]));
    writeFileSync(join(seed, 'config', '.env.production'), 'TOKEN=birdnet\n');
    writeFileSync(join(seed, '--output=x'), 'option-like birdnet\n');
    writeFileSync(join(seed, '.gitignore'), '.env\n');
    symlinkSync('README.md', join(seed, 'src', 'link'));
    run(seed, 'add', '.');
    run(seed, 'commit', '--quiet', '-m', 'seed');
    run(seed, 'push', '--quiet', 'origin', 'HEAD:main');
    run(root, 'clone', '--quiet', origin, 'code');
    writeFileSync(join(root, 'code', '.env'), 'TOKEN=ignored\n');
    writeFileSync(join(root, 'code', 'draft.ts'), 'uncommitted birdnet\n');
    run(root, 'init', '--quiet', '--initial-branch=main', 'local');
    writeFileSync(join(root, 'local', 'a.txt'), 'a\n');
    run(join(root, 'local'), 'add', '.');
    run(join(root, 'local'), 'commit', '--quiet', '-m', 'a');
    run(root, 'init', '--quiet', 'empty');
    return { root, origin, seed };
  };

  const provide = (root: string) =>
    Effect.provide(layerGit({ root, worktreesRoot: worktreesOf(root) }));

  it.live('reads origin’s default branch, and fetches only when asked', () =>
    Effect.gen(function* () {
      const { root, seed } = codeRoot();
      const first = run(seed, 'rev-parse', 'HEAD').trim();
      writeFileSync(join(seed, 'README.md'), 'Birds 2\n');
      run(seed, 'commit', '--quiet', '-am', 'second');
      run(seed, 'push', '--quiet', 'origin', 'HEAD:main');
      const second = run(seed, 'rev-parse', 'HEAD').trim();

      const found = yield* RepositoriesOutbound.use((outbound) =>
        Effect.gen(function* () {
          const code = planet(root, 'code');
          return {
            unfetched: yield* outbound.codeRevision(code, false),
            fetched: yield* outbound.codeRevision(code, true),
          };
        }),
      ).pipe(provide(root));

      expect(found.unfetched).toEqual({ ref: 'origin/main', commit: first });
      expect(found.fetched).toEqual({ ref: 'origin/main', commit: second });
    }),
  );

  it.live('reads the last fetched commit with a note when the fetch fails', () =>
    Effect.gen(function* () {
      const { root, seed } = codeRoot();
      const first = run(seed, 'rev-parse', 'HEAD').trim();
      run(join(root, 'code'), 'remote', 'set-url', 'origin', join(root, '..', 'gone.git'));

      const revision = yield* RepositoriesOutbound.use((outbound) =>
        outbound.codeRevision(planet(root, 'code'), true),
      ).pipe(provide(root));

      expect(revision.ref).toBe('origin/main');
      expect(revision.commit).toBe(first);
      expect(revision.note).toMatch(/fetch failed/u);
    }),
  );

  it.live(
    'reads HEAD with a note for a planet without origin, and fails for one without commits',
    () =>
      Effect.gen(function* () {
        const { root } = codeRoot();
        const head = run(join(root, 'local'), 'rev-parse', 'HEAD').trim();

        const found = yield* RepositoriesOutbound.use((outbound) =>
          Effect.gen(function* () {
            return {
              local: yield* outbound.codeRevision(planet(root, 'local'), true),
              empty: yield* outbound.codeRevision(planet(root, 'empty'), true).pipe(Effect.flip),
            };
          }),
        ).pipe(provide(root));

        expect(found.local.ref).toBe('HEAD');
        expect(found.local.commit).toBe(head);
        expect(found.local.note).toMatch(/no origin/u);
        expect(found.empty).toBeInstanceOf(RepositoryGitError);
      }),
  );

  it.live('lists the committed regular files, without symlinks and files only on disk', () =>
    Effect.gen(function* () {
      const { root, seed } = codeRoot();
      const commit = run(seed, 'rev-parse', 'HEAD').trim();

      const found = yield* RepositoriesOutbound.use((outbound) =>
        Effect.gen(function* () {
          const code = planet(root, 'code');
          return {
            all: yield* outbound.listCodeFiles(code, commit, ''),
            src: yield* outbound.listCodeFiles(code, commit, 'src'),
            none: yield* outbound.listCodeFiles(code, commit, 'nope'),
          };
        }),
      ).pipe(provide(root));

      expect(found.all.map((file) => file.path)).toEqual([
        '--output=x',
        '.gitignore',
        'README.md',
        'assets/bird.png',
        'config/.env.production',
        'src/sound.ts',
      ]);
      expect(found.src).toEqual([{ path: 'src/sound.ts' }]);
      expect(found.none).toEqual([]);
    }),
  );

  it.live('searches the committed text files with an extended expression', () =>
    Effect.gen(function* () {
      const { root, seed } = codeRoot();
      const commit = run(seed, 'rev-parse', 'HEAD').trim();

      const found = yield* RepositoriesOutbound.use((outbound) =>
        Effect.gen(function* () {
          const code = planet(root, 'code');
          const search = (pattern: string, folder = '', ignoreCase = false) =>
            outbound.searchCode(code, commit, { pattern, folder, ignoreCase });
          return {
            exact: yield* search('birdnet\\(\\)'),
            folder: yield* search('birdnet', 'src', true),
            option: yield* search('--output'),
            none: yield* search('nightingale'),
            invalid: yield* search('(').pipe(Effect.flip),
          };
        }),
      ).pipe(provide(root));

      expect(found.exact).toEqual({
        matches: [
          { path: 'src/sound.ts', line: 1, text: 'export const identify = () => birdnet();' },
        ],
        cut: false,
      });
      expect(found.folder.matches.map((match) => match.line)).toEqual([1, 2]);
      expect(found.option).toEqual({ matches: [], cut: false });
      expect(found.none).toEqual({ matches: [], cut: false });
      expect(found.invalid).toBeInstanceOf(RepositoryGitError);
    }),
  );

  it.live('searches no binary file and keeps every committed text match', () =>
    Effect.gen(function* () {
      const { root, seed } = codeRoot();
      const commit = run(seed, 'rev-parse', 'HEAD').trim();

      const found = yield* RepositoriesOutbound.use((outbound) =>
        outbound.searchCode(planet(root, 'code'), commit, {
          pattern: 'birdnet|P',
          folder: '',
          ignoreCase: false,
        }),
      ).pipe(provide(root));

      expect(found.matches.map((match) => match.path)).toEqual([
        '--output=x',
        'config/.env.production',
        'src/sound.ts',
      ]);
    }),
  );

  it.live(
    'reads paths with tabs, newlines and unicode, takes folders literally, and skips submodules',
    () =>
      Effect.gen(function* () {
        const { root, seed } = codeRoot();
        mkdirSync(join(seed, 'src*'));
        writeFileSync(join(seed, 'src*', 'star.ts'), 'birdnet star\n');
        writeFileSync(join(seed, 'tab\tname.ts'), 'birdnet tab\n');
        writeFileSync(join(seed, 'nl\nname.ts'), 'birdnet newline\n');
        writeFileSync(join(seed, 'vögel.ts'), 'birdnet umlaut\n');
        run(seed, 'add', '.');
        run(
          seed,
          'update-index',
          '--add',
          '--cacheinfo',
          `160000,${run(seed, 'rev-parse', 'HEAD').trim()},sub`,
        );
        run(seed, 'commit', '--quiet', '-m', 'odd paths');
        const commit = run(seed, 'rev-parse', 'HEAD').trim();

        const found = yield* RepositoriesOutbound.use((outbound) =>
          Effect.gen(function* () {
            const code = { name: 'seed', path: seed };
            return {
              all: yield* outbound.listCodeFiles(code, commit, ''),
              star: yield* outbound.listCodeFiles(code, commit, 'src*'),
              magic: yield* outbound.listCodeFiles(code, commit, ':(top)src'),
              matches: yield* outbound.searchCode(code, commit, {
                pattern: 'birdnet (tab|newline|umlaut|star)',
                folder: '',
                ignoreCase: false,
              }),
              sub: yield* outbound.readCodeFile(code, commit, 'sub', 1_000),
              badCommit: yield* outbound.listCodeFiles(code, '--output=x', '').pipe(Effect.flip),
            };
          }),
        ).pipe(provide(root));

        expect(found.all.map((file) => file.path)).toEqual(
          expect.arrayContaining(['tab\tname.ts', 'nl\nname.ts', 'vögel.ts', 'src*/star.ts']),
        );
        expect(found.all.map((file) => file.path)).not.toContain('sub');
        expect(found.star).toEqual([{ path: 'src*/star.ts' }]);
        expect(found.magic).toEqual([]);
        expect(found.matches.matches.map((match) => match.path).sort()).toEqual(
          ['nl\nname.ts', 'src*/star.ts', 'tab\tname.ts', 'vögel.ts'].sort(),
        );
        expect(found.sub).toEqual({ _tag: 'missing' });
        expect(found.badCommit).toBeInstanceOf(RepositoryGitError);
      }),
  );

  it.live(
    'reads a committed file, and tells a missing path, a folder, a symlink and a large file',
    () =>
      Effect.gen(function* () {
        const { root, seed } = codeRoot();
        const commit = run(seed, 'rev-parse', 'HEAD').trim();

        const found = yield* RepositoriesOutbound.use((outbound) =>
          Effect.gen(function* () {
            const code = planet(root, 'code');
            const read = (path: string, maxBytes = 1_000_000) =>
              outbound.readCodeFile(code, commit, path, maxBytes);
            return {
              file: yield* read('README.md'),
              option: yield* read('--output=x'),
              missing: yield* read('draft.ts'),
              ignored: yield* read('.env'),
              folder: yield* read('src'),
              symlink: yield* read('src/link'),
              large: yield* read('src/sound.ts', 10),
            };
          }),
        ).pipe(provide(root));

        expect(found.file._tag === 'content' && new TextDecoder().decode(found.file.bytes)).toBe(
          'Birds\n',
        );
        expect(found.option._tag).toBe('content');
        expect(found.missing).toEqual({ _tag: 'missing' });
        expect(found.ignored).toEqual({ _tag: 'missing' });
        expect(found.folder).toEqual({ _tag: 'missing' });
        expect(found.symlink).toEqual({ _tag: 'symlink' });
        expect(found.large).toEqual({ _tag: 'tooLarge', size: 60 });
      }),
  );
});

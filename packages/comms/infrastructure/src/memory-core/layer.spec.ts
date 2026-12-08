import { describe, expect, it } from '@effect/vitest';
import {
  GitHostOutbound,
  GitHostRefusedError,
  MemoryCoreOutbound,
  type MemoryCoreRemote,
} from '@pocket-comms/comms-application';
import { parseEntry, renderTodo, type Note, type Todo } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Redacted from 'effect/Redacted';
import * as TestClock from 'effect/testing/TestClock';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitEnvironment } from '../repositories/git.js';
import { layer } from './layer.js';

const git = (cwd: string, ...args: ReadonlyArray<string>) =>
  execFileSync('git', [...args], { cwd, env: gitEnvironment(process.env), encoding: 'utf-8' });

const todo = (overrides: Partial<Todo> = {}): Todo => ({
  id: '2026-12-05-vm-disk-filling',
  kind: 'todo',
  created: '2026-12-05T08:14:30.000Z',
  tags: ['alert', 'pocket-cloud'],
  status: 'open',
  source: 'alert',
  planet: 'pocket-cloud',
  alert: { fingerprint: '3f9a', startsAt: '2026-12-05T08:14:00Z' },
  resolved: undefined,
  agent: undefined,
  from: undefined,
  title: 'Colima VM disk / is 84 % full',
  labels: { alertname: 'VmDiskFilling' },
  description: 'Prune.',
  links: [],
  diagnosis: undefined,
  ...overrides,
});

/** A Gitea stand-in: a folder whose `<owner>/<name>.git` are bare repositories. */
const forge = () => {
  const root = mkdtempSync(join(tmpdir(), 'comms-forge-'));
  mkdirSync(join(root, 'me'));
  git(join(root, 'me'), 'init', '-q', '--bare', '-b', 'main', 'memory-core.git');
  return { root, bare: join(root, 'me', 'memory-core.git') };
};

/** A git host whose token belongs to `mission-control`, or that refuses every token. */
const gitHost = (refuse = false) =>
  Layer.succeed(
    GitHostOutbound,
    GitHostOutbound.of({
      identify: () =>
        refuse
          ? Effect.fail(new GitHostRefusedError({ reason: 'Gitea refused the token.' }))
          : Effect.succeed({
              id: 1,
              login: 'mission-control',
              email: 'mission-control@pocket.local',
            }),
    }),
  );

/** The memory core at the bare repository `bare`, as a git host would give it. */
const remoteOf = (bare: string, token = 'tok-secret'): MemoryCoreRemote => ({
  host: 'gitea',
  address: {
    server: 'http://localhost:3000',
    serverHost: 'localhost:3000',
    path: 'me/memory-core',
    apiBase: 'http://localhost:3000/api/v1',
    cloneUrl: bare,
  },
  token: Redacted.make(token),
});

/** The adapter alone, with no memory core in use yet. */
const adapter = (stateDir: string, refuse = false) =>
  MemoryCoreOutbound.pipe(Effect.provide(layer({ stateDir }).pipe(Layer.provide(gitHost(refuse)))));

const outbound = (root: string, stateDir: string, refuse = false) =>
  Effect.gen(function* () {
    const core = yield* adapter(stateDir, refuse);
    yield* core.use(remoteOf(join(root, 'me', 'memory-core.git')));
    return core;
  });

/** A second checkout of the memory core, as the owner would have. */
const checkout = (bare: string) => {
  const path = join(mkdtempSync(join(tmpdir(), 'comms-owner-')), 'core');
  git(tmpdir(), 'clone', '-q', bare, path);
  git(path, 'config', 'user.name', 'owner');
  git(path, 'config', 'user.email', 'owner@example.com');
  return path;
};

const state = () => mkdtempSync(join(tmpdir(), 'comms-state-'));

const note = (overrides: Partial<Note> = {}): Note => ({
  id: 'worktree-no-git-identity',
  kind: 'note',
  created: '2026-12-06T10:00:00.000Z',
  updated: '2026-12-06T10:00:00.000Z',
  planet: 'pocket-comms',
  summary: 'Worktrees have no git identity.',
  tags: ['git'],
  body: '# Worktrees have no git identity',
  ...overrides,
});

// Every test runs real git against a local bare repository; on a busy machine that takes a while.
describe('the memory core', { timeout: 30_000 }, () => {
  it.effect('writes the first to-do to an empty repository with the README and folders', () =>
    Effect.gen(function* () {
      const { root, bare } = forge();
      const core = yield* outbound(root, state());
      yield* core.write({ entries: [todo()] }, 'Add to-do 2026-12-05-vm-disk-filling');

      const owner = checkout(bare);
      expect(existsSync(join(owner, 'README.md'))).toBe(true);
      expect(existsSync(join(owner, 'notes', '.gitkeep'))).toBe(true);
      expect(
        parseEntry(readFileSync(join(owner, 'todos', '2026-12-05-vm-disk-filling.md'), 'utf-8')),
      ).toEqual(todo());
      expect(git(owner, 'log', '--format=%an|%s').trim()).toBe(
        'mission-control|Add to-do 2026-12-05-vm-disk-filling',
      );
    }),
  );

  it.effect('reads what the owner pushed meanwhile, and skips what it cannot read', () =>
    Effect.gen(function* () {
      const { root, bare } = forge();
      const core = yield* outbound(root, state());
      yield* core.write({ entries: [todo()] }, 'Add');
      const owner = checkout(bare);
      writeFileSync(join(owner, 'todos', 'other.md'), renderTodo(todo({ id: 'other' })));
      writeFileSync(join(owner, 'todos', 'broken.md'), '# not an entry');
      git(owner, 'add', '-A');
      git(owner, 'commit', '-q', '-m', 'Add by hand');
      git(owner, 'push', '-q');

      const read = yield* core.entries({ fresh: true });
      expect(read.entries.map((entry) => entry.id).sort()).toEqual([
        '2026-12-05-vm-disk-filling',
        'other',
      ]);
      expect([...read.fileIds].sort()).toEqual(['2026-12-05-vm-disk-filling', 'broken', 'other']);
    }),
  );

  it.effect('makes no commit when nothing changed', () =>
    Effect.gen(function* () {
      const { root, bare } = forge();
      const core = yield* outbound(root, state());
      yield* core.write({ entries: [todo()] }, 'Add');
      yield* core.write({ entries: [todo()] }, 'Again');
      expect(git(bare, 'rev-list', '--count', 'main').trim()).toBe('1');
    }),
  );

  it.effect('rebases on what the owner pushed and pushes both', () =>
    Effect.gen(function* () {
      const { root, bare } = forge();
      const core = yield* outbound(root, state());
      yield* core.write({ entries: [todo()] }, 'Add');
      const owner = checkout(bare);
      writeFileSync(join(owner, 'notes', 'idea.md'), '# idea\n');
      git(owner, 'add', '-A');
      git(owner, 'commit', '-q', '-m', 'Note by hand');
      git(owner, 'push', '-q');

      yield* core.write({ entries: [todo({ status: 'done' })] }, 'Done');
      expect(git(bare, 'log', '--format=%s', 'main').trim().split('\n')).toEqual([
        'Done',
        'Note by hand',
        'Add',
      ]);
    }),
  );

  it.effect('keeps a commit it could not push and pushes it with the next write', () =>
    Effect.gen(function* () {
      const { root, bare } = forge();
      const stateDir = state();
      const core = yield* outbound(root, stateDir);
      yield* core.write({ entries: [todo()] }, 'Add');
      // The bare repository refuses pushes for a while.
      const hook = join(bare, 'hooks', 'pre-receive');
      writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });

      const failed = yield* Effect.flip(
        core.write({ entries: [todo({ status: 'done' })] }, 'Done'),
      );
      expect(failed._tag).toBe('MemoryCorePushError');
      expect(git(bare, 'rev-list', '--count', 'main').trim()).toBe('1');
      const clone = join(stateDir, 'memory-core');
      expect(git(clone, 'log', '-1', '--format=%s').trim()).toBe('Done');

      writeFileSync(hook, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
      yield* core.write({ entries: [todo({ status: 'done', diagnosis: 'Cache.' })] }, 'Diagnosis');
      expect(git(bare, 'log', '--format=%s', 'main').trim().split('\n')).toEqual([
        'Diagnosis',
        'Done',
        'Add',
      ]);
    }),
  );

  it.effect('reads an entry only from the file its id names', () =>
    Effect.gen(function* () {
      const { root, bare } = forge();
      const core = yield* outbound(root, state());
      yield* core.write({ entries: [todo()] }, 'Add');
      const owner = checkout(bare);
      writeFileSync(join(owner, 'todos', 'renamed.md'), renderTodo(todo({ id: 'elsewhere' })));
      git(owner, 'add', '-A');
      git(owner, 'commit', '-q', '-m', 'Rename by hand');
      git(owner, 'push', '-q');

      const read = yield* core.entries({ fresh: true });
      expect(read.entries.map((entry) => entry.id)).toEqual(['2026-12-05-vm-disk-filling']);
    }),
  );

  it.effect('refuses to write a to-do whose id is not a file name', () =>
    Effect.gen(function* () {
      const { root, bare } = forge();
      const core = yield* outbound(root, state());
      const failed = yield* Effect.flip(
        core.write({ entries: [todo({ id: '../escape' })] }, 'Add'),
      );
      expect(failed).toMatchObject({ _tag: 'MemoryCoreError' });
      expect(git(bare, 'rev-list', '--all', '--count').trim()).toBe('0');
    }),
  );

  it.effect('lets the memory core win when an unpushed commit conflicts, and writes again', () =>
    Effect.gen(function* () {
      const { root, bare } = forge();
      const core = yield* outbound(root, state());
      yield* core.write({ entries: [todo()] }, 'Add');
      const hook = join(bare, 'hooks', 'pre-receive');
      writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
      yield* Effect.flip(core.write({ entries: [todo({ planet: 'local' })] }, 'Done locally'));
      writeFileSync(hook, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
      const owner = checkout(bare);
      const file = join(owner, 'todos', '2026-12-05-vm-disk-filling.md');
      writeFileSync(file, renderTodo(todo({ planet: 'owner', title: 'Edited by hand' })));
      git(owner, 'commit', '-q', '-am', 'Edit by hand');
      git(owner, 'push', '-q');

      yield* core.write({ entries: [todo({ diagnosis: 'Cache.' })] }, 'Diagnosis');
      expect(git(bare, 'log', '--format=%s', 'main').trim().split('\n')).toEqual([
        'Diagnosis',
        'Edit by hand',
        'Add',
      ]);
    }),
  );

  it.effect('recovers from a clone that a failed write left dirty', () =>
    Effect.gen(function* () {
      const { root, bare } = forge();
      const stateDir = state();
      const core = yield* outbound(root, stateDir);
      yield* core.write({ entries: [todo()] }, 'Add');
      const clone = join(stateDir, 'memory-core');
      writeFileSync(join(clone, 'todos', '2026-12-05-vm-disk-filling.md'), 'half written');
      writeFileSync(join(clone, 'todos', 'stray.md'), 'stray');

      yield* core.write({ entries: [todo({ status: 'done' })] }, 'Done');
      const owner = checkout(bare);
      expect(existsSync(join(owner, 'todos', 'stray.md'))).toBe(false);
      expect(git(bare, 'rev-list', '--count', 'main').trim()).toBe('2');
    }),
  );

  it.effect('finishes a start that stopped after git init', () =>
    Effect.gen(function* () {
      const { root, bare } = forge();
      const stateDir = state();
      mkdirSync(join(stateDir, 'memory-core'));
      git(join(stateDir, 'memory-core'), 'init', '-q', '-b', 'main');
      const core = yield* outbound(root, stateDir);
      yield* core.write({ entries: [todo()] }, 'Add');
      expect(git(bare, 'rev-list', '--count', 'main').trim()).toBe('1');
    }),
  );

  it.effect('fails a write when the git host refuses the token, and says so in its status', () =>
    Effect.gen(function* () {
      const { root } = forge();
      const core = yield* outbound(root, state(), true);
      const failed = yield* Effect.flip(core.write({ entries: [todo()] }, 'Add'));
      expect(failed).toMatchObject({ _tag: 'MemoryCoreError', reason: 'Gitea refused the token.' });
      expect((yield* core.connection).status).toMatchObject({
        state: 'failing',
        reason: 'Gitea refused the token.',
      });
    }),
  );

  it.effect('lists the commits that change entries, with an outside note, newest first', () =>
    Effect.gen(function* () {
      const { root, bare } = forge();
      const core = yield* outbound(root, state());
      yield* core.write({ entries: [todo()] }, 'Add');
      yield* core.write({ entries: [todo({ status: 'done' })] }, 'Done');
      const owner = checkout(bare);
      writeFileSync(join(owner, 'notes', 'cache.md'), '---\nid: "cache"\n---\n');
      writeFileSync(join(owner, 'README.md'), 'Changed by hand.');
      git(owner, 'add', '-A');
      git(owner, 'commit', '-q', '-m', 'Note by hand');
      git(owner, 'commit', '-q', '--allow-empty', '-m', 'Nothing');
      git(owner, 'push', '-q');
      yield* core.entries({ fresh: true });

      const history = yield* core.history(50);
      expect(history.map((commit) => commit.files)).toEqual([
        [{ path: 'notes/cache.md', change: 'added' }],
        [{ path: 'todos/2026-12-05-vm-disk-filling.md', change: 'changed' }],
        [
          { path: 'notes/.gitkeep', change: 'added' },
          { path: 'todos/2026-12-05-vm-disk-filling.md', change: 'added' },
        ],
      ]);
      expect((yield* core.history(1)).length).toBe(1);
    }),
  );

  it.effect('has no history while the memory core is empty', () =>
    Effect.gen(function* () {
      const { root } = forge();
      const core = yield* outbound(root, state());
      expect(yield* core.history(50)).toEqual([]);
    }),
  );

  it.effect('writes a note to its folder and removes it again (spec 055)', () =>
    Effect.gen(function* () {
      const { root, bare } = forge();
      const core = yield* outbound(root, state());
      yield* core.write({ entries: [note(), todo()] }, 'Add note worktree-no-git-identity');
      const owner = checkout(bare);
      const path = join(owner, 'notes', 'worktree-no-git-identity.md');
      expect(parseEntry(readFileSync(path, 'utf-8'), 'worktree-no-git-identity')).toEqual(note());

      yield* core.write(
        { entries: [], removed: [{ kind: 'note', id: 'worktree-no-git-identity' }] },
        'Remove note worktree-no-git-identity',
      );
      git(owner, 'pull', '-q');
      expect(existsSync(path)).toBe(false);
      expect(existsSync(join(owner, 'todos', '2026-12-05-vm-disk-filling.md'))).toBe(true);
      expect(git(bare, 'log', '-1', '--format=%s', 'main').trim()).toBe(
        'Remove note worktree-no-git-identity',
      );
    }),
  );

  it.effect('names every note file, also one it cannot read', () =>
    Effect.gen(function* () {
      const { root, bare } = forge();
      const core = yield* outbound(root, state());
      yield* core.write({ entries: [note()] }, 'Add');
      const owner = checkout(bare);
      writeFileSync(join(owner, 'notes', 'broken.md'), '# not an entry');
      git(owner, 'add', '-A');
      git(owner, 'commit', '-q', '-m', 'Broken by hand');
      git(owner, 'push', '-q');

      const read = yield* core.entries({ fresh: true });
      expect([...read.noteFileIds].sort()).toEqual(['broken', 'worktree-no-git-identity']);
      expect([...read.fileIds]).toEqual([]);
    }),
  );

  it.effect('refuses to write or remove a note whose id is not a file name', () =>
    Effect.gen(function* () {
      const { root, bare } = forge();
      const core = yield* outbound(root, state());
      expect(
        yield* Effect.flip(core.write({ entries: [note({ id: '../escape' })] }, 'Add')),
      ).toMatchObject({ _tag: 'MemoryCoreError' });
      expect(
        yield* Effect.flip(
          core.write({ entries: [], removed: [{ kind: 'todo', id: '../README' }] }, 'Remove'),
        ),
      ).toMatchObject({ _tag: 'MemoryCoreError' });
      expect(git(bare, 'rev-list', '--all', '--count').trim()).toBe('0');
    }),
  );

  it.effect('says it is not configured without a setting', () =>
    Effect.gen(function* () {
      const core = yield* adapter(state());
      expect(core.configured).toBe(false);
      expect((yield* core.connection).status).toEqual({ state: 'none' });
      expect((yield* Effect.flip(core.entries()))._tag).toBe('MemoryCoreNotConfiguredError');
      expect((yield* Effect.flip(core.write({ entries: [] }, 'x')))._tag).toBe(
        'MemoryCoreNotConfiguredError',
      );
      expect((yield* Effect.flip(core.history(50)))._tag).toBe('MemoryCoreNotConfiguredError');
    }),
  );

  it.effect('starts unchecked after use, then connects on the first read', () =>
    Effect.gen(function* () {
      const { root } = forge();
      const core = yield* outbound(root, state());
      expect((yield* core.connection).status).toEqual({ state: 'unchecked' });

      yield* core.entries();

      const connection = yield* core.connection;
      expect(connection.status).toMatchObject({ state: 'connected', user: 'mission-control' });
      expect(connection.author).toEqual({
        name: 'mission-control',
        email: 'mission-control@pocket.local',
      });
    }),
  );

  it.effect('connects a first repository, keeps the setting and writes as its user', () =>
    Effect.gen(function* () {
      const { bare } = forge();
      const core = yield* adapter(state());
      let persisted = 0;

      const connected = yield* core.connect(
        remoteOf(bare),
        Effect.sync(() => void persisted++),
      );

      expect(connected.user.login).toBe('mission-control');
      expect(persisted).toBe(1);
      expect(core.configured).toBe(true);
      yield* core.write({ entries: [todo()] }, 'Add');
      expect(git(bare, 'log', '-1', '--format=%an <%ae>', 'main').trim()).toBe(
        'mission-control <mission-control@pocket.local>',
      );
    }),
  );

  it.effect('moves the history into an empty repository and deletes the old clone', () =>
    Effect.gen(function* () {
      const { root } = forge();
      const stateDir = state();
      const core = yield* outbound(root, stateDir);
      yield* core.write({ entries: [todo()] }, 'Add');
      yield* core.write({ entries: [note()] }, 'Add note');
      const target = forge();

      yield* core.connect(remoteOf(target.bare), Effect.void);

      expect(git(target.bare, 'log', '--format=%s', 'main').trim().split('\n')).toEqual([
        'Add note',
        'Add',
      ]);
      expect(git(join(stateDir, 'memory-core'), 'remote', 'get-url', 'origin').trim()).toBe(
        target.bare,
      );
      expect(existsSync(join(stateDir, 'memory-core.next'))).toBe(false);
      expect(existsSync(join(stateDir, 'memory-core.old'))).toBe(false);
      const read = yield* core.entries();
      expect(read.entries.map((entry) => entry.id).sort()).toEqual([
        '2026-12-05-vm-disk-filling',
        'worktree-no-git-identity',
      ]);
    }),
  );

  it.effect('takes the entries of a repository that has commits', () =>
    Effect.gen(function* () {
      const { root } = forge();
      const core = yield* outbound(root, state());
      yield* core.write({ entries: [todo()] }, 'Add');
      const target = forge();
      const owner = checkout(target.bare);
      writeFileSync(join(owner, 'README.md'), '# Theirs');
      mkdirSync(join(owner, 'notes'));
      writeFileSync(
        join(owner, 'notes', 'theirs.md'),
        '---\nid: "theirs"\nkind: note\ncreated: "2026-12-01T00:00:00.000Z"\ntags: []\n---\n# Theirs\n',
      );
      git(owner, 'add', '-A');
      git(owner, 'commit', '-q', '-m', 'Theirs');
      git(owner, 'push', '-q', 'origin', 'HEAD:main');

      yield* core.connect(remoteOf(target.bare), Effect.void);

      const read = yield* core.entries();
      expect(read.entries.map((entry) => entry.id)).toEqual(['theirs']);
      expect(git(target.bare, 'rev-list', '--count', 'main').trim()).toBe('1');
    }),
  );

  it.effect('refuses a repository with branches but no main', () =>
    Effect.gen(function* () {
      const { root } = forge();
      const core = yield* outbound(root, state());
      const target = forge();
      const owner = checkout(target.bare);
      git(owner, 'commit', '-q', '--allow-empty', '-m', 'Other');
      git(owner, 'push', '-q', 'origin', 'HEAD:refs/heads/master');

      const refused = yield* Effect.flip(core.connect(remoteOf(target.bare), Effect.void));

      expect(refused._tag).toBe('GitHostRefusedError');
    }),
  );

  it.effect('refuses a move while a commit is not pushed, and changes nothing', () =>
    Effect.gen(function* () {
      const { root, bare } = forge();
      const stateDir = state();
      const core = yield* outbound(root, stateDir);
      yield* core.write({ entries: [todo()] }, 'Add');
      writeFileSync(join(bare, 'hooks', 'pre-receive'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
      yield* Effect.flip(core.write({ entries: [todo({ status: 'done' })] }, 'Done'));
      const target = forge();
      let persisted = false;

      const refused = yield* Effect.flip(
        core.connect(
          remoteOf(target.bare),
          Effect.sync(() => void (persisted = true)),
        ),
      );

      expect(refused._tag).toBe('MemoryCoreMoveRefusedError');
      expect(persisted).toBe(false);
      expect(git(target.bare, 'rev-list', '--all', '--count').trim()).toBe('0');
      expect(git(join(stateDir, 'memory-core'), 'remote', 'get-url', 'origin').trim()).toBe(bare);
    }),
  );

  it.effect('keeps the old clone and repository when the setting cannot be kept', () =>
    Effect.gen(function* () {
      const { root, bare } = forge();
      const stateDir = state();
      const core = yield* outbound(root, stateDir);
      yield* core.write({ entries: [todo()] }, 'Add');
      const target = forge();

      const failed = yield* Effect.flip(core.connect(remoteOf(target.bare), Effect.fail('disk')));

      expect(failed).toBe('disk');
      expect(git(join(stateDir, 'memory-core'), 'remote', 'get-url', 'origin').trim()).toBe(bare);
      expect(existsSync(join(stateDir, 'memory-core.next'))).toBe(false);
      yield* core.write({ entries: [todo({ status: 'done' })] }, 'Done');
      expect(git(bare, 'rev-list', '--count', 'main').trim()).toBe('2');
    }),
  );

  it.effect('refuses a token the git host refuses, and keeps the old repository', () =>
    Effect.gen(function* () {
      const { bare } = forge();
      const core = yield* adapter(state(), true);

      const refused = yield* Effect.flip(core.connect(remoteOf(bare), Effect.void));

      expect(refused).toMatchObject({ _tag: 'GitHostRefusedError' });
      expect(core.configured).toBe(false);
    }),
  );

  it.effect('says when git cannot reach the repository, without the token', () =>
    Effect.gen(function* () {
      const core = yield* adapter(state());

      const failed = yield* Effect.flip(
        core.connect(remoteOf('/nowhere/memory-core.git', 'tok-secret'), Effect.void),
      );

      expect(failed).toMatchObject({ _tag: 'GitHostRefusedError' });
      expect(JSON.stringify(failed)).not.toContain('tok-secret');
    }),
  );

  it.effect('drops the mission settings a clone from before spec 056 kept', () =>
    Effect.gen(function* () {
      const { root, bare } = forge();
      const stateDir = state();
      const clone = join(stateDir, 'memory-core');
      mkdirSync(clone);
      git(clone, 'init', '-q', '-b', 'main');
      git(clone, 'config', 'extensions.worktreeConfig', 'true');
      git(clone, 'config', '--worktree', 'user.name', 'old-bot');
      git(clone, 'config', '--worktree', 'credential.helper', 'store --file /gone');
      git(clone, 'config', '--worktree', 'remote.origin.pushurl', 'http://old/x.git');
      const core = yield* outbound(root, stateDir);

      yield* core.write({ entries: [todo()] }, 'Add');

      expect(git(bare, 'log', '-1', '--format=%an', 'main').trim()).toBe('mission-control');
      expect(existsSync(join(clone, '.git', 'config.worktree'))).toBe(false);
      expect(readFileSync(join(clone, '.git', 'config'), 'utf-8')).not.toContain('credential');
    }),
  );

  it.effect(
    'reads the clone while the repository is down, and tries again only after a while',
    () =>
      Effect.gen(function* () {
        const { root, bare } = forge();
        const core = yield* outbound(root, state());
        yield* core.write({ entries: [todo()] }, 'Add');
        renameSync(bare, `${bare}.away`);

        const read = yield* core.entries({ fresh: true });

        expect(read.entries.map((entry) => entry.id)).toEqual(['2026-12-05-vm-disk-filling']);
        expect((yield* core.connection).status.state).toBe('failing');
        // Within the next 30 seconds a read does not try the repository again.
        renameSync(`${bare}.away`, bare);
        yield* core.entries();
        expect((yield* core.connection).status.state).toBe('failing');
        yield* TestClock.adjust('31 seconds');
        yield* core.entries();
        expect((yield* core.connection).status.state).toBe('connected');
      }),
  );

  it.effect('keeps the clone for a new token of the same repository, with its new author', () =>
    Effect.gen(function* () {
      const { root, bare } = forge();
      const stateDir = state();
      const core = yield* outbound(root, stateDir);
      yield* core.write({ entries: [todo()] }, 'Add');
      const before = git(join(stateDir, 'memory-core'), 'rev-parse', 'HEAD').trim();
      let persisted = 0;

      yield* core.connect(
        remoteOf(bare, 'tok-new'),
        Effect.sync(() => void persisted++),
      );

      expect(persisted).toBe(1);
      expect(git(join(stateDir, 'memory-core'), 'rev-parse', 'HEAD').trim()).toBe(before);
      yield* core.write({ entries: [todo({ status: 'done' })] }, 'Done');
      expect(git(bare, 'rev-list', '--count', 'main').trim()).toBe('2');
    }),
  );

  it.effect('puts back a clone that a stopped move left aside', () =>
    Effect.gen(function* () {
      const { root, bare } = forge();
      const stateDir = state();
      const core = yield* outbound(root, stateDir);
      yield* core.write({ entries: [todo()] }, 'Add');
      renameSync(join(stateDir, 'memory-core'), join(stateDir, 'memory-core.old'));
      const again = yield* outbound(root, stateDir);

      yield* again.write({ entries: [todo({ status: 'done' })] }, 'Done');

      expect(git(bare, 'log', '--format=%s', 'main').trim().split('\n')).toEqual(['Done', 'Add']);
    }),
  );

  it.effect('clones again when the clone is of another repository than the setting', () =>
    Effect.gen(function* () {
      const { root, bare } = forge();
      const stateDir = state();
      const other = forge();
      const first = yield* adapter(stateDir);
      yield* first.use(remoteOf(other.bare));
      yield* first.write({ entries: [note()] }, 'Other');
      const core = yield* outbound(root, stateDir);

      yield* core.write({ entries: [todo()] }, 'Add');

      expect(git(bare, 'log', '--format=%s', 'main').trim()).toBe('Add');
      expect(git(other.bare, 'log', '--format=%s', 'main').trim()).toBe('Other');
    }),
  );
});

// A memory core without a remote (spec 066): it commits in the state folder and never pushes.
describe('the local memory core', { timeout: 30_000 }, () => {
  const local = (stateDir: string) =>
    Effect.gen(function* () {
      const core = yield* adapter(stateDir);
      yield* core.use('local');
      return core;
    });

  it.effect('commits as Pocket Comms with no remote, and reads its entries and history', () =>
    Effect.gen(function* () {
      const stateDir = state();
      const core = yield* local(stateDir);
      expect((yield* core.connection).status).toMatchObject({ state: 'local' });
      yield* core.write({ entries: [note()] }, 'Add note worktree-no-git-identity');

      const clone = join(stateDir, 'memory-core');
      expect(git(clone, 'log', '--format=%an <%ae>|%s').trim()).toBe(
        'Pocket Comms <pocket-comms@localhost>|Add note worktree-no-git-identity',
      );
      expect(git(clone, 'remote').trim()).toBe('');
      expect((yield* core.entries({ fresh: true })).entries).toEqual([note()]);
      expect((yield* core.history(5)).length).toBe(1);
      const connection = yield* core.connection;
      expect(connection.status).toMatchObject({ state: 'local' });
      expect(connection.author).toEqual({
        name: 'Pocket Comms',
        email: 'pocket-comms@localhost',
      });
    }),
  );

  it.effect('pushes its history to an empty repository when a remote is added', () =>
    Effect.gen(function* () {
      const { bare } = forge();
      const core = yield* local(state());
      yield* core.write({ entries: [note()] }, 'Add note');
      yield* core.write({ entries: [note({ id: 'second-note' })] }, 'Add second note');

      yield* core.connect(remoteOf(bare), Effect.void);

      expect(git(bare, 'log', '--format=%s', 'main').trim().split('\n')).toEqual([
        'Add second note',
        'Add note',
      ]);
      expect((yield* core.connection).status).toMatchObject({ state: 'connected' });
    }),
  );

  it.effect('takes a repository with commits while it has no entries', () =>
    Effect.gen(function* () {
      const { bare } = forge();
      const owner = checkout(bare);
      writeFileSync(join(owner, 'README.md'), '# Memory core\n');
      git(owner, 'add', '-A');
      git(owner, 'commit', '-q', '-m', 'Start');
      git(owner, 'push', '-q', 'origin', 'HEAD:main');
      const core = yield* local(state());
      yield* core.entries({ fresh: true });

      yield* core.connect(remoteOf(bare), Effect.void);
      yield* core.write({ entries: [note()] }, 'Add note');

      expect(git(bare, 'log', '--format=%s', 'main').trim().split('\n')).toEqual([
        'Add note',
        'Start',
      ]);
    }),
  );

  it.effect('refuses a repository with commits while it has entries, and keeps them', () =>
    Effect.gen(function* () {
      const { bare } = forge();
      const owner = checkout(bare);
      writeFileSync(join(owner, 'README.md'), '# Memory core\n');
      git(owner, 'add', '-A');
      git(owner, 'commit', '-q', '-m', 'Start');
      git(owner, 'push', '-q', 'origin', 'HEAD:main');
      const core = yield* local(state());
      yield* core.write({ entries: [note()] }, 'Add note');
      let persisted = false;

      const refused = yield* Effect.flip(
        core.connect(
          remoteOf(bare),
          Effect.sync(() => {
            persisted = true;
          }),
        ),
      );

      expect(refused._tag).toBe('MemoryCoreMoveRefusedError');
      expect(refused.reason).toContain('already has entries');
      expect(persisted).toBe(false);
      expect((yield* core.entries()).entries).toEqual([note()]);
      expect((yield* core.connection).status).toMatchObject({ state: 'local' });
    }),
  );

  it.effect('goes back to local, keeps an unpushed commit, and no longer pushes', () =>
    Effect.gen(function* () {
      const { root, bare } = forge();
      const stateDir = state();
      const core = yield* outbound(root, stateDir);
      yield* core.write({ entries: [todo()] }, 'Add');
      const hook = join(bare, 'hooks', 'pre-receive');
      writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
      yield* Effect.flip(core.write({ entries: [note()] }, 'Unpushed'));

      yield* core.connectLocal(Effect.void);
      yield* core.write({ entries: [note({ id: 'local-note' })] }, 'Local');

      const clone = join(stateDir, 'memory-core');
      expect(git(clone, 'log', '--format=%s').trim().split('\n')).toEqual([
        'Local',
        'Unpushed',
        'Add',
      ]);
      expect(git(clone, 'log', '-1', '--format=%an').trim()).toBe('Pocket Comms');
      expect(git(bare, 'rev-list', '--count', 'main').trim()).toBe('1');
      expect((yield* core.connection).status).toMatchObject({ state: 'local' });
    }),
  );

  it.effect('changes nothing when a local core is saved as local again', () =>
    Effect.gen(function* () {
      const stateDir = state();
      const core = yield* local(stateDir);
      yield* core.write({ entries: [note()] }, 'Add note');
      let persisted = 0;

      yield* core.connectLocal(
        Effect.sync(() => {
          persisted += 1;
        }),
      );

      expect(persisted).toBe(1);
      expect((yield* core.entries()).entries).toEqual([note()]);
      expect(git(join(stateDir, 'memory-core'), 'rev-list', '--count', 'HEAD').trim()).toBe('1');
    }),
  );
});

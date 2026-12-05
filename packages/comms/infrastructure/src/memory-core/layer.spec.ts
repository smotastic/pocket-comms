import { describe, expect, it } from '@effect/vitest';
import {
  MemoryCoreOutbound,
  MissionBotError,
  MissionBotOutbound,
} from '@pocket-comms/comms-application';
import { parseEntry, renderTodo, type Todo } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitEnvironment } from '../repositories/git.js';
import { layer, layerNone } from './layer.js';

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

/** The mission bot, which only sets the commit identity of the clone. */
const bot = (fail = false) => {
  const unused = () => Effect.die('not used by the memory core');
  return Layer.succeed(
    MissionBotOutbound,
    MissionBotOutbound.of({
      configured: true,
      settingsPath: '/release/mission/claude-settings.json',
      facts: () => Effect.die('not used by the memory core'),
      setLane: unused,
      markInProgress: unused,
      unmarkInProgress: unused,
      comment: unused,
      pushTag: unused,
      openIssue: () => Effect.die('not used by the memory core'),
      relabel: unused,
      closeIssue: unused,
      prepareWorktree: (path) =>
        fail
          ? Effect.fail(new MissionBotError({ reason: 'no token' }))
          : Effect.sync(() => {
              git(path, 'config', 'user.name', 'mission-control');
              git(path, 'config', 'user.email', 'mission-control@pocket.local');
            }),
    }),
  );
};

const outbound = (root: string, stateDir: string, failingBot = false) =>
  MemoryCoreOutbound.pipe(
    Effect.provide(
      layer({ url: 'gitea:me/memory-core.git', giteaUrl: `file://${root}`, stateDir }).pipe(
        Layer.provide(bot(failingBot)),
      ),
    ),
  );

/** A second checkout of the memory core, as the owner would have. */
const checkout = (bare: string) => {
  const path = join(mkdtempSync(join(tmpdir(), 'comms-owner-')), 'core');
  git(tmpdir(), 'clone', '-q', bare, path);
  git(path, 'config', 'user.name', 'owner');
  git(path, 'config', 'user.email', 'owner@example.com');
  return path;
};

const state = () => mkdtempSync(join(tmpdir(), 'comms-state-'));

describe('the memory core', () => {
  it.effect('writes the first to-do to an empty repository with the README and folders', () =>
    Effect.gen(function* () {
      const { root, bare } = forge();
      const core = yield* outbound(root, state());
      yield* core.write([todo()], 'Add to-do 2026-12-05-vm-disk-filling');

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
      yield* core.write([todo()], 'Add');
      const owner = checkout(bare);
      writeFileSync(join(owner, 'todos', 'other.md'), renderTodo(todo({ id: 'other' })));
      writeFileSync(join(owner, 'todos', 'broken.md'), '# not an entry');
      git(owner, 'add', '-A');
      git(owner, 'commit', '-q', '-m', 'Add by hand');
      git(owner, 'push', '-q');

      const entries = yield* core.entries({ fresh: true });
      expect(entries.map((entry) => entry.id).sort()).toEqual([
        '2026-12-05-vm-disk-filling',
        'other',
      ]);
    }),
  );

  it.effect('makes no commit when nothing changed', () =>
    Effect.gen(function* () {
      const { root, bare } = forge();
      const core = yield* outbound(root, state());
      yield* core.write([todo()], 'Add');
      yield* core.write([todo()], 'Again');
      expect(git(bare, 'rev-list', '--count', 'main').trim()).toBe('1');
    }),
  );

  it.effect('rebases on what the owner pushed and pushes both', () =>
    Effect.gen(function* () {
      const { root, bare } = forge();
      const core = yield* outbound(root, state());
      yield* core.write([todo()], 'Add');
      const owner = checkout(bare);
      writeFileSync(join(owner, 'notes', 'idea.md'), '# idea\n');
      git(owner, 'add', '-A');
      git(owner, 'commit', '-q', '-m', 'Note by hand');
      git(owner, 'push', '-q');

      yield* core.write([todo({ status: 'done' })], 'Done');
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
      yield* core.write([todo()], 'Add');
      // The bare repository refuses pushes for a while.
      const hook = join(bare, 'hooks', 'pre-receive');
      writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });

      const failed = yield* Effect.flip(core.write([todo({ status: 'done' })], 'Done'));
      expect(failed._tag).toBe('MemoryCorePushError');
      expect(git(bare, 'rev-list', '--count', 'main').trim()).toBe('1');
      const clone = join(stateDir, 'memory-core');
      expect(git(clone, 'log', '-1', '--format=%s').trim()).toBe('Done');

      writeFileSync(hook, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
      yield* core.write([todo({ status: 'done', diagnosis: 'Cache.' })], 'Diagnosis');
      expect(git(bare, 'log', '--format=%s', 'main').trim().split('\n')).toEqual([
        'Diagnosis',
        'Done',
        'Add',
      ]);
    }),
  );

  it.effect('fails a write when the mission bot cannot prepare the clone', () =>
    Effect.gen(function* () {
      const { root } = forge();
      const core = yield* outbound(root, state(), true);
      const failed = yield* Effect.flip(core.write([todo()], 'Add'));
      expect(failed).toMatchObject({ _tag: 'MemoryCoreError' });
    }),
  );

  it.effect('says it is not configured without a setting', () =>
    Effect.gen(function* () {
      const core = yield* MemoryCoreOutbound.pipe(Effect.provide(layerNone));
      expect(core.configured).toBe(false);
      expect((yield* Effect.flip(core.entries()))._tag).toBe('MemoryCoreNotConfiguredError');
      expect((yield* Effect.flip(core.write([], 'x')))._tag).toBe('MemoryCoreNotConfiguredError');
    }),
  );
});

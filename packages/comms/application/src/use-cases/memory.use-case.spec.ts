import { describe, expect, it } from '@effect/vitest';
import type { Note, Todo } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Result from 'effect/Result';
import { MemoryInbound } from '../ports/memory.inbound.port.js';
import { fakeLayer, FakeState } from '../testing/fakes.js';

const layer = () => MemoryInbound.layer.pipe(Layer.provideMerge(fakeLayer()));

const todo = (overrides: Partial<Todo> = {}): Todo => ({
  id: 'disk-1',
  kind: 'todo',
  created: '2026-12-01T08:00:30.000Z',
  tags: ['alert', 'pocket-cloud'],
  status: 'open',
  source: 'alert',
  planet: 'pocket-cloud',
  alert: { fingerprint: 'disk', startsAt: '2026-12-01T08:00:00Z' },
  resolved: undefined,
  agent: undefined,
  from: undefined,
  title: 'Disk is 91 % full',
  labels: {},
  description: '',
  links: [],
  diagnosis: undefined,
  ...overrides,
});

const note = (overrides: Partial<Note> = {}): Note => ({
  id: 'docker-cache',
  kind: 'note',
  created: '2026-12-02T08:00:00.000Z',
  updated: '2026-12-02T08:00:00.000Z',
  planet: undefined,
  summary: '',
  tags: ['disk'],
  body: '# Docker cache\n\nSee [[disk-3]], [[old-note]] and [[nothing]].',
  ...overrides,
});

const put = (state: FakeState['Service'], ...entries: ReadonlyArray<Todo | Note>) => {
  for (const entry of entries) state.memoryCore.entries.set(entry.id, entry);
};

describe('MemoryInbound.todos', () => {
  it.effect('lists one row per alert with its latest firing, state and firings', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      const closed = { status: 'done', resolved: '2026-12-01T09:00:00Z' } as const;
      put(
        state,
        todo({ ...closed }),
        todo({
          id: 'disk-2',
          ...closed,
          alert: { fingerprint: 'disk', startsAt: '2026-12-02T08:00:00Z' },
        }),
        todo({
          id: 'disk-3',
          ...closed,
          alert: { fingerprint: 'disk', startsAt: '2026-12-03T08:00:00Z' },
        }),
        todo({
          id: 'cpu-1',
          title: 'CPU',
          planet: 'pocket-comms',
          alert: { fingerprint: 'cpu', startsAt: '2026-12-02T10:00:00Z' },
        }),
        note(),
      );

      const list = yield* (yield* MemoryInbound).todos;

      expect(list.configured).toBe(true);
      expect(list.rows.map((row) => [row.id, row.state, row.firings, row.planet])).toEqual([
        ['disk-3', 'closed-by-itself', 3, 'pocket-cloud'],
        ['cpu-1', 'open', 1, 'pocket-comms'],
      ]);
      expect(list.rows[0]).toMatchObject({
        title: 'Disk is 91 % full',
        resolved: '2026-12-01T09:00:00Z',
        investigation: null,
      });
    }).pipe(Effect.provide(layer())),
  );

  it.effect('says when the instance has no memory core', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.memoryCore.configured = false;
      const inbound = yield* MemoryInbound;
      expect(yield* inbound.todos).toEqual({ configured: false, rows: [] });
      expect(yield* inbound.notes()).toEqual({ configured: false, notes: [] });
      expect(yield* inbound.changes).toEqual({ configured: false, changes: [] });
    }).pipe(Effect.provide(layer())),
  );
});

describe('MemoryInbound.notes', () => {
  it.effect('lists the notes newest first with their titles', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      put(
        state,
        note(),
        note({
          id: 'old-note',
          created: '2026-11-01T08:00:00.000Z',
          body: 'No heading.',
          tags: [],
        }),
        todo(),
      );

      const list = yield* (yield* MemoryInbound).notes();

      const fields = { summary: '', planet: null };
      expect(list).toEqual({
        configured: true,
        notes: [
          {
            id: 'docker-cache',
            title: 'Docker cache',
            tags: ['disk'],
            created: '2026-12-02T08:00:00.000Z',
            updated: '2026-12-02T08:00:00.000Z',
            ...fields,
          },
          {
            id: 'old-note',
            title: 'old-note',
            tags: [],
            created: '2026-11-01T08:00:00.000Z',
            updated: '2026-12-02T08:00:00.000Z',
            ...fields,
          },
        ],
      });
    }).pipe(Effect.provide(layer())),
  );

  it.effect('reads one note with the entries its wiki links name', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      put(state, note(), note({ id: 'old-note', body: '# Old' }), todo({ id: 'disk-3' }));

      const read = yield* (yield* MemoryInbound).note('docker-cache');

      expect(read).toEqual({
        id: 'docker-cache',
        title: 'Docker cache',
        tags: ['disk'],
        created: '2026-12-02T08:00:00.000Z',
        updated: '2026-12-02T08:00:00.000Z',
        summary: '',
        planet: null,
        body: '# Docker cache\n\nSee [[disk-3]], [[old-note]] and [[nothing]].',
        links: [
          { id: 'disk-3', kind: 'todo', title: 'Disk is 91 % full' },
          { id: 'old-note', kind: 'note', title: 'Old' },
        ],
      });
    }).pipe(Effect.provide(layer())),
  );

  it.effect('fails for an id that is no note', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      put(state, todo());
      const inbound = yield* MemoryInbound;
      expect((yield* Effect.flip(inbound.note('disk-1')))._tag).toBe('NoteNotFoundError');
      expect((yield* Effect.flip(inbound.note('missing')))._tag).toBe('NoteNotFoundError');
    }).pipe(Effect.provide(layer())),
  );
});

describe('MemoryInbound notes kept by agents (spec 055)', () => {
  const input = {
    summary: 'Worktrees have no git identity.',
    planet: 'app',
    tags: ['git'],
    body: '# No git identity\n\nUse `git -c`.',
  };

  it.effect('filters the note list by planet, tag and text', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      put(
        state,
        note({ id: 'app-note', planet: 'app', tags: ['git'], body: '# App\n\nuser.name' }),
        note({ id: 'global', tags: ['effect'], body: '# Global' }),
        note({ id: 'other', planet: 'other', tags: ['git'], body: '# Other' }),
      );
      const inbound = yield* MemoryInbound;
      const ids = (filter: Parameters<typeof inbound.notes>[0]) =>
        Effect.map(inbound.notes(filter), (list) => list.notes.map((each) => each.id).sort());

      expect(yield* ids({ planet: 'app' })).toEqual(['app-note', 'global']);
      expect(yield* ids({ tag: 'git' })).toEqual(['app-note', 'other']);
      expect(yield* ids({ q: 'USER.NAME' })).toEqual(['app-note']);
      expect(yield* ids({ planet: 'other', tag: 'git' })).toEqual(['other']);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('creates a note in one commit with equal created and updated', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      const created = yield* (yield* MemoryInbound).createNote('no-git-identity', input);

      expect(created).toMatchObject({
        id: 'no-git-identity',
        title: 'No git identity',
        summary: 'Worktrees have no git identity.',
        planet: 'app',
        tags: ['git'],
      });
      expect(created.updated).toBe(created.created);
      expect(state.memoryCore.entries.get('no-git-identity')).toMatchObject({
        kind: 'note',
        planet: 'app',
      });
      expect(state.memoryCore.commits).toEqual([
        { message: 'Add note no-git-identity', ids: ['no-git-identity'] },
      ]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('refuses to create a note whose file exists, readable or not', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      put(state, note());
      state.memoryCore.unreadable.add('broken');
      const inbound = yield* MemoryInbound;

      expect(yield* Effect.flip(inbound.createNote('docker-cache', input))).toMatchObject({
        _tag: 'NoteExistsError',
        id: 'docker-cache',
      });
      expect((yield* Effect.flip(inbound.createNote('broken', input)))._tag).toBe(
        'NoteExistsError',
      );
      expect(state.memoryCore.commits).toEqual([]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('refuses to create a note whose id differs only in case from a file', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      put(state, note());
      const failed = yield* Effect.flip((yield* MemoryInbound).createNote('Docker-Cache', input));
      expect(failed).toMatchObject({ _tag: 'NoteExistsError', id: 'Docker-Cache' });
      expect(state.memoryCore.commits).toEqual([]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('lets only one of two creates of the same id at once write', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      const inbound = yield* MemoryInbound;
      const results = yield* Effect.all(
        [inbound.createNote('same', input), inbound.createNote('same', input)].map(Effect.result),
        { concurrency: 'unbounded' },
      );
      expect(results.filter(Result.isSuccess)).toHaveLength(1);
      expect(results.filter(Result.isFailure).map((result) => result.failure._tag)).toEqual([
        'NoteExistsError',
      ]);
      expect(state.memoryCore.commits).toHaveLength(1);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('refuses a write that fails the checks, naming the field', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      const inbound = yield* MemoryInbound;
      const failed = yield* Effect.flip(
        inbound.createNote('no-git-identity', { ...input, planet: 'pluto', body: ' ' }),
      );
      expect(failed).toMatchObject({ _tag: 'InvalidInputError' });
      if (failed._tag === 'InvalidInputError') {
        expect(failed.issues.map((issue) => issue.field)).toEqual(['body', 'planet']);
      }
      const badId = yield* Effect.flip(inbound.createNote('../escape', input));
      expect(badId).toMatchObject({ _tag: 'InvalidInputError', issues: [{ field: 'id' }] });
      expect(state.memoryCore.commits).toEqual([]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('replaces a note, keeping created and moving updated', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      put(
        state,
        note({ created: '2026-01-01T00:00:00.000Z', updated: '2026-01-01T00:00:00.000Z' }),
      );

      const replaced = yield* (yield* MemoryInbound).replaceNote('docker-cache', {
        ...input,
        planet: null,
      });

      expect(replaced).toMatchObject({
        id: 'docker-cache',
        created: '2026-01-01T00:00:00.000Z',
        planet: null,
        summary: 'Worktrees have no git identity.',
        body: '# No git identity\n\nUse `git -c`.',
      });
      expect(replaced.updated).toBe(new Date(0).toISOString());
      expect(state.memoryCore.commits).toEqual([
        { message: 'Change note docker-cache', ids: ['docker-cache'] },
      ]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('deletes a note in one commit', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      put(state, note());
      yield* (yield* MemoryInbound).deleteNote('docker-cache');
      expect(state.memoryCore.entries.has('docker-cache')).toBe(false);
      expect(state.memoryCore.commits).toEqual([
        { message: 'Remove note docker-cache', ids: ['docker-cache'] },
      ]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('fails to replace or delete a note that is not there, also a to-do', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      put(state, todo());
      const inbound = yield* MemoryInbound;
      expect((yield* Effect.flip(inbound.replaceNote('missing', input)))._tag).toBe(
        'NoteNotFoundError',
      );
      expect((yield* Effect.flip(inbound.deleteNote('disk-1')))._tag).toBe('NoteNotFoundError');
      expect(state.memoryCore.commits).toEqual([]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('fails a write without a memory core', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.memoryCore.configured = false;
      expect((yield* Effect.flip((yield* MemoryInbound).createNote('x', input)))._tag).toBe(
        'MemoryCoreNotConfiguredError',
      );
    }).pipe(Effect.provide(layer())),
  );
});

describe('MemoryInbound.changes', () => {
  it.effect('lists one row per changed entry with its current title', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      put(state, note(), todo());
      state.memoryCore.history = [
        {
          sha: 'bbb',
          at: '2026-12-03T08:00:00.000Z',
          files: [
            { path: 'notes/docker-cache.md', change: 'changed' },
            { path: 'notes/gone.md', change: 'removed' },
            { path: 'README.md', change: 'changed' },
          ],
        },
        {
          sha: 'aaa',
          at: '2026-12-01T08:00:00.000Z',
          files: [{ path: 'todos/disk-1.md', change: 'added' }],
        },
      ];

      const list = yield* (yield* MemoryInbound).changes;

      expect(list).toEqual({
        configured: true,
        changes: [
          {
            commit: 'bbb',
            at: '2026-12-03T08:00:00.000Z',
            id: 'docker-cache',
            kind: 'note',
            change: 'changed',
            title: 'Docker cache',
            exists: true,
          },
          {
            commit: 'bbb',
            at: '2026-12-03T08:00:00.000Z',
            id: 'gone',
            kind: 'note',
            change: 'removed',
            title: 'gone',
            exists: false,
          },
          {
            commit: 'aaa',
            at: '2026-12-01T08:00:00.000Z',
            id: 'disk-1',
            kind: 'todo',
            change: 'added',
            title: 'Disk is 91 % full',
            exists: true,
          },
        ],
      });
    }).pipe(Effect.provide(layer())),
  );
});

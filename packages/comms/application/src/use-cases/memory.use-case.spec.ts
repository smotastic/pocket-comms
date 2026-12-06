import { describe, expect, it } from '@effect/vitest';
import type { Note, Todo } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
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
      expect(yield* inbound.notes).toEqual({ configured: false, notes: [] });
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

      const list = yield* (yield* MemoryInbound).notes;

      expect(list).toEqual({
        configured: true,
        notes: [
          {
            id: 'docker-cache',
            title: 'Docker cache',
            tags: ['disk'],
            created: '2026-12-02T08:00:00.000Z',
          },
          { id: 'old-note', title: 'old-note', tags: [], created: '2026-11-01T08:00:00.000Z' },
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

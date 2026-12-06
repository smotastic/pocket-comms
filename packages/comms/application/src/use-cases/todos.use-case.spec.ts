import { describe, expect, it } from '@effect/vitest';
import { investigationTask, type AlertFiring, type Todo } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { TodosInbound } from '../ports/todos.inbound.port.js';
import { fakeAgent, fakeLayer, FakeState, fakeSubscription } from '../testing/fakes.js';

const layer = () => TodosInbound.layer.pipe(Layer.provideMerge(fakeLayer()));

const firing = (overrides: Partial<AlertFiring> = {}): AlertFiring => ({
  status: 'firing',
  fingerprint: '3f9a',
  startsAt: '2026-12-05T08:14:00Z',
  endsAt: undefined,
  labels: { alertname: 'VmDiskFilling', planet: 'app' },
  annotations: { summary: 'Disk is 84 % full', description: 'Prune.' },
  generatorURL: undefined,
  dashboardURL: undefined,
  panelURL: undefined,
  ...overrides,
});

const ID = '2026-12-05-vm-disk-filling';

const stored = (state: FakeState['Service'], id = ID): Todo => {
  const entry = state.memoryCore.entries.get(id);
  if (entry?.kind !== 'todo') throw new Error(`no to-do ${id}`);
  return entry;
};

const receive = (alerts: ReadonlyArray<AlertFiring>) =>
  TodosInbound.use((inbound) => inbound.receive(alerts));

describe('TodosInbound.receive', () => {
  it.effect('writes a new to-do in one commit and notifies every device', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.pushSubscriptions.push(fakeSubscription('phone'));

      const received = yield* receive([firing()]);

      expect(received).toEqual({ created: [ID], changed: [] });
      expect(stored(state)).toMatchObject({
        status: 'open',
        planet: 'app',
        title: 'Disk is 84 % full',
      });
      expect(state.memoryCore.commits).toEqual([{ message: `Add to-do ${ID}`, ids: [ID] }]);
      expect(state.pushes.map((push) => push.notification)).toEqual([
        {
          title: 'Disk is 84 % full',
          body: 'Alert on app',
          tag: `todo:${ID}`,
          url: `/todos/${ID}?from=push`,
        },
      ]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('updates a repeated firing without a notification', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.pushSubscriptions.push(fakeSubscription('phone'));
      yield* receive([firing()]);

      const received = yield* receive([
        firing({ annotations: { summary: 'Disk is 90 % full', description: 'Prune.' } }),
      ]);

      expect(received).toEqual({ created: [], changed: [ID] });
      expect(stored(state).title).toBe('Disk is 90 % full');
      expect(state.pushes).toHaveLength(1);
      expect(state.memoryCore.commits.at(-1)?.message).toBe(`Update to-do ${ID}`);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('makes no commit when nothing changed', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      yield* receive([firing()]);
      yield* receive([firing()]);
      expect(state.memoryCore.commits).toHaveLength(1);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('notifies once the to-do is committed, even when its push failed', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.pushSubscriptions.push(fakeSubscription('phone'));
      state.memoryCore.pushFailure = 'Gitea is down';

      const failed = yield* Effect.flip(receive([firing()]));

      expect(failed._tag).toBe('MemoryCorePushError');
      expect(state.pushes).toHaveLength(1);
      state.memoryCore.pushFailure = undefined;
      expect(yield* receive([firing()])).toEqual({ created: [], changed: [] });
      expect(state.pushes).toHaveLength(1);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('pushes a commit left behind even when the alerts change nothing', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      yield* receive([firing()]);
      state.memoryCore.pushFailure = 'Gitea is down';

      const failed = yield* Effect.flip(receive([firing()]));
      expect(failed._tag).toBe('MemoryCorePushError');
      expect(state.memoryCore.commits).toHaveLength(1);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('never gives a new to-do the id of a file it cannot read', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.memoryCore.unreadable.add(ID);
      expect((yield* receive([firing()])).created).toEqual([`${ID}-2`]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('notifies no one when the write fails', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.pushSubscriptions.push(fakeSubscription('phone'));
      state.memoryCore.failure = 'conflict';

      expect((yield* Effect.flip(receive([firing()])))._tag).toBe('MemoryCoreError');
      expect(state.pushes).toEqual([]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('fails without a memory core', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      state.memoryCore.configured = false;
      expect((yield* Effect.flip(receive([firing()])))._tag).toBe('MemoryCoreNotConfiguredError');
    }).pipe(Effect.provide(layer())),
  );
});

describe('TodosInbound.list and read', () => {
  it.effect('lists the open to-dos and says when there is no memory core', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      yield* receive([firing()]);

      const list = yield* TodosInbound.use((inbound) => inbound.list);
      expect(list).toEqual({
        configured: true,
        todos: [
          {
            id: ID,
            title: 'Disk is 84 % full',
            source: 'alert',
            planet: 'app',
            status: 'open',
            created: expect.any(String),
            resolved: null,
            investigation: null,
          },
        ],
      });

      state.memoryCore.configured = false;
      expect(yield* TodosInbound.use((inbound) => inbound.list)).toEqual({
        configured: false,
        todos: [],
      });
    }).pipe(Effect.provide(layer())),
  );

  it.effect('reads one to-do with its details, and fails for an unknown id', () =>
    Effect.gen(function* () {
      yield* receive([firing({ generatorURL: 'http://prometheus/graph' })]);

      const todo = yield* TodosInbound.use((inbound) => inbound.read(ID));
      expect(todo).toMatchObject({
        id: ID,
        startsAt: '2026-12-05T08:14:00Z',
        labels: { alertname: 'VmDiskFilling', planet: 'app' },
        description: 'Prune.',
        links: [{ label: 'Source', url: 'http://prometheus/graph' }],
        diagnosis: null,
        investigation: null,
        earlierFirings: [],
      });
      const missing = yield* Effect.flip(TodosInbound.use((inbound) => inbound.read('nope')));
      expect(missing).toMatchObject({ _tag: 'TodoNotFoundError', id: 'nope' });
    }).pipe(Effect.provide(layer())),
  );
});

describe('TodosInbound.read, earlier firings', () => {
  it.effect('lists the other firings of the same alert, newest first, with their states', () =>
    Effect.gen(function* () {
      yield* receive([firing({ startsAt: '2026-12-03T08:00:00Z' })]);
      yield* receive([
        firing({
          status: 'resolved',
          startsAt: '2026-12-03T08:00:00Z',
          endsAt: '2026-12-03T09:00:00Z',
        }),
      ]);
      yield* receive([firing({ startsAt: '2026-12-04T08:00:00Z' })]);
      yield* receive([firing()]);

      const todo = yield* TodosInbound.use((inbound) => inbound.read(ID));
      expect(todo.earlierFirings).toEqual([
        { id: '2026-12-04-vm-disk-filling', state: 'open', startsAt: '2026-12-04T08:00:00Z' },
        {
          id: '2026-12-03-vm-disk-filling',
          state: 'closed-by-itself',
          startsAt: '2026-12-03T08:00:00Z',
        },
      ]);
    }).pipe(Effect.provide(layer())),
  );
});

describe('TodosInbound.done', () => {
  it.effect('marks the to-do done, which leaves the list', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      yield* receive([firing()]);

      const todo = yield* TodosInbound.use((inbound) => inbound.done(ID));

      expect(todo.status).toBe('done');
      expect(state.memoryCore.commits.at(-1)).toEqual({
        message: `Mark to-do ${ID} done`,
        ids: [ID],
      });
      expect((yield* TodosInbound.use((inbound) => inbound.list)).todos).toEqual([]);
    }).pipe(Effect.provide(layer())),
  );
});

describe('TodosInbound.investigate', () => {
  const investigate = () =>
    TodosInbound.use((inbound) => inbound.investigate({ id: ID, agent: 'claude' }));

  it.effect('starts a new task with the investigation and names it in the to-do', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      yield* receive([firing()]);

      const started = yield* investigate();

      const branch = `chore/investigate-${ID}`;
      expect(started).toMatchObject({
        branch,
        agent: { started: true, prompted: true },
        todoNote: undefined,
      });
      const ref = started.agent?.ref ?? '';
      expect(stored(state).agent).toEqual({ branch, agent: ref });
      expect(state.calls).toContainEqual(
        expect.objectContaining({ method: 'prompt', params: investigationTask(stored(state)) }),
      );
    }).pipe(Effect.provide(layer())),
  );

  it.effect('refuses a second investigation', () =>
    Effect.gen(function* () {
      yield* receive([firing()]);
      yield* investigate();
      const second = yield* Effect.flip(investigate());
      expect(second).toMatchObject({ _tag: 'InvestigationExistsError', id: ID });
    }).pipe(Effect.provide(layer())),
  );

  it.effect('keeps the start and says so when the to-do cannot name it', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      yield* receive([firing()]);
      state.memoryCore.failure = 'conflict';

      const started = yield* investigate();
      expect(started.todoNote).toContain('conflict');
    }).pipe(Effect.provide(layer())),
  );

  it.effect('shows whether the investigation is live', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      yield* receive([firing()]);
      const started = yield* investigate();
      const ref = started.agent?.ref ?? '';
      state.agents.push(fakeAgent({ paneId: 'p9', name: ref }));

      const live = yield* TodosInbound.use((inbound) => inbound.read(ID));
      expect(live.investigation).toEqual({ branch: started.branch, agent: ref, live: true });

      state.agents = state.agents.filter((agent) => agent.name !== ref);
      const gone = yield* TodosInbound.use((inbound) => inbound.read(ID));
      expect(gone.investigation?.live).toBe(false);
    }).pipe(Effect.provide(layer())),
  );

  it.effect('fails for an unknown to-do before anything starts', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      const failed = yield* Effect.flip(investigate());
      expect(failed._tag).toBe('TodoNotFoundError');
      expect(state.calls).toEqual([]);
    }).pipe(Effect.provide(layer())),
  );
});

describe('TodosInbound.diagnose', () => {
  it.effect('writes the diagnosis, replacing an earlier one', () =>
    Effect.gen(function* () {
      const state = yield* FakeState;
      yield* receive([firing()]);
      yield* TodosInbound.use((inbound) => inbound.diagnose(ID, 'First.'));

      const todo = yield* TodosInbound.use((inbound) => inbound.diagnose(ID, 'The cache grew.'));

      expect(todo.diagnosis).toBe('The cache grew.');
      expect(stored(state).diagnosis).toBe('The cache grew.');
      expect(state.memoryCore.commits.at(-1)?.message).toBe(`Add the diagnosis of to-do ${ID}`);
    }).pipe(Effect.provide(layer())),
  );
});

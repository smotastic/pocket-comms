import {
  agentRef,
  applyAlerts,
  otherFirings,
  investigationBranch,
  investigationTask,
  openTodos,
  todoNotification,
  todoStateOf,
  withDiagnosis,
  type AlertFiring,
  type Entry,
  type Todo,
} from '@pocket-comms/comms-domain';
import { notifyAll, PushSender, PushSubscriptions } from '@smotastic/pocket-push';
import * as Context from 'effect/Context';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Semaphore from 'effect/Semaphore';
import type {
  AlertsReceivedDto,
  InvestigateInput,
  InvestigationStartedDto,
  TodoDto,
  TodoListDto,
  TodoSummaryDto,
} from '../dto/todo.dto.js';
import {
  InvestigationExistsError,
  TodoNotFoundError,
  type MemoryCoreError,
  type MemoryCoreNotConfiguredError,
  type MemoryCorePushError,
} from '../errors.js';
import { MemoryCoreOutbound } from '../ports/memory-core.outbound.port.js';
import { MultiplexerOutbound } from '../ports/multiplexer.outbound.port.js';
import { makeCreateTask } from './create-task.use-case.js';
import { makePlanetRegistry } from './planet-registry.js';

// The to-dos of the memory core (spec 051): alerts become to-dos, one per firing; the owner lists,
// reads and closes them, and starts an investigation through the spec 005 `create` use case. Every
// change reads the memory core fresh and writes it under one lock, so two changes never race.

export type TodosError =
  | MemoryCoreError
  | MemoryCoreNotConfiguredError
  | MemoryCorePushError
  | TodoNotFoundError
  | InvestigationExistsError;

const isTodo = (entry: Entry): entry is Todo => entry.kind === 'todo';

export const summaryOf = (todo: Todo): TodoSummaryDto => ({
  id: todo.id,
  title: todo.title,
  source: todo.source,
  planet: todo.planet,
  status: todo.status,
  created: todo.created,
  resolved: todo.resolved ?? null,
  investigation: todo.agent ?? null,
});

const detailOf = (todo: Todo, live: boolean, todos: ReadonlyArray<Todo>): TodoDto => ({
  ...summaryOf(todo),
  startsAt: todo.alert.startsAt,
  labels: todo.labels,
  description: todo.description,
  links: todo.links,
  diagnosis: todo.diagnosis ?? null,
  investigation: todo.agent === undefined ? null : { ...todo.agent, live },
  otherFirings: otherFirings(todos, todo).map((firing) => ({
    id: firing.id,
    state: todoStateOf(firing),
    startsAt: firing.alert.startsAt,
  })),
});

/** The commit message of a webhook's changes. */
const alertsMessage = (created: ReadonlyArray<string>, changed: ReadonlyArray<string>) => {
  const parts = [
    ...(created.length === 0 ? [] : [`Add to-do ${created.join(', ')}`]),
    ...(changed.length === 0 ? [] : [`Update to-do ${changed.join(', ')}`]),
  ];
  return parts.join('; ');
};

export const makeTodos = Effect.gen(function* () {
  const memoryCore = yield* MemoryCoreOutbound;
  const multiplexer = yield* MultiplexerOutbound;
  const { create } = yield* makeCreateTask;
  const { planets } = yield* makePlanetRegistry;
  const push = Context.make(PushSubscriptions, yield* PushSubscriptions).pipe(
    Context.add(PushSender, yield* PushSender),
  );
  const lock = yield* Semaphore.make(1);

  const todosOf = (fresh: boolean) =>
    Effect.map(memoryCore.entries({ fresh }), (read) => read.entries.filter(isTodo));

  /** The to-do with this id, and every to-do of the same read. */
  const find = Effect.fnUntraced(function* (id: string, fresh: boolean) {
    const todos = yield* todosOf(fresh);
    const todo = todos.find((each) => each.id === id);
    if (todo === undefined) return yield* new TodoNotFoundError({ id });
    return { todo, todos };
  });

  const isLive = (todo: Todo) =>
    todo.agent === undefined
      ? Effect.succeed(false)
      : multiplexer.snapshot.pipe(
          Effect.map((snapshot) =>
            snapshot.agents.some((agent) => agentRef(agent) === todo.agent?.agent),
          ),
          Effect.orElseSucceed(() => false),
        );

  const notify = (todos: ReadonlyArray<Todo>) =>
    Effect.forEach(todos, (todo) =>
      notifyAll(todoNotification(todo)).pipe(
        Effect.provideContext(push),
        Effect.catchTag('PushStoreError', (error) =>
          Effect.logWarning('Push devices could not be read').pipe(
            Effect.annotateLogs({ reason: error.reason }),
          ),
        ),
      ),
    ).pipe(Effect.asVoid);

  const receive = Effect.fn('Todos.receive')(function* (alerts: ReadonlyArray<AlertFiring>) {
    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const read = yield* memoryCore.entries({ fresh: true });
        const now = new Date(yield* Clock.currentTimeMillis).toISOString();
        const names = new Set((yield* planets).map((planet) => planet.name));
        const change = applyAlerts(read.entries.filter(isTodo), alerts, {
          planets: names,
          now,
          taken: read.fileIds,
        });
        const created = change.created.map((todo) => todo.id);
        const changed = change.writes.map((todo) => todo.id).filter((id) => !created.includes(id));
        const received: AlertsReceivedDto = { created, changed };
        // Nothing to change still pushes a commit an earlier push left behind.
        if (change.writes.length === 0) {
          yield* memoryCore.write({ entries: [] }, 'Push the memory core');
          return received;
        }
        // A to-do whose commit exists notifies once, even when the push failed: the next call
        // finds it and pushes, and notifies no one again.
        yield* memoryCore
          .write({ entries: change.writes }, alertsMessage(created, changed))
          .pipe(
            Effect.tapError((error) =>
              error._tag === 'MemoryCorePushError' ? notify(change.created) : Effect.void,
            ),
          );
        yield* notify(change.created);
        return received;
      }),
    );
  });

  const list = Effect.gen(function* () {
    if (!memoryCore.configured) return { configured: false, todos: [] } satisfies TodoListDto;
    const todos = yield* todosOf(false);
    return { configured: true, todos: openTodos(todos).map(summaryOf) } satisfies TodoListDto;
  }).pipe(Effect.withSpan('Todos.list'));

  const read = Effect.fn('Todos.read')(function* (id: string) {
    const { todo, todos } = yield* find(id, false);
    return detailOf(todo, yield* isLive(todo), todos);
  });

  /** Changes one to-do under the lock and writes it with `message`. */
  const change = (id: string, message: string, next: (todo: Todo) => Todo) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const { todo, todos } = yield* find(id, true);
        const changed = next(todo);
        yield* memoryCore.write({ entries: [changed] }, message);
        return detailOf(changed, yield* isLive(changed), todos);
      }),
    );

  const done = (id: string) =>
    change(id, `Mark to-do ${id} done`, (todo) => ({ ...todo, status: 'done' })).pipe(
      Effect.withSpan('Todos.done'),
    );

  const diagnose = (id: string, text: string) =>
    change(id, `Add the diagnosis of to-do ${id}`, (todo) => withDiagnosis(todo, text)).pipe(
      Effect.withSpan('Todos.diagnose'),
    );

  const investigate = Effect.fn('Todos.investigate')(function* (input: InvestigateInput) {
    const { todo } = yield* find(input.id, true);
    if (todo.agent !== undefined) {
      return yield* new InvestigationExistsError({ id: todo.id, branch: todo.agent.branch });
    }
    const created = yield* create({
      planet: todo.planet,
      task: investigationTask(todo),
      branch: investigationBranch(todo.id),
      agent: input.agent,
      model: input.model,
    });
    const investigation = { branch: created.branch, agent: created.agent?.ref ?? created.branch };
    // The task exists now; a to-do that cannot name it never fails the start.
    const todoNote = yield* change(
      todo.id,
      `Start the investigation of to-do ${todo.id}`,
      (current) => ({ ...current, agent: investigation }),
    ).pipe(
      Effect.as(undefined),
      Effect.catch((error) =>
        Effect.succeed(
          `The to-do does not name the investigation: ${'reason' in error ? error.reason : error._tag}`,
        ),
      ),
    );
    return { ...created, todoNote } satisfies InvestigationStartedDto;
  });

  return { receive, list, read, done, investigate, diagnose };
});

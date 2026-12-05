import type { AlertFiring } from '@pocket-comms/comms-domain';
import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type {
  AlertsReceivedDto,
  InvestigateInput,
  InvestigationStartedDto,
  TodoDto,
  TodoListDto,
} from '../dto/todo.dto.js';
import type {
  InvestigationExistsError,
  MemoryCoreError,
  MemoryCoreNotConfiguredError,
  MemoryCorePushError,
  TodoNotFoundError,
  BranchExistsError,
  MultiplexerRejectedError,
  MultiplexerUnavailableError,
  RepositoryGitError,
} from '../errors.js';
import type { InvalidInputError } from '@pocket-comms/comms-domain';
import { makeTodos } from '../use-cases/todos.use-case.js';

type ReadError = MemoryCoreError | MemoryCoreNotConfiguredError;
type WriteError = ReadError | MemoryCorePushError;

/** How starting the investigation's new task fails, as `POST /tasks` does. */
export type CreateTaskError =
  | InvalidInputError
  | RepositoryGitError
  | BranchExistsError
  | MultiplexerUnavailableError
  | MultiplexerRejectedError;

// The inbound port of the to-dos (spec 051): alerts that become to-dos in the memory core, the
// owner's lists, and investigations started from them.

export class TodosInbound extends Context.Service<
  TodosInbound,
  {
    /** Turns a webhook's alerts into to-dos, and notifies the owner of each new one. */
    readonly receive: (
      alerts: ReadonlyArray<AlertFiring>,
    ) => Effect.Effect<AlertsReceivedDto, WriteError>;
    readonly list: Effect.Effect<TodoListDto, ReadError>;
    readonly read: (id: string) => Effect.Effect<TodoDto, ReadError | TodoNotFoundError>;
    readonly done: (id: string) => Effect.Effect<TodoDto, WriteError | TodoNotFoundError>;
    /** Starts a new task with the to-do's investigation, and names it in the to-do. */
    readonly investigate: (
      input: InvestigateInput,
    ) => Effect.Effect<
      InvestigationStartedDto,
      ReadError | TodoNotFoundError | InvestigationExistsError | CreateTaskError
    >;
    /** Writes the investigation's diagnosis into the to-do, replacing an earlier one. */
    readonly diagnose: (
      id: string,
      text: string,
    ) => Effect.Effect<TodoDto, WriteError | TodoNotFoundError>;
  }
>()('comms/application/TodosInbound') {
  static readonly layer = Layer.effect(TodosInbound, makeTodos);
}

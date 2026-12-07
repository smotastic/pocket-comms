import { MemoryInbound } from './memory.inbound.port.js';
import { MissionsInbound } from './missions.inbound.port.js';
import type { InvalidInputError } from '@pocket-comms/comms-domain';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type * as Stream from 'effect/Stream';
import type {
  BrainstormEventDto,
  BrainstormStateDto,
  BrainstormStoredEntryDto,
  ProposalDecisionInput,
} from '../dto/brainstorm.dto.js';
import type {
  BrainstormBusyError,
  BrainstormNotSetUpError,
  GiteaNotConfiguredError,
  GiteaUnavailableError,
  IssueChangedError,
  IssueNotFoundError,
  NoGiteaRemoteError,
  ProposalDecidedError,
  ProposalNotFoundError,
} from '../errors.js';
import { makeBrainstorm } from '../use-cases/brainstorm.use-case.js';

// The inbound port of the brainstorm resource (ADR 0006, spec 013). The server holds one for its
// lifetime: Pi's turns run in the layer's scope.

export class BrainstormInbound extends Context.Service<
  BrainstormInbound,
  {
    readonly state: Effect.Effect<BrainstormStateDto>;
    /**
     * The brainstorm's entries after `after`, the reply Pi has written so far, then what follows: every
     * entry once, and no text twice. A New brainstorm starts with `brainstormStarted`.
     */
    readonly events: (after: number) => Stream.Stream<BrainstormEventDto>;
    /**
     * The stored entries after `after`, oldest first, once: the stream's replay without the draft,
     * for a client that cannot follow a stream (spec 057).
     */
    readonly entries: (after: number) => Effect.Effect<ReadonlyArray<BrainstormStoredEntryDto>>;
    /**
     * Adds the owner's message with the images it attaches, by image id, and starts Pi's
     * answer, without waiting for it.
     */
    readonly send: (
      text: string,
      imageIds?: ReadonlyArray<string>,
    ) => Effect.Effect<void, BrainstormNotSetUpError | BrainstormBusyError | InvalidInputError>;
    /**
     * Creates the issue of an open proposal, applies an open edit while the issue's title and body
     * are unchanged since Pi read them, or discards either; then tells Pi in a new turn.
     */
    readonly decide: (
      id: string,
      decision: ProposalDecisionInput,
    ) => Effect.Effect<
      void,
      | BrainstormNotSetUpError
      | BrainstormBusyError
      | ProposalNotFoundError
      | ProposalDecidedError
      | InvalidInputError
      | NoGiteaRemoteError
      | GiteaNotConfiguredError
      | GiteaUnavailableError
      | IssueNotFoundError
      | IssueChangedError
    >;
    /** Stops a running answer and starts an empty brainstorm. */
    readonly reset: () => Effect.Effect<void>;
  }
>()('comms/application/BrainstormInbound') {
  // It sends issues on missions; the same missions layer the server provides, built once.
  static readonly layer = Layer.effect(BrainstormInbound, makeBrainstorm).pipe(
    Layer.provide(Layer.mergeAll(MissionsInbound.layer, MemoryInbound.layer)),
  );
}

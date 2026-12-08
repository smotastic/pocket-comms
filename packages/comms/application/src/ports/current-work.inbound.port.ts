import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type { CurrentWorkDto } from '../dto/current-work.dto.js';
import type {
  AgentNotFoundError,
  MultiplexerUnavailableError,
  PullRequestsStoreError,
} from '../errors.js';
import { makeCurrentWork } from '../use-cases/current-work.use-case.js';

// The inbound port of an agent's current work (spec 068). `ref` is an agent's name, or its pane id.

export class CurrentWorkInbound extends Context.Service<
  CurrentWorkInbound,
  {
    /** The agent's issue and its attached pull requests, each read from its forge now. */
    readonly find: (
      ref: string,
    ) => Effect.Effect<
      CurrentWorkDto,
      AgentNotFoundError | MultiplexerUnavailableError | PullRequestsStoreError
    >;
  }
>()('comms/application/CurrentWorkInbound') {
  static readonly layer = Layer.effect(CurrentWorkInbound, makeCurrentWork);
}

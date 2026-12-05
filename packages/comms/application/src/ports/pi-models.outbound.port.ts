import type { ModelOption } from '@pocket-comms/comms-domain';
import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';

/** The models Pi can run on this machine (`pi --list-models`); none when Pi cannot tell. */
export class PiModelsOutbound extends Context.Service<
  PiModelsOutbound,
  {
    readonly list: Effect.Effect<ReadonlyArray<ModelOption>>;
  }
>()('comms/application/PiModelsOutbound') {}

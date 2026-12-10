import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';

/** The ids of the voice messages the home listener delivered (spec 070), the newest kept. */
export class DeliveredVoiceMessagesOutbound extends Context.Service<
  DeliveredVoiceMessagesOutbound,
  {
    readonly has: (id: string) => Effect.Effect<boolean>;
    readonly remember: (id: string) => Effect.Effect<void>;
  }
>()('comms/application/DeliveredVoiceMessagesOutbound') {}

import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { makeNotify } from '../use-cases/notify.use-case.js';

// The inbound port of the push watcher: it notifies the owner's devices when an agent needs them.
// The devices and keys, and subscribing and unsubscribing, are `@smotastic/pocket-push`'s.

export class PushInbound extends Context.Service<
  PushInbound,
  {
    /** Watches the agents and notifies the devices; it runs until it is interrupted. */
    readonly watch: Effect.Effect<void>;
  }
>()('comms/application/PushInbound') {
  static readonly layer = Layer.effect(PushInbound, makeNotify);
}

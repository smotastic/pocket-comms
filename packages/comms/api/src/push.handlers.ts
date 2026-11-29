import { PushInbound } from '@pocket-comms/comms-application';
import { CommsApi } from '@pocket-comms/comms-contract';
import { makePushEndpoints } from '@smotastic/pocket-push';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { HttpApiBuilder } from 'effect/http-api';

/**
 * Implements the `push` group, the devices that get a notification, with `@smotastic/pocket-push`:
 * a store that fails answers its 503 problem.
 */
export const pushHandlers = HttpApiBuilder.group(
  CommsApi,
  'push',
  Effect.fn(function* (handlers) {
    const push = yield* makePushEndpoints;

    return handlers
      .handle('key', () => push.key)
      .handle('subscribe', ({ payload }) => push.subscribe(payload))
      .handle('unsubscribe', ({ payload }) => push.unsubscribe(payload.endpoint));
  }),
);

/** Watches the agents and notifies the devices, for as long as the server runs. */
export const pushWatchLayer = Layer.effectDiscard(
  PushInbound.use((pushInbound) => pushInbound.watch.pipe(Effect.forkScoped)),
);

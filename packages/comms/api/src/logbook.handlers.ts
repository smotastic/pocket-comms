import { LogbookInbound } from '@pocket-comms/comms-application';
import { CommsApi } from '@pocket-comms/comms-contract';
import * as Effect from 'effect/Effect';
import * as Stream from 'effect/Stream';
import { HttpApiBuilder } from 'effect/http-api';
import { problems } from './problems.js';

/** Implements the `logbook` group (ADR 0024); the wire shapes equal the application DTOs. */
export const logbookHandlers = HttpApiBuilder.group(
  CommsApi,
  'logbook',
  Effect.fn(function* (handlers) {
    const logbookInbound = yield* LogbookInbound;

    return handlers
      .handle('page', ({ query }) =>
        logbookInbound
          .page(query)
          .pipe(Effect.catchTag('LogbookStoreError', problems.logbookUnavailable)),
      )
      .handle('events', () =>
        Effect.succeed(
          logbookInbound.changes.pipe(Stream.map((data) => ({ event: 'logbook', data }))),
        ),
      );
  }),
);

import { AccessInbound } from '@pocket-comms/comms-application';
import { CommsApi } from '@pocket-comms/comms-contract';
import * as Effect from 'effect/Effect';
import { HttpApiBuilder } from 'effect/http-api';

// Login links for the machine itself (ADR 0029).

export const accessHandlers = HttpApiBuilder.group(
  CommsApi,
  'access',
  Effect.fn(function* (handlers) {
    const access = yield* AccessInbound;
    return handlers.handle('loginLink', () => access.newLoginLink);
  }),
);

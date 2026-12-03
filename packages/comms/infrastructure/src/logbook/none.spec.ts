import { describe, expect, it } from '@effect/vitest';
import { LogbookOutbound } from '@pocket-comms/comms-application';
import * as Effect from 'effect/Effect';
import { layerNone } from './none.js';

describe('Logbook.layerNone', () => {
  it.effect('is not set up, keeps nothing and reads nothing', () =>
    Effect.gen(function* () {
      const outbound = yield* LogbookOutbound;
      yield* outbound.append([
        {
          id: 'e1',
          at: 1,
          kind: 'planets',
          type: 'registered',
          planet: 'app',
          text: 'app was registered.',
          details: {},
        },
      ]);
      expect(outbound.setUp).toBe(false);
      expect(
        yield* outbound.page({ planet: undefined, kind: undefined, before: undefined, limit: 50 }),
      ).toEqual([]);
      expect(yield* outbound.lastPreflight('app')).toBeUndefined();
      expect(yield* outbound.agentEvents(0, 100)).toEqual([]);
    }).pipe(Effect.provide(layerNone)),
  );
});

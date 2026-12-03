import { activityEntry, type NewActivity } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import { makeRecordLogbook } from './logbook-record.js';

// Shared by the recorder and the input use case: an agent's changes become the logbook's agents
// entries, which Activity shows.

export const makeRecordActivity = Effect.gen(function* () {
  const { record: recordLogbook } = yield* makeRecordLogbook;

  const record = Effect.fn('Activity.record')(function* (changes: ReadonlyArray<NewActivity>) {
    yield* recordLogbook(changes.map(activityEntry));
  });

  return { record };
});

import {
  type BrainstormProposal,
  type BrainstormState,
  type BrainstormStoredEntry,
  CommsApi,
  type IssueList,
  type Mission as MissionSchema,
  type Missions,
  type Planets,
  type ProposalDecisionRequest,
} from '@pocket-comms/comms-contract';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import { FetchHttpClient } from 'effect/http';
import { HttpApiClient } from 'effect/http-api';
import { type HerdrFetch, toFetch } from './herdr-fetch.js';
import { noticeOf, type Outcome } from './notice.js';

export type Mission = typeof MissionSchema.Type;
export type Lane = Mission['lane'];
export type Proposal = typeof BrainstormProposal.Type;
export type StoredEntry = typeof BrainstormStoredEntry.Type;
export type Decision = typeof ProposalDecisionRequest.Type;

/**
 * Pocket Comms for the Herdr mod: the contract's typed client over Herdr's `fetch` (ADR 0027).
 * Every call answers with its value or the notice the column shows.
 */
/** How long a call may take before the column says comms did not answer. */
export const CALL_TIMEOUT_MS = 20_000;

export const makeComms = (
  baseUrl: string,
  herdrFetch: HerdrFetch,
  options: { readonly timeoutMs?: number } = {},
) => {
  const timeoutMs = options.timeoutMs ?? CALL_TIMEOUT_MS;
  const runtime = ManagedRuntime.make(
    FetchHttpClient.layer.pipe(
      Layer.provide(Layer.succeed(FetchHttpClient.Fetch, toFetch(herdrFetch))),
    ),
  );
  const client = HttpApiClient.make(CommsApi, { baseUrl });

  const call = <A, E>(
    request: (api: Effect.Success<typeof client>) => Effect.Effect<A, E>,
  ): Promise<Outcome<A>> =>
    runtime.runPromise(
      client.pipe(
        Effect.flatMap(request),
        Effect.map((value): Outcome<A> => ({ ok: true, value })),
        Effect.timeoutOrElse({
          duration: timeoutMs,
          orElse: () =>
            Effect.succeed<Outcome<A>>({
              ok: false,
              notice: {
                kind: 'timeout',
                text: `Pocket Comms did not answer in time at ${baseUrl}; the action may still arrive.`,
              },
            }),
        }),
        Effect.catch((error) =>
          Effect.succeed<Outcome<A>>({ ok: false, notice: noticeOf(baseUrl, error) }),
        ),
      ),
    );

  return {
    brainstormState: (): Promise<Outcome<typeof BrainstormState.Type>> =>
      call((api) => api.brainstorm.state()),
    brainstormEntries: (after: number): Promise<Outcome<ReadonlyArray<StoredEntry>>> =>
      call((api) =>
        Effect.map(api.brainstorm.entries({ query: { after } }), (answer) => answer.entries),
      ),
    send: (text: string) => call((api) => api.brainstorm.send({ payload: { text } })),
    // One call per variant, so each payload keeps its own type (as the web app does).
    decide: (proposal: string, decision: Decision) =>
      call((api) =>
        decision._tag === 'Create'
          ? api.brainstorm.decide({ params: { proposal }, payload: decision })
          : decision._tag === 'Apply'
            ? api.brainstorm.decide({ params: { proposal }, payload: decision })
            : decision._tag === 'Discard'
              ? api.brainstorm.decide({ params: { proposal }, payload: decision })
              : api.brainstorm.decide({ params: { proposal }, payload: decision }),
      ),
    reset: () => call((api) => api.brainstorm.reset()),
    planets: (): Promise<Outcome<typeof Planets.Type>> => call((api) => api.planets.list()),
    issues: (planet: string): Promise<Outcome<typeof IssueList.Type>> =>
      call((api) => api.issues.list({ params: { planet } })),
    sendOnMission: (planet: string, number: number, lane: Lane): Promise<Outcome<Mission>> =>
      call((api) =>
        api.issues.sendOnMission({ params: { planet, number: String(number) }, payload: { lane } }),
      ),
    missions: (): Promise<Outcome<typeof Missions.Type>> => call((api) => api.missions.list()),
    dispose: () => runtime.dispose(),
  };
};

export type Comms = ReturnType<typeof makeComms>;

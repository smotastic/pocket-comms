import {
  type BrainstormProposal,
  type BrainstormState,
  type BrainstormStoredEntry,
  CommsApi,
  type CurrentWork,
  type IssueList,
  type LogbookPage,
  type ModelSettings,
  type Overview,
  type Preflight,
  type Mission as MissionSchema,
  type Missions,
  type Planets,
  type ProposalDecisionRequest,
  type TaskCreated,
} from '@pocket-comms/comms-contract';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import { FetchHttpClient, HttpClient, HttpClientRequest } from 'effect/http';
import { HttpApiClient } from 'effect/http-api';
import { type HerdrFetch, toFetch } from './herdr-fetch.js';
import type { LogQuery } from './logbook-model.js';
import { fieldsOf, noticeOf, type Outcome } from './notice.js';
import type { NewTaskRequest } from './new-task-model.js';

export type Mission = typeof MissionSchema.Type;
export type Lane = Mission['lane'];
export type Proposal = typeof BrainstormProposal.Type;
export type StoredEntry = typeof BrainstormStoredEntry.Type;
export type Decision = typeof ProposalDecisionRequest.Type;

/**
 * Pocket Comms for the Herdr mod: the contract's typed client over Herdr's `fetch` (ADR 0027).
 * Every call answers with its value or the notice the column shows.
 */
// No Effect timer here (`Effect.timeout`, `Effect.sleep`): they call `setTimeout`, which throws
// in the Herdr engine. The view limits a call's time with Herdr's own `cx.timer`.
export const makeComms = (baseUrl: string, herdrFetch: HerdrFetch, token?: string) => {
  const runtime = ManagedRuntime.make(
    FetchHttpClient.layer.pipe(
      Layer.provide(Layer.succeed(FetchHttpClient.Fetch, toFetch(herdrFetch))),
    ),
  );
  // The local access token, for an instance on this machine without Tailscale (ADR 0029).
  const client = HttpApiClient.make(CommsApi, {
    baseUrl,
    ...(token === undefined
      ? {}
      : {
          transformClient: (http: HttpClient.HttpClient) =>
            HttpClient.mapRequest(http, HttpClientRequest.bearerToken(token)),
        }),
  });

  const call = <A, E>(
    request: (api: Effect.Success<typeof client>) => Effect.Effect<A, E>,
  ): Promise<Outcome<A>> =>
    runtime.runPromise(
      client.pipe(
        Effect.flatMap(request),
        Effect.map((value): Outcome<A> => ({ ok: true, value })),
        Effect.catch((error) => {
          const fields = fieldsOf(error);
          return Effect.succeed<Outcome<A>>({
            ok: false,
            notice: noticeOf(baseUrl, error),
            ...(fields === undefined ? {} : { fields }),
          });
        }),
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
    /** Starts Claude on the issue now, in a new worktree on `branch`, with the notes if any. */
    implement: (planet: string, number: number, branch: string, notes: string) => {
      const additionalInformation = notes.trim();
      return call((api) =>
        api.issues.implement({
          params: { planet, number: String(number) },
          payload: { branch, ...(additionalInformation === '' ? {} : { additionalInformation }) },
        }),
      );
    },
    missions: (): Promise<Outcome<typeof Missions.Type>> => call((api) => api.missions.list()),
    preflight: (planet: string): Promise<Outcome<typeof Preflight.Type>> =>
      call((api) => api.planets.preflight({ params: { planet } })),
    chooseAutonomy: (planet: string, level: (typeof Preflight.Type)['autonomy']['chosen']) =>
      call((api) => api.planets.chooseAutonomy({ params: { planet }, payload: { level } })),
    overview: (): Promise<Outcome<typeof Overview.Type>> => call((api) => api.agents.overview()),
    remove: (mission: string) => call((api) => api.missions.remove({ params: { mission } })),
    abort: (mission: string) => call((api) => api.missions.abort({ params: { mission } })),
    resume: (mission: string) => call((api) => api.missions.resume({ params: { mission } })),
    deploy: (mission: string) => call((api) => api.missions.deploy({ params: { mission } })),
    resumePlanet: (planet: string) =>
      call((api) => api.missions.resumePlanet({ params: { planet } })),
    logbook: (query: LogQuery): Promise<Outcome<typeof LogbookPage.Type>> =>
      call((api) => api.logbook.page({ query })),
    /** Starts a new task on a planet (spec 065). */
    createTask: (request: NewTaskRequest): Promise<Outcome<typeof TaskCreated.Type>> =>
      call((api) => api.tasks.create({ payload: request })),
    /** The issue and attached pull requests of an agent, by its name or address (spec 068). */
    currentWork: (agent: string): Promise<Outcome<typeof CurrentWork.Type>> =>
      call((api) => api.currentWork.find({ params: { agent } })),
    models: (): Promise<Outcome<typeof ModelSettings.Type>> => call((api) => api.models.settings()),
    dispose: () => runtime.dispose(),
  };
};

export type Comms = ReturnType<typeof makeComms>;

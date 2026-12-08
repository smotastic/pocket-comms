import { describe, expect, it } from 'vitest';
import { makeComms } from './comms.js';
import type { HerdrFetch, HerdrFetchOptions } from './herdr-fetch.js';

const BASE = 'https://comms.example';

type Answer = { readonly status: number; readonly body?: unknown } | Error;

/** A Herdr fetch that answers each path with its answer, and keeps the calls. */
const herdr = (answers: Record<string, Answer>) => {
  const calls: Array<{ url: string; options: HerdrFetchOptions | undefined }> = [];
  const fetch: HerdrFetch = async (url, options) => {
    calls.push({ url, options });
    const answer = answers[new URL(url).pathname + new URL(url).search];
    if (answer === undefined) throw new Error(`No answer for ${url}`);
    if (answer instanceof Error) throw answer;
    const text = answer.body === undefined ? '' : JSON.stringify(answer.body);
    return { status: answer.status, ok: answer.status < 300, url, text: async () => text };
  };
  return { fetch, calls };
};

const bodyText = (options: HerdrFetchOptions | undefined) => {
  const body = options?.body;
  return body === undefined || typeof body === 'string' ? body : new TextDecoder().decode(body);
};

const problem = (status: number, slug: string, title: string, detail?: string) => ({
  type: `urn:pocket-comms:problem:${slug}`,
  title,
  status,
  ...(detail === undefined ? {} : { detail }),
});

const MISSION = {
  id: '3f2a1c9e-8b7d-4e6f-9a0b-1c2d3e4f5a6b',
  planet: 'pocket-home',
  issue: { number: 7, title: 'Fix the header', url: 'http://localhost:3000/o/r/issues/7' },
  lane: 'hop',
  state: 'queued',
  sentAt: 1_795_600_000_000,
};

describe('comms through the typed client over Herdr', () => {
  it('sends the local access token when the layout gives one, and none otherwise', async () => {
    const answers = {
      '/api/v1/missions': { status: 200, body: { queue: [], log: [], newCount: 0 } },
    };
    const local = herdr(answers);
    await makeComms('http://127.0.0.1:4410', local.fetch, 'access').missions();
    expect(local.calls[0]?.options?.headers?.['authorization']).toBe('Bearer access');

    const tailnet = herdr(answers);
    await makeComms(BASE, tailnet.fetch).missions();
    expect(tailnet.calls[0]?.options?.headers?.['authorization']).toBeUndefined();
  });

  it("reads an agent's current work, and a refusal of an unknown agent", async () => {
    const work = {
      issue: { number: 251, url: 'http://localhost:3000/o/r/issues/251', source: 'branch' },
      pullRequests: [
        { owner: 'o', name: 'r', number: 252, url: 'http://localhost:3000/o/r/pulls/252' },
      ],
    };
    const { fetch } = herdr({
      '/api/v1/agents/t2b/work': { status: 200, body: work },
      '/api/v1/agents/t9/work': {
        status: 404,
        body: problem(404, 'agent-not-found', 'Agent not found', 'No agent t9.'),
      },
    });
    const comms = makeComms(BASE, fetch);

    expect(await comms.currentWork('t2b')).toEqual({ ok: true, value: work });
    expect(await comms.currentWork('t9')).toMatchObject({ ok: false, notice: { kind: 'refused' } });
  });

  it('reads the missions', async () => {
    const { fetch } = herdr({
      '/api/v1/missions': { status: 200, body: { queue: [MISSION], log: [], newCount: 0 } },
    });

    const outcome = await makeComms(BASE, fetch).missions();

    expect(outcome).toEqual({ ok: true, value: { queue: [MISSION], log: [], newCount: 0 } });
  });

  it('reads the brainstorm entries after a number, each decoded from its JSON', async () => {
    const { fetch } = herdr({
      '/api/v1/brainstorm/entries?after=2': {
        status: 200,
        body: { entries: [{ sequence: 3, entry: '{"kind":"turnEnded"}' }] },
      },
    });

    const outcome = await makeComms(BASE, fetch).brainstormEntries(2);

    expect(outcome).toEqual({ ok: true, value: [{ sequence: 3, entry: { kind: 'turnEnded' } }] });
  });

  it('sends a message as JSON', async () => {
    const { fetch, calls } = herdr({ '/api/v1/brainstorm/messages': { status: 204 } });

    const outcome = await makeComms(BASE, fetch).send('Add a dark mode');

    expect(outcome).toEqual({ ok: true, value: undefined });
    expect(calls[0]?.options?.method).toBe('POST');
    expect(bodyText(calls[0]?.options)).toBe('{"text":"Add a dark mode"}');
  });

  it('sends an issue on a mission in its lane', async () => {
    const { fetch, calls } = herdr({
      '/api/v1/planets/pocket-home/issues/7/mission': { status: 201, body: MISSION },
    });

    const outcome = await makeComms(BASE, fetch).sendOnMission('pocket-home', 7, 'hop');

    expect(outcome).toEqual({ ok: true, value: MISSION });
    expect(bodyText(calls[0]?.options)).toBe('{"lane":"hop"}');
  });

  it('starts Claude on an issue with the notes, and without them when they are empty', async () => {
    const created = { workspace: 'wK', branch: 'feat/12-dark-mode', path: '/w/feat-12' };
    const { fetch, calls } = herdr({
      '/api/v1/planets/pocket-home/issues/12/implement': { status: 201, body: created },
    });
    const comms = makeComms(BASE, fetch);

    expect(
      await comms.implement('pocket-home', 12, 'feat/12-dark-mode', ' Keep it small. '),
    ).toMatchObject({
      ok: true,
    });
    await comms.implement('pocket-home', 12, 'feat/12-dark-mode', '  ');

    expect(JSON.parse(bodyText(calls[0]?.options) ?? '')).toEqual({
      branch: 'feat/12-dark-mode',
      additionalInformation: 'Keep it small.',
    });
    expect(JSON.parse(bodyText(calls[1]?.options) ?? '')).toEqual({ branch: 'feat/12-dark-mode' });
  });

  it('acts on a mission and on a paused planet', async () => {
    const id = MISSION.id;
    const { fetch, calls } = herdr({
      [`/api/v1/missions/${id}`]: { status: 204 },
      [`/api/v1/missions/${id}/abort`]: { status: 204 },
      [`/api/v1/missions/${id}/resume`]: { status: 204 },
      [`/api/v1/missions/${id}/deploy`]: { status: 204 },
      '/api/v1/planets/pocket-home/resume': { status: 204 },
    });
    const comms = makeComms(BASE, fetch);

    expect(await comms.remove(id)).toEqual({ ok: true, value: undefined });
    expect(await comms.abort(id)).toEqual({ ok: true, value: undefined });
    expect(await comms.resume(id)).toEqual({ ok: true, value: undefined });
    expect(await comms.deploy(id)).toEqual({ ok: true, value: undefined });
    expect(await comms.resumePlanet('pocket-home')).toEqual({ ok: true, value: undefined });
    expect(calls.map((call) => call.options?.method)).toEqual([
      'DELETE',
      'POST',
      'POST',
      'POST',
      'POST',
    ]);
  });

  it('reads a page of the logbook with its filter', async () => {
    const page = {
      setUp: true,
      entries: [
        {
          id: 'e1',
          seq: 3,
          at: 1,
          kind: 'missions',
          type: 'sent',
          planet: 'pocket-home',
          text: 'Sent #7.',
        },
      ],
      next: 2,
    };
    const { fetch } = herdr({
      '/api/v1/logbook?planet=pocket-home&kind=missions&before=12': { status: 200, body: page },
    });

    expect(
      await makeComms(BASE, fetch).logbook({ planet: 'pocket-home', kind: 'missions', before: 12 }),
    ).toEqual({ ok: true, value: page });
  });

  it("reads a planet's preflight and chooses its autonomy level", async () => {
    const preflight = {
      result: 'go',
      checks: [{ check: 'forge', passed: true, reason: "The repository is on the app's Gitea." }],
      autonomy: { chosen: 'manual', effective: 'manual' },
      checkedAt: 1_795_600_000_000,
    };
    const { fetch, calls } = herdr({
      '/api/v1/planets/pocket-home/preflight': { status: 200, body: preflight },
      '/api/v1/planets/pocket-home/autonomy': { status: 204 },
      '/api/v1/agents': { status: 200, body: { needsYou: [], groups: [] } },
    });
    const comms = makeComms(BASE, fetch);

    expect(await comms.preflight('pocket-home')).toEqual({ ok: true, value: preflight });
    expect(await comms.chooseAutonomy('pocket-home', 'missions')).toEqual({
      ok: true,
      value: undefined,
    });
    expect(bodyText(calls[1]?.options)).toBe('{"level":"missions"}');
    expect(calls[1]?.options?.method).toBe('PUT');
    expect(await comms.overview()).toEqual({ ok: true, value: { needsYou: [], groups: [] } });
  });

  it('says where comms cannot be reached', async () => {
    const { fetch } = herdr({ '/api/v1/missions': new Error('connection refused') });

    expect(await makeComms(BASE, fetch).missions()).toEqual({
      ok: false,
      notice: { kind: 'unreachable', text: `Pocket Comms cannot be reached at ${BASE}.` },
    });
  });

  it('works where setTimeout throws, as in the Herdr engine', async () => {
    const { fetch } = herdr({
      '/api/v1/missions': { status: 200, body: { queue: [MISSION], log: [], newCount: 0 } },
      '/api/v1/brainstorm/messages': { status: 204 },
    });
    const real: unknown = Reflect.get(globalThis, 'setTimeout');
    Reflect.set(globalThis, 'setTimeout', () => {
      throw new TypeError(
        '`setTimeout` is not available in the shell: use cx.timer.after(ms, callback)',
      );
    });
    try {
      const comms = makeComms(BASE, fetch);
      expect(await comms.missions()).toMatchObject({ ok: true });
      expect(await comms.send('hi')).toEqual({ ok: true, value: undefined });
    } finally {
      Reflect.set(globalThis, 'setTimeout', real);
    }
  });

  it('asks for the tailnet login on a 403', async () => {
    const { fetch } = herdr({
      '/api/v1/missions': { status: 403, body: problem(403, 'forbidden', 'Forbidden') },
    });

    expect(await makeComms(BASE, fetch).missions()).toEqual({
      ok: false,
      notice: {
        kind: 'forbidden',
        text: 'Pocket Comms refused this machine: log in to the tailnet as the owner.',
      },
    });
  });

  it("shows the server's reason for a refused action", async () => {
    const { fetch } = herdr({
      '/api/v1/brainstorm/messages': {
        status: 409,
        body: problem(409, 'brainstorm-busy', 'Conflict', 'Pi is answering.'),
      },
      '/api/v1/brainstorm/proposals/p-1/decision': {
        status: 404,
        body: problem(404, 'proposal-not-found', 'Not found'),
      },
    });
    const comms = makeComms(BASE, fetch);

    expect(await comms.send('Hi')).toEqual({
      ok: false,
      notice: { kind: 'refused', text: 'Pi is answering.' },
    });
    expect(await comms.decide('p-1', { _tag: 'Discard' })).toEqual({
      ok: false,
      notice: { kind: 'refused', text: 'Not found' },
    });
  });

  it('says when it does not understand the answer', async () => {
    const { fetch } = herdr({ '/api/v1/missions': { status: 200, body: { nonsense: true } } });

    expect(await makeComms(BASE, fetch).missions()).toEqual({
      ok: false,
      notice: {
        kind: 'refused',
        text: expect.stringMatching(
          /^Pocket Comms answered something this mod does not understand \(.+\)\.$/u,
        ),
      },
    });
  });
  it('starts a new task and reads the field errors of a refused one', async () => {
    const created = {
      workspace: 'wK',
      branch: 'feat/add-search',
      path: '/w/feat-add-search',
      agent: { ref: 'feat-add-search', started: true, prompted: true },
    };
    const ok = herdr({ '/api/v1/tasks': { status: 201, body: created } });
    const request = { planet: 'pocket-comms', task: 'Add search', branch: 'feat/add-search' };
    expect(await makeComms(BASE, ok.fetch).createTask(request)).toEqual({
      ok: true,
      value: created,
    });
    expect(JSON.parse(bodyText(ok.calls[0]?.options) ?? '')).toEqual(request);

    const refused = herdr({
      '/api/v1/tasks': {
        status: 422,
        body: {
          ...problem(422, 'validation', 'The request is invalid'),
          errors: [{ field: 'branch', message: 'The branch feat/add-search exists.' }],
        },
      },
    });
    const outcome = await makeComms(BASE, refused.fetch).createTask(request);
    expect(outcome.ok).toBe(false);
    expect(outcome.ok ? undefined : outcome.fields).toEqual({
      branch: 'The branch feat/add-search exists.',
    });
  });

  it('reads the model choices', async () => {
    const choice = { choices: [{ id: 'opus', label: 'Opus' }], default: 'opus' };
    const { fetch } = herdr({
      '/api/v1/models': {
        status: 200,
        body: {
          claude: choice,
          pi: choice,
          missions: choice,
          brainstorm: { ...choice, setUp: true },
        },
      },
    });
    const outcome = await makeComms(BASE, fetch).models();
    expect(outcome.ok ? outcome.value.claude : undefined).toEqual(choice);
  });
});

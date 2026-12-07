import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { HerdrFetch } from './herdr-fetch.js';

// The client as the Herdr engine runs it: without the web APIs Herdr lacks, and with a
// `setTimeout` that throws (checked with `herdr-app check` on 2026-12-07).
const MISSING = [
  'FormData',
  'Headers',
  'Request',
  'Response',
  'ReadableStream',
  'structuredClone',
  'Intl',
  'TextEncoder',
  'TextDecoder',
  'AbortController',
] as const;

const saved = new Map<string, unknown>();

beforeAll(() => {
  for (const name of [...MISSING, 'setTimeout']) saved.set(name, Reflect.get(globalThis, name));
  for (const name of MISSING) Reflect.deleteProperty(globalThis, name);
  Reflect.set(globalThis, 'setTimeout', () => {
    throw new TypeError(
      '`setTimeout` is not available in the shell: use cx.timer.after(ms, callback)',
    );
  });
});

afterAll(() => {
  for (const [name, value] of saved) Reflect.set(globalThis, name, value);
});

const answers: Record<string, { status: number; body?: unknown }> = {
  'GET /api/v1/brainstorm': {
    status: 200,
    body: { _tag: 'Ready', answering: false, seesImages: true, images: [], voice: true },
  },
  'GET /api/v1/brainstorm/entries?after=0': {
    status: 200,
    body: { entries: [{ sequence: 1, entry: '{"kind":"turnEnded"}' }] },
  },
  'GET /api/v1/missions': { status: 200, body: { queue: [], log: [], newCount: 0 } },
  'GET /api/v1/planets': {
    status: 200,
    body: { planets: [{ name: 'pocket-home', open: true }], others: [] },
  },
  'POST /api/v1/brainstorm/messages': { status: 204 },
  'POST /api/v1/brainstorm/proposals/p-1/decision': { status: 204 },
  'POST /api/v1/brainstorm/reset': { status: 204 },
  'DELETE /api/v1/missions/3f2a1c9e-8b7d-4e6f-9a0b-1c2d3e4f5a6b': { status: 204 },
  'GET /api/v1/logbook?kind=missions': { status: 200, body: { setUp: true, entries: [] } },
  'POST /api/v1/planets/pocket-home/issues/12/implement': {
    status: 201,
    body: { workspace: 'wK', branch: 'feat/12', path: '/w/feat-12' },
  },
};

const fetch: HerdrFetch = async (url, options) => {
  const { pathname, search } = new URL(url);
  const answer = answers[`${options?.method ?? 'GET'} ${pathname}${search}`];
  if (answer === undefined) throw new Error(`No answer for ${options?.method} ${url}`);
  const text = answer.body === undefined ? '' : JSON.stringify(answer.body);
  return { status: answer.status, ok: answer.status < 300, url, text: async () => text };
};

describe('the client in the Herdr engine', () => {
  it('reads and acts without the web APIs Herdr lacks', async () => {
    // Loaded after the APIs are gone, as the mod's bundle loads in Herdr.
    await import('./platform.js');
    const { makeComms } = await import('./comms.js');
    const comms = makeComms('https://comms.example', fetch);

    expect(await comms.brainstormState()).toMatchObject({ ok: true });
    expect(await comms.brainstormEntries(0)).toMatchObject({ ok: true });
    expect(await comms.missions()).toMatchObject({ ok: true });
    expect(await comms.planets()).toMatchObject({ ok: true });
    expect(await comms.send('hi')).toEqual({ ok: true, value: undefined });
    expect(await comms.decide('p-1', { _tag: 'Discard' })).toEqual({ ok: true, value: undefined });
    expect(await comms.reset()).toEqual({ ok: true, value: undefined });
    expect(await comms.remove('3f2a1c9e-8b7d-4e6f-9a0b-1c2d3e4f5a6b')).toEqual({
      ok: true,
      value: undefined,
    });
    expect(await comms.logbook({ kind: 'missions' })).toMatchObject({ ok: true });
    expect(await comms.implement('pocket-home', 12, 'feat/12', 'Notes.')).toMatchObject({
      ok: true,
    });
  });
});

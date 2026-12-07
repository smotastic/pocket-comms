import { describe, expect, it } from 'vitest';
import { herdrFetchOf, toFetch, type HerdrFetchOptions } from './herdr-fetch.js';

const answering = (status: number, text: string) => {
  const calls: Array<{ url: string; options: HerdrFetchOptions | undefined }> = [];
  const fetch = toFetch(async (url, options) => {
    calls.push({ url, options });
    return { status, ok: status < 300, url, text: async () => text };
  });
  return { fetch, calls };
};

describe("Herdr's fetch for the Effect client", () => {
  it('passes the method, the string headers and the body as text', async () => {
    const { fetch, calls } = answering(204, '');
    const body = new TextEncoder().encode('{"text":"Hi"}');

    await fetch(new URL('https://comms.example/api/v1/brainstorm/messages'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', [Symbol('id')]: 'x', count: 2 },
      body,
    });

    expect(calls).toEqual([
      {
        url: 'https://comms.example/api/v1/brainstorm/messages',
        options: {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{"text":"Hi"}',
        },
      },
    ]);
  });

  it('sends a GET without a body', async () => {
    const { fetch, calls } = answering(200, '[]');
    await fetch('https://comms.example/api/v1/missions');
    expect(calls[0]?.options).toEqual({ method: 'GET', headers: {} });
  });

  it('answers with the status, the text and the same text as bytes', async () => {
    const { fetch } = answering(409, '{"title":"Grüße"}');

    const response = await fetch('https://comms.example/x');

    expect(response).toMatchObject({ status: 409, ok: false, headers: {}, body: null });
    expect(await response.text()).toBe('{"title":"Grüße"}');
    expect(new TextDecoder().decode(await response.arrayBuffer())).toBe('{"title":"Grüße"}');
  });

  it('refuses a body Herdr cannot send', async () => {
    const { fetch } = answering(200, '');
    await expect(fetch('https://comms.example/x', { body: { form: true } })).rejects.toThrow(
      'Herdr can only send text or bytes.',
    );
  });

  it("reads the engine's global fetch and calls it on its scope", async () => {
    const scope = {
      fetch(this: unknown, url: string) {
        return Promise.resolve({
          status: 200,
          ok: true,
          url,
          text: async () => String(this === scope),
        });
      },
    };
    const response = await herdrFetchOf(scope)('https://comms.example/x');
    expect(await response.text()).toBe('true');
    expect(() => herdrFetchOf({})).toThrow('This engine has no fetch.');
  });
});

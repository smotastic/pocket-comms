import { describe, expect, it } from 'vitest';
import { herdrServer, withServer } from './herdr.js';

const facts = {
  server: undefined,
  tailnetName: 'mini.tail5e6d.ts.net.',
  tailscaleLogin: true,
  port: 4410,
  token: 'access',
  local: false,
};

describe('herdrServer', () => {
  it('takes --server first, without a trailing slash and with no token', () => {
    expect(herdrServer({ ...facts, server: 'https://comms.example/' })).toEqual({
      server: 'https://comms.example',
    });
  });

  it("takes this machine's tailnet name when a Tailscale login is set", () => {
    expect(herdrServer(facts)).toEqual({ server: 'https://mini.tail5e6d.ts.net' });
  });

  it('takes the local address with the token only for this machine', () => {
    const noTailscale = { ...facts, tailscaleLogin: false };
    expect(herdrServer({ ...noTailscale, local: true })).toEqual({
      server: 'http://127.0.0.1:4410',
      token: 'access',
    });
    expect(herdrServer(noTailscale)).toBeUndefined();
    expect(herdrServer({ ...facts, tailnetName: undefined })).toBeUndefined();
    expect(herdrServer({ ...noTailscale, local: true, token: undefined })).toBeUndefined();
  });
});

describe('withServer', () => {
  const layout = {
    id: 'root',
    children: [
      { id: 'tabs', content: { mod: 'tabs' } },
      { id: 'comms', content: { mod: 'pocket-comms', props: { x: 1 } } },
    ],
  };

  it('sets the server of every block that shows the mod, and the token when one is given', () => {
    expect(withServer(layout, { server: 'https://host.ts.net' })).toEqual({
      id: 'root',
      children: [
        { id: 'tabs', content: { mod: 'tabs' } },
        {
          id: 'comms',
          content: { mod: 'pocket-comms', props: { x: 1, server: 'https://host.ts.net' } },
        },
      ],
    });
    const local = withServer(layout, { server: 'http://127.0.0.1:4410', token: 'access' });
    expect(JSON.stringify(local)).toContain('"token":"access"');
  });
});

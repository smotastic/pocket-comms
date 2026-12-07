// Proves the server address of the Herdr pack (spec 057, requirement 22).
import assert from 'node:assert/strict';
import test from 'node:test';
import { serverAddress, withServer } from './address.mjs';

test('COMMS_URL wins, without a trailing slash', () => {
  assert.equal(
    serverAddress({ commsUrl: 'https://comms.example/', tailnetName: 'host.ts.net.' }),
    'https://comms.example',
  );
});

test("without COMMS_URL, this host's tailnet name over https", () => {
  assert.equal(
    serverAddress({ commsUrl: '', tailnetName: 'host.tail5e6d9e.ts.net.' }),
    'https://host.tail5e6d9e.ts.net',
  );
});

test('no address without both', () => {
  assert.equal(serverAddress({ commsUrl: undefined, tailnetName: undefined }), undefined);
});

test('every block of the mod gets the address; the rest stays', () => {
  const layout = {
    id: 'root',
    children: [
      { id: 'tabs', content: { mod: 'tabs' } },
      {
        id: 'comms',
        content: { mod: 'pocket-comms', props: { server: 'https://comms.example', x: 1 } },
      },
    ],
  };

  assert.deepEqual(withServer(layout, 'https://host.ts.net'), {
    id: 'root',
    children: [
      { id: 'tabs', content: { mod: 'tabs' } },
      {
        id: 'comms',
        content: { mod: 'pocket-comms', props: { server: 'https://host.ts.net', x: 1 } },
      },
    ],
  });
});

test('the token goes to the mod only when one is given', () => {
  const layout = { id: 'comms', content: { mod: 'pocket-comms', props: {} } };
  assert.deepEqual(withServer(layout, 'http://127.0.0.1:4410', 'access').content.props, {
    server: 'http://127.0.0.1:4410',
    token: 'access',
  });
  assert.deepEqual(withServer(layout, 'https://host.ts.net').content.props, {
    server: 'https://host.ts.net',
  });
});

// Proves the release workflow's upload (spec 044, requirements 5 and 6): it finds or creates the
// tag's Gitea release and replaces an asset of the same name.
import assert from 'node:assert/strict';
import test from 'node:test';
import { publish } from './publish.mjs';

const API = 'http://gitea.test/api/v1';
const REPO = 'smotastic/pocket-comms';

/** A Gitea in memory: one release per tag, its assets, and every request. */
const fakeGitea = (releases = {}) => {
  const calls = [];
  let nextId = 100;
  const json = (status, body) =>
    new Response(body === undefined ? null : JSON.stringify(body), { status });
  const fetch = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    const path = url.replace(`${API}/repos/${REPO}`, '');
    calls.push(`${method} ${path}`);
    assert.equal(init.headers?.Authorization, 'token secret');
    let match;
    if (method === 'GET' && (match = /^\/releases\/tags\/(.+)$/u.exec(path))) {
      const release = releases[decodeURIComponent(match[1])];
      return release === undefined ? json(404) : json(200, release);
    }
    if (method === 'POST' && path === '/releases') {
      const body = JSON.parse(init.body);
      const release = { id: nextId++, tag_name: body.tag_name, assets: [] };
      releases[body.tag_name] = release;
      return json(201, release);
    }
    if (method === 'DELETE' && (match = /^\/releases\/(\d+)\/assets\/(\d+)$/u.exec(path))) {
      for (const release of Object.values(releases)) {
        release.assets = release.assets.filter((asset) => asset.id !== Number(match[2]));
      }
      return json(204);
    }
    if (method === 'POST' && (match = /^\/releases\/(\d+)\/assets\?name=(.+)$/u.exec(path))) {
      const release = Object.values(releases).find((each) => each.id === Number(match[1]));
      const asset = { id: nextId++, name: decodeURIComponent(match[2]) };
      release.assets.push(asset);
      assert.ok(init.body instanceof FormData);
      return json(201, asset);
    }
    return json(500, { message: `unexpected ${method} ${path}` });
  };
  return { fetch, calls, releases };
};

const options = (fetch) => ({
  api: API,
  repository: REPO,
  tag: 'comms-v0.12.0',
  token: 'secret',
  name: 'pocket-comms-0.12.0.tar.gz',
  bytes: new Uint8Array([1, 2, 3]),
  fetch,
});

test('creates the release when the tag has none and attaches the tarball', async () => {
  const gitea = fakeGitea();

  await publish(options(gitea.fetch));

  assert.deepEqual(gitea.calls, [
    'GET /releases/tags/comms-v0.12.0',
    'POST /releases',
    'POST /releases/100/assets?name=pocket-comms-0.12.0.tar.gz',
  ]);
  assert.deepEqual(
    gitea.releases['comms-v0.12.0'].assets.map((asset) => asset.name),
    ['pocket-comms-0.12.0.tar.gz'],
  );
});

test('replaces a tarball of the same name on a second run', async () => {
  const gitea = fakeGitea({
    'comms-v0.12.0': {
      id: 7,
      tag_name: 'comms-v0.12.0',
      assets: [
        { id: 8, name: 'pocket-comms-0.12.0.tar.gz' },
        { id: 9, name: 'notes.txt' },
      ],
    },
  });

  await publish(options(gitea.fetch));

  assert.deepEqual(gitea.calls, [
    'GET /releases/tags/comms-v0.12.0',
    'DELETE /releases/7/assets/8',
    'POST /releases/7/assets?name=pocket-comms-0.12.0.tar.gz',
  ]);
  assert.deepEqual(gitea.releases['comms-v0.12.0'].assets.map((asset) => asset.name).sort(), [
    'notes.txt',
    'pocket-comms-0.12.0.tar.gz',
  ]);
});

test("names Gitea's answer when it refuses", async () => {
  const refusing = async () =>
    new Response(JSON.stringify({ message: 'token is required' }), { status: 401 });

  await assert.rejects(
    publish(options(refusing)),
    /Gitea answered 401 to GET .*: token is required/u,
  );
});

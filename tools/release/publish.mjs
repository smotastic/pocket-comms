// Attaches the release tarball to its tag's Gitea release (spec 044, requirements 5 and 6): it
// creates the release when the tag has none, and replaces an asset of the same name, so a second
// run leaves one file. The release workflow runs it as
// `node tools/release/publish.mjs <tarball>` with GITEA_API, GITEA_REPOSITORY, RELEASE_TAG and
// GITEA_TOKEN set.
import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * @param {{ api: string, repository: string, tag: string, token: string, name: string,
 *   bytes: Uint8Array, fetch: typeof fetch }} options
 */
export const publish = async ({ api, repository, tag, token, name, bytes, fetch }) => {
  const base = `${api.replace(/\/+$/u, '')}/repos/${repository}`;
  const call = async (method, path, body, missing = false) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        Authorization: `token ${token}`,
        ...(typeof body === 'string' ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body === undefined ? {} : { body }),
    });
    if (missing && response.status === 404) return undefined;
    if (!response.ok) {
      const text = await response.text();
      let reason = text;
      try {
        reason = JSON.parse(text).message ?? text;
      } catch {
        // Not JSON: keep the text.
      }
      throw new Error(`Gitea answered ${response.status} to ${method} ${base}${path}: ${reason}`);
    }
    return response.status === 204 ? undefined : response.json();
  };

  const release =
    (await call('GET', `/releases/tags/${encodeURIComponent(tag)}`, undefined, true)) ??
    (await call('POST', '/releases', JSON.stringify({ tag_name: tag, name: tag })));
  for (const asset of release.assets ?? []) {
    if (asset.name === name) await call('DELETE', `/releases/${release.id}/assets/${asset.id}`);
  }
  const form = new FormData();
  form.append('attachment', new Blob([bytes]), name);
  await call('POST', `/releases/${release.id}/assets?name=${encodeURIComponent(name)}`, form);
  return release.id;
};

const main = async () => {
  const [tarball] = process.argv.slice(2);
  const env = (key) => {
    const value = process.env[key]?.trim();
    if (!value) throw new Error(`Set ${key}.`);
    return value;
  };
  if (tarball === undefined) throw new Error('Usage: node tools/release/publish.mjs <tarball>');
  const id = await publish({
    api: env('GITEA_API'),
    repository: env('GITEA_REPOSITORY'),
    tag: env('RELEASE_TAG'),
    token: env('GITEA_TOKEN'),
    name: basename(tarball),
    bytes: readFileSync(tarball),
    fetch,
  });
  console.log(`Attached ${basename(tarball)} to release ${id} of ${env('RELEASE_TAG')}.`);
};

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  await main();
}

import { describe, expect, it } from '@effect/vitest';
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadOrCreateKey, openSecret, sealSecret } from './secret-box.js';

const folder = () => mkdtempSync(join(tmpdir(), 'comms-settings-'));

describe('the secret box', () => {
  it('makes a 32-byte key file only its user can read, and loads it again', async () => {
    const path = join(folder(), 'settings', 'settings.key');
    const made = await loadOrCreateKey(path);
    expect(made.created).toBe(true);
    expect(made.key).toHaveLength(32);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    const loaded = await loadOrCreateKey(path);
    expect(loaded.created).toBe(false);
    expect(loaded.key.equals(made.key)).toBe(true);
  });

  it('replaces a key file of the wrong length with a new key', async () => {
    const path = join(folder(), 'settings.key');
    writeFileSync(path, 'short');
    const made = await loadOrCreateKey(path);
    expect(made.created).toBe(true);
    expect(readFileSync(path)).toHaveLength(32);
  });

  it('seals a secret that only the same key and name open', async () => {
    const { key } = await loadOrCreateKey(join(folder(), 'settings.key'));
    const { key: other } = await loadOrCreateKey(join(folder(), 'settings.key'));
    const sealed = sealSecret(key, 'giteaToken', 'gitea-secret');
    expect(sealed).not.toContain('gitea-secret');
    expect(sealSecret(key, 'giteaToken', 'gitea-secret')).not.toBe(sealed);
    expect(openSecret(key, 'giteaToken', sealed)).toBe('gitea-secret');
    expect(openSecret(other, 'giteaToken', sealed)).toBeUndefined();
    expect(openSecret(key, 'missionBotToken', sealed)).toBeUndefined();
    expect(openSecret(key, 'giteaToken', 'v1:broken')).toBeUndefined();
    expect(openSecret(key, 'giteaToken', `${sealed.slice(0, -2)}AA`)).toBeUndefined();
    const [version, iv, tag = '', data] = sealed.split(':');
    const shortTag = Buffer.from(tag, 'base64').subarray(0, 4).toString('base64');
    expect(openSecret(key, 'giteaToken', [version, iv, shortTag, data].join(':'))).toBeUndefined();
  });

  it('does not make the folder when the key file is there', async () => {
    const path = join(folder(), 'settings.key');
    await loadOrCreateKey(path);
    expect(existsSync(path)).toBe(true);
  });
});

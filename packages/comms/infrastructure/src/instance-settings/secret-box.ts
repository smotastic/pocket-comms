import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

// Each secret of the settings folder is sealed with AES-256-GCM under the settings key
// (ADR 0028). The secret's name is the additional data, so a value moved to another name does
// not open. A sealed value is `v1:<iv>:<tag>:<ciphertext>`, each part in base64.

const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

const codeOf = (error: unknown) =>
  error instanceof Error && 'code' in error ? error.code : undefined;

/**
 * The settings key at `path`, made when the file is missing or does not hold a key. A new key
 * leaves every secret sealed under the old one unreadable.
 */
export const loadOrCreateKey = async (
  path: string,
): Promise<{ readonly key: Buffer; readonly created: boolean }> => {
  const existing = await readKey(path);
  if (existing?.length === KEY_BYTES) {
    await chmod(path, 0o600);
    return { key: existing, created: false };
  }
  const key = randomBytes(KEY_BYTES);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  if (existing !== undefined) {
    const temporary = `${path}.${randomUUID()}.tmp`;
    await writeFile(temporary, key, { mode: 0o600 });
    await rename(temporary, path);
    return { key, created: true };
  }
  try {
    // Exclusive: two stores that start together must end with one key.
    await writeFile(path, key, { mode: 0o600, flag: 'wx' });
    return { key, created: true };
  } catch (error) {
    if (codeOf(error) !== 'EEXIST') throw error;
    return loadOrCreateKey(path);
  }
};

const readKey = async (path: string): Promise<Buffer | undefined> => {
  try {
    return await readFile(path);
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return undefined;
    throw error;
  }
};

export const sealSecret = (key: Buffer, name: string, value: string): string => {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(name, 'utf-8'));
  const sealed = Buffer.concat([cipher.update(value, 'utf-8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv, tag, sealed]
    .map((part) => (typeof part === 'string' ? part : part.toString('base64')))
    .join(':');
};

/** The secret, or `undefined` when the value does not open with this key and name. */
export const openSecret = (key: Buffer, name: string, sealed: string): string | undefined => {
  const [version, iv, tag, data, ...rest] = sealed.split(':');
  if (version !== 'v1' || iv === undefined || tag === undefined || data === undefined)
    return undefined;
  if (rest.length > 0) return undefined;
  try {
    // A fixed tag length: GCM would otherwise accept a shortened tag.
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'), {
      authTagLength: TAG_BYTES,
    });
    decipher.setAAD(Buffer.from(name, 'utf-8'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString(
      'utf-8',
    );
  } catch {
    return undefined;
  }
};

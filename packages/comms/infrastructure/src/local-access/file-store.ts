import { LocalAccessOutbound } from '@pocket-comms/comms-application';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import * as Semaphore from 'effect/Semaphore';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Access on the machine itself (ADR 0029), in the settings folder: `access-token`, which programs
// of the service's user read, and `sessions.json`, which keeps the login cookies as SHA-256 hashes
// only. Login tokens live in memory: a restart ends the links not yet opened.

const TOKEN_FILE = 'access-token';
const SESSIONS_FILE = 'sessions.json';
const LOGIN_TOKEN_MS = 10 * 60 * 1000;
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;

const Sessions = Schema.Struct({
  version: Schema.Literal(1),
  sessions: Schema.Array(Schema.Struct({ hash: Schema.String, expiresAt: Schema.Number })),
});
const decodeSessions = Schema.decodeUnknownOption(Schema.fromJsonString(Sessions));

const hashOf = (value: string) => createHash('sha256').update(value, 'utf-8').digest('hex');

const codeOf = (error: unknown) =>
  error instanceof Error && 'code' in error ? error.code : undefined;

const readOrUndefined = async (path: string) => {
  try {
    return await readFile(path, 'utf-8');
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return undefined;
    throw error;
  }
};

/** The local access token of the folder, made when missing. */
const accessTokenOf = async (folder: string) => {
  const path = join(folder, TOKEN_FILE);
  const kept = (await readOrUndefined(path))?.trim();
  if (kept !== undefined && /^[0-9a-f]{64}$/u.test(kept)) {
    await chmod(path, 0o600);
    return kept;
  }
  const token = randomBytes(32).toString('hex');
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporary, `${token}\n`, { mode: 0o600 });
  await rename(temporary, path);
  return token;
};

const sameText = (a: string, b: string) => {
  const left = Buffer.from(a, 'utf-8');
  const right = Buffer.from(b, 'utf-8');
  return left.length === right.length && timingSafeEqual(left, right);
};

export interface FileStoreOptions {
  /** The settings folder, such as `~/.config/pocket-comms`. */
  readonly folder: string;
}

export const layerFile = ({ folder }: FileStoreOptions) =>
  Layer.effect(
    LocalAccessOutbound,
    Effect.gen(function* () {
      const sessionsPath = join(folder, SESSIONS_FILE);
      const accessToken = yield* Effect.promise(() => accessTokenOf(folder));
      const text = yield* Effect.promise(() => readOrUndefined(sessionsPath));
      const stored = text === undefined ? Option.none() : decodeSessions(text);
      const sessions = new Map<string, number>(
        Option.match(stored, {
          onNone: () => [],
          onSome: (file) => file.sessions.map((session) => [session.hash, session.expiresAt]),
        }),
      );
      const loginTokens = new Map<string, number>();
      // One write of the sessions at a time, so a later write never lands before an earlier one.
      const writes = yield* Semaphore.make(1);

      const keepSessions = (now: number) =>
        writes.withPermits(1)(
          Effect.tryPromise(async () => {
            for (const [hash, expiresAt] of sessions) if (expiresAt <= now) sessions.delete(hash);
            const file = {
              version: 1,
              sessions: [...sessions].map(([hash, expiresAt]) => ({ hash, expiresAt })),
            };
            const temporary = `${sessionsPath}.${randomUUID()}.tmp`;
            try {
              await writeFile(temporary, JSON.stringify(file), { encoding: 'utf-8', mode: 0o600 });
              await rename(temporary, sessionsPath);
            } catch (error) {
              await rm(temporary, { force: true });
              throw error;
            }
          }).pipe(
            // A session that is not kept on disk still works until the next restart.
            Effect.catch((error) =>
              Effect.logWarning('The login sessions cannot be kept').pipe(
                Effect.annotateLogs({ reason: String(codeOf(error.cause)) }),
              ),
            ),
          ),
        );

      return LocalAccessOutbound.of({
        newLoginToken: Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          const token = randomBytes(32).toString('hex');
          loginTokens.set(hashOf(token), now + LOGIN_TOKEN_MS);
          return token;
        }),
        redeem: (token) =>
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis;
            const hash = hashOf(token);
            const expiresAt = loginTokens.get(hash);
            loginTokens.delete(hash);
            if (expiresAt === undefined || expiresAt <= now) return Option.none();
            const cookie = randomBytes(32).toString('hex');
            sessions.set(hashOf(cookie), now + SESSION_MS);
            yield* keepSessions(now);
            return Option.some(cookie);
          }),
        hasSession: (cookie) =>
          Effect.map(Clock.currentTimeMillis, (now) => {
            const expiresAt = sessions.get(hashOf(cookie));
            return expiresAt !== undefined && expiresAt > now;
          }),
        isAccessToken: (token) => Effect.sync(() => sameText(token, accessToken)),
      });
    }),
  );

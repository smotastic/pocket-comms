import { ForgeUnavailableError } from '@pocket-comms/comms-application';
import type { TeaLogin } from '@pocket-comms/comms-domain';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, platform, tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli, type CliRunner } from './cli.js';
import type { GiteaConnection } from './gitea.js';

// A Gitea reached through `tea` as it is logged in on the machine (spec 067, requirement 6).
// Every JSON request goes through `tea api --login <login>`, whose `-i` writes the status line to
// stderr and which exits with 0 even when Gitea answers 404. `tea api` sends only JSON, so an
// image upload reads the login's token from tea's own config file and sends that one request
// itself; the token never reaches a log, an error or an answer. `tea api` also takes a full
// address in place of an API path: a download (spec 071) names a page of the login's own server,
// and tea refuses an address on any other host.

export interface TeaOptions {
  readonly run?: CliRunner;
  /** tea's config file; default the one tea reads on this platform. */
  readonly configPath?: string;
}

/** The config file tea reads: `$XDG_CONFIG_HOME/tea`, else Application Support on macOS. */
export const teaConfigPath = (env: NodeJS.ProcessEnv = process.env): string => {
  const xdg = env['XDG_CONFIG_HOME'];
  if (xdg !== undefined && xdg !== '') return join(xdg, 'tea', 'config.yml');
  return platform() === 'darwin'
    ? join(homedir(), 'Library', 'Application Support', 'tea', 'config.yml')
    : join(homedir(), '.config', 'tea', 'config.yml');
};

const unquote = (value: string) => value.trim().replace(/^(["'])(.*)\1$/u, '$2');

/** The token of one login in tea's config file; tea writes it as a flat YAML list of logins. */
export const teaToken = (config: string, login: string): string | undefined => {
  let name: string | undefined;
  let inLogins = false;
  for (const line of config.split('\n')) {
    if (/^\S/u.test(line)) {
      inLogins = /^logins:\s*$/u.test(line);
      name = undefined;
      continue;
    }
    if (!inLogins) continue;
    const start = /^\s*-\s+(\w+):\s*(.*)$/u.exec(line);
    const field = start ?? /^\s+(\w+):\s*(.*)$/u.exec(line);
    if (field === null) continue;
    if (start !== null) name = undefined;
    const [, key, value = ''] = field;
    if (key === 'name') name = unquote(value);
    if (key === 'token' && name === login) {
      const token = unquote(value);
      return token === '' ? undefined : token;
    }
  }
  return undefined;
};

const STATUS_LINE = /^HTTP\/\S+\s+(\d{3})/mu;

/** The status `tea api -i` wrote to stderr; none when it reached no server. */
export const teaStatus = (stderr: string): number | undefined => {
  const match = STATUS_LINE.exec(stderr);
  return match === null ? undefined : Number(match[1]);
};

/** The connection of one `tea` login: its server, its requests through `tea api`, its uploads. */
export const teaConnection = (
  login: TeaLogin,
  { run = runCli, configPath = teaConfigPath() }: TeaOptions = {},
): GiteaConnection => {
  const unavailable = (reason: string) => new ForgeUnavailableError({ reason });

  // The body goes in a file of its own, so no argument limit cuts a long issue text.
  const withBody = <A>(body: unknown, use: (args: ReadonlyArray<string>) => Effect.Effect<A>) =>
    body === undefined
      ? use([])
      : Effect.acquireUseRelease(
          Effect.promise(async () => {
            const folder = await mkdtemp(join(tmpdir(), 'comms-tea-'));
            await writeFile(join(folder, 'body.json'), JSON.stringify(body), { mode: 0o600 });
            return folder;
          }),
          (folder) => use(['--data', `@${join(folder, 'body.json')}`]),
          (folder) => Effect.promise(() => rm(folder, { recursive: true, force: true })),
        );

  const request: GiteaConnection['request'] = (method, path, body, deadline) =>
    Effect.gen(function* () {
      const answer = yield* withBody(body, (data) =>
        run('tea', ['api', '--login', login.name, '--include', '--method', method, ...data, path], {
          timeoutMs: Duration.toMillis(Duration.fromInputUnsafe(deadline)),
        }),
      );
      if (answer.missing) return yield* unavailable('tea is not installed on this machine.');
      const status = teaStatus(answer.stderr);
      if (status === undefined) {
        return yield* unavailable(
          answer.code === 124
            ? `Gitea did not answer in time at ${login.url}.`
            : `tea cannot reach Gitea at ${login.url} with its login ${login.name}.`,
        );
      }
      return new Response(status === 204 || status === 304 ? null : new Uint8Array(answer.stdout), {
        status,
      });
    });

  const upload: GiteaConnection['upload'] = (path, form, deadline) =>
    Effect.gen(function* () {
      const config = yield* Effect.promise(() => readFile(configPath, 'utf-8').catch(() => ''));
      const token = teaToken(config, login.name);
      if (token === undefined) {
        return yield* unavailable(`tea's login ${login.name} has no token to upload with.`);
      }
      return yield* Effect.tryPromise({
        // A redirect is not followed, so the token is never sent to another address.
        try: (signal) =>
          fetch(`${login.url}/api/v1${path}`, {
            method: 'POST',
            headers: { accept: 'application/json', authorization: `token ${token}` },
            body: form,
            signal,
            redirect: 'manual',
          }),
        catch: () => unavailable(`Gitea cannot be reached at ${login.url}.`),
      }).pipe(
        Effect.timeoutOrElse({
          duration: deadline,
          orElse: () => Effect.fail(unavailable(`Gitea did not answer in time at ${login.url}.`)),
        }),
      );
    });

  // A download ends with tea's own exit code too: tea writes the status line before it copies
  // the body, so a dropped connection leaves `200` and a part of the bytes.
  const download: GiteaConnection['download'] = (path, deadline) =>
    Effect.gen(function* () {
      const answer = yield* run(
        'tea',
        [
          'api',
          '--login',
          login.name,
          '--include',
          '--method',
          'GET',
          `${login.url.replace(/\/+$/u, '')}${path}`,
        ],
        { timeoutMs: Duration.toMillis(Duration.fromInputUnsafe(deadline)) },
      );
      if (answer.missing) return yield* unavailable('tea is not installed on this machine.');
      const status = teaStatus(answer.stderr);
      if (status === undefined) {
        return yield* unavailable(
          answer.code === 124
            ? `Gitea did not answer in time at ${login.url}.`
            : `tea cannot reach Gitea at ${login.url} with its login ${login.name}.`,
        );
      }
      if (answer.code !== 0) {
        return yield* unavailable(`tea did not finish a download from Gitea at ${login.url}.`);
      }
      return new Response(status === 204 || status === 304 ? null : new Uint8Array(answer.stdout), {
        status,
      });
    });

  return { base: login.url, request, upload, download };
};

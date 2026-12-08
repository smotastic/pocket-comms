import { ForgeUnavailableError } from '@pocket-comms/comms-application';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCli, type CliRunner } from './cli.js';

// A forge's REST API through its CLI's `api` command, as the CLI is logged in on the machine
// (spec 067): `gh api --hostname <host>` for GitHub and `glab api --hostname <host>` for GitLab.
// `--include` writes the status line and the headers before the body on stdout; both CLIs exit
// with 1 on an answer of 400 or more and still print it. A JSON body goes in a private file of
// its own, so no argument limit cuts a long issue text. The owner's actions pass no token: each
// CLI uses its own login. The mission bot passes its token in `env`, for that one command only.

export type ApiMethod = 'DELETE' | 'GET' | 'PATCH' | 'POST' | 'PUT';

/** An answer of the forge: its status and its body. */
export interface ApiAnswer {
  readonly status: number;
  readonly body: Buffer;
}

export interface ApiRequest {
  readonly body?: unknown;
  /** The `Accept` header, such as GitHub's diff media type. */
  readonly accept?: string;
  readonly deadline: Duration.Input;
  /** The most the body may be; a longer answer is `tooLarge`. Default 64 MiB. */
  readonly maxBytes?: number;
}

/** One forge host's API, as its CLI reaches it. */
export interface ApiConnection {
  /** The forge's web address, such as `https://github.com`, for the pages of its answers. */
  readonly web: string;
  readonly request: (
    method: ApiMethod,
    path: string,
    request: ApiRequest,
  ) => Effect.Effect<ApiAnswer | { readonly tooLarge: true }, ForgeUnavailableError>;
}

export interface ApiCliOptions {
  /** `gh` or `glab`. */
  readonly program: 'gh' | 'glab';
  /** The forge's name for messages, such as `GitHub`. */
  readonly forgeName: string;
  readonly host: string;
  readonly run?: CliRunner;
  /** More environment for every command, such as the mission bot's token (spec 067). */
  readonly env?: Readonly<Record<string, string>>;
}

const STATUS_LINE = /^HTTP\/\S+\s+(\d{3})/u;
const HEADER_ENDS = [Buffer.from('\r\n\r\n'), Buffer.from('\n\n')] as const;
/** Room for the status line and the headers above the body's limit. */
const HEADER_ROOM = 64 * 1024;

/** The status and body of `--include` output; none when it does not start with a status line. */
export const splitAnswer = (output: Buffer): ApiAnswer | undefined => {
  const first = STATUS_LINE.exec(output.subarray(0, 64).toString('latin1'));
  if (first === null) return undefined;
  for (const end of HEADER_ENDS) {
    const at = output.indexOf(end);
    if (at >= 0) return { status: Number(first[1]), body: output.subarray(at + end.length) };
  }
  return { status: Number(first[1]), body: Buffer.alloc(0) };
};

const lastLine = (text: string) => text.trim().split('\n').at(-1)?.trim() ?? '';

/** The API of `host` through `gh api` or `glab api`. */
export const apiCli = ({ program, forgeName, host, run = runCli, env }: ApiCliOptions) => {
  const unavailable = (reason: string) => new ForgeUnavailableError({ reason });

  const withBody = <A>(body: unknown, use: (args: ReadonlyArray<string>) => Effect.Effect<A>) =>
    body === undefined
      ? use([])
      : Effect.acquireUseRelease(
          Effect.promise(async () => {
            const folder = await mkdtemp(join(tmpdir(), `comms-${program}-`));
            await writeFile(join(folder, 'body.json'), JSON.stringify(body), { mode: 0o600 });
            return folder;
          }),
          (folder) =>
            use([
              '--input',
              join(folder, 'body.json'),
              '--header',
              'Content-Type: application/json',
            ]),
          (folder) => Effect.promise(() => rm(folder, { recursive: true, force: true })),
        );

  const request: ApiConnection['request'] = (method, path, { body, accept, deadline, maxBytes }) =>
    Effect.gen(function* () {
      const limit = maxBytes ?? 64 * 1024 * 1024;
      const answer = yield* withBody(body, (data) =>
        run(
          program,
          [
            'api',
            '--hostname',
            host,
            '--include',
            '--method',
            method,
            ...(accept === undefined ? [] : ['--header', `Accept: ${accept}`]),
            ...data,
            path,
          ],
          {
            timeoutMs: Duration.toMillis(Duration.fromInputUnsafe(deadline)),
            maxBytes: limit + HEADER_ROOM,
            ...(env === undefined ? {} : { env }),
          },
        ),
      );
      if (answer.missing) return yield* unavailable(`${program} is not installed on this machine.`);
      const split = splitAnswer(answer.stdout);
      if (split === undefined) {
        if (answer.stdout.length >= limit) return { tooLarge: true } as const;
        return yield* unavailable(
          answer.code === 124
            ? `${forgeName} did not answer in time at ${host}.`
            : `${program} cannot reach ${forgeName} at ${host}: ${lastLine(answer.stderr) || 'no answer'}.`,
        );
      }
      if (split.body.length > limit) return { tooLarge: true } as const;
      return split;
    });

  return { web: `https://${host}`, request } satisfies ApiConnection;
};

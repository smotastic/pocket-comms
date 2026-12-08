import { execFile } from 'node:child_process';
import * as Effect from 'effect/Effect';

// Runs a forge CLI (`tea`, `gh`, `glab`) or `ssh` without a shell (spec 067). The arguments are
// passed as they are, so no word of an issue's text is ever read as shell syntax. A token, when a
// command needs one, travels only in the environment of that one child process.

/** What a command printed and how it ended; `missing` when the program is not installed. */
export interface CliAnswer {
  readonly code: number;
  readonly stdout: Buffer;
  readonly stderr: string;
  readonly missing: boolean;
}

export interface CliOptions {
  /** More environment for this one command, such as a token. */
  readonly env?: Readonly<Record<string, string>>;
  /** How long the command may run, in milliseconds. Default 30 seconds. */
  readonly timeoutMs?: number;
  /** The most the command may print, in bytes. Default 64 MiB. */
  readonly maxBytes?: number;
}

/** Runs a command; it never fails: a missing program, a timeout or an error is in the answer. */
export type CliRunner = (
  program: string,
  args: ReadonlyArray<string>,
  options?: CliOptions,
) => Effect.Effect<CliAnswer>;

export const runCli: CliRunner = (program, args, options = {}) =>
  Effect.callback<CliAnswer>((resume, signal) => {
    execFile(
      program,
      [...args],
      {
        encoding: 'buffer',
        env: { ...process.env, ...options.env },
        timeout: options.timeoutMs ?? 30_000,
        maxBuffer: options.maxBytes ?? 64 * 1024 * 1024,
        signal,
      },
      (error, stdout, stderr) => {
        const code =
          error === null ? 0 : typeof error.code === 'number' ? error.code : error.killed ? 124 : 1;
        resume(
          Effect.succeed({
            code,
            stdout: Buffer.from(stdout),
            stderr: Buffer.from(stderr).toString('utf-8'),
            missing: error !== null && error.code === 'ENOENT',
          }),
        );
      },
    );
  });

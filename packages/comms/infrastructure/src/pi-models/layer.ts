import { PiModelsOutbound } from '@pocket-comms/comms-application';
import { parsePiModels, type ModelOption } from '@pocket-comms/comms-domain';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import { execFile } from 'node:child_process';

// The models Pi offers on this machine (spec 048), as `pi --list-models` prints them. Pi runs from
// an argument array, never through a shell. A Pi that is missing, fails or runs too long offers
// none, so the pickers show only Default. A list is kept for a while, as Pi takes a moment.

export interface PiModelsOptions {
  /** The Pi program. Default `pi`. */
  readonly command?: string;
  /** How long Pi may take. Default 15 seconds. */
  readonly timeoutMs?: number;
  /** How long a list is kept. Default 5 minutes. */
  readonly keepMs?: number;
}

const run = (command: string, timeout: number) =>
  Effect.callback<string>((resume) => {
    const child = execFile(command, ['--list-models'], { timeout }, (error, stdout) => {
      resume(Effect.succeed(error === null ? stdout : ''));
    });
    return Effect.sync(() => void child.kill());
  });

export const layer = ({
  command = 'pi',
  timeoutMs = 15_000,
  keepMs = 5 * 60_000,
}: PiModelsOptions = {}) =>
  Layer.sync(PiModelsOutbound, () => {
    let kept: { readonly at: number; readonly models: ReadonlyArray<ModelOption> } | undefined;
    const list = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      if (kept !== undefined && now - kept.at < keepMs) return kept.models;
      const models = parsePiModels(yield* run(command, timeoutMs));
      // An empty list is not kept, so a Pi signed in later shows its models at once.
      if (models.length > 0) kept = { at: now, models };
      return models;
    }).pipe(Effect.withSpan('PiModels.list'));
    return PiModelsOutbound.of({ list });
  });

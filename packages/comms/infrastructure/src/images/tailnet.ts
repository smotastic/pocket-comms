import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { runCli, type CliRunner } from '../forge/cli.js';

// This machine's address on the owner's tailnet, `https://<name>.<tailnet>.ts.net`, as
// `tailscale status` gives it: an issue on a forge that cannot upload images links them there
// (spec 067, requirement 11). It is read once it is needed, kept once found, and read again
// while there is none, such as before Tailscale is up.

export interface TailnetOptions {
  readonly run?: CliRunner;
}

const Status = Schema.Struct({
  Self: Schema.optional(Schema.Struct({ DNSName: Schema.optional(Schema.String) })),
});
const decodeStatus = Schema.decodeUnknownOption(Schema.fromJsonString(Status));

/** An effect that answers the address, or none without Tailscale or a name. */
export const tailnetAddress = ({ run = runCli }: TailnetOptions = {}) =>
  Effect.sync(() => {
    let found: string | undefined;
    return Effect.gen(function* () {
      if (found !== undefined) return found;
      const answer = yield* run('tailscale', ['status', '--json'], { timeoutMs: 5_000 });
      if (answer.code !== 0) return undefined;
      const status = decodeStatus(answer.stdout.toString('utf-8'));
      const name = status._tag === 'Some' ? status.value.Self?.DNSName?.replace(/\.$/u, '') : '';
      if (name === undefined || name === '') return undefined;
      found = `https://${name}`;
      return found;
    });
  });

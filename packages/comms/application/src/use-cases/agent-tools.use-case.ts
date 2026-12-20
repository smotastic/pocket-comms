import { sameToken } from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Redacted from 'effect/Redacted';
import { InstanceSettingsOutbound } from '../ports/instance-settings.outbound.port.js';
import { makeAgentTools } from '../tools/agent-tools.js';

// The MCP server's tools and its access check (spec 073, ADR 0034): only a tool token the owner
// made in Settings lets an outside agent's server in. The tokens are read at each request, so a
// revoked one is refused at once.

export const makeAgentToolsUseCase = Effect.gen(function* () {
  const settings = yield* InstanceSettingsOutbound;
  const tools = yield* makeAgentTools;

  /** Whether the token is a tool token; every stored token is compared, in constant time. */
  const authorize = (token: Redacted.Redacted<string>) =>
    Effect.gen(function* () {
      const stored = yield* settings.current;
      const given = Redacted.value(token);
      let name: string | undefined;
      for (const [candidate, kept] of Object.entries(stored.toolTokens)) {
        if (sameToken(given, Redacted.value(kept))) name = candidate;
      }
      if (name === undefined) {
        yield* Effect.logWarning('MCP request refused: no tool token matches');
        return false;
      }
      yield* Effect.logDebug('MCP request with a tool token').pipe(
        Effect.annotateLogs({ toolToken: name }),
      );
      return true;
    }).pipe(Effect.withSpan('AgentTools.authorize'));

  return { tools, authorize };
});

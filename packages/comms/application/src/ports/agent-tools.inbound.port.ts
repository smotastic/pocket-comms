import type { McpToolDefinition } from '@smotastic/pocket-agent';
import * as Context from 'effect/Context';
import type * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type * as Redacted from 'effect/Redacted';
import { makeAgentToolsUseCase } from '../use-cases/agent-tools.use-case.js';

// The inbound port of the MCP server (spec 073): the tools it offers an outside agent's server,
// and the check of the tool token each request carries.

export class AgentToolsInbound extends Context.Service<
  AgentToolsInbound,
  {
    readonly tools: ReadonlyArray<McpToolDefinition>;
    /** Whether the bearer token is a tool token the owner made and has not revoked. */
    readonly authorize: (token: Redacted.Redacted<string>) => Effect.Effect<boolean>;
  }
>()('comms/application/AgentToolsInbound') {
  static readonly layer = Layer.effect(AgentToolsInbound, makeAgentToolsUseCase);
}

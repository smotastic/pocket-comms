import { addUsage, latestLimitReport, sumUsage, type Usage } from '@pocket-comms/comms-domain';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import type { AgentUsageDto, OverallUsageDto } from '../dto/usage.dto.js';
import { ConversationUnavailableError } from '../errors.js';
import { ConversationOutbound } from '../ports/conversation.outbound.port.js';
import { UsageLimitsOutbound } from '../ports/usage-limits.outbound.port.js';
import { makeLoadAgents, sourceOf } from './agents.js';

// The usage of the agents (spec 048): each agent's model, tokens and cost from its conversation
// file, and on the overview Claude's usage limits and today's usage over the live agents.

const NONE: Usage = { model: undefined, inputTokens: 0, outputTokens: 0, cost: undefined };

export const makeUsage = Effect.gen(function* () {
  const conversationOutbound = yield* ConversationOutbound;
  const usageLimitsOutbound = yield* UsageLimitsOutbound;
  const { load, find } = yield* makeLoadAgents;

  const agent = Effect.fn('Usage.agent')(function* (ref: string) {
    const view = yield* find(ref);
    const source = yield* Option.match(sourceOf(view.agent), {
      onNone: () =>
        Effect.fail(
          new ConversationUnavailableError({
            ref: view.dto.ref,
            reason: 'The app reads no conversation for this agent.',
          }),
        ),
      onSome: Effect.succeed,
    });
    const records = yield* conversationOutbound.usage(source);
    return sumUsage(records, source.format) satisfies AgentUsageDto;
  });

  // An agent whose conversation cannot be read adds nothing.
  const overall = Effect.fn('Usage.overall')(function* (since: number) {
    const { views } = yield* load();
    const usages = yield* Effect.forEach(views, (view) =>
      Option.match(sourceOf(view.agent), {
        onNone: () => Effect.succeed(NONE),
        onSome: (source) =>
          conversationOutbound.usage(source).pipe(
            Effect.map((records) => sumUsage(records, source.format, since)),
            Effect.catchTag('ConversationUnavailableError', () => Effect.succeed(NONE)),
          ),
      }),
    );
    const { model: _model, ...today } = usages.reduce(addUsage, NONE);
    const latest = latestLimitReport(yield* usageLimitsOutbound.reports);
    // A window that has reset since the report says nothing about the limit now.
    const now = yield* Clock.currentTimeMillis;
    const limits =
      latest === undefined
        ? undefined
        : { ...latest, windows: latest.windows.filter((window) => window.resetsAt > now) };
    return { limits, today } satisfies OverallUsageDto;
  });

  return { agent, overall };
});

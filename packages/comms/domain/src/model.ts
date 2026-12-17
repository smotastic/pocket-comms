import * as Result from 'effect/Result';
import type { AgentStatus } from './agent.js';
import { InvalidInputError } from './errors.js';

// The rules of choosing a model (spec 048): which models the owner may choose per agent kind, how
// a choice reaches an agent at its start and during its conversation.

/** A model the owner may choose: the name the agent takes, and the words the app shows. */
export interface ModelOption {
  readonly id: string;
  readonly label: string;
}

/** Claude's aliases, which always name its newest model of each family. */
export const CLAUDE_MODELS: ReadonlyArray<ModelOption> = [
  { id: 'fable', label: 'Fable' },
  { id: 'opus', label: 'Opus' },
  { id: 'sonnet', label: 'Sonnet' },
  { id: 'haiku', label: 'Haiku' },
];

// One row of `pi --list-models`: a provider and a model id, then columns the app does not use.
const PI_ROW = /^([A-Za-z0-9._-]+)\s+([A-Za-z0-9._:@/-]+)(?:\s|$)/u;

const PI_HEADER = /^provider\s+model(?:\s|$)/u;

/**
 * The models of `pi --list-models`'s table, as `provider/id`: the rows below its header. Lines that
 * do not read are skipped; a model listed twice is offered once; without the header, none.
 */
export const parsePiModels = (table: string): ReadonlyArray<ModelOption> => {
  const seen = new Set<string>();
  const models: Array<ModelOption> = [];
  const lines = table.split('\n').map((line) => line.trim());
  const header = lines.findIndex((line) => PI_HEADER.test(line));
  if (header === -1) return [];
  for (const line of lines.slice(header + 1)) {
    const match = PI_ROW.exec(line);
    if (match === null) continue;
    const [, provider, model] = match;
    if (provider === undefined || model === undefined) continue;
    const id = `${provider}/${model}`;
    if (seen.has(id)) continue;
    seen.add(id);
    models.push({ id, label: id });
  }
  return models;
};

/** The defaults the owner set in Settings; an absent one is the agent's own default. */
export interface ModelDefaults {
  readonly claude?: string | undefined;
  readonly pi?: string | undefined;
  readonly missions?: string | undefined;
  readonly brainstorm?: string | undefined;
}

/**
 * A choice among `offered`: none (Default) when empty, otherwise one of the offered ids. `field`
 * names the choice in the refusal.
 */
export const parseModelChoice = (
  field: string,
  model: string | undefined,
  offered: ReadonlyArray<ModelOption>,
): Result.Result<string | undefined, InvalidInputError> => {
  const trimmed = model?.trim() ?? '';
  if (trimmed === '') return Result.succeed(undefined);
  return offered.some((option) => option.id === trimmed)
    ? Result.succeed(trimmed)
    : Result.fail(
        new InvalidInputError({
          issues: [{ field, message: `${trimmed} is not one of the models offered.` }],
        }),
      );
};

/** The arguments that start an agent on `model`; none for the agent's own default. */
export const modelArgs = (model: string | undefined): ReadonlyArray<string> =>
  model === undefined ? [] : ['--model', model];

/** The prompt that changes the model of a running Claude or Pi agent. */
export const modelCommand = (model: string): string => `/model ${model}`;

/** A model changes only between two turns: while the agent is idle or done. */
export const canChangeModel = (status: AgentStatus): boolean =>
  status === 'idle' || status === 'done';

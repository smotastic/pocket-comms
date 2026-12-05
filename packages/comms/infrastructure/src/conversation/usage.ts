import type { ConversationFormat, UsageRecord } from '@pocket-comms/comms-domain';

// The usage an agent's session file records with each answer of its model (spec 048). The files
// are undocumented: a line that does not read, or reads otherwise, is skipped.

/** Reads a session file's lines, in order, into one usage record per answer. */
export interface UsageReader {
  readonly push: (line: string) => void;
  /** The records so far, oldest first. */
  readonly records: () => ReadonlyArray<UsageRecord>;
}

const asObject = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const count = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

const timeOf = (value: unknown): number | undefined => {
  const at = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isNaN(at) ? undefined : at;
};

const parse = (line: string): Record<string, unknown> | undefined => {
  if (line.trim() === '') return undefined;
  try {
    return asObject(JSON.parse(line));
  } catch {
    return undefined;
  }
};

// Claude writes one line per content block of an answer, each with the answer's id and its usage
// so far; the last line of an id has its final counts. `<synthetic>` marks Claude Code's own
// messages, which no model wrote.
const claudeRecord = (
  line: Record<string, unknown>,
): readonly [string, UsageRecord] | undefined => {
  if (line['type'] !== 'assistant') return undefined;
  const message = asObject(line['message']);
  const usage = asObject(message?.['usage']);
  const id = text(message?.['id']);
  const model = text(message?.['model']);
  const at = timeOf(line['timestamp']);
  if (usage === undefined || id === undefined || at === undefined) return undefined;
  if (model === undefined || model === '<synthetic>') return undefined;
  const written = count(usage['cache_creation_input_tokens']);
  const split = asObject(usage['cache_creation']);
  const hour = count(split?.['ephemeral_1h_input_tokens']);
  return [
    id,
    {
      at,
      model,
      input: count(usage['input_tokens']),
      cacheWrite5m: split === undefined ? written : count(split['ephemeral_5m_input_tokens']),
      cacheWrite1h: split === undefined ? 0 : hour,
      cacheRead: count(usage['cache_read_input_tokens']),
      output: count(usage['output_tokens']),
      cost: undefined,
    },
  ];
};

// Pi writes each answer once, with its provider, model, tokens and, when it knows prices, a cost.
const piRecord = (line: Record<string, unknown>): readonly [string, UsageRecord] | undefined => {
  if (line['type'] !== 'message') return undefined;
  const message = asObject(line['message']);
  const usage = asObject(message?.['usage']);
  const id = text(line['id']);
  const at = timeOf(line['timestamp']);
  if (message?.['role'] !== 'assistant' || usage === undefined) return undefined;
  if (id === undefined || at === undefined) return undefined;
  const provider = text(message['provider']);
  const model = text(message['model']);
  const total = asObject(usage['cost'])?.['total'];
  return [
    id,
    {
      at,
      model:
        model === undefined ? undefined : provider === undefined ? model : `${provider}/${model}`,
      input: count(usage['input']),
      cacheWrite5m: count(usage['cacheWrite']),
      cacheWrite1h: 0,
      cacheRead: count(usage['cacheRead']),
      output: count(usage['output']),
      cost: typeof total === 'number' && Number.isFinite(total) ? total : undefined,
    },
  ];
};

/** A reader for one session file of `format`. */
export const createUsageReader = (format: ConversationFormat): UsageReader => {
  const recordOf = format === 'claude' ? claudeRecord : piRecord;
  // By answer id, in the order each answer first appeared.
  const byId = new Map<string, UsageRecord>();
  return {
    push: (line) => {
      const parsed = parse(line);
      const found = parsed === undefined ? undefined : recordOf(parsed);
      if (found === undefined) return;
      const [id, record] = found;
      const first = byId.get(id);
      byId.set(id, first === undefined ? record : { ...record, at: first.at });
    },
    records: () => [...byId.values()],
  };
};

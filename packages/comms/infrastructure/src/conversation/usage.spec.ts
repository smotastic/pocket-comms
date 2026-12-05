import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createUsageReader } from './usage.js';

const fixture = (name: string) =>
  readFileSync(new URL(`../testing/fixtures/${name}`, import.meta.url), 'utf8');

const read = (format: 'claude' | 'pi', text: string) => {
  const reader = createUsageReader(format);
  for (const line of text.split('\n')) reader.push(line);
  return reader.records();
};

describe('the usage of a Claude session', () => {
  it('keeps one record per message, with its last counts', () => {
    expect(read('claude', fixture('claude-usage.jsonl'))).toEqual([
      {
        at: Date.parse('2026-11-20T09:00:05.000Z'),
        model: 'claude-opus-5-5',
        input: 2,
        cacheWrite5m: 0,
        cacheWrite1h: 1000,
        cacheRead: 20000,
        output: 120,
        cost: undefined,
      },
      {
        at: Date.parse('2026-11-21T10:00:00.000Z'),
        model: 'claude-sonnet-5-5',
        input: 5,
        cacheWrite5m: 300,
        cacheWrite1h: 0,
        cacheRead: 0,
        output: 7,
        cost: undefined,
      },
    ]);
  });

  it('skips lines without usage and those of no model', () => {
    expect(read('claude', '{"type":"user"}\n{"type":"assistant","message":{"id":"x"}}')).toEqual(
      [],
    );
  });
});

describe('the usage of a Pi session', () => {
  it("keeps each answer with Pi's own cost", () => {
    expect(read('pi', fixture('pi-usage.jsonl'))).toEqual([
      {
        at: Date.parse('2026-11-20T09:00:03.000Z'),
        model: 'openai/gpt-6.1-terra',
        input: 1500,
        cacheWrite5m: 0,
        cacheWrite1h: 0,
        cacheRead: 200,
        output: 30,
        cost: 0.00172,
      },
      {
        at: Date.parse('2026-11-20T09:01:00.000Z'),
        model: 'openai/gpt-6-luna',
        input: 100,
        cacheWrite5m: 50,
        cacheWrite1h: 0,
        cacheRead: 0,
        output: 10,
        cost: undefined,
      },
    ]);
  });
});

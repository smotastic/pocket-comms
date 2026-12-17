import * as Result from 'effect/Result';
import { describe, expect, it } from 'vitest';
import {
  canChangeModel,
  CLAUDE_MODELS,
  modelArgs,
  modelCommand,
  parseModelChoice,
  parsePiModels,
} from './model.js';

describe('the Pi model list', () => {
  it('reads provider and model of each row, without the header', () => {
    const table = [
      'provider  model                     context  max-out  thinking  images',
      'openai    gpt-4.1                   1.0M     32.8K    no        yes   ',
      'anthropic claude-sonnet-5-5         1.0M     128K     yes       yes',
      '',
    ].join('\n');
    expect(parsePiModels(table)).toEqual([
      { id: 'openai/gpt-4.1', label: 'openai/gpt-4.1' },
      { id: 'anthropic/claude-sonnet-5-5', label: 'anthropic/claude-sonnet-5-5' },
    ]);
  });

  it('skips lines that do not read and repeated models', () => {
    expect(parsePiModels('provider model\nopenai gpt-4o\nopenai gpt-4o\n; rm -rf /')).toEqual([
      { id: 'openai/gpt-4o', label: 'openai/gpt-4o' },
    ]);
  });

  it('offers none without the header', () => {
    expect(parsePiModels('No models available.')).toEqual([]);
  });
});

describe('a model choice', () => {
  it('is Default when empty', () => {
    expect(Result.getOrThrow(parseModelChoice('model', undefined, CLAUDE_MODELS))).toBeUndefined();
    expect(Result.getOrThrow(parseModelChoice('model', '  ', CLAUDE_MODELS))).toBeUndefined();
  });

  it('offers Fable among the Claude models', () => {
    expect(Result.getOrThrow(parseModelChoice('model', 'fable', CLAUDE_MODELS))).toBe('fable');
  });

  it('takes an offered model', () => {
    expect(Result.getOrThrow(parseModelChoice('model', 'sonnet', CLAUDE_MODELS))).toBe('sonnet');
  });

  it('refuses a model that is not offered, naming the field', () => {
    const result = parseModelChoice('model', 'gpt-4o', CLAUDE_MODELS);
    expect(Result.isFailure(result)).toBe(true);
    if (Result.isFailure(result)) expect(result.failure.issues[0]?.field).toBe('model');
  });
});

describe('a model at start and in a conversation', () => {
  it('passes --model only for a chosen model', () => {
    expect(modelArgs(undefined)).toEqual([]);
    expect(modelArgs('opus')).toEqual(['--model', 'opus']);
  });

  it('changes a running agent with /model', () => {
    expect(modelCommand('openai/gpt-4o')).toBe('/model openai/gpt-4o');
  });

  it('changes only an idle or done agent', () => {
    expect(canChangeModel('idle')).toBe(true);
    expect(canChangeModel('done')).toBe(true);
    expect(canChangeModel('working')).toBe(false);
    expect(canChangeModel('blocked')).toBe(false);
    expect(canChangeModel('unknown')).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { mergeKeys } from './keys-merge.js';

describe('the Cmd+Shift+H binding', () => {
  it('adds the section with the binding, keeping every other key', () => {
    const merged = mergeKeys('{ "global": { "cmd-b": "layout.toggle:sidebar" } }');
    expect(JSON.parse(merged ?? '')).toEqual({
      global: { 'cmd-b': 'layout.toggle:sidebar' },
      'layout:pocket-comms': { 'cmd-shift-h': 'layout.toggle:comms' },
    });
  });

  it('adds the binding to a section that has other keys', () => {
    const merged = mergeKeys('{ "layout:pocket-comms": { "cmd-j": "x" } }');
    expect(JSON.parse(merged ?? '')).toEqual({
      'layout:pocket-comms': { 'cmd-j': 'x', 'cmd-shift-h': 'layout.toggle:comms' },
    });
  });

  it('changes nothing when the key is bound there already, or the file is not JSON', () => {
    expect(mergeKeys('{ "layout:pocket-comms": { "cmd-shift-h": "hippo.open" } }')).toBeUndefined();
    expect(
      mergeKeys('{ "layout:pocket-comms": { "cmd-shift-h": "layout.toggle:comms" } }'),
    ).toBeUndefined();
    expect(mergeKeys('not json')).toBeUndefined();
    expect(mergeKeys('[]')).toBeUndefined();
  });

  it('leaves a binding of the same key in another layout alone', () => {
    const merged = mergeKeys('{ "layout:vesper": { "cmd-shift-h": "hippo.open" } }');
    expect(JSON.parse(merged ?? '')['layout:vesper']).toEqual({ 'cmd-shift-h': 'hippo.open' });
  });
});

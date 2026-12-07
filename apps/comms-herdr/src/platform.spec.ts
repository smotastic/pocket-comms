import { describe, expect, it } from 'vitest';
import {
  install,
  SimpleAbortController,
  UnsentFormData,
  Utf8Decoder,
  Utf8Encoder,
} from './platform.js';

const TEXTS = ['', 'plain', 'Grüße, Straße', '日本語', 'rocket 🚀 and 👩‍🚀', 'a\u0000b'];

describe('the platform of the Herdr engine', () => {
  it('encodes UTF-8 as the standard encoder does', () => {
    const ours = new Utf8Encoder();
    const standard = new TextEncoder();
    for (const text of TEXTS) expect(ours.encode(text)).toEqual(standard.encode(text));
  });

  it('decodes UTF-8 bytes, an array buffer or nothing', () => {
    const ours = new Utf8Decoder();
    for (const text of TEXTS) {
      const bytes = new TextEncoder().encode(text);
      expect(ours.decode(bytes)).toBe(text);
      expect(ours.decode(new Uint8Array(bytes).buffer)).toBe(text);
    }
    expect(ours.decode()).toBe('');
  });

  it('replaces a broken sequence instead of failing', () => {
    const decode = (bytes: Array<number>) => new Utf8Decoder().decode(new Uint8Array(bytes));
    expect(decode([0x61, 0xff, 0x62])).toBe('a\ufffdb');
    // A lead byte past F4, or F4 with a point past U+10FFFF, would make no character.
    expect(decode([0xf5, 0x80, 0x80, 0x80])).toBe('\ufffd\ufffd\ufffd\ufffd');
    expect(decode([0xf4, 0x90, 0x80, 0x80])).toBe('\ufffd\ufffd\ufffd\ufffd');
    // A surrogate written as UTF-8 is no character either.
    expect(decode([0xed, 0xa0, 0x80])).toBe('\ufffd\ufffd\ufffd');
  });

  it('encodes a lone surrogate as the replacement character, as the standard encoder does', () => {
    expect(new Utf8Encoder().encode('a\ud800b')).toEqual(new TextEncoder().encode('a\ud800b'));
  });

  it('aborts once and tells the listeners', () => {
    const controller = new SimpleAbortController();
    const heard: Array<unknown> = [];
    controller.signal.addEventListener('abort', () => heard.push(controller.signal.reason));

    controller.abort('stop');
    controller.abort('again');

    expect(controller.signal.aborted).toBe(true);
    expect(heard).toEqual(['stop']);
  });

  it('fills only what the engine is missing', () => {
    const scope: Record<string, unknown> = { TextEncoder: 'own' };
    install(scope);
    expect(scope['TextEncoder']).toBe('own');
    expect(scope['TextDecoder']).toBe(Utf8Decoder);
    expect(scope['AbortController']).toBe(SimpleAbortController);
    expect(scope['FormData']).toBe(UnsentFormData);
  });
});

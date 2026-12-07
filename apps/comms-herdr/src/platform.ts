// The web APIs the Herdr JS engine lacks and Effect's HTTP client uses (ADR 0027): UTF-8 text
// encoding, an abort controller, and a `FormData` that the typed client only tests requests
// against. Herdr's own `fetch` takes no signal, so an abort only marks
// the request as dropped. `main.ts` imports this module first, because `effect/http` makes a
// `TextEncoder` when its module loads.

const REPLACEMENT = 0xfffd;

/** The smallest code point each length may carry; a smaller one is an overlong form. */
const SMALLEST = [0, 0, 0x80, 0x800, 0x10000];

const isCharacter = (point: number, length: number) =>
  point >= (SMALLEST[length] ?? 0) && point <= 0x10ffff && (point < 0xd800 || point > 0xdfff);

/** Encodes text as UTF-8, as the standard `TextEncoder` does. */
export class Utf8Encoder {
  readonly encoding = 'utf-8';

  encode(text = ''): Uint8Array {
    const bytes: Array<number> = [];
    for (const char of text) {
      const read = char.codePointAt(0) ?? 0;
      // A lone surrogate is no character: the standard encoder writes U+FFFD for it.
      const point = read >= 0xd800 && read <= 0xdfff ? REPLACEMENT : read;
      if (point < 0x80) bytes.push(point);
      else if (point < 0x800) bytes.push(0xc0 | (point >> 6), 0x80 | (point & 0x3f));
      else if (point < 0x10000) {
        bytes.push(0xe0 | (point >> 12), 0x80 | ((point >> 6) & 0x3f), 0x80 | (point & 0x3f));
      } else {
        bytes.push(
          0xf0 | (point >> 18),
          0x80 | ((point >> 12) & 0x3f),
          0x80 | ((point >> 6) & 0x3f),
          0x80 | (point & 0x3f),
        );
      }
    }
    return Uint8Array.from(bytes);
  }
}

/** Decodes UTF-8, as the standard `TextDecoder` does; a broken sequence becomes U+FFFD. */
export class Utf8Decoder {
  readonly encoding = 'utf-8';

  decode(input?: ArrayBuffer | ArrayBufferView): string {
    if (input === undefined) return '';
    const bytes =
      input instanceof ArrayBuffer
        ? new Uint8Array(input)
        : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    const points: Array<number> = [];
    let at = 0;
    while (at < bytes.length) {
      const first = bytes[at] ?? 0;
      const length =
        first < 0x80 ? 1 : first >> 5 === 6 ? 2 : first >> 4 === 14 ? 3 : first >> 3 === 30 ? 4 : 0;
      const rest = bytes.subarray(at + 1, at + length);
      if (length === 0 || rest.length !== length - 1 || rest.some((byte) => byte >> 6 !== 2)) {
        points.push(REPLACEMENT);
        at += 1;
        continue;
      }
      let point = length === 1 ? first : first & (0xff >> (length + 1));
      for (const byte of rest) point = (point << 6) | (byte & 0x3f);
      if (!isCharacter(point, length)) {
        points.push(REPLACEMENT);
        at += 1;
        continue;
      }
      points.push(point);
      at += length;
    }
    let text = '';
    // In slices, so a long body stays under the engine's limit of arguments.
    for (let from = 0; from < points.length; from += 4096) {
      text += String.fromCodePoint(...points.slice(from, from + 4096));
    }
    return text;
  }
}

type Listener = () => void;

/** The signal of a `SimpleAbortController`: aborted once, with a reason. */
export class SimpleAbortSignal {
  aborted = false;
  reason: unknown = undefined;
  onabort: Listener | null = null;
  private readonly listeners = new Set<Listener>();

  addEventListener(_type: 'abort', listener: Listener): void {
    this.listeners.add(listener);
  }

  removeEventListener(_type: 'abort', listener: Listener): void {
    this.listeners.delete(listener);
  }

  throwIfAborted(): void {
    if (this.aborted) throw this.reason;
  }

  /** @internal */
  fire(reason: unknown): void {
    if (this.aborted) return;
    this.aborted = true;
    this.reason = reason;
    this.onabort?.();
    for (const listener of this.listeners) listener();
  }
}

/** An `AbortController` for an engine without one. */
export class SimpleAbortController {
  readonly signal = new SimpleAbortSignal();

  abort(reason?: unknown): void {
    this.signal.fire(reason);
  }
}

/**
 * A stand-in for `FormData`: Effect's typed client asks `payload instanceof FormData` of every
 * request with a body. Herdr cannot send form data, so nothing the mod sends is one.
 */
export class UnsentFormData {}

/** Puts each missing API on `scope`, by default the engine's global object. */
export const install = (scope: Record<string, unknown> = globalThis as Record<string, unknown>) => {
  scope['TextEncoder'] ??= Utf8Encoder;
  scope['TextDecoder'] ??= Utf8Decoder;
  scope['AbortController'] ??= SimpleAbortController;
  scope['FormData'] ??= UnsentFormData;
};

install();

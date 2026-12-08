// The text encoding `platform.ts` puts on the engine's global object, typed for the app's code.
// The tests run in Node, which has its own; this file is not part of their program.

declare class TextEncoder {
  readonly encoding: string;
  encode(text?: string): Uint8Array;
}

declare class TextDecoder {
  readonly encoding: string;
  decode(input?: ArrayBuffer | ArrayBufferView): string;
}

/** The engine's `URL`, as far as the mod uses it. */
declare class URL {
  constructor(url: string, base?: string);
  readonly href: string;
  readonly pathname: string;
  readonly search: string;
  toString(): string;
}

/** The window the mod draws into: it paints a path, filled or stroked, as an element. */
declare const window: {
  paint_path(
    path: import('gpui-kit').Path,
    background: import('gpui-kit').Background | string,
  ): import('gpui-kit').Element;
};

/** The mod's own storage, kept across restarts and installs. */
declare const localStorage: {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

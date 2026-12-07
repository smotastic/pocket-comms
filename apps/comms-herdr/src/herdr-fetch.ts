// Herdr's `fetch` in the shape Effect's fetch client reads (ADR 0027). Herdr's answer has a status,
// a URL and `text()`, no headers and no stream; the client reads the status, the headers and the
// body as an array buffer.

/** What Herdr's `fetch` takes. */
export interface HerdrFetchOptions {
  readonly method?: string;
  readonly headers?: Record<string, string>;
  readonly body?: string | Uint8Array;
}

/** What Herdr's `fetch` answers. */
export interface HerdrFetchResponse {
  readonly status: number;
  readonly ok: boolean;
  readonly url: string;
  text(): Promise<string>;
}

export type HerdrFetch = (url: string, options?: HerdrFetchOptions) => Promise<HerdrFetchResponse>;

/** The parts of a request Effect's fetch client passes. */
interface FetchInit {
  readonly method?: string;
  readonly headers?: object;
  readonly body?: unknown;
}

/** The parts of a response Effect's fetch client reads. */
export interface FetchedResponse {
  readonly status: number;
  readonly ok: boolean;
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: null;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

// Effect passes its headers as a plain record of strings.
const headersOf = (input: object | undefined): Record<string, string> =>
  Object.fromEntries(
    Object.entries(input ?? {}).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );

// Every body the mod sends is JSON, so it goes to Herdr as text: the one body form Herdr's
// fetch is sure to send as it is.
const bodyOf = (input: unknown): string | undefined => {
  if (input === undefined || input === null) return undefined;
  if (typeof input === 'string') return input;
  if (input instanceof Uint8Array) return new TextDecoder().decode(input);
  throw new Error('Herdr can only send text or bytes.');
};

/** Adapts Herdr's `fetch` to the fetch Effect's `FetchHttpClient` calls. */
export const toFetch =
  (herdrFetch: HerdrFetch) =>
  async (url: string | URL, init: FetchInit = {}): Promise<FetchedResponse> => {
    const body = bodyOf(init.body);
    const response = await herdrFetch(String(url), {
      method: init.method ?? 'GET',
      headers: headersOf(init.headers),
      ...(body === undefined ? {} : { body }),
    });
    const text = await response.text();
    return {
      status: response.status,
      ok: response.ok,
      url: response.url,
      headers: {},
      body: null,
      text: async () => text,
      arrayBuffer: async () => {
        const bytes = new TextEncoder().encode(text);
        const copy = new ArrayBuffer(bytes.byteLength);
        new Uint8Array(copy).set(bytes);
        return copy;
      },
    };
  };

/** Herdr's global `fetch`, typed; it differs from the web's, so the engine's global is read here. */
export const herdrFetchOf = (scope: object): HerdrFetch => {
  const fetch: unknown = Reflect.get(scope, 'fetch');
  if (typeof fetch !== 'function') throw new Error('This engine has no fetch.');
  return (url, options) => Reflect.apply(fetch, scope, [url, options]);
};

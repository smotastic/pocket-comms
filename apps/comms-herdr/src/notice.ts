import { ForbiddenProblem } from '@pocket-comms/contracts-problem-details';
import * as HttpClientError from 'effect/http/HttpClientError';

/**
 * A line the column shows when a call fails (spec 057, requirements 17 to 19). `timeout`: no
 * answer in time, so the request may still have arrived.
 */
export interface Notice {
  readonly kind: 'unreachable' | 'timeout' | 'forbidden' | 'refused';
  readonly text: string;
}

export type Outcome<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly notice: Notice };

const hasTitle = (
  error: unknown,
): error is { readonly title: string; readonly detail?: string | undefined } =>
  typeof error === 'object' &&
  error !== null &&
  'title' in error &&
  typeof error.title === 'string';

/** The notice for a failed call, by the contract's problem classes. */
export const noticeOf = (baseUrl: string, error: unknown): Notice => {
  if (HttpClientError.isHttpClientError(error) && error.reason._tag === 'TransportError') {
    return { kind: 'unreachable', text: `Pocket Comms cannot be reached at ${baseUrl}.` };
  }
  if (error instanceof ForbiddenProblem) {
    return {
      kind: 'forbidden',
      text: 'Pocket Comms refused this machine: log in to the tailnet as the owner.',
    };
  }
  if (hasTitle(error)) return { kind: 'refused', text: error.detail ?? error.title };
  return { kind: 'refused', text: misunderstood(error) };
};

/** The line for an answer or an error the mod cannot read, with the error's first words. */
export const misunderstood = (error: unknown): string => {
  const detail = String(error instanceof Error ? error.message : error)
    .replace(/\s+/gu, ' ')
    .slice(0, 160);
  return `Pocket Comms answered something this mod does not understand (${detail}).`;
};

/** How long a call may take before the column says Pocket Comms did not answer in time. */
export const CALL_TIMEOUT_MS = 20_000;

/** The line for a call with no answer in time: it may still arrive. */
export const timedOut = (baseUrl: string): Notice => ({
  kind: 'timeout',
  text: `Pocket Comms did not answer in time at ${baseUrl}; the action may still arrive.`,
});

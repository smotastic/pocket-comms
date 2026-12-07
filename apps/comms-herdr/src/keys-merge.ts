// Cmd+Shift+H for the column (spec 061, requirements 10 and 11). The mod adds its binding to the
// person's keys.json once, only where the key is free; it never replaces a binding of theirs.

export const SECTION = 'layout:pocket-comms';
export const KEY = 'cmd-shift-h';
export const ACTION = 'layout.toggle:comms';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The keys.json text with the binding added, or none: when the key is bound in the section
 * already (to anything), or the text is not a JSON object.
 */
export const mergeKeys = (text: string): string | undefined => {
  let keys: unknown;
  try {
    keys = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(keys)) return undefined;
  const section = keys[SECTION] ?? {};
  if (!isRecord(section) || KEY in section) return undefined;
  return `${JSON.stringify({ ...keys, [SECTION]: { ...section, [KEY]: ACTION } }, null, 2)}\n`;
};

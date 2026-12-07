// The pure part of connecting the agents to Pocket Comms (ADR 0025): the Claude Code plugin's
// hooks for an install folder, and the removal of hook entries the owner added by hand, which
// would make every event reach Pocket Comms twice.

const PLACEHOLDER = '__INSTALL_DIR__';
const HOOK_SCRIPT = 'claude-hook.js';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The plugin's `hooks/hooks.json` with the install folder in place of its placeholder. */
export const hooksFileFor = (template: string, installDir: string): string => {
  // The folder goes into JSON strings: escape it as JSON does, without the quotes around it.
  const escaped = JSON.stringify(installDir).slice(1, -1);
  return template.replaceAll(PLACEHOLDER, escaped);
};

const callsCommsHook = (hook: unknown) =>
  isRecord(hook) && typeof hook['command'] === 'string' && hook['command'].includes(HOOK_SCRIPT);

/**
 * The settings without the hook entries that call `claude-hook.js`, and how many there were.
 * A matcher group, an event or the `hooks` key left empty goes too; everything else stays.
 * Undefined for a value that is no settings object.
 */
export const withoutCommsHooks = (
  settings: unknown,
): { readonly settings: Record<string, unknown>; readonly removed: number } | undefined => {
  if (!isRecord(settings)) return undefined;
  const hooks = settings['hooks'];
  if (!isRecord(hooks)) return { settings, removed: 0 };
  let removed = 0;
  const kept: Record<string, unknown> = {};
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) {
      kept[event] = groups;
      continue;
    }
    const keptGroups = groups.flatMap((group: unknown) => {
      if (!isRecord(group) || !Array.isArray(group['hooks'])) return [group];
      const entries: ReadonlyArray<unknown> = group['hooks'];
      const left = entries.filter((hook) => !callsCommsHook(hook));
      removed += entries.length - left.length;
      if (left.length === entries.length) return [group];
      return left.length === 0 ? [] : [{ ...group, hooks: left }];
    });
    if (keptGroups.length > 0) kept[event] = keptGroups;
  }
  if (removed === 0) return { settings, removed };
  const { hooks: _hooks, ...rest } = settings;
  return { settings: Object.keys(kept).length === 0 ? rest : { ...rest, hooks: kept }, removed };
};

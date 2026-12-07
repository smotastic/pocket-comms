// How often the column reads comms again (spec 057, requirements 8 and 15).

export const ANSWERING_MS = 2_000;
export const IDLE_MS = 15_000;

/**
 * The next tick: its delay, and whether it reads. While the Herdr window is hidden the tick only
 * looks again later, so the column reads once the window shows, without waiting for a redraw.
 */
export const nextTick = (options: {
  readonly visible: boolean;
  readonly answering: boolean;
}): { readonly delay: number; readonly read: boolean } => {
  if (!options.visible) return { delay: IDLE_MS, read: false };
  return { delay: options.answering ? ANSWERING_MS : IDLE_MS, read: true };
};

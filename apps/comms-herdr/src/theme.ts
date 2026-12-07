// Vesper Neon, dusk (spec 057, requirement 4). The layout's `pocket-neon` theme carries the same
// colors for Herdr's own names; these are the ones Herdr has no name for.
export const NEON = {
  night: '#0b0a24',
  /** The night over the layout's background picture, so the city shows through. */
  veil: '#0b0a24d9',
  surface: '#14123a',
  raised: '#1a1545',
  accent: '#f0529c',
  onAccent: '#12051f',
  link: '#3df0ff',
  label: '#ffc857',
  text: '#f2f0ff',
  muted: '#aaa6dc',
  dim: '#5d58a8',
  border: '#3df0ff24',
  success: '#3dffa8',
  warning: '#ffc857',
  danger: '#ff5a7a',
} as const;

/** The color of a mission state's badge. */
export const stateColor = (state: string): string => {
  if (['merged', 'deployed'].includes(state)) return NEON.success;
  if (['failed', 'aborted', 'lost'].includes(state)) return NEON.danger;
  if (['held', 'waiting'].includes(state)) return NEON.warning;
  return NEON.link;
};

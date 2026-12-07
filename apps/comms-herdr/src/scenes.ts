// The scenes of the pocket-comms layout (spec 064): its background pictures.

export interface Scene {
  readonly id: string;
  readonly name: string;
  /** The picture, relative to Herdr's home folder. */
  readonly image: string;
}

export const SCENES: ReadonlyArray<Scene> = [
  { id: 'city', name: 'City', image: 'backgrounds/pocket-comms/city.png' },
  { id: 'station', name: 'Station window', image: 'backgrounds/pocket-comms/station.png' },
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The scene the layout shows, by its background picture; none for another background. */
export const sceneOf = (layout: unknown): Scene | undefined => {
  if (!isRecord(layout) || !isRecord(layout['background'])) return undefined;
  const image = layout['background']['image'];
  return SCENES.find((scene) => scene.image === image);
};

/** The layout with the scene as its background, covering the window; none for no layout. */
export const withScene = (layout: unknown, scene: Scene): Record<string, unknown> | undefined =>
  isRecord(layout) ? { ...layout, background: { image: scene.image, fit: 'cover' } } : undefined;

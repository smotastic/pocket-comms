import { describe, expect, it } from 'vitest';
import { SCENES, sceneOf, withScene } from './scenes.js';

const scene = (id: string) => {
  const found = SCENES.find((one) => one.id === id);
  if (found === undefined) throw new Error(`No scene ${id}.`);
  return found;
};
const CITY = scene('city');
const STATION = scene('station');

describe('the scenes', () => {
  it('names the scene the layout shows, and none for another background', () => {
    expect(
      sceneOf({ background: { image: 'backgrounds/pocket-comms/station.png', fit: 'cover' } }),
    ).toBe(STATION);
    expect(sceneOf({ background: 'canvas' })).toBeUndefined();
    expect(sceneOf(null)).toBeUndefined();
  });

  it('sets the scene as the background and keeps the rest of the layout', () => {
    const layout = { id: 'root', type: 'row', background: { image: 'x.png' }, children: [] };
    expect(withScene(layout, CITY)).toEqual({
      id: 'root',
      type: 'row',
      background: { image: 'backgrounds/pocket-comms/city.png', fit: 'cover' },
      children: [],
    });
    expect(withScene('main', CITY)).toBeUndefined();
  });
});

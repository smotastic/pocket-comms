import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

type Icon = {
  readonly src: string;
  readonly sizes: string;
  readonly type: string;
  readonly purpose?: string;
};

const pub = join(import.meta.dirname, '..', 'public');

/** The width and height of a PNG, read from its IHDR chunk. */
const pngSize = (file: string) => {
  const bytes = readFileSync(join(pub, file));
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
};

const svg = (file: string) =>
  new DOMParser().parseFromString(readFileSync(join(pub, file), 'utf8'), 'image/svg+xml');

const part = (document: Document, name: string) => {
  const element = document.querySelector(`[data-part="${name}"]`);
  if (element === null) throw new Error(`no ${name} in the mark`);
  return element;
};

describe('the Vesper mark', () => {
  it('draws the text lines on a plum disc, ending in a sunset star with a halo and a pink rim', () => {
    const mark = svg('icon.svg');

    expect(part(mark, 'tile').getAttribute('fill')).toBe('#130b26');
    expect(part(mark, 'tile').getAttribute('rx')).toBe('112');
    expect(part(mark, 'disc').getAttribute('fill')).toBe('#2a1350');
    expect(part(mark, 'rim').getAttribute('stroke')).toBe('#ff4f8b');
    expect(part(mark, 'lines').getAttribute('stroke')).toBe('#ffb36b');
    expect(part(mark, 'halo').getAttribute('fill')).toBe('#ffc98a');
    expect(part(mark, 'star').getAttribute('fill')).toBe('#ffc98a');
    expect(readFileSync(join(pub, 'icon.svg'), 'utf8')).not.toContain('#57e3ff');
  });

  it('renders the pixel icons at their sizes', () => {
    expect(pngSize('icon-192.png')).toEqual({ width: 192, height: 192 });
    expect(pngSize('icon-512.png')).toEqual({ width: 512, height: 512 });
    expect(pngSize('apple-touch-icon.png')).toEqual({ width: 180, height: 180 });
  });
});

describe('the manifest icons', () => {
  const manifest = JSON.parse(readFileSync(join(pub, 'manifest.webmanifest'), 'utf8')) as {
    readonly icons: ReadonlyArray<Icon>;
  };

  it('lists files that exist at the sizes it declares', () => {
    for (const icon of manifest.icons.filter(({ type }) => type === 'image/png')) {
      const [width, height] = icon.sizes.split('x').map(Number);
      expect(pngSize(icon.src.slice(1)), icon.src).toEqual({ width, height });
    }
    for (const icon of manifest.icons.filter(({ type }) => type === 'image/svg+xml')) {
      expect(() => svg(icon.src.slice(1)), icon.src).not.toThrow();
    }
  });

  it('offers exactly one maskable icon, the full-bleed one, and for masking only', () => {
    expect(manifest.icons.filter(({ purpose }) => purpose?.includes('maskable'))).toEqual([
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ]);
  });

  it('keeps the maskable drawing inside the safe zone of a full-bleed tile', () => {
    const mark = svg('icon-maskable.svg');
    const tile = part(mark, 'tile');
    expect(tile.getAttribute('rx')).toBeNull();
    expect(tile.getAttribute('fill')).toBe('#130b26');

    const transform = /^translate\(256 256\) scale\(([\d.]+)\) translate\(-256 -256\)$/.exec(
      part(mark, 'mark').getAttribute('transform') ?? '',
    );
    const disc = part(mark, 'disc');
    expect([disc.getAttribute('cx'), disc.getAttribute('cy')]).toEqual(['256', '256']);
    // The safe zone is the centered circle of 40% of the icon's size (W3C Web App Manifest).
    expect(Number(disc.getAttribute('r')) * Number(transform?.[1])).toBeLessThanOrEqual(0.4 * 512);
  });

  it('draws the same mark in the maskable icon as in the browser icon', () => {
    const drawing = (file: string) =>
      [...svg(file).querySelectorAll('[data-part]')]
        .filter((element) => !['tile', 'mark'].includes(element.getAttribute('data-part') ?? ''))
        .map((element) => element.outerHTML.replace(/\s+xmlns="[^"]*"/, ''));

    expect(drawing('icon-maskable.svg')).toEqual(drawing('icon.svg'));
  });
});

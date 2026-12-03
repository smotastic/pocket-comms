import {
  STYLE_STORAGE_KEY,
  THEME_STORAGE_KEY,
  applyStoredStyleChoice,
  applyStoredThemeChoice,
  type StyleChoice,
  type ThemeChoice,
} from '@smotastic/pocket-design';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const app = join(import.meta.dirname, '..');
const html = readFileSync(join(app, 'index.html'), 'utf8');

const DUSK = '#130b26';
const DAWN = '#fbf5fb';

describe('the page shell', () => {
  it('gives the bar the color of each theme', () => {
    const page = new DOMParser().parseFromString(html, 'text/html');
    expect(
      [...page.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].map((meta) => [
        meta.dataset['scheme'],
        meta.getAttribute('media'),
        meta.content,
      ]),
    ).toEqual([
      ['dark', '(prefers-color-scheme: dark)', DUSK],
      ['light', '(prefers-color-scheme: light)', DAWN],
    ]);
  });

  it("opens in Neon, the app's default style", () => {
    const page = new DOMParser().parseFromString(html, 'text/html');
    expect(page.documentElement.dataset['style']).toBe('neon');
  });
});

describe('the start-up script', () => {
  const head = /<head>([\s\S]*)<\/head>/.exec(html)?.[1] ?? '';
  const inline = /<script>([\s\S]*?)<\/script>/.exec(head)?.[1] ?? '';

  /** The root's theme and the bar colors after `apply` on a fresh copy of the page's head. */
  const outcome = (apply: () => void) => {
    document.head.innerHTML = head.replace(/<script[\s\S]*?<\/script>/g, '');
    document.documentElement.removeAttribute('data-theme');
    apply();
    return {
      theme: document.documentElement.dataset['theme'],
      bar: [...document.head.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].map(
        (meta) => meta.content,
      ),
    };
  };

  // Runs the page's own script, as the browser does before the first paint.
  const runScript = () => new Function(inline)() as void;

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('runs in the head, before the app', () => {
    expect(inline).toMatch(/polaris-theme/);
    expect(inline).toMatch(/vesper-style/);
    expect(html.indexOf('<script>')).toBeLessThan(html.indexOf('/src/main.tsx'));
  });

  it.each<ThemeChoice | 'sepia' | null>(['dark', 'light', 'system', 'sepia', null])(
    'applies a stored %s exactly as the kit does',
    (stored) => {
      if (stored !== null) localStorage.setItem(THEME_STORAGE_KEY, stored);
      expect(outcome(runScript)).toEqual(outcome(applyStoredThemeChoice));
    },
  );

  it('paints Dawn with its bar color when Light is stored, whatever the system', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'light');
    expect(outcome(runScript)).toEqual({ theme: 'light', bar: [DAWN, DAWN] });
  });

  it('leaves the page to the system setting when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(outcome(runScript)).toEqual({ theme: undefined, bar: [DUSK, DAWN] });
  });
});

describe('the start-up script for the style', () => {
  const head = /<head>([\s\S]*)<\/head>/.exec(html)?.[1] ?? '';
  const inline = /<script>([\s\S]*?)<\/script>/.exec(head)?.[1] ?? '';
  const root = document.documentElement;

  /** The root's style attributes after `apply`, on a root that opens as the page does. */
  const outcome = (apply: () => void) => {
    root.removeAttribute('data-default-style');
    root.removeAttribute('data-style-choice');
    root.dataset['style'] = 'neon';
    apply();
    return {
      style: root.dataset['style'],
      choice: root.dataset['styleChoice'],
      // The kit keeps the default only once a choice is in place; the page reads it later.
      fallback:
        root.dataset['styleChoice'] === undefined ? undefined : root.dataset['defaultStyle'],
    };
  };

  const runScript = () => new Function(inline)() as void;

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    for (const name of ['data-style', 'data-default-style', 'data-style-choice']) {
      root.removeAttribute(name);
    }
  });

  it.each<StyleChoice | 'sepia' | null>(['vesper', 'neon', 'default', 'sepia', null])(
    'applies a stored %s exactly as the kit does',
    (stored) => {
      if (stored !== null) localStorage.setItem(STYLE_STORAGE_KEY, stored);
      expect(outcome(runScript)).toEqual(outcome(applyStoredStyleChoice));
    },
  );

  it('paints Vesper when a person picked it, and keeps Neon as the default', () => {
    localStorage.setItem(STYLE_STORAGE_KEY, 'vesper');
    expect(outcome(runScript)).toEqual({ style: 'vesper', choice: 'vesper', fallback: 'neon' });
  });

  it("keeps the app's default when storage is blocked", () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(outcome(runScript)).toEqual({ style: 'neon', choice: undefined, fallback: undefined });
  });
});

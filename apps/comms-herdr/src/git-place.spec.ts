import { describe, expect, it } from 'vitest';
import { placeOf, repoName } from './git-place.js';

describe('repoName', () => {
  it('names a repo by the folder that holds its .git', () => {
    expect(repoName('/Users/me/herdr/.git')).toBe('herdr');
  });

  it('names a bare repo by its own folder, without .git', () => {
    expect(repoName('/srv/git/herdr.git')).toBe('herdr');
  });

  it('names a hidden bare repo by the folder that holds it', () => {
    expect(repoName('/Users/me/herdr/.bare')).toBe('herdr');
  });
});

describe('placeOf', () => {
  const space = { folder: '/made', tabs: [{ id: 't1' }] };

  it('is the live folder of the first terminal in the space', () => {
    expect(
      placeOf(space, [
        { tab: 'other', cwd: '/x' },
        { tab: 't1', cwd: '/live' },
      ]),
    ).toBe('/live');
  });

  it('falls back to the folder the space was made in', () => {
    expect(placeOf(space, [{ tab: 't1', cwd: null }])).toBe('/made');
  });
});

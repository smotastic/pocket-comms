// Proves the release tarball's version rule (spec 044, requirement 1).
import assert from 'node:assert/strict';
import test from 'node:test';
import { releaseVersion } from './version.mjs';

test('a comms-v tag names the version', () => {
  assert.equal(releaseVersion({ tag: 'comms-v0.12.0', sha: 'abc1234' }), '0.12.0');
});

test('a commit without a comms-v tag is 0.0.0 with its short commit', () => {
  assert.equal(releaseVersion({ tag: undefined, sha: 'abc1234' }), '0.0.0-abc1234');
  assert.equal(releaseVersion({ tag: 'lens-v1.0.0', sha: 'abc1234' }), '0.0.0-abc1234');
  assert.equal(releaseVersion({ tag: '', sha: 'abc1234' }), '0.0.0-abc1234');
});

test('a tag that is not comms-vX.Y.Z is refused', () => {
  assert.throws(() => releaseVersion({ tag: 'comms-vnext', sha: 'abc1234' }), /comms-vX\.Y\.Z/u);
});

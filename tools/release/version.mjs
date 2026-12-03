// The release tarball's version (spec 044, requirement 1): the comms-v tag of the commit, or
// 0.0.0-<short commit> when no comms-v tag names it.

const PREFIX = 'comms-v';

/**
 * @param {{ tag: string | undefined, sha: string }} commit
 * @returns {string}
 */
export const releaseVersion = ({ tag, sha }) => {
  if (tag === undefined || !tag.startsWith(PREFIX)) return `0.0.0-${sha}`;
  const version = tag.slice(PREFIX.length);
  if (!/^\d+\.\d+\.\d+$/u.test(version)) {
    throw new Error(`The tag ${tag} is not comms-vX.Y.Z.`);
  }
  return version;
};

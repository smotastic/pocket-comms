import type { FileChange, MemoryCoreCommit } from '@pocket-comms/comms-application';

// The memory core's history (spec 052), read from `git log` with `HISTORY_FORMAT` and
// `--name-status`: each commit starts with a record separator, then its sha and committer time
// split by a unit separator, then one `<status>\t<path>` line per changed file.

export const HISTORY_FORMAT = '%x1e%H%x1f%cI';

const CHANGES: Readonly<Record<string, FileChange>> = {
  A: 'added',
  M: 'changed',
  T: 'changed',
  D: 'removed',
};

/** The commits of `git log` output, newest first as git lists them; what it cannot read is skipped. */
export const parseHistory = (output: string): ReadonlyArray<MemoryCoreCommit> => {
  const commits: Array<MemoryCoreCommit> = [];
  for (const record of output.split('\u001e')) {
    const [head = '', ...lines] = record.split('\n');
    const [sha = '', time = ''] = head.split('\u001f');
    const at = Date.parse(time);
    if (sha === '' || Number.isNaN(at)) continue;
    const files: Array<MemoryCoreCommit['files'][number]> = [];
    for (const line of lines) {
      const [status = '', path = ''] = line.split('\t');
      const change = CHANGES[status];
      if (change !== undefined && path !== '') files.push({ path, change });
    }
    commits.push({ sha, at: new Date(at).toISOString(), files });
  }
  return commits;
};

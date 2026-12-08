import type { RepositoryFinding } from '@pocket-comms/comms-application';
import {
  findForge,
  NO_LOGINS,
  parseRemote,
  sshHostName,
  type ForgeLogins,
  type HostLogin,
  type TeaLogin,
} from '@pocket-comms/comms-domain';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { runCli, type CliAnswer, type CliRunner } from './cli.js';

// Which forge a planet's origin is on (spec 067, requirements 1 to 5): the logins of `tea`, `gh`
// and `glab` on this machine, and the real host name of an ssh alias (`ssh -G`). Both are read
// once and kept until they are older than `maxAgeMs` or `refresh` asks for them again. No command
// here prints a token: `tea logins list` and `gh auth status --json hosts` leave it out.

export interface DetectionOptions {
  readonly run?: CliRunner;
  /** How long the logins are kept before they are read again. Default 5 minutes. */
  readonly maxAgeMs?: number;
}

export interface Detection {
  /** The CLIs' logins, read again once they are older than `maxAgeMs`. */
  readonly logins: Effect.Effect<ForgeLogins>;
  /** The logins as last read, without reading them; none read yet answers no logins. */
  readonly current: () => ForgeLogins;
  /** Reads the logins and the ssh hosts again at the next use. */
  readonly refresh: Effect.Effect<void>;
  /** The forge and repository of a git remote URL, or why it has none. */
  readonly find: (remoteUrl: string) => Effect.Effect<RepositoryFinding>;
}

const TeaLogins = Schema.Array(
  Schema.Struct({
    name: Schema.String,
    url: Schema.String,
    user: Schema.optional(Schema.NullOr(Schema.String)),
  }),
);
const GhStatus = Schema.Struct({
  hosts: Schema.Record(
    Schema.String,
    Schema.Array(
      Schema.Struct({
        state: Schema.optional(Schema.String),
        active: Schema.optional(Schema.Boolean),
        host: Schema.optional(Schema.String),
        login: Schema.optional(Schema.String),
      }),
    ),
  ),
});
const decodeTea = Schema.decodeUnknownOption(Schema.fromJsonString(TeaLogins));
const decodeGh = Schema.decodeUnknownOption(Schema.fromJsonString(GhStatus));

const hostOfUrl = (url: string): string | undefined => {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === '' ? undefined : host;
  } catch {
    return undefined;
  }
};

const teaLogins = (found: CliAnswer): ReadonlyArray<TeaLogin> => {
  const decoded = decodeTea(found.stdout.toString('utf-8'));
  if (decoded._tag === 'None') return [];
  return decoded.value.flatMap((login) => {
    const host = hostOfUrl(login.url);
    return host === undefined
      ? []
      : [{ name: login.name, url: login.url.replace(/\/+$/u, ''), host, user: login.user ?? '' }];
  });
};

// `gh` exits with 1 when any host has a problem, and still prints every host.
const ghHosts = (found: CliAnswer): ReadonlyArray<HostLogin> => {
  const decoded = decodeGh(found.stdout.toString('utf-8'));
  if (decoded._tag === 'None') return [];
  return Object.entries(decoded.value.hosts).flatMap(([host, accounts]) => {
    const account = accounts.find((each) => each.active === true && each.state === 'success');
    return account?.login === undefined ? [] : [{ host: host.toLowerCase(), user: account.login }];
  });
};

// `glab auth status` prints, per host, "Logged in to <host> as <user>", to stdout or stderr.
const GLAB_LOGIN = /Logged in to (\S+) as (\S+)/gu;
const glabHosts = (found: CliAnswer): ReadonlyArray<HostLogin> =>
  [...`${found.stdout.toString('utf-8')}\n${found.stderr}`.matchAll(GLAB_LOGIN)].map((match) => ({
    host: (match[1] ?? '').toLowerCase(),
    user: match[2] ?? '',
  }));

/** A remote git reaches over ssh (an scp-like or `ssh://` URL), whose host may be an alias. */
const overSsh = (remoteUrl: string) => !/^https?:\/\//iu.test(remoteUrl.trim());

export const makeDetection = ({ run = runCli, maxAgeMs = 5 * 60_000 }: DetectionOptions = {}) =>
  Effect.sync(() => {
    let latest: ForgeLogins = NO_LOGINS;
    let readAt: number | undefined;
    let sshHosts = new Map<string, string>();

    const read = Effect.gen(function* () {
      const [tea, gh, glab] = yield* Effect.all(
        [
          run('tea', ['logins', 'list', '--output', 'json']),
          run('gh', ['auth', 'status', '--json', 'hosts']),
          run('glab', ['auth', 'status']),
        ],
        { concurrency: 'unbounded' },
      );
      return {
        tea: { installed: !tea.missing, logins: teaLogins(tea) },
        gh: { installed: !gh.missing, hosts: ghHosts(gh) },
        glab: { installed: !glab.missing, hosts: glabHosts(glab) },
      } satisfies ForgeLogins;
    });

    const logins = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      if (readAt !== undefined && now - readAt < maxAgeMs) return latest;
      latest = yield* read;
      readAt = now;
      return latest;
    });

    const hostOf = (alias: string) =>
      Effect.gen(function* () {
        const known = sshHosts.get(alias);
        if (known !== undefined) return known;
        const found = yield* run('ssh', ['-G', alias], { timeoutMs: 5_000 });
        const host =
          (found.code === 0 ? sshHostName(found.stdout.toString('utf-8')) : undefined) ?? alias;
        sshHosts.set(alias, host);
        return host;
      });

    const find = (remoteUrl: string) =>
      Effect.gen(function* () {
        const remote = parseRemote(remoteUrl);
        if (remote === undefined) {
          return {
            _tag: 'NoForge',
            host: undefined,
            reason: 'not-a-repository',
            message: undefined,
          } satisfies RepositoryFinding;
        }
        const host = overSsh(remoteUrl) ? yield* hostOf(remote.host) : remote.host;
        const finding = findForge(host, yield* logins);
        if (finding._tag === 'NoForge') {
          return {
            _tag: 'NoForge',
            host: finding.host,
            reason: finding.reason,
            message: finding.message,
          } satisfies RepositoryFinding;
        }
        const server = finding.url ?? `https://${finding.host}`;
        // GitLab names a project by its whole path, nested groups and all; on Gitea the parts
        // before the owner are the path the server is served at.
        const owner = finding.forge === 'gitlab' ? remote.namespace : remote.owner;
        return {
          _tag: 'Found',
          repository: {
            forge: finding.forge,
            host: finding.host,
            owner,
            name: remote.name,
            url: `${server}/${owner}/${remote.name}`,
          },
          user: finding.user,
        } satisfies RepositoryFinding;
      });

    return {
      logins,
      current: () => latest,
      refresh: Effect.sync(() => {
        readAt = undefined;
        sshHosts = new Map();
      }),
      find,
    } satisfies Detection;
  });

import {
  firmwareBoardOf,
  MAX_FIRMWARE_BYTES,
  parseFirmwareVersion,
  releaseFirmwares,
  type FirmwareBoard,
  type ReleaseFirmware,
} from '@pocket-comms/comms-domain';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Semaphore from 'effect/Semaphore';
import type { FirmwareLatestDto } from '../dto/home-listener.dto.js';
import {
  FirmwareNotFoundError,
  TryAgainLaterError,
  type ForgeNotReachableError,
  type ForgeUnavailableError,
} from '../errors.js';
import { ForgeOutbound } from '../ports/forge.outbound.port.js';
import { RepositoriesOutbound } from '../ports/repositories.outbound.port.js';
import { makePlanetRegistry } from './planet-registry.js';

// Release firmware for pocket buddies (spec 071, ADR 0032): the newest release of the board's
// planet that has its firmware asset, read from the planet's Gitea, and the bytes of one
// version. The bytes of a version are downloaded once and kept in memory, so the size and
// SHA-256 that `latest` names are those of the bytes a download answers.

/** The most versions kept in memory; the one kept first is dropped. */
export const MAX_KEPT_FIRMWARES = 4;

interface Kept {
  readonly bytes: Uint8Array;
  readonly sha256: string;
}

const sha256Of = (bytes: Uint8Array) =>
  Effect.promise(async () => {
    // A copy with a buffer of its own, which Web Crypto takes whatever the bytes came in.
    const digest = await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(
      '',
    );
  });

export const makeReleaseFirmware = Effect.gen(function* () {
  const forge = yield* ForgeOutbound;
  const repositories = yield* RepositoriesOutbound;
  const { find } = yield* makePlanetRegistry;
  const kept = new Map<string, Kept>();
  // One download at a time, so requests for one version at the same time download it once.
  const lock = yield* Semaphore.make(1);

  const keyOf = (board: string, version: string) => `${board}/${version}`;

  const notFound = (board: string, version?: string) =>
    Effect.fail(new FirmwareNotFoundError({ board, version }));

  /** The forge repository of the board's planet; none when the planet has no forge. */
  const repositoryOf = (board: FirmwareBoard) =>
    Effect.gen(function* () {
      const planet = yield* find(board.planet);
      const origin = yield* repositories.originUrl(planet);
      if (Option.isNone(origin)) return Option.none();
      const finding = yield* forge.repositoryOf(origin.value);
      return finding._tag === 'Found' ? Option.some(finding.repository) : Option.none();
    }).pipe(Effect.catchTag('PlanetNotFoundError', () => Effect.succeed(Option.none())));

  /** The release firmwares of a board that count, newest first; none when it has no forge. */
  const listed = (name: string, board: FirmwareBoard) =>
    Effect.gen(function* () {
      const repository = yield* repositoryOf(board);
      if (Option.isNone(repository)) return yield* notFound(name);
      const { served, tooLarge } = releaseFirmwares(board, yield* forge.releases(repository.value));
      if (tooLarge.length > 0) {
        yield* Effect.logWarning('A release firmware is over the OTA slot and is not served.').pipe(
          Effect.annotateLogs({
            board: name,
            versions: tooLarge.map((each) => each.version).join(', '),
            maxBytes: MAX_FIRMWARE_BYTES,
          }),
        );
      }
      return { repository: repository.value, served };
    });

  /** The kept bytes of one release firmware, downloaded when not kept; none without its asset. */
  const load = (
    name: string,
    repository: Parameters<typeof forge.releaseAsset>[0],
    firmware: ReleaseFirmware,
  ) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const key = keyOf(name, firmware.version);
        const have = kept.get(key);
        if (have !== undefined) return Option.some(have);
        const bytes = yield* forge.releaseAsset(
          repository,
          firmware.tag,
          firmware.asset,
          MAX_FIRMWARE_BYTES,
        );
        if (Option.isNone(bytes)) {
          yield* Effect.logWarning(
            'A release firmware is not served: its asset is gone or over the OTA slot.',
          ).pipe(Effect.annotateLogs({ board: name, version: firmware.version }));
          return Option.none<Kept>();
        }
        // A download that was cut off, or an asset that changed since the list was read.
        if (bytes.value.length !== firmware.size) {
          yield* Effect.logWarning(
            'A release firmware is not as long as its forge listed; it is not kept.',
          ).pipe(
            Effect.annotateLogs({
              board: name,
              version: firmware.version,
              listed: firmware.size,
              bytes: bytes.value.length,
            }),
          );
          return yield* new TryAgainLaterError({
            reason: 'The release firmware was not downloaded whole.',
          });
        }
        const fresh: Kept = { bytes: bytes.value, sha256: yield* sha256Of(bytes.value) };
        kept.set(key, fresh);
        for (const oldest of kept.keys()) {
          if (kept.size <= MAX_KEPT_FIRMWARES) break;
          kept.delete(oldest);
        }
        yield* Effect.logInfo('A release firmware was downloaded.').pipe(
          Effect.annotateLogs({
            board: name,
            version: firmware.version,
            bytes: fresh.bytes.length,
          }),
        );
        return Option.some(fresh);
      }),
    );

  /** The forge does not answer: the reason goes to the log, and the pocket buddy asks later. */
  const askLater = (reason: string) =>
    Effect.logWarning('The forge did not answer for a release firmware.').pipe(
      Effect.annotateLogs({ reason }),
      Effect.andThen(Effect.fail(new TryAgainLaterError({ reason }))),
    );
  const later = {
    ForgeUnavailableError: ({ reason }: ForgeUnavailableError) => askLater(reason),
    ForgeNotReachableError: ({ reason }: ForgeNotReachableError) =>
      askLater(reason ?? "The forge's CLI cannot be used."),
  };

  /** The newest release firmware of a board: its version, size and SHA-256. */
  const latest = (name: string) =>
    Effect.gen(function* () {
      const board = firmwareBoardOf(name);
      if (board === undefined) return yield* notFound(name);
      const { repository, served } = yield* listed(name, board);
      for (const firmware of served) {
        const found = yield* load(name, repository, firmware);
        if (Option.isSome(found)) {
          return {
            version: firmware.version,
            size: found.value.bytes.length,
            sha256: found.value.sha256,
          } satisfies FirmwareLatestDto;
        }
      }
      return yield* notFound(name);
    }).pipe(Effect.catchTags(later), Effect.withSpan('ReleaseFirmware.latest'));

  /** The bytes of one version's release firmware; a kept version needs no forge. */
  const bytes = (name: string, version: string) =>
    Effect.gen(function* () {
      const board = firmwareBoardOf(name);
      if (board === undefined || parseFirmwareVersion(version) === undefined) {
        return yield* notFound(name, version);
      }
      const have = kept.get(keyOf(name, version));
      if (have !== undefined) return have.bytes;
      const { repository, served } = yield* listed(name, board);
      const firmware = served.find((each) => each.version === version);
      if (firmware === undefined) return yield* notFound(name, version);
      const found = yield* load(name, repository, firmware);
      if (Option.isNone(found)) return yield* notFound(name, version);
      return found.value.bytes;
    }).pipe(Effect.catchTags(later), Effect.withSpan('ReleaseFirmware.bytes'));

  return { latest, bytes };
});

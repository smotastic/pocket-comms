// The rules of release firmware (spec 071, ADR 0032): which planet's releases hold the firmware
// of a pocket buddy's board, which of them count, and which is the newest.

/** Where the release firmware of one board comes from. */
export interface FirmwareBoard {
  /** The registered planet whose releases hold the firmware. */
  readonly planet: string;
  /** A release counts when its tag is this prefix and `X.Y.Z`. */
  readonly tagPrefix: string;
  /** The release firmware is the asset named this prefix, `X.Y.Z` and `.bin`. */
  readonly assetPrefix: string;
}

const BOARDS: ReadonlyMap<string, FirmwareBoard> = new Map([
  [
    'm5-stopwatch',
    { planet: 'pocket-buddy-m5', tagPrefix: 'buddy-m5-v', assetPrefix: 'pocket-buddy-m5-' },
  ],
]);

/** The board a pocket buddy names, such as `m5-stopwatch`; none for an unknown name. */
export const firmwareBoardOf = (name: string): FirmwareBoard | undefined => BOARDS.get(name);

/** The OTA slot of a pocket buddy: a larger release firmware is never served. */
export const MAX_FIRMWARE_BYTES = 3 * 1024 * 1024;

/** A release as its forge lists it, with the names and sizes of its assets. */
export interface ForgeRelease {
  readonly tag: string;
  readonly draft: boolean;
  readonly prerelease: boolean;
  readonly assets: ReadonlyArray<{ readonly name: string; readonly size: number }>;
}

export type FirmwareVersion = readonly [major: number, minor: number, patch: number];

// Each part is a number without a leading zero and short enough to count exactly.
const PART = '(0|[1-9]\\d{0,8})';
const VERSION = new RegExp(`^${PART}\\.${PART}\\.${PART}$`, 'u');

/** The three numbers of a version `X.Y.Z`; none for any other text. */
export const parseFirmwareVersion = (raw: string): FirmwareVersion | undefined => {
  const match = VERSION.exec(raw);
  return match === null ? undefined : [Number(match[1]), Number(match[2]), Number(match[3])];
};

/** One release firmware: its version, and the release tag and asset that hold it. */
export interface ReleaseFirmware {
  readonly version: string;
  readonly tag: string;
  readonly asset: string;
  /** The asset's size in bytes, as the forge lists it. */
  readonly size: number;
}

const newestFirst = (a: FirmwareVersion, b: FirmwareVersion) =>
  b[0] - a[0] || b[1] - a[1] || b[2] - a[2];

/**
 * The release firmwares of a board among a planet's releases, newest first: each release that is
 * no draft and no pre-release, whose tag has the board's shape and which has the asset of its
 * version. One over the OTA slot is `tooLarge` and never served. A version counts once.
 */
export const releaseFirmwares = (
  board: FirmwareBoard,
  releases: ReadonlyArray<ForgeRelease>,
): {
  readonly served: ReadonlyArray<ReleaseFirmware>;
  readonly tooLarge: ReadonlyArray<ReleaseFirmware>;
} => {
  const found = new Map<string, { readonly numbers: FirmwareVersion; firmware: ReleaseFirmware }>();
  for (const release of releases) {
    if (release.draft || release.prerelease || !release.tag.startsWith(board.tagPrefix)) continue;
    const version = release.tag.slice(board.tagPrefix.length);
    const numbers = parseFirmwareVersion(version);
    if (numbers === undefined || found.has(version)) continue;
    const name = `${board.assetPrefix}${version}.bin`;
    const asset = release.assets.find((each) => each.name === name);
    if (asset === undefined) continue;
    found.set(version, {
      numbers,
      firmware: { version, tag: release.tag, asset: name, size: asset.size },
    });
  }
  const ordered = [...found.values()]
    .sort((a, b) => newestFirst(a.numbers, b.numbers))
    .map((each) => each.firmware);
  return {
    served: ordered.filter((each) => each.size <= MAX_FIRMWARE_BYTES),
    tooLarge: ordered.filter((each) => each.size > MAX_FIRMWARE_BYTES),
  };
};

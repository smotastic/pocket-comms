// The server address the Herdr mod's layout gives it (ADR 0027), for `pocket-comms herdr` and
// `pnpm herdr:pack`: the given address, else this machine's tailnet name, else for this machine
// itself the local address with the local access token (ADR 0029).

export interface HerdrServer {
  readonly server: string;
  /** The local access token, for the local address only. */
  readonly token?: string;
}

export interface HerdrServerFacts {
  /** `--server` or `COMMS_URL`. */
  readonly server: string | undefined;
  /** This machine's tailnet name, from `tailscale status`. */
  readonly tailnetName: string | undefined;
  /** A Tailscale login is set, so the server takes requests through Tailscale. */
  readonly tailscaleLogin: boolean;
  readonly port: number;
  readonly token: string | undefined;
  /** The mod is for this machine itself (`--to`). */
  readonly local: boolean;
}

/** The address for the layout, or undefined when none applies. */
export const herdrServer = (facts: HerdrServerFacts): HerdrServer | undefined => {
  const given = facts.server?.trim();
  if (given !== undefined && given !== '') return { server: given.replace(/\/+$/u, '') };
  const name = facts.tailnetName?.trim().replace(/\.$/u, '');
  if (facts.tailscaleLogin && name !== undefined && name !== '')
    return { server: `https://${name}` };
  if (facts.local && facts.token !== undefined) {
    return { server: `http://127.0.0.1:${facts.port}`, token: facts.token };
  }
  return undefined;
};

/** The layout with the address (and the token) as props of every block that shows the mod. */
export const withServer = (layout: unknown, { server, token }: HerdrServer): unknown => {
  const visit = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(visit);
    if (node === null || typeof node !== 'object') return node;
    const copy: Record<string, unknown> = Object.fromEntries(
      Object.entries(node).map(([key, value]) => [key, visit(value)]),
    );
    if (copy['mod'] === 'pocket-comms') {
      const props =
        typeof copy['props'] === 'object' && copy['props'] !== null ? copy['props'] : {};
      copy['props'] = { ...props, server, ...(token === undefined ? {} : { token }) };
    }
    return copy;
  };
  return visit(layout);
};

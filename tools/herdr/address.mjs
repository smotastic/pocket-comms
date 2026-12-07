// The server address the Herdr layout gives the mod (spec 057, requirement 22).

/** `COMMS_URL` when it is set, else `https://` and this host's tailnet name; none without both. */
export const serverAddress = ({ commsUrl, tailnetName }) => {
  const given = commsUrl?.trim();
  if (given) return given.replace(/\/+$/u, '');
  const name = tailnetName?.trim().replace(/\.$/u, '');
  return name ? `https://${name}` : undefined;
};

/**
 * The layout with the address as the `server` prop of every block that shows the mod, and the
 * local access token as its `token` prop when one is given (a server without Tailscale).
 */
export const withServer = (layout, server, token) => {
  const visit = (node) => {
    if (Array.isArray(node)) return node.map(visit);
    if (node === null || typeof node !== 'object') return node;
    const copy = Object.fromEntries(
      Object.entries(node).map(([key, value]) => [key, visit(value)]),
    );
    if (copy.mod === 'pocket-comms') {
      copy.props = { ...copy.props, server, ...(token ? { token } : {}) };
    }
    return copy;
  };
  return visit(layout);
};

import { fileURLToPath } from 'node:url';
import { herdr, install, open, status, uninstall, upgrade } from './cli/commands.js';
import { nodeSystem } from './cli/node-system.js';
import { parseArguments, USAGE } from './cli/service.js';

// The `pocket-comms` command of the release tarball (ADR 0025); `bin/pocket-comms` runs it. It
// installs, upgrades, shows and removes the server's service, and prints login links.

/** The release this command belongs to: the folder above `dist`. */
const release = fileURLToPath(new URL('..', import.meta.url)).replace(/\/+$/u, '');

const run = async (args: ReadonlyArray<string>): Promise<number> => {
  const command = parseArguments(args);
  if (command._tag === 'Help') {
    console.log(USAGE);
    return 0;
  }
  if (command._tag === 'Wrong') {
    console.error(`${command.reason}\n\n${USAGE}`);
    return 2;
  }
  if (process.platform !== 'darwin' && process.platform !== 'linux') {
    console.error(`pocket-comms runs on macOS and Linux, not on ${process.platform}.`);
    return 1;
  }
  const system = nodeSystem(process.platform);
  switch (command._tag) {
    case 'Install':
      return install(system, release, {
        port: command.port,
        login: command.login,
        agentHooks: command.agentHooks,
      });
    case 'Open':
      return open(system);
    case 'Herdr':
      return herdr(system, release, { to: command.to, server: command.server });
    case 'Upgrade':
      return upgrade(system, command.tarball, { agentHooks: command.agentHooks });
    case 'Status':
      return status(system);
    case 'Uninstall':
      return uninstall(system);
  }
};

process.exitCode = await run(process.argv.slice(2));

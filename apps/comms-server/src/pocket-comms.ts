import { fileURLToPath } from 'node:url';
import { install, status } from './cli/commands.js';
import { nodeSystem } from './cli/node-system.js';
import { parseArguments, USAGE } from './cli/service.js';

// The `pocket-comms` command of the release tarball (spec 044, ADR 0025); `bin/pocket-comms`
// runs it. It installs, upgrades, shows and removes the server's service.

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
      return install(system, release);
    case 'Status':
      return status(system);
    default:
      console.error(`${command._tag} is not available yet.`);
      return 1;
  }
};

process.exitCode = await run(process.argv.slice(2));

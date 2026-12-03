import { parseArguments, USAGE } from './cli/service.js';

// The `pocket-comms` command of the release tarball (spec 044, ADR 0025); `bin/pocket-comms`
// runs it. It installs, upgrades, shows and removes the server's service.
const run = (args: ReadonlyArray<string>): number => {
  const command = parseArguments(args);
  switch (command._tag) {
    case 'Help':
      console.log(USAGE);
      return 0;
    case 'Wrong':
      console.error(`${command.reason}\n\n${USAGE}`);
      return 2;
    default:
      console.error(`${command._tag} is not available yet.`);
      return 1;
  }
};

process.exitCode = run(process.argv.slice(2));

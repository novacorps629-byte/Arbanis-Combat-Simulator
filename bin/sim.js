#!/usr/bin/env node
// The command line. Each command arrives with the piece of the Build Plan that needs it.

import { readFileSync } from 'node:fs';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const command = process.argv[2];

if (command === undefined || command === 'help' || command === '--help') {
  console.log(`Arbanis Combat Simulator ${version}. It can't run fights yet.

node bin/sim.js --version    print the version
node bin/sim.js --help       print this help`);
} else if (command === '--version') {
  console.log(version);
} else {
  console.error(`There is no "${command}" command yet. Run "node bin/sim.js --help" to see what works.`);
  process.exitCode = 1;
}

#!/usr/bin/env node
// The command line. Each command arrives with the piece of the Build Plan that needs it.

import { readFileSync } from 'node:fs';
import { check, describe } from '../src/run/check.js';
import { coverage, describeCoverage } from '../src/run/coverage.js';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const command = process.argv[2];

if (command === undefined || command === 'help' || command === '--help') {
  console.log(`Arbanis Combat Simulator ${version}. It can't run fights yet.

node bin/sim.js check        check every content file (add --json for the same as data)
node bin/sim.js coverage     list which class features and spells work so far (--json too)
node bin/sim.js --version    print the version
node bin/sim.js --help       print this help`);
} else if (command === '--version') {
  console.log(version);
} else if (command === 'check') {
  const options = process.argv.slice(3);
  // A folder other than this one can be named, laid out the same way.
  const folder = options.find((option) => !option.startsWith('--'));
  try {
    const result = await check(folder);
    console.log(options.includes('--json') ? JSON.stringify(result, null, 2) : describe(result));
    if (!result.ok) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
} else if (command === 'coverage') {
  try {
    const result = await coverage();
    console.log(process.argv.includes('--json') ? JSON.stringify(result, null, 2) : describeCoverage(result));
    if (!result.ok) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
} else {
  console.error(`There is no "${command}" command yet. Run "node bin/sim.js --help" to see what works.`);
  process.exitCode = 1;
}

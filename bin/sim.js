#!/usr/bin/env node
// The command line. Each command arrives with the piece of the Build Plan that needs it.

import { readFileSync } from 'node:fs';
import { check, describe } from '../src/run/check.js';
import { coverage, describeCoverage } from '../src/run/coverage.js';
import { isCommand, runCommand } from '../src/run/commands.js';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const command = process.argv[2];

if (command === undefined || command === 'help' || command === '--help') {
  console.log(`Arbanis Combat Simulator ${version}. It runs fights and answers questions about them.

node bin/sim.js list setups            also creatures, spells, profiles, maps and results
node bin/sim.js run the-crowd          play a saved fight 100 times
                                       (--fights 1000 --seed 7 --set halvard.profile=eager-raiders)
node bin/sim.js fight "four level 5 characters against two trolls"
                                       set up a new fight in one line, save it and play it
                                       (--map stone-yard --name "Troll bridge" --fights 1000)
node bin/sim.js change <saved fight> --set wizard.level=6
                                       change a fight that was set up so, and play it again
                                       (--add enemies:troll --without rogue --map stone-yard)
node bin/sim.js day the-long-day       play a saved day, with its rests
node bin/sim.js replay latest --fight 12
                                       print the log of one fight
node bin/sim.js ask latest             what can be asked about a result
node bin/sim.js ask latest --count second-wind --where changed-result
node bin/sim.js compare <result> <result>
node bin/sim.js check                  check every content file
node bin/sim.js coverage               list which class features and spells work so far
node bin/sim.js --version              print the version
node bin/sim.js --help                 print this help

Every command first says one sentence that can be read aloud. Add --json for the same as data.`);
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
} else if (isCommand(command)) {
  // How far a long run is, on a line of its own that doesn't end up in the output.
  const onProgress = process.stderr.isTTY ? (done, all) => process.stderr.write(done < all ? `\r${done} of ${all}` : '\r\x1b[K') : undefined;
  try {
    const { sentence, lines, data, json } = await runCommand(command, process.argv.slice(3), { onProgress });
    console.log(json ? JSON.stringify({ sentence, ...data }, null, 2) : [sentence, ...(lines.length ? ['', ...lines] : [])].join('\n'));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
} else {
  console.error(`There is no "${command}" command yet. Run "node bin/sim.js --help" to see what works.`);
  process.exitCode = 1;
}

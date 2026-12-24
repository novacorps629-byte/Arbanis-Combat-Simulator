#!/usr/bin/env node
// The command line. Each command arrives with the piece of the Build Plan that needs it.

import { readFileSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { check, describe } from '../src/run/check.js';
import { fromUvtt, fromPicture } from '../src/run/import-map.js';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const command = process.argv[2];

if (command === undefined || command === 'help' || command === '--help') {
  console.log(`Arbanis Combat Simulator ${version}. It can't run fights yet.

node bin/sim.js check        check every content file (add --json for the same as data)
node bin/sim.js import-map <file> --name old-barn   bring in a virtual tabletop map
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
} else if (command === 'import-map') {
  const args = process.argv.slice(3);
  const file = args.find((a) => !a.startsWith('--'));
  const nameFlag = args.indexOf('--name');
  const name = nameFlag >= 0 ? args[nameFlag + 1] : basename(file, extname(file)).toLowerCase().replace(/[^a-z0-9]+/g, '-');
  if (!file || !name) {
    console.error('Usage: sim import-map <file> --name old-barn');
    process.exitCode = 1;
  } else {
    try {
      const raw = readFileSync(file, 'utf8');
      const ext = extname(file).toLowerCase();
      let result;
      let imageName = `${name}.png`;
      if (['.uvtt', '.dd2vtt', '.df2vtt'].includes(ext)) {
        const uvtt = JSON.parse(raw);
        result = fromUvtt(uvtt, name, imageName);
        if (uvtt.image) {
          const buf = Buffer.from(uvtt.image, 'base64');
          writeFileSync(join('content/maps', imageName), buf);
        }
      } else if (['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) {
        // Plain picture: size or pps must be given with --size or --pixels-per-square
        const sizeFlag = args.indexOf('--size');
        const ppsFlag = args.indexOf('--pixels-per-square');
        const size = sizeFlag >= 0 ? args[sizeFlag + 1].split('x').map(Number) : undefined;
        const pps = ppsFlag >= 0 ? Number(args[ppsFlag + 1]) : undefined;
        result = fromPicture({ name, file: basename(file), size, pixelsPerSquare: pps });
        imageName = basename(file);
      } else {
        throw new Error(`Cannot import a ${ext} file. Use .uvtt, .dd2vtt, .df2vtt or a picture.`);
      }
      const out = join('content/maps', `${name}.json`);
      writeFileSync(out, JSON.stringify(result.map, null, 2) + '\n');
      console.log(`Imported map "${name}" to ${out}.`);
      for (const note of result.notes) console.log(note);
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
} else {
  console.error(`There is no "${command}" command yet. Run "node bin/sim.js --help" to see what works.`);
  process.exitCode = 1;
}

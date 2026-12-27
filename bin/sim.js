#!/usr/bin/env node
// The command line. Each command arrives with the piece of the Build Plan that needs it.

import { readFileSync, writeFileSync, existsSync, copyFileSync } from 'node:fs';
import { basename, extname, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, describe } from '../src/run/check.js';
import { coverage, describeCoverage } from '../src/run/coverage.js';
import { isCommand, runCommand } from '../src/run/commands.js';
import { fromMarked, fromUvtt, fromPicture } from '../src/run/import-map.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '..');
const MAPS_DIR = join(REPO_ROOT, 'content/maps');

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const command = process.argv[2];

/** Read width and height from a PNG, JPEG or WebP buffer. No packages. */
function imageSize(buf) {
  if (buf.length < 24) throw new Error('Picture file is too small to read.');
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i < buf.length - 8) {
      if (buf[i] !== 0xff) break;
      const marker = buf[i + 1];
      const len = buf.readUInt16BE(i + 2);
      if (marker === 0xc0 || marker === 0xc2) {
        return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      }
      i += 2 + len;
    }
  }
  // WebP (RIFF)
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    if (buf.toString('ascii', 12, 16) === 'VP8 ') {
      return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    }
    if (buf.toString('ascii', 12, 16) === 'VP8L') {
      const b = buf.readUInt32LE(21);
      return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
    }
    if (buf.toString('ascii', 12, 16) === 'VP8X') {
      return {
        width: (buf[24] | (buf[25] << 8) | (buf[26] << 16)) + 1,
        height: (buf[27] | (buf[28] << 8) | (buf[29] << 16)) + 1,
      };
    }
  }
  throw new Error('Could not read the size of this picture. Use PNG, JPEG or WebP.');
}

if (command === undefined || command === 'help' || command === '--help') {
  console.log(`Arbanis Combat Simulator ${version}. It runs fights and answers questions about them.

node bin/sim.js list setups            also creatures, spells, profiles, maps and results
node bin/sim.js run the-crowd          play a saved fight 100 times
                                       (--fights 1000 --seed 7 --set halvard.profile=eager-raiders
                                       --tactics full to look ahead in a large run too)
node bin/sim.js fight "four level 5 characters against two trolls"
                                       set up a new fight in one line, save it and play it
                                       (--map stone-yard --name "Troll bridge" --fights 1000)
node bin/sim.js change <saved fight> --set wizard.level=6
                                       change a fight that was set up so, and play it again
                                       (--add enemies:troll --without rogue --map stone-yard)
node bin/sim.js day the-long-day       play a saved day, with its rests
node bin/sim.js replay latest --fight 12
                                       print the log of one fight
node bin/sim.js page latest --out replay.html
                                       make a page that shows fights on the map, step by step:
                                       a typical one, a close one, a loss and one where Ailsa
                                       mattered most (or --fight 12)
node bin/sim.js marks marks.txt        save the turns marked on that page as tests
node bin/sim.js ask latest             what can be asked about a result
node bin/sim.js ask latest --count second-wind --where changed-result
node bin/sim.js compare <result> <result>
node bin/sim.js check                  check every content file
node bin/sim.js coverage               list which class features and spells work so far
node bin/sim.js import-map <file> --name old-barn
                                       bring in a virtual tabletop map, or a picture
                                       (--size 30x20 or --pixels-per-square 102.4),
                                       or one saved by the marking page, web/mark.html
                                       (--replace to put it over an older one)
node bin/sim.js import-monster <file>  read a pasted monster stat block and check it
                                       (--save to save it, --name "New Name" to rename it,
                                       --replace to write over one that you saved before)
node bin/sim.js dm status --game <folder>
                                       run a game's fights for a dungeon master, move by move
                                       (DUNGEON-MASTER.md has all of it)
node bin/sim.js --version              print the version
node bin/sim.js --help                 print this help

Every command first says one sentence that can be read aloud. Add --json for the same as data (not for import-map).`);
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
} else if (command === 'import-map') {
  const args = process.argv.slice(3);
  const file = args.find((a) => !a.startsWith('--'));
  const nameFlag = args.indexOf('--name');
  const isMarked = file && extname(file).toLowerCase() === '.json';
  const isReplacing = isMarked && args.includes('--replace');
  let name = nameFlag >= 0 ? args[nameFlag + 1] : (file ? basename(file, extname(file)).toLowerCase().replace(/[^a-z0-9]+/g, '-') : '');
  if (!file || !name) {
    console.error('Usage: sim import-map <file> --name old-barn');
    console.error('Give a file name and a map name.');
    process.exitCode = 1;
  } else {
    try {
      if (!existsSync(file)) throw new Error(`Cannot find the file "${file}".`);
      const ext = extname(file).toLowerCase();
      let marked;
      if (isMarked) {
        // The map says its own name: a browser can have saved it as "old-barn (1).json".
        let saved;
        try { saved = JSON.parse(readFileSync(file, 'utf8')); } catch { throw new Error('The file is not valid JSON.'); }
        marked = fromMarked(saved, nameFlag >= 0 ? name : undefined);
        name = marked.map.id;
      }
      const outJson = join(MAPS_DIR, `${name}.json`);
      if (existsSync(outJson) && !isReplacing) {
        throw new Error(`A map named "${name}" already exists at ${outJson}. Choose a different name${isMarked ? ', or add --replace to put this one in its place' : ''}.`);
      }

      let result;
      let imageName;
      let imageBuf = null;

      if (marked) {
        result = marked;
        if (marked.image) {
          const imagePath = join(MAPS_DIR, marked.map.picture.file);
          if (existsSync(imagePath) && !isReplacing) throw new Error(`A picture named "${marked.map.picture.file}" already exists. Choose a different map name.`);
          writeFileSync(imagePath, marked.image);
        }
      } else if (['.uvtt', '.dd2vtt', '.df2vtt'].includes(ext)) {
        const raw = readFileSync(file, 'utf8');
        let uvtt;
        try { uvtt = JSON.parse(raw); } catch { throw new Error('The file is not valid JSON.'); }
        // Keep original image type if possible; default to .png
        imageName = `${name}.png`;
        if (uvtt.image) {
          imageBuf = Buffer.from(uvtt.image, 'base64');
          // Detect type from magic bytes and use matching extension
          if (imageBuf[0] === 0xff && imageBuf[1] === 0xd8) imageName = `${name}.jpg`;
          else if (imageBuf.toString('ascii', 0, 4) === 'RIFF') imageName = `${name}.webp`;
        }
        const imagePath = join(MAPS_DIR, imageName);
        if (imageBuf && existsSync(imagePath)) {
          throw new Error(`A picture named "${imageName}" already exists. Choose a different map name.`);
        }
        result = fromUvtt(uvtt, name, imageName);
        if (imageBuf) writeFileSync(imagePath, imageBuf);
      } else if (['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) {
        const sizeFlag = args.indexOf('--size');
        const ppsFlag = args.indexOf('--pixels-per-square');
        const size = sizeFlag >= 0 ? args[sizeFlag + 1].split('x').map(Number) : undefined;
        const pps = ppsFlag >= 0 ? Number(args[ppsFlag + 1]) : undefined;
        const buf = readFileSync(file);
        let width, height;
        if (!size && pps != null) {
          ({ width, height } = imageSize(buf));
        }
        imageName = basename(file);
        const imagePath = join(MAPS_DIR, imageName);
        if (existsSync(imagePath)) {
          throw new Error(`A picture named "${imageName}" already exists in content/maps. Rename the picture or choose a different name.`);
        }
        result = fromPicture({ name, file: imageName, size, pixelsPerSquare: pps, width, height });
        copyFileSync(file, imagePath);
      } else {
        throw new Error(`Cannot import a ${ext} file. Use .uvtt, .dd2vtt, .df2vtt, a picture (.png, .jpg, .webp) or a .json from the marking page.`);
      }

      writeFileSync(outJson, JSON.stringify(result.map, null, 2) + '\n');
      console.log(`Imported map "${name}" to ${outJson}.`);
      for (const note of result.notes) console.log(note);
    } catch (error) {
      console.error(error.message || String(error));
      process.exitCode = 1;
    }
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

// Makes the Windows folder: the simulator with everything it needs in it, Node.js too, so that it
// runs on a PC where nothing is installed and without the internet. Making it needs the internet
// once, to download Node.js. It is made as a zip file, on any computer:
//
//   npm run windows:pack

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zip } from '../mcp/zip.js';

const HOME = fileURLToPath(new URL('../', import.meta.url));
const FOLDER = 'Arbanis Combat Simulator';
export const START = 'Start Arbanis.cmd';

/** The Node.js that goes in the folder. For another version, take the sums from its SHASUMS256.txt and its LICENSE file. */
const NODE = 'v22.24.0';
const DOWNLOADS = {
  'node.exe': { from: `https://nodejs.org/dist/${NODE}/win-x64/node.exe`, sum: 'f691be7921d1e32d13307f3ed4ef16958d2ea36b69586c5a51043cbd220ca825' },
  'node-license.txt': { from: `https://raw.githubusercontent.com/nodejs/node/${NODE}/LICENSE`, sum: 'c738ae413cf561f174e34f6961f8ca458aae2369a73640dda6234c629b98bcc4' },
};

const lines = (...all) => Buffer.from(all.map((line) => `${line}\r\n`).join('')); // Windows wants both.

const START_FILE = lines(
  '@echo off',
  'title Arbanis Combat Simulator',
  'if not exist "%~dp0app\\node.exe" goto missing',
  '"%~dp0app\\node.exe" "%~dp0app\\bin\\start.js" --results "%~dp0results"',
  'if errorlevel 1 pause',
  'exit /b',
  ':missing',
  'echo The rest of the simulator isn\'t beside this file.',
  'echo If you opened it inside the zip file: right-click the zip file, choose Extract All, and start it from the new folder.',
  'pause',
);

const readMe = (version) => lines(
  `Arbanis Combat Simulator ${version}`,
  '',
  `1. Double-click "${START}". A black window and a page in your browser open.`,
  '2. Choose a saved fight and press "Run the fight". The replay appears under the result.',
  '3. "Make a new fight" opens a screen where you choose who fights, where and how. "Change this fight" opens a saved one there. "Make or change a character" builds and saves characters for any fight.',
  '4. "Paste a stat block" turns the text of a creature into one that you can add to any fight, and says which of its abilities won\'t work.',
  '5. "Mark a map" turns a picture of a map into one that you can fight on: draw its walls, doors and water, and save it.',
  '6. Close the black window when you are done.',
  '',
  'It needs no internet and nothing installed. Windows may ask once whether to run it, because it has no paid signature.',
  '',
  'Your results are in the "results" folder. For a newer version, extract the new zip file and move your "results" folder into it.',
  'Copy the fights, strategies, characters, maps and creatures you made yourself too, or they stay behind. They are in app\\setups, app\\profiles, app\\content\\arbanis\\characters, app\\content\\maps and app\\content\\arbanis\\monsters.',
);

/**
 * Every file of the simulator that goes in the folder, by name, without Node.js itself.
 * @returns {Map<string, Buffer>}
 */
export function folderFiles() {
  const files = new Map();
  const one = (name) => files.set(`app/${name}`, readFileSync(join(HOME, name)));
  const take = (name, isWanted = () => true) => {
    if (!existsSync(join(HOME, name))) throw new Error(`${name} is missing. Run "npm run engine:install" and "npm run engine:build" first.`);
    for (const entry of readdirSync(join(HOME, name), { withFileTypes: true })) {
      const path = `${name}/${entry.name}`;
      if (entry.isDirectory()) take(path, isWanted);
      else if (entry.name !== '.gitkeep' && isWanted(path)) one(path);
    }
  };
  ['package.json', 'README.md', 'bin/sim.js', 'bin/start.js'].forEach(one);
  ['src', 'web', 'content', 'setups', 'profiles'].forEach((name) => take(name));
  take('engine/dist', (path) => /^engine\/dist\/[^/]+\.js$/.test(path));
  ['engine/dist/srd-5.2.1.json', 'engine/package.json', 'engine/LICENSE', 'engine/DATA-SOURCES.md'].forEach(one);
  // Of a package, only what runs and its license: no types, no source maps.
  const { dependencies } = JSON.parse(readFileSync(join(HOME, 'engine/package.json'), 'utf8'));
  for (const name of Object.keys(dependencies)) take(`engine/node_modules/${name}`, (path) => /\.m?js$|\.json$|\/LICEN[CS]E[^/]*$/i.test(path));
  const { version } = JSON.parse(files.get('app/package.json'));
  files.set(START, START_FILE);
  files.set('Read me.txt', readMe(version));
  return files;
}

async function download({ from, sum }) {
  const response = await fetch(from);
  if (!response.ok) throw new Error(`${from} answered ${response.status}.`);
  const data = Buffer.from(await response.arrayBuffer());
  const found = createHash('sha256').update(data).digest('hex');
  if (found !== sum) throw new Error(`${from} isn't the file it should be: its SHA-256 is ${found}, not ${sum}.`);
  return data;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const files = folderFiles();
    for (const [name, what] of Object.entries(DOWNLOADS)) files.set(`app/${name}`, await download(what));
    const { version } = JSON.parse(files.get('app/package.json'));
    const to = join(HOME, 'windows', `arbanis-combat-simulator-${version}-windows.zip`);
    mkdirSync(join(HOME, 'windows'), { recursive: true });
    const packed = zip(new Map([...files].map(([name, data]) => [`${FOLDER}/${name}`, data])));
    writeFileSync(to, packed);
    console.log(`The Windows folder is ready: ${to} (${files.size} files, ${(packed.length / 1e6).toFixed(0)} MB).`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

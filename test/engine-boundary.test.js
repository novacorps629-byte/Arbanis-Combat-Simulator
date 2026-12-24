// The engine must run the same in a browser and give the same fight for the same
// seed, so its folders may not read files, print, use the clock, or roll unseeded dice.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const FOLDERS = ['core', 'rules', 'handlers', 'ai', 'log'];
const FORBIDDEN = {
  'imports from outside the engine': /(?:\bfrom|\bimport)\s*\(?\s*['"`](?!\.{1,2}\/)|(?:\bfrom|\bimport)\s*\(?\s*['"`][^'"`]*\/(?:run|bin|web|mcp)\//,
  'prints': /\bconsole\b/,
  'uses the clock': /\bDate\b|\bperformance\b|\bsetTimeout\b|\bsetInterval\b/,
  'uses Node features': /\bprocess\b|\brequire\s*\(/,
  'uses the network': /\bfetch\s*\(/,
  'uses unseeded random numbers': /\bMath\s*\.\s*random\b|\bcrypto\b/,
};

const withoutComments = (code) => code.replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*/g, '');
const problemsIn = (code) =>
  Object.keys(FORBIDDEN).filter((problem) => FORBIDDEN[problem].test(withoutComments(code)));

for (const folder of FOLDERS) {
  test(`src/${folder} keeps to the engine rules`, () => {
    const url = new URL(`../src/${folder}/`, import.meta.url);
    for (const name of readdirSync(url, { recursive: true })) {
      if (!name.endsWith('.js')) continue;
      const code = readFileSync(new URL(name.replaceAll('\\', '/'), url), 'utf8');
      assert.deepEqual(problemsIn(code), [], `src/${folder}/${name}`);
    }
  });
}

test('the check itself notices each kind of problem', () => {
  const examples = [
    "import { readFileSync } from 'node:fs';",
    "import { runFight } from '../run/fight.js';",
    "const fs = await import('fs');",
    "console.log('hit');",
    'const now = Date.now();',
    'process.exit();',
    "fetch('data.json');",
    'const roll = Math.random();',
  ];
  for (const code of examples) assert.equal(problemsIn(code).length, 1, code);
  assert.deepEqual(problemsIn("// console\nimport { rollDie } from './rng.js';"), []);
});

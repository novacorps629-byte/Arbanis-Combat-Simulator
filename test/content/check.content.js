// "sim check" on this repository, and on folders that are broken on purpose.
// Needs the engine: npm run engine:install, npm run engine:build, npm run test:content.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check } from '../../src/run/check.js';

const home = fileURLToPath(new URL('../../', import.meta.url));
const sim = (...args) => spawnSync(process.execPath, [join(home, 'bin/sim.js'), ...args], { encoding: 'utf8' });

const copies = [];
after(() => copies.forEach((folder) => rmSync(folder, { recursive: true, force: true })));

/** A copy of our content with some files changed: a file's new text or data, or null to remove it. */
function copyWith(changes) {
  const folder = mkdtempSync(join(tmpdir(), 'arbanis-content-'));
  copies.push(folder);
  cpSync(join(home, 'content'), join(folder, 'content'), { recursive: true });
  for (const [file, data] of Object.entries(changes)) {
    const path = join(folder, file);
    if (data === null) {
      rmSync(path, { recursive: true });
      continue;
    }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, typeof data === 'string' ? data : JSON.stringify(data));
  }
  return folder;
}
const captainFile = 'content/arbanis/monsters/bandit-captain-hand-crossbow.json';
const captain = (change = () => {}) => {
  const data = JSON.parse(readFileSync(join(home, captainFile), 'utf8'));
  change(data);
  return data;
};
const problemsWith = async (changes) => (await check(copyWith(changes))).problems;

test('sim check passes on our content and starts with one short sentence', () => {
  const { status, stdout, stderr } = sim('check');
  assert.equal(stderr, '');
  assert.equal(status, 0);
  assert.match(stdout, /^All content is fine: \d+ creatures, \d+ spells and \d+ maps\.\n/);
});

test('sim check on a broken folder fails, and --json says the same as data', () => {
  const folder = copyWith({ [captainFile]: captain((c) => { c.armor_class = 'high'; }) });
  const { status, stdout } = sim('check', folder);
  assert.equal(status, 1);
  assert.equal(
    stdout,
    `The check found 1 problem in 1 file.\n\n${captainFile}\n  "armor_class" should be a number, but it is the text "high".\n`,
  );
  const data = JSON.parse(sim('check', folder, '--json').stdout);
  assert.equal(data.ok, false);
  assert.equal(data.sentence, 'The check found 1 problem in 1 file.');
  assert.equal(data.problems[0].file, captainFile);
});

test('each mistake in a creature is named in plain words, with its file', async () => {
  const attack = (c) => c.actions[1].attack;
  const cases = [
    [(c) => { delete c.hit_points; }, '"hit_points" is missing.'],
    [(c) => { c.armour_class = 15; }, '"armour_class" isn\'t a setting used here.'],
    [(c) => { attack(c).damage[0].dice = '1d6+3'; }, '"dice" (actions, Scimitar, attack, damage 1) is the text "1d6+3". Write dice like "2d6".'],
    [(c) => { attack(c).bonus = 1; c.actions[1].text = c.actions[1].text.replace('+5', '+10'); }, /Scimitar: the attack bonus is "\+1", but its text/],
    [(c) => { c.immunities = ['fyre']; }, /^"immunities 1" is the text "fyre"\. It should be one of: acid, /],
    [(c) => { c.hit_dice = '8d7+16'; }, /Can't read the dice "8d7\+16": there is no d7/],
    [(c) => { c.hit_points = 520; }, /"hit_points" is 520, but "hit_dice" 8d8\+16 averages 52/],
    [(c) => { c.abilities.str = 50; }, /"abilities, str" is 50, which can't be right/],
    [(c) => { c.saving_throws.wis = 9; }, /"saving_throws, wis" is \+9\. A score of 11 gives \+0, or \+2/],
    [(c) => { c.cr = '1/3'; }, /"cr" is "1\/3"/],
    [(c) => { c.size = 'Big'; }, /"size" is "Big"/],
    [(c) => { attack(c).bonus = 6; }, /Scimitar: the attack bonus is "\+6", but its text doesn't say that/],
    [(c) => { attack(c).damage[0].average = 9; }, /Scimitar: the damage average is 9, but 1d6 \+ 3 averages 6/],
    [(c) => { c.condition_immunities = ['sleepy']; }, 'There is no condition called "sleepy".'],
    [(c) => { c.id = 'someone-else'; }, /The file is called "bandit-captain-hand-crossbow", but its "id" is "someone-else"/],
    [
      (c) => { c.actions[0].casts = { ability: 'wis', save_dc: 12, attack_bonus: 4, spells: [{ spell: 'hold-persn' }] }; },
      /Multiattack: there is no spell called "hold-persn"/,
    ],
  ];
  for (const [breakIt, message] of cases) {
    const problems = await problemsWith({ [captainFile]: captain(breakIt) });
    assert.ok(problems.length > 0, String(message));
    for (const { file } of problems) assert.equal(file, captainFile);
    const found = problems.some((p) => (typeof message === 'string' ? p.message === message : message.test(p.message)));
    assert.ok(found, `${message}\nfound: ${problems.map((p) => p.message).join('\n')}`);
  }
});

test('a file that is not JSON is named with the line of the mistake', async () => {
  const [problem, ...rest] = await problemsWith({
    'content/maps/yard.json': '{\n  "id": "yard",\n  "name": "Yard"\n  "size": [3, 3]\n}\n',
  });
  assert.deepEqual(rest, []);
  assert.equal(problem.file, 'content/maps/yard.json');
  assert.match(problem.message, /^This isn't valid JSON near line 4\./);
});

test('links between files are checked', async () => {
  const setup = (use, map = 'open-field-20x12') => ({
    id: 'duel',
    sayAs: ['the duel'],
    map,
    sides: [
      { name: 'one', members: [{ use: 'bandit-captain-hand-crossbow', at: 'A1' }] },
      { name: 'two', members: [{ use, at: 'B1', carry: { 'potion-of-healing': 1 } }] },
    ],
  });
  assert.deepEqual(await problemsWith({ 'setups/duel.json': setup('tough') }), []);
  assert.deepEqual(await problemsWith({ 'setups/duel.json': setup('tuogh', 'nowhere') }), [
    { file: 'setups/duel.json', message: 'There is no map called "nowhere".' },
    { file: 'setups/duel.json', message: 'There is no creature or character called "tuogh".' },
  ]);
  assert.match(
    (await problemsWith({ 'setups/duel.json': setup('tough'), 'setups/duel-2.json': { ...setup('tough'), id: 'duel-2' } }))[0].message,
    /^It is spoken as "the duel", and so is setups\/duel(-2)?\.json\.$/,
  );
  // A creature with a mistake in it still exists: only its own file is named.
  const broken = await problemsWith({ 'setups/duel.json': setup('tough'), [captainFile]: captain((c) => { delete c.cr; }) });
  assert.deepEqual(broken.map(({ file }) => file), [captainFile]);
});

test('a map picture must be there, and stray files are pointed out', async () => {
  const yard = { id: 'yard', name: 'Yard', size: [3, 3], light: 'dim', picture: { file: 'yard.png', pixelsPerSquare: 70, offset: [0, 0] } };
  assert.deepEqual(await problemsWith({ 'content/maps/yard.json': yard }), [
    { file: 'content/maps/yard.json', message: 'The picture "yard.png" isn\'t in content/maps.' },
  ]);
  assert.deepEqual(await problemsWith({ 'content/maps/yard.json': yard, 'content/maps/yard.png': 'picture' }), []);
  const stray = await problemsWith({ 'content/arbanis/monster/imp.json': {}, 'content/maps/notes.txt': 'hello' });
  assert.deepEqual(stray.map(({ file }) => file), ['content/arbanis/monster', 'content/maps/notes.txt']);
});

test('only a spell that lasts for hours, or that brings a creature, can be cast before a fight', async () => {
  const wizard = JSON.parse(readFileSync(join(home, 'profiles/careful-comparison-wizard.json'), 'utf8'));
  const file = 'profiles/careful-comparison-wizard.json';
  assert.deepEqual(await problemsWith({ [file]: wizard }), []);
  const early = { ...wizard, rules: [{ if: 'before-fight', do: 'shatter', strength: 'always', on: true }] };
  assert.deepEqual((await problemsWith({ [file]: early })).map(({ message }) => message), [
    '"shatter" can\'t be done before a fight. Only spells that last for hours or that bring a creature can, such as "mage-armor" or "find-steed".',
  ]);
});

test('packs and their changes are checked', async () => {
  const change = (patch) => [{ target: 'monsters/berserker', op: 'set', path: 'armor_class', value: 13, ...patch }];
  const patches = 'content/srd/patches.json';
  const missing = await problemsWith({ [patches]: change({ target: 'monsters/bersrker' }) });
  assert.deepEqual(missing, [
    { file: patches, message: 'Change 1: There is nothing called "bersrker" in monsters to change.' },
  ]);
  const wrong = await problemsWith({ [patches]: change({ value: 'high' }) });
  assert.equal(wrong[0].file, patches);
  assert.match(wrong[0].message, /^Change 1: .*expected number, received string \("armor_class"\)/);
  const unreadable = await problemsWith({ [patches]: change({ op: 'swap' }) });
  assert.deepEqual(unreadable, [
    { file: patches, message: 'Change 1: "op" is the text "swap". It should be one of: set, append, remove.' },
  ]);
  const noPack = await problemsWith({ 'content/arbanis/pack.json': null });
  assert.deepEqual(noPack.map(({ file }) => file), ['content/arbanis/pack.json']);
  // A pack may replace an SRD entry by using its id.
  assert.deepEqual(await problemsWith({ 'content/arbanis/monsters/tough.json': captain((c) => { c.id = 'tough'; }) }), []);
});

test('a folder with no content in it is not called fine', () => {
  const { status, stderr } = sim('check', join(home, 'web'));
  assert.equal(status, 1);
  assert.match(stderr, /^There is no "content" folder in /);
});

test("Allen's material can be removed without breaking the rest", async () => {
  assert.deepEqual(await problemsWith({ 'content/arbanis': null }), []);
});

test('new map markings (sunlight, floor, running water, ice and rock) are checked', async () => {
  const base = {
    id: 'cavern', name: 'Cavern', size: [4, 4], light: 'dim',
    sunlight: false, floor: 'rock',
    squares: { wall: ['D4'], rock: ['D4', 'C4'], ice: ['B2'], sunlight: ['A1'], water: ['A2', 'B1'], running: ['B1'] },
  };
  assert.deepEqual(await problemsWith({ 'content/maps/cavern.json': base }), []);

  const badRunning = { ...base, squares: { ...base.squares, running: ['C2'] } };
  assert.deepEqual((await problemsWith({ 'content/maps/cavern.json': badRunning })).map(({ message }) => message), [
    'C2 is in "running" but not in "water". List it in both.',
  ]);
  const badFloor = { ...base, floor: 'sand' };
  assert.match((await problemsWith({ 'content/maps/cavern.json': badFloor }))[0].message, /"floor"/);
  const badSunlight = { ...base, sunlight: 'yes' };
  assert.match((await problemsWith({ 'content/maps/cavern.json': badSunlight }))[0].message, /"sunlight"/);
  const iceWall = { ...base, squares: { ...base.squares, ice: ['D4'] } };
  assert.deepEqual((await problemsWith({ 'content/maps/cavern.json': iceWall })).map(({ message }) => message), [
    'D4 is both a wall and in "ice". Nobody can be inside a wall.',
  ]);
});

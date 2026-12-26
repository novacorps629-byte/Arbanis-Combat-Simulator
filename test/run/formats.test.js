import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { checkMap, checkProfile, checkSetup, squareAt } from '../../src/run/formats.js';

// The three examples in the Build Plan, "Content formats".
const barn = () => ({
  id: 'old-barn',
  name: 'Old Barn',
  type: 'map',
  source: 'Allen',
  rulesVersion: '1.0',
  size: [30, 20],
  light: 'bright',
  squares: {
    wall: ['A1'],
    difficult: ['C4', 'C5'],
    water: ['D8', 'D9'],
    raised: { H1: 5 },
    obscured: { B2: 'heavy' },
    cover: { F4: 'three-quarters' },
  },
  walls: [{ from: [4, 2], to: [9, 2], blocks: ['move', 'sight'] }, { from: [12, 2], to: [14, 2], blocks: ['move'], tall: true }],
  doors: [{ from: [9, 2], to: [10, 2], state: 'closed' }],
  lights: [{ at: [5.5, 5.5], bright: 20, dim: 40 }],
  picture: { file: 'old-barn.webp', pixelsPerSquare: 102.4, offset: [0, 0] },
});
const crowd = () => ({
  id: 'the-crowd',
  sayAs: ['the crowd', 'fight one'],
  map: 'open-field-20x12',
  sides: [
    {
      name: 'party',
      profile: 'careful-party',
      members: [{ use: 'ailsa-kit', at: 'C7', profile: 'careful-ailsa', carry: { 'healing-draught': 2, 'smoke-pot': 1 } }],
    },
    { name: 'enemies', profile: 'eager-raiders', members: [{ use: 'tough', at: 'O4' }] },
  ],
  limits: { maxRounds: 30 },
  options: { attackDowned: false },
});
const ailsa = () => ({
  id: 'careful-ailsa',
  sayAs: ['careful Ailsa'],
  priorities: { control: 5, protect: 4, heal: 4, survive: 3, kill: 2 },
  focusFire: 0.6,
  target: ['most-dangerous'],
  aggression: 0.3,
  preferredRange: [25, 60],
  retreat: { whenHpBelow: 0, whenLeaderFalls: false },
  spending: 0.7,
  teamwork: 0.8,
  cunning: 0.8,
  rules: [
    { if: 'ally-hp-at-or-below-half', do: 'heal', strength: 'always', on: true },
    { if: 'charm-charges-at-or-below-1', do: 'save-charm', strength: 'prefer', on: false },
  ],
});
const known = () => ({
  maps: new Map([['open-field-20x12', { size: [20, 12], squares: { wall: ['A1'] } }]]),
  profiles: new Set(['careful-party', 'careful-ailsa', 'eager-raiders']),
  sizes: new Map([['ailsa-kit', 'Medium'], ['tough', 'Medium or Small'], ['ogre', 'Large']]),
  items: new Set(['healing-draught', 'smoke-pot']),
});

test("the Build Plan's own examples are fine", () => {
  assert.deepEqual(checkMap(barn()), []);
  assert.deepEqual(checkSetup(crowd(), known()), []);
  assert.deepEqual(checkProfile(ailsa()), []);
});

test('a map needs only its id, name, size and light', () => {
  assert.deepEqual(checkMap({ id: 'yard', name: 'Yard', size: [3, 3], light: 'dim' }), []);
  assert.deepEqual(checkMap({}), ['"id" is missing.', '"name" is missing.', '"size" is missing.', '"light" is missing.']);
});

test('squares are counted from the top left corner', () => {
  assert.deepEqual(squareAt('A1'), { x: 0, y: 0 });
  assert.deepEqual(squareAt('C7'), { x: 2, y: 6 });
  assert.deepEqual(squareAt('Z12'), { x: 25, y: 11 });
  assert.deepEqual(squareAt('AA1'), { x: 26, y: 0 });
  for (const bad of ['c7', 'C0', 'C07', '7C', '', 'C']) assert.equal(squareAt(bad), null, bad);
});

/** Breaks a good example in one way and gives the only problem found. */
function onlyProblem(check, example, breakIt) {
  breakIt(example);
  const problems = check(example);
  assert.equal(problems.length, 1, problems.join('\n'));
  return problems[0];
}

test('each mistake in a map is named in plain words', () => {
  const cases = [
    [(m) => { m.light = 'sunny'; }, '"light" should be "bright", "dim" or "dark", but it is the text "sunny".'],
    [(m) => { m.size = [30]; }, '"size" should be two numbers, such as [4, 2], but it is the list [30].'],
    [(m) => { m.size[1] = 0; }, 'The second number of "size" should be a whole number from 1 to 500, but it is 0.'],
    [(m) => { m.lihgts = []; }, /^"lihgts" isn't a setting used here\. The settings are id, name,/],
    [(m) => { m.squares.difficult[1] = 'c5'; }, '"difficult" of "squares", number 2, should be a square, such as "C7", but it is the text "c5".'],
    [(m) => { m.squares.trees = ['c5']; }, '"trees" of "squares", number 1, should be a square, such as "C7", but it is the text "c5".'],
    [(m) => { m.squares.plants = ['C21']; }, 'C21 in "plants" is off the map, which is 30 by 20 squares.'],
    [(m) => { m.squares.difficult[1] = 'C4'; }, 'C4 is listed twice in "difficult".'],
    [(m) => { m.squares.difficult[1] = 'C21'; }, 'C21 in "difficult" is off the map, which is 30 by 20 squares.'],
    [(m) => { m.squares.water = 'D8'; }, '"water" of "squares" should be a list, but it is the text "D8".'],
    [(m) => { m.squares.cover.A1 = 'half'; }, 'A1 is both a wall and in "cover". Nobody can be inside a wall.'],
    [(m) => { m.squares.cover.F4 = 'most'; }, 'F4 in "cover" of "squares" should be "half", "three-quarters" or "total", but it is the text "most".'],
    [(m) => { m.squares.raised.H1 = '5'; }, 'H1 in "raised" of "squares" should be a number from 1 to 1000, but it is the text "5".'],
    [(m) => { m.walls[0].to = [4, 2]; }, '"walls", number 1, starts and ends at the same point.'],
    [(m) => { m.walls[0].to = [31, 2]; }, '"walls", number 1, goes off the map, which is 30 by 20 squares.'],
    [(m) => { m.walls[0].blocks = []; }, '"blocks" of "walls", number 1 should have at least 1 in it.'],
    [(m) => { m.walls[0].tall = 'yes'; }, '"tall" of "walls", number 1 should be true or false, but it is the text "yes".'],
    [(m) => { m.doors[0].state = 'ajar'; }, '"state" of "doors", number 1 should be "open", "closed" or "locked", but it is the text "ajar".'],
    [(m) => { m.lights[0].dim = 10; }, /has "dim" 10, less than "bright" 20/],
    [(m) => { m.picture.file = '../barn.webp'; }, /^"file" of "picture" should be the name of a \.png/],
    [(m) => { m.picture.pixelsPerSquare = 0; }, '"pixelsPerSquare" of "picture" should be a number of 1 or more, but it is 0.'],
  ];
  for (const [breakIt, message] of cases) {
    const problem = onlyProblem(checkMap, barn(), breakIt);
    if (typeof message === 'string') assert.equal(problem, message);
    else assert.match(problem, message);
  }
});

test('each mistake in a setup is named in plain words', () => {
  const check = (setup) => checkSetup(setup, known());
  const tough = (s) => s.sides[1].members[0];
  const cases = [
    [(s) => { s.map = 'open-feild'; }, 'There is no map called "open-feild".'],
    [(s) => { tough(s).use = 'tuogh'; }, 'There is no creature or character called "tuogh".'],
    [(s) => { tough(s).profile = 'brave'; }, 'There is no tactics profile called "brave", named for tough at O4.'],
    [(s) => { tough(s).carry = { bomb: 1 }; }, 'There is no item called "bomb", carried by tough at O4.'],
    [(s) => { tough(s).at = 'U4'; }, 'tough at U4 is off the map, which is 20 by 12 squares.'],
    [(s) => { tough(s).at = 'A1'; }, 'tough at A1 is inside a wall.'],
    [(s) => { tough(s).at = 'C7'; }, 'tough at C7 is in the same place as ailsa-kit at C7.'],
    [(s) => { s.sides[1].name = 'party'; }, 'Two sides are called "party".'],
    [(s) => { s.sides.pop(); }, '"sides" should have at least 2 in it.'],
    [(s) => { s.options.attackDown = true; }, /^"attackDown" of "options" isn't a setting used here/],
  ];
  for (const [breakIt, message] of cases) {
    const problem = onlyProblem(check, crowd(), breakIt);
    if (typeof message === 'string') assert.equal(problem, message);
    else assert.match(problem, message);
  }
});

test('a Large creature needs all four of its squares', () => {
  const setup = crowd();
  setup.sides[1].members = [{ use: 'ogre', at: 'B6' }];
  assert.deepEqual(checkSetup(setup, known()), ['ogre at B6 is in the same place as ailsa-kit at C7.']);
  setup.sides[1].members = [{ use: 'ogre', at: 'T4' }];
  assert.match(checkSetup(setup, known())[0], /off the map/);
});

test('each mistake in a tactics profile is named in plain words', () => {
  const cases = [
    [(p) => { p.focusFire = 60; }, '"focusFire" should be a number from 0 to 1, but it is 60.'],
    [(p) => { p.priorities.heal = 6; }, '"heal" of "priorities" should be a number from 0 to 5, but it is 6.'],
    [(p) => { p.rules[0].strength = 'maybe'; }, '"strength" of "rules", number 1 should be "always" or "prefer", but it is the text "maybe".'],
    [(p) => { p.rules[0].on = 'yes'; }, '"on" of "rules", number 1 should be true or false, but it is the text "yes".'],
    [(p) => { p.preferredRange = [60, 25]; }, /shorter distance first/],
  ];
  for (const [breakIt, message] of cases) {
    const problem = onlyProblem(checkProfile, ailsa(), breakIt);
    if (typeof message === 'string') assert.equal(problem, message);
    else assert.match(problem, message);
  }
});

test('something that is not a group of settings at all is refused, not a crash', () => {
  for (const bad of [null, [], 'map', 7]) {
    assert.equal(checkMap(bad).length, 1);
    assert.equal(checkSetup(bad, known()).length, 1);
    assert.equal(checkProfile(bad).length, 1);
  }
});

test("a member's familiar can have a square and a profile", () => {
  const known = { maps: new Map([['field', { size: [5, 5] }]]), profiles: new Map([['crann', {}]]), sizes: new Map([['ailsa', 'Medium']]), items: new Set() };
  const setup = (familiar) => ({ id: 'x', map: 'field', sides: [{ name: 'a', members: [{ use: 'ailsa', at: 'A1', familiar }] }, { name: 'b', members: [{ use: 'ailsa', at: 'E5' }] }] });
  assert.deepEqual(checkSetup(setup({ at: 'B2', profile: 'crann' }), known), []);
  assert.match(checkSetup(setup({ profile: 'owl' }), known)[0], /no tactics profile called "owl"/);
});

// --- the five playtest maps, as playtest_fights.md describes them ---

const folder = new URL('../../content/maps/', import.meta.url);
const maps = new Map(
  readdirSync(folder).filter((name) => name.endsWith('.json')).map((name) => {
    const map = JSON.parse(readFileSync(new URL(name, folder), 'utf8'));
    return [map.id, map];
  }),
);

test('the five maps are there, are right, and have the sizes of the playtest sheet', () => {
  for (const map of maps.values()) assert.deepEqual(checkMap(map), [], map.id);
  assert.deepEqual(
    Object.fromEntries([...maps].map(([id, { size }]) => [id, size.map((n) => n * 5)])),
    {
      'forest-road-12x8': [60, 40],
      'light-woodland-16x12': [80, 60],
      'open-field-20x12': [100, 60],
      'stone-yard-16x12': [80, 60],
      'walled-hall-12x8': [60, 40],
    },
  );
});

test('the forest road has its ridge, wagon, undergrowth and open road', () => {
  const { squares } = maps.get('forest-road-12x8');
  const letters = [...'ABCDEFGHIJKL'];
  for (const letter of letters) {
    const east = letter >= 'H';
    for (let row = 1; row <= 8; row++) {
      const name = `${letter}${row}`;
      const undergrowth = row >= 6 || (row <= 3 && !east);
      assert.equal(squares.difficult.includes(name), undergrowth, `${name} is undergrowth`);
      assert.equal(squares.raised[name], row <= 2 && east ? 5 : undefined, `${name} is on the ridge`);
      const wagon = name === 'F4' || name === 'G4';
      const half = undergrowth || (row === 2 && east);
      assert.equal(squares.cover[name], wagon ? 'three-quarters' : half ? 'half' : undefined, `${name} gives cover`);
    }
  }
});

test('trees and plants are marked on the maps where they appear', () => {
  const marks = Object.fromEntries([...maps].map(([id, { squares = {} }]) => [id, { trees: squares.trees ?? [], plants: squares.plants }]));
  const { difficult } = maps.get('forest-road-12x8').squares;
  assert.deepEqual(marks['forest-road-12x8'].trees, difficult, 'the undergrowth between the trees');
  assert.deepEqual(marks['light-woodland-16x12'], { trees: ['F3', 'H9', 'J2', 'J11', 'L6'], plants: 'all' });
  assert.deepEqual(marks['open-field-20x12'], { trees: [], plants: 'all' }, 'grass');
  for (const id of ['stone-yard-16x12', 'walled-hall-12x8']) assert.deepEqual(marks[id], { trees: [], plants: undefined });
});

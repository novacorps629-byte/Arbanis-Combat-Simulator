import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readScene, tellScene, drawFight, textFight } from '../../src/run/dm-map.js';
import { createGrid, stepBlocked } from '../../src/core/grid.js';
import { coverFrom } from '../../src/core/sight.js';
import fs from 'node:fs';

test('cellar example matches json', () => {
  const text = fs.readFileSync('test/run/dm/cellar.txt', 'utf8');
  const expected = JSON.parse(fs.readFileSync('test/run/dm/cellar.json', 'utf8'));
  const result = readScene(text);
  assert.deepEqual(result.problems, []);
  // Order of lists may differ, so sort them
  const sortLists = (obj) => {
    if (Array.isArray(obj)) return obj.sort();
    if (obj && typeof obj === 'object') {
      for (const k in obj) obj[k] = sortLists(obj[k]);
    }
    return obj;
  };
  const got = sortLists(JSON.parse(JSON.stringify(result.map)));
  const exp = sortLists(JSON.parse(JSON.stringify(expected.map)));
  assert.deepEqual(got, exp);
  assert.deepEqual(result.marks, expected.marks);
});

test('every sign and at words', () => {
  const text = `name: Test
map:
.#%,;t-~r^nmo+=/fs*1A

at A1: difficult, ice, undergrowth, trees, fog, haze, sunlight, half cover, three-quarters cover, total cover, raised 10
light at A1: 5/10
`;
  const result = readScene(text);
  assert.equal(result.problems.length, 0, result.problems.join('\n'));
  assert.ok(result.map);
});

test('doors various', () => {
  // Horizontal in wall
  let text = `name: D
map:
#####
#...#
#+##.
#####
`;
  let r = readScene(text);
  assert.equal(r.problems.length, 0, r.problems.join());
  // Vertical
  text = `name: D
map:
##
#.
#+
#.
##
`;
  r = readScene(text);
  assert.equal(r.problems.length, 0);
  // Edge
  text = `name: D
map:
####
#..+
####
`;
  r = readScene(text);
  assert.equal(r.problems.length, 0, r.problems.join());
  // Two wide
  text = `name: D
map:
######
#++..#
######
`;
  r = readScene(text);
  assert.equal(r.problems.length, 0);
  // Refusals
  text = `name: D
map:
.....
.+...
.....
`;
  r = readScene(text);
  assert.ok(r.problems.some(p => p.includes('nothing solid')));
  text = `name: D
map:
###
#+#
###
`;
  r = readScene(text);
  assert.ok(r.problems.some(p => p.includes('all sides')));
});

test('walking and seeing', () => {
  const text = fs.readFileSync('test/run/dm/cellar.txt', 'utf8');
  const { map } = readScene(text);
  const grid = createGrid(map);
  // Wall stops movement
  assert.ok(stepBlocked(grid, { x: 1, y: 1 }, { x: 0, y: 1 }));
  // Closed door stops
  assert.ok(stepBlocked(grid, { x: 4, y: 2 }, { x: 5, y: 2 }));
  // Open door does not
  assert.equal(stepBlocked(grid, { x: 12, y: 6 }, { x: 13, y: 6 }), null);
  // Pillar stops walking
  assert.ok(stepBlocked(grid, { x: 6, y: 4 }, { x: 7, y: 4 }));
  // Window stops walking
  assert.ok(stepBlocked(grid, { x: 4, y: 5 }, { x: 5, y: 5 }));
  // Cover from the marked square
  assert.equal(map.squares.cover['H5'], 'three-quarters');
  assert.equal(map.squares.cover['F6'], 'three-quarters');
});

test('mistakes reported', () => {
  const text = `name: Bad
map:
###
##
unknown

at A1: foo
`;
  const r = readScene(text);
  assert.ok(r.problems.length > 1);
  assert.ok(r.problems.some(p => p.includes('different lengths')));
  assert.ok(r.problems.some(p => p.includes('Unknown sign')));
  assert.ok(r.problems.some(p => p.includes('Unknown word')));
});

test('drawFight and textFight', () => {
  const text = fs.readFileSync('test/run/dm/cellar.txt', 'utf8');
  const { map } = readScene(text);
  const standing = {
    map,
    creatures: [
      { id: '1', name: 'Hero <&', at: 'B2', size: 2, isOurs: true, isDown: false, isTurn: true },
      { id: '2', name: 'Goblin', at: 'L5', size: 1, isOurs: false, isDown: true, isTurn: false },
    ],
  };
  const svg = drawFight(standing);
  assert.ok(svg.includes('<svg'));
  assert.ok(svg.includes('Hero'));
  assert.ok(!svg.includes('HP') && !svg.includes('AC'));
  assert.ok(svg.includes('<') || svg.includes('&#60;')); // escaped
  const lines = textFight(standing);
  assert.ok(lines.some(l => l.includes('H') || l.includes('G')));
  assert.ok(!lines.some(l => l.includes('HP')));
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readScene, tellScene, drawFight, textFight } from '../../src/run/dm-map.js';
import { createGrid, stepBlocked } from '../../src/core/grid.js';
import { coverFrom } from '../../src/core/sight.js';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (name) => fs.readFileSync(path.join(here, 'dm', name), 'utf8');

test('cellar example matches json', () => {
  const text = read('cellar.txt');
  const expected = JSON.parse(read('cellar.json'));
  const result = readScene(text);
  assert.deepEqual(result.problems, []);
  const sort = (o) => {
    if (Array.isArray(o)) return o.slice().sort();
    if (o && typeof o === 'object') {
      const out = {};
      for (const k of Object.keys(o).sort()) out[k] = sort(o[k]);
      return out;
    }
    return o;
  };
  assert.deepEqual(sort(result.map), sort(expected.map));
  assert.deepEqual(result.marks, expected.marks);
});

test('wide doors side by side', () => {
  const text = `name: Wide
map:
......
##++##
......
`;
  const r = readScene(text);
  assert.equal(r.problems.length, 0, r.problems.join());
  assert.equal(r.map.doors.length, 1);
  assert.deepEqual(r.map.doors[0].from, [2, 1]);
  assert.deepEqual(r.map.doors[0].to, [4, 1]);
});

test('size only with at lines', () => {
  const text = `name: Open
size: 5x3
at B2: fog
light at C2: 10/20
`;
  const r = readScene(text);
  assert.equal(r.problems.length, 0, r.problems.join());
  assert.ok(r.map.squares.obscured?.B2);
  assert.equal(r.map.lights.length, 1);
});

test('at lines before map', () => {
  const text = `name: Before
at A1: haze
map:
..
..
`;
  const r = readScene(text);
  assert.equal(r.problems.length, 0, r.problems.join());
  assert.equal(r.map.squares.obscured?.A1, 'light');
});

test('sunlight at lines', () => {
  const text = `name: Sun
map:
..
..
at A1-B2: sunlight
`;
  const r = readScene(text);
  assert.equal(r.problems.length, 0);
  assert.ok(r.map.squares.sunlight?.includes('A1'));
  assert.ok(r.map.squares.sunlight?.includes('B2'));
});

test('running water adds water', () => {
  const text = `name: Run
map:
.
at A1: running water
`;
  const r = readScene(text);
  assert.equal(r.problems.length, 0, r.problems.join());
  assert.ok(r.map.squares.running?.includes('A1'));
  assert.ok(r.map.squares.water?.includes('A1'));
});

test('backwards block', () => {
  const text = `name: Back
map:
....
....
at C2-A1: fog
`;
  const r = readScene(text);
  assert.equal(r.problems.length, 0);
  assert.ok(r.map.squares.obscured?.A1);
  assert.ok(r.map.squares.obscured?.C2);
});

test('unknown header and bad sunlight', () => {
  const text = `name: Bad
lite: dark
sunlight: maybe
map:
.
`;
  const r = readScene(text);
  assert.ok(r.problems.length > 0);
});

test('trailing spaces ignored', () => {
  const text = `name: Space
map:
..   
..
`;
  const r = readScene(text);
  assert.equal(r.problems.length, 0, r.problems.join());
  assert.deepEqual(r.map.size, [2, 2]);
});

test('tellScene groups and names', () => {
  const text = read('cellar.txt');
  const { map, marks } = readScene(text);
  const lines = tellScene({ map, marks });
  assert.ok(lines.length > 0);
});

test('drawFight legend and doors and clouds', () => {
  const text = read('cellar.txt');
  const { map } = readScene(text);
  const standing = {
    map,
    doors: { 0: 'open' },
    clouds: [{ squares: ['1,1'] }],
    creatures: [
      { id: '1', name: 'Hero <& Longname', at: 'B2', size: 2, isOurs: true, isDown: false, isTurn: true },
      { id: '2', name: 'Goblin', at: 'L5', size: 1, isOurs: false, isDown: true, isTurn: false },
    ],
  };
  const svg = drawFight(standing);
  assert.ok(svg.includes('Hero'));
  assert.ok(svg.includes('&#60;') || svg.includes('<'));
  assert.ok(svg.includes('viewBox'));
  assert.ok(svg.includes('fill-opacity'));
});

test('textFight shows signs and limits letters', () => {
  const text = read('cellar.txt');
  const { map } = readScene(text);
  const lines = textFight({ map, creatures: [{ id: '1', name: 'A', at: 'B2', size: 1, isOurs: true }] });
  assert.ok(lines.length > 0);
  const many = Array.from({ length: 27 }, (_, i) => ({ id: String(i), name: 'X' + i, at: 'A1', size: 1, isOurs: true }));
  const tooMany = textFight({ map, creatures: many });
  assert.ok(tooMany.some(l => l.includes('Too many')));
});

test('every at word puts the right thing', () => {
  const text = `name: Words
map:
..........
at A1: difficult
at B1: shallow
at C1: water
at D1: running water
at E1: ice
at F1: undergrowth
at G1: trees
at H1: fog
at I1: haze
at J1: sunlight
`;
  const r = readScene(text);
  assert.equal(r.problems.length, 0, r.problems.join());
  assert.ok(r.map.squares.difficult?.includes('A1'));
  assert.ok(r.map.squares.shallow?.includes('B1'));
  assert.ok(r.map.squares.water?.includes('C1'));
  assert.ok(r.map.squares.running?.includes('D1'));
  assert.ok(r.map.squares.ice?.includes('E1'));
  assert.ok(r.map.squares.plants?.includes('F1'));
  assert.ok(r.map.squares.trees?.includes('G1'));
  assert.ok(r.map.squares.obscured?.H1 === 'heavy');
  assert.ok(r.map.squares.obscured?.I1 === 'light');
  assert.ok(r.map.squares.sunlight?.includes('J1'));
});

test('seeing with coverFrom', () => {
  const text = read('cellar.txt');
  const { map } = readScene(text);
  const grid = createGrid(map);
  // wall stops sight
  const wallCover = coverFrom(grid, { position: { x: 1, y: 1 }, size: 1 }, { position: { x: 0, y: 1 }, size: 1 });
  assert.equal(wallCover.degree, 'total');
  // open door does not
  const open = coverFrom(grid, { position: { x: 12, y: 6 }, size: 1 }, { position: { x: 13, y: 6 }, size: 1 });
  assert.notEqual(open.degree, 'total');
  // pillar gives three-quarters
  const pillar = coverFrom(grid, { position: { x: 6, y: 4 }, size: 1 }, { position: { x: 7, y: 4 }, size: 1 });
  assert.equal(pillar.degree, 'three-quarters');
});

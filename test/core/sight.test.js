import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cloud } from '../../src/core/area.js';
import { createGrid } from '../../src/core/grid.js';
import { coverFrom, lightAt, look } from '../../src/core/sight.js';
import { at, drawnMap, forestRoad } from './drawn-map.js';

const cover = (grid, from, to, others = []) => coverFrom(grid, at(from), at(to), others.map((o) => at(o))).degree;
const sees = (grid, from, to, senses = {}) => look(grid, at(from), senses, at(to));
const open = (rows, columns) => Array(rows).fill('.'.repeat(columns)).join('\n');

test('cover by corners: none, Half, Three-Quarters and Total', () => {
  assert.equal(cover(createGrid(drawnMap('.....')), 'A1', 'E1'), 'none');
  const drawn = [
    ['....\n.#..\n....', 'A1', 'C2', 'half'],
    ['...\n.##\n...', 'A1', 'C3', 'three-quarters'],
    ['..#..\n..#..\n..#..', 'A2', 'E2', 'total'],
  ];
  for (const [map, from, to, expected] of drawn) {
    assert.equal(cover(createGrid(drawnMap(map)), from, to), expected, map);
  }
});

test('a creature in the way gives Half Cover, unless the line goes over its head', () => {
  const flat = createGrid(drawnMap(open(1, 6)));
  assert.equal(cover(flat, 'A1', 'F1', ['C1']), 'half');
  assert.equal(coverFrom(flat, at('A1'), at('F1'), [at('C1')]).by, 0);
  const tower = createGrid(drawnMap(open(1, 6), { squares: { raised: { A1: 30 } } }));
  assert.equal(cover(tower, 'A1', 'F1', ['C1']), 'none');
});

test('Fight 5: a target behind the wagon has Three-Quarters Cover', () => {
  const grid = createGrid(forestRoad());
  for (const [from, to] of [['B4', 'H4'], ['E4', 'H4'], ['C4', 'I4'], ['H4', 'E4']]) {
    assert.equal(cover(grid, from, to), 'three-quarters', `${from} to ${to}`);
  }
  assert.equal(cover(grid, 'B5', 'H5'), 'none', 'the road beside it is open');
});

test('Fight 5: the ridge gives Half Cover from below only, and trees give it to those among them', () => {
  const grid = createGrid(forestRoad());
  assert.equal(cover(grid, 'B4', 'H2'), 'half');
  assert.equal(cover(grid, 'J4', 'J2'), 'half');
  assert.equal(cover(grid, 'J3', 'J2'), 'half', 'from the foot of the ridge');
  assert.equal(cover(grid, 'L2', 'H2'), 'none', 'from along the ridge');
  assert.equal(cover(grid, 'H2', 'H4'), 'none', 'down from the lip');
  assert.equal(cover(grid, 'C5', 'I7'), 'half');
  assert.equal(cover(grid, 'E5', 'E6'), 'none', 'trees do not help against someone next to you');
  const always = createGrid(forestRoad(), { settings: { 'cover.sameSquare': 'always' } });
  assert.equal(cover(always, 'E5', 'E6'), 'half');
});

test('raised ground gives cover by its shape alone, and hides what is close behind it', () => {
  const grid = createGrid(drawnMap(Array(3).fill('..^^...').join('\n')));
  assert.equal(cover(grid, 'A2', 'C2'), 'half');
  assert.equal(cover(grid, 'A2', 'D2'), 'half');
  assert.equal(cover(grid, 'D2', 'G2'), 'none');
  assert.equal(cover(grid, 'B2', 'E2'), 'total');
  assert.equal(sees(grid, 'B2', 'E2').sees, false);
});

test('furniture and windows give Half Cover, and curtains only hide', () => {
  const wall = (blocks, settings) =>
    createGrid(drawnMap(open(3, 4), { walls: [{ from: [2, 0], to: [2, 3], blocks }] }), { settings });
  assert.equal(cover(wall(['move']), 'A2', 'D2'), 'half');
  assert.equal(cover(wall(['move'], { 'barriers.cover': 'none' }), 'A2', 'D2'), 'none');
  assert.equal(sees(wall(['move']), 'A2', 'D2').sees, true);
  assert.equal(cover(wall(['sight']), 'A2', 'D2'), 'none');
  assert.equal(sees(wall(['sight']), 'A2', 'D2').sees, false);
});

test('a thin wall blocks sight across it, and an open door in it does not', () => {
  const map = drawnMap(open(3, 4), {
    walls: [{ from: [2, 0], to: [2, 1] }, { from: [2, 2], to: [2, 3] }],
    doors: [{ from: [2, 1], to: [2, 2], state: 'closed' }],
  });
  assert.equal(sees(createGrid(map), 'B2', 'C2').sees, false);
  assert.equal(cover(createGrid(map), 'B2', 'C2'), 'total');
  const opened = createGrid(map, { doors: { 0: 'open' } });
  assert.equal(sees(opened, 'B2', 'C2').sees, true);
  assert.equal(cover(opened, 'B2', 'C2'), 'none');
  assert.equal(sees(opened, 'B1', 'C1').sees, false);
  // Right behind a wall is as safe as further back.
  const long = createGrid(drawnMap(open(3, 5), { walls: [{ from: [2, 0], to: [2, 3] }] }));
  for (const [from, to] of [['A2', 'C2'], ['B2', 'E2'], ['A2', 'E2'], ['B2', 'C2']]) {
    assert.equal(cover(long, from, to), 'total', `${from} to ${to}`);
  }
  assert.equal(cover(long, 'B1', 'B3'), 'none', 'along the wall');
});

test('nothing slips past a wall where it meets another wall or the edge of the map', () => {
  const across = drawnMap(open(3, 5), { walls: [{ from: [2, 0], to: [2, 3] }] });
  const filled = drawnMap('..#..\n..#..\n..#..');
  for (const map of [across, filled]) {
    for (const row of [1, 2, 3]) assert.equal(cover(createGrid(map), `A${row}`, `E${row}`), 'total', `row ${row}`);
  }
  assert.equal(cover(createGrid(across), 'B1', 'C1'), 'total');
  // A closed room from C3 to F6. Nobody outside can be attacked from its corner, or the other way round.
  const corners = [[2, 2], [6, 2], [6, 6], [2, 6]];
  const room = createGrid(drawnMap(open(8, 8), { walls: corners.map((from, i) => ({ from, to: corners[(i + 1) % 4] })) }));
  for (const outside of ['F2', 'G2', 'G3', 'H3', 'A3', 'G6']) {
    assert.equal(cover(room, outside, 'F3'), 'total', `${outside} to F3`);
    assert.equal(cover(room, 'F3', outside), 'total', `F3 to ${outside}`);
    assert.equal(look(room, at(outside), { blindsight: 60 }, at('F3')).sees, false, `Blindsight from ${outside}`);
  }
  assert.equal(cover(createGrid(drawnMap('.#.\n#..\n...')), 'A1', 'C3'), 'total', 'between two walls that touch');
  // The end of a wall can still be looked round.
  const stub = createGrid(drawnMap(open(3, 5), { walls: [{ from: [2, 0], to: [2, 1] }] }));
  assert.notEqual(cover(stub, 'B1', 'C1'), 'total');
  // The outside corner of two walls isn't an open view.
  const angle = createGrid(drawnMap(open(5, 5), { walls: [{ from: [1, 1], to: [2, 1] }, { from: [1, 1], to: [1, 2] }] }));
  assert.equal(cover(angle, 'A1', 'E5'), 'three-quarters');
});

test('light: bright, dim and dark squares, and walls that stop it', () => {
  const map = drawnMap('............', { light: 'dark', lights: [{ at: [0.5, 0.5], bright: 20, dim: 40 }] });
  const grid = createGrid(map);
  assert.deepEqual(['E1', 'F1', 'I1', 'J1'].map((s) => lightAt(grid, at(s).position.x, 0)), ['bright', 'dim', 'dim', 'dark']);
  const walled = createGrid({ ...map, walls: [{ from: [2, 0], to: [2, 1] }] });
  assert.equal(lightAt(walled, 1, 0), 'bright');
  assert.equal(lightAt(walled, 2, 0), 'dark');
});

test('darkness hides, dim light blurs, and Darkvision is one step better within its range', () => {
  const dark = createGrid(drawnMap(open(1, 20), { light: 'dark' }));
  assert.deepEqual(sees(dark, 'A1', 'D1'), { sees: false, obscured: 'heavy' });
  assert.deepEqual(sees(dark, 'A1', 'M1', { darkvision: 60 }), { sees: true, obscured: 'light' });
  assert.equal(sees(dark, 'A1', 'N1', { darkvision: 60 }).sees, false);
  const dim = createGrid(drawnMap(open(1, 20), { light: 'dim' }));
  assert.deepEqual(sees(dim, 'A1', 'D1'), { sees: true, obscured: 'light' });
  assert.deepEqual(sees(dim, 'A1', 'D1', { darkvision: 60 }), { sees: true, obscured: 'none' });
  // Someone in the dark sees someone standing in the light.
  const torch = createGrid(drawnMap(open(1, 20), { light: 'dark', lights: [{ at: [15.5, 0.5], bright: 5, dim: 10 }] }));
  assert.equal(sees(torch, 'A1', 'P1').sees, true);
  assert.equal(sees(torch, 'P1', 'A1').sees, false);
});

test('nobody sees into, out of or through smoke, except with Blindsight', () => {
  const grid = createGrid(drawnMap('...FFF...'));
  assert.equal(sees(grid, 'A1', 'D1').sees, false);
  assert.equal(sees(grid, 'D1', 'A1').sees, false);
  assert.equal(sees(grid, 'D1', 'E1').sees, false);
  assert.equal(sees(grid, 'A1', 'I1').sees, false);
  assert.equal(sees(grid, 'A1', 'C1').sees, true);
  assert.equal(cover(grid, 'A1', 'I1'), 'none', 'smoke stops no arrows');
  assert.equal(sees(grid, 'A1', 'D1', { darkvision: 60, truesight: 60 }).sees, false);
  assert.deepEqual(sees(grid, 'A1', 'I1', { blindsight: 60 }), { sees: true, obscured: 'none' });
  assert.equal(sees(grid, 'A1', 'I1', { blindsight: 30 }).sees, false);
  // Two rows of smoke: no peeking along the line between them.
  const rows = createGrid(drawnMap('.FF.\n.FF.'));
  assert.equal(sees(rows, 'A1', 'D2').sees, false);
});

test('Darkness from a spell stops Darkvision and lamps, but not Truesight', () => {
  const map = drawnMap(open(1, 9), { lights: [{ at: [4.5, 0.5], bright: 20, dim: 40 }] });
  const magic = cloud(createGrid(map), { shape: 'sphere', size: 5 }, { point: { x: 4.5, y: 0.5 } }, { magical: true });
  const grid = createGrid(map, { clouds: [JSON.parse(JSON.stringify(magic))] });
  assert.equal(sees(grid, 'A1', 'E1', { darkvision: 60 }).sees, false);
  assert.equal(sees(grid, 'A1', 'I1').sees, false);
  assert.equal(sees(grid, 'A1', 'E1', { truesight: 60 }).sees, true);
});

test('patchy fog only blurs', () => {
  const grid = createGrid(drawnMap('....', { squares: { obscured: { D1: 'light' } } }));
  assert.deepEqual(sees(grid, 'A1', 'D1'), { sees: true, obscured: 'light' });
  assert.deepEqual(sees(grid, 'A1', 'C1'), { sees: true, obscured: 'none' });
});

test('Knows the Fog: fog is clear within its range, magical Darkness is not (P38)', () => {
  const map = drawnMap('.........');
  const fog = (magical) => createGrid(map, { clouds: [{ squares: ['3,0'], level: 'heavy', magical }] });
  assert.equal(sees(fog(false), 'A1', 'F1').sees, false);
  assert.deepEqual(sees(fog(false), 'A1', 'F1', { fog_sight: 30 }), { sees: true, obscured: 'none' });
  assert.equal(sees(fog(false), 'A1', 'I1', { fog_sight: 30 }).sees, false, 'further than 30 feet');
  assert.equal(sees(fog(true), 'A1', 'F1', { fog_sight: 30 }).sees, false);
});

test('sunlight is Bright Light, except in magical Darkness', () => {
  const map = drawnMap('...', { light: 'dark', squares: { sunlight: ['B1'] } });
  const lit = createGrid(map);
  assert.deepEqual(sees(lit, 'A1', 'B1'), { sees: true, obscured: 'none' });
  const darkened = createGrid(map, { clouds: [{ squares: ['1,0'], level: 'heavy', magical: true }] });
  assert.equal(sees(darkened, 'A1', 'B1').sees, false);
});

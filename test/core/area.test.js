import { test } from 'node:test';
import assert from 'node:assert/strict';
import { areaSquares } from '../../src/core/area.js';
import { createGrid, squareName } from '../../src/core/grid.js';
import { at, drawnArea, drawnMap, forestRoad } from './drawn-map.js';

const field = (rows, columns, more) => createGrid(drawnMap(Array(rows).fill('.'.repeat(columns)).join('\n')), more);
const names = (squares) => new Set([...squares].map((s) => { const [x, y] = s.split(',').map(Number); return squareName({ x, y }); }));

test('Fight 5: a 20-foot-radius cloud centred on H2 also covers J1 and K2', () => {
  for (const sphere of ['round', 'square']) {
    const grid = createGrid(forestRoad(), { settings: { 'area.sphere': sphere } });
    const covered = names(areaSquares(grid, { shape: 'sphere', size: 20 }, null, { point: { x: 7.5, y: 1.5 } }));
    for (const name of ['H2', 'J1', 'K2', 'H4']) assert.ok(covered.has(name), `${sphere}: ${name}`);
  }
});

test('a Sphere on a corner, round and counted in squares', () => {
  const sphere = [{ shape: 'sphere', size: 10 }, null, { point: { x: 3, y: 3 } }];
  const round = field(6, 6);
  assert.deepEqual(drawnArea(round, areaSquares(round, ...sphere)), [
    '......',
    '..xx..',
    '.xxxx.',
    '.xxxx.',
    '..xx..',
    '......',
  ]);
  const square = field(6, 6, { settings: { 'area.sphere': 'square' } });
  assert.equal(areaSquares(square, ...sphere).size, 16);
  // Fireball: 52 squares when round, and 8 by 8 when counted.
  const big = [{ shape: 'sphere', size: 20 }, null, { point: { x: 5, y: 5 } }];
  assert.equal(areaSquares(field(10, 10), ...big).size, 52);
  assert.equal(areaSquares(field(10, 10, { settings: { 'area.sphere': 'square' } }), ...big).size, 64);
});

test('a Sphere in the middle of a square, and a Cylinder', () => {
  const grid = field(5, 5);
  const middle = { point: { x: 2.5, y: 2.5 } };
  const expected = ['..x..', '.xxx.', 'xxxxx', '.xxx.', '..x..'];
  assert.deepEqual(drawnArea(grid, areaSquares(grid, { shape: 'sphere', size: 10 }, null, middle)), expected);
  assert.deepEqual(drawnArea(grid, areaSquares(grid, { shape: 'cylinder', size: 10, height: 40 }, null, middle)), expected);
});

test('a Cube, a Line, a Cone and an Emanation', () => {
  const grid = field(7, 7);
  const draw = (...area) => drawnArea(grid, areaSquares(grid, ...area));
  assert.deepEqual(draw({ shape: 'cube', size: 15 }, null, { point: { x: 1, y: 2 } }),
    ['.......', '.......', '.xxx...', '.xxx...', '.xxx...', '.......', '.......']);
  assert.deepEqual(draw({ shape: 'line', size: 25, width: 5 }, at('A4'), { toward: { x: 6, y: 3 } }),
    ['.......', '.......', '.......', '.xxxxx.', '.......', '.......', '.......']);
  assert.deepEqual(draw({ shape: 'cone', size: 15 }, at('A4'), { toward: { x: 6, y: 3 } }),
    ['.......', '.......', '..xx...', '.xxx...', '..xx...', '.......', '.......']);
  assert.deepEqual(draw({ shape: 'emanation', size: 5 }, at('D4')),
    ['.......', '.......', '..xxx..', '..x.x..', '..xxx..', '.......', '.......']);
  assert.deepEqual(draw({ shape: 'emanation', size: 5 }, at('C3', 2)),
    ['.......', '.xxxx..', '.x..x..', '.x..x..', '.xxxx..', '.......', '.......']);
});

test('walls and closed doors shelter what is behind them, and open doors let an area through', () => {
  const map = drawnMap('......', { doors: [{ from: [3, 0], to: [3, 1], state: 'closed' }] });
  const burst = [{ shape: 'sphere', size: 15 }, null, { point: { x: 1.5, y: 0.5 } }];
  assert.deepEqual(names(areaSquares(createGrid(map), ...burst)), new Set(['A1', 'B1', 'C1']));
  assert.ok(names(areaSquares(createGrid(map, { doors: { 0: 'open' } }), ...burst)).has('E1'));
});

test('height counts: an area reaches only so far up, and high ground shelters what is behind it', () => {
  const tower = createGrid(drawnMap('...', { squares: { raised: { C1: 30 } } }));
  const covered = (area, placement, origin) => names(areaSquares(tower, area, origin, placement));
  assert.ok(!covered({ shape: 'sphere', size: 20 }, { point: { x: 0.5, y: 0.5 } }).has('C1'));
  assert.ok(covered({ shape: 'sphere', size: 35 }, { point: { x: 0.5, y: 0.5 } }).has('C1'));
  assert.ok(!covered({ shape: 'cylinder', size: 20, height: 20 }, { point: { x: 0.5, y: 0.5 } }).has('C1'));
  const hill = createGrid(drawnMap('.....', { squares: { raised: { C1: 20 } } }));
  assert.ok(!names(areaSquares(hill, { shape: 'sphere', size: 20 }, null, { point: { x: 0.5, y: 0.5 } })).has('E1'));
});

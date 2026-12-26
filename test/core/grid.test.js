import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createGrid, distance, drop, gridSettings, groundIn, parseSquare, pushBlocked, spaceForSize, squareName, standBlocked, stepBlocked, stepCost,
} from '../../src/core/grid.js';
import { at, drawnMap, forestRoad } from './drawn-map.js';

const open = (rows, columns) => Array(rows).fill('.'.repeat(columns)).join('\n');
const step = (grid, from, to, size) => stepBlocked(grid, at(from).position, at(to).position, size);
const cost = (grid, from, to, size, mover) => stepCost(grid, at(from).position, at(to).position, size, mover);

test('square names go both ways, past column Z too', () => {
  assert.deepEqual(parseSquare('H2'), { x: 7, y: 1 });
  for (const name of ['A1', 'Z9', 'AA10', 'AZ1', 'BA30']) assert.equal(squareName(parseSquare(name)), name);
  for (const bad of ['h2', 'H0', '2H', '']) assert.throws(() => parseSquare(bad), /isn't a square/);
});

test('distance counts squares, and a diagonal is 5 feet', () => {
  const grid = createGrid(drawnMap(Array(8).fill('........').join('\n')));
  assert.equal(distance(grid, at('A1'), at('B2')), 5);
  assert.equal(distance(grid, at('A1'), at('E5')), 20);
  assert.equal(distance(grid, at('A1'), at('H3')), 35);
  assert.equal(distance(grid, at('A1'), at('A1')), 0);
  // A Large creature is measured from its nearest square.
  assert.equal(distance(grid, at('A1', spaceForSize('large')), at('D1')), 10);
  assert.equal(cost(grid, 'A1', 'B2'), 5);
});

test('with height, distance is the larger of flat and up', () => {
  const map = drawnMap('....', { squares: { raised: { B1: 20 } } });
  assert.equal(distance(createGrid(map), at('A1'), at('B1')), 20);
  assert.equal(distance(createGrid(map), at('B1'), at('D1')), 20);
  assert.equal(distance(createGrid(map, { settings: { 'height.distance': 'flat' } }), at('A1'), at('B1')), 5);
  assert.equal(distance(createGrid(map), { ...at('D1'), altitude: 30 }, at('D1')), 30);
});

test('walls, their corners and the edge of the map stop a step', () => {
  const grid = createGrid(drawnMap(`
    ....
    .#..
    ....`));
  assert.match(step(grid, 'A2', 'B2'), /B2 is a wall/);
  assert.match(step(grid, 'A2', 'B1'), /cuts a wall's corner/);
  assert.match(step(grid, 'B1', 'C2'), /cuts a wall's corner/);
  assert.equal(step(grid, 'C1', 'D2'), null);
  assert.match(stepBlocked(grid, { x: 0, y: 0 }, { x: -1, y: 0 }), /off the map/);
  // A Large creature needs all four squares.
  assert.match(step(grid, 'C1', 'B1', 2), /B2 is a wall/);
  assert.equal(step(grid, 'C1', 'C2', 2), null);
});

test('a thin wall between two squares blocks movement across it, and an open door in it does not', () => {
  const map = drawnMap('....\n....\n....', {
    walls: [{ from: [2, 0], to: [2, 1], blocks: ['move', 'sight'] }, { from: [2, 2], to: [2, 3] }],
    doors: [{ from: [2, 1], to: [2, 2], state: 'closed' }],
  });
  const closed = createGrid(map);
  assert.match(step(closed, 'B1', 'C1'), /a wall is between B1 and C1/);
  assert.match(step(closed, 'B2', 'C2'), /a wall is between/);
  assert.match(step(closed, 'B1', 'C2'), /a wall is between/);
  assert.equal(step(closed, 'A1', 'B1'), null);
  const open = createGrid(map, { doors: { 0: 'open' } });
  assert.equal(step(open, 'B2', 'C2'), null);
  assert.match(step(open, 'B1', 'C1'), /a wall is between/);
  assert.match(step(open, 'B1', 'C2'), /a wall is between/, 'the door frame has corners');
});

test('a Large creature cannot stand astride a thin wall', () => {
  const grid = createGrid(drawnMap(open(4, 5), { walls: [{ from: [2, 0], to: [2, 2] }] }));
  assert.match(step(grid, 'B3', 'B2', 2), /a wall is between B2 and C2/);
  assert.equal(step(grid, 'B3', 'B2'), null);
  assert.equal(step(grid, 'A3', 'A2', 2), null, 'beside the wall');
  assert.match(standBlocked(grid, at('B1').position, 2), /a wall is between/);
});

test('sizes are read as stat blocks write them', () => {
  assert.equal(spaceForSize('Large'), 2);
  assert.equal(spaceForSize('Medium or Small'), 1);
  assert.throws(() => spaceForSize('big'), /isn't a creature size/);
});

test('a wall off the grid lines stops the steps it crosses, and those onto a centre it covers', () => {
  const grid = createGrid(drawnMap('...\n...', { walls: [{ from: [1.2, 0], to: [1.8, 1] }] }));
  assert.ok(step(grid, 'A1', 'B1'), 'it covers the centre of B1');
  assert.ok(step(grid, 'B1', 'C1'));
  assert.equal(step(grid, 'A2', 'B2'), null);
});

test('Difficult Terrain and climbing each cost extra', () => {
  const grid = createGrid(drawnMap('.~^.', { squares: { raised: { D1: 15 } } }));
  assert.equal(cost(grid, 'A1', 'B1'), 10);
  assert.equal(cost(grid, 'B1', 'A1'), 5, 'only the square entered counts');
  assert.equal(cost(grid, 'B1', 'C1'), 10, 'up 5 feet costs 5 extra');
  assert.equal(cost(grid, 'B1', 'C1', 1, { difficult: true }), 15);
  assert.equal(cost(grid, 'B1', 'C1', 1, { climbs: true }), 5);
  assert.equal(cost(grid, 'C1', 'D1'), 20, 'up 10 feet is 10 feet of climbing');
  assert.equal(cost(grid, 'D1', 'C1'), 20);
  assert.equal(cost(grid, 'B1', 'A1', 1, { times: 4 }), 20);
  assert.equal(cost(grid, 'C1', 'B1'), 10, 'down 5 feet costs nothing extra, but B1 is difficult');
  const climbing = createGrid(drawnMap('.^'), { settings: { 'height.down': 'climb' } });
  assert.equal(cost(climbing, 'B1', 'A1'), 10);
});

test('Fight 5: the wagon blocks movement, and the ridge costs 5 extra feet from row 3', () => {
  const grid = createGrid(forestRoad());
  assert.equal(cost(grid, 'H3', 'H2'), 10);
  assert.equal(cost(grid, 'H4', 'H3'), 5);
  assert.equal(cost(grid, 'E4', 'E3'), 10);
  for (const [from, to] of [['E4', 'F4'], ['H4', 'G4'], ['F5', 'F4'], ['E4', 'F5']]) {
    assert.ok(step(grid, from, to), `${from} to ${to}`);
  }
  assert.equal(step(grid, 'E5', 'F5'), null);
});

test('mistakes in a map or a setting are named', () => {
  assert.throws(() => createGrid(drawnMap('..', { squares: { difficult: ['C1'] } })), /C1 is outside the map/);
  assert.throws(() => createGrid(drawnMap('..', { squares: { raised: { A1: -5 } } })), /0 feet or more/);
  assert.throws(() => gridSettings({ 'area.sphere': 'oval' }), /The choices are: round, square/);
  assert.throws(() => gridSettings({ 'cover.metod': 'x' }), /no grid setting/);
});

test('crawling costs 1 extra foot a foot, and climbing or rough ground adds to that (p. 179)', () => {
  const grid = createGrid(drawnMap('...\n.^~\n...'));
  const cost = (from, to, how) => stepCost(grid, at(from).position, at(to).position, 1, how);
  assert.deepEqual([cost('A1', 'B1'), cost('A1', 'B1', { crawls: true })], [5, 10]);
  assert.deepEqual([cost('C1', 'C2'), cost('C1', 'C2', { crawls: true })], [10, 15]);
  assert.deepEqual([cost('B1', 'B2'), cost('B1', 'B2', { climbs: true }), cost('B1', 'B2', { crawls: true })], [10, 5, 15]);
});

test('a flyer pays for neither climbing nor the rough ground below it, but does where it lands', () => {
  const grid = createGrid(drawnMap('...\n.^~\n...'));
  const cost = (from, to) => stepCost(grid, from, to, 1, { flies: true });
  const up = (name, altitude) => ({ ...at(name).position, altitude });
  assert.equal(cost(up('C1', 5), up('C2', 5)), 5);
  assert.equal(cost(up('C1', 5), at('C2').position), 10);
  assert.equal(cost(at('B1').position, at('B2').position), 5);
  assert.equal(cost(up('A1', 0), up('A1', 5)), 5);
});

test('D33: a push stops where the ground rises, unless the setting differs', () => {
  const [low, high] = ['B1', 'B2'].map((name) => at(name).position);
  const map = drawnMap('...\n.^~\n...');
  assert.equal(pushBlocked(createGrid(map), low, high), true);
  assert.equal(pushBlocked(createGrid(map, { settings: { 'push.uphill': 'moved' } }), low, high), false);
  assert.equal(pushBlocked(createGrid(map), high, low), false);
  // D67: a pull has a setting of its own, and goes uphill.
  assert.equal(pushBlocked(createGrid(map), low, high, 1, 'pull'), false);
  assert.equal(pushBlocked(createGrid(map, { settings: { 'pull.uphill': 'blocked' } }), low, high, 1, 'pull'), true);
  assert.equal(drop(createGrid(map), high, low), 5);
});

test('D34: a creature 10 feet up passes over the wagon, but nobody comes down into it', () => {
  const up = (name, altitude) => ({ ...at(name).position, altitude });
  const grid = createGrid(forestRoad());
  assert.equal(stepBlocked(grid, up('F3', 10), up('F4', 10)), null);
  assert.equal(stepBlocked(grid, up('F4', 10), up('F5', 10)), null);
  assert.equal(stepBlocked(grid, up('E3', 10), up('F4', 10), 2), null, 'a Large one too, half over it');
  assert.ok(stepBlocked(grid, up('F3', 5), up('F4', 5)));
  assert.ok(stepBlocked(grid, up('F3', 5), up('F4', 10)), 'it has to be high enough before it crosses');
  assert.match(stepBlocked(grid, up('F4', 10), up('F4', 5)), /stands on F4/);
  assert.equal(stepBlocked(grid, up('F3', 10), up('F3', 5)), null, 'beside it is fine');
  // Someone who falls onto it can get down again, and nobody can climb in.
  assert.equal(stepBlocked(grid, up('F4', 0), up('F5', 0)), null);
  assert.ok(stepBlocked(grid, up('F5', 0), up('F4', 0)));
  assert.ok(stepBlocked(createGrid(forestRoad(), { settings: { 'barriers.flyOver': 'never' } }), up('F3', 10), up('F4', 10)));
});

test('D35: trees and windows stop flyers at any height', () => {
  const map = forestRoad();
  const grid = createGrid({ ...map, walls: map.walls.map((w) => ({ ...w, tall: true })) });
  const up = (name, altitude) => ({ ...at(name).position, altitude });
  for (const altitude of [0, 10, 60]) assert.ok(stepBlocked(grid, up('F3', altitude), up('F4', altitude)));
  assert.equal(grid.furniture.size, 0);
});

test('D34: walls still stop flyers, and a room with a window is not furniture', () => {
  const box = (last) => [[[1, 1], [3, 1]], [[3, 1], [3, 3]], [[3, 3], [1, 3]], [[1, 3], [1, 1], last]]
    .map(([from, to, blocks]) => ({ from, to, blocks: blocks ?? ['move', 'sight'] }));
  const grid = createGrid(drawnMap(open(4, 4), { walls: box(['move']) }));
  const up = (name, altitude) => ({ ...at(name).position, altitude });
  assert.ok(stepBlocked(grid, up('B1', 10), up('B2', 10)));
  assert.equal(stepBlocked(grid, up('B2', 10), up('B2', 5)), null);
  assert.equal(grid.furniture.size, 0);
  assert.deepEqual([...createGrid(forestRoad()).furniture], ['5,3', '6,3']);
});

test('plants grow where the map says so, and wherever there is a tree', () => {
  const some = createGrid(drawnMap('...', { squares: { trees: ['A1'], plants: ['B1'] } }));
  assert.deepEqual([[...some.trees], [...some.plants].sort()], [['0,0'], ['0,0', '1,0']]);
  assert.equal(createGrid(drawnMap('...\n...', { squares: { plants: 'all' } })).plants.size, 6);
  assert.equal(createGrid(drawnMap('...')).plants.size, 0);
  assert.equal(cost(some, 'B1', 'A1'), 5, 'the marks change nothing by themselves');
});

test('groundIn reports sunlight, water, running water, walls and inside, and respects depth and magical Darkness', () => {
  const map = drawnMap('....\n.#..', {
    squares: { sunlight: ['A1', 'C1'], water: ['C1', 'D1'], running: ['D1'] },
  });
  const grid = createGrid(map, { clouds: [{ squares: ['0,0'], level: 'heavy', magical: true }] });
  assert.deepEqual(groundIn(grid, at('A1').position), { sunlit: false, water: false, running: false, inside: false, wall: false, bare: false }, 'magical Darkness cancels sunlight');
  assert.deepEqual(groundIn(grid, at('B1').position), { sunlit: false, water: false, running: false, inside: false, wall: true, bare: false }, 'B1 is orthogonally adjacent to the solid pillar at B2');
  assert.deepEqual(groundIn(grid, at('C1').position), { sunlit: true, water: true, running: false, inside: false, wall: false, bare: true });
  assert.deepEqual(groundIn(grid, at('D1').position), { sunlit: false, water: true, running: true, inside: false, wall: false, bare: true });
  assert.deepEqual(groundIn(grid, at('B2').position), { sunlit: false, water: false, running: false, inside: true, wall: false, bare: false });
  assert.deepEqual(groundIn(grid, { ...at('C1').position, altitude: -5 }), { sunlit: false, water: false, running: false, inside: false, wall: false, bare: true }, 'underground is neither sunlit nor in water');
  const rock = groundIn(createGrid(drawnMap('..', { floor: 'rock' })), at('A1').position);
  assert.equal(rock.bare, true, 'no snow lies on rock, ice or water');
  const sunny = createGrid(drawnMap('..', { sunlight: true }));
  assert.equal(groundIn(sunny, at('A1').position).sunlit, true);
});

test('ice, rock, burrowing and burrow.under work in stepCost and stepBlocked', () => {
  const icy = createGrid(drawnMap('...', { squares: { ice: ['B1'] } }));
  assert.equal(cost(icy, 'A1', 'B1'), 10);
  assert.equal(cost(icy, 'A1', 'B1', 1, { on_ice: true }), 5);

  const rocky = createGrid(drawnMap('...', { floor: 'rock' }));
  const under = (name) => ({ ...at(name).position, altitude: -5 });
  assert.equal(stepCost(rocky, at('A1').position, under('A1'), 1, { burrows: 'half' }), 10);
  assert.equal(stepCost(rocky, under('A1'), under('B1'), 1, { burrows: 'half' }), 10);
  assert.equal(stepCost(rocky, under('A1'), under('B1'), 1, { burrows: 'full' }), 5);

  const wallMap = drawnMap('...', { walls: [{ from: [1, 0], to: [1, 1], blocks: ['move', 'sight'] }] });
  assert.equal(stepBlocked(createGrid(wallMap), under('A1'), under('B1'), 1, { burrows: 'full' }), null);
  assert.ok(stepBlocked(createGrid(wallMap, { settings: { 'burrow.under': 'nothing' } }), under('A1'), under('B1'), 1, { burrows: 'full' }));
});

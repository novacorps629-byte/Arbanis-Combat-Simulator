// Tests for P42 map marking: the format builder produces maps the simulator can run.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMap, setupFor, squareName, squareAt } from '../../src/run/mark-map.js';
import { checkMap, checkSetup } from '../../src/run/formats.js';

test('square names round-trip', () => {
  assert.equal(squareName(0, 0), 'A1');
  assert.equal(squareName(2, 6), 'C7');
  assert.equal(squareName(25, 0), 'Z1');
  assert.equal(squareName(26, 0), 'AA1');
  assert.deepEqual(squareAt('C7'), { x: 2, y: 6 });
  assert.equal(squareAt('nope'), null);
});

test('a marked map with walls, doors, difficult, cover, height and tall passes the checker', () => {
  const { map, problems } = buildMap({
    id: 'test-barn',
    name: 'Test Barn',
    size: [12, 8],
    light: 'bright',
    walls: [
      { from: [0, 0], to: [12, 0], blocks: ['move', 'sight'] },
      { from: [4, 2], to: [6, 2], blocks: ['move'], tall: true }, // D35 tree or window
    ],
    doors: [{ from: [6, 0], to: [7, 0], state: 'closed' }],
    difficult: ['C4', 'C5'],
    cover: { F4: 'half', G5: 'three-quarters' },
    raised: { H1: 5 },
    picture: { file: 'test-barn.webp', pixelsPerSquare: 100, offset: [0, 0] },
  });
  assert.deepEqual(problems, [], 'checker problems: ' + problems.join('; '));
  assert.equal(map.id, 'test-barn');
  assert.equal(map.type, 'map');
  assert.deepEqual(map.size, [12, 8]);
  assert.equal(map.walls.length, 2);
  assert.equal(map.walls[1].tall, true);
  assert.equal(map.doors[0].state, 'closed');
  assert.deepEqual(map.squares.difficult, ['C4', 'C5']);
  assert.equal(map.squares.cover.F4, 'half');
  assert.equal(map.squares.raised.H1, 5);
  assert.equal(map.picture.pixelsPerSquare, 100);
  // The real checker also accepts it.
  assert.deepEqual(checkMap(map), []);
});

test('a setup stub for a marked map is valid enough to name the map', () => {
  const { map } = buildMap({
    id: 'my-map',
    name: 'My Map',
    size: [20, 12],
    walls: [{ from: [0, 0], to: [20, 0], blocks: ['move', 'sight'] }],
  });
  const setup = setupFor(map, {
    party: [{ use: 'halvard', at: 'C3' }],
    enemies: [{ use: 'bandit', at: 'O3' }],
  });
  assert.equal(setup.map, 'my-map');
  assert.equal(setup.type, 'setup');
  assert.equal(setup.sides.length, 2);
  // checkSetup needs known maps; we only check the shape here.
  assert.equal(setup.sides[0].members[0].use, 'halvard');
});

test('bad size is reported and does not pretend to be valid', () => {
  const { problems } = buildMap({ id: 'bad', size: [0, 10] });
  assert.ok(problems.length > 0);
});

test('tall defaults off, door defaults closed, blocks default to move and sight', () => {
  const { map, problems } = buildMap({
    id: 'plain',
    name: 'Plain',
    size: [5, 5],
    walls: [{ from: [1, 1], to: [3, 1] }],
    doors: [{ from: [3, 1], to: [4, 1] }],
  });
  assert.deepEqual(problems, []);
  assert.equal(map.walls[0].tall, undefined);
  assert.deepEqual(map.walls[0].blocks, ['move', 'sight']);
  assert.equal(map.doors[0].state, 'closed');
});

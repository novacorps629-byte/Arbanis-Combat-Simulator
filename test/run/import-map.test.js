// Tests for importing virtual tabletop maps (P15).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromUvtt, fromPicture } from '../../src/run/import-map.js';
import { createGrid, stepBlocked } from '../../src/core/grid.js';
import { look } from '../../src/core/sight.js';

const sample = {
  resolution: {
    map_origin: { x: 1, y: 2 },
    map_size: { x: 10, y: 8 },
    pixels_per_grid: 102.4,
  },
  line_of_sight: [
    [[1, 2], [1, 4], [3, 4]], // becomes walls from (0,0)-(0,2) and (0,2)-(2,2)
  ],
  objects_line_of_sight: [
    [[4, 2], [5, 2]], // furniture at (3,0)-(4,0)
  ],
  portals: [
    { bounds: [{ x: 2, y: 3 }, { x: 3, y: 3 }], closed: true }, // door at (1,1)-(2,1)
    { bounds: [{ x: 6, y: 2 }, { x: 7, y: 2 }], closed: false }, // window at (5,0)-(6,0)
  ],
  lights: [
    { position: { x: 5.5, y: 4.5 }, range: 4, color: '#ffaa00' }, // at (4.5, 2.5), range 20 feet
  ],
  image: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
};

test('a small .dd2vtt with non-zero origin gives the right walls, door, window and light', () => {
  const { map, notes } = fromUvtt(sample, 'test-barn');
  assert.equal(map.id, 'test-barn');
  assert.deepEqual(map.size, [10, 8]);
  assert.equal(map.picture.pixelsPerSquare, 102.4);
  assert.deepEqual(map.picture.offset, [-102.4, -204.8]);

  assert.equal(map.walls.length, 4); // 2 solid + 1 furniture + 1 window
  const solid = map.walls.filter((w) => w.blocks.includes('sight'));
  assert.equal(solid.length, 2);
  assert.deepEqual(solid[0].from, [0, 0]);
  assert.deepEqual(solid[0].to, [0, 2]);

  const furniture = map.walls.find((w) => w.blocks.length === 1 && !w.tall);
  assert.deepEqual(furniture.from, [3, 0]);
  assert.deepEqual(furniture.to, [4, 0]);

  const window = map.walls.find((w) => w.tall);
  assert.deepEqual(window.from, [5, 0]);
  assert.deepEqual(window.to, [6, 0]);
  assert.deepEqual(window.blocks, ['move']);

  assert.equal(map.doors.length, 1);
  assert.deepEqual(map.doors[0].from, [1, 1]);
  assert.equal(map.doors[0].state, 'closed');

  assert.equal(map.lights.length, 1);
  assert.deepEqual(map.lights[0].at, [4.5, 2.5]);
  assert.equal(map.lights[0].bright, 10);
  assert.equal(map.lights[0].dim, 20);

  assert.ok(notes.some((n) => /Difficult Terrain/.test(n)));
});

test('files with each of the three endings load the same way', () => {
  for (const ending of ['.uvtt', '.dd2vtt', '.df2vtt']) {
    const { map } = fromUvtt(sample, `map${ending}`);
    assert.equal(map.size[0], 10);
    assert.equal(map.walls.length, 4);
  }
});

test('a plain 30 by 20 picture at 102.4 pixels per square lines up with the grid', () => {
  const { map } = fromPicture({
    name: 'plain',
    file: 'plain.webp',
    pixelsPerSquare: 102.4,
    width: 30 * 102.4,
    height: 20 * 102.4,
  });
  assert.deepEqual(map.size, [30, 20]);
  assert.equal(map.picture.pixelsPerSquare, 102.4);
  assert.deepEqual(map.picture.offset, [0, 0]);
});

test('a creature cannot walk or see through an imported wall and can use an opened door', () => {
  const { map } = fromUvtt(sample, 'test');
  // Wall from (0,0) to (0,2) blocks left-right across x=0
  const grid = createGrid(map);
  assert.ok(stepBlocked(grid, { x: 0, y: 1 }, { x: 1, y: 1 }), 'wall blocks the step');
  // Door closed blocks
  assert.ok(stepBlocked(grid, { x: 1, y: 1 }, { x: 2, y: 1 }), 'closed door blocks');
  // Opened door allows
  const open = createGrid(map, { doors: { 0: 'open' } });
  assert.equal(stepBlocked(open, { x: 1, y: 1 }, { x: 2, y: 1 }), null, 'opened door allows');
  // Window blocks movement but not sight
  assert.ok(stepBlocked(grid, { x: 5, y: 0 }, { x: 6, y: 0 }), 'window blocks movement');
  // Sight: a solid wall blocks, window does not
  const eyes = { position: { x: 0, y: 1 }, size: 1 };
  const beyondWall = { position: { x: 1, y: 1 }, size: 1 };
  const beyondWindow = { position: { x: 6, y: 0 }, size: 1 };
  assert.equal(look(grid, eyes, {}, beyondWall).sees, false);
  assert.equal(look(grid, eyes, {}, beyondWindow).sees, true);
});

test('a broken file gives a clear error', () => {
  assert.throws(() => fromUvtt({ resolution: {} }, 'bad'), /missing resolution/);
  assert.throws(() => fromUvtt(null, 'bad'), /not valid Universal VTT/);
  assert.throws(() => fromPicture({ name: 'x', file: 'x.png' }), /Give the size/);
});

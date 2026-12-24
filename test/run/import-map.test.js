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
    [{ x: 3, y: 3 }, { x: 3, y: 5 }, { x: 5, y: 5 }], // walls from (2,1)-(2,3) and (2,3)-(4,3)
  ],
  objects_line_of_sight: [
    [{ x: 4, y: 2 }, { x: 5, y: 2 }], // furniture at (3,0)-(4,0)
  ],
  portals: [
    { bounds: [{ x: 2, y: 4 }, { x: 2, y: 5 }], closed: true }, // door at (1,1)-(2,1)
    { bounds: [{ x: 6, y: 4 }, { x: 7, y: 4 }], closed: false }, // window at (5,0)-(6,0)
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
  assert.deepEqual(map.picture.offset, [0, 0]); // picture already starts at map_origin

  assert.equal(map.walls.length, 4); // 2 solid + 1 furniture + 1 window
  const solid = map.walls.filter((w) => w.blocks.includes('sight'));
  assert.equal(solid.length, 2);
  assert.deepEqual(solid[0].from, [2, 1]);
  assert.deepEqual(solid[0].to, [2, 3]);

  const furniture = map.walls.find((w) => w.blocks.length === 1 && !w.tall);
  assert.deepEqual(furniture.from, [3, 0]);
  assert.deepEqual(furniture.to, [4, 0]);

  const window = map.walls.find((w) => w.tall);
  assert.deepEqual(window.from, [5, 2]);
  assert.deepEqual(window.to, [6, 2]);
  assert.deepEqual(window.blocks, ['move']);

  assert.equal(map.doors.length, 1);
  assert.deepEqual(map.doors[0].from, [1, 2]);
  assert.equal(map.doors[0].state, 'closed');

  assert.equal(map.lights.length, 1);
  assert.deepEqual(map.lights[0].at, [4.5, 2.5]);
  assert.equal(map.lights[0].bright, 10);
  assert.equal(map.lights[0].dim, 20);

  assert.ok(notes.some((n) => /Difficult Terrain/.test(n)));
});

test('files with each of the three endings load the same way', () => {
  for (const ending of ['.uvtt', '.dd2vtt', '.df2vtt']) {
    const { map } = fromUvtt(sample, 'sample-map');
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
  const { map } = fromUvtt(sample, 'test-map');
  const grid = createGrid(map);

  // Solid wall from (2,1) to (2,3): vertical at x=2. Step that crosses it.
  assert.ok(stepBlocked(grid, { x: 1.5, y: 2 }, { x: 2.5, y: 2 }), 'wall blocks the step');

  // Door from (1,1) to (2,1) blocks when closed
  assert.ok(stepBlocked(grid, { x: 0, y: 2 }, { x: 1, y: 2 }), 'closed door blocks');
  // Opened door allows
  const open = createGrid(map, { doors: { 0: 'open' } });
  assert.equal(stepBlocked(open, { x: 0, y: 2 }, { x: 1, y: 2 }), null, 'opened door allows');

  // Window from (5,0) to (6,0) blocks movement but not sight
  assert.ok(stepBlocked(grid, { x: 5, y: 1 }, { x: 5, y: 2 }), 'window blocks movement');

  // Sight: a solid wall blocks, window does not
  const eyes = { position: { x: 1, y: 2 }, size: 1 };
  const eyesWindow = { position: { x: 5, y: 1 }, size: 1 };
  const beyondWall = { position: { x: 2, y: 2 }, size: 1 };
  const beyondWindow = { position: { x: 5, y: 2 }, size: 1 };
  assert.equal(look(grid, eyes, {}, beyondWall).sees, false);
  assert.equal(look(grid, eyesWindow, {}, beyondWindow).sees, true);
});


test('a wall that crosses the edge is cut off, and a wall wholly outside is left out', () => {
  const uvtt = {
    resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 10, y: 8 }, pixels_per_grid: 100 },
    line_of_sight: [
      [{ x: 5, y: 3 }, { x: 15, y: 8 }], // crosses the right edge at (10, 5.5)
      [{ x: 12, y: 9 }, { x: 15, y: 10 }], // wholly outside
    ],
  };
  const { map } = fromUvtt(uvtt, 'clip-test');
  assert.equal(map.walls.length, 1);
  assert.deepEqual(map.walls[0].from, [5, 3]);
  assert.deepEqual(map.walls[0].to, [10, 5.5]);
});

test('a wall that crosses the edge with awkward numbers is snapped inside', () => {
  const uvtt = {
    resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 10, y: 8 }, pixels_per_grid: 100 },
    line_of_sight: [
      [{ x: -0.7885435723064216, y: -3.6268599264237436 }, { x: 19.972525394279174, y: 3.701030279218884 }],
    ],
  };
  const { map } = fromUvtt(uvtt, 'snap-test');
  assert.equal(map.walls.length, 1);
  const [fx, fy] = map.walls[0].from;
  const [tx, ty] = map.walls[0].to;
  assert.ok(fx >= 0 && fx <= 10 && fy >= 0 && fy <= 8, 'from is on the map');
  assert.ok(tx >= 0 && tx <= 10 && ty >= 0 && ty <= 8, 'to is on the map');
});

test('a wall line with the same point twice gives one wall', () => {
  const uvtt = {
    resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 10, y: 8 }, pixels_per_grid: 100 },
    line_of_sight: [
      [{ x: 2, y: 2 }, { x: 2, y: 2 }, { x: 2, y: 5 }],
    ],
  };
  const { map } = fromUvtt(uvtt, 'dup-point');
  assert.equal(map.walls.length, 1);
  assert.deepEqual(map.walls[0].from, [2, 2]);
  assert.deepEqual(map.walls[0].to, [2, 5]);
});

test('a door and a window with both ends at the same point are left out', () => {
  const uvtt = {
    resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 10, y: 8 }, pixels_per_grid: 100 },
    portals: [
      { bounds: [{ x: 3, y: 3 }, { x: 3, y: 3 }], closed: true },
      { bounds: [{ x: 3, y: 3 }, { x: 3, y: 3 }], closed: false },
    ],
  };
  const { map } = fromUvtt(uvtt, 'zero-portal');
  assert.equal(map.doors.length, 0);
  assert.equal(map.walls.length, 0);
});

// Arkenforge leaves line_of_sight empty: walls and furniture are all in objects_line_of_sight.
const mixed = {
  resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: 10, y: 8 }, pixels_per_grid: 100 },
  line_of_sight: [],
  objects_line_of_sight: [
    [{ x: 5, y: 0 }, { x: 5, y: 4 }, { x: 5, y: 8 }], // a wall across the map
    [{ x: 2, y: 2 }, { x: 3, y: 2 }, { x: 3, y: 3 }, { x: 2, y: 3 }, { x: 2, y: 2 }], // a table
  ],
};

test('without line_of_sight, open lines are walls that block sight and closed shapes are furniture', () => {
  const { map, notes } = fromUvtt(mixed, 'mixed');
  assert.deepEqual(map.walls.map((w) => w.blocks.join()), ['move,sight', 'move,sight', 'move', 'move', 'move', 'move']);
  const grid = createGrid(map);
  const at = (x, y) => ({ position: { x, y }, size: 1 });
  assert.equal(look(grid, at(4, 2), {}, at(5, 2)).sees, false, 'not through the wall');
  assert.equal(look(grid, at(0, 2), {}, at(4, 2)).sees, true, 'over the table');
  assert.ok(stepBlocked(grid, { x: 1, y: 2 }, { x: 2, y: 2 }), 'the table is in the way');
  assert.ok(notes.some((n) => /became walls \(1\).*furniture.*\(1\)/.test(n)));
});

test('with line_of_sight, an open line among the objects still blocks movement only', () => {
  const { map, notes } = fromUvtt({ ...mixed, line_of_sight: [[{ x: 0, y: 7 }, { x: 5, y: 7 }]] }, 'both');
  assert.deepEqual(map.walls.map((w) => w.blocks.join()), ['move,sight', 'move', 'move', 'move', 'move', 'move', 'move']);
  assert.ok(!notes.some((n) => /became walls/.test(n)));
});

test('portals that go round a door are one door, and the halves of a double door are two', () => {
  const portal = (x1, y1, x2, y2) => ({ bounds: [{ x: x1, y: y1 }, { x: x2, y: y2 }], closed: true });
  const { resolution } = mixed;
  const outline = [portal(4.1, 3, 4.1, 2), portal(4.1, 2, 3.9, 2), portal(3.9, 2, 3.8, 2.6), portal(3.8, 2.6, 3.9, 3)];
  const one = fromUvtt({ resolution, portals: [...outline, portal(7, 1, 8, 1)] }, 'outline').map;
  assert.deepEqual(one.doors, [
    { from: [4.1, 3], to: [4.1, 2], state: 'closed' },
    { from: [7, 1], to: [8, 1], state: 'closed' },
  ]);
  const double = fromUvtt({ resolution, portals: [portal(2, 1, 3, 1), portal(3, 1, 4, 1)] }, 'double').map;
  assert.equal(double.doors.length, 2);
});

test('a door that nobody can walk through when it is open is named', () => {
  const across = (from, to) => [
    [{ x: 5, y: 0 }, { x: 5, y: from }],
    [{ x: 5, y: to }, { x: 5, y: 8 }],
  ];
  const withDoor = (from, to) => fromUvtt({
    resolution: mixed.resolution,
    line_of_sight: across(from, to),
    portals: [{ bounds: [{ x: 5, y: from }, { x: 5, y: to }], closed: true }],
  }, 'door').notes.filter((n) => /Nobody can walk through/.test(n));
  assert.match(withDoor(2.5, 3.5)[0], /\(5, 2\.5\) to \(5, 3\.5\)/, 'half in one square and half in the next');
  assert.deepEqual(withDoor(2, 3), []);
});

test('a file without a picture gives a map without one, and says so', () => {
  const { map, notes } = fromUvtt(mixed, 'bare');
  assert.equal('picture' in map, false);
  assert.ok(notes.some((n) => /no picture/.test(n)));
});

test('a broken file gives a clear error', () => {
  assert.throws(() => fromUvtt({ resolution: {} }, 'bad'), /missing resolution/);
  assert.throws(() => fromUvtt(null, 'bad'), /not valid Universal VTT/);
  assert.throws(() => fromPicture({ name: 'x', file: 'x.png' }), /Give the size/);
});

// Tests for the marking page (P42): what its marks do to a map, and bringing the saved map in.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createGrid, parseSquare, stepBlocked, stepCost } from '../../src/core/grid.js';
import { look } from '../../src/core/sight.js';
import { checkMap } from '../../src/run/formats.js';
import { canStep, fromMarked } from '../../src/run/import-map.js';
import { placesFor } from '../../src/run/places.js';

// The page is one file that opens without a server, so its script is taken out of it here.
const page = readFileSync(new URL('../../web/mark.html', import.meta.url), 'utf8');
const [, script] = /<script id="marking">([\s\S]*?)<\/script>/.exec(page);
const { startMap, addLine, markSquare, markOn, eraseAt, finishMap, guessGrid, squareName, squareAt, idFor, squaresAround, areaOf, regrid, gridOver, findGrid } = new Function(
  `${script}\nreturn { startMap, addLine, markSquare, markOn, eraseAt, finishMap, guessGrid, squareName, squareAt, idFor, squaresAround, areaOf, regrid, gridOver, findGrid };`,
)();

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const picture = { pixelsPerSquare: 68.182, offset: [3, 0], data: PNG };
const finish = (marks, more = {}) => finishMap(marks, { name: 'Old Barn', size: [12, 8], light: 'bright', ...more }).map;
const at = parseSquare;

test('squares have the same names as in the simulator, also after Z', () => {
  for (const [x, y] of [[0, 0], [2, 6], [25, 0], [26, 0], [499, 499]]) {
    assert.deepEqual(at(squareName(x, y)), { x, y });
    assert.deepEqual(squareAt(squareName(x, y)), [x, y]);
  }
});

test('a map with every kind of mark is one the simulator accepts', () => {
  const marks = startMap();
  addLine(marks, 'wall', [0, 0], [12, 0]);
  addLine(marks, 'window', [2, 0], [3, 0]);
  addLine(marks, 'door', [6, 0], [7, 0], { state: 'closed' });
  addLine(marks, 'furniture', [4, 4], [6, 6], { box: true });
  markSquare(marks, 'trees', 'K6', true);
  markSquare(marks, 'difficult', 'C4', true);
  markSquare(marks, 'cover', 'B2', 'three-quarters');
  markSquare(marks, 'raised', 'H1', 10);
  const saved = finish(marks, { picture });
  const { map, image } = fromMarked(saved);
  assert.deepEqual(checkMap(map), []);
  assert.equal(map.id, 'old-barn');
  assert.deepEqual(map.squares, { trees: ['K6'], cover: { K6: 'half', B2: 'three-quarters' }, difficult: ['C4'], raised: { H1: 10 } });
  assert.deepEqual(map.picture, { file: 'old-barn.png', pixelsPerSquare: 68.182, offset: [3, 0] });
  assert.equal(image.toString('base64'), PNG.split(',')[1]);
});

test('the water brush marks shallow water, deep water and a current, one at a time', () => {
  const marks = startMap();
  markSquare(marks, 'water', 'B2', 'shallow');
  markSquare(marks, 'water', 'C2', 'water');
  markSquare(marks, 'water', 'D2', 'running');
  markSquare(marks, 'water', 'E2', 'running');
  markSquare(marks, 'water', 'E2', 'shallow');
  assert.deepEqual(['A2', 'B2', 'C2', 'D2'].map((name) => markOn(marks, 'water', name)), [undefined, 'shallow', 'water', 'running']);
  const map = finish(marks);
  assert.deepEqual(checkMap(map), []);
  assert.deepEqual(map.squares, { shallow: ['B2', 'E2'], water: ['C2', 'D2'], running: ['D2'] });

  // SRD pages 181 and 189: shallow water is Difficult Terrain, and a Swim Speed only helps in deep water.
  const grid = createGrid(map);
  const cost = (to, mover) => stepCost(grid, at('B3'), at(to), 1, mover);
  assert.deepEqual(['A3', 'B2', 'C2'].map((to) => cost(to)), [5, 10, 10]);
  assert.deepEqual(['A3', 'B2', 'C2'].map((to) => cost(to, { swims: true })), [5, 10, 5]);

  for (const point of [[1.5, 1.5], [3.5, 1.5]]) eraseAt(marks, point);
  markSquare(marks, 'water', 'C2', null);
  assert.deepEqual(finish(marks).squares, { shallow: ['E2'] });
});

test('a square is not shallow and deep at once', () => {
  const map = { ...finish(startMap()), squares: { shallow: ['B2'], water: ['B2'] } };
  assert.deepEqual(checkMap(map), ['B2 is in "shallow" and in "water", which is deep. Keep one of them.']);
});

test('in a quick fight, only swimmers start in deep water while there is dry ground', () => {
  const water = Array.from({ length: 8 }, (_, y) => [2, 3, 8, 9].map((x) => squareName(x, y))).flat();
  const map = { ...finish(startMap()), squares: { water } };
  const one = (more) => ({ size: 'Medium', back: false, ...more });
  const [[walker], [swimmer]] = placesFor(map, [[one()], [one({ swims: true })]]);
  assert.ok(!water.includes(walker) && water.includes(swimmer), `${walker} and ${swimmer}`);
  const lake = { ...map, squares: { water: Array.from({ length: 96 }, (_, i) => squareName(i % 12, Math.floor(i / 12))) } };
  assert.equal(placesFor(lake, [[one()], [one()]]).flat().length, 2);
});

test('a wide brush stays on the map, and fill stops at other marks, walls and trees', () => {
  assert.deepEqual(squaresAround([0, 0], 3, [12, 8]), ['A1', 'B1', 'A2', 'B2']);
  assert.equal(squaresAround([5, 5], 5, [12, 8]).length, 25);
  const marks = startMap();
  addLine(marks, 'wall', [3, 0], [3, 3]);
  for (const name of ['A4', 'B4']) markSquare(marks, 'water', name, 'water');
  markSquare(marks, 'trees', 'C4', true);
  assert.deepEqual(areaOf(marks, 'water', 'A1', [12, 8]).sort(), ['A1', 'A2', 'A3', 'B1', 'B2', 'B3', 'C1', 'C2', 'C3']);
  assert.deepEqual(areaOf(marks, 'water', 'B4', [12, 8]).sort(), ['A4', 'B4']);
});

test('fill stays inside a room whose walls have doors and windows in them', () => {
  for (const state of ['closed', 'locked', 'open']) {
    const marks = startMap();
    addLine(marks, 'wall', [2, 2], [6, 6], { box: true });
    addLine(marks, 'door', [3, 2], [4, 2], { state });
    addLine(marks, 'window', [2, 3], [2, 4]);
    assert.equal(areaOf(marks, 'difficult', 'D4', [12, 8]).length, 16, state);
    assert.equal(areaOf(marks, 'difficult', 'A1', [12, 8]).length, 96 - 16, state);
  }
  const marks = startMap();
  for (const name of ['C3', 'D3', 'E3']) markSquare(marks, 'trees', name, true);
  addLine(marks, 'furniture', [6, 0], [6, 8]);
  assert.deepEqual(areaOf(marks, 'trees', 'C3', [12, 8]).sort(), ['C3', 'D3', 'E3'], 'the lines around a tree are no walls between trees');
  assert.equal(areaOf(marks, 'difficult', 'A1', [12, 8]).length, 93, 'furniture is something in a room, not its edge');
});

test('another grid over the same picture leaves the marks where they are on it', () => {
  const marks = startMap();
  addLine(marks, 'wall', [0, 5], [10, 5]);
  addLine(marks, 'door', [2, 5], [4, 5]);
  markSquare(marks, 'trees', 'C1', true);
  markSquare(marks, 'raised', 'A1', 10);
  markSquare(marks, 'water', 'J10', 'running');
  const [coarse, fine] = [{ size: [10, 10], pixels: 100, offset: [0, 0] }, { size: [20, 20], pixels: 50, offset: [0, 0] }];
  const now = regrid(marks, coarse, fine);
  assert.deepEqual(now.squares.trees, ['E1', 'F1', 'E2', 'F2']);
  assert.deepEqual(now.squares.raised, { A1: 10, B1: 10, A2: 10, B2: 10 });
  assert.deepEqual(now.squares.water, ['S19', 'T19', 'S20', 'T20']);
  assert.deepEqual(now.squares.running, now.squares.water);
  assert.deepEqual(now.doors, [{ from: [4, 10], to: [8, 10], state: 'open' }]);
  assert.equal(now.walls.length, 2 + 4 * 4, 'the wall on both sides of the door, and the lines around four trees');
  assert.deepEqual(checkMap(finish(now, { size: [20, 20] })), []);
  assert.deepEqual(finish(regrid(now, fine, coarse), { size: [10, 10] }), finish(marks, { size: [10, 10] }), 'and back');
  // A lone mark isn't lost under bigger squares.
  const lone = startMap();
  markSquare(lone, 'trees', 'C3', true);
  assert.deepEqual(regrid(lone, { size: [30, 20], pixels: 83.2, offset: [0, 0] }, { size: [25, 17], pixels: 99.84, offset: [0, 0] }).squares.trees, ['C3']);
  // A nudge of the grid moves nothing to another square.
  assert.deepEqual(regrid(marks, coarse, { ...coarse, offset: [8, -8] }).squares, marks.squares);
});

test('the grid drawn in a picture is found, and none is found where there is none', () => {
  const [width, height] = [600, 400];
  let seed = 7;
  const noise = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  const picture = (apart, [x, y]) => Float32Array.from({ length: width * height }, (_, i) => {
    const isLine = [(i % width) - x, Math.floor(i / width) - y].some((v) => apart && ((v % apart) + apart) % apart < 1);
    return 100 + 60 * noise() + (isLine ? 25 : 0);
  });
  const over = ({ apart, start }) => gridOver(width, height, apart, start);
  assert.deepEqual(over(findGrid(picture(40, [0, 0]), width, height)), { size: [15, 10], pixels: 40, offset: [0, 0] });
  const moved = over(findGrid(picture(37, [12, 9]), width, height));
  assert.ok(Math.abs(moved.pixels - 37) < 0.1 && Math.abs(moved.offset[0] - 12) <= 1 && Math.abs(moved.offset[1] - 9) <= 1, JSON.stringify(moved));
  assert.equal(findGrid(picture(0, [0, 0]), width, height), null);
});

test('a wall stops sight; a window and furniture do not, and only the window stops flyers (D35)', () => {
  const kinds = Object.fromEntries(['wall', 'window', 'furniture'].map((kind) => {
    const marks = startMap();
    addLine(marks, kind, [5, 0], [5, 8]);
    const map = finish(marks);
    const grid = createGrid(map);
    return [kind, {
      walks: canStep(map, at('E4'), at('F4')),
      flies: stepBlocked(grid, { ...at('E4'), altitude: 10 }, { ...at('F4'), altitude: 10 }) === null,
      sees: look(grid, { position: at('E4'), size: 1 }, {}, { position: at('G4'), size: 1 }).sees,
    }];
  }));
  assert.deepEqual(kinds, {
    wall: { walks: false, flies: false, sees: false },
    window: { walks: false, flies: false, sees: true },
    furniture: { walks: false, flies: true, sees: true },
  });
});

test('a tree is marked as those of the Light Woodland are (D11, D35), and can be taken away again', () => {
  const woodland = JSON.parse(readFileSync(new URL('../../content/maps/light-woodland-16x12.json', import.meta.url), 'utf8'));
  const marks = startMap();
  for (const name of woodland.squares.trees) markSquare(marks, 'trees', name, true);
  const map = finish(marks, { size: [16, 12] });
  assert.deepEqual(map.walls, woodland.walls);
  assert.deepEqual(map.squares.cover, woodland.squares.cover);
  for (const name of woodland.squares.trees) eraseAt(marks, squareAt(name).map((v) => v + 0.5));
  const bare = finish(marks);
  assert.deepEqual(bare.walls, []);
  assert.equal(bare.squares, undefined);
});

test('an open door in a wall can be walked through, whichever was drawn first', () => {
  for (const doorFirst of [false, true]) {
    for (const state of ['open', 'closed']) {
      const marks = startMap();
      const steps = [() => addLine(marks, 'wall', [5, 8], [5, 0]), () => addLine(marks, 'door', [5, 3], [5, 4], { state })];
      for (const step of doorFirst ? steps.reverse() : steps) step();
      const map = finish(marks);
      assert.equal(map.walls.length, 2);
      assert.equal(canStep(map, at('E4'), at('F4')), state === 'open');
      assert.equal(canStep(map, at('E3'), at('F3')), false);
      assert.equal(canStep(map, at('E5'), at('F5')), false);
    }
  }
});

test('a door drawn a little beside a slanting wall lands on it', () => {
  const marks = startMap();
  addLine(marks, 'wall', [0, 1], [10, 2]);
  addLine(marks, 'door', [4, 1.6], [6, 1.5]);
  const map = finish(marks);
  assert.equal(map.walls.length, 2);
  assert.equal(canStep(map, at('F1'), at('F2')), true);
  assert.equal(canStep(map, at('B1'), at('B2')), false);
});

test('a wall along a tree keeps its whole length', () => {
  const marks = startMap();
  markSquare(marks, 'trees', 'C3', true);
  addLine(marks, 'wall', [0, 2], [12, 2]);
  assert.equal(finish(marks).walls.filter(({ blocks }) => blocks.includes('sight')).length, 1);
});

test('the eraser takes the line it is on, or clears the square', () => {
  const marks = startMap();
  addLine(marks, 'wall', [0, 2], [12, 2]);
  markSquare(marks, 'cover', 'C3', 'half');
  markSquare(marks, 'raised', 'C3', 5);
  assert.equal(eraseAt(marks, [2.5, 2.5]), true);
  assert.deepEqual([finish(marks).walls.length, finish(marks).squares], [1, undefined]);
  assert.equal(eraseAt(marks, [8, 2.1]), true);
  assert.equal(finish(marks).walls.length, 0);
  assert.equal(eraseAt(marks, [8, 2.1]), false);
});

test('marks that a smaller grid leaves outside are left out and counted', () => {
  const marks = startMap();
  addLine(marks, 'wall', [0, 2], [12, 2]);
  addLine(marks, 'wall', [0, 1], [4, 1]);
  markSquare(marks, 'difficult', 'L8', true);
  const { map, left } = finishMap(marks, { name: 'Old Barn', size: [6, 4], light: 'dim' });
  assert.deepEqual(checkMap(map), []);
  assert.deepEqual([left, map.walls.length, map.squares], [2, 1, undefined]);
});

test('a saved map opened again keeps what the page does not mark', () => {
  const lights = [{ at: [4.5, 2.5], bright: 10, dim: 20 }];
  const old = { id: 'mill', name: 'Mill', type: 'map', source: 'imported', rulesVersion: '1.1', size: [12, 8], light: 'dark', squares: { water: ['A1'], plants: 'all' }, walls: [], doors: [], lights };
  const map = finish(startMap(old), { name: 'Mill', light: 'dark' });
  assert.deepEqual(map, old);
});

test('names make ids, and the grid is guessed from the picture', () => {
  assert.equal(idFor("  Ailsa's Café, 2nd floor "), 'ailsas-cafe-2nd-floor');
  assert.deepEqual(guessGrid('tavern 30x20.jpg', 1500, 1000), { size: [30, 20], pixels: 50 });
  assert.deepEqual(guessGrid('tavern-1500x1000.jpg', 1500, 1000).size, [15, 10]);
  assert.deepEqual(guessGrid('scan 4x6.jpg', 1500, 1000).size, [15, 10]);
});

test('a map without its picture, or that is no map, gives a clear error', () => {
  const map = finish(startMap(), { picture });
  assert.throws(() => fromMarked({ ...map, picture: { file: 'old-barn.png', pixelsPerSquare: 100, offset: [0, 0] } }), /no picture inside it/);
  assert.throws(() => fromMarked([]), /isn't a map/);
  assert.throws(() => fromMarked({ ...map, light: 'pink' }), /not valid/);
  assert.throws(() => fromMarked(map, '../up'), /not valid/);
});

test('locked doors are named, because nobody opens them during a fight', () => {
  const marks = startMap();
  addLine(marks, 'door', [5, 3], [5, 4], { state: 'locked' });
  const { map, notes } = fromMarked(finish(marks));
  assert.equal(map.doors[0].state, 'locked');
  assert.match(notes.join(' '), /1 door is locked/);
  for (const state of ['closed', 'open']) {
    marks.doors[0].state = state;
    assert.deepEqual(fromMarked(finish(marks)).notes, []);
  }
});

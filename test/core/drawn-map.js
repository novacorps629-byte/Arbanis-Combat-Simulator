// Draws small test maps from text, one character per square:
//   .  open    #  wall    ~  Difficult Terrain    ^  raised 5 feet    F  heavily obscured

import { squareName } from '../../src/core/grid.js';

/** @param {string} drawing rows of squares  @param {object} extra anything else in the map format */
export function drawnMap(drawing, extra = {}) {
  const rows = drawing.trim().split('\n').map((row) => row.trim());
  const squares = { wall: [], difficult: [], raised: {}, obscured: {}, cover: {}, ...extra.squares };
  rows.forEach((row, y) => [...row].forEach((mark, x) => {
    const name = squareName({ x, y });
    if (mark === '#') squares.wall.push(name);
    if (mark === '~') squares.difficult.push(name);
    if (mark === '^') squares.raised[name] = 5;
    if (mark === 'F') squares.obscured[name] = 'heavy';
  }));
  return { id: 'drawn', name: 'Drawn', type: 'map', light: 'bright', ...extra, size: [rows[0].length, rows.length], squares };
}

/** The covered squares drawn the same way, with x for covered. */
export function drawnArea(grid, covered) {
  return Array.from({ length: grid.height }, (_, y) =>
    Array.from({ length: grid.width }, (_, x) => (covered.has(`${x},${y}`) ? 'x' : '.')).join(''));
}

/**
 * Fight 5's map, from playtest_fights.md: a road on rows 4 and 5, an overturned wagon at F4 and
 * G4, a ridge at H1 to L2, undergrowth with trees on rows 1 to 3 west of H and
 * on rows 6 to 8, and open ground on row 3 below the ridge.
 */
export function forestRoad() {
  const undergrowth = [];
  for (const row of [1, 2, 3]) for (const column of 'ABCDEFG') undergrowth.push(column + row);
  for (const row of [6, 7, 8]) for (const column of 'ABCDEFGHIJKL') undergrowth.push(column + row);
  const lip = [...'HIJKL'].map((column) => `${column}2`);
  const wagon = [[5, 3], [7, 3], [7, 4], [5, 4]];
  return {
    id: 'forest-road', name: 'Forest Road', type: 'map', size: [12, 8], light: 'bright',
    squares: {
      difficult: undergrowth,
      raised: Object.fromEntries([1, 2].flatMap((row) => [...'HIJKL'].map((column) => [column + row, 5]))),
      cover: {
        ...Object.fromEntries([...undergrowth, ...lip].map((name) => [name, 'half'])),
        F4: 'three-quarters', G4: 'three-quarters',
      },
    },
    walls: wagon.map((from, i) => ({ from, to: wagon[(i + 1) % 4], blocks: ['move'] })),
  };
}

/** A Medium creature's space on a named square. */
export const at = (name, size = 1) => {
  const [, letter, row] = /^([A-Z])(\d+)$/.exec(name);
  return { position: { x: letter.charCodeAt(0) - 65, y: Number(row) - 1 }, size };
};

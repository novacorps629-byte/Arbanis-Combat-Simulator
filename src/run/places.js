// Where everyone starts in a quick fight: the two sides face each other across the map, front line
// first, with those who fight from a distance behind.

import { createGrid, inWater, key, parseSquare, spaceForSize, spaceSquares, squareName, standBlocked, stepBlocked } from '../core/grid.js';

/** How far in from its own edge a side's front stands, as a share of the open ground. */
const FROM_EDGE = 0.25;
/** Columns between the front and those behind it. */
const BEHIND = 2;

/**
 * Finds a place for everyone.
 * @param {object} map
 * @param {{ size: string, back: boolean, swims?: boolean, at?: string }[][]} sides the first starts in the west. Whoever has
 *   an "at" already stays there. Whoever doesn't swim starts out of deep water, if there is room
 * @returns {string[][]} each one's square, such as "C7": the top left one for something big
 */
export function placesFor(map, sides) {
  const grid = createGrid(map);
  const ground = openGround(grid);
  const xs = [...ground.values()].map(({ x }) => x);
  const [west, east] = [Math.min(...xs), Math.max(...xs)];
  const inset = Math.round((east - west) * FROM_EDGE);
  const taken = new Set();
  for (const { at, size } of sides.flat()) {
    if (at) for (const { x, y } of spaceSquares({ position: parseSquare(at), size: spaceForSize(size) })) taken.add(key(x, y));
  }
  return sides.map((members, i) => {
    const [front, away] = i === 0 ? [west + inset, -1] : [east - inset, 1];
    const places = members.map(({ at }) => at);
    // The biggest first, as they fit in the fewest places. Everyone of one kind stays together.
    const order = members.map((member, index) => ({ ...member, index, space: spaceForSize(member.size) }))
      .sort((a, b) => Number(a.back) - Number(b.back) || b.space - a.space || a.index - b.index);
    for (const isBack of [false, true]) {
      const row = order.filter(({ back, at }) => back === isBack && !at);
      const line = front + (isBack && order.some(({ back }) => !back) ? away * BEHIND : 0);
      for (const { index, place } of lineUp(row, line, away)) places[index] = squareName(place);
    }
    return places;
  });

  /** Puts a row of creatures side by side, and whoever doesn't fit in the next column back. */
  function lineUp(row, line, away) {
    const done = [];
    let left = row;
    // Straight back first, and only then towards the enemy.
    const columns = [];
    for (let x = line; x >= west && x <= east; x += away) columns.push(x);
    for (let x = line - away; x >= west && x <= east; x -= away) columns.push(x);
    for (const [isDry, x] of [true, false].flatMap((dry) => (dry || grid.water.size ? columns.map((x) => [dry, x]) : []))) {
      if (!left.length) break;
      // Everyone in a row counts their column from the side that faces the enemy.
      const at = (space) => (away === -1 ? x - space + 1 : x);
      let best = [];
      for (const gap of [1, 0]) {
        const found = column(left, at, gap, isDry);
        if (found.length > best.length) best = found;
      }
      for (const { who, place } of best) {
        for (const square of spaceSquares({ position: place, size: who.space })) taken.add(key(square.x, square.y));
        done.push({ index: who.index, place });
      }
      left = left.filter((who) => !best.some((one) => one.who === who));
    }
    if (left.length) throw new Error(`${map.name ?? map.id} is too small for this many creatures. Take a bigger map or fewer of them.`);
    return done;
  }

  /** As many of these as fit in one column, around the middle of the open ground there. */
  function column(row, at, gap, isDry) {
    for (let fit = row.length; fit > 0; fit--) {
      const some = row.slice(0, fit);
      const tall = some.reduce((sum, { space }) => sum + space, 0) + gap * (fit - 1);
      if (tall > grid.height) continue;
      const middle = Math.round((grid.height - tall) / 2);
      for (const shift of Array.from({ length: grid.height }, (_, k) => (k % 2 ? 1 : -1) * Math.ceil(k / 2))) {
        let y = middle + shift;
        const places = some.map((who) => {
          const place = { x: at(who.space), y };
          y += who.space + gap;
          return { who, place };
        });
        if (places.every(({ who, place }) => isFree(place, who.space) && !(isDry && !who.swims && inWater(grid, place, who.space)))) return places;
      }
    }
    return [];
  }

  function isFree(place, space) {
    return !standBlocked(grid, place, space)
      && spaceSquares({ position: place, size: space }).every(({ x, y }) => ground.has(key(x, y)) && !taken.has(key(x, y)))
      && isWhole(grid, place, space);
  }
}

/** Whether no wall runs through the middle of a big creature's place. */
function isWhole(grid, place, space) {
  return spaceSquares({ position: place, size: space }).every(({ x, y }) => [[1, 0], [0, 1]].every(([dx, dy]) =>
    x + dx >= place.x + space || y + dy >= place.y + space || !stepBlocked(grid, { x, y }, { x: x + dx, y: y + dy })));
}

/** The squares of the biggest part of the map that can be walked from end to end. */
function openGround(grid) {
  const seen = new Set();
  let biggest = new Map();
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      if (seen.has(key(x, y)) || standBlocked(grid, { x, y })) continue;
      const area = new Map([[key(x, y), { x, y }]]);
      const edge = [{ x, y }];
      while (edge.length) {
        const from = edge.pop();
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const to = { x: from.x + dx, y: from.y + dy };
          if (area.has(key(to.x, to.y)) || stepBlocked(grid, from, to)) continue;
          area.set(key(to.x, to.y), to);
          edge.push(to);
        }
      }
      for (const at of area.keys()) seen.add(at);
      if (area.size > biggest.size) biggest = area;
    }
  }
  if (!biggest.size) throw new Error('This map has no open ground.');
  return biggest;
}

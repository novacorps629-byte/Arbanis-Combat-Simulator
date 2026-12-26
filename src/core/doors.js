// Doors on the grid: the state each is in, who stands beside one, and what to call it.

import { offMap, segmentsMeet, spaceSquares, squareName } from './grid.js';

/** How far from a square's edge a door can be to be beside it, in squares. */
const NEAR = 0.5;

/** "open", "closed" or "locked": `now` when it changed during the fight, or as the map has it. */
export const doorState = (door, now) => now ?? door.state ?? 'closed';

const corner = ([x, y]) => ({ x, y });
const middleOf = (square) => ({ x: square.x + 0.5, y: square.y + 0.5 });

/** The middle of the part of a door that is beside a square, or null. */
function nearPart({ from, to }, square) {
  let [start, end] = [0, 1];
  for (const [axis, at] of [square.x, square.y].entries()) {
    const step = to[axis] - from[axis];
    const [low, high] = [at - NEAR, at + 1 + NEAR];
    if (!step) {
      if (from[axis] <= low || from[axis] >= high) return null;
      continue;
    }
    const [a, b] = [(low - from[axis]) / step, (high - from[axis]) / step];
    start = Math.max(start, Math.min(a, b));
    end = Math.min(end, Math.max(a, b));
  }
  if (end - start < 1e-6) return null;
  const at = (start + end) / 2;
  return { x: from[0] + (to[0] - from[0]) * at, y: from[1] + (to[1] - from[1]) * at };
}

/** Whether a creature on the ground is next to a door, corners included, with no wall between them. */
export function besideDoor(grid, door, space) {
  if (space.altitude < 0 || space.altitude > 5) return false;
  const [a, b] = [corner(door.from), corner(door.to)];
  const isDoor = (w) => w.from.x === a.x && w.from.y === a.y && w.to.x === b.x && w.to.y === b.y;
  const walls = [...new Set([...grid.moveWalls, ...grid.solidWalls])].filter((w) => !isDoor(w));
  return spaceSquares(space).some((square) => {
    const part = nearPart(door, square);
    return part !== null && !walls.some((w) => segmentsMeet(middleOf(square), part, w.from, w.to));
  });
}

/** Whether a door is in the way of a step from one square to the next. */
export const isBetween = (door, one, two) => segmentsMeet(middleOf(one), middleOf(two), corner(door.from), corner(door.to));

/** Where a door is: "between D3 and E3", or "at D3" on the edge of the map. */
export function doorName({ from, to }, [width, height]) {
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  const long = Math.hypot(dx, dy);
  const middle = { x: (from[0] + to[0]) / 2, y: (from[1] + to[1]) / 2 };
  // A little off the middle, so that a door two squares wide is named by one of them.
  const at = (side) => ({
    x: Math.floor(middle.x + (-dx * 0.01 + side * dy * 0.3) / long),
    y: Math.floor(middle.y + (-dy * 0.01 - side * dx * 0.3) / long),
  });
  const names = [at(1), at(-1)].filter((square) => !offMap({ width, height }, square))
    .sort((a, b) => a.y - b.y || a.x - b.x).map(squareName);
  return names.length === 2 && names[0] !== names[1] ? `between ${names[0]} and ${names[1]}` : `at ${names[0]}`;
}

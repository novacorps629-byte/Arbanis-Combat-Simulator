// Which squares an area of effect covers.
//
// A square is covered when its centre is inside the shape (Q9) and the area's point of origin has
// a clear line to it (page 177). Upwards, it is enough that the area reaches someone 5 feet tall
// standing there. Page numbers are from the SRD 5.2.1.

import { groundAt, heightOf, key, outline, spaceSquares } from './grid.js';
import { lineClear } from './sight.js';

const TINY = 1e-9;

/**
 * Places an area: the squares it covers, as "x,y", and the point { x, y, z } it comes from, for
 * working out cover.
 * @param {{ shape: string, size: number, width?: number, height?: number }} area in feet: a
 *   radius, a length or a side, a Line's width and a Cylinder's height
 * @param {{ position, size }} [origin] the space a Cone, Line or Emanation comes from
 * @param {object} [placement]
 * @param {{ x, y, z? }} [placement.point] the middle of a Sphere or Cylinder, or a Cube's top left
 *   corner. (7, 1) is a corner between squares and (7.5, 1.5) is the middle of H2. z is feet up,
 *   and is the ground there when left out.
 * @param {{ x, y }} [placement.toward] the square a Cone or Line is aimed at
 * @param {{ from, to }[]} [spellWalls] walls that spells have put up
 * @returns {{ squares: Set<string>, from: object }} the squares also have holds(space), which says
 *   whether the area reaches a creature in the air
 */
export function placeArea(grid, area, origin, { point, toward } = {}, spellWalls = []) {
  const reach = area.size / 5;
  const { from, covers } = shape(grid, area, origin, point, toward, reach);
  const walls = spellWalls.length ? [...grid.solidWalls, ...spellWalls] : grid.solidWalls;
  const reaches = (x, y, feet) =>
    !grid.wallSquares.has(key(x, y))
    && covers(x + 0.5, y + 0.5, feet)
    && lineClear(from, { x: x + 0.5, y: y + 0.5 }, walls)
    && !hiddenByGround(grid, from, x, y, feet);
  const squares = new Set();
  squares.holds = (space) => {
    const feet = heightOf(grid, space) / 5;
    return spaceSquares(space).some(({ x, y }) => reaches(x, y, feet));
  };
  const spread = Math.ceil(reach) + (origin?.size ?? 0) + 1;
  for (let y = Math.max(0, Math.floor(from.y - spread)); y <= Math.min(grid.height - 1, from.y + spread); y++) {
    for (let x = Math.max(0, Math.floor(from.x - spread)); x <= Math.min(grid.width - 1, from.x + spread); x++) {
      if (reaches(x, y, groundAt(grid, x, y) / 5)) squares.add(key(x, y));
    }
  }
  // A burst on the ground meets people halfway up, as an attack does.
  const aimed = area.shape === 'cone' || area.shape === 'line';
  return { squares, from: aimed ? from : { ...from, z: from.z + 0.5 } };
}

/** Only the squares. */
export const areaSquares = (...area) => placeArea(...area).squares;

/** Smoke, fog or magical Darkness filling an area, for createGrid. It can be saved as JSON. */
export function cloud(grid, area, placement, { level = 'heavy', magical = false, origin } = {}) {
  return { squares: [...areaSquares(grid, area, origin, placement)], level, magical };
}

function shape(grid, area, origin, point, toward, reach) {
  const needsPoint = ['sphere', 'cylinder', 'cube'].includes(area.shape);
  if (needsPoint && !point) throw new Error(`A ${area.shape} needs a point.`);
  if (!needsPoint && !origin) throw new Error(`A ${area.shape} needs a creature or object it comes from.`);
  const round = grid.settings['area.sphere'] === 'round';
  const length = (...parts) => (round ? Math.hypot(...parts) : Math.max(...parts.map(Math.abs)));
  /** Squares up or down from a height to the nearest part of someone standing on that ground. */
  const upTo = (z, feet) => Math.max(0, feet - z, z - (feet + 1));

  switch (area.shape) {
    case 'sphere':
    case 'cylinder': {
      const z = point.z === undefined ? groundUnder(grid, point) : point.z / 5;
      const tall = (area.height ?? Infinity) / 5;
      const covers = area.shape === 'sphere'
        ? (x, y, feet) => length(x - point.x, y - point.y, upTo(z, feet)) <= reach + TINY
        : (x, y, feet) => length(x - point.x, y - point.y) <= reach + TINY && feet < z + tall && feet + 1 > z;
      return { from: { x: point.x, y: point.y, z }, covers };
    }
    case 'cube': {
      const under = spaceSquares({ position: point, size: Math.ceil(reach) });
      const z = point.z === undefined ? Math.min(...under.map((s) => groundAt(grid, s.x, s.y))) / 5 : point.z / 5;
      return {
        from: { x: point.x + reach / 2, y: point.y + reach / 2, z },
        covers: (x, y, feet) =>
          x > point.x && x < point.x + reach && y > point.y && y < point.y + reach
          && feet < z + reach && feet + 1 > z,
      };
    }
    case 'emanation': {
      const { position: p, size } = origin;
      const z = heightOf(grid, origin) / 5;
      const beyond = (low, value) => Math.max(0, low - value, value - (low + size));
      return {
        from: { x: p.x + size / 2, y: p.y + size / 2, z },
        // Its origin isn't in it (page 181).
        covers: (x, y, feet) => {
          const across = beyond(p.x, x);
          const down = beyond(p.y, y);
          return (across > 0 || down > 0)
            && length(across, down, Math.max(0, feet - (z + size), z - (feet + 1))) <= reach + TINY;
        },
      };
    }
    case 'cone':
    case 'line': {
      if (!toward) throw new Error(`A ${area.shape} needs a square to aim at.`);
      const { position: p, size } = origin;
      const from = { x: p.x + size / 2, y: p.y + size / 2, z: heightOf(grid, origin) / 5 + size / 2 };
      // It stays level when that already meets someone standing where it is aimed.
      const ground = groundAt(grid, toward.x, toward.y) / 5;
      const level = Math.min(Math.max(from.z, ground), ground + 1);
      const aim = [toward.x + 0.5 - from.x, toward.y + 0.5 - from.y, level - from.z];
      const flat = Math.hypot(aim[0], aim[1]);
      if (flat < TINY) throw new Error(`A ${area.shape} must be aimed away from where it starts.`);
      const far = Math.hypot(...aim);
      return {
        from,
        covers: (x, y, feet) => {
          const dx = x - from.x;
          const dy = y - from.y;
          if (Math.abs(dx) < size / 2 && Math.abs(dy) < size / 2) return false; // its own space
          // How high the middle of the area is by the time it gets there.
          const middle = from.z + (aim[2] * Math.hypot(dx, dy)) / flat;
          const dz = Math.min(Math.max(middle, feet), feet + 1) - from.z;
          const along = (dx * aim[0] + dy * aim[1] + dz * aim[2]) / far;
          const across = Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - along * along));
          // "A Cone's width at any point along its length is equal to that point's distance from
          // the point of origin" (page 179).
          const halfWidth = area.shape === 'cone' ? along / 2 : (area.width ?? 5) / 10;
          return along > 0 && along <= reach + size / 2 + TINY && across <= halfWidth + 1e-7;
        },
      };
    }
    default:
      throw new Error(`"${area.shape}" isn't an area of effect.`);
  }
}

/** The highest ground touching a point. */
function groundUnder(grid, { x, y }) {
  let highest = 0;
  for (const sx of new Set([Math.ceil(x) - 1, Math.floor(x)])) {
    for (const sy of new Set([Math.ceil(y) - 1, Math.floor(y)])) {
      highest = Math.max(highest, groundAt(grid, sx, sy));
    }
  }
  return highest / 5;
}

/** Whether ground between the point of origin and a square rises above both of them. */
function hiddenByGround(grid, from, x, y, feet) {
  if (!grid.raised.size) return false;
  const top = Math.max(from.z, feet) + 1;
  const higher = [...grid.raised].filter(([, ground]) => ground / 5 >= top);
  if (!higher.length) return false;
  const walls = higher.flatMap(([at]) => {
    const [hx, hy] = at.split(',').map(Number);
    return outline({ x: hx, y: hy });
  });
  return !lineClear(from, { x: x + 0.5, y: y + 0.5 }, walls);
}

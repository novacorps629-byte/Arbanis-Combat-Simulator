// Cover, light, and who can see whom.
//
// Lines run between points { x, y, z }, all measured in squares, so z is feet divided by 5. A
// creature fills a box as tall as it is wide. Page numbers are from the SRD 5.2.1.

import { distance, groundAt, heightOf, key, spaceSquares } from './grid.js';

const TINY = 1e-9;
const DEGREES = ['none', 'half', 'three-quarters', 'total'];
const more = (a, b) => (DEGREES.indexOf(a) >= DEGREES.indexOf(b) ? a : b);

// --- lines --------------------------------------------------------------------------------------

/**
 * Whether the line from a to b gets past every wall. A wall stops it by crossing it, and so do
 * two walls that meet at a point on it. A wall it only touches or runs along doesn't.
 *
 * A corner of a creature's space can lie exactly on a thin wall. Such points have a `home`, the
 * middle of the space, which says what side of the wall the creature is really on.
 */
export function lineClear(a, b, walls) {
  if ((a.home || b.home) && walls.some((w) => !w.edge && wallAtAnEnd(a, b, w))) return false;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dx) < TINY && Math.abs(dy) < TINY) return true;
  if ((a.home && turnsBehindWall(a, b, walls)) || (b.home && turnsBehindWall(b, a, walls))) return false;
  const touched = new Map(); // where along the line, and which sides walls reach from there
  const reaches = (t, side) => {
    if (Math.abs(side) < TINY) return false;
    const at = t.toFixed(9);
    const sides = (touched.get(at) ?? 0) | (side > 0 ? 1 : 2);
    touched.set(at, sides);
    return sides === 3;
  };
  for (const { from, to } of walls) {
    const wx = to.x - from.x;
    const wy = to.y - from.y;
    const turn = dx * wy - dy * wx;
    if (Math.abs(turn) < TINY) continue; // it runs alongside
    const fx = from.x - a.x;
    const fy = from.y - a.y;
    const t = (fx * wy - fy * wx) / turn; // how far along the line they meet, from 0 to 1
    const u = (fx * dy - fy * dx) / turn; // how far along the wall
    if (t <= TINY || t >= 1 - TINY || u < -TINY || u > 1 + TINY) continue;
    if (u > TINY && reaches(t, -turn)) return false;
    if (u < 1 - TINY && reaches(t, turn)) return false;
  }
  return true;
}

/**
 * Whether a thin wall along the side of a creature's space stands between the two ends of a line
 * that starts or stops on that wall.
 */
function wallAtAnEnd(a, b, { from, to }) {
  const wx = to.x - from.x;
  const wy = to.y - from.y;
  const side = (p) => {
    const s = wx * (p.y - from.y) - wy * (p.x - from.x);
    return Math.abs(s) < TINY ? 0 : Math.sign(s);
  };
  const touches = (p) => {
    if (!p.home || side(p) !== 0) return false;
    const along = ((p.x - from.x) * wx + (p.y - from.y) * wy) / (wx * wx + wy * wy);
    if (along < -TINY || along > 1 + TINY) return false;
    const half = Math.abs(p.x - p.home.x) + TINY;
    return [from, to].some((end) => {
      const x = p.x + (end.x - p.x) * 0.01;
      const y = p.y + (end.y - p.y) * 0.01;
      return Math.hypot(x - p.x, y - p.y) > TINY && Math.abs(x - p.home.x) <= half && Math.abs(y - p.home.y) <= half;
    });
  };
  const [atA, atB] = [touches(a), touches(b)];
  if (!atA && !atB) return false;
  const sideOfA = atA ? side(a.home) : side(a);
  const sideOfB = atB ? side(b.home) : side(b);
  return sideOfA * sideOfB < 0;
}

/**
 * Whether a line leaving a corner of a creature's space goes straight in behind thin walls that meet
 * at that corner, such as the outside corner of a room.
 */
function turnsBehindWall(corner, to, walls) {
  const near = walls.filter(({ from, to: end, edge }) => !edge && (
    (Math.abs(from.x - corner.x) < TINY && Math.abs(from.y - corner.y) < TINY)
    || (Math.abs(end.x - corner.x) < TINY && Math.abs(end.y - corner.y) < TINY)));
  if (near.length < 2) return false;
  const next = { x: corner.x + (to.x - corner.x) * 0.01, y: corner.y + (to.y - corner.y) * 0.01 };
  return !lineClear(inward(corner), next, near);
}

/** The part of the line a-b, from 0 to 1, inside a box of squares, or null if it stays outside. */
function partInside(a, b, x, y, size) {
  let start = 0;
  let end = 1;
  for (const [from, to, low] of [[a.x, b.x, x], [a.y, b.y, y]]) {
    const change = to - from;
    if (Math.abs(change) < TINY) {
      if (from <= low + TINY || from >= low + size - TINY) return null; // outside, or on its edge
      continue;
    }
    const one = (low - from) / change;
    const two = (low + size - from) / change;
    start = Math.max(start, Math.min(one, two));
    end = Math.min(end, Math.max(one, two));
  }
  return end - start > TINY ? [start, end] : null;
}

const heightAlong = (a, b, t) => a.z + (b.z - a.z) * t;

/** Whether the line passes through a creature's box, or over it when `level` says all stand level. */
function throughCreature(grid, a, b, space, level) {
  const part = partInside(a, b, space.position.x, space.position.y, space.size);
  if (!part) return false;
  const feet = heightOf(grid, space) / 5;
  if (level === feet * 5) return true; // on level ground, size makes no difference (Q8)
  const [one, two] = part.map((t) => heightAlong(a, b, t));
  return Math.max(one, two) > feet + TINY && Math.min(one, two) < feet + space.size - TINY;
}

/** Whether raised ground stands in the line's way. */
function throughGround(grid, a, b) {
  if (!grid.raised.size) return false;
  const under = (part, ground) => {
    const [one, two] = part.map((t) => heightAlong(a, b, t));
    return Math.min(one, two) < ground / 5 - TINY;
  };
  for (const [at, ground] of grid.raised) {
    const [x, y] = at.split(',').map(Number);
    const part = partInside(a, b, x, y, 1);
    if (part && under(part, ground)) return true;
  }
  // A line exactly between two rows of squares goes over the lower one of each pair.
  for (const [along, across] of [['x', 'y'], ['y', 'x']]) {
    const lane = a[across];
    if (Math.abs(b[across] - lane) > TINY || Math.abs(lane - Math.round(lane)) > TINY) continue;
    const change = b[along] - a[along];
    if (Math.abs(change) < TINY) continue;
    const low = Math.min(a[along], b[along]);
    const high = Math.max(a[along], b[along]);
    for (let s = Math.floor(low); s < high; s++) {
      const sides = [Math.round(lane) - 1, Math.round(lane)]
        .map((l) => (along === 'x' ? groundAt(grid, s, l) : groundAt(grid, l, s)));
      const ends = [Math.max(s, low), Math.min(s + 1, high)].map((p) => (p - a[along]) / change);
      if (Math.abs(ends[1] - ends[0]) > TINY && under(ends, Math.min(...sides))) return true;
    }
  }
  return false;
}

/** The corners of a box of squares, at each of the given heights. */
function corners({ position: { x, y }, size }, heights) {
  const home = { x: x + size / 2, y: y + size / 2 };
  return heights.flatMap((z) => [
    { x, y, z, home }, { x: x + size, y, z, home },
    { x, y: y + size, z, home }, { x: x + size, y: y + size, z, home },
  ]);
}

/** A corner moved a hair into its space, so that a line can't slip along the edge of a wall or smoke. */
const inward = ({ x, y, z, home }) => ({ x: x + (home.x - x) * 0.01, y: y + (home.y - y) * 0.01, z });

/** Where a creature's attacks and looks come from: its corners, halfway up. */
const lookouts = (grid, space) => corners(space, [heightOf(grid, space) / 5 + space.size / 2]);

/** The corners of one of a creature's squares. On flat ground the top four say it all. */
function targetCorners(grid, space, square) {
  const feet = heightOf(grid, space) / 5;
  const heights = grid.raised.size || space.altitude ? [feet, feet + space.size] : [feet + space.size];
  return corners({ position: square, size: 1 }, heights);
}

/**
 * Whether walls seal a square off from everyone in a space. A line between two exact corners can
 * slip past a wall where it meets another wall or the edge of the map, although there is no gap.
 * So these lines run between points a hair to every side of the corners, leaving out those off the
 * map or behind a wall. Looking round the free end of a wall still works.
 */
function sealedOff(grid, eyes, ends, walls) {
  if (!walls.length) return false;
  const around = (corner) => {
    const inside = inward(corner);
    const [dx, dy] = [inside.x - corner.x, inside.y - corner.y];
    const others = [[-dx, dy], [dx, -dy], [-dx, -dy]]
      .map(([x, y]) => ({ x: corner.x + x, y: corner.y + y }))
      .filter(({ x, y }) => x > 0 && y > 0 && x < grid.width && y < grid.height)
      .filter((point) => lineClear(inside, point, walls));
    return [inside, ...others];
  };
  const goals = ends.flatMap(around);
  return !eyes.flatMap(around).some((a) => goals.some((b) => lineClear(a, b, walls)));
}

// --- cover --------------------------------------------------------------------------------------

/**
 * How much cover a target has (page 15). From the attacker's best corner, lines go to the
 * corners of the target's square. Up to half of them blocked is Half Cover, more is
 * Three-Quarters, and all is Total (Q8). A target that walls seal off has Total Cover too,
 * even if a line slips past where two walls meet. A creature in the way gives Half Cover, and a
 * line through a square marked with cover gives what is marked.
 * @param {object} from the attacker's space, or a point { x, y, z } for an area of effect
 * @param {object[]} [creatures] the spaces of everyone else who might be in the way
 * @param {object} [spells]
 * @param {{ from, to }[]} [spells.walls] walls that spells have put up
 * @param {{ position, degree }[]} [spells.screens] squares where a spell gives cover
 * @returns {{ degree: string, by: number|null }} `by` is the creature that decided it
 */
export function coverFrom(grid, from, target, creatures = [], { walls = [], screens = [] } = {}) {
  const isCreature = Boolean(from.position);
  const origins = isCreature ? lookouts(grid, from) : [from];
  const height = isCreature ? heightOf(grid, from) : from.z * 5;
  const level = height === heightOf(grid, target) ? height : null;
  const solid = walls.length ? [...grid.solidWalls, ...walls] : grid.solidWalls;
  const near = isCreature && grid.settings['cover.sameSquare'] === 'beyond-5-feet'
    && distance(grid, from, target) <= 5;
  const own = new Set(spaceSquares(target).map(({ x, y }) => key(x, y)));
  const marked = [];
  for (const [at, degree] of grid.cover) {
    if (near && own.has(at)) continue;
    // The lip of a ridge covers against those below, not those as high as it is.
    const ground = grid.raised.get(at) ?? 0;
    if (ground > 0 && height >= ground) continue;
    const [x, y] = at.split(',').map(Number);
    marked.push({ x, y, degree });
  }
  for (const { position, degree } of screens) marked.push({ ...position, degree });

  const sealed = new Map();
  const isSealed = (square, ends) => {
    const at = key(square.x, square.y);
    if (!sealed.has(at)) sealed.set(at, sealedOff(grid, origins, ends, solid));
    return sealed.get(at);
  };
  let best = { degree: 'total', by: null };
  for (const origin of origins) {
    for (const square of spaceSquares(target)) {
      const all = targetCorners(grid, target, square);
      const clear = all.filter((c) => lineClear(origin, c, solid) && !throughGround(grid, origin, c));
      const blocked = (all.length - clear.length) / all.length;
      let degree = blocked === 0 ? 'none' : blocked <= 0.5 ? 'half' : blocked < 1 ? 'three-quarters' : 'total';
      let by = null;
      if (degree !== 'total') {
        if (clear.some((c) => !lineClear(origin, c, grid.barriers))) {
          degree = more(degree, grid.settings['barriers.cover']);
        }
        for (const mark of marked) {
          if (more(degree, mark.degree) !== degree && clear.some((c) => partInside(origin, c, mark.x, mark.y, 1))) {
            degree = mark.degree;
          }
        }
        if (degree === 'none') {
          by = creatures.findIndex((space) => clear.some((c) => throughCreature(grid, origin, c, space, level)));
          if (by >= 0) degree = 'half';
          else by = null;
        }
      }
      if (DEGREES.indexOf(degree) >= DEGREES.indexOf(best.degree)) continue;
      if (isCreature && isSealed(square, all)) continue;
      best = { degree, by };
      if (best.degree === 'none') return best;
    }
  }
  return best;
}

// --- light --------------------------------------------------------------------------------------

const LIGHT = ['dark', 'dim', 'bright'];

/** How far a square is from a light, in feet. */
function feetFrom(grid, { at }, centre) {
  const across = Math.abs(centre.x - at.x);
  const down = Math.abs(centre.y - at.y);
  return 5 * (grid.settings['area.sphere'] === 'round' ? Math.hypot(across, down) : Math.max(across, down));
}

/** Whether the sunlight of a spell or feature (Daylight, Holy Nimbus) reaches a square. */
export function inSunlight(grid, { x, y }) {
  const centre = { x: x + 0.5, y: y + 0.5 };
  return grid.lights.some((light) => light.sun && feetFrom(grid, light, centre) <= light.bright + TINY && lineClear(light.at, centre, grid.sightWalls));
}

/** The light in a square: "bright", "dim" or "dark" (page 11). */
export function lightAt(grid, x, y) {
  if (grid.magicalDark.has(key(x, y))) return 'dark'; // ordinary light can't brighten it
  if (grid.sunlit === 'everywhere' || grid.sunlit.has(key(x, y))) return 'bright';
  let level = Math.max(LIGHT.indexOf(grid.light), grid.dimmed.has(key(x, y)) ? 1 : 0);
  const centre = { x: x + 0.5, y: y + 0.5 };
  for (const light of grid.lights) {
    const feet = feetFrom(grid, light, centre);
    const gives = feet <= light.bright + TINY ? 2 : feet <= light.dim + TINY ? 1 : 0;
    if (gives > level && lineClear(light.at, centre, grid.sightWalls)) level = gives;
  }
  return LIGHT[level];
}

// --- sight --------------------------------------------------------------------------------------

/**
 * Whether one creature can see another's space, and how clearly. It can when a line from inside its
 * space to inside the other's meets nothing that blocks sight.
 * @param {{ darkvision?: number, blindsight?: number, truesight?: number, blinded?: boolean,
 *   invisible?: boolean }} senses in feet, whether it has the Blinded condition, and whether what
 *   it looks at has the Invisible condition
 * @param {{ from, to, veil?: boolean }[]} [spellWalls] walls that spells have put up. A `veil` only
 *   stops sight, such as fire
 * @returns {{ sees: boolean, obscured: string }} `obscured` is "none", "light" (Disadvantage on
 *   Wisdom (Perception) checks that rely on sight) or "heavy" (it can't be seen)
 */
export function look(grid, viewer, senses, target, spellWalls = []) {
  const feet = distance(grid, viewer, target);
  const within = (sense) => (senses[sense] ?? 0) >= feet && senses[sense] > 0;
  const unseen = { sees: false, obscured: 'heavy' };
  const eyes = lookouts(grid, viewer);
  const reaches = (froms, tos, walls) =>
    froms.some((a) => tos.some((b) => lineClear(a, b, walls) && !throughGround(grid, a, b)));
  const squares = spaceSquares(target);

  // Blindsight needs neither light nor clear air, only no Total Cover (page 177).
  if (within('blindsight')) {
    const solid = [...grid.solidWalls, ...spellWalls.filter(({ veil }) => !veil)];
    const perceived = squares.some((square) => {
      const ends = targetCorners(grid, target, square);
      return reaches(eyes, ends, solid) && !sealedOff(grid, eyes, ends, solid);
    });
    if (perceived) return { sees: true, obscured: 'none' };
  }

  const pierces = within('truesight');
  const devils = within('devils_sight');
  // Knows the Fog (P38): fog and smoke are clear to it, and magical Darkness isn't.
  const clears = within('fog_sight');
  if (senses.blinded || (senses.invisible && !pierces)) return unseen;
  // Devil's Sight (SRD p. 72): see normally in Dim Light and Darkness (magical and nonmagical) within 120 ft.
  const seesDark = pierces || devils;
  const isOpaque = ({ x, y }) =>
    (!clears && grid.opaque.has(key(x, y))) || (!seesDark && grid.magicalDark.has(key(x, y)));
  if (spaceSquares(viewer).every(isOpaque)) return unseen;

  const murk = clears ? (seesDark ? [] : grid.darkEdges) : seesDark ? grid.smokeEdges : grid.murkEdges;
  const walls = [...grid.sightWalls, ...spellWalls, ...murk];
  const inner = eyes.map(inward);
  let best = unseen;
  for (const square of squares) {
    if (isOpaque(square) || !reaches(inner, targetCorners(grid, target, square).map(inward), walls)) continue;
    let level = seesDark ? 2 : LIGHT.indexOf(lightAt(grid, square.x, square.y));
    // Darkvision sees in Dim Light as if it were bright, and in Darkness as if it were dim (page 180).
    if (within('darkvision')) level = Math.min(2, level + 1);
    if (level === 0) continue;
    if (level === 2 && !grid.hazy.has(key(square.x, square.y))) return { sees: true, obscured: 'none' };
    best = { sees: true, obscured: 'light' };
  }
  return best;
}

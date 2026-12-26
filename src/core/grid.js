// The grid: a map read into squares, walls and doors, and how creatures stand and step on it.
//
// Squares are { x, y } counted from the top left, so A1 is { x: 0, y: 0 } and covers the box
// from corner (0, 0) to corner (1, 1). A creature's space is { position, size }, where size is
// squares on a side. Heights and distances are in feet. Page numbers are from the SRD 5.2.1.

import { inSunlight } from './sight.js';

/**
 * Rules the SRD leaves open. Each is a question in Rulings, and the first value is the answer
 * suggested there.
 */
const CHOICES = {
  'cover.method': ['corners'], // Q8
  'cover.sameSquare': ['beyond-5-feet', 'always'], // cover marked on the target's own square
  'area.method': ['centre'], // Q9
  'area.sphere': ['round', 'square'], // round, or counted in squares like movement
  'height.distance': ['larger', 'flat'], // Q10
  'height.down': ['drop-5-feet', 'climb'], // stepping down 5 feet is free, or is climbing
  'walls.method': ['centres'], // Q15
  'barriers.cover': ['half', 'none', 'three-quarters'], // Q16
  'barriers.flyOver': ['10-feet', 'never'], // D34: how high up a creature passes over furniture
  'push.uphill': ['blocked', 'moved'], // D33: a push stops where the ground rises, or goes up it
  'pull.uphill': ['moved', 'blocked'], // D67: a pull, such as Thorn Whip's, does bring someone up
  'burrow.under': ['walls', 'nothing'], // what a burrower passes under: thin walls and doors, or nothing
  'jump.path': ['straight', 'any'], // Q51: a Long Jump gets further away with every square, or can turn in the air
};

/** The settings in full: the suggested answers, with any changes given. */
export function gridSettings(changes = {}) {
  const settings = {};
  for (const name in CHOICES) settings[name] = CHOICES[name][0];
  for (const [name, value] of Object.entries(changes)) {
    if (!CHOICES[name]) throw new Error(`There is no grid setting called "${name}".`);
    if (!CHOICES[name].includes(value)) {
      throw new Error(`"${value}" isn't a choice for ${name}. The choices are: ${CHOICES[name].join(', ')}.`);
    }
    settings[name] = value;
  }
  return settings;
}

export const key = (x, y) => `${x},${y}`;

/** "H2" as a square. After column Z come AA, AB and so on. */
export function parseSquare(name) {
  const [, letters, row] = /^([A-Z]+)([1-9]\d*)$/.exec(name) ?? [];
  if (!letters) throw new Error(`"${name}" isn't a square. Squares look like H2.`);
  let column = 0;
  for (const letter of letters) column = column * 26 + letter.charCodeAt(0) - 64;
  return { x: column - 1, y: Number(row) - 1 };
}

/** A square's name, such as "H2". */
export function squareName({ x, y }) {
  let letters = '';
  for (let n = x + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  }
  return letters + (y + 1);
}

/** Squares on a side of a creature's space (page 14). Stat blocks say "Large" or "Medium or Small". */
export function spaceForSize(size) {
  const [first] = String(size).toLowerCase().split(' or ');
  const squares = { tiny: 1, small: 1, medium: 1, large: 2, huge: 3, gargantuan: 4 }[first];
  if (!squares) throw new Error(`"${size}" isn't a creature size.`);
  return squares;
}

/** The four edges of a square, as walls. `edge` tells them from thin walls. */
export const outline = ({ x, y }) => [
  { from: { x, y }, to: { x: x + 1, y }, edge: true },
  { from: { x: x + 1, y }, to: { x: x + 1, y: y + 1 }, edge: true },
  { from: { x: x + 1, y: y + 1 }, to: { x, y: y + 1 }, edge: true },
  { from: { x, y: y + 1 }, to: { x, y }, edge: true },
];

/** What is left of a wall where a row of squares goes through it: no, one or two pieces. */
function openedBy(wall, row) {
  const low = { x: Math.min(...row.map(({ x }) => x)), y: Math.min(...row.map(({ y }) => y)) };
  const high = { x: Math.max(...row.map(({ x }) => x)) + 1, y: Math.max(...row.map(({ y }) => y)) + 1 };
  const { from, to } = wall;
  let [start, end] = [0, 1];
  for (const axis of ['x', 'y']) {
    const step = to[axis] - from[axis];
    if (!step) {
      // Along the edge of the row, it is beside the way through.
      if (from[axis] <= low[axis] || from[axis] >= high[axis]) return [wall];
      continue;
    }
    const [a, b] = [(low[axis] - from[axis]) / step, (high[axis] - from[axis]) / step];
    start = Math.max(start, Math.min(a, b));
    end = Math.min(end, Math.max(a, b));
  }
  if (start >= end) return [wall];
  const at = (part) => ({ x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part });
  return [...(start > 0 ? [{ ...wall, to: at(start) }] : []), ...(end < 1 ? [{ ...wall, from: at(end) }] : [])];
}

const everySquare = (width, height) =>
  Array.from({ length: width * height }, (_, i) => key(i % width, Math.floor(i / width)));

/**
 * Reads a map in the Build Plan's format. The result never changes: when a door opens or smoke
 * appears, make a new one.
 * @param {object} map the map file's contents
 * @param {object} [now] what has changed since the fight began, and can be saved with it
 * @param {Object<number, string>} [now.doors] "open", "closed" or "locked" by the door's place in the
 *   map's list, for doors that aren't as the map has them
 * @param {{ squares: string[], level: string, magical?: boolean }[]} [now.clouds] smoke, fog and
 *   magical Darkness, from cloud() in area.js
 * @param {{ squares?: string[], at?: { x, y }, dim?: number }[]} [now.glows] Dim Light from spells:
 *   the squares it fills, or the point it shines from and how many feet
 * @param {{ x, y }[][]} [now.openings] ways through walls that Passwall has made, each a straight row
 *   of squares
 * @param {object} [now.settings] changes to the grid settings
 */
export function createGrid(map, { doors = {}, clouds = [], lights = [], flooded = [], glows = [], openings = [], settings = {} } = {}) {
  const [width, height] = map.size;
  const squares = map.squares ?? {};
  const inside = (name) => {
    const at = parseSquare(name);
    if (at.x >= width || at.y >= height) throw new Error(`${name} is outside the map ${map.id}.`);
    return at;
  };
  const byKey = (list) => new Map(list.map(([name, value]) => {
    const at = inside(name);
    return [key(at.x, at.y), value];
  }));
  const listed = (names = []) => new Set(byKey(names.map((name) => [name, true])).keys());

  const raised = byKey(Object.entries(squares.raised ?? {}));
  for (const feet of raised.values()) {
    if (!(feet >= 0)) throw new Error(`Raised ground must be 0 feet or more, but ${map.id} has ${feet}.`);
  }

  const corner = ([x, y]) => ({ x, y });
  let walls = (map.walls ?? []).map((w) => ({
    from: corner(w.from), to: corner(w.to), blocks: w.blocks ?? ['move', 'sight'], tall: w.tall ?? false,
  }));
  (map.doors ?? []).forEach((door, i) => {
    if ((doors[i] ?? door.state ?? 'closed') !== 'open') {
      walls.push({ from: corner(door.from), to: corner(door.to), blocks: ['move', 'sight'] });
    }
  });
  for (const row of openings) walls = walls.flatMap((wall) => openedBy(wall, row));
  const opened = new Set(openings.flat().map(({ x, y }) => key(x, y)));
  const wallSquares = (squares.wall ?? []).filter((name) => {
    const { x, y } = inside(name);
    return !opened.has(key(x, y));
  });
  const blocks = (wall, what) => wall.blocks.includes(what);

  // Dense foliage and smoke can't be seen into or through. So can't magical Darkness, except
  // with Truesight. Ordinary darkness is a matter of light instead: see lightAt in sight.js.
  const opaque = new Set();
  const hazy = new Set();
  const magicalDark = new Set();
  for (const [at, level] of byKey(Object.entries(squares.obscured ?? {}))) {
    (level === 'heavy' ? opaque : hazy).add(at);
  }
  for (const cloud of clouds) {
    const into = cloud.magical ? magicalDark : cloud.level === 'heavy' ? opaque : hazy;
    for (const at of cloud.squares) into.add(at);
  }

  const solidWalls = [
    ...walls.filter((w) => blocks(w, 'move') && blocks(w, 'sight')),
    ...wallSquares.flatMap((name) => outline(inside(name))),
  ];
  // A tree is a plant too.
  const trees = listed(squares.trees);
  const plants = new Set([...trees, ...(squares.plants === 'all' ? everySquare(width, height) : listed(squares.plants))]);
  const curtains = walls.filter((w) => !blocks(w, 'move') && blocks(w, 'sight'));

  const grid = {
    settings: gridSettings(settings),
    width,
    height,
    wallSquares: listed(wallSquares),
    difficult: new Set([...listed(squares.difficult), ...listed(squares.shallow)]),
    water: new Set([...listed(squares.water), ...flooded]),
    running: listed(squares.running),
    ice: listed(squares.ice),
    /** Lit by the sun: everywhere, or these squares. */
    sunlit: map.sunlight ? 'everywhere' : listed(squares.sunlight),
    /** Solid rock under the ground: everywhere, or these squares. */
    rock: map.floor === 'rock' ? 'everywhere' : listed(squares.rock),
    raised,
    cover: byKey(Object.entries(squares.cover ?? {})),
    trees,
    plants,
    moveWalls: walls.filter((w) => blocks(w, 'move')),
    /** Walls nothing gets past: Total Cover. */
    solidWalls,
    /** Furniture and windows: they stop movement but not sight. */
    barriers: walls.filter((w) => blocks(w, 'move') && !blocks(w, 'sight')),
    /** What light and sight can't pass: those walls, and curtains, which stop nothing else. */
    sightWalls: [...solidWalls, ...curtains],
    light: map.light,
    lights: [
      ...(map.lights ?? []).map((l) => ({ at: corner(l.at), bright: l.bright, dim: l.dim })),
      ...lights,
      ...glows.filter(({ at }) => at).map(({ at, dim }) => ({ at, bright: -1, dim })),
    ],
    /** Squares that a spell fills with Dim Light. */
    dimmed: new Set(glows.flatMap(({ squares: filled = [] }) => filled)),
    opaque,
    hazy,
    magicalDark,
    /** The outside edges of what can't be seen into, for anyone and for Truesight. */
    murkEdges: edgesOf(new Set([...opaque, ...magicalDark])),
    smokeEdges: edgesOf(opaque),
    darkEdges: edgesOf(magicalDark),
  };
  grid.furniture = furnitureSquares(grid);
  return grid;
}

/** What a creature high enough can pass over: not walls, nor what is marked tall, such as trees (D35). */
const isLow = (wall) => !wall.blocks.includes('sight') && !wall.tall;

/** The squares that furniture stands on: those shut in by low walls that stop only movement. */
function furnitureSquares(grid) {
  const furniture = new Set();
  if (!grid.barriers.length) return furniture;
  const sides = [[0, -1], [-1, 0], [1, 0], [0, 1]];
  const seen = new Set();
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      if (seen.has(key(x, y)) || grid.wallSquares.has(key(x, y))) continue;
      // Everything that can be walked to from here, and what stops it going further.
      const area = [{ x, y }];
      let shutIn = true;
      seen.add(key(x, y));
      for (const at of area) {
        for (const [dx, dy] of sides) {
          const next = { x: at.x + dx, y: at.y + dy };
          const walls = wallsBetween(grid, at, next);
          if (walls.length) {
            shutIn &&= walls.every(isLow);
          } else if (next.x < 0 || next.y < 0 || next.x >= grid.width || next.y >= grid.height || grid.wallSquares.has(key(next.x, next.y))) {
            shutIn = false;
          } else if (!seen.has(key(next.x, next.y))) {
            seen.add(key(next.x, next.y));
            area.push(next);
          }
        }
      }
      if (shutIn) for (const at of area) furniture.add(key(at.x, at.y));
    }
  }
  return furniture;
}

/** The edges around a group of squares, without those between two of its squares. */
function edgesOf(group) {
  const edges = new Map();
  for (const at of group) {
    const [x, y] = at.split(',').map(Number);
    for (const edge of outline({ x, y })) {
      const name = [key(edge.from.x, edge.from.y), key(edge.to.x, edge.to.y)].sort().join(' ');
      if (!edges.delete(name)) edges.set(name, edge);
    }
  }
  return [...edges.values()];
}

/** Every square of a space. */
export function spaceSquares({ position, size }) {
  const squares = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) squares.push({ x: position.x + x, y: position.y + y });
  }
  return squares;
}

/** Feet a square's ground is above the lowest ground. */
export const groundAt = (grid, x, y) => grid.raised.get(key(x, y)) ?? 0;

/**
 * Feet above the lowest ground a creature stands at: the highest ground under it, plus its
 * `altitude` if it is in the air.
 */
export function heightOf(grid, space) {
  let height = 0;
  if (grid.raised.size) {
    for (const { x, y } of spaceSquares(space)) height = Math.max(height, groundAt(grid, x, y));
  }
  return height + (space.altitude ?? 0);
}

const roundUpTo5 = (feet) => Math.ceil(feet / 5) * 5;

/**
 * Feet between two spaces: 5 when they touch, corners included, because a diagonal costs the
 * same as any other square (page 13). With height, the larger of the flat distance and the
 * difference in height (Q10).
 */
export function distance(grid, a, b) {
  const gap = (p, sizeP, q, sizeQ) => Math.max(0, q - (p + sizeP - 1), p - (q + sizeQ - 1));
  const flat = 5 * Math.max(
    gap(a.position.x, a.size, b.position.x, b.size),
    gap(a.position.y, a.size, b.position.y, b.size),
  );
  if (grid.settings['height.distance'] === 'flat') return flat;
  return Math.max(flat, roundUpTo5(Math.abs(heightOf(grid, a) - heightOf(grid, b))));
}

/** Whether a creature this many feet up passes over what stops only movement (D34). */
const passesOver = (grid, altitude) => altitude >= 10 && grid.settings['barriers.flyOver'] === '10-feet';

/** The thin walls that touch the line between the centres of two squares (D27). */
function wallsBetween(grid, one, two) {
  const a = { x: one.x + 0.5, y: one.y + 0.5 };
  const b = { x: two.x + 0.5, y: two.y + 0.5 };
  return grid.moveWalls.filter((w) => segmentsMeet(a, b, w.from, w.to));
}

export const offMap = (grid, { x, y }) => x < 0 || y < 0 || x >= grid.width || y >= grid.height;

const isIn = (group, { x, y }) => group === 'everywhere' || group.has(key(x, y));

/** Why a burrower can't be under a square: SRD p. 178, "sand, earth, mud, or ice". */
function underBlocked(grid, square, body) {
  const name = squareName(square);
  if (grid.water.has(key(square.x, square.y))) return `${name} is water`;
  if (grid.wallSquares.has(key(square.x, square.y)) && !(body.rock && isIn(grid.rock, square))) return `${name} is a wall`;
  if (!body.rock && isIn(grid.rock, square)) return `${name} is solid rock`;
  return null;
}

/**
 * Why a creature can't be at a square, or null when it can.
 * @param {object} [body] how its body gets past things
 * @param {boolean} [body.ghostly] through walls and objects (Incorporeal Movement)
 * @param {boolean} [body.flows] through a gap of an inch, while it's on its way (Amorphous)
 * @param {boolean} [body.rock] it burrows through solid rock
 */
export function standBlocked(grid, position, size = 1, altitude = position.altitude ?? 0, body = {}) {
  const space = spaceSquares({ position, size });
  if (space.some((square) => offMap(grid, square))) return 'that is off the map';
  if (body.ghostly && altitude >= 0) return null;
  if (altitude < 0) return space.map((square) => underBlocked(grid, square, body)).find(Boolean) ?? null;
  if (body.flows) return isJoined(grid, space) ? null : 'there is no gap to go through';
  for (const square of space) {
    if (grid.wallSquares.has(key(square.x, square.y))) return `${squareName(square)} is a wall`;
  }
  // A bigger creature can't stand astride a thin wall: none may come between two of its squares.
  for (const { x, y } of size > 1 ? spaceSquares({ position, size }) : []) {
    for (const next of [{ x: x + 1, y }, { x, y: y + 1 }]) {
      if (next.x === position.x + size || next.y === position.y + size) continue;
      if (wallsBetween(grid, { x, y }, next).some((w) => !(isLow(w) && passesOver(grid, altitude)))) return `a wall is between ${squareName({ x, y })} and ${squareName(next)}`;
    }
  }
  return null;
}

/** Whether the part of a space that isn't in a wall is one piece, with nothing solid through it. */
function isJoined(grid, space) {
  const free = space.filter(({ x, y }) => !grid.wallSquares.has(key(x, y)));
  const found = free.slice(0, 1);
  for (const at of found) {
    for (const next of free) {
      if (found.includes(next) || Math.abs(next.x - at.x) + Math.abs(next.y - at.y) !== 1) continue;
      if (!wallsBetween(grid, at, next).length) found.push(next);
    }
  }
  return free.length > 0 && found.length === free.length;
}

/** Why something that has burrowed can't go on under the ground, or up or down. */
function underStepBlocked(grid, from, to, size, body) {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  if ((from.altitude ?? 0) !== (to.altitude ?? 0)) {
    if (dx || dy) return 'it goes straight down, and straight up';
    const landing = spaceSquares({ position: to, size }).find(({ x, y }) => grid.furniture.has(key(x, y)));
    if (landing && !(to.altitude < 0)) return `something stands on ${squareName(landing)}`;
    // The rock under it, on the way up as well as down.
    return standBlocked(grid, from, size, Math.min(from.altitude ?? 0, to.altitude ?? 0), body);
  }
  for (const { x, y } of spaceSquares({ position: from, size })) {
    const next = { x: x + dx, y: y + dy };
    if (dx && dy && [{ x: next.x, y }, { x, y: next.y }].some((side) => grid.wallSquares.has(key(side.x, side.y)) && underBlocked(grid, side, body))) {
      return `the way from ${squareName({ x, y })} to ${squareName(next)} cuts a wall's corner`;
    }
    if (grid.settings['burrow.under'] === 'nothing' && wallsBetween(grid, { x, y }, next).length) {
      return `a wall is between ${squareName({ x, y })} and ${squareName(next)}`;
    }
  }
  return null;
}

/**
 * Why a creature can't step from one square to the next, or null when it can. Other creatures
 * are left to the engine.
 */
export function stepBlocked(grid, from, to, size = 1, body = {}) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const blocked = standBlocked(grid, to, size, to.altitude ?? 0, body);
  if (blocked) return blocked;
  const up = to.altitude ?? 0;
  if (up < 0 || from.altitude < 0) return underStepBlocked(grid, from, to, size, body);
  if (body.ghostly) return null;
  if (body.flows) return flowBlocked(grid, from, dx, dy, size);
  const over = passesOver(grid, Math.min(from.altitude ?? 0, up));
  const landing = spaceSquares({ position: to, size }).find(({ x, y }) => grid.furniture.has(key(x, y)));
  if (landing && up < (from.altitude ?? 0) && !passesOver(grid, up)) return `something stands on ${squareName(landing)}`;
  for (const { x, y } of spaceSquares({ position: from, size })) {
    const next = { x: x + dx, y: y + dy };
    // "Diagonal movement can't cross the corner of a wall" (page 13).
    if (dx && dy && (grid.wallSquares.has(key(next.x, y)) || grid.wallSquares.has(key(x, next.y)))) {
      return `the way from ${squareName({ x, y })} to ${squareName(next)} cuts a wall's corner`;
    }
    // Someone who fell onto furniture can get off it again.
    const passes = over || grid.furniture.has(key(x, y));
    if (wallsBetween(grid, { x, y }, next).some((w) => !(isLow(w) && passes))) {
      return `a wall is between ${squareName({ x, y })} and ${squareName(next)}`;
    }
  }
  return null;
}

/** Whether not even one square of a space has a way on: that is enough for a body that flows. */
function flowBlocked(grid, from, dx, dy, size) {
  const solid = ({ x, y }) => grid.wallSquares.has(key(x, y));
  const gets = spaceSquares({ position: from, size }).some(({ x, y }) => {
    const next = { x: x + dx, y: y + dy };
    if (solid({ x, y }) || solid(next)) return false;
    if (dx && dy && (solid({ x: next.x, y }) || solid({ x, y: next.y }))) return false;
    return !wallsBetween(grid, { x, y }, next).length;
  });
  return gets ? null : 'there is no gap to go through';
}

const heightAt = (grid, at, size) => heightOf(grid, { position: at, size, altitude: at.altitude });

/** Whether a creature is in the water: all of its space has to be. */
export const inWater = (grid, position, size = 1) =>
  grid.water.size > 0 && spaceSquares({ position, size }).every(({ x, y }) => grid.water.has(key(x, y)));

/** Whether a square is Difficult Terrain. Ice is (page 181), but not for everyone. */
const roughAt = (grid, { x, y }, onIce = false) =>
  grid.difficult.has(key(x, y)) || (!onIce && grid.ice.has(key(x, y)));

/** Whether a Long Jump of `feet` that began at `from` has turned on its way to `to`. */
export const jumpBends = (grid, from, to, feet) =>
  grid.settings['jump.path'] === 'straight' && 5 * Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y)) < feet;

/** Whether any of a space is Difficult Terrain. */
export const isRough = (grid, position, size = 1) => spaceSquares({ position, size }).some((square) => roughAt(grid, square));

/**
 * What the ground is like in a creature's space, for monsters' traits. Sunlight reaches
 * a creature when any of its squares is in it, unless magical Darkness fills that square.
 */
export function groundIn(grid, position, size = 1) {
  const altitude = position.altitude ?? 0;
  const squares = spaceSquares({ position, size });
  const water = altitude === 0 && inWater(grid, position, size);
  const under = altitude < 0;
  return {
    sunlit: !under && squares.some((square) => (isIn(grid.sunlit, square) || inSunlight(grid, square)) && !grid.magicalDark.has(key(square.x, square.y))),
    water,
    running: water && squares.some(({ x, y }) => grid.running.has(key(x, y))),
    // Inside a wall, or something too high to be over.
    inside: !under && (standBlocked(grid, position, size, altitude) !== null
      || (!passesOver(grid, altitude) && squares.some(({ x, y }) => grid.furniture.has(key(x, y))))),
    wall: !under && besideWall(grid, position, size),
    bare: squares.some((square) => isIn(grid.rock, square) || grid.ice.has(key(square.x, square.y)) || grid.water.has(key(square.x, square.y))),
  };
}

/** Whether a solid wall runs along the side of a space. */
function besideWall(grid, position, size) {
  return spaceSquares({ position, size }).some(({ x, y }) => [[0, -1], [-1, 0], [1, 0], [0, 1]].some(([dx, dy]) => {
    const next = { x: x + dx, y: y + dy };
    return grid.wallSquares.has(key(next.x, next.y)) || wallsBetween(grid, { x, y }, next).some((w) => w.blocks.includes('sight'));
  }));
}

/** Whether ground between two squares is too high for someone to be pushed over it, or pulled. */
export const pushBlocked = (grid, from, to, size = 1, way = 'push') =>
  grid.settings[`${way}.uphill`] === 'blocked' && !from.altitude && heightAt(grid, to, size) > heightAt(grid, from, size);

/** Feet the ground falls away between two squares. */
export const drop = (grid, from, to, size = 1) => Math.max(0, heightAt(grid, from, size) - heightAt(grid, to, size));

/**
 * Feet of movement a step costs. Difficult Terrain, climbing, swimming and crawling each cost 1
 * extra foot for every foot (pages 14, 178, 179 and 189), and stepping up 5 feet counts as 5 feet moved, not 10.
 * A square with an `altitude` is that many feet above its ground, and only a flyer can be there.
 * @param {object} [mover]
 * @param {boolean} [mover.difficult] something besides the map makes it Difficult Terrain
 * @param {Set<string>} [mover.clear] squares that a spell has made easy to cross
 * @param {number} [mover.times] feet paid for each foot, when an effect sets it higher
 * @param {boolean} [mover.climbs] it uses a Climb Speed
 * @param {boolean} [mover.flies] it is flying. Rough ground doesn't slow it while it's above it
 * @param {boolean} [mover.swims] it uses a Swim Speed
 * @param {boolean} [mover.crawls] it is Prone
 * @param {'half' | 'full'} [mover.burrows] it is under the ground, or on its way there or back.
 *   Solid rock costs it double when it is `half`
 * @param {boolean} [mover.on_ice] ice isn't Difficult Terrain to it
 * @param {boolean} [mover.sure] Difficult Terrain doesn't slow it (Ring of Free Action, page 238)
 */
export function stepCost(grid, from, to, size = 1, { difficult = false, clear, times = 1, climbs = false, flies = false, swims = false, crawls = false, burrows, on_ice: onIce = false, sure = false } = {}) {
  if (burrows) {
    const deep = Math.abs((to.altitude ?? 0) - (from.altitude ?? 0));
    const hard = burrows === 'half' && spaceSquares({ position: to, size }).some((square) => isIn(grid.rock, square));
    return Math.max(5, deep) * (hard ? 2 : 1);
  }
  const old = new Set(from.altitude ? [] : spaceSquares({ position: from, size }).map(({ x, y }) => key(x, y)));
  const rough = !sure && (difficult || (!to.altitude && spaceSquares({ position: to, size })
    .some((square) => !old.has(key(square.x, square.y)) && roughAt(grid, square, onIce) && !clear?.has(key(square.x, square.y)))));
  const rise = heightAt(grid, to, size) - heightAt(grid, from, size);
  const easyDrop = rise < 0 && rise >= -5 && grid.settings['height.down'] === 'drop-5-feet';
  const climbing = rise !== 0 && !easyDrop && !climbs && !flies;
  const swimming = !swims && !flies && !to.altitude && inWater(grid, to, size);
  const feet = Math.max(5, Math.abs(rise));
  return roundUpTo5(feet * (Math.max(times, rough ? 2 : 1) + (climbing ? 1 : 0) + (swimming ? 1 : 0) + (crawls ? 1 : 0)));
}

/** Whether the lines a-b and c-d meet, touching included. */
export function segmentsMeet(a, b, c, d) {
  const side = (o, p, q) => (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x);
  const between = (o, p, q) =>
    Math.min(o.x, p.x) <= q.x && q.x <= Math.max(o.x, p.x)
    && Math.min(o.y, p.y) <= q.y && q.y <= Math.max(o.y, p.y);
  const a1 = side(c, d, a);
  const b1 = side(c, d, b);
  const c1 = side(a, b, c);
  const d1 = side(a, b, d);
  if (a1 * b1 < 0 && c1 * d1 < 0) return true;
  return (a1 === 0 && between(c, d, a)) || (b1 === 0 && between(c, d, b))
    || (c1 === 0 && between(a, b, c)) || (d1 === 0 && between(a, b, d));
}

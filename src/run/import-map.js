// Import maps from virtual tabletops (Universal VTT) or plain pictures into our map format.
// Points in a UVTT file are in squares. map_origin is subtracted from every one.
// line_of_sight becomes walls that block movement and sight.
// objects_line_of_sight becomes barriers that block only movement (furniture, D28).
// Some programs, such as Arkenforge, leave line_of_sight empty and put walls and furniture together
// in objects_line_of_sight. Then a line that ends somewhere else is a wall, and a line that comes
// back to its start goes round an object, so it stays furniture.
// A portal with closed true is a door. One with closed false is a window: blocks movement,
// marked tall so flyers cannot pass it (D35), and gives Half Cover behind it (D28).
// Arkenforge draws round a door with several portals. They become one door, so that it opens as one.
// Lights: range is in squares (confirmed from UVTT docs), converted to feet.
// Difficult Terrain, cover and height are not recorded; the importer says so.
// The picture is saved as its own file and never goes into the fight state or the log.
// The picture already starts at map_origin, so its offset is [0, 0].
// A file without a picture gives a map without one.

import { createGrid, stepBlocked } from '../core/grid.js';
import { checkMap } from './formats.js';

const FEET_PER_SQUARE = 5;

/** Read a point that may be [x, y] or {x, y}. */
function point(p) {
  if (Array.isArray(p)) return { x: Number(p[0]), y: Number(p[1]) };
  if (p && typeof p === 'object') return { x: Number(p.x), y: Number(p.y) };
  return { x: 0, y: 0 };
}

/** Snap a coordinate that floating-point rounding put a hair outside the map. */
function snap(v, max) {
  if (v < 0 && v > -1e-9) return 0;
  if (v > max && v < max + 1e-9) return max;
  return v;
}

/** Clip a segment to the rectangle [0,w] x [0,h]. Returns null if wholly outside or zero length. */
function clipSegment(from, to, w, h) {
  let [x1, y1] = from;
  let [x2, y2] = to;
  // Zero length before clipping: leave it out.
  if (Math.abs(x1 - x2) < 1e-9 && Math.abs(y1 - y2) < 1e-9) return null;
  const dx = x2 - x1;
  const dy = y2 - y1;
  let t0 = 0, t1 = 1;
  const clip = (p, q) => {
    if (p === 0) return q >= 0;
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };
  if (!clip(-dx, x1) || !clip(dx, w - x1) || !clip(-dy, y1) || !clip(dy, h - y1)) return null;
  if (t0 >= t1) return null;
  let nx1 = x1 + t0 * dx;
  let ny1 = y1 + t0 * dy;
  let nx2 = x1 + t1 * dx;
  let ny2 = y1 + t1 * dy;
  // Snap ends that rounding put a hair outside.
  nx1 = snap(nx1, w); ny1 = snap(ny1, h);
  nx2 = snap(nx2, w); ny2 = snap(ny2, h);
  if (Math.abs(nx1 - nx2) < 1e-9 && Math.abs(ny1 - ny2) < 1e-9) return null;
  return { from: [nx1, ny1], to: [nx2, ny2] };
}

/** Turn a list of points into line segments, origin subtracted, cut off at the map edge. */
function segments(points, origin, size) {
  const segs = [];
  const [w, h] = size;
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = point(points[i]);
    const b = point(points[i + 1]);
    const from = [a.x - origin.x, a.y - origin.y];
    const to = [b.x - origin.x, b.y - origin.y];
    const clipped = clipSegment(from, to, w, h);
    if (clipped) segs.push(clipped);
  }
  return segs;
}

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** True when a line comes back to where it started, as the outline of an object does. */
function isOutline(line) {
  return line.length > 2 && distance(point(line[0]), point(line.at(-1))) < 1e-3;
}

/**
 * The two ends of each closed portal. Portals that follow on from each other and turn back towards
 * the first one's start are the outline of a single door, which is its longest side. Two halves of
 * a double door don't turn back, so they stay two doors.
 */
function doorLines(portals) {
  const chains = [];
  for (const portal of portals) {
    const bounds = portal.bounds ?? [];
    if (portal.closed !== true || bounds.length < 2) continue;
    const side = { a: point(bounds[0]), b: point(bounds[1]) };
    const chain = chains.at(-1);
    if (chain && distance(chain.at(-1).b, side.a) < 1e-3) chain.push(side);
    else chains.push([side]);
  }
  return chains.flatMap((chain) => {
    const longest = chain.reduce((best, side) => (distance(side.a, side.b) > distance(best.a, best.b) ? side : best));
    const turnsBack = chain.length > 2 && distance(chain[0].a, chain.at(-1).b) < distance(longest.a, longest.b) / 2;
    return turnsBack ? [longest] : chain;
  });
}

/** Whether opening a door lets a Medium creature step somewhere it couldn't. */
function doorLetsThrough(map, i) {
  const shut = createGrid(map, { doors: { [i]: 'closed' } });
  const open = createGrid(map, { doors: { [i]: 'open' } });
  const { from, to } = map.doors[i];
  const range = (axis) => {
    const start = Math.max(0, Math.floor(Math.min(from[axis], to[axis])) - 1);
    const end = Math.min(map.size[axis] - 1, Math.ceil(Math.max(from[axis], to[axis])));
    return Array.from({ length: Math.max(0, end - start + 1) }, (_, n) => start + n);
  };
  return range(0).some((x) => range(1).some((y) => [{ x: x + 1, y }, { x, y: y + 1 }].some((next) =>
    next.x < map.size[0] && next.y < map.size[1]
    && stepBlocked(shut, { x, y }, next) !== null && stepBlocked(open, { x, y }, next) === null)));
}

/** What someone should know about a map's doors before a fight on it. */
function doorNotes(map) {
  const doors = map.doors ?? [];
  const notes = [];
  const stuck = doors.filter((_, i) => !doorLetsThrough(map, i));
  if (stuck.length) {
    const where = stuck.map(({ from, to }) => `(${from.map((v) => +v.toFixed(2)).join(', ')}) to (${to.map((v) => +v.toFixed(2)).join(', ')})`);
    notes.push(`Nobody can walk through these doors even when they are open, because the wall beside them is in the way of every square: ${where.join('; ')}. A door has to leave the middle of a square clear, so widen or move it in the JSON, and the walls beside it.`);
  }
  const shut = doors.filter(({ state }) => state === 'closed').length;
  if (shut) notes.push(`${shut} ${shut === 1 ? 'door is' : 'doors are'} closed. Nobody opens doors during a fight yet, so ${shut === 1 ? 'it stays' : 'they stay'} shut.`);
  return notes;
}

const PICTURE_TYPES = { png: 'png', jpeg: 'jpg', webp: 'webp' };

/**
 * A map saved by the marking page (web/mark.html): our own format, with the picture inside it as
 * picture.data. The picture becomes a file of its own, named after the map.
 * @param {object} saved the parsed file
 * @param {string} [name] another id for the map
 * @returns {{ map: object, image: Buffer | null, notes: string[] }}
 */
export function fromMarked(saved, name = saved?.id) {
  if (!saved || typeof saved !== 'object' || !Array.isArray(saved.size)) throw new Error("The file isn't a map from the marking page.");
  const { picture, ...rest } = saved;
  const map = { ...rest, id: name };
  let image = null;
  if (picture) {
    const { data, ...about } = picture;
    const [, type, base64] = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(data ?? '') ?? [];
    if (!type) throw new Error('The map has no picture inside it. Open it on the marking page, choose its picture there and save it again.');
    image = Buffer.from(base64, 'base64');
    map.picture = { ...about, file: `${name}.${PICTURE_TYPES[type]}` };
  }
  const problems = checkMap(map);
  if (problems.length) throw new Error(`The marked map is not valid: ${problems.join(' ')}`);
  return { map, image, notes: doorNotes(map) };
}

/**
 * Import a Universal VTT JSON object.
 * @param {object} uvtt parsed .uvtt, .dd2vtt or .df2vtt
 * @param {string} name id for the map
 * @param {string} [imageFile] name of the picture file that will be saved beside the JSON.
 *   Only used when the file has a picture in it
 * @returns {{ map: object, notes: string[] }}
 */
export function fromUvtt(uvtt, name, imageFile = `${name}.png`) {
  if (!uvtt || typeof uvtt !== 'object') throw new Error('The file is not valid Universal VTT JSON.');
  const res = uvtt.resolution;
  if (!res?.map_size || !res.map_origin || res.pixels_per_grid == null) {
    throw new Error('The Universal VTT file is missing resolution.map_origin, map_size or pixels_per_grid.');
  }
  const origin = res.map_origin;
  const size = [Math.round(res.map_size.x), Math.round(res.map_size.y)];

  const walls = [];
  const doors = [];

  for (const line of uvtt.line_of_sight ?? []) {
    for (const seg of segments(line, origin, size)) {
      walls.push({ ...seg, blocks: ['move', 'sight'] });
    }
  }
  const wallsAmongObjects = walls.length === 0;
  const amongObjects = { walls: 0, outlines: 0 };
  for (const line of uvtt.objects_line_of_sight ?? []) {
    const isWall = wallsAmongObjects && !isOutline(line);
    const segs = segments(line, origin, size);
    if (segs.length) amongObjects[isWall ? 'walls' : 'outlines'] += 1;
    for (const seg of segs) {
      walls.push({ ...seg, blocks: isWall ? ['move', 'sight'] : ['move'] });
    }
  }
  for (const { a, b } of doorLines(uvtt.portals ?? [])) {
    for (const seg of segments([a, b], origin, size)) doors.push({ ...seg, state: 'closed' });
  }
  for (const portal of uvtt.portals ?? []) {
    if (portal.closed === true) continue;
    for (const seg of segments((portal.bounds ?? []).slice(0, 2), origin, size)) {
      walls.push({ ...seg, blocks: ['move'], tall: true });
    }
  }

  const lights = (uvtt.lights ?? []).map((light) => {
    const rangeFeet = Math.round((light.range ?? 0) * FEET_PER_SQUARE);
    const at = [
      Math.max(0, Math.min(size[0], (light.position?.x ?? 0) - origin.x)),
      Math.max(0, Math.min(size[1], (light.position?.y ?? 0) - origin.y)),
    ];
    return {
      at,
      bright: Math.round(rangeFeet / 2),
      dim: rangeFeet,
    };
  });

  const map = {
    id: name,
    name: name.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
    type: 'map',
    source: 'imported',
    rulesVersion: '1.0',
    size,
    light: 'bright',
    walls,
    doors,
    lights,
  };
  if (uvtt.image) {
    map.picture = {
      file: imageFile,
      pixelsPerSquare: res.pixels_per_grid,
      offset: [0, 0], // picture already starts at map_origin
    };
  }

  const problems = checkMap(map);
  if (problems.length) throw new Error(`Imported map is not valid: ${problems.join(' ')}`);

  const notes = [];
  if (!uvtt.image) notes.push('The file has no picture in it, so the map has none.');
  if (wallsAmongObjects && amongObjects.walls + amongObjects.outlines > 0) {
    notes.push(`The file doesn't say which of its lines are walls. Lines that end somewhere else became walls (${amongObjects.walls}), and lines that come back to their start became furniture, which can be seen over (${amongObjects.outlines}). A room or pillar drawn as a closed shape needs "sight" added to its "blocks" by hand.`);
  }

  notes.push(...doorNotes(map));

  return {
    map,
    notes: [
      ...notes,
      'Universal VTT files do not record Difficult Terrain, cover or height. Add those on the marking page: open web/mark.html, and there the map from content/maps and its picture. Then bring the saved map in with --replace.',
      'Light range is in squares; bright is half the range in feet (a guess), dim the full range.',
    ],
  };
}

/**
 * Map from a plain picture. Give size in squares, or pixelsPerSquare together with pixel width and height.
 */
export function fromPicture({ name, file, size, pixelsPerSquare, width, height }) {
  let mapSize = size;
  let pps = pixelsPerSquare;
  if (!mapSize && pps != null && width != null && height != null) {
    mapSize = [Math.round(width / pps), Math.round(height / pps)];
  }
  if (!mapSize) throw new Error('Give the size in squares, or both pixels per square and the picture\'s pixel size.');
  if (pps == null && width != null) pps = width / mapSize[0];
  if (pps == null) pps = 100;

  const map = {
    id: name,
    name: name.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
    type: 'map',
    source: 'imported',
    rulesVersion: '1.0',
    size: mapSize,
    light: 'bright',
    picture: { file, pixelsPerSquare: pps, offset: [0, 0] },
  };
  const problems = checkMap(map);
  if (problems.length) throw new Error(`Map is not valid: ${problems.join(' ')}`);
  return { map, notes: ['Plain pictures have no walls, doors or lights. Mark them by hand.'] };
}

/** True when a creature can step between two squares on the map (doors closed by default). */
export function canStep(map, from, to, doors = {}) {
  const grid = createGrid(map, { doors });
  return stepBlocked(grid, from, to) === null;
}

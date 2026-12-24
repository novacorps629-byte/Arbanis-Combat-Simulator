// Import maps from virtual tabletops (Universal VTT) or plain pictures into our map format.
// Points in a UVTT file are in squares. map_origin is subtracted from every one.
// line_of_sight becomes walls that block movement and sight.
// objects_line_of_sight becomes barriers that block only movement (furniture, D28).
// A portal with closed true is a door. One with closed false is a window: blocks movement,
// marked tall so flyers cannot pass it (D35), and gives Half Cover behind it (D28).
// Lights: range is in squares (confirmed from UVTT docs), converted to feet.
// Difficult Terrain, cover and height are not recorded; the importer says so.
// The picture is saved as its own file and never goes into the fight state or the log.
// The picture already starts at map_origin, so its offset is [0, 0].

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

/**
 * Import a Universal VTT JSON object.
 * @param {object} uvtt parsed .uvtt, .dd2vtt or .df2vtt
 * @param {string} name id for the map
 * @param {string} [imageFile] name of the picture file that will be saved beside the JSON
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
  for (const line of uvtt.objects_line_of_sight ?? []) {
    for (const seg of segments(line, origin, size)) {
      walls.push({ ...seg, blocks: ['move'] });
    }
  }
  for (const portal of uvtt.portals ?? []) {
    const bounds = portal.bounds ?? [];
    if (bounds.length < 2) continue;
    const a = point(bounds[0]);
    const b = point(bounds[1]);
    const from = [a.x - origin.x, a.y - origin.y];
    const to = [b.x - origin.x, b.y - origin.y];
    const clipped = clipSegment(from, to, size[0], size[1]);
    if (!clipped) continue;
    if (portal.closed === true) {
      doors.push({ from: clipped.from, to: clipped.to, state: 'closed' });
    } else {
      walls.push({ from: clipped.from, to: clipped.to, blocks: ['move'], tall: true });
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
    picture: {
      file: imageFile,
      pixelsPerSquare: res.pixels_per_grid,
      offset: [0, 0], // picture already starts at map_origin
    },
  };

  const problems = checkMap(map);
  if (problems.length) throw new Error(`Imported map is not valid: ${problems.join(' ')}`);

  return {
    map,
    notes: [
      'Universal VTT files do not record Difficult Terrain, cover or height. Add those by hand in the JSON until the marking page (P42) exists.',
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

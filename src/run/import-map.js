// Import maps from virtual tabletops (Universal VTT) or plain pictures into our map format.
// Points in a UVTT file are in squares. map_origin is subtracted from every one.
// line_of_sight becomes walls that block movement and sight.
// objects_line_of_sight becomes barriers that block only movement (furniture, D28).
// A portal with closed true is a door. One with closed false is a window: blocks movement,
// marked tall so flyers cannot pass it (D35), and gives Half Cover behind it (D28).
// Lights: range is in squares (confirmed from UVTT docs), converted to feet.
// Difficult Terrain, cover and height are not recorded; the importer says so.
// The picture is saved as its own file and never goes into the fight state or the log.

import { createGrid, stepBlocked } from '../core/grid.js';
import { checkMap } from './formats.js';

const FEET_PER_SQUARE = 5;

/** Turn a list of [x, y] points into line segments, origin subtracted. */
function segments(points, origin) {
  const segs = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const from = [points[i][0] - origin.x, points[i][1] - origin.y];
    const to = [points[i + 1][0] - origin.x, points[i + 1][1] - origin.y];
    if (from[0] !== to[0] || from[1] !== to[1]) segs.push({ from, to });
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
    for (const seg of segments(line, origin)) {
      walls.push({ ...seg, blocks: ['move', 'sight'] });
    }
  }
  for (const line of uvtt.objects_line_of_sight ?? []) {
    for (const seg of segments(line, origin)) {
      walls.push({ ...seg, blocks: ['move'] });
    }
  }
  for (const portal of uvtt.portals ?? []) {
    const bounds = portal.bounds ?? [];
    if (bounds.length < 2) continue;
    const from = [bounds[0].x - origin.x, bounds[0].y - origin.y];
    const to = [bounds[1].x - origin.x, bounds[1].y - origin.y];
    if (portal.closed === true) {
      doors.push({ from, to, state: 'closed' });
    } else {
      walls.push({ from, to, blocks: ['move'], tall: true });
    }
  }

  const lights = (uvtt.lights ?? []).map((light) => {
    const rangeFeet = Math.round((light.range ?? 0) * FEET_PER_SQUARE);
    return {
      at: [light.position.x - origin.x, light.position.y - origin.y],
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
      offset: [-(origin.x * res.pixels_per_grid), -(origin.y * res.pixels_per_grid)],
    },
  };

  const problems = checkMap(map);
  if (problems.length) throw new Error(`Imported map is not valid: ${problems.join(' ')}`);

  return {
    map,
    notes: [
      'Universal VTT files do not record Difficult Terrain, cover or height. Add those by hand in the JSON until the marking page (P42) exists.',
      'Light range is in squares; bright is half the range in feet, dim the full range.',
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

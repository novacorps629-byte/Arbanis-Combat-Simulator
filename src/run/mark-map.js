// Build a map object in the simulator's format from markings made on a picture.
// Used by the offline marking page (web/mark.html) and by tests.
// The format matches the Build Plan and src/run/formats.js.
// "tall" is the D35 mark: a wall nobody can fly over.

import { checkMap } from './formats.js';

const FEET_PER_SQUARE = 5;

/** "C7" from zero-based { x: 2, y: 6 }. Columns go on after Z with AA. */
export function squareName(x, y) {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0) return null;
  let col = '';
  let n = x + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    col = String.fromCharCode(65 + r) + col;
    n = Math.floor((n - 1) / 26);
  }
  return col + (y + 1);
}

/** Zero-based { x, y } from "C7". Returns null for anything else. */
export function squareAt(name) {
  const match = /^([A-Z]{1,2})([1-9]\d{0,2})$/.exec(name);
  if (!match) return null;
  const x = [...match[1]].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;
  return { x, y: Number(match[2]) - 1 };
}

/**
 * Build a map from markings.
 * markings: {
 *   id, name, size: [w, h], light?, source?, rulesVersion?,
 *   walls: [{ from: [x,y], to: [x,y], blocks?: ['move','sight'], tall?: bool }],
 *   doors: [{ from, to, state?: 'open'|'closed' }],
 *   difficult: [square names or {x,y}],
 *   cover: { squareName: 'half'|'three-quarters'|'total' },
 *   raised: { squareName: feet },
 *   picture?: { file, pixelsPerSquare, offset? }
 * }
 * Returns { map, problems }. problems is empty when the map is valid.
 */
export function buildMap(markings) {
  const problems = [];
  const id = String(markings.id || '').trim();
  const name = String(markings.name || '').trim() || id;
  const size = markings.size;
  if (!Array.isArray(size) || size.length !== 2 || !size.every((n) => Number.isInteger(n) && n >= 1 && n <= 500)) {
    problems.push('size must be [width, height] of whole squares from 1 to 500');
  }
  const light = markings.light || 'bright';
  if (!['bright', 'dim', 'dark'].includes(light)) problems.push(`light "${light}" is not bright, dim or dark`);

  const squares = {};
  // Difficult Terrain
  const difficult = [];
  for (const item of markings.difficult || []) {
    const sq = typeof item === 'string' ? item : squareName(item.x, item.y);
    if (sq) difficult.push(sq);
  }
  if (difficult.length) squares.difficult = difficult;

  // Cover
  const cover = {};
  for (const [key, value] of Object.entries(markings.cover || {})) {
    const sq = /^[A-Z]/.test(key) ? key : squareName(...key.split(',').map(Number));
    if (sq && ['half', 'three-quarters', 'total'].includes(value)) cover[sq] = value;
  }
  if (Object.keys(cover).length) squares.cover = cover;

  // Height (raised)
  const raised = {};
  for (const [key, value] of Object.entries(markings.raised || {})) {
    const sq = /^[A-Z]/.test(key) ? key : squareName(...key.split(',').map(Number));
    const feet = Number(value);
    if (sq && Number.isFinite(feet) && feet > 0) raised[sq] = feet;
  }
  if (Object.keys(raised).length) squares.raised = raised;

  // Walls with optional tall (D35)
  const walls = [];
  for (const w of markings.walls || []) {
    if (!Array.isArray(w.from) || !Array.isArray(w.to)) continue;
    const wall = {
      from: [Number(w.from[0]), Number(w.from[1])],
      to: [Number(w.to[0]), Number(w.to[1])],
      blocks: Array.isArray(w.blocks) && w.blocks.length ? w.blocks : ['move', 'sight'],
    };
    if (w.tall === true) wall.tall = true;
    walls.push(wall);
  }

  // Doors
  const doors = [];
  for (const d of markings.doors || []) {
    if (!Array.isArray(d.from) || !Array.isArray(d.to)) continue;
    doors.push({
      from: [Number(d.from[0]), Number(d.from[1])],
      to: [Number(d.to[0]), Number(d.to[1])],
      state: d.state === 'open' ? 'open' : 'closed',
    });
  }

  const map = {
    id,
    name,
    type: 'map',
    source: markings.source || 'Marked by hand',
    rulesVersion: markings.rulesVersion || '1.0',
    size: size || [1, 1],
    light,
  };
  if (Object.keys(squares).length) map.squares = squares;
  if (walls.length) map.walls = walls;
  if (doors.length) map.doors = doors;
  if (markings.picture && markings.picture.file) {
    map.picture = {
      file: markings.picture.file,
      pixelsPerSquare: Number(markings.picture.pixelsPerSquare) || 100,
      offset: markings.picture.offset || [0, 0],
    };
  }

  // Validate with the real checker when size is sane
  if (problems.length === 0) {
    const checked = checkMap(map);
    problems.push(...checked);
  }
  return { map, problems };
}

/** A minimal setup that uses a marked map, so a fight can be run on it. */
export function setupFor(map, { party = [], enemies = [] } = {}) {
  return {
    id: `${map.id}-fight`,
    name: `Fight on ${map.name}`,
    type: 'setup',
    source: 'Marked map',
    rulesVersion: map.rulesVersion || '1.0',
    map: map.id,
    sides: [
      { name: 'party', profile: 'careful-party', members: party },
      { name: 'enemies', profile: 'eager-raiders', members: enemies },
    ],
    limits: { maxRounds: 30 },
  };
}

// Battle maps that a dungeon master makes during a game (P44, part b): it draws a place as text, and
// gets a map to fight on, a picture of it and a text drawing of how the fight stands.
//
// THE FORMAT. test/run/dm/cellar.txt is an example, and cellar.json is exactly what comes out of it.
// First come lines of "name: value", then "map:" and the drawing, one sign for each square of 5 feet.
// An empty line or the end of the text ends the drawing, and more lines may follow it.
//
//   name: Flooded cellar      needed
//   light: dark               bright (as when left out), dim or dark
//   sunlight: yes             the whole map is in sunlight
//   floor: rock               earth or rock. Left out, the map doesn't say
//   size: 20x12               needed without a drawing, for open ground. With one, it has to agree
//   at C4-E5: shallow, fog    more about a square or a block of squares, beside its sign
//   light at C4: 20/40        a light in the middle of C4: bright to 20 feet, and dim to 40 from it
//
// The signs, and what each becomes in the map (formats.js, checkMap):
//
//   .  floor                                  #  wall
//   %  wall of natural rock: wall and rock    ,  Difficult Terrain
//   ;  undergrowth: difficult and plants      t  trees: difficult, trees and Half Cover
//   -  shallow water                          ~  deep water
//   r  deep running water: water and running  ^  ice
//   n  low things, such as a table or crates: difficult and Half Cover
//   m  what is seen past but not walked through, such as a pillar or boulder: four walls round the
//      square that block only "move", and Three-Quarters Cover
//   o  a window or arrow slit: the same, and its walls are "tall"
//   +  closed door    =  locked door    /  open door
//   f  thick fog or smoke: obscured, heavy    s  haze: obscured, light
//   *  a torch: a light at its middle, bright 20 and dim 40
//   1 to 9  raised ground, 5 feet for each
//   A to Z  a mark on plain floor, for where creatures stand. A letter may be used many times
//
// A door's square is floor, and the door is a line on one edge of it. With something solid to its
// left and right (#, %, o, m or the edge of the map) it is the top edge, and with that above and
// below it, the left edge. The same door signs side by side make one wide door. Both ways or neither
// is a problem to report.
//
// The words for "at" lines: difficult, shallow, water, running water, ice, undergrowth, trees, fog,
// haze, sunlight, half cover, three-quarters cover, total cover, and raised with a number of feet.
//
// This file only works on text and data. It doesn't read files, print or use the clock.

import { slug } from './names.js';
import { squareAt, checkMap } from './formats.js';
import { parseSquare } from '../core/grid.js';
import { doorName } from '../core/doors.js';
import { boardOf, SIZE, EDGE, esc, shortName } from '../../web/ground.js';

const SOLID_SIGNS = new Set(['#', '%', 'o', 'm']);

const SIGN_MAP = {
  '.': {},
  '#': { wall: true },
  '%': { wall: true, rock: true },
  ',': { difficult: true },
  ';': { difficult: true, plants: true },
  't': { difficult: true, trees: true, cover: 'half' },
  '-': { shallow: true },
  '~': { water: true },
  'r': { water: true, running: true },
  '^': { ice: true },
  'n': { difficult: true, cover: 'half' },
  'm': { cover: 'three-quarters', barrier: true },
  'o': { cover: 'three-quarters', barrier: true, tall: true },
  '+': { door: 'closed' },
  '=': { door: 'locked' },
  '/': { door: 'open' },
  'f': { obscured: 'heavy' },
  's': { obscured: 'light' },
  '*': { torch: true },
};

function colName(x) {
  let letters = '';
  for (let n = x + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  }
  return letters;
}

function squareNameFrom(x, y) {
  return colName(x) + (y + 1);
}

function isSolid(sign, edge) {
  return edge || (sign && SOLID_SIGNS.has(sign));
}

/**
 * Reads a drawing.
 */
export function readScene(text, options = {}) {
  const problems = [];
  const rawLines = text.split(/\r?\n/);
  let i = 0;
  const headers = {};
  // Headers
  while (i < rawLines.length) {
    const line = rawLines[i].trim();
    if (line.startsWith('map:')) break;
    if (!line) {
      i++;
      continue;
    }
    const colon = line.indexOf(':');
    if (colon > 0) {
      const key = line.slice(0, colon).trim().toLowerCase();
      const value = line.slice(colon + 1).trim();
      headers[key] = value;
    }
    i++;
  }
  if (rawLines[i]?.trim().startsWith('map:')) i++;

  // Map rows: non-empty lines until blank
  const mapRows = [];
  while (i < rawLines.length && rawLines[i].trim() && !rawLines[i].trim().startsWith('at ') && !rawLines[i].trim().startsWith('light at ')) {
    mapRows.push(rawLines[i].replace(/\s+$/, ''));
    i++;
  }
  while (i < rawLines.length && !rawLines[i].trim()) i++;

  // Collect at and light lines from anywhere
  const atLines = [];
  const lightLines = [];
  for (const raw of rawLines) {
    const line = raw.trim();
    if (line.startsWith('at ')) atLines.push(line);
    else if (line.startsWith('light at ')) lightLines.push(line);
  }

  const name = headers.name;
  if (!name) problems.push('No name.');

  let width = 0;
  let height = mapRows.length;
  if (mapRows.length) {
    const lengths = mapRows.map(r => r.length);
    width = lengths[0];
    if (lengths.some(l => l !== width)) {
      problems.push(`Rows of different lengths: ${[...new Set(lengths)].join(', ')}.`);
    }
    if (width > 500 || height > 500) problems.push('More than 500 squares on a side.');
  }

  if (headers.size) {
    const [w, h] = headers.size.split('x').map(Number);
    if (mapRows.length && (w !== width || h !== height)) {
      problems.push(`Size ${headers.size} does not agree with the drawing, which is ${width} by ${height}.`);
    }
    if (!mapRows.length) {
      width = w;
      height = h;
      if (width > 500 || height > 500) problems.push('More than 500 squares on a side.');
    }
  } else if (!mapRows.length) {
    problems.push('No map and no size.');
  }

  const light = headers.light || 'bright';
  if (!['bright', 'dim', 'dark'].includes(light)) problems.push(`Unknown light: ${light}.`);

  const floor = headers.floor;
  if (floor && !['earth', 'rock'].includes(floor)) problems.push(`Unknown floor: ${floor}.`);

  const sunlight = headers.sunlight === 'yes';

  const squares = {
    wall: [], difficult: [], shallow: [], water: [], running: [], ice: [],
    rock: [], plants: [], trees: [], sunlight: [], raised: {}, obscured: {}, cover: {},
  };
  const marks = {};
  const doorPositions = [];
  const lights = [];
  const walls = [];

  for (let y = 0; y < height; y++) {
    const row = mapRows[y] || '';
    for (let x = 0; x < width; x++) {
      const sign = row[x] || '.';
      const sq = squareNameFrom(x, y);
      if (sign >= 'A' && sign <= 'Z') {
        (marks[sign] ||= []).push(sq);
        continue;
      }
      if (sign >= '1' && sign <= '9') {
        squares.raised[sq] = Number(sign) * 5;
        continue;
      }
      const props = SIGN_MAP[sign];
      if (!props) {
        problems.push(`Unknown sign "${sign}" at ${sq}.`);
        continue;
      }
      if (props.wall) squares.wall.push(sq);
      if (props.rock) squares.rock.push(sq);
      if (props.difficult) squares.difficult.push(sq);
      if (props.plants) squares.plants.push(sq);
      if (props.trees) squares.trees.push(sq);
      if (props.shallow) squares.shallow.push(sq);
      if (props.water) squares.water.push(sq);
      if (props.running) squares.running.push(sq);
      if (props.ice) squares.ice.push(sq);
      if (props.obscured) squares.obscured[sq] = props.obscured;
      if (props.cover) squares.cover[sq] = props.cover;
      if (props.torch) lights.push({ at: [x + 0.5, y + 0.5], bright: 20, dim: 40 });
      if (props.door) doorPositions.push({ x, y, state: props.door });
      if (props.barrier) {
        const blocks = ['move'];
        const tall = !!props.tall;
        const wall = (from, to) => {
          const w = { from, to, blocks };
          if (tall) w.tall = true;
          return w;
        };
        walls.push(
          wall([x, y], [x + 1, y]),
          wall([x + 1, y], [x + 1, y + 1]),
          wall([x + 1, y + 1], [x, y + 1]),
          wall([x, y + 1], [x, y]),
        );
      }
    }
  }

  // Group doors that are adjacent same state
  const mapDoors = [];
  const used = new Set();
  for (const pos of doorPositions) {
    const key = `${pos.x},${pos.y}`;
    if (used.has(key)) continue;
    const group = [pos];
    used.add(key);
    let added = true;
    while (added) {
      added = false;
      for (const other of doorPositions) {
        const okey = `${other.x},${other.y}`;
        if (used.has(okey) || other.state !== pos.state) continue;
        if (group.some(g => Math.abs(g.x - other.x) + Math.abs(g.y - other.y) === 1)) {
          group.push(other);
          used.add(okey);
          added = true;
        }
      }
    }
    const minX = Math.min(...group.map(g => g.x));
    const maxX = Math.max(...group.map(g => g.x));
    const minY = Math.min(...group.map(g => g.y));
    const maxY = Math.max(...group.map(g => g.y));
    // Judge solid by the whole group (ends)
    const leftSolid = minX === 0 || SOLID_SIGNS.has(mapRows[minY]?.[minX - 1] || '.');
    const rightSolid = maxX === width - 1 || SOLID_SIGNS.has(mapRows[minY]?.[maxX + 1] || '.');
    const upSolid = minY === 0 || SOLID_SIGNS.has(mapRows[minY - 1]?.[minX] || '.');
    const downSolid = maxY === height - 1 || SOLID_SIGNS.has(mapRows[maxY + 1]?.[minX] || '.');
    const lrSolid = leftSolid && rightSolid;
    const udSolid = upSolid && downSolid;
    if (lrSolid && udSolid) {
      problems.push(`Door has solid on all sides near ${squareNameFrom(minX, minY)}.`);
    } else if (!lrSolid && !udSolid) {
      problems.push(`Door has nothing solid beside it near ${squareNameFrom(minX, minY)}.`);
    } else if (lrSolid) {
      // top edge
      mapDoors.push({ from: [minX, minY], to: [maxX + 1, minY], state: pos.state });
    } else {
      // left edge
      mapDoors.push({ from: [minX, minY], to: [minX, maxY + 1], state: pos.state });
    }
  }

  // At lines
  for (const line of atLines) {
    const m = /^at ([A-Z]+\d+(?:-[A-Z]+\d+)?): (.*)$/.exec(line);
    if (!m) {
      problems.push(`Bad at line: ${line}`);
      continue;
    }
    const range = m[1];
    const words = m[2].split(',').map(w => w.trim().toLowerCase());
    const parts = range.split('-');
    let start = squareAt(parts[0]);
    let end = squareAt(parts[1] || parts[0]);
    if (start && end && (start.x > end.x || start.y > end.y)) [start, end] = [end, start];
    if (!start || !end) {
      problems.push(`Bad squares in ${line}`);
      continue;
    }
    for (let y = start.y; y <= end.y; y++) {
      for (let x = start.x; x <= end.x; x++) {
        if (x >= width || y >= height || x < 0 || y < 0) {
          problems.push(`Square ${squareNameFrom(x, y)} is off the map.`);
          continue;
        }
        const sq = squareNameFrom(x, y);
        for (const word of words) {
          if (word === 'difficult') squares.difficult.push(sq);
          else if (word === 'shallow') squares.shallow.push(sq);
          else if (word === 'water') squares.water.push(sq);
          else if (word === 'running water') { squares.running.push(sq); squares.water.push(sq); }
          else if (word === 'ice') squares.ice.push(sq);
          else if (word === 'undergrowth') {
            squares.plants.push(sq);
            squares.difficult.push(sq);
          } else if (word === 'trees') {
            squares.trees.push(sq);
            squares.difficult.push(sq);
            squares.cover[sq] = 'half';
          } else if (word === 'fog') squares.obscured[sq] = 'heavy';
          else if (word === 'haze') squares.obscured[sq] = 'light';
          else if (word === 'sunlight') squares.sunlight.push(sq);
          else if (word === 'half cover') squares.cover[sq] = 'half';
          else if (word === 'three-quarters cover') squares.cover[sq] = 'three-quarters';
          else if (word === 'total cover') squares.cover[sq] = 'total';
          else if (word.startsWith('raised ')) {
            const feet = parseInt(word.slice(7), 10);
            if (!isNaN(feet)) squares.raised[sq] = feet;
            else problems.push(`Bad raised in ${line}`);
          } else {
            problems.push(`Unknown word "${word}" in ${line}`);
          }
        }
      }
    }
  }

  // Lights
  for (const line of lightLines) {
    const m = /^light at ([A-Z]+\d+): (\d+)\/(\d+)$/.exec(line);
    if (!m) {
      problems.push(`Bad light line: ${line}`);
      continue;
    }
    const at = squareAt(m[1]);
    if (!at || at.x >= width || at.y >= height) {
      problems.push(`Light square off the map: ${line}`);
      continue;
    }
    lights.push({ at: [at.x + 0.5, at.y + 0.5], bright: Number(m[2]), dim: Number(m[3]) });
  }

  // Dedup
  for (const k of ['wall', 'difficult', 'shallow', 'water', 'running', 'ice', 'rock', 'plants', 'trees']) {
    if (squares[k]) squares[k] = [...new Set(squares[k])];
  }

  const id = options.id || (name ? slug(name) : 'unnamed');
  const map = {
    id,
    name: name || '',
    type: 'map',
    source: 'the dungeon master',
    size: [width, height],
    light,
    ...(floor ? { floor } : {}),
    ...(sunlight ? { sunlight: true } : {}),
    squares,
    walls,
    doors: mapDoors,
    lights,
  };

  // Clean empty collections
  if (!Object.keys(squares.raised).length) delete squares.raised;
  if (!Object.keys(squares.obscured).length) delete squares.obscured;
  if (!Object.keys(squares.cover).length) delete squares.cover;
  for (const k of Object.keys(squares)) {
    if (Array.isArray(squares[k]) && squares[k].length === 0) delete squares[k];
  }

  problems.push(...checkMap(map));

  if (problems.length) return { map: null, marks, problems };
  return { map, marks, problems: [] };
}

/**
 * The map in plain sentences...
 */
export function tellScene({ map, marks = {} }) {
  if (!map) return ['No map.'];
  const [w, h] = map.size;
  const lines = [
    `The map is ${w * 5} by ${h * 5} feet.`,
    `The light is ${map.light}.`,
  ];
  if (map.floor) lines.push(`The floor is ${map.floor}.`);
  if (map.sunlight) lines.push('The whole map is in sunlight.');
  if (map.doors?.length) {
    for (const door of map.doors) {
      const where = doorName(door, map.size);
      lines.push(`There is a ${door.state} door ${where}.`);
    }
  }
  const sq = map.squares || {};
  if (sq.water?.length) lines.push(`There is deep water at ${sq.water.join(', ')}.`);
  if (sq.shallow?.length) lines.push(`There is shallow water at ${sq.shallow.join(', ')}.`);
  if (sq.raised) {
    lines.push('Raised ground: ' + Object.entries(sq.raised).map(([s, f]) => `${s} is ${f} feet up`).join(', ') + '.');
  }
  if (sq.cover) {
    lines.push('Cover: ' + Object.entries(sq.cover).map(([s, c]) => `${s} has ${c} cover`).join(', ') + '.');
  }
  if (sq.obscured) {
    lines.push('Fog: ' + Object.entries(sq.obscured).map(([s, o]) => `${s} has ${o} fog`).join(', ') + '.');
  }
  if (map.lights?.length) {
    for (const light of map.lights) {
      const [x, y] = light.at;
      lines.push(`There is a light at ${squareNameFrom(Math.floor(x), Math.floor(y))}, bright ${light.bright} feet, dim ${light.dim} feet.`);
    }
  }
  for (const [letter, places] of Object.entries(marks)) {
    lines.push(`Mark ${letter} is at ${places.join(', ')}.`);
  }
  return lines;
}

/**
 * The picture...
 */
export function drawFight(standing) {
  const { map, creatures = [] } = standing;
  const css = `:root{--bg:#fff;--ink:#10131a;--soft:#565d69;--line:#d4d8df;--panel:#f3f5f8;--grid:#c5cad3;--rough:#8b7a55;--ground:#fbfbfa;--ours:#0b4f8a;--theirs:#b3121d;--on:#fff;--good:#17703c;--mark:#ffd84a}`;
  let svg = boardOf(map);
  svg = svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');
  svg = svg.replace('>', `><style>${css}</style>`);
  const tokens = creatures.map((c) => {
    const { x, y } = parseSquare(c.at);
    const size = c.size || 1;
    const cx = (x + size / 2) * SIZE;
    const cy = (y + size / 2) * SIZE;
    const r = size * SIZE / 2 - 5;
    const color = c.isOurs ? 'var(--ours)' : 'var(--theirs)';
    const short = shortName(c.name);
    let token = `<g><title>${esc(c.name)}</title>`;
    if (c.isTurn) token += `<circle cx="${cx}" cy="${cy}" r="${r + 4}" fill="var(--mark)"/>`;
    token += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${c.isDown ? 'var(--ground)' : color}" stroke="var(--line)" stroke-width="4"/>`;
    token += `<text x="${cx}" y="${cy + 5}" text-anchor="middle" font-size="${size > 1 ? 18 : 14}" font-weight="700" fill="${c.isDown ? color : 'var(--on)'}">${esc(short)}</text>`;
    token += '</g>';
    return token;
  }).join('');
  const legend = creatures.map(c => `${esc(c.name)} (${c.isOurs ? 'ours' : 'theirs'}${c.isDown ? ', down' : ''}${c.isTurn ? ', turn' : ''})`).join('; ');
  const legendY = map.size[1] * SIZE + EDGE + 20;
  svg = svg.replace('<g id="live"></g>', `<g id="live">${tokens}</g><text x="0" y="${legendY}" font-size="14" fill="var(--ink)">${legend}</text>`);
  return svg;
}

/**
 * The same as lines of text...
 */
export function textFight(standing) {
  const { map, creatures = [] } = standing;
  const [w, h] = map.size;
  const grid = Array.from({ length: h }, () => Array(w).fill('.'));
  const used = new Set();
  const legend = [];
  for (const c of creatures) {
    let letter = (c.isOurs ? c.name[0] : c.name[0]?.toLowerCase()) || (c.isOurs ? 'A' : 'a');
    let attempt = 0;
    while (used.has(letter)) {
      attempt++;
      letter = String.fromCharCode(letter.charCodeAt(0) + 1);
      if (attempt > 20) letter = c.isOurs ? 'X' : 'x';
    }
    used.add(letter);
    const { x, y } = parseSquare(c.at);
    const size = c.size || 1;
    for (let dy = 0; dy < size; dy++) {
      for (let dx = 0; dx < size; dx++) {
        if (y + dy < h && x + dx < w) grid[y + dy][x + dx] = letter;
      }
    }
    legend.push(`${letter}: ${c.name}${c.isDown ? ' (down)' : ''}${c.isTurn ? ' (turn)' : ''}`);
  }
  const header = '  ' + Array.from({ length: w }, (_, i) => colName(i)).join('');
  const body = grid.map((row, y) => `${String(y + 1).padStart(2)} ${row.join('')}`);
  return [header, ...body, '', ...legend, '', 'Signs: # wall, . floor, ~ deep water, - shallow, m pillar, o window, + door, etc.'];
}

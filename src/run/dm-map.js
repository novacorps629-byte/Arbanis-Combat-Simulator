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
// A block leaves the walls in it alone, so that a whole room can be filled with fog.
//
// This file only works on text and data. It doesn't read files, print or use the clock.

import { columnName } from '../../web/frames.js';
import { boardOf, doorsOf, EDGE, esc, shortName, SIZE } from '../../web/ground.js';
import { doorName, doorState } from '../core/doors.js';
import { parseSquare, squareName } from '../core/grid.js';
import { checkMap, squareAt } from './formats.js';
import { slug } from './names.js';

const BIGGEST = 500; // squares on a side, as checkMap has it
const NAMES = ['name', 'light', 'sunlight', 'floor', 'size'];
const DOORS = { '+': 'closed', '=': 'locked', '/': 'open' };
const FOG = { heavy: 'f', light: 's' };

/** What each sign puts on its square, and what it means. Marks, doors and heights are dealt with apart. */
const SIGNS = {
  '.': { means: 'floor' },
  '#': { lists: ['wall'], means: 'wall' },
  '%': { lists: ['wall', 'rock'], means: 'wall of natural rock' },
  ',': { lists: ['difficult'], means: 'Difficult Terrain' },
  ';': { lists: ['difficult', 'plants'], means: 'undergrowth, Difficult Terrain' },
  t: { lists: ['difficult', 'trees'], cover: 'half', means: 'trees, Difficult Terrain and Half Cover' },
  '-': { lists: ['shallow'], means: 'shallow water' },
  '~': { lists: ['water'], means: 'deep water' },
  r: { lists: ['water', 'running'], means: 'deep running water' },
  '^': { lists: ['ice'], means: 'ice' },
  n: { lists: ['difficult'], cover: 'half', means: 'low things that give Half Cover' },
  m: { cover: 'three-quarters', barrier: {}, means: 'a pillar or something like it, Three-Quarters Cover' },
  o: { cover: 'three-quarters', barrier: { tall: true }, means: 'a window or arrow slit, Three-Quarters Cover' },
  '+': { means: 'closed door' },
  '=': { means: 'locked door' },
  '/': { means: 'open door' },
  f: { obscured: 'heavy', means: 'thick fog, smoke or Darkness' },
  s: { obscured: 'light', means: 'haze' },
  '*': { light: { bright: 20, dim: 40 }, means: 'a light' },
};
const SOLID = new Set(['#', '%', 'o', 'm']);

/** The words of an "at" line. Fog, haze and cover say one thing for a square, and the rest add to it. */
const WORDS = {
  difficult: { lists: ['difficult'] },
  shallow: { lists: ['shallow'] },
  water: { lists: ['water'] },
  'running water': { lists: ['water', 'running'] },
  ice: { lists: ['ice'] },
  undergrowth: { lists: ['difficult', 'plants'] },
  trees: { lists: ['difficult', 'trees'], cover: 'half' },
  fog: { obscured: 'heavy' },
  haze: { obscured: 'light' },
  sunlight: { lists: ['sunlight'] },
  'half cover': { cover: 'half' },
  'three-quarters cover': { cover: 'three-quarters' },
  'total cover': { cover: 'total' },
};

const LISTS = ['wall', 'difficult', 'shallow', 'water', 'running', 'ice', 'sunlight', 'rock', 'trees', 'plants'];
const isAtLine = (line) => /^(light )?at\s/i.test(line);

/** Splits the text: what is said by name, the "at" lines, and the rows of the drawing. */
function partsOf(text, problems) {
  const said = {};
  const atLines = [];
  const rows = [];
  let part = 'before';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (part === 'drawing') {
      if (line && !isAtLine(line)) {
        rows.push(raw.trimEnd());
        continue;
      }
      // Empty lines between "map:" and the drawing don't end it.
      if (!line && !rows.length) continue;
      part = 'after';
    }
    if (!line) continue;
    if (isAtLine(line)) {
      atLines.push(line);
      continue;
    }
    const [, name, value] = /^([^:]+?)\s*:\s*(.*)$/.exec(line) ?? [];
    const key = name?.toLowerCase();
    if (key === 'map') {
      if (part !== 'before') problems.push('There is more than one "map:". Draw the whole place in one drawing.');
      else if (value) problems.push(`Start the drawing on the line under "map:", not beside it ("${line}").`);
      if (part === 'before') part = 'drawing';
    } else if (!name) {
      problems.push(`"${line}" is not a line I know. Write it like "light: dark" or "at C4: fog".`);
    } else if (!NAMES.includes(key)) {
      problems.push(`"${name}" is not something a map has, in "${line}". It can have ${NAMES.join(', ')} and map.`);
    } else if (key in said) {
      problems.push(`"${key}" is there twice.`);
    } else {
      said[key] = value;
    }
  }
  // A drawing that was moved in as a whole, as in a list, has the same spaces before every row.
  const indent = Math.min(...rows.map((row) => row.length - row.trimStart().length));
  return { said, atLines, rows: rows.map((row) => row.slice(indent)) };
}

/** One of a few words, or a problem. */
function oneOf(said, key, words, problems) {
  const value = said[key]?.toLowerCase();
  if (value === undefined || words.includes(value)) return value;
  problems.push(`"${key}" should be ${words.slice(0, -1).join(', ')} or ${words.at(-1)}, but it is "${said[key]}".`);
  return undefined;
}

/** The size, from the drawing or from what is said, or null when there is none to work with. */
function sizeOf(said, rows, problems) {
  const [, w, h] = /^(\d+)\s*x\s*(\d+)$/i.exec(said.size ?? '') ?? [];
  if (said.size !== undefined && !w) problems.push(`"size" should be like "20x12", in squares, but it is "${said.size}".`);
  let size = w ? [Number(w), Number(h)] : null;
  if (rows.length) {
    const lengths = rows.map((row) => row.length);
    const usual = lengths.toSorted((a, b) => lengths.filter((x) => x === b).length - lengths.filter((x) => x === a).length)[0];
    lengths.forEach((length, i) => {
      if (length !== usual) problems.push(`Row ${i + 1} has ${length} squares, and the others have ${usual}.`);
    });
    if (size && (size[0] !== usual || size[1] !== rows.length)) {
      problems.push(`"size" says ${size[0]} by ${size[1]} squares, but the drawing is ${usual} by ${rows.length}.`);
    }
    size = [usual, rows.length];
  } else if (said.size === undefined) {
    problems.push('There is no drawing under "map:". For open ground without one, say how big it is, like "size: 20x12".');
  }
  if (!size) return null;
  if (Math.min(...size) < 1 || Math.max(...size) > BIGGEST) {
    problems.push(`The map is ${size[0]} by ${size[1]} squares. Each side can have 1 to ${BIGGEST}.`);
    return null;
  }
  return size;
}

/** The doors of a drawing. Those side by side are judged together, by what is at the two ends. */
function doorsIn(rows, [width, height], problems) {
  const signAt = (x, y) => rows[y][x];
  const inside = (x, y) => x >= 0 && y >= 0 && x < width && y < height;
  const isDoor = (x, y) => inside(x, y) && signAt(x, y) in DOORS;
  const isSolid = (x, y) => !inside(x, y) || SOLID.has(signAt(x, y));
  /** The doors in a row with this one, along x or along y, and whether both ends are solid. */
  const run = (x, y, [dx, dy]) => {
    let [first, last] = [0, 0];
    while (isDoor(x + dx * (first - 1), y + dy * (first - 1))) first -= 1;
    while (isDoor(x + dx * (last + 1), y + dy * (last + 1))) last += 1;
    const squares = [];
    for (let i = first; i <= last; i++) squares.push([x + dx * i, y + dy * i]);
    return { squares, held: isSolid(x + dx * (first - 1), y + dy * (first - 1)) && isSolid(x + dx * (last + 1), y + dy * (last + 1)) };
  };

  const doors = [];
  const wrong = { both: [], neither: [] };
  rows.forEach((row, y) => [...row].forEach((sign, x) => {
    if (!(sign in DOORS)) return;
    const across = run(x, y, [1, 0]);
    const down = run(x, y, [0, 1]);
    let isAcross = across.held;
    if (across.held && down.held) {
      // One end of a wide door can touch a wall above and below. The whole of it doesn't.
      const acrossOnly = across.squares.some(([a, b]) => !run(a, b, [0, 1]).held);
      const downOnly = down.squares.some(([a, b]) => !run(a, b, [1, 0]).held);
      if (acrossOnly === downOnly) {
        wrong.both.push(squareName({ x, y }));
        return;
      }
      isAcross = acrossOnly;
    } else if (!across.held && !down.held) {
      wrong.neither.push(squareName({ x, y }));
      return;
    }
    const [dx, dy] = isAcross ? [1, 0] : [0, 1];
    const before = doors.find((d) => d.isAcross === isAcross && d.sign === sign && d.to[0] === x && d.to[1] === y);
    if (before) before.to = [x + dx, y + dy];
    else doors.push({ from: [x, y], to: [x + dx, y + dy], sign, isAcross });
  }));
  if (wrong.neither.length) {
    problems.push(`The door at ${wrong.neither.join(', ')} has nothing solid on both sides of it. It needs a wall to its left and right, or above and below it.`);
  }
  if (wrong.both.length) {
    problems.push(`The door at ${wrong.both.join(', ')} has something solid on all sides, so I can't tell which way it leads.`);
  }
  return doors.map(({ from, to, sign }) => ({ from, to, state: DOORS[sign] }));
}

/** Four walls round a square that stop only walking. */
const barrierAt = (x, y, extra) => {
  const corners = [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]];
  return corners.map((from, i) => ({ from, to: corners[(i + 1) % 4], blocks: ['move'], ...extra }));
};

/**
 * Reads a drawing.
 * @param {string} text
 * @param {{ id?: string }} [options] the map's id. Left out, it comes from the name (slug in names.js)
 * @returns {{ map: object|null, marks: Object<string, string[]>, problems: string[] }} `map` passes
 *   checkMap and has the source "the dungeon master". It is null when there are problems, which say
 *   in plain words what is wrong and where ("Row 3 has 13 squares, and the others have 14."), all of
 *   them at once. `marks` has the squares of each letter, in reading order
 */
export function readScene(text, options = {}) {
  const problems = [];
  const { said, atLines, rows } = partsOf(text, problems);

  if (!said.name) problems.push('The map has no name. Start with a line like "name: Flooded cellar".');
  const id = options.id ?? slug(said.name ?? '');
  if (said.name && !id) problems.push(`The name "${said.name}" needs a letter or a number in it.`);
  const light = oneOf(said, 'light', ['bright', 'dim', 'dark'], problems) ?? 'bright';
  const sunlight = oneOf(said, 'sunlight', ['yes', 'no'], problems) === 'yes';
  const floor = oneOf(said, 'floor', ['earth', 'rock'], problems);
  const size = sizeOf(said, rows, problems);
  const marks = {};
  if (!size) return { map: null, marks, problems };

  const [width, height] = size;
  const lists = Object.fromEntries(LISTS.map((kind) => [kind, new Set()]));
  const tables = { raised: {}, obscured: {}, cover: {} };
  const walls = [];
  const lights = [];
  const put = (square, { lists: kinds = [], obscured, cover }) => {
    for (const kind of kinds) lists[kind].add(square);
    if (obscured) tables.obscured[square] = obscured;
    if (cover) tables.cover[square] = cover;
  };

  const unknown = {};
  rows.forEach((row, y) => [...row].forEach((sign, x) => {
    const square = squareName({ x, y });
    if (/[A-Z]/.test(sign)) (marks[sign] ??= []).push(square);
    else if (/[1-9]/.test(sign)) tables.raised[square] = Number(sign) * 5;
    else if (!Object.hasOwn(SIGNS, sign)) (unknown[sign] ??= []).push(square);
    else {
      const { barrier, light: lit } = SIGNS[sign];
      put(square, SIGNS[sign]);
      if (barrier) walls.push(...barrierAt(x, y, barrier));
      if (lit) lights.push({ at: [x + 0.5, y + 0.5], ...lit });
    }
  }));
  for (const [sign, squares] of Object.entries(unknown)) {
    problems.push(`${sign === ' ' ? 'An empty space' : `"${sign}"`} is not a sign I know, at ${squares.join(', ')}.`);
  }
  // In a crooked drawing nobody can say what is above or below a door.
  const doors = rows.every((row) => row.length === width) ? doorsIn(rows, size, problems) : [];

  for (const line of atLines) {
    const [, isLight, first, last, rest] = /^(light )?at\s+([a-z]+\d+)(?:\s*-\s*([a-z]+\d+))?\s*:\s*(.*)$/i.exec(line) ?? [];
    const one = squareAt(first?.toUpperCase());
    const two = squareAt((last ?? first)?.toUpperCase());
    if (!one || !two || (isLight && last)) {
      problems.push(`I can't read "${line}". Write it like ${isLight || /^light/i.test(line) ? '"light at C4: 20/40"' : '"at C4: fog" or "at C4-E5: shallow, fog"'}.`);
      continue;
    }
    const [left, right] = [Math.min(one.x, two.x), Math.max(one.x, two.x)];
    const [top, bottom] = [Math.min(one.y, two.y), Math.max(one.y, two.y)];
    const isOff = right >= width || bottom >= height;
    if (isOff) problems.push(`"${line}" goes off the map, which is ${width} by ${height} squares.`);

    if (isLight) {
      const [, bright, dim] = /^(\d+)\s*\/\s*(\d+)$/.exec(rest) ?? [];
      if (!bright) problems.push(`I can't read "${line}". Write the bright and the dim distance in feet, like "light at C4: 20/40".`);
      else if (Number(dim) < Number(bright)) problems.push(`In "${line}" the dim light ends before the bright light. The second number is the whole distance.`);
      else if (!isOff) lights.push({ at: [left + 0.5, top + 0.5], bright: Number(bright), dim: Number(dim) });
      continue;
    }
    const changes = [];
    for (const word of rest.toLowerCase().split(',').map((w) => w.trim())) {
      const [, up] = /^raised (\d+)(?: ?(?:feet|foot|ft\.?))?$/.exec(word) ?? [];
      if (Number(up) > 0) changes.push({ raised: Number(up) });
      else if (Object.hasOwn(WORDS, word)) changes.push(WORDS[word]);
      else if (!word) problems.push(`"${line}" doesn't say what is there.`);
      else problems.push(`"${word}" is not a word I know, in "${line}". I know ${Object.keys(WORDS).join(', ')}, and raised with a number of feet.`);
    }
    for (let y = top; y <= Math.min(bottom, height - 1); y++) {
      for (let x = left; x <= Math.min(right, width - 1); x++) {
        const square = squareName({ x, y });
        // Fog in a whole room is easier to write with the walls in it, and they stay walls.
        if (last && lists.wall.has(square)) continue;
        for (const change of changes) {
          put(square, change);
          if (change.raised) tables.raised[square] = change.raised;
        }
      }
    }
  }

  const squares = {
    ...Object.fromEntries(LISTS.filter((kind) => lists[kind].size).map((kind) => [kind, [...lists[kind]]])),
    ...Object.fromEntries(Object.entries(tables).filter(([, table]) => Object.keys(table).length)),
  };
  const map = {
    id, name: said.name, type: 'map', source: 'the dungeon master', size, light,
    ...(sunlight ? { sunlight } : {}), ...(floor ? { floor } : {}),
    squares, walls, doors, lights,
  };
  // What is already reported gets a stand-in, so that it isn't reported again in other words.
  problems.push(...checkMap({ ...map, id: 'map', name: 'map' }));
  return { map: problems.length ? null : map, marks, problems };
}

// --- telling it -----------------------------------------------------------------------------

/** Puts squares together in blocks: "C4", or "C4 to E5" for all the squares between those two. */
function blocks(names) {
  const left = new Set(names);
  const out = [];
  const inOrder = names.map(parseSquare).toSorted((a, b) => a.y - b.y || a.x - b.x);
  for (const { x, y } of inOrder) {
    if (!left.has(squareName({ x, y }))) continue;
    let [right, bottom] = [x, y];
    while (left.has(squareName({ x: right + 1, y }))) right += 1;
    const rowIsIn = (row) => {
      for (let at = x; at <= right; at++) if (!left.has(squareName({ x: at, y: row }))) return false;
      return true;
    };
    while (rowIsIn(bottom + 1)) bottom += 1;
    for (let row = y; row <= bottom; row++) for (let at = x; at <= right; at++) left.delete(squareName({ x: at, y: row }));
    const [from, to] = [squareName({ x, y }), squareName({ x: right, y: bottom })];
    out.push(from === to ? from : `${from} to ${to}`);
  }
  return out.join(', ');
}

/** The squares that have walls all round that stop only walking: pillars, and the tall ones, windows. */
function barriersOf({ walls = [], squares = {} }) {
  const at = new Map(walls.filter(({ blocks: b }) => b?.length === 1 && b[0] === 'move').map((w) => [`${w.from}-${w.to}`, w]));
  const found = { pillars: [], windows: [] };
  for (const [name, cover] of Object.entries(squares.cover ?? {})) {
    if (cover !== 'three-quarters') continue;
    const { x, y } = parseSquare(name);
    const sides = barrierAt(x, y).map(({ from, to }) => at.get(`${from}-${to}`) ?? at.get(`${to}-${from}`));
    if (sides.every(Boolean)) found[sides.every((w) => w.tall) ? 'windows' : 'pillars'].push(name);
  }
  return found;
}

/** The squares of a table such as `cover`, by what it says for them. */
const byValue = (table = {}) => Object.entries(Object.groupBy(Object.keys(table), (square) => table[square]));

/**
 * The map in plain sentences, so that the dungeon master can check that it is what it meant: its
 * size in feet, the light, the doors and where they are (doorName in core/doors.js), the water,
 * height, cover, fog and lights, and the marks.
 * @returns {string[]}
 */
export function tellScene({ map, marks = {} }) {
  const { size: [width, height], squares = {}, doors = [], lights = [] } = map;
  const { pillars, windows } = barriersOf(map);
  const lines = [`${map.name} is ${width * 5} by ${height * 5} feet, ${width} by ${height} squares.`];
  const tell = (what, names) => {
    if (names === 'all') lines.push(`${what}: everywhere.`);
    else if (names?.length) lines.push(`${what}: ${blocks(names)}.`);
  };
  const without = (names = [], ...others) => names.filter((name) => !others.some((other) => other === 'all' || other?.includes(name)));

  lines.push(map.sunlight ? 'The whole map is in sunlight.' : `The light is ${map.light ?? 'bright'}.`);
  if (map.floor) lines.push(`The floor is ${map.floor}.`);
  tell('Walls', without(squares.wall, squares.rock));
  tell('Walls of natural rock', squares.wall?.filter((name) => squares.rock?.includes(name)));
  for (const door of doors) {
    const state = doorState(door);
    const wide = Math.round(Math.hypot(door.to[0] - door.from[0], door.to[1] - door.from[1])) * 5;
    lines.push(`There is ${state === 'open' ? 'an open' : `a ${state}`} door ${doorName(door, map.size)}${wide > 5 ? `, ${wide} feet wide` : ''}.`);
  }
  tell('Pillars or the like, which give Three-Quarters Cover', pillars);
  tell('Windows or arrow slits, which give Three-Quarters Cover', windows);
  tell('Deep water', without(squares.water, squares.running));
  tell('Deep running water', squares.running);
  tell('Shallow water', squares.shallow);
  tell('Ice', squares.ice);
  tell('Trees', squares.trees);
  tell('Undergrowth', squares.plants);
  tell('Difficult Terrain', squares.difficult);
  for (const [feet, names] of byValue(squares.raised)) tell(`Raised ${feet} feet`, names);
  const covers = { half: 'Half Cover', 'three-quarters': 'Three-Quarters Cover', total: 'Total Cover' };
  for (const [degree, names] of byValue(squares.cover)) tell(covers[degree], without(names, pillars, windows));
  for (const [how, names] of byValue(squares.obscured)) tell(how === 'heavy' ? 'Thick fog' : 'Haze', names);
  if (!map.sunlight) tell('In sunlight', squares.sunlight);
  for (const { at: [x, y], bright, dim } of lights) {
    lines.push(`There is a light at ${squareName({ x: Math.floor(x), y: Math.floor(y) })}, bright to ${bright} feet and dim to ${dim}.`);
  }
  for (const [letter, names] of Object.entries(marks)) lines.push(`${letter} is marked at ${names.join(', ')}.`);
  return lines;
}

// --- showing it -----------------------------------------------------------------------------

/**
 * How the fight stands. Everything here may be shown to the players, so whoever calls it leaves out
 * those they can't see, and the drawing never has Hit Points or Armor Class in it.
 * @typedef {object} Standing
 * @property {object} map in the format of checkMap
 * @property {Object<number, string>} [doors] doors that have changed, by their place in the map's list
 * @property {{ squares: string[] }[]} [clouds] smoke, fog and Darkness from spells. Unlike everywhere
 *   else, these squares are "x,y" counted from 0, as the fight's state keeps them
 * @property {{ id: string, name: string, at: string, size: number, isOurs: boolean, isDown?: boolean, isTurn?: boolean }[]} creatures
 *   `at` is the top left square, and `size` how many squares wide it is
 */

// The colors of web/replay.html in the light, which ground.js draws with.
const COLORS = '--bg:#fff;--ink:#10131a;--soft:#565d69;--line:#d4d8df;--panel:#f3f5f8;--grid:#c5cad3;--rough:#8b7a55;--ground:#fbfbfa;--ours:#0b4f8a;--theirs:#b3121d;--on:#fff;--good:#17703c;--mark:#ffd84a';
const PHONE = 393; // how wide an iPhone's screen is
const READABLE = 15; // the size of the letters in the list, on that screen
const SMALLEST = 21; // boardOf keeps each square at least this wide, and lets a wide map scroll

/** Breaks a text in lines of so many letters, inside a word only when it is longer than a line. */
function wrap(text, letters) {
  const lines = [''];
  for (const word of text.split(' ').flatMap((w) => w.match(new RegExp(`.{1,${letters}}`, 'gu')) ?? [])) {
    if (!lines.at(-1)) lines[lines.length - 1] = word;
    else if (`${lines.at(-1)} ${word}`.length <= letters) lines[lines.length - 1] += ` ${word}`;
    else lines.push(word);
  }
  return lines;
}

const stateOf = ({ isDown, isTurn }) => `${isDown ? ', down' : ''}${isTurn ? ', whose turn it is' : ''}`;

/** A creature's round token, with its two or three signs. */
function tokenOf({ name, isOurs, isDown, isTurn }, cx, cy, r) {
  const color = isOurs ? 'var(--ours)' : 'var(--theirs)';
  const short = shortName(name);
  const letters = r * (short.length > 2 ? 0.8 : 1.05);
  return `<g><title>${esc(name)}</title>${isTurn ? `<circle cx="${cx}" cy="${cy}" r="${r * 1.24}" fill="var(--mark)" stroke="var(--ink)"/>` : ''}`
    + `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${isDown ? 'var(--ground)' : color}" stroke="${color}" stroke-width="${r / 8}"${isDown ? ` stroke-dasharray="${r / 4}"` : ''}/>`
    + `<text x="${cx}" y="${cy + letters * 0.36}" text-anchor="middle" font-size="${letters}" font-weight="700" fill="${isDown ? color : 'var(--on)'}">${esc(short)}</text></g>`;
}

/**
 * The picture: one SVG that needs nothing else, readable on a phone, with the names of the rows and
 * columns, everyone's token and a list of who is who. Use boardOf and the rest of web/ground.js.
 * @param {Standing} standing
 * @returns {string}
 */
export function drawFight({ map, doors = {}, clouds = [], creatures = [] }) {
  const [width, height] = map.size;
  const mist = clouds.flatMap(({ squares, level }) => squares.map((square) => {
    const [x, y] = square.split(',').map(Number);
    return `<rect x="${x * SIZE}" y="${y * SIZE}" width="${SIZE}" height="${SIZE}" fill="var(--soft)" fill-opacity="${level === 'light' ? 0.25 : 0.5}"/>`;
  })).join('');
  // Those who are down lie under those who stand in the same square.
  const tokens = creatures.toSorted((a, b) => Boolean(b.isDown) - Boolean(a.isDown)).map((c) => {
    const { x, y } = parseSquare(c.at);
    const size = c.size ?? 1;
    return tokenOf(c, (x + size / 2) * SIZE, (y + size / 2) * SIZE, size * SIZE * 0.4);
  }).join('');

  // The list, in the drawing's own units: so many for each pixel of the phone, in what it shows at once.
  const wide = width * SIZE + EDGE + 4;
  const unit = wide / Math.max(PHONE, width * SMALLEST);
  const font = READABLE * unit;
  const radius = font * 0.95;
  const start = -EDGE + radius * 3;
  const letters = Math.max(4, Math.floor((PHONE * unit - radius * 3.4) / (font * 0.6)));
  let y = height * SIZE + font * 1.6;
  const list = creatures.map((c) => {
    const lines = wrap(`${c.name}${c.isOurs ? '' : ', enemy'}${stateOf(c)}`, letters);
    const top = y;
    y += font * 1.25 * lines.length + font * 1.1;
    return tokenOf(c, -EDGE + radius * 1.4, top - font * 0.3, radius)
      + lines.map((line, i) => `<text x="${start}" y="${top + font * 1.25 * i}" font-size="${font}" fill="var(--ink)">${esc(line)}</text>`).join('');
  }).join('');
  const tall = (creatures.length ? y - font * 0.6 : height * SIZE + 4) + EDGE;

  const changed = { ...map, doors: (map.doors ?? []).map((door, i) => ({ ...door, state: doorState(door, doors[i]) })) };
  return boardOf(changed)
    .replace(/^<svg viewBox="[^"]*" style="/, () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-EDGE} ${-EDGE} ${wide} ${tall}" font-family="system-ui, Helvetica, Arial, sans-serif" style="${COLORS};`)
    .replace('<defs>', () => `<rect x="${-EDGE}" y="${-EDGE}" width="${wide}" height="${tall}" fill="var(--bg)"/><defs>`)
    .replace('<g id="live"></g>', () => `<g id="live">${mist}${doorsOf(changed)}${tokens}</g><g id="who">${list}</g>`);
}

/** The sign that says most about each square, as the map is now. Rows of signs. */
function signsOf(map, doors, clouds) {
  const [width, height] = map.size;
  const { squares = {}, lights = [] } = map;
  const rows = Array.from({ length: height }, () => Array(width).fill('.'));
  const set = (name, sign) => { const { x, y } = parseSquare(name); rows[y][x] = sign; };
  const all = (kind) => (squares[kind] === 'all' ? [] : squares[kind] ?? []);
  const { pillars, windows } = barriersOf(map);

  // From what matters least to what matters most.
  for (const [name, how] of Object.entries(squares.obscured ?? {})) if (how === 'light') set(name, 's');
  for (const { at: [x, y] } of lights) if (x < width && y < height) rows[Math.floor(y)][Math.floor(x)] = '*';
  for (const name of all('difficult')) set(name, ',');
  for (const [name, feet] of Object.entries(squares.raised ?? {})) set(name, String(Math.min(9, Math.max(1, Math.round(feet / 5)))));
  for (const name of all('plants')) set(name, ';');
  for (const name of all('ice')) set(name, '^');
  for (const [name, degree] of Object.entries(squares.cover ?? {})) set(name, degree === 'half' ? 'n' : 'm');
  for (const name of all('trees')) set(name, 't');
  for (const name of all('shallow')) set(name, '-');
  for (const name of all('water')) set(name, squares.running?.includes(name) ? 'r' : '~');
  for (const [name, how] of Object.entries(squares.obscured ?? {})) if (how === 'heavy') set(name, 'f');
  for (const { squares: names, level } of clouds) {
    for (const name of names) {
      const [x, y] = name.split(',').map(Number);
      if (rows[y]?.[x]) rows[y][x] = FOG[level] ?? 'f';
    }
  }
  for (const name of pillars) set(name, 'm');
  for (const name of windows) set(name, 'o');
  for (const name of all('wall')) set(name, squares.rock?.includes(name) ? '%' : '#');
  (map.doors ?? []).forEach((door, i) => {
    const sign = Object.keys(DOORS).find((s) => DOORS[s] === doorState(door, doors[i]));
    const [[x1, y1], [x2, y2]] = [door.from, door.to];
    // Its square is the one under it, or to its right.
    const steps = Math.max(1, Math.round(Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1))));
    for (let step = 0; step < steps; step++) {
      const along = (step + 0.5) / steps;
      const x = Math.min(width - 1, Math.floor(x1 + (x2 - x1) * along));
      const y = Math.min(height - 1, Math.floor(y1 + (y2 - y1) * along));
      rows[y][x] = sign;
    }
  });
  return rows;
}

/** A letter for each of a side: from its name when it can be, and not one that is a sign on this map. */
function lettersFor(creatures, isOurs, signs) {
  const alphabet = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((letter) => (isOurs ? letter : letter.toLowerCase()));
  const free = new Set([...alphabet.filter((letter) => !signs.has(letter)), ...alphabet]);
  return new Map(creatures.filter((c) => Boolean(c.isOurs) === isOurs).map((c) => {
    const plain = c.name.normalize('NFD').replace(/[^a-z]/gi, '');
    const wanted = isOurs ? plain.toUpperCase() : plain.toLowerCase();
    const letter = [...wanted].find((l) => free.has(l) && !signs.has(l)) ?? [...free][0];
    free.delete(letter);
    return [c, letter];
  }));
}

/**
 * The same as lines of text, with the signs above and the names of the rows and columns. Each creature
 * is one letter, in all of its squares: capitals for our side, small letters for the others. The lines
 * under it say who each letter is, and then what the signs on this map mean.
 * With more than 26 on a side there are no letters for them, and one sentence says so instead.
 * @param {Standing} standing
 * @returns {string[]}
 */
export function textFight({ map, doors = {}, clouds = [], creatures = [] }) {
  for (const isOurs of [true, false]) {
    const many = creatures.filter((c) => Boolean(c.isOurs) === isOurs).length;
    if (many > 26) return [`There are ${many} ${isOurs ? 'on our side' : 'enemies'}, and only 26 letters, so there is no drawing in text. The picture shows everyone.`];
  }
  const [width] = map.size;
  const rows = signsOf(map, doors, clouds);
  const signs = new Set(rows.flat());
  const letters = new Map([...lettersFor(creatures, true, signs), ...lettersFor(creatures, false, signs)]);
  for (const c of creatures.toSorted((a, b) => Boolean(b.isDown) - Boolean(a.isDown))) {
    const { x, y } = parseSquare(c.at);
    for (let dy = 0; dy < (c.size ?? 1); dy++) {
      for (let dx = 0; dx < (c.size ?? 1); dx++) if (rows[y + dy]?.[x + dx]) rows[y + dy][x + dx] = letters.get(c);
    }
  }

  const margin = String(rows.length).length;
  const names = Array.from({ length: width }, (_, x) => columnName(x));
  const longest = names.at(-1).length;
  // A name of two letters is written downwards, so that each stays above its own column.
  const heads = Array.from({ length: longest }, (_, i) => `${' '.repeat(margin + 1)}${names.map((name) => name.padStart(longest)[i]).join('')}`.trimEnd());
  const taken = new Set(letters.values());
  const shown = Object.keys(SIGNS).filter((sign) => rows.some((row, y) => row.some((s, x) => s === sign && !(taken.has(sign) && covers(letters, sign, x, y)))));
  const heights = [...new Set(rows.flat().filter((sign) => /[1-9]/.test(sign)))].toSorted();
  return [
    ...heads,
    ...rows.map((row, y) => `${String(y + 1).padStart(margin)} ${row.join('')}`),
    '',
    ...creatures.map((c) => `${letters.get(c)}: ${c.name}${stateOf(c)}`),
    ...(creatures.length ? [''] : []),
    ...shown.map((sign) => `${sign} ${SIGNS[sign].means}`),
    ...(heights.length ? [`${heights.join(' ')} raised ground, 5 feet for each`] : []),
  ];
}

/** Whether a letter in this square is a creature's, and not the sign that looks the same. */
const covers = (letters, letter, x, y) => [...letters].some(([c, its]) => {
  const at = parseSquare(c.at);
  const size = c.size ?? 1;
  return its === letter && x >= at.x && x < at.x + size && y >= at.y && y < at.y + size;
});

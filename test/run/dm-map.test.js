import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createGrid, parseSquare, stepBlocked } from '../../src/core/grid.js';
import { coverFrom } from '../../src/core/sight.js';
import { drawFight, readScene, tellScene, textFight } from '../../src/run/dm-map.js';
import { checkMap } from '../../src/run/formats.js';

const file = (name) => readFileSync(new URL(`dm/${name}`, import.meta.url), 'utf8');
const cellar = () => readScene(file('cellar.txt')).map;

/** A map from its rows, with what else is said about it. */
const scene = (rows, { before = '', after = '' } = {}) => readScene(`name: Test\n${before}\nmap:\n${rows.join('\n')}\n\n${after}\n`);
/** The same, when nothing may be wrong with it. */
const mapOf = (rows, more) => {
  const { map, problems } = scene(rows, more);
  assert.deepEqual(problems, []);
  assert.deepEqual(checkMap(map), []);
  return map;
};
const sorted = (value) => {
  if (Array.isArray(value)) return value.map(sorted).toSorted((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).toSorted().map((k) => [k, sorted(value[k])]));
  return value;
};

test('the cellar comes out exactly as in cellar.json', () => {
  const { map, marks, problems } = readScene(file('cellar.txt'));
  const expected = JSON.parse(file('cellar.json'));
  assert.deepEqual(problems, []);
  // A wall's two ends stay in their order, and only the lists are sorted.
  const wallsAsText = (m) => ({ ...m, walls: m.walls.map((w) => JSON.stringify([w.from, w.to, w.blocks, w.tall ?? false])) });
  assert.deepEqual(sorted(wallsAsText(map)), sorted(wallsAsText(expected.map)));
  assert.deepEqual(marks, expected.marks);
});

test('every sign puts on the map what the format says', () => {
  const at = (sign) => {
    const { map: { squares, walls, doors, lights } } = scene([`...`, `.${sign}.`, `...`]);
    return { squares, walls: walls.length, doors: doors.length, lights };
  };
  const only = (squares) => ({ squares, walls: 0, doors: 0, lights: [] });
  const cases = {
    '.': {}, A: {}, '#': { wall: ['B2'] }, '%': { wall: ['B2'], rock: ['B2'] }, ',': { difficult: ['B2'] },
    ';': { difficult: ['B2'], plants: ['B2'] }, t: { difficult: ['B2'], trees: ['B2'], cover: { B2: 'half' } },
    '-': { shallow: ['B2'] }, '~': { water: ['B2'] }, r: { water: ['B2'], running: ['B2'] }, '^': { ice: ['B2'] },
    n: { difficult: ['B2'], cover: { B2: 'half' } }, f: { obscured: { B2: 'heavy' } }, s: { obscured: { B2: 'light' } },
    1: { raised: { B2: 5 } }, 9: { raised: { B2: 45 } },
  };
  for (const [sign, squares] of Object.entries(cases)) assert.deepEqual(at(sign), only(squares), `the sign ${sign}`);
  assert.deepEqual(at('*'), { ...only({}), lights: [{ at: [1.5, 1.5], bright: 20, dim: 40 }] });

  for (const [sign, extra] of [['m', {}], ['o', { tall: true }]]) {
    const { map } = scene(['...', `.${sign}.`, '...']);
    assert.deepEqual(map.squares, { cover: { B2: 'three-quarters' } });
    assert.deepEqual(map.walls, [
      { from: [1, 1], to: [2, 1], blocks: ['move'], ...extra }, { from: [2, 1], to: [2, 2], blocks: ['move'], ...extra },
      { from: [2, 2], to: [1, 2], blocks: ['move'], ...extra }, { from: [1, 2], to: [1, 1], blocks: ['move'], ...extra },
    ]);
  }
  for (const [sign, state] of [['+', 'closed'], ['=', 'locked'], ['/', 'open']]) {
    assert.deepEqual(mapOf(['...', `#${sign}#`, '...']).doors, [{ from: [1, 1], to: [2, 1], state }]);
  }
});

test('every word of an "at" line puts on the map what it says', () => {
  const words = {
    difficult: { difficult: ['B1'] }, shallow: { shallow: ['B1'] }, water: { water: ['B1'] },
    'running water': { water: ['B1'], running: ['B1'] }, ice: { ice: ['B1'] },
    undergrowth: { difficult: ['B1'], plants: ['B1'] }, trees: { difficult: ['B1'], trees: ['B1'], cover: { B1: 'half' } },
    fog: { obscured: { B1: 'heavy' } }, haze: { obscured: { B1: 'light' } }, sunlight: { sunlight: ['B1'] },
    'half cover': { cover: { B1: 'half' } }, 'three-quarters cover': { cover: { B1: 'three-quarters' } },
    'total cover': { cover: { B1: 'total' } }, 'raised 15': { raised: { B1: 15 } }, 'raised 15 feet': { raised: { B1: 15 } },
  };
  for (const [word, squares] of Object.entries(words)) {
    assert.deepEqual(mapOf(['...'], { after: `at B1: ${word}` }).squares, squares, word);
  }
  assert.deepEqual(mapOf(['...'], { after: 'at B1: shallow, fog' }).squares, { shallow: ['B1'], obscured: { B1: 'heavy' } });
});

test('a block is read from any corner, and leaves the walls in it alone', () => {
  const all = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
  for (const block of ['A1-C2', 'C2-A1', 'A2-C1', 'c1 - a2']) {
    assert.deepEqual(mapOf(['...', '...'], { after: `at ${block}: ice` }).squares.ice.toSorted(), all, block);
  }
  assert.deepEqual(mapOf(['.#.'], { after: 'at A1-C1: fog' }).squares, { wall: ['B1'], obscured: { A1: 'heavy', C1: 'heavy' } });
});

test('the lines work before the drawing, after it and without one', () => {
  const lines = 'at B2: fog\nlight at C1: 10/30';
  for (const { map, problems } of [
    scene(['...', '...'], { before: lines }), scene(['...', '...'], { after: lines }), readScene(`name: Test\nsize: 3x2\n${lines}`),
  ]) {
    assert.deepEqual(problems, []);
    assert.deepEqual([map.size, map.squares, map.lights], [[3, 2], { obscured: { B2: 'heavy' } }, [{ at: [2.5, 0.5], bright: 10, dim: 30 }]]);
  }
});

test('what is said by name, and what is left out', () => {
  const { map } = readScene('Name: The Old Mill\nlight: dim\nsunlight: yes\nfloor: rock\nsize: 2 x 1\nmap:\n..  \n..'.replace('2 x 1', '2 x 2'), { id: 'mill-2' });
  assert.deepEqual([map.id, map.name, map.light, map.sunlight, map.floor, map.size], ['mill-2', 'The Old Mill', 'dim', true, 'rock', [2, 2]]);
  const plain = readScene('name: The Old Mill\r\nsunlight: no\r\nmap:\r\n  ..\r\n  ..\r\n').map;
  assert.deepEqual([plain.id, plain.light, plain.sunlight, plain.floor, plain.size], ['the-old-mill', 'bright', undefined, undefined, [2, 2]]);
});

test('doors: across a wall, down one, on the edge, and wide ones', () => {
  const doors = (rows) => mapOf(rows).doors.map(({ from, to, state }) => [from, to, state]);
  assert.deepEqual(doors(['.....', '##+##', '.....']), [[[2, 1], [3, 1], 'closed']]);
  assert.deepEqual(doors(['.#.', '.=.', '.#.']), [[[1, 1], [1, 2], 'locked']]);
  assert.deepEqual(doors(['####', '#../', '####']), [[[3, 1], [3, 2], 'open']]);
  assert.deepEqual(doors(['#+#', '...']), [[[1, 0], [2, 0], 'closed']]);
  assert.deepEqual(doors(['......', '##++##', '......']), [[[2, 1], [4, 1], 'closed']]);
  assert.deepEqual(doors(['.#.', '.+.', '.+.', '.#.']), [[[1, 1], [1, 3], 'closed']]);
  // A pillar, a window and natural rock hold a door as well as a wall does.
  assert.deepEqual(doors(['...', 'm+o', '...', '%+%', '...']), [[[1, 1], [2, 1], 'closed'], [[1, 3], [2, 3], 'closed']]);
  // Different doors side by side stay two doors, and one behind the other are two as well.
  assert.deepEqual(doors(['....', '#+=#', '....']), [[[1, 1], [2, 1], 'closed'], [[2, 1], [3, 1], 'locked']]);
  assert.deepEqual(doors(['...', '#+#', '#+#', '...']), [[[1, 1], [2, 1], 'closed'], [[1, 2], [2, 2], 'closed']]);
  // One half of a wide door may touch a wall above and below.
  assert.deepEqual(doors(['.#..', '#++#', '.#..']), [[[1, 1], [3, 1], 'closed']]);
});

test('a door that nothing holds, or everything does, is a problem that says where', () => {
  assert.match(scene(['...', '.+.', '...']).problems.join('\n'), /^The door at B2 has nothing solid on both sides of it/);
  assert.match(scene(['###', '#+#', '###']).problems.join('\n'), /^The door at B2 has something solid on all sides/);
  assert.match(scene(['....', '.++.', '....']).problems.join('\n'), /^The door at B2, C2 has nothing solid/);
});

test('walking and seeing: walls, doors, pillars and windows', () => {
  const walk = (rows, from, to, doors) => stepBlocked(createGrid(mapOf(rows), { doors }), parseSquare(from), parseSquare(to));
  const cover = (rows, from, to, doors) => coverFrom(
    createGrid(mapOf(rows), { doors }), { position: parseSquare(from), size: 1 }, { position: parseSquare(to), size: 1 },
  ).degree;
  const across = (sign) => ['.....', `##${sign}##`, '.....'];

  assert.ok(walk(across('#'), 'C1', 'C2'));
  assert.equal(cover(across('#'), 'C1', 'C3'), 'total');
  for (const sign of ['+', '=']) {
    assert.ok(walk(across(sign), 'C1', 'C2'));
    assert.equal(cover(across(sign), 'C1', 'C3'), 'total');
  }
  assert.equal(walk(across('/'), 'C1', 'C2'), null);
  assert.equal(cover(across('/'), 'C1', 'C3'), 'none');
  // One that opens during the fight.
  assert.equal(walk(across('+'), 'C1', 'C2', { 0: 'open' }), null);
  assert.equal(cover(across('+'), 'C1', 'C3', { 0: 'open' }), 'none');
  for (const sign of ['m', 'o']) {
    assert.ok(walk(across(sign), 'C1', 'C2'));
    assert.equal(cover(across(sign), 'C1', 'C3'), 'three-quarters', `past ${sign}`);
  }
});

test('all mistakes are told at once, each of them once and with its place', () => {
  const { map, problems } = readScene(`light: green
lite: dark
sunlight: maybe
floor: wood
size: 4x9
a stray line

map:
....
...
.?.?
....

at A1: lava, fog
at A1-C9: ice
at 11: fog
at B1: raised high
light at A1: 40/20
light at Z9: 10/20
light at A2: bright`);
  assert.equal(map, null);
  const wanted = [
    /has no name/, /"light" should be bright, dim or dark, but it is "green"/, /"lite" is not something a map has/,
    /"sunlight" should be yes or no, but it is "maybe"/, /"floor" should be earth or rock, but it is "wood"/,
    /"size" says 4 by 9 squares, but the drawing is 4 by 4/, /"a stray line" is not a line I know/,
    /^Row 2 has 3 squares, and the others have 4\.$/, /^"\?" is not a sign I know, at B3, D3\.$/, /^"lava" is not a word I know/,
    /"at A1-C9: ice" goes off the map, which is 4 by 4 squares/, /can't read "at 11: fog"/, /^"raised high" is not a word I know/,
    /the dim light ends before the bright light/, /"light at Z9: 10\/20" goes off the map/, /can't read "light at A2: bright"/,
  ];
  for (const what of wanted) assert.equal(problems.filter((p) => what.test(p)).length, 1, `${what} in\n${problems.join('\n')}`);
  assert.equal(problems.length, wanted.length, problems.join('\n'));
});

test('other mistakes: no size, a bad one, one too big, a name without letters, and what cannot be together', () => {
  const only = (text) => { const { map, problems } = readScene(text); assert.equal(map, null); assert.equal(problems.length, 1, problems.join('\n')); return problems[0]; };
  assert.match(only('name: Field'), /no drawing under "map:"/);
  assert.match(only('name: Field\nsize: big'), /"size" should be like "20x12", in squares, but it is "big"/);
  assert.match(only('name: Field\nsize: 501x20'), /The map is 501 by 20 squares\. Each side can have 1 to 500\./);
  assert.match(only('name: Field\nsize: 0x20'), /Each side can have 1 to 500/);
  assert.match(only(`name: Field\nmap:\n${'.'.repeat(501)}`), /The map is 501 by 1 squares/);
  assert.match(only('name: ?!\nsize: 3x3'), /needs a letter or a number/);
  assert.match(only('name: Field\nname: Wood\nsize: 3x3'), /"name" is there twice/);
  assert.match(only('name: Pool\nmap:\n~\n\nat A1: shallow'), /A1 is in "shallow" and in "water"/);
  assert.match(only('name: Pool\nmap:\n.#\n\nat B1: ice'), /B1 is both a wall and in "ice"/);
  // As big as it may be is no problem, and takes no time to speak of.
  assert.deepEqual(readScene('name: Field\nsize: 500x500').problems, []);
});

test('telling it: everything on the map, with squares put together in blocks', () => {
  const told = tellScene(readScene(file('cellar.txt')));
  for (const line of [
    'Flooded cellar is 70 by 40 feet, 14 by 8 squares.', 'The light is dark.', 'The floor is rock.', 'Walls of natural rock: A6 to A7.',
    'There is a closed door between E3 and F3.', 'There is a locked door between C4 and C5.', 'There is an open door between M7 and N7.',
    'Pillars or the like, which give Three-Quarters Cover: H5 to I5.', 'Windows or arrow slits, which give Three-Quarters Cover: F6.',
    'Deep water: G2 to K2, G3 to I3.', 'Shallow water: J3 to K3, I4 to J4.', 'Undergrowth: J4.', 'Difficult Terrain: D2, D4 to E4, J4.',
    'Raised 5 feet: J4, I6 to J7.', 'Raised 10 feet: K6 to L7.', 'Half Cover: D2.', 'Haze: C7.',
    'There is a light at C7, bright to 20 feet and dim to 40.', 'A is marked at B2, B3, C3.',
  ]) assert.ok(told.includes(line), `${line} in\n${told.join('\n')}`);
  assert.ok(told.some((line) => line.startsWith('Walls: A1 to N1, ')));

  const more = tellScene({ map: mapOf(['rr^t', '....', '#++#'], { after: 'at A2: sunlight, fog' }) });
  for (const line of ['Deep running water: A1 to B1.', 'Ice: C1.', 'Trees: D1.', 'Thick fog: A2.', 'In sunlight: A2.', 'There is a closed door between B2 and B3, 10 feet wide.']) {
    assert.ok(more.includes(line), `${line} in\n${more.join('\n')}`);
  }
  assert.ok(!more.some((line) => line.startsWith('Deep water')));
  assert.ok(tellScene({ map: { ...cellar(), sunlight: true } }).includes('The whole map is in sunlight.'));
});

const hero = { id: 'a', name: 'Hero <b>& Co', at: 'B2', size: 1, isOurs: true, isDown: false, isTurn: true };
const fallen = { id: 'b', name: 'Bram', at: 'C3', size: 1, isOurs: true, isDown: true };
const ogre = { id: 'c', name: 'Ogre', at: 'L3', size: 2, isOurs: false };
const viewOf = (svg) => /viewBox="([^"]+)"/.exec(svg)[1].split(' ').map(Number);

test('the picture: who is where, how they are, and whose turn it is', () => {
  const svg = drawFight({ map: cellar(), creatures: [hero, fallen, ogre] });
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" /);
  assert.ok(svg.includes('Hero &#60;b&#62;&#38; Co, whose turn it is'));
  assert.ok(!svg.includes('<b>') && !/&(?!#\d+;)/.test(svg), 'a name can not break the drawing');
  assert.ok(svg.includes('Bram, down') && svg.includes('Ogre, enemy'));
  // The Ogre's token is in the middle of its four squares, and twice as wide.
  assert.match(svg, /<circle cx="480" cy="120" r="32" fill="var\(--theirs\)"/);
  assert.match(svg, /<circle cx="60" cy="60" r="16" fill="var\(--ours\)"/);
  assert.match(svg, /<circle cx="100" cy="100" r="16" fill="var\(--ground\)"/);
  assert.equal(svg.match(/fill="var\(--mark\)"/g).length, 2, 'the turn, on the map and in the list');
  // Every color it uses has a value in it, and it needs nothing from outside.
  for (const [, name] of svg.matchAll(/var\((--[a-z]+)\)/g)) assert.ok(svg.includes(`${name}:#`), name);
  assert.ok(!/href|url\((?!#)/.test(svg));
});

test('the picture shows doors that changed, and clouds', () => {
  const map = cellar();
  const doorsIn = (svg) => svg.match(/stroke="var\(--good\)" stroke-width="5" stroke-dasharray/g).length;
  const was = drawFight({ map, creatures: [] });
  const now = drawFight({ map, creatures: [], doors: { [map.doors.findIndex((d) => d.state === 'closed')]: 'open' } });
  assert.equal(doorsIn(now), doorsIn(was) * 2, 'two open doors instead of one');
  const clouded = drawFight({ map, creatures: [], clouds: [{ squares: ['7,5'], level: 'heavy' }, { squares: ['8,5'], level: 'light' }] });
  assert.ok(clouded.includes('<rect x="280" y="200" width="40" height="40" fill="var(--soft)" fill-opacity="0.5"/>'));
  assert.ok(clouded.includes('<rect x="320" y="200" width="40" height="40" fill="var(--soft)" fill-opacity="0.25"/>'));
  assert.equal(map.doors.filter((d) => d.state === 'open').length, 1, 'the map itself stays as it was');
});

test('the list of who is who is inside the picture and readable on a phone, on small and large maps', () => {
  const name = 'Bartholomew of the Extremely Long Northern Mountain Name Supercalifragilisticexpialidocious the Third';
  for (const size of ['4x4', '14x8', '40x30']) {
    const { map } = readScene(`name: Field\nsize: ${size}`);
    const creatures = Array.from({ length: 12 }, (_, i) => ({ ...ogre, id: `${i}`, name: i ? `Goblin ${i}` : name, at: 'A1', size: 1 }));
    const svg = drawFight({ map, creatures });
    const [left, top, wide, tall] = viewOf(svg);
    const pixels = Math.max(393, map.size[0] * 21) / wide;
    const list = svg.slice(svg.indexOf('<g id="who">'));
    const lines = [...list.matchAll(/<text x="([\d.-]+)" y="([\d.-]+)" font-size="([\d.]+)" fill="var\(--ink\)">([^<]*)</g)];
    assert.ok(lines.length > 12, 'the long name takes more than one line');
    assert.equal(lines.map((l) => l[4]).join(' ').replaceAll(' ', '').includes('Supercalifragilisticexpialidocious'), true);
    for (const [, x, y, font, text] of lines) {
      assert.ok(Number(font) * pixels > 14, `${size}: letters of ${Number(font) * pixels} pixels`);
      assert.ok((Number(x) - left + text.length * Number(font) * 0.6) * pixels <= 393, `${size}: "${text}" runs off the side`);
      assert.ok(Number(y) < top + tall && Number(y) > map.size[1] * 40, `${size}: "${text}" is outside`);
    }
  }
});

test('the text drawing has the signs of the map', () => {
  const lines = textFight({ map: cellar(), creatures: [] });
  assert.equal(lines[0], '  ABCDEFGHIJKLMN');
  // As in cellar.txt, without its marks. The two "at" lines about squares show as well.
  const rows = file('cellar.txt').split('map:\n')[1].split('\n').slice(0, 8).map((row) => [...row.replace(/[A-Z]/g, '.')]);
  rows[3][11] = '*';
  assert.deepEqual(lines.slice(1, 9), rows.map((row, y) => `${y + 1} ${row.join('')}`));
  const signs = ['.', '#', '%', ',', '-', '~', 'n', 'm', 'o', '+', '=', '/', '*'];
  assert.deepEqual(lines.slice(10, -1).map((line) => line[0]).toSorted(), signs.toSorted(), 'only the signs that are there');
  assert.equal(lines.at(-1), '1 2 raised ground, 5 feet for each');
  assert.deepEqual(textFight({ map: mapOf(['..']), creatures: [] }), ['  AB', '1 ..', '', '. floor']);
});

test('the text drawing shows what changed, and who is where', () => {
  const map = cellar();
  const lines = textFight({
    map, creatures: [hero, fallen, ogre], doors: { [map.doors.findIndex((d) => d.state === 'closed')]: 'open' },
    clouds: [{ squares: ['7,5', '8,5'], level: 'heavy' }],
  });
  assert.equal(lines[2], '2 #H.n.#~~~~~..#');
  // "o" and "r" are signs, and "o" is on this map, so the Ogre is "g".
  assert.equal(lines[3], '3 #.B../~~~--gg#');
  assert.equal(lines[4], '4 #..,,#..--.gg#');
  assert.equal(lines[6], '6 %....o.ff122.#');
  assert.deepEqual(lines.slice(10, 13), ['H: Hero <b>& Co, whose turn it is', 'B: Bram, down', 'g: Ogre']);
  assert.ok(lines.includes('f thick fog, smoke or Darkness'));
  assert.ok(!lines.some((line) => /\b(HP|AC|Hit Points|Armor Class)\b/.test(line)));
});

test('each creature has a letter of its own, up to 26 on a side, and more is said in a sentence', () => {
  const map = mapOf(Array(3).fill('.'.repeat(30)));
  const many = (count, isOurs) => Array.from({ length: count }, (_, i) => ({ id: `${isOurs}${i}`, name: `Zombie ${i + 1}`, at: `${i < 26 ? String.fromCharCode(65 + i) : 'AA'}${isOurs ? 1 : 2}`, size: 1, isOurs }));
  const lines = textFight({ map, creatures: [...many(26, true), ...many(26, false)] });
  const ours = lines[2].slice(2, 28);
  const theirs = lines[3].slice(2, 28);
  assert.match(ours, /^[A-Z]{26}$/);
  assert.match(theirs, /^[a-z]{26}$/);
  assert.deepEqual([new Set(ours).size, new Set(theirs).size, ours[0], theirs[0]], [26, 26, 'Z', 'z']);
  assert.deepEqual(textFight({ map, creatures: many(27, false) }), ['There are 27 enemies, and only 26 letters, so there is no drawing in text. The picture shows everyone.']);
  assert.match(textFight({ map, creatures: [{ ...hero, name: 'Élan', at: 'A1' }, { ...hero, name: '山', at: 'B1' }] })[2], /^1 EA/);
});

test('on a wide map each column has its name above it', () => {
  const lines = textFight({ map: mapOf(Array(10).fill('.'.repeat(28))), creatures: [{ ...ogre, at: 'AB10', size: 1 }] });
  assert.equal(lines[0], `${' '.repeat(29)}AA`);
  assert.equal(lines[1], '   ABCDEFGHIJKLMNOPQRSTUVWXYZAB');
  assert.equal(lines[2], ` 1 ${'.'.repeat(28)}`);
  assert.equal(lines[11].indexOf('o'), 30);
  assert.equal(lines[0][30] + lines[1][30], 'AB');
});

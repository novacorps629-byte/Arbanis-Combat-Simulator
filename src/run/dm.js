// "sim dm": the commands that a dungeon master runs its fights with (P44). The dungeon master is
// usually Claude in another project, which tells the story and turns what the players say into these.
//
// Everything belongs to a game folder outside the simulator, so nothing of a campaign gets into the
// repository:
//
//   characters/<id>.json   a character's sheet, in the format of dm-character.js
//   monsters/<id>.json     a creature that only this game has
//   maps/<id>.json         { map, marks, drawing }, from a drawing (dm-map.js)
//   fights/<id>.json       a fight, saved after every move, and beside it its log once it is over
//
// What a command says has two parts: "For the players", which has no numbers and nothing that they
// can't see, and "Only for you".

import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join, resolve, sep } from 'node:path';
import { randomInt } from 'node:crypto';
import { parseSquare, spaceForSize, squareName } from '../core/grid.js';
import { tellPlayers } from '../log/players.js';
import { readableLog, tellEach } from '../log/readable.js';
import { companionForms } from '../rules/familiars.js';
import { legalOptions, memberOf, whoDecides } from '../rules/fight.js';
import { afterFight } from '../rules/rest.js';
import { readSheet, sheetNow, tellChanges } from './dm-character.js';
import {
  asksNow, askAgain, changeOption, contentOf, dangersOf, ENEMIES, findCreature, findOption, groupOptions, handOver, isPlayed, markTold, openGame, PARTY, playOut, rule,
  saveGame, standingForPlayers, standings, startGame, stop, take, takeBack, turnLeft, untold,
} from './dm-fight.js';
import { loadEngine } from './content.js';
import { DM_PARTS } from './dm-commands.js';
import { drawFight, readScene, tellScene, textFight } from './dm-map.js';
import { problemsIn } from './fight.js';
import { importMonsterText } from './import-monster.js';
import { findNamed, listing, slug } from './names.js';
import { arrange, HOME, TACTICS, tacticsOf } from './quick.js';

const refuse = (text) => { throw new Error(text); };
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// --- the game folder ------------------------------------------------------------------------------

function folderOf({ game }) {
  if (!game) return refuse('Say which folder the game is kept in, such as "--game /mnt/project-files/combat".');
  const folder = resolve(game);
  const isInside = (place, home) => place === home || place.startsWith(home + sep);
  const refused = () => refuse('The game folder has to be outside the simulator, so that nothing of your campaign gets into its repository.');
  if (isInside(folder, resolve(HOME))) return refused();
  mkdirSync(folder, { recursive: true });
  // A link can lead back into the repository, so the real places are compared too.
  if (isInside(realpathSync(folder), realpathSync(HOME))) return refused();
  return folder;
}
const fileOf = (folder, kind, id) => join(folder, kind, `${id}.json`);
const read = (file) => {
  if (!existsSync(file)) return refuse(`There is no file "${file}".`);
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    return refuse(`"${basename(file)}" can't be read as JSON: ${error.message}`);
  }
};
function write(file, text) {
  mkdirSync(join(file, '..'), { recursive: true });
  // The whole file or nothing: a fight must survive a session that ends halfway.
  const part = `${file}.part`;
  writeFileSync(part, text);
  renameSync(part, file);
}
const writeJson = (file, data) => write(file, `${JSON.stringify(data)}\n`);
const listed = (folder, kind) => (existsSync(join(folder, kind)) ? readdirSync(join(folder, kind)).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5)).sort() : []);

/** The fight that is meant: the one named, or the only one that isn't finished. */
function fightOf(folder, said) {
  const all = listed(folder, 'fights');
  if (said) return all.includes(slug(said)) ? slug(said) : refuse(`There is no fight called "${said}".${all.length ? ` There are ${listing(all)}.` : ''}`);
  const open = all.filter((id) => !read(fileOf(folder, 'fights', id)).finished);
  if (open.length === 1) return open[0];
  return refuse(open.length ? `Several fights are going on: ${listing(open)}. Say which with --fight.` : 'No fight is going on. Start one with "sim dm start".');
}

// --- what a command says ---------------------------------------------------------------------------

const RULE = '-'.repeat(40);

/** What happened since the last command, and what is asked now. */
function report(game, { before = [], after = [], note } = {}) {
  const steps = untold(game);
  const { record } = game;
  const from = steps.length ? record.steps.at(-steps.length).from : record.events.length;
  const creatures = record.events.find(({ type }) => type === 'fight').creatures;
  const players = tellPlayers(steps, [...creatures, ...record.events.slice(0, from).filter(({ type }) => type === 'arrives').map(({ creature }) => creature)], PARTY);
  const told = tellEach(record.events).map((text, i) => ({ text, event: record.events[i] })).slice(from);
  const nameOf = new Map(standings(game).map(({ id, name }) => [id, name]));
  const numbers = [];
  // What still belongs to a turn that began earlier.
  if (told.length && told[0].event.turn && told[0].event.type !== 'turn') numbers.push(`Round ${told[0].event.round}, ${nameOf.get(told[0].event.turn) ?? told[0].event.turn} goes on:`);
  for (const { text, event } of told) {
    if (event.type === 'turn') numbers.push(`Round ${event.round}, ${nameOf.get(event.who) ?? event.who}:`);
    else if (event.type === 'end') numbers.push(`The end: ${event.winner ? `${event.winner} wins` : event.reason === 'stopped' ? 'stopped' : 'nobody wins'}, after ${plural(event.rounds, 'round')}.`);
    else if (text && event.type !== 'choice') numbers.push(`  ${text}`);
  }
  markTold(game);
  const asks = asksNow(game);
  const lines = [
    ...(note ? [note] : []),
    ...before,
    ...(players.length ? ['FOR THE PLAYERS', ...players, RULE] : []),
    'ONLY FOR YOU',
    ...numbers,
    ...(numbers.length ? [''] : []),
    ...tellStandings(game),
    ...after,
  ];
  const sentence = !asks ? `The fight is over. Now run "sim dm finish".` : asks.kind === 'turn' ? `It is ${asks.name}'s turn.` : `${asks.name} has a choice: ${asks.asks}`;
  if (asks) lines.push('', ...tellAsks(game, asks));
  return { sentence, lines, data: { asks, over: game.state.over, players, numbers, creatures: standings(game) } };
}

function tellStandings(game) {
  return standings(game).filter(({ dead, captured, side }) => !dead || captured || side === PARTY).map((c) => {
    const notes = [c.captured ? 'knocked out, alive and Stable' : c.dead ? 'dead' : c.down ? 'at 0 HP' : null, c.temp ? `${c.temp} temporary HP` : null, ...c.conditions, c.concentrating ? `concentrating on ${c.concentrating}` : null, c.unseen ? 'the party can\'t see it' : null].filter(Boolean);
    return `${c.isTurn ? '> ' : '  '}${c.name} [${c.id}] ${c.side === PARTY ? '' : 'enemy, '}${c.at ? `at ${c.at}${c.altitude ? ` (${c.altitude} feet up)` : ''}` : 'not on the map'}, ${c.hp}/${c.max} HP, AC ${c.ac}${notes.length ? `; ${notes.join(', ')}` : ''}`;
  });
}

function tellAsks(game, asks) {
  if (asks.kind !== 'turn') {
    const { groups } = groupOptions(game);
    return [`${asks.name} can choose:`, ...groups.map(tellGroup), 'Ask the player, unless they have told you already. "--always" makes the answer hold from now on.'];
  }
  const left = turnLeft(game);
  const has = [left.action && 'the action', !left.action && left.attack && 'an attack', left.bonusAction && 'the Bonus Action', left.moves > 0 && `up to ${left.moves} feet of movement`].filter(Boolean);
  return [`${asks.name} still has ${has.length ? listing(has) : 'nothing but the end of the turn'}.`, ...tellShort(groupOptions(game).groups)];
}

/** What anybody can do, which needs no line of its own after every move. */
const USUAL = /^(?:action:(?:dash|disengage|dodge|study|hide|search|help|influence|utilize|magic)|move:lie|end-turn|unarmed|grapple|shove)/;
/** The options of a turn, short enough to come with every report. "sim dm options" has the rest. */
function tellShort(groups) {
  const usual = groups.filter(({ id }) => USUAL.test(id));
  return [
    ...groups.filter((group) => !usual.includes(group)).map(tellGroup),
    ...(usual.length ? [`  Also: ${usual.map(({ id, targets }) => `${id}${targets.length ? `:<${targets.join('|')}>` : ''}`).join(', ')}, "move <square>" and "move next to <someone>".`] : []),
    '"sim dm options" lists the squares it can reach and what it can ready.',
  ];
}

const COST = { action: 'action', attack: 'attack', bonus_action: 'Bonus Action', free: 'free', none: 'free', movement: 'movement', reaction: 'Reaction', utilize: 'action' };
const FLAG = { slot_level: 'level', targets: 'targets', area: 'at', to: 'to', amount: 'amount' };
function tellGroup({ id, cost, label, targets, choose = {} }) {
  const more = Object.entries(choose).map(([name, list]) => {
    if (name === 'count') return null;
    if (name === 'area') return `--at, for a ${list.size}-foot ${list.shape}`;
    if (name === 'targets') return `--targets, up to ${choose.count}`;
    if (name === 'to') return list.squares ? `--to, up to ${list.feet} feet` : `--up, to ${list.up} feet`;
    const values = Array.isArray(list) ? `: ${list.map((x) => (typeof x === 'object' ? x.option ?? x.id ?? x.on ?? JSON.stringify(x) : x)).join(', ')}` : '';
    return `${FLAG[name] ? `--${FLAG[name]}` : `--set ${name}=`}${values}`;
  }).filter(Boolean);
  return `  ${id}${targets.length ? `:<${targets.join('|')}>` : ''}  ${label} [${COST[cost] ?? cost}]${more.length ? ` (${more.join('; ')})` : ''}`;
}

// --- the commands -----------------------------------------------------------------------------------

/** Reads a sheet, and keeps it for the fights of this game. */
function character([file], options, { folder, content }) {
  const sheet = read(resolve(file));
  const made = readSheet(sheet, content);
  if (made.problems.length) refuse(`This sheet can't be used yet:\n  ${made.problems.join('\n  ')}`);
  const isNew = !existsSync(fileOf(folder, 'characters', made.id));
  writeJson(fileOf(folder, 'characters', made.id), sheet);
  const lines = [
    ...made.differs.map(({ what, sheet: theirs, simulator }) => `CHECK: ${what} is ${theirs} on the sheet, and ${simulator} here.`),
    ...made.missing.map(({ kind, name, why }) => (why ? `CHECK: ${name} (${kind}) is left out: ${why}.` : `Not in the simulator, so left out: ${name} (${kind}).`)),
    ...made.filled.map((text) => `Chosen by the computer: ${text}.`),
  ];
  return {
    sentence: `${made.name} is ${isNew ? 'ready' : 'up to date'} as "${made.id}"${made.differs.length ? `, but ${plural(made.differs.length, 'number doesn\'t', 'numbers don\'t')} match the sheet` : ''}.`,
    lines, data: { id: made.id, differs: made.differs, missing: made.missing, filled: made.filled },
  };
}

/** Reads a stat block for this game alone. */
async function monster([file], { name }, { folder, content }) {
  if (!existsSync(resolve(file))) refuse(`There is no file "${file}".`);
  const found = await importMonsterText(readFileSync(resolve(file), 'utf8'), content, { ...(name ? { name } : {}), fileLabel: basename(file) });
  if (!found.monster || found.faults.length || ['srd', 'character', 'other'].includes(found.conflict)) refuse(`This creature can't be used yet:\n  ${[...found.doubtful, ...found.problems].join('\n  ')}`);
  const { monster: made } = found;
  writeJson(fileOf(folder, 'monsters', made.id), made);
  return {
    sentence: `${made.name} is ready as "${made.id}".`,
    lines: [
      ...found.doubtful.map((text) => `CHECK: ${text}`),
      ...found.unfinished.map(({ name: what, reason }) => `Not played by the simulator: ${what} (${reason}).`),
    ],
    data: { id: made.id, unfinished: found.unfinished, doubtful: found.doubtful },
  };
}

/** Reads a drawing of a place. */
function map([file], options, { folder }) {
  if (!existsSync(resolve(file))) refuse(`There is no file "${file}".`);
  const drawing = readFileSync(resolve(file), 'utf8');
  const scene = readScene(drawing);
  if (scene.problems.length) refuse(`This drawing can't be used yet:\n  ${scene.problems.join('\n  ')}`);
  writeJson(fileOf(folder, 'maps', scene.map.id), { map: scene.map, marks: scene.marks, drawing });
  return { sentence: `${scene.map.name} is ready as "${scene.map.id}".`, lines: tellScene(scene), data: { id: scene.map.id, marks: scene.marks } };
}

const PLAN_KEYS = ['name', 'map', 'party', 'allies', 'enemies', 'surprised', 'seed', 'maxRounds'];
const MEMBER_KEYS = ['who', 'what', 'count', 'at', 'called', 'tactics', 'playedBy', 'inLair', 'carry', 'familiar', 'verses', 'lifted', 'earworm'];

/**
 * The familiar of a character: what the sheet says about it, and the plan of the fight before that.
 * Crann is Ailsa's own, so the familiar of a witch who says nothing is a raven.
 */
function familiarOf({ build, state }, { form, type, ...rest }, { catalog }) {
  const isBond = companionForms(build, state, catalog).some(({ id }) => id === 'crann');
  const familiar = { ...rest, ...(form || isBond ? { form: form ? slug(form) : 'raven' } : {}), ...(type ? { type: slug(type) } : {}) };
  return Object.keys(familiar).length ? { familiar } : {};
}

/** Starts a fight from a plan. test/run/dm/fight.json is an example. */
async function start([file], options, { folder, content }) {
  const plan = read(resolve(file));
  const problems = [
    ...Object.keys(plan).filter((name) => !PLAN_KEYS.includes(name)).map((name) => `"${name}" isn't part of a fight. It has ${listing(PLAN_KEYS)}.`),
    ...['name', 'map', 'party', 'enemies'].filter((name) => !plan[name]?.length).map((name) => `The fight needs "${name}".`),
  ];
  if (problems.length) refuse(problems.join('\n'));
  const id = slug(plan.name);
  if (!id) refuse(`"${plan.name}" isn't a name that a fight can be saved under.`);
  if (existsSync(fileOf(folder, 'fights', id))) refuse(`There is already a fight called "${id}". Give this one another name.`);

  const scene = sceneOf(plan.map, folder, content);
  const { TABLE_SCHEMAS, computePlaySheet } = await loadEngine();
  const monsters = Object.fromEntries(listed(folder, 'monsters').map((name) => [name, TABLE_SCHEMAS.monsters.parse(read(fileOf(folder, 'monsters', name)))]));
  const kinds = new Map(Object.entries({ ...content.catalog.monsters, ...monsters }));
  const own = listed(folder, 'characters');
  const characters = {};
  const notes = [];
  const players = [];
  const count = {};
  const free = Object.fromEntries(Object.entries(scene.marks).map(([letter, squares]) => [letter, [...squares]]));
  /** The squares that a creature's letters or squares stand for. What there is no room for gets a place later. */
  const placed = (at, size) => {
    if (at === undefined) return undefined;
    if (!/^[A-Z]$/.test(at)) return at.toUpperCase();
    if (!free[at]) return refuse(`The map has no mark "${at}". It has ${listing(Object.keys(free)) || 'none'}.`);
    const square = free[at].shift();
    if (!square) return undefined;
    // Something big stands on several marks, when they are there.
    const space = spaceForSize(size);
    const { x, y } = parseSquare(square);
    const covers = new Set(Array.from({ length: space * space }, (_, i) => squareName({ x: x + (i % space), y: y + Math.floor(i / space) })));
    free[at] = free[at].filter((other) => !covers.has(other));
    return square;
  };

  /** The character that is meant: by its whole name, or by a part of it that only one has, such as "Tamsin". */
  const ownCalled = (who) => {
    const said = slug(who);
    if (own.includes(said)) return said;
    const found = said ? own.filter((id) => `-${id}-`.includes(`-${said}-`)) : [];
    return found.length > 1 ? refuse(`"${who}" could be ${listing(found, 'or')}. Say which.`) : found[0];
  };

  const members = (entries, side) => entries.flatMap((entry) => {
    const unknown = Object.keys(entry).filter((key) => !MEMBER_KEYS.includes(key));
    if (unknown.length) refuse(`"${unknown[0]}" can't be said about someone in a fight. There is ${listing(MEMBER_KEYS)}.`);
    const { who, what, count: many = 1, at, called, tactics, playedBy, inLair, carry, familiar, verses, lifted, earworm } = entry;
    if (who !== undefined) {
      const name = ownCalled(who) ?? refuse(`There is no character called "${who}" in this game. ${own.length ? `There are ${listing(own)}.` : ''} Make one with "sim dm character".`);
      if (characters[name]) refuse(`${who} is in this fight twice.`);
      const sheet = read(fileOf(folder, 'characters', name));
      const made = readSheet(sheet, content);
      if (made.problems.length) refuse(`${who}'s sheet can't be used:\n  ${made.problems.join('\n  ')}`);
      characters[name] = { build: made.build, state: made.state };
      const isPlayer = side === PARTY && playedBy !== 'simulator';
      if (isPlayer) players.push(name);
      const usual = TACTICS[made.build.class_id] ?? 'careful-caster';
      // Without a bow or the like, someone who keeps away like an archer would never strike anyone.
      const shoots = () => computePlaySheet(made.build, made.state, content.catalog).attacks.some(({ kind }) => kind === 'ranged');
      const profile = tactics ?? (usual === 'archer' && !shoots() ? 'front-line' : usual);
      return [{ use: name, id: name, at: placed([at].flat()[0], 'Medium'), profile, ...(called ? { called } : {}), ...familiarOf(made, { ...sheet.familiar, ...familiar }, content), ...(verses ? { verses } : {}), ...(lifted ? { lifted } : {}), ...(earworm ? { earworm } : {}) }];
    }
    if (what === undefined) return refuse('Everyone in a fight needs "who", for a character, or "what", for a creature.');
    const kind = findNamed(kinds, what, 'creature');
    if (!Number.isInteger(many) || many < 1 || many > 50) refuse(`"count" is a whole number from 1 to 50, not ${JSON.stringify(many)}.`);
    const places = [at].flat();
    return Array.from({ length: many }, (_, i) => {
      count[kind.id] = (count[kind.id] ?? 0) + 1;
      const number = `${kind.id}-${count[kind.id]}`;
      if (playedBy === 'player') players.push(number);
      // A list has a place for each, and one letter does for all of them.
      const place = places.length === 1 && /^[A-Z]$/.test(places[0] ?? '') ? places[0] : places[i];
      return {
        use: kind.id, id: number, at: placed(place, kind.size), profile: tactics ?? tacticsOf(kind),
        ...(called ? { called: many > 1 ? `${called} ${i + 1}` : called } : {}), ...(carry ? { carry } : {}), ...(inLair ? { lair: true } : {}),
      };
    });
  });
  const sides = [
    { name: PARTY, members: [...members(plan.party, PARTY), ...members(plan.allies ?? [], PARTY)] },
    { name: ENEMIES, members: members(plan.enemies, ENEMIES) },
  ];
  // The only ogre is "Ogre", and not "Ogre 1".
  for (const { members: all } of sides) for (const member of all) if (count[member.use] === 1 && !member.called) member.called = kinds.get(member.use).name;
  if (sides[1].members.some(({ id: x }) => players.includes(x))) refuse('Enemies are played by the simulator.');

  const all = contentOf({ map: scene.map, characters, monsters }, content);
  const setup = { id, map: scene.map.id, sides };
  const homeless = sides.flatMap((side) => side.members.filter(({ at }) => !at));
  arrange(setup, all);
  const plainSides = sides.map(({ name, members: list }) => ({ name, members: list.map(({ id: _, called, ...member }) => member) }));
  const wrong = problemsIn({ ...setup, sides: plainSides }, all);
  if (wrong.length) refuse(`This fight can't start like this:\n  ${wrong.join('\n  ')}`);
  if (homeless.length) notes.push(`The simulator chose a place for ${listing(homeless.map(({ id: x, at }) => `${x} (${at})`))}.`);

  const surprised = (plan.surprised ?? []).flatMap((said) => {
    const side = sides.find(({ name }) => name === said);
    if (side) return side.members.map(({ id: x }) => x);
    const found = sides.flatMap(({ members: list }) => list).filter(({ id: x, use, called }) => [x, use, called].includes(said));
    return found.length ? found.map(({ id: x }) => x) : refuse(`"${said}" can't be surprised, because nobody here is called that. Name one of them, "party" or "enemies".`);
  });
  const used = Object.fromEntries(Object.entries(monsters).filter(([kind]) => sides.some(({ members: list }) => list.some(({ use }) => use === kind))));
  const game = startGame({
    id, name: plan.name, map: scene.map, characters, monsters: used, sides, players, surprised, seed: plan.seed ?? randomInt(2 ** 31), ...(plan.maxRounds ? { maxRounds: plan.maxRounds } : {}),
  }, content);
  const said = report(game, { before: notes });
  save(folder, game);
  return { ...said, sentence: `${plan.name} has begun. ${said.sentence}` };
}

/** A map of this game, or one that came with the simulator. */
function sceneOf(said, folder, content) {
  const id = slug(said);
  if (listed(folder, 'maps').includes(id)) return read(fileOf(folder, 'maps', id));
  return { map: findNamed(content.maps, said, 'map'), marks: {} };
}

const save = (folder, game) => writeJson(fileOf(folder, 'fights', game.record.id), saveGame(game));

/** Opens the fight that is meant, does something with it and saves it. */
const withGame = (act, { saves = true } = {}) => (words, options, { folder, content }) => {
  const saved = read(fileOf(folder, 'fights', fightOf(folder, options.fight)));
  if (saved.finished && saves) refuse(`${saved.name} is finished.`);
  const game = openGame(saved, content);
  const said = act(words, options, game, { folder, content });
  if (saves) save(folder, game);
  return said;
};

const status = withGame((words, options, game) => report(game, { note: game.note }));

const optionsNow = withGame((words, options, game) => {
  const asks = asksNow(game) ?? refuse('The fight is over.');
  const { groups, moves, ready } = groupOptions(game);
  // Someone who flies reaches each square at many heights. The lowest is enough to know that it can get there.
  const lowest = (list) => [...Map.groupBy(list, ({ to }) => to).values()].map((same) => same.reduce((a, b) => (Math.abs(b.altitude ?? 0) < Math.abs(a.altitude ?? 0) ? b : a)));
  const squares = (list) => lowest(list).map(({ to, altitude }) => (altitude ? `${to} (${altitude} feet up)` : to)).join(' ');
  const safe = moves.filter(({ provokes, crosses }) => !provokes?.length && !crosses?.length);
  const safeSquares = new Set(safe.map(({ to }) => to));
  const risky = moves.filter((move) => !safe.includes(move) && !safeSquares.has(move.to));
  const highest = Math.max(0, ...moves.map(({ altitude = 0 }) => altitude));
  const lines = ['ONLY FOR YOU', ...groups.map(tellGroup)];
  if (safe.length) lines.push(`  move <square>, or "move next to <someone>". Safe: ${squares(safe)}`);
  if (highest) lines.push(`  It can also go up, to ${highest} feet at most: "move C4, 10 feet up".`);
  for (const [whom, list] of Map.groupBy(risky, ({ provokes = [], crosses = [] }) => [...provokes, ...crosses].join(', '))) lines.push(`  Only with --sure, because of ${whom}: ${squares(list)}`);
  if (ready.length) lines.push(`  To act later, as a Reaction (--set trigger=${[...new Set(ready.flatMap(({ choose }) => choose?.trigger?.map(({ on }) => on) ?? []))].join('|')}): ${ready.map(({ id }) => id).join(', ')}`);
  return { sentence: asks.kind === 'turn' ? `It is ${asks.name}'s turn.` : `${asks.name} has a choice: ${asks.asks}`, lines, data: { asks, groups, moves: moves.map(({ id, to, feet, altitude, provokes, crosses }) => ({ id, to, feet, altitude, provokes, crosses })), ready: ready.map(({ id, label }) => ({ id, label })) } };
}, { saves: false });

const SETTINGS = DM_PARTS.do.options;
/**
 * One thing to do as it is written in quotes, with its own settings and with whose turn it is for:
 * "Crann: spell:fireball --at K6 --sure".
 */
function readOrder(said) {
  const [what, ...rest] = said.trim().split(/\s+--(?=[a-z])/);
  const [, whose, words] = /^([^:]+):\s+(.+)$/s.exec(what) ?? [null, null, what];
  const settings = {};
  for (const part of rest) {
    const [, name, value] = /^([a-z]+)(?:[\s=]+(.+))?$/s.exec(part.trim()) ?? [];
    if (!name || name === 'fight' || !Object.hasOwn(SETTINGS, name)) refuse(`"${said}" has a "--${part.trim()}" that isn't known. There is ${listing(Object.keys(SETTINGS).filter((x) => x !== 'fight').map((x) => `--${x}`))}.`);
    if ((SETTINGS[name].type === 'boolean') !== (value === undefined)) refuse(value === undefined ? `"--${name}" in "${said}" needs a value.` : `"--${name}" in "${said}" takes no value.`);
    if (value === undefined) settings[name] = true;
    else if (SETTINGS[name].multiple) settings[name] = [...(settings[name] ?? []), value];
    else settings[name] = value;
  }
  return { said, what: words, whose, whole: what, settings };
}

/**
 * What comes before a colon is whose turn it is for, unless it begins the name of something that can
 * be done now, such as "Ready: Shortsword, when an enemy comes where it can be reached".
 */
function whoseTurn(state, { what, whose, whole }) {
  if (whose === null) return { what, whose };
  const start = `${whose.trim().toLowerCase()}:`;
  const isOption = legalOptions(state).some(({ id, label }) => [id, label].some((text) => text.toLowerCase().startsWith(start)));
  return isOption ? { what: whole, whose: null } : { what, whose };
}

/** Does one or more things for the players, in order, for one turn or for several. */
const act = withGame((words, { fight: _, game: __, json: ___, ...given }, game) => {
  const orders = words.map(readOrder);
  const isSetting = (name) => !['sure', 'always'].includes(name);
  if (words.length > 1 && Object.keys(given).some((name) => isSetting(name) && given[name] !== undefined)) refuse('With more than one thing to do, put what belongs to one of them inside its quotes: "spell:fireball --at K6" "end turn".');
  let who = whoDecides(game.state) ?? refuse('The fight is over.');
  const before = [];
  for (const [i, order] of orders.entries()) {
    const { settings } = order;
    try {
      const { what, whose } = whoseTurn(game.state, order);
      const now = whoDecides(game.state);
      if (now === null) refuse('the fight is over');
      const { name } = memberOf(game.state, now);
      if (i > 0 && asksNow(game).kind !== 'turn') refuse('something came up first');
      if (whose !== null && findCreature(game.state, whose).id !== now) refuse(`it is ${name}'s turn`);
      // Another one's turn has begun, so it has to be said that this is meant for that one.
      if (whose === null && now !== who) refuse(`it is ${name}'s turn now. Write what ${name} does as "${name}: ..."`);
      who = now;
      const { sure = false, always = false, ...changes } = { ...given, ...settings };
      const found = findOption(game, what);
      const option = Object.values(changes).some((value) => value !== undefined) ? changeOption(game, found, changes) : found;
      const dangers = sure ? [] : dangersOf(game, option);
      if (dangers.length) refuse(`${dangers.join(' ')} Tell the player, and add --sure if they still want to. ${i ? 'This hasn\'t happened yet.' : 'Nothing has happened yet.'}`);
      take(game, option, { always });
    } catch (error) {
      if (i === 0) throw error;
      before.push(`NOT DONE: ${listing(words.slice(i).map((word) => `"${word}"`))}, because ${error.message}`);
      break;
    }
  }
  return report(game, { before });
});

const back = withGame((words, options, game) => {
  takeBack(game);
  return report(game, { before: ['The last move is taken back.'] });
});

/** What the dungeon master decides outside the rules: damage, healing, a condition, a new place. */
const ruling = withGame(([said], { damage, type, heal, temp, condition, end, to, why }, game) => {
  const c = findCreature(game.state, said);
  if (!why) refuse('Say why in a few words with --why. The players may hear it.');
  const number = (value, name) => (/^\d+$/.test(value) ? Number(value) : refuse(`"--${name} ${value}" has to be a whole number.`));
  const effects = [];
  if (damage !== undefined) effects.push({ type: 'damage', instances: [{ amount: number(damage, 'damage'), type: type ?? null }] });
  if (heal !== undefined) effects.push({ type: 'heal', amount: number(heal, 'heal') });
  if (temp !== undefined) effects.push({ type: 'set_temp_hp', amount: number(temp, 'temp') });
  const known = game.content.catalog.conditions;
  for (const name of [condition, end].filter(Boolean)) if (!known[slug(name)]) refuse(`There is no condition called "${name}". There are ${listing(Object.keys(known))}.`);
  if (condition) effects.push({ type: 'add_condition', condition: slug(condition) });
  if (end) effects.push({ type: 'remove_condition', condition: slug(end) });
  const actions = [...(to ? [{ type: 'place', id: c.id, ...parseSquare(to.toUpperCase()) }] : []), ...(effects.length ? [{ type: 'effects', id: c.id, actions: effects }] : [])];
  if (!actions.length) refuse('Say what happens: --damage 7 --type fire, --heal 5, --temp 5, --condition prone, --end prone or --to C6.');
  rule(game, actions, why);
  return report(game);
});

/** Lets the computer play the players' characters too, for some rounds or to the end. */
const auto = withGame((words, { rounds }, game) => {
  if (rounds !== undefined && !/^[1-9]\d*$/.test(rounds)) refuse(`"--rounds ${rounds}" has to be a whole number, 1 or more.`);
  playOut(game, rounds === undefined ? Infinity : Number(rounds));
  return report(game);
});

const hand = withGame(([said, whom], options, game) => {
  if (!['player', 'simulator'].includes(whom)) refuse('Write it like "sim dm hand Odo simulator" or "sim dm hand Odo player".');
  const c = findCreature(game.state, said);
  handOver(game, c.id, whom === 'player');
  // When it is that one's turn now, the computer takes it.
  if (!game.state.over && !isPlayed(game, whoDecides(game.state))) playOut(game, 0);
  return report(game, { before: [`${c.name} is played by the ${whom} from now on.`] });
});

const ask = withGame((words, options, game) => {
  askAgain(game);
  return report(game, { before: ['Every answer that held from now on is forgotten, so each question is asked again.'] });
});

const picture = withGame((words, { out }, game, { folder }) => {
  const standing = standingForPlayers(game);
  const svg = drawFight(standing);
  const file = out ? resolve(out) : join(folder, 'fights', `${game.record.id}-round-${game.state.encounter.round}.png`);
  const saved = savePicture(svg, file);
  return saved.then((path) => ({ sentence: `The picture is in ${path}.`, lines: ['It shows only what the party can see.', ...textFight(standing)], data: { file: path } }));
}, { saves: false });

/** Saves a drawing as a PNG when this machine has a browser for it, and else as an SVG. */
async function savePicture(svg, file) {
  const base = file.replace(/\.(png|svg)$/i, '');
  if (!/\.svg$/i.test(file)) {
    try {
      const { chromium } = createRequire(import.meta.url)('playwright');
      const browser = await chromium.launch();
      try {
        const page = await browser.newPage({ deviceScaleFactor: 2 });
        // As wide as the drawing counts on: an iPhone's screen, or more for a wide map.
        const squares = Number(/viewBox="\S+ \S+ (\S+)/.exec(svg)?.[1] ?? 0) / 40;
        await page.setContent(`<body style="margin:0;width:${Math.ceil(Math.max(393, squares * 21))}px">${svg}</body>`);
        mkdirSync(join(base, '..'), { recursive: true });
        await page.locator('svg').first().screenshot({ path: `${base}.png` });
        return `${base}.png`;
      } finally {
        await browser.close();
      }
    } catch {
      // Without a browser, the drawing itself does as well.
    }
  }
  write(`${base}.svg`, svg);
  return `${base}.svg`;
}

/** Ends a fight, and says what to change on the sheets. */
function finish(words, { fight, why }, { folder, content }) {
  const id = fightOf(folder, fight);
  const saved = read(fileOf(folder, 'fights', id));
  if (saved.finished) refuse(`${saved.name} is finished already.`);
  const game = openGame(saved, content);
  if (!game.state.over) {
    if (!why) refuse('This fight isn\'t over. To end it because the story says so, add --why "the bandits surrender".');
    stop(game, why);
  }
  const { record, state } = game;
  const after = afterFight(state, PARTY);
  const catalog = game.content.catalog;
  const last = new Map(standings(game).map((c) => [c.id, c]));
  const changes = {};
  const lines = ['ONLY FOR YOU', 'What to change on the sheets:'];
  for (const [who, { build, state: before }] of Object.entries(record.characters)) {
    const now = sheetNow(build, after[who].state, catalog);
    const conditions = last.get(who)?.conditions ?? [];
    changes[who] = { now: now.now, items: now.items, says: tellChanges(sheetNow(build, before, catalog), now), conditions };
    lines.push(`${build.name}:`, ...(changes[who].says.length ? changes[who].says.map((text) => `  ${text}`) : ['  Nothing.']));
    if (conditions.length) lines.push(`  At the end it had ${listing(conditions)}. Whether that lasts is for you to say.`);
    // The next fight starts from here, unless the sheet is read again first.
    const file = fileOf(folder, 'characters', who);
    if (existsSync(file)) {
      const sheet = read(file);
      // What the simulator doesn't know, such as an heirloom, took no part and stays as it was.
      const unknown = new Set(readSheet(sheet, game.content).missing.filter(({ kind }) => kind === 'item').map(({ name }) => name));
      writeJson(file, { ...sheet, now: now.now, items: [...now.items, ...(sheet.items ?? []).filter(({ item }) => unknown.has(item))] });
    }
  }
  const log = join(folder, 'fights', `${id}.md`);
  write(log, readableLog(record.events));
  record.finished = true;
  record.back = [];
  save(folder, game);
  lines.push(`The whole log, with every die, is in ${log}.`);
  const { over } = state.over ? state : game.state;
  return { sentence: `${record.name} is over after ${plural(over.rounds, 'round')}.${over.winner ? ` The ${over.winner === PARTY ? 'party has' : 'enemies have'} won.` : ''}`, lines, data: { over, changes, log } };
}

function list(words, options, { folder }) {
  const kinds = { characters: 'Characters', monsters: 'Creatures', maps: 'Maps' };
  const fights = listed(folder, 'fights').map((id) => ({ id, isOpen: !read(fileOf(folder, 'fights', id)).finished }));
  const all = Object.fromEntries(Object.keys(kinds).map((kind) => [kind, listed(folder, kind)]));
  const open = fights.filter(({ isOpen }) => isOpen);
  return {
    sentence: open.length ? `${plural(open.length, 'fight is', 'fights are')} going on: ${listing(open.map(({ id }) => id))}.` : 'No fight is going on.',
    lines: [...Object.entries(kinds).map(([kind, name]) => `${name}: ${all[kind].join(', ') || 'none'}`), `Fights: ${fights.map(({ id, isOpen }) => `${id}${isOpen ? ' (going on)' : ''}`).join(', ') || 'none'}`],
    data: { ...all, fights },
  };
}

const ACTS = { character, monster, map, start, status, options: optionsNow, do: act, back, rule: ruling, auto, hand, ask, picture, finish, list };

/** Runs one of them. `how` has `contentRoot` when the content isn't the simulator's own. */
export async function dm([part, ...words], options, content) {
  const found = Object.hasOwn(DM_PARTS, part) ? DM_PARTS[part] : refuse(`There is no "sim dm ${part}". There is ${listing(Object.keys(DM_PARTS))}.`);
  const foreign = Object.keys(options).find((name) => name !== 'game' && !Object.hasOwn(found.options, name));
  if (foreign) refuse(`"sim dm ${part}" has no --${foreign}. Write it like "${found.usage}".`);
  if (words.length < found.words[0] || words.length > found.words[1]) refuse(`Write it like "${found.usage}".${words.length > found.words[1] ? ' Put quotes around anything of more than one word.' : ''}`);
  return ACTS[part](words, options, { folder: folderOf(options), content });
}

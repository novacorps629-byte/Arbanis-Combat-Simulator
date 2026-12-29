// A fight that a dungeon master runs with somebody at the table (P44): the players say what their
// characters do, and the simulator rolls, keeps the rules and plays everyone else.
//
// A game is a fight that is going on: { record, content, state }. The record is plain JSON with all
// that the fight needs, its own map, characters and creatures too, so it can be saved after every
// move and taken up again another day. This file doesn't read files, print or use the clock.

import { placeArea } from '../core/area.js';
import { distance, parseSquare, spaceForSize, squareName } from '../core/grid.js';
import { decide } from '../ai/decide.js';
import {
  applyOption, around, closeBooks, createFight, follow, intervene, introduce, isDead, isDown, legalOptions, memberOf, observe, restoreFight, viewOf, whoDecides, whyNot,
} from '../rules/fight.js';
import { question } from '../rules/moments.js';
import { ridersFor } from '../rules/movement.js';
import { listing, plainly } from './names.js';

export const PARTY = 'party';
export const ENEMIES = 'enemies';
const RECORD_FORMAT = 1;
/** More choices of the computer in a row than any fight needs. */
const TOO_MANY = 3000;
/** Moves that can be taken back at most, one after the other. */
const BACK = 10;

const refuse = (text) => { throw new Error(text); };

// --- starting and going on ---------------------------------------------------------------------

/** The simulator's content, with what belongs to this fight alone. */
export function contentOf(record, content) {
  return {
    ...content,
    catalog: { ...content.catalog, monsters: { ...content.catalog.monsters, ...record.monsters } },
    maps: new Map([...content.maps, [record.map.id, record.map]]),
    characters: new Map([...content.characters, ...Object.entries(record.characters).map(([id, { build }]) => [id, build])]),
  };
}

/** A member as a setup has it, without what only a game knows. */
function plainMember({ called, profile, ...member }, characters) {
  return characters[member.use] || !profile ? member : { ...member, profile };
}

/**
 * Starts a fight, and plays it until a player has to decide something.
 * @param {object} plan
 * @param {string} plan.id
 * @param {string} plan.name
 * @param {object} plan.map
 * @param {Object<string, { build: object, state: object }>} plan.characters as they are now, by id
 * @param {Object<string, object>} [plan.monsters] creatures that only this game has, by id
 * @param {{ name: string, members: object[] }[]} plan.sides as in a setup. The first is the players'.
 *   Every member needs a place ("at"), and may have a "called", the name that it goes by
 * @param {string[]} plan.players the ids of those whom the players play
 * @param {string[]} [plan.surprised] ids
 * @param {string|number} plan.seed
 * @param {number} [plan.maxRounds]
 * @param {object} content from loadContent
 */
export function startGame(plan, content) {
  const { id, name, map, characters, monsters = {}, sides, players, surprised = [], seed, maxRounds = 100 } = plan;
  const record = {
    format: RECORD_FORMAT, id, name, map, characters, monsters, players, always: {}, back: [], told: 0, steps: [], events: [], state: null,
  };
  const all = contentOf(record, content);
  const carried = Object.fromEntries(Object.entries(characters).map(([who, { state }]) => [who, state]));
  const setup = { id, map: map.id, sides: sides.map((side) => ({ ...side, members: side.members.map((member) => plainMember(member, characters)) })), limits: { maxRounds } };
  let state = createFight(setup, all, seed, {}, carried, { surprised, byHand: players });
  const calledBy = new Map(sides.flatMap(({ members }) => members.filter(({ called }) => called).map((member) => [member.id, member.called])));
  if (calledBy.size) {
    const rename = (c) => (calledBy.has(c.id) ? { ...c, name: calledBy.get(c.id) } : c);
    state = follow({
      ...state,
      encounter: { ...state.encounter, combatants: state.encounter.combatants.map(rename) },
      opening: state.opening.map((event) => (event.type === 'fight' ? { ...event, creatures: event.creatures.map(rename) } : event)),
    }, state);
  }
  // Nobody with a sheet casts Mage Armor or the like by itself before the fight, so their tactics come after it began.
  const tactics = Object.fromEntries(sides.flatMap(({ members }) => members).filter(({ use, profile }) => characters[use] && profile).map((member) => [member.id, member.profile]));
  state = follow({ ...state, profiles: { ...state.profiles, ...tactics } }, state);
  const game = { record, content: all, state };
  record.events.push(...state.opening);
  const hidden = hiddenOf(state);
  record.steps.push({ from: 0, to: record.events.length, hiddenBefore: hidden, hiddenAfter: hidden, inView: inView(state, record.events, state.encounter.combatants.map((c) => c.id), hidden) });
  goOn(game);
  return game;
}

/**
 * Takes up a saved fight again.
 * @returns {{ record, content, state, note?: string }} `note` says that the rules were updated since
 */
export function openGame(saved, content) {
  if (saved.format !== RECORD_FORMAT) refuse(`This fight was saved in format ${saved.format}, and this version reads ${RECORD_FORMAT}.`);
  const all = contentOf(saved, content);
  const { packs } = content.catalog;
  // The simulator may have been updated since the last session. A game in the middle of a fight goes on with the new rules.
  const old = packs.filter(({ id, version }) => (saved.state.rules[id] ?? null) !== (version ?? null));
  const rules = { ...Object.fromEntries(packs.map(({ id, version }) => [id, version ?? null])), [`map:${saved.map.id}`]: saved.map.rulesVersion ?? null };
  const state = restoreFight({ ...saved.state, rules }, all);
  return { record: saved, content: all, state, ...(old.length ? { note: 'The simulator was updated since this fight began. It goes on with the new rules.' } : {}) };
}

/** The game as JSON. */
export const saveGame = ({ record, state }) => ({ ...record, state });

/** The enemies that nobody of the players' side can see now. */
const hiddenOf = (state) => observe(state, PARTY).creatures.filter((c) => !c.own && !c.seen && !c.dead).map(({ id }) => id);

/** Whether the players decide for someone: their characters, and what these have called. */
export function isPlayed({ record, state }, id) {
  const c = memberOf(state, id);
  if (!c || c.dominated) return false;
  return record.players.includes(id) || Boolean(c.summon && c.summon.by !== id && isPlayed({ record, state }, c.summon.by));
}

const samePlaces = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function step(game, option) {
  const { record, state } = game;
  const hiddenBefore = hiddenOf(state);
  const done = applyOption(state, option);
  keep(game, done, hiddenBefore);
}
function keep(game, done, hiddenBefore) {
  const { record } = game;
  game.state = done.state;
  const from = record.events.length;
  record.events.push(...done.events);
  const hiddenAfter = hiddenOf(done.state);
  record.steps.push({ from, to: record.events.length, hiddenBefore, hiddenAfter, inView: inView(done.state, done.events, hiddenBefore, hiddenAfter) });
}

/** The enemies that came into view without a step of their own, as when a door opens, and where they are. */
const inView = (state, events, before, after) => state.encounter.combatants
  .filter(({ id, side, position }) => side !== PARTY && position && before.includes(id) && !after.includes(id) && !events.some(({ type, who }) => type === 'move' && who === id))
  .map(({ id, position }) => ({ id, at: squareName(position) }));

/** What was answered to a question "from now on", as an option, or null. */
function standing({ record, state }, who) {
  const kind = question(state)?.moment.kind ?? state.encounter.pending?.kind;
  const answer = kind && record.always[who]?.[kind];
  return answer ? legalOptions(state).find(({ id }) => id === answer) ?? null : null;
}

/** Plays for everyone else until a player has something to decide, or the fight is over. */
function goOn(game) {
  for (let count = 0; !game.state.over; count++) {
    if (count === TOO_MANY) refuse('The computer has played for very long without anyone else having a choice. Something is wrong with this fight.');
    const { state } = game;
    const who = whoDecides(state);
    if (!isPlayed(game, who)) {
      step(game, decide(state, game.content.profiles, 'full'));
      continue;
    }
    const usual = standing(game, who);
    if (usual) {
      step(game, usual);
      continue;
    }
    if (state.encounter.pending || question(state)) return;
    // Someone who is down, or can do nothing at all, has no turn to think about.
    const c = memberOf(state, who);
    const isOut = isDown(state, c) || viewOf(state, who).conditions.some((x) => ['unconscious', 'incapacitated', 'stunned', 'paralyzed', 'petrified'].includes(x));
    const options = isOut ? legalOptions(state) : [];
    if (!isOut || options.some(({ kind }) => !['end-turn'].includes(kind))) return;
    step(game, options.find(({ kind }) => kind === 'end-turn'));
  }
}

// --- what a player can do ----------------------------------------------------------------------

/** What is being asked now: `{ who, name, kind, asks }`. `kind` is "turn", "choice" or "reaction". */
export function asksNow({ state }) {
  const who = whoDecides(state);
  if (who === null) return null;
  const { name } = memberOf(state, who);
  const { pending } = state.encounter;
  if (pending) return { who, name, kind: 'choice', about: pending.kind, asks: pending.question };
  const asked = question(state);
  if (!asked) return { who, name, kind: 'turn' };
  const { mover, target, by } = asked.moment;
  const whose = [mover, by, target].find((id) => id && id !== who && memberOf(state, id));
  return { who, name, kind: 'reaction', about: asked.moment.kind, asks: `${asked.moment.kind.replaceAll('_', ' ')}${whose ? ` (${memberOf(state, whose).name})` : ''}` };
}

/** What is left of the turn, in words. */
export function turnLeft({ state }) {
  const who = whoDecides(state);
  const c = memberOf(state, who);
  const { used } = c;
  const options = legalOptions(state);
  const furthest = Math.max(0, ...options.filter(({ action }) => action.type === 'move').map(({ feet }) => feet));
  const attacks = options.some(({ cost, kind }) => cost === 'attack' && kind === 'attack');
  return {
    action: !used.action,
    attack: attacks,
    bonusAction: !used.bonus_action,
    reaction: !used.reaction,
    moves: furthest,
  };
}

/** The options as short lines: one for each way to act, with everyone it can be aimed at. */
export function groupOptions({ state }) {
  const all = legalOptions(state);
  const nameOf = (id) => memberOf(state, id)?.name ?? id;
  const groups = new Map();
  const moves = [];
  const ready = [];
  for (const option of all) {
    if (option.action.type === 'move') moves.push(option);
    else if (option.kind === 'ready') ready.push(option);
    else {
      const { target, id } = option;
      const group = target && id.endsWith(`:${target}`) ? id.slice(0, -target.length - 1) : id;
      const types = riderTypes(state, option);
      if (!groups.has(group)) groups.set(group, { id: group, cost: option.cost, label: target ? option.label.replace(new RegExp(` (?:at|on|against)? ?${escaped(nameOf(target))}$`), '') : option.label, targets: [], choose: types.length ? { ...option.choose, rider_type: types } : option.choose });
      if (target && group !== id) groups.get(group).targets.push(target);
    }
  }
  return { groups: [...groups.values()], moves, ready };
}
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const FILLER = new Set(['a', 'an', 'the', 'at', 'on', 'with', 'against', 'to', 'of', 'my', 'his', 'her', 'their', 'use', 'uses', 'cast', 'casts', 'attack', 'attacks', 'take', 'takes', 'hit', 'and', 'i', 'as']);
const tokens = (text) => plainly(text).split(' ').filter((word) => word && !FILLER.has(word));

/** The creature that someone means: by its id, its name, or a part of it that fits only one. */
export function findCreature(state, said) {
  const { combatants } = state.encounter;
  const direct = combatants.find(({ id }) => id === said);
  if (direct) return direct;
  const wanted = plainly(said);
  const exact = combatants.filter(({ name, id }) => plainly(name) === wanted || plainly(id) === wanted);
  const parts = wanted.split(' ');
  const close = exact.length ? exact : combatants.filter(({ name, id }) => parts.every((word) => `${plainly(name)} ${plainly(id)}`.split(' ').includes(word)));
  if (close.length === 1) return close[0];
  if (close.length) return refuse(`"${said}" could be ${listing(close.map(({ id }) => id), 'or')}. Say which.`);
  return refuse(`Nobody here is called "${said}". There are ${listing(combatants.map(({ id }) => id))}.`);
}

const spaceOf = (state, c) => ({ position: c.position, size: spaceForSize(viewOf(state, c.id).size ?? 'medium'), altitude: c.altitude ?? 0 });

/** The option for a move, such as "move C6" or "move next to Troll 1", or null when it isn't one. */
function findMove(state, options, said) {
  const text = said.trim();
  const steps = options.filter(({ to, action }) => to && (action.type === 'move' || action.type === 'react'));
  const [, square, feet] = /^(?:move|go|walk|run|fly|swim|climb)?(?: to)? ?([a-z]{1,2}\d{1,3})(?:,? (\d+) (?:feet )?up)?$/i.exec(text) ?? [];
  if (square) {
    const there = steps.filter(({ to }) => to === square.toUpperCase());
    const fits = feet === undefined ? there : there.filter(({ altitude = 0 }) => altitude === Number(feet));
    if (fits.length) return fits.toSorted((a, b) => Math.abs(a.altitude ?? 0) - Math.abs(b.altitude ?? 0) || a.feet - b.feet)[0];
    const goal = parseSquare(square.toUpperCase());
    const off = ({ to }) => { const at = parseSquare(to); return Math.max(Math.abs(at.x - goal.x), Math.abs(at.y - goal.y)); };
    const near = steps.toSorted((a, b) => off(a) - off(b) || a.feet - b.feet)[0];
    return refuse(`${memberOf(state, whoDecides(state)).name} can't get to ${square.toUpperCase()} now.${near ? ` The nearest square it can reach is ${near.to} (${near.feet} feet).` : ' It has no movement left.'}`);
  }
  const [, how, whom] = /^(?:move|go|walk|run|fly)? ?(next to|beside|up to|towards?|away from) (.+)$/i.exec(text) ?? [];
  if (!how) return null;
  const goal = findCreature(state, whom);
  if (!goal.position) return refuse(`${goal.name} isn't on the map now.`);
  const me = memberOf(state, whoDecides(state));
  const { map: grid } = around(state);
  const space = spaceOf(state, goal);
  const mine = spaceOf(state, me);
  const far = ({ to, altitude = 0 }) => distance(grid, { ...mine, position: parseSquare(to), altitude }, space);
  const isAway = /away/i.test(how);
  const best = steps.map((option) => ({ option, feet: far(option) }))
    .toSorted((a, b) => (isAway ? b.feet - a.feet : a.feet - b.feet) || (a.option.provokes?.length ?? 0) - (b.option.provokes?.length ?? 0) || a.option.feet - b.option.feet)[0];
  if (!best) return refuse(`${me.name} has no movement left.`);
  if (/next|beside|up to/i.test(how) && best.feet > 5) return refuse(`${me.name} can't get next to ${goal.name} now. ${best.option.to} is as close as it can get, ${best.feet} feet away.`);
  return best.option;
}

/** The damage types to choose from for the extra damage of an attack, such as a Cleric's Divine Strike. */
function riderTypes(state, { who, action }) {
  if (action.type !== 'attack') return [];
  const { riders_used: used } = memberOf(state, who);
  const { riders = [] } = viewOf(state, who).attacks.find(({ name }) => name === action.attack) ?? {};
  return [...new Set(riders.filter(({ id, type }) => Array.isArray(type) && !used.includes(id)).flatMap(({ type }) => type))];
}

/**
 * An attack with the extra damage that it can have, such as Sneak Attack or Colossus Slayer. It is
 * once a turn and costs nothing, so nobody has to ask for it.
 */
function withRiders(state, option) {
  const { action } = option;
  if (action.type !== 'attack') return option;
  const riders = ridersFor(state, option.who, action.attack, (list) => !whyNot(state, { ...option, action: { ...action, riders: list } }).length, action.target);
  if (!riders.length) return option;
  const types = riders.some(({ type }) => type) ? riderTypes(state, option) : [];
  return { ...option, ...(types.length ? { choose: { ...option.choose, rider_type: types } } : {}), action: { ...action, riders } };
}

/** The option that someone means, as plainOption finds it, with the extra damage it can have. */
export const findOption = (game, said) => withRiders(game.state, plainOption(game, said));

/**
 * The option that someone means: its id, "move C6", "move next to Troll 1", "yes", "no", "end turn",
 * or words that fit only one of them, such as "shortbow at tough 1".
 */
function plainOption({ state }, said) {
  const options = legalOptions(state);
  const direct = options.find(({ id }) => id === said);
  if (direct) return direct;
  const text = plainly(said);
  if (['no', 'decline', 'dont', 'dont react', 'nothing'].includes(text)) {
    const no = options.find(({ id }) => id === 'decline');
    if (no) return no;
  }
  if (text === 'yes') {
    const yes = options.filter(({ id, action }) => id !== 'decline' && ['decide', 'react'].includes(action.type));
    if (yes.length === 1) return yes[0];
    if (yes.length) return refuse(`There is more than one way to say yes: ${listing(yes.map(({ id }) => id), 'or')}.`);
  }
  if (['end', 'end turn', 'end the turn', 'done', 'pass'].includes(text)) return options.find(({ kind }) => kind === 'end-turn') ?? refuse('The turn can\'t end before this choice is made.');
  const named = options.filter(({ label }) => label.toLowerCase() === said.trim().toLowerCase());
  if (named.length === 1) return named[0];
  const move = findMove(state, options, said);
  if (move) return move;

  const wanted = tokens(said);
  if (!wanted.length) return refuse('Say what to do.');
  const wordsOf = ({ id, label, target }) => new Set([...tokens(id.replace(/[:#@]/g, ' ')), ...tokens(label), ...(target ? tokens(memberOf(state, target)?.name ?? '') : [])]);
  const isReady = wanted.includes('ready');
  const fits = options.filter((option) => option.action.type !== 'move' && (option.kind === 'ready') === isReady).filter((option) => { const has = wordsOf(option); return wanted.every((word) => has.has(word)); });
  // "Shortbow at Tough 1" is the plain one, and not the one with something in brackets.
  const said2 = new Set(wanted);
  const plain = fits.filter(({ label }) => tokens(label.replace(/\([^)]*\)/g, ' ')).every((word) => said2.has(word)));
  const found = plain.length === 1 ? plain : plain.filter(({ label }) => !/\((?:two hands|thrown|Bonus Action)\)/.test(label));
  if (found.length === 1) return found[0];
  if (fits.length === 1) return fits[0];
  if (fits.length) return refuse(`"${said}" could be ${listing(fits.slice(0, 8).map(({ id }) => id), 'or')}${fits.length > 8 ? `, or ${fits.length - 8} others` : ''}. Say which.`);
  return refuse(`${memberOf(state, whoDecides(state)).name} can't do "${said}" now. "sim dm options" lists what there is.`);
}

/**
 * An option with what goes with it changed: `level`, `targets`, `at` (a square, a corner such as
 * "C4/D5", or a creature), `to`, `up`, `spare` and `set` (["key=value"], for the rest of its `choose`).
 */
export function changeOption({ state }, option, { level, targets, at, to, up, amount, spare, set = [] } = {}) {
  const changed = structuredClone(option);
  const { choose = {} } = changed;
  const own = changed.action.type === 'ready' ? changed.action.action : changed.action;
  const needs = (name, what) => { if (!Object.hasOwn(choose, name)) refuse(`${what} can't be chosen for "${option.label}".${Object.keys(choose).length ? ` It lets you choose ${listing(Object.keys(choose))}.` : ''}`); };
  const people = (list) => list.flatMap((text) => text.split(',')).map((text) => findCreature(state, text.trim()).id);
  // The only slot there is may be named too.
  if (level !== undefined && !(choose.slot_level === undefined && own.slot_level === Number(level))) {
    needs('slot_level', 'A spell slot');
    if (!choose.slot_level.includes(Number(level))) refuse(`There is no level ${level} slot for that. There are ${listing(choose.slot_level.map(String), 'and')}.`);
    own.slot_level = Number(level);
  }
  if (targets) {
    needs('targets', 'More targets');
    own.targets = people(targets);
    changed.target = own.targets[0];
  }
  if (at !== undefined) {
    needs('area', 'A place');
    own.area = { ...own.area, ...placeFor(state, choose.area, at) };
  }
  if (spare) own.unaffected = [...new Set([...(own.unaffected ?? []), ...people(spare)])];
  if (to !== undefined) {
    needs('to', 'Where it goes');
    own.to = { ...parseSquare(to.toUpperCase()), ...(up === undefined ? {} : { altitude: Number(up) }) };
  } else if (up !== undefined) {
    needs('to', 'How high');
    own.to = { ...(own.to ?? memberOf(state, option.target ?? option.who).position), altitude: Number(up) };
  }
  if (amount !== undefined) {
    needs('amount', 'An amount');
    own.amount = Number(amount);
  }
  for (const text of set) {
    const [, name, value] = /^([a-z_]+)=(.+)$/s.exec(text) ?? refuse(`Write "${text}" as name=value.`);
    needs(name, `"${name}"`);
    if (name === 'rider_type') {
      const type = chosenOf(choose[name], name, value);
      const { riders: lines } = viewOf(state, option.who).attacks.find((line) => line.name === own.attack);
      own.riders = own.riders.map((x) => (lines.some(({ id, type: types }) => id === x.rider && Array.isArray(types) && types.includes(type)) ? { ...x, type } : x));
      continue;
    }
    own[name] = chosenOf(choose[name], name, value);
  }
  if (own.metamagic || own.sculpt || own.cunning) changed.label = option.label;
  const reasons = whyNot(state, changed);
  if (reasons.length) refuse(reasons.join(' '));
  return changed;
}

/** One of what `choose` lists, by its name. JSON goes in as it is written. */
function chosenOf(list, name, value) {
  if (/^[[{]/.test(value)) return JSON.parse(value);
  const read = value === 'true' ? true : value === 'false' ? false : /^-?\d+$/.test(value) ? Number(value) : value;
  if (!Array.isArray(list)) return read;
  if (name === 'cunning') return value.split(',');
  const found = list.find((x) => x === read || [x?.option, x?.id, x?.on].includes(value));
  if (found === undefined) return refuse(`"${name}" can be ${listing(list.map((x) => (typeof x === 'object' ? x.option ?? x.id ?? JSON.stringify(x) : String(x))), 'or')}, not "${value}".`);
  return name === 'metamagic' || name === 'metamagic_more' ? { option: found.option } : found;
}

function placeFor(state, area, said) {
  const corner = /^([A-Za-z]{1,2}\d{1,3})\/([A-Za-z]{1,2}\d{1,3})$/.exec(said);
  const isSquare = /^[A-Za-z]{1,2}\d{1,3}$/.test(said);
  const at = (text) => parseSquare(text.toUpperCase());
  const square = isSquare ? at(said) : corner ? at(corner[2]) : findCreature(state, said).position;
  if (!square) return refuse(`${said} isn't on the map now.`);
  if (['cone', 'line'].includes(area.shape)) return { toward: square };
  if (area.shape === 'emanation') return refuse('This area is around the caster, so it has no place of its own.');
  if (area.shape === 'cube') return { point: square };
  return { point: corner ? square : { x: square.x + 0.5, y: square.y + 0.5 } };
}

/** Who is in the area of an option, by id: everyone but those it leaves out. */
export function caughtBy({ state }, { who, choose, action }) {
  const { area } = choose ?? {};
  if (!area || action.type === 'ready' || !['cast', 'feature', 'use_item', 'save_action', 'wield'].includes(action.type)) return [];
  if (!action.area?.point && !action.area?.toward && area.shape !== 'emanation') return [];
  const grid = around(state).map;
  const me = memberOf(state, who);
  const squares = placeArea(grid, area, spaceOf(state, me), action.area).squares;
  const left = new Set([...(action.unaffected ?? []), ...(area.shape === 'emanation' ? [who] : [])]);
  return state.encounter.combatants.filter((c) => c.position && !left.has(c.id) && !isDead(state, c) && squares.holds(spaceOf(state, c))).map(({ id }) => id);
}

/** What someone should know before this is done: Opportunity Attacks, areas, and friends that it catches. */
export function dangersOf(game, option) {
  const { state } = game;
  const hidden = hiddenOf(state);
  const names = (ids) => listing(ids.map((id) => `${memberOf(state, id)?.name ?? id}${hidden.includes(id) ? ' (whom the party can\'t see)' : ''}`));
  const out = [];
  const { side } = memberOf(state, option.who);
  if (option.provokes?.length) out.push(`That way lets ${names(option.provokes)} make an Opportunity Attack.`);
  if (option.crosses?.length) out.push(`That way goes through ${listing(option.crosses.map((id) => state.encounter.zones.find((zone) => zone.id === id)?.label ?? id))}.`);
  if (option.choose?.area && option.does?.roll !== 'none') {
    const friends = caughtBy(game, option).filter((id) => memberOf(state, id).side === side);
    if (friends.length) out.push(`The area also takes in ${names(friends)}.`);
  }
  return out;
}

// --- moving on -----------------------------------------------------------------------------------

/**
 * Does something for a player, and plays on until the next choice of a player.
 * @param {object} game changed in place
 * @param {object} option from findOption or changeOption
 * @param {{ always?: boolean }} [how] whether an answer holds from now on
 */
export function take(game, option, { always = false } = {}) {
  const { record, state } = game;
  const who = whoDecides(state);
  if (!isPlayed(game, who)) refuse('It is the computer\'s turn.');
  if (always) {
    const kind = question(state)?.moment.kind ?? state.encounter.pending?.kind ?? refuse('Only the answer to a question can hold from now on.');
    record.always[who] = { ...record.always[who], [kind]: option.id };
  }
  const before = { state, events: record.events.length, steps: record.steps.length, told: record.told };
  const seen = hiddenOf(state);
  step(game, { ...option, thinking: { chosen: option.label, score: 0, why: 'the player chose it', next: [] } });
  const ownSteps = record.steps.length;
  goOn(game);
  // It can be taken back when it showed nothing: no die was rolled, nobody else did anything, and nobody came into view.
  const isQuiet = record.steps.length === ownSteps && !game.state.over && samePlaces(state.rng, game.state.rng) && samePlaces(seen, hiddenOf(game.state))
    && !record.events.slice(before.events).some(({ type }) => ['turn', 'choice', 'zone-added', 'door'].includes(type));
  record.back = isQuiet ? [...record.back, before].slice(-BACK) : [];
}

/** Undoes the last move of a player, when it showed nothing. */
export function takeBack(game) {
  const { record } = game;
  const last = record.back.pop();
  if (!last) refuse('The last move can\'t be taken back: dice were rolled, someone else has acted, or it showed something new.');
  record.events.length = last.events;
  record.steps.length = last.steps;
  record.told = Math.min(last.told, last.steps);
  game.state = follow(structuredClone(last.state), game.state);
}

/** Stops asking about something that was answered "from now on". */
export function askAgain({ record }) {
  record.always = {};
}

/** Changes who plays someone: the players or the computer. */
export function handOver({ record, state }, id, toPlayers) {
  const c = memberOf(state, id);
  if (c.side !== PARTY) refuse(`${c.name} is an enemy, so the computer plays it.`);
  record.players = [...record.players.filter((x) => x !== id), ...(toPlayers ? [id] : [])];
}

/** Something the dungeon master decides outside the rules. */
export function rule(game, actions, why) {
  const hidden = hiddenOf(game.state);
  keep(game, intervene(game.state, actions, why), hidden);
  game.record.back = [];
  goOn(game);
}

/** Lets the players' characters fight on by themselves, to the end or for a number of rounds. */
export function playOut(game, rounds = Infinity) {
  const last = game.state.encounter.round + rounds;
  game.record.back = [];
  for (let count = 0; !game.state.over && game.state.encounter.round < last; count++) {
    if (count === TOO_MANY) refuse('This fight doesn\'t come to an end by itself.');
    step(game, decide(game.state, game.content.profiles, 'full'));
  }
  goOn(game);
}

/** Ends a fight that isn't over, because the story says so. */
export function stop(game, why) {
  const { record, state } = game;
  if (state.over) return;
  const over = { winner: null, reason: 'stopped', rounds: state.encounter.round };
  const { round, turn } = record.events.at(-1);
  const hidden = hiddenOf(state);
  const stopped = follow({ ...state, encounter: { ...state.encounter }, over }, state);
  const told = [{ type: 'ruling', why }, ...closeBooks(stopped), { type: 'end', ...over }].map((event, i) => ({ n: state.events + 1 + i, round, turn, ...event }));
  stopped.events += told.length;
  keep(game, { state: stopped, events: told }, hidden);
  record.back = [];
}

// --- how it stands -------------------------------------------------------------------------------

/** The steps that haven't been told yet, for players.js. */
export function untold({ record }) {
  return record.steps.slice(record.told).map(({ from, to, ...seen }) => ({ ...seen, events: record.events.slice(from, to) }));
}
export function markTold({ record }) {
  record.told = record.steps.length;
}

/** Everyone in the fight, with what only the dungeon master may know. */
export function standings({ state }) {
  const hidden = new Set(hiddenOf(state));
  const { order } = state.encounter;
  const place = ({ id, summon }) => { const at = order.indexOf(id); return at < 0 ? order.indexOf(summon?.by) + 0.5 : at; };
  return state.encounter.combatants.toSorted((a, b) => place(a) - place(b)).map((c) => {
    const { hp, max, ac } = introduce(state, c);
    const view = viewOf(state, c.id);
    return {
      id: c.id, name: c.name, side: c.side, at: c.position ? squareName(c.position) : null, ...(c.altitude ? { altitude: c.altitude } : {}),
      size: spaceForSize(view.size ?? 'medium'), hp, max, temp: view.temp_hp, ac, conditions: [...view.conditions],
      concentrating: c.character === null ? c.concentration ?? null : state.characters[c.character].state.concentration,
      down: isDown(state, c), dead: isDead(state, c), ...(c.captured ? { captured: true } : {}), unseen: hidden.has(c.id), isTurn: order[state.encounter.turn] === c.id,
    };
  });
}

/** What drawFight and textFight take (dm-map.js), without the enemies that can't be seen. */
export function standingForPlayers(game) {
  const { map: { doors, clouds } } = game.state;
  return {
    map: game.record.map,
    doors,
    clouds,
    creatures: standings(game).filter(({ at, unseen, dead, side }) => at && !unseen && (!dead || side === PARTY))
      .map(({ id, name, at, size, side, down, dead, isTurn }) => ({ id, name, at, size, isOurs: side === PARTY, isDown: down || dead, isTurn })),
  };
}

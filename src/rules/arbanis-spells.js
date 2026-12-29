// What the options need to know of Allen's own spells of 29 December 2026: Compound Interest, Pins and
// Needles, Witch's Vigil, Catchy Tune, Stillsong and Roots Reclaiming. Their rules are in the engine's
// arbanis-spells.ts. Here is what each does in numbers, for the tactics, which doors and walls Roots
// Reclaiming can take apart, and the later pins of Pins and Needles.

import { doorName, doorState, isBetween } from '../core/doors.js';
import { distance, squareName, standBlocked } from '../core/grid.js';
import * as engine from '../../engine/dist/index.js';
import { around, context, isDead, memberOf } from './fight.js';
import { wallWays } from './higher-options.js';
import { spaceOf } from './movement.js';

const nothing = { dice: 0, flat: 0, types: [] };
const ROOTS = 'roots-reclaiming';
/** What a pin does until the caster's next turn, as in the engine. */
const PINS = {
  hand: { rolls: ['attack'], mode: 'disadvantage', once: true },
  foot: { speed: -15 },
  head: { concentration_saves: 'disadvantage' },
};
const pinned = (where) => ({ rolls: [], ...PINS[where], on: 'failed_save', until: 'start_of_your_next_turn' });

/** What these spells do that the numbers of their mechanics don't say. */
export function arbanisPart(m, { above, dc, choice }) {
  switch (m.unique) {
    // 2d6, 4d6 and 8d6, with a save against each. The first one it makes ends the spell.
    case 'compound_interest': return { ability: 'wis', dc, festers: [2, 4, 8].map((dice) => 3.5 * (dice + above)) };
    // A successful save still costs half as many dice, and a die more for each level. After a failed
    // one, `pins` is what each later turn does, without another save. It takes the place of `keeps`,
    // which counts the later turns whether the save fails or not.
    case 'pins_and_needles': return { damage: { dice: 4.5 * (2 + above), flat: 0, types: ['necrotic'] }, half: true, keeps: undefined, pins: 4.5 * (2 + above), modifiers: [pinned(choice ?? 'hand')] };
    // The Hit Point now, and the d4 and d6 that nearly always come.
    case 'witchs_vigil': return { heal: 7 + 4 * above };
    case 'catchy_tune': return { jumps: true, modifiers: [{ on: 'failed_save', rolls: [], no_reactions: true, until: 'end_of_its_next_turn' }] };
    default: return {};
  }
}

/** What such a spell of this caster's will still do if it goes on: on whom, and as an option says it. */
export function stillToCome(state, by, label) {
  const { catalog: { spells } } = around(state);
  return state.encounter.marks.filter((mark) => mark.by === by && mark.label === label).flatMap(({ kind, on, dc, stage = 0, kept }) => {
    const spell = Object.values(spells).find(({ name }) => name === label);
    const above = Math.max(0, (kept?.slot_level ?? 0) - (spell?.level ?? 0));
    const does = { roll: 'none', damage: nothing, range: 1000 };
    if (kind === 'debt') return [{ on, goesOn: { ...does, damage: { ...nothing, types: ['necrotic'] }, ability: 'wis', dc, festers: arbanisPart(spell.mechanics, { above, dc }).festers.slice(stage - 1) } }];
    if (kind === 'vigil') return [{ on, goesOn: { ...does, heal: [2.5, 3.5, 4.5, 5.5, 6.5].slice(stage, stage + 2).reduce((sum, die) => sum + die + 2 * above, 0) } }];
    // A pin on each of the next two turns or so.
    if (kind === 'kept' && spell?.mechanics?.unique === 'pins_and_needles') return [{ on: kept.target, goesOn: { ...does, damage: { dice: 9 * (2 + above), flat: 0, types: ['necrotic'] } } }];
    return [];
  });
}

// --- Roots Reclaiming ---------------------------------------------------------------------------------

/** The level of the slot that a door needs: up to 10 feet it is Large, and up to 15 Huge. */
const slotFor = ({ from, to }) => {
  const feet = 5 * Math.hypot(to[0] - from[0], to[1] - from[1]);
  return feet <= 10 ? 3 : feet <= 15 ? 4 : 5;
};
/** From this level on it takes a Cube out of a building. */
const WALL = 5;
/** The levels it can still cast at, from this one on. */
function slotsLeft(state, me, slot) {
  if (me.character === null) return [slot];
  const { build, state: now } = state.characters[me.character];
  const { spell_slots: slots, pact_magic: pact } = engine.computePlaySheet(build, now, around(state).catalog).play;
  const more = slots.filter(({ level, total, spent }) => level > slot && total > spent).map(({ level }) => level);
  return [slot, ...more, ...(pact && pact.slot_level > slot && pact.slots > pact.spent ? [pact.slot_level] : [])].sort((a, b) => a - b);
}
/** The pairs of squares on either side of a door that stands along the lines of the grid. */
function sidesOf({ from: [ax, ay], to: [bx, by] }) {
  const pairs = [];
  if (ax === bx) for (let y = Math.floor(Math.min(ay, by)); y < Math.max(ay, by); y++) pairs.push([{ x: ax - 1, y }, { x: ax, y }]);
  else if (ay === by) for (let x = Math.floor(Math.min(ax, bx)); x < Math.max(ax, bx); x++) pairs.push([{ x, y: ay - 1 }, { x, y: ay }]);
  return pairs;
}
const mapOf = (state) => around(state).content.maps.get(state.map.id);

/** The doors in the way that it can take apart with this slot, as the engine wants them. */
function doorsFor(state, me, spell, slot) {
  const { map } = around(state);
  const free = ({ x, y }) => x >= 0 && y >= 0 && x < map.width && y < map.height && !standBlocked(map, { x, y }, 1);
  const feet = Number.parseInt(spell.range, 10);
  const mine = spaceOf(state, me.id);
  const reaches = (at) => distance(map, mine, { position: at, size: 1, altitude: 0 }) <= feet
    && engine.seesPlace(state.encounter, context(state), me, { ...me, position: at, altitude: 0 });
  return (mapOf(state).doors ?? []).flatMap((door, number) => {
    if (doorState(door, state.map.doors[number]) === 'open' || slotFor(door) > slot) return [];
    const pairs = sidesOf(door).filter((pair) => pair.every(free));
    const ways = pairs.flatMap(([one, two]) => [{ from: one, to: two }, { from: two, to: one }]);
    const passage = ways.find(({ from }) => reaches(from));
    return passage ? [{ least: slotFor(door), passage, door: pairs.flat(), name: doorName(door, mapOf(state).size) }] : [];
  });
}

/** Why Roots Reclaiming can't take this door apart, or null. The engine doesn't know the map's doors. */
export function rootsRefusal(state, me, { spell: id, slot_level: slot, door }) {
  if (!door) return null;
  const spell = around(state).catalog.spells[id];
  if (id !== ROOTS) return `${spell?.name ?? id} doesn't take a door apart.`;
  const same = (squares) => JSON.stringify(squares.map(squareName).sort());
  return doorsFor(state, me, spell, slot ?? spell.level).some((x) => same(x.door) === same(door)) ? null : `There is no shut door there that ${spell.name} can take apart with this slot.`;
}

/** The doors as they are now: those that Roots Reclaiming took apart are open for good. */
export function doorsLeft(state, doors) {
  const { doors: all = [] } = mapOf(state);
  let now = doors;
  for (const { spell, passage, squares } of state.encounter.zones) {
    if (spell !== ROOTS || passage || !squares) continue;
    for (const number of brokenBy(all, squares)) if (now[number] !== 'open') now = { ...now, [number]: 'open' };
  }
  return now;
}
const brokenBy = (doors, squares) => doors.flatMap((door, number) =>
  (sidesOf(door).some((pair) => pair.every(({ x, y }) => squares.some((at) => at.x === x && at.y === y)) && isBetween(door, ...pair)) ? [number] : []));

/** What the log says of a door that fell to pieces under this zone, as events. */
export function doorsBroken(state, { spell, by, passage, squares }) {
  if (spell !== ROOTS || passage || !squares) return [];
  const { doors = [], size } = mapOf(state);
  return brokenBy(doors, squares).map((number) => ({ type: 'door', who: by, door: number, state: 'open', broken: true, where: doorName(doors[number], size) }));
}

/**
 * Roots Reclaiming: each shut door, from a level 5 slot on a piece of a wall, and an object that
 * someone is on, in or under, which only whoever plays knows of. The computer's tactics leave it alone.
 */
function reclaims(state, me, { spell, slot, targets }, offer) {
  const does = { roll: 'none', damage: nothing, range: 0, level: slot };
  // The lowest slot that is enough, when that isn't the one this option began with.
  const levels = slotsLeft(state, me, slot);
  const higher = (level) => (level === slot ? {} : { slot_level: level });
  for (const { passage, door, name, least } of doorsFor(state, me, spell, levels.at(-1))) {
    const level = levels.find((n) => n >= least);
    offer(undefined, { targets: [], passage, door, ...higher(level) }, { way: `the door ${name}${level === slot ? '' : `, level ${level}`}`, does: { ...does, level } });
  }
  const level = levels.find((n) => n >= WALL);
  if (level) {
    const ways = wallWays(state, me, spell, 5 * (level - 3));
    ways.slice(0, 3).some((passage) => offer(undefined, { targets: [], passage, ...higher(level) }, { way: `the wall from ${squareName(passage.from)} to ${squareName(passage.to)}${level === slot ? '' : `, level ${level}`}`, choose: { passage: ways }, does: { ...does, level } }));
  }
  const ids = (targets?.ids ?? []).filter((id) => id !== me.id && !isDead(state, memberOf(state, id)));
  for (const id of ids) offer(id, { targets: [id] }, { way: 'an object it is on, in or under', choose: { targets: ids }, does: { ...does, range: 60 } });
}

/** The options of a spell that this file knows, like offerSpell. Returns false for any other spell. */
export function offerArbanis(state, me, about, offer) {
  if (about.spell.id !== ROOTS) return false;
  reclaims(state, me, about, offer);
  return true;
}

// --- Pins and Needles ---------------------------------------------------------------------------------

/** One more pin in the doll, from wherever the two of them are: neither sight nor a clear path is needed. */
export function addPins(state, me, { spell, kept, does }, add) {
  const x = memberOf(state, kept.target);
  if (!x || isDead(state, x)) return;
  for (const word of spell.mechanics.choices) {
    add({
      id: `spell:again:${spell.id}:${word}:${x.id}`, kind: 'spell', cost: 'bonus_action', label: `Another pin in the ${word} of the doll of ${x.name}`, target: x.id,
      does: { ...does, roll: 'none', half: false, conditions: undefined, pins: undefined, range: 500, sight: false, modifiers: [{ ...pinned(word), on: 'hit' }] },
      action: { type: 'again', id: me.id, spell: spell.id, target: x.id, word },
    });
  }
}

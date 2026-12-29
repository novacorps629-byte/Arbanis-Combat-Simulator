// The options of the spells that need more than a target: somewhere to appear (Misty Step), a wall
// to place, a spell to end (Dispel Magic), and what a spell goes on doing on later turns (Levitate,
// Telekinesis). And attacks on a wall that can be broken. Page numbers are from the SRD 5.2.1.

import * as engine from '../../engine/dist/index.js';
import { parseDice } from '../core/dice.js';
import { distance, key, spaceSquares, squareName, standBlocked } from '../core/grid.js';
import { itemCasting } from './effects.js';
import { around, castingFor, context, isDead, memberOf, viewOf } from './fight.js';
import { itemPowers } from './item-options.js';
import { feetBetween, spaceOf } from './movement.js';
import { placesNear } from './nature.js';
import { isHiddenFrom } from './senses.js';
import { offerForms } from './shapes.js';
import { offerHighest } from './highest-options.js';
import { offerArcane } from './arcane-options.js';

const FEET_UP = 30;
export const averageOf = (dice) => {
  const { groups, modifier } = parseDice(dice);
  return groups.reduce((sum, { sign, count, sides }) => sum + (sign * count * (sides + 1)) / 2, modifier);
};
const nothing = { dice: 0, flat: 0, types: [] };

/** The squares it can teleport to: free, on the ground, near enough and in sight. `size`: for another creature. */
export function squaresToAppear(state, me, feet, unseen = false, viewer = me, size = spaceOf(state, me.id).size) {
  const { map } = around(state);
  const { position } = spaceOf(state, me.id);
  // Each creature is as tall as its space is wide, so a big one that flies low is in the way too.
  const inTheWay = (x) => x.altitude < 5 * size && x.altitude + 5 * spaceOf(state, x.id).size > 0;
  const taken = new Set(state.encounter.combatants
    .filter((x) => x.id !== me.id && x.position && inTheWay(x) && !isDead(state, x) && !(unseen && isHiddenFrom(state, me.id, x.id)))
    .flatMap((x) => spaceSquares(spaceOf(state, x.id)).map(({ x: a, y: b }) => key(a, b))));
  const found = [];
  const reach = feet / 5;
  // Blinded, only within its Blindsight.
  const sees = viewOf(state, viewer.id).conditions.includes('blinded') ? engine.seesPlace : engine.seesSpace;
  for (let x = Math.max(0, position.x - reach); x <= Math.min(map.width - 1, position.x + reach); x++) {
    for (let y = Math.max(0, position.y - reach); y <= Math.min(map.height - 1, position.y + reach); y++) {
      const at = { position: { x, y }, size };
      if ((x === position.x && y === position.y) || standBlocked(map, { x, y }, size)) continue;
      if (spaceSquares(at).some((square) => taken.has(key(square.x, square.y)))) continue;
      if (distance(map, spaceOf(state, me.id), { ...at, altitude: 0 }) > feet) continue;
      if (unseen || sees(state.encounter, context(state), viewer, { ...me, position: { x, y }, altitude: 0 })) found.push({ x, y });
    }
  }
  return found;
}

/** Where Steel Wind Strike can take its caster: the free places beside any of these, for the player to pick. */
export function landingsBeside(state, me, ids, feet, range) {
  const { map } = around(state);
  const { size } = spaceOf(state, me.id);
  const squares = squaresToAppear(state, me, range + feet).filter((position) =>
    ids.some((id) => distance(map, { position, size, altitude: 0 }, spaceOf(state, id)) <= feet));
  return { feet: range + feet, squares: squares.map(squareName) };
}

const enemiesOf = (state, me) => state.encounter.combatants.filter((x) => x.side !== me.side && x.position && x.hidden === null && !isDead(state, x));
const nearestFirst = (state, me, list) => {
  const from = spaceOf(state, me.id);
  const feet = (x) => distance(around(state).map, from, spaceOf(state, x.id));
  return [...list].sort((a, b) => feet(a) - feet(b));
};

/** What spells there are on a creature that Dispel Magic could end (not Weird Words, which are ki), with the side that cast each. */
export function spellsOn(state, id) {
  const { marks, effects } = state.encounter;
  const { character } = memberOf(state, id);
  const holds = (by, label) => effects.filter((x) => x.target === id && x.source === by && x.label === label).map(({ condition }) => condition);
  const sideOf = (by) => state.encounter.combatants.find((x) => x.id === by)?.side ?? null;
  const found = new Map();
  for (const { label, level, by, ki } of [
    ...effects.filter((x) => x.target === id).map(({ source, ...x }) => ({ ...x, by: source })),
    ...marks.filter(({ on }) => on === id),
  ]) if (level !== undefined && !ki) found.set(`${by} ${label}`, { label, level, side: sideOf(by), conditions: holds(by, label) });
  if (character !== null) {
    for (const { spell, slot_level: level } of state.characters[character].state.lasting ?? []) {
      found.set(spell, { label: around(state).catalog.spells[spell]?.name ?? spell, level, side: memberOf(state, id).side });
    }
  }
  return [...found.values()];
}

/** Dispel Magic: whoever has a spell on them, and every area or wall that a spell keeps up. */
function dispels(state, { targets, range, level }, offer) {
  const doing = (more) => ({ roll: 'none', damage: nothing, range, level, ...more });
  for (const id of targets.ids) {
    const spells = spellsOn(state, id);
    if (spells.length && (memberOf(state, id).side === viewSide(state) || memberOf(state, id).hidden === null)) {
      offer(id, { targets: [id] }, { does: doing({ dispels: spells }) });
    }
  }
  // Whoever is in a magic item, which a dispelling forces out and hurts (Nestle; P38).
  for (const { source, target, label } of state.encounter.effects.filter(({ condition }) => condition === 'nestled')) {
    const mite = memberOf(state, source);
    // Nor is an item within range while its holder is on another plane.
    if (!memberOf(state, target).position || !memberOf(state, viewer(state)).position) continue;
    if (feetBetween(state, spaceOf(state, viewer(state)), spaceOf(state, target)) > range) continue;
    offer(undefined, { targets: [], zone: source }, { way: `${mite.name} in ${memberOf(state, target).name}'s item`, does: doing({ range: 500, dispels: [{ label, level: 1, side: mite.side }] }) });
  }
  for (const zone of state.encounter.zones.filter((z) => z.level !== undefined)) {
    const side = state.encounter.combatants.find(({ id }) => id === zone.by)?.side ?? null;
    offer(undefined, { targets: [], zone: zone.id }, {
      way: zone.label, does: doing({ range: 500, dispels: [{ label: zone.label, level: zone.level, side, area: true }] }),
    });
  }
}
const viewer = (state) => engine.currentCombatant(state.encounter)?.id;
const viewSide = (state) => engine.currentCombatant(state.encounter)?.side;

/** What a Wish can duplicate: "any other spell of level 8 or lower" that does something in a fight. */
const wishesOf = ({ spells }) => Object.values(spells).filter(({ level, mechanics: m, item_power: item, item_version: version }) => level > 0 && level < 9 && m && !m.no_combat_effect && !m.before_fight && !m.counters && !item && !version).map(({ id }) => id);

/** Whom a wall's damage would catch, or null when one of its own side would be among them. */
function burnt(state, me, wall, spell, slot, casting) {
  const { mechanics, level } = spell;
  // Only fire burns on the inside. The other walls hurt whoever is in the wall itself (highest-options.js).
  if (!mechanics.damage.length || !mechanics.wall.side) return undefined;
  const { save_dc: dc } = casting ?? castingFor(state, me.id, spell);
  const away = mechanics.wall.round / 5;
  const near = (x) => spaceSquares(spaceOf(state, x.id)).some((at) =>
    Math.hypot(at.x + 0.5 - wall.center.x, at.y + 0.5 - wall.center.y) <= away + 1);
  const caught = state.encounter.combatants.filter((x) => x.position && !isDead(state, x) && near(x));
  if (caught.some(({ side }) => side === me.side)) return null;
  const dice = mechanics.damage.reduce((sum, part) => sum + averageOf(part.dice), 0)
    + (slot - level) * (mechanics.upcast?.damage ?? []).reduce((sum, part) => sum + averageOf(part.dice), 0);
  const does = { roll: 'save', ability: mechanics.save.ability, dc, half: true, level: slot, concentration: true, damage: { dice, flat: 0, types: mechanics.damage.map(({ type }) => type) } };
  return { ...does, parts: caught.map(({ id }) => ({ target: id, does })) };
}

/**
 * A wall: closed around each enemy, as far as it can close, and straight, across the way to the
 * nearest. The option can be changed to put it anywhere else.
 */
function walls(state, me, spell, slot, offer, casting) {
  const { round, side, between, length } = spell.mechanics.wall;
  const { width, height } = around(state).map;
  const choose = { wall: { length, ...(round ? { round } : {}), between: Boolean(between), sides: Boolean(side) } };
  const enemies = nearestFirst(state, me, enemiesOf(state, me));
  if (round) {
    for (const x of enemies) {
      const wall = { center: { ...x.position }, radius: round, side: 'in' };
      const does = burnt(state, me, wall, spell, slot, casting);
      offer(undefined, { targets: [], wall }, { way: `around ${x.name}`, choose, ...(does ? { does } : {}) });
    }
  }
  const { position: from } = me;
  for (const { position: to } of enemies.slice(0, 1)) {
    // Across the way there, halfway along it, and as long as the map allows.
    const upright = Math.abs(to.x - from.x) >= Math.abs(to.y - from.y);
    const at = { x: Math.round((from.x + to.x) / 2), y: Math.round((from.y + to.y) / 2) };
    const most = (upright ? height : width) - (between ? 0 : 1);
    const middle = upright ? at.y : at.x;
    const point = (along) => (upright ? { x: at.x, y: along } : { x: along, y: at.y });
    [length / 5, 8, 4, 2].some((squares) => {
      const start = Math.max(0, middle - Math.floor(squares / 2));
      const end = Math.min(most, start + squares - (between ? 0 : 1));
      const ways = side ? ['left', 'right'].map((x) => ({ side: x })) : [{}];
      return end > start && ways.map((way) => offer(undefined, { targets: [], wall: { from: point(start), to: point(end), ...way } }, {
        way: `straight${way.side ? `, burning to the ${way.side}` : ''}`, choose,
      })).some(Boolean);
    });
  }
}

/**
 * The options of a spell that this file knows. `offer` adds one, with its target, what changes in
 * its action, and more about it. Returns false for any other spell.
 */
export function offerSpell(state, me, { action, targets }, offer) {
  const spell = around(state).catalog.spells[action.spell];
  const m = spell?.mechanics;
  if (!m) return false;
  const range = Number.parseInt(spell.range, 10) || 5;
  // Cast from an item, at the item's level and with its save DC.
  const power = action.power && itemPowers(state, me.id).find((x) => x.instance.id === action.item && x.power.id === action.power).power;
  const slot = action.wish ? spell.level : action.slot_level ?? Math.max(spell.level, power?.level ?? 0);
  // What Wish duplicates costs its own slot, whatever level the spell has (page 175).
  if (action.wish) {
    const plain = offer;
    offer = (target, change, more = {}) => plain(target, change, { ...more, ...(more.does ? { does: { ...more.does, level: 9, above: 0 } } : {}), choose: { ...more.choose, spell: around(state).wishes ??= wishesOf(around(state).catalog) } });
  }
  if (offerHighest(state, me, { spell, slot, targets }, offer)) return true;
  if (m.teleports) {
    const squares = squaresToAppear(state, me, m.teleports, Boolean(m.brings));
    const enemies = enemiesOf(state, me);
    const away = ({ x, y }) => Math.min(...enemies.map(({ position: p }) => Math.max(Math.abs(p.x - x), Math.abs(p.y - y))));
    squares.sort((a, b) => away(b) - away(a));
    // Shown to the place furthest from every enemy.
    const choose = { to: { feet: m.teleports, squares: squares.map(squareName) } };
    squares.slice(0, 5).some((to) => offer(undefined, { targets: [me.id], to }, { choose }));
    // Dimension Door takes a willing creature within 5 feet along (page 123).
    const near = m.brings ? state.encounter.combatants.filter((x) => x.id !== me.id && x.side === me.side && x.position && !isDead(state, x) && distance(around(state).map, spaceOf(state, me.id), spaceOf(state, x.id)) <= m.brings) : [];
    // It comes out beside its caster, so there has to be room for it (page 124).
    const room = (to, x) => placesNear(state, { ...spaceOf(state, me.id), position: to, altitude: 0 }, spaceOf(state, x.id).size, 5).length > 0;
    for (const x of near) squares.filter((to) => room(to, x)).slice(0, 5).some((to) => offer(x.id, { targets: [me.id, x.id], to }, { way: `with ${x.name}`, choose }));
  } else if (m.dispels) dispels(state, { targets, range, level: slot }, offer);
  else if (m.wall) walls(state, me, spell, slot, offer, power && itemCasting(state, me.id, power));
  else if (m.levitates) {
    for (const id of (targets?.ids ?? [me.id]).filter((x) => memberOf(state, x).side === me.side || memberOf(state, x).hidden === null)) {
      offer(id, { targets: [id] }, { choose: { to: { up: m.levitates } } });
    }
  } else if (m.carries) {
    for (const id of targets.ids.filter((x) => memberOf(state, x).side !== me.side && memberOf(state, x).hidden === null)) {
      const { position, altitude } = memberOf(state, id);
      const choose = { to: { feet: m.carries } };
      offer(id, { targets: [id], to: { ...position, altitude: altitude + FEET_UP } }, { way: 'up', choose }) || offer(id, { targets: [id] }, { choose });
    }
  } else if (m.shapes) offerForms(state, me, { spell, targets, range, slot }, offer);
  else if (m.revives) {
    for (const id of targets.ids.filter((x) => memberOf(state, x).side === me.side)) {
      offer(id, { targets: [id] }, { does: { roll: 'none', damage: nothing, range: 5, level: slot, revives: m.revives.hp } });
    }
  } else return offerArcane(state, me, { action, targets }, offer);
  return true;
}

/** What someone concentrating on Levitate or Telekinesis can do with it on a later turn. */
export function addLifts(state, me, { add, canPay }) {
  const { encounter, characters } = state;
  const { spells } = around(state).catalog;
  const held = me.monster === null ? characters[me.character].state.concentration : me.concentration;
  const spell = held && Object.values(spells).find(({ name }) => name === held);
  const m = spell?.mechanics;
  if (!m?.levitates && !m?.carries) return;
  const action = (x, to) => ({ type: 'lift', id: me.id, spell: spell.id, target: x.id, ...(to ? { to } : {}) });
  if (m.levitates) {
    // Its own height changes "as part of your move" (page 144), by what it has left of its Speed.
    const { budgets, spent } = engine.moverOf(encounter, context(state), me);
    const mine = Math.min(m.levitates, Math.floor((budgets.walk - spent) / 5) * 5);
    for (const x of encounter.combatants) {
      if (!encounter.marks.some((mark) => mark.on === x.id && mark.by === me.id && mark.label === held)) continue;
      const own = x.id === me.id;
      if (!own && !canPay.action) continue;
      const feet = own ? mine : m.levitates;
      if (feet <= 0) continue;
      for (const [word, altitude] of [['up', x.altitude + feet], ['down', Math.max(0, x.altitude - feet)]]) {
        if (altitude === x.altitude) continue;
        const where = altitude ? `to ${altitude} feet up` : 'to the ground';
        add({
          id: `spell:lift:${spell.id}:${word}:${x.id}`, kind: 'spell', cost: own ? 'movement' : 'action', label: `${held}: ${x.name} ${where}`, target: x.id,
          choose: { to: { up: feet } }, action: action(x, { ...x.position, altitude }),
        });
      }
    }
    return;
  }
  if (!canPay.action) return;
  const { save_dc: dc } = itemCasting(state, me.id, {});
  for (const x of nearestFirst(state, me, enemiesOf(state, me))) {
    const does = { roll: 'save', ability: m.save.ability, dc, damage: nothing, range: Number.parseInt(spell.range, 10), conditions: [{ condition: 'restrained', until: true }] };
    const option = (to) => ({ id: `spell:lift:${spell.id}:${x.id}`, kind: 'spell', cost: 'action', label: `${held} again at ${x.name}`, target: x.id, does, choose: { to: { feet: m.carries } }, action: action(x, to) });
    add(option({ ...x.position, altitude: Math.min(FEET_UP, x.altitude + FEET_UP) })) || add(option());
  }
}

/** A planted Rod of Alertness: "a creature takes a Magic action to pull the rod from the ground" (page 241). */
export function addPlanted(state, me, { add, canPay }) {
  if (!canPay.action) return;
  for (const zone of state.encounter.zones.filter(({ planted, point }) => planted && point)) {
    const at = { position: { x: Math.floor(zone.point.x), y: Math.floor(zone.point.y) }, size: 1, altitude: 0 };
    if (feetBetween(state, spaceOf(state, me.id), at) > 5) continue;
    add({ id: `action:pull-up:${zone.id}`, kind: 'action', cost: 'action', label: `Pull the rod of the ${zone.label} from the ground`, action: { type: 'pull_up', id: me.id, zone: zone.id } });
  }
}

/** Attacks on the walls that can be broken: with each weapon, on the nearest part it reaches. */
export function addBatters(state, me, { add, canPay }) {
  if (!canPay.attack) return;
  const { position } = me;
  const far = ({ segments }) => Math.min(...segments.map(({ from, to }) => Math.hypot((from.x + to.x) / 2 - position.x - 0.5, (from.y + to.y) / 2 - position.y - 0.5)));
  for (const zone of state.encounter.zones.filter(({ breaks }) => breaks)) {
    const sections = [...zone.breaks.sections].sort((a, b) => far(a) - far(b));
    const names = new Set(viewOf(state, me.id).attacks.map(({ name }) => name));
    for (const attack of names) {
      sections.slice(0, 3).some(({ id: section, hp }) => add({
        id: `attack:batter:${zone.id}:${attack}`, kind: 'attack', cost: 'attack', label: `${attack} at the ${zone.label} (${hp} HP left there)`,
        choose: { section: sections.map(({ id }) => id) }, action: { type: 'batter', id: me.id, zone: zone.id, section, attack },
      }));
    }
  }
}

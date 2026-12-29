// The options of the Wizard's and Sorcerer's spells of levels 3 to 5 that need more than a target
// (Build Plan, P24). Page numbers are from the SRD 5.2.1.

import * as engine from '../../engine/dist/index.js';
import { parseDice } from '../core/dice.js';
import { distance, key, spaceSquares, squareName, standBlocked, stepBlocked } from '../core/grid.js';
import { offerArbanis } from './arbanis-spells.js';
import { effectOf } from './effects.js';
import { around, castingFor, context, isDead, isDown, memberOf, viewOf } from './fight.js';
import { forcePoints } from './more-options.js';
import { spaceOf } from './movement.js';
import { isHiddenFrom } from './senses.js';

const nothing = { dice: 0, flat: 0, types: [] };
const feetTo = (state, one, two) => distance(around(state).map, spaceOf(state, one), spaceOf(state, two));

/** Enemies whose place is known, nearest first. */
const enemiesOf = (state, me) => state.encounter.combatants
  .filter((x) => x.side !== me.side && x.position && !isDead(state, x) && !isHiddenFrom(state, me.id, x.id))
  .sort((a, b) => feetTo(state, me.id, a.id) - feetTo(state, me.id, b.id));

const averageOf = (dice) => {
  const { groups, modifier } = parseDice(dice);
  return groups.reduce((sum, { sign, count, sides }) => sum + (sign * count * (sides + 1)) / 2, modifier);
};
const sumOf = (parts = []) => parts.reduce((sum, { dice }) => sum + averageOf(dice), 0);
const feetOf = ({ range }) => Number.parseInt(range, 10) || 5;

/** The damage type to offer first: one that this side hasn't seen the target shrug off. */
export function typeAgainst(state, me, types, target) {
  const { shrugs = [] } = state.learnt[me.side]?.[target] ?? {};
  return types.find((type) => !shrugs.includes(type)) ?? types[0];
}

/** Whether something this wide has room at a place, as far as its caster knows. */
function hasRoom(state, me, at, size) {
  const { map } = around(state);
  if (at.x < 0 || at.y < 0 || at.x + size > map.width || at.y + size > map.height || standBlocked(map, at, size)) return false;
  const own = new Set(spaceSquares({ position: at, size }).map(({ x, y }) => key(x, y)));
  return !state.encounter.combatants.some((x) => x.position && !isDead(state, x) && (x.altitude ?? 0) < 5 * size && !isHiddenFrom(state, me.id, x.id)
    && spaceSquares(spaceOf(state, x.id)).some(({ x: a, y: b }) => own.has(key(a, b))));
}

/** Where a spirit `size` squares wide has room beside a creature, the nearest to its caster first. */
function besideIt(state, me, id, size, range) {
  const { map } = around(state);
  return forcePoints(state, id, me.position, size)
    .filter((at) => hasRoom(state, me, at, size) && distance(map, spaceOf(state, me.id), { position: at, size, altitude: 0 }) <= range);
}

/** Conjure Elemental and Faithful Hound: beside each enemy, where the enemy's turn or the caster's starts with it. */
function spirits(state, me, { spell, slot }, offer) {
  const m = spell.mechanics;
  const { space = 1 } = m.zone;
  const range = feetOf(spell);
  const { map } = around(state);
  const one = sumOf(m.damage) + (slot - spell.level) * sumOf(m.upcast?.damage);
  // The hound bites on each of its caster's turns, and needs no Concentration.
  const does = {
    roll: 'save', ability: m.save.ability, dc: castingFor(state, me.id, spell).save_dc, half: false, range, level: slot, concentration: spell.concentration,
    damage: { dice: m.zone.bites ? 2 * one : one, flat: 0, types: m.damage.map(({ type }) => type) },
    ...(m.conditions?.length ? { conditions: [{ condition: 'restrained', repeat_save: true }] } : {}), ...(slot > spell.level ? { above: slot - spell.level } : {}),
  };
  const already = m.zone.bites && state.encounter.zones.some(({ by, spell: id }) => by === me.id && id === spell.id);
  if (already) return;
  for (const x of enemiesOf(state, me).filter((y) => !isDown(state, y))) {
    const type = m.damage_types?.length ? typeAgainst(state, me, m.damage_types, x.id) : undefined;
    // Beside as many of them as it can be.
    const near = (at) => enemiesOf(state, me).filter((y) => distance(map, { position: at, size: space, altitude: 0 }, spaceOf(state, y.id)) <= 5).length;
    const spots = besideIt(state, me, x.id, space, range).sort((a, b) => near(b) - near(a));
    spots.slice(0, 4).some((point) => offer(x.id, { targets: [], area: { point }, ...(type ? { damage_type: type } : {}) }, {
      does: type ? { ...does, damage: { ...does.damage, types: [type] } } : does,
      choose: { area: { ...m.area, point: true, range }, ...(type ? { damage_type: [...m.damage_types] } : {}) },
    }));
  }
}

/** What Arcane Hand's force does on a turn, by its word: its Clenched Fist has none. */
export function handDoes(state, me, spell, slot, word) {
  const { save_dc: dc, attack_bonus: bonus, modifier = 0 } = castingFor(state, me.id, spell);
  const act = spell.mechanics.acts[word];
  const m = act?.mechanics ?? spell.mechanics;
  const dice = sumOf(m.damage) + (slot - spell.level) * sumOf(m.upcast?.damage);
  const base = { range: feetOf(spell), damage: { dice, flat: m.damage?.some((x) => x.add_modifier) ? modifier : 0, types: (m.damage ?? []).map(({ type }) => type) } };
  if (m.save) {
    return { ...base, roll: 'save', ability: m.save.ability, dc, half: false, ...(act.shoves ? { pushes: act.shoves * (1 + Math.max(0, modifier)) } : { conditions: m.conditions }) };
  }
  return word ? { ...base, roll: 'none' } : { ...base, roll: 'attack', bonus, critical: 20, melee: true };
}
const HAND = { forceful: 'Forceful Hand', grasping: 'Grasping Hand', crush: 'crush' };

/** Arcane Hand appears beside an enemy and does something at once (page 110). */
function hands(state, me, { spell, slot }, offer) {
  const { acts, force } = spell.mechanics;
  for (const x of enemiesOf(state, me)) {
    const spots = besideIt(state, me, x.id, force.space, feetOf(spell));
    for (const word of [undefined, ...Object.keys(acts).filter((id) => !acts[id].needs_held)]) {
      // It can do as much again as a Bonus Action on every later turn.
      const does = { ...handDoes(state, me, spell, slot, word), level: slot, concentration: true, keeps: 'free', ...(slot > spell.level ? { above: slot - spell.level } : {}) };
      spots.slice(0, 4).some((point) => offer(x.id, { targets: [x.id], area: { point }, ...(word ? { word } : {}) }, { way: HAND[word] ?? 'Clenched Fist', does, choose: { area: { ...spell.mechanics.area, point: true, range: feetOf(spell) } } }));
    }
  }
}

/** What its hand can do on a later turn: each word, and to crush whoever it holds. */
export function handWords(state, me, zone, spell, target) {
  const held = state.encounter.effects.some((x) => x.target === target && x.source === me.id && x.label === zone.label);
  return [undefined, ...Object.keys(spell.mechanics.acts)].filter((word) => (word && spell.mechanics.acts[word].needs_held ? held : word !== 'grasping' || !held))
    .map((word) => ({ word, name: HAND[word] ?? 'Clenched Fist', does: handDoes(state, me, spell, zone.force.slot_level, word) }));
}

/** The ways that Passwall can open: through a wall that its caster sees within 30 feet (page 151). */
function passages(state, me, spell, passage = spell.mechanics.zone.passage) {
  const { map } = around(state);
  const range = feetOf(spell) / 5;
  const isFree = ({ x, y }) => x >= 0 && y >= 0 && x < map.width && y < map.height && !standBlocked(map, { x, y }, 1);
  // Furniture and windows aren't walls.
  const shut = (from, to) => stepBlocked(map, { ...from, altitude: 0 }, { ...to, altitude: 0 }, 1)
    && !engine.lineClear({ x: from.x + 0.5, y: from.y + 0.5 }, { x: to.x + 0.5, y: to.y + 0.5 }, map.solidWalls);
  const found = [];
  const { position: at } = me;
  for (let x = at.x - range; x <= at.x + range; x++) {
    for (let y = at.y - range; y <= at.y + range; y++) {
      const from = { x, y };
      if (!isFree(from)) continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const next = (i) => ({ x: x + dx * i, y: y + dy * i });
        let deep = 1;
        while (deep <= passage / 5 && map.wallSquares.has(key(next(deep).x, next(deep).y))) deep++;
        const to = next(deep);
        if (isFree(to) && shut(from, deep > 1 ? next(1) : to)) found.push({ from, to });
      }
    }
  }
  return found.filter(({ from }) => engine.seesPlace(state.encounter, context(state), me, { ...me, position: from, altitude: 0 }));
}

/** The ways through a wall, up to so many feet deep: first the one that comes out nearest to an enemy, from where its caster stands. */
export function wallWays(state, me, spell, deep) {
  const ways = passages(state, me, spell, deep);
  const goal = enemiesOf(state, me)[0]?.position ?? me.position;
  const feet = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  return ways.sort((a, b) => feet(a.to, goal) + feet(a.from, me.position) - feet(b.to, goal) - feet(b.from, me.position));
}

/** Passwall, through one of those. */
function opens(state, me, spell, offer) {
  const ways = wallWays(state, me, spell);
  ways.slice(0, 3).some((passage) => offer(undefined, { targets: [], area: {}, passage }, {
    way: `from ${squareName(passage.from)} to ${squareName(passage.to)}`, choose: { passage: ways },
    does: { roll: 'none', damage: nothing, range: 0, level: spell.level },
  }));
}

/** Resilient Sphere: around an enemy, or a friend who needs it. */
function encloses(state, me, { spell, slot, targets }, offer) {
  const { save_dc: dc } = castingFor(state, me.id, spell);
  for (const id of targets.ids) {
    const own = memberOf(state, id).side === me.side;
    if (!own && isHiddenFrom(state, me.id, id)) continue;
    const base = { damage: nothing, range: feetOf(spell), level: slot, concentration: true, lays: spell.name };
    offer(id, { targets: [id] }, {
      does: own ? { ...base, roll: 'none', modifiers: [{ on: 'target', enclosed: true }] } : { ...base, roll: 'save', ability: 'dex', dc, conditions: [{ condition: 'enclosed' }] },
    });
  }
}

/** The extra damage that its hits on a creature have now from Conjure Minor Elementals, on average. */
export function boostOn(state, me, id) {
  return state.encounter.zones.reduce((sum, z) => {
    if (!z.boosts || z.by !== me.id || !engine.zoneSquares(state.encounter, z.id, context(state))) return sum;
    return feetTo(state, me.id, id) <= z.area.size ? sum + averageOf(z.boosts.dice) : sum;
  }, 0);
}
/** The types to pick from for that damage, when an action at someone could have it. */
export function elementsFor(state, me, { type }, target) {
  if (target === undefined || !['attack', 'cast', 'strike', 'again'].includes(type)) return null;
  const zone = state.encounter.zones.find((z) => z.boosts && z.by === me.id);
  return zone && memberOf(state, target)?.side !== me.side && boostOn(state, me, target) ? zone.boosts.types : null;
}

/**
 * The options of a spell that this file knows, like offerSpell in spell-options.js. Returns false
 * for any other spell.
 */
export function offerHigher(state, me, { spell, slot, targets }, offer) {
  const m = spell.mechanics;
  if (offerArbanis(state, me, { spell, slot, targets }, offer)) return true;
  if (m.zone?.seizes || m.zone?.bites) spirits(state, me, { spell, slot }, offer);
  else if (m.acts) hands(state, me, { spell, slot }, offer);
  else if (m.zone?.passage) opens(state, me, spell, offer);
  else if (m.modifiers?.some(({ enclosed }) => enclosed)) encloses(state, me, { spell, slot, targets }, offer);
  else if (m.zone?.boosts) {
    const { attacks_per_action: attacks = 1 } = viewOf(state, me.id);
    const boosts = (averageOf(m.zone.boosts.dice) + (slot - spell.level) * averageOf(m.zone.boosts.upcast)) * attacks;
    offer(undefined, { targets: [], area: {} }, { does: { roll: 'none', damage: nothing, range: 0, level: slot, concentration: true, lays: spell.name, boosts } });
  } else if (m.compels) {
    // Compulsion (SRD p. 117): each creature of your choice that you can see within 30 feet.
    const range = feetOf(spell);
    const seen = enemiesOf(state, me)
      .filter((x) => !isDown(state, x) && feetTo(state, me.id, x.id) <= range && engine.canSee(state.encounter, context(state), me, x))
      .map(({ id }) => id);
    if (seen.length) {
      const does = {
        roll: 'save', ability: 'wis', dc: castingFor(state, me.id, spell).save_dc ?? 10, half: false, range, level: slot,
        concentration: true, damage: nothing, conditions: [{ condition: 'charmed', repeat_save: true }],
        parts: seen.map((target) => ({ target, does: { roll: 'save', ability: 'wis', dc: castingFor(state, me.id, spell).save_dc ?? 10, half: false, damage: nothing, conditions: [{ condition: 'charmed', repeat_save: true }] } })),
      };
      offer(undefined, { targets: seen }, { way: seen.map((id) => memberOf(state, id).name).join(', '), does, choose: { targets: seen } });
    }
  } else if (m.forms) {
    // Fire Shield: a warm or a chill shield (page 132).
    for (const [word, modifiers] of Object.entries(m.forms)) {
      const does = { roll: 'none', damage: nothing, range: 0, level: slot, concentration: spell.concentration, lays: spell.name, modifiers };
      offer(undefined, { targets: [me.id], word }, { way: word, does });
    }
  } else return false;
  return true;
}

/** What the spells it keeps up let it do on later turns. */
export function addHigher(state, me, { add, canPay }) {
  const { encounter } = state;
  const { spells } = around(state).catalog;
  if (canPay.action && encounter.marks.some(({ on, modifier }) => on === me.id && modifier?.vapor)) {
    add({ id: 'spell:take-shape', kind: 'spell', cost: 'action', label: 'Take its own shape again', action: { type: 'take_shape', id: me.id } });
  }
  for (const { kind, by, label, kept } of encounter.marks) {
    if (kind !== 'kept' || by !== me.id) continue;
    const spell = Object.values(spells).find(({ name }) => name === label);
    const { again, attack, compels } = spell.mechanics;
    // Crown of Madness (P35): the action that keeps it up.
    if (again && spell.mechanics.crowns && canPay[again.economy]) {
      const held = encounter.effects.find((x) => x.source === me.id && x.label === label);
      if (held) add({ id: `spell:again:${spell.id}`, kind: 'spell', cost: again.economy, label: `Keep up ${label}`, target: held.target, action: { type: 'again', id: me.id, spell: spell.id } });
      continue;
    }
    // Compulsion (SRD p. 117): Bonus Action to direct Charmed targets one of the eight ways on the map.
    if (again && compels && canPay[again.economy]) {
      const held = encounter.marks.filter((m) => m.by === me.id && m.label === label && m.modifier?.compelled && !isDown(state, memberOf(state, m.on)));
      if (held.length) {
        for (const word of ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest']) {
          add({
            id: `spell:again:${spell.id}:${word}`, kind: 'spell', cost: again.economy,
            label: `${label}: direct ${word}`,
            does: { roll: 'none', damage: nothing, range: 0, level: 0, compels: word },
            action: { type: 'again', id: me.id, spell: spell.id, word },
          });
        }
      }
      continue;
    }
    // Vampiric Touch: "you can make the attack again on each of your turns as a Magic action" (page 171).
    if (again && attack && canPay[again.economy]) {
      const does = { ...effectOf(state, { type: 'cast', id: me.id, spell: spell.id, slot_level: kept.slot_level }), level: 0, above: 0, concentration: false, keeps: undefined };
      for (const x of enemiesOf(state, me)) {
        if (feetTo(state, me.id, x.id) > 5) continue;
        add({
          id: `spell:again:${spell.id}:${x.id}`, kind: 'spell', cost: again.economy, label: `${label} again at ${x.name}`, target: x.id, does,
          action: { type: 'again', id: me.id, spell: spell.id, target: x.id },
        });
      }
    }
  }
}

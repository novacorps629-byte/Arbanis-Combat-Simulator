// What a creature can do besides attacking, moving and the plain actions: class features, spells
// that ask for more than a target, carried items, and what a spell leaves behind to be used
// again. legalOptions (fight.js) calls these and keeps only what the rules allow, so an entry
// here may still be refused. Page numbers are from the SRD 5.2.1.

import * as engine from '../../engine/dist/index.js';
import { parseDice } from '../core/dice.js';
import { effectOf } from './effects.js';
import { around, context, isDead, memberOf, viewOf } from './fight.js';
import { feetBetween, spaceOf } from './movement.js';

const byName = (state, id) => memberOf(state, id).name;
const conditionName = (state, id) => around(state).catalog.conditions[id]?.name ?? id;
const sheetOf = (state, { character }) => {
  if (character === null) return null;
  const { build, state: now } = state.characters[character];
  return engine.computePlaySheet(build, now, around(state).catalog);
};
const others = (state, me, { ally }) =>
  state.encounter.combatants.filter((x) => (x.side === me.side) === ally && x.id !== me.id && !isDead(state, x) && x.position && (ally || x.hidden === null));

/** What an option does, in numbers the tactics can weigh: the average damage and healing. */
const doing = (more) => ({ roll: 'none', damage: { dice: 0, flat: 0, types: [] }, ...more });
const averageDice = (dice) => parseDice(dice).groups.reduce((sum, { sign, count, sides }) => sum + (sign * count * (sides + 1)) / 2, 0);
const average = (dice) => averageDice(dice) + parseDice(dice).modifier;

/** A lasting force's attack (Spiritual Weapon) with the slot it was cast with. */
function forceDoes(state, me, spell, zone) {
  const known = sheetOf(state, me)?.spells.find(({ id }) => id === spell.id);
  const { spellcasting } = viewOf(state, me.id);
  const casting = spellcasting.find(({ source }) => source === known?.source) ?? spellcasting[0];
  const { damage, upcast, attack } = spell.mechanics;
  const above = zone.force.slot_level - spell.level;
  return doing({
    roll: 'attack', bonus: casting.attack_bonus, critical: 20, melee: attack === 'melee', range: zone.force.moves + 5,
    damage: {
      dice: damage.reduce((sum, { dice }) => sum + averageDice(dice), 0) + above * (upcast?.damage ?? []).reduce((sum, { dice }) => sum + averageDice(dice), 0),
      flat: damage.some((part) => part.add_modifier) ? casting.modifier : 0,
      types: damage.map(({ type }) => type),
    },
  });
}

/** Whether a spell only does its targets good, so that it's offered for one's own side alone. */
export const isHelpful = (mechanics) =>
  Boolean(mechanics) && !mechanics.save && !mechanics.attack &&
  Boolean(mechanics.heal || mechanics.modifiers?.length || mechanics.removes || mechanics.weapon_bonus || mechanics.stabilizes);

/**
 * The ways to cast a spell on one target: the word of a Command, the weapon of Magic Weapon, the
 * condition Lesser Restoration ends. Most spells have just one, with nothing to choose.
 * @returns {{ name?: string, change: object }[]}
 */
export function castWays(state, mechanics, target) {
  if (mechanics?.commands) return mechanics.commands.map((word) => ({ name: word, change: { word } }));
  if (mechanics?.removes) {
    const { conditions } = engine.encounterCombatant(state.encounter, target, context(state));
    return mechanics.removes.filter((id) => conditions.includes(id)).map((condition) => ({ name: conditionName(state, condition), change: { condition } }));
  }
  if (mechanics?.weapon_bonus) {
    const lines = sheetOf(state, memberOf(state, target))?.attacks.filter(({ weapon }) => weapon) ?? [];
    return [...new Set(lines.map(({ name }) => name))].map((weapon) => ({ name: weapon, change: { weapon } }));
  }
  return [{ change: {} }];
}

/** The squares beside a target, or its own, where a spell's force can attack it, nearest first. */
export function forcePoints(state, target, from) {
  const space = spaceOf(state, target);
  const { x, y } = space.position;
  const points = [];
  for (let dx = -1; dx <= space.size; dx++) for (let dy = -1; dy <= space.size; dy++) points.push({ x: x + dx, y: y + dy });
  const feet = (at) => Math.max(Math.abs(at.x - from.x), Math.abs(at.y - from.y));
  return points.sort((a, b) => feet(a) - feet(b));
}

/**
 * The options of one of the engine's feature entries: who it can be used on, and what has to be
 * chosen with it. `add` returns whether the option was allowed.
 */
export function addFeature(state, me, entry, { add, canAimAt }) {
  const { action, cost } = entry;
  const feature = sheetOf(state, me)?.actions.find(({ key }) => key === action.feature);
  const offer = (change = {}, { label = entry.label, ...more } = {}) =>
    add({ kind: 'feature', cost, label, ...more, action: { ...action, ...change } });
  const enemies = () => others(state, me, { ally: false });
  const types = feature.save?.damage?.types ?? [];

  if (feature.area) {
    // Shown aimed at the nearest enemy it can reach, like a spell's area.
    const gap = (x) => feetBetween(state, spaceOf(state, me.id), spaceOf(state, x.id));
    const reached = enemies().filter((x) => gap(x) <= feature.area.size).sort((a, b) => gap(a) - gap(b));
    reached.some(({ position: { x, y } }) => offer({ area: { toward: { x, y } } }, { choose: { area: feature.area } }));
    return;
  }
  if (feature.many) {
    const wanted = feature.creature_types.map((type) => type.toLowerCase());
    const reached = enemies().filter((x) =>
      feetBetween(state, spaceOf(state, me.id), spaceOf(state, x.id)) <= (feature.range ?? Infinity) &&
      (!wanted.length || wanted.includes(engine.creatureTypeOf(context(state), x).toLowerCase())));
    const targets = reached.map(({ id }) => id);
    if (targets.length) offer({ targets }, targets.length > 1 ? { choose: { targets, count: targets.length } } : {});
    return;
  }
  if (feature.target === 'self') {
    offer();
    return;
  }
  const spell = feature.cast && around(state).catalog.spells[feature.cast.spell]?.mechanics;
  const helps = feature.heal || feature.removes.length || feature.inspiration_die || isHelpful(spell);
  const aims = state.encounter.combatants.filter((x) => !isDead(state, x) && canAimAt(x.id) && (x.side === me.side) === Boolean(helps));
  for (const { id } of aims) {
    for (const type of types.length > 1 ? types : [undefined]) {
      const label = `${entry.label}${type ? ` (${type})` : ''} on ${byName(state, id)}`;
      offer({ target: id, ...(type ? { damage_type: type } : {}) }, { label, target: id });
    }
  }
}

/** The brews a creature carries that are thrown, such as Sleep Dust, each as an action without its place. */
export function brewsToThrow(state, me) {
  const { magic_items: brews } = around(state).catalog;
  const carried = sheetOf(state, me)?.play.inventory.map(({ item }) => item) ?? [];
  return [...new Set(carried)].filter((item) => brews[item]?.throws)
    .map((item) => ({ cost: 'action', label: `Throw a ${brews[item].name}`, action: { type: 'use_item', id: me.id, item } }));
}

/** Items to drink, eat or use, sleepers to wake, holds to break, and lasting spells to use again. */
export function addMore(state, me, { add, canPay }) {
  const { encounter } = state;
  const allies = others(state, me, { ally: true });
  const enemies = others(state, me, { ally: false });
  const { catalog } = around(state);

  // A potion or a Goodberry takes a Bonus Action (page 99), a Healer's Kit the Utilize
  // action (page 97).
  const items = sheetOf(state, me)?.play.inventory ?? [];
  const usable = (kind) => [...new Set(items.filter(({ item }) => kind(item)).map(({ item }) => item))];
  for (const { action, cost, label } of canPay.action ? brewsToThrow(state, me) : []) {
    const { mechanics, range } = catalog.spells[catalog.magic_items[action.item].throws.spell];
    const does = effectOf(state, action);
    const choose = { area: { ...mechanics.area, range: parseInt(range, 10) } };
    // Shown aimed at the first enemy it can reach, or else where it stands.
    [...enemies, me].some(({ position: { x, y } }) =>
      add({ kind: 'feature', cost, label, choose, ...(does ? { does } : {}), action: { ...action, area: { point: { x: x + 0.5, y: y + 0.5 } } } }));
  }
  const use = (item, cost, label, target, does) =>
    add({ kind: 'feature', cost, label, target, does: doing(does), action: { type: 'use_item', id: me.id, item, ...(target === me.id ? {} : { target }) } });
  const nameOf = (item) => (catalog.magic_items[item] ?? catalog.gear[item]).name;
  if (canPay.bonus_action) {
    for (const item of usable((id) => catalog.magic_items[id]?.category === 'potion' && (catalog.magic_items[id].heal || catalog.magic_items[id].temp_hp))) {
      const { heal, temp_hp: temporary } = catalog.magic_items[item];
      const does = { ...(heal ? { heal: average(heal) } : { temporary }), range: 5, limited: true };
      use(item, 'bonus_action', `Drink a ${nameOf(item)}`, me.id, does);
      for (const x of allies) use(item, 'bonus_action', `Give a ${nameOf(item)} to ${x.name}`, x.id, does);
    }
    for (const item of usable((id) => catalog.gear[id]?.restores)) use(item, 'bonus_action', `Eat a ${nameOf(item)}`, me.id, { heal: catalog.gear[item].restores, range: 0, limited: true });
  }
  if (canPay.action) {
    for (const item of usable((id) => catalog.gear[id]?.stabilizes)) {
      for (const x of allies) use(item, 'action', `Use a ${nameOf(item)} on ${x.name}`, x.id, { heal: 0, stabilizes: true, range: 5, limited: true });
    }
    for (const x of allies) {
      const effects = encounter.effects.filter(({ target }) => target === x.id);
      if (effects.some(({ wakes }) => wakes)) {
        add({ kind: 'feature', cost: 'action', label: `Shake ${x.name} awake`, target: x.id, action: { type: 'wake', id: me.id, target: x.id } });
      }
      for (const hold of effects.filter((e) => e.escape_dc !== null && e.escape_by_others)) {
        add({ kind: 'action', cost: 'action', label: `Free ${x.name} from ${hold.label} (DC ${hold.escape_dc})`, target: x.id, action: { type: 'escape', id: me.id, effect: hold.id, target: x.id } });
      }
    }
  }

  // An attack that a feature gave, such as War Priest's, can be an Unarmed Strike too.
  if (me.granted_attacks?.count > 0 && ['*', 'Unarmed Strike'].includes(me.granted_attacks.attack)) {
    for (const [label, how] of [['Grapple', { option: 'grapple' }], ['Knock down', { option: 'shove', shove: 'prone' }], ['Push', { option: 'shove', shove: 'push' }]]) {
      for (const x of enemies) {
        add({ kind: 'attack', cost: 'free', label: `${label} ${x.name} (granted)`, target: x.id, action: { type: 'unarmed', id: me.id, target: x.id, ...how, granted: true } });
      }
    }
  }

  if (!canPay.bonus_action) return;
  for (const { label } of encounter.marks.filter(({ kind, by }) => kind === 'quarry' && by === me.id)) {
    const spell = Object.values(catalog.spells).find(({ name }) => name === label);
    for (const x of enemies) {
      add({ kind: 'spell', cost: 'bonus_action', label: `Move ${label} to ${x.name}`, target: x.id, ...(spell?.mechanics?.mark ? { does: doing({ mark: averageDice(spell.mechanics.mark.dice), range: 90 }) } : {}), action: { type: 'move_mark', id: me.id, target: x.id, ...(spell ? { spell: label } : {}) } });
    }
  }
  for (const zone of encounter.zones.filter(({ by, force, point }) => by === me.id && force && point)) {
    const does = forceDoes(state, me, catalog.spells[zone.spell], zone);
    for (const x of enemies) {
      const from = zone.point;
      // It stays where it is if it can.
      [from, ...forcePoints(state, x.id, from)].some((point) =>
        add({ kind: 'spell', cost: 'bonus_action', label: `${zone.label} at ${x.name}`, target: x.id, does, choose: { area: { point: true } }, action: { type: 'strike', id: me.id, zone: zone.id, target: x.id, point } }),
      );
    }
  }
}

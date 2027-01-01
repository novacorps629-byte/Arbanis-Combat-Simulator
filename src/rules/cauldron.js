// What a Cauldron Witch does with the finished brews she carries (Build Plan P36; the build kit, V4):
// boiling one over into a mephit, turning one into another, and sharing one as steam.

import * as engine from '../../engine/dist/index.js';
import { parseDice } from '../core/dice.js';
import { squareName } from '../core/grid.js';
import { around, context, isDead, isDown, memberOf, viewOf } from './fight.js';
import { inventoryOf } from './item-options.js';
import { feetBetween, spaceOf } from './movement.js';

export const BOIL_OVER = 'witch:boil-over';
/** The feature in either version of the class: Version 4, and Witch 2.0. */
export const isBoilOver = (key) => key === BOIL_OVER || key === 'witch-2:boil-over';
/** How far off a mephit can come up, in feet, as in the build kit's own files. */
export const BOILS_WITHIN = 60;
/** How far a mephit's Death Burst reaches, in feet. */
const BURSTS = 5;

const doing = (more) => ({ roll: 'none', damage: { dice: 0, flat: 0, types: [] }, ...more });
const average = (dice) => {
  const { groups, modifier } = parseDice(dice);
  return groups.reduce((sum, { sign, count, sides }) => sum + (sign * count * (sides + 1)) / 2, 0) + modifier;
};

/** The finished brews someone carries, each kind once: `name` says what a tonic was brewed against. */
function brewsOf(state, me) {
  const { magic_items: items } = around(state).catalog;
  const found = new Map();
  for (const { id, item, variant } of inventoryOf(state, me.id)) {
    const magic = items[item];
    if (!magic?.brew || found.has(`${item}:${variant}`)) continue;
    const kind = magic.variants.find((x) => x.id === variant)?.name;
    found.set(`${item}:${variant}`, { id, item, variant, magic, key: [item, variant].filter(Boolean).join('-'), name: `${magic.name}${kind ? ` (${kind})` : ''}` });
  }
  return [...found.values()];
}

/** Whether she sees a square, as Boil Over needs (Allen, 26 December 2026): not while Blinded, nor through a wall. */
export function seesPlace(state, me, { x, y }) {
  return engine.seesPlace(state.encounter, context(state), me, { ...me, position: { x, y }, altitude: 0 });
}

/** The creatures that this witch has boiled over, and that are still about. */
const boiledBy = (state, me) => state.encounter.combatants.filter((x) => x.summon?.by === me.id && isBoilOver(x.summon.source) && !isDead(state, x));

/**
 * The options of one of these features.
 * @param {(state: object, id: string, size: number, feet: number) => object[]} placesNear from nature.js
 * @param {(state: object, me: object, item: string) => object} doseOf from more-options.js
 */
export function offerCauldron(state, me, feature, { offer, placesNear, doseOf }) {
  const brews = brewsOf(state, me);
  if (feature.cauldron === 'boil_over') boilOver(state, me, { feature, brews, offer, placesNear, doseOf });
  else if (feature.cauldron === 'transmute') transmute(state, me, { feature, brews, offer, doseOf });
  else share(state, me, { feature, brews, offer, doseOf });
}

/** What the name of a creature tells everyone about it: a Frost Giant fights with cold, and doesn't mind it. */
const ELEMENTS = { fire: ['fire', 'red', 'magma', 'salamander', 'azer'], cold: ['frost', 'ice', 'white', 'winter'] };
const elementsOf = ({ monster }) => Object.keys(ELEMENTS).filter((type) => ELEMENTS[type].some((word) => monster?.split('-').includes(word)));
/** What a side has seen an enemy deal, and what it has seen it shrug off, with what its name tells. */
function knownOf(state, side, enemy) {
  const { deals = {}, shrugs = [] } = state.learnt?.[side]?.[enemy.id] ?? {};
  const told = elementsOf(enemy);
  return { deals: [...new Set([...Object.keys(deals), ...told])], shrugs: [...new Set([...shrugs, ...told])] };
}

/**
 * What a brew's modifiers are for whoever drinks it. A Warding Tonic is for one type of damage, and
 * `known` says whether an enemy here is known to deal it.
 */
export function laidBy(state, me, modifiers, variant) {
  const wards = ({ resists }) => resists?.includes('$variant');
  const known = modifiers.some(wards) && enemiesOf(state, me).some((x) => knownOf(state, me.side, x).deals.includes(variant));
  return modifiers.map((x) => ({ ...x, on: 'target', ...(wards(x) ? { resists: [variant], known } : {}) }));
}

/** The enemies that she can place and that are up, the nearest first. */
function enemiesOf(state, me) {
  const far = ({ id }) => feetBetween(state, spaceOf(state, me.id), spaceOf(state, id));
  return state.encounter.combatants.filter((x) => x.side !== me.side && x.position && x.hidden === null && !isDown(state, x)).sort((a, b) => far(a) - far(b));
}

/**
 * What a mephit is worth in this fight, as attacks: its Claw, a part of its breath and its Death Burst, as
 * far as the enemies feel them, and less for one that won't last.
 */
function promise({ hit_points: hp, actions, traits, vulnerabilities, immunities, multiattack: claws = 1 }, enemies, waits) {
  const { bonus, damage: claw } = actions.find(({ attack }) => attack).attack;
  const breath = actions.find(({ save }) => save?.area)?.save.damage ?? [];
  const burst = traits.find(({ trigger }) => trigger === 'death')?.save.damage ?? [];
  const share = (count) => enemies.reduce((sum, x) => sum + count(x), 0) / Math.max(1, enemies.length);
  const felt = (parts) => parts.reduce((sum, { average: amount, type }) => sum + amount * (enemies.length ? share(({ shrugs }) => (shrugs.includes(type) ? 0.1 : 1)) : 1), 0);
  // Its breath comes in its first turn and rarely again, and its burst once.
  // In Witch 2.0 only its first turn is free, and each later one takes the Bonus Action of a command.
  const damage = waits ? 0.35 * claws * felt(claw) + 0.35 * felt(breath) + 0.15 * felt(burst) : felt(claw) + 0.4 * felt(breath) + 0.15 * felt(burst);
  const hurts = share(({ deals }) => (deals.some((type) => vulnerabilities.includes(type)) ? 0.5 : deals.some((type) => immunities.includes(type)) ? 1.5 : 1)) || 1;
  // Attacks on something blurred have Disadvantage.
  const lasts = hp * hurts * (traits.some(({ name }) => name === 'Blurred Form') ? 1.4 : 1);
  return { bonus, hp: Math.round(lasts), damage: damage * Math.min(1, Math.max(0.4, lasts / 25)) };
}

/** What a brew is worth keeping for, from 0 to 1, as `share` in the price of an option. */
function keptFor(state, me, { magic, variant }, dose, enemies) {
  const { heal, temp_hp: temporary, removes = [] } = dose;
  if (heal) return 1;
  // Made for this very enemy, or for what holds a friend now.
  if (variant && enemies.some(({ deals }) => deals.includes(variant))) return 1;
  const friends = state.encounter.combatants.filter((x) => x.side === me.side && x.position && !isDead(state, x));
  if (removes.length && friends.some((x) => viewOf(state, x.id).conditions.some((id) => removes.includes(id)))) return 1;
  return magic.rarity === 'Common' ? (temporary ? 0.2 : 0.1) : 0.3;
}

function boilOver(state, me, { feature, brews, offer, placesNear, doseOf }) {
  if (!brews.length) return;
  const { catalog } = around(state);
  const squares = placesNear(state, me.id, 1, BOILS_WITHIN).filter((x) => seesPlace(state, me, x));
  if (!squares.length) return;
  const feet = (at, id) => feetBetween(state, { position: at, size: 1, altitude: 0 }, spaceOf(state, id));
  const standing = enemiesOf(state, me);
  // Beside the nearest enemy, and never beside a friend, whom its Death Burst would hurt. With no such
  // place, a short flight away from both.
  const friends = state.encounter.combatants.filter((x) => x.side === me.side && x.position && !isDead(state, x) && !isBoilOver(x.summon?.source));
  const clear = squares.filter((x) => friends.every(({ id }) => feet(x, id) > BURSTS));
  const [enemy] = standing;
  const at = standing.map(({ id }) => clear.find((x) => feet(x, id) <= 5)).find(Boolean)
    ?? (enemy ? [...clear].sort((a, b) => feet(a, enemy.id) - feet(b, enemy.id))[0] : clear[0]) ?? squares[0];
  const known = standing.map((x) => knownOf(state, me.side, x));
  const { spec, vars } = feature.summon;
  // One more than she can have takes the place of the oldest, which is no gain.
  const full = boiledBy(state, me).length >= spec.at_most;
  for (const form of spec.forms) {
    const looks = promise(engine.summonMonster(catalog.summons[form.summon], vars), known, feature.key !== BOIL_OVER);
    const summons = { ...looks, attacks: 1 };
    for (const brew of brews) {
      const { id, item, key, name } = brew;
      const dose = doseOf(state, me, item);
      // `denies`: what the brew would heal, which counts while a friend is hurt.
      const does = doing({ range: 0, limited: true, share: keptFor(state, me, brew, dose, known), ...(dose.heal ? { denies: average(dose.heal) } : {}), summons });
      offer({ item: id, summon: { forms: [form.id] }, to: at }, {
        named: `${feature.key}:${key}`, label: `${feature.name}: ${name} into a${/^[AEIOU]/.test(form.name) ? 'n' : ''} ${form.name}`,
        choose: { to: { feet: BOILS_WITHIN, squares: squares.map(squareName) } }, ...(full ? {} : { does }),
      });
    }
  }
}

function transmute(state, me, { feature, brews, offer, doseOf }) {
  const { build, state: now } = state.characters[me.character];
  const { catalog } = around(state);
  const { recipes = [] } = engine.computePlaySheet(build, now, catalog);
  const known = enemiesOf(state, me).map((x) => knownOf(state, me.side, x));
  for (const brew of brews) {
    const { id, item, key, name } = brew;
    // What the tactics weigh: how much the brew she gives up is worth keeping, and what the new one heals.
    const kept = keptFor(state, me, brew, doseOf(state, me, item), known);
    for (const becomes of recipes.filter((x) => x !== item)) {
      const { name: other, variants } = catalog.magic_items[becomes];
      const { heal } = doseOf(state, me, becomes);
      for (const variant of variants.length ? variants : [undefined]) {
        offer({ item: id, becomes, ...(variant ? { variant: variant.id } : {}) }, {
          named: `${feature.key}:${key}:${[becomes, variant?.id].filter(Boolean).join('-')}`,
          label: `${feature.name}: ${name} into a ${other}${variant ? ` (${variant.name})` : ''}`,
          kept, ...(heal ? { heals: average(heal) } : {}),
        });
      }
    }
  }
}

function share(state, me, { feature, brews, offer, doseOf }) {
  const { combatants } = state.encounter;
  const allies = combatants.filter((x) => x.side === me.side && x.id !== me.id && x.position && !isDead(state, x)
    && feetBetween(state, spaceOf(state, me.id), spaceOf(state, x.id)) <= feature.range).map(({ id }) => id);
  for (const { id, item, variant, key, name, magic } of brews.filter((x) => !x.magic.throws)) {
    const { heal, temp_hp: temporary, removes = [], all, modifiers = [] } = doseOf(state, me, item);
    const lays = laidBy(state, me, modifiers, variant);
    const parts = [me.id, ...allies].flatMap((target) => {
      const has = removes.filter((x) => viewOf(state, target).conditions.includes(x));
      const ends = has.length ? { removes: all ? has : has.slice(0, 1) } : {};
      const does = heal ? { heal: average(heal) } : temporary ? { temporary } : { ...ends, ...(lays.length ? { lays: magic.name, modifiers: lays } : {}) };
      return Object.keys(does).length ? [{ target, does: doing(does) }] : [];
    });
    const names = allies.map((x) => memberOf(state, x).name);
    offer({ target: undefined, item: id, targets: allies }, {
      named: `${feature.key}:${key}`, label: `${feature.name}: ${name} for ${[memberOf(state, me.id).name, ...names].join(', ')}`,
      ...(parts.length ? { does: doing({ limited: true, parts }) } : {}),
      ...(allies.length ? { choose: { targets: allies, count: allies.length } } : {}),
    });
  }
}

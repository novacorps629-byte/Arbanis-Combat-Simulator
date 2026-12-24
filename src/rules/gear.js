// What someone does with the things a setup gives it to carry: it puts on armor that is better
// than what it wears, wears or holds its magic items, and attunes to them, three at most. Page
// numbers are from the SRD 5.2.1.

import * as engine from '../../engine/dist/index.js';

const WORN = ['armor', 'weapon', 'ring', 'rod', 'staff', 'wand', 'wondrous'];
/** "You can be attuned to no more than three magic items at a time" (page 206). */
const MOST_ATTUNED = 3;

/** An item as a setup names it: "flame-tongue", or "ring-of-resistance:fire" for one of its kinds. */
export function itemOf(written) {
  const [item, variant] = written.split(':');
  return { item, ...(variant ? { variant } : {}) };
}

/**
 * A character's state with these things added and in use. Potions and brews are only carried.
 * @param {object} carry how many of each item, by its name in the setup
 */
export function withGear(build, character, catalog, carry) {
  let state = character;
  const act = (action) => {
    state = engine.applyAction(build, state, catalog, action).state;
  };
  const tryTo = (action) => {
    const before = state;
    try {
      act(action);
      return true;
    } catch (error) {
      if (!(error instanceof engine.PlayError)) throw error;
      state = before;
      return false;
    }
  };
  const armorClass = () => engine.computePlaySheet(build, state, catalog).armor_class.total;
  // Ordinary things first, so that "a +1 weapon" can be the longsword that comes with it.
  const isMagic = (written) => Number(Boolean(catalog.magic_items[itemOf(written).item]));
  for (const [written, qty] of Object.entries(carry).sort(([a], [b]) => isMagic(a) - isMagic(b))) {
    const { item, variant } = itemOf(written);
    const magic = catalog.magic_items[item];
    const base = magic?.base ? baseFor(magic, build, state, catalog, carry) : null;
    act({ type: 'add_item', item, qty, ...(variant ? { variant } : {}), ...(base ? { base } : {}) });
    const added = state.inventory.findLast((x) => x.item === item && !x.equipped);
    const isArmor = Boolean(catalog.armor[item]) || magic?.category === 'armor';
    if (!added || !(isArmor || WORN.includes(magic?.category))) continue;
    if (magic?.attunement) tryTo({ type: 'attune', id: added.id, attuned: true });
    if (!isArmor) {
      tryTo({ type: 'equip', id: added.id, equipped: true });
      continue;
    }
    const [before, was] = [state, armorClass()];
    if (tryTo({ type: 'equip', id: added.id, equipped: true }) && armorClass() < was) state = before;
  }
  return state;
}

/** The magic items someone carries without the Attunement they need, so that they do little or nothing. */
export const unattuned = (state, catalog) =>
  state.inventory.filter(({ item, attuned }) => catalog.magic_items[item]?.attunement && !attuned).map(({ item }) => catalog.magic_items[item].name);

/**
 * Which ordinary weapon or armor a magic one is: one that came with it, else one it already has,
 * else the best it knows how to use.
 */
function baseFor(magic, build, state, catalog, carry) {
  const allowed = engine.magicItemBases(catalog, magic.id);
  const own = [...Object.keys(carry), ...state.inventory.toSorted((a, b) => Number(b.equipped) - Number(a.equipped)).map(({ item }) => item)];
  const fits = own.find((id) => allowed.includes(id));
  if (fits || allowed.length < 2) return fits ?? allowed[0] ?? null;
  if (magic.base.kind === 'ammunition') {
    // What its best bow or crossbow fires.
    const { attacks } = engine.computePlaySheet(build, state, catalog);
    const weapon = attacks.map(({ name }) => Object.values(catalog.weapons).find((x) => x.name === name)?.id).find((id) => engine.FIRES[id]);
    return engine.FIRES[weapon] ?? allowed[0];
  }
  return bestBase(magic, allowed, build, state, catalog);
}

const chosen = new WeakMap();
function bestBase(magic, allowed, build, state, catalog) {
  if (!chosen.has(build)) chosen.set(build, new Map());
  const known = chosen.get(build);
  if (!known.has(magic.id)) {
    const worth = (id) => {
      const with_ = engine.applyAction(build, state, catalog, { type: 'add_item', item: id }).state;
      if (magic.base.kind === 'armor') {
        const { id: added } = with_.inventory.findLast((x) => x.item === id);
        const { armor_class: ac, armor_training: training, scores } = engine.computePlaySheet(build, engine.applyAction(build, with_, catalog, { type: 'equip', id: added, equipped: true }).state, catalog);
        const { category, strength } = catalog.armor[id];
        return training.includes(category) && scores.str >= (strength ?? 0) ? ac.total : 0;
      }
      const line = engine.computePlaySheet(build, with_, catalog).attacks.find(({ name }) => name === catalog.weapons[id].name);
      return line ? (8 + line.attack_bonus) * averageOf(line.damage_parts) : 0;
    };
    const best = allowed.map((id) => ({ id, value: worth(id) })).reduce((a, b) => (b.value > a.value ? b : a));
    known.set(magic.id, best.id);
  }
  return known.get(magic.id);
}
const averageOf = (parts) => parts.reduce((sum, { dice, bonus = 0 }) => {
  const [count, sides] = (dice ?? '0d0').split('d').map(Number);
  return sum + (count * (sides + 1)) / 2 + bonus;
}, 0);

/**
 * The magic items of a creature with a stat block, worn, held and attuned to. Its stat block has
 * its ordinary armor and weapons worked in, so a magic weapon takes the place of an attack of its own
 * with such a weapon, or is one attack more, and magic armor only adds its bonus.
 */
export function itemsFor(monster, catalog, carry) {
  const own = monster.actions.filter(({ attack }) => attack).map(({ name }) => name.replace(/ \(.*\)$/, ''));
  const wielded = Object.values(catalog.weapons).filter(({ name }) => own.includes(name));
  let attuned = 0;
  const worn = new Set();
  return Object.entries(carry).map(([written, qty], i) => {
    const { item, variant = null } = itemOf(written);
    const magic = catalog.magic_items[item];
    if (!magic) throw new Error(`${monster.name} can't carry "${item}". A creature has what its stat block says, and only magic items can be given to it besides.`);
    // Only a Wizard can attune to a Robe of the Archmagi, and nobody with a stat block is one.
    const fits = magic.attunement && attuned < MOST_ATTUNED && !magic.attunement_classes.length
      && (!magic.attunement_spellcaster || engine.monsterSpells(monster).length > 0);
    if (fits) attuned += 1;
    const kind = ['armor', 'shield'].includes(magic.base?.kind) ? magic.base.kind : null;
    const equipped = WORN.includes(magic.category) && !(kind && worn.has(kind));
    if (kind && equipped) worn.add(kind);
    return { id: `i${i + 1}`, item, base: monsterBase(magic, wielded, catalog), variant, qty, equipped, attuned: fits, charges_spent: 0, notes: '' };
  });
}

function monsterBase(magic, wielded, catalog) {
  if (!magic.base) return null;
  const allowed = engine.magicItemBases(catalog, magic.id);
  const held = magic.base.kind === 'ammunition' ? wielded.map(({ id }) => engine.FIRES[id]) : wielded.map(({ id }) => id);
  return held.find((id) => allowed.includes(id)) ?? (allowed.includes('longsword') ? 'longsword' : allowed[0] ?? null);
}

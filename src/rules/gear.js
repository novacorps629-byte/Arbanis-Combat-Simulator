// What a character does with the things a setup gives it to carry: it puts on armor that is better
// than what it wears, wears or holds its magic items, and attunes to them, three at most. Armor it
// isn't trained with goes on too, because someone asked for it: the engine then takes the spells and
// gives the Disadvantage (SRD page 92), and quick.js says so.

import * as engine from '../../engine/dist/index.js';

const WORN = ['armor', 'weapon', 'ring', 'rod', 'staff', 'wand', 'wondrous'];

/**
 * A character's state with these things added and in use. Potions and brews are only carried.
 * @param {object} carry how many of each item, by id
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
  const items = Object.entries(carry).sort(([a], [b]) => Number(Boolean(catalog.magic_items[a])) - Number(Boolean(catalog.magic_items[b])));
  for (const [item, qty] of items) {
    const magic = catalog.magic_items[item];
    act({ type: 'add_item', item, qty, ...(magic?.base ? baseFor(magic, build, state, catalog, carry) : {}) });
    const added = state.inventory.findLast((x) => x.item === item && !x.equipped);
    const isArmor = Boolean(catalog.armor[item]) || magic?.category === 'armor';
    if (!added || !(isArmor || WORN.includes(magic?.category))) continue;
    if (magic?.attunement) tryTo({ type: 'attune', id: added.id, attuned: true });
    if (!isArmor) {
      tryTo({ type: 'equip', id: added.id, equipped: true });
      continue;
    }
    const [before, was] = [state, armorClass()];
    // A Shield that adds nothing, as for someone without training, is only in the way.
    const isShield = (catalog.armor[added.base ?? item] ?? catalog.armor[item])?.category === 'shield';
    if (tryTo({ type: 'equip', id: added.id, equipped: true }) && (armorClass() < was || (isShield && armorClass() === was))) state = before;
  }
  return state;
}

/** Which ordinary weapon or armor a magic one is: one that came with it, else one it already has. */
function baseFor(magic, build, state, catalog, carry) {
  const own = [...Object.keys(carry), ...state.inventory.toSorted((a, b) => Number(b.equipped) - Number(a.equipped)).map(({ item }) => item)];
  const base = [...new Set(own)].filter((id) => catalog.weapons[id] || catalog.armor[id] || catalog.gear[id]).find((id) => {
    try {
      engine.applyAction(build, state, catalog, { type: 'add_item', item: magic.id, base: id });
      return true;
    } catch (error) {
      if (!(error instanceof engine.PlayError)) throw error;
      return false;
    }
  });
  return base ? { base } : {};
}

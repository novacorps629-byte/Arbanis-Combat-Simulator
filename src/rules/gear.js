// What someone does with the things a setup gives it to carry: it puts on armor that is better
// than what it wears, wears or holds its magic items, and attunes to them, three at most. Armor it
// isn't trained with goes on too, because someone asked for it: the engine then takes the spells and
// gives the Disadvantage (SRD page 92), and quick.js says so. Page numbers are from the SRD 5.2.1.

import * as engine from '../../engine/dist/index.js';

const WORN = ['armor', 'weapon', 'ring', 'rod', 'staff', 'wand', 'wondrous'];
/** "You can be attuned to no more than three magic items at a time" (page 206). */
const MOST_ATTUNED = 3;

/**
 * An item as a setup names it: "flame-tongue", "ring-of-resistance:fire" for one of its kinds, or
 * "flame-tongue:greatsword" to say which ordinary weapon or armor it is. "wardens-knotted-spear:2-knots"
 * has knots in its cord already, from fights before this one.
 * @returns {{ item: string, variant?: string, base?: string, knots?: number, problem?: string }} `problem` says what is
 *   wrong with the name, in words
 */
export function itemOf(written, catalog) {
  const [item, ...words] = written.split(':');
  const magic = catalog.magic_items[item];
  if (!magic && !['weapons', 'armor', 'gear', 'tools'].some((table) => catalog[table][item])) return { item, problem: `There is no item called "${item}".` };
  const kinds = (magic?.variants ?? []).map(({ id }) => id);
  const found = { item };
  for (const word of words) {
    const [, knots] = /^(\d+)-knots?$/.exec(word) ?? [];
    if (kinds.includes(word)) found.variant = word;
    else if (magic?.knots && knots) found.knots = Number(knots);
    else if (magic && engine.magicItemBases(catalog, item).includes(word)) found.base = word;
    else return { ...found, problem: `"${word}" isn't a kind of "${item}".` };
  }
  if (kinds.length && !found.variant) return { ...found, problem: `Say which kind of "${item}" it is: ${kinds.map((kind) => `"${item}:${kind}"`).join(', ')}.` };
  return found;
}

/** What to call it: "Flame Tongue (Greatsword)", "Potion of Resistance (Fire)". */
export function itemTitle(written, catalog) {
  const { item, variant = null, base } = itemOf(written, catalog);
  if (!catalog.magic_items[item]) return ['weapons', 'armor', 'gear', 'tools'].map((table) => catalog[table][item]?.name).find(Boolean) ?? item;
  const [{ name }] = engine.carriedItems({ inventory: [{ id: 'i1', item, variant, base, qty: 1, equipped: false, attuned: false, charges_spent: 0 }] }, catalog);
  return name.replace(/^(.*), (\+\d)$/, '$2 $1');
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
  const isMagic = (written) => Number(Boolean(catalog.magic_items[written.split(':')[0]]));
  for (const [written, qty] of Object.entries(carry).sort(([a], [b]) => isMagic(a) - isMagic(b))) {
    const { item, variant, base: said, knots, problem } = itemOf(written, catalog);
    if (problem) throw new Error(problem);
    const magic = catalog.magic_items[item];
    const base = said ?? (magic?.base ? baseFor(magic, build, state, catalog, carry) : null);
    act({ type: 'add_item', item, qty, ...(variant ? { variant } : {}), ...(base ? { base } : {}) });
    const added = state.inventory.findLast((x) => x.item === item && !x.equipped);
    if (added && knots) act({ type: 'set_knots', id: added.id, knots });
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
 * with such a weapon, or is one attack more. Magic armor of no certain type is its own armor made
 * magic, and only adds its bonus. A Shield or armor it hasn't got counts in full (page 255).
 */
export function itemsFor(monster, catalog, carry) {
  const own = monster.actions.filter(({ attack }) => attack).map(({ name }) => name.replace(/ \(.*\)$/, ''));
  const wielded = Object.values(catalog.weapons).filter(({ name }) => own.includes(name));
  let attuned = 0;
  const worn = new Set();
  return Object.entries(carry).map(([written, qty], i) => {
    const { item, variant = null, base, knots, problem } = itemOf(written, catalog);
    const magic = catalog.magic_items[item];
    if (problem) throw new Error(problem);
    if (!magic) throw new Error(`${monster.name} can't carry "${item}". A creature has what its stat block says, and only magic items can be given to it besides.`);
    // "A monster with a class tag after its creature type is considered a member of that class for
    // Attunement purposes" (pages 255 and 256): a Mage can attune to a Robe of the Archmagi.
    const isOne = (id) => monster.creature_type.includes(`(${catalog.classes[id].name})`);
    const fits = magic.attunement && attuned < MOST_ATTUNED && (!magic.attunement_classes.length || magic.attunement_classes.some(isOne))
      && (!magic.attunement_spellcaster || engine.monsterSpells(monster).length > 0);
    if (fits) attuned += 1;
    const kind = ['armor', 'shield'].includes(magic.base?.kind) ? magic.base.kind : null;
    const equipped = WORN.includes(magic.category) && !(kind && worn.has(kind));
    if (kind && equipped) worn.add(kind);
    return { id: `i${i + 1}`, item, base: base ?? monsterBase(magic, monster, wielded, catalog), variant, qty, equipped, attuned: fits, charges_spent: engine.spentAtFirst(magic), ...(knots ? { knots } : {}), notes: '' };
  });
}

function monsterBase(magic, monster, wielded, catalog) {
  if (!magic.base) return null;
  const allowed = engine.magicItemBases(catalog, magic.id);
  if (magic.base.kind === 'armor') {
    const own = allowed.find((id) => monster.gear.split(', ').includes(catalog.armor[id].name));
    // "Any Light, Medium, or Heavy" is for whoever makes the setup to say.
    if (own || allowed.length > 3) return own ?? null;
    return allowed.reduce((a, b) => (catalog.armor[b].base_ac > catalog.armor[a].base_ac ? b : a));
  }
  const held = magic.base.kind === 'ammunition' ? wielded.map(({ id }) => engine.FIRES[id]) : wielded.map(({ id }) => id);
  return held.find((id) => allowed.includes(id)) ?? (allowed.includes('longsword') ? 'longsword' : allowed[0] ?? null);
}

// What a creature can do with the magic items it carries: the powers that take an action, a Bonus
// Action or nothing at all. A Flame Tongue's flames, a bead of a Necklace of Fireballs, a Potion of
// Speed. The items themselves are in content/srd/magic-items.json, and the engine reads them there.
//
// The engine names an item by where it is in someone's bag ("i4"). An option is named by what the
// item is ("item:flame-tongue:flames"), so that a tactics profile can speak of it too, and two of
// the same potions are one option. Page numbers are from the SRD 5.2.1.

import * as engine from '../../engine/dist/index.js';
import { around, context, memberOf, viewOf } from './fight.js';

/** Every power of everything it carries, with what is left of it. */
export const itemPowers = (state, who) =>
  engine.carriedPowers(engine.carrierOf(context(state), memberOf(state, who)), around(state).catalog);

/** What it carries: `{ id, item, qty, equipped }`, for characters and for stat blocks. */
export const inventoryOf = (state, who) => engine.carrierOf(context(state), memberOf(state, who)).inventory;

/**
 * What takes an action, and with Fast Hands the same as a Bonus Action: "Take the Utilize action, or
 * take the Magic action to use a magic item that requires that action" (Thief, page 64). A planted verse
 * isn't an item, though the engine lists it with them.
 */
export const quickly = (state, who, entries) =>
  !viewOf(state, who).rules.includes('fast_hands') ? entries : entries.flatMap((entry) =>
    entry.cost !== 'action' || entry.action.item === 'planted-verse' ? [entry] : [entry, { ...entry, cost: 'bonus_action', label: `${entry.label} as a Bonus Action`, action: { ...entry.action, bonus_action: true } }]);

/** The engine's list of powers that can be used now, each `named` for its option's id. */
export function listedPowers(state, who, { items }) {
  const kinds = new Map(inventoryOf(state, who).map(({ id, item }) => [id, item]));
  const found = new Map();
  for (const entry of items) {
    const { action } = entry;
    const named = `${kinds.get(action.item) ?? action.item}:${action.power}`;
    // Two Flame Tongues are two weapons, but the second of two potions waits for its turn.
    let name = named;
    let isSame = false;
    for (let n = 2; found.has(name); n++) {
      // Scrolls with different spells are different things.
      isSame ||= action.type === 'cast' && found.get(name).action.spell === action.spell;
      name = `${named}-${n}`;
    }
    if (!isSame) found.set(name, { ...entry, named: name });
  }
  return quickly(state, who, [...found.values()]);
}

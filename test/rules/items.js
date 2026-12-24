// Fights with someone who carries magic items, for the tests of those items.

import { createFight, legalOptions, observe, whoDecides } from '../../src/rules/fight.js';
import { calmly, content, onTurnOf, withDice } from './arena.js';

/**
 * The turn of someone who carries these items, facing an enemy.
 * @param {Record<string, number>} carry such as { 'flame-tongue': 1 }
 * @param {object} [options]
 * @param {string} [options.foe] the enemies, such as "ogre D3, zombie D4"
 * @param {string} [options.friends] others at the holder's side
 * @param {string} [options.turn] whose turn it is, when it isn't the holder's
 * @param {(copy: object, get: (id: string) => object) => void} [options.change]
 */
export function carrying(carry, { who = 'fighter', at = 'C3', foe = 'ogre D3', friends = '', turn = who, change, seed = 1, map = 'open-field-20x12' } = {}) {
  const read = (list) => list.split(', ').filter(Boolean).map((text) => ({ use: text.split(' ')[0], at: text.split(' ')[1] }));
  const sides = [{ name: 'left', members: [{ use: who, at, carry }, ...read(friends)] }, { name: 'right', members: read(foe) }];
  return onTurnOf(createFight({ id: 'test', map, sides }, content, seed), turn, change);
}

/** The options whose id begins with these words. */
export const optionsOf = (state, start) => legalOptions(state).filter(({ id }) => id.startsWith(start));

/** Takes the first option that begins with these words. Nobody reacts to it. */
export function use(state, start, ...dice) {
  const [option] = optionsOf(state, start);
  if (!option) throw new Error(`There is no option "${start}": ${legalOptions(state).map(({ id }) => id).join(', ')}`);
  return calmly(dice.length ? withDice(state, ...dice) : state, option);
}

/** The damage that was rolled: "2d6+3 slashing". */
export const rolled = (events) =>
  events.filter(({ type }) => type === 'damage').flatMap(({ parts }) => parts.map(({ type, formula, mods }) => {
    const bonus = mods.reduce((sum, { value }) => sum + value, 0);
    return `${[formula, bonus || null].filter((x) => x && x !== '0').join('+')} ${type}`;
  }));

export const creature = (state, id) => state.encounter.combatants.find((x) => x.id === id);
export const effectsOn = (state, id) => state.encounter.effects.filter(({ target }) => target === id).map(({ condition }) => condition);

/** The next turn of this creature. Everybody else does nothing. */
export function nextTurn(state, id = 'fighter') {
  let now = state;
  do {
    now = use(now, 'end-turn').state;
  } while (!now.over && whoDecides(now) !== id);
  return now;
}

/** What anyone on its side knows of a creature: its AC, Hit Points and so on. */
export const seen = (state, id = 'fighter') => observe(state, creature(state, id).side).creatures.find((x) => x.id === id);

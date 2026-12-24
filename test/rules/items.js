// Fights with someone who carries magic items, for the tests of those items.

import { computePlaySheet } from '../../engine/dist/index.js';
import { applyOption, createFight, legalOptions, observe, whoDecides } from '../../src/rules/fight.js';
import { content, onTurnOf, withDice } from './arena.js';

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

/** Takes an option. Nobody reacts to it or rolls again, except with a word that `wish` finds in the answers. */
export function settle(state, option, wish = /^$/) {
  const done = applyOption(state, option);
  while (['reaction', 'choice'].includes(legalOptions(done.state)[0]?.kind)) {
    const answers = legalOptions(done.state);
    const { state: next, events } = applyOption(done.state, answers.find(({ label }) => wish.test(label)) ?? answers.at(-1));
    done.state = next;
    done.events.push(...events);
  }
  return done;
}

/** Takes the first option that begins with these words. */
export function use(state, start, ...dice) {
  return choose(state, start, {}, ...dice);
}

/** The same, with a choice of the player's, such as where it goes: { area: { point: { x: 3.5, y: 2.5 } } }. */
export function choose(state, start, change, ...dice) {
  const [option] = optionsOf(state, start);
  if (!option) throw new Error(`There is no option "${start}": ${legalOptions(state).map(({ id }) => id).join(', ')}`);
  return settle(dice.length ? withDice(state, ...dice) : state, { ...option, action: { ...option.action, ...change } });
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

/** A character's sheet as it is now, from the engine. */
export function sheet(state, id = 'fighter') {
  const { build, state: now } = state.characters[id];
  return computePlaySheet(build, now, content.catalog);
}

/** What using something did, in short: its saves, damage, conditions, newcomers and costs. */
export function facts(events) {
  const found = {
    saves: [...new Set(events.filter(({ type }) => type === 'save').map(({ who, ability, dc }) => `${who} ${ability} ${dc}`))].sort(),
    damage: rolled(events),
    conditions: events.filter(({ type, gained }) => type === 'condition' && gained).map(({ who, condition }) => `${who} ${condition}`),
    dead: events.filter(({ type, status }) => type === 'status' && status === 'dead').map(({ who }) => who),
    joins: events.filter(({ type }) => type === 'joins').map(({ name }) => name),
    spent: events.filter(({ type }) => type === 'resource').map(({ from, to }) => to - from),
  };
  return Object.fromEntries(Object.entries(found).filter(([, list]) => list.length));
}

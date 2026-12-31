// What the tests of the Wizard's and Sorcerer's spells share: scenes with a mage, taking an option to
// its end, and reading the log.

import assert from 'node:assert/strict';
import { applyOption, legalOptions, viewOf } from '../../src/rules/fight.js';
import { fight, onTurnOf, optionCalled, withDice } from './arena.js';

export const only = (events, type) => events.filter((event) => event.type === type);
export const at = (state, id) => state.encounter.combatants.find((c) => c.id === id);
export const has = (state, id, condition) => viewOf(state, id).conditions.includes(condition);
export const ids = (state) => legalOptions(state).map(({ id }) => id);
export const find = (state, id) => {
  const found = optionCalled(state, id);
  if (!found) assert.fail(`${id} isn't an option. These are: ${ids(state).filter((x) => !x.startsWith('move:')).join(', ')}`);
  return found;
};
const FRESH = { used: { action: false, bonus_action: false, reaction: false }, moved: 0, riders_used: [], features_used: [], attacks_left: 0, extra_movement: 0, cast_this_turn: { slot: false, quickened: false, leveled: false } };
/** Nobody has anything of a class that changes a roll, so that only the spell counts. */
export const plainly = (copy) => {
  for (const { state } of Object.values(copy.characters)) {
    state.heroic_inspiration = false;
    state.uses_spent['bard:bardic-inspiration'] = 5;
  }
};
export const scene = (left, right, who, change = () => {}, setup = {}) =>
  onTurnOf(fight(left, right, setup), who, (copy, get) => {
    plainly(copy);
    change(copy, get);
  });
/** The same fight on this creature's turn, with nothing used yet. */
export const later = (state, who, change = () => {}) =>
  onTurnOf(state, who, (copy, get) => {
    Object.assign(get(who), structuredClone(FRESH));
    change(copy, get);
  });
/** The turn of a witch's familiar, after she spent her Bonus Action to command it (below level 5). */
export const commanded = (state, who, pet, change) => later(take(later(state, who), `feature:witch:command-familiar:${pet}`).state, pet, change);
/** Takes an option and says no to every question, unless `yes` answers it. */
export const take = (state, id, { change = {}, dice, yes = () => false } = {}) => {
  const option = structuredClone(typeof id === 'string' ? find(state, id) : id);
  Object.assign(option.action, change);
  let done = applyOption(dice ? withDice(state, ...dice) : state, option);
  const { events } = done;
  while (done.state.encounter.pending || done.state.asking.length) {
    const options = legalOptions(done.state);
    done = applyOption(done.state, options.find((o) => yes(o, done.state)) ?? options.at(-1));
    events.push(...done.events);
  }
  assert.deepEqual(only(events, 'unexplained-dice'), []);
  return { state: done.state, events };
};
/** Ends turns until it is this creature's. */
export const until = (state, who, options) => {
  const events = [];
  for (let i = 0; i < 12; i++) {
    const done = take(state, 'end-turn', options);
    state = done.state;
    events.push(...done.events);
    if (state.encounter.order[state.encounter.turn] === who) return { state, events };
  }
  throw new Error(`${who} never gets a turn.`);
};
export const formulas = (events) => only(events, 'damage').map(({ parts }) => parts.map(({ formula, type }) => `${formula ?? 0} ${type}`).join(' + '));
export const lost = (events, who) => only(events, 'hp').filter((e) => e.who === who && e.change === 'damage').reduce((sum, { parts }) => sum + parts.reduce((all, { taken }) => all + taken, 0), 0);
export const tough = (...who) => (copy, get) => { for (const id of who) get(id).hp = 500; };
export const slotsSpent = (state, id = 'mage') => state.characters[id].state.spell_slots_spent;
/** Takes an option with other dice each time, until something in particular happens. */
export const takeUntil = (state, id, options, wanted) => {
  for (let first = 1; first <= 20; first++) {
    for (let second = 1; second <= 20; second++) {
      const done = take(state, id, { ...options, dice: [[20, first], [8, (second % 8) + 1], [4, (second % 4) + 1]] });
      if (wanted(done)) return done;
    }
  }
  throw new Error('It never happens.');
};
/** The saving throw, failed or made, whatever the bonus: a natural 1 or 20 for this DC. */
export const FAIL = [20, 1];
export const MAKE = [20, 20];

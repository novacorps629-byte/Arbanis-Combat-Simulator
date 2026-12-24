// Helpers for the tests of the tactics: profiles made for one test, and whole turns.

import { applyOption, observe, whoDecides } from '../../src/rules/fight.js';
import { decide } from '../../src/ai/decide.js';
import { content, fight, onTurnOf } from '../rules/arena.js';

export const styles = ['mindless-undead', 'wolf-pack', 'disciplined-soldiers', 'cowardly-raiders', 'cunning-mastermind'];

/** One of the profiles with some settings changed, or an ordinary one. */
export const like = (name, changes = {}) => ({ ...content.profiles.get(name), ...changes });

/**
 * A fight on its first creature's turn, where each side has a profile: the name of one, or its
 * settings. The profiles come back too, because decide() needs them.
 */
export function scene(left, right, { profiles: [mine, theirs = {}] = [{}], from = content, seed, map, changes } = {}) {
  const profiles = new Map(content.profiles);
  profiles.set('mine', typeof mine === 'string' ? like(mine) : mine);
  profiles.set('theirs', typeof theirs === 'string' ? like(theirs) : theirs);
  const content2 = { ...from, profiles };
  const side = (name, list, profile) => ({
    name, profile, members: list.map((text) => ({ use: text.split(' ')[0], at: text.split(' ')[1] })),
  });
  const sides = [side('left', left, 'mine'), side('right', right, 'theirs')];
  const state = fight([], [], { from: content2, seed, map, changes, sides });
  const [first] = state.encounter.combatants;
  return { state: onTurnOf(state, first.id, undefined, content2), profiles, from: content2 };
}

/** What a creature does until its turn ends, and the state after it. Others' Reactions are left out. */
export function turn({ state, profiles }, tactics) {
  const who = whoDecides(state);
  const { turn: now } = state.encounter;
  const done = [];
  const events = [];
  while (state.encounter.turn === now && !state.over && done.length < 40) {
    const option = decide(state, profiles, tactics);
    if (option.who === who) done.push(option);
    const next = applyOption(state, option);
    events.push(...next.events);
    state = next.state;
  }
  return { done, events, state, ids: done.map(({ id }) => id) };
}

/** Plays a fight to its end with the tactics on both sides. `look` sees each state and choice. */
export function playOut({ state, profiles }, look = () => {}, tactics) {
  const events = [...state.opening];
  let steps = 0;
  while (!state.over) {
    const option = decide(state, profiles, tactics);
    look(state, option);
    const next = applyOption(state, option);
    events.push(...next.events);
    state = next.state;
    if (++steps > 3000) throw new Error('The fight goes on and on.');
  }
  return { state, events };
}

/** The targets of the weapon attacks and spells in a turn. */
export const targetsOf = ({ done }) => done.filter(({ kind }) => kind === 'attack').map(({ target }) => target);
export const seenBy = (state, side = 'left') => (id) => observe(state, side).creatures.find((x) => x.id === id);

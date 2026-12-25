// What the tests of the subclasses outside the SRD share: a fight on someone's turn, with Hit Points
// enough for any hit, and a way to take an option and answer everything that is asked about it.

import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { applyOption, legalOptions, viewOf } from '../../src/rules/fight.js';
import { changed, content, fight, withDice } from './arena.js';

export const hp = (state, id) => viewOf(state, id).hp;
export const has = (state, id, condition) => viewOf(state, id).conditions.includes(condition);
export const get = (state, id) => state.encounter.combatants.find((c) => c.id === id);
export const only = (events, type) => events.filter((event) => event.type === type);
/** What is left of a limited use, such as "superiority-dice". */
export const left = (state, id, name) => {
  const { max, spent } = sheet(state, id).play.uses.find(({ key }) => key.endsWith(`:${name}`));
  return max - spent;
};
export const sheet = (state, id) => {
  const { build, state: now } = state.characters[get(state, id).character];
  return engine.computePlaySheet(build, now, content.catalog);
};

/**
 * The turn of `turn` (else the first of `left`) in a round. Everyone keeps to the order they are
 * named in, nobody has Heroic Inspiration, and the monsters have 500 Hit Points.
 */
export function duel(leftSide, rightSide, { round = 2, turn, change = () => {}, ...setup } = {}) {
  const ids = [...leftSide, ...rightSide].map((text) => text.split(' ')[0]);
  return changed(fight(leftSide, rightSide, setup), (copy, find) => {
    for (const id in copy.characters) copy.characters[id].state.heroic_inspiration = false;
    const { encounter } = copy;
    encounter.order = encounter.combatants.map(({ id }) => id).sort((a, b) => ids.indexOf(a) - ids.indexOf(b));
    encounter.order.forEach((id, i) => { find(id).initiative = 30 - i; });
    encounter.turn = encounter.order.indexOf(turn ?? ids[0]);
    encounter.round = round;
    for (const c of encounter.combatants) if (c.monster) { c.hp = 500; c.max_hp = 500; }
    change(copy, find);
  });
}

/**
 * Takes an option, which can be an id or how one starts, with these dice. `answers` says what to
 * pick when something is asked: part of the question, and part of the option's id. Everything else
 * is declined. `asked` is every question there was.
 */
export function take(state, wanted, { dice = [], answers = {}, change = {} } = {}) {
  const all = typeof wanted === 'string' ? legalOptions(state) : [];
  const option = typeof wanted === 'string' ? all.find(({ id }) => id === wanted) ?? all.find(({ id }) => id.startsWith(wanted)) : wanted;
  assert.ok(option, `${wanted} isn't among: ${all.filter(({ kind }) => kind !== 'move').map(({ id }) => id).join(', ')}`);
  let done = applyOption(dice.length ? withDice(state, ...dice) : state, { ...option, action: { ...option.action, ...change } });
  const events = [...done.events];
  const asked = [];
  for (let i = 0; i < 50; i++) {
    const ways = legalOptions(done.state);
    if (!['choice', 'reaction'].includes(ways[0]?.kind)) break;
    const text = ways.map(({ id, label }) => `${id} ${label}`).join('\n');
    asked.push(text);
    const [, pick] = Object.entries(answers).find(([about]) => text.includes(about)) ?? [];
    const way = pick === undefined ? ways.at(-1) : ways.find(({ id }) => id.includes(pick));
    assert.ok(way, `${pick} isn't among: ${text}`);
    done = applyOption(done.state, way);
    events.push(...done.events);
  }
  assert.deepEqual(only(events, 'unexplained-dice'), []);
  return { state: done.state, events, asked };
}
/** Damage taken between two states. */
export const lost = (before, after, id) => hp(before, id) - hp(after.state ?? after, id);

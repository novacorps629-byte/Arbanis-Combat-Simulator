// Stopping a fight to ask who wants to react (src/rules/moments.js), with made-up moments.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addReaction, addTask, answer, ask, carryOn, doNext, question } from '../../src/rules/moments.js';
import { applyOption, legalOptions, restoreFight, whoDecides, whyNot } from '../../src/rules/fight.js';
import { changed, content, fight, onTurnOf } from './arena.js';

const reaction = (state, who) => state.encounter.combatants.find(({ id }) => id === who).used;
addReaction({
  id: 'shout',
  moment: 'test',
  choices: (state, who, { deaf = [] }) => (reaction(state, who).reaction || deaf.includes(who) ? [] : [{ id: 'loud', label: 'Shout' }]),
  take(work, who, moment) {
    work.act({ type: 'use', id: who, what: 'reaction' });
    if (moment.echo) ask(work, { kind: 'test', deaf: moment.deaf }, { kind: 'say', text: `echo of ${who}` });
  },
});
addTask('say', (work, { text }) => work.events.push({ type: 'said', text }));

const start = () => onTurnOf(fight(['bandit C3', 'wolf C4'], ['zombie D3', 'cultist D4']), 'zombie');
/** Asks about a moment, the way a rule does in the middle of an option. */
const asking = (moment) =>
  changed(start(), (copy) => ask({ state: copy }, moment, { kind: 'say', text: 'after' }));
const said = (events) => events.filter(({ type }) => type === 'said').map(({ text }) => text);

test('everyone who can react is asked in initiative order, from the creature whose turn it is', () => {
  let state = asking({ kind: 'test', deaf: ['wolf'] });
  const { order } = state.encounter;
  const at = order.indexOf('zombie');
  const expected = [...order.slice(at), ...order.slice(0, at)].filter((id) => id !== 'wolf');
  const asked = [];
  let events = [];
  while (question(state)) {
    asked.push(whoDecides(state));
    assert.deepEqual(legalOptions(state).map(({ id }) => id), ['shout:loud', 'decline']);
    // Saving and reading the fight in the middle changes nothing.
    const copy = restoreFight(JSON.parse(JSON.stringify(state)), content);
    const done = applyOption(state, legalOptions(state)[asked.length % 2]);
    assert.deepEqual(applyOption(copy, legalOptions(copy)[asked.length % 2]), done);
    ({ state, events } = done);
  }
  assert.deepEqual(asked, expected);
  assert.deepEqual(said(events), ['after']);
  assert.equal(whoDecides(state), 'zombie');
});

test('a Reaction can be answered by another one before the first thing goes on', () => {
  let state = asking({ kind: 'test', echo: true, deaf: ['wolf', 'bandit'] });
  const all = [];
  while (question(state)) {
    const done = applyOption(state, legalOptions(state)[0]);
    all.push(...said(done.events));
    state = done.state;
  }
  assert.equal(all.at(-1), 'after');
  assert.equal(all.length, 2);
  assert.match(all[0], /^echo of/);
});

test('while someone is being asked, nothing else can be done', () => {
  const state = asking({ kind: 'test' });
  assert.match(whyNot(state, { action: { type: 'next_turn' } })[0], /has to say first/);
  assert.match(whyNot(state, { action: { type: 'react', with: 'sing' } })[0], /isn't one of the choices/);
  assert.match(whyNot(start(), { action: { type: 'react', with: null } })[0], /nothing to react to/);
});

test('nobody is asked when nobody can react, and tasks run last in, first out', () => {
  const work = { state: structuredClone(start()), events: [] };
  doNext(work, { kind: 'say', text: 'second' });
  ask(work, { kind: 'test', deaf: work.state.encounter.order }, { kind: 'say', text: 'first' });
  carryOn(work);
  assert.deepEqual(said(work.events), ['first', 'second']);
  assert.throws(() => addTask('say', answer), /two tasks/);
});

// The tactics of the Ledger-Keeper Patron, Allen's own Warlock subclass.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hero } from '../rules/heroes.js';
import { content, withDice } from '../rules/arena.js';
import { decide } from '../../src/ai/decide.js';
import { applyOption, legalOptions } from '../../src/rules/fight.js';
import { duel, get } from '../rules/duel.js';
import { caster } from '../rules/casters.js';
import { playOut, scene } from './tactics.js';

const steady = { aggression: 0.6, cunning: 0.6, spending: 0.6 };
const keeper = (level) => hero('warlock', level, { wanted: ['ledger-keeper-patron', 'eldritch-blast', 'hex', 'hellish-rebuke', 'hold-person'], name: `ai-ledger-${level}` });
const friend = hero('fighter', 5, { name: 'ai-ledger-friend', wanted: ['defense', 'champion'] });
content.characters.set('ai-ledger-foe', caster('AI Ledger Foe', 'wizard', 9, ['fire-bolt', 'hold-person']));

const choosing = (state) => decide(state, new Map(content.profiles));
const field = (level, { hp, debt, mine = {}, foes = ['ogre G5'], friends = [], foeHp, ledger, ...more } = {}) =>
  duel([`${keeper(level)} C5`, ...friends], foes, { ...more, change: (copy, find) => {
    const { state } = copy.characters[keeper(level)];
    Object.assign(state, mine);
    if (hp) state.hp.current = hp;
    if (debt) state.debt = debt;
    if (ledger) find(keeper(level)).ledger = ledger;
    if (foeHp) find('ogre').hp = foeHp;
  } });
const loan = (kind, die) => ({ loan: { kind, die } });
/** What it does on its turn, by id, up to the end of it. */
const turnOf = (state) => {
  const ids = [];
  for (let i = 0; i < 25; i++) {
    const option = choosing(state);
    if (option.id === 'end-turn') break;
    ids.push(option.id);
    ({ state } = applyOption(state, option));
    if (state.over) break;
  }
  return { ids, state };
};
const answers = (state, id, dice, feature) => {
  const option = legalOptions(state).find((x) => x.id.startsWith(id));
  assert.ok(option, id);
  const next = applyOption(withDice(state, ...dice), option).state;
  assert.ok(legalOptions(next).some(({ label }) => label.includes(feature)), feature);
  return choosing(next).id;
};

test('it borrows A Blow while it is well, and not when paying would leave it near the end', () => {
  const says = (hp) => answers(field(5, { hp }), 'spell:eldritch-blast:ogre', [[20, 2]], 'A Blow');
  assert.equal(says(38), 'use');
  assert.equal(says(8), 'decline');
});

test('it saves a friend from Hold Person with A Reprieve, and not when it is nearly down', () => {
  const says = (hp) => answers(
    field(9, { hp, friends: [`${friend} D5`], foes: ['ai-ledger-foe G5'], turn: 'ai-ledger-foe' }),
    `spell:hold-person:${friend}`, [[20, 1]], 'A Reprieve',
  );
  assert.equal(says(66), 'use');
  assert.equal(says(12), 'decline');
});

test('it pays a cheap loan on its turn, and sells a dear one', () => {
  const cheap = turnOf(field(10, { debt: loan('blow', 1), mine: { pact_slots_spent: 2, uses_spent: { 'warlock:a-spell': 1 } } })).ids;
  assert.ok(cheap.some((id) => id.includes('settle-up')), cheap.join());
  assert.ok(!cheap.some((id) => id.includes('sell-the-debt')), cheap.join());
  const dear = turnOf(field(10, { debt: loan('spell', 5), mine: { pact_slots_spent: 2 } })).ids;
  assert.ok(dear.some((id) => id.includes('sell-the-debt')), dear.join());
});

test('it closes an account while it can still pay for it', () => {
  const { ids, state } = turnOf(field(14, { hp: 70, mine: { pact_slots_spent: 3 }, ledger: { collected: true, account: { total: 8, left: 6 } } }));
  assert.ok(ids.some((id) => id.includes('close-account')), ids.join());
  assert.ok(state.characters[keeper(14)].state.hp.current > 0);
});

test('it opens an account in a hard fight, and not for one ogre that is nearly down', () => {
  const low = { mine: { pact_slots_spent: 2 } };
  // Compound Interest takes a Bonus Action too, and comes first. The account is opened a turn later, while the debt goes on.
  const first = turnOf(field(14, { foes: ['ogre G5', 'ogre J5'], ...low }));
  assert.ok(first.ids.some((id) => id.startsWith('spell:compound-interest') || id.includes('open-account')));
  let { state } = first;
  do state = applyOption(withDice(state, [20, 1]), legalOptions(state).at(-1)).state; while (legalOptions(state)[0].who !== keeper(14));
  assert.ok([...first.ids, ...turnOf(state).ids].some((id) => id.includes('open-account')));
  assert.ok(!turnOf(field(14, { foes: ['ogre G5', 'ogre J5'] })).ids.some((id) => id.includes('open-account')), 'not while it has slots of its own');
  assert.ok(!turnOf(field(14, { foeHp: 5, ...low })).ids.some((id) => id.includes('open-account')));
});

test('whole fights come to an end, with every debt told and none below 1 but for an account', () => {
  for (const [level, seed] of [[3, 1], [6, 2], [11, 3], [14, 4]]) {
    const foes = level < 6 ? ['ogre K5'] : ['ogre K3', 'ogre K8'];
    const { state, events } = playOut(scene([`${keeper(level)} B5`, `${friend} C7`], foes, { profiles: [steady, steady], seed }));
    assert.ok(state.over);
    assert.equal(events.at(-1).type, 'end');
    const { debt } = state.characters[keeper(level)].state;
    if (debt?.loan && !debt.loan.waits) assert.deepEqual([debt.loan.die, debt.loan.called], [6, true]);
    assert.equal(get(state, keeper(level)).ledger?.account, undefined);
  }
});

test('it does not close an account when paying would leave it nearly down', () => {
  const { ids } = turnOf(field(17, { hp: 23, foes: ['fire-giant G5'], mine: { pact_slots_spent: 4 }, ledger: { collected: true, account: { total: 3, left: 6 } } }));
  assert.ok(!ids.some((id) => id.includes('close-account')), ids.join());
});

test('it sells a dear loan before it moves Hex, which would take the Bonus Action every turn', () => {
  const state = field(14, { debt: loan('spell', 5), foes: ['ogre G5', 'troll J5'], mine: { pact_slots_spent: 3, concentration: 'Hex', uses_spent: { 'warlock:a-spell': 1 } } });
  const { ids } = turnOf(state);
  assert.ok(ids.some((id) => id.includes('sell-the-debt')), ids.join());
});

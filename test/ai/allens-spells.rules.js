// The tactics with Allen's own spells of 29 December 2026: Compound Interest, Pins and Needles, Witch's
// Vigil, Catchy Tune, Stillsong and Roots Reclaiming.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../../src/ai/decide.js';
import { effectOf } from '../../src/rules/effects.js';
import { applyOption, legalOptions } from '../../src/rules/fight.js';
import { changed, content, onTurnOf, withDice } from '../rules/arena.js';
import { caster } from '../rules/casters.js';
import { duel, take } from '../rules/duel.js';
import { hero } from '../rules/heroes.js';
import { scene, turn } from './tactics.js';

content.characters.set('ai-lender', caster('AI Lender', 'warlock', 5, ['compound-interest', 'eldritch-blast']));
content.characters.set('ai-pinner', caster('AI Pinner', 'witch', 5, ['pins-and-needles']));
content.characters.set('ai-singer', caster('AI Singer', 'bard', 5, ['catchy-tune', 'roots-reclaiming', 'vicious-mockery']));
content.characters.set('ai-stiller', caster('AI Stiller', 'cleric', 5, ['stillsong', 'sacred-flame']));
const choosing = (state) => decide(state, new Map(content.profiles));
/** What it does on its turn, by id. */
const turnOf = (state) => {
  const ids = [];
  for (let i = 0; i < 25; i++) {
    const option = choosing(state);
    if (option.id === 'end-turn') break;
    ids.push(option.id);
    ({ state } = take(state, option));
    if (state.over) break;
  }
  return ids;
};
/** Ends this turn, with the next save failed. */
const endsTurn = (state) => applyOption(withDice(state, [20, 1]), legalOptions(state).find(({ id }) => id === 'end-turn'));

test('the computer passes a debt and a tune on to an enemy, and never to a friend', () => {
  const FAIL = { dice: [[20, 1]] };
  const start = duel(['ai-singer C5', 'fighter F6'], ['ogre G5', 'bandit H8']);
  const stuck = take(start, 'spell:catchy-tune:ogre', FAIL).state;
  const asks = (state, from) => {
    const { state: next } = endsTurn(onTurnOf(state, from));
    return { ids: legalOptions(next).map(({ id }) => id), picks: choosing(next).id };
  };
  const both = asks(stuck, 'ogre');
  assert.ok(both.ids.includes('use:bandit') && both.ids.includes('use:fighter'));
  assert.equal(both.picks, 'use:bandit');
  const far = asks(changed(stuck, (_, find) => { find('bandit').position = { x: 18, y: 1 }; }), 'ogre');
  assert.ok(!far.ids.includes('use:bandit') && far.ids.includes('use:fighter'));
  assert.equal(far.picks, 'decline');
});

test('it sings a tune where that can jump, and counts Compound Interest among its best', () => {
  const steady = [{ aggression: 0.6, cunning: 0.6, spending: 0.6 }];
  const sung = turn(scene(['ai-singer C5'], ['ogre I5', 'bandit I7', 'bandit H8'], { profiles: steady }));
  assert.ok(sung.done.some(({ id }) => id.startsWith('spell:catchy-tune:')), sung.done.map(({ id }) => id).join());
  const [first] = turn(scene(['ai-lender C5'], ['ogre I5'], { profiles: steady })).done;
  const { score } = [{ label: first.label, score: first.thinking.score }, ...first.thinking.next].find(({ label }) => label.startsWith('Compound'));
  assert.ok(score > 5, `it is worth ${score}`);
});

test('a witch who spends freely casts Pins and Needles, into the hand or a head that concentrates', () => {
  const freely = { profiles: [{ aggression: 0.6, cunning: 0.6, spending: 1 }] };
  const ogre = scene(['ai-pinner C5'], ['ogre I5'], freely);
  const { id, action } = decide(ogre.state, ogre.profiles);
  assert.deepEqual([id, action.choice], ['spell:pins-and-needles:ogre', 'hand']);
  const priest = scene(['ai-pinner C5'], ['ai-stiller I5'], freely);
  const turnFor = (state, who) => onTurnOf(state, who, undefined, priest.from);
  const sung = take(turnFor(priest.state, 'ai-stiller'), 'spell:stillsong').state;
  const other = decide(turnFor(sung, 'ai-pinner'), priest.profiles);
  assert.deepEqual([other.id, other.action.choice], ['spell:pins-and-needles:ai-stiller', 'head']);
});

test('the later pins are counted once, and a later pin doesn\'t promise more of them', () => {
  const start = duel(['ai-pinner C5'], ['ogre I5']);
  const cast = legalOptions(start).find(({ id }) => id === 'spell:pins-and-needles:hand:ogre');
  const does = effectOf(start, cast.action);
  assert.deepEqual([does.keeps, does.pins], [undefined, 9]);
  let { state } = take(start, cast, { dice: [[20, 1]] });
  do ({ state } = take(state, 'end-turn')); while (legalOptions(state)[0].who !== 'ai-pinner');
  const pin = legalOptions(state).find(({ id }) => id.startsWith('spell:again:pins-and-needles:'));
  assert.deepEqual([pin.does.damage.dice, pin.does.keeps, pin.does.pins], [9, undefined, undefined]);
});

test('it pushes a pin in on every later turn', () => {
  const bound = take(duel(['ai-pinner C5', 'fighter D5'], ['ogre K5']), 'spell:pins-and-needles:hand:ogre', { dice: [[20, 1]] }).state;
  let mine = take(bound, 'end-turn').state;
  while (legalOptions(mine)[0].who !== 'ai-pinner') mine = take(mine, 'end-turn').state;
  const pins = turnOf(mine);
  assert.ok(pins.some((id) => id.startsWith('spell:again:pins-and-needles:')), pins.join());
});

test('a Cauldron Witch keeps vigil over a friend who has fallen', () => {
  const witch = hero('witch', 3, { wanted: ['cauldron-witch'], name: 'ai-vigil' });
  const down = duel([`${witch} C5`, 'fighter D5'], ['ogre P5'], { change: (copy) => { copy.characters.fighter.state.hp.current = 0; } });
  const ids = turnOf(down);
  assert.ok(ids.some((id) => id.startsWith('spell:witchs-vigil') || /heal|draught|cure/.test(id)), ids.join());
});

test('it leaves Stillsong and Roots Reclaiming to whoever plays', () => {
  for (const id of ['ai-stiller', 'ai-singer']) {
    const ids = turnOf(duel([`${id} C5`, 'fighter C6'], ['ogre G5', 'bandit G8']));
    assert.ok(!ids.some((x) => /stillsong|roots-reclaiming/.test(x)), ids.join());
  }
});

test('it doesn\'t throw a debt or a doll away for another one', () => {
  const next = (state, id) => {
    let now = take(state, 'end-turn', { dice: [[20, 1]] }).state;
    while (legalOptions(now)[0].who !== id) now = take(now, 'end-turn', { dice: [[20, 1]] }).state;
    return turnOf(now);
  };
  for (const [id, spell] of [['ai-lender', 'spell:compound-interest'], ['ai-pinner', 'spell:pins-and-needles:hand']]) {
    const start = duel([`${id} C5`], ['ogre I5', 'ogre K8']);
    const ids = next(take(start, `${spell}:ogre-1`, { dice: [[20, 1]] }).state, id);
    assert.ok(!ids.some((x) => x.startsWith(spell.split(':').slice(0, 2).join(':'))), ids.join());
  }
});

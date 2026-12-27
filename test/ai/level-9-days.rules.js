// What Allen's test of level 9 adventure days found (27 December 2026): a fight that stopped, and three
// places where the tactics misjudged something.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, observe } from '../../src/rules/fight.js';
import { decide } from '../../src/ai/decide.js';
import { onTurnOf } from '../rules/arena.js';
import { hero, mage } from '../rules/heroes.js';
import { at, FAIL, later, only, take } from '../rules/spell-scenes.js';
import { scene, turn } from './tactics.js';

const MEPHIT = 'cauldron-ice-mephit';
const both = ['fast', 'full'];

/** A Cleric's Spirit Guardians around H6, and an Ice Mephit that was boiled over later. */
const guarded = (place, { profile = 'careful-caster', foe = 'ogre M6', hp = 21 } = {}) => {
  const who = hero('witch', 9, { wanted: ['cauldron-witch'], name: 'pot' });
  mage(9, 'spirit-guardians');
  const made = scene([`${who} A1`, 'mage H6'], [foe], { profiles: [profile, {}] });
  const turnOf = (state, id, change) => onTurnOf(state, id, change, made.from);
  let state = turnOf(made.state, 'mage');
  state = take(state, legalOptions(state).find(({ id }) => id.startsWith('spell:spirit-guardians'))).state;
  state = turnOf(state, who, (copy) => {
    copy.characters[who].state.inventory.push({ id: 'draught', item: 'healing-draught', qty: 1, equipped: false, attuned: false, base: null, variant: null, charges_spent: 0, notes: '' });
  });
  state = take(state, legalOptions(state).find(({ id }) => id.endsWith('boil-over:healing-draught:ice-mephit'))).state;
  state = turnOf(state, MEPHIT, (_, get) => { Object.assign(get(MEPHIT), { position: place, hp, moved: 0 }); });
  return { ...made, state };
};

test('a mephit that dies in Spirit Guardians on its own step is gone, and the fight goes on', () => {
  const { state } = guarded({ x: 3, y: 5 }, { hp: 1 });
  const [step] = legalOptions(state).filter(({ kind, crosses }) => kind === 'move' && crosses);
  const done = take(state, step, { dice: [FAIL] });
  assert.equal(at(done.state, MEPHIT), undefined);
  assert.ok(only(done.events, 'hp').some(({ who, to }) => who === MEPHIT && to === 0));
  assert.ok(legalOptions(done.state).length > 0);
});

test('a mephit goes round Spirit Guardians that came before it did, whatever the profile', () => {
  for (const profile of ['careful-caster', 'killer-ailsa', 'disciplined-soldiers']) {
    for (const tactics of both) {
      const { ids, events } = turn(guarded({ x: 5, y: 1 }, { profile }), tactics);
      assert.ok(ids.some((id) => /^(attack|ability)/.test(id)), `${profile}, ${tactics}: ${ids}`);
      assert.deepEqual(only(events, 'hp').filter(({ who }) => who === MEPHIT), [], `${profile}, ${tactics}: ${ids}`);
    }
  }
});

test('Necrotic damage that did nothing to one Mummy is not tried on another', () => {
  const who = hero('witch', 9, { wanted: ['malefic-witch'], name: 'hexer' });
  const made = scene([`${who} C5`], ['mummy H3', 'mummy H7'], { profiles: ['careful-caster', {}] });
  const start = onTurnOf(made.state, who, undefined, made.from);
  const hex = legalOptions(start).find(({ id }) => id.endsWith('festering-hex:mummy-1'));
  const { state } = take(start, hex, { dice: [FAIL] });
  for (const id of ['mummy-1', 'mummy-2']) assert.deepEqual(observe(state, 'left').creatures.find((x) => x.id === id).stops, ['necrotic'], id);
  for (const tactics of both) {
    const { ids } = turn({ ...made, state: later(state, who) }, tactics);
    assert.ok(!ids.some((id) => /festering-hex|vampiric-touch|blight|inflict-wounds/.test(id)), `${tactics}: ${ids}`);
  }
});

test('Resistance is not taken for Immunity', () => {
  const who = hero('witch', 9, { wanted: ['malefic-witch'], name: 'hexer' });
  const made = scene([`${who} C5`], ['wight H3'], { profiles: ['careful-caster', {}] });
  const start = onTurnOf(made.state, who, undefined, made.from);
  const { state } = take(start, legalOptions(start).find(({ id }) => id.endsWith('festering-hex:wight')), { dice: [FAIL] });
  const { shrugs, stops } = observe(state, 'left').creatures.find(({ id }) => id === 'wight');
  assert.deepEqual([shrugs, stops], [['necrotic'], []]);
});

test('Hypnotic Pattern holds giants for longer than Slow, which they save against every turn', () => {
  const who = hero('witch', 9, { wanted: ['seer', 'hypnotic-pattern', 'slow'], name: 'patterns' });
  const made = scene([`${who} C5`, 'fighter F5'], ['hill-giant M4', 'hill-giant M8', 'hill-giant P4', 'hill-giant P8'], { profiles: ['careful-caster', {}] });
  let state = onTurnOf(made.state, who, undefined, made.from);
  const cast = [];
  while (!cast.length && state.encounter.order[state.encounter.turn] === who) {
    const option = decide(state, made.profiles, 'fast');
    if (option.id.startsWith('spell:')) cast.push(option.action.spell);
    ({ state } = applyOption(state, option));
  }
  assert.deepEqual(cast, ['hypnotic-pattern']);
});

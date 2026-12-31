// Corrections to P08 after an independent review (24 December 2026): the build kit witch and Crann.
// "V4" is witch_build_kit_rules.md V4. Page numbers are the SRD 5.2.1's.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, viewOf, whyNot } from '../../src/rules/fight.js';
import * as engine from '../../engine/dist/index.js';
import { content, fight, onTurnOf, withDice } from './arena.js';

const witch = 'ailsa-kit';
const ids = (state) => legalOptions(state).map(({ id }) => id);
const moveTo = (state, to) => applyOption(state, legalOptions(state).find((o) => o.to === to)).state;
const scene = (left, right, who, change) =>
  onTurnOf(fight(left, right), who, (copy, get) => {
    for (const { state } of Object.values(copy.characters)) state.heroic_inspiration = false;
    change(copy, get);
  });

test('Crann makes an Opportunity Attack with its Beak, never with the spell attack Ill-Wishing (V4, part 5; page 185)', () => {
  const start = scene([`${witch} A1`], ['tough D3'], 'tough', (_, get) => { get('crann').position = { x: 2, y: 1 }; });
  const asked = moveTo(start, 'E3');
  assert.ok(ids(asked).includes('opportunity:Beak'));
  assert.ok(!ids(asked).includes('opportunity:Ill-Wishing'));
  const strike = (attack) => whyNot(asked, { action: { type: 'attack', id: 'crann', attack, target: 'tough', opportunity: true } });
  assert.ok(strike('Ill-Wishing').length > 0);

  // On its own turn it still has it, once she commands it.
  const own = onTurnOf(applyOption(onTurnOf(start, witch), legalOptions(onTurnOf(start, witch)).find(({ id }) => id === 'feature:witch:command-familiar:crann')).state, 'crann');
  assert.ok(legalOptions(own).some(({ action }) => action.attack === 'Ill-Wishing'));
});

test("Magic Resistance helps against her spells, and not against a thrown Sleep Dust (V4, part 6; page 185)", () => {
  const start = scene([`${witch} C3`], ['imp H3'], witch, (copy) => {
    const { inventory } = copy.characters[witch].state;
    inventory.push({ ...inventory[0], id: 'test-dust', item: 'sleep-dust', qty: 1, equipped: false });
  });
  assert.equal(viewOf(start, 'imp').magic_resistance, true);
  const saveAgainst = (wanted) => {
    const option = legalOptions(start).find(wanted);
    return applyOption(withDice(start, [20, 10], [20, 15]), option).events.find(({ type }) => type === 'save');
  };
  assert.equal(saveAgainst(({ id }) => id.includes('sleep-dust')).mode, undefined);
  assert.equal(saveAgainst(({ action, target }) => action.spell === 'vicious-mockery' && target === 'imp').mode, 'advantage');
});

test("the Knotted Cord doesn't need her to see the enemy: V4 names sight for other charms, not for this one", () => {
  const start = scene([`${witch} C3`], ['goblin-warrior D3'], 'goblin-warrior', (_, get) => {
    get('crann').position = { x: 0, y: 11 };
    get('goblin-warrior').hidden = 20;
    get('goblin-warrior').conditions.push('invisible');
  });
  const asked = moveTo(start, 'F3');
  assert.ok(ids(asked).includes('knotted-cord-out:reaction'));
  assert.ok(!ids(asked).some((id) => id.startsWith('opportunity')), 'an Opportunity Attack does need sight');
});

test('a Seer gains 2 charm charges on a Long Rest, up to 3, and all her other uses (V4, parts 7 and 8)', () => {
  const build = content.characters.get(witch);
  const fresh = fight([`${witch} C3`], ['tough H3']).characters[witch].state;
  const act = (state, action) => engine.applyAction(build, state, content.catalog, action).state;
  const left = (state, key) => {
    const { max, spent } = engine.computePlaySheet(build, state, content.catalog).play.uses.find((use) => use.key === key);
    return max - spent;
  };
  const charges = [];
  let state = act(fresh, { type: 'use', key: 'witch:marked-fate' });
  for (let i = 0; i < 3; i++) state = act(state, { type: 'use', key: 'witch:charm-charges' });
  for (let i = 0; i < 3; i++) {
    charges.push(left(state, 'witch:charm-charges'));
    state = act(state, { type: 'long_rest' });
  }
  assert.deepEqual(charges, [0, 2, 3]);
  assert.equal(left(state, 'witch:marked-fate'), 2);
});

test('a witch prepares her Wisdom modifier plus her witch level, and at least 1 (V4, part 3)', () => {
  const wrong = (wisdom, spells) => {
    const build = structuredClone(content.characters.get(witch));
    build.base_scores.wis = wisdom - 2; // Her background adds 2.
    build.choices['class:witch#prepared'] = build.choices['class:witch#prepared'].slice(0, spells);
    return engine.builder.evaluate(build, content.catalog).report.issues.filter(({ choice_key: key }) => key === 'class:witch#prepared').length > 0;
  };
  assert.deepEqual([wrong(17, 6), wrong(17, 5)], [false, true]);
  assert.deepEqual([wrong(14, 5), wrong(14, 6), wrong(14, 4)], [false, true, true]);
  assert.deepEqual([wrong(5, 1), wrong(5, 2)], [false, true]);
});

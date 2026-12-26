// The Path of the Wild Heart (P53), from the sheet Allen checked against the 2024 Player's Handbook on 25
// December 2026. It isn't in the SRD. Each feature is also tested where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { context, legalOptions, viewOf } from '../../src/rules/fight.js';
import { duel, get, has, hp, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const heart = (level, ...more) => hero('barbarian', level, { wanted: ['path-of-the-wild-heart', 'greataxe', ...more], name: `heart-${level}${more.map((x) => `-${x}`).join('')}` });
const RAGE = 'feature:barbarian:rage';
const rage = (state, first, second) => take(state, RAGE, { answers: { 'Rage of the Wilds': first, ...(second ? { 'Power of the Wilds': second } : {}) } }).state;
const budgets = (state, me) => engine.moverOf(state.encounter, context(state), get(state, me), { extra: 0 }).budgets;
const ends = (state, times) => { for (let i = 0; i < times; i++) state = take(state, 'end-turn').state; return state; };

test('Bear: Resistance to everything but Force, Necrotic, Psychic and Radiant, while the Rage lasts', () => {
  const me = heart(3);
  const before = duel([`${me} C3`], ['ogre D3']);
  const resists = (state) => viewOf(state, me).defenses.resistances ?? [];
  assert.equal(resists(before).includes('fire'), false);
  const state = rage(before, 'bear');
  for (const type of ['acid', 'bludgeoning', 'cold', 'fire', 'lightning', 'piercing', 'poison', 'slashing', 'thunder']) assert.ok(resists(state).includes(type), type);
  for (const type of ['force', 'necrotic', 'psychic', 'radiant']) assert.equal(resists(state).includes(type), false, type);
  assert.equal(resists(rage(before, 'wolf')).includes('fire'), false, 'not as a wolf');
  // Without an attack the Rage ends with the turn after it, and the animal with it.
  const later = ends(state, 3);
  assert.deepEqual(later.characters[me].state.active, []);
  assert.equal(resists(later).includes('fire'), false);
});

test('Wolf: its friends have Advantage against an enemy beside it', () => {
  const me = heart(3);
  const blow = (at, form) => {
    const state = ends(rage(duel([`${me} C3`, 'guard D2'], [`ogre ${at}`]), form), 1);
    return take(state, 'attack:Spear:ogre', { dice: [[20, 2], [20, 19]] });
  };
  const won = (done) => hp(done.state, 'ogre') < 500;
  assert.equal(won(blow('D3', 'wolf')), true);
  assert.equal(won(blow('D3', 'bear')), false);
  assert.equal(won(blow('E1', 'wolf')), false, 'the Barbarian is too far from it');
});

test('Eagle: it Dashes and Disengages as it starts to rage, and again as a Bonus Action', () => {
  const me = heart(3);
  const before = duel([`${me} C3`], ['ogre D3']);
  const speed = budgets(before, me).walk;
  const state = rage(before, 'eagle');
  assert.equal(get(state, me).disengaged, true);
  assert.equal(get(state, me).extra_movement, speed);
  assert.equal(get(rage(before, 'bear'), me).disengaged, false);
  assert.equal(legalOptions(rage(before, 'bear')).some(({ id }) => id.endsWith(':eagle')), false);
  const next = ends(take(state, 'attack:Greataxe:ogre').state, 2);
  const again = take(next, 'feature:barbarian:eagle');
  assert.equal(get(again.state, me).disengaged, true);
  assert.equal(get(again.state, me).used.bonus_action, true);
});

test('Aspect of the Wilds: sight, climbing or swimming', () => {
  const look = (id) => { const me = heart(6, id); return duel([`${me} C3`], ['ogre D3']); };
  const owl = look('owl');
  const panther = look('panther');
  const salmon = look('salmon');
  assert.equal(sheet(owl, heart(6, 'owl')).darkvision, (sheet(panther, heart(6, 'panther')).darkvision ?? 0) + 60);
  assert.equal(budgets(panther, heart(6, 'panther')).climb, budgets(panther, heart(6, 'panther')).walk);
  assert.equal(budgets(salmon, heart(6, 'salmon')).swim, budgets(salmon, heart(6, 'salmon')).walk);
});

test('Ram: a Large or smaller creature that it hits falls Prone', () => {
  const me = heart(14);
  const hit = (foe, form) => take(rage(duel([`${me} C3`], [`${foe} D3`]), 'bear', form), `attack:Greataxe:${foe}`, { dice: [[20, 18]] }).state;
  assert.equal(has(hit('ogre', 'ram'), 'ogre', 'prone'), true);
  assert.equal(has(hit('ogre', 'lion'), 'ogre', 'prone'), false);
  assert.equal(has(hit('stone-giant', 'ram'), 'stone-giant', 'prone'), false, 'Huge');
});

test('Lion: an enemy beside it attacks others with Disadvantage', () => {
  const me = heart(14);
  const blow = (form, target) => {
    const state = ends(rage(duel([`${me} C3`, 'guard D2'], ['ogre D3']), 'bear', form), 2);
    const done = take(state, `attack:Greatclub:${target}`, { dice: [[20, 19], [20, 2]] });
    return hp(done.state, target) < hp(state, target);
  };
  assert.equal(blow('lion', 'guard'), false);
  assert.equal(blow('ram', 'guard'), true);
  assert.equal(blow('lion', me), true, 'not against the Barbarian');
});

test('Falcon: it flies while it wears no armor', () => {
  const me = heart(14);
  const before = duel([`${me} C3`], ['ogre D3']);
  assert.equal(budgets(before, me).fly ?? 0, 0);
  const { walk, fly } = budgets(rage(before, 'bear', 'falcon'), me);
  assert.equal(fly, walk);
});

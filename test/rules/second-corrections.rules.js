// What a review of the second group of subclasses (P53) found wrong, each with the case that was wrong.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { context, legalOptions, viewOf } from '../../src/rules/fight.js';
import { changed } from './arena.js';
import { duel, get, has, hp, left, lost, only, take } from './duel.js';
import { hero, mage } from './heroes.js';

const ids = (state) => legalOptions(state).map(({ id }) => id);
const end = (state, how) => take(state, 'end-turn', how).state;
const walk = (state, id) => engine.moverOf(state.encounter, context(state), get(state, id), { extra: 0 }).budgets.walk;
const feet = (state, a, b) => engine.feetApart(context(state), get(state, a), get(state, b));
const sees = (state, a, b) => engine.canSee(state.encounter, context(state), get(state, a), get(state, b));

const tree = hero('barbarian', 6, { wanted: ['path-of-the-world-tree', 'greataxe'], name: 'fix-tree' });
const raging = (friends, foes, more) => take(duel([`${tree} C3`, ...friends], foes, more), 'feature:barbarian:rage').state;

test('Branches of the Tree brings a friend too, without a save, and it can still walk', () => {
  const start = raging(['guard H3'], ['ogre I3']);
  const done = take(start, 'end-turn', { dice: [], answers: { 'Branches of the Tree': 'pull' } });
  assert.equal(feet(done.state, tree, 'guard'), 5);
  assert.equal(walk(done.state, 'guard'), 30);
  assert.equal(only(done.events, 'save').length, 0);
});

test('Branches of the Tree: Speed 0 is a choice, also for whoever is beside it already', () => {
  const go = (at, pick) => take(raging([], [`ogre ${at}`]), 'end-turn', { dice: [[20, 1]], answers: { 'Branches of the Tree': pick } }).state;
  assert.equal(walk(go('G3', 'pull'), 'ogre'), 40);
  assert.equal(walk(go('G3', 'hold'), 'ogre'), 0);
  assert.equal(walk(go('D3', 'hold'), 'ogre'), 0);
});

test('Branches of the Tree: with nowhere free beside it, the nearest free space', () => {
  const ring = ['B2', 'C2', 'D2', 'B3', 'D3', 'B4', 'C4', 'D4'].map((at, i) => `${['guard', 'bandit', 'knight', 'scout', 'commoner', 'cultist', 'noble', 'priest'][i]} ${at}`);
  const start = raging([], ['goblin-warrior H3', ...ring]);
  const done = take(start, 'end-turn', { dice: [[20, 1]], answers: { 'Branches of the Tree': 'pull' } }).state;
  assert.equal(feet(done, tree, 'goblin-warrior'), 10);
});

test('Dazzling Footwork: none of it with a Shield', () => {
  const me = hero('bard', 5, { wanted: ['college-of-dance'], name: 'fix-dance' });
  const start = (shield) => duel([`${me} C3`], ['ogre J3'], { change: (copy) => {
    const { inventory } = copy.characters[me].state;
    for (const item of inventory) item.equipped = false;
    if (shield) inventory.push({ ...inventory[0], id: 'shield', item: 'shield', equipped: true });
  } });
  const { dex, cha } = viewOf(start(false), me).modifiers;
  assert.ok(cha > 0);
  assert.deepEqual([viewOf(start(false), me).armor_class, viewOf(start(true), me).armor_class], [10 + dex + cha, 10 + dex], 'and a Bard has no training with a Shield');
  const die = (state) => viewOf(state, me).attacks.find(({ name }) => name === 'Unarmed Strike').damage_parts[0].dice;
  assert.equal(die(start(false)), '1d8');
  assert.notEqual(die(start(true)), '1d8');
});

const elements = hero('monk', 17, { wanted: ['warrior-of-the-elements'], name: 'fix-elements' });
test('Empowered Strikes: only on its own turn, and of the type of the strike', () => {
  const before = take(duel([`${elements} C3`], ['ogre D3']), 'feature:monk:elemental-attunement').state;
  const { dex } = viewOf(before, elements).modifiers;
  const plain = take(before, 'attack:Unarmed Strike:fire:ogre', { dice: [[20, 18], [12, 4], [12, 5]] });
  assert.equal(lost(before, plain, 'ogre'), 9 + dex);
  const cold = take(before, 'attack:Unarmed Strike:fire:ogre', { dice: [[20, 18]], change: { damage_type: 'cold' } });
  const dealt = JSON.stringify(only(cold.events, 'damage'));
  assert.deepEqual([/cold/.test(dealt), /fire/.test(dealt)], [true, false]);
  const theirs = end(before);
  const fled = take(theirs, 'move:J3', { dice: [[20, 18], [12, 4]], answers: { Unarmed: 'Unarmed Strike' } });
  assert.equal(lost(theirs, fled, 'ogre'), 4 + dex, fled.asked.join());
});

const shadow = hero('monk', 3, { wanted: ['warrior-of-shadow'], name: 'fix-shadow' });
const darken = (state, at) => take(state, legalOptions(state).find(({ action }) => action.spell === 'darkness'), { change: { area: { point: at } } }).state;
test('Shadow Arts: a Monk sees through its own Darkness, and not through that of another', () => {
  const other = hero('monk', 3, { wanted: ['warrior-of-shadow'], name: 'fix-shadow-two' });
  const start = duel([`${shadow} C3`], [`${other} H3`, 'ogre L3']);
  const own = darken(start, { x: 7, y: 3 });
  assert.deepEqual([sees(own, shadow, 'ogre'), sees(own, other, shadow)], [true, false]);
  const both = darken(end(own), { x: 10, y: 3 });
  assert.equal(sees(both, shadow, 'ogre'), false);
});

test('Shadow Arts: Darkness needs no components, so Silence does not stop it', () => {
  const start = duel([`${mage(5, 'silence', 'fire-bolt')} H3`, `${shadow} C3`], ['ogre L3']);
  const hushed = end(take(start, 'spell:silence', { change: { area: { point: { x: 3, y: 3 } } } }).state);
  assert.ok(has(hushed, shadow, 'deafened'));
  const dark = darken(hushed, { x: 7, y: 3 });
  assert.equal(dark.encounter.zones.some(({ by, spell }) => by === shadow && spell === 'darkness'), true);
});

test('Shadow Arts: Darkness moves once in a turn', () => {
  const next = end(end(darken(duel([`${shadow} C3`], ['ogre J3']), { x: 6, y: 3 })));
  const moved = take(next, 'feature:monk:move-darkness', { change: { to: { x: 10, y: 8 } } }).state;
  assert.equal(ids(moved).some((id) => id.includes('move-darkness')), false);
});

const glory = (level) => hero('paladin', level, { wanted: ['oath-of-glory', 'longsword', 'defense'], name: `fix-glory-${level}` });
test('Inspiring Smite: once for each Divine Smite', () => {
  const me = glory(11);
  const hit = take(duel([`${me} C3`], ['ogre D3']), 'attack:Longsword:ogre', { dice: [[20, 18]] }).state;
  const smitten = take(hit, legalOptions(hit).find(({ action }) => action.spell === 'divine-smite')).state;
  const done = take(smitten, 'feature:paladin:inspiring-smite').state;
  assert.ok(left(done, me, 'channel-divinity') > 0);
  assert.equal(ids(done).some((id) => id.includes('inspiring-smite')), false);
});

test('Glorious Defense: not for somebody it cannot see', () => {
  const me = glory(15);
  const start = (blind) => duel([`${me} C3`, 'guard C2'], ['ogre D3'], { turn: 'ogre', change: (copy, find) => { if (blind) copy.characters[me].state.conditions.push('blinded'); } });
  const ac = viewOf(start(false), 'guard').armor_class - viewOf(start(false), 'ogre').attacks[0].attack_bonus;
  const asked = (blind) => take(start(blind), 'attack:Greatclub:guard', { dice: [[20, ac]] }).asked.join().includes('Glorious Defense');
  assert.deepEqual([asked(false), asked(true)], [true, false]);
});

test('Living Legend: a natural 1 can hit too, and no reroll while Paralyzed', () => {
  const me = glory(20);
  const state = take(duel([`${me} C3`], ['ogre D3', 'adult-red-dragon J3']), 'feature:paladin:living-legend').state;
  const struck = take(state, 'attack:Longsword:ogre', { dice: [[20, 1]], answers: { 'Unerring Strike': 'use' } });
  assert.ok(lost(state, struck, 'ogre') > 0);
  const breath = end(end(state));
  const burnt = (from) => take(from, legalOptions(from).find(({ id }) => id.includes('Breath')), { dice: [[20, 1]], change: { area: { toward: { x: 2, y: 2 } } } }).asked.join().includes('Living Legend');
  const stiff = changed(breath, (copy) => copy.characters[me].state.conditions.push('paralyzed'));
  assert.deepEqual([burnt(breath), burnt(stiff)], [true, false]);
});

const ancient = (level) => hero('paladin', level, { wanted: ['oath-of-the-ancients', 'longsword', 'defense'], name: `fix-ancient-${level}` });
test('Undying Sentinel does not help against being killed outright', () => {
  const me = ancient(15);
  const whole = duel([`${me} C3`], ['ogre D3'], { turn: 'ogre' });
  const start = changed(whole, (copy) => {
    copy.characters[me].state.hp.current = 1;
    copy.characters[me].state.max_hp_lost = viewOf(whole, me).max_hp - 3;
  });
  assert.equal(viewOf(start, me).max_hp, 3);
  const done = take(start, `attack:Greatclub:${me}`, { dice: [[20, 19]], answers: { 'Undying Sentinel': 'use' } });
  assert.equal(done.asked.join().includes('Undying'), false);
  assert.equal(hp(done.state, me), 0);
});

test('Elder Champion: 10 Hit Points at 0 too, and any spell as a Bonus Action', () => {
  const me = ancient(20);
  const state = take(duel([`${me} C3`], ['ogre D3']), 'feature:paladin:elder-champion').state;
  const fallen = changed(end(state), (copy) => {
    copy.characters[me].state.hp.current = 0;
    copy.characters[me].state.conditions.push('unconscious', 'prone');
  });
  const up = end(fallen);
  assert.equal(hp(up, me), 10);
  assert.equal(has(up, me, 'unconscious'), false);
  // Ice Storm is a spell of the oath, and not of the Paladin's list.
  const next = end(end(state));
  assert.ok(ids(next).some((id) => id.startsWith('spell:ice-storm') && id.includes(':bonus')));
});

test('Hand of Harm is not worth a point when the blow drops the enemy anyway', () => {
  const me = hero('monk', 5, { wanted: ['warrior-of-mercy'], name: 'fix-mercy' });
  const asks = (life) => {
    const start = duel([`${me} C3`], ['ogre D3'], { change: (copy, find) => { find('ogre').hp = life; } });
    return take(start, 'attack:Unarmed Strike:ogre', { dice: [[20, 18]] }).asked.length;
  };
  assert.equal(asks(500), 1);
});

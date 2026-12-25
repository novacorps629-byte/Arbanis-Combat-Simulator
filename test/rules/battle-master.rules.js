// The Battle Master (P50), from the sheet Allen checked against the 2024 Player's Handbook on 25
// December 2026. It isn't in the SRD. Every maneuver is tested, also where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, createFight, legalOptions, observe, viewOf } from '../../src/rules/fight.js';
import { content } from './arena.js';
import { duel, get, has, hp, left, lost, only, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const master = (level, ...maneuvers) => hero('fighter', level, { wanted: ['battle-master', 'greatsword', 'longbow', 'defense', ...maneuvers], name: `master-${level}-${maneuvers.join('-')}` });
const SWORD = 'attack:Greatsword:ogre';
/** A hit for 6 + Strength, and then the Superiority Die shows 5. */
const HIT = [[20, 15], [6, 3], [6, 3], [8, 5]];
const DIE = 'superiority-dice';
const ids = (state) => legalOptions(state).map(({ id }) => id);

/** A hit with one maneuver on the Ogre, whose save shows `d20`. */
const hits = (maneuver, d20, { level = 3, foes = ['ogre D3'], answers = {}, friends = ['guard D2'], dice = HIT, ...setup } = {}) => {
  const me = master(level, maneuver);
  const before = duel([`${me} C3`, ...friends], foes, setup);
  const done = take(before, SWORD, { dice: [...dice, ...(d20 ? [[20, d20]] : [])], answers: { ...answers, 'use Maneuver ': maneuver.replaceAll('-', '_') } });
  return { me, before, ...done, dealt: lost(before, done, 'ogre') };
};
const str = (state, id) => viewOf(state, id).modifiers.str;

test('Combat Superiority: the dice and the maneuvers at each level', () => {
  const table = { 3: [4, 3], 6: [4, 3], 7: [5, 5], 10: [5, 7], 15: [6, 9], 20: [6, 9] };
  for (const [level, [dice, known]] of Object.entries(table)) {
    const me = master(Number(level));
    const state = duel([`${me} C3`], ['ogre D3']);
    const { rules, play } = sheet(state, me);
    const pool = play.uses.find(({ key }) => key.endsWith(`:${DIE}`));
    assert.equal(pool.max, dice, `dice at ${level}`);
    assert.equal(rules.filter((rule) => rule.startsWith('maneuver_')).length, known, `maneuvers at ${level}`);
  }
});

test('Combat Superiority: a d8, a d10 from level 10 and a d12 from level 18', () => {
  // A turn whose free d8 of Relentless is already used.
  const change = (copy, find) => { for (const c of copy.encounter.combatants) if (c.character) find(c.id).features_used = ['relentless-maneuver']; };
  for (const [level, sides] of [[3, 8], [10, 10], [18, 12]]) {
    const me = master(level, 'rally');
    const before = duel([`${me} C3`, 'guard D2'], ['ogre D3'], { change });
    const rally = ids(before).find((id) => id.includes(':rally:guard'));
    const { state } = take(before, rally, { dice: [[sides, sides]] });
    assert.equal(viewOf(state, 'guard').temp_hp, sides + Math.floor(level / 2), `level ${level}`);
  }
});

test('Trip Attack: the die in damage, and Prone on a failed Strength save', () => {
  const failed = hits('trip-attack', 2);
  assert.equal(failed.dealt, 6 + str(failed.before, failed.me) + 5);
  assert.equal(has(failed.state, 'ogre', 'prone'), true);
  assert.equal(left(failed.state, failed.me, DIE), 3);
  const { save: [save] } = { save: only(failed.events, 'save') };
  const { proficiency_bonus: bonus, modifiers } = viewOf(failed.before, failed.me);
  assert.equal(save.dc, 8 + bonus + Math.max(modifiers.str, modifiers.dex));
  assert.equal(has(hits('trip-attack', 20).state, 'ogre', 'prone'), false);
});

test('a maneuver is offered only after a hit, and only with a die left', () => {
  const me = master(3, 'trip-attack');
  const before = duel([`${me} C3`], ['ogre D3']);
  assert.equal(take(before, SWORD, { dice: [[20, 2]] }).asked.length, 0);
  const empty = duel([`${me} C3`], ['ogre D3'], { change: (copy) => { copy.characters[me].state.uses_spent = { [`fighter:${DIE}`]: 4 }; } });
  assert.equal(left(empty, me, DIE), 0);
  assert.equal(take(empty, SWORD, { dice: HIT.slice(0, 3) }).asked.length, 0);
  const declined = take(before, SWORD, { dice: HIT.slice(0, 3) });
  assert.equal(declined.asked.length, 1);
  assert.equal(left(declined.state, me, DIE), 4);
});

test('Trip Attack and Pushing Attack leave out anyone larger than Large', () => {
  for (const maneuver of ['trip-attack', 'pushing-attack']) {
    const me = master(3, maneuver);
    const { asked } = take(duel([`${me} C3`], ['hill-giant D3']), 'attack:Greatsword:hill-giant', { dice: HIT.slice(0, 3) });
    assert.equal(asked.join().includes(maneuver.replace('-', '_')), false);
  }
});

test('Pushing Attack: 15 feet away on a failed Strength save', () => {
  const failed = hits('pushing-attack', 2);
  assert.equal(get(failed.state, 'ogre').position.x, 6);
  assert.equal(get(hits('pushing-attack', 20).state, 'ogre').position.x, 3);
});

test('Menacing Attack: Frightened until the end of the next turn', () => {
  const failed = hits('menacing-attack', 2);
  assert.equal(has(failed.state, 'ogre', 'frightened'), true);
  assert.equal(has(hits('menacing-attack', 20).state, 'ogre', 'frightened'), false);
  let { state } = failed;
  const pass = () => { ({ state } = take(state, 'end-turn')); };
  pass(); pass(); pass(); // back to its own turn
  assert.equal(has(state, 'ogre', 'frightened'), true);
  pass();
  assert.equal(has(state, 'ogre', 'frightened'), false);
});

test('Goading Attack: Disadvantage against anyone else', () => {
  const { state, me } = hits('goading-attack', 2);
  const turn = take(take(state, 'end-turn').state, 'end-turn').state;
  const modeAt = (from, target) => only(take(from, `attack:Greatclub:${target}`).events, 'attack')[0].mode;
  assert.equal(modeAt(turn, 'guard'), 'disadvantage');
  assert.notEqual(modeAt(turn, me), 'disadvantage');
  const saved = hits('goading-attack', 20);
  assert.notEqual(modeAt(take(take(saved.state, 'end-turn').state, 'end-turn').state, 'guard'), 'disadvantage');
});

test('Distracting Strike: Advantage for the next attack by someone else', () => {
  const { state, me } = hits('distracting-strike', null, { level: 5 });
  const again = only(take(state, SWORD).events, 'attack')[0];
  assert.equal(again.mode, undefined, 'not for its own');
  const guard = take(state, 'end-turn').state;
  const first = take(guard, 'attack:Spear:ogre');
  assert.equal(only(first.events, 'attack')[0].mode, 'advantage');
  assert.equal(first.state.encounter.marks.some(({ kind, by }) => kind === 'advantage_against' && by === me), false);
});

test('Disarming Attack: a failed Strength save drops something', () => {
  assert.equal(only(hits('disarming-attack', 2).events, 'drops').length, 1);
  assert.equal(only(hits('disarming-attack', 20).events, 'drops').length, 0);
});

test('Maneuvering Attack: an ally spends its Reaction to move up to half its Speed', () => {
  const { state, before } = hits('maneuvering-attack', null, { answers: { 'use Maneuvering Attack': 'guard', 'to B1': 'B1' } });
  assert.equal(get(before, 'guard').used.reaction, false);
  assert.equal(get(state, 'guard').used.reaction, true);
  assert.notDeepEqual(get(state, 'guard').position, get(before, 'guard').position);
  assert.equal(get(state, 'guard').moved, 0, 'not of its own movement');
});

test('Sweeping Attack: the die goes to a second creature beside the first, if the roll hits it', () => {
  const two = (d20) => {
    const me = master(3, 'sweeping-attack');
    const before = duel([`${me} C3`], ['guard D3', 'knight D2']);
    const done = take(before, 'attack:Greatsword:guard', { dice: [[20, d20], ...HIT.slice(1)], answers: { 'use Maneuver': 'sweeping_attack' } });
    return { ...done, first: lost(before, done, 'guard'), second: lost(before, done, 'knight'), bonus: str(before, me) };
  };
  const both = two(19);
  assert.equal(both.first, 6 + both.bonus);
  assert.equal(both.second, 5);
  const me = master(3, 'sweeping-attack');
  const before = duel([`${me} C3`], ['guard D3', 'knight D2']);
  const { armor_class: ac } = viewOf(before, 'knight');
  const { attack_bonus: bonus } = viewOf(before, me).attacks.find(({ name }) => name === 'Greatsword');
  const low = take(before, 'attack:Greatsword:guard', { dice: [[20, ac - bonus - 1], ...HIT.slice(1, 3)] });
  assert.equal(only(low.events, 'attack')[0].hit, true);
  assert.equal(low.asked.join().includes('sweeping_attack'), false);
});

test('Precision Attack: a die on a missed attack roll', () => {
  const me = master(3, 'precision-attack');
  const before = duel([`${me} C3`], ['ogre D3']);
  const roll = (die) => take(before, SWORD, { dice: [[20, 5], [8, die], [6, 3], [6, 3]], answers: { 'Precision Attack': 'use' } });
  const { attack_bonus: bonus } = viewOf(before, me).attacks.find(({ name }) => name === 'Greatsword');
  const needs = viewOf(before, 'ogre').armor_class - 5 - bonus;
  assert.ok(needs > 1);
  const hit = roll(needs);
  assert.equal(only(hit.events, 'attack')[0].hit, true);
  assert.equal(lost(before, hit, 'ogre'), 6 + str(before, me));
  const miss = roll(needs - 1);
  assert.equal(only(miss.events, 'attack')[0].hit, false);
  assert.equal(left(miss.state, me, DIE), 3);
});

test('one maneuver at most with each attack', () => {
  const me = master(3, 'precision-attack', 'trip-attack');
  const before = duel([`${me} C3`], ['ogre D3']);
  const { asked, state } = take(before, SWORD, { dice: [[20, 5], [8, 8], [6, 3], [6, 3]], answers: { 'Precision Attack': 'use', 'use Maneuver': 'trip' } });
  assert.equal(asked.length, 1);
  assert.equal(left(state, me, DIE), 3);
});

test('Feinting Attack: Advantage and the die on the next attack, and no other maneuver with it', () => {
  const me = master(3, 'feinting-attack', 'trip-attack');
  const before = duel([`${me} C3`], ['ogre D3']);
  const { state } = take(before, ids(before).find((id) => id.includes(':feinting-attack:')));
  assert.equal(get(state, me).used.bonus_action, true);
  assert.equal(left(state, me, DIE), 3);
  const done = take(state, SWORD, { dice: [[20, 15], [20, 3], [6, 3], [6, 3], [8, 5]] });
  assert.equal(only(done.events, 'attack')[0].mode, 'advantage');
  assert.equal(lost(before, done, 'ogre'), 6 + 5 + str(before, me));
  assert.equal(done.asked.length, 0);
  assert.equal(ids(duel([`${me} C3`], ['ogre M9'])).some((id) => id.includes(':feinting-attack:')), false, 'only within 5 feet');
});

test('Evasive Footwork: Disengage, and the die on its AC until its next turn', () => {
  const me = master(3, 'evasive-footwork');
  const before = duel([`${me} C3`], ['ogre D3']);
  const { state } = take(before, ids(before).find((id) => id.endsWith(':evasive-footwork')), { dice: [[8, 6]] });
  assert.equal(get(state, me).disengaged, true);
  assert.equal(viewOf(state, me).armor_class, viewOf(before, me).armor_class + 6);
  const next = take(take(state, 'end-turn').state, 'end-turn').state;
  assert.equal(viewOf(next, me).armor_class, viewOf(before, me).armor_class);
});

test('Lunging Attack: a Dash, and the die after 5 feet straight at the target', () => {
  const me = master(3, 'lunging-attack');
  const before = duel([`${me} C3`], ['ogre H3']);
  const lunged = take(before, ids(before).find((id) => id.endsWith(':lunging-attack'))).state;
  assert.equal(get(lunged, me).extra_movement, 30);
  const near = take(lunged, 'move:G3').state;
  const done = take(near, SWORD, { dice: HIT });
  assert.equal(lost(before, done, 'ogre'), 6 + 5 + str(before, me));
  const beside = duel([`${me} C3`], ['ogre D3']);
  const still = take(beside, ids(beside).find((id) => id.endsWith(':lunging-attack'))).state;
  assert.equal(lost(still, take(still, SWORD, { dice: HIT.slice(0, 3) }), 'ogre'), 6 + str(before, me), 'not without moving');
});

test('Rally: Temporary Hit Points for an ally within 30 feet', () => {
  const me = master(5, 'rally');
  const before = duel([`${me} C3`, 'guard D2', 'knight M9'], ['ogre D3']);
  assert.deepEqual(ids(before).filter((id) => id.includes(':rally:')).map((id) => id.split(':').at(-1)), ['guard']);
  const { state } = take(before, ids(before).find((id) => id.includes(':rally:guard')), { dice: [[8, 6]] });
  assert.equal(viewOf(state, 'guard').temp_hp, 6 + 2);
});

test('Bait and Switch: the two change places, and one gains the die on its AC', () => {
  const me = master(3, 'bait-and-switch');
  const before = duel([`${me} C3`, 'guard D2'], ['ogre D3']);
  const done = take(before, ids(before).find((id) => id.includes(':bait-and-switch:guard')), { dice: [[8, 4]], answers: { 'Bait and Switch': 'guard' } });
  assert.deepEqual(get(done.state, me).position, get(before, 'guard').position);
  assert.deepEqual(get(done.state, 'guard').position, get(before, me).position);
  assert.equal(viewOf(done.state, 'guard').armor_class, viewOf(before, 'guard').armor_class + 4);
  assert.equal(get(done.state, me).moved, 5);
});

test("Commander's Strike: an ally attacks with its Reaction, in place of one attack", () => {
  const me = master(5, 'commanders-strike');
  const before = duel([`${me} C3`, 'guard D2'], ['ogre D3']);
  const done = take(before, ids(before).find((id) => id.includes(':commanders-strike:guard')), { dice: [[20, 15], [6, 3], [8, 5]], answers: { "Commander's Strike": 'ogre' } });
  assert.equal(only(done.events, 'attack')[0].who, 'guard');
  assert.equal(get(done.state, 'guard').used.reaction, true);
  assert.equal(get(done.state, me).attacks_left, 1);
  assert.equal(lost(before, done, 'ogre'), 3 + 5 + str(before, 'guard'));
});

test('Riposte: a melee attack back after a miss, with the die', () => {
  const me = master(3, 'riposte');
  const before = duel([`${me} C3`], ['ogre D3'], { turn: 'ogre' });
  const done = take(before, `attack:Greatclub:${me}`, { dice: [[20, 2], ...HIT], answers: { Riposte: 'Greatsword' } });
  assert.equal(lost(before, done, 'ogre'), 6 + 5 + str(before, me));
  assert.equal(get(done.state, me).used.reaction, true);
  assert.equal(take(before, `attack:Greatclub:${me}`, { dice: [[20, 19]] }).asked.join().includes('Riposte'), false, 'not after a hit');
});

test('Parry: less damage from a melee attack', () => {
  const me = master(3, 'parry');
  const before = duel([`${me} C3`], ['ogre D3'], { turn: 'ogre' });
  const blow = (answers, dice) => lost(before, take(before, `attack:Greatclub:${me}`, { dice, answers }), me);
  const full = blow({}, [[20, 19], [8, 5], [8, 5]]);
  const { modifiers } = viewOf(before, me);
  assert.equal(blow({ Parry: 'use' }, [[20, 19], [8, 5], [8, 5], [8, 3]]), full - 3 - Math.max(modifiers.str, modifiers.dex));
});

test('Ambush: the die on an Initiative roll', () => {
  const me = master(3, 'ambush');
  const asked = createFight({ id: 'ambush', map: 'open-field-20x12', sides: [
    { id: 'left', members: [{ use: me, at: 'C3' }] }, { id: 'right', members: [{ use: 'ogre', at: 'D3' }] },
  ] }, content, 1);
  const answer = (id) => {
    let state = asked;
    for (let i = 0; i < 9; i++) {
      const ways = legalOptions(state);
      if (!['choice', 'reaction'].includes(ways[0]?.kind)) break;
      const about = ways.some(({ id: way, label }) => `${way} ${label}`.includes('Ambush'));
      ({ state } = applyOption(state, (about && ways.find((way) => way.id.includes(id))) || ways.at(-1)));
    }
    return state;
  };
  const [used, declined] = [answer('use'), answer('decline')];
  const more = get(used, me).initiative - get(declined, me).initiative;
  assert.ok(more >= 1 && more <= 8, `${more}`);
  assert.equal(left(used, me, DIE), 3);
  assert.equal(left(declined, me, DIE), 4);
});

test('Know Your Enemy: what hurts a creature and what does not, once per Long Rest or for a die', () => {
  const me = master(7);
  const before = duel([`${me} C3`], ['iron-golem H3']);
  const seen = (state) => observe(state, 'left').creatures.find(({ id }) => id === 'iron-golem');
  assert.equal((seen(before).immuneTo ?? []).length, 0);
  const { state } = take(before, ids(before).find((id) => id.endsWith(':know-your-enemy:iron-golem')));
  assert.ok(seen(state).immuneTo.includes('poisoned'));
  assert.equal(left(state, me, 'know-your-enemy'), 0);
  const restored = take(state, ids(state).find((id) => id.includes(':know-your-enemy-die'))).state;
  assert.equal(left(restored, me, 'know-your-enemy'), 1);
  assert.equal(left(restored, me, DIE), 4);
});

test('Relentless: a free d8 once per turn from level 15', () => {
  const first = hits('trip-attack', 20, { level: 15 });
  assert.equal(left(first.state, first.me, DIE), 6);
  const second = take(first.state, SWORD, { dice: [[20, 15], [6, 3], [6, 3], [10, 9], [20, 20]], answers: { 'use Maneuver': 'trip' } });
  assert.equal(lost(first.state, second, 'ogre'), 6 + 9 + str(first.before, first.me));
  assert.equal(left(second.state, first.me, DIE), 5);
  assert.equal(hp(second.state, first.me), hp(first.state, first.me));
});

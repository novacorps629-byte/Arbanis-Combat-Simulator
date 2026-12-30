// The Warrior of the Blood Hawk, Allen's own Monk subclass, from the outline as revised on 29 December
// 2026. Every feature is tested, also where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { changed, content } from './arena.js';
import { caster } from './casters.js';
import { duel, get, hp, lost, only, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const hawk = (level) => hero('monk', level, { wanted: ['warrior-of-the-blood-hawk'], background: 'soldier', bonus: { dex: 2, con: 1 }, scores: { dex: 15, wis: 14, con: 13, str: 12, int: 10, cha: 8 }, name: `hawk-${level}` });
const friend = hero('fighter', 5, { name: 'friend', wanted: ['defense', 'champion'] });
content.characters.set('burner', caster('Burner', 'wizard', 9, ['fire-bolt', 'scorching-ray', 'fireball', 'fear', 'magic-missile']));

const WIND = 'use Into the Wind';
const ANSWER = 'use Answer in Kind';
const TALON = 'use Talon Strike';
const FLIES = { [WIND]: 'yes' };
const STEP = 'feature:monk:step-of-the-wind';
const FLURRY = 'feature:monk:flurry-of-blows';
const CLUB = `attack:Greatclub:${friend}`;
/** An ogre's hit for 2d8 + 4. */
const BLOW = [[20, 18], [8, 5], [8, 5]];
const CRITICAL = [[20, 20], [8, 5], [8, 5], [8, 5], [8, 5]];
const PLAIN = { rolls: [], abilities: [], dice: null, bonus: 0, sign: 'add', mode: null, against: false, ac: 0, ac_min: null, speed: 0 };
const ids = (state) => legalOptions(state).map(({ id }) => id);
const asks = (done, text) => done.asked.filter((x) => x.includes(text));
const wis = (state, id) => viewOf(state, id).modifiers.wis;
const spot = (state, id) => { const { x, y } = get(state, id).position; return `${String.fromCharCode(65 + x)}${y + 1}`; };
/** An ogre's turn, with a friend beside it and the monk somewhere. */
const threatened = (level, at, { foes = ['ogre I5'], ally = 'H5', ...setup } = {}) => duel([`${hawk(level)} ${at}`, `${friend} ${ally}`], foes, { turn: foes[0].split(' ')[0], ...setup });

test('its features come at levels 3, 6, 11 and 17', () => {
  const at = { hold_the_nest: 3, into_the_wind: 3, answer_in_kind: 3, stoop: 6, talon_strike: 6, advanced_into_the_wind: 11, master_of_the_nest: 17 };
  for (const level of [3, 5, 6, 10, 11, 16, 17, 20]) {
    const { rules } = sheet(duel([`${hawk(level)} C3`], ['ogre D3']), hawk(level));
    for (const [rule, from] of Object.entries(at)) assert.equal(rules.includes(rule), level >= from, `${rule} at ${level}`);
  }
});

// --- Hold the Nest -------------------------------------------------------------------------------

test('Hold the Nest: the monk and an ally within 5 feet, or 10 feet at level 17', () => {
  const against = (state, id) => [...viewOf(state, id).save_against ?? []].sort();
  const nest = ['frightened', 'grappled', 'prone'];
  for (const [level, ally, holds] of [[3, 'D3', true], [3, 'E3', false], [16, 'E3', false], [17, 'E3', true], [17, 'F3', false]]) {
    const me = hawk(level);
    const state = duel([`${me} C3`, `${friend} ${ally}`], ['ogre J3']);
    for (const id of [me, friend]) assert.deepEqual(against(state, id), holds ? nest : [], `${id} at level ${level}, ally at ${ally}`);
    assert.deepEqual(against(state, 'ogre'), []);
  }
  const alone = duel([`${hawk(3)} C3`], ['ogre D3']);
  assert.deepEqual(against(alone, hawk(3)), [], 'an enemy beside it is no ally');
  // Two allies beside each other are no nest, when the monk is elsewhere.
  const apart = duel([`${hawk(3)} C3`, `${friend} H3`, 'guard H4'], ['ogre J8']);
  assert.deepEqual(against(apart, friend), []);
});

test('Hold the Nest: Advantage on the save against the Fear spell, and none against a Fireball', () => {
  const modeOf = (spell, ally) => {
    const me = hawk(3);
    const before = duel([`${me} C3`, `${friend} ${ally}`], ['burner H3'], { turn: 'burner' });
    const { events } = take(before, `spell:${spell}`, { change: spell === 'fear' ? { area: { toward: { x: 3, y: 3 } } } : { area: { point: { x: 3, y: 3 } } } });
    const save = only(events, 'save').find(({ who }) => who === me);
    assert.ok(save, spell);
    return save.mode;
  };
  assert.equal(modeOf('fear', 'C4'), 'advantage');
  assert.notEqual(modeOf('fireball', 'C4'), 'advantage');
});

// --- Into the Wind -------------------------------------------------------------------------------

test('Into the Wind: it goes to the ally and takes the hit, less a die, Wisdom and its level', () => {
  for (const [level, sides] of [[3, 6], [5, 8], [11, 10], [17, 12]]) {
    const me = hawk(level);
    const before = threatened(level, 'E5');
    const done = take(before, CLUB, { dice: [...BLOW, [sides, 1]], answers: FLIES });
    assert.equal(asks(done, WIND).length, 1);
    assert.equal(lost(before, done, friend), 0);
    assert.equal(lost(before, done, me), Math.max(0, 14 - (1 + wis(before, me) + level)), `level ${level}`);
    assert.equal(spot(done.state, me)[0], 'G');
    assert.equal(get(done.state, me).used.reaction, true);
    assert.equal(only(done.events, 'reaction').filter(({ used }) => used === 'Into the Wind').length, 1);
  }
});

test('Into the Wind: declined, or without a Reaction, the ally is hit', () => {
  const no = threatened(5, 'E5');
  assert.equal(lost(no, take(no, CLUB, { dice: BLOW }), friend), 14);
  const spent = threatened(5, 'E5', { change: (_, find) => { find(hawk(5)).used.reaction = true; } });
  assert.equal(asks(take(spent, CLUB, { dice: BLOW }), WIND).length, 0);
  const miss = threatened(5, 'E5');
  assert.equal(asks(take(miss, CLUB, { dice: [[20, 1]] }), WIND).length, 0, 'only for a hit');
});

test('Into the Wind: 20 feet and half its Speed, then 30 feet and all of it', () => {
  const offered = (level, at, setup) => asks(take(threatened(level, at, { map: 'open-field-20x12', ...setup }), CLUB, { dice: BLOW }), WIND).length > 0;
  assert.ok(offered(5, 'D5'), '20 feet');
  assert.ok(!offered(5, 'C5'), '25 feet');
  assert.ok(offered(11, 'B5'), '30 feet');
  assert.ok(!offered(11, 'A5'), '35 feet');
  const being = (condition) => (copy) => { copy.characters[hawk(5)].state.conditions = [condition]; };
  const slowed = being('grappled');
  assert.ok(!offered(5, 'E5', { change: slowed }), 'it can\'t move');
  assert.ok(offered(5, 'G5', { change: slowed }), 'it is there already');
  assert.ok(!offered(5, 'G5', { change: being('blinded') }), 'it can\'t see the ally');
  assert.ok(!offered(5, 'G5', { change: being('stunned') }), 'Incapacitated');
});

test('Into the Wind: no Opportunity Attacks on the way', () => {
  const before = threatened(11, 'E5', { foes: ['ogre I5', 'guard E4'] });
  const done = take(before, CLUB, { dice: BLOW, answers: FLIES });
  assert.equal(get(done.state, 'guard').used.reaction, false);
  assert.equal(asks(done, 'pportunity').length, 0);
});

test('Into the Wind: a hit is a hit, whatever the monk\'s AC, and a Critical Hit stays one', () => {
  const me = hawk(5);
  // 19 hits the friend, and would miss a monk with AC 30.
  const high = threatened(5, 'G5', { change: (copy) => {
    copy.encounter.marks.push({ kind: 'modifier', label: 'Test', by: me, on: me, ends: null, damage: null, modifier: { ...PLAIN, ac: 15 } });
  } });
  const done = take(high, CLUB, { dice: [...BLOW, [8, 1]], answers: FLIES });
  assert.equal(lost(high, done, me), 14 - (1 + wis(high, me) + 5));
  const before = threatened(5, 'G5');
  const critical = take(before, CLUB, { dice: [...CRITICAL, [8, 1]], answers: FLIES });
  assert.equal(lost(before, critical, me), 24 - (1 + wis(before, me) + 5));
  // The ally is Paralyzed, so this one is a Critical Hit; the monk isn't, and takes it all the same.
  const helpless = threatened(5, 'G5', { change: (copy) => { copy.characters[friend].state.conditions = ['paralyzed']; } });
  const fated = take(helpless, CLUB, { dice: [[20, 18], [20, 18], [8, 5], [8, 5], [8, 5], [8, 5], [8, 1]], answers: FLIES });
  assert.equal(lost(helpless, fated, me), 24 - (1 + wis(helpless, me) + 5));
});

test('Into the Wind: a spell attack too, only the hit it takes, and never what needs no attack roll', () => {
  const me = hawk(5);
  const before = duel([`${me} G5`, `${friend} H5`], ['burner M5'], { turn: 'burner' });
  const bolt = take(before, `spell:fire-bolt:${friend}`, { dice: [[20, 18], [10, 9], [10, 9], [8, 1]], answers: FLIES });
  assert.equal(lost(before, bolt, friend), 0);
  assert.equal(lost(before, bolt, me), 18 - (1 + wis(before, me) + 5));
  const missiles = take(before, 'spell:magic-missile', { change: { targets: [friend, friend, friend] } });
  assert.equal(asks(missiles, WIND).length, 0);
  assert.ok(lost(before, missiles, friend) > 0);
});

test('Into the Wind: one of three rays, less the reduction once', () => {
  const me = hawk(5);
  const before = duel([`${me} G5`, `${friend} H5`], ['burner M5'], { turn: 'burner' });
  const rays = take(before, 'spell:scorching-ray', { change: { targets: [friend, friend, friend] }, answers: FLIES, dice: [[20, 19]] });
  assert.equal(asks(rays, WIND).length, 1);
  assert.deepEqual(only(rays.events, 'attack').map(({ target }) => target), [me, friend, friend]);
  assert.equal(only(rays.events, 'roll').filter(({ cause }) => cause === 'Into the Wind').length, 1);
});

test('Into the Wind: the reduction goes where it helps the most', () => {
  const me = hawk(5);
  // A flame tongue's Slashing and Fire: the monk resists Fire, so the Slashing goes first.
  const before = threatened(5, 'G5', { foes: ['fire-giant J5'], change: (copy) => {
    copy.encounter.marks.push({ kind: 'modifier', label: 'Test', by: me, on: me, ends: null, damage: null, modifier: { ...PLAIN, resistances: ['fire'] } });
  } });
  const strike = ids(before).find((id) => id.startsWith('attack:') && id.endsWith(`:${friend}`));
  const done = take(before, strike, { dice: [[20, 19]], answers: FLIES });
  // The log gives the whole reduction: the die, the Wisdom modifier and the Monk level.
  const { dice: [die], total: cut } = only(done.events, 'roll').find(({ cause }) => cause === 'Into the Wind');
  assert.equal(cut, die + wis(before, me) + 5);
  const taken = only(done.events, 'hp').find(({ who }) => who === me).parts;
  const rolled = only(done.events, 'damage')[0].parts;
  const of = (parts, wanted, what) => parts.find(({ type }) => type === wanted)[what];
  assert.equal(of(taken, 'slashing', 'taken'), Math.max(0, of(rolled, 'slashing', 'total') - cut));
  const left = Math.max(0, cut - of(rolled, 'slashing', 'total'));
  assert.equal(of(taken, 'fire', 'taken'), Math.floor(Math.max(0, of(rolled, 'fire', 'total') - left) / 2));
});

test('it never uses Into the Wind and Deflect Attacks on the same hit', () => {
  const done = take(threatened(5, 'E5'), CLUB, { dice: [...BLOW, [8, 1]], answers: FLIES });
  assert.equal(asks(done, 'Deflect').length, 0);
});

// --- Answer in Kind ------------------------------------------------------------------------------

const wronged = (me, ...by) => (_, find) => { find(me).wronged = { now: [], before: by }; };

test('Answer in Kind: Advantage on one attack in a turn, against somebody who has hurt its side', () => {
  const me = hawk(5);
  const FIST = 'attack:Unarmed Strike:';
  const before = duel([`${me} C3`], ['ogre D3', 'guard C4'], { change: wronged(me, 'ogre') });
  const one = take(before, `${FIST}ogre`, { answers: { [ANSWER]: 'yes' } });
  assert.equal(asks(one, ANSWER).length, 1);
  assert.equal(only(one.events, 'attack')[0].mode, 'advantage');
  assert.equal(asks(take(one.state, `${FIST}ogre`), ANSWER).length, 0, 'once per turn');
  assert.equal(asks(take(before, `${FIST}guard`), ANSWER).length, 0, 'the guard has done nothing');
});

test('Answer in Kind: for the attack roll of a spell as well', () => {
  const me = hero('monk', 5, { wanted: ['warrior-of-the-blood-hawk', 'fire-bolt'], background: 'sage', bonus: { con: 1, int: 1, wis: 1 }, name: 'hawk-sage' });
  const before = duel([`${me} C3`], ['ogre H3'], { change: wronged(me, 'ogre') });
  const bolt = take(before, 'spell:fire-bolt:ogre', { answers: { [ANSWER]: 'yes' } });
  assert.equal(only(bolt.events, 'attack')[0].mode, 'advantage');
  assert.ok(get(bolt.state, me).features_used.includes('Answer in Kind'));
});

test('Answer in Kind: it remembers who hurt an ally, until its next turn is over', () => {
  const me = hawk(5);
  const before = threatened(5, 'A1');
  const hit = take(before, CLUB, { dice: BLOW });
  assert.deepEqual(get(hit.state, me).wronged, { now: ['ogre'], before: [] });
  assert.equal(get(take(before, CLUB, { dice: [[20, 1]] }).state, me).wronged, undefined);
});

test('Answer in Kind: after Into the Wind, Advantage on all attacks against that one until the end of its next turn', () => {
  const me = hawk(5);
  const before = threatened(5, 'G5', { ally: 'H5', foes: ['ogre I5', 'guard A1'] });
  // Even when nothing of the damage was left.
  let { state } = take(before, CLUB, { dice: [[20, 18], [8, 1], [8, 1], [8, 8]], answers: FLIES });
  assert.equal(hp(state, me), hp(before, me));
  const marks = (now) => now.encounter.marks.filter(({ kind }) => kind === 'answers');
  assert.deepEqual(marks(state).map(({ by, on }) => [by, on]), [[me, 'ogre']]);
  const next = () => { ({ state } = take(state, 'end-turn')); };
  while (state.encounter.order[state.encounter.turn] !== me) next();
  assert.equal(marks(state).length, 1);
  next();
  assert.equal(marks(state).length, 0);
});

// --- Stoop ---------------------------------------------------------------------------------------

const stoops = (state) => ids(state).filter((id) => id.includes('Unarmed Strike') && id.includes('ogre') && id.includes('grant'));
const goes = (state, to) => take(state, `move:${to}`).state;

test('Stoop: Step of the Wind, 20 feet straight at somebody, and a strike', () => {
  const me = hawk(6);
  const before = duel([`${me} B5`], ['ogre H5']);
  const { state } = take(before, STEP);
  assert.equal(stoops(state).length, 0, 'not before the run');
  const there = goes(state, 'G5');
  assert.equal(stoops(there).length, 1);
  const struck = take(there, stoops(there)[0], { dice: [[20, 19]] });
  assert.ok(lost(before, struck, 'ogre') > 0);
  assert.equal(stoops(struck.state).length, 0, 'one strike');
  assert.equal(get(struck.state, me).used.action, false);
});

test('Stoop: the run can come first, also with attacks between', () => {
  const me = hawk(6);
  const before = duel([`${me} C5`], ['ogre H5']);
  const there = goes(before, 'G5');
  assert.equal(stoops(take(there, STEP).state).length, 1);
  const hit = take(there, 'attack:Unarmed Strike:ogre').state;
  assert.equal(stoops(take(hit, STEP).state).length, 1);
  // It strikes right then, or not at all.
  const waited = take(take(there, STEP).state, 'attack:Unarmed Strike:ogre').state;
  assert.equal(stoops(waited).length, 0);
});

test('Stoop: not after 15 feet, not around a corner, not at level 5, and not with the Dash that is free', () => {
  assert.equal(stoops(goes(take(duel([`${hawk(6)} D5`], ['ogre H5']), STEP).state, 'G5')).length, 0);
  const bent = goes(goes(take(duel([`${hawk(6)} E9`], ['ogre H5']), STEP).state, 'E6'), 'G5');
  assert.equal(stoops(bent).length, 0);
  assert.equal(stoops(goes(take(duel([`${hawk(5)} B5`], ['ogre H5']), STEP).state, 'G5')).length, 0);
  const start = duel([`${hawk(6)} B5`], ['ogre H5']);
  const dash = ids(start).find((id) => /^bonus:dash|dash.*bonus|bonus.*dash/i.test(id));
  assert.ok(dash, ids(start).filter((id) => !id.startsWith('move')).join());
  assert.equal(stoops(goes(take(start, dash).state, 'G5')).length, 0);
});

// --- Talon Strike --------------------------------------------------------------------------------

/** Two strikes of a Flurry, the first of them a hit, and what the ogre rolls against it. */
const flurry = (level, save) => {
  const before = duel([`${hawk(level)} C3`], ['ogre D3']);
  const { state } = take(before, FLURRY);
  const [strike] = stoops(state);
  return { strike, done: take(state, strike, { dice: [[20, 19], [8, 4], [20, save]], answers: { [TALON]: 'yes' } }) };
};

test('Talon Strike: Speed 0 and no Reactions until the monk\'s next turn, unless it saves', () => {
  const { done } = flurry(6, 1);
  assert.equal(asks(done, TALON).length, 1);
  const its = take(done.state, 'end-turn').state;
  assert.ok(!legalOptions(its).some(({ kind }) => kind === 'move'));
  const marks = (state) => state.encounter.marks.filter(({ label }) => label === 'Talon Strike').length;
  assert.equal(marks(its), 2);
  assert.equal(marks(take(its, 'end-turn').state), 0);
  assert.equal(marks(flurry(6, 20).done.state), 0);
});

test('Talon Strike: once per turn, only with a Flurry of Blows, and from level 6', () => {
  const { strike, done } = flurry(6, 20);
  assert.equal(asks(take(done.state, strike, { dice: [[20, 19]] }), TALON).length, 0);
  assert.equal(asks(flurry(5, 1).done, TALON).length, 0);
  const plain = duel([`${hawk(6)} C3`], ['ogre D3']);
  assert.equal(asks(take(plain, 'attack:Unarmed Strike:ogre', { dice: [[20, 19]] }), TALON).length, 0);
});

// --- Master of the Nest --------------------------------------------------------------------------

test('Master of the Nest: Into the Wind on two turns, never twice on one, and the extra Reaction is for that only', () => {
  const me = hawk(17);
  const two = (level) => threatened(level, 'G5', { foes: ['ogre I5', 'hill-giant K8', 'guard A1'] });
  const before = two(17);
  const [first, second] = ['ogre', 'hill-giant'];
  const again = (state, who) => changed(state, (_, find) => { find(who).used.action = false; find(who).attacks_left = 1; });
  const one = take(before, CLUB, { dice: BLOW, answers: FLIES });
  assert.equal(asks(one, WIND).length, 1);
  assert.equal(get(one.state, me).used.reaction, true, 'no other Reaction on this turn');
  assert.equal(asks(take(again(one.state, first), CLUB, { dice: BLOW }), WIND).length, 0, 'not twice on one turn');
  // On the next turn it has its usual Reaction again, and can spend that on the same thing.
  const next = take(one.state, 'end-turn').state;
  assert.equal(next.encounter.order[next.encounter.turn], second);
  assert.equal(get(next, me).used.reaction, false);
  const near = changed(next, (_, find) => {
    find(first).position = { x: 10, y: 0 };
    find(second).position = { x: 8, y: 4 };
  });
  const other = take(near, ids(near).find((id) => id.startsWith('attack:') && id.endsWith(`:${friend}`)), { dice: [[20, 18]], answers: FLIES });
  assert.equal(asks(other, WIND).length, 1);
  const third = take(other.state, 'end-turn').state;
  assert.equal(get(third, me).used.reaction, true, 'both are spent');
});

test('Master of the Nest: the usual Reaction gone on an earlier turn leaves the extra one', () => {
  const me = hawk(17);
  const before = threatened(17, 'G5', { change: (_, find) => { find(me).used.reaction = true; find(me).reacted_before = true; } });
  const done = take(before, CLUB, { dice: BLOW, answers: FLIES });
  assert.equal(asks(done, WIND).length, 1);
  assert.equal(get(done.state, me).nest_spent, true);
  const same = threatened(17, 'G5', { change: (_, find) => { find(me).used.reaction = true; } });
  assert.equal(asks(take(same, CLUB, { dice: BLOW }), WIND).length, 0, 'it was on this turn');
  const lower = threatened(16, 'G5', { change: (_, find) => { find(hawk(16)).used.reaction = true; find(hawk(16)).reacted_before = true; } });
  assert.equal(asks(take(lower, CLUB, { dice: BLOW }), WIND).length, 0, 'level 16');
});

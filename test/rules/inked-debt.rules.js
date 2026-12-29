// The Path of the Inked Debt, Allen's own Barbarian subclass, from the outline as revised on 29
// December 2026. Every feature is tested, also where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyAction } from '../../engine/dist/index.js';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { readableLog } from '../../src/log/readable.js';
import { changed, content } from './arena.js';
import { caster } from './casters.js';
import { duel, get, hp, left, lost, only, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const debtor = (level) => hero('barbarian', level, { wanted: ['path-of-the-inked-debt', 'greataxe', 'handaxe', 'persuasion'], background: 'soldier', bonus: { str: 2, con: 1 }, name: `debtor-${level}` });
const friend = hero('fighter', 5, { name: 'friend', wanted: ['defense', 'champion'] });
content.characters.set('burner', caster('Burner', 'wizard', 9, ['fire-bolt', 'fireball', 'hold-person', 'magic-missile', 'wall-of-fire']));

const PRICE = 'use Name the Price';
const BLOOD = 'use Blood';
const COLLECT = 'use Goats, Iron and Service';
const OUTRUN = 'use No Debt Outrun';
const RECKONING = 'use The Reckoning';
const RAGE = 'feature:barbarian:rage';
const AXE = 'attack:Greataxe:ogre';
const CLUB = (who) => `attack:Greatclub:${who}`;
// A Soldier's Savage Attacker rolls the Greataxe's die twice.
const HIT = [[20, 15], [12, 5], [12, 5]];
const BLOW = [[20, 19], [8, 5], [8, 5]];
const MISS = [[20, 1]];

const inked = (state, id) => (state.state ?? state).characters[id].state.inked ?? 0;
const asks = (done, text) => done.asked.filter((x) => x.includes(text));
const ids = (state) => legalOptions(state).map(({ id }) => id);
const square = (state, id) => { const { x, y } = get(state, id).position; return `${String.fromCharCode(65 + x)}${y + 1}`; };
/** A fight with a raging Barbarian who has some marks. */
const raging = (level, leftSide, rightSide, { marks = 0, rage = true, change = () => {}, ...setup } = {}) => {
  const me = debtor(level);
  return duel(leftSide.map((x) => x.replace('ME', me)), rightSide, { ...setup, ...(setup.turn ? {} : { turn: me }), change: (copy, find) => {
    const { state } = copy.characters[me];
    if (rage) state.active = ['barbarian:rage'];
    if (marks) state.inked = marks;
    change(copy, find, me);
  } });
};

test('its features come at levels 3, 6, 10 and 14, with one of two skills', () => {
  const at = { inked_debts: 3, name_the_price: 3, no_debt_outrun: 6, goats_iron_service: 10, unpaid_debts: 14 };
  for (const level of [3, 5, 6, 9, 10, 13, 14, 20]) {
    const { rules, actions, skills } = sheet(duel([`${debtor(level)} C3`], ['ogre D3']), debtor(level));
    for (const [rule, from] of Object.entries(at)) assert.equal(rules.includes(rule), level >= from, `${rule} at ${level}`);
    assert.equal(actions.some(({ subclass }) => subclass === 'the_reckoning'), level >= 14);
    assert.ok(skills.find(({ skill }) => skill === 'persuasion').proficient_from);
  }
});

// --- marks ---------------------------------------------------------------------------------------

test('a hit on it or on an ally within 30 feet is a mark, and a miss is none', () => {
  const me = debtor(5);
  const marks = (state, who, dice = BLOW) => inked(take(state, CLUB(who), { dice }), me);
  const by = (at, setup) => raging(5, [`ME ${at}`, `${friend} H5`], ['ogre I5'], { turn: 'ogre', ...setup });
  assert.equal(marks(by('H6'), me), 1);
  assert.equal(marks(by('H6'), me, MISS), 0);
  assert.equal(marks(by('B5'), friend), 1, '30 feet');
  assert.equal(marks(by('A5'), friend), 0, '35 feet');
  assert.equal(marks(by('H6', { rage: false }), me), 0, 'without a Rage');
  assert.equal(marks(by('H6', { change: (copy) => { copy.characters[me].state.conditions = ['blinded']; } }), me), 0, 'it can\'t see the ogre');
  assert.equal(marks(by('H6', { marks: 3 }), me), 3, 'the Proficiency Bonus is the most');
});

test('an attack by its own side is no debt', () => {
  const before = raging(5, ['ME C5', `${friend} D5`], ['ogre E5'], { turn: friend });
  const strike = ids(before).find((id) => id.startsWith('attack:') && id.endsWith(':ogre'));
  assert.equal(inked(take(before, strike, { dice: [[20, 19]] }), debtor(5)), 0);
});

test('a spell with a save: one mark however many it hurts, and none without damage', () => {
  const me = debtor(5);
  const before = raging(5, ['ME C5', `${friend} D5`], ['burner K5'], { turn: 'burner' });
  const fire = take(before, 'spell:fireball', { change: { area: { point: { x: 3, y: 4 } } } });
  assert.ok(lost(before, fire, me) > 0 && lost(before, fire, friend) > 0);
  assert.equal(inked(fire, me), 1);
  const held = take(before, `spell:hold-person:${friend}`);
  assert.equal(inked(held, me), 0, 'no damage');
  const missile = take(before, 'spell:magic-missile');
  assert.ok(lost(before, missile, me) + lost(before, missile, friend) > 0);
  assert.equal(inked(missile, me), 0, 'neither an attack roll nor a save');
  const bolt = take(before, `spell:fire-bolt:${me}`, { dice: [[20, 19]] });
  assert.equal(inked(bolt, me), 1, 'an attack roll of a spell');
});

test('only an ally within 30 feet counts for a spell with a save too', () => {
  const me = debtor(5);
  const before = raging(5, ['ME A1', `${friend} L5`], ['burner P5'], { turn: 'burner' });
  const fire = take(before, 'spell:fireball', { change: { area: { point: { x: 12, y: 4 } } } });
  assert.ok(lost(before, fire, friend) > 0);
  assert.equal(inked(fire, me), 0);
});

test('damage that comes again later is a new instance', () => {
  const me = debtor(5);
  // The friend burns from the burner's Searing Smite, as its turn starts.
  const before = raging(5, ['ME C5', `${friend} D5`], ['burner K5'], { turn: me, change: (copy, find) => {
    find(me).extended = true; // so that its Rage goes on
    copy.encounter.marks.push({ kind: 'burning', label: 'Searing Smite', by: 'burner', on: friend, ends: null, damage: { dice: '1d6', type: 'fire' }, repeat_save: { ability: 'con', dc: 30 } });
  } });
  const next = take(before, 'end-turn');
  assert.ok(lost(before, next, friend) > 0);
  assert.equal(inked(next, me), 1);
});

test('marks go with the Rage, and stay from level 14 until a Long Rest', () => {
  for (const [level, stays] of [[13, 0], [14, 4]]) {
    const { build, state } = raging(level, ['ME C5'], ['ogre D5'], { marks: 4 }).characters[debtor(level)];
    const act = (now, action) => applyAction(build, now, content.catalog, action).state;
    const calm = act(state, { type: 'deactivate', key: 'barbarian:rage' });
    assert.equal(calm.inked ?? 0, stays, `level ${level}`);
    assert.equal(act(state, { type: 'short_rest' }).inked ?? 0, stays);
    assert.equal(act(calm, { type: 'long_rest' }).inked ?? 0, 0);
  }
});

// --- Name the Price ------------------------------------------------------------------------------

test('Name the Price: refused, it is as many marks as the Rage Damage bonus', () => {
  for (const [level, marks] of [[3, 2], [9, 3], [16, 4]]) {
    const before = raging(level, ['ME C5'], ['ogre I5'], { rage: false });
    const done = take(before, RAGE, { answers: { [PRICE]: 'ogre' } });
    assert.equal(inked(done, debtor(level)), marks, `level ${level}`);
    assert.equal(get(done.state, debtor(level)).used.bonus_action, true);
    assert.equal(only(done.events, 'marks').length, 1);
    assert.equal(inked(take(before, RAGE), debtor(level)), 0, 'declined');
  }
});

test('Name the Price: only an enemy it can see within 60 feet, on top of marks it kept', () => {
  const far = raging(5, ['ME A5'], ['ogre N5'], { rage: false });
  assert.equal(asks(take(far, RAGE), PRICE).length, 0);
  const blind = raging(5, ['ME C5'], ['ogre I5'], { rage: false, change: (copy, _, me) => { copy.characters[me].state.conditions = ['blinded']; } });
  assert.equal(asks(take(blind, RAGE), PRICE).length, 0);
  const kept = raging(14, ['ME C5'], ['ogre I5'], { rage: false, marks: 4 });
  assert.equal(inked(take(kept, RAGE, { answers: { [PRICE]: 'ogre' } }), debtor(14)), 5, 'no more than its Proficiency Bonus');
});

// --- Blood ---------------------------------------------------------------------------------------

test('Blood: 1d6 for each mark, up to the Rage Damage bonus, once each turn', () => {
  const me = debtor(5);
  const before = raging(5, ['ME C5'], ['ogre D5'], { marks: 3 });
  const plain = lost(before, take(before, AXE, { dice: HIT }), 'ogre');
  const first = take(before, AXE, { dice: [...HIT, [6, 4], [6, 3]], answers: { [BLOOD]: 'marks-2' } });
  assert.equal(lost(before, first, 'ogre'), plain + 7);
  assert.equal(inked(first, me), 1);
  assert.equal(asks(first, 'marks-3').length, 0, 'level 5 has a bonus of 2');
  const second = take(first.state, AXE, { dice: HIT });
  assert.equal(asks(second, BLOOD).length, 0);
  const critical = take(before, AXE, { dice: [[20, 20], [12, 5], [12, 5], [12, 5], [12, 5], [6, 4], [6, 3]], answers: { [BLOOD]: 'marks-1' } });
  assert.equal(lost(before, critical, 'ogre'), plain + 5 + 7, 'a Critical Hit doubles the die');
});

test('Blood: not without a Rage or marks, on a miss, or outside its own turn', () => {
  const offered = (setup, dice = HIT) => asks(take(raging(14, ['ME C5'], ['ogre D5'], setup), AXE, { dice }), BLOOD).length > 0;
  assert.ok(offered({ marks: 3 }));
  assert.ok(!offered({ marks: 0 }));
  assert.ok(!offered({ marks: 3, rage: false }));
  assert.ok(!offered({ marks: 3 }, MISS));
  const passing = raging(5, ['ME C5'], ['ogre D5'], { marks: 3, turn: 'ogre' });
  const away = legalOptions(passing).find(({ kind, provokes }) => kind === 'move' && provokes?.length);
  const done = take(passing, away, { answers: { pportunity: 'Greataxe' } });
  assert.ok(only(done.events, 'attack').some(({ who }) => who === debtor(5)));
  assert.equal(asks(done, BLOOD).length, 0, 'an Opportunity Attack');
});

test('Blood: a thrown Handaxe is a Strength-based attack too, a Dexterity-based one is not', () => {
  const before = raging(5, ['ME C5'], ['ogre F5'], { marks: 2 });
  const thrown = ids(before).find((id) => id.includes('Handaxe') && id.includes('ogre'));
  assert.ok(thrown);
  assert.equal(asks(take(before, thrown, { dice: [[20, 15]] }), BLOOD).length, 1);
  // The same axe in the hand of someone who is better with Dexterity isn't thrown with Strength.
  const agile = hero('barbarian', 5, { wanted: ['path-of-the-inked-debt', 'dagger'], background: 'criminal', bonus: { dex: 2, con: 1 }, scores: { str: 10, dex: 15, con: 14, int: 8, wis: 13, cha: 12 }, name: 'agile' });
  const quick = duel([`${agile} C5`], ['ogre D5'], { change: (copy) => { copy.characters[agile].state.active = ['barbarian:rage']; copy.characters[agile].state.inked = 2; } });
  const { attacks } = sheet(quick, agile);
  const dex = attacks.find(({ ability }) => ability === 'dex');
  if (dex) assert.equal(asks(take(quick, `attack:${dex.name}:ogre`, { dice: [[20, 15]] }), BLOOD).length, 0);
  assert.ok(dex, attacks.map(({ name, ability }) => `${name} ${ability}`).join());
});

// --- No Debt Outrun ------------------------------------------------------------------------------

test('No Debt Outrun: a mark and the Reaction, to get closer without Opportunity Attacks', () => {
  const me = debtor(6);
  const before = raging(6, ['ME C5'], ['ogre J5', 'guard C4'], { marks: 2, turn: 'ogre' });
  const done = take(before, 'end-turn', { answers: { [OUTRUN]: 'go:8,4' } });
  assert.equal(square(done.state, me), 'I5');
  assert.equal(inked(done, me), 1);
  assert.equal(get(done.state, me).used.reaction, true);
  assert.equal(get(done.state, 'guard').used.reaction, false);
  assert.equal(asks(done, 'pportunity').length, 0);
});

test('No Debt Outrun: every place offered is closer to that enemy, and within its Speed', () => {
  const before = raging(6, ['ME F5'], ['ogre J5'], { marks: 2, turn: 'ogre' });
  const [asked] = asks(take(before, 'end-turn'), OUTRUN);
  const places = [...asked.matchAll(/go:(\d+),(\d+)/g)].map(([, x, y]) => [Number(x), Number(y)]);
  assert.ok(places.length > 5);
  // An ogre is two squares wide: columns J and K, rows 5 and 6.
  const away = ([x, y]) => 5 * Math.max(9 - x, x - 10, 4 - y, y - 5);
  for (const place of places) assert.ok(away(place) < 20 && 5 * Math.max(Math.abs(place[0] - 5), Math.abs(place[1] - 4)) <= 40, String(place));
});

test('No Debt Outrun: not without a mark, a Reaction, a Rage or sight, too far away, or at level 5', () => {
  const offered = (level, at, setup) => asks(take(raging(level, [`ME ${at}`], ['ogre P5'], { marks: 2, turn: 'ogre', map: 'open-field-20x12', ...setup }), 'end-turn'), OUTRUN).length > 0;
  assert.ok(offered(6, 'D5'), '60 feet');
  assert.ok(!offered(6, 'C5'), '65 feet');
  assert.ok(!offered(5, 'D5'));
  assert.ok(!offered(6, 'D5', { marks: 0 }));
  assert.ok(!offered(14, 'D5', { rage: false }));
  assert.ok(!offered(6, 'D5', { change: (_, find, me) => { find(me).used.reaction = true; } }));
  for (const condition of ['blinded', 'grappled', 'stunned'])
    assert.ok(!offered(6, 'D5', { change: (copy, _, me) => { copy.characters[me].state.conditions = [condition]; } }), condition);
});

// --- Goats, Iron and Service ---------------------------------------------------------------------

test('Goats: Temporary Hit Points of its level for itself or a friend within 30 feet, also with Blood', () => {
  const me = debtor(10);
  const before = raging(10, ['ME C5', `${friend} I5`], ['ogre D5'], { marks: 4 });
  const own = take(before, AXE, { dice: [...HIT, [6, 4]], answers: { [BLOOD]: 'marks-1', [COLLECT]: `goats:${me}` } });
  assert.equal(viewOf(own.state, me).temp_hp, 10);
  assert.equal(inked(own, me), 2);
  const other = take(before, AXE, { dice: HIT, answers: { [COLLECT]: `goats:${friend}` } });
  assert.equal(viewOf(other.state, friend).temp_hp, 10);
  assert.equal(asks(take(own.state, AXE, { dice: HIT }), COLLECT).length, 0, 'once each turn');
  const far = raging(10, ['ME C5', `${friend} J5`], ['ogre D5'], { marks: 4 });
  assert.ok(!asks(take(far, AXE, { dice: HIT }), COLLECT)[0].includes(`goats:${friend}`), '35 feet');
  assert.equal(asks(take(raging(9, ['ME C5'], ['ogre D5'], { marks: 4 }), AXE, { dice: HIT }), COLLECT).length, 0, 'level 9');
});

test('the last mark can go to Blood or to these, not to both', () => {
  const before = raging(10, ['ME C5'], ['ogre D5'], { marks: 1 });
  const done = take(before, AXE, { dice: [...HIT, [6, 4]], answers: { [BLOOD]: 'marks-1' } });
  assert.equal(asks(done, COLLECT).length, 0);
});

test('Iron: the next hit of that enemy deals half damage, whoever it hits, and only that one', () => {
  const before = raging(10, ['ME C5', `${friend} E4`], ['ogre D5'], { marks: 4 });
  const { state } = take(before, AXE, { dice: HIT, answers: { [COLLECT]: 'iron' } });
  const turn = changed(state, (copy, find) => { copy.encounter.turn = copy.encounter.order.indexOf('ogre'); find('ogre').used.action = false; });
  const missed = take(turn, CLUB(friend), { dice: MISS });
  assert.equal(missed.state.encounter.marks.filter(({ kind }) => kind === 'ironed').length, 1, 'a miss leaves it');
  const first = take(turn, CLUB(friend), { dice: BLOW });
  assert.equal(lost(turn, first, friend), 7);
  const again = changed(first.state, (copy, find) => { find('ogre').used.action = false; });
  assert.equal(lost(again, take(again, CLUB(friend), { dice: BLOW }), friend), 14);
});

test('Iron: over at the start of its next turn', () => {
  const before = raging(10, ['ME C5'], ['ogre D5'], { marks: 4 });
  let { state } = take(before, AXE, { dice: HIT, answers: { [COLLECT]: 'iron' } });
  const irons = () => state.encounter.marks.filter(({ kind }) => kind === 'ironed').length;
  ({ state } = take(state, 'end-turn'));
  assert.equal(irons(), 1);
  ({ state } = take(state, 'end-turn'));
  assert.equal(irons(), 0);
});

test('Iron: for a spell attack too', () => {
  const before = raging(10, ['ME C5'], ['burner D5'], { marks: 4, turn: 'burner', change: (copy, _, me) => {
    copy.encounter.marks.push({ kind: 'ironed', label: 'Iron', by: me, on: 'burner', ends: null, damage: null });
  } });
  const bolt = take(before, `spell:fire-bolt:${debtor(10)}`, { dice: [[20, 19], [20, 19], [10, 9], [10, 8]] });
  assert.equal(lost(before, bolt, debtor(10)), 8);
});

test('Service: a failed Wisdom save, and it goes where the Barbarian wants, up to half its Speed', () => {
  const before = raging(10, ['ME C5', `${friend} D3`], ['ogre D5'], { marks: 4 });
  const answers = { [COLLECT]: 'service', 'use Service': 'go:7,4' };
  const done = take(before, AXE, { dice: [...HIT, [20, 2]], answers });
  assert.equal(square(done.state, 'ogre'), 'H5');
  assert.equal(get(done.state, 'ogre').used.reaction, false);
  assert.equal(get(done.state, friend).used.reaction, false, 'no Opportunity Attacks');
  const [save] = only(done.events, 'save');
  const { modifiers, proficiency_bonus: bonus } = viewOf(before, debtor(10));
  assert.deepEqual([save.ability, save.dc], ['wis', 8 + modifiers.str + bonus]);
  const places = [...asks(done, 'use Service')[0].matchAll(/go:(\d+),/g)].map(([, x]) => Number(x));
  assert.equal(Math.max(...places), 7, '20 feet');
  const kept = take(before, AXE, { dice: [...HIT, [20, 20]], answers });
  assert.equal(square(kept.state, 'ogre'), 'D5');
  assert.equal(inked(kept, debtor(10)), 3, 'the mark is spent');
});

test('Service: not through an area that would hurt it', () => {
  const me = debtor(10);
  // The burner's Wall of Fire stands east of the ogre.
  const start = raging(10, ['ME C5', 'burner A1'], ['ogre D5'], { marks: 4, turn: 'burner' });
  const wall = legalOptions(start).find(({ id }) => id.startsWith('spell:wall-of-fire'));
  assert.ok(wall, ids(start).filter((id) => id.startsWith('spell:')).join());
  const lit = take(start, wall).state;
  // It burns in column H, from north to south.
  const before = changed(lit, (copy) => {
    copy.encounter.turn = copy.encounter.order.indexOf(me);
    const [zone] = copy.encounter.zones;
    zone.squares = Array.from({ length: 12 }, (_, y) => ({ x: 7, y }));
    zone.wall_squares = zone.squares;
  });
  const places = (state) => [...(asks(take(state, AXE, { dice: [...HIT, [20, 2]], answers: { [COLLECT]: 'service' } }), 'use Service')[0] ?? '').matchAll(/go:(\d+),(\d+)/g)].map(([, x, y]) => `${x},${y}`);
  const free = places(changed(before, (copy) => { copy.encounter.zones = []; copy.encounter.effects = []; }));
  const now = places(before);
  assert.ok(free.some((at) => Number(at.split(',')[0]) >= 6));
  assert.ok(now.length > 0);
  // An ogre is two squares wide.
  assert.ok(now.every((at) => Number(at.split(',')[0]) <= 5), now.join(' '));
});

// --- The Reckoning -------------------------------------------------------------------------------

const reckon = (state) => ids(state).find((id) => id.endsWith(':the-reckoning'));

test('The Reckoning: the marks refill, and one attack on each enemy along its Speed', () => {
  const me = debtor(14);
  const before = raging(14, ['ME C5'], ['ogre D5', 'guard H5', 'bandit P5'], { marks: 1 });
  const one = take(before, reckon(before), { answers: { [RECKONING]: 'use:' } });
  const attacks = only(one.events, 'attack').filter(({ who }) => who === me);
  assert.deepEqual(attacks.map(({ target }) => target), ['ogre', 'guard']);
  assert.equal(inked(one, me), 5);
  assert.equal(left(one.state, me, 'the-reckoning'), 0);
  assert.equal(get(one.state, me).used.bonus_action, true);
  assert.equal(get(one.state, 'ogre').used.reaction, false, 'no Opportunity Attacks');
  assert.equal(get(one.state, me).moved, 0, 'its own movement is still there');
  assert.equal(reckon(one.state), undefined, 'once per Long Rest');
});

test('The Reckoning: Blood and Goats on one of its attacks, and each once in the turn', () => {
  const before = raging(14, ['ME C5'], ['ogre D5', 'guard H5'], { marks: 1 });
  const done = take(before, reckon(before), { dice: HIT, answers: { [BLOOD]: 'marks-3', [COLLECT]: 'goats', [RECKONING]: 'use:' } });
  const hits = only(done.events, 'attack').filter(({ hit }) => hit).length;
  assert.ok(hits > 0);
  assert.equal(asks(done, BLOOD).length, 1);
  assert.equal(asks(done, COLLECT).length, 1);
  assert.equal(inked(done, debtor(14)), 1);
});

test('The Reckoning: no more attacks than its Proficiency Bonus, and only with Strength in melee', () => {
  const foes = ['guard B4', 'guard C4', 'guard D4', 'guard B5', 'guard D5', 'guard B6', 'guard C6'];
  const before = raging(14, ['ME C5'], foes);
  const done = take(before, reckon(before), { answers: { [RECKONING]: 'use:' } });
  const attacks = only(done.events, 'attack').filter(({ who }) => who === debtor(14));
  assert.equal(attacks.length, 5);
  assert.equal(new Set(attacks.map(({ target }) => target)).size, 5);
  assert.ok(attacks.every(({ with: name }) => name === 'Greataxe'));
});

test('The Reckoning: only while raging, and with an enemy in sight within 30 feet', () => {
  assert.ok(reckon(raging(14, ['ME C5'], ['ogre I5'])));
  assert.equal(reckon(raging(14, ['ME C5'], ['ogre I5'], { rage: false })), undefined);
  assert.equal(reckon(raging(14, ['ME C5'], ['ogre K5'])), undefined);
  assert.equal(reckon(raging(13, ['ME C5'], ['ogre D5'])), undefined);
});

test('The Reckoning: what is left of the move can be used after the last attack', () => {
  const me = debtor(14);
  const before = raging(14, ['ME C5'], ['ogre D5']);
  const stays = take(before, reckon(before), { answers: { 'at Ogre': 'ogre' } });
  assert.equal(square(stays.state, me), 'C5');
  const goes = take(before, reckon(before), { answers: { 'at Ogre': 'ogre', 'a move': 'go:', 'go:2,8': 'go:2,8' } });
  assert.equal(square(goes.state, me), 'C9');
  assert.equal(get(goes.state, 'ogre').used.reaction, false);
});

test('a Frightened Barbarian comes no closer, and one that is down does nothing', () => {
  const scared = raging(6, ['ME C5'], ['ogre J5'], { marks: 2, turn: 'ogre', change: (copy, _, me) => {
    copy.characters[me].state.conditions = ['frightened'];
    copy.encounter.effects.push({ id: 'fear', target: me, source: 'ogre', label: 'Fear', condition: 'frightened', escape_dc: null, ends_on: [] });
  } });
  assert.equal(asks(take(scared, 'end-turn'), OUTRUN).length, 0);
  const down = raging(6, ['ME C5'], ['ogre J5'], { marks: 2, turn: 'ogre', change: (copy, _, me) => { copy.characters[me].state.hp.current = 0; } });
  assert.equal(asks(take(down, 'end-turn'), OUTRUN).length, 0);
  assert.equal(hp(down, debtor(6)), 0);
});

test('the replay says what it does, each move by itself', () => {
  const before = raging(14, ['ME C5'], ['ogre D5', 'guard H5'], { marks: 1 });
  const done = take(before, reckon(before), { dice: HIT, answers: { [BLOOD]: 'marks-3', [COLLECT]: 'goats', [RECKONING]: 'use:' } });
  const log = readableLog([...before.opening, ...done.events]);
  for (const line of [/gains 4 marks, 5 of 5 now/, /3 marks/, /Goats for/, /The Reckoning/]) assert.match(log, line);
  assert.doesNotMatch(log, /Evade/);
});

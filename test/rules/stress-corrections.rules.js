// What Antigravity's stress test of 26 December 2026 found, and the same mistakes in other places: fights
// that stopped with an error, creatures in one space, and dice that the log didn't explain. The pages are
// of the SRD 5.2.1.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, observe, viewOf } from '../../src/rules/fight.js';
import { decide } from '../../src/ai/decide.js';
import { changed, content, withDice } from './arena.js';
import { duel, get, has, hp, left, only, take } from './duel.js';
import { hero, mage } from './heroes.js';
import { later } from './spell-scenes.js';

const warlock = hero('warlock', 14, { wanted: ['celestial-patron', 'eldritch-blast'], name: 'celestial-patron-14' });
const down = (copy, id) => Object.assign(copy.characters[id].state, { conditions: ['unconscious'], hp: { ...copy.characters[id].state.hp, current: 0 } });
const mark = (kind, on) => ({ kind, label: 'Bite', by: on, on, ends: null, damage: null });
const WIDE = { tiny: 1, small: 1, medium: 1, large: 2, huge: 3, gargantuan: 4 };
/** Whether two creatures have a square in common. */
const together = (state, a, b) => {
  const [[p, m], [q, n]] = [a, b].map((id) => [get(state, id).position, WIDE[viewOf(state, id).size]]);
  return p.x < q.x + n && q.x < p.x + m && p.y < q.y + n && q.y < p.y + m;
};
const put = (find, id, x, y, altitude = 0) => Object.assign(find(id), { position: { x, y }, altitude });
/** The dice that a roll event with this cause shows. */
const rolled = (events, cause) => only(events, 'roll').filter((e) => e.cause === cause).map(({ dice }) => dice);

// --- fights that stopped ----------------------------------------------------------------------------

test('Searing Vengeance: whoever can\'t regain Hit Points stays down and still makes the save', () => {
  const start = duel(['guard C5', `${warlock} C3`], ['ogre D3'], { change: (copy) => { down(copy, warlock); copy.encounter.marks.push(mark('no_healing', warlock)); } });
  const done = take(start, 'end-turn', { answers: { 'Searing Vengeance': 'use' } });
  assert.equal(hp(done.state, warlock), 0);
  assert.equal(left(done.state, warlock, 'searing-vengeance'), 0);
  assert.equal(only(done.events, 'death-save').length, 1);
  assert.ok(hp(done.state, 'ogre') < 500, 'the burst comes all the same');
});

test('Ice Knife: the burst passes over whoever the attack itself has defeated, and still hits the others', () => {
  mage(5, 'ice-knife');
  const start = duel(['mage A1'], ['guard G5', 'ogre H5'], { change: (_, find) => { find('guard').hp = 1; } });
  const done = take(start, 'spell:ice-knife:guard', { dice: [[20, 19], [10, 10], [20, 1], [20, 1]] });
  assert.ok(get(done.state, 'guard').defeated);
  assert.ok(hp(done.state, 'ogre') < 500);
});

test('Hurl Through Hell: whoever left from the air and can\'t fly comes back there and falls', () => {
  const fiend = hero('warlock', 14, { wanted: ['fiend-patron', 'eldritch-blast'], name: 'fiend-patron-14' });
  const hit = take(duel([`${fiend} C5`], ['ogre G5']), 'spell:eldritch-blast:ogre', { dice: [[20, 19]] }).state;
  const hurl = legalOptions(hit).find((o) => o.action.feature === 'warlock:hurl-through-hell');
  let state = take(hit, hurl, { dice: [[20, 1]] }).state;
  assert.equal(get(state, 'ogre').position, null);
  state = later(state, fiend, (copy, find) => { find('ogre').away.altitude = 10; });
  const events = [];
  for (let i = 0; i < 4 && !get(state, 'ogre').position; i++) {
    const done = take(state, 'end-turn');
    events.push(...done.events);
    state = done.state;
  }
  assert.equal(get(state, 'ogre').altitude, 0);
  assert.equal(only(events, 'away').filter((e) => !e.gone).length, 1);
  assert.ok(only(events, 'hp').some((e) => e.who === 'ogre' && e.change === 'damage'), 'the fall hurts');
});

test('Searing Vengeance: a friend who is only Unconscious gets up', () => {
  const friend = hero('fighter', 8);
  const start = duel(['guard C5', `${friend} E3`, `${warlock} C3`], ['ogre G3'], { change: (copy) => down(copy, friend) });
  const done = take(start, 'end-turn', { answers: { 'Searing Vengeance': 'use' } });
  assert.ok(hp(done.state, friend) > 0 && !has(done.state, friend, 'prone'));
  assert.equal(only(done.events, 'death-save').length, 0);
});

test('Scorching Ray and Magic Missile: what comes after the one that killed a character is lost', () => {
  const victim = hero('wizard', 1);
  // Nobody aims at a dying creature unless the fight allows it (D15).
  const dying = (copy) => { down(copy, victim); copy.characters[victim].state.death_saves = { successes: 0, failures: 2 }; };
  const dragon = take(duel(['ancient-red-dragon H2'], [`${victim} B2`], { change: dying, changes: { attackDowned: true } }), `spell:scorching-ray:Spellcasting:${victim}`, { dice: Array(3).fill([20, 15]) });
  assert.ok(dragon.state.characters[victim].state.dead);
  mage(5, 'magic-missile');
  const darts = take(duel(['mage A2'], [`${victim} E2`], { change: dying, changes: { attackDowned: true } }), `spell:magic-missile:${victim}`);
  assert.ok(darts.state.characters[victim].state.dead);
});

test('a teleport isn\'t offered to where a big creature flies too low', () => {
  mage(5, 'misty-step');
  const offered = (altitude) => {
    const state = duel(['mage A1'], ['ogre D1', 'bandit P9'], { change: (_, find) => { find('ogre').altitude = altitude; } });
    const { choose, action } = legalOptions(state).find(({ id }) => id.startsWith('spell:misty-step'));
    return JSON.stringify([choose, action]);
  };
  assert.ok(!offered(0).includes('"D1"'));
  assert.equal(offered(-5), offered(0), 'nor to where one is just under the ground');
  assert.ok(offered(5).includes('"D1"'), 'a Medium creature has room under one that is 5 feet up');
});

// --- creatures in one space -------------------------------------------------------------------------

const falls = (changes, id = 'griffon') => duel([`${id} C3`, 'bandit A9'], ['ogre F3'], {
  changes,
  change: (_, find) => { put(find, id, 5, 2, 10); find(id).conditions.push('prone'); },
});

test('whoever falls on someone stays in that space, where whoever ends a turn is Prone (page 14, D235)', () => {
  const { state } = take(falls(), 'action:dodge');
  assert.equal(get(state, 'griffon').altitude, 0);
  assert.ok(together(state, 'griffon', 'ogre'));
  // The ogre is no larger than the griffon.
  let after = take(state, 'end-turn').state;
  while (after.encounter.order[after.encounter.turn] !== 'ogre') after = take(after, 'end-turn').state;
  assert.ok(!has(after, 'ogre', 'prone'));
  assert.ok(has(take(after, 'end-turn').state, 'ogre', 'prone'));
});

test('with the setting nearest, whoever falls on someone lands beside it', () => {
  const { state } = take(falls({ 'falling.lands': 'nearest' }), 'action:dodge');
  assert.equal(get(state, 'griffon').altitude, 0);
  assert.ok(!together(state, 'griffon', 'ogre'));
  const { position } = get(state, 'griffon');
  assert.ok(Math.abs(position.x - 5) <= 2 && Math.abs(position.y - 2) <= 2);
});

const attached = (state) => state.encounter.effects.some(({ place }) => place === 'attached');

test('Attach: a cloaker keeps out of the space of a third creature, also when its victim moves', () => {
  const start = duel(['cloaker H7'], ['assassin E5', 'stone-giant A1'], { change: (_, find) => { put(find, 'cloaker', 4, 5); put(find, 'assassin', 4, 4); put(find, 'stone-giant', 5, 3); } });
  const { state } = take(start, 'attack:Attach:assassin', { dice: [[20, 19], [20, 18]] });
  assert.ok(attached(state));
  assert.ok(together(state, 'cloaker', 'assassin'));
  assert.ok(!together(state, 'cloaker', 'stone-giant'));
  let after = take(state, 'end-turn').state;
  const moves = legalOptions(after).filter(({ kind, action }) => kind === 'move' && action.path);
  assert.ok(moves.length > 5);
  for (const move of moves) {
    after = take(state, 'end-turn').state;
    const { state: there } = take(after, move);
    if (get(there, 'cloaker').position && attached(there)) assert.ok(!together(there, 'cloaker', 'stone-giant'), move.id);
  }
});

test('Whelm: a Large creature isn\'t pulled into the space of a third one', () => {
  const start = duel(['water-elemental F5'], ['shambling-mound H5', 'troll K7'], { change: (_, find) => { put(find, 'water-elemental', 5, 5); put(find, 'shambling-mound', 4, 4); put(find, 'troll', 6, 6); } });
  const whelm = legalOptions(start).find(({ id }) => id.startsWith('ability:Whelm'));
  const { state } = take(start, whelm, { change: { targets: ['shambling-mound'] }, dice: [[20, 2]] });
  assert.ok(has(state, 'shambling-mound', 'grappled'));
  assert.ok(together(state, 'shambling-mound', 'water-elemental'));
  assert.ok(!together(state, 'shambling-mound', 'troll'));
});

test('what hangs on to a flying creature comes down with it', () => {
  const start = duel(['darkmantle C3'], ['griffon C4', 'ogre M9'], { change: (_, find) => { put(find, 'darkmantle', 2, 3, 20); put(find, 'griffon', 2, 4, 20); } });
  const { state: held } = take(start, 'attack:Crush:griffon', { dice: [[20, 19]] });
  assert.ok(attached(held));
  assert.equal(get(held, 'darkmantle').altitude, 20);
  const { state: turn } = take(held, 'end-turn');
  get(turn, 'griffon').conditions.push('prone');
  const { state } = take(turn, 'action:dodge');
  assert.deepEqual([get(state, 'griffon').altitude, get(state, 'darkmantle').altitude], [0, 0]);
});

test('Levitate: it stops under someone who is in the air above it', () => {
  mage(5, 'levitate');
  const start = duel(['mage A1'], ['bandit C3', 'succubus P9'], { change: (_, find) => put(find, 'succubus', 0, 0, 20) });
  const { state } = take(start, 'spell:levitate:mage');
  assert.equal(get(state, 'mage').altitude, 15);
});

// --- dice that the log didn't explain ---------------------------------------------------------------

test('Gibbering: the log tells the d8, and which creature it lashes out at', () => {
  const near = duel(['gibbering-mouther C3'], ['guard D3', 'knight D4', 'bandit E3']);
  const done = take(near, 'end-turn', { dice: [[20, 1], [8, 7], [3, null], [20, 15]] });
  assert.deepEqual(rolled(done.events, 'Gibbering'), [[7]]);
  assert.equal(rolled(done.events, 'Gibbering, which one').length, 1);
  const [attack] = only(done.events, 'attack');
  assert.ok(!attack.mods.some(({ source }) => source === 'Gibbering'), 'the d8 is no bonus to the attack');
});

test('Draining Swipe and the Death Dog\'s Bite: the log tells what was rolled for the loss', () => {
  const swipe = take(duel(['shadow B2'], ['knight C2']), 'attack:Draining Swipe:knight', { dice: [[20, 19]] });
  assert.equal(rolled(swipe.events, 'Draining Swipe').length, 1);
  let state = duel(['death-dog B2'], ['ogre C2']);
  state = take(state, 'attack:Bite:ogre', { dice: [[20, 19], [4, null], [20, 1]] }).state;
  assert.ok(has(state, 'ogre', 'poisoned'));
  const again = take(state, 'attack:Bite:ogre', { dice: [[20, 19], [4, null], [20, 1]] });
  assert.equal(rolled(again.events, 'Bite').length, 1);
  assert.ok(viewOf(again.state, 'ogre').max_hp < viewOf(state, 'ogre').max_hp);
});

test('a Troll\'s severed limb can appear in Hunger of Hadar, which hurts it there', () => {
  const sorcerer = hero('sorcerer', 6, { wanted: ['aberrant-sorcery', 'hunger-of-hadar'], name: 'aberrant-sorcery-6' });
  const start = duel([`${sorcerer} B5`], ['troll H5'], { change: (_, find) => Object.assign(find('troll'), { hp: 30, max_hp: 94 }) });
  const cast = take(start, 'spell:hunger-of-hadar', { change: { area: { point: { x: 8, y: 5 } } } });
  assert.equal(cast.state.encounter.zones.length, 1);
  const cut = changed(take(cast.state, 'end-turn').state, (_, find) => { find('troll').taken = { total: 20, types: { slashing: 20 }, by: {} }; });
  const { state, events } = take(cut, 'end-turn');
  const limb = state.encounter.combatants.find(({ id }) => id.startsWith('troll-limb'));
  assert.ok(limb && state.encounter.zones.length);
  const named = events.filter(({ who, target }) => [who, target].includes(limb.id));
  assert.ok(named.length, 'the log says what the darkness does to it');
});

test('Cleave is for someone within 5 feet of the first target, and the tactics know it (page 90)', () => {
  const barbarian = hero('barbarian', 5, { wanted: ['berserker', 'greataxe'], name: 'cleaving-berserker' });
  // The bandit stands beside the guard, and the commoner behind the Barbarian.
  const start = duel([`${barbarian} C5`], ['guard D5', 'bandit D4', 'commoner B5']);
  const hit = take(start, 'attack:Greataxe:guard', { dice: [[20, 19]] }).state;
  const cleave = legalOptions(hit).filter(({ action }) => action.cleave);
  assert.deepEqual([...new Set(cleave.map(({ target }) => target))], ['bandit']);
  assert.throws(() => take(hit, { ...cleave[0], action: { ...cleave[0].action, target: 'commoner' } }));
  const seen = observe(hit, 'left').can.find(({ action }) => action.cleave);
  assert.deepEqual(seen.does.only, ['bandit']);
});

test('Cleave also comes after a hit that drops the first target, and not once that one has left the map (page 90)', () => {
  const barbarian = hero('barbarian', 5, { wanted: ['berserker', 'greataxe'], name: 'cleaving-berserker' });
  const start = (hitPoints) => duel([`${barbarian} C5`], ['guard D5', 'bandit D4', 'commoner B5'], { change: (_, find) => { find('guard').hp = hitPoints; } });
  const cleaves = (state) => legalOptions(state).filter(({ action }) => action.cleave).map(({ target }) => target);
  const dropped = take(start(1), 'attack:Greataxe:guard', { dice: [[20, 19]] }).state;
  assert.ok(get(dropped, 'guard').defeated);
  assert.deepEqual([...new Set(cleaves(dropped))], ['bandit']);
  const again = take(dropped, legalOptions(dropped).find(({ action }) => action.cleave), { dice: [[20, 19]] });
  assert.ok(hp(again.state, 'bandit') < 500);
  assert.deepEqual(cleaves(again.state), [], 'once a turn');
  const stands = take(start(500), 'attack:Greataxe:guard', { dice: [[20, 19]] }).state;
  const option = legalOptions(stands).find(({ action }) => action.cleave);
  const gone = changed(stands, (_, find) => { find('guard').position = null; });
  assert.deepEqual(cleaves(gone), []);
  assert.throws(() => take(gone, option));
});

test('Cleave also comes with the hit of an Opportunity Attack, once in every turn (page 90)', () => {
  const barbarian = hero('barbarian', 5, { wanted: ['berserker', 'greataxe'], name: 'cleaving-berserker' });
  // The guard walks away while the bandit still stands beside it. The commoner is behind the Barbarian.
  const start = duel(['guard D5', 'bandit D4', 'commoner B5'], [`${barbarian} C5`]);
  const leaves = (state, answers, dice) => take(state, 'move:G5', { answers, dice });
  const done = leaves(start, { opportunity: 'opportunity:Greataxe', cleave: 'cleave:' }, [[20, 19], [20, 18]]);
  const question = done.asked.find((text) => text.includes('cleave:'));
  assert.match(question, /cleave:bandit:Greataxe/);
  assert.doesNotMatch(question, /commoner/);
  assert.ok(hp(done.state, 'guard') < 500 && hp(done.state, 'bandit') < 500);
  assert.equal(get(done.state, barbarian).cleave_used, true);
  // Its own turn is another one.
  const mine = changed(done.state, (copy) => { copy.encounter.turn = 2; });
  const next = take(mine, 'end-turn').state;
  assert.equal(get(next, barbarian).cleave_used, false);
  // A miss doesn't bring it, and nobody has to use it.
  assert.ok(!leaves(start, { opportunity: 'opportunity:Greataxe' }, [[20, 2]]).asked.some((text) => text.includes('cleave:')));
  assert.equal(hp(leaves(start, { opportunity: 'opportunity:Greataxe' }, [[20, 19]]).state, 'bandit'), 500);
});

test('the tactics use a Cleave on someone else\'s turn', () => {
  const barbarian = hero('barbarian', 5, { wanted: ['berserker', 'greataxe'], name: 'cleaving-berserker' });
  const start = duel(['guard D5', 'bandit D4'], [`${barbarian} C5`]);
  const asked = applyOption(withDice(start, [20, 19]), legalOptions(start).find(({ id }) => id === 'move:G5')).state;
  const hit = applyOption(withDice(asked, [20, 19]), legalOptions(asked).find(({ id }) => id === 'opportunity:Greataxe')).state;
  assert.equal(decide(hit, content.profiles).id, 'cleave:bandit:Greataxe');
});

test('Cleave comes after a hit on a summoned creature that disappears when it drops (page 90)', () => {
  const barbarian = hero('barbarian', 5, { wanted: ['berserker', 'greataxe'], name: 'cleaving-berserker' });
  const druid = hero('druid', 5, { wanted: ['summon-beast'], name: 'calling-druid' });
  const called = take(duel([`${druid} H5`, 'ogre I5'], [`${barbarian} C5`]), 'spell:summon-beast:land').state;
  const spirit = called.encounter.combatants.find(({ summon }) => summon).id;
  const start = changed(called, (copy, find) => {
    put(find, spirit, 3, 4);
    put(find, 'ogre', 3, 5);
    put(find, barbarian, 2, 4);
    find(spirit).hp = 1;
    copy.encounter.turn = copy.encounter.order.indexOf(barbarian);
  });
  const hit = take(start, `attack:Greataxe:${spirit}`, { dice: [[20, 19]] }).state;
  assert.equal(get(hit, spirit), undefined, 'the spirit is gone');
  const cleaves = legalOptions(hit).filter(({ action }) => action.cleave);
  assert.deepEqual([...new Set(cleaves.map(({ target }) => target))], ['ogre']);
  assert.deepEqual(observe(hit, 'right').can.find(({ action }) => action.cleave).does.only, ['ogre']);
  assert.ok(hp(take(hit, cleaves[0], { dice: [[20, 19]] }).state, 'ogre') < 500);
});

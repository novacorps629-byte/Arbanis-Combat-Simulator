// Corrections after Antigravity's review of Allen's own subclasses: the Spellwise, the Inquisitor, the
// Blood Hawk, the Inked Debt and the College of the Cant. Rulings D268.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, computePlaySheet, resolve } from '../../engine/dist/node.js';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { usualVerses } from '../../src/rules/verses.js';
import { changed, content } from './arena.js';
import { duel, get, hp, only, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const VERSE = 'item:planted-verse:verse';
const ids = (state) => legalOptions(state).map(({ id }) => id);
const list = (texts) => texts.map((text) => (typeof text === 'string' ? { use: text.split(' ')[0], at: text.split(' ')[1] } : text));
/** A fight whose setup says more about somebody: `{ use, at, carry, verses, lifted, earworm }`. */
const scene = (friends, foes, how = {}) => {
  const [left, right] = [list(friends), list(foes)];
  const names = (members) => members.map(({ use, at }) => `${use} ${at}`);
  return duel(names(left), names(right), { sides: [{ name: 'left', members: left }, { name: 'right', members: right }], ...how });
};
const cant = (level, ...spells) => {
  const id = `sixth-cant-${level}-${spells.join('-')}`;
  if (!content.characters.has(id)) {
    const build = structuredClone(content.characters.get(hero('bard', level, { wanted: ['college-of-the-cant'], name: `sixth-cant-${level}` })));
    for (const key in build.choices) if (key.startsWith('class') && key.endsWith('#prepared')) build.choices[key] = spells;
    content.characters.set(id, build);
  }
  return id;
};
const soldier = hero('fighter', 5, { name: 'soldier', wanted: ['defense', 'champion'] });
const plants = (spell, level, to = soldier) => [{ to, spell, level }];
const unseen = (copy, find, id) => { find(id).conditions = ['invisible']; };

test('Planted Verse: a Thief releases one with an action, not with Fast Hands', () => {
  const thief = hero('rogue', 5, { name: 'sixth-thief', wanted: ['thief'] });
  const state = scene([{ use: cant(5, 'shatter'), at: 'B2', verses: plants('shatter', 2, thief) }, `${thief} D5`], ['ogre G5'], { turn: thief });
  const ways = legalOptions(state).filter(({ id }) => id.startsWith(VERSE));
  assert.ok(ways.length > 0);
  assert.deepEqual([...new Set(ways.map(({ cost }) => cost))], ['action']);
  assert.throws(() => take(state, { ...ways[0], action: { ...ways[0].action, bonus_action: true } }));
});

test('Planted Verse: its slot can not be regained while the verse waits', () => {
  const bard = cant(5, 'shatter');
  const spent = (state, level) => sheet(state, bard).play.spell_slots.find((x) => x.level === level).spent;
  const state = scene([{ use: bard, at: 'B2', carry: { 'pearl-of-power': 1 }, verses: plants('shatter', 3) }, `${soldier} D5`], ['ogre G5']);
  assert.equal(spent(state, 3), 1);
  assert.ok(!ids(state).some((id) => id.startsWith('item:pearl-of-power')));
  // Of two slots that are gone, the one it cast with comes back.
  const both = changed(state, (copy) => { copy.characters[bard].state.spell_slots_spent[2] = 2; });
  assert.equal(spent(take(both, 'item:pearl-of-power').state, 3), 1);
  // A Long Rest gives back the others too, and once the verse is over there is nothing to keep.
  const { build, state: now } = both.characters[bard];
  const rested = applyAction(build, now, content.catalog, { type: 'long_rest' }).state;
  assert.deepEqual(computePlaySheet(build, rested, content.catalog).play.spell_slots.map((x) => x.spent), [0, 0, 1]);
  const released = take(changed(state, (copy) => { copy.encounter.turn = copy.encounter.order.indexOf(soldier); }), VERSE).state;
  const later = changed(released, (copy) => { copy.encounter.turn = copy.encounter.order.indexOf(bard); });
  assert.equal(spent(take(later, 'item:pearl-of-power').state, 3), 0);
});

test('Planted Verse: only for somebody who can speak a language that the Bard knows', () => {
  const bard = cant(5, 'shatter');
  const giving = (to) => scene([{ use: bard, at: 'B2', verses: plants('shatter', 2, to) }, `${to} D5`], ['ogre G5']);
  assert.equal(get(giving('guard'), 'guard').verse.spell, 'shatter');
  // One understands Common and can't speak, one has no language, and one speaks another.
  for (const to of ['blink-dog', 'zombie', 'wolf']) assert.throws(() => giving(to), undefined, to);
  const alone = scene([`${bard} B2`, 'zombie D5', 'wolf D7'], ['ogre G5']);
  assert.deepEqual(usualVerses(alone, get(alone, bard)), []);
});

test('Strong Delivery: an attack that misses leaves the carrier its die', () => {
  const bard = cant(6, 'shatter');
  const state = scene([{ use: bard, at: 'B2', lifted: ['scorching-ray'], verses: plants('scorching-ray', 2) }, `${soldier} D5`], ['ogre G5'], { turn: soldier, change: (_, find) => { find(soldier).inspiration = { die: 8, by: bard }; } });
  const answers = { 'Strong Delivery': 'use:yes' };
  const missed = take(state, VERSE, { dice: [[20, 1], [20, 1], [20, 1]], answers });
  assert.equal(only(missed.events, 'attack').length, 3);
  assert.equal(hp(missed.state, 'ogre'), 500);
  assert.deepEqual(get(missed.state, soldier).inspiration, { die: 8, by: bard });
  // The first ray that hits has it, and only that one.
  const hit = take(state, VERSE, { dice: [[20, 1], [20, 15], [8, 7]], answers });
  assert.equal(hit.events.filter((event) => JSON.stringify(event).includes('Strong Delivery') && event.type !== 'answer' && event.type !== 'question').length > 0, true);
  const least = 7 + 2 * only(hit.events, 'attack').filter((x) => x.hit).length;
  assert.ok(500 - hp(hit.state, 'ogre') >= least);
  assert.equal(get(hit.state, soldier).inspiration, null);
});

test('Earworm: a Bard who does not see the carrier still sets off an area around it, whatever its size', () => {
  const bard = cant(14, 'shatter');
  const says = { use: bard, at: 'B2', earworm: { to: 'ogre', spell: 'shatter', level: 3 } };
  const state = Array.from({ length: 30 }, (_, i) => scene([says], ['ogre G5', 'guard M9'], { seed: i + 1, change: (copy, find) => unseen(copy, find, 'ogre') })).find((x) => get(x, 'ogre').verse);
  assert.ok(state);
  const after = take(state, 'earworm:shatter:ogre').state;
  assert.ok(hp(after, 'ogre') < 500);
  // Not over somebody else.
  assert.ok(!ids(state).includes('earworm:shatter:guard'));
});

test('Answer in Kind: what an ally has lost on an earlier turn of somebody else counts no more', () => {
  const me = hero('monk', 6, { wanted: ['warrior-of-the-blood-hawk'], name: 'sixth-hawk' });
  const on = (turn, wronged) => {
    const state = duel([`${me} C3`, `${soldier} C5`], ['ogre D3'], { turn, change: (_, find) => { find(me).wronged = wronged; } });
    return state;
  };
  const strikes = (state) => {
    const option = legalOptions(state).find(({ id }) => id === 'opportunity:ogre:Unarmed Strike' || id === 'attack:Unarmed Strike:ogre');
    return take(state, option, { answers: { 'Answer in Kind': 'use' } }).asked.some((text) => text.includes('Answer in Kind'));
  };
  assert.equal(strikes(on(me, { now: [], before: ['ogre'] })), true);
  const leaves = (wronged) => take(on('ogre', wronged), 'move:I4', { answers: { 'opportunity:': 'opportunity:', 'Answer in Kind': 'use' } }).asked.filter((text) => text.includes('Answer in Kind')).length;
  assert.equal(leaves({ now: [], before: ['ogre'] }), 0);
  assert.equal(leaves({ now: ['ogre'], before: [] }), 1);
});

const debtor = hero('barbarian', 14, { wanted: ['path-of-the-inked-debt', 'greataxe', 'handaxe', 'persuasion'], background: 'soldier', bonus: { str: 2, con: 1 }, name: 'sixth-debtor' });
const raging = (foes, more = () => {}, how = {}) => duel([`${debtor} G5`], foes, { ...how, change: (copy, find) => {
  Object.assign(copy.characters[debtor].state, { active: ['barbarian:rage'], inked: 3 });
  more(copy, find);
} });

test('The Reckoning: it gets up before its first attack, also with an enemy beside it', () => {
  const state = raging(['ogre H5', 'guard G3'], (copy) => { copy.characters[debtor].state.conditions = ['prone']; });
  const { state: after, events } = take(state, ids(state).find((id) => id.endsWith(':the-reckoning')), { answers: { 'use The Reckoning': 'use:' }, dice: [[20, 15]] });
  assert.ok(!viewOf(after, debtor).conditions.includes('prone'));
  assert.equal(only(events, 'attack')[0].mode ?? 'normal', 'normal');
});

test('Service: a creature that only flies goes too, wherever it is', () => {
  const goes = (foe, altitude) => take(raging([`${foe} H5`], (_, find) => { find(foe).altitude = altitude; }), 'attack:Greataxe', { dice: [[20, 19]], answers: { 'Goats, Iron': 'use:service', 'use Service': 'use:go' } });
  const asked = (foe, altitude) => goes(foe, altitude).asked.some((text) => text.includes('Goats, Iron') && text.includes('service'));
  assert.equal(asked('will-o-wisp', 0), true);
  assert.equal(asked('will-o-wisp', 5), true);
  assert.equal(asked('ogre', 0), true);
});

const SCORES = { str: 15, int: 14, con: 13, dex: 12, wis: 10, cha: 8 };
const wise = (level) => hero('fighter', level, { wanted: ['spellwise', 'greatsword', 'defense'], background: 'soldier', bonus: { str: 2, con: 1 }, scores: SCORES, name: `sixth-wise-${level}` });
const studied = (by, on) => ({ kind: 'studied', label: 'Study Opponent', by, on, ends: null, damage: null });

test('Guard: hearing an attacker is enough, unless it is hidden or makes no sound', () => {
  const me = wise(7);
  const asked = (change) => take(duel([`${me} C3`, 'guard E2'], ['ogre D3'], { turn: 'ogre', change: (copy, find) => { copy.encounter.marks.push(studied(me, 'ogre')); change(copy, find); } }), 'attack:Greatclub:guard', { dice: [[20, 1]] }).asked.some((text) => text.includes('use Guard'));
  assert.equal(asked((copy, find) => unseen(copy, find, 'ogre')), true);
  assert.equal(asked((copy, find) => { unseen(copy, find, 'ogre'); find('ogre').hidden = 25; }), false);
  assert.equal(asked((copy, find) => { unseen(copy, find, 'ogre'); copy.characters[me].state.conditions = ['deafened']; }), false);
});

test('Exploit: a weapon that deals two types leaves the choice, and it is still one technique', () => {
  const lit = (level) => {
    const me = wise(level);
    const start = scene([{ use: me, at: 'C3', carry: { 'flame-tongue': 1 } }], ['ogre D3'], { change: (copy) => copy.encounter.marks.push(studied(me, 'ogre')) });
    return { start, state: take(start, 'item:flame-tongue:flames').state };
  };
  const TECHNIQUE = 'use Spellwise Techniques';
  const strikes = (state, answer, sword = 'attack:Flame Tongue') => take(state, sword, { dice: [[20, 15]], answers: { [TECHNIQUE]: answer } });
  const asked = (done) => done.asked.filter((text) => text.includes(TECHNIQUE));
  const { start, state } = lit(7);
  const burns = strikes(state, 'use:exploit:fire');
  assert.match(asked(burns)[0], /^use:exploit Yes, with Exploit \(slashing\)/m);
  assert.match(JSON.stringify(only(burns.events, 'damage')), /"type":"fire","formula":"1d4"/);
  assert.match(JSON.stringify(only(strikes(state, 'use:exploit').events, 'damage')), /"type":"slashing","formula":"1d4"/);
  assert.ok(!asked(strikes(start, 'use:exploit', 'attack:Greatsword:ogre'))[0].includes('exploit:'));
  // Complete Mastery: two different techniques, so not Exploit with both types.
  const [first, second] = asked(strikes(lit(18).state, 'use:'));
  assert.ok(first.startsWith('use:exploit ') && !second.includes('exploit'), second);
});

test('Arcane Forensics: Detect Magic is in the spellbook, and another spell only if it was there already', () => {
  const me = hero('wizard', 3, { wanted: ['inquisitor'], name: 'sixth-inquisitor' });
  const build = structuredClone(content.characters.get(me));
  const key = Object.keys(build.choices).find((x) => x.endsWith('#arcane_forensics'));
  const choice = () => resolve(build, content.catalog).choices.find((x) => x.key === key);
  // The spellbook has it, so this one is open.
  assert.equal(choice().fixed, null);
  for (const other in build.choices) if (other !== key) build.choices[other] = build.choices[other].filter?.((id) => id !== 'detect-magic') ?? build.choices[other];
  build.choices[key] = ['grease'];
  assert.deepEqual(choice().fixed, ['detect-magic']);
  assert.ok(resolve(build, content.catalog).spells().has('detect-magic'));
});

test('Service: a swimmer only gets as far as its Swim Speed takes it, which is nowhere on dry land', () => {
  const asked = (foe) => take(raging([`${foe} H5`]), 'attack:Greataxe', { dice: [[20, 19]] }).asked.some((text) => text.includes('Goats, Iron') && text.includes('service'));
  for (const foe of ['reef-shark', 'giant-shark', 'shrieker-fungus']) assert.equal(asked(foe), false, foe);
  assert.equal(asked('will-o-wisp'), true);
  // In the water it swims away, half its Swim Speed at most.
  const field = content.maps.get('open-field-20x12');
  const lake = [...'HIJKLMNOPQRST'].flatMap((column) => Array.from({ length: 12 }, (_, i) => `${column}${i + 1}`));
  content.maps.set('sixth-lake', { ...field, id: 'sixth-lake', squares: { water: lake } });
  const wet = raging(['reef-shark H5'], () => {}, { map: 'sixth-lake' });
  const asks = take(wet, 'attack:Greataxe', { dice: [[20, 19]], answers: { 'Goats, Iron': 'use:service' } }).asked.find((text) => text.includes('use:go:'));
  const { x, y } = get(wet, 'reef-shark').position;
  const far = [...asks.matchAll(/use:go:(\d+),(\d+)/g)].map(([, a, b]) => Math.max(Math.abs(a - x), Math.abs(b - y)));
  assert.equal(Math.max(...far), 3);
});

test('Planted Verse: nobody releases one in a shape that can not speak or cast spells', () => {
  const releases = (who, change) => {
    const state = scene([{ use: cant(5, 'shatter'), at: 'B2', verses: plants('shatter', 2, who) }, `${who} D5`], ['ogre H5'], { turn: who, change });
    return ids(state).some((id) => id.startsWith(VERSE));
  };
  const shaped = (who, source) => releases(who, (copy) => { copy.characters[who].state.shape = { form: 'wolf', source }; });
  const druid = (level) => hero('druid', level, { name: `sixth-druid-${level}` });
  assert.equal(releases(soldier), true);
  assert.equal(shaped(soldier, 'polymorph'), false);
  // "You can't cast spells" (Wild Shape), until Beast Spells.
  assert.equal(shaped(druid(5), 'wild-shape'), false);
  assert.equal(shaped(druid(18), 'wild-shape'), true);
  // "Common (can't speak in wolf form)".
  assert.equal(releases('werewolf', (_, find) => { find('werewolf').form = 'wolf'; }), false);
  assert.equal(releases('werewolf', (_, find) => { find('werewolf').form = 'hybrid'; }), true);
});

test('Planted Verse: a bard with lifted spells still plants with everyone but itself', () => {
  const bard = hero('bard', 14, { wanted: ['college-of-the-cant', 'hypnotic-pattern', 'healing-word', 'dissonant-whispers'], name: 'sixth-lifted' });
  const state = scene([{ use: bard, at: 'B5', lifted: ['fireball'] }, 'guard I5', 'guard I6'], ['ogre N5']);
  const carriers = state.encounter.combatants.filter(({ verse }) => verse).map(({ id }) => id);
  assert.deepEqual(carriers, ['guard-1', 'guard-2']);
});

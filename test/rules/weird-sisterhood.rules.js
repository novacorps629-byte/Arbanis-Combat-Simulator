// The Warrior of the Weird Sisterhood (Build Plan, P37), from Chapter 5, Making a Character, as Allen
// approved it on 25 December 2026, with canon's changes of 26 December. Each test names the feature and quotes what it checks.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, combatantPassivePerception, computePlaySheet, seededRng } from '../../engine/dist/index.js';
import { applyOption, context, createFight, legalOptions, observe, whyNot } from '../../src/rules/fight.js';
import { afterFight } from '../../src/rules/rest.js';
import { attack, changed, content, endTurn, fight, strike } from './arena.js';
import { hero, mage } from './heroes.js';
import { at, FAIL, find, has, ids, later, lost, MAKE, only, scene, take, tough } from './spell-scenes.js';

const sister = (level) => hero('monk', level, { name: `sister-${level}`, wanted: ['warrior-of-the-weird-sisterhood'] });
const KEY = 'monk:focus-points';
const spent = (state, id) => state.characters[id].state.uses_spent[KEY] ?? 0;
const sheetOf = (id) => computePlaySheet(content.characters.get(id), engineState(id), content.catalog);
const engineState = (id) => fight([`${id} C3`], ['ogre G3']).characters[id].state;
const spells = (state) => new Set(legalOptions(state).filter(({ kind }) => kind === 'spell').map(({ action }) => action.spell));
const foretold = (id, ...rolls) => (copy) => { copy.characters[id].state.foretold = rolls; };
const both = (...changes) => (copy, get) => changes.forEach((change) => change(copy, get));
const pending = (state) => state.encounter.pending;
const answer = (state, id) => applyOption(state, find(state, id));

test('Truth Sense is on the sheet, and changes nothing in a fight', () => {
  assert.match(sheetOf(sister(3)).traits.find(({ name }) => name === 'Truth Sense').text, /Advantage on Wisdom \(Insight\) checks/);
});

test('Weird Words: from level 3, 2 Focus Points for Command, Charm Person or Dissonant Whispers', () => {
  const me = sister(3);
  const state = scene([`${me} C3`], ['bandit E3', 'ogre G3'], me);
  assert.deepEqual([...spells(state)].sort(), ['charm-person', 'command', 'dissonant-whispers']);
  const { wis } = sheetOf(me).modifiers;
  const { state: after, events } = take(state, 'spell:command:halt:free:ogre', { dice: [FAIL] });
  assert.equal(only(events, 'save')[0].dc, 8 + wis + 2, '8 + Wisdom modifier + Proficiency Bonus');
  assert.equal(spent(after, me), 2);
  assert.equal(at(after, me).used.action, true, 'a Magic action');
  assert.deepEqual(at(after, me).cast_this_turn.slot, false);
  assert.deepEqual([...spells(after)], []);
});

test('Weird Words: not with 1 Focus Point left', () => {
  const me = sister(3);
  const state = scene([`${me} C3`], ['bandit E3'], me, (copy) => { copy.characters[me].state.uses_spent[KEY] = 2; });
  assert.deepEqual([...spells(state)], []);
  assert.match(whyNot(state, { action: { type: 'cast', id: me, spell: 'command', word: 'halt', targets: ['bandit'], slot_level: 1, free: KEY } }).join(), /left/);
});

test('Weird Words: "provided that you can speak, and the target can hear you"', () => {
  const me = sister(3);
  const state = scene([`${me} C3`], ['bandit E3', 'ogre G3'], me, (_, get) => get('bandit').conditions.push('deafened'));
  assert.ok(!ids(state).some((id) => id.startsWith('spell:') && id.endsWith(':bandit')));
  assert.ok(ids(state).includes('spell:dissonant-whispers:free:ogre'));
  // In a Silence she can't speak.
  mage(5, 'silence');
  const quiet = scene(['mage B8'], [`${me} E3`, 'ogre G3'], 'mage');
  const { state: silent } = take(quiet, 'spell:silence', { change: { area: { point: { x: 4.5, y: 2.5 } } } });
  assert.deepEqual([...spells(later(silent, me))], []);
});

test('Empowered Words: a level for each additional point, up to 3, 4, 5 and 6 points in all', () => {
  const most = { 3: 1, 6: 2, 8: 2, 9: 3, 12: 3, 13: 4, 16: 4, 17: 5, 20: 5 };
  for (const [level, top] of Object.entries(most)) {
    const me = sister(Number(level));
    const state = scene([`${me} C3`], ['bandit E3', 'ogre G3'], me, foretold(me));
    const cast = (slot) => ({ action: { type: 'cast', id: me, spell: 'dissonant-whispers', targets: ['ogre'], slot_level: slot, free: KEY } });
    assert.deepEqual(whyNot(state, cast(top)), [], `level ${level}`);
    assert.notDeepEqual(whyNot(state, cast(top + 1)), [], `level ${level}`);
  }
});

test('Empowered Words: Dissonant Whispers hurts more, Charm Person takes one more, Suggestion stays as it is', () => {
  const me = sister(6);
  const state = scene([`${me} C3`], ['bandit E3', 'bandit E5', 'ogre G3'], me, tough('ogre'));
  const { state: after, events } = take(state, 'spell:dissonant-whispers:free:ogre', { change: { slot_level: 2 }, dice: [MAKE] });
  assert.equal(only(events, 'damage')[0].parts[0].formula, '4d6');
  assert.equal(spent(after, me), 3);
  const { events: two } = take(state, 'spell:charm-person:free:bandit-1', { change: { slot_level: 2, targets: ['bandit-1', 'bandit-2'] } });
  assert.equal(only(two, 'save').length, 2);
  assert.equal(find(state, 'spell:suggestion:free:ogre').choose?.slot_level, undefined);
});

test('Empowered Words never takes more points than she has left', () => {
  const me = sister(9);
  const state = scene([`${me} C3`], ['ogre E3'], me, (copy) => { copy.characters[me].state.uses_spent[KEY] = 6; });
  assert.deepEqual(find(state, 'spell:dissonant-whispers:free:ogre').choose.slot_level, [1, 2]);
});

test('Uncanny Observation: the Proficiency Bonus on Passive Perception, from level 6', () => {
  for (const [level, more] of [[3, 0], [6, 3], [9, 4]]) {
    const me = sister(level);
    const sheet = sheetOf(me);
    const plain = 10 + sheet.skills.find(({ skill }) => skill === 'perception').modifier;
    assert.equal(sheet.passive_perception, plain + more, `level ${level}`);
    const state = fight([`${me} C3`], ['ogre G3']);
    assert.equal(combatantPassivePerception(state.encounter, context(state), me), plain + more);
  }
});

test('Weird Vocabulary: from level 6, 3 points for Suggestion or Hold Person, and no material', () => {
  const me = sister(6);
  const state = scene([`${me} C3`], ['bandit E3', 'ogre G3'], me);
  assert.deepEqual([...spells(state)].sort(), ['charm-person', 'command', 'dissonant-whispers', 'hold-person', 'suggestion']);
  const { state: held } = take(state, 'spell:hold-person:free:bandit', { dice: [FAIL] });
  assert.ok(has(held, 'bandit', 'paralyzed'));
  assert.equal(spent(held, me), 3);
  // Zone of Truth takes the same, and does nothing in a fight, so it isn't offered.
  const { casts } = sheetOf(me).limited_uses.find(({ key }) => key === KEY);
  assert.equal(casts.costs.find(({ spells: list }) => list.includes('zone-of-truth')).uses, 3);
});

test('Weird Words covers the later spells too, unless the setting says only the first three', () => {
  const me = sister(9);
  const start = (value) => scene([`${me} C3`], ['bandit E3', 'ogre G3'], me, (_, get) => get('ogre').conditions.push('deafened'), { changes: { 'weirdWords.covers': value } });
  assert.deepEqual(find(start('all'), 'spell:hold-person:free:bandit').choose.slot_level, [2, 3]);
  assert.ok(!ids(start('all')).includes('spell:suggestion:free:ogre'));
  assert.equal(find(start('first'), 'spell:hold-person:free:bandit').choose?.slot_level, undefined);
  assert.ok(!ids(start('first')).includes('spell:dissonant-whispers:free:ogre'));
});

test('Weird Mastery: from level 17, 6 points for Mass Suggestion, and the targets leave', () => {
  assert.ok(!spells(scene([`${sister(16)} C3`], ['ogre E3'], sister(16))).has('mass-suggestion'));
  const me = sister(17);
  const state = scene([`${me} C3`], ['ogre E3', 'bandit E5'], me, foretold(me));
  const { state: after, events } = take(state, 'spell:mass-suggestion:free:ogre', { change: { targets: ['ogre', 'bandit'] }, dice: [FAIL, FAIL] });
  assert.equal(only(events, 'save').length, 2);
  assert.equal(spent(after, me), 6);
  assert.ok(has(after, 'ogre', 'charmed'));
  assert.ok(after.encounter.marks.some(({ on, modifier }) => on === 'ogre' && modifier?.charmed === 'leaves'));
  // Geas takes a minute to cast, so there is no time for it in a fight.
  assert.ok(!spells(state).has('geas'));
});

test('Weird Mastery: Mass Suggestion once and Geas twice, back only on a Long Rest', () => {
  const me = sister(17);
  const MASS = 'monk:weird-mastery-mass-suggestion';
  const max = (key) => sheetOf(me).limited_uses.find((use) => use.key === key).max;
  assert.deepEqual([max(MASS), max('monk:weird-mastery-geas')], [1, 2]);
  assert.ok(!sheetOf(sister(16)).limited_uses.some(({ key }) => key === MASS));
  const start = scene([`${me} C3`], ['ogre E3'], me, foretold(me));
  const { state } = take(start, 'spell:mass-suggestion:free:ogre', { dice: [MAKE] });
  assert.equal(state.characters[me].state.uses_spent[MASS], 1);
  const again = { action: { type: 'cast', id: me, spell: 'mass-suggestion', targets: ['ogre'], slot_level: 6, free: KEY } };
  const next = later(state, me);
  assert.ok(spells(next).has('suggestion') && !spells(next).has('mass-suggestion'), 'she has the points, but not the use');
  assert.match(whyNot(next, again).join(), /Weird Mastery: Mass Suggestion/);
  // A Short Rest brings her points back, and not the use. A Long Rest brings both.
  const build = content.characters.get(me);
  const rest = (type) => applyAction(build, state.characters[me].state, content.catalog, { type }, { rng: seededRng(3) }).state.uses_spent;
  assert.deepEqual(rest('short_rest'), { [MASS]: 1 });
  assert.deepEqual(rest('long_rest'), {});
});

test('Weird Words are ki, not magic: "Counterspell can\'t stop them"', () => {
  const me = sister(17);
  mage(5, 'counterspell', 'hold-person');
  const state = scene([`${me} C3`], ['mage G3', 'bandit E3'], me, foretold(me));
  for (const id of ['command:halt', 'dissonant-whispers', 'hold-person', 'mass-suggestion']) {
    const { state: asked } = applyOption(state, find(state, `spell:${id}:free:bandit`));
    assert.notEqual(pending(asked)?.kind, 'counterspell', id);
  }
  // A spell from a slot still can be stopped.
  const other = hero('bard', 6, { name: 'spellcaster', wanted: ['hold-person'] });
  const theirs = scene([`${other} C3`], ['mage G3', 'bandit E3'], other);
  assert.equal(pending(applyOption(theirs, find(theirs, 'spell:hold-person:bandit')).state)?.kind, 'counterspell');
});

test('Weird Words are ki, not magic: Dispel Magic can\'t end them (Allen, 28 December 2026)', () => {
  const me = sister(17);
  mage(5, 'dispel-magic');
  const dispels = (state) => legalOptions(state).filter(({ action }) => action.spell === 'dispel-magic' && action.targets?.[0] === 'bandit');
  const byHand = { action: { type: 'cast', id: 'mage', spell: 'dispel-magic', targets: ['bandit'], slot_level: 3 } };
  const start = scene([`${me} C3`], ['mage G3', 'bandit E3'], me, foretold(me));
  for (const [id, condition] of [['charm-person', 'charmed'], ['hold-person', 'paralyzed'], ['suggestion', 'charmed'], ['mass-suggestion', 'charmed']]) {
    const { state } = take(start, `spell:${id}:free:bandit`, { dice: [FAIL] });
    assert.ok(has(state, 'bandit', condition), id);
    const now = later(state, 'mage');
    assert.deepEqual(dispels(now), [], `${id}: nothing for it to end`);
    const { state: after } = applyOption(now, byHand);
    assert.ok(has(after, 'bandit', condition), `${id}: it goes on`);
    assert.equal(at(after, 'mage').used.action, true, 'Dispel Magic was cast');
  }
  // The same spell from a slot is magic, and ends.
  const other = hero('bard', 6, { name: 'spellcaster', wanted: ['hold-person'] });
  const theirs = scene([`${other} C3`], ['mage G3', 'bandit E3'], other);
  const { state: held } = take(theirs, 'spell:hold-person:bandit', { dice: [FAIL] });
  const [way] = dispels(later(held, 'mage'));
  assert.ok(has(held, 'bandit', 'paralyzed') && way);
  assert.ok(!has(applyOption(later(held, 'mage'), way).state, 'bandit', 'paralyzed'));
  // With both from the same caster, only the one from the slot ends.
  const { state: spoken } = take(start, 'spell:charm-person:free:bandit', { dice: [FAIL] });
  const twice = later(spoken, 'mage', (copy) => {
    const words = copy.encounter.effects.find(({ target, condition }) => target === 'bandit' && condition === 'charmed');
    const { ki, ...slotted } = words;
    assert.equal(ki, true);
    copy.encounter.effects.push({ ...slotted, id: 'slotted', level: 1 });
  });
  const { state: left } = take(twice, dispels(twice)[0]);
  assert.deepEqual(left.encounter.effects.filter(({ condition }) => condition === 'charmed').map(({ ki }) => ki), [true]);
});

test('Mass Suggestion: a charmed target does nothing to anyone until it is hurt', () => {
  const me = sister(17);
  const state = scene([`${me} C3`], ['ogre D3'], me, both(foretold(me), tough('ogre')));
  const { state: after } = take(state, 'spell:mass-suggestion:free:ogre', { dice: [FAIL] });
  assert.ok(!legalOptions(later(after, 'ogre')).some(({ kind }) => kind === 'attack'));
  const { state: hurt } = take(later(after, me), attack(later(after, me), 'Unarmed Strike', 'ogre'), { dice: [MAKE] });
  assert.ok(!has(hurt, 'ogre', 'charmed'));
  assert.ok(legalOptions(later(hurt, 'ogre')).some(({ kind }) => kind === 'attack'));
});

// --- Dissonant Whispers ---------------------------------------------------------------------------

const feetFrom = (state, a, b) => 5 * Math.max(Math.abs(at(state, a).position.x - at(state, b).position.x), Math.abs(at(state, a).position.y - at(state, b).position.y));

test('Dissonant Whispers: who fails runs as far as it can with its Reaction, past an Opportunity Attack', () => {
  const me = sister(3);
  const state = scene([`${me} C3`, 'fighter E5'], ['ogre E3'], me, tough('ogre'));
  const { state: after, events } = take(state, 'spell:dissonant-whispers:free:ogre', { dice: [FAIL], yes: ({ kind }) => kind === 'reaction' });
  assert.ok(lost(events, 'ogre') > 0);
  assert.equal(feetFrom(after, me, 'ogre') - feetFrom(state, me, 'ogre'), 40, 'its whole Speed');
  assert.equal(at(after, 'ogre').used.reaction, true);
  assert.equal(at(after, 'ogre').moved, 0, "not its turn's movement");
  assert.ok(only(events, 'attack').some(({ who, target }) => who === 'fighter' && target === 'ogre'));
  assert.deepEqual(after.encounter.marks.filter(({ kind }) => kind === 'bolting'), []);
});

test('Dissonant Whispers: no flight on a made save, or without a Reaction', () => {
  const me = sister(3);
  const state = scene([`${me} C3`], ['ogre E3'], me, tough('ogre'));
  const { state: made, events } = take(state, 'spell:dissonant-whispers:free:ogre', { dice: [MAKE] });
  assert.deepEqual(at(made, 'ogre').position, at(state, 'ogre').position);
  assert.ok(lost(events, 'ogre') > 0, 'half as much damage only');
  const used = changed(state, (_, get) => { get('ogre').used.reaction = true; });
  const { state: stuck } = take(used, 'spell:dissonant-whispers:free:ogre', { dice: [FAIL] });
  assert.deepEqual(at(stuck, 'ogre').position, at(state, 'ogre').position);
});

test('Dissonant Whispers works the same from a spell slot', () => {
  mage(1, 'dissonant-whispers');
  const state = scene(['mage C3'], ['ogre E3'], 'mage', tough('ogre'));
  const { state: after } = take(state, 'spell:dissonant-whispers:ogre', { dice: [FAIL] });
  assert.equal(feetFrom(after, 'mage', 'ogre'), 50);
});

// --- Prescience -----------------------------------------------------------------------------------

test('Prescience: two d20s on a Long Rest, from level 11, in the log and kept through the day', () => {
  assert.equal(engineState(sister(9)).foretold, undefined);
  const me = sister(11);
  const start = fight([`${me} C3`], ['ogre G3']);
  const rolls = start.opening.filter(({ type, cause }) => type === 'roll' && cause === 'Prescience');
  assert.equal(rolls.length, 1);
  assert.deepEqual(rolls[0].dice, start.characters[me].state.foretold);
  assert.equal(rolls[0].dice.length, 2);
  // What is unused is lost, and there are two new ones.
  const build = content.characters.get(me);
  const { state } = applyAction(build, { ...start.characters[me].state, foretold: [7] }, content.catalog, { type: 'long_rest' }, { rng: seededRng(3) });
  assert.equal(state.foretold.length, 2);
});

test('Prescience: a fight without her rolls no other dice than before', () => {
  assert.ok(!fight(['fighter C3'], ['ogre G3']).opening.some(({ type }) => type === 'roll'));
});

test('Prescience: her own attack, before the roll, with no die rolled and no Reaction', () => {
  const me = sister(11);
  const state = scene([`${me} C3`], ['ogre D3'], me, both(foretold(me, 20, 5), tough('ogre')));
  const { state: asked } = strike(state, 'Unarmed Strike', 'ogre');
  assert.equal(pending(asked).about.moment, 'attack_declared');
  assert.equal(pending(asked).about.d20, 20);
  assert.deepEqual(pending(asked).rolls, [], 'nothing is rolled yet');
  const { state: after, events } = answer(asked, 'use');
  const [roll] = only(events, 'attack');
  assert.deepEqual([roll.d20, roll.dice, roll.replaced, roll.critical], [20, [], 'Prescience (20)', true]);
  assert.equal(at(after, me).used.reaction, false);
  assert.deepEqual(after.characters[me].state.foretold, [5]);
});

test('Prescience: "only once per turn", and again on the next turn', () => {
  const me = sister(11);
  const state = scene([`${me} C3`], ['ogre D3'], me, both(foretold(me, 20, 5), tough('ogre')));
  const { state: once } = answer(strike(state, 'Unarmed Strike', 'ogre').state, 'use');
  assert.equal(pending(strike(once, 'Unarmed Strike', 'ogre').state), null);
  const { state: next } = take(once, 'end-turn');
  const { state: asked } = strike(later(next, 'ogre'), 'Greatclub', me);
  assert.equal(pending(asked).combatant, me);
  const { state: none, events } = answer(asked, 'use');
  assert.equal(only(events, 'attack')[0].hit, false, 'a 5 misses her');
  assert.deepEqual(none.characters[me].state.foretold, []);
});

test('Prescience: each number can be turned down, and equal ones are asked about once', () => {
  const me = sister(11);
  const state = scene([`${me} C3`], ['ogre D3'], me, foretold(me, 12, 5));
  let { state: asked } = strike(state, 'Unarmed Strike', 'ogre');
  asked = answer(asked, 'decline').state;
  assert.equal(pending(asked).about.d20, 5);
  assert.equal(only(answer(asked, 'decline').events, 'attack')[0].dice.length, 1);
  const same = changed(state, foretold(me, 9, 9));
  assert.equal(pending(answer(strike(same, 'Unarmed Strike', 'ogre').state, 'decline').state), null);
});

test('Prescience: saves of enemies, her own saves and checks', () => {
  const me = sister(11);
  const state = scene([`${me} C3`], ['bandit E3', 'ogre G3'], me, foretold(me, 2));
  const { state: held, events } = take(state, 'spell:hold-person:free:bandit', { yes: ({ id }) => id === 'use' });
  assert.equal(only(events, 'save')[0].replaced, 'Prescience (2)');
  assert.ok(has(held, 'bandit', 'paralyzed'));
  assert.equal(at(held, 'bandit').used.reaction, false);
  // Its own save: a creature it can see casts at it. Its own check: getting out of a grapple.
  mage(5, 'hold-person');
  const theirs = scene(['mage C3'], [`${me} E3`], 'mage', foretold(me, 18));
  const { events: hers } = take(theirs, `spell:hold-person:${me}`, { yes: ({ id }) => id === 'use' });
  assert.equal(only(hers, 'save')[0].replaced, 'Prescience (18)');
  const grabbed = scene([`${me} C3`], ['ogre D3'], me, (copy, get) => {
    foretold(me, 19)(copy);
    get(me).effects = [];
    copy.encounter.effects.push({ id: 'hold', target: me, source: 'ogre', condition: 'grappled', label: 'Grapple', escape_dc: 14, ends_on: [] });
  });
  const free = legalOptions(grabbed).find(({ action }) => action.type === 'escape');
  if (free) assert.equal(only(take(grabbed, free, { yes: ({ id }) => id === 'use' }).events, 'check')[0].d20, 19);
  assert.ok(free, 'she can try to escape');
});

test('Prescience: only creatures she can see, but always her own rolls', () => {
  const me = sister(11);
  const state = scene([`${me} C3`, 'fighter C4'], ['ogre D3'], 'ogre', both(foretold(me, 5), (copy) => copy.characters[me].state.conditions.push('blinded')));
  assert.equal(pending(strike(state, 'Greatclub', 'fighter').state), null);
  const mine = later(state, me);
  assert.equal(pending(strike(mine, 'Unarmed Strike', 'ogre').state).about.d20, 5);
  const seen = changed(state, (copy) => { copy.characters[me].state.conditions = []; });
  assert.equal(pending(strike(seen, 'Greatclub', 'fighter').state).combatant, me);
});

test('Prescience: her own Death Saving Throw is a saving throw', () => {
  const me = sister(11);
  const state = scene([`${me} C3`, 'fighter C4'], ['ogre G3'], 'ogre', both(foretold(me, 20), (copy) => { copy.characters[me].state.hp.current = 0; }));
  let now = state;
  for (let i = 0; i < 4 && !pending(now); i++) now = endTurn(now).state;
  assert.match(pending(now).question, /Prescience \(20\)/);
  const { state: up } = answer(now, 'use');
  assert.equal(up.characters[me].state.hp.current, 1);
  assert.deepEqual(up.characters[me].state.foretold, []);
});

test('Prescience: what is left goes on to the next fight of the day', () => {
  const me = sister(11);
  const state = changed(fight([`${me} C3`], ['ogre G3']), foretold(me, 8));
  const over = changed(state, (copy, get) => { Object.assign(get('ogre'), { hp: 0, defeated: true }); copy.over = { winner: 'left', reason: 'defeated', rounds: 1 }; });
  const carried = afterFight(over, 'left');
  assert.deepEqual(carried[me].state.foretold, [8]);
  const next = createFight({ id: 'next', map: 'open-field-20x12', sides: [{ name: 'left', members: [{ use: me, at: 'C3' }] }, { name: 'right', members: [{ use: 'ogre', at: 'G3' }] }] }, content, 2, {}, { [me]: carried[me].state });
  assert.deepEqual(next.characters[me].state.foretold, [8]);
});

test("a side is told the DC of its own spell's save, and never an enemy's", () => {
  const me = sister(11);
  const state = scene([`${me} C3`], ['bandit E3'], me, foretold(me, 2));
  const { state: asked } = applyOption(state, find(state, 'spell:hold-person:free:bandit'));
  assert.equal(observe(asked, 'left').asked.dc, pending(asked).about.dc);
  assert.equal(observe(asked, 'left').asked.does.roll, 'save');
  mage(5, 'hold-person');
  const theirs = scene(['mage C3'], [`${me} E3`], 'mage', foretold(me, 18));
  const { state: aimed } = applyOption(theirs, find(theirs, `spell:hold-person:${me}`));
  assert.equal(pending(aimed).combatant, me);
  assert.equal(observe(aimed, 'right').asked.dc, undefined);
});

test('the setting only takes the values it knows', () => {
  const me = sister(6);
  assert.throws(() => fight([`${me} C3`], ['ogre G3'], { changes: { 'weirdWords.covers': 'some' } }), /can't be/);
});

const rolled = (events) => only(events, 'damage')[0].total;
test('The Pale Lurker (P38): Weird Words reach it as a Humanoid, with Disadvantage, and Whispers hurt double', () => {
  const me = sister(6);
  const state = scene([`${me} C3`], ['pale-lurker E3', 'ogre G3'], me, tough('pale-lurker'));
  assert.ok(ids(state).includes('spell:charm-person:free:pale-lurker'), 'Charm Person is for Humanoids');
  assert.ok(ids(state).includes('spell:hold-person:free:pale-lurker'));
  const { state: after, events } = take(state, 'spell:dissonant-whispers:free:pale-lurker', { dice: [MAKE, FAIL, [6, 4], [6, 4]] });
  const save = only(events, 'save')[0];
  assert.equal(save.mode, 'disadvantage');
  assert.equal(save.success, false);
  assert.equal(lost(events, 'pale-lurker'), 2 * rolled(events));
  assert.ok(!at(after, 'pale-lurker').exposed, 'and nothing else does');
  // A wizard's own spell sees an Aberration, and has no such hold on it.
  mage(5, 'charm-person', 'dissonant-whispers');
  const other = scene(['mage C3'], ['pale-lurker E3', 'ogre G3'], 'mage', tough('pale-lurker'));
  assert.ok(!ids(other).includes('spell:charm-person:pale-lurker'));
  const plain = take(other, 'spell:dissonant-whispers:pale-lurker', { dice: [FAIL, [6, 4], [6, 4]] });
  assert.notEqual(only(plain.events, 'save')[0].mode, 'disadvantage');
  assert.equal(lost(plain.events, 'pale-lurker'), rolled(plain.events));
});
test("Forget Me (P38): Truth Sense gives Advantage on the save", () => {
  const me = sister(3);
  const state = scene(['pale-lurker C3'], [`${me} E3`, 'ogre G3'], 'pale-lurker');
  const saves = ['ogre', me].map((who) => {
    const id = ids(state).find((x) => /forget/i.test(x) && x.endsWith(`:${who}`));
    return only(take(state, id).events, 'save')[0].mode;
  });
  assert.notEqual(saves[0], 'advantage');
  assert.equal(saves[1], 'advantage');
});

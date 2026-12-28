// The half-lamp (a dhampir) of Chapter 5, as Allen's Final Draft Candidate has it: all of its
// traits. Each part is also tested where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { unfinishedOfCharacter } from '../../src/run/unfinished.js';
import { readRequest } from '../../src/run/request.js';
import { duel, hp, left, lost, only, take } from './duel.js';
import { changed, content } from './arena.js';
import { hero } from './heroes.js';

const POOL = 'borrowed-life';
const half = (classId, level, more = {}) => hero(classId, level, { species: 'half-lamp', name: `half-${classId}-${level}`, ...more });
const bite = (target) => `attack:Bite:${target}`;
const lineOf = (state, id) => viewOf(state, id).attacks.find(({ name }) => name === 'Bite');
const draw = { 'Borrowed Life': 'use' };
/** The half-lamp beside each of these, hurt enough to be healed by anything. */
const start = (me, foes, change = () => {}) => duel([`${me} C3`, 'guard D2'], foes, { change: (copy, find) => {
  copy.characters[find(me).character].state.hp.current = 1;
  change(copy, find);
} });

test('Bite: 1d4 plus the better of Strength and Dexterity, with proficiency', () => {
  for (const [classId, ability] of [['rogue', 'dex'], ['fighter', 'str']]) {
    const me = half(classId, 1);
    const state = start(me, ['bandit D3']);
    const { modifiers, proficiency_bonus: bonus } = viewOf(state, me);
    const line = lineOf(state, me);
    assert.equal(line.ability, ability);
    assert.equal(line.attack_bonus, modifiers[ability] + bonus);
    assert.deepEqual(line.damage_parts, [{ dice: '1d4', bonus: modifiers[ability], type: 'piercing' }]);
    const done = take(state, bite('bandit'), { dice: [[20, 18], [4, 3]] });
    assert.equal(lost(state, done, 'bandit'), 3 + modifiers[ability]);
    assert.equal(hp(done.state, me), 1, 'nothing back without Borrowed Life');
    assert.equal(left(done.state, me, POOL), 2);
  }
  assert.equal(lineOf(duel([`${hero('fighter', 1)} C3`], ['bandit D3']), 'fighter-1'), undefined, 'a Human has none');
});

test('Borrowed Life: Necrotic damage, and as many Hit Points back from a Humanoid', () => {
  const me = half('rogue', 1);
  const state = start(me, ['bandit D3']);
  const { dex } = viewOf(state, me).modifiers;
  const done = take(state, bite('bandit'), { dice: [[20, 18], [4, 3], [6, 5]], answers: draw });
  assert.equal(lost(state, done, 'bandit'), 3 + dex + 5);
  assert.ok(JSON.stringify(only(done.events, 'damage')).includes('necrotic'));
  assert.equal(hp(done.state, me), 1 + 5);
  assert.equal(left(done.state, me, POOL), 1);
  // A Critical Hit rolls its dice twice too.
  const critical = take(state, bite('bandit'), { dice: [[20, 20], [4, 3], [4, 1], [6, 5], [6, 2]], answers: draw });
  assert.equal(hp(critical.state, me), 1 + 7);
  assert.equal(take(state, bite('bandit'), { dice: [[20, 1]] }).asked.length, 0, 'not on a miss');
  assert.equal(take(state, 'attack:Unarmed Strike:bandit', { dice: [[20, 18]] }).asked.length, 0, 'only with a Bite');
});

test('Borrowed Life heals nothing from a creature that is no Humanoid, and does nothing to Undead and Constructs', () => {
  const me = half('rogue', 1);
  const state = start(me, ['ogre D3', 'zombie B2', 'animated-armor B3']);
  const { dex } = viewOf(state, me).modifiers;
  const giant = take(state, bite('ogre'), { dice: [[20, 18], [4, 3], [6, 5]], answers: draw });
  assert.equal(lost(state, giant, 'ogre'), 3 + dex + 5);
  assert.equal(hp(giant.state, me), 1);
  assert.equal(left(giant.state, me, POOL), 1);
  for (const who of ['zombie', 'animated-armor']) {
    const done = take(state, bite(who), { dice: [[20, 19], [4, 3]] });
    assert.ok(lost(state, done, who) > 0, 'the Bite itself still hurts');
    assert.ok(!done.asked.some((text) => text.includes('Borrowed Life')), who);
  }
});

test('Borrowed Life gives back only what gets through', () => {
  const me = half('rogue', 1);
  // Dace is a Humanoid with Resistance to Necrotic damage.
  const state = start(me, ['dace D3']);
  const done = take(state, bite('dace'), { dice: [[20, 18], [4, 3], [6, 5]], answers: draw });
  assert.equal(hp(done.state, me), 1 + 2, 'half of 5');
});

test('Borrowed Life: once per turn, as often as the Proficiency Bonus, and more dice at levels 5, 11 and 17', () => {
  for (const [level, dice] of [[4, 1], [5, 2], [10, 2], [11, 3], [16, 3], [17, 4]]) {
    const me = half('fighter', level);
    const state = start(me, ['bandit D3']);
    assert.equal(left(state, me, POOL), viewOf(state, me).proficiency_bonus);
    const done = take(state, bite('bandit'), { dice: [[20, 17], [4, 3], ...Array(dice).fill([6, 5])], answers: draw });
    assert.equal(hp(done.state, me), 1 + 5 * dice, `level ${level}`);
    if (level < 5) continue;
    const again = take(done.state, bite('bandit'), { dice: [[20, 17], [4, 3]] });
    assert.ok(!again.asked.some((text) => text.includes('Borrowed Life')), 'once per turn');
  }
  const me = half('fighter', 1);
  const spent = start(me, ['bandit D3'], (copy, find) => { const now = copy.characters[find(me).character];
    const { key } = engine.computePlaySheet(now.build, now.state, content.catalog).play.uses.find((use) => use.key.endsWith(`:${POOL}`));
    now.state.uses_spent = { [key]: 2 }; });
  assert.equal(left(spent, me, POOL), 0);
  assert.ok(!take(spent, bite('bandit'), { dice: [[20, 18]] }).asked.some((text) => text.includes('Borrowed Life')));
});

test('A Bite is an Unarmed Strike: a Monk can bite in a Flurry of Blows, with 1d4 and Force damage', () => {
  const me = half('monk', 6);
  const state = start(me, ['bandit D3']);
  const { dex } = viewOf(state, me).modifiers;
  const flurry = take(state, 'feature:monk:flurry-of-blows').state;
  const option = legalOptions(flurry).find(({ id }) => id.startsWith('attack:Bite:granted:bandit'));
  assert.ok(option, 'a strike of the Flurry');
  const done = take(flurry, option, { dice: [[20, 18], [4, 3], [6, 5], [6, 4]], answers: draw });
  assert.equal(lost(flurry, done, 'bandit'), 3 + dex + 9);
  assert.equal(hp(done.state, me), 1 + 9);
  assert.ok(JSON.stringify(only(done.events, 'damage')).includes('force'));
  assert.ok(legalOptions(done.state).some(({ id }) => id.includes('stunning-strike')), 'Stunning Strike follows it');
});

test('A Druid in the form of a Beast has no Bite of its own', () => {
  const me = half('druid', 2);
  content.characters.set(me, { ...content.characters.get(me), forms: ['wolf', 'riding-horse', 'spider', 'rat'] });
  const state = start(me, ['bandit D3']);
  assert.ok(lineOf(state, me)?.unarmed);
  const shape = legalOptions(state).find(({ id }) => id === 'shape:wolf');
  assert.ok(shape);
  const wolf = take(state, shape).state;
  assert.equal(lineOf(wolf, me)?.unarmed, undefined, "the wolf's own");
  assert.ok(!take(wolf, 'attack:Bite:bandit', { dice: [[20, 18]] }).asked.some((text) => text.includes('Borrowed Life')));
});

test('Darkvision to 60 feet, and Resistance to Necrotic damage alone', () => {
  const me = half('rogue', 1);
  const sheetOf = (id) => { const { build, state } = duel([`${id} C3`], ['bandit D3']).characters[id]; return engine.computePlaySheet(build, state, content.catalog); };
  assert.equal(sheetOf(me).darkvision, 60);
  assert.deepEqual(sheetOf(me).resistances, ['necrotic']);
  assert.deepEqual(sheetOf(hero('rogue', 1)).resistances, []);
  // One half-lamp draws on another: half of 5 gets through, and that is what comes back.
  const other = half('fighter', 1);
  const state = duel([`${me} C3`], [`${other} D3`], { change: (copy, find) => { copy.characters[find(me).character].state.hp.current = 1; } });
  const { dex } = viewOf(state, me).modifiers;
  const done = take(state, bite(other), { dice: [[20, 18], [4, 3], [6, 5]], answers: draw });
  assert.equal(lost(state, done, other), 3 + dex + 2);
  assert.equal(hp(done.state, me), 1 + 2);
});

test('Half-Dead: it never suffocates, and what engulfs it still holds it', () => {
  const engulfed = (who) => {
    const state = duel(['water-elemental C3'], [`${who} H3`], { change: (_, find) => {
      find(who).position = { ...find('water-elemental').position };
    } });
    const { state: held } = take(state, { action: { type: 'save_action', id: 'water-elemental', ability: 'Whelm', targets: [who] } }, { dice: [[20, 1]] });
    return held.encounter.effects.filter(({ target }) => target === who);
  };
  const plain = engulfed(hero('fighter', 10));
  const mine = engulfed(half('fighter', 10));
  assert.ok(plain.some(({ suffocates }) => suffocates));
  assert.ok(mine.length && !mine.some(({ suffocates }) => suffocates));
});

test('Tracker of the Dead: Advantage to find a hidden Undead, and nothing more for anyone else who hides', () => {
  const searching = (me, foes, hiding) => {
    // Whoever hides does so in the fog, which doesn't get in the way of the search.
    const foggy = (state, change) => changed(state, (copy, find) => {
      copy.map.clouds = [{ squares: ['7,2', '9,2'], level: 'heavy', magical: false }];
      change(copy, find);
    });
    let state = duel([`${me} C3`], foes);
    for (const id of Object.keys(hiding)) state = take(foggy(state, ({ encounter }) => { encounter.turn = encounter.order.indexOf(id); }), 'action:hide', { dice: [[20, 20]] }).state;
    return foggy(state, ({ encounter }, find) => {
      encounter.turn = 0;
      for (const [id, dc] of Object.entries(hiding)) find(id).hidden = dc;
    });
  };
  const me = half('rogue', 1);
  const found = (state, dice) => { const done = take(state, 'action:search', { dice }); return Object.fromEntries(done.state.encounter.combatants.filter(({ monster }) => monster).map(({ id, hidden }) => [id, hidden === null])); };
  const bonus = viewOf(searching(me, ['zombie H3'], {}), me).skills.perception;
  const dc = 15 + bonus;
  assert.deepEqual(found(searching(me, ['zombie H3'], { zombie: dc }), [[20, 2], [20, 15]]), { zombie: true });
  assert.deepEqual(found(searching(me, ['bandit H3'], { bandit: dc }), [[20, 2]]), { bandit: false });
  assert.deepEqual(found(searching(hero('rogue', 1), ['zombie H3'], { zombie: 30 }), [[20, 2]]), { zombie: false });
  // Both at once: the second d20 is only for the Undead.
  const both = searching(me, ['zombie H3', 'bandit J3'], { zombie: dc, bandit: dc });
  assert.deepEqual(found(both, [[20, 2], [20, 15]]), { zombie: true, bandit: false });
  assert.deepEqual(found(both, [[20, 15], [20, 2]]), { zombie: true, bandit: true });
});

test('"Dhampir" means the half-lamp too, and nothing about it is unfinished', () => {
  for (const word of ['half-lamp', 'dhampir']) {
    assert.equal(JSON.stringify(readRequest(`a level 3 ${word} rogue against 2 bandits`, content)).includes('"species":"half-lamp"'), true, word);
  }
  const unfinished = unfinishedOfCharacter(content.characters.get(half('rogue', 1)), {}, content);
  assert.ok(!JSON.stringify(unfinished).includes('Half-Lamp'));
});

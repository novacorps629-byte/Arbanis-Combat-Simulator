// The tactics of the Cauldron Witch and the Malefic Witch (P36), and whole fights with both.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions } from '../../src/rules/fight.js';
import { decide } from '../../src/ai/decide.js';
import { changed, onTurnOf, withDice } from '../rules/arena.js';
import { hero } from '../rules/heroes.js';
import { playOut, scene, turn } from './tactics.js';

const steady = { aggression: 0.6, cunning: 0.6, spending: 0.6 };
const witch = (tradition, level, ...wanted) => hero('witch', level, { wanted: [tradition, ...wanted], name: `ai-${[tradition, level, ...wanted].join('-')}` });
const carrying = (copy, who, items) => {
  const { inventory } = copy.characters[who].state;
  items.forEach((item, n) => inventory.push({ ...inventory[0], id: `brew-${n}`, item, variant: null, base: null, qty: 1, equipped: false }));
};
const placed = (left, right, on, change = () => {}) => {
  const made = scene(left, right, { profiles: [steady, steady] });
  made.state = onTurnOf(made.state, on, (copy, get) => {
    for (const { state } of Object.values(copy.characters)) Object.assign(state, { heroic_inspiration: false, foretold: [] });
    if (get('crann')) get('crann').position = { x: 0, y: 11 };
    change(copy, get);
  }, made.from);
  return made;
};
/** Plays out a fight that starts with these brews in her pack, and returns what happened. */
const plays = (me, left, right, seed, brews = []) => {
  const made = scene(left, right, { profiles: [steady, steady], seed });
  if (brews.length) made.state = changed(made.state, (copy) => carrying(copy, me, brews), made.from);
  const { events, state } = playOut(made, undefined, 'fast');
  assert.ok(state.over);
  assert.deepEqual(events.filter(({ type }) => type === 'unexplained-dice'), []);
  return events;
};
const says = (events, words) => events.some((event) => JSON.stringify(event).includes(words));

test('a Malefic Witch curses at every tier, and puts more than one curse on a strong creature', () => {
  let layered = 0;
  for (const [level, foes] of [[5, ['ogre H5', 'bandit H7']], [9, ['ogre H5', 'ogre H8']], [13, ['ettin H5', 'ogre H8']], [17, ['fire-giant I5']], [20, ['fire-giant I5', 'ogre I9']]]) {
    const me = witch('malefic-witch', level);
    const events = plays(me, [`${me} C5`, 'fighter D5'], foes, level);
    // In the form of a Shapechange she has no curses.
    assert.ok(events.some(({ type, resource }) => type === 'resource' && resource === 'uses:witch:curse-points') || (level >= 17 && says(events, 'Shapechange')), `level ${level}`);
    layered += Number(says(events, '"cause":"Ripening"'));
  }
  assert.ok(layered > 0);
});

test('a Malefic Witch passes a curse to the next enemy when one dies, if it is worth a Reaction', () => {
  const me = witch('malefic-witch', 14, 'evil-eye');
  const made = placed([`${me} C5`, 'fighter G5'], ['ogre H5', 'fire-giant M5'], me);
  const settle = (from) => {
    let now = from;
    const asked = [];
    while (now.encounter.pending) {
      const option = decide(now, made.profiles, 'fast');
      asked.push(option.id);
      ({ state: now } = applyOption(now, option));
    }
    return { now, asked };
  };
  const hex = legalOptions(made.state).find(({ id }) => id === 'feature:witch:festering-hex:ogre');
  const { now } = settle(applyOption(withDice(made.state, [20, 1], [20, 1]), hex).state);
  assert.ok(now.encounter.effects.some(({ condition }) => condition === 'festering-hex'), 'the hex lands');
  const dying = onTurnOf(now, 'fighter', (_, get) => { get('ogre').hp = 1; }, made.from);
  const swing = legalOptions(dying).find((o) => o.kind === 'attack' && o.action.attack === 'Greatsword' && o.target === 'ogre');
  const answer = settle(applyOption(withDice(dying, [20, 15]), swing).state).asked.filter((id) => id.includes('pass:'));
  assert.match(answer[0] ?? 'not asked', /pass:festering-hex@fire-giant/);
});

test('a Cauldron Witch boils a brew over early in a hard fight', () => {
  for (const level of [2, 6, 10, 14]) {
    const me = witch('cauldron-witch', level);
    const made = placed([`${me} C5`, 'fighter D5'], ['ogre H5', 'ogre H8'], me, (copy) => carrying(copy, me, ['smoke-pot', 'smoke-pot']));
    assert.ok(turn(made, 'fast').done.some(({ action }) => action.feature === 'witch:boil-over'), `level ${level}`);
  }
});

test('she keeps a brew that heals while she has another to boil over', () => {
  const me = witch('cauldron-witch', 6);
  const made = placed([`${me} C5`, 'fighter D5'], ['ogre H5', 'ogre H8'], me, (copy) => carrying(copy, me, ['healing-draught', 'smoke-pot']));
  const boiled = turn(made, 'fast').done.find(({ action }) => action.feature === 'witch:boil-over');
  assert.match(boiled.id, /smoke-pot/);
});

test('she shares a Healing Draught as steam when her friends are hurt, and not when nobody is', () => {
  const me = witch('cauldron-witch', 14, 'healing-draught');
  const shares = (hp) => turn(placed([`${me} C5`, 'fighter D5', `${hero('cleric', 9)} D7`], ['ogre M5'], me, (copy) => {
    carrying(copy, me, ['healing-draught']);
    if (hp) for (const { state } of Object.values(copy.characters)) state.hp.current = hp;
  }), 'fast').done.some(({ action }) => action.feature === 'witch:the-great-cauldron');
  assert.equal(shares(6), true);
  assert.equal(shares(0), false);
});

test('a Cauldron Witch fights at every tier, and her mephits fight with her', () => {
  let fought = 0;
  for (const [level, foes] of [[2, ['ogre H5']], [6, ['ogre H5', 'ogre H8']], [10, ['ettin H5', 'ogre H8']], [14, ['fire-giant I5']], [20, ['fire-giant I5', 'ogre I9']]]) {
    const me = witch('cauldron-witch', level);
    const events = plays(me, [`${me} C5`, 'fighter D5'], foes, level, ['smoke-pot', 'witchfire-flask', 'healing-draught', 'smoke-pot']);
    assert.ok(events.some(({ type, who }) => type === 'arrives' && /mephit/.test(who)), `level ${level}`);
    fought += Number(events.some(({ who, type }) => /mephit/.test(who ?? '') && ['attack', 'action'].includes(type)));
  }
  assert.ok(fought >= 4, `mephits acted in ${fought} fights of 5`);
});

test('Master of the Cauldron makes a Healing Draught when a friend is badly hurt and she has none', () => {
  const me = witch('cauldron-witch', 10, 'healing-draught');
  // With three mephits about, another one is no gain, so her Bonus Action is free.
  const made = placed([`${me} C5`, 'fighter D5'], ['ogre M5'], me, (copy) => carrying(copy, me, ['smoke-pot', 'smoke-pot', 'smoke-pot']));
  for (let i = 0; i < 3; i++) {
    const boil = legalOptions(made.state).find(({ action }) => action.feature === 'witch:boil-over');
    made.state = onTurnOf(applyOption(made.state, boil).state, me, (_, get) => { get(me).used.bonus_action = false; }, made.from);
  }
  const makes = (hp, brews) => turn({ ...made, state: changed(made.state, (copy) => {
    carrying(copy, me, brews);
    if (hp) copy.characters.fighter.state.hp.current = hp;
  }, made.from) }, 'fast').done.some(({ action }) => action.becomes === 'healing-draught');
  assert.equal(makes(4, ['smoke-pot']), true);
  assert.equal(makes(4, ['smoke-pot', 'healing-draught']), false, 'she has one already');
  assert.equal(makes(0, ['smoke-pot']), false, 'nobody is hurt');
});

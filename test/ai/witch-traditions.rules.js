// The tactics of the Cauldron Witch and the Malefic Witch (P36), and whole fights with both.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, observe } from '../../src/rules/fight.js';
import { decide } from '../../src/ai/decide.js';
import { wayHarm } from '../../src/ai/options.js';
import { fullProfile } from '../../src/ai/profile.js';
import { lookAt } from '../../src/ai/score.js';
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
  // At level 20 she is nearly always a Pit Fiend by then, and boils a brew over in one fight of six or so:
  // hence a seed of its own (P34).
  for (const [level, foes, seed = level] of [[2, ['ogre H5']], [6, ['ogre H5', 'ogre H8']], [10, ['ettin H5', 'ogre H8']], [14, ['fire-giant I5']], [20, ['fire-giant I5', 'ogre I9'], 24]]) {
    const me = witch('cauldron-witch', level);
    const events = plays(me, [`${me} C5`, 'fighter D5'], foes, seed, ['smoke-pot', 'witchfire-flask', 'healing-draught', 'smoke-pot']);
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

// --- after Antigravity's review of both traditions ------------------------------------------------

const isBoil = ({ action }) => action.feature === 'witch:boil-over';
const formIn = (option) => option?.action.summon.forms[0].replace('-mephit', '');
/** The feet between a square and a creature `size` squares wide. */
const away = ({ x, y }, at, size = 1) => 5 * Math.max(at.x - x, x - (at.x + size - 1), at.y - y, y - (at.y + size - 1));

/** An ogre, or another enemy, that the witch holds with Hideous Laughter. */
const laughing = (left, foes, me, change, held = 'ogre') => {
  const made = placed(left, foes, me, change);
  const cast = legalOptions(made.state).find(({ id }) => id === `spell:hideous-laughter:${held}`);
  let { state } = applyOption(withDice(made.state, [20, 1], [20, 1]), cast);
  while (state.encounter.pending) ({ state } = applyOption(state, legalOptions(state).at(-1)));
  assert.ok(state.encounter.effects.some(({ target, condition }) => target === held && condition === 'incapacitated'), 'it laughs');
  return { ...made, state };
};

test('a Malefic Witch does not wake the one that she holds with Hideous Laughter', () => {
  const me = witch('malefic-witch', 5, 'hideous-laughter');
  const made = laughing([`${me} C5`, 'fighter D5'], ['ogre H5', 'tough H9'], me);
  const mine = onTurnOf(made.state, me, (_, get) => { get(me).used = { action: false, bonus_action: false, reaction: false }; }, made.from);
  const { done } = turn({ ...made, state: mine }, 'fast');
  const bites = done.filter(({ target, action }) => target === 'ogre' && (action.feature?.startsWith('witch:') || action.type === 'cast'));
  assert.deepEqual(bites.map(({ id }) => id), []);
  assert.ok(done.some(({ target }) => target === 'tough'), 'she turns to the other one');
});

test('a mephit leaves the one that is laughing alone', () => {
  const me = witch('cauldron-witch', 5, 'hideous-laughter');
  const made = laughing([`${me} C5`, 'fighter D9'], ['ogre H5', 'bandit J5'], me, (copy) => carrying(copy, me, ['smoke-pot']));
  const boiled = applyOption(made.state, legalOptions(made.state).find(isBoil)).state;
  const mephit = boiled.encounter.combatants.find(({ summon }) => summon?.source === 'witch:boil-over');
  const state = onTurnOf(boiled, mephit.id, (_, get) => { get(mephit.id).position = { x: 9, y: 5 }; }, made.from);
  const { done, events } = turn({ ...made, state }, 'fast');
  assert.ok(done.some(({ kind, action }) => kind === 'attack' || action.type === 'save_action'), 'it fights');
  assert.deepEqual(events.filter(({ type, who }) => type === 'hp' && who === 'ogre'), []);
});

test('a mephit comes up out of reach of her friends, and she keeps away from it', () => {
  const me = witch('cauldron-witch', 6);
  const made = placed([`${me} C5`, 'fighter G5'], ['ogre H5'], me, (copy) => carrying(copy, me, ['smoke-pot']));
  const { done, state } = turn(made, 'fast');
  const { to } = done.find(isBoil).action;
  const at = (id) => state.encounter.combatants.find((x) => x.id === id).position;
  assert.ok(away(to, at('fighter')) > 5, 'its Death Burst reaches 5 feet');
  assert.ok(away(to, at('ogre'), 2) <= 5);
  assert.ok(away(to, at(me)) > 5);
});

test('she boils over the mephit that suits the enemy', () => {
  const me = witch('cauldron-witch', 10);
  const against = (foe) => formIn(turn(placed([`${me} C5`, 'fighter D5'], [`${foe} J5`], me, (copy) => carrying(copy, me, ['smoke-pot'])), 'fast').done.find(isBoil));
  assert.notEqual(against('fire-giant'), 'ice', 'fire melts it');
  assert.notEqual(against('fire-giant'), 'steam', 'its breath is fire');
  assert.notEqual(against('frost-giant'), 'ice', 'its breath is cold');
});

test('she boils over the brew that she needs least', () => {
  const me = witch('cauldron-witch', 10);
  const made = placed([`${me} C5`, 'fighter D5'], ['fire-giant J5'], me, (copy) => {
    carrying(copy, me, ['warding-tonic', 'smoke-pot']);
    copy.characters[me].state.inventory.find(({ id }) => id === 'brew-0').variant = 'fire';
  });
  const shareOf = (word) => legalOptions(made.state).find((o) => isBoil(o) && o.id.includes(word)).does.share;
  assert.ok(shareOf(':smoke-pot:') < shareOf(':warding-tonic-fire:'), 'the tonic is for this very giant');
});

test('Master of the Cauldron gives up the brew that is worth the least', () => {
  const me = witch('cauldron-witch', 10, 'healing-draught');
  const made = placed([`${me} C5`, 'fighter D5'], ['fire-giant M5'], me, (copy) => {
    carrying(copy, me, ['warding-tonic', 'smoke-pot']);
    copy.characters[me].state.inventory.find(({ id }) => id === 'brew-0').variant = 'fire';
    copy.characters.fighter.state.hp.current = 4;
  });
  const options = legalOptions(made.state).filter(({ action }) => action.becomes === 'healing-draught');
  const keptOf = (word) => options.find(({ id }) => id.includes(word)).kept;
  assert.ok(keptOf(':smoke-pot:') < keptOf(':warding-tonic'), 'a tonic against its fire is worth keeping');
});

test('a blow on the way that could end her Concentration keeps her where she is', () => {
  const me = witch('malefic-witch', 5, 'hideous-laughter');
  const made = laughing([`${me} C5`, 'fighter D5'], ['ogre H5', 'tough D6'], me);
  const { side } = made.state.encounter.combatants.find(({ id }) => id === me);
  const scene = lookAt(observe(made.state, side), me, fullProfile(steady));
  const walk = legalOptions(made.state).find(({ to, provokes }) => to && provokes?.length);
  assert.ok(walk, 'the tough can strike at her');
  const held = wayHarm(scene, walk);
  const free = wayHarm({ ...scene, me: { ...scene.me, concentrating: false } }, walk);
  assert.ok(held > free);
  assert.equal(wayHarm(scene, walk, true), 0, 'not when she Disengages');
});

// --- after Antigravity's review of pull request 80 --------------------------------------------------

test('a Malefic Witch lays no curse that bites on a giant that laughs under her own spell, also when it is alone', () => {
  const me = witch('malefic-witch', 17, 'hideous-laughter');
  const made = laughing([`${me} C5`, 'fighter D9'], ['fire-giant H5'], me, undefined, 'fire-giant');
  for (let round = 0; round < 2; round++) {
    const state = onTurnOf(made.state, me, (_, get) => { get(me).used = { action: false, bonus_action: false, reaction: false }; }, made.from);
    const { done } = turn({ ...made, state }, 'fast');
    assert.deepEqual(done.filter(({ action }) => action.feature?.startsWith('witch:')).map(({ id }) => id), []);
  }
});

test('Crann leaves an enemy that is laughing alone', () => {
  const me = witch('cauldron-witch', 11, 'hideous-laughter');
  const made = laughing([`${me} C5`, 'fighter D9'], ['ogre H5'], me);
  const state = onTurnOf(made.state, 'crann', (_, get) => { get('crann').position = { x: 6, y: 4 }; }, made.from);
  const { events } = turn({ ...made, state }, 'fast');
  assert.deepEqual(events.filter(({ type, who }) => type === 'hp' && who === 'ogre'), []);
});

test("a mephit's own turn never ends where its Death Burst would reach a friend, not even up in the air", () => {
  const me = witch('cauldron-witch', 11);
  const made = placed([`${me} C5`, 'fighter D5'], ['frost-giant F5'], me, (copy, get) => {
    carrying(copy, me, ['smoke-pot']);
    get('crann').position = { x: 2, y: 3 };
  });
  const { state } = applyOption(made.state, legalOptions(made.state).find(isBoil));
  const mephit = state.encounter.combatants.find(({ summon }) => summon?.source === 'witch:boil-over').id;
  for (const from of [{ x: 7, y: 8 }, { x: 4, y: 4 }]) {
    const start = onTurnOf(state, mephit, (_, get) => { get(mephit).position = from; }, made.from);
    const { encounter } = turn({ ...made, state: start }, 'fast').state;
    const at = (id) => encounter.combatants.find((x) => x.id === id).position;
    for (const friend of [me, 'fighter', 'crann']) assert.ok(away(at(mephit), at(friend)) > 5, `${friend}, from ${from.x},${from.y}`);
  }
});

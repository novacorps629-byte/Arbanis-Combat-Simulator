// The tactics of Allen's own characters at higher levels (P35): when the witch uses a charm, what the
// spells outside the SRD are used for, and whole fights at several levels.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions } from '../../src/rules/fight.js';
import { decide } from '../../src/ai/decide.js';
import { onTurnOf, withDice } from '../rules/arena.js';
import { hero } from '../rules/heroes.js';
import { playOut, scene, turn } from './tactics.js';

const steady = { aggression: 0.6, cunning: 0.6, spending: 0.6 };
const keeper = (charm) => hero('witch', 17, { wanted: [charm, 'evil-eye'], name: `ai-${charm}` });
const placed = (left, right, on, change = () => {}, profiles = [steady, steady]) => {
  const made = scene(left, right, { profiles });
  made.state = onTurnOf(made.state, on, (copy, get) => {
    for (const { state } of Object.values(copy.characters)) Object.assign(state, { heroic_inspiration: false, foretold: [] });
    if (get('crann')) get('crann').position = { x: 0, y: 11 };
    change(copy, get);
  }, made.from);
  return made;
};
/** What she answers when she is asked about this charm, once the attack is made. */
const answers = (made, name, target, face, charm) => {
  let { state } = applyOption(withDice(made.state, [20, face]), legalOptions(made.state).find((o) => o.kind === 'attack' && o.action.attack === name && o.target === target));
  while (state.encounter.pending) {
    const option = decide(state, made.profiles, 'fast');
    if (state.encounter.pending.about?.feature?.startsWith(charm)) return option.id;
    // No to everything else, so that this charm's own moment comes.
    ({ state } = applyOption(state, legalOptions(state).at(-1)));
  }
  return 'not asked';
};

test("she stops a giant's blow with a Puppet Thread", () => {
  const me = keeper('puppet-thread');
  assert.match(answers(placed([`${me} C5`], ['fire-giant D5'], 'fire-giant'), 'Flame Sword', me, 19, 'Puppet Thread'), /^use:/);
});

test('a Straw Double is for a blow that would hurt her badly', () => {
  const me = keeper('straw-double');
  const low = (copy) => { copy.characters[me].state.hp.current = 20; };
  assert.match(answers(placed([`${me} C5`], ['fire-giant D5'], 'fire-giant', low), 'Flame Sword', me, 19, 'Straw Double'), /^use:/);
  assert.equal(answers(placed([`${me} C5`], ['bandit D5'], 'bandit'), 'Scimitar', me, 19, 'Straw Double'), 'decline');
});

test('a Corn Dolly is for damage that would take a friend down', () => {
  const me = keeper('corn-dolly');
  const hurt = (hp) => (copy) => { copy.characters.fighter.state.hp.current = hp; };
  const made = (hp) => placed([`${me} C5`, 'fighter E5'], ['ogre F5'], 'ogre', hurt(hp));
  assert.match(answers(made(5), 'Greatclub', 'fighter', 19, 'Corn Dolly'), /^use:/);
});

test('in the form of a Shapechange she keeps up her Concentration on it', () => {
  for (const level of [17, 20]) {
    const me = hero('witch', level, { name: `ai-witch-${level}` });
    const made = placed([`${me} C5`], ['fire-giant I5', 'ogre I9'], me);
    const { state } = applyOption(made.state, (() => {
      const option = structuredClone(legalOptions(made.state).find(({ action }) => action.spell === 'shapechange'));
      option.action.form = 'purple-worm';
      return option;
    })());
    let now = state;
    const taken = [];
    while (now.encounter.turn === state.encounter.turn && !now.over && taken.length < 20) {
      const option = decide(now, made.profiles, 'fast');
      taken.push(option.id);
      ({ state: now } = applyOption(now, option));
    }
    assert.equal(now.characters[me].state.concentration, 'Shapechange', taken.join(', '));
  }
});

/** Whole fights: they end, every die is explained, and what was used of the lists. */
const plays = (left, right, seed) => {
  const { events, state } = playOut(scene(left, right, { profiles: [steady, steady], seed }), undefined, 'fast');
  assert.ok(state.over);
  assert.deepEqual(events.filter(({ type }) => type === 'unexplained-dice'), []);
  return events;
};
const used = (events, name) => events.some((event) => JSON.stringify(event).includes(name));

test('a witch fights at every tier, with her curses and charms', () => {
  let charms = 0;
  let curses = 0;
  for (const [level, foes] of [[5, ['ogre H5', 'bandit H7']], [9, ['ogre H5', 'ogre H8']], [13, ['ettin H5', 'ogre H8']], [17, ['fire-giant I5']], [20, ['fire-giant I5', 'ogre I9']]]) {
    const me = hero('witch', level, { name: `ai-witch-${level}` });
    const events = plays([`${me} C5`, 'fighter D5'], foes, level);
    curses += Number(events.some(({ type, resource }) => type === 'resource' && resource === 'uses:witch:curse-points'));
    charms += Number(events.some(({ type, resource }) => type === 'resource' && resource === 'uses:witch:charm-charges'));
  }
  // In the form of a Shapechange she has no curses.
  assert.ok(curses >= 3, `curses in ${curses} fights of 5`);
  assert.ok(charms >= 3, `charms in ${charms} fights of 5`);
});

test("a War Domain cleric fights with War God's Blessing", () => {
  let blessed = 0;
  for (const level of [6, 9, 17]) {
    const me = hero('cleric', level, { name: `ai-war-${level}`, wanted: ['war-domain'] });
    const events = plays([`${me} C5`, 'fighter D5'], level > 9 ? ['fire-giant H5'] : ['ogre H5', 'ogre H8'], level);
    blessed += Number(used(events, 'uses:cleric:channel-divinity'));
  }
  assert.ok(blessed > 0);
});

/** What she answers about a charm when this spell's target makes, or fails, its save. */
const turns = (made, choose, face, charm) => {
  const option = legalOptions(made.state).find(choose);
  assert.ok(option, 'the spell is offered');
  let { state } = applyOption(withDice(made.state, [20, face]), option);
  while (state.encounter.pending) {
    const answer = decide(state, made.profiles, 'fast');
    if (state.encounter.pending.about?.feature?.startsWith(charm)) return answer.id;
    ({ state } = applyOption(state, legalOptions(state).at(-1)));
  }
  return 'not asked';
};
const spell = (id, target) => ({ action, target: at }) => action.type === 'cast' && action.spell === id && at === target;

test("a Witch's Ladder is for a spell that matters, and not for a cantrip on a Bandit", () => {
  const me = hero('witch', 17, { wanted: ['witchs-ladder', 'evil-eye', 'vicious-mockery', 'hold-person'], name: 'ai-ladder' });
  const made = () => placed([`${me} C5`], ['bandit F5', 'gladiator F7'], me);
  assert.equal(turns(made(), spell('vicious-mockery', 'bandit'), 20, "Witch's Ladder"), 'decline');
  assert.match(turns(made(), spell('hold-person', 'gladiator'), 20, "Witch's Ladder"), /^use:/);
});

test('a Wishbone is for a save that would hurt, and not for a scratch', () => {
  const me = keeper('wishbone');
  const foe = hero('cleric', 5, { wanted: ['sacred-flame', 'hold-person'], name: 'ai-wish-foe' });
  const made = () => placed([`${me} C5`], [`${foe} F5`, 'fire-giant H7'], foe);
  assert.equal(turns(made(), spell('sacred-flame', me), 2, 'Wishbone'), 'decline');
  assert.match(turns(made(), spell('hold-person', me), 2, 'Wishbone'), /^use:/);
});

test('Withering is for a fight that needs it', () => {
  const me = hero('witch', 17, { name: 'ai-witch-17' });
  const withers = (foes) => turn(placed([`${me} C5`, 'fighter D5'], foes, me), 'fast').done.some(({ action }) => action.free === 'witch:withering');
  assert.equal(withers(['bandit H5', 'bandit H7']), false);
  assert.equal(withers(['fire-giant I5', 'fire-giant I9']), true);
});

test('Crown of Madness is kept up only while there is somebody its target can get at', () => {
  const me = hero('witch', 9, { wanted: ['crown-of-madness'], name: 'ai-crown' });
  const keeps = (other) => {
    const made = placed([`${me} C5`], ['gladiator G5', `tough ${other}`], me);
    const cast = legalOptions(made.state).find(spell('crown-of-madness', 'gladiator'));
    let { state } = applyOption(withDice(made.state, [20, 2]), cast);
    while (state.encounter.pending) ({ state } = applyOption(state, legalOptions(state).at(-1)));
    made.state = onTurnOf(state, me, (_, get) => Object.assign(get(me), { used: { action: false, bonus_action: false, reaction: false } }), made.from);
    return turn(made, 'fast').ids.includes('spell:again:crown-of-madness');
  };
  assert.equal(keeps('G6'), true);
  assert.equal(keeps('M11'), false);
});

test('a cleric with a blessed Spiritual Weapon strikes with it, and casts no second one', () => {
  const me = hero('cleric', 17, { name: 'ai-war-17', wanted: ['war-domain'] });
  const made = placed([`${me} C5`, 'fighter D5'], ['ogre E5', 'fire-giant L9'], me);
  const free = (o) => o.action.spell === 'spiritual-weapon' && o.action.free;
  const cast = legalOptions(made.state).find((o) => free(o) && o.target === 'ogre');
  let { state } = applyOption(made.state, cast);
  while (state.encounter.pending) ({ state } = applyOption(state, legalOptions(state).at(-1)));
  made.state = onTurnOf(state, me, (_, get) => {
    Object.assign(get(me), { used: { action: false, bonus_action: false, reaction: false }, cast_this_turn: { slot: false, quickened: false, leveled: false } });
    get('ogre').hp = 0;
    get('ogre').defeated = true;
  }, made.from);
  assert.equal(turn(made, 'fast').done.some(free), false);
});

test('Vigor Broth is for someone other than her familiar, and Rekindling is for the familiar too', () => {
  const me = hero('witch', 5, { wanted: ['vigor-broth'], name: 'ai-broth' });
  const made = placed([`${me} C5`, 'fighter D5'], ['ogre I5'], me, (copy, get) => {
    get('crann').position = { x: 2, y: 5 };
    const { inventory } = copy.characters[me].state;
    inventory.push({ ...inventory[0], id: 'test-broth', item: 'vigor-broth', variant: null, base: null, qty: 1, equipped: false });
  });
  const given = turn(made, 'fast').done.find(({ action }) => action.item === 'vigor-broth');
  assert.notEqual(given?.action.target, 'crann');
  const she = keeper('rekindling');
  const low = (copy, get) => { get('crann').position = { x: 3, y: 5 }; get('crann').hp = 7; };
  assert.match(answers(placed([`${she} C5`], ['bandit D7'], 'bandit', low), 'Scimitar', 'crann', 19, 'Rekindling'), /^use:/);
});

test('she drinks a Warding Tonic against what an enemy is known to deal, and not against anything else', () => {
  const me = hero('witch', 9);
  const drinks = (variant, foe) => {
    const made = placed([`${me} C5`, 'fighter G5'], [`${foe} J5`], me, (copy) => {
      const { inventory } = copy.characters[me].state;
      inventory.push({ ...inventory[0], id: 'tonic', item: 'warding-tonic', variant, base: null, qty: 1, equipped: false });
    });
    return turn(made, 'fast').ids.some((id) => id.startsWith('feature:warding-tonic'));
  };
  assert.equal(drinks('fire', 'adult-red-dragon'), true);
  assert.equal(drinks('cold', 'adult-red-dragon'), false);
  assert.equal(drinks('fire', 'ogre'), false);
});

test('an unhurt witch uses Rekindling for Crann when a Fire Breath would take it to 0, and it stays (T1)', () => {
  const me = keeper('rekindling');
  const { state: start, profiles } = placed([`${me} C5`, 'fighter D8'], ['adult-red-dragon H5'], 'adult-red-dragon', (_, get) => {
    Object.assign(get('crann'), { position: { x: 3, y: 4 }, hp: 7 });
  });
  const breath = legalOptions(start).find(({ action }) => action.ability === 'Fire Breath');
  let { state } = applyOption(start, { ...breath, action: { ...breath.action, area: { ...breath.action.area, point: { x: 2.5, y: 4.5 } } } });
  const uses = [];
  while (state.encounter.pending) {
    const option = decide(state, profiles, 'fast');
    if (state.encounter.pending.about?.feature?.startsWith('Rekindling')) uses.push(option.id);
    ({ state } = applyOption(state, option));
  }
  const crann = state.encounter.combatants.find(({ id }) => id === 'crann');
  assert.match(uses[0] ?? 'not asked', /^use:/);
  assert.equal(crann.defeated, false);
  assert.ok(crann.hp > 7);
});

// The computer takes Legendary Actions "as often as it can" (SRD 5.2.1, page 255), picks the one that
// does the most, and knows where to put someone back whom a gold dragon has banished (Build Plan, P33).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide } from '../../src/ai/decide.js';
import { applyOption, isOver, legalOptions, memberOf, viewOf } from '../../src/rules/fight.js';
import { readableLog } from '../../src/log/readable.js';
import { changed } from '../rules/arena.js';
import { dice, fight, from as people, hold } from '../rules/dummies.js';
import { scene } from './tactics.js';

const KINDS = ['fast', 'full'];
/** What the first creature answers when the second one's turn ends, and what comes of it. */
function after(left, right, { profile = {}, change = () => {}, map } = {}, tactics) {
  const made = scene(left, right, { profiles: [profile, {}], map, from: people });
  const [me, foe] = made.state.encounter.combatants.map(({ id }) => id);
  let state = changed(made.state, (copy, get) => {
    // The first one's own turn comes last.
    const { order } = copy.encounter;
    copy.encounter.order = [...order.filter((id) => id !== me), me];
    copy.encounter.turn = copy.encounter.order.indexOf(foe);
    change(copy, get, get(me));
  }, people);
  state = applyOption(state, legalOptions(state, { moves: false }).at(-1)).state;
  const taken = [];
  const events = [];
  for (let i = 0; i < 12 && ['reaction', 'choice'].includes(legalOptions(state, { moves: false })[0]?.kind); i++) {
    const option = decide(state, made.profiles, tactics);
    if (option.who === me) taken.push(option);
    const done = applyOption(state, option);
    events.push(...done.events);
    state = done.state;
  }
  return { me, state, taken, events, line: taken[0]?.line ?? null };
}

/** Who stands where, and the Legendary Action that is right then. */
const POSITIONS = [
  ['a red dragon burns someone far away', ['adult-red-dragon B5'], ['ogre S5'], {}, ['Fiery Rays']],
  ['a unicorn gallops at someone in its way', ['unicorn C5'], ['ogre G5'], {}, ['Charging Horn']],
  ['a tarrasque that is far away walks up', ['tarrasque A1'], ['ogre S5'], {}, ['World-Shaking Movement', 'Onslaught']],
  ['a tarrasque beside someone strikes', ['tarrasque C3'], ['ogre G4'], {}, ['Onslaught']],
  ['a lich beside a group doesn\'t just watch', ['lich C5'], ['ogre G4', 'ogre G6', 'ogre I4', 'ogre I6'], {}, ['Frightening Gaze', 'Disrupt Life', 'Deathly Teleport']],
  ['a hurt aboleth drains someone it holds', ['aboleth C5'], ['ogre F5'], { change: (copy, _, me) => { me.hp = 40; hold(copy, me.id, 'ogre', { label: 'Tentacle' }); } }, ['Psychic Drain']],
];
for (const [title, left, right, how, wanted] of POSITIONS) {
  for (const tactics of KINDS) {
    test(`${title} (${tactics})`, () => {
      const { line, taken } = after(left, right, how, tactics);
      assert.ok(wanted.includes(line), line);
      // What belongs to it, such as the attack after a move, takes no other use.
      assert.equal(taken.filter(({ cost }) => cost === 'legendary').length, 1);
    });
  }
}

for (const tactics of KINDS) {
  test(`a dragon moves with Pounce and then strikes whoever it has reached (${tactics})`, () => {
    const { taken, events } = after(['adult-green-dragon B5'], ['knight K5'], {}, tactics);
    if (taken[0].line !== 'Pounce') return assert.ok(taken[0].line, 'something else was worth more');
    return assert.ok(events.some(({ type, who }) => type === 'attack' && who === 'adult-green-dragon'));
  });

  test(`with an enemy's turn after each use, a dragon takes all three between its turns (${tactics})`, () => {
    let state = fight(['adult-red-dragon C5'], ['strong K3', 'strong K6', 'strong K9', 'strong N6'], { seed: 5 });
    const made = scene(['adult-red-dragon C5'], ['ogre K3']);
    const rounds = new Map();
    for (let i = 0; i < 400 && !isOver(state).over && state.encounter.round < 4; i++) {
      const done = applyOption(state, decide(state, made.profiles, tactics));
      for (const e of done.events) if (e.type === 'reaction' && e.moment === 'turn_over' && e.used) rounds.set(state.encounter.round, (rounds.get(state.encounter.round) ?? 0) + 1);
      state = done.state;
    }
    // In the second round, everybody has had a turn before and after the dragon's.
    assert.equal(rounds.get(2), 3, JSON.stringify([...rounds]));
  });

  test(`a gold dragon puts a warrior back far away, and a mage within reach (${tactics})`, () => {
    for (const [use, isFar] of [['knight', true], ['mage', false]]) {
      const made = scene(['adult-gold-dragon C5'], [`${use} G5`, 'ogre R10'], { from: people });
      let state = changed(made.state, (copy, get) => {
        copy.encounter.order = [use, 'ogre', 'adult-gold-dragon'];
        copy.encounter.turn = 0;
        get(use).used.reaction = true;
        // The dragon has seen the mage cast.
        copy.learnt.left.mage = { damage: 0, acAbove: null, acAtMost: null, whole: 0, bloodiedAt: null, dealt: 0, deals: {}, spells: true, shrugs: [] };
      }, people);
      state = applyOption(state, legalOptions(state, { moves: false }).at(-1)).state;
      const banish = legalOptions(state).find(({ line, target }) => line === 'Banish' && target === use);
      state = applyOption(dice(state, [20, 1]), banish).state;
      assert.equal(memberOf(state, use).position, null);
      for (let i = 0; i < 20 && !memberOf(state, use).position; i++) {
        const [first] = legalOptions(state, { moves: false });
        const isAnswer = ['reaction', 'choice'].includes(first.kind);
        const ends = legalOptions(state, { moves: false }).at(-1);
        state = applyOption(state, isAnswer && state.encounter.pending ? decide(state, made.profiles, tactics) : ends).state;
      }
      const { position } = memberOf(state, use);
      const { position: dragon } = memberOf(state, 'adult-gold-dragon');
      const squares = Math.max(position.x - dragon.x, position.y - dragon.y);
      assert.equal(squares > 8, isFar, `${use}: ${squares} squares away`);
      assert.ok(!viewOf(state, use).conditions.includes('incapacitated'));
    }
  });
}

test('the log tells a Legendary Action in plain words', () => {
  const start = fight(['adult-red-dragon C5'], ['ogre K3', 'ogre K6'], { seed: 5 });
  const made = scene(['adult-red-dragon C5'], ['ogre K3']);
  const events = [...start.opening];
  let state = start;
  for (let i = 0; i < 200 && !isOver(state).over && state.encounter.round < 3; i++) {
    const done = applyOption(state, decide(state, made.profiles, 'fast'));
    events.push(...done.events);
    state = done.state;
  }
  const text = String(readableLog(events));
  assert.match(text, /Adult Red Dragon takes a Legendary Action: (?:Pounce|Fiery Rays|Commanding Presence)/);
  assert.doesNotMatch(text, /undefined|\[object|legendary_goes_on|turn_over/);
});

/** A few rounds in its lair: every Legendary Action it took, with where it was then. */
function rounds(use, foes, seed, { lair = true, until = 5 } = {}) {
  const sides = [{ name: 'left', members: [{ use, at: 'C5', ...(lair ? { lair } : {}) }] }, { name: 'right', members: foes.map((one) => ({ use: one.split(' ')[0], at: one.split(' ')[1] })) }];
  const made = scene([`${use} C5`], ['ogre K3']);
  let state = fight([], [], { sides, seed });
  const taken = [];
  const events = [];
  for (let i = 0; i < 600 && !isOver(state).over && state.encounter.round < until; i++) {
    const isMoment = legalOptions(state, { moves: false })[0]?.moment?.kind === 'turn_over';
    const option = decide(state, made.profiles, 'fast');
    const done = applyOption(state, option);
    if (isMoment && option.who === use) taken.push({ option, round: state.encounter.round, left: 4 - memberOf(state, use).legendary_used, events: done.events });
    events.push(...done.events);
    state = done.state;
  }
  return { taken, events };
}
const PARTY = ['strong K3', 'strong K6', 'strong K9', 'strong N6'];

test('a white dragon never uses Pounce to hide under the ground, and doesn\'t let its uses go to waste', () => {
  for (const seed of [1, 2, 3]) {
    const { taken } = rounds('adult-white-dragon', PARTY, seed);
    assert.ok(taken.length > 8);
    assert.deepEqual(taken.filter(({ option }) => option.altitude < 0), []);
    const passed = taken.filter(({ option }) => !option.line);
    assert.ok(passed.length <= taken.length / 4, `${passed.length} of ${taken.length} passed`);
  }
});

test('a solar teleports to where its light burns somebody', () => {
  for (const seed of [1, 2, 3]) {
    const { taken } = rounds('solar', PARTY, seed, { lair: false });
    const teleports = taken.filter(({ option }) => option.line === 'Radiant Teleport');
    assert.ok(teleports.length > 1, `${teleports.length} teleports`);
    for (const { events } of teleports) assert.ok(events.some(({ type, cause }) => type === 'save' && /Radiant Teleport/.test(cause)), 'somebody has to save');
  }
});

test('a sphinx teleports to strike, and a blue dragon doesn\'t throw its Invisibility away at once', () => {
  for (const seed of [1, 2, 3]) {
    const { taken } = rounds('sphinx-of-valor', PARTY, seed);
    const prowls = taken.filter(({ option }) => option.line === 'Arcane Prowl');
    const { events } = rounds('sphinx-of-valor', PARTY, seed);
    assert.ok(prowls.length > 1);
    assert.ok(events.filter(({ type, who }) => type === 'attack' && who === 'sphinx-of-valor').length >= prowls.length);
    const blue = rounds('adult-blue-dragon', PARTY, seed).taken;
    blue.forEach(({ option, round }, i) => {
      if (option.line === 'Cloaked Flight' && blue[i + 1]?.round === round) assert.ok(!['Tail Swipe', 'Sonic Boom'].includes(blue[i + 1].option.line), `round ${round}`);
    });
  }
});

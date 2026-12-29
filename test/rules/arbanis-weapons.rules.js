// Allen's four magic weapons: the Gate-Biter, the Ploughwife's Share, the Warden's Knotted Spear and the
// Answering Star. The rules are Allen's; how they are read where they leave room is ruling D266.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions } from '../../src/rules/fight.js';
import { changed, content, withDice } from './arena.js';
import { mage } from './heroes.js';
import { afterFight, shortRest } from '../../src/rules/rest.js';
import { carrying, choose, creature, facts, nextTurn, optionsOf, rolled, use } from './items.js';

const AXE = 'attack:The Gate-Biter';
const SHARE = "attack:The Ploughwife's Share";
const SPEAR = "attack:The Warden's Knotted Spear";
const STAR = 'attack:The Answering Star';
const FURROW = 'item:ploughwifes-share:furrow';

const ac = (state, id) => {
  const mark = state.encounter.marks.find(({ on, modifier }) => on === id && modifier?.sundered);
  return mark?.modifier.sundered ?? 0;
};
/** The attack roll that was made, with the AC it was made against. */
const attackOf = (events) => events.find(({ type }) => type === 'attack');
const surged = (state) => use(state, 'feature:fighter:action-surge').state;
const marked = (state, id, key) => state.encounter.marks.filter(({ on, modifier }) => on === id && modifier?.[key]);
/** Moves in a straight line, square by square, as far as it gets. */
function walk(state, id, ...squares) {
  const path = squares.map(([x, y]) => ({ x, y }));
  return applyOption(state, { who: id, id: 'move', kind: 'move', cost: 'movement', label: 'Move', action: { type: 'move', id, path } });
}
const savesOf = (events) => events.filter(({ type }) => type === 'save');

// --- the Gate-Biter -------------------------------------------------------------------------------

test('The Gate-Biter: +1, and Bite Through lowers the AC by 1 once on each turn, down to 3', () => {
  const state = carrying({ 'gate-biter': 1 }, { change: (_, get) => { get('ogre').hp = 500; get('ogre').max_hp = 500; } });
  const first = use(state, AXE, [20, 15]);
  assert.deepEqual(rolled(first.events), ['1d12+4 slashing']);
  assert.equal(attackOf(first.events).ac, 11);
  assert.equal(ac(first.state, 'ogre'), 1);
  // A second hit on the same turn does no more, but meets the lower AC.
  const second = use(surged(first.state), AXE, [20, 15]);
  assert.equal(attackOf(second.events).ac, 10);
  assert.equal(ac(second.state, 'ogre'), 1);
  let now = second.state;
  for (const depth of [2, 3, 3]) {
    now = use(nextTurn(now), AXE, [20, 15]).state;
    assert.equal(ac(now, 'ogre'), depth);
  }
  // Everybody's attacks meet it, with any weapon.
  assert.equal(attackOf(use(nextTurn(now), 'attack:Greatsword', [20, 15]).events).ac, 8);
});

test('The Gate-Biter: a miss does nothing, and the cut ends 1 minute after the last hit', () => {
  const change = (_, get) => { get('ogre').hp = 500; get('ogre').max_hp = 500; };
  assert.equal(ac(use(carrying({ 'gate-biter': 1 }, { change }), AXE, [20, 2]).state, 'ogre'), 0);
  let now = use(carrying({ 'gate-biter': 1 }, { change }), AXE, [20, 15]).state;
  for (let n = 1; n <= 9; n++) now = nextTurn(now);
  assert.equal(ac(now, 'ogre'), 1, 'still there after 9 rounds');
  assert.equal(ac(nextTurn(now), 'ogre'), 0, 'gone after 10');
  // Another hit starts the minute again, for all of it.
  now = use(now, AXE, [20, 15]).state;
  for (let n = 1; n <= 9; n++) now = nextTurn(now);
  assert.equal(ac(now, 'ogre'), 2);
});

test('The Gate-Biter lowers an AC from Barkskin too', () => {
  const change = (copy) => {
    copy.encounter.marks.push({ kind: 'modifier', label: 'Barkskin', by: 'ogre', on: 'ogre', ends: null, damage: null, modifier: { rolls: [], abilities: [], dice: null, bonus: 0, sign: 'add', mode: null, against: false, ac: 0, ac_min: 17, speed: 0 } });
  };
  const hit = use(carrying({ 'gate-biter': 1 }, { change }), AXE, [20, 15]);
  assert.equal(attackOf(hit.events).ac, 17);
  assert.equal(attackOf(use(surged(hit.state), AXE, [20, 15]).events).ac, 16);
});

test('Gate-Breaker: the Gate-Biter does double damage to a Wall of Stone, and other weapons do not', () => {
  mage(9, 'wall-of-stone');
  const around = choose(carrying({ 'gate-biter': 1 }, { at: 'K6', foe: 'mage C3', turn: 'mage' }), 'spell:wall-of-stone:around-K6', {}, [20, 1]).state;
  const inside = changed(nextTurn(around), (_, get) => { get('fighter').position = { x: 11, y: 5 }; });
  const dealt = (weapon, faces) => {
    const option = legalOptions(inside).find(({ id, action }) => id.startsWith('attack:batter') && action.attack === weapon);
    return use(inside, option.id, [20, 19], ...faces).events.find(({ type }) => type === 'wall-damage').dealt;
  };
  assert.equal(dealt('The Gate-Biter', [[12, 5], [12, 5]]), 2 * (5 + 4));
  assert.equal(dealt('Greatsword', [[6, 5], [6, 4]]), 9 + 3);
});

// --- the Ploughwife's Share -----------------------------------------------------------------------

const flying = (more = {}) => carrying({ 'ploughwifes-share': 1 }, { foe: 'griffon E3', change: (_, get) => { Object.assign(get('griffon'), { altitude: 10, hp: 500, max_hp: 500 }); }, ...more });
/** A hit that asks about Bring It Down; Savage Attacker rolls the die twice. */
const strike = (state, save) => use2(state, SHARE, [20, 15], [10, null], [10, null], [20, save]);
function use2(state, start, ...dice) {
  let done = applyOption(withDice(state, ...dice), optionsOf(state, start)[0]);
  const events = [...done.events];
  while (['choice', 'reaction'].includes(legalOptions(done.state)[0]?.kind)) {
    const all = legalOptions(done.state);
    done = applyOption(done.state, all.find(({ id }) => id === 'use:bring-it-down') ?? all.at(-1));
    events.push(...done.events);
  }
  return { state: done.state, events };
}

test("The Ploughwife's Share: Bring It Down makes a flier fall, and keeps it down until the end of the next turn", () => {
  const { state, events } = strike(flying(), 2);
  assert.deepEqual(rolled(events)[0], '1d10+4 slashing');
  const [save] = savesOf(events);
  assert.deepEqual([save.who, save.ability, save.dc, save.success], ['griffon', 'str', 15, false]);
  assert.equal(creature(state, 'griffon').altitude, 0);
  assert.ok(rolled(events).some((text) => text.startsWith('1d6') && text.endsWith('bludgeoning')), 'the fall hurts');
  // It can't take off on its own turn, and can again once the wielder's next turn is over.
  const grounded = nextTurn(state, 'griffon');
  // It landed Prone, and has to stand up first in any case.
  const takesOff = (now) => legalOptions(changed(now, (_, get) => { get('griffon').conditions = []; })).some(({ altitude }) => altitude > 0);
  assert.equal(takesOff(grounded), false);
  assert.equal(takesOff(nextTurn(carrying({ 'ploughwifes-share': 1 }, { foe: 'griffon E3' }), 'griffon')), true, 'without it');
  assert.equal(marked(grounded, 'griffon', 'no_fly').length, 1);
  assert.equal(marked(nextTurn(state), 'griffon', 'no_fly').length, 1);
  assert.equal(takesOff(nextTurn(nextTurn(state), 'griffon')), true, 'then it can again');
});

test("The Ploughwife's Share: a save keeps it in the air, and it is asked only once a turn", () => {
  const { state } = strike(flying(), 19);
  assert.equal(creature(state, 'griffon').altitude, 10);
  const again = strike(surged(state), 2);
  assert.deepEqual(savesOf(again.events), []);
  assert.equal(savesOf(strike(nextTurn(state), 2).events).length, 1);
});

test("The Ploughwife's Share: nobody on the ground is asked to fall", () => {
  const { events } = strike(carrying({ 'ploughwifes-share': 1 }, { foe: 'griffon E3' }), 2);
  assert.deepEqual(savesOf(events), []);
});

const cut = (foe, options = {}) => choose(carrying({ 'ploughwifes-share': 1 }, { foe, ...options }), FURROW, { area: { toward: { x: 2, y: 9 } } });

test("The Ploughwife's Share: Cut a Furrow takes one attack, and comes back with a Short Rest", () => {
  const { state, events } = cut('ogre H6');
  const [zone] = state.encounter.zones;
  assert.deepEqual(zone.squares.map(({ x, y }) => [x, y]), [3, 4, 5, 6, 7, 8].map((y) => [2, y]));
  assert.deepEqual(savesOf(events), []);
  assert.equal(creature(state, 'fighter').used.action, true);
  assert.deepEqual(optionsOf(surged(state), FURROW), [], 'once');
  const { state: rested } = shortRest(afterFight(state, 'left'), content.catalog, 1).party.fighter;
  const before = state.characters.fighter.state;
  assert.ok(JSON.stringify(before).includes('furrow'), 'spent');
  assert.equal(JSON.stringify(rested).includes('furrow'), false, 'and back again');
});

test("The Ploughwife's Share: whoever walks into the furrow stops on a failed save, and crosses it on a success", () => {
  const { state } = cut('ogre-zombie H6, bandit E7');
  const theirs = nextTurn(state, 'bandit');
  const stopped = walk(withDice(theirs, [20, 2]), 'bandit', [3, 6], [2, 6], [1, 6]);
  assert.deepEqual(facts(stopped.events).saves, ['bandit str 15']);
  assert.deepEqual([creature(stopped.state, 'bandit').position.x, creature(stopped.state, 'bandit').position.y], [2, 6]);
  assert.deepEqual(optionsOf(stopped.state, 'move:'), []);
  // Its Speed is back on its next turn, and it leaves without a save.
  const later = nextTurn(stopped.state, 'bandit');
  assert.deepEqual(savesOf(walk(later, 'bandit', [1, 6]).events), []);
  const crossed = walk(withDice(theirs, [20, 19]), 'bandit', [3, 6], [2, 6], [1, 6]);
  assert.equal(creature(crossed.state, 'bandit').position.x, 1);
  // "it can cross freely for the rest of that turn"
  assert.deepEqual(savesOf(walk(crossed.state, 'bandit', [2, 6]).events), []);
});

test("The Ploughwife's Share: the furrow does nothing to its own side, to fliers and to whoever stood there", () => {
  const { state } = cut('bandit C7, griffon G6', { friends: 'ranger E6' });
  const friend = walk(nextTurn(state, 'ranger'), 'ranger', [3, 5], [2, 5], [1, 5]);
  assert.deepEqual(savesOf(friend.events), []);
  const inside = nextTurn(state, 'bandit');
  const out = walk(withDice(inside, [20, 2]), 'bandit', [1, 6]);
  assert.deepEqual(savesOf(out.events), []);
  assert.equal(savesOf(walk(withDice(out.state, [20, 2]), 'bandit', [2, 6]).events).length, 1, 'but not back in');
  const up = changed(nextTurn(state, 'griffon'), (_, get) => { get('griffon').altitude = 10; });
  const over = applyOption(up, { who: 'griffon', id: 'move', kind: 'move', cost: 'movement', label: 'Move', action: { type: 'move', id: 'griffon', path: [5, 4, 3, 2, 1].map((x) => ({ x, y: 5, altitude: 10 })) } });
  assert.deepEqual(savesOf(over.events), []);
});

test("The Ploughwife's Share: being pushed into the furrow needs no save", () => {
  const { state } = cut('bandit B5', { friends: 'ranger A5' });
  const push = optionsOf(nextTurn(state, 'ranger'), 'attack:push:bandit')[0];
  const { events, state: now } = use(nextTurn(state, 'ranger'), push.id, [20, 1]);
  assert.equal(creature(now, 'bandit').position.x, 2);
  assert.equal(savesOf(events).filter(({ dc }) => dc === 15).length, 0);
});

// --- the Warden's Knotted Spear -------------------------------------------------------------------

test("The Warden's Knotted Spear: +1, 1d6 Fire, and it comes back from 60 feet without Disadvantage", () => {
  const state = carrying({ 'wardens-knotted-spear': 1 }, { foe: 'ogre O3', change: (_, get) => { get('ogre').hp = 500; get('ogre').max_hp = 500; } });
  const { state: now, events } = use(state, `${SPEAR}:thrown`, [20, 15]);
  assert.deepEqual(rolled(events), ['1d6+4 piercing', '1d6 fire']);
  assert.equal(attackOf(events).dice.length, 1);
  assert.equal(optionsOf(surged(now), `${SPEAR}:thrown`).length, 1, 'back in hand');
  assert.equal(optionsOf(surged(use(state, `${SPEAR}:thrown`, [20, 2]).state), `${SPEAR}:thrown`).length, 1, 'after a miss too');
  assert.deepEqual(optionsOf(carrying({ 'wardens-knotted-spear': 1 }, { foe: 'ogre P3' }), SPEAR), [], 'no farther');
});

/** A kill with the spear, thrown from two squares away. */
const slays = (foe, { knots = '', item = `wardens-knotted-spear${knots}`, change, ...more } = {}) =>
  use(carrying({ [item]: 1 }, { foe, change: (copy, get) => { get(foe.split(' ')[0]).hp = 1; change?.(copy, get); }, ...more }), `${SPEAR}:thrown`, [20, 15]);
const knotsOf = (state) => state.characters.fighter.state.inventory.find(({ item }) => item === 'wardens-knotted-spear').knots ?? 0;

test("The Warden's Knotted Spear ties a knot for a Large enemy of CR 1 or higher, and no other", () => {
  assert.equal(knotsOf(slays('ogre E3').state), 1);
  assert.equal(knotsOf(slays('bandit-captain E3').state), 0, 'Medium');
  assert.equal(knotsOf(slays('riding-horse E3').state), 0, 'below CR 1');
  assert.equal(knotsOf(slays('ogre E3', { change: (_, get) => { get('ogre').summon = { by: 'fighter', source: 'x', label: 'X', form: 'x', ends: [], concentration: false }; } }).state), 0, 'summoned by its own side');
  // Another weapon doesn't count.
  const sword = use(carrying({ 'wardens-knotted-spear': 1 }, { change: (_, get) => { get('ogre').hp = 1; } }), 'attack:Greatsword', [20, 15]);
  assert.equal(knotsOf(sword.state), 0);
});

test("The Warden's Knotted Spear: each knot adds 1 Fire damage, to 3, and a setup can begin with some", () => {
  for (const [knots, fire] of [[1, '1d6+1 fire'], [2, '1d6+2 fire'], [3, '1d6+3 fire'], [5, '1d6+3 fire']]) {
    const state = carrying({ [`wardens-knotted-spear:${knots}-knots`]: 1 });
    assert.equal(rolled(use(state, SPEAR, [20, 15]).events)[1], fire);
  }
  assert.equal(knotsOf(slays('ogre E3', { knots: ':2-knots' }).state), 3);
  // They are still there in the next fight of the day.
  const party = shortRest(afterFight(slays('ogre E3').state, 'left'), content.catalog, 1).party;
  assert.equal(party.fighter.state.inventory.find(({ item }) => item === 'wardens-knotted-spear').knots, 1);
  const theirs = carrying({ 'wardens-knotted-spear:2-knots': 1 }, { who: 'ogre', foe: 'fighter E3' });
  assert.ok(rolled(use(theirs, SPEAR, [20, 15]).events).includes('1d6+2 fire'));
});

test("The Warden's Knotted Spear: the same creature gives only one knot", () => {
  const again = changed(slays('ogre E3, ogre-zombie J9').state, (_, get) => {
    Object.assign(get('ogre'), { hp: 1, defeated: false });
    Object.assign(get('fighter'), { attacks_left: 1 });
  });
  assert.equal(knotsOf(use(again, `${SPEAR}:thrown`, [20, 15]).state), 1);
});

// --- the Answering Star ---------------------------------------------------------------------------

test('The Answering Star: +1 and 1d8 Thunder, and it rings until the end of the next turn', () => {
  const { state, events } = use(carrying({ 'answering-star': 1 }), STAR, [20, 15]);
  assert.deepEqual(rolled(events), ['1d8+4 piercing', '1d8 thunder']);
  assert.equal(marked(state, 'fighter', 'rings').length, 1);
  assert.equal(marked(nextTurn(state), 'fighter', 'rings').length, 1);
  assert.equal(marked(nextTurn(nextTurn(state)), 'fighter', 'rings').length, 0);
  assert.equal(marked(use(carrying({ 'answering-star': 1 }), STAR, [20, 2]).state, 'fighter', 'rings').length, 0, 'not after a miss');
});

test('The Answering Star: whoever it hits has Disadvantage on the save for Concentration', () => {
  const save = (item, start) => {
    const state = carrying({ [item]: 1 }, { foe: 'priest D3', change: (_, get) => { Object.assign(get('priest'), { hp: 500, max_hp: 500, concentration: 'fly' }); } });
    return savesOf(use(state, start, [20, 15]).events)[0];
  };
  assert.equal(save('answering-star', STAR).dice.length, 2);
  assert.equal(save('gate-biter', AXE).dice.length, 1);
});

test('The Answering Star: Steady Note helps its holder and allies within 10 feet against fear and charms', () => {
  const helped = (friend, change) => {
    const state = carrying({ 'answering-star': 1 }, { friends: `ranger ${friend}`, foe: 'ogre J9', change });
    return ['fighter', 'ranger'].map((id) => marked(nextTurn(state, 'fighter'), id, 'save_against').length);
  };
  assert.deepEqual(helped('E3'), [1, 1]);
  assert.deepEqual(helped('F3'), [1, 0]);
});

test('The Answering Star: Steady Note stops while its holder is Incapacitated', () => {
  const change = (copy) => { copy.characters.fighter.state.conditions = ['incapacitated']; };
  const state = nextTurn(carrying({ 'answering-star': 1 }, { friends: 'ranger E3', foe: 'ogre J9', change }), 'ranger');
  assert.equal(marked(state, 'ranger', 'save_against').length, 0);
});

test('The Answering Star: Steady Note gives Advantage on the save against Confusion and its repeat, and no other spell', () => {
  mage(7, 'confusion', 'fireball');
  const cast = (item, spell, point) => {
    const state = carrying({ [item]: 1 }, { friends: 'ranger E3', foe: 'mage J3', turn: 'mage' });
    return choose(state, `spell:${spell}`, { area: { point } }, [20, 2], [20, null]);
  };
  const dice = (events) => Object.fromEntries(savesOf(events).map((x) => [x.who, x.dice.length]));
  const confused = cast('answering-star', 'confusion', { x: 4, y: 3 });
  assert.deepEqual(dice(confused.events), { fighter: 2, ranger: 2 });
  assert.deepEqual(dice(cast('gate-biter', 'confusion', { x: 4, y: 3 }).events), { fighter: 1, ranger: 1 });
  assert.deepEqual(dice(cast('answering-star', 'fireball', { x: 4, y: 3 }).events), { fighter: 1, ranger: 1 });
});

test("The Answering Star: whoever rings can't hide, except in magical silence", () => {
  const smoke = (copy) => {
    copy.map.clouds = [{ squares: ['2,2'], level: 'heavy', magical: false }];
    copy.characters.fighter.state.conditions = [];
  };
  /** Whether it can still hide after a hit, in Silence or not. */
  const hides = (silence) => {
    let state = carrying({ 'answering-star': 1 }, { friends: 'mage C9', turn: silence ? 'mage' : 'fighter' });
    if (silence) state = nextTurn(choose(state, 'spell:silence', { area: { point: { x: 3, y: 3 } } }).state);
    const rung = use(state, STAR, [20, 15]).state;
    assert.equal(marked(rung, 'fighter', 'rings').length, 1);
    return optionsOf(changed(surged(rung), smoke), 'action:hide').length;
  };
  mage(5, 'silence');
  assert.equal(optionsOf(changed(carrying({ 'answering-star': 1 }), smoke), 'action:hide').length, 1, 'before it rings');
  assert.equal(hides(false), 0);
  assert.equal(hides(true), 1);
});

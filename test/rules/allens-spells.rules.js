// Allen's own spells of 29 December 2026: Compound Interest, Pins and Needles, Witch's Vigil, Catchy
// Tune, Stillsong and Roots Reclaiming, from the outline as it was that day. Each is tested in what it
// does, how it ends, with a higher slot, and where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readableLog } from '../../src/log/readable.js';
import { drawnMap } from '../core/drawn-map.js';
import { legalOptions, whyNot } from '../../src/rules/fight.js';
import { changed, content, onTurnOf } from './arena.js';
import { caster } from './casters.js';
import { duel, get, has, hp, lost, only, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const { catalog } = content;
content.characters.set('lender', caster('Lender', 'warlock', 9, ['compound-interest', 'eldritch-blast', 'hold-person']));
content.characters.set('pinner', caster('Pinner', 'witch', 9, ['pins-and-needles', 'hold-person']));
content.characters.set('singer', caster('Singer', 'bard', 9, ['catchy-tune', 'roots-reclaiming', 'dissonant-whispers', 'suggestion', 'invisibility', 'vicious-mockery']));
content.characters.set('stiller', caster('Stiller', 'cleric', 9, ['stillsong', 'bless', 'sacred-flame']));
content.characters.set('husher', caster('Husher', 'cleric', 5, ['silence', 'sacred-flame']));
content.characters.set('rooter', caster('Rooter', 'druid', 13, ['roots-reclaiming', 'produce-flame']));

const offers = (state) => legalOptions(state).map(({ id }) => id);
const isOffered = (state, start) => offers(state).some((id) => id.startsWith(start));
/** Ends turns until it is this creature's. */
const until = (state, id, how = {}) => {
  let now = { state };
  const [events, asked] = [[], []];
  do {
    now = take(now.state, 'end-turn', how);
    events.push(...now.events);
    asked.push(...now.asked);
  } while (legalOptions(now.state)[0].who !== id);
  return { state: now.state, events, asked };
};
const told = (start, { events }) => readableLog([...start.opening, ...events]);
const marks = (state, kind) => state.encounter.marks.filter((mark) => mark.kind === kind);
const holds = (state, id) => state.characters[id].state.concentration;
const between = (value, low, high, what) => assert.ok(value >= low && value <= high, `${what ?? 'it'} is ${value}, and not ${low} to ${high}`);
/** Two rooms with a wall between columns D and E, and a door in it so many squares wide, from row 2 on. */
const rooms = (wide, state = 'closed') => {
  const id = `roots-${wide}-${state}`;
  const wall = (from, to) => ({ from: [4, from], to: [4, to], blocks: ['move', 'sight'] });
  const walls = wide ? [wall(0, 1), wall(1 + wide, 8)] : [wall(0, 8)];
  content.maps.set(id, { ...drawnMap(Array(8).fill('..........').join('\n'), { walls }), id, ...(wide ? { doors: [{ from: [4, 1], to: [4, 1 + wide], state }] } : {}) });
  return id;
};
const FAIL = [[20, 1]];
const SAVE = [[20, 20]];

test('the six spells are on the lists they belong to, and on no other', () => {
  const lists = (id) => [catalog.spells[id].level, ...catalog.spells[id].lists];
  assert.deepEqual(lists('compound-interest'), [2, 'warlock']);
  assert.deepEqual(lists('pins-and-needles'), [2, 'witch']);
  assert.deepEqual(lists('witchs-vigil'), [1]);
  assert.deepEqual(lists('catchy-tune'), [1, 'bard']);
  assert.deepEqual(lists('stillsong'), [3, 'cleric']);
  assert.deepEqual(lists('roots-reclaiming'), [3, 'bard', 'druid']);
});

// --- Compound Interest -------------------------------------------------------------------------------

const DEBT = 'spell:compound-interest';
const debt = (foes = ['ogre G5', 'bandit G8'], more = {}) => duel(['lender C5'], foes, more);
/** The end of the ogre's turn, with this d20 for the save. */
const pay = (state, dice, how = {}) => take(onTurnOf(state, 'ogre'), 'end-turn', { dice, ...how });

test('Compound Interest: 1d6 at once as a Bonus Action, then 2d6, 4d6 and 8d6 as long as it fails', () => {
  const start = debt();
  const owed = take(start, `${DEBT}:ogre`, { change: { slot_level: 2 } });
  const extra = sheet(start, 'lender').play.pact_magic.slot_level - 2;
  between(lost(start, owed, 'ogre'), 1 + extra, 6 * (1 + extra), 'the first payment');
  assert.equal(only(owed.events, 'save').length, 0);
  assert.equal(get(owed.state, 'lender').used.bonus_action, true);
  assert.equal(get(owed.state, 'lender').used.action, false);
  assert.equal(holds(owed.state, 'lender'), 'Compound Interest');
  let { state } = owed;
  for (const count of [2, 4, 8]) {
    const next = pay(state, FAIL);
    between(lost(state, next, 'ogre'), count + extra, 6 * (count + extra), `${count}d6`);
    state = next.state;
  }
  assert.equal(marks(state, 'debt').length, 0, 'it ends with the fourth payment');
  assert.equal(holds(state, 'lender'), null);
});

test('Compound Interest: a successful save costs nothing and ends it', () => {
  const owed = take(debt(), `${DEBT}:ogre`).state;
  const saved = pay(owed, SAVE);
  assert.equal(lost(owed, saved, 'ogre'), 0);
  assert.equal(marks(saved.state, 'debt').length, 0);
  assert.equal(holds(saved.state, 'lender'), null);
});

test('Compound Interest: whoever drops passes the debt on, with the next payment where it was', () => {
  const start = debt(['ogre G5', 'bandit G8', 'zombie S5']);
  const owed = pay(take(start, `${DEBT}:ogre`).state, FAIL).state;
  const weak = changed(owed, (_, find) => { find('ogre').hp = 1; });
  const blast = take(onTurnOf(weak, 'lender'), 'spell:eldritch-blast:ogre', { dice: [[20, 19]], answers: { 'Next of Kin': 'use:bandit' } });
  assert.equal(hp(blast.state, 'ogre'), 0);
  assert.ok(blast.asked.some((text) => text.includes('Bandit') && !text.includes('Zombie')), 'only within 30 feet of the ogre');
  const [mark] = marks(blast.state, 'debt');
  assert.equal(mark.on, 'bandit');
  assert.equal(hp(blast.state, 'bandit'), 500, 'it takes nothing as the debt moves');
  const next = take(onTurnOf(blast.state, 'bandit'), 'end-turn', { dice: FAIL });
  between(lost(blast.state, next, 'bandit'), 4, 42, '4d6 and more for the slot');
  assert.match(told(start, blast), /Lender passes the debt of Ogre on to Bandit/);
  const declined = take(onTurnOf(weak, 'lender'), 'spell:eldritch-blast:ogre', { dice: [[20, 19]] });
  assert.equal(holds(declined.state, 'lender'), null, 'or else it ends');
});

test('Compound Interest: the Ledger-Keeper always has it from level 3', () => {
  const id = hero('warlock', 3, { wanted: ['ledger-keeper-patron'], name: 'ledger-3-interest' });
  const keeper = duel([`${id} C5`], ['ogre G5']);
  assert.ok(sheet(keeper, id).spells.some((x) => x.id === 'compound-interest' && x.always_prepared));
  assert.ok(isOffered(keeper, `${DEBT}:ogre`));
});

// --- Pins and Needles --------------------------------------------------------------------------------

const PIN = 'spell:pins-and-needles';
const AGAIN = 'spell:again:pins-and-needles';
const doll = (more = {}) => duel(['pinner C5'], ['ogre G5'], more);

test('Pins and Needles: 2d8 and a pin on a failed save, half the dice and no doll on a success', () => {
  const start = doll();
  const bound = take(start, `${PIN}:hand:ogre`, { dice: FAIL });
  between(lost(start, bound, 'ogre'), 2, 16, '2d8');
  assert.equal(holds(bound.state, 'pinner'), 'Pins and Needles');
  assert.ok(marks(bound.state, 'modifier').some(({ on, modifier }) => on === 'ogre' && modifier.mode === 'disadvantage' && modifier.once));
  const saved = take(start, `${PIN}:hand:ogre`, { dice: SAVE });
  between(lost(start, saved, 'ogre'), 1, 8, '1d8');
  assert.equal(holds(saved.state, 'pinner'), null);
  assert.ok(!isOffered(until(saved.state, 'pinner').state, AGAIN));
  const higher = take(start, `${PIN}:hand:ogre`, { dice: FAIL, change: { slot_level: 3 } });
  between(lost(start, higher, 'ogre'), 3, 24, '3d8');
});

test('Pins and Needles: the hand spoils one attack, the foot takes 15 feet', () => {
  const near = duel(['pinner C5'], ['ogre D5']);
  const hand = onTurnOf(take(near, `${PIN}:hand:ogre`, { dice: FAIL }).state, 'ogre');
  const club = take(hand, 'attack:Greatclub:pinner');
  assert.equal(only(club.events, 'attack')[0].mode, 'disadvantage');
  const reach = (state) => Math.max(...legalOptions(onTurnOf(state, 'ogre')).map(({ feet = 0 }) => feet));
  assert.equal(reach(near) - reach(take(near, `${PIN}:foot:ogre`, { dice: FAIL }).state), 15);
});

test('Pins and Needles: one more pin a turn as a Bonus Action, without a save and through a wall', () => {
  // It is bound through an open door, and then goes to stand behind the wall.
  const opened = duel(['pinner B2'], ['ogre G2'], { map: rooms(1, 'open') });
  const bound = changed(take(opened, `${PIN}:hand:ogre`, { dice: FAIL }).state, (_, find) => { find('ogre').position = { x: 6, y: 6 }; });
  assert.ok(!isOffered(bound, AGAIN), 'on later turns');
  const mine = until(bound, 'pinner').state;
  assert.equal(isOffered(mine, `${PIN}:hand:ogre`), false, 'the ogre is out of sight');
  assert.deepEqual(offers(mine).filter((id) => id.startsWith(AGAIN)), ['hand', 'foot', 'head'].map((word) => `${AGAIN}:${word}:ogre`));
  const more = take(mine, `${AGAIN}:foot:ogre`);
  between(lost(mine, more, 'ogre'), 2, 16, '2d8');
  assert.equal(only(more.events, 'save').length, 0);
  assert.equal(get(more.state, 'pinner').used.bonus_action, true);
  assert.equal(get(more.state, 'pinner').used.action, false);
  assert.ok(!isOffered(more.state, AGAIN));
  assert.match(told(opened, more), /Pinner pushes a pin into the foot of the doll of Ogre/);
});

test('Pins and Needles: it ends when the two are more than 120 feet apart', () => {
  content.maps.set('long-field', { ...drawnMap(Array(4).fill('.'.repeat(40)).join('\n')), id: 'long-field' });
  const bound = take(duel(['pinner C2'], ['ogre G2'], { map: 'long-field' }), `${PIN}:hand:ogre`, { dice: FAIL }).state;
  const at = (x) => take(changed(bound, (_, find) => { find('ogre').position.x = x; }), 'end-turn').state;
  assert.equal(holds(at(26), 'pinner'), 'Pins and Needles');
  assert.equal(holds(at(30), 'pinner'), null);
});

// --- Witch's Vigil -----------------------------------------------------------------------------------

const cauldron = hero('witch', 5, { wanted: ['cauldron-witch'], name: 'vigil-witch' });
const VIGIL = "spell:witchs-vigil";
const fallen = (change = () => {}) => duel([`${cauldron} C5`, 'fighter D5'], ['ogre P5'], { change: (copy, find) => {
  copy.characters.fighter.state.hp.current = 0;
  change(copy, find);
} });

test("Witch's Vigil: only a Cauldron Witch has it, for someone at 0 Hit Points", () => {
  const other = hero('witch', 5, { wanted: ['malefic-witch'], name: 'vigil-malefic' });
  const knows = (id) => sheet(duel([`${id} C5`], ['ogre P5']), id).spells.some((x) => x.id === 'witchs-vigil');
  assert.equal(knows(cauldron), true);
  assert.equal(knows(other), false);
  assert.ok(isOffered(fallen(), `${VIGIL}:fighter`));
  assert.ok(!isOffered(fallen((copy) => { copy.characters.fighter.state.hp.current = 3; }), VIGIL));
});

test("Witch's Vigil: 1 Hit Point, then 1d4, 1d6, 1d8, 1d10 and 1d12 at the start of its turns", () => {
  for (const slot of [1, 2]) {
    let { state } = take(fallen(), `${VIGIL}:fighter`, { change: { slot_level: slot } });
    assert.equal(hp(state, 'fighter'), 1);
    assert.ok(!has(state, 'fighter', 'unconscious'));
    const more = 2 * (slot - 1);
    for (const sides of [4, 6, 8, 10, 12]) {
      assert.equal(marks(state, 'vigil').length, 1);
      const low = changed(state, (copy) => { copy.characters.fighter.state.hp.current = 1; });
      const next = until(low, 'fighter');
      between(hp(next.state, 'fighter') - 1, 1 + more, sides + more, `1d${sides}`);
      state = next.state;
    }
    assert.equal(marks(state, 'vigil').length, 0, 'five turns');
    assert.equal(holds(state, cauldron), null);
  }
});

test("Witch's Vigil: it ends when its target drops again", () => {
  const { state } = take(fallen(), `${VIGIL}:fighter`);
  const near = changed(onTurnOf(state, 'ogre'), (_, find) => { find('ogre').position = { x: 4, y: 4 }; });
  const hit = take(near, 'attack:Greatclub:fighter', { dice: [[20, 20]] });
  assert.equal(hp(hit.state, 'fighter'), 0);
  assert.equal(marks(hit.state, 'vigil').length, 0);
});

// --- Catchy Tune -------------------------------------------------------------------------------------

const TUNE = 'spell:catchy-tune';
const crowd = (more = {}) => duel(['singer C5'], ['ogre G5', 'bandit G8', 'zombie H8', 'wolf I8'], more);

test('Catchy Tune: 2d6, no Reactions and no hiding on a failed save, and half on a success', () => {
  const start = crowd();
  const stuck = take(start, `${TUNE}:ogre`, { dice: FAIL });
  between(lost(start, stuck, 'ogre'), 2, 12, '2d6');
  assert.ok(marks(stuck.state, 'modifier').some(({ on, modifier }) => on === 'ogre' && modifier.no_reactions));
  assert.ok(!isOffered(onTurnOf(stuck.state, 'ogre'), 'hide'));
  const saved = take(start, `${TUNE}:ogre`, { dice: SAVE });
  between(lost(start, saved, 'ogre'), 1, 6, 'half of 2d6');
  assert.equal(marks(saved.state, 'tune').length, 0);
  assert.equal(holds(stuck.state, 'singer'), null, 'no Concentration');
});

test('Catchy Tune: at the end of its turn it jumps, to three creatures at most and never twice', () => {
  const how = (to) => ({ dice: FAIL, answers: { 'Catchy Tune': `use:${to}` } });
  const opened = crowd();
  let { state } = take(opened, `${TUNE}:ogre`, { dice: FAIL });
  const first = take(onTurnOf(state, 'ogre'), 'end-turn', how('bandit'));
  between(lost(state, first, 'bandit'), 2, 12);
  assert.deepEqual(marks(first.state, 'tune').map(({ on }) => on), ['bandit']);
  assert.match(told(opened, first), /Singer lets the tune jump from Ogre to Bandit/);
  ({ state } = first);
  const second = take(onTurnOf(state, 'bandit'), 'end-turn', how('zombie'));
  assert.ok(second.asked[0].includes('Zombie') && !second.asked[0].includes('Ogre'), 'not back to the first');
  assert.deepEqual(marks(second.state, 'tune').map(({ on }) => on), ['zombie']);
  const third = take(onTurnOf(second.state, 'zombie'), 'end-turn');
  assert.deepEqual(third.asked, [], 'the third is the last');
  assert.equal(marks(third.state, 'tune').length, 0);
});

test('Catchy Tune: from whoever drops, it jumps at the start of the next turn of its caster', () => {
  const stuck = changed(take(crowd(), `${TUNE}:ogre`, { dice: FAIL }).state, (_, find) => {
    find('ogre').hp = 1;
    find('singer').used.action = false;
  });
  const dead = take(onTurnOf(stuck, 'singer'), 'spell:vicious-mockery:ogre', { dice: FAIL }).state;
  assert.equal(hp(dead, 'ogre'), 0);
  const next = until(dead, 'singer', { answers: { 'Catchy Tune': 'use:bandit' } });
  assert.ok(next.asked.some((text) => text.includes('Bandit')));
  assert.ok(lost(dead, next, 'bandit') >= 1);
});

test('Catchy Tune: the last notes stay in a Silence that covers the space where they linger', () => {
  const start = duel(['singer C5', 'husher C8'], ['ogre G5', 'bandit L5']);
  const stuck = changed(take(start, `${TUNE}:ogre`, { dice: FAIL }).state, (_, find) => {
    find('ogre').hp = 1;
    find('singer').used.action = false;
  });
  const dead = take(onTurnOf(stuck, 'singer'), 'spell:vicious-mockery:ogre', { dice: FAIL }).state;
  assert.equal(hp(dead, 'ogre'), 0);
  const jumps = (point) => {
    const hushed = point ? take(onTurnOf(dead, 'husher'), 'spell:silence', { change: { area: { point } } }).state : dead;
    return until(onTurnOf(hushed, 'husher'), 'singer', { answers: { 'Catchy Tune': 'use:bandit' } }).asked.some((text) => text.includes('Bandit'));
  };
  assert.equal(jumps(null), true);
  assert.equal(jumps({ x: 5, y: 5 }), false, 'over G5, and not over L5');
  assert.equal(jumps({ x: 3, y: 11 }), true, 'a Silence somewhere else');
});

test('Catchy Tune: nothing for those who are deaf', () => {
  const deaf = crowd({ change: (_, find) => { find('ogre').conditions.push('deafened'); } });
  assert.ok(!isOffered(deaf, `${TUNE}:ogre`));
  assert.ok(isOffered(deaf, `${TUNE}:bandit`));
});

// --- Stillsong ---------------------------------------------------------------------------------------

const STILL = 'spell:stillsong:fighter';

test('Stillsong: no spells with a Verbal component, and sure saves against what has to be heard', () => {
  const start = duel(['stiller C5', 'fighter C6'], ['singer G5', 'ogre G8']);
  assert.ok(isOffered(start, 'spell:bless'));
  const { state } = take(start, STILL);
  assert.ok(!isOffered(onTurnOf(state, 'stiller'), 'spell:bless'), 'the caster is one of them');
  const sing = (from, id) => take(onTurnOf(from, 'singer'), id, { dice: FAIL });
  assert.equal(marks(sing(start, `${TUNE}:fighter`).state, 'tune').length, 1);
  const whispers = sing(state, `${TUNE}:fighter`);
  assert.equal(marks(whispers.state, 'tune').length, 0);
  assert.ok(lost(state, whispers, 'fighter') >= 1, 'half the damage is left');
  assert.equal(only(whispers.events, 'save')[0]?.success ?? true, true);
});

test('Stillsong: it is over when its Concentration is', () => {
  const { state } = take(duel(['stiller C5', 'fighter C6'], ['singer G5', 'ogre G8']), STILL);
  assert.equal(holds(state, 'stiller'), 'Stillsong');
  // A blow that takes the caster to 0 Hit Points.
  const near = changed(onTurnOf(state, 'ogre'), (copy, find) => {
    find('ogre').position = { x: 3, y: 4 };
    copy.characters.stiller.state.hp.current = 1;
  });
  const down = take(near, 'attack:Greatclub:stiller', { dice: [[20, 19]] }).state;
  assert.equal(marks(down, 'modifier').filter(({ label }) => label === 'Stillsong').length, 0);
  assert.equal(marks(take(onTurnOf(down, 'singer'), `${TUNE}:fighter`, { dice: FAIL }).state, 'tune').length, 1);
});

// --- Roots Reclaiming --------------------------------------------------------------------------------

const ROOTS = 'spell:roots-reclaiming';
const roots = (map, more = {}) => duel(['rooter B2'], ['ogre G2'], { map, ...more });
const doors = (state) => legalOptions(state).filter(({ id, action }) => id.startsWith(ROOTS) && action.door);

test('Roots Reclaiming: a locked door falls to pieces, and leaves Difficult Terrain', () => {
  const start = roots(rooms(1, 'locked'));
  assert.ok(!isOffered(start, 'spell:produce-flame:ogre'));
  const [way] = doors(start);
  const { state, events } = take(start, way);
  assert.equal(state.map.doors[0], 'open');
  assert.match(told(start, { events }), /the door between D2 and E2 falls to pieces/);
  const mine = onTurnOf(state, 'rooter');
  const steps = Object.fromEntries(legalOptions(mine).filter(({ to }) => to).map(({ to, feet }) => [to, feet]));
  assert.equal(steps.C2, 5);
  assert.equal(steps.E2, 25, 'D2 and E2 cost 10 feet each');
  assert.equal(only(events, 'damage').length, 0);
});

test('Roots Reclaiming: a wider door takes a higher slot, and an open one is no use', () => {
  const level = (wide, state) => doors(roots(rooms(wide, state))).map(({ action }) => action.slot_level);
  assert.deepEqual([level(1), level(2), level(3), level(4)], [[3], [3], [4], [5]]);
  assert.deepEqual(level(1, 'open'), []);
  const start = roots(rooms(3));
  const [way] = doors(start);
  assert.match(whyNot(start, { ...way, action: { ...way.action, slot_level: 3 } })[0], /no shut door there/);
});

test('Roots Reclaiming: from level 5 a way through a wall, ten feet wide', () => {
  const start = roots(rooms(0));
  const ways = legalOptions(start).filter(({ id, action }) => id.startsWith(ROOTS) && action.passage);
  assert.ok(ways.length && ways.every(({ action }) => action.slot_level === 5));
  assert.ok(ways.every(({ label }) => label.includes(', level 5')), ways[0].label);
  assert.ok(whyNot(start, { ...ways[0], action: { ...ways[0].action, slot_level: 4 } }).length);
  const passage = { from: { x: 3, y: 1 }, to: { x: 4, y: 1 } };
  const { state } = take(start, ways[0], { change: { passage } });
  const cost = (row) => Math.min(...legalOptions(onTurnOf(state, 'rooter')).filter(({ to }) => to === `E${row}`).map(({ feet }) => feet));
  assert.equal(cost(2), 25);
  assert.equal(cost(3), 25, 'the row beside it');
  assert.equal(cost(5), Infinity, 'and no more than that');
});

test('Roots Reclaiming: whoever is on, in or under the object saves or takes 3d6 and falls', () => {
  const start = roots('open-field-20x12');
  const failed = take(start, `${ROOTS}:ogre`, { dice: FAIL });
  between(lost(start, failed, 'ogre'), 3, 18, '3d6');
  assert.ok(has(failed.state, 'ogre', 'prone'));
  const saved = take(start, `${ROOTS}:ogre`, { dice: SAVE });
  between(lost(start, saved, 'ogre'), 1, 9, 'half');
  assert.ok(!has(saved.state, 'ogre', 'prone'));
});

test('Catchy Tune: nobody who hums can hide along with a Stillhand', () => {
  content.maps.set('tune-wall', { ...content.maps.get('open-field-20x12'), id: 'tune-wall', walls: [{ from: [7, 0], to: [7, 11], blocks: ['move', 'sight'] }] });
  const still = hero('rogue', 3, { wanted: ['stillhand', 'dagger', 'stealth'], name: 'tune-still' });
  const friend = hero('fighter', 5, { name: 'tune-friend', wanted: ['defense', 'champion'] });
  const start = duel([`${still} C5`, `${friend} D5`], ['singer K5'], { map: 'tune-wall' });
  const asked = (state) => take(state, legalOptions(state).find(({ action, cost }) => action.type === 'hide' && cost === 'bonus_action')).asked.some((text) => text.includes('Vanish'));
  assert.equal(asked(start), true);
  const hums = changed(start, (copy) => {
    copy.encounter.marks.push({ kind: 'tune', label: 'Catchy Tune', by: 'singer', on: friend, ends: null, concentration: false, damage: null, dc: 15, stage: 0, kept: { slot_level: 1, round: 2, saved: [friend] } });
  });
  assert.equal(asked(hums), false);
});

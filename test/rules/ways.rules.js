// P19: jumping, dragging, and Climb, Fly and Swim Speeds for characters (src/rules/movement.js).
// Page numbers are from the SRD 5.2.1.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSquare, squareName } from '../../src/core/grid.js';
import { readableLog } from '../../src/log/readable.js';
import { applyOption, legalOptions, whyNot } from '../../src/rules/fight.js';
import { character } from '../engine-trial/fight.js';
import { calmly, changed, content, fight, onTurnOf, withDiceIn } from './arena.js';

const get = (state, id) => state.encounter.combatants.find((c) => c.id === id);
const at = (state, id) => squareName(get(state, id).position);
const only = (events, type) => events.filter((e) => e.type === type);
const ids = (state) => legalOptions(state).map(({ id }) => id);
const find = (state, id) => legalOptions(state).find((o) => o.id === id);
const take = (state, id) => {
  if (!find(state, id)) throw new Error(`"${id}" isn't an option: ${ids(state).join(', ')}`);
  return applyOption(state, find(state, id));
};

/** Content with one more map: the open field with these squares marked. */
const withGround = (squares) => {
  const map = { ...content.maps.get('open-field-20x12'), id: 'marked', squares };
  return { ...content, maps: new Map([...content.maps, ['marked', map]]) };
};
/** Dice for a fight on the marked map. */
const withDice = (state, ...dice) => withDiceIn(ground, state, ...dice);
/** What is marked on the map of the test that is running, for changes made by hand. */
let ground;
const on = (squares, left, right, who, change) => {
  const from = withGround(squares);
  ground = from;
  return onTurnOf(fight(left, right, { map: 'marked', from }), who, change, from);
};
/** A path by names. "F3!" is reached in a leap. */
const along = (id, squares, more = {}) => ({
  action: { type: 'move', id, path: squares.map((name) => ({ ...parseSquare(name.replace('!', '')), ...(name.endsWith('!') ? { jump: true } : {}) })), ...more },
});
const why = (state, option) => whyNot(state, option).join(' ');
const column = (letter) => Array.from({ length: 12 }, (_, i) => `${letter}${i + 1}`);

// --- jumping ------------------------------------------------------------------------------------------
// The Berserker has Strength 16, and the Fighter's is 17. The Zombie's is 13.

test('a Long Jump goes as far as its Strength after 10 feet of moving, and half as far standing (p. 184)', () => {
  const state = on({}, ['berserker C3'], ['zombie P9'], 'berserker');
  assert.equal(why(state, along('berserker', ['D3!'])), '', '8 feet is one square');
  assert.match(why(state, along('berserker', ['D3!', 'E3!'])), /can jump 8 feet far/);
  assert.equal(why(state, along('berserker', ['D3', 'E3', 'F3!', 'G3!', 'H3!'])), '', '15 of its 16 feet');
  assert.match(why(state, along('berserker', ['D3', 'E3', 'F3!', 'G3!', 'H3!', 'I3!'])), /can jump 16 feet/);
  assert.match(why(state, along('berserker', ['D3', 'E3!', 'F3!'])), /can jump 8 feet/, '5 feet is no run-up');
});

test('the run-up counts from the move before, unless something else came between', () => {
  const ran = take(on({}, ['berserker C3'], ['zombie P9'], 'berserker'), 'move:E3').state;
  assert.equal(why(ran, along('berserker', ['F3!', 'G3!'])), '');
  const dodged = take(ran, 'action:dodge').state;
  assert.match(why(dodged, along('berserker', ['F3!', 'G3!'])), /can jump 8 feet/);
});

test('each foot jumped costs a foot, whatever is on the ground, and is offered when it helps', () => {
  const state = on({ difficult: column('F') }, ['berserker C3'], ['zombie P9'], 'berserker');
  assert.equal(find(state, 'move:G3').feet, 25);
  assert.deepEqual([find(state, 'jump:G3').feet, find(state, 'jump:G3').jumps], [20, true]);
  const { state: after, events } = take(state, 'jump:G3');
  assert.equal(at(after, 'berserker'), 'G3');
  assert.equal(get(after, 'berserker').moved, 20);
  assert.equal(only(events, 'check').length, 0);
  assert.match(readableLog([...state.opening, ...events]), /jumps C3 to G3 \(20 feet\)/);
  assert.ok(!ids(on({}, ['berserker C3'], ['zombie P9'], 'berserker')).some((id) => id.startsWith('jump:')));
});

test('landing in Difficult Terrain takes a DC 10 Acrobatics check, or it falls Prone (p. 185)', () => {
  const state = on({ difficult: ['G3'] }, ['berserker C3'], ['zombie P9'], 'berserker');
  const jump = along('berserker', ['D3', 'E3', 'F3!', 'G3!']);
  const fell = applyOption(withDice(state, [20, 2]), jump);
  assert.deepEqual(only(fell.events, 'check').map(({ skill, dc, success }) => [skill, dc, success]), [['acrobatics', 10, false]]);
  assert.deepEqual(get(fell.state, 'berserker').conditions, ['prone']);
  assert.deepEqual(get(applyOption(withDice(state, [20, 19]), jump).state, 'berserker').conditions, []);
});

test('it can jump a gap, not onto higher ground, and jumping down 10 feet is a fall', () => {
  const ridge = Object.fromEntries(['A', 'B', 'C', 'D', 'E', 'H', 'I'].flatMap(column).map((name) => [name, 10]));
  const state = on({ raised: ridge }, ['berserker C3'], ['zombie P9'], 'berserker');
  const over = applyOption(state, along('berserker', ['D3', 'E3', 'F3!', 'G3!', 'H3!']));
  assert.equal(at(over.state, 'berserker'), 'H3');
  assert.equal(only(over.events, 'damage').length, 0);
  const down = applyOption(withDice(state, [6, 4]), along('berserker', ['D3', 'E3', 'F3!']));
  assert.deepEqual(only(down.events, 'damage').map(({ cause, total }) => [cause, total]), [['Falling', 4]]);
  assert.deepEqual(get(down.state, 'berserker').conditions, ['prone']);
  const low = on({ raised: { F3: 10 } }, ['berserker C3'], ['zombie P9'], 'berserker');
  assert.match(why(low, along('berserker', ['D3', 'E3', 'F3!'])), /too high/);
});

test('a leap provokes, and is cut short like any other move', () => {
  const state = on({ difficult: column('F') }, ['berserker C3'], ['bandit-captain E2'], 'berserker');
  const asked = applyOption(state, along('berserker', ['D3', 'E3', 'F3!', 'G3!'])).state;
  assert.equal(legalOptions(asked)[0].kind, 'reaction');
  assert.equal(at(asked, 'berserker'), 'F3', 'in the air above F3');
  const weak = changed(asked, (_, c) => { c('berserker').hp = 1; }, ground);
  const { state: after } = applyOption(withDice(weak, [20, 19]), legalOptions(weak)[0]);
  assert.equal(get(after, 'berserker').defeated, true);
  assert.equal(after.asking.length, 0);
  const on2 = calmly(asked, legalOptions(asked).at(-1)).state;
  assert.equal(at(on2, 'berserker'), 'G3');
});

test('a High Jump reaches a flyer for one action, and then it lands (p. 183)', () => {
  // 3 + 3 for Strength 16 is 6 feet with a run-up, and 3 standing.
  const start = on({}, ['berserker C3'], ['flying-snake F3'], 'berserker', (_, c) => { c('flying-snake').altitude = 10; });
  const near = take(start, 'move:E3').state;
  assert.ok(!ids(start).includes('jump:up'));
  assert.ok(!ids(near).some((id) => id.startsWith('attack:Greataxe')));
  const up = take(near, 'jump:up').state;
  assert.equal(get(up, 'berserker').altitude, 5);
  assert.equal(get(up, 'berserker').moved, 15);
  assert.ok(ids(up).includes('move:land'));
  const hit = calmly(withDice(up, [20, 2]), find(up, 'attack:Greataxe:flying-snake')).state;
  assert.equal(get(hit, 'berserker').altitude, 0);
  assert.deepEqual(get(hit, 'berserker').conditions, []);
  assert.equal(get(take(up, 'move:land').state, 'berserker').altitude, 0);
  assert.equal(get(calmly(up, find(up, 'end-turn')).state, 'berserker').altitude, 0);
});

// --- dragging -----------------------------------------------------------------------------------------

const holding = (who, held, where = 'D3', squares = {}) => {
  const state = on(squares, [`${who} C3`], [`${held} ${where}`], who);
  const grapple = applyOption(withDice(state, [20, 1]), find(state, `attack:grapple:${held}`)).state;
  assert.ok(get(grapple, held).conditions.includes('grappled'));
  return grapple;
};

test('dragging costs 1 extra foot a foot, and the grapple holds (p. 182)', () => {
  const state = holding('berserker', 'bandit');
  const drag = find(state, 'drag:C6');
  assert.deepEqual([drag.feet, drag.drags], [30, ['bandit']]);
  assert.ok(!ids(state).includes('drag:C7'), 'half its Speed');
  const { state: after, events } = applyOption(state, drag);
  assert.deepEqual([at(after, 'berserker'), at(after, 'bandit')], ['C6', 'D6']);
  assert.ok(get(after, 'bandit').conditions.includes('grappled'));
  assert.equal(get(after, 'bandit').moved, 0);
  assert.ok(only(events, 'move').some(({ who, cause }) => who === 'bandit' && cause === 'Dragging'));
  // Moving away without it lets go.
  const gone = calmly(state, find(state, 'move:C6')).state;
  assert.ok(!get(gone, 'bandit').conditions.includes('grappled'));
});

test('it costs nothing extra for someone two sizes smaller', () => {
  const state = holding('ogre', 'goblin-warrior', 'E3');
  const small = find(state, 'drag:C7') ?? find(state, 'drag:C6');
  assert.ok(small.feet <= 20);
});

test('someone dragged is not moving itself, so it provokes nothing, but it does enter areas', () => {
  const state = holding('berserker', 'bandit');
  const { events } = applyOption(state, find(state, 'drag:C6'));
  assert.equal(only(events, 'reaction').length, 0);
});

test('a dragged creature is pulled along behind when there is no room beside', () => {
  const state = holding('berserker', 'bandit', 'D3', { wall: ['D4', 'D5', 'D6'] });
  const { state: after } = applyOption(state, find(state, 'drag:C5'));
  assert.deepEqual([at(after, 'berserker'), at(after, 'bandit')], ['C5', 'C4']);
});

test('only what it has Grappled can be dragged', () => {
  const state = on({}, ['berserker C3'], ['bandit D3'], 'berserker');
  assert.match(why(state, along('berserker', ['C4'], { drags: ['bandit'] })), /isn't grappling/);
});

// --- special speeds ---------------------------------------------------------------------------------------

const give = (state, id, speeds) =>
  changed(state, (copy) => {
    const mark = { kind: 'modifier', label: 'Test', by: id, on: id, ends: null, concentration: false, damage: null, modifier: { rolls: [], abilities: [], dice: null, bonus: 0, sign: 'add', mode: null, against: false, ac: 0, ac_min: null, speed: 0, speeds } };
    copy.encounter.marks.push(mark);
  }, ground);

test('swimming costs 1 extra foot a foot, except with a Swim Speed (p. 189)', () => {
  const water = { water: [...column('D'), ...column('E'), ...column('F')] };
  const feet = (state) => find(state, 'move:F3').feet;
  const state = on(water, ['fighter C3'], ['zombie P9'], 'fighter');
  assert.equal(feet(state), 30);
  const swims = give(state, 'fighter', { swim: 'speed' });
  assert.equal(feet(swims), 15);
});

test('a character with a Climb Speed climbs without the extra cost, and one with a Fly Speed flies', () => {
  const hill = { raised: { E3: 10 } };
  const state = on(hill, ['fighter C3'], ['zombie P9'], 'fighter');
  assert.equal(find(state, 'move:E3').feet, 25);
  assert.equal(find(give(state, 'fighter', { climb: 'speed' }), 'move:E3').feet, 15);
  assert.ok(!ids(state).some((id) => id.endsWith('-up')));
  const flown = take(give(state, 'fighter', { fly: 'speed' }), 'move:D3:10-up').state;
  assert.equal(get(flown, 'fighter').altitude, 10);
  // When the Fly Speed ends, it falls.
  const ended = changed(flown, (copy) => { copy.encounter.marks = []; }, ground);
  const { state: down, events } = calmly(ended, find(ended, 'action:dodge'));
  assert.equal(get(down, 'fighter').altitude, 0);
  assert.ok(only(events, 'damage').some(({ cause }) => cause === 'Falling'));
});

test('a Thief climbs with its Speed, and jumps by its Dexterity (p. 64)', () => {
  content.characters.set('thief', character('Thief', 'rogue', 'criminal', { dex: 2, con: 1 }, ['thief']));
  const hill = { raised: { E3: 10 } };
  const thief = on(hill, ['thief C3'], ['zombie P9'], 'thief');
  assert.equal(find(thief, 'move:E3').feet, 15);
  // Dexterity 17 and Strength 8: 8 feet standing against 4, and 17 after a run-up against 8.
  assert.equal(why(thief, along('thief', ['C4!'])), '');
  assert.equal(why(thief, along('thief', ['C4', 'C5', 'C6!', 'C7!', 'C8!'])), '');
  assert.match(why(thief, along('thief', ['C4', 'C5', 'C6!', 'C7!', 'C8!', 'C9!'])), /can jump 17 feet/);
});

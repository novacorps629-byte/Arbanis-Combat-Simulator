// What monsters can only do in the water or beside a tree (Build Plan, P31): Mucus Cloud, Ink Cloud,
// Bubble Dash, Aquatic Charge and Tree Stride. For the coverage list.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { squareName } from '../../src/core/grid.js';
import { applyOption, engineCheck, legalOptions } from '../../src/rules/fight.js';
import './casters.js';
import {
  attackWith, change, conditionsOf, each, feetApart, fight, find, from, hurtBy, roll, taking, turnOf, untilTurnOf, uses,
} from './dummies.js';

const FILE = 'test/rules/monster-water.rules.js';
const lake = (left, right) => fight(left, right, { map: 'lake' });
const at = (state, id) => squareName(find(state, id).position);
const attacksOf = (events, who) => events.filter((e) => e.type === 'attack' && e.who === who);
/** The option, going to this square. */
const going = (option, to) => ({ ...option, action: { ...option.action, to: option.choose.to.ways.find((way) => way.to === to).at } });
/** Picks the answer whose label says this. */
const says = (words) => (answers) => answers.find(({ label }) => words.test(label));

test('Mucus Cloud: in the water, everyone within 5 feet saves at the end of its turn, and is cursed on a failure', (t) => {
  each(t, FILE, ({ id, ability: { save } }) => {
    const wet = turnOf(lake([`${id} A1`], ['weak C1', 'strong C2', 'beast E1', 'priest9 J9']), id);
    const { state, events } = taking(wet, legalOptions(wet, { moves: false }).at(-1));
    assert.equal(roll(events, 'save', 'weak').dc, save.dc);
    assert.ok(roll(events, 'save', 'strong') && !roll(events, 'save', 'beast'));
    assert.ok(conditionsOf(state, 'weak').includes('cursed') && !conditionsOf(state, 'strong').includes('cursed'));
    const dry = turnOf(fight([`${id} A1`], ['weak C1']), id);
    assert.ok(!roll(taking(dry, legalOptions(dry, { moves: false }).at(-1)).events, 'save'), 'only in the water');
    // Heal: 10 Hit Points back in the water, and none out of it.
    const heals = (square) => {
      const [x, y] = [square.charCodeAt(0) - 65, Number(square.slice(1)) - 1];
      const start = turnOf(state, 'priest9', (_, get) => {
        get('weak').hp = 500;
        get('weak').position = { x, y };
        get('priest9').position = { x, y: y + 1 };
      });
      const cures = legalOptions(start, { moves: false }).find(({ action, target }) => action.spell === 'cure-wounds' && target === 'weak');
      return find(taking(start, cures).state, 'weak').hp;
    };
    assert.ok(heals('E5') > 500, 'under water');
    assert.equal(heals('R5'), 500);
  });
});

test('Ink Cloud: its ink hides it in the water, and it swims away, once a day', (t) => {
  each(t, FILE, ({ id, ability: { name, reacts } }) => {
    // The giant octopus when it is hurt, the small one when someone ends a turn beside it.
    const near = id === 'octopus' ? 'D3' : 'E3';
    const start = turnOf(lake([`${id} C3`], [`strong ${near}`]), 'strong');
    const act = (state, answer) => (reacts.when === 'damage'
      ? taking(state, { ...attackWith('strong', 'fire', id), action: { ...attackWith('strong', 'fire', id).action } }, answer)
      : taking(state, legalOptions(state, { moves: false }).at(-1), answer));
    const big = change(start, (_, get) => { get(id).hp = get(id).hp ?? null; });
    const asked = [];
    const { state, events } = act(big, (answers) => { asked.push(...answers); return says(/swim to/)(answers); });
    assert.ok(asked.some(({ label }) => label.includes(name)), 'it is asked');
    assert.ok(find(state, id).used.reaction || state.encounter.order[state.encounter.turn] === id);
    const [ink] = state.encounter.zones;
    assert.equal(ink.obscures, 'heavy');
    assert.equal(ink.squares.length, (reacts.size / 5) ** 2);
    assert.ok(ink.squares.some(({ x, y }) => x === 2 && y === 2), 'where it was');
    assert.notEqual(at(state, id), 'C3');
    assert.equal(attacksOf(events, 'strong').length, reacts.when === 'damage' ? 1 : 0, 'nobody sees it go');
    const speed = from.catalog.monsters[id].speed.swim;
    const ways = asked.filter(({ label }) => /swim to/.test(label));
    assert.ok(ways.every(({ feet }) => feet <= speed) && ways.every(({ to }) => to[0] <= 'O'), 'up to its Swim Speed, and in the water');
    const again = act(turnOf(change(state, (_, get) => { get(id).position = { x: 2, y: 2 }; get(id).used.reaction = false; get('strong').used.action = false; }), 'strong'), (answers) => { assert.ok(!answers.some(({ label }) => label.includes(name)), 'once a day'); });
    assert.ok(again.state);
    const dry = turnOf(fight([`${id} C3`], [`strong ${near}`]), 'strong');
    act(dry, (answers) => { assert.ok(!answers.some(({ label }) => label.includes(name)), 'only in the water'); });
  });
});

test('Bubble Dash: it swims up to its share of its Swim Speed, and provokes nobody', (t) => {
  each(t, FILE, ({ id, bonus, monster, ability: { name, text } }) => {
    const feet = monster.speed.swim * (/half/.test(text) ? 0.5 : 1);
    const start = turnOf(lake([`${id} C3`], ['strong B3']), id);
    const [dash] = uses(start, name);
    assert.equal(dash.cost, bonus ? 'bonus_action' : 'action');
    const { ways } = dash.choose.to;
    assert.equal(Math.max(...ways.map((way) => way.feet)), feet);
    assert.ok(ways.every(({ provokes, to }) => !provokes && to[0] <= 'O'));
    const far = ways.find((way) => way.feet === feet && way.to.endsWith('3') && way.to > 'D');
    const { state, events } = taking(start, going(dash, far.to), (answers) => answers[0]);
    assert.equal(at(state, id), far.to);
    assert.equal(attacksOf(events, 'strong').length, 0);
    assert.equal(find(state, id).moved, 0, 'it is not its own movement');
    assert.deepEqual(uses(turnOf(fight([`${id} C3`], ['strong B3']), id), name), [], 'only in the water');
  });
});

test('Aquatic Charge: it swims straight toward an enemy', (t) => {
  each(t, FILE, ({ id, monster, ability: { name } }) => {
    const start = turnOf(lake([`${id} A3`], ['weak K3']), id);
    const [charge] = uses(start, name);
    const { ways } = charge.choose.to;
    assert.equal(charge.cost, 'bonus_action');
    assert.equal(Math.max(...ways.map(({ feet }) => feet)), monster.speed.swim);
    assert.ok(ways.every(({ to }) => to.endsWith('3')), 'only straight toward it');
    const { state } = taking(start, going(charge, 'I3'));
    assert.equal(at(state, id), 'I3');
    assert.equal(feetApart(state, id, 'weak'), 10);
    assert.deepEqual(uses(turnOf(fight([`${id} A3`], ['weak K3']), id), name), [], 'only in the water');
  });
});

test('Tree Stride: from beside a tree to beside a second one within 60 feet of it', (t) => {
  each(t, FILE, ({ id, ability: { name } }) => {
    const start = turnOf(fight([`${id} A1`], ['weak L4'], { map: 'grove' }), id);
    const [stride] = uses(start, name);
    assert.equal(stride.cost, 'bonus_action');
    const squares = stride.choose.to.squares;
    assert.ok(squares.includes('K1') && squares.includes('M3'));
    assert.ok(!squares.includes('S11') && !squares.includes('N2') && !squares.includes('C3'), 'not to a tree that is too far, not further than 5 feet from it, not back to the same one');
    const { state } = taking(start, going(stride, 'M3'));
    assert.equal(at(state, id), 'M3');
    assert.ok(!engineCheck(start, going(stride, 'M3').action).length);
    assert.throws(() => applyOption(start, { ...stride, action: { ...stride.action, to: { x: 5, y: 5 } } }));
    assert.deepEqual(uses(turnOf(fight([`${id} D6`], ['weak L4'], { map: 'grove' }), id), name), [], 'not away from a tree');
  });
});

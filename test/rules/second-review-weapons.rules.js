// What Antigravity's second review found in Allen's four magic weapons (29 December 2026).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, viewOf } from '../../src/rules/fight.js';
import { changed, withDice } from './arena.js';
import { mage } from './heroes.js';
import { carrying, choose, creature, nextTurn, optionsOf, use } from './items.js';

const SPEAR = 'wardens-knotted-spear';
const STAR = 'attack:The Answering Star';
const FURROW = 'item:ploughwifes-share:furrow';

for (const who of ['guard', 'gladiator', 'warrior-infantry']) {
  test(`the Knotted Spear flies 60 feet without Disadvantage for a ${who}, whose stat block has a Spear`, () => {
    const state = carrying({ [SPEAR]: 1 }, { who, foe: 'ogre K3' });
    const line = viewOf(state, who).attacks.find(({ item }) => item);
    assert.deepEqual(line.range, { normal: 60, long: 60 });
    const [thrown] = optionsOf(state, 'attack:Spear:thrown');
    const { events } = applyOption(withDice(state, [20, 15]), thrown);
    assert.equal(events.find(({ type }) => type === 'attack').dice.length, 1);
    // An ordinary one still has the range of the stat block.
    assert.deepEqual(viewOf(carrying({}, { who }), who).attacks.find(({ name }) => name === 'Spear').range, { normal: 20, long: 60 });
  });
}

/** The dice of the save against Confusion of whoever has the Star and of the friend beside it. */
const confused = (state) => {
  const { events } = choose(nextTurn(state, 'mage'), 'spell:confusion', { area: { point: { x: 4, y: 3 } } }, [20, 2], [20, null]);
  return Object.fromEntries(events.filter(({ type, who }) => type === 'save' && who !== 'bandit').map((x) => [x.who, x.dice.length]));
};
const armed = (more = {}) => {
  mage(7, 'confusion');
  return carrying({ 'answering-star': 1, longbow: 1, arrow: 20 }, { friends: 'ranger E3', foe: 'mage J3', ...more, change: (copy, get) => { Object.assign(get('mage'), { hp: 500, max_hp: 500 }); more.change?.(copy, get); } });
};

test('Steady Note stops when its wielder has put the Star away for a Longbow and cannot draw it again', () => {
  // It draws the Star first. Then one interaction puts the Star away, and the last one draws the bow.
  const empty = (copy) => { copy.settings = { ...copy.settings, 'hands.start': 'empty' }; };
  const struck = use(armed({ foe: 'mage J3, bandit D3', change: empty }), `${STAR}:bandit`, [20, 2]).state;
  assert.deepEqual(confused(struck), { fighter: 2, ranger: 2 });
  const shot = use(changed(struck, (_, get) => { get('fighter').attacks_left = 1; }), 'attack:Longbow:mage', [20, 2]).state;
  assert.deepEqual(shot.hands.fighter.held, ['Longbow']);
  assert.equal(shot.hands.fighter.left, 0);
  assert.deepEqual(confused(shot), { fighter: 1, ranger: 1 });
});

test('Steady Note goes on while the Star can still be drawn after the shot, as for an Opportunity Attack (D53)', () => {
  const shot = use(armed(), 'attack:Longbow:mage', [20, 2]).state;
  assert.ok(shot.hands.fighter.left > 0);
  assert.deepEqual(confused(shot), { fighter: 2, ranger: 2 });
});

test('Steady Note stops when its wielder has dropped the Star', () => {
  assert.deepEqual(confused(changed(armed(), (copy) => { copy.dropped = ['fighter']; })), { fighter: 1, ranger: 1 });
});

test('Cut a Furrow needs the ground: nobody cuts one from the air', () => {
  const up = (altitude) => carrying({ 'ploughwifes-share': 1 }, { foe: 'ogre H6', change: (_, get) => { get('fighter').altitude = altitude; } });
  assert.equal(optionsOf(up(0), FURROW).length, 1);
  for (const altitude of [5, 10, 30]) {
    assert.deepEqual(optionsOf(up(altitude), FURROW), [], `${altitude} feet up`);
    const [option] = optionsOf(up(0), FURROW);
    assert.throws(() => applyOption(up(altitude), { ...option, action: { ...option.action, area: { toward: { x: 2, y: 9 } } } }), /ground/);
  }
});

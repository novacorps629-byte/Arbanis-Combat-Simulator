// P19: what a character holds, weapon swaps and the Loading rule (src/rules/hands.js), and
// Reactions to a damage roll. Page numbers are from the SRD 5.2.1.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readableLog } from '../../src/log/readable.js';
import { applyOption, legalOptions, whoDecides, whyNot } from '../../src/rules/fight.js';
import { attack, calmly, changed, content, endTurn, fight, onTurnOf, strike, withDice } from './arena.js';
import { character } from '../engine-trial/fight.js';

const get = (state, id) => state.encounter.combatants.find((c) => c.id === id);
const only = (events, type) => events.filter((e) => e.type === type);
const names = (state) => [...new Set(legalOptions(state).filter((o) => o.kind === 'attack').map((o) => o.action.attack ?? o.action.option))];
const can = (state, name, more = {}) => whyNot(state, { action: { type: 'attack', id: 'fighter', attack: name, target: 'ogre', ...more } });

/** A state where a character carries exactly these weapons, and a Shield if it says so. */
const armed = (state, id, items) =>
  changed(state, (copy) => {
    const c = copy.characters[id];
    const kept = c.state.inventory.filter(({ item }) => !content.catalog.weapons[item] && item !== 'shield');
    const added = items.map((item) => ({ ...c.state.inventory[0], item, qty: 1, equipped: true }));
    copy.characters[id] = { ...c, state: { ...c.state, inventory: [...kept, ...added] } };
  });
/** The Fighter beside an Ogre, at a level with this many attacks. */
const fighter = (items, attacks = 1, setup = {}) =>
  changed(armed(onTurnOf(fight(['fighter C3'], ['ogre D3'], setup), 'fighter'), 'fighter', items), () => {});
/** One attack that misses, with no extra choices taken. */
const miss = (state, name, more = {}) => {
  const option = legalOptions(state).find((o) => o.kind === 'attack' && o.action.attack === name && Object.entries(more).every(([key, value]) => o.action[key] === value));
  if (!option) throw new Error(`${name} isn't an option, because: ${can(state, name, more)}`);
  let next = applyOption(withDice(state, [20, 2]), option).state;
  while (next.encounter.pending) next = applyOption(next, legalOptions(next).at(-1)).state;
  return next;
};
/** As if Extra Attack left it another attack of the same action. */
const again = (state) => changed(state, (_, find) => { find('fighter').attacks_left = 1; });

// --- Loading (p. 90) ----------------------------------------------------------------------------------

test('a Loading weapon fires once in an action, even with Extra Attack (p. 90)', () => {
  const start = fighter(['heavy-crossbow', 'longbow']);
  const shot = again(miss(start, 'Heavy Crossbow'));
  assert.match(can(shot, 'Heavy Crossbow')[0], /Loading property fires once an action/);
  assert.ok(!names(shot).includes('Heavy Crossbow'));
  // A bow has no such limit.
  const bow = again(miss(start, 'Longbow'));
  assert.deepEqual(can(bow, 'Longbow'), []);
  // Another action can fire it again, such as Action Surge's.
  const surge = changed(shot, (_, find) => Object.assign(find('fighter'), { attacks_left: 0, used: { action: false, bonus_action: false, reaction: false } }));
  assert.deepEqual(can(surge, 'Heavy Crossbow'), []);
});

test('a stat block follows its own Multiattack instead (D32, p. 255)', () => {
  const start = onTurnOf(fight(['warrior-veteran C3'], ['ogre H3']), 'warrior-veteran');
  const shot = calmly(withDice(start, [20, 2]), attack(start, 'Heavy Crossbow', 'ogre')).state;
  assert.ok(names(shot).includes('Heavy Crossbow'));
});

// --- swaps (pp. 12, 90 and 177) -------------------------------------------------------------------------

test('each attack of the Attack action lets it equip or put away one weapon (p. 177)', () => {
  // The Greatsword is in hand. Putting it away and drawing the Longbow is the free interaction
  // and this attack's.
  const start = fighter(['greatsword', 'longbow', 'maul']);
  const first = again(miss(start, 'Greatsword'));
  assert.deepEqual(first.hands.fighter, { held: ['Greatsword'], left: 2, fired: [] });
  const second = again(miss(first, 'Longbow'));
  assert.deepEqual(second.hands.fighter, { held: ['Longbow'], left: 1, fired: [] });
  const third = again(miss(second, 'Maul'));
  assert.deepEqual(third.hands.fighter, { held: ['Maul'], left: 0, fired: [] });
  assert.match(can(third, 'Greatsword')[0], /has to be in hand/);
  assert.deepEqual(can(third, 'Maul'), []);
});

test('a Two-Handed weapon needs both hands, so not beside a Shield (p. 90)', () => {
  const start = fighter(['greatsword', 'longsword', 'shield']);
  assert.ok(!names(start).includes('Greatsword'));
  assert.ok(names(start).includes('Longsword'));
});

test('a Hand Crossbow needs a free hand to load it (p. 89)', () => {
  assert.ok(names(fighter(['hand-crossbow'])).includes('Hand Crossbow'));
  assert.ok(!names(fighter(['hand-crossbow', 'shield'])).includes('Hand Crossbow'));
});

test('a Thrown weapon is drawn as part of the attack (p. 90)', () => {
  let state = fighter(['javelin', 'longsword', 'shield']);
  state = again(miss(state, 'Longsword'));
  const { left } = state.hands.fighter;
  // The sword has to go first, because the Shield has the other hand.
  state = miss(state, 'Javelin', { thrown: true });
  assert.deepEqual(state.hands.fighter, { held: [], left, fired: [] });
});

test('the weapon in hand counts for Opportunity Attacks until the next turn', () => {
  const start = fighter(['greatsword', 'longbow']);
  const spent = changed(miss(start, 'Longbow'), (copy) => { copy.hands.fighter.left = 0; });
  const leaving = (state) => {
    const turn = onTurnOf(state, 'ogre');
    return applyOption(turn, legalOptions(turn).find(({ id }) => id === 'move:F3')).state;
  };
  const reactions = (state) => legalOptions(leaving(state)).map(({ id }) => id);
  assert.ok(!reactions(spent).includes('opportunity:Greatsword'));
  assert.ok(reactions(changed(spent, (copy) => { copy.hands.fighter.left = 2; })).includes('opportunity:Greatsword'));
  // On its next turn it has its free interaction again.
  const next = endTurn(endTurn(spent).state).state;
  assert.equal(whoDecides(next), 'fighter');
  assert.equal(next.hands.fighter.left, 1);
});

test('hands.start says whether its first weapon was in hand (Q38)', () => {
  const start = (changes) => fighter(['longsword'], 1, { changes });
  assert.equal(miss(start(), 'Longsword').hands.fighter.left, 2);
  assert.equal(miss(start({ 'hands.start': 'empty' }), 'Longsword').hands.fighter.left, 1);
});

test('grappling takes a hand for each creature (p. 190)', () => {
  const start = fighter(['greatsword', 'longsword']);
  const grapple = legalOptions(start).find(({ id }) => id === 'attack:grapple:ogre');
  const holding = again(applyOption(withDice(start, [20, 1]), grapple).state);
  assert.ok(get(holding, 'ogre').conditions.includes('grappled'));
  assert.deepEqual([names(start).includes('Greatsword'), names(holding).includes('Greatsword'), names(holding).includes('Longsword')], [true, false, true]);
  const shield = fighter(['longsword', 'shield']);
  const swung = changed(again(miss(shield, 'Longsword')), (copy) => { copy.hands.fighter.left = -1; });
  assert.match(whyNot(swung, { action: { type: 'unarmed', id: 'fighter', option: 'grapple', target: 'ogre' } })[0], /no hand free/);
});

// --- Reactions to a damage roll ---------------------------------------------------------------------------

content.characters.set('bard', character('Bard', 'bard', 'acolyte', { wis: 1, cha: 2 }, ['lore']));
const bardScene = (at = 'C6') => onTurnOf(fight(['fighter C3', `bard ${at}`], ['ogre D3']), 'ogre');
/** The Ogre hits the Fighter with 2d8 of 5 and 6. The Bard lets the attack roll go. */
const hit = (state) => {
  const option = legalOptions(state).find((o) => o.kind === 'attack' && o.target === 'fighter' && o.action.attack === 'Greatclub');
  const asked = applyOption(withDice(state, [20, 18], [8, 5], [8, 6]), option);
  return asked.state.encounter.pending?.kind === 'roll_reaction' ? applyOption(asked.state, legalOptions(asked.state).at(-1)) : asked;
};

test('Cutting Words takes its die off a damage roll (p. 35)', () => {
  const asked = hit(bardScene());
  assert.equal(whoDecides(asked.state), 'bard');
  const [yes, no] = legalOptions(asked.state);
  assert.equal(yes.about.moment, 'damage_rolled');
  const plain = applyOption(asked.state, no);
  const cut = applyOption(asked.state, yes);
  const [before, after] = [plain, cut].map(({ events }) => only(events, 'damage')[0]);
  const [less] = after.less;
  assert.deepEqual([less.source, less.who, less.value], ['Cutting Words', 'bard', -less.dice[0]]);
  assert.equal(after.total, before.total + less.value);
  const lost = ({ events }) => only(events, 'hp').map(({ from, to }) => from - to)[0];
  assert.equal(lost(plain) - lost(cut), -less.value);
  assert.deepEqual([get(cut.state, 'bard').used.reaction, get(plain.state, 'bard').used.reaction], [true, false]);
  assert.ok(!only(cut.events, 'unexplained-dice').length);
  assert.match(readableLog(fightEvents(cut)), /less \d+ from Cutting Words/);
});
const fightEvents = ({ events, state }) => [
  { n: 0, round: 0, turn: null, type: 'fight', setup: 'x', map: 'x', seed: 1, rules: {}, creatures: state.encounter.combatants.map((c) => ({ id: c.id, name: c.name, side: c.side, at: 'A1', hp: 50, max: 50, ac: 10 })) },
  { n: 0, round: 1, turn: 'ogre', type: 'turn' },
  ...events,
];

test('it needs a Reaction, a creature it can see, and 60 feet', () => {
  const quiet = (state) => assert.notEqual(whoDecides(hit(state).state), 'bard');
  quiet(changed(bardScene(), (_, find) => { find('bard').used.reaction = true; }));
  quiet(bardScene('R3'));
});

// P06: Parry, Redirect Attack, reactions before a roll, and the moments around turns.
// Page numbers are the SRD 5.2.1's.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { squareName } from '../../src/core/grid.js';
import { applyOption, isOver, legalOptions, restoreFight, whoDecides, whyNot } from '../../src/rules/fight.js';
import { addReaction, question } from '../../src/rules/moments.js';
import { readableLog } from '../../src/log/readable.js';
import { changed, content, endTurn, fight, homebrew, onTurnOf, strike, withDice } from './arena.js';

const only = (events, type) => events.filter((event) => event.type === type);
const at = (state, id) => state.encounter.combatants.find((c) => c.id === id);
/** The Berserker's Opportunity Attack with a d20 of `roll`. */
const strikeBack = (state, roll) => answer(withDice(state, [20, roll]), 'opportunity:Greataxe');
const answer = (state, id) => applyOption(state, legalOptions(state).find((o) => o.id === id));

// --- Parry (pp. 262, 337) -------------------------------------------------------------------------

// The Bandit has +3 to hit, and the Warrior Veteran AC 17.
const veteran = () => onTurnOf(fight(['bandit C3'], ['warrior-veteran D3']), 'bandit');
const hitFor = (total) => strike(withDice(veteran(), [20, total - 3], [6, 4]), 'Scimitar', 'warrior-veteran');

test('Parry turns a hit of exactly 18 on the Veteran into a miss', () => {
  const asked = hitFor(18);
  assert.equal(whoDecides(asked.state), 'warrior-veteran');
  assert.match(asked.events[0].question, /Parry/);
  const [yes] = legalOptions(asked.state);
  assert.deepEqual(yes.about, { moment: 'attack_hits', by: 'bandit', target: 'warrior-veteran', feature: 'Parry' });
  const { state, events } = answer(asked.state, 'use');
  const [roll] = only(events, 'attack');
  assert.deepEqual([roll.total, roll.ac, roll.parry, roll.hit], [18, 19, { cause: 'Parry', ac: 2 }, false]);
  assert.equal(only(events, 'damage').length, 0);
  assert.equal(at(state, 'warrior-veteran').used.reaction, true);
  assert.equal(at(state, 'warrior-veteran').hp, at(asked.state, 'warrior-veteran').hp);
});

test('Parry does nothing to a 19, and declining it leaves the hit and the Reaction', () => {
  const [roll] = only(answer(hitFor(19).state, 'use').events, 'attack');
  assert.deepEqual([roll.total, roll.ac, roll.hit], [19, 19, true]);
  const declined = answer(hitFor(18).state, 'decline');
  assert.equal(only(declined.events, 'attack')[0].hit, true);
  assert.equal(only(declined.events, 'damage').length, 1);
  assert.equal(at(declined.state, 'warrior-veteran').used.reaction, false);
});

test('Parry is only for melee hits that AC can stop, once a round, and never while Incapacitated', () => {
  const goes = (state, name = 'Scimitar', d20 = 15) => !strike(withDice(state, [20, d20], [6, 4]), name, 'warrior-veteran').state.encounter.pending;
  assert.ok(!goes(veteran()));
  assert.ok(goes(veteran(), 'Scimitar', 20), 'a natural 20 hits whatever the AC');
  assert.ok(goes(veteran(), 'Scimitar', 10), 'a miss needs no Parry');
  const far = onTurnOf(fight(['bandit C3'], ['warrior-veteran H3']), 'bandit');
  assert.ok(goes(far, 'Light Crossbow', 16), 'a ranged attack');
  assert.ok(goes(changed(veteran(), (_, get) => { get('warrior-veteran').used.reaction = true; })));
  assert.ok(goes(changed(veteran(), (_, get) => get('warrior-veteran').conditions.push('incapacitated'))));
});

test('every creature whose text has Parry can use it', () => {
  for (const { id, reactions } of Object.values(content.catalog.monsters)) {
    for (const { name, text, parry, redirect } of reactions) {
      const adds = name === 'Parry' ? Number(/adds (\d+) to its AC/.exec(text)[1]) : undefined;
      assert.equal(parry, adds, id);
      assert.equal(Boolean(redirect), name === 'Redirect Attack', id);
    }
  }
});

// --- Redirect Attack (p. 290) -----------------------------------------------------------------------

const goblins = (right = ['goblin-boss D3', 'goblin-warrior E3', 'goblin-minion D4'], changes) =>
  onTurnOf(fight(['bandit C3'], right, { changes }), 'bandit');

test('the Goblin Boss can redirect an attack to a neighbour, who takes its place', () => {
  const asked = strike(withDice(goblins(), [20, 12], [6, 4]), 'Scimitar', 'goblin-boss');
  assert.equal(whoDecides(asked.state), 'goblin-boss');
  assert.deepEqual(legalOptions(asked.state).map(({ id }) => id), ['use:goblin-warrior', 'use:goblin-minion', 'decline']);
  assert.match(whyNot(asked.state, { action: { type: 'decide', use: 'bandit' } })[0], /isn't one of the choices/);
  // It can be saved and answered later.
  const saved = restoreFight(JSON.parse(JSON.stringify(asked.state)), content);
  const { state, events } = answer(saved, 'use:goblin-warrior');
  assert.deepEqual(only(events, 'move').map(({ who, from, to }) => [who, from, to]), [
    ['goblin-boss', 'D3', 'E3'],
    ['goblin-warrior', 'E3', 'D3'],
  ]);
  // 15 hits the Goblin Warrior's AC 15. It would have missed the Boss.
  const [roll] = only(events, 'attack');
  assert.deepEqual([roll.target, roll.total, roll.ac, roll.hit], ['goblin-warrior', 15, 15, true]);
  assert.equal(at(state, 'goblin-boss').hp, 21);
  assert.equal(at(state, 'goblin-boss').used.reaction, true);
  assert.equal(at(state, 'goblin-warrior').used.reaction, false);
  assert.match(readableLog([...goblins().opening, ...fight(['bandit C3'], ['goblin-boss D3', 'goblin-warrior E3']).opening, ...events]), /Redirect Attack moves Goblin Boss D3 to E3/);
});

test('declining a redirect leaves everyone where they were', () => {
  const { state, events } = answer(strike(withDice(goblins(), [20, 14], [6, 4]), 'Scimitar', 'goblin-boss').state, 'decline');
  assert.equal(only(events, 'attack')[0].target, 'goblin-boss');
  assert.equal(only(events, 'move').length, 0);
  assert.equal(at(state, 'goblin-boss').used.reaction, false);
});

test('a redirect needs a Small or Medium ally within 5 feet that is still up, and to see the attacker', () => {
  const asks = (state) => Boolean(strike(state, 'Scimitar', 'goblin-boss').state.encounter.pending);
  assert.ok(asks(goblins()));
  assert.ok(!asks(goblins(['goblin-boss D3'])));
  assert.ok(!asks(goblins(['goblin-boss D3', 'goblin-warrior F3'])), 'ten feet away');
  assert.ok(!asks(goblins(['goblin-boss D3', 'ogre E3'])), 'Large');
  assert.ok(!asks(changed(goblins(['goblin-boss D3', 'goblin-warrior E3']), (_, get) => Object.assign(get('goblin-warrior'), { defeated: true, hp: 0 }))));
  assert.ok(!asks(changed(goblins(), (_, get) => get('goblin-boss').conditions.push('blinded'))));
  assert.ok(!asks(changed(goblins(), (_, get) => get('bandit').conditions.push('invisible'))));
});

test('D36: with the setting on, the Boss redirects once the roll is known to hit', () => {
  const later = () => goblins(undefined, { 'redirect.timing': 'after_hit' });
  assert.equal(strike(withDice(later(), [20, 13]), 'Scimitar', 'goblin-boss').state.encounter.pending, null, 'a 16 misses AC 17');
  const asked = strike(withDice(later(), [20, 14], [6, 4]), 'Scimitar', 'goblin-boss');
  assert.match(asked.events[0].question, /and it hits/);
  const [roll] = only(answer(asked.state, 'use:goblin-minion').events, 'attack');
  assert.deepEqual([roll.target, roll.d20, roll.ac, roll.hit], ['goblin-minion', 14, 12, true]);
});

// --- before a roll ------------------------------------------------------------------------------------

/** Someone with a Reaction made up for the test, beside a creature that attacks. */
function withFeature(modifies, enemy = 'berserker', rest = {}) {
  const feature = { id: 'made-up', name: 'Made-up Sign', economy: 'reaction', range: 60, modifies_roll: { who: 'enemy', when: 'before', ...modifies }, ...rest };
  const from = homebrew({ features: [feature] });
  return { from, state: onTurnOf(fight(['fighter C3', 'cleric B3'], [`${enemy} D3`], { from }), enemy, () => {}, from) };
}

test('Disadvantage can be given to an attack before its roll', () => {
  const { from, state } = withFeature({ rolls: ['attack'], sign: 'disadvantage' });
  const asked = strike(changed(state, () => {}, from), 'Greataxe', 'fighter');
  assert.deepEqual(only(asked.events, 'choice').map(({ kind }) => kind), ['before_roll']);
  assert.deepEqual(asked.state.encounter.pending.rolls, [], 'no die is rolled yet');
  assert.equal(asked.state.encounter.pending.about.moment, 'attack_declared');
  // The Cleric could use the same Reaction, and doesn't.
  const [roll] = only(answer(answer(asked.state, 'use').state, 'decline').events, 'attack');
  assert.equal(roll.mode, 'disadvantage');
  assert.equal(roll.dice.length, 2);
  assert.match(roll.why.join(), /Made-up Sign/);
});

test('a spell with no slot left is not an option, even when a Reaction could come before its save', () => {
  const feature = { id: 'made-up', name: 'Made-up Sign', economy: 'reaction', range: 60, modifies_roll: { who: 'enemy', when: 'before', rolls: ['save'], sign: 'disadvantage' } };
  const from = homebrew({ features: [feature] });
  const ready = onTurnOf(fight(['cleric C3', 'fighter B3'], ['bandit E3'], { from }), 'cleric', () => {}, from);
  const spent = changed(ready, (copy) => { copy.characters.cleric.state.spell_slots_spent = [9, 9, 9]; }, from);
  const offered = (state) => legalOptions(state).some(({ action }) => action.spell === 'hold-person');
  assert.ok(offered(ready));
  assert.ok(!offered(spent));
  assert.match(whyNot(spent, { action: { type: 'cast', id: 'cleric', spell: 'hold-person', targets: ['bandit'], slot_level: 2 } }).join(), /No level 2 spell slots left/);
});

test('an omen: the d20 is a set number, and none is rolled', () => {
  const { from, state } = withFeature({ rolls: ['attack'], sign: 'replace', bonus: 3 });
  const asked = strike(changed(state, () => {}, from), 'Greataxe', 'fighter');
  const { events } = answer(asked.state, 'use');
  const [roll] = only(events, 'attack');
  assert.deepEqual([roll.d20, roll.dice, roll.replaced, roll.hit], [3, [], 'Made-up Sign', false]);
  assert.equal(only(events, 'unexplained-dice').length, 0);
});

test('a Reaction before the roll can be limited to attacks on yourself, and needs sight', () => {
  const { from, state } = withFeature({ rolls: ['attack'], sign: 'disadvantage', against: 'you' });
  const beside = changed(state, (_, get) => { get('cleric').position = { x: 3, y: 3 }; }, from);
  const who = (target) => strike(beside, 'Greataxe', target).state.encounter.pending?.combatant;
  assert.equal(who('cleric'), 'cleric');
  assert.equal(who('fighter'), 'fighter');
  const unseen = changed(beside, (_, get) => get('berserker').conditions.push('invisible'), from);
  assert.equal(strike(unseen, 'Greataxe', 'cleric').state.encounter.pending, null);
});

test('a save can be changed before it is rolled', () => {
  const { from, state } = withFeature({ rolls: ['save'], sign: 'disadvantage' }, 'bandit');
  const mine = onTurnOf(state, 'cleric', () => {}, from);
  const hold = legalOptions(mine).find((o) => o.action.spell === 'hold-person' && o.target === 'bandit');
  let next = applyOption(mine, hold);
  assert.equal(next.state.encounter.pending.kind, 'before_roll');
  next = answer(next.state, 'use');
  while (next.state.encounter.pending) next = answer(next.state, 'decline');
  const [save] = only(next.events, 'save');
  assert.deepEqual([save.mode, save.dice.length], ['disadvantage', 2]);
});

// --- between steps --------------------------------------------------------------------------------------

const heard = [];
let listening = false;
for (const moment of ['turn_ends', 'round_ends', 'round_starts', 'turn_starts', 'dropped']) {
  addReaction({
    id: `listen-${moment}`,
    moment,
    choices: (state, who, about) => (listening && who === 'wolf' && !heard.some((x) => JSON.stringify(x) === JSON.stringify(about)) ? [{ id: 'hear', label: 'Listen' }] : []),
    take: (work, who, about) => heard.push(about),
  });
}
const hearing = (run) => {
  heard.length = 0;
  listening = true;
  try {
    return run();
  } finally {
    listening = false;
  }
};
const reactAll = (done) => {
  while (question(done.state)) done = applyOption(done.state, legalOptions(done.state)[0]);
  return done;
};

test('turns and rounds ask when they start and end', () => {
  const start = fight(['bandit C3', 'wolf C6'], ['zombie H3']);
  const [first, second, third] = start.encounter.order;
  hearing(() => {
    const middle = reactAll(endTurn(onTurnOf(start, first)));
    assert.deepEqual(heard, [{ kind: 'turn_ends', who: first, round: 1 }, { kind: 'turn_starts', who: second, round: 1 }]);
    assert.equal(whoDecides(middle.state), second);
    heard.length = 0;
    const last = reactAll(endTurn(onTurnOf(start, third)));
    assert.deepEqual(heard.map(({ kind }) => kind), ['turn_ends', 'round_ends', 'round_starts', 'turn_starts']);
    assert.equal(last.state.encounter.round, 2);
  });
});

test('a creature falling to 0 Hit Points is asked about before the fight is called over', () => {
  const weak = onTurnOf(fight(['bandit C3', 'wolf C6'], ['zombie D3']), 'bandit', (_, get) => { get('zombie').hp = 1; });
  // A Critical Hit leaves no Undead Fortitude.
  hearing(() => {
    const down = strike(withDice(weak, [20, 20], [6, 4], [6, 4]), 'Scimitar', 'zombie');
    assert.deepEqual(question(down.state).moment, { kind: 'dropped', who: 'zombie', by: 'bandit' });
    assert.equal(isOver(down.state).over, false);
    const done = reactAll(down);
    assert.equal(isOver(done.state).winner, 'left');
    assert.equal(done.events.at(-1).type, 'end');
  });
});

// --- together with movement ---------------------------------------------------------------------------

test('an Opportunity Attack can be parried, and the move then goes on', () => {
  const start = onTurnOf(fight(['warrior-veteran C3'], ['berserker D3']), 'warrior-veteran');
  const asked = answer(start, 'move:A3').state;
  assert.equal(whoDecides(asked), 'berserker');
  // The Berserker has +5 to hit, so a 12 makes 17, just enough for AC 17.
  const hit = strikeBack(asked, 12);
  assert.equal(hit.state.encounter.pending.kind, 'parry');
  assert.equal(whoDecides(hit.state), 'warrior-veteran');
  const { state, events } = answer(hit.state, 'use');
  assert.equal(only(events, 'attack')[0].hit, false);
  assert.equal(squareName(at(state, 'warrior-veteran').position), 'A3');
  assert.deepEqual([at(state, 'warrior-veteran').used.reaction, at(state, 'berserker').used.reaction], [true, true]);
});

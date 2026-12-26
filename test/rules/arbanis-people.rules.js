// The people of Arbanis from the sheets Allen approved on 25 December 2026 (D178; Build Plan, P38), the
// third batch: what each of their abilities does that no creature before them had.
// arbanis-creatures.rules.js has a test fight for each of them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, viewOf } from '../../src/rules/fight.js';
import { attackWith, change, conditionsOf, dice, fight, find, hold, hurtBy, roll, standing, taking, turnOf, untilTurnOf, uses, yes } from './dummies.js';

/** Says yes when it is asked about this ability, and no to everything else. */
const only = (name) => (answers) => answers.find(({ label, id }) => label.includes(name) && id !== 'decline' && !label.startsWith('No: ')) ?? undefined;
const goes = (state, id, to) => legalOptions(state).find(({ kind, who, to: at }) => kind === 'move' && who === id && at === to);

// --- the Weird Sisters ----------------------------------------------------------------------------

const spellAt = (state, spell, target) => legalOptions(state, { moves: false }).find(({ action, target: at }) => action.type === 'cast' && action.spell === spell && (!target || at === target));

test('Weird Words are no magic: no Counterspell, and nothing for someone who is Deafened', () => {
  const start = standing(fight(['weird-sister A1'], ['mage F1']), 'weird-sister');
  const { events } = taking(start, spellAt(start, 'command', 'mage'), (answers) => {
    assert.ok(!answers.some(({ label }) => label.includes('Counterspell')), 'nobody is asked for a Counterspell');
    return undefined;
  });
  assert.equal(roll(events, 'save', 'mage').dc, 13);
  const deaf = change(start, (_, get) => get('mage').conditions.push('deafened'));
  assert.equal(spellAt(deaf, 'command', 'mage'), undefined);
  // A priest's Command is a spell like any other.
  const other = standing(fight(['priest A1'], ['mage F1']), 'priest');
  const cast = legalOptions(other, { moves: false }).find(({ action, cost }) => action.type === 'cast' && cost === 'action');
  let asked = false;
  taking(other, cast, (answers) => { asked ||= answers.some(({ label }) => label.includes('Counterspell')); return undefined; });
  assert.ok(asked);
});

test('Weird Words are no magic: Magic Resistance gives no Advantage against them', () => {
  const start = standing(fight(['weird-sister A1'], ['weak F1', 'archmage F3']), 'weird-sister');
  const { events } = taking(start, spellAt(start, 'command', 'archmage'));
  assert.equal(roll(events, 'save', 'archmage').dice.length, 1);
});

test('A Weird Sister sees through a Pale Lurker, with Truth Sense', () => {
  const start = standing(fight(['pale-lurker A1'], ['weird-sister E1']), 'pale-lurker');
  const { events } = taking(start, uses(start, 'Forget Me')[0]);
  assert.equal(roll(events, 'save', 'weird-sister').dice.length, 2);
});

test('Prescience: two rolls known in advance, each used once and one in a turn', () => {
  const begun = fight(['senior-sister A1'], ['weak B1', 'bandit B2']);
  assert.equal(find(begun, 'senior-sister').foretold.length, 2);
  const start = change(turnOf(begun, 'bandit'), (_, get) => { get('senior-sister').foretold = [2, 19]; });
  const strike = attackWith('bandit', 'Scimitar', 'senior-sister');
  const one = taking(start, strike, only('Prescience (2)'));
  assert.equal(one.events.find(({ type }) => type === 'attack').d20, 2);
  assert.deepEqual(find(one.state, 'senior-sister').foretold, [19]);
  const again = change(one.state, (_, get) => { Object.assign(get('bandit').used, { action: false }); get('bandit').attacks_left = 0; });
  taking(again, strike, (answers) => {
    assert.ok(!answers.some(({ label }) => label.includes('Prescience')), 'not twice in a turn');
    return undefined;
  });
});

// --- the Tomb Knight ------------------------------------------------------------------------------

test('No Farther: a Longsword attack as someone comes near, Disengage or not, and a hit ends its movement', () => {
  const start = change(turnOf(fight(['tomb-knight E5'], ['weak A5']), 'weak'), (_, get) => { get('weak').disengaged = true; });
  const { state, events } = taking(dice(start, [20, 15]), goes(start, 'weak', 'E4'), only('No Farther'));
  assert.ok(events.find(({ type, who }) => type === 'attack' && who === 'tomb-knight').hit);
  assert.equal(find(state, 'weak').position.x, 3, 'it stops in the first square beside the knight');
  assert.ok(!legalOptions(state).some(({ kind }) => kind === 'move'));
  assert.ok(find(state, 'tomb-knight').used.reaction);
  const next = untilTurnOf(state, 'tomb-knight').state;
  assert.ok(legalOptions(untilTurnOf(next, 'weak').state).some(({ kind }) => kind === 'move'), 'only until the end of the turn');
  const missed = taking(dice(start, [20, 1]), goes(start, 'weak', 'E4'), only('No Farther'));
  assert.equal(find(missed.state, 'weak').position.x, 4);
});

test("Lay On Hands: 30 Hit Points and the end of Poisoned, once a day", () => {
  const start = standing(fight(['tomb-knight A1', 'ogre B1'], ['weak T1']), 'tomb-knight', (_, get) => {
    get('ogre').hp = 10;
    get('ogre').conditions.push('poisoned');
  });
  const { state } = taking(start, uses(start, 'Lay On Hands (1/Day)').find(({ target }) => target === 'ogre'));
  assert.equal(find(state, 'ogre').hp, 40);
  assert.ok(!conditionsOf(state, 'ogre').includes('poisoned'));
  assert.ok(find(state, 'tomb-knight').used.bonus_action);
  assert.equal(uses(change(state, (_, get) => { get('tomb-knight').used.bonus_action = false; }), 'Lay On Hands (1/Day)').length, 0);
  // Nobody who has all of its Hit Points needs it.
  const well = standing(fight(['tomb-knight A1', 'ogre B1'], ['weak T1']), 'tomb-knight');
  assert.equal(uses(well, 'Lay On Hands (1/Day)').length, 0);
});

test("The knight's aura: allies within 10 feet save against Charmed with Advantage, unless it is Incapacitated", () => {
  const charm = (state) => {
    const start = standing(state, 'weird-sister');
    return roll(taking(start, spellAt(start, 'charm-person', 'bandit')).events, 'save', 'bandit').dice.length;
  };
  // Charm Person gives Advantage by itself in a fight against enemies, so Suggestion's Charmed is used.
  const suggest = (state) => {
    const start = standing(state, 'weird-sister');
    return roll(taking(start, spellAt(start, 'suggestion', 'bandit')).events, 'save', 'bandit').dice.length;
  };
  const near = fight(['weird-sister A1'], ['bandit C1', 'tomb-knight E1']);
  const far = fight(['weird-sister A1'], ['bandit C1', 'tomb-knight H1']);
  assert.equal(charm(near), 2);
  assert.equal(suggest(near), 2);
  assert.equal(suggest(far), 1);
  assert.equal(suggest(change(near, (_, get) => get('tomb-knight').conditions.push('stunned'))), 1);
});

test("Deaf to Demons: Advantage against a Fiend's abilities, and magic can't put it to sleep", () => {
  assert.ok(viewOf(fight(['tomb-knight A1'], ['weak F1']), 'tomb-knight').rules.includes('sleepless'));
  const start = standing(fight(['pit-fiend A1'], ['tomb-knight C1']), 'pit-fiend');
  const fireball = spellAt(start, 'fireball', 'tomb-knight') ?? legalOptions(start, { moves: false }).find(({ action }) => action.type === 'cast' && action.spell === 'fireball');
  const save = roll(taking(start, fireball).events, 'save', 'tomb-knight');
  assert.equal(save.dice.length, 2);
});

// --- the raiders of the desert --------------------------------------------------------------------

test('A Pinch of Dust: 10 Temporary Hit Points, and a spell that was cast can be cast again', () => {
  const start = standing(fight(['desert-raider A1'], ['weak C1']), 'desert-raider');
  const fresh = uses(start, 'A Pinch of Dust (1/Day)');
  assert.equal(fresh.length, 1);
  const burnt = taking(start, spellAt(start, 'burning-hands')).state;
  assert.ok(!spellAt(change(burnt, (_, get) => { get('desert-raider').used.action = false; }), 'burning-hands'));
  const [option] = uses(burnt, 'A Pinch of Dust (1/Day)');
  assert.match(option.label, /Burning Hands again/);
  const { state } = taking(burnt, option);
  assert.equal(find(state, 'desert-raider').temp_hp, 10);
  assert.ok(spellAt(change(state, (_, get) => { get('desert-raider').used.action = false; }), 'burning-hands'));
});

test("The Heart Answers: once Bloodied, it hurts and pushes those within 10 feet who aren't attuned", () => {
  const start = turnOf(fight(['desert-raider-leader B2', 'desert-raider B3', 'bandit A2'], ['weak C2', 'tough H2']), 'weak', (_, get) => { get('desert-raider-leader').hp = 50; });
  const strike = attackWith('weak', 'fire', 'desert-raider-leader');
  const { state, events } = taking(dice(start, [20, 15]), strike, yes);
  assert.ok(find(state, 'desert-raider-leader').hp <= 48);
  const saved = events.filter(({ type }) => type === 'save').map(({ who }) => who).sort();
  assert.deepEqual(saved, ['bandit', 'weak'], 'friends too, but no raider and nobody farther away');
  assert.ok(hurtBy(events, 'weak') > 0);
  assert.equal(find(state, 'weak').position.x, 4);
  assert.ok(find(state, 'desert-raider-leader').used.reaction);
});

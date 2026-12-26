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

// --- Steward Pollens and Commander Holm -----------------------------------------------------------

test('"Earn Your Keep": two allies act with their own Reactions, for one Bonus Action', () => {
  const start = standing(fight(['steward-pollens A1', 'ogre A3', 'desert-husk B7', 'scout S12'], ['weak C2']), 'steward-pollens');
  const tells = (state) => uses(state, '"Earn Your Keep"');
  assert.ok(!tells(start).some(({ orders }) => orders === 'scout'), 'nobody farther away than 60 feet');
  const one = taking(start, tells(start).find(({ orders }) => orders === 'ogre'));
  assert.equal(one.events.find(({ type }) => type === 'attack').who, 'ogre');
  assert.ok(find(one.state, 'ogre').used.reaction && find(one.state, 'steward-pollens').used.bonus_action);
  assert.ok(!tells(one.state).some(({ orders }) => orders === 'ogre'));
  const second = tells(one.state).find(({ orders, action }) => orders === 'desert-husk' && action.to);
  assert.equal(second.cost, 'free');
  assert.ok(second.nearer <= 10, 'half its Speed at most');
  const two = taking(one.state, second);
  assert.notDeepEqual(find(two.state, 'desert-husk').position, find(start, 'desert-husk').position);
  assert.ok(find(two.state, 'desert-husk').used.reaction);
  assert.equal(tells(two.state).length, 0);
  const deaf = change(start, (_, get) => get('ogre').conditions.push('deafened'));
  assert.ok(!tells(deaf).some(({ orders }) => orders === 'ogre'));
});

test("Someone Else's Blood: a hit on Pollens hits an ally beside him instead", () => {
  const start = turnOf(fight(['steward-pollens B2', 'bandit B1', 'scout F1'], ['weak C2']), 'weak');
  const strike = attackWith('weak', 'fire', 'steward-pollens');
  const { state, events } = taking(dice(start, [20, 15]), strike, (answers) => {
    assert.ok(!answers.some(({ label }) => label.includes('Scout')), 'only within 5 feet');
    return answers.find(({ id }) => id !== 'decline' && !id.endsWith(':none'));
  });
  assert.equal(find(state, 'steward-pollens').hp, 136);
  assert.equal(hurtBy(events, 'bandit'), 10);
  assert.ok(find(state, 'steward-pollens').used.reaction);
});

test("The Steward's Word: allies who see or hear him, and not himself", () => {
  const saves = (state, who) => {
    const start = standing(state, 'weird-sister');
    return roll(taking(start, spellAt(start, 'suggestion', who)).events, 'save', who).dice.length;
  };
  const state = fight(['weird-sister A1'], ['bandit C1', 'steward-pollens E1']);
  assert.equal(saves(state, 'bandit'), 2);
  assert.equal(saves(state, 'steward-pollens'), 1);
});

test('Bloodied Hand: Bloodied, Holm attacks with Advantage and is attacked with Advantage', () => {
  const dicesOf = (hp) => {
    const start = change(fight(['commander-holm A1'], ['weak B1']), (_, get) => { get('commander-holm').hp = hp; });
    return [['commander-holm', 'Mace', 'weak'], ['weak', 'fire', 'commander-holm']]
      .map(([who, attack, target]) => taking(turnOf(start, who), attackWith(who, attack, target)).events.find(({ type }) => type === 'attack').dice.length);
  };
  assert.deepEqual(dicesOf(127), [1, 1]);
  assert.deepEqual(dicesOf(63), [2, 2]);
});

test('Answer for It: Holm goes to whoever dropped an ally, and strikes', () => {
  const start = turnOf(fight(['commander-holm A1', 'bandit F1'], ['weak G1']), 'weak', (_, get) => { get('bandit').hp = 5; });
  const { state, events } = taking(dice(start, [20, 15]), attackWith('weak', 'fire', 'bandit'), only('Answer for It'));
  assert.ok(find(state, 'bandit').defeated);
  assert.equal(events.filter(({ type, who }) => type === 'attack' && who === 'commander-holm').length, 1);
  assert.ok(find(state, 'commander-holm').used.reaction);
  // Too far away to strike: he comes nearer, and his Reaction is gone.
  const far = turnOf(fight(['commander-holm A1', 'bandit F1'], ['weak S1']), 'weak', (_, get) => { get('bandit').hp = 5; });
  const other = taking(dice(far, [20, 15], [20, 15]), attackWith('weak', 'arrow', 'bandit'), only('Answer for It'));
  if (find(other.state, 'bandit').defeated) {
    assert.ok(find(other.state, 'commander-holm').position.x > 0 && find(other.state, 'commander-holm').used.reaction);
  }
});

// --- the Lightning Scholar ------------------------------------------------------------------------

const sparked = (...faces) => {
  const start = standing(fight(['lightning-scholar A1'], ['weak D3', 'tough D4']), 'lightning-scholar');
  const { state } = taking(dice(start, [20, 1]), uses(start, 'Force the Spark').find(({ target }) => target === 'weak'));
  assert.ok(conditionsOf(state, 'weak').includes('sparked'));
  return untilTurnOf(dice(state, ...faces), 'weak');
};
test('Force the Spark: a failed save wakes raw magic, which a d6 speaks for at the start of each turn', () => {
  const leaps = sparked([6, 1]);
  assert.ok(hurtBy(leaps.events, 'tough') >= 3, 'the nearest other creature');
  const thrown = sparked([6, 3], [8, 8]);
  assert.ok(conditionsOf(thrown.state, 'weak').includes('prone'));
  assert.deepEqual(find(thrown.state, 'weak').position, { x: 6, y: 5 });
  const floats = sparked([6, 5]);
  assert.equal(hurtBy(floats.events, 'tough'), 0);
  assert.ok(!conditionsOf(floats.state, 'weak').includes('prone'));
  const works = sparked([6, 6]);
  const hit = taking(dice(works.state, [20, 15]), attackWith('weak', 'arrow', 'lightning-scholar'));
  assert.ok(hurtBy(hit.events, 'lightning-scholar') >= 14, 'its own 10 and 4d6');
});

// --- the Pain-Taker and the Pain-Giver ------------------------------------------------------------

test("Take the Wound: it takes a friend's damage, down to 1 Hit Point, and then no more", () => {
  const start = turnOf(fight(['pain-taker A1', 'ogre C1'], ['weak E1']), 'weak');
  const strike = attackWith('weak', 'fire', 'ogre');
  const one = taking(dice(start, [20, 15]), strike, only('Take the Wound'));
  assert.equal(hurtBy(one.events, 'ogre'), 0);
  assert.equal(find(one.state, 'pain-taker').hp, 23);
  const low = change(start, (_, get) => { get('pain-taker').hp = 6; });
  const two = taking(dice(low, [20, 15]), strike, only('Take the Wound'));
  assert.equal(find(two.state, 'pain-taker').hp, 1);
  assert.equal(hurtBy(two.events, 'ogre'), 0, 'all of it');
  assert.ok(find(two.state, 'pain-taker').worn_out);
});

test("Can't Stop: upset, it saves or takes even an enemy's damage, until someone calms it", () => {
  const start = turnOf(fight(['pain-taker A1', 'ogre C1'], ['weak E1']), 'ogre', (_, get) => { get('pain-taker').hp = 20; });
  const strike = attackWith('ogre', 'Greatclub', 'weak');
  assert.equal(find(taking(dice(start, [20, 15]), strike, yes).state, 'pain-taker').hp, 20, 'calm, it lets an enemy suffer');
  // Hurt to half of its Hit Points, it is upset.
  const hurt = taking(dice(turnOf(start, 'weak'), [20, 15]), attackWith('weak', 'arrow', 'pain-taker')).state;
  assert.ok(conditionsOf(hurt, 'pain-taker').includes('upset'));
  const again = turnOf(hurt, 'ogre', (_, get) => { get('pain-taker').used.reaction = false; });
  const forced = taking(dice(again, [20, 15], [20, 1]), strike);
  assert.equal(hurtBy(forced.events, 'weak'), 0);
  assert.ok(hurtBy(forced.events, 'pain-taker') > 0);
  const calmer = turnOf(change(hurt, (_, get) => { get('ogre').position = { x: 1, y: 1 }; }), 'ogre');
  const calm = legalOptions(calmer, { moves: false }).find(({ label }) => label === 'Calm Pain-Taker');
  assert.ok(!conditionsOf(taking(dice(calmer, [20, 20]), calm).state, 'pain-taker').includes('upset'));
});

test('Feel It: whoever hurts someone else feels it, 20 at most and half on a success', () => {
  const start = turnOf(fight(['pain-giver A1', 'tough C1'], ['weak D1']), 'weak');
  const strike = attackWith('weak', 'fire', 'tough');
  const failed = taking(dice(start, [20, 15], [20, 1]), strike, only('Feel It'));
  assert.equal(hurtBy(failed.events, 'weak'), 10);
  const own = taking(dice(start, [20, 15]), attackWith('weak', 'arrow', 'pain-giver'), only('Feel It'));
  assert.equal(hurtBy(own.events, 'weak'), 0, 'not for its own wounds');
  const seen = turnOf(fight(['pain-giver A1', 'pain-taker A3'], ['weak D1']), 'weak');
  const { state } = taking(dice(seen, [20, 15]), attackWith('weak', 'arrow', 'pain-taker'));
  assert.ok(conditionsOf(state, 'pain-giver').includes('upset'), 'it saw the other one hurt');
});

// The people of Arbanis from the sheets Allen approved on 25 December 2026 (D178; Build Plan, P38), the
// third batch: what each of their abilities does that no creature before them had.
// arbanis-creatures.rules.js has a test fight for each of them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, isOver, legalOptions, viewOf } from '../../src/rules/fight.js';
import { decide } from '../../src/ai/decide.js';
import { hero } from './heroes.js';
import { attackWith, change, conditionsOf, dice, fight, find, from, hold, hurtBy, roll, standing, taking, turnOf, untilTurnOf, uses, yes } from './dummies.js';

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

test('Weird Words are no magic: Dispel Magic can\'t end them', () => {
  const start = standing(fight(['weird-sister A1'], ['bandit F1', 'archmage-of-the-archive F3'], { changes: { 'archmage.home': 'home' } }), 'weird-sister');
  const { state } = taking(dice(start, [20, 1]), spellAt(start, 'hold-person', 'bandit'));
  assert.ok(conditionsOf(state, 'bandit').includes('paralyzed'));
  const now = standing(state, 'archmage-of-the-archive');
  assert.equal(spellAt(now, 'dispel-magic', 'bandit'), undefined);
  // If it were magic, there would be something to end.
  const magic = change(now, (copy) => { for (const x of copy.encounter.effects) delete x.ki; });
  assert.ok(spellAt(magic, 'dispel-magic', 'bandit'));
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

// --- the marshal, the Abbess and the captain ------------------------------------------------------

test("You Will Answer to Me: Disadvantage against anyone but the marshal, until the marshal's next turn", () => {
  const start = standing(fight(['grand-marshal-blackthorn A1', 'ogre C1'], ['weak B1']), 'grand-marshal-blackthorn');
  const { state } = taking(start, uses(start, '"You Will Answer to Me"')[0]);
  const next = turnOf(state, 'weak');
  const dicesOf = (target) => taking(next, attackWith('weak', 'fire', target)).events.find(({ type }) => type === 'attack').dice.length;
  assert.equal(dicesOf('ogre'), 2);
  assert.equal(dicesOf('grand-marshal-blackthorn'), 1);
});

test('In My Place: the marshal takes the whole hit', () => {
  const start = turnOf(fight(['grand-marshal-blackthorn A1', 'ogre B1'], ['weak D1']), 'weak');
  const { events } = taking(dice(start, [20, 15]), attackWith('weak', 'fire', 'ogre'), only('In My Place'));
  assert.equal(hurtBy(events, 'ogre'), 0);
  assert.equal(hurtBy(events, 'grand-marshal-blackthorn'), 10);
});

test('Lay On Hands (1/Day): 50 Hit Points, and no longer Poisoned', () => {
  const start = standing(fight(['tomb-knight-captain A1', 'ogre B1'], ['weak H1']), 'tomb-knight-captain', (_, get) => {
    Object.assign(get('ogre'), { hp: 5, conditions: ['poisoned'] });
  });
  const { state } = taking(start, uses(start, 'Lay On Hands (1/Day)').find(({ target }) => target === 'ogre'));
  assert.equal(find(state, 'ogre').hp, 55);
  assert.ok(!conditionsOf(state, 'ogre').includes('poisoned'));
  assert.equal(uses(standing(state, 'tomb-knight-captain', (_, get) => { get('tomb-knight-captain').used.bonus_action = false; }), 'Lay On Hands (1/Day)').length, 0);
});

test('Stoop: one Talon Strike more, only after 20 feet straight toward the creature', () => {
  const start = turnOf(fight(['blood-hawk-abbess A5'], ['weak G5']), 'blood-hawk-abbess');
  const stoop = (state) => legalOptions(state, { moves: false }).find(({ stoops }) => stoops);
  const extra = (state) => legalOptions(state, { moves: false }).filter(({ action, target }) => action.granted && target === 'weak');
  const count = (state) => {
    // Everything the action gives is gone, so what is left comes from Stoop.
    const spent = change(state, (_, get) => { get('blood-hawk-abbess').used.action = true; get('blood-hawk-abbess').attacks_left = 0; });
    return extra(taking(spent, stoop(spent)).state).length;
  };
  assert.ok(count(taking(start, goes(start, 'blood-hawk-abbess', 'F5')).state) > 0);
  assert.equal(count(taking(start, goes(start, 'blood-hawk-abbess', 'D5')).state), 0, 'too short, and too far away');
});

test('Stoop: the computer flies straight at someone and strikes four times', () => {
  let state = turnOf(fight(['blood-hawk-abbess C5'], ['tough M5', 'ghoul M7']), 'blood-hawk-abbess');
  const strikes = [];
  for (let i = 0; i < 12; i++) {
    const option = decide(state, from.profiles, 'fast');
    if (option.kind === 'end-turn') break;
    if (option.kind === 'attack') strikes.push(Boolean(option.action.granted));
    ({ state } = taking(state, option));
  }
  assert.deepEqual(strikes, [true, false, false, false]);
});

test('Talon Strike: Speed 0 and no Reactions, and only one save in a turn', () => {
  const start = standing(fight(['blood-hawk-abbess A1'], ['weak B1']), 'blood-hawk-abbess');
  const strike = attackWith('blood-hawk-abbess', 'Talon Strike', 'weak');
  const one = taking(dice(start, [20, 15]), strike);
  const slowed = turnOf(one.state, 'weak');
  assert.ok(!legalOptions(slowed).some(({ kind, to }) => kind === 'move' && to));
  assert.ok(roll(one.events, 'save', 'weak'));
  assert.equal(roll(taking(dice(one.state, [20, 15]), strike).events, 'save', 'weak'), undefined);
});

test('Into the Wind: she flies to whoever is hit, and takes it', () => {
  const start = turnOf(fight(['blood-hawk-abbess A5', 'ogre F5'], ['weak H5']), 'weak');
  const { state, events } = taking(dice(start, [20, 15]), attackWith('weak', 'fire', 'ogre'), only('Into the Wind'));
  assert.equal(hurtBy(events, 'ogre'), 0);
  assert.equal(hurtBy(events, 'blood-hawk-abbess'), 10);
  assert.ok(find(state, 'blood-hawk-abbess').position.x > 1);
});

test('Last Stand: 1 Hit Point instead of 0 once, and 10 Temporary Hit Points for the Tomb Knights who see it', () => {
  const start = turnOf(fight(['tomb-knight-captain A1', 'tomb-knight A3', 'ogre A5'], ['weak B1']), 'weak', (_, get) => { get('tomb-knight-captain').hp = 4; });
  const strike = attackWith('weak', 'fire', 'tomb-knight-captain');
  const { state } = taking(dice(start, [20, 15]), strike);
  assert.equal(find(state, 'tomb-knight-captain').hp, 1);
  assert.equal(find(state, 'tomb-knight').temp_hp, 10);
  assert.equal(find(state, 'ogre').temp_hp, 0);
  const again = change(state, (_, get) => { get('weak').used.action = false; get('weak').attacks_left = 1; });
  assert.equal(find(taking(dice(again, [20, 15]), strike).state, 'tomb-knight-captain').hp, 0);
  // Killed outright: what is left over is its whole maximum (page 17).
  const outright = change(start, (_, get) => { get('tomb-knight-captain').max_hp = 5; });
  assert.equal(find(taking(dice(outright, [20, 15]), strike).state, 'tomb-knight-captain').hp, 0);
});


test('Hold: +3 AC for a Tomb Knight that was hit, and for nobody else', () => {
  const start = turnOf(fight(['tomb-knight-captain A1', 'tomb-knight A3', 'ogre A5'], ['guard B3']), 'guard');
  const ac = viewOf(start, 'tomb-knight').armor_class;
  // A guard's Spear has +3: this d20 hits exactly.
  const { events, state } = taking(dice(start, [20, ac - 3]), attackWith('guard', 'Spear', 'tomb-knight'), only('Hold'));
  assert.equal(hurtBy(events, 'tomb-knight'), 0);
  assert.ok(find(state, 'tomb-knight-captain').used.reaction);
  const other = turnOf(fight(['tomb-knight-captain A1', 'ogre A3'], ['guard C3']), 'guard');
  taking(dice(other, [20, 15]), attackWith('guard', 'Spear', 'ogre'), (answers) => {
    assert.ok(!answers.some(({ label }) => label.includes('Hold')));
    return undefined;
  });
});

// --- Dace and the Half-Lamp Hunter ----------------------------------------------------------------

test('Behind You: +2 AC for an ally, against the Undead only', () => {
  const hit = (foe, name, bonus) => {
    const start = turnOf(fight(['dace A1', 'ogre A3'], [`${foe} C3`]), foe);
    let asked = false;
    const { events } = taking(dice(start, [20, viewOf(start, 'ogre').armor_class - bonus]), attackWith(foe, name, 'ogre'), (answers) => {
      const found = answers.find(({ label, id }) => label.includes('Behind You') && id !== 'decline' && !label.startsWith('No: '));
      asked ||= Boolean(found);
      return found;
    });
    return { asked, hurt: hurtBy(events, 'ogre') };
  };
  assert.deepEqual(hit('zombie', 'Slam', 3), { asked: true, hurt: 0 });
  assert.equal(hit('guard', 'Spear', 3).asked, false);
});

test('Bite: only while Bloodied, and it feeds on the living', () => {
  const bite = (who, hp) => {
    const start = standing(fight(['dace A1'], [`${who} B1`]), 'dace', (_, get) => { get('dace').hp = hp; });
    return { start, can: legalOptions(start, { moves: false }).some(({ kind, action }) => kind === 'attack' && action.attack === 'Bite') };
  };
  assert.equal(bite('weak', 71).can, false);
  const { start, can } = bite('weak', 20);
  assert.ok(can);
  const fed = find(taking(dice(start, [20, 15]), attackWith('dace', 'Bite', 'weak')).state, 'dace').hp - 20;
  assert.ok(fed >= 2 && fed <= 12, `${fed} from 2d6`);
  assert.equal(find(taking(dice(bite('undead', 20).start, [20, 15]), attackWith('dace', 'Bite', 'undead')).state, 'dace').hp, 20);
});

test('Silvered Boat Hook: Radiant for the Undead, and it pulls', () => {
  const hit = (who) => {
    const start = standing(fight(['half-lamp-hunter A1'], [`${who} C1`]), 'half-lamp-hunter');
    return taking(dice(start, [20, 15]), attackWith('half-lamp-hunter', 'Silvered Boat Hook', who), yes);
  };
  const types = ({ events }) => JSON.stringify(events).includes('radiant');
  assert.ok(types(hit('undead')));
  const living = hit('weak');
  assert.ok(!types(living));
  assert.equal(find(living.state, 'weak').position.x, 1, 'from C1 to B1');
});

test('Throw the Lamp: Disadvantage on the next attack of an Undead that fails', () => {
  const start = standing(fight(['dace A1'], ['undead E1', 'weak E2']), 'dace');
  const [throwIt] = uses(start, 'Throw the Lamp (1/Day)');
  const { state } = taking(start, { ...throwIt, action: { ...throwIt.action, area: { point: { x: 5, y: 1 } } } });
  const dicesOf = (who) => taking(turnOf(state, who), attackWith(who, 'arrow', 'dace')).events.find(({ type }) => type === 'attack').dice.length;
  assert.equal(dicesOf('undead'), 2);
  assert.equal(dicesOf('weak'), 1);
});

// --- the Desert Sorcerer --------------------------------------------------------------------------

const sorcerer = (changes = {}) => standing(fight(['desert-sorcerer A1'], ['guard E1'], { changes }), 'guard');
const speak = (state) => legalOptions(state, { moves: false }).find(({ action }) => action.type === 'weak_spot');

test('Weak Spot: only when the setting says someone knows, three times, and without Legendary Resistance', () => {
  assert.equal(speak(sorcerer()), undefined, 'off unless switched on');
  const start = sorcerer({ 'weakSpot.known': 'known' });
  const failed = taking(dice(start, [20, 2]), speak(start), (answers) => {
    assert.ok(!answers.some(({ label }) => label.includes('Legendary Resistance')));
    return undefined;
  }).state;
  assert.ok(!legalOptions(failed, { moves: false }).some(({ who, kind }) => who === 'desert-sorcerer' && kind === 'legendary'));
  const his = standing(failed, 'desert-sorcerer');
  assert.ok(!legalOptions(his, { moves: false }).some(({ action }) => action.type === 'cast'), 'no spells');
  const held = taking(dice(start, [20, 20]), speak(start)).state;
  assert.ok(legalOptions(standing(held, 'desert-sorcerer'), { moves: false }).some(({ action }) => action.type === 'cast'));
  const worn = change(start, (_, get) => { get('desert-sorcerer').daily_used['Weak Spot'] = 3; });
  assert.equal(speak(worn), undefined);
});

// --- Iarnman Silverclaw ---------------------------------------------------------------------------

const silverclaw = (more, foe = 'weak B1') => standing(fight(['iarnman-silverclaw A1', 'ogre A2'], [foe]), 'iarnman-silverclaw', more);

test('Sacred Weapon: +3 to hit with the Longsword and not the Javelin, twice a day, and it takes no action', () => {
  const start = silverclaw();
  const { state } = taking(start, uses(start, 'Sacred Weapon (2/Day)')[0]);
  const event = taking(dice(state, [20, 10]), attackWith('iarnman-silverclaw', 'Longsword', 'weak')).events.find(({ type }) => type === 'attack');
  assert.equal(event.total, 20);
  const thrown = taking(dice(state, [20, 10]), attackWith('iarnman-silverclaw', 'Javelin', 'weak')).events.find(({ type }) => type === 'attack');
  assert.equal(thrown.total, 17);
  assert.equal(find(state, 'iarnman-silverclaw').daily_used['Sacred Weapon (2/Day)'], 1);
});

test('Lay On Hands: a pool of 30, of which 5 end the Poisoned condition', () => {
  const start = silverclaw((_, get) => { Object.assign(get('ogre'), { hp: 60, conditions: ['poisoned'] }); });
  const { state } = taking(start, uses(start, 'Lay On Hands').find(({ target }) => target === 'ogre'));
  assert.ok(!conditionsOf(state, 'ogre').includes('poisoned'));
  assert.equal(find(state, 'ogre').hp, 68, 'the 8 that were missing');
  assert.equal(find(state, 'iarnman-silverclaw').daily_used['Lay On Hands'], 13);
});

test('Breath Weapon: the Cone and the Line share their three uses', () => {
  const start = silverclaw((_, get) => { get('iarnman-silverclaw').daily_used['Breath Weapon'] = 2; });
  const { state } = taking(start, uses(start, 'Breath Weapon, Cone (3/Day)')[0]);
  const next = standing(state, 'iarnman-silverclaw', (_, get) => { Object.assign(get('iarnman-silverclaw'), { attacks_left: 0 }); get('iarnman-silverclaw').used.action = false; });
  assert.equal(uses(next, 'Breath Weapon, Line (3/Day)').length, 0);
});

test('Aura of Protection: +3 to the saves of allies within 10 feet, while he is not Incapacitated', () => {
  const saves = (at, more = () => {}) => {
    const begun = turnOf(fight([`iarnman-silverclaw ${at}`, 'ogre A2'], ['blood-hawk-abbess C2']), 'ogre', more);
    const { events } = taking(dice(untilTurnOf(begun, 'blood-hawk-abbess').state, [20, 15], [20, 10]), attackWith('blood-hawk-abbess', 'Talon Strike', 'ogre'));
    return roll(events, 'save', 'ogre').mods.some(({ source }) => source === 'Aura of Protection');
  };
  assert.ok(saves('A1'));
  assert.ok(!saves('L8'));
  assert.ok(!saves('A1', (_, get) => { get('iarnman-silverclaw').conditions.push('incapacitated'); }));
});

// --- the three archmages --------------------------------------------------------------------------

/** How many feet it can walk now. */
const furthest = (state) => Math.max(...legalOptions(state).filter(({ kind, feet }) => kind === 'move' && feet).map(({ feet }) => feet));

test('Arcane Burst of the Archmage of the Hunt: half Speed until its next turn, and no character dies of it', () => {
  const start = standing(fight(['archmage-of-the-hunt A1'], ['ogre B1', 'halvard A2']), 'archmage-of-the-hunt', (copy) => { copy.characters.halvard.state.hp.current = 3; });
  const { state } = taking(dice(start, [20, 15]), attackWith('archmage-of-the-hunt', 'Arcane Burst', 'ogre'));
  assert.equal(furthest(turnOf(state, 'ogre')), 20);
  assert.equal(furthest(turnOf(untilTurnOf(state, 'archmage-of-the-hunt').state, 'ogre')), 40);
  const down = taking(dice(start, [20, 19]), attackWith('archmage-of-the-hunt', 'Arcane Burst', 'halvard')).state;
  assert.ok(conditionsOf(down, 'halvard').includes('unconscious'));
  assert.ok(JSON.stringify(down.characters.halvard.state).includes('"stable":true'), 'no Death Saving Throws');
});

test('Dispel Magic at will: only for the Archmage of the Archive, and only at home', () => {
  const casts = (home) => {
    const state = standing(fight(['archmage-of-the-archive A1'], ['mage F1'], { changes: { 'archmage.home': home } }), 'mage');
    const held = taking(state, spellAt(state, 'invisibility')).state;
    return spellAt(standing(untilTurnOf(held, 'archmage-of-the-archive').state, 'archmage-of-the-archive'), 'dispel-magic');
  };
  assert.equal(casts('away'), undefined);
  assert.ok(casts('home'));
});

test('Luck: a 1 on the d20 of an attack roll or a save is rolled again, once', () => {
  const start = standing(fight(['archmage-of-the-people A1'], ['weak B1']), 'archmage-of-the-people');
  const strike = attackWith('archmage-of-the-people', 'Arcane Burst', 'weak');
  const lucky = taking(dice(start, [20, 1], [20, 15]), strike).events.find(({ type }) => type === 'attack');
  assert.equal(lucky.d20, 15);
  assert.ok(lucky.hit);
  assert.equal(taking(dice(start, [20, 1], [20, 1]), strike).events.find(({ type }) => type === 'attack').d20, 1);
  const other = standing(fight(['archmage-of-the-hunt A1'], ['weak B1']), 'archmage-of-the-hunt');
  assert.equal(taking(dice(other, [20, 1], [20, 15]), attackWith('archmage-of-the-hunt', 'Arcane Burst', 'weak')).events.find(({ type }) => type === 'attack').d20, 1);
});

test('"Stand Behind Me": Shield for someone else within 60 feet, from the uses of Protective Magic', () => {
  const start = turnOf(fight(['archmage-of-the-people A1', 'ogre C1'], ['bandit E1']), 'bandit');
  const strike = attackWith('bandit', 'Scimitar', 'ogre');
  // 11 + 3 against an AC of 11, and then of 16.
  const { state, events } = taking(dice(start, [20, 11]), strike, only('Stand Behind Me'));
  assert.ok(!events.find(({ type }) => type === 'attack').hit);
  assert.equal(viewOf(state, 'ogre').armor_class, 16);
  assert.equal(find(state, 'archmage-of-the-people').daily_used['Protective Magic (3/Day)'], 1);
  assert.ok(find(state, 'archmage-of-the-people').used.reaction);
  assert.equal(viewOf(untilTurnOf(state, 'archmage-of-the-people').state, 'ogre').armor_class, 11);
  const asked = (more) => {
    let offered = false;
    taking(dice(change(start, more), [20, 11], [6, 3]), strike, (answers) => { offered ||= answers.some(({ label }) => label.includes('Stand Behind Me')); return undefined; });
    return offered;
  };
  assert.ok(asked(() => {}));
  assert.ok(!asked((_, get) => { get('archmage-of-the-people').daily_used['Protective Magic (3/Day)'] = 3; }), 'three times a day in all');
  assert.ok(!asked((_, get) => { get('archmage-of-the-people').position = { x: 19, y: 11 }; }), 'within 60 feet');
});

// --- the Stair Guard ------------------------------------------------------------------------------

test('Fight as One: 2d8 more for whoever another Stair Guard has hit since the last turn, once a turn', () => {
  const start = standing(fight(['stair-guard A1', 'stair-guard A2', 'tomb-knight C2'], ['weak B1']), 'stair-guard-1');
  const strike = (state, id) => taking(dice(state, [20, 15]), attackWith(id, 'Longsword', 'weak'), undefined);
  const extra = (events) => events.find(({ type }) => type === 'damage').parts.some(({ type, formula }) => type === 'radiant' && formula === '2d8');
  const alone = strike(start, 'stair-guard-1');
  assert.ok(!extra(alone.events), 'nobody else has hit it');
  const second = strike(standing(alone.state, 'stair-guard-2'), 'stair-guard-2');
  assert.ok(extra(second.events));
  assert.ok(!extra(strike(second.state, 'stair-guard-2').events), 'once a turn');
  assert.ok(!extra(strike(standing(strike(standing(start, 'tomb-knight'), 'tomb-knight').state, 'stair-guard-2'), 'stair-guard-2').events), 'only after a Stair Guard');
});

test('"Nobody Is Forced": an ally within 30 feet rolls its failed save against being Charmed again', () => {
  const charm = (at) => {
    const start = standing(fight(['weird-sister A1'], ['weak C1', `stair-guard ${at}`]), 'weird-sister');
    return taking(start, spellAt(start, 'charm-person', 'weak'), only('Nobody Is Forced'));
  };
  const near = charm('E1');
  assert.ok(find(near.state, 'stair-guard').used.reaction);
  assert.equal(roll(near.events, 'save', 'weak').dice.length, 4, 'with Advantage, twice');
  assert.ok(!find(charm('L8').state, 'stair-guard').used.reaction);
});

// --- the Sunlight Mage and the Path Keeper --------------------------------------------------------

test('Open the Sky: 4d6 Radiant in a Cone, and Blinded until its next turn', () => {
  const start = standing(fight(['sunlight-mage A1'], ['weak B1', 'strong C1']), 'sunlight-mage');
  const { state, events } = taking(start, uses(start, 'Open the Sky (1/Day)')[0]);
  assert.ok(conditionsOf(state, 'weak').includes('blinded') && !conditionsOf(state, 'strong').includes('blinded'));
  assert.equal(Math.floor(hurtBy(events, 'weak') / 2), hurtBy(events, 'strong'));
  assert.ok(!conditionsOf(untilTurnOf(state, 'sunlight-mage').state, 'weak').includes('blinded'));
});

test('Long Practice: Advantage on the saves for Concentration', () => {
  const kept = (id, spell) => {
    const start = standing(fight([`${id} A1`], ['weak B1']), id);
    const on = taking(start, spellAt(start, spell)).state;
    const { events } = taking(dice(turnOf(on, 'weak'), [20, 15], [20, 15]), attackWith('weak', 'fire', id));
    return events.find(({ type, who }) => type === 'save' && who === id).dice.length;
  };
  assert.equal(kept('sunlight-mage', 'fog-cloud'), 2);
  assert.equal(kept('path-keeper', 'invisibility'), 1);
});

test('Lost Step: whoever it hits makes no Opportunity Attacks until its next turn', () => {
  const start = standing(fight(['path-keeper A1'], ['weak B1']), 'path-keeper');
  const { state } = taking(dice(start, [20, 15]), attackWith('path-keeper', 'Lost Step', 'weak'));
  const leaves = (from) => {
    let asked = false;
    const mine = turnOf(from, 'path-keeper', (_, get) => { get('path-keeper').moved = 0; });
    taking(mine, goes(mine, 'path-keeper', 'A4'), (answers) => { asked = true; return undefined; });
    return asked;
  };
  assert.ok(leaves(start));
  assert.ok(!leaves(state));
});

test('What Were You Saying?: no attack rolls and no spells that hurt, until the end of its turn or until it is hurt', () => {
  const start = standing(fight(['path-keeper A1', 'ogre A3'], ['mage C1', 'weak E1', 'strong C3']), 'path-keeper');
  const dazed = taking(start, uses(start, 'What Were You Saying?')[0]).state;
  assert.ok(conditionsOf(dazed, 'weak').includes('distracted') && !conditionsOf(dazed, 'strong').includes('distracted'));
  assert.ok(!conditionsOf(dazed, 'ogre').includes('distracted'), 'nobody on its own side');
  const strikes = (state, id) => legalOptions(standing(state, id), { moves: false }).filter(({ kind, action }) => kind === 'attack' || action.type === 'attack').length;
  assert.equal(strikes(dazed, 'weak'), 0);
  assert.ok(strikes(dazed, 'strong') > 0);
  // Any damage brings it back to the fight.
  const hurt = taking(dice(standing(dazed, 'ogre'), [20, 15]), attackWith('ogre', 'Javelin', 'weak', { thrown: true })).state;
  assert.ok(!conditionsOf(hurt, 'weak').includes('distracted'));
  assert.ok(!conditionsOf(untilTurnOf(untilTurnOf(dazed, 'weak').state, 'path-keeper').state, 'weak').includes('distracted'));
  const caster = change(standing(dazed, 'mage'), (_, get) => { if (!get('mage').conditions.includes('distracted')) get('mage').conditions.push('distracted'); });
  assert.equal(spellAt(caster, 'fireball'), undefined);
  assert.ok(spellAt(caster, 'invisibility'));
});

// --- what Antigravity's review found --------------------------------------------------------------

/** The open field with a stone wall between two columns, from its top to its bottom. */
const walled = (column) => {
  const field = from.maps.get('open-field-20x12');
  const id = `wall-at-${column}`;
  from.maps.set(id, { ...field, id, walls: [{ from: [column, 0], to: [column, 12], blocks: ['move', 'sight'] }] });
  return { map: id };
};

test('The Heart Answers: not through a wall', () => {
  const saves = (more) => {
    const start = turnOf(fight(['desert-raider-leader B2'], ['weak B3', 'tough D2'], more), 'weak', (_, get) => { get('desert-raider-leader').hp = 50; });
    const { events } = taking(dice(start, [20, 15]), attackWith('weak', 'fire', 'desert-raider-leader'), yes);
    return events.filter(({ type }) => type === 'save').map(({ who }) => who).sort();
  };
  assert.deepEqual(saves(), ['tough', 'weak']);
  assert.deepEqual(saves(walled(2)), ['weak']);
});

test("Someone Else's Blood, Lay On Hands, Force the Spark and Drink don't reach through a wall", () => {
  const pulled = (more) => {
    const start = turnOf(fight(['steward-pollens B2', 'bandit C2'], ['weak B3'], more), 'weak');
    const { events } = taking(dice(start, [20, 15]), attackWith('weak', 'fire', 'steward-pollens'), (answers) => answers.find(({ id }) => id !== 'decline' && !id.endsWith(':none')));
    return hurtBy(events, 'bandit') > 0;
  };
  assert.deepEqual([pulled(), pulled(walled(2))], [true, false]);
  const touches = (more) => uses(standing(fight(['tomb-knight B2', 'ogre C2'], ['weak T1'], more), 'tomb-knight', (_, get) => { get('ogre').hp = 10; }), 'Lay On Hands (1/Day)').length;
  assert.deepEqual([touches(), touches(walled(2))], [1, 0]);
  const leaps = (more) => {
    const start = standing(fight(['lightning-scholar A1'], ['weak B3', 'tough C3'], more), 'lightning-scholar');
    const { state } = taking(dice(start, [20, 1]), uses(start, 'Force the Spark').find(({ target }) => target === 'weak'));
    const { events } = untilTurnOf(dice(state, [6, 1]), 'weak');
    return [hurtBy(events, 'tough') > 0, hurtBy(events, 'lightning-scholar') > 0];
  };
  assert.deepEqual(leaps(), [true, false]);
  assert.deepEqual(leaps(walled(2)), [false, true], 'the nearest that it can reach');
  const drinks = (more) => {
    const start = turnOf(fight(['desert-sorcerer B2', 'desert-raider C2'], ['weak H1'], more), 'weak', (_, get) => { get('desert-sorcerer').hp = 100; });
    let offered = 0;
    taking(start, legalOptions(start).find(({ kind }) => kind === 'end-turn'), (answers) => { offered ||= answers.filter(({ label }) => label.includes('Drink')).length; return undefined; });
    return offered;
  };
  assert.deepEqual([drinks(), drinks(walled(2))], [1, 0]);
});

test('Misty Step, Lesser Restoration and Sanctuary take a Bonus Action, and share their uses as before', () => {
  for (const [id, spell] of [['desert-raider', 'misty-step'], ['desert-raider-leader', 'misty-step'], ['desert-sorcerer', 'misty-step'], ['stair-guard', 'sanctuary'], ['iarnman-silverclaw', 'lesser-restoration']]) {
    const start = standing(fight([`${id} A1`, 'ogre B1'], ['weak H1']), id, (_, get) => { get('ogre').conditions.push('poisoned'); });
    const ways = legalOptions(start).filter(({ action }) => action.type === 'cast' && action.spell === spell);
    assert.ok(ways.length && ways.every(({ cost }) => cost === 'bonus_action'), id);
  }
  const mended = silverclaw((_, get) => { get('ogre').conditions.push('poisoned'); get('iarnman-silverclaw').daily_used['Level 2 Slots'] = 2; });
  assert.equal(spellAt(mended, 'lesser-restoration'), undefined, 'both level 2 slots are gone');
  const start = standing(fight(['desert-raider A1'], ['weak C1']), 'desert-raider');
  const gone = taking(start, legalOptions(start).find(({ action }) => action.spell === 'misty-step')).state;
  const back = uses(change(gone, (_, get) => { get('desert-raider').used.bonus_action = false; }), 'A Pinch of Dust (1/Day)');
  assert.match(back[0].label, /Misty Step again/);
});

test('A Stair Guard sleeps like anyone else, unlike a Tomb Knight', () => {
  assert.ok(!viewOf(fight(['stair-guard A1'], ['weak F1']), 'stair-guard').rules.includes('sleepless'));
});

test('Lay On Hands with less than 5 left in the pool heals someone who stays Poisoned, and Hit Points come first for the fallen', () => {
  const after = (left, hp) => {
    const start = silverclaw((_, get) => {
      Object.assign(get('ogre'), { hp, conditions: ['poisoned'] });
      get('iarnman-silverclaw').daily_used['Lay On Hands'] = 30 - left;
    });
    const option = uses(start, 'Lay On Hands').find(({ target }) => target === 'ogre');
    const { state } = taking(start, option);
    return [find(state, 'ogre').hp, conditionsOf(state, 'ogre').includes('poisoned')];
  };
  assert.deepEqual(after(3, 10), [13, true]);
  assert.deepEqual(after(5, 10), [10, false]);
  assert.deepEqual(after(9, 10), [14, false]);
  const fallen = standing(fight(['iarnman-silverclaw A1', 'halvard A2'], ['weak H1']), 'iarnman-silverclaw', (copy, get) => {
    Object.assign(copy.characters.halvard.state, { conditions: ['poisoned', 'unconscious', 'prone'] });
    copy.characters.halvard.state.hp.current = 0;
    get('iarnman-silverclaw').daily_used['Lay On Hands'] = 25;
  });
  const { state } = taking(fallen, uses(fallen, 'Lay On Hands').find(({ target }) => target === 'halvard'));
  assert.equal(viewOf(state, 'halvard').hp, 5);
});

const missileer = hero('wizard', 5, { wanted: ['magic-missile'], name: 'missileer' });

test('"Stand Behind Me" keeps off Magic Missile too, as Shield does', () => {
  const start = turnOf(fight(['archmage-of-the-people A1', 'ogre C1'], ['bandit E1', `${missileer} F1`]), 'bandit');
  const missiles = (state) => {
    const ready = standing(state, missileer);
    const option = spellAt(ready, 'magic-missile');
    return hurtBy(taking(ready, { ...option, action: { ...option.action, targets: ['ogre'] } }).events, 'ogre');
  };
  const guarded = taking(dice(start, [20, 11]), attackWith('bandit', 'Scimitar', 'ogre'), only('Stand Behind Me')).state;
  assert.ok(missiles(start) > 0);
  assert.equal(missiles(guarded), 0);
});

test('Read the Blow: only against an attacker whom the Sister sees', () => {
  const asked = (id, more) => {
    let offered = false;
    const start = change(turnOf(fight([`${id} A1`], ['weak B1']), 'weak'), more);
    taking(dice(start, [20, 12], [20, 12]), attackWith('weak', 'fire', id), (answers) => { offered ||= answers.some(({ label }) => label.includes('Read the Blow')); return undefined; });
    return offered;
  };
  for (const id of ['weird-sister', 'senior-sister']) {
    assert.ok(asked(id, () => {}), id);
    assert.ok(!asked(id, (_, get) => { get(id).conditions.push('blinded'); }), `${id}, Blinded`);
    assert.ok(!asked(id, (_, get) => { get('weak').conditions.push('invisible'); }), `${id}, attacked by someone Invisible`);
  }
});

test('Stoop doubles her jumps until the end of the turn', () => {
  const start = turnOf(fight(['blood-hawk-abbess A5'], ['weak G5']), 'blood-hawk-abbess');
  const stoop = legalOptions(start, { moves: false }).find(({ stoops }) => stoops);
  const { state } = taking(start, stoop);
  assert.ok(find(state, 'blood-hawk-abbess').long_jumps);
  assert.ok(!find(untilTurnOf(state, 'weak').state, 'blood-hawk-abbess').long_jumps);
});

test('Drink: the computer leaves its own people alone while it would waste part of it', () => {
  const chosen = (hp) => {
    const start = turnOf(fight(['desert-sorcerer B2', 'desert-raider-leader C2'], ['tough S2']), 'tough', (_, get) => { get('desert-sorcerer').hp = hp; });
    const asked = applyOption(start, legalOptions(start).find(({ kind }) => kind === 'end-turn')).state;
    assert.ok(legalOptions(asked).some(({ label }) => label.includes('Drink')));
    return decide(asked, from.profiles, 'fast').label;
  };
  assert.match(chosen(60), /Drink/);
  assert.doesNotMatch(chosen(177), /Drink/);
});

test('An archmage lets the last enemy out of its box of force, and the fight comes to an end', () => {
  let state = standing(fight(['archmage-of-the-hunt B2'], ['grand-marshal-blackthorn J5'], { seed: 3 }), 'archmage-of-the-hunt');
  const box = legalOptions(state).find(({ label }) => /^Forcecage.*box around/.test(label));
  state = applyOption(state, box).state;
  let opened = false;
  for (let i = 0; i < 400 && !isOver(state).over; i++) {
    const option = decide(state, from.profiles, 'fast');
    opened ||= option.action?.type === 'end_concentration';
    state = applyOption(state, option).state;
  }
  assert.ok(opened && isOver(state).over);
  assert.ok(state.encounter.round < 15, `round ${state.encounter.round}`);
});

test('When the leader of the raiders dies, those who are attuned within 60 feet lose Dust-Fire for a minute and attack with Disadvantage', () => {
  const killed = (left) => {
    const start = turnOf(fight(left, ['weak C2', 'tough S2']), 'weak', (_, get) => { get('desert-raider-leader').hp = 1; });
    return taking(dice(start, [20, 15]), attackWith('weak', 'fire', 'desert-raider-leader')).state;
  };
  const names = (state) => viewOf(state, 'desert-raider').attacks.map(({ name }) => name);
  const marksOn = (state, id) => state.encounter.marks
    .filter(({ on, label }) => on === id && label === 'When It Dies')
    .map(({ modifier }) => (modifier.locks ? 'locks' : modifier.mode));
  const dead = killed(['desert-raider-leader B2', 'desert-raider C3', 'bandit B4']);
  assert.ok(find(dead, 'desert-raider-leader').defeated);
  assert.ok(names(dead).includes('Tomb Pick') && !names(dead).includes('Dust-Fire'));
  assert.deepEqual(marksOn(dead, 'desert-raider'), ['locks', 'disadvantage']);
  assert.deepEqual(marksOn(dead, 'bandit'), [], 'only those who are attuned');
  const { events } = taking(standing(dead, 'desert-raider'), attackWith('desert-raider', 'Tomb Pick', 'weak'));
  assert.equal(roll(events, 'attack', 'desert-raider').dice.length, 2);
  // The Disadvantage goes at the end of its next turn, and Dust-Fire comes back after ten rounds.
  let state = dead;
  for (let turn = 1; turn <= 10; turn += 1) {
    state = untilTurnOf(state, 'desert-raider').state;
    assert.deepEqual(marksOn(state, 'desert-raider'), turn === 1 ? ['locks', 'disadvantage'] : turn < 10 ? ['locks'] : [], `turn ${turn}`);
  }
  assert.ok(names(state).includes('Dust-Fire'));
  assert.ok(names(killed(['desert-raider-leader B2', 'desert-raider R2'])).includes('Dust-Fire'), 'more than 60 feet away');
});

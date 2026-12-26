// The creatures of Arbanis from the sheets Allen approved on 25 December 2026 (D178; Build Plan, P38):
// each fights a test fight to its end, and each ability that no SRD monster has does what the sheet says.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { decide } from '../../src/ai/decide.js';
import { applyOption, isOver, legalOptions, viewOf } from '../../src/rules/fight.js';
import { speedsOf } from '../../src/rules/movement.js';
import { unfinishedIn } from '../../src/run/unfinished.js';
import {
  attackWith, change, conditionsOf, dice, feetApart, fight, find, from, hitting, hold, hurtBy, roll, standing, taking, turnOf, untilTurnOf, uses, yes,
} from './dummies.js';

const ids = readdirSync(new URL('../../content/arbanis/monsters/', import.meta.url)).map((file) => file.replace('.json', ''));
const attackOf = (events, who) => events.find((e) => e.type === 'attack' && e.who === who);
/** Says yes when it is asked about this ability, and no to everything else. */
const only = (name) => (answers) => (answers[0].label.includes(name) ? answers[0] : undefined);

for (const id of ids) {
  test(`${id}: everything in its stat block works, and it finishes a fight`, () => {
    const { missing } = unfinishedIn({ sides: [{ members: [{ use: id }] }] }, from);
    assert.deepEqual(missing, []);
    let state = fight([`${id} C4`, `${id} C7`], ['ogre M4', 'bandit M7'], { seed: 3 });
    for (let i = 0; i < 1500 && !isOver(state).over; i++) state = applyOption(state, decide(state, from.profiles, 'fast')).state;
    assert.ok(isOver(state).over);
  });
}

// --- Grawlk Raider --------------------------------------------------------------------------------

const band = (downs, faces) => {
  const start = change(fight(['grawlk-raider A1', 'grawlk-raider A3', 'grawlk-raider A5', 'grawlk-raider A7'], ['weak T1']), (_, get) => {
    for (const n of downs) Object.assign(get(`grawlk-raider-${n}`), { hp: 0, defeated: true });
  });
  const state = change(start, ({ encounter: e }) => { e.order = ['weak', ...e.order.filter((x) => x !== 'weak')]; e.turn = 0; });
  const next = state.encounter.order.find((id) => id !== 'weak' && !find(state, id).defeated);
  return { who: next, ...untilTurnOf(dice(state, faces), next) };
};
test('Desperate: once half the band is down, a raider saves as its turn starts or flees for good', () => {
  const calm = band([4], [20, 1]);
  assert.ok(!roll(calm.events, 'save', calm.who), 'three of four still stand');
  const holds = band([3, 4], [20, 10]);
  assert.equal(roll(holds.events, 'save', holds.who).dc, 10);
  assert.ok(!find(holds.state, holds.who).routed);
  const flees = band([3, 4], [20, 9]);
  assert.ok(find(flees.state, flees.who).routed);
  const chosen = decide(flees.state, from.profiles, 'fast');
  const after = applyOption(flees.state, chosen).state;
  assert.ok(!find(after, flees.who)?.position || feetApart(after, flees.who, 'weak') >= feetApart(flees.state, flees.who, 'weak'), 'the computer runs with it');
});

// --- Stara Kru ------------------------------------------------------------------------------------

test("Seize: the target saves with Strength or Dexterity, whichever is better for it", () => {
  const start = standing(fight(['stara-kru-trooper A1'], ['weak B1']), 'stara-kru-trooper');
  const [option] = uses(start, 'Seize');
  const one = taking(dice(start, [20, 20]), option);
  assert.equal(roll(one.events, 'save', 'weak').dc, 12);
  assert.ok(conditionsOf(one.state, 'weak').includes('grappled'));
  for (const [who, ability] of [['ogre', 'str'], ['spinwheel', 'str'], ['blood-hawk-monk', 'dex']]) {
    const state = standing(fight(['stara-kru-trooper A1'], [`${who} B1`]), 'stara-kru-trooper');
    const found = uses(state, 'Seize')[0];
    if (who === 'ogre') assert.equal(found, undefined, 'too big');
    else assert.equal(roll(taking(state, found).events, 'save', who).ability, ability, who);
  }
});

const bound = () => {
  const start = standing(fight(['stara-kru-trooper A1'], ['weak B1']), 'stara-kru-trooper', (copy) => hold(copy, 'stara-kru-trooper', 'weak', { label: 'Seize' }));
  return { start, options: uses(start, 'Manacles') };
};
test('Manacles: a check against DC 13 binds someone held, who then attacks with Disadvantage', () => {
  const free = standing(fight(['stara-kru-trooper A1'], ['weak B1']), 'stara-kru-trooper');
  assert.equal(uses(free, 'Manacles').length, 0, 'not someone who can move freely');
  const { start, options } = bound();
  assert.equal(options.length, 1);
  assert.ok(!conditionsOf(taking(dice(start, [20, 11]), options[0]).state, 'weak').includes('manacled'), '11 + 1 is not enough');
  const { state } = taking(dice(start, [20, 12]), options[0]);
  assert.ok(conditionsOf(state, 'weak').includes('manacled'));
  const blow = taking(turnOf(state, 'weak'), attackWith('weak', 'slashing', 'stara-kru-trooper'));
  assert.equal(attackOf(blow.events, 'weak').mode, 'disadvantage');
});

test('getting out of Manacles: DC 20 with Sleight of Hand, or DC 25 with Athletics when that is likelier', () => {
  const { start, options } = bound();
  const { state } = taking(dice(start, [20, 12]), options[0]);
  const mine = (at) => legalOptions(at, { moves: false }).find(({ frees, action }) => frees && !/grapple/i.test(action.type) && /manacle/i.test(JSON.stringify([frees, action, at.encounter.effects.find((x) => x.id === action.effect)?.condition])));
  const out = taking(dice(turnOf(state, 'weak'), [20, 20]), mine(turnOf(state, 'weak')));
  const check = roll(out.events, 'check', 'weak');
  assert.ok([20, 25].includes(check.dc));
  const strong = change(turnOf(state, 'weak'), (_, get) => { get('weak').monster = 'strong'; });
  const burst = taking(strong, mine(strong));
  assert.equal(roll(burst.events, 'check', 'weak').dc, 25, 'Athletics +30');
  assert.ok(!conditionsOf(burst.state, 'weak').includes('manacled'));
});

test('Under the Banner: Advantage against Charmed and Frightened only while the banner flies', () => {
  const against = (banner) => viewOf(fight(['stara-kru-trooper A1'], ['weak B1'], { changes: { 'company.banner': banner } }), 'stara-kru-trooper').save_against ?? [];
  assert.deepEqual(against('none'), []);
  assert.deepEqual(against('flying'), ['charmed', 'frightened']);
});

const squad = (trooper = 'E1') => turnOf(fight(['knuckle A1', `stara-kru-trooper ${trooper}`], ['weak B1', 'strong T12']), 'weak');
test('Take Them!: after a miss a trooper comes over with its Reaction and seizes whoever missed', () => {
  const miss = (state, answer) => taking(dice(state, [20, 1], [20, 1]), attackWith('weak', 'slashing', 'knuckle'), answer);
  const { state } = miss(squad(), only('Take Them!'));
  assert.equal(feetApart(state, 'stara-kru-trooper', 'weak'), 5);
  assert.ok(conditionsOf(state, 'weak').includes('grappled'));
  assert.ok(find(state, 'knuckle').used.reaction && find(state, 'stara-kru-trooper').used.reaction);
  const asked = [];
  miss(squad('G1'), (answers) => { asked.push(...answers.map(({ label }) => label)); });
  assert.ok(!asked.some((label) => label.includes('Take Them!')), '20 feet is more than half its Speed');
  const hit = [];
  taking(dice(squad(), [20, 15]), attackWith('weak', 'slashing', 'knuckle'), (answers) => { hit.push(...answers.map(({ label }) => label)); });
  assert.ok(!hit.some((label) => label.includes('Take Them!')), 'only after a miss');
});

// --- Spinwheel ------------------------------------------------------------------------------------

test('Easily Stopped: standing up takes the action of a spinwheel', () => {
  const state = turnOf(fight(['spinwheel A1'], ['weak T1']), 'spinwheel', (_, get) => { get('spinwheel').conditions.push('prone'); });
  const up = legalOptions(state).find(({ action }) => action.type === 'stand');
  assert.equal(up.cost, 'action');
  const after = taking(state, up).state;
  assert.ok(find(after, 'spinwheel').used.action && !conditionsOf(after, 'spinwheel').includes('prone'));
});

test('Ricochet: once its Slam has hit, a spinwheel moves on without provoking anyone', () => {
  const start = turnOf(fight(['spinwheel A1'], ['weak B1']), 'spinwheel');
  assert.ok(legalOptions(start).some(({ provokes }) => provokes?.length));
  const slammed = hitting(start, 'spinwheel', 'Slam');
  assert.ok(!legalOptions(slammed.state).some(({ provokes }) => provokes?.length));
  const missed = taking(dice(start, [20, 1]), attackWith('spinwheel', 'Slam', 'weak'));
  assert.ok(legalOptions(missed.state).some(({ provokes }) => provokes?.length), 'a miss changes nothing');
});

// --- Blood Hawk Monk ------------------------------------------------------------------------------

test('Answer in Kind: Advantage against whoever has hurt it or an ally since its last turn started', () => {
  const start = turnOf(fight(['blood-hawk-monk B1', 'tough B3'], ['weak C1', 'strong C2']), 'strong');
  const hurt = taking(dice(start, [20, 15]), attackWith('strong', 'slashing', 'tough')).state;
  const at = (target) => attackOf(taking(turnOf(hurt, 'blood-hawk-monk'), attackWith('blood-hawk-monk', 'Talon Strike', target)).events, 'blood-hawk-monk').mode ?? 'normal';
  assert.equal(at('strong'), 'advantage');
  assert.equal(at('weak'), 'normal');
});

test('Hold the Nest: Advantage on saves against three conditions with an ally within 5 feet', () => {
  const against = (ally) => viewOf(fight(['blood-hawk-monk B1', `tough ${ally}`], ['weak T1']), 'blood-hawk-monk').save_against ?? [];
  assert.deepEqual(against('B2'), ['frightened', 'grappled', 'prone']);
  assert.deepEqual(against('B3'), []);
});

test('Into the Wind: it moves to an ally within 20 feet that is hit, and takes the hit', () => {
  const blow = (at, answer) => taking(dice(turnOf(fight([`blood-hawk-monk ${at}`, 'tough B1'], ['weak C1']), 'weak'), [20, 15]), attackWith('weak', 'slashing', 'tough'), answer);
  const { state, events } = blow('B5', only('Into the Wind'));
  assert.equal(hurtBy(events, 'blood-hawk-monk'), 10);
  assert.equal(hurtBy(events, 'tough'), 0);
  assert.equal(feetApart(state, 'blood-hawk-monk', 'tough'), 5);
  assert.ok(find(state, 'blood-hawk-monk').used.reaction);
  assert.equal(hurtBy(blow('B5').events, 'tough'), 10, 'when it does not');
  assert.equal(hurtBy(blow('B6', only('Into the Wind')).events, 'tough'), 10, '25 feet is too far');
});

// --- Inquisitors ----------------------------------------------------------------------------------

test('Binding Bolt: 10 feet less Speed until its next turn', () => {
  for (const id of ['junior-inquisitor', 'experienced-inquisitor']) {
    const start = turnOf(fight([`${id} A1`], ['weak H1']), id);
    const speed = (state) => speedsOf(state, find(state, 'weak')).walk;
    const { state } = hitting(start, id, 'Binding Bolt');
    assert.equal(speed(start) - speed(state), 10, id);
    assert.equal(speed(untilTurnOf(untilTurnOf(state, 'weak').state, id).state), speed(start), 'over on its next turn');
  }
});

test('Binding Bolt knocks a character out: it is Stable at 0 Hit Points', () => {
  const start = turnOf(fight(['junior-inquisitor A1'], ['halvard H1']), 'junior-inquisitor', (copy) => { copy.characters.halvard.state.hp.current = 3; });
  const { state } = taking(dice(start, [20, 19], [6, 6], [6, 6], [6, 6]), attackWith('junior-inquisitor', 'Binding Bolt', 'halvard'));
  const sheet = state.characters.halvard.state;
  assert.equal(sheet.hp.current, 0);
  assert.ok(viewOf(state, 'halvard').conditions.includes('unconscious'));
  assert.ok(JSON.stringify(sheet).includes('"stable":true'), 'no Death Saving Throws');
});

// --- Ravenguard -----------------------------------------------------------------------------------

test('Battle Surge: two more Longsword attacks this turn, once a day', () => {
  const start = standing(fight(['ravenguard-knight A1'], ['weak B1']), 'ravenguard-knight');
  const [surge] = uses(start, 'Battle Surge (1/Day)');
  let { state } = taking(start, surge);
  let blows = 0;
  for (let option; (option = legalOptions(state).find(({ kind, action }) => kind === 'attack' && action.attack === 'Longsword')); blows++) state = taking(state, option).state;
  assert.equal(blows, 4);
  assert.equal(uses(standing(state, 'ravenguard-knight', (_, get) => { get('ravenguard-knight').used.bonus_action = false; }), 'Battle Surge (1/Day)').length, 0);
});

test('Absorb Elements: half the damage, and more of it on its first melee hit of its next turn', () => {
  const start = turnOf(fight(['ravenguard-knight A1'], ['weak B1']), 'weak');
  const burn = (type, answer) => taking(dice(start, [20, 19]), attackWith('weak', type, 'ravenguard-knight'), answer);
  const { state, events } = burn('fire', only('Absorb Elements'));
  assert.equal(hurtBy(events, 'ravenguard-knight'), 5);
  assert.equal(hurtBy(burn('fire').events, 'ravenguard-knight'), 10);
  assert.equal(hurtBy(burn('slashing', only('Absorb Elements')).events, 'ravenguard-knight'), 10, 'not a blade');
  const types = (done) => roll(done.events, 'damage', 'ravenguard-knight').parts.map(({ type }) => type);
  const first = hitting(untilTurnOf(state, 'ravenguard-knight').state, 'ravenguard-knight', 'Longsword');
  assert.ok(types(first).includes('fire'));
  assert.ok(!types(hitting(first.state, 'ravenguard-knight', 'Longsword')).includes('fire'), 'only the first');
});

test('Rally the Corps: an ally within 30 feet rolls a miss again', () => {
  const name = from.catalog.monsters.tough.actions.find(({ attack }) => attack).name;
  const swing = (at, answer) => taking(dice(turnOf(fight([`ravenguard-captain ${at}`, 'tough B1'], ['strong C1']), 'tough'), [20, 1], [20, 19]), attackWith('tough', name, 'strong'), answer);
  const again = attackOf(swing('B7', yes).events, 'tough');
  assert.equal(again.reroll.cause, 'Rally the Corps');
  assert.ok(again.hit);
  assert.ok(!attackOf(swing('B7').events, 'tough').hit);
  assert.ok(!attackOf(swing('B8', yes).events, 'tough').hit, '35 feet is too far');
});

// --- what the review of 26 December 2026 found ------------------------------------------------------

const noStrayDice = (events) => assert.ok(!events.some(({ type }) => type === 'unexplained-dice'));

test('a creature that a Banishment has taken away is in no danger, for whoever helps it', () => {
  for (const seed of [2, 3]) {
    let state = fight(['experienced-inquisitor B6', 'bandit D6'], ['fighter K4', 'cleric K6', 'mage K8'], { seed });
    for (let i = 0; i < 1500 && !isOver(state).over; i++) state = applyOption(state, decide(state, from.profiles, 'fast')).state;
    assert.ok(isOver(state).over);
  }
});

test('Rally the Corps and a Hagstone on one attack: both dice are told', () => {
  const start = turnOf(fight(['ravenguard-captain B2', 'bandit B1'], ['ailsa-kit C1']), 'bandit');
  const { events } = taking(dice(start, [20, 2], [20, 19], [20, 3]), attackWith('bandit', 'Scimitar', 'ailsa-kit'), yes);
  noStrayDice(events);
  assert.deepEqual(attackOf(events, 'bandit').dice, [2, 19, 3]);
});

test('Rally the Corps comes after a Shield that turns the hit into a miss as well', () => {
  const start = turnOf(fight(['ravenguard-captain B2', 'bandit B1'], ['junior-inquisitor C1']), 'bandit');
  // 13 + 3 hits AC 15, and Shield makes it 20.
  const { events } = taking(dice(start, [20, 13], [20, 19]), attackWith('bandit', 'Scimitar', 'junior-inquisitor'), yes);
  const blow = attackOf(events, 'bandit');
  assert.equal(blow.reroll?.cause, 'Rally the Corps');
  assert.ok(blow.hit);
  noStrayDice(events);
});

test('the Inquisitors have Mage Armor on, as the casters of the SRD do', () => {
  for (const id of ['junior-inquisitor', 'experienced-inquisitor']) assert.equal(viewOf(fight([`${id} A1`], ['weak F1']), id).armor_class, 15);
});

test('Absorb Elements on its own turn: the melee hit is that of its next turn, and 1 damage is enough', () => {
  const start = turnOf(fight(['ravenguard-knight A1'], ['weak B1', 'tough D4']), 'ravenguard-knight');
  // It walks away from one and to the other, and the Opportunity Attack burns it.
  const away = legalOptions(start).find(({ kind, to }) => kind === 'move' && to === 'C3');
  const { state } = taking(dice(start, [20, 19]), away, (answers) => answers.find(({ action, label }) => action?.attack === 'fire' || /^Opportunity Attack: fire|Absorb Elements/.test(label)));
  assert.ok(find(state, 'ravenguard-knight').used.reaction, 'it took its Reaction');
  const types = (at) => roll(hitting(at, 'ravenguard-knight', 'Longsword', 'tough').events, 'damage', 'ravenguard-knight').parts.map(({ type }) => type);
  assert.ok(!types(state).includes('fire'), 'not this turn');
  assert.ok(types(untilTurnOf(state, 'ravenguard-knight').state).includes('fire'));
  // An Ice Mephit's Claw with 1 Cold damage.
  const chill = turnOf(fight(['ravenguard-knight A1'], ['ice-mephit B1']), 'ice-mephit');
  const asked = [];
  taking(dice(chill, [20, 19], [4, 2], [4, 1]), attackWith('ice-mephit', 'Claw', 'ravenguard-knight'), (answers) => { asked.push(...answers.map(({ label }) => label)); });
  assert.ok(asked.some((label) => label.includes('Absorb Elements')));
});

test('Battle Surge after the first Longsword attack still gives two more', () => {
  const start = standing(fight(['ravenguard-knight A1'], ['weak B1']), 'ravenguard-knight');
  const next = (state) => legalOptions(state).find(({ kind, action }) => kind === 'attack' && action.attack === 'Longsword');
  let { state } = taking(start, next(start));
  ({ state } = taking(state, uses(state, 'Battle Surge (1/Day)')[0]));
  let blows = 1;
  for (let option; (option = next(state)); blows++) state = taking(state, option).state;
  assert.equal(blows, 4);
});

test('Hold the Nest counts against a Grapple and a Shove, but not against a push', () => {
  const start = turnOf(fight(['blood-hawk-monk B1', 'tough B2'], ['halvard C1']), 'halvard');
  const save = (option) => taking(dice(start, [20, 5], [20, 18]), { id: 'test', who: 'halvard', kind: 'attack', target: 'blood-hawk-monk', action: { type: 'unarmed', id: 'halvard', target: 'blood-hawk-monk', ...option } }).events.find(({ type }) => type === 'save');
  assert.equal(save({ option: 'grapple' }).dice.length, 2);
  assert.equal(save({ option: 'shove', shove: 'prone' }).dice.length, 2);
  assert.equal(save({ option: 'shove', shove: 'push' }).dice.length, 1);
});

test('Take Them! is not called at someone too big to seize', () => {
  const start = turnOf(fight(['knuckle A1', 'stara-kru-trooper E1'], ['ogre B1', 'strong T12']), 'ogre');
  const asked = [];
  taking(dice(start, [20, 1]), attackWith('ogre', 'Greatclub', 'knuckle'), (answers) => { asked.push(...answers.map(({ label }) => label)); });
  assert.ok(!asked.some((label) => label.includes('Take Them!')));
});

test('Under the Banner does nothing for a trooper who is Blinded', () => {
  const start = fight(['stara-kru-trooper A1'], ['weak F1'], { changes: { 'company.banner': 'flying' } });
  assert.ok(viewOf(start, 'stara-kru-trooper').save_against.includes('charmed'));
  const blind = change(start, (_, get) => { get('stara-kru-trooper').conditions.push('blinded'); });
  assert.ok(!(viewOf(blind, 'stara-kru-trooper').save_against ?? []).includes('charmed'));
});

test('the Stara Kru wear armor, so Bracers of Defense add nothing', () => {
  for (const [id, ac] of [['stara-kru-trooper', 13], ['knuckle', 14]]) {
    const state = fight([], [], { sides: [{ name: 'left', members: [{ use: id, at: 'A1', carry: { 'bracers-of-defense': 1 } }] }, { name: 'right', members: [{ use: 'weak', at: 'F1' }] }] });
    assert.equal(viewOf(state, id).armor_class, ac);
  }
});

test("Into the Wind is asked only once the target's own Shield hasn't helped", () => {
  const start = turnOf(fight(['blood-hawk-monk E6', 'mage E3'], ['ogre C3']), 'ogre');
  const asked = (face) => {
    const labels = [];
    taking(dice(start, [20, face]), attackWith('ogre', 'Greatclub', 'mage'), (answers) => {
      labels.push(answers[0].label);
      return answers[0].label.includes('Shield') ? answers[0] : undefined;
    });
    return labels;
  };
  const saved = asked(10); // 16 against AC 15, and then 20
  assert.ok(saved.some((x) => x.includes('Shield')) && !saved.some((x) => x.includes('Into the Wind')), saved.join(' | '));
  const hit = asked(19); // 25 hits all the same
  assert.ok(hit.some((x) => x.includes('Into the Wind')), hit.join(' | '));
});

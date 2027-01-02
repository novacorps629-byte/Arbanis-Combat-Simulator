// The creatures of Arbanis from the sheets Allen approved on 25 December 2026 (D178; Build Plan, P38):
// each fights a test fight to its end, and each ability that no SRD monster has does what the sheet says.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { decide } from '../../src/ai/decide.js';
import { applyOption, isOver, legalOptions, viewOf } from '../../src/rules/fight.js';
import { speedsOf } from '../../src/rules/movement.js';
import { canSee, isHiddenFrom } from '../../src/rules/senses.js';
import * as engine from '../../engine/dist/index.js';
import { readableLog, readableRest } from '../../src/log/readable.js';
import { afterFight, shortRest } from '../../src/rules/rest.js';
import { unfinishedIn } from '../../src/run/unfinished.js';
import {
  attackWith, away, change, conditionsOf, dice, feetApart, fight, find, from, hitting, hold, hurtBy, roll, standing, taking, turnOf, untilTurnOf, uses, yes,
} from './dummies.js';

const ids = readdirSync(new URL('../../content/arbanis/monsters/', import.meta.url)).map((file) => file.replace('.json', ''));
const attackOf = (events, who) => events.find((e) => e.type === 'attack' && e.who === who);
/** Says yes when it is asked about this ability, and no to everything else. */
const only = (name) => (answers) => (answers[0].label.includes(name) ? answers[0] : undefined);

for (const id of ids) {
  test(`${id}: everything in its stat block works, and it finishes a fight`, () => {
    const { missing } = unfinishedIn({ sides: [{ members: [{ use: id }] }] }, from);
    assert.deepEqual(missing, []);
    let state = fight([`${id} C4`, `${id} C8`], ['ogre M4', 'bandit M7'], { seed: 3 });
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

test('Shield: once a day, and nothing else in the way of a hit', () => {
  const start = turnOf(fight(['ravenguard-knight A1'], ['weak B1']), 'weak');
  // 15 on the die is a hit on AC 20 that Shield turns into a miss, or there is nothing to ask.
  const asked = [];
  const strike = (state, type = 'slashing') => taking(dice(state, [20, 15]), attackWith('weak', type, 'ravenguard-knight'), (answers) => {
    asked.push(...answers.map(({ label }) => label));
    return answers.find(({ label }) => /Shield/.test(label));
  }).state;
  let state = start;
  const spent = [];
  for (let i = 0; i < 2; i++) {
    state = strike(turnOf(state, 'weak', (_, get) => { get('ravenguard-knight').used.reaction = false; get('weak').used.action = false; }));
    spent.push(find(state, 'ravenguard-knight').used.reaction);
  }
  assert.deepEqual(spent, [true, false]);
  strike(start, 'fire');
  assert.ok(!asked.some((label) => /Absorb/.test(label)));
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

// --- batch 2 --------------------------------------------------------------------------------------

test('Doused: Cold damage keeps an Ember Drake from using Brand until the end of its next turn', () => {
  const start = turnOf(fight(['ember-drake A1'], ['weak C1']), 'weak');
  const chilled = taking(dice(start, [20, 15]), attackWith('weak', 'cold', 'ember-drake')).state;
  assert.ok(uses(turnOf(start, 'ember-drake'), 'Brand').length);
  const next = untilTurnOf(chilled, 'ember-drake').state;
  assert.equal(uses(next, 'Brand').length, 0);
  assert.ok(uses(untilTurnOf(untilTurnOf(next, 'weak').state, 'ember-drake').state, 'Brand').length, 'over at the end of that turn');
  assert.ok(uses(untilTurnOf(taking(dice(start, [20, 15]), attackWith('weak', 'acid', 'ember-drake')).state, 'ember-drake').state, 'Brand').length, 'acid does nothing');
});

/** A dark or bright field that is deep water from column G on. */
const lake = (light = 'bright') => {
  const field = from.maps.get('open-field-20x12');
  const water = field.size && Array.from({ length: 14 * 12 }, (_, i) => `${String.fromCharCode(71 + (i % 14))}${Math.floor(i / 14) + 1}`);
  from.maps.set(`lake-${light}`, { ...field, id: `lake-${light}`, light, squares: { ...field.squares, water } });
  return { map: `lake-${light}` };
};
test('Doused: deep water keeps an Ember Drake from using Brand too, until the end of its next turn', () => {
  const dry = turnOf(fight(['ember-drake A1'], ['weak F1'], lake()), 'ember-drake');
  assert.ok(uses(dry, 'Brand').length);
  const wet = untilTurnOf(turnOf(fight(['ember-drake J1'], ['weak F1'], lake()), 'weak'), 'ember-drake').state;
  assert.equal(uses(wet, 'Brand').length, 0);
  const out = change(wet, (_, get) => { get('ember-drake').position = { x: 0, y: 0 }; });
  const next = untilTurnOf(untilTurnOf(out, 'weak').state, 'ember-drake').state;
  assert.equal(uses(next, 'Brand').length, 0, 'still on the turn after the soaking');
  assert.ok(uses(untilTurnOf(untilTurnOf(next, 'weak').state, 'ember-drake').state, 'Brand').length);
});

test("Never Quite There: attacks on a Mirror-Jaguar have Disadvantage, but not while it is in deep water", () => {
  const why = (place, foe) => {
    const state = turnOf(fight([`mirror-jaguar ${place}`], [`weak ${foe}`], lake('dim')), 'weak');
    return attackOf(taking(state, attackWith('weak', 'acid', 'mirror-jaguar')).events, 'weak').why?.join() ?? '';
  };
  assert.match(why('A1', 'C1'), /Never Quite There/);
  assert.doesNotMatch(why('J1', 'I1'), /Never Quite There/);
});

test('what was left out of a creature is told, and not passed over', () => {
  const told = (id) => unfinishedIn({ sides: [{ members: [{ use: id }] }] }, from).simplified.map(({ what }) => what);
  assert.deepEqual(told('loose-shadow').filter((x) => x === 'Shies from Light'), ['Shies from Light']);
  assert.deepEqual(told('fog-wight').filter((x) => /Fog|Flame/.test(x)), ['Fog Walker', 'Shies from Flame']);
  assert.ok(told('ember-drake').includes('Brand') && told('deep-chewer').includes('Hive Mind'));
});

test('Ring Bite: a chewer holds on, and bites only whoever it holds, with Advantage', () => {
  const start = turnOf(fight(['deep-chewer B2'], ['weak C2', 'strong B1']), 'deep-chewer');
  const { state } = hitting(start, 'deep-chewer', 'Ring Bite');
  assert.ok(conditionsOf(state, 'weak').includes('grappled'));
  const again = turnOf(state, 'deep-chewer', (_, get) => { Object.assign(get('deep-chewer').used, { action: false }); });
  const bites = legalOptions(again, { moves: false }).filter(({ kind, action }) => kind === 'attack' && action.attack === 'Ring Bite');
  assert.deepEqual(bites.map(({ target }) => target), ['weak']);
  assert.equal(attackOf(taking(again, bites[0]).events, 'deep-chewer').mode, 'advantage');
});

test('Swarm of Deep Grubs: it shares a space, is never frightened off and bites half as hard once Bloodied', () => {
  const start = standing(fight(['deep-grubs B2'], ['weak C2']), 'deep-grubs');
  const formula = (state) => roll(hitting(state, 'deep-grubs', 'Bites').events, 'damage').parts[0].formula;
  assert.equal(formula(start), '2d4');
  assert.equal(formula(change(start, (_, get) => { get('deep-grubs').hp = 3; })), '1d4');
  assert.ok(legalOptions(turnOf(fight(['deep-grubs A2'], ['weak C2']), 'deep-grubs')).some(({ to }) => to === 'C2'), 'it can go where somebody stands');
  for (const condition of ['charmed', 'frightened', 'grappled', 'prone']) assert.ok(viewOf(start, 'deep-grubs').condition_immunities.includes(condition), condition);
});

test('Glass Antlers: the first Bludgeoning or Thunder damage shatters them, and Ram loses its Force damage', () => {
  const start = turnOf(fight(['glass-antlered-stag A1'], ['weak C1', 'strong C2']), 'weak');
  const struck = (type) => taking(dice(start, [20, 15]), attackWith('weak', type, 'glass-antlered-stag'));
  const { state, events } = struck('thunder');
  assert.equal(roll(events, 'save', 'weak').dc, 12);
  assert.ok(hurtBy(events, 'weak') > 0);
  assert.ok(roll(events, 'save', 'strong').success);
  const again = taking(turnOf(state, 'weak', (_, get) => { get('weak').used.action = false; }), attackWith('weak', 'thunder', 'glass-antlered-stag'));
  assert.ok(!roll(again.events, 'save'), 'only once');
  assert.ok(!roll(struck('fire').events, 'save'));
  const types = (from) => roll(hitting(change(turnOf(from, 'glass-antlered-stag'), (_, get) => { get('weak').position = { x: 2, y: 0 }; }), 'glass-antlered-stag', 'Ram').events, 'damage').parts.map(({ type }) => type);
  assert.ok(types(start).includes('force'));
  assert.ok(!types(state).includes('force'));
});

test("Who?: a creature's allies can't choose it for a spell until the fiend's next turn ends", () => {
  const start = turnOf(fight(['billhook-fiend A1'], ['halvard F1', 'cleric G1']), 'billhook-fiend', (copy) => { copy.characters.halvard.state.hp.current = 20; });
  const { state } = taking(dice(start, [20, 1]), uses(start, 'Who?').find(({ target }) => target === 'halvard'));
  const heals = (at) => legalOptions(turnOf(at, 'cleric')).filter(({ kind, target }) => kind === 'spell' && target === 'halvard').length;
  assert.ok(heals(start) > 0);
  assert.equal(heals(state), 0);
});

// --- the deep ones --------------------------------------------------------------------------------

const upTheWall = (altitude) => turnOf(fight(['deep-stalker A1'], ['weak C1', 'strong C2'], { map: 'walled-hall-12x8' }), 'deep-stalker', (_, get) => { get('deep-stalker').altitude = altitude; });
test('Drop from Above: from 10 feet up a wall it lands on someone below, who saves or is hurt and Prone', () => {
  assert.equal(uses(upTheWall(5), 'Drop from Above').length, 0, 'not from 5 feet');
  const start = upTheWall(10);
  const on = (who) => uses(start, 'Drop from Above').find(({ target }) => target === who);
  const { state, events } = taking(start, on('weak'));
  assert.equal(roll(events, 'save', 'weak').dc, 15);
  assert.ok(hurtBy(events, 'weak') > 0);
  assert.ok(conditionsOf(state, 'weak').includes('prone'));
  assert.equal(find(state, 'deep-stalker').altitude, 0);
  assert.equal(find(state, 'deep-stalker').used.action, false, 'it still has its attacks');
  const saved = taking(start, on('strong'));
  assert.equal(hurtBy(saved.events, 'strong'), 0);
  assert.ok(!conditionsOf(saved.state, 'strong').includes('prone'));
});

test('Venom Bite: Poisoned on a first failure, and Paralyzed for an hour on a second', () => {
  const start = standing(fight(['deep-stalker A1'], ['weak C1']), 'deep-stalker');
  const bitten = hitting(start, 'deep-stalker', 'Venom Bite').state;
  assert.ok(conditionsOf(bitten, 'weak').includes('poisoned'));
  const { state } = untilTurnOf(untilTurnOf(bitten, 'weak').state, 'deep-stalker');
  assert.ok(conditionsOf(state, 'weak').includes('paralyzed'));
  assert.ok(!conditionsOf(state, 'weak').includes('poisoned'));
});

test('Command the Pack: a stalker or chewer attacks, or moves, with its own Reaction', () => {
  const start = standing(fight(['deep-listener A1', 'deep-stalker A3', 'bandit A6'], ['weak C3']), 'deep-listener');
  const told = uses(start, 'Command the Pack');
  assert.ok(told.length && told.every(({ action }) => action.ally === 'deep-stalker'), 'nobody but its pack');
  const { state, events } = taking(dice(start, [20, 15]), told.find(({ action }) => action.attack === 'Claw'));
  assert.equal(attackOf(events, 'deep-stalker').with, 'Claw');
  assert.ok(find(state, 'deep-stalker').used.reaction);
  assert.ok(find(state, 'deep-listener').used.bonus_action);
  assert.equal(uses(change(state, (_, get) => { get('deep-listener').used.bonus_action = false; }), 'Command the Pack').length, 0, 'it has no other Reaction');
  const far = standing(fight(['deep-listener A1', 'deep-stalker A3'], ['weak M3']), 'deep-listener', (_, get) => { get('weak').moved = 5; });
  const move = uses(far, 'Command the Pack').find(({ action }) => !action.attack);
  const moved = taking(far, move).state;
  assert.equal(feetApart(far, 'deep-stalker', 'weak') - feetApart(moved, 'deep-stalker', 'weak'), 40);
  assert.ok(find(moved, 'deep-stalker').used.reaction);
});

test('Hive Mind: the pack loses it when its last Deep Listener dies', () => {
  const start = fight(['deep-listener A1', 'deep-chewer A5'], ['weak M3']);
  const immune = (state) => viewOf(state, 'deep-chewer').condition_immunities;
  assert.ok(immune(start).includes('charmed'));
  assert.ok(!immune(change(start, (_, get) => Object.assign(get('deep-listener'), { hp: 0, defeated: true }))).includes('charmed'));
});

// --- the Snow Swimmer -----------------------------------------------------------------------------

const inSnow = (at = 'F1', more = () => {}, id = 'snow-swimmer') => turnOf(fight([`${id} A1`], [`weak ${at}`, 'strong H1']), id, more);
test('Under the Snow: it is unseen there with Three-Quarters Cover, until it attacks', () => {
  const start = inSnow('D1');
  const under = taking(dice(turnOf(start, 'weak'), [15, 15]), attackWith('weak', 'acid', 'snow-swimmer')).events;
  assert.equal(attackOf(under, 'weak').ac, 20);
  assert.equal(attackOf(under, 'weak').mode, 'disadvantage');
  const { state } = hitting(start, 'snow-swimmer', 'Slam');
  const up = taking(dice(turnOf(state, 'weak'), [15, 15]), attackWith('weak', 'acid', 'snow-swimmer')).events;
  assert.equal(attackOf(up, 'weak').ac, 15);
  assert.notEqual(attackOf(up, 'weak').mode, 'disadvantage');
  const away = legalOptions(turnOf(state, 'snow-swimmer')).find(({ action }) => action.type === 'move');
  assert.ok(find(taking(turnOf(state, 'snow-swimmer'), away).state, 'snow-swimmer').snowed, 'under it again once it moves');
});

test('Under the Snow: its Burrow Speed is for snow, and it is slow on rock', () => {
  assert.equal(speedsOf(inSnow(), find(inSnow(), 'snow-swimmer')).walk, 50);
  const rock = { ...from.maps.get('open-field-20x12'), id: 'bare-rock', floor: 'rock' };
  from.maps.set('bare-rock', rock);
  const state = turnOf(fight(['snow-swimmer A1'], ['weak F1'], { map: 'bare-rock' }), 'snow-swimmer');
  assert.equal(speedsOf(state, find(state, 'snow-swimmer')).walk, 10);
  assert.equal(uses(state, 'From Below').length, 0);
});

test("Feels Footsteps: it attacks with Disadvantage someone 10 feet away who hasn't moved or acted", () => {
  const still = inSnow('E1', (copy, get) => { copy.encounter.round = 2; Object.assign(get('weak'), { moved: 0, used: { action: false, bonus_action: false, reaction: false } }); });
  assert.equal(attackOf(hitting(still, 'snow-swimmer', 'Slam').events, 'snow-swimmer').mode, 'disadvantage');
  const walked = change(still, (_, get) => { get('weak').moved = 5; });
  assert.notEqual(attackOf(hitting(walked, 'snow-swimmer', 'Slam').events, 'snow-swimmer').mode, 'disadvantage');
});

test('From Below: it comes up among them, and each within 10 feet saves or is hurt and Prone', () => {
  const start = inSnow('J1');
  const option = uses(start, 'From Below').find(({ action, does }) => does.parts.length === 2 && action.path);
  const { state, events } = taking(start, option);
  assert.equal(roll(events, 'save', 'weak').dc, 16);
  assert.ok(hurtBy(events, 'weak') > 2 * hurtBy(events, 'strong') - 2 && hurtBy(events, 'strong') > 0, 'half on a success');
  assert.ok(conditionsOf(state, 'weak').includes('prone') && !conditionsOf(state, 'strong').includes('prone'));
  assert.ok(feetApart(state, 'snow-swimmer', 'weak') <= 10);
});

test('From Below: not through a wall or past rock, only around them', () => {
  const field = from.maps.get('open-field-20x12');
  const lands = (map) => {
    from.maps.set(map.id, map);
    const state = turnOf(fight(['snow-swimmer A5'], ['weak M6'], { map: map.id }), 'snow-swimmer');
    return uses(state, 'From Below').map(({ action }) => action.path.at(-1).x);
  };
  assert.ok(Math.max(...lands(field)) > 6);
  const wall = (to) => ({ ...field, id: `walled-${to}`, walls: [{ from: [6, 0], to: [6, to], blocks: ['move', 'sight'] }] });
  assert.deepEqual(lands(wall(12)), [], 'nothing of it gets past a whole wall');
  assert.ok(lands(wall(9)).some((x) => x > 6), 'but it goes around a shorter one');
  const rock = Array.from({ length: 12 }, (_, y) => `G${y + 1}`);
  assert.deepEqual(lands({ ...field, id: 'rock-line', squares: { ...field.squares, rock } }), []);
});

test('Swallow: only someone it has held since before this turn', () => {
  const start = inSnow('D1');
  const { state } = hitting(start, 'snow-swimmer', 'Bite');
  assert.ok(conditionsOf(state, 'weak').includes('grappled'));
  assert.equal(uses(state, 'Swallow').length, 0, 'not in the turn of the bite');
  const later = untilTurnOf(untilTurnOf(state, 'weak').state, 'snow-swimmer').state;
  const { state: eaten } = taking(later, uses(later, 'Swallow')[0]);
  assert.ok(conditionsOf(eaten, 'weak').includes('swallowed'));
});

test('Not Twice: it has Advantage on its save the second time a spell is cast at it', () => {
  const start = fight(['snow-swimmer A1'], ['mage K3']);
  const cast = (state) => {
    const now = turnOf(state, 'mage', (_, get) => { get('mage').used.action = false; });
    const bolt = legalOptions(now, { moves: false }).find(({ action }) => action.spell === 'fireball');
    return taking(now, { ...bolt, action: { ...bolt.action, area: { point: { x: 1, y: 1 } } } });
  };
  const first = cast(start);
  assert.ok(find(first.state, 'snow-swimmer').met_spells?.length);
  const second = cast(first.state);
  const [a, b] = [first, second].map(({ events }) => roll(events, 'save', 'snow-swimmer'));
  assert.notEqual(a.mode, 'advantage');
  assert.equal(b.mode, 'advantage');
});

// --- Pale Lurker ----------------------------------------------------------------------------------

const lash = (state, target) => legalOptions(state).find((o) => o.kind === 'attack' && o.target === target && o.action.attack.startsWith('Lash'));
test('Unfold: a lurker starts folded, with one short Lash, and unfolds for the rest of the fight', () => {
  const start = standing(fight(['pale-lurker A1'], ['weak B1', 'strong C1']), 'pale-lurker');
  assert.equal(lash(start, 'weak').action.attack, 'Lash (Folded Form Only)');
  assert.equal(lash(start, 'strong'), undefined, 'reach 5 feet');
  assert.equal(lash(taking(start, lash(start, 'weak')).state, 'weak'), undefined, 'one attack');
  const open = taking(start, uses(start, 'Unfold')[0]).state;
  let state = open;
  for (let n = 0; n < 3; n++) state = taking(state, lash(state, 'strong')).state;
  assert.equal(lash(state, 'strong'), undefined, 'three attacks, with a reach of 15 feet');
  const later = standing(open, 'pale-lurker', (_, get) => { get('pale-lurker').used.bonus_action = false; });
  assert.equal(uses(later, 'Unfold').length, 0, 'there is no way back');
  assert.equal(uses(start, 'Unfold').length, 1);
});
test("Forget Me: whoever fails can't see the lurker until the end of its next turn", () => {
  const start = standing(fight(['pale-lurker A1'], ['weak B1', 'strong B2']), 'pale-lurker');
  const { state, events } = taking(start, uses(start, 'Forget Me').find(({ target }) => target === 'weak'));
  assert.equal(roll(events, 'save', 'weak').dc, 14);
  assert.ok(hurtBy(events) >= 4);
  const modeOf = (who) => {
    const at = standing(state, who);
    const swing = legalOptions(at).find((o) => o.kind === 'attack' && o.target === 'pale-lurker' && o.action.attack === 'acid');
    return attackOf(taking(at, swing).events, who).mode;
  };
  assert.equal(modeOf('weak'), 'disadvantage');
  assert.notEqual(modeOf('strong'), 'disadvantage');
});

// --- Deep Mother ----------------------------------------------------------------------------------

/** The mother in the middle, with someone on either side of her and whoever else is there for her. */
const brood = (weak, friends = [], more = () => {}) => change(fight(['deep-mother F5', ...friends], [`weak ${weak}`, 'strong O11']), (copy, get) => {
  copy.encounter.order = ['weak', 'strong', ...friends.map((one) => one.split(' ')[0]), 'deep-mother'];
  more(copy, get);
});
const endOf = (state) => legalOptions(state, { moves: false, tried: false }).at(-1);
/** What she is asked after this creature's turn. */
const after = (state, who = 'weak') => {
  // Someone who stood completely still she wouldn't notice.
  const turn = turnOf(state, who, (_, get) => { get(who).moved = 5; });
  return applyOption(turn, endOf(turn)).state;
};
const calls = (state, name) => legalOptions(state).filter(({ line }) => line === name);

test('Hum: every enemy who can hear her, and none of her brood', () => {
  const start = standing(brood('J5', ['deep-chewer K9'], (_, get) => get('strong').conditions.push('deafened')), 'deep-mother');
  const hum = uses(start, 'Hum')[0];
  const { events } = taking(start, hum);
  assert.deepEqual(events.filter(({ type }) => type === 'save').map(({ who, dc }) => `${who} ${dc}`), ['weak 17']);
  assert.ok(hurtBy(events) >= 4);
});
test('Hum: Disadvantage on the save in any stage of the hum, and against nothing else she does', () => {
  const rolled = (changes) => {
    const start = standing(fight(['deep-mother F5'], ['weak J5', 'strong O11'], { changes }), 'deep-mother');
    return ['weak', 'strong'].map((who) => roll(taking(start, uses(start, 'Hum')[0]).events, 'save', who).dice.length);
  };
  assert.deepEqual(rolled({}), [1, 1]);
  assert.deepEqual(rolled({ 'hum.dreaming': 'weak' }), [2, 1]);
  assert.deepEqual(rolled({ 'hum.humming': 'weak', 'hum.answering': ['strong'] }), [2, 2]);
  const asked = after(fight(['deep-mother F5'], ['weak L5', 'strong O11'], { changes: { 'hum.dreaming': 'weak' } }));
  assert.equal(roll(taking(asked, calls(asked, 'Collapse')[0]).events, 'save', 'weak').dice.length, 1);
});
test('Senses Vibration: whoever stays completely still isn\'t noticed from farther than 10 feet, whatever they sense with', () => {
  const notices = (id, at, more = () => {}, changes = {}) => {
    // Everyone has had a turn, and did nothing in it.
    const start = change(fight([`${id} A1`], [`weak ${at}`, 'strong T12'], { changes }), (copy, get) => { copy.encounter.round = 3; more(get, copy); });
    const mine = turnOf(start, id);
    assert.equal(!isHiddenFrom(mine, id, 'weak'), canSee(mine, id, 'weak'));
    return canSee(mine, id, 'weak');
  };
  for (const id of ['deep-chewer', 'deep-stalker', 'deep-listener', 'deep-mother']) {
    assert.ok(notices(id, away(id, 10)), `${id}, 10 feet away`);
    assert.ok(!notices(id, away(id, 15)), `${id}, 15 feet away`);
    assert.ok(notices(id, away(id, 15), (get) => { get('weak').moved = 5; }), `${id}, moving`);
    assert.ok(notices(id, away(id, 15), (get) => { get('weak').used.action = true; }), `${id}, acting`);
    assert.ok(notices(id, away(id, 15), (get) => { get('weak').concentration = 'bless'; }), `${id}, keeping up a spell`);
    assert.ok(!notices(id, away(id, 15), undefined, { 'hum.dreaming': 'weak' }));
    for (const stage of ['hum.humming', 'hum.answering']) assert.ok(notices(id, away(id, 15), undefined, { [stage]: 'weak' }), `${id}, ${stage}`);
  }
  assert.ok(notices('deep-mother', away('deep-mother', 15), (get, copy) => hold(copy, 'deep-mother', 'weak')), 'whoever she holds');
  assert.ok(notices('ogre', away('ogre', 15)), 'nobody else is fooled');
});
test('Grasp and Bite: she pulls whom she grasps, and bites harder what she holds', () => {
  const start = standing(brood('L5'), 'deep-mother');
  const grasp = hitting(start, 'deep-mother', 'Grasp');
  assert.ok(conditionsOf(grasp.state, 'weak').includes('grappled'));
  assert.ok(feetApart(grasp.state, 'deep-mother', 'weak') < feetApart(start, 'deep-mother', 'weak'));
  const formula = (state) => roll(hitting(state, 'deep-mother', 'Bite').events, 'damage').parts[0].formula;
  assert.equal(formula(grasp.state), '5d10');
  assert.equal(formula(standing(brood('J5'), 'deep-mother')), '3d10');
});
test('Not to Be Moved: nothing pulls her', () => {
  const start = turnOf(fight(['roper A1'], ['deep-mother H1']), 'roper');
  const held = change(start, (copy) => hold(copy, 'roper', 'deep-mother', { label: 'Tentacle' }));
  const [reel] = uses(standing(held, 'roper'), 'Reel');
  assert.ok(reel);
  assert.equal(feetApart(taking(held, reel).state, 'roper', 'deep-mother'), feetApart(held, 'roper', 'deep-mother'));
  const other = change(turnOf(fight(['roper A1'], ['weak H1']), 'roper'), (copy) => hold(copy, 'roper', 'weak', { label: 'Tentacle' }));
  assert.ok(feetApart(taking(other, uses(standing(other, 'roper'), 'Reel')[0]).state, 'roper', 'weak') < feetApart(other, 'roper', 'weak'), 'anyone else it moves');
});
test('Chewers from the Wall and Split Cocoon: what comes out acts at once, and once a round', () => {
  for (const [name, id] of [['Chewers from the Wall', 'deep-chewer'], ['Split Cocoon', 'deep-stalker']]) {
    const asked = after(brood('L5'));
    const ways = calls(asked, name);
    assert.ok(ways.length > 20, 'she says where');
    const { state } = taking(asked, ways[0]);
    assert.equal(find(state, id).side, find(state, 'deep-mother').side);
    assert.ok(feetApart(state, 'deep-mother', id) <= 60);
    assert.equal(state.encounter.order[state.encounter.turn], id, 'before the next in the order');
    assert.equal(find(state, 'deep-mother').legendary_used, 1);
    const next = applyOption(state, endOf(state)).state;
    assert.equal(calls(next, name).length, 0, 'not again until her next turn');
  }
});
test('Split Cocoon: three times a day', () => {
  const cocoons = (n) => calls(after(brood('L5', [], (_, get) => { get('deep-mother').daily_used = { 'Split Cocoon': n }; })), 'Split Cocoon').length;
  assert.ok(cocoons(2));
  assert.equal(cocoons(3), 0);
});
test('Collapse: a 10-foot square, Prone on a failure', () => {
  const asked = after(brood('L5'));
  const { state, events } = taking(asked, calls(asked, 'Collapse')[0]);
  assert.equal(roll(events, 'save', 'weak').dc, 17);
  assert.ok(conditionsOf(state, 'weak').includes('prone'));
});
test('Call the Stalkers: one of them moves its Speed toward her, and keeps its Reaction', () => {
  const asked = after(brood('L5', ['deep-stalker S1']));
  const [call] = calls(asked, 'Call the Stalkers');
  const { state } = taking(asked, call);
  const went = feetApart(asked, 'deep-mother', 'deep-stalker') - feetApart(state, 'deep-mother', 'deep-stalker');
  assert.ok(went > 20 && went <= 40, `${went} feet`);
  assert.ok(!find(state, 'deep-stalker').used.reaction);
  assert.equal(calls(after(brood('L5', ['deep-chewer T1'])), 'Call the Stalkers').length, 0, 'there is no stalker');
});
test('Call the Stalkers: one that has used its Reaction can still come, but not one that is Incapacitated or banished', () => {
  const way = (set) => {
    const asked = after(brood('L5', ['deep-stalker S1'], set));
    return { asked, call: calls(asked, 'Call the Stalkers')[0] };
  };
  const { asked, call } = way((_, get) => { get('deep-stalker').used = { ...get('deep-stalker').used, reaction: true }; });
  assert.ok(call);
  const { state } = taking(asked, call);
  assert.ok(feetApart(state, 'deep-mother', 'deep-stalker') < feetApart(asked, 'deep-mother', 'deep-stalker'));
  assert.equal(way((_, get) => { get('deep-stalker').conditions = ['incapacitated']; }).call, undefined);
  assert.equal(way((_, get) => { Object.assign(get('deep-stalker'), { away: { ...get('deep-stalker').position, altitude: 0, spell: 'Banishment', by: 'weak' }, position: null }); }).call, undefined);
});
test("the Mimic of the SRD bites the same way: 7 (1d8 + 3) Piercing, or 12 (2d8 + 3) against whom it holds (page 308)", () => {
  const free = standing(fight(['mimic A1'], ['weak B1'], { changes: { 'mimic.form': 'own_form' } }), 'mimic');
  const held = change(free, (copy) => hold(copy, 'mimic', 'weak'));
  const pierces = (state) => hitting(state, 'mimic', 'Bite').events.find(({ type }) => type === 'damage').parts.find(({ type }) => type === 'piercing').formula;
  assert.equal(pierces(free), '1d8');
  assert.equal(pierces(held), '2d8');
});

// --- Wickmite -------------------------------------------------------------------------------------

const magic = (id, item, base = null) => ({ id, item, base, variant: null, qty: 1, equipped: true, attuned: true, charges_spent: 0, notes: '' });
/** A wickmite beside a Fighter with a Greatsword, +1, a Ring of Protection and a Wand of Magic Missiles. */
const infested = (more = () => {}, others = []) => turnOf(fight(['wickmite A1', ...others], ['fighter B1', 'cleric E1']), 'wickmite', (copy, get) => {
  copy.characters.fighter.state.inventory = [magic('sword', 'weapon-1', 'greatsword'), magic('ring', 'ring-of-protection'), magic('wand', 'wand-of-magic-missiles')];
  more(copy, get);
});
const trick = (state, name, item) => uses(state, name).find(({ action }) => action.item === item);
const swordOf = (state) => viewOf(state, 'fighter').attacks.find(({ name }) => /Greatsword/.test(name));
const itemOf = (state, id) => state.characters.fighter.state.inventory.find((x) => x.id === id);

test('Gnaw: the magic of an item stops until the start of its next turn, and a charge is gone', () => {
  const start = infested();
  assert.deepEqual(uses(start, 'Gnaw').map(({ action }) => action.item).sort(), ['ring', 'sword', 'wand']);
  const { attack_bonus: bonus } = swordOf(start);
  const blunted = taking(start, trick(start, 'Gnaw', 'sword')).state;
  assert.equal(swordOf(blunted).attack_bonus, bonus - 1);
  assert.ok(!itemOf(blunted, 'sword').charges_spent);
  const later = untilTurnOf(blunted, 'wickmite').state;
  assert.equal(swordOf(later).attack_bonus, bonus, 'it works again');
  const bare = taking(start, trick(start, 'Gnaw', 'ring')).state;
  assert.equal(viewOf(bare, 'fighter').armor_class, viewOf(start, 'fighter').armor_class - 1);
  const wand = taking(start, trick(start, 'Gnaw', 'wand')).state;
  assert.equal(itemOf(wand, 'wand').charges_spent, 1);
  assert.ok(!legalOptions(turnOf(wand, 'fighter')).some(({ action }) => action.item === 'wand'), 'no power of it can be used');
  assert.ok(legalOptions(turnOf(start, 'fighter')).some(({ action }) => action.item === 'wand'));
  assert.ok(afterFight(blunted, 'right').fighter.state.inventory.every((x) => !('gnawed' in x)), 'after the fight it is what it was');
});
const nestled = (item = 'sword', more, others) => { const start = infested(more, others); return taking(start, trick(start, 'Nestle', item)).state; };
test('Nestle: nothing gets at it in an item, it goes where the item goes, and it can come out', () => {
  const inside = nestled();
  assert.ok(conditionsOf(inside, 'fighter').includes('nestled'));
  const foe = turnOf(inside, 'fighter');
  assert.ok(!legalOptions(foe).some(({ target }) => target === 'wickmite'));
  const moved = taking(foe, legalOptions(foe).find(({ kind, to }) => kind === 'move' && to === 'B3')).state;
  assert.deepEqual(find(moved, 'wickmite').position, find(moved, 'fighter').position);
  const again = turnOf(inside, 'wickmite', (_, get) => { get('wickmite').used.bonus_action = false; });
  assert.ok(!legalOptions(again).some(({ kind }) => ['move', 'attack'].includes(kind)), 'it neither walks nor bites in there');
  assert.deepEqual(uses(again, 'Gnaw').map(({ action }) => action.item), ['sword'], 'only the item it is in');
  const out = taking(again, legalOptions(again).find(({ action }) => action.type === 'let_go')).state;
  assert.ok(!conditionsOf(out, 'fighter').includes('nestled'));
  assert.equal(feetApart(out, 'wickmite', 'fighter'), 5);
});
test('Dispel Magic forces it out of the item and hurts it', () => {
  const before = turnOf(change(fight(['wickmite A1'], ['fighter B1', 'priest F1']), (copy, get) => {
    copy.characters.fighter.state.inventory = [magic('sword', 'weapon-1', 'greatsword')];
    get('wickmite').hp = 7;
  }), 'wickmite');
  const start = turnOf(taking(before, trick(before, 'Nestle', 'sword')).state, 'priest');
  const way = legalOptions(start).find(({ action }) => action.spell === 'dispel-magic' && action.zone === 'wickmite');
  if (!way) assert.fail('no way to dispel it');
  const { state, events } = taking(start, way);
  assert.ok(hurtBy(events, 'wickmite') >= 2);
  assert.ok(!conditionsOf(state, 'fighter').includes('nestled'));
});
test('Prank: only from inside a weapon, and only the next attack with it', () => {
  assert.equal(uses(infested(), 'Prank').length, 0);
  const inside = turnOf(nestled(), 'wickmite');
  const pranked = taking(dice(inside, [20, 1]), trick(inside, 'Prank', 'sword'));
  assert.equal(roll(pranked.events, 'save', 'fighter').dc, 11);
  const foe = change(standing(pranked.state, 'fighter'), (_, get) => { get('cleric').side = 'left'; get('cleric').position = { x: 2, y: 0 }; });
  const swing = (state) => taking(state, attackWith(state.encounter.order[state.encounter.turn], swordOf(state).name, 'cleric'));
  const first = swing(foe);
  assert.equal(attackOf(first.events, 'fighter').mode, 'disadvantage');
  const next = swing(standing(change(first.state, () => {}), 'fighter', (_, get) => { get('fighter').used.action = false; }));
  assert.notEqual(attackOf(next.events, 'fighter')?.mode, 'disadvantage');
});
test('The computer hides a wickmite in an item only while others of its side fight on', () => {
  const chosen = (state) => decide(state, from.profiles, 'fast');
  let state = infested(() => {}, ['ogre A3']);
  const did = [];
  for (let i = 0; i < 6 && state.encounter.order[state.encounter.turn] === 'wickmite'; i++) {
    const option = chosen(state);
    did.push(option.action.ability ?? option.action.type);
    state = taking(state, option).state;
  }
  assert.ok(did.includes('Nestle') || did.includes('Gnaw'), did.join());
  const alone = turnOf(nestled(), 'wickmite', (_, get) => { get('wickmite').used.bonus_action = false; });
  assert.equal(chosen(alone).action.type, 'let_go');
});

// Easily Tempted, from Chapter 10 as it was on 28 December 2026.
const temptedBy = (state, face) => {
  // From somebody else's turn into its own.
  const { state: after, events } = untilTurnOf(dice(state, [20, face]), 'wickmite');
  return { save: events.find((e) => e.type === 'save' && e.who === 'wickmite'), isIn: conditionsOf(after, 'fighter').includes('nestled') };
};
/** Nestled in one item, with these others about, and the Fighter's turn. */
const beside = (inItem, items, others = []) => turnOf(nestled(inItem, (copy, get) => {
  copy.characters.fighter.state.inventory = items;
  if (others.length) get('cat').position = { x: 0, y: 2 };
}, others), 'fighter');
const sword = magic('sword', 'weapon-1', 'greatsword');

test('Easily Tempted: a rarer item within 5 feet at the start of its turn draws it out, unless it saves', () => {
  const state = beside('sword', [sword, magic('ring', 'ring-of-protection')]);
  const failed = temptedBy(state, 2);
  assert.equal(failed.save.dc, 10);
  assert.equal(failed.save.ability, 'wis');
  assert.equal(failed.isIn, false);
  assert.equal(temptedBy(state, 15).isIn, true);
});
test('Easily Tempted: nothing draws it out of the rarest item, or toward one just as rare', () => {
  for (const [item, items] of [['ring', [sword, magic('ring', 'ring-of-protection')]], ['sword', [sword, magic('wand', 'wand-of-magic-missiles')]], ['sword', [sword]]]) {
    const { save, isIn } = temptedBy(beside(item, items), 2);
    assert.equal(save, undefined, item);
    assert.ok(isIn);
  }
});
test('Easily Tempted: an item that it gnawed works again before anything tempts it', () => {
  const inside = beside('ring', [sword, magic('ring', 'ring-of-protection')]);
  const own = turnOf(inside, 'wickmite', (_, get) => { Object.assign(get('wickmite').used, { action: false, bonus_action: false }); });
  const gnawed = taking(own, trick(own, 'Gnaw', 'ring')).state;
  assert.ok(itemOf(gnawed, 'ring').gnawed);
  const { save, isIn } = temptedBy(gnawed, 2);
  assert.equal(save, undefined);
  assert.ok(isIn);
});
test('Nestle: not within 5 feet of a cat, a familiar included', () => {
  const near = (id, place) => turnOf(change(fight(['wickmite B1'], ['fighter C1', `${id} ${place}`]), (copy) => { copy.characters.fighter.state.inventory = [sword]; }), 'wickmite');
  assert.equal(uses(near('cat', 'A1'), 'Nestle').length, 0);
  assert.equal(uses(near('cat', 'B3'), 'Nestle').length, 1, '10 feet away');
  assert.equal(uses(near('rat', 'A1'), 'Nestle').length, 1, 'only a cat');
  assert.equal(uses(change(near('cat', 'A1'), (_, get) => Object.assign(get('cat'), { hp: 0, defeated: true })), 'Nestle').length, 1, 'a dead cat');
});

// --- Grey Ghoul -----------------------------------------------------------------------------------

const clawed = (face, attack = 'Bite', foe = 'fighter') => {
  const begun = fight(['grey-ghoul A1'], [`${foe} B1`]);
  const start = turnOf(begun, 'grey-ghoul');
  return { opening: begun.opening, ...taking(dice(start, [20, 19], ...(attack === 'Bite' ? [[6, 3], [6, 3]] : [[4, 2], [20, 19]]), [20, face]), attackWith('grey-ghoul', attack, foe)) };
};
const savesIn = (events) => events.filter(({ type }) => type === 'save').map(({ cause }) => cause);
test('Gray Wound: a hit with Bite or Claw, and a failed save of its own', () => {
  const bitten = clawed(2);
  assert.deepEqual(bitten.state.characters.fighter.state.open_wound, { name: 'Gray Wound', dc: 12 });
  assert.deepEqual(savesIn(bitten.events), ['Gray Wound']);
  assert.match(readableLog([...bitten.opening, ...bitten.events]), /has a Gray Wound, and regains no Hit Points from rests/);
  assert.equal(clawed(19).state.characters.fighter.state.open_wound, undefined);
  assert.deepEqual(savesIn(clawed(2, 'Claw').events), ['Claw', 'Gray Wound'], 'beside the Claw\'s own save');
  // One wound is enough, and an ogre never rests.
  const again = taking(dice(turnOf(bitten.state, 'grey-ghoul', (_, get) => { get('grey-ghoul').used.action = false; }), [20, 19]), attackWith('grey-ghoul', 'Bite', 'fighter'));
  assert.deepEqual(savesIn(again.events), []);
  assert.deepEqual(savesIn(clawed(2, 'Bite', 'ogre').events), []);
});
test('Gray Wound: rests give no Hit Points back until a DC 12 Medicine check treats it', () => {
  const party = afterFight(clawed(2).state, 'right');
  assert.ok(party.fighter.state.open_wound, 'it outlasts the fight');
  party.fighter.state = { ...party.fighter.state, hp: { current: 5, temp: 0 } };
  const { catalog } = from;
  const seen = new Set();
  for (let seed = 0; seed < 30; seed++) {
    const { party: rested, events } = shortRest(party, catalog, seed);
    const { success, dc } = events.find((e) => e.type === 'check' && e.cause === 'Gray Wound');
    assert.equal(dc, 12);
    seen.add(success);
    const { open_wound: wound, hp, hit_dice_spent: dice } = rested.fighter.state;
    assert.equal(/Fighter has the wound treated/i.test(readableRest(events, new Map([['fighter', 'Fighter']]))), success);
    if (success) assert.ok(!wound && (hp.current === null || hp.current > 5));
    else assert.ok(wound && hp.current === 5 && !Object.keys(dice).length, 'no Hit Dice are wasted');
  }
  assert.deepEqual([...seen].sort(), [false, true]);
  const long = (state) => engine.applyAction(party.fighter.build, state, catalog, { type: 'long_rest' }).state;
  assert.equal(long(party.fighter.state).hp.current, 5);
  assert.equal(long(engine.applyAction(party.fighter.build, party.fighter.state, catalog, { type: 'set_open_wound', wound: null }).state).hp.current, null);
});

// --- what they count as ---------------------------------------------------------------------------

test('Pollens is CR 7, and a Mirror-Jaguar counts as CR 2 but is still CR 1', () => {
  const { monsters } = from.catalog;
  assert.deepEqual([monsters['steward-pollens'].cr, monsters['steward-pollens'].xp], ['7', 2900]);
  const { cr, xp, counts_as: counts } = monsters['mirror-jaguar'];
  assert.deepEqual([cr, xp, counts.cr, counts.xp], ['1', 200, '2', 450]);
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

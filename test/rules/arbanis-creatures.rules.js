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

test('Ring Bite: a chewer holds on, and bites only whoever it holds, with Advantage', () => {
  const start = turnOf(fight(['deep-chewer B2'], ['weak C2', 'strong B1']), 'deep-chewer');
  const { state } = hitting(start, 'deep-chewer', 'Ring Bite');
  assert.ok(conditionsOf(state, 'weak').includes('grappled'));
  const again = turnOf(state, 'deep-chewer', (_, get) => { Object.assign(get('deep-chewer').used, { action: false }); });
  const bites = legalOptions(again, { moves: false }).filter(({ kind, action }) => kind === 'attack' && action.attack === 'Ring Bite');
  assert.deepEqual(bites.map(({ target }) => target), ['weak']);
  assert.equal(attackOf(taking(again, bites[0]).events, 'deep-chewer').mode, 'advantage');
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
  const far = standing(fight(['deep-listener A1', 'deep-stalker A3'], ['weak M3']), 'deep-listener');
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
const after = (state, who = 'weak') => applyOption(turnOf(state, who), endOf(turnOf(state, who))).state;
const calls = (state, name) => legalOptions(state).filter(({ line }) => line === name);

test('Hum: every enemy who can hear her, and none of her brood', () => {
  const start = standing(brood('J5', ['deep-chewer K9'], (_, get) => get('strong').conditions.push('deafened')), 'deep-mother');
  const hum = uses(start, 'Hum')[0];
  const { events } = taking(start, hum);
  assert.deepEqual(events.filter(({ type }) => type === 'save').map(({ who, dc }) => `${who} ${dc}`), ['weak 17']);
  assert.ok(hurtBy(events) >= 4);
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
test("the Mimic of the SRD bites the same way: 7 (1d8 + 3) Piercing, or 12 (2d8 + 3) against whom it holds (page 308)", () => {
  const free = standing(fight(['mimic A1'], ['weak B1'], { changes: { 'mimic.form': 'own_form' } }), 'mimic');
  const held = change(free, (copy) => hold(copy, 'mimic', 'weak'));
  const pierces = (state) => hitting(state, 'mimic', 'Bite').events.find(({ type }) => type === 'damage').parts.find(({ type }) => type === 'piercing').formula;
  assert.equal(pierces(free), '1d8');
  assert.equal(pierces(held), '2d8');
});

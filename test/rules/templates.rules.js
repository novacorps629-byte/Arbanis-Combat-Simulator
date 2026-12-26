// The two templates of Arbanis (D178; Build Plan, P38): what they change in a Beast's numbers, and what
// each of the ten marks does in a fight.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { decide } from '../../src/ai/decide.js';
import { applyOption, isOver, legalOptions, viewOf } from '../../src/rules/fight.js';
import { isHiddenFrom } from '../../src/rules/senses.js';
import { beastsFor, changedBeast, flowerMarked, madeFrom, marks } from '../../src/rules/templates.js';
import { checkCreature } from '../../src/run/creatures.js';
import { unfinishedIn } from '../../src/run/unfinished.js';
import { attackWith, change, conditionsOf, dice, fight, find, from, hitting, hurtBy, roll, standing, taking, turnOf, untilTurnOf, yes } from './dummies.js';

const { monsters } = from.catalog;
const beasts = beastsFor('changed', monsters).map(({ id }) => monsters[id]).filter(({ source }) => source !== 'test');
/** Puts what a template made among the creatures that these fights can use, under a short name. */
const add = (made, id = made.id) => {
  monsters[id] = engine.TABLE_SCHEMAS.monsters.parse({ ...made, id });
  return id;
};
for (const { id } of marks) add(changedBeast(monsters.wolf, id), `wolf-${id}`);
add(flowerMarked(monsters.wolf), 'marked-wolf');

test('every Beast takes every mark: the numbers add up, nothing is missing, and each finishes a fight', () => {
  for (const [i, beast] of beasts.entries()) {
    for (const made of [...marks.map(({ id }) => changedBeast(beast, id)), flowerMarked(beast)]) {
      const parsed = engine.TABLE_SCHEMAS.monsters.parse(made);
      assert.deepEqual(checkCreature(parsed, () => true), [], made.id);
      const { missing } = unfinishedIn({ sides: [{ members: [{ use: made.id }] }] }, { ...from, catalog: { ...from.catalog, monsters: { ...monsters, [made.id]: parsed } } });
      assert.deepEqual(missing, [], made.id);
    }
    // One mark each, in turn, is enough for the fights.
    if (i % 4) continue;
    const id = add(changedBeast(beast, marks[(i / 4) % marks.length].id));
    let state = fight([`${id} C4`], ['bandit M4', 'bandit M7'], { seed: i + 1 });
    for (let n = 0; n < 1500 && !isOver(state).over; n++) state = applyOption(state, decide(state, from.profiles, 'fast')).state;
    assert.ok(isOver(state).over, id);
  }
});

test('every mark finishes a fight, and so does a Flower-Marked Beast', () => {
  for (const id of [...marks.map((x) => `wolf-${x.id}`), 'marked-wolf']) {
    let state = fight([`${id} C4`, `${id} C7`], ['cleric M4', 'bandit M7'], { seed: 5 });
    for (let n = 0; n < 1500 && !isOver(state).over; n++) state = applyOption(state, decide(state, from.profiles, 'fast')).state;
    assert.ok(isOver(state).over, id);
  }
});

test('a Changed Beast: a Monstrosity with half its Hit Points again, one CR step up, and its save DC', () => {
  const wolf = changedBeast(monsters.wolf, 'glass');
  assert.deepEqual([wolf.creature_type, wolf.hit_points, wolf.cr, wolf.xp, wolf.proficiency_bonus], ['Monstrosity', Math.floor(monsters.wolf.hit_points * 1.5), '1/2', 100, 2]);
  assert.equal(wolf.traits.find(({ name }) => name === 'Glass').save.dc, 12);
  assert.equal(wolf.actions[0].attack.bonus, monsters.wolf.actions[0].attack.bonus);
  // CR 4 to 5: the Proficiency Bonus goes up, with all that counts it, and Charged deals 3d6.
  const elephant = changedBeast(monsters.elephant, 'quicksilver');
  assert.deepEqual([elephant.cr, elephant.proficiency_bonus], ['5', 3]);
  assert.equal(elephant.actions.find(({ name }) => name === 'Gore').attack.bonus, 9);
  assert.equal(elephant.bonus_actions[0].save.dc, monsters.elephant.bonus_actions[0].save.dc + 1);
  assert.equal(elephant.traits.find(({ name }) => name === 'Quicksilver').save.dc, 13);
  assert.equal(elephant.traits.find(({ name }) => name === 'Charged').charged.dice, '3d6');
  assert.equal(monsters.elephant.proficiency_bonus, 2, 'the elephant itself stays as it is');
});

test('only Beasts can be changed, and only Beasts and the Mirror-Jaguar Flower-Marked', () => {
  assert.throws(() => changedBeast(monsters.ogre, 'glass'), /isn't a Beast/);
  assert.throws(() => flowerMarked(monsters.ogre), /neither a Beast nor a Mirror-Jaguar/);
  assert.throws(() => madeFrom({ template: 'changed', beast: 'wolf', mark: 'none' }, monsters), /ten marks/);
  assert.throws(() => madeFrom({ template: 'changed', beast: '__proto__', mark: 'glass' }, monsters), /Choose a Beast/);
  assert.equal(flowerMarked(monsters['mirror-jaguar']).cr, monsters['mirror-jaguar'].cr);
});

test('Charged: the first hit of each turn deals more Force damage', () => {
  const start = standing(fight(['wolf-secrets A1'], ['weak B1']), 'wolf-secrets');
  const types = ({ events }) => roll(events, 'damage').parts.map(({ type }) => type);
  const one = hitting(start, 'wolf-secrets', 'Bite');
  assert.deepEqual(types(one), ['piercing', 'force']);
  const again = change(one.state, (_, get) => { Object.assign(get('wolf-secrets'), { attacks_left: 1 }); });
  assert.deepEqual(types(hitting(again, 'wolf-secrets', 'Bite')), ['piercing']);
});

test('Glass: it shatters once, and Charged is gone with it', () => {
  const start = turnOf(fight(['wolf-glass A1'], ['weak B1']), 'weak');
  const { state, events } = taking(dice(start, [20, 15]), attackWith('weak', 'thunder', 'wolf-glass'));
  assert.equal(roll(events, 'save', 'weak').dc, 12);
  assert.ok(hurtBy(events) > 0);
  const up = standing(state, 'wolf-glass', (_, get) => { Object.assign(get('wolf-glass'), { hp: 20, defeated: false }); });
  assert.deepEqual(roll(hitting(up, 'wolf-glass', 'Bite').events, 'damage').parts.map(({ type }) => type), ['piercing']);
});

test('Loose Gravity: whoever starts a turn within 10 feet and fails floats 10 feet up until their next turn', () => {
  const near = fight(['wolf-loose-gravity A1'], ['weak C1', 'strong C2', 'tough F9']);
  const { state, events } = untilTurnOf(standing(near, 'wolf-loose-gravity'), 'weak');
  assert.equal(roll(events, 'save', 'weak').ability, 'str');
  assert.equal(find(state, 'weak').altitude, 10);
  // Its next turn starts on the ground again, and out of reach nothing lifts it.
  const gone = change(state, (_, get) => { get('wolf-loose-gravity').position = { x: 19, y: 11 }; });
  const next = untilTurnOf(untilTurnOf(gone, 'wolf-loose-gravity').state, 'weak');
  assert.equal(find(next.state, 'weak').altitude, 0);
  assert.equal(find(next.state, 'tough').altitude, 0);
});

test('Stutter: once a day a hit misses, a Critical Hit too, and it appears within 30 feet', () => {
  const start = turnOf(fight(['wolf-stutter A1'], ['weak B1']), 'weak');
  const { state, events } = taking(dice(start, [20, 20]), attackWith('weak', 'fire', 'wolf-stutter'), yes);
  assert.equal(hurtBy(events, 'wolf-stutter'), 0);
  assert.equal(events.find(({ type }) => type === 'attack').thwarted, 'Stutter');
  assert.match(JSON.stringify(events), /Use Stutter, so that it misses\?/);
  assert.equal(events.find(({ type }) => type === 'attack').hit, false);
  assert.notDeepEqual(find(state, 'wolf-stutter').position, find(start, 'wolf-stutter').position);
  const again = change(turnOf(state, 'weak'), (_, get) => {
    get('weak').used.action = false;
    Object.assign(get('wolf-stutter'), { position: { x: 0, y: 0 } });
    get('wolf-stutter').used.reaction = false;
  });
  assert.ok(hurtBy(taking(dice(again, [20, 15]), attackWith('weak', 'fire', 'wolf-stutter'), yes).events, 'wolf-stutter') > 0, 'only once');
});

test('Spell-Flowers: the nearest enemy within 30 feet saves at the end of its turn, or takes one of three types', () => {
  const seen = new Set();
  for (let seed = 1; seed < 15; seed++) {
    const start = standing(fight(['wolf-spell-flowers A1'], ['weak C1', 'frail F1'], { seed }), 'wolf-spell-flowers');
    const { events } = untilTurnOf(start, 'weak');
    assert.equal(roll(events, 'save', 'weak').dc, 12);
    assert.ok(!roll(events, 'save', 'frail'));
    seen.add(roll(events, 'damage').parts[0].type);
  }
  assert.deepEqual([...seen].sort(), ['cold', 'fire', 'lightning']);
  const far = standing(fight(['wolf-spell-flowers A1'], ['weak J1']), 'wolf-spell-flowers');
  assert.ok(!roll(untilTurnOf(far, 'weak').events, 'save', 'weak'));
});

test('No Shadow: attacks against it have Disadvantage in Dim Light, and only there', () => {
  const mode = (light) => {
    from.maps.set(`${light}-field`, { ...from.maps.get('open-field-20x12'), id: `${light}-field`, light });
    const start = turnOf(fight(['wolf-no-shadow A1'], ['weak B1'], { map: `${light}-field` }), 'weak');
    return roll(taking(start, attackWith('weak', 'fire', 'wolf-no-shadow')).events, 'attack').mode;
  };
  assert.equal(mode('dim'), 'disadvantage');
  assert.notEqual(mode('bright'), 'disadvantage');
});

test('Hollow: nobody within 15 feet can cast with a Verbal component, and Thunder does nothing there', () => {
  const spells = (at) => legalOptions(standing(fight(['wolf-hollow A1'], [`cleric ${at}`]), 'cleric')).filter(({ kind }) => kind === 'spell').length;
  assert.equal(spells('D1'), 0);
  assert.ok(spells('F1') > 0);
  const start = turnOf(fight(['wolf-hollow A1'], ['weak B1']), 'weak');
  assert.ok(viewOf(start, 'weak').conditions.includes('deafened'));
  assert.equal(hurtBy(taking(dice(start, [20, 15]), attackWith('weak', 'thunder', 'wolf-hollow')).events, 'wolf-hollow'), 0);
});

test('Quicksilver: whoever hits it in melee saves or is Frightened until the end of their next turn', () => {
  const start = turnOf(fight(['wolf-quicksilver A1'], ['weak B1']), 'weak', (_, get) => { get('wolf-quicksilver').hp = 16; });
  const { state, events } = taking(dice(start, [20, 15]), attackWith('weak', 'cold', 'wolf-quicksilver'));
  assert.equal(roll(events, 'save', 'weak').ability, 'wis');
  assert.ok(conditionsOf(state, 'weak').includes('frightened'));
  const later = untilTurnOf(state, 'weak').state;
  assert.ok(conditionsOf(later, 'weak').includes('frightened'), 'through their next turn');
  assert.ok(!conditionsOf(untilTurnOf(later, 'wolf-quicksilver').state, 'weak').includes('frightened'));
});

test('Of One Mind: what one of its kind sees, none of the others loses', () => {
  assert.deepEqual(flowerMarked(monsters.wolf).condition_immunities.slice(-2), ['charmed', 'frightened']);
  const hiding = (first, second) => change(fight([`${first} A1`, `${second} A3`], ['weak F1']), (_, get) => {
    get('weak').hidden = 15;
    get('weak').conditions.push('invisible');
    get(`${first}${first === second ? '-2' : ''}`).conditions.push('blinded');
  });
  const seer = { ...monsters['marked-wolf'], senses: 'Blindsight 60 ft., Passive Perception 15' };
  add(seer, 'marked-seer');
  add({ ...monsters.wolf, senses: seer.senses }, 'plain-seer');
  assert.equal(isHiddenFrom(hiding('marked-wolf', 'marked-seer'), 'marked-wolf', 'weak'), false);
  assert.equal(isHiddenFrom(hiding('marked-wolf', 'plain-seer'), 'marked-wolf', 'weak'), true);
});

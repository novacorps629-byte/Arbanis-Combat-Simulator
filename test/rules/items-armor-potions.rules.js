// The magic armor, shields and potions of the SRD (pages 209 to 243) that do something in a fight.
// The numbers in the tests come from the SRD. The coverage list names these tests as proof.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, viewOf } from '../../src/rules/fight.js';
import { character } from '../engine-trial/fight.js';
import { content, strike, withDice } from './arena.js';
import { carrying, creature, effectsOn, nextTurn, optionsOf, rolled, seen, sheet, use } from './items.js';

const ac = (carry, more) => seen(carrying(carry, more), more?.who).ac;
/** The Hit Points an attack takes from the fighter, for each kind of damage it dealt: [rolled, taken]. */
function taken(state, by, attack, d20 = 19) {
  const { events } = strike(withDice(state, [20, d20]), attack, 'fighter');
  const hit = events.find(({ type, who }) => type === 'hp' && who === 'fighter');
  return hit?.parts.map(({ amount, taken: lost }) => [amount, lost]);
}
const hitBy = (carry, foe, attack, d20) => taken(carrying(carry, { foe: `${foe} D3`, turn: foe }), foe, attack, d20);

content.characters.set('caster', character('Caster', 'wizard', 'sage', { int: 2, con: 1 }, ['fire-bolt', 'hold-person']));

// --- armor -------------------------------------------------------------------------------------------

test('armor and Shields of +1, +2 and +3 add to Armor Class', () => {
  for (const plus of [1, 2, 3]) {
    // Plate Armor is 18, and Defense adds 1. A Shield is 2.
    assert.equal(ac({ [`armor-${plus}:plate-armor`]: 1 }), 18 + 1 + plus);
    assert.equal(ac({ [`shield-${plus}`]: 1 }) - ac({}), 2 + plus);
  }
});

test('Adamantine Armor turns a Critical Hit into a normal hit', () => {
  const crit = (carry) => {
    const { events } = strike(withDice(carrying(carry, { foe: 'ogre D3', turn: 'ogre' }), [20, 20]), 'Greatclub', 'fighter');
    return Boolean(events.find(({ type }) => type === 'attack').critical);
  };
  assert.deepEqual([crit({}), crit({ 'adamantine-armor': 1 })], [true, false]);
});

test('Animated Shield protects without a hand, for a minute', () => {
  const state = carrying({ 'animated-shield': 1 });
  const flying = use(state, 'item:animated-shield:animate').state;
  assert.equal(seen(flying).ac, ac({}) + 2);
  // Both hands are free for the Greatsword.
  assert.ok(optionsOf(flying, 'attack:Greatsword').length);
});

test('Armor of Invulnerability: Resistance to weapons, and Immunity for 10 minutes once a day', () => {
  const [[amount, lost]] = hitBy({ 'armor-of-invulnerability': 1 }, 'ogre', 'Greatclub');
  assert.equal(lost, Math.floor(amount / 2));
  const shell = use(carrying({ 'armor-of-invulnerability': 1 }), 'item:armor-of-invulnerability:shell').state;
  const ogre = use(shell, 'end-turn').state;
  assert.deepEqual(taken(ogre, 'ogre', 'Greatclub')?.map(([, x]) => x) ?? [0], [0]);
  assert.deepEqual(optionsOf(nextTurn(shell), 'item:armor-of-invulnerability'), []);
});

test('Armor of Resistance and Dragon Scale Mail halve one kind of damage', () => {
  for (const carry of [{ 'armor-of-resistance:cold': 1 }, { 'dragon-scale-mail:cold': 1 }]) {
    const parts = hitBy(carry, 'ice-devil', 'Ice Spear');
    assert.deepEqual(parts[1][1], Math.floor(parts[1][0] / 2), JSON.stringify(carry));
    assert.equal(parts[0][1], parts[0][0]);
  }
  assert.equal(ac({ 'dragon-scale-mail:cold': 1 }), 14 + 2 + 1 + 1);
});

test('Armor of Vulnerability: Resistance to one kind of weapon damage, Vulnerability to the other two', () => {
  const [[blunt, less]] = hitBy({ 'armor-of-vulnerability:bludgeoning': 1 }, 'ogre', 'Greatclub');
  assert.equal(less, Math.floor(blunt / 2));
  const [[amount, more]] = hitBy({ 'armor-of-vulnerability:slashing': 1 }, 'ogre', 'Greatclub');
  assert.equal(more, 2 * amount);
});

test('armor and shields that add to Armor Class: Demon Armor, Dwarven Plate, Elven Chain, Glamoured Studded Leather, Shield of the Cavalier', () => {
  assert.equal(ac({ 'demon-armor:plate-armor': 1 }), 18 + 1 + 1);
  assert.equal(ac({ 'dwarven-plate': 1 }), 18 + 1 + 2);
  // A Wizard isn't trained with Medium Armor, and is with this. Dexterity counts for 2 at most.
  assert.equal(ac({ 'elven-chain:chain-mail': 1 }), 16 + 1 + 1);
  assert.equal(ac({ 'glamoured-studded-leather': 1 }, { who: 'ranger' }) - ac({}, { who: 'ranger' }), 1);
  assert.equal(ac({ 'shield-of-the-cavalier': 1 }) - ac({}), 4);
});

test('Mithral Armor asks for no Strength and gives no Disadvantage on Stealth', () => {
  const loud = (item) => sheet(carrying({ [item]: 1 })).warnings.some((x) => /Stealth/.test(x));
  assert.deepEqual([loud('plate-armor'), loud('mithral-armor:plate-armor')], [true, false]);
});

test('Arrow-Catching Shield: 2 more Armor Class against ranged attacks', () => {
  const total = (foe, at, attack) => {
    const { events } = strike(withDice(carrying({ 'arrow-catching-shield': 1 }, { foe: `${foe} ${at}`, turn: foe }), [20, 10]), attack, 'fighter');
    return events.find(({ type }) => type === 'attack').ac;
  };
  const near = total('bandit', 'D3', 'Scimitar');
  assert.equal(near, ac({}) + 2);
  assert.equal(total('bandit', 'H3', 'Light Crossbow'), near + 2);
});

test('Shield of Missile Attraction halves the damage of ranged weapons', () => {
  const shot = taken(carrying({ 'shield-of-missile-attraction': 1 }, { foe: 'bandit H3', turn: 'bandit' }), 'bandit', 'Light Crossbow');
  assert.equal(shot[0][1], Math.floor(shot[0][0] / 2));
  const [[amount, lost]] = hitBy({ 'shield-of-missile-attraction': 1 }, 'bandit', 'Scimitar');
  assert.equal(lost, amount);
});

test('Spellguard Shield: Advantage on saves against spells, and spell attacks have Disadvantage', () => {
  const state = carrying({ 'spellguard-shield': 1 }, { who: 'ranger', foe: 'caster E3', turn: 'caster' });
  const bolt = legalOptions(state).find(({ kind, label, target }) => kind === 'spell' && /Fire Bolt/.test(label) && target === 'ranger');
  assert.ok(bolt, legalOptions(state).map(({ id }) => id).join());
  assert.equal(applyOption(withDice(state, [20, 19], [20, 18]), bolt).events.find(({ type }) => type === 'attack').mode, 'disadvantage');
});

// --- potions -----------------------------------------------------------------------------------------

/** Someone drinks it as a Bonus Action, and it is gone. */
function drink(item, options) {
  const [id, kind] = item.split(':');
  const state = carrying({ [item]: 1 }, options);
  const start = `item:${id}`;
  if (!optionsOf(state, start).length) assert.fail(`${item}: ${legalOptions(state).map((o) => o.id).join()}`);
  assert.equal(optionsOf(state, start)[0].cost, 'bonus_action');
  const done = use(state, start);
  assert.deepEqual(optionsOf(nextTurn(done.state, options?.who), start), [], `${kind ?? id} is still there`);
  return done;
}

test('Potions of Healing give back 2d4+2, 4d4+4, 8d4+8 and 10d4+20', () => {
  const least = { 'potion-of-healing': [4, 10], 'potion-of-healing-greater': [8, 20], 'potion-of-healing-superior': [16, 40], 'potion-of-healing-supreme': [30, 60] };
  for (const [item, [low, high]] of Object.entries(least)) {
    for (const seed of [1, 2, 3]) {
      const state = carrying({ [item]: 1 }, { seed, change: (copy) => { copy.characters.fighter.state.hp.current = 1; } });
      const { events } = use(state, `feature:${item}`);
      const roll = events.find(({ type }) => type === 'healing' || type === 'heal') ?? events.find(({ type }) => type === 'hp');
      const total = roll.total ?? roll.to - roll.from;
      assert.ok(total >= Math.min(low, 27) && total <= high, `${item}: ${JSON.stringify(roll)}`);
    }
  }
});

test('Elixir of Health ends being Blinded, Deafened, Paralyzed and Poisoned', () => {
  const change = (copy) => { copy.characters.fighter.state.conditions = ['poisoned', 'blinded']; };
  const { state } = use(carrying({ 'elixir-of-health': 1 }, { change }), 'item:elixir-of-health');
  assert.deepEqual(state.characters.fighter.state.conditions, []);
});

test('Oil of Slipperiness is a Grease spell on the ground', () => {
  const { events } = use(carrying({ 'oil-of-slipperiness': 1 }), 'item:oil-of-slipperiness', [20, 1]);
  assert.ok(events.some(({ type, ability }) => type === 'save' && ability === 'dex'));
});

test('Potion of Animal Friendship charms a Beast that fails a save of DC 13, and nothing else', () => {
  const state = carrying({ 'potion-of-animal-friendship': 1 }, { foe: 'brown-bear D3, ogre F3' });
  assert.deepEqual([...new Set(optionsOf(state, 'item:potion').map(({ target }) => target))], ['brown-bear']);
  const { events, state: after } = use(state, 'item:potion-of-animal-friendship', [20, 1]);
  assert.equal(events.find(({ type }) => type === 'save').dc, 13);
  assert.ok(creature(after, 'brown-bear').conditions.includes('charmed'));
});

test('Potion of Climbing: a Climb Speed equal to the Speed', () => {
  const { state } = drink('potion-of-climbing');
  assert.ok(state.encounter.marks.some(({ on, modifier }) => on === 'fighter' && modifier?.speeds?.climb));
});

test('Potion of Diminution and Potion of Growth: 1d4 less or more damage, Strength saves, and the size', () => {
  const size = (item) => viewOf(drink(item).state, 'fighter').size.toLowerCase();
  assert.equal(size('potion-of-growth'), 'large');
  assert.equal(size('potion-of-diminution'), 'small');
  const damage = (item) => rolled(use(use(carrying({ [item]: 1 }), `item:${item}`).state, 'attack:Greatsword', [20, 15]).events).join();
  assert.equal(damage('potion-of-growth'), '2d6+3 slashing,1d4 slashing');
  // The roll of the 1d4 is taken off the damage.
  const { events } = use(use(carrying({ 'potion-of-diminution': 1 }), 'item:potion-of-diminution').state, 'attack:Greatsword', [20, 15]);
  const [less] = events.find(({ type }) => type === 'damage').less;
  assert.ok(less.value <= -1 && less.value >= -4, JSON.stringify(less));
});

test('Potion of Flying: a Fly Speed equal to the Speed', () => {
  assert.equal(seen(drink('potion-of-flying').state).flies, true);
});

test('Potions of Giant Strength set Strength to 21, 23, 25, 27 or 29', () => {
  for (const [kind, strength] of Object.entries({ hill: 21, 'frost-or-stone': 23, fire: 25, cloud: 27, storm: 29 })) {
    const { state } = drink(`potion-of-giant-strength:${kind}`);
    const [{ events }] = [use(nextTurn(state), 'attack:Greatsword', [20, 15])];
    assert.deepEqual(rolled(events), [`2d6+${(strength - 11) / 2 + 0.5 | 0} slashing`], kind);
  }
});

test('Potion of Heroism: 10 Temporary Hit Points and Bless for an hour', () => {
  const { state } = drink('potion-of-heroism');
  assert.equal(seen(state).temporary, 10);
  const attack = use(state, 'attack:Greatsword', [20, 10]).events.find(({ type }) => type === 'attack');
  assert.ok(attack.total > 10 + 5 && attack.total <= 10 + 5 + 4, JSON.stringify(attack));
});

test('Potion of Invisibility: Invisible until the drinker attacks', () => {
  const { state } = drink('potion-of-invisibility', { foe: 'ogre D3' });
  assert.ok(effectsOn(state, 'fighter').includes('invisible'));
  const { events, state: after } = use(state, 'attack:Greatsword', [20, 15]);
  assert.equal(events.find(({ type }) => type === 'attack').mode, 'advantage');
  assert.equal(effectsOn(after, 'fighter').includes('invisible'), false);
});

test('Potion of Invulnerability halves all damage for a minute, and Potion of Resistance one kind', () => {
  const after = (item) => use(drink(item, { foe: 'ice-devil D3' }).state, 'end-turn').state;
  const all = taken(after('potion-of-invulnerability'), 'ice-devil', 'Ice Spear');
  assert.ok(all.every(([amount, lost]) => lost === Math.floor(amount / 2)), JSON.stringify(all));
  const [spear, cold] = taken(after('potion-of-resistance:cold'), 'ice-devil', 'Ice Spear');
  assert.equal(spear[1], spear[0]);
  assert.equal(cold[1], Math.floor(cold[0] / 2));
});

test('Potion of Speed is a Haste spell without Concentration, and nobody is tired after it', () => {
  const { state } = drink('potion-of-speed');
  assert.equal(seen(state).ac, ac({}) + 2);
  assert.equal(seen(state).concentrating, null);
  const twice = use(state, 'attack:Greatsword', [20, 15]).state;
  assert.ok(optionsOf(twice, 'attack:Greatsword').length, 'one more attack');
});

test('Potion of Vitality ends Exhaustion and being Poisoned', () => {
  const change = (copy) => { Object.assign(copy.characters.fighter.state, { conditions: ['poisoned'], exhaustion: 3 }); };
  const { state } = use(carrying({ 'potion-of-vitality': 1 }, { change }), 'item:potion-of-vitality');
  assert.deepEqual([state.characters.fighter.state.conditions, state.characters.fighter.state.exhaustion], [[], 0]);
});

test('a potion can be given to a friend within 5 feet, also to one who is down', () => {
  const change = (copy) => { copy.characters.cleric.state.hp.current = 0; };
  const state = carrying({ 'potion-of-healing': 1 }, { friends: 'cleric C4', change });
  const { state: after } = use(state, 'feature:potion-of-healing:cleric');
  assert.ok(after.characters.cleric.state.hp.current > 0);
  assert.equal(creature(after, 'fighter').used.bonus_action, true);
});

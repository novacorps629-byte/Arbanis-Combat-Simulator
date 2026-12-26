// The wands, staffs, rods and Spell Scrolls of the SRD (pages 227 to 252). The numbers in the tests
// come from the SRD. The coverage list names these tests as proof.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, observe, whoDecides } from '../../src/rules/fight.js';
import { afterFight } from '../../src/rules/rest.js';
import { changed, content, withDice } from './arena.js';
import { hero, mage } from './heroes.js';
import { carrying, choose, creature, effectsOn, facts, nextTurn, optionsOf, rolled, seen, settle, sheet, use } from './items.js';

const WIZARD = 'comparison-wizard';
const FAR = { x: 9.5, y: 2.5 };
const crowd = 'bandit J3, bandit K3';

/** Uses a power of an item, with these dice first, and compares what happened. */
function does(title, item, power, expected, { point, who = WIZARD, foe = crowd, dice = [], also = () => {}, ...more } = {}) {
  test(title, () => {
    const state = carrying({ [item]: 1 }, { who, foe, ...more });
    const done = choose(state, `item:${item.split(':')[0]}:${power}`, point ? { area: { point } } : {}, ...dice);
    const found = facts(done.events);
    for (const [name, value] of Object.entries(expected)) assert.deepEqual(found[name] ?? [], value, name);
    also(done, state);
  });
}
const labels = (state) => legalOptions(state).map(({ id }) => id);
const item = (state, who, id) => state.characters[who].state.inventory.find((x) => x.item === id);
const tells = (events) => events.filter(({ type }) => type === 'item').map((x) => `${x.item} ${x.does}`);
/** The holder's item with only so many charges left. */
const left = (id, charges, who = WIZARD) => (copy) => {
  const mine = copy.characters[who].state.inventory.find((x) => x.item === id);
  mine.charges_spent = content.catalog.magic_items[id].charges - charges;
};
/** Attacks with an item that hits, and answers what it asks with these words (else no). */
function strikes(id, name, answer, { who = 'fighter', foe = 'ogre F4', dice = [[20, 12]], change } = {}) {
  const state = carrying({ [id]: 1 }, { who, at: 'E4', foe, change });
  const option = optionsOf(state, `attack:${name}`)[0];
  assert.ok(option, labels(state).join(' '));
  return settle(withDice(state, ...dice), option, answer);
}

// --- wands -------------------------------------------------------------------------------------------

test('Wand of Fireballs: Fireball with DC 15, and each charge after the first is a level more, up to 3', () => {
  const having = (charges) => carrying({ 'wand-of-fireballs': 1 }, { who: WIZARD, foe: crowd, change: left('wand-of-fireballs', charges) });
  for (const [charges, dice] of [[1, '8d6'], [2, '9d6'], [3, '10d6']]) {
    const { events, state } = choose(having(7), 'item:wand-of-fireballs:fireball', { charges, area: { point: FAR } });
    const { saves, damage, spent } = facts(events);
    assert.deepEqual({ saves, damage, spent }, { saves: ['bandit-1 dex 15', 'bandit-2 dex 15'], damage: [`${dice} fire`], spent: [charges] });
    assert.equal(item(state, WIZARD, 'wand-of-fireballs').charges_spent, charges);
    // The holder's own slots are left alone.
    assert.deepEqual(state.characters[WIZARD].state.spell_slots, having(7).characters[WIZARD].state.spell_slots);
  }
  const offered = (charges) => optionsOf(having(charges), 'item:wand-of-fireballs')[0]?.choose.charges;
  assert.deepEqual(offered(7), [1, 2, 3]);
  assert.deepEqual(offered(2), [1, 2]);
  assert.equal(offered(0), undefined);
});

test('a wand whose last charge is spent crumbles on a 1, and stays on a 2', () => {
  for (const [d20, stays] of [[1, false], [2, true]]) {
    const state = carrying({ 'wand-of-magic-missiles': 1 }, { who: 'fighter', foe: 'ogre H3', change: left('wand-of-magic-missiles', 1, 'fighter') });
    const { state: after, events } = use(state, 'item:wand-of-magic-missiles', [4, 1], [20, d20]);
    assert.equal(Boolean(item(after, 'fighter', 'wand-of-magic-missiles')), stays, `a ${d20}`);
    assert.equal(tells(events).length, stays ? 0 : 1);
  }
});

does('Wand of Lightning Bolts: Lightning Bolt with DC 15', 'wand-of-lightning-bolts', 'lightning-bolt',
  { saves: ['ogre dex 15'], damage: ['8d6 lightning'], spent: [1] }, { foe: 'ogre H3' });

test('Wand of Magic Missiles: a charge is a level of Magic Missile, for anyone, and nobody has to attune to it', () => {
  const state = carrying({ 'wand-of-magic-missiles': 1 }, { who: 'fighter', foe: 'ogre H3' });
  const darts = (charges) => choose(state, 'item:wand-of-magic-missiles', { charges }).events.filter(({ type }) => type === 'hp').length;
  assert.deepEqual([1, 2, 3].map(darts), [3, 4, 5]);
});

test('Wand of Binding: Hold Monster for 5 charges and Hold Person for 2, with DC 17', () => {
  const state = carrying({ 'wand-of-binding': 1 }, { who: WIZARD, foe: 'ogre H3, bandit H5' });
  const fails = [[20, 1]];
  assert.deepEqual(facts(use(state, 'item:wand-of-binding:hold-monster:ogre', ...fails).events), { saves: ['ogre wis 17'], conditions: ['ogre Paralyzed'], spent: [5] });
  assert.deepEqual(facts(use(state, 'item:wand-of-binding:hold-person:bandit', ...fails).events), { saves: ['bandit wis 17'], conditions: ['bandit Paralyzed'], spent: [2] });
  assert.deepEqual(optionsOf(state, 'item:wand-of-binding:hold-person:ogre'), []);
});

test('Wand of Fear: Command only to flee or grovel, and Fear in a 60-foot Cone, with DC 15', () => {
  const state = carrying({ 'wand-of-fear': 1 }, { who: WIZARD, foe: 'bandit M3' });
  assert.deepEqual(optionsOf(state, 'item:wand-of-fear:command').map(({ id }) => id.split(':')[3]).sort(), ['flee', 'grovel']);
  // The Bandit stands 50 feet away: the spell's own Cone is 30 feet.
  assert.deepEqual(facts(use(state, 'item:wand-of-fear:fear', [20, 1]).events), { saves: ['bandit wis 15'], conditions: ['bandit Frightened'], spent: [3] });
});

does('Wand of Paralysis: a ray that Paralyzes for a minute, with a Constitution save of DC 15', 'wand-of-paralysis', 'ray:ogre',
  { saves: ['ogre con 15'], conditions: ['ogre Paralyzed'], spent: [1] }, { foe: 'ogre H3', dice: [[20, 1]] });

does('Wand of Polymorph: Polymorph with DC 15', 'wand-of-polymorph', 'polymorph:ogre',
  { saves: ['ogre wis 15'], spent: [1] }, { foe: 'ogre H3', dice: [[20, 1]] });

does('Wand of Web: Web with DC 13', 'wand-of-web', 'web', { spent: [1] }, {
  foe: 'ogre J3',
  also: ({ state }) => assert.equal(state.encounter.zones[0].save.dc, 13),
});

test('Wand of the War Mage, +1, +2 or +3: a bonus to the holder\'s spell attacks, and Half Cover doesn\'t help against them', () => {
  const bolt = (carry, foe) => {
    const state = carrying(carry, { who: WIZARD, at: 'C3', foe });
    return use(state, 'spell:fire-bolt:bandit', [20, 10]).events.find(({ type }) => type === 'attack');
  };
  const plain = bolt({}, 'bandit J3');
  for (const n of [1, 2, 3]) assert.equal(bolt({ [`wand-of-the-war-mage-${n}`]: 1 }, 'bandit J3').total, plain.total + n);
  // The Ogre in between gives the Bandit Half Cover: +2 to its Armor Class.
  const behind = 'bandit J3, ogre F3';
  assert.equal(bolt({}, behind).ac, plain.ac + 2);
  assert.equal(bolt({ 'wand-of-the-war-mage-1': 1 }, behind).ac, plain.ac);
});

test('Wand of Wonder: a d100 says what happens', () => {
  const happens = (...dice) => {
    const state = carrying({ 'wand-of-wonder': 1 }, { who: WIZARD, at: 'C3', foe: 'ogre H3' });
    return choose(state, 'item:wand-of-wonder', { area: { point: { x: 7.5, y: 2.5 } } }, ...dice);
  };
  assert.deepEqual(tells(happens([100, 23]).events).length, 1);
  assert.deepEqual(effectsOn(happens([100, 23]).state, WIZARD), ['stunned']);
  assert.deepEqual(facts(happens([100, 32]).events).damage, ['1d6 psychic']);
  assert.deepEqual(facts(happens([100, 48]).events).saves, ['ogre dex 15']);
  assert.deepEqual(facts(happens([100, 48]).events).damage, ['8d6 lightning']);
  assert.deepEqual(facts(happens([100, 85]).events).conditions, [`${WIZARD} Invisible`]);
  assert.deepEqual(facts(happens([100, 99], [20, 1]).events).conditions, ['ogre Restrained']);
  // Nothing in a fight, but the log says it.
  assert.match(tells(happens([100, 62]).events).join(), /grass/);
  // 21 to 100 in ones: each does something, and spends a charge.
  for (const d100 of [5, 28, 38, 43, 53, 58, 66, 70, 75, 80, 90, 95]) assert.ok(facts(happens([100, d100]).events).spent.includes(1), `${d100}`);
});

// --- staffs ------------------------------------------------------------------------------------------

test('a staff is a Quarterstaff too, unless it says otherwise', () => {
  for (const [id, who] of [['staff-of-fire', WIZARD], ['staff-of-charming', WIZARD], ['staff-of-healing', 'cleric'], ['staff-of-the-python', 'cleric']]) {
    const { events } = strikes(id, content.catalog.magic_items[id].name, undefined, { who });
    assert.match(rolled(events)[0], /^1d6.* bludgeoning$/, id);
  }
});

test('Staff of Fire: Burning Hands, Fireball and Wall of Fire for 1, 3 and 4 charges, with the holder\'s own DC', () => {
  const state = carrying({ 'staff-of-fire': 1 }, { who: WIZARD, foe: 'ogre D3' });
  const dc = sheet(state, WIZARD).spellcasting[0].save_dc;
  const cast = (power) => facts(use(state, `item:staff-of-fire:${power}`).events);
  assert.deepEqual([cast('burning-hands').damage, cast('burning-hands').spent, cast('burning-hands').saves], [['3d6 fire'], [1], [`ogre dex ${dc}`]]);
  assert.deepEqual([cast('fireball').damage, cast('fireball').spent], [['8d6 fire'], [3]]);
  assert.deepEqual(cast('wall-of-fire').spent, [4]);
});

test('Staff of Frost: Cone of Cold, Fog Cloud, Ice Storm and Wall of Ice for 5, 1, 4 and 4 charges', () => {
  const state = carrying({ 'staff-of-frost': 1 }, { who: WIZARD, foe: 'ogre D3' });
  const cast = (power) => facts(use(state, `item:staff-of-frost:${power}`).events);
  assert.deepEqual([cast('cone-of-cold').damage, cast('cone-of-cold').spent], [['8d8 cold'], [5]]);
  assert.deepEqual([cast('ice-storm').damage, cast('ice-storm').spent], [['2d10 bludgeoning', '4d6 cold'], [4]]);
  assert.deepEqual([cast('fog-cloud').spent, cast('wall-of-ice').spent], [[1], [4]]);
});

test('Staff of Healing: Cure Wounds for 1 to 4 charges, Lesser Restoration for 2 and Mass Cure Wounds for 5, for those who heal', () => {
  const state = carrying({ 'staff-of-healing': 1 }, { who: 'cleric', change: (copy) => {
    copy.characters.cleric.state.hp.current = 5;
    copy.characters.cleric.state.conditions = ['poisoned'];
  } });
  const cure = (charges) => facts(choose(state, 'item:staff-of-healing:cure-wounds:cleric', { charges }).events);
  assert.deepEqual([cure(1), cure(4)], [{ damage: ['2d8+3 healing'], spent: [1] }, { damage: ['2d8+3 healing', '6d8 healing'], spent: [4] }]);
  assert.deepEqual(facts(use(state, 'item:staff-of-healing:mass-cure-wounds').events).damage, ['5d8+3 healing']);
  const [restore] = optionsOf(state, 'item:staff-of-healing:lesser-restoration');
  assert.equal(restore.cost, 'bonus_action');
  assert.deepEqual(optionsOf(carrying({ 'staff-of-healing': 1 }, { who: WIZARD }), 'item:'), []);
});

test('Staff of Charming: Charm Person and Command, and it turns one failed save against an Enchantment into a success each day', () => {
  const mine = carrying({ 'staff-of-charming': 1 }, { who: 'cleric', foe: 'bandit H3' });
  assert.deepEqual(facts(use(mine, 'item:staff-of-charming:charm-person', [20, 1], [20, 1]).events).conditions, ['bandit Charmed']);
  assert.equal(optionsOf(mine, 'item:staff-of-charming:command').length, 5);
  const held = carrying({ 'staff-of-charming': 1 }, { who: 'cleric', foe: `${WIZARD} H3`, turn: WIZARD });
  const hold = (state, wish) => settle(withDice(state, [20, 1]), optionsOf(state, 'spell:hold-person:cleric')[0], wish);
  assert.deepEqual(facts(hold(held).events).conditions, ['cleric Paralyzed']);
  const saved = hold(held, /failed|Resist|into a success/i);
  assert.equal(facts(saved.events).conditions, undefined);
});

test('Staff of Charming: a Reaction and a charge turn an Enchantment that was resisted back on its caster', () => {
  const state = carrying({ 'staff-of-charming': 1 }, { who: 'cleric', foe: `${WIZARD} H3`, turn: WIZARD });
  const { events, state: after } = settle(withDice(state, [20, 20], [20, 1]), optionsOf(state, 'spell:hold-person:cleric')[0], /turn it back/);
  assert.deepEqual(facts(events).conditions, [`${WIZARD} Paralyzed`]);
  assert.match(tells(events).join(), /turns Hold Person back/);
  assert.equal(item(after, 'cleric', 'staff-of-charming').charges_spent, 1);
});

test('Staff of Power: +2 to Armor Class, saves, spell attacks and its own attacks, and its spells', () => {
  const numbers = (carry) => {
    const x = sheet(carrying(carry, { who: WIZARD }), WIZARD);
    return [x.armor_class.total, x.saving_throws.wis.modifier, x.spellcasting[0].attack_bonus];
  };
  const plain = numbers({});
  assert.deepEqual(numbers({ 'staff-of-power': 1 }), plain.map((n) => n + 2));
  const state = carrying({ 'staff-of-power': 1 }, { who: WIZARD, foe: 'ogre J3' });
  const cast = (power) => facts(use(state, `item:staff-of-power:${power}`).events);
  assert.deepEqual([cast('fireball').damage, cast('fireball').spent], [['10d6 fire'], [5]]);
  assert.deepEqual([cast('lightning-bolt').damage, cast('lightning-bolt').spent], [['10d6 lightning'], [5]]);
  const spent = { 'cone-of-cold': 5, 'globe-of-invulnerability': 6, 'hold-monster': 5, levitate: 2, 'magic-missile': 1, 'ray-of-enfeeblement': 1, 'wall-of-force': 5 };
  for (const [power, charges] of Object.entries(spent)) assert.deepEqual(cast(power).spent, [charges], power);
});

test('Retributive Strike: the staff breaks, for 4 or 6 times its charges to everyone within 30 feet, and 16 times to its holder unless they are gone', () => {
  for (const [id, times] of [['staff-of-power', 4], ['staff-of-the-magi', 6]]) {
    for (const [d20, share] of [[1, 1], [20, 0.5]]) {
      const state = carrying({ [id]: 1 }, { who: WIZARD, foe: 'tarrasque H3', change: left(id, 10) });
      // The Tarrasque's Magic Resistance rolls two dice.
      const lost = (d100) => {
        const { events, state: after } = use(state, `item:${id}:retributive-strike`, [20, d20], [20, d20], [100, d100]);
        assert.equal(events.find(({ type }) => type === 'save').dc, 17);
        assert.match(tells(events).join(), /breaks, with 10 charges in it/);
        assert.equal(item(after, WIZARD, id), undefined);
        return events.filter(({ type, change }) => type === 'hp' && change === 'damage').map(({ who, parts }) => [who, parts[0].amount]);
      };
      // Page 246: 50 or lower takes the holder to another plane.
      assert.deepEqual(lost(50), [['tarrasque', 10 * times * share]]);
      assert.deepEqual(lost(51), [['tarrasque', 10 * times * share], [WIZARD, 160]]);
    }
  }
});

test('a last charge: the staff is destroyed, loses its powers or regains charges, each in its own way', () => {
  const LAST = {
    'staff-of-frost': { charges: 1, power: 'fog-cloud', 1: undefined },
    'staff-of-charming': { charges: 1, power: 'charm-person', dice: [[20, 5], [20, 5]], 1: undefined },
    'staff-of-swarming-insects': { charges: 1, power: 'cloud', 1: undefined },
    // It keeps its +2 as a weapon, and a 20 gives it 1d8 + 2 charges back.
    'staff-of-power': { charges: 1, power: 'magic-missile', dice: [[4, 2]], 1: 'weapon-2', back: [8, 5, 7] },
    // Nothing on a 1, and 1d12 + 1 charges on a 20.
    'staff-of-the-magi': { charges: 2, power: 'web', 1: 'staff-of-the-magi', back: [12, 5, 6] },
    'staff-of-the-woodlands': { charges: 2, power: 'barkskin', who: 'comparison-druid', 1: 'quarterstaff' },
  };
  for (const [id, { charges, power, dice = [], who = WIZARD, back, 1: becomes }] of Object.entries(LAST)) {
    const max = content.catalog.magic_items[id].charges;
    const state = carrying({ [id]: 1 }, { who, foe: 'ogre J3, bandit H5', change: left(id, charges, who) });
    const own = state.characters[who].state.inventory.find((x) => x.item === id).id;
    const after = (...last) => use(state, `item:${id}:${power}`, ...dice, ...last).state.characters[who].state.inventory;
    const inventory = after([20, 1]);
    const now = inventory.find((x) => x.id === own) ?? inventory.find((x) => x.equipped && /staff|weapon/.test(x.item));
    assert.equal(now?.item, becomes, id);
    assert.equal(after([20, 2]).find((x) => x.item === id).charges_spent, max, id);
    if (back) assert.equal(after([20, 20], back.slice(0, 2)).find((x) => x.item === id).charges_spent, max - back[2], id);
  }
});

test('Staff of Striking: 1 to 3 charges on a hit for 1d6 Force damage each', () => {
  const dealt = (words) => rolled(strikes('staff-of-striking', 'Staff of Striking', words).events);
  assert.deepEqual(dealt(undefined), ['1d6+6 bludgeoning']);
  assert.deepEqual(dealt(/\(1 charge\)/), ['1d6+6 bludgeoning', '1d6 force']);
  assert.deepEqual(dealt(/\(3 charges\)/), ['1d6+6 bludgeoning', '3d6 force']);
  const { state, events } = strikes('staff-of-striking', 'Staff of Striking', /\(3 charges\)/);
  assert.equal(events.find(({ type, kind }) => type === 'answer' && kind === 'item_hit').with, 'Striking (3 charges)');
  assert.equal(item(state, 'fighter', 'staff-of-striking').charges_spent, 3);
});

test('Staff of Swarming Insects: Giant Insect for 4 charges, Insect Plague for 5, and a cloud the holder can see through', () => {
  const state = carrying({ 'staff-of-swarming-insects': 1 }, { who: WIZARD, foe: 'ogre H3' });
  assert.deepEqual(facts(use(state, 'item:staff-of-swarming-insects:giant-insect').events), { joins: ['Giant Insect'], spent: [4] });
  assert.deepEqual(facts(use(state, 'item:staff-of-swarming-insects:insect-plague').events).spent, [5]);
  const { state: hidden } = use(state, 'item:staff-of-swarming-insects:cloud');
  assert.ok(hidden.encounter.zones.some((zone) => zone.clear_to_caster));
});

test('Staff of the Magi: its spells, and it absorbs a spell cast at its holder alone', () => {
  const state = carrying({ 'staff-of-the-magi': 1 }, { who: WIZARD, foe: 'ogre J3' });
  const cast = (power) => facts(use(state, `item:staff-of-the-magi:${power}`).events);
  assert.deepEqual([cast('fireball').damage, cast('fireball').spent], [['12d6 fire'], [7]]);
  assert.deepEqual([cast('lightning-bolt').damage, cast('lightning-bolt').spent], [['12d6 lightning'], [7]]);
  const spent = { 'conjure-elemental': 7, 'flaming-sphere': 2, 'ice-storm': 4, invisibility: 2, 'plane-shift': 7, telekinesis: 5, 'wall-of-fire': 4, web: 2 };
  for (const [power, charges] of Object.entries(spent)) assert.deepEqual(cast(power).spent, [charges], power);
  // These two cost nothing.
  for (const power of ['enlarge-reduce', 'protection-from-evil-and-good']) assert.equal(cast(power).spent, undefined, power);
});

test('Staff of the Magi: absorbed spells become charges, and one too many for it makes it break', () => {
  const foe = hero('wizard', 5, { wanted: ['hold-person'] });
  const after = (charges) => {
    const state = carrying({ 'staff-of-the-magi': 1 }, { who: WIZARD, foe: `${foe} H3`, turn: foe, change: left('staff-of-the-magi', charges) });
    return settle(state, optionsOf(state, `spell:hold-person:${WIZARD}`)[0], /Absorb/);
  };
  const fits = after(40);
  assert.equal(facts(fits.events).saves, undefined);
  assert.equal(item(fits.state, WIZARD, 'staff-of-the-magi').charges_spent, 8);
  const burst = after(49);
  assert.match(tells(burst.events).join(), /breaks, with 50 charges in it/);
  assert.equal(item(burst.state, WIZARD, 'staff-of-the-magi'), undefined);
});

test('Staff of the Python: a Giant Constrictor Snake on the holder\'s side, called back with a Bonus Action, and lost if it dies', () => {
  const state = carrying({ 'staff-of-the-python': 1 }, { who: 'cleric', foe: 'ogre J5' });
  const { state: thrown, events } = use(state, 'item:staff-of-the-python:snake');
  assert.deepEqual(facts(events).joins, ['Giant Constrictor Snake']);
  assert.equal(creature(thrown, 'giant-constrictor-snake').side, 'left');
  const mine = nextTurn(thrown, 'cleric');
  const [back] = optionsOf(mine, 'item:staff-of-the-python');
  assert.equal(back.cost, 'bonus_action');
  assert.equal(creature(settle(mine, back).state, 'giant-constrictor-snake'), undefined);
  // One hit takes the snake's last Hit Points.
  const weak = carrying({ 'staff-of-the-python': 1 }, { who: 'cleric', foe: 'ogre F3' });
  const joined = use(weak, 'item:staff-of-the-python:snake').state;
  let now = nextTurn(changed(joined, (copy, get) => { get('giant-constrictor-snake').hp = 1; }), 'ogre');
  const bite = legalOptions(now).find(({ kind, target }) => kind === 'attack' && target === 'giant-constrictor-snake');
  if (!bite) return assert.fail(labels(now).join(' '));
  now = settle(withDice(now, [20, 20]), bite).state;
  assert.equal(item(now, 'cleric', 'staff-of-the-python'), undefined);
});

test('Staff of the Woodlands: +2 to attacks, damage and spell attacks, Barkskin with a Bonus Action, and its other spells', () => {
  const state = carrying({ 'staff-of-the-woodlands': 1 }, { who: 'comparison-druid', foe: 'wolf H3' });
  const [bark] = optionsOf(state, 'item:staff-of-the-woodlands:barkskin');
  assert.equal(bark.cost, 'bonus_action');
  const cast = (power) => facts(use(state, `item:staff-of-the-woodlands:${power}`, [20, 1]).events);
  assert.deepEqual([cast('barkskin').spent, cast('pass-without-trace').spent, cast('wall-of-thorns').spent], [[2], [2], [6]]);
  assert.deepEqual([cast('animal-friendship').conditions, cast('animal-friendship').spent], [['wolf Charmed'], [1]]);
});

test('Staff of Thunder and Lightning: +2, and each power once a day, on a hit or as an action, with DC 17', () => {
  const NAME = 'Staff of Thunder and Lightning';
  const hit = (words, dice) => strikes('staff-of-thunder-and-lightning', NAME, words, { dice });
  assert.deepEqual(rolled(hit(undefined).events), ['1d6+5 bludgeoning']);
  assert.deepEqual(rolled(hit(/with Lightning:/).events), ['1d6+5 bludgeoning', '2d6 lightning']);
  assert.deepEqual(facts(hit(/with Thunder:/, [[20, 12]]).events).saves, ['ogre con 17']);
  const both = facts(hit(/with Thunder and Lightning:/).events);
  assert.deepEqual([both.damage, both.saves], [['1d6+5 bludgeoning', '2d6 lightning'], ['ogre con 17']]);
  const state = carrying({ 'staff-of-thunder-and-lightning': 1 }, { foe: 'ogre H3' });
  const strike = use(state, 'item:staff-of-thunder-and-lightning:lightning-strike', [20, 1]);
  assert.deepEqual([facts(strike.events).damage, facts(strike.events).saves], [['9d6 lightning'], ['ogre dex 17']]);
  const again = labels(nextTurn(strike.state)).filter((id) => id.startsWith('item:'));
  assert.deepEqual(again, ['item:staff-of-thunder-and-lightning:thunderclap']);
  const clap = facts(use(state, 'item:staff-of-thunder-and-lightning:thunderclap', [20, 1]).events);
  assert.deepEqual([clap.damage, clap.saves, clap.conditions], [['2d6 thunder'], ['ogre con 17'], ['ogre Deafened']]);
});

test('Staff of Withering: a charge on a hit for 2d10 Necrotic damage, and Strength and Constitution go wrong for an hour', () => {
  const { events, state } = strikes('staff-of-withering', 'Staff of Withering', /Withering/, { who: 'cleric', dice: [[20, 15], [20, 1]] });
  assert.equal(rolled(events)[1], '2d10 necrotic');
  assert.deepEqual(facts(events).saves, ['ogre con 15']);
  const [{ modifier }] = state.encounter.marks.filter(({ on }) => on === 'ogre');
  assert.deepEqual([modifier.mode, modifier.rolls, modifier.abilities], ['disadvantage', ['save', 'check'], ['str', 'con']]);
});

// --- rods --------------------------------------------------------------------------------------------

test('Rod of Absorption: a Reaction takes in a spell cast at its holder alone, and its levels become spell slots', () => {
  const state = carrying({ 'rod-of-absorption': 1 }, { who: 'cleric', foe: `${WIZARD} H3`, turn: WIZARD });
  const { events, state: after } = settle(state, optionsOf(state, 'spell:hold-person:cleric')[0], /Absorb/);
  assert.equal(facts(events).saves, undefined);
  assert.match(tells(events).join(), /absorbs Hold Person/);
  assert.equal(item(after, 'cleric', 'rod-of-absorption').charges_spent, item(state, 'cleric', 'rod-of-absorption').charges_spent - 2);
  // An area is no spell at one creature alone.
  const area = settle(state, { ...optionsOf(state, 'spell:shatter')[0] }, /Absorb/);
  assert.equal(area.events.some(({ kind }) => kind === 'absorb_spell'), false);
  // A stat block can hold one too.
  const ogre = carrying({ 'rod-of-absorption': 1 }, { who: 'ogre', foe: `${WIZARD} H3`, turn: WIZARD });
  assert.match(tells(settle(ogre, optionsOf(ogre, 'spell:magic-missile:ogre')[0], /Absorb/).events).join(), /absorbs Magic Missile/);
  // It starts with 5 levels, the average of 1d10: they make a slot of a level the holder has, and
  // only when one is spent.
  const having = (spent) => carrying({ 'rod-of-absorption': 1 }, { who: WIZARD, change: (copy) => { copy.characters[WIZARD].state.spell_slots_spent = spent; } });
  const slots = (spent) => optionsOf(having(spent), 'item:rod-of-absorption:slot').map(({ label }) => label.slice(-9));
  assert.deepEqual([slots([]), slots([1, 1])], [[], ['(level 1)', '(level 2)']]);
  const { state: ready } = use(having([1, 1]), 'item:rod-of-absorption:slot:2');
  assert.deepEqual(ready.characters[WIZARD].state.spell_slots_spent, [1]);
  assert.equal(item(ready, WIZARD, 'rod-of-absorption').charges_spent, 47);
});

test('Rod of Alertness: Advantage on Initiative and Perception, See Invisibility, and an aura of +1 to Armor Class and saves', () => {
  const state = carrying({ 'rod-of-alertness': 1 }, { friends: 'cleric C4', foe: 'ogre D3' });
  assert.equal(state.opening.find(({ type, who }) => type === 'initiative' && who === 'fighter').mode, 'advantage');
  const hits = (from, target) => {
    const now = nextTurn(from, 'ogre');
    return settle(withDice(now, [20, 10]), optionsOf(now, 'attack:Greatclub').find((x) => x.target === target)).events.find(({ type }) => type === 'attack').ac;
  };
  const lit = use(state, 'item:rod-of-alertness:aura').state;
  for (const who of ['fighter', 'cleric']) assert.equal(hits(lit, who), hits(state, who) + 1, who);
  assert.ok(lit.encounter.marks.every(({ modifier }) => modifier.bonus === 1 && modifier.rolls.includes('save')));
  // Its spell is free, but not while the rod stands in the ground: only its holder's hands work it.
  const spell = 'item:rod-of-alertness:see-invisibility';
  assert.ok(labels(state).includes(spell));
  assert.deepEqual(labels(nextTurn(lit)).filter((id) => id.startsWith('item:')), []);
  assert.ok(sheet(state).advantages.some((x) => (x.target ?? x) === 'check.perception'));
  assert.ok(!sheet(lit).advantages.some((x) => (x.target ?? x) === 'check.perception'));
  // Pulled up again with a Magic action, the light is out. The aura is once a day.
  const up = use(nextTurn(lit), 'action:pull-up').state;
  assert.equal(up.encounter.zones.length, 0);
  assert.equal(hits(up, 'cleric'), hits(state, 'cleric'));
  assert.deepEqual(labels(nextTurn(up)).filter((id) => id.startsWith('item:')), [spell]);
});

test('Rod of Alertness: an enemy beside it can pull it up too, and after the fight it is in its owner\'s hands', () => {
  const lit = use(carrying({ 'rod-of-alertness': 1 }, { foe: 'ogre D3, bandit H3' }), 'item:rod-of-alertness:aura').state;
  assert.equal(optionsOf(nextTurn(lit, 'bandit'), 'action:pull-up').length, 0, 'too far away');
  const taken = use(nextTurn(lit, 'ogre'), 'action:pull-up').state;
  assert.equal(taken.encounter.zones.length, 0);
  assert.equal(optionsOf(nextTurn(taken), 'item:').length, 0);
  const [mine] = afterFight(taken, 'left').fighter.state.inventory.filter((x) => x.item === 'rod-of-alertness');
  assert.equal(mine.away, undefined);
});

test('Rod of Lordly Might: a +3 Mace that becomes a Longsword of fire, a Battleaxe or a Spear', () => {
  const NAME = 'Rod of Lordly Might';
  assert.deepEqual(rolled(strikes('rod-of-lordly-might', NAME).events), ['1d6+6 bludgeoning']);
  const state = carrying({ 'rod-of-lordly-might': 1 }, { at: 'E4', foe: 'ogre F4' });
  const forms = { blade: ['1d8+3 slashing', '2d6 fire'], axe: ['1d8+6 slashing'], spear: ['1d6+6 piercing'] };
  for (const [button, damage] of Object.entries(forms)) {
    const pressed = use(state, `item:rod-of-lordly-might:${button}`).state;
    assert.deepEqual(rolled(settle(withDice(pressed, [20, 12]), optionsOf(pressed, `attack:${NAME}`)[0]).events), damage, button);
  }
});

test('Rod of Lordly Might: Drain Life, Paralyze and Terrify, each once a day, with DC 17', () => {
  const NAME = 'Rod of Lordly Might';
  const change = (copy) => { copy.characters.fighter.state.hp.current = 10; };
  const drained = strikes('rod-of-lordly-might', NAME, /Drain/, { change, dice: [[20, 12], [20, 1]] });
  assert.ok(rolled(drained.events).includes('4d6 necrotic'));
  assert.deepEqual(facts(drained.events).saves, ['ogre con 17']);
  assert.ok(drained.state.characters.fighter.state.hp.current > 10);
  const frozen = strikes('rod-of-lordly-might', NAME, /Paralyze/, { dice: [[20, 12], [6, 1], [20, 1]] });
  assert.deepEqual(facts(frozen.events).conditions, ['ogre Paralyzed']);
  const state = carrying({ 'rod-of-lordly-might': 1 }, { foe: 'ogre E3' });
  const scared = facts(use(state, 'item:rod-of-lordly-might:terrify', [20, 1]).events);
  assert.deepEqual([scared.saves, scared.conditions], [['ogre wis 17'], ['ogre Frightened']]);
});

test('Rod of Resurrection: Heal for a charge', () => {
  const state = carrying({ 'rod-of-resurrection': 1 }, { change: (copy) => { copy.characters.fighter.state.hp.current = 1; } });
  assert.deepEqual(facts(use(state, 'item:rod-of-resurrection:heal:fighter').events), { damage: ['70 healing'], spent: [1] });
});

test('Rod of Rulership: the enemies of the holder\'s choice within 120 feet are Charmed on a failed save of DC 15', () => {
  const state = carrying({ 'rod-of-rulership': 1 }, { who: 'cleric', friends: 'fighter C5', foe: 'ogre J3' });
  assert.deepEqual(facts(use(state, 'item:rod-of-rulership:rule', [20, 1]).events), { saves: ['ogre wis 15'], conditions: ['ogre Charmed'], spent: [1] });
});

test('Rod of Security: the holder and friends leave the fight, and that is once and for all', () => {
  const state = carrying({ 'rod-of-security': 1 }, { friends: 'cleric C5' });
  const { state: after } = use(state, 'item:rod-of-security:haven');
  assert.ok(after.over);
});

// --- Spell Scrolls -----------------------------------------------------------------------------------

test('Spell Scroll: a spell on the reader\'s list, with the scroll\'s own DC and attack bonus, and no slot or material', () => {
  const reads = (spell, who = WIZARD) => optionsOf(carrying({ [`spell-scroll:${spell}`]: 1 }, { who, foe: 'ogre J3' }), 'item:spell-scroll');
  const state = carrying({ 'spell-scroll:shatter': 1 }, { who: WIZARD, foe: 'ogre J3' });
  const { events, state: after } = choose(state, 'item:spell-scroll', { area: { point: FAR } }, [20, 1]);
  // Level 2: DC 13. The scroll is gone.
  assert.deepEqual([facts(events).saves, facts(events).damage], [['ogre con 13'], ['3d8 thunder']]);
  assert.equal(item(after, WIZARD, 'spell-scroll'), undefined);
  assert.equal(reads('cure-wounds').length, 0, 'not on a Wizard\'s list');
  assert.equal(reads('cure-wounds', 'cleric').length > 0, true);
  assert.equal(reads('fireball', 'fighter').length, 0, 'a Fighter has no list');
  // These take a Reaction, or longer than an action.
  assert.equal(reads('counterspell').length, 0);
  assert.equal(reads('find-familiar').length, 0);
});

test('Spell Scroll: a spell of too high a level takes a check of DC 10 plus its level, or the scroll is lost for nothing', () => {
  const state = carrying({ 'spell-scroll:cone-of-cold': 1 }, { who: WIZARD, foe: 'ogre F3' });
  for (const [d20, works] of [[1, false], [20, true]]) {
    const { events, state: after } = use(state, 'item:spell-scroll', [20, d20]);
    const check = events.find(({ type }) => type === 'check');
    assert.deepEqual([check.dc, check.success], [15, works]);
    // Level 5: DC 17.
    assert.deepEqual(facts(events).saves ?? [], works ? ['ogre con 17'] : []);
    assert.equal(item(after, WIZARD, 'spell-scroll'), undefined);
  }
});

test('Spell Scroll: every spell in the SRD can be written on one, and the numbers go by its level', () => {
  const { variants } = content.catalog.magic_items['spell-scroll'];
  const spells = Object.values(content.catalog.spells).filter((x) => !x.item_power && !x.item_version);
  assert.equal(variants.length, spells.length);
  // Page 245: the save DC and the attack bonus for each level from 0 to 9.
  const saves = { 'burning-hands': 13, fireball: 15, 'cone-of-cold': 17, 'disintegrate': 17, 'finger-of-death': 18, 'incendiary-cloud': 18, 'meteor-swarm': 19 };
  for (const [spell, dc] of Object.entries(saves)) {
    const state = carrying({ [`spell-scroll:${spell}`]: 1 }, { who: WIZARD, foe: 'ogre F3' });
    const { events } = use(state, 'item:spell-scroll', [20, 20]);
    const asked = events.find(({ type, who }) => type === 'save' && who === 'ogre');
    assert.equal(asked?.dc, dc, spell);
  }
});

test('Use Magic Device (Thief, page 64): a 6 on a d6 keeps the charges, and any scroll can be read with Intelligence', () => {
  const thief = hero('rogue', 13, { wanted: ['shortsword'] });
  const mine = carrying({ 'wand-of-magic-missiles': 1 }, { who: thief, foe: 'ogre J3' });
  const spent = (d6) => {
    const { events, state } = use(mine, 'item:wand-of-magic-missiles', [4, 2], [6, d6]);
    assert.ok(events.some(({ type }) => type === 'roll'));
    return item(state, thief, 'wand-of-magic-missiles').charges_spent;
  };
  assert.deepEqual([spent(5), spent(6)], [1, 0]);
  const scroll = (level) => carrying({ 'spell-scroll:fireball': 1 }, { who: hero('rogue', level, { wanted: ['shortsword'] }), foe: 'ogre J3' });
  assert.equal(optionsOf(scroll(12), 'item:').length, 0);
  assert.equal(optionsOf(scroll(13), 'item:').length > 0, true);
  // A check with Intelligence (Arcana) for whatever is above level 1. This Rogue's Reliable Talent makes a 1 a 10.
  const check = use(scroll(13), 'item:spell-scroll', [20, 1]).events.find(({ type }) => type === 'check');
  assert.deepEqual([check.ability, check.skill, check.dc, check.success], ['int', 'arcana', 13, true]);
});

test('Spell Scroll: scrolls with different spells are different choices, and two of the same are one', () => {
  const read = (carry) => optionsOf(carrying(carry, { who: WIZARD, foe: 'ogre J3' }), 'item:spell-scroll').map(({ action }) => action.spell);
  assert.deepEqual([...new Set(read({ 'spell-scroll:fireball': 1, 'spell-scroll:cone-of-cold': 1, 'spell-scroll:haste': 1 }))].sort(), ['cone-of-cold', 'fireball', 'haste']);
  assert.deepEqual(read({ 'spell-scroll:fireball': 2 }), ['fireball']);
});

test('Spell Scroll: a cantrip is cast at the lowest caster level (page 206)', () => {
  const reader = hero('wizard', 11);
  const state = carrying({ 'spell-scroll:fire-bolt': 1 }, { who: reader, foe: 'ogre J3' });
  assert.deepEqual(rolled(use(state, 'item:spell-scroll', [20, 15]).events), ['1d10 fire']);
  assert.equal(observe(state, 'left').can.find(({ id }) => id.startsWith('item:spell-scroll')).does.damage.dice, 5.5);
});

test('Use Magic Device: Intelligence is the spellcasting ability of any scroll it reads', () => {
  const thief = hero('rogue', 13, { wanted: ['shortsword'] });
  const state = carrying({ 'spell-scroll:cure-wounds': 1 }, { who: thief, foe: 'ogre J3', change: (copy) => { copy.characters[thief].state.hp.current = 1; } });
  const { int } = sheet(state, thief).modifiers;
  assert.notEqual(int, 0);
  assert.deepEqual(rolled(use(state, 'item:spell-scroll').events), [`2d8+${int} healing`]);
});

// --- Magic Resistance, and what a creature can see ---------------------------------------------------

const saveOf = (events, who) => events.find((x) => x.type === 'save' && x.who === who);

test('Magic Resistance helps against what wands, staffs and rods do, and not against a witch\'s brew', () => {
  const against = (id, power, more = {}, change = {}) => {
    const state = carrying({ [id]: 1 }, { who: WIZARD, foe: 'unicorn H3', ...more });
    return saveOf(choose(state, `item:${id}:${power}`, change).events, 'unicorn').mode;
  };
  assert.equal(against('wand-of-fireballs', 'fireball'), 'advantage');
  assert.equal(against('wand-of-paralysis', 'ray:unicorn'), 'advantage');
  assert.equal(against('staff-of-fire', 'fireball'), 'advantage');
  const witch = 'ailsa-kit';
  const dust = (copy) => {
    const { inventory } = copy.characters[witch].state;
    inventory.push({ ...inventory[0], id: 'dust', item: 'sleep-dust', qty: 1, equipped: false });
  };
  const thrown = choose(carrying({}, { who: witch, foe: 'unicorn H3', change: dust }), 'feature:sleep-dust', { area: { point: { x: 7.5, y: 2.5 } } });
  assert.equal(saveOf(thrown.events, 'unicorn').mode ?? 'normal', 'normal');
});

test('Magic Resistance helps against the breath that Dragon\'s Breath gives', () => {
  const caster = mage(3, 'dragons-breath');
  let state = carrying({}, { who: caster, at: 'C3', friends: 'fighter C4', foe: 'unicorn D4' });
  state = nextTurn(use(state, 'spell:dragons-breath:acid:fighter').state, 'fighter');
  assert.equal(saveOf(use(state, 'spell:wield:dragons-breath').events, 'unicorn').mode, 'advantage');
});

test('a Mantle of Spell Resistance helps against spells alone, and a Spellguard Shield against other magic too (pages 229 and 244)', () => {
  const save = (worn, item, power) => {
    const state = carrying({ [item]: 1 }, { who: WIZARD, foe: 'fighter F3', change: (copy) => {
      const { inventory } = copy.characters.fighter.state;
      if (worn) inventory.push({ id: 'worn', item: worn, base: null, variant: null, qty: 1, equipped: true, attuned: true, charges_spent: 0, notes: '' });
    } });
    return saveOf(use(state, `item:${item}:${power}`).events, 'fighter').mode ?? 'normal';
  };
  const FIREBALL = ['wand-of-fireballs', 'fireball'];
  const RAY = ['wand-of-paralysis', 'ray:fighter'];
  assert.deepEqual([save(null, ...FIREBALL), save(null, ...RAY)], ['normal', 'normal']);
  assert.deepEqual([save('mantle-of-spell-resistance', ...FIREBALL), save('mantle-of-spell-resistance', ...RAY)], ['advantage', 'normal']);
  assert.deepEqual([save('spellguard-shield', ...FIREBALL), save('spellguard-shield', ...RAY)], ['advantage', 'advantage']);
});

test('Rod of Rulership and Terrify only reach creatures that their holder can see', () => {
  const invisible = (copy, get) => { get('ogre').conditions = ['invisible']; };
  for (const [id, power] of [['rod-of-rulership', 'rule'], ['rod-of-lordly-might', 'terrify']]) {
    const cast = (change) => {
      const state = carrying({ [id]: 1 }, { foe: 'ogre E3, bandit E5', change });
      return facts(use(state, `item:${id}:${power}`, [20, 1], [20, 1]).events).saves.map((x) => x.split(' ')[0]);
    };
    assert.deepEqual(cast(), ['bandit', 'ogre'], id);
    assert.deepEqual(cast(invisible), ['bandit'], id);
  }
});

test('Rod of Lordly Might: a hit can use Drain Life and Paralyze together, but not when the rod is thrown', () => {
  const NAME = 'Rod of Lordly Might';
  const both = strikes('rod-of-lordly-might', NAME, /Drain|Paralyze/, { dice: [[20, 12], [20, 1], [20, 1]] });
  assert.deepEqual(Object.keys(item(both.state, 'fighter', 'rod-of-lordly-might').powers_spent).sort(), ['drain', 'paralyze']);
  assert.equal(both.events.filter(({ type }) => type === 'save').length, 2);
  const spear = use(carrying({ 'rod-of-lordly-might': 1 }, { at: 'C3', foe: 'ogre E3' }), 'item:rod-of-lordly-might:spear').state;
  const [thrown] = optionsOf(spear, `attack:${NAME}:thrown`);
  const { state, events } = settle(withDice(spear, [20, 15]), thrown, /Drain|Paralyze/);
  assert.ok(events.some(({ type, hit }) => type === 'attack' && hit));
  assert.equal(item(state, 'fighter', 'rod-of-lordly-might').powers_spent, undefined);
});

test('Drain Life heals half of the damage that gets through', () => {
  const drained = (foe) => {
    const change = (copy) => { copy.characters.fighter.state.hp.current = 10; };
    const { state, events } = strikes('rod-of-lordly-might', 'Rod of Lordly Might', /Drain/, { foe: `${foe} F4`, change, dice: [[20, 15], [6, 1], [20, 1]] });
    const { total } = events.filter(({ type }) => type === 'damage').flatMap(({ parts }) => parts).find(({ type }) => type === 'necrotic');
    return { gained: state.characters.fighter.state.hp.current - 10, half: Math.floor(total / 2) };
  };
  const ogre = drained('ogre');
  assert.equal(ogre.gained, ogre.half);
  // A Wraith's Immunity to Necrotic damage leaves nothing to drain.
  assert.equal(drained('wraith').gained, 0);
});

test('Staff of Charming: Resist Enchantment works against a cantrip too', () => {
  const mocker = mage(5, 'vicious-mockery');
  const state = carrying({ 'staff-of-charming': 1 }, { who: 'cleric', foe: `${mocker} H3`, turn: mocker });
  const [option] = optionsOf(state, 'spell:vicious-mockery:cleric');
  const { events } = settle(withDice(state, [20, 1]), option, /into a success/);
  assert.ok(events.some(({ type, dice }) => type === 'save' && dice[0] === 1));
  assert.ok(!events.some(({ type, who }) => type === 'hp' && who === 'cleric'));
});

test('Staff of the Python: nobody fights with the staff while it is a snake', () => {
  const state = carrying({ 'staff-of-the-python': 1 }, { who: 'cleric', at: 'C3', foe: 'ogre D3' });
  const attacks = (now) => optionsOf(now, 'attack:Staff of the Python').length;
  assert.ok(attacks(state) > 0);
  const snake = nextTurn(use(state, 'item:staff-of-the-python:snake').state, 'cleric');
  assert.equal(attacks(snake), 0);
  assert.ok(attacks(use(snake, 'item:staff-of-the-python:staff').state) > 0);
});

test('Wand of Wonder: Petrified after a second failed save, lines that end at the point, and shapes that hold', () => {
  const happens = (d100, { foe = 'ogre H3', x = 7.5, change, dice = [] } = {}) => {
    const state = carrying({ 'wand-of-wonder': 1 }, { who: WIZARD, at: 'C3', foe, change });
    return choose(state, 'item:wand-of-wonder', { area: { point: { x, y: 2.5 } } }, [100, d100], ...dice);
  };
  const stiff = happens(99, { dice: [[20, 1]] }).state;
  assert.deepEqual(effectsOn(stiff, 'ogre'), ['restrained']);
  assert.deepEqual(effectsOn(use(nextTurn(stiff, 'ogre'), 'end-turn', [20, 1]).state, 'ogre'), ['petrified']);
  assert.deepEqual(effectsOn(use(nextTurn(stiff, 'ogre'), 'end-turn', [20, 20]).state, 'ogre'), []);
  // Lightning Bolt and Gust of Wind go to the point, and no further.
  const struck = (d100, x) => facts(happens(d100, { foe: 'bandit H3, bandit M3', x }).events).saves?.map((text) => text.split(' ')[0]) ?? [];
  assert.deepEqual(struck(48, 7.5), ['bandit-1']);
  assert.deepEqual(struck(48, 12.5), ['bandit-1', 'bandit-2']);
  // Polymorph does nothing to a golem, and it doesn't turn on the holder instead.
  const golem = happens(95, { foe: 'clay-golem H3', dice: [[4, 1]] });
  assert.deepEqual(golem.state.encounter.marks, []);
  assert.match(tells(golem.events).join(), /does nothing to Clay Golem/);
  // Enlarge falls on the holder when the nearest creature can't be seen.
  const grown = (change) => happens(53, { change, dice: [[20, 1]] }).state.encounter.marks.map(({ on }) => on);
  assert.deepEqual([...new Set(grown())], ['ogre']);
  assert.deepEqual([...new Set(grown((copy, get) => { get('ogre').conditions = ['invisible']; }))], [WIZARD]);
});

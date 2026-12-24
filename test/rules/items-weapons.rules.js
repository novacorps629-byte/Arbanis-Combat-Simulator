// Every magic weapon and kind of ammunition of the SRD (pages 209 to 253) that does something in a
// fight. The numbers in the tests come from the SRD. The coverage list names these tests as proof.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions } from '../../src/rules/fight.js';
import { character } from '../engine-trial/fight.js';
import { content, withDice } from './arena.js';
import { carrying, creature, nextTurn, optionsOf, rolled, seen, use } from './items.js';

content.characters.set('paladin', character('Paladin', 'paladin', 'soldier', { str: 2, con: 1 }, ['defense', 'greatsword']));

/**
 * A weapon that hits with a 15, or another number: what its damage is made of.
 * @param {string[]} damage such as ["2d6+3 slashing"]
 */
function deals(title, carry, damage, { attack, foe, d20 = 15, who, also = () => {} } = {}) {
  test(title, () => {
    const state = carrying(carry, { foe, who });
    const done = use(state, attack ?? weaponOf(state), [20, d20]);
    assert.deepEqual(rolled(done.events), damage);
    also(done);
  });
}

/** The attack with the weapon that was given, and not with one of the holder's own. */
function weaponOf(state) {
  const own = new Set(legalOptions(carrying({})).filter(({ kind }) => kind === 'attack').map(({ action }) => action.attack));
  return `attack:${legalOptions(state).find(({ kind, action }) => kind === 'attack' && action.attack && !own.has(action.attack)).action.attack}`;
}

test('weapons and ammunition of +1, +2 and +3 add to the attack and the damage', () => {
  for (const plus of [1, 2, 3]) {
    const sword = use(carrying({ [`weapon-${plus}:longsword`]: 1 }), `attack:Longsword, +${plus}:ogre`, [20, 10]);
    assert.deepEqual(rolled(sword.events), [`1d8+${3 + plus} slashing`]);
    assert.equal(sword.events.find(({ type }) => type === 'attack').total, 10 + 3 + 2 + plus);
    const arrow = `ammunition-${plus}:arrow`;
    const state = carrying({ [arrow]: 5 }, { foe: 'ogre G3' });
    const bow = optionsOf(state, 'attack:Shortbow').find(({ label }) => label.includes(`+${plus}`));
    const shot = applyOption(withDice(state, [20, 10]), bow);
    assert.deepEqual(rolled(shot.events), [`1d6+${2 + plus} piercing`]);
    assert.equal(shot.events.find(({ type }) => type === 'attack').total, 10 + 2 + 2 + plus);
  }
});

test('Ammunition of Slaying deals 6d10 Force damage to its kind of creature, half on a save', () => {
  const shoot = (kind) => {
    const state = carrying({ [`ammunition-of-slaying:${kind}:arrow`]: 1 }, { foe: 'ogre G3' });
    return applyOption(withDice(state, [20, 15]), optionsOf(state, 'attack:Shortbow').find(({ label }) => label.includes('Slaying')));
  };
  const { events, state } = shoot('giant');
  assert.deepEqual(rolled(events), ['1d6+2 piercing', '6d10 force']);
  assert.equal(events.find(({ type }) => type === 'save').dc, 17);
  // The arrow is gone, and other creatures only take the arrow's own damage.
  assert.equal(optionsOf(nextTurn(state), 'attack:Shortbow').some(({ label }) => label.includes('Slaying')), false);
  assert.deepEqual(rolled(shoot('dragon').events), ['1d6+2 piercing']);
});

test('Berserker Axe: +1, and 1 Hit Point more for each level', () => {
  const state = carrying({ 'berserker-axe': 1 });
  assert.deepEqual(rolled(use(state, 'attack:Berserker Axe', [20, 15]).events), ['1d12+4 slashing']);
  assert.equal(state.opening[0].creatures[0].max - carrying({}).opening[0].creatures[0].max, 3);
});

test('Dagger of Venom: the poison is a Bonus Action once a day, and the next hit uses it up', () => {
  const coated = use(carrying({ 'dagger-of-venom': 1 }), 'item:dagger-of-venom:venom');
  assert.equal(creature(coated.state, 'fighter').used.bonus_action, true);
  const { state, events } = use(coated.state, 'attack:Dagger of Venom:ogre', [20, 15], [4, 1], [20, 2]);
  const save = events.find(({ type }) => type === 'save');
  assert.deepEqual([save.ability, save.dc], ['con', 15]);
  assert.ok(rolled(events).includes('2d10 poison'));
  assert.ok(events.some((x) => x.type === 'condition' && x.condition === 'Poisoned' && x.gained));
  const later = nextTurn(state);
  assert.deepEqual(optionsOf(later, 'item:dagger-of-venom'), []);
  assert.deepEqual(rolled(use(later, 'attack:Dagger of Venom:ogre', [20, 15]).events), ['1d4+4 piercing']);
});

test('Dancing Sword and Scimitar of Speed attack as a Bonus Action too, the sword up to 30 feet away', () => {
  const both = (item, foe) => optionsOf(carrying({ [item]: 1 }, { foe }), item === 'dancing-sword' ? 'attack:Dancing Sword' : 'attack:Scimitar of Speed').map(({ cost }) => cost);
  assert.deepEqual(both('dancing-sword', 'ogre D3'), ['attack', 'bonus_action']);
  assert.deepEqual(both('dancing-sword', 'ogre I3'), ['bonus_action']);
  assert.deepEqual(both('dancing-sword', 'ogre L3'), []);
  assert.deepEqual(both('scimitar-of-speed', 'ogre D3'), ['attack', 'bonus_action']);
  assert.deepEqual(both('scimitar-of-speed', 'ogre F3'), []);
  const once = use(carrying({ 'scimitar-of-speed': 1 }), 'attack:Scimitar of Speed:bonus', [20, 15]);
  assert.deepEqual(rolled(once.events), ['1d6+5 slashing']);
  assert.deepEqual(optionsOf(once.state, 'attack:Scimitar of Speed').map(({ cost }) => cost), ['attack']);
});

test('Defender: +3, or 3 more Armor Class until the next turn and no bonus', () => {
  const state = carrying({ defender: 1 });
  assert.deepEqual(rolled(use(state, 'attack:Defender', [20, 15]).events), ['2d6+6 slashing']);
  const guarded = use(state, 'item:defender:guard').state;
  assert.equal(seen(guarded).ac, seen(state).ac + 3);
  const { events } = use(guarded, 'attack:Defender', [20, 15]);
  assert.deepEqual(rolled(events).join(), '2d6+3 slashing');
  assert.equal(events.find(({ type }) => type === 'attack').total, 15 + 3 + 2);
});

deals('Dragon Slayer deals 3d6 more to a Dragon', { 'dragon-slayer': 1 }, ['2d6+4 slashing', '3d6 slashing'], { foe: 'black-dragon-wyrmling D3' });
deals('Dragon Slayer is a +1 weapon against anything else', { 'dragon-slayer': 1 }, ['2d6+4 slashing']);
deals('Dwarven Thrower deals 2d8 more when it is thrown at a Giant', { 'dwarven-thrower': 1 }, ['1d8+6 bludgeoning', '2d8 force'], { attack: 'attack:Dwarven Thrower:thrown' });
deals('Dwarven Thrower deals 1d8 more when it is thrown at another creature', { 'dwarven-thrower': 1 }, ['1d8+6 bludgeoning', '1d8 force'], { attack: 'attack:Dwarven Thrower:thrown', foe: 'zombie G3' });
deals('Energy Bow shoots Force damage without arrows', { 'energy-bow': 1 }, ['1d6+3 force'], { foe: 'ogre G3' });
deals('Frost Brand deals 1d6 Cold damage more', { 'frost-brand': 1 }, ['2d6+3 slashing', '1d6 cold']);
deals('Giant Slayer deals 2d6 more to a Giant, which can fall', { 'giant-slayer': 1 }, ['2d6+4 slashing', '2d6 slashing'], {
  also: ({ events }) => assert.deepEqual(events.filter(({ type }) => type === 'save').map(({ ability, dc }) => [ability, dc]), [['str', 15]]),
});
deals('Holy Avenger deals 2d10 Radiant damage more to Undead', { 'holy-avenger:longsword': 1 }, ['1d8+6 slashing', '2d10 radiant'], { who: 'paladin', foe: 'zombie D3', attack: 'attack:Holy Avenger' });
deals('Holy Avenger is a +3 weapon against anything else', { 'holy-avenger:longsword': 1 }, ['1d8+6 slashing'], { who: 'paladin', attack: 'attack:Holy Avenger' });
deals('Mace of Smiting: +3 against a Construct', { 'mace-of-smiting': 1 }, ['1d6+4 bludgeoning', '2 bludgeoning'], { foe: 'animated-armor D3' });
deals('Mace of Smiting: 7 more damage on a 20', { 'mace-of-smiting': 1 }, ['1d6+4 bludgeoning', '7 bludgeoning'], { d20: 20 });
deals('Mace of Smiting: 14 more damage to a Construct on a 20, which destroys one with 25 Hit Points or fewer', { 'mace-of-smiting': 1 }, ['1d6+4 bludgeoning', '2 bludgeoning', '14 bludgeoning'], {
  foe: 'animated-armor D3', d20: 20, also: ({ state }) => assert.equal(state.over.winner, 'left'),
});
deals('Sun Blade deals Radiant damage, and 1d8 more to Undead', { 'sun-blade': 1 }, ['1d8+5 radiant', '1d8 radiant'], { foe: 'zombie D3' });
deals('Sword of Life Stealing: 15 Necrotic damage on a 20, and as many Temporary Hit Points', { 'sword-of-life-stealing': 1 }, ['2d6+3 slashing', '15 necrotic'], {
  d20: 20, also: ({ state }) => assert.equal(seen(state).temporary, 15),
});
deals('Sword of Sharpness: 14 more damage on a 20, and a level of Exhaustion', { 'sword-of-sharpness': 1 }, ['2d6+3 slashing', '14 slashing'], {
  d20: 20, also: ({ state }) => assert.equal(state.encounter.marks.find(({ on, label }) => on === 'ogre' && label === 'Exhaustion').modifier.bonus, 2),
});
deals('Vicious Weapon deals 2d6 more', { 'vicious-weapon': 1 }, ['2d6+3 slashing', '2d6 slashing']);
deals('Thunderous Greatclub gives a Strength of 20 and deals 1d8 Thunder damage more', { 'thunderous-greatclub': 1 }, ['1d8+5 bludgeoning', '1d8 thunder']);
deals('Quarterstaff of the Acrobat is a +2 weapon that can be thrown', { 'quarterstaff-of-the-acrobat': 1 }, ['1d6+5 bludgeoning'], { attack: 'attack:Quarterstaff of the Acrobat:thrown', foe: 'ogre H3' });

test('Flame Tongue deals 2d6 Fire damage more once its flames are lit with a Bonus Action', () => {
  const state = carrying({ 'flame-tongue': 1 });
  assert.deepEqual(rolled(use(state, 'attack:Flame Tongue', [20, 15]).events), ['2d6+3 slashing']);
  const lit = use(state, 'item:flame-tongue:flames').state;
  assert.equal(creature(lit, 'fighter').used.bonus_action, true);
  const { events, state: after } = use(lit, 'attack:Flame Tongue', [20, 15]);
  assert.deepEqual(rolled(events), ['2d6+3 slashing', '2d6 fire']);
  // It burns on in the next turn.
  assert.deepEqual(rolled(use(nextTurn(after), 'attack:Flame Tongue', [20, 15]).events), ['2d6+3 slashing', '2d6 fire']);
});

test('Hammer of Thunderbolts: a throw for a charge can stun everyone within 30 feet of the target', () => {
  const state = carrying({ 'hammer-of-thunderbolts': 1 }, { foe: 'ogre F3, bandit H3, bandit S3' });
  const { events, state: after } = use(state, 'attack:Hammer of Thunderbolts:thrown:ogre', [20, 15]);
  const saves = events.filter(({ type }) => type === 'save');
  assert.deepEqual(saves.map(({ who }) => who).filter((who) => who !== 'fighter').sort(), ['bandit-1', 'ogre']);
  assert.ok(saves.every(({ ability, dc }) => ability === 'con' && dc === 17));
  assert.ok(events.some(({ type, resource }) => type === 'resource' && resource === 'item:hammer-of-thunderbolts'));
  assert.ok(after);
});

test('Holy Avenger and Mantle of Spell Resistance: Advantage on saves against spells', () => {
  for (const [who, carry] of [['paladin', { 'holy-avenger:longsword': 1 }], ['fighter', { 'mantle-of-spell-resistance': 1 }]]) {
    const state = carrying(carry, { who, foe: 'cultist-fanatic E3', turn: 'cultist-fanatic' });
    const option = legalOptions(state).find(({ label, target }) => label.includes('Hold Person') && target === who);
    assert.ok(option, legalOptions(state).map(({ id }) => id).join());
    const save = applyOption(state, option).events.find(({ type }) => type === 'save');
    assert.equal(save.mode, 'advantage', who);
  }
});

test('Javelin of Lightning becomes a line of 120 feet once a day: 4d6, half on a save', () => {
  const state = carrying({ 'javelin-of-lightning': 1 }, { foe: 'ogre F3, bandit N3' });
  const { events, state: after } = use(state, 'item:javelin-of-lightning:bolt', [20, 1]);
  assert.deepEqual(rolled(events), ['4d6 lightning']);
  assert.ok(events.filter(({ type }) => type === 'save').every(({ ability, dc }) => ability === 'dex' && dc === 13));
  assert.deepEqual(optionsOf(nextTurn(after), 'item:javelin'), []);
});

test('Luck Blade: +1 to attacks, damage and saves, and Heroic Inspiration', () => {
  const orc = structuredClone(content.characters.get('fighter'));
  orc.species_id = 'orc';
  content.characters.set('orc-fighter', orc);
  const lucky = (carry) => carrying(carry, { who: 'orc-fighter' }).characters['orc-fighter'].state.heroic_inspiration;
  assert.deepEqual([lucky({}), lucky({ 'luck-blade': 1 })], [false, true]);
  assert.match(rolled(use(carrying({ 'luck-blade': 1 }), 'attack:Luck Blade', [20, 15]).events).join(), /\+4 /);
});

test('Mace of Disruption: 2d6 Radiant damage more to Fiends and Undead, and one with 25 Hit Points or fewer can be destroyed', () => {
  const { events, state } = use(carrying({ 'mace-of-disruption': 1 }, { foe: 'ghoul D3, ogre K3' }), 'attack:Mace of Disruption', [20, 15], [6, 1], [6, 1], [6, 1], [20, 1]);
  assert.deepEqual(rolled(events), ['1d6+3 bludgeoning', '2d6 radiant']);
  const save = events.find(({ type }) => type === 'save');
  assert.deepEqual([save.ability, save.dc], ['wis', 15]);
  assert.equal(creature(state, 'ghoul').defeated, true);
  const saved = use(carrying({ 'mace-of-disruption': 1 }, { foe: 'ghoul D3' }), 'attack:Mace of Disruption', [20, 15], [6, 1], [6, 1], [6, 1], [20, 20]);
  assert.ok(saved.events.some(({ type, condition }) => type === 'condition' && condition === 'Frightened'));
  assert.deepEqual(rolled(use(carrying({ 'mace-of-disruption': 1 }), 'attack:Mace of Disruption', [20, 15]).events), ['1d6+3 bludgeoning']);
});

test('Mace of Terror: a charge frightens the enemies within 30 feet who fail a Wisdom save', () => {
  const state = carrying({ 'mace-of-terror': 1 }, { foe: 'ogre E3, bandit H3, bandit T3', friends: 'cleric C4' });
  const { events } = use(state, 'item:mace-of-terror:terror', [20, 1]);
  const saves = events.filter(({ type }) => type === 'save');
  assert.deepEqual(saves.map(({ who }) => who).sort(), ['bandit-1', 'ogre']);
  assert.ok(saves.every(({ ability, dc }) => ability === 'wis' && dc === 15));
  assert.ok(events.some(({ type, condition, gained }) => type === 'condition' && condition === 'Frightened' && gained));
});

test('Nine Lives Stealer: a 20 can kill a creature with fewer than 100 Hit Points for a charge', () => {
  const { events, state } = use(carrying({ 'nine-lives-stealer': 1 }), 'attack:Nine Lives Stealer', [20, 20]);
  const save = events.find(({ type }) => type === 'save');
  assert.deepEqual([save.ability, save.dc], ['con', 15]);
  assert.equal(creature(state, 'ogre').defeated, !save.success);
  assert.ok(events.some(({ type, resource, to }) => type === 'resource' && resource === 'item:nine-lives-stealer' && to === 1));
  const undead = use(carrying({ 'nine-lives-stealer': 1 }, { foe: 'zombie D3' }), 'attack:Nine Lives Stealer', [20, 20]);
  assert.equal(undead.events.some(({ type, cause }) => type === 'save' && cause === 'Life Stealing'), false);
});

test('Oathbow: Advantage and 3d6 Piercing damage more against its sworn enemy, and Disadvantage with other weapons', () => {
  const state = carrying({ oathbow: 1 }, { who: 'ranger', foe: 'ogre H3, bandit J5' });
  const sworn = use(state, 'item:oathbow:swear:ogre').state;
  assert.deepEqual(rolled(use(sworn, 'attack:Oathbow:ogre', [20, 15]).events).slice(1), ['3d6 piercing']);
  const mode = (start) => use(sworn, start, [20, 15], [20, 14]).events.find(({ type }) => type === 'attack').mode;
  assert.equal(mode('attack:Oathbow:ogre'), 'advantage');
  assert.equal(mode('attack:Oathbow:bandit'), undefined);
  assert.equal(mode('attack:Longbow:ogre'), 'disadvantage');
  assert.equal(rolled(use(sworn, 'attack:Oathbow:bandit', [20, 15]).events).length, 1);
  assert.deepEqual(optionsOf(nextTurn(sworn, 'ranger'), 'item:oathbow'), []);
});

test('Sword of Wounding: 2d6 Necrotic damage more, and no healing after a failed save', () => {
  const { events, state } = use(carrying({ 'sword-of-wounding': 1 }), 'attack:Sword of Wounding', [20, 15], [6, 1], [6, 1], [6, 1], [6, 1], [20, 1]);
  assert.deepEqual(rolled(events), ['2d6+3 slashing', '2d6 necrotic']);
  const save = events.find(({ type }) => type === 'save');
  assert.deepEqual([save.ability, save.dc, save.success], ['con', 15, false]);
  assert.ok(state.encounter.marks.some(({ kind, on }) => kind === 'no_healing' && on === 'ogre'));
});

test('Thunderous Greatclub: a cone that knocks down, and an earthquake once a day', () => {
  const state = carrying({ 'thunderous-greatclub': 1 }, { foe: 'ogre E3, bandit H3' });
  const clap = use(state, 'item:thunderous-greatclub:clap', [20, 1]).events.filter(({ type }) => type === 'save');
  assert.ok(clap.length && clap.every(({ ability, dc }) => ability === 'str' && dc === 15));
  const quake = use(state, 'item:thunderous-greatclub:earthquake', [20, 1]);
  assert.ok(quake.events.filter(({ type }) => type === 'save').every(({ ability, dc }) => ability === 'dex' && dc === 20));
  assert.ok(quake.events.some(({ type, condition }) => type === 'condition' && condition === 'Prone'));
  const later = nextTurn(quake.state);
  assert.equal(optionsOf(later, 'item:thunderous-greatclub:earthquake').length, 0);
  assert.notEqual(optionsOf(later, 'item:thunderous-greatclub:clap').length, 0);
});

test('Trident of Fish Command: a charge casts Dominate Beast with DC 15, on Beasts only', () => {
  const state = carrying({ 'trident-of-fish-command': 1 }, { foe: 'giant-shark F3, ogre D3' });
  assert.deepEqual(optionsOf(state, 'item:trident').map(({ target }) => target), ['giant-shark']);
  const { events } = use(state, 'item:trident-of-fish-command', [20, 1], [20, 1]);
  const save = events.find(({ type }) => type === 'save');
  assert.deepEqual([save.ability, save.dc], ['wis', 15]);
  assert.ok(events.some(({ type, resource }) => type === 'resource' && resource === 'item:trident-of-fish-command'));
});

test('Vorpal Sword: +3, ignores Resistance, and a 20 beheads or deals 30 more', () => {
  const { state } = use(carrying({ 'vorpal-sword': 1 }), 'attack:Vorpal Sword', [20, 20]);
  assert.equal(creature(state, 'ogre').defeated, true);
  // An Air Elemental has no head and resists the slash.
  const { events } = use(carrying({ 'vorpal-sword': 1 }, { foe: 'air-elemental D3' }), 'attack:Vorpal Sword', [20, 15]);
  const { parts: [part] } = events.find(({ type }) => type === 'hp');
  assert.equal(part.taken, part.amount);
});

test('Weapon of Warning and Sentinel Shield: Advantage on Initiative', () => {
  for (const item of ['weapon-of-warning', 'sentinel-shield']) {
    const start = carrying({ [item]: 1 }).opening.find(({ type }) => type === 'initiative');
    const line = JSON.stringify(start ?? carrying({ [item]: 1 }).opening);
    assert.match(line, /advantage/i, item);
  }
});

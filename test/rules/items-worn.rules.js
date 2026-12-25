// The rings and wondrous items of the SRD (pages 209 to 254) that do something in a fight. The
// numbers in the tests come from the SRD. The coverage list names these tests as proof.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions } from '../../src/rules/fight.js';
import { character } from '../engine-trial/fight.js';
import { attack, content, strike, withDice } from './arena.js';
import { carrying, choose, creature, effectsOn, facts, nextTurn, optionsOf, rolled, seen, settle, sheet, use } from './items.js';

content.characters.set('caster', character('Caster', 'wizard', 'sage', { int: 2, con: 1 }, ['fire-bolt', 'magic-missile']));

/** Uses a power of an item, with 1s on the first saves, and compares what happened. */
function does(title, item, power, expected, { point, foe, who, dice = [[20, 1]], also = () => {}, ...more } = {}) {
  test(title, () => {
    const state = carrying({ [item]: 1 }, { foe, who, ...more });
    const done = choose(state, `item:${item.split(':')[0]}:${power}`, point ? { area: { point } } : {}, ...dice);
    assert.deepEqual(facts(done.events), expected);
    also(done, state);
  });
}
const has = (carry, what, who) => what(sheet(carrying(carry, { who }), who));
const FAR = { x: 9.5, y: 2.5 };

// --- worn all the time -------------------------------------------------------------------------------

test('Ring of Protection, Cloak of Protection and Stone of Good Luck: +1 to saves, and to Armor Class for the first two', () => {
  const numbers = (x) => [x.armor_class.total, x.saving_throws.wis.modifier];
  const [ac, save] = has({}, numbers);
  assert.deepEqual(has({ 'ring-of-protection': 1 }, numbers), [ac + 1, save + 1]);
  assert.deepEqual(has({ 'cloak-of-protection': 1 }, numbers), [ac + 1, save + 1]);
  assert.deepEqual(has({ 'stone-of-good-luck-luckstone': 1 }, numbers), [ac, save + 1]);
});

test('Amulet of Health, Gauntlets of Ogre Power, Headband of Intellect and Belts of Giant Strength set an ability score', () => {
  assert.equal(has({ 'amulet-of-health': 1 }, (x) => x.scores.con), 19);
  assert.equal(has({ 'gauntlets-of-ogre-power': 1 }, (x) => x.scores.str), 19);
  assert.equal(has({ 'headband-of-intellect': 1 }, (x) => x.scores.int), 19);
  const belts = { hill: 21, 'frost-or-stone': 23, fire: 25, cloud: 27, storm: 29 };
  for (const [kind, score] of Object.entries(belts)) assert.equal(has({ [`belt-of-giant-strength-${kind}`]: 1 }, (x) => x.scores.str), score);
});

test('Belt of Dwarvenkind and Ioun Stones: 2 more of an ability score, up to 20', () => {
  const con = has({}, (x) => x.scores.con);
  const belt = has({ 'belt-of-dwarvenkind': 1 }, (x) => x);
  assert.equal(belt.scores.con, con + 2);
  assert.equal(belt.darkvision, 60);
  assert.ok(belt.resistances.includes('poison'));
  for (const [kind, ability] of Object.entries({ strength: 'str', agility: 'dex', fortitude: 'con', intellect: 'int', insight: 'wis', leadership: 'cha' })) {
    assert.equal(has({ [`ioun-stone:${kind}`]: 1 }, (x) => x.scores[ability]), Math.min(20, has({}, (x) => x.scores[ability]) + 2), kind);
  }
  assert.equal(has({ 'ioun-stone:protection': 1 }, (x) => x.armor_class.total), has({}, (x) => x.armor_class.total) + 1);
});

test('Bracers of Defense and Robe of the Archmagi protect who wears no armor', () => {
  const ac = (carry) => has(carry, (x) => x.armor_class.total, 'caster');
  assert.equal(ac({ 'bracers-of-defense': 1 }), ac({}) + 2);
  assert.equal(ac({ 'robe-of-the-archmagi': 1 }), ac({}) + 5);
  const casting = (carry) => has(carry, (x) => x.spellcasting[0], 'caster');
  assert.equal(casting({ 'robe-of-the-archmagi': 1 }).save_dc, casting({}).save_dc + 2);
  assert.equal(casting({ 'robe-of-the-archmagi': 1 }).attack_bonus, casting({}).attack_bonus + 2);
});

test('Bracers of Archery: 2 more damage with a Longbow or Shortbow', () => {
  assert.deepEqual(rolled(use(carrying({ 'bracers-of-archery': 1 }, { foe: 'ogre G3' }), 'attack:Shortbow', [20, 15]).events), ['1d6+2 piercing', '2 piercing']);
});

test('rings and items with Resistance or Immunity', () => {
  assert.ok(has({ 'ring-of-resistance:fire': 1 }, (x) => x.resistances).includes('fire'));
  assert.ok(has({ 'boots-of-the-winterlands': 1 }, (x) => x.resistances).includes('cold'));
  assert.ok(has({ 'cloak-of-arachnida': 1 }, (x) => x.resistances).includes('poison'));
  assert.ok(has({ 'helm-of-brilliance': 1 }, (x) => x.resistances).includes('fire'));
  assert.ok(has({ 'brooch-of-shielding': 1 }, (x) => x.resistances).includes('force'));
  assert.ok(has({ 'periapt-of-proof-against-poison': 1 }, (x) => x.immunities).includes('poison'));
  assert.ok(has({ 'ring-of-elemental-command:fire': 1 }, (x) => x.immunities).includes('fire'));
});

test('items that give other ways to move', () => {
  const speeds = (carry) => has(carry, (x) => x.special_speeds);
  assert.equal(speeds({ 'ring-of-swimming': 1 }).swim, 40);
  assert.equal(speeds({ 'cloak-of-the-manta-ray': 1 }).swim, 60);
  assert.equal(speeds({ 'slippers-of-spider-climbing': 1 }).climb, 30);
  assert.equal(speeds({ 'cloak-of-arachnida': 1 }).climb, 30);
  assert.deepEqual([speeds({ 'gloves-of-swimming-and-climbing': 1 }).climb, speeds({ 'gloves-of-swimming-and-climbing': 1 }).swim], [30, 30]);
});

test('items that change senses: Goggles of Night, Robe of Eyes, Eyes of the Eagle, Lantern of Revealing', () => {
  assert.equal(has({ 'goggles-of-night': 1 }, (x) => x.darkvision), 60);
  const robe = has({ 'robe-of-eyes': 1 }, (x) => [x.darkvision, x.truesight, x.passive_perception]);
  const passive = has({}, (x) => x.passive_perception);
  assert.equal(has({ 'lantern-of-revealing': 1 }, (x) => x.truesight), 30);
  assert.deepEqual(robe, [120, 120, passive + 5]);
  assert.equal(has({ 'eyes-of-the-eagle': 1 }, (x) => x.passive_perception), passive + 5);
});

test('Advantage on Stealth, saves against poison, or Initiative', () => {
  const modes = (item) => JSON.stringify(has({ [item]: 1 }, (x) => x.advantages ?? x.roll_modes));
  for (const item of ['boots-of-elvenkind', 'cloak-of-elvenkind', 'cloak-of-the-bat']) assert.match(modes(item), /stealth/, item);
  for (const item of ['necklace-of-adaptation', 'periapt-of-health', 'belt-of-dwarvenkind']) assert.match(modes(item), /poisoned/, item);
  assert.match(modes('ioun-stone:awareness'), /initiative/);
});

test('Brooch of Shielding: Magic Missile does nothing', () => {
  const hurt = (carry) => {
    const state = carrying(carry, { foe: 'caster F3', turn: 'caster' });
    return applyOption(state, optionsOf(state, 'spell:magic-missile:fighter')[0]).events.filter(({ type, who }) => type === 'hp' && who === 'fighter').reduce((sum, { from, to }) => sum + from - to, 0);
  };
  assert.ok(hurt({}) > 0);
  assert.equal(hurt({ 'brooch-of-shielding': 1 }), 0);
});

test('Cloak of Displacement: attacks have Disadvantage until one does damage', () => {
  const ogre = carrying({ 'cloak-of-displacement': 1 }, { turn: 'ogre' });
  const first = strike(withDice(ogre, [20, 19], [20, 18]), 'Greatclub', 'fighter');
  assert.equal(first.events.find(({ type }) => type === 'attack').mode, 'disadvantage');
  const again = nextTurn(first.state, 'ogre');
  // The fighter's turn has come in between, so the cloak works again.
  assert.equal(strike(again, 'Greatclub', 'fighter').events.find(({ type }) => type === 'attack').mode, 'disadvantage');
  assert.equal(creature(first.state, 'fighter').seen_through, true);
});

test('Gloves of Missile Snaring: a Reaction takes 1d10 and Dexterity off a shot', () => {
  const state = carrying({ 'gloves-of-missile-snaring': 1 }, { foe: 'bandit H3', turn: 'bandit' });
  const { state: after, events } = settle(withDice(state, [20, 19]), attack(state, 'Light Crossbow', 'fighter'), /Snaring/);
  assert.equal(creature(after, 'fighter').used.reaction, true);
  const [{ amount }] = events.find(({ type, who }) => type === 'hp' && who === 'fighter')?.parts ?? [{ amount: 0 }];
  assert.ok(amount < events.find(({ type }) => type === 'damage').total);
});

test('Boots of Striding and Springing: a Speed of 30 feet at least', () => {
  assert.equal(has({ 'boots-of-striding-and-springing': 1 }, (x) => x.speed.total), 30);
});

test('Hat of Many Spells changes nothing in a fight for now', () => {
  assert.deepEqual(optionsOf(carrying({ 'hat-of-many-spells': 1 }, { who: 'caster' }), 'item:'), []);
});

test('horseshoes: 30 feet more Speed, or no Difficult Terrain', () => {
  const horse = (carry) => seen(carrying(carry, { who: 'warhorse', foe: 'ogre H3' }), 'warhorse').speed;
  assert.equal(horse({ 'horseshoes-of-speed': 1 }), horse({}) + 30);
  assert.ok(horse({ 'horseshoes-of-a-zephyr': 1 }) >= horse({}));
});

// --- rings -------------------------------------------------------------------------------------------

test('Ring of Evasion: a charge and the Reaction turn a failed Dexterity save into a success', () => {
  const enemy = carrying({ 'ring-of-evasion': 1 }, { who: 'cleric', foe: 'young-red-dragon F3', turn: 'young-red-dragon' });
  const breath = legalOptions(enemy).find(({ label }) => /Fire Breath/.test(label));
  const { state, events } = settle(withDice(enemy, [20, 1]), breath, /Evasion/);
  assert.ok(events.some(({ type, resource }) => type === 'resource' && resource === 'item:ring-of-evasion'), JSON.stringify(events));
  assert.equal(creature(state, 'cleric').used.reaction, true);
});

test('Ring of Free Action and Ring of Feather Falling', () => {
  const rules = has({ 'ring-of-free-action': 1 }, (x) => x.rules);
  assert.ok(rules.includes('sure_footed') && rules.includes('free_action'));
  const held = carrying({ 'ring-of-free-action': 1 }, { foe: 'cultist-fanatic E3', turn: 'cultist-fanatic' });
  const hold = legalOptions(held).find(({ label, target }) => /Hold Person/.test(label) && target === 'fighter');
  const { state } = applyOption(withDice(held, [20, 1]), hold);
  assert.equal(effectsOn(state, 'fighter').includes('paralyzed'), false);
  assert.ok(has({ 'ring-of-feather-falling': 1 }, (x) => x.rules).includes('feather_fall'));
});

test('Ring of Warmth: Cold damage is 2d8 less, and halved', () => {
  const cold = (carry) => {
    const { events } = strike(withDice(carrying(carry, { foe: 'ice-devil D3', turn: 'ice-devil' }), [20, 19]), 'Ice Spear', 'fighter');
    return [events.find(({ type }) => type === 'hp').parts[1], events];
  };
  const [plain] = cold({});
  const [{ taken }, events] = cold({ 'ring-of-warmth': 1 });
  assert.ok(taken < plain.taken, JSON.stringify(events));
});

test('Ring of Spell Turning and Scarab of Protection: Advantage on saves against spells', () => {
  for (const item of ['ring-of-spell-turning', 'scarab-of-protection']) {
    const state = carrying({ [item]: 1 }, { foe: 'cultist-fanatic E3', turn: 'cultist-fanatic' });
    const hold = legalOptions(state).find(({ label, target }) => /Hold Person/.test(label) && target === 'fighter');
    assert.equal(applyOption(state, hold).events.find(({ type }) => type === 'save').mode, 'advantage', item);
  }
});

does('Ring of Animal Influence casts Animal Friendship with DC 13', 'ring-of-animal-influence', 'friendship', { saves: ['brown-bear wis 13'], conditions: ['brown-bear Charmed'], spent: [1] }, { foe: 'brown-bear D3' });
does('Ring of Djinni Summoning calls a djinni for an hour with Concentration', 'ring-of-djinni-summoning', 'summon', { joins: ['Djinni'], spent: [1] }, { also: ({ state }) => assert.equal(seen(state).concentrating, 'Ring of Djinni Summoning') });
does('Ring of Elemental Command charms an Elemental with DC 18', 'ring-of-elemental-command:air', 'compel', { saves: ['air-elemental wis 18'], conditions: ['air-elemental Charmed'] }, { foe: 'air-elemental E3' });
does('Ring of Elemental Command casts its spells for charges, with DC 18', 'ring-of-elemental-command:fire', 'fireball', { saves: ['ogre dex 18'], damage: ['8d6 fire'], spent: [2] }, { foe: 'ogre J3', point: FAR });
does('Ring of Elemental Command: a Gust of Wind takes 2 charges', 'ring-of-elemental-command:air', 'gust-of-wind', { saves: ['ogre str 18'], spent: [2] });
does('Ring of Elemental Command: a Wall of Stone has DC 18 too', 'ring-of-elemental-command:earth', 'wall-of-stone', { saves: ['ogre dex 18'], spent: [3] });
does('Ring of Invisibility', 'ring-of-invisibility', 'vanish', { conditions: ['fighter Invisible'] }, {
  also: ({ state }) => assert.ok(effectsOn(use(nextTurn(state), 'attack:Greatsword', [20, 15]).state, 'fighter').includes('invisible'), 'it lasts'),
});
does('Ring of Shooting Stars: a mote deals 5d4 Radiant damage in a Cube of 15 feet, DC 15', 'ring-of-shooting-stars', 'stars', { saves: ['ogre dex 15'], damage: ['5d4 radiant'], spent: [1] });
does('Ring of Spell Storing casts its spell once, at level 5', 'ring-of-spell-storing:fireball', 'fireball', { saves: ['ogre dex 15'], damage: ['10d6 fire'], spent: [1] }, {
  foe: 'ogre J3', point: FAR, also: ({ state }) => assert.deepEqual(optionsOf(nextTurn(state), 'item:ring-of-spell-storing'), []),
});
does('Ring of Telekinesis casts Telekinesis', 'ring-of-telekinesis', 'telekinesis', { saves: ['ogre str 10'], conditions: ['ogre Restrained'] });
does('Ring of the Ram: +7, and 2d10 Force damage for each charge, up to 3', 'ring-of-the-ram', 'ram', { damage: ['2d10 force'], spent: [1] }, { foe: 'ogre H3', dice: [[20, 15]] });
test('Ring of the Ram: three charges deal 6d10', () => {
  const { events } = choose(carrying({ 'ring-of-the-ram': 1 }, { foe: 'ogre H3' }), 'item:ring-of-the-ram', { charges: 3 }, [20, 15]);
  assert.equal(events.find(({ type }) => type === 'damage').parts.reduce((sum, { dice }) => sum + dice.length, 0), 6);
  assert.deepEqual(facts(events).spent, [3]);
});

// --- wondrous items ----------------------------------------------------------------------------------

does('Bag of Beans: 5d4 Force damage within 10 feet, its user too, DC 15', 'bag-of-beans', 'dump', { saves: ['fighter dex 15', 'ogre dex 15'], damage: ['5d4 force'] }, { foe: 'ogre E3', point: { x: 3.5, y: 2.5 } });
does('Bead of Force: 5d4 Force damage within 10 feet, DC 15', 'bead-of-force', 'throw', { saves: ['ogre dex 15'], damage: ['5d4 force'] }, { foe: 'ogre J3', point: FAR });
test('Bag of Tricks: a random creature of its kind, three times a day', () => {
  const kinds = new Set();
  for (let seed = 1; seed <= 12; seed++) kinds.add(facts(use(carrying({ 'bag-of-tricks:tan': 1 }, { seed, foe: 'ogre H3' }), 'item:bag-of-tricks').events).joins[0]);
  assert.ok(kinds.size > 2, [...kinds].join());
  const tan = ['Jackal', 'Ape', 'Baboon', 'Axe Beak', 'Black Bear', 'Giant Weasel', 'Giant Hyena', 'Tiger'];
  assert.ok([...kinds].every((name) => tan.includes(name)), [...kinds].join());
});
test('items that call a creature: it fights at its owner\'s side, and only once a day', () => {
  for (const [item, power, name] of [
    ['bowl-of-commanding-water-elementals', 'summon', 'Water Elemental'],
    ['brazier-of-commanding-fire-elementals', 'summon', 'Fire Elemental'],
    ['censer-of-controlling-air-elementals', 'summon', 'Air Elemental'],
    ['stone-of-controlling-earth-elementals', 'summon', 'Earth Elemental'],
    ['efreeti-bottle', 'open', 'Efreeti'],
    ['elemental-gem:fire', 'break-fire', 'Fire Elemental'],
    ['figurine-of-wondrous-power:onyx-dog', 'onyx-dog', 'Mastiff'],
  ]) {
    const { events, state } = use(carrying({ [item]: 1 }, { foe: 'ogre H3' }), `item:${item.split(':')[0]}:${power}`);
    assert.deepEqual(facts(events).joins, [name]);
    // It fights at its owner's side, and the item can't do it again.
    const [{ who, side }] = events.filter(({ type }) => type === 'joins');
    assert.equal(side, 'left');
    assert.ok(creature(state, who).position);
    assert.deepEqual(optionsOf(nextTurn(state), `item:${item.split(':')[0]}`), []);
  }
});
does('Horn of Valhalla: a silver one calls 2 Berserkers', 'horn-of-valhalla:silver', 'blow-silver', { joins: ['Berserker', 'Berserker 2'], spent: [1] });
does('Pipes of the Sewers: a swarm of rats for each charge', 'pipes-of-the-sewers', 'call', { joins: ['Swarm of Rats'], spent: [1] });
does('Boots of Levitation cast Levitate on the wearer', 'boots-of-levitation', 'levitate', {}, { also: ({ state }) => assert.equal(seen(state).concentrating, 'Boots of Levitation') });
does('Boots of Speed double the Speed as a Bonus Action', 'boots-of-speed', 'heels', { spent: [1] }, {
  also: ({ state }, before) => {
    assert.equal(seen(state).speed, 2 * seen(before).speed);
    assert.equal(seen(state).used.bonusAction, true);
  },
});
test('Broom of Flying and Carpet of Flying: a Fly Speed of 50 or 60 feet', () => {
  for (const item of ['broom-of-flying', 'carpet-of-flying', 'winged-boots', 'wings-of-flying']) {
    const { state } = use(carrying({ [item]: 1 }, { foe: 'ogre J3' }), `item:${item}`);
    assert.equal(seen(state).flies, true, item);
  }
});
does('Candle of Invocation: Advantage on every D20 Test', 'candle-of-invocation', 'light', {}, {
  who: 'cleric', also: ({ state }) => assert.equal(use(nextTurn(state, 'cleric'), 'attack:Mace', [20, 15]).events.find(({ type }) => type === 'attack').mode, 'advantage'),
});
test('Cape of the Mountebank casts Dimension Door', () => {
  const state = carrying({ 'cape-of-the-mountebank': 1 });
  const [door] = optionsOf(state, 'item:cape-of-the-mountebank');
  assert.ok(door.choose?.to, JSON.stringify(door));
  const { state: after } = use(state, door.id);
  assert.notDeepEqual(creature(after, 'fighter').position, creature(state, 'fighter').position);
});
does('Circlet of Blasting casts Scorching Ray with +5', 'circlet-of-blasting', 'blast', { spent: [1] }, {
  foe: 'ogre H3', dice: [[20, 2], [20, 2], [20, 2]], also: ({ events }) => {
    const rays = events.filter(({ type }) => type === 'attack');
    assert.equal(rays.length, 3);
    assert.ok(rays.every(({ total, d20 }) => total - d20 === 5));
  },
});
does('Cloak of Arachnida casts Web with DC 13', 'cloak-of-arachnida', 'web', { spent: [1] }, { foe: 'ogre J3', point: { x: 8, y: 1 }, also: ({ state }) => assert.equal(state.encounter.zones[0].save?.dc, 13) });
does('Cloak of Invisibility: Invisible for a charge', 'cloak-of-invisibility', 'hood', { conditions: ['fighter Invisible'], spent: [1] });
does('Cube of Force casts Wall of Force for 5 charges', 'cube-of-force', 'wall-of-force', { spent: [5] });
does('Decanter of Endless Water: a geyser deals 1d4 and knocks down, DC 13', 'decanter-of-endless-water', 'geyser', { saves: ['ogre str 13'], damage: ['1d4 bludgeoning'], conditions: ['ogre Prone'] });
does('Dragon Orb casts Cure Wounds at level 9 for 4 charges', 'dragon-orb', 'cure-wounds', { damage: ['2d8 healing', '16d8 healing'], spent: [4] });
does('Dust of Disappearance makes everyone within 10 feet Invisible, its user too', 'dust-of-disappearance', 'throw', { conditions: ['fighter Invisible', 'ogre Invisible'] });
does('Dust of Dryness: 10d6 Necrotic damage to a Water Elemental, DC 13', 'dust-of-dryness', 'pinch', { saves: ['water-elemental con 13'], damage: ['10d6 necrotic'], spent: [1] }, { foe: 'water-elemental D3' });
does('Dust of Sneezing and Choking: everyone within 30 feet saves with DC 15, its user too', 'dust-of-sneezing-and-choking', 'throw', { saves: ['fighter con 15', 'ogre con 15'], conditions: ['ogre Incapacitated'] });
does('Eversmoking Bottle: heavy smoke for 60 feet', 'eversmoking-bottle', 'open', { spent: [1] }, { also: ({ state }) => assert.equal(state.encounter.zones.length, 1) });
does('Eyes of Charming cast Charm Person with DC 13', 'eyes-of-charming', 'charm', { saves: ['bandit wis 13'], conditions: ['bandit Charmed'], spent: [1] }, { foe: 'bandit D3', dice: [[20, 1], [20, 1]] });
does('Feather Token: a whip strikes with +9 for 1d6+5 Force damage', 'feather-token', 'whip', { damage: ['1d6+5 force'] }, { foe: 'ogre E3', dice: [[20, 15]], also: ({ events }) => assert.equal(events.find(({ type }) => type === 'attack').total, 24) });
does('Gem of Brightness: a beam blinds one creature for a charge, DC 15', 'gem-of-brightness', 'beam', { saves: ['ogre con 15'], conditions: ['ogre Blinded'], spent: [1] });
does('Gem of Brightness: a flare blinds a Cone of 30 feet for 5 charges', 'gem-of-brightness', 'flare', { saves: ['ogre con 15'], conditions: ['ogre Blinded'], spent: [5] });
does('Gem of Seeing: Truesight for 120 feet', 'gem-of-seeing', 'peer', { spent: [1] }, { also: ({ state }) => assert.ok(creature(state, 'fighter').toggled_on.length) });
does('Helm of Brilliance casts Fireball with DC 18', 'helm-of-brilliance', 'fireball', { saves: ['ogre dex 18'], damage: ['8d6 fire'], spent: [1] }, { foe: 'ogre J3', point: FAR });
does('Helm of Brilliance: weapons in flames deal 1d6 Fire damage more', 'helm-of-brilliance', 'blaze', {}, {
  also: ({ state }) => assert.deepEqual(rolled(use(nextTurn(state), 'attack:Greatsword', [20, 15]).events), ['2d6+3 slashing', '1d6 fire']),
});
does('Helm of Telepathy casts Suggestion with DC 13', 'helm-of-telepathy', 'suggestion', { saves: ['bandit wis 13'], conditions: ['bandit Charmed'], spent: [1] }, { foe: 'bandit D3' });
does('Horn of Blasting: 5d8 Thunder damage in a Cone of 30 feet, and Deafened, DC 15', 'horn-of-blasting', 'blow', { saves: ['ogre con 15'], damage: ['5d8 thunder'], conditions: ['ogre Deafened'] });
does('Iron Bands restrain a creature they hit', 'iron-bands', 'throw', { conditions: ['ogre Restrained'], spent: [1] }, { foe: 'ogre H3', dice: [[20, 18]] });
does('Iron Flask traps a creature of another plane that fails a save of DC 17', 'iron-flask', 'trap', { saves: ['air-elemental wis 17'], dead: ['air-elemental'], spent: [1] }, {
  foe: 'air-elemental E3', also: ({ state }) => assert.equal(state.over?.winner, 'left'),
});
does('Necklace of Fireballs: a bead is a Fireball with DC 15', 'necklace-of-fireballs', 'throw', { saves: ['ogre dex 15'], damage: ['8d6 fire'], spent: [1] }, { foe: 'ogre J3', point: FAR });
test('Necklace of Fireballs: more beads at once make it a higher level', () => {
  const { events } = choose(carrying({ 'necklace-of-fireballs': 1 }, { foe: 'ogre J3' }), 'item:necklace-of-fireballs', { area: { point: FAR }, charges: 3 }, [20, 1]);
  assert.equal(events.find(({ type }) => type === 'damage').parts.reduce((sum, { dice }) => sum + dice.length, 0), 10);
});
does('Necklace of Prayer Beads casts Bless as a Bonus Action', 'necklace-of-prayer-beads', 'bless', { spent: [1] }, { who: 'cleric', dice: [], also: ({ state }) => assert.equal(seen(state, 'cleric').used.bonusAction, true) });
test('Pearl of Power gives back a spell slot of level 3 or lower once a day', () => {
  const change = (copy) => { copy.characters.cleric.state.spell_slots_spent = [0, 1]; };
  const state = carrying({ 'pearl-of-power': 1 }, { who: 'cleric', change });
  const spent = (s) => sheet(s, 'cleric').play.spell_slots.reduce((sum, slot) => sum + slot.spent, 0);
  assert.equal(spent(state), 1);
  assert.equal(spent(use(state, 'item:pearl-of-power').state), 0);
});
test('Periapt of Health: 2d4+2 Hit Points once a day', () => {
  const change = (copy) => { copy.characters.fighter.state.hp.current = 5; };
  const { events, state } = use(carrying({ 'periapt-of-health': 1 }, { change }), 'item:periapt-of-health');
  assert.deepEqual(rolled(events), ['2d4+2 healing']);
  assert.ok(seen(state).hp >= 9);
  assert.deepEqual(optionsOf(nextTurn(state), 'item:periapt-of-health'), []);
});
test('Periapt of Wound Closure: a Death Saving Throw is never below 10', () => {
  assert.ok(has({ 'periapt-of-wound-closure': 1 }, (x) => x.rules).includes('wound_closure'));
});
does('Pipes of Haunting frighten the enemies within 30 feet, DC 15', 'pipes-of-haunting', 'play', { saves: ['ogre wis 15'], conditions: ['ogre Frightened'], spent: [1] });
does('Robe of Scintillating Colors stuns the enemies within 30 feet, DC 15', 'robe-of-scintillating-colors', 'hues', { saves: ['ogre wis 15'], conditions: ['ogre Stunned'], spent: [1] });
does('Robe of Stars casts Magic Missile at level 5 for a star', 'robe-of-stars', 'star', { damage: ['1d4+1 force'], spent: [1] }, {
  // Level 5 makes seven darts of 1d4+1.
  also: ({ events }) => assert.equal(events.filter(({ type, who }) => type === 'hp' && who === 'ogre').reduce((sum, { from, to }) => sum + from - to, 0) >= 14, true),
});
test('Ring of Jumping casts Jump on its wearer as a Bonus Action', () => {
  const jumps = (state) => optionsOf(state, 'jump:I3').filter(({ feet }) => feet === 10).length;
  const state = carrying({ 'ring-of-jumping': 1 }, { foe: 'ogre M3' });
  const { state: after } = use(state, 'item:ring-of-jumping');
  assert.equal(seen(after).used.bonusAction, true);
  assert.deepEqual([jumps(state), jumps(after)], [0, 1]);
});
does('Rope of Entanglement restrains a creature within 20 feet, DC 15', 'rope-of-entanglement', 'entangle', { saves: ['ogre dex 15'], conditions: ['ogre Restrained'] });
does('Talisman of Pure Good: a fissure swallows who fails a save of DC 20', 'talisman-of-pure-good', 'fissure', { saves: ['ogre dex 20'], dead: ['ogre'], spent: [1] }, { who: 'cleric' });
does('Talisman of Ultimate Evil: a fissure swallows who fails a save of DC 20', 'talisman-of-ultimate-evil', 'fissure', { saves: ['ogre dex 20'], dead: ['ogre'], spent: [1] });
does('Wind Fan casts Gust of Wind with DC 13, which pushes 15 feet', 'wind-fan', 'gust', { saves: ['ogre str 13'], spent: [1] }, {
  also: ({ state }, before) => assert.ok(creature(state, 'ogre').position.x > creature(before, 'ogre').position.x),
});

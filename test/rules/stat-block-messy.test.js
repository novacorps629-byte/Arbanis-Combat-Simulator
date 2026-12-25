// Text that a first version of the reader misread without saying so, or refused: whole made-up
// creatures the way wikis, books and home-made stat blocks write them. What matters is that whatever
// the reader doesn't use is named. No campaign material.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readStatBlock } from '../../src/rules/stat-block.js';
import { readEffects } from '../../src/rules/stat-block-effects.js';

const spell = (id) => [id, { id, name: id.split('-').map((word) => word[0].toUpperCase() + word.slice(1)).join(' ') }];
const CATALOG = { spells: Object.fromEntries(['fire-bolt', 'light', 'mage-hand', 'detect-magic', 'mage-armor', 'magic-missile', 'shield', 'misty-step', 'suggestion', 'cone-of-cold', 'fireball', 'slow'].map(spell)) };

const SHALE_WYRM = `
Shale Wyrm
Huge dragon, chaotic evil
Armor Class: 19 (natural armor)
Hit Points: 256 (19d12 + 133)
Speed: 40 ft., climb 40 ft., fly 80 ft.
STR
27 (+8)
DEX
10 (+0)
CON
25 (+7)
INT
16 (+3)
WIS
13 (+1)
CHA
21 (+5)
Saving Throws Dex +6, Con +13, Wis +7, Cha +11
Skills Perception +13, Stealth +6
Damage Immunities fire
Senses blindsight 60 ft., darkvision 120 ft., passive Perception 23
Languages Common, Draconic
Challenge 17 (18,000 XP)
Legendary Resistance (3/Day). If the dragon fails a saving throw, it can choose to succeed instead.
Actions
Multiattack. The dragon can use its Frightful Presence. It then makes three attacks: one with its bite and two with its claws.
Bite. Melee Weapon Attack: +14 to hit, reach 10 ft., one target. Hit: 19 (2d10 + 8) piercing damage plus 7 (2d6) fire damage.
Claw. Melee Weapon Attack: +14 to hit, reach 5 ft., one target. Hit: 15 (2d6 + 8) slashing damage.
Tail. Melee Weapon Attack: +14 to hit, reach 15 ft., one target. Hit: 17 (2d8 + 8) bludgeoning damage.
Frightful Presence. Each creature of the dragon's choice that is within 120 feet of the dragon and aware of it must succeed on a DC 19 Wisdom saving throw or become frightened for 1 minute. A creature can repeat the saving throw at the end of each of its turns, ending the effect on itself on a success. If a creature's saving throw is successful or the effect ends for it, the creature is immune to the dragon's Frightful Presence for the next 24 hours.
Breath Weapons (Recharge 5-6). The dragon uses one of the following breath weapons.
Fire Breath. The dragon exhales fire in a 60-foot cone. Each creature in that area must make a DC 21 Dexterity saving throw, taking 63 (18d6) fire damage on a failed save, or half as much damage on a successful one.
Sleep Breath. The dragon exhales sleep gas in a 90-foot cone. Each creature in that area must succeed on a DC 18 Constitution saving throw or fall unconscious for 10 minutes. This effect ends for a creature if the creature takes damage or someone uses an action to wake it.
Legendary Actions
The dragon can take 3 legendary actions, choosing from the options below. Only one legendary action option can be used at a time and only at the end of another creature's turn.
Detect. The dragon makes a Wisdom (Perception) check.
Tail Attack. The dragon makes a tail attack.
`;

const HOLLOW_KNIGHT = `
Hollow Knight
Medium humanoid (human), any non-good alignment
Armor Class 18 (plate)
Hit Points 52 (8d8 + 16)
Speed 30 ft.
| STR | DEX | CON | INT | WIS | CHA |
|:---:|:---:|:---:|:---:|:---:|:---:|
| 16 (+3) | 11 (+0) | 14 (+2) | 11 (+0) | 11 (+0) | 15 (+2) |
Saving Throws Con +4, Wis +2
Senses passive Perception 10
Languages any one language (usually Common)
Challenge 3 (700 XP)
Brave. The knight has advantage on saving throws against being frightened.
Charge. If the knight moves at least 20 feet straight toward a target and then hits it with a greatsword attack on the same turn, the target takes an extra 9 (2d8) slashing damage. If the target is a creature, it must succeed on a DC 13 Strength saving throw or be knocked prone.
ACTIONS
Multiattack. The knight makes two melee attacks.
Greatsword. Melee Weapon Attack: +5 to hit, reach 5 ft., one target. Hit: 10 (2d6 + 3) magical slashing damage.
Heavy Crossbow. Ranged Weapon Attack: +2 to hit, range 100/400 ft., one target. Hit: 5 (1d10) piercing damage.
Leadership (Recharges after a Short or Long Rest). For 1 minute, the knight can utter a special command.
Dread Gaze (Recharges after a Short or Long Rest). One creature within 60 feet must make a DC 12 Wisdom saving throw, taking 10d6 psychic damage on a failed save, or half as much damage on a successful one.
REACTIONS
Parry. The knight adds 2 to its AC against one melee attack that would hit it. To do so, the knight must see the attacker and be wielding a melee weapon.
Rebuke. When a creature hits the knight, that creature must make a DC 12 Dexterity saving throw, taking 5 (1d10) fire damage on a failed save.
`;

const MARSH_ORACLE = `
Marsh Oracle
Medium humanoid (elf), neutral
Armor Class 12 (15 with mage armor)
Hit Points 40 (9d8)
Speed 30 ft. (40 ft. in water)
STR DEX CON INT WIS CHA
9 (-1) 14 (+2) 11 (+0) 17 (+3) 12 (+1) 11 (+0)
Damage Resistances cold; bludgeoning, piercing, and slashing from nonmagical attacks
Damage Immunities poison
Condition Immunities poisoned, exhaustion
Senses darkvision 60 ft., passive Perception 11
Languages Common, Elvish
Challenge ½ (100 XP)
Spellcasting. The oracle is a 9th-level spellcaster. Its spellcasting ability is Intelligence (spell save DC 14, +6 to hit with spell attacks). The oracle has the following wizard spells prepared:
Cantrips (at will): fire bolt, light, mage hand
1st level (4 slots): detect magic, mage armor, magic missile, shield
2nd level (3 slots): misty step, suggestion
1st-5th level (2 5th-level slots): cone of cold, fireball
Actions
Dagger. Melee or Ranged Weapon Attack: +5 to hit, reach 5 ft. or range 20/60 ft., one target. Hit: 4 (1d4 + 2) piercing damage.
Quarterstaff. Melee Weapon Attack: +2 to hit, reach 5 ft., one target. Hit: 2 (1d6 - 1) bludgeoning damage, or 3 (1d8 - 1) bludgeoning damage if used with two hands.
Eye rays. The oracle shoots a ray. The target must make a DC 14 Constitution saving throw or be paralyzed for 1 minute.
Venom Fang. Melee Weapon Attack: +5 to hit, reach 5 ft., one creature. Hit: 4 (1d4 + 2) piercing damage, and the target must make a DC 11 Constitution saving throw, taking 9 (2d8) poison damage on a failed save, or half as much damage on a successful one.
Shock Ring. Each creature within 10 feet of the oracle must make a DC 14 Constitution saving throw, taking 18 (4d8) thunder damage on a failed save, or half as much damage on a successful one.
`;

const GLASS_STALKER = `
Glass Stalker
Large Aberration, Neutral Evil
AC 16 Initiative +3 (13)
HP 95 (10d10 + 40)
Speed 40 ft.
Str 18 +4 +4 Dex 16 +3 +6 Con 18 +4 +7
Int 8 -1 -1 Wis 12 +1 +1 Cha 10 +0 +0
Senses Darkvision 60 ft.; Passive Perception 11
Languages Deep Speech
CR 6 (XP 2,300; PB +3)
Actions
Multiattack. The stalker makes two Slash attacks and uses Terrify.
Slash. Melee Attack Roll: +7, reach 5 ft. Hit: 13 (2d8 + 4) Slashing damage. If the target is a Large or smaller creature, it has the Grappled condition (escape DC 14).
Terrify. Wisdom Saving Throw: DC 14, each creature in a 30-foot Emanation originating from the stalker. Failure: The target has the Frightened condition and repeats the save at the end of each of its turns, ending the effect on itself on a success. After 1 minute, it succeeds automatically.
Shard Prison (Recharge 6). Dexterity Saving Throw: DC 15, one creature within 60 feet. Failure: 22 (4d10) Piercing damage, and the target has the Restrained condition and ages 1d10 years. Success: Half damage.
Mind Rot. Intelligence Saving Throw: DC 15, one creature within 60 feet. Failure: The target has the Stunned condition until it finishes a Long Rest.
Bonus Actions
Tail Whip. Melee Attack Roll: +7, reach 10 ft. Hit: 8 (1d8 + 4) Bludgeoning damage, and the target loses its shadow.
`;

const GOBLIN_SHAMAN = `
**Goblin Shaman, Greater**
*Small humanoid (goblinoid), neutral evil*
___
- **Armor Class** 13 (leather armor)
- **Hit Points** 27 (6d6 + 6)
- **Speed** 30 ft.
___
|STR|DEX|CON|INT|WIS|CHA|
|:---:|:---:|:---:|:---:|:---:|:---:|
|8 (-1)|14 (+2)|12 (+1)|10 (+0)|15 (+2)|10 (+0)|
___
- **Skills** Stealth +6
- **Senses** darkvision 60 ft., passive Perception 12
- **Languages** Common, Goblin
- **Challenge** 2 (450 XP)
___
***Nimble Escape.*** The goblin can take the Disengage or Hide action as a bonus action on each of its turns.
***Death Throes.*** When the goblin dies, it explodes, and each creature within 10 feet of it must make a DC 11 Dexterity saving throw, taking 7 (2d6) fire damage on a failed save, or half as much damage on a successful one.
***Stench.*** Any creature that starts its turn within 5 feet of the goblin must succeed on a DC 10 Constitution saving throw or be poisoned until the start of its next turn.
### Actions
***Multiattack.*** The goblin makes two attacks with its hooked staff or uses Hex Bolt twice.
***Hooked Staff.*** *Melee Weapon Attack:* +4 to hit, reach 5 ft., one target. *Hit:* 5 (1d6 + 2) bludgeoning damage, and the target is grappled (escape DC 12). Until this grapple ends, the target is restrained, and the goblin can't use its staff on another target.
***Hex Bolt.*** *Ranged Spell Attack:* +4 to hit, range 60 ft., one target. *Hit:* 9 (2d8) necrotic damage. If the target is a creature, it must succeed on a DC 12 Strength saving throw or be knocked prone.
***Thunder Clap (Recharge 5-6).*** The goblin claps. Each creature in a 20-foot radius of it must make a DC 12 Constitution saving throw. On a failed save, a creature takes 10 (3d6) thunder damage and is pushed 10 feet away from the goblin and is deafened for 1 minute. On a successful save, the creature takes half as much damage and isn't pushed.
***Acid Line (Recharge 6).*** The goblin spits acid in a line that is 30 feet long and 5 feet wide. Each creature in that line must make a DC 12 Dexterity saving throw, taking 14 (4d6) acid damage on a failed save, or half as much damage on a successful one.
`;

const TWIN_BLADE_CAPTAIN = `
TWIN BLADE CAPTAIN
Medium Humanoid, Any Alignment
Armor Class 15 (studded leather)
Hit Points 65 (10d8 + 20)
Speed 30 ft.
STR 15 (+2) DEX 16 (+3) CON 14 (+2) INT 14 (+2) WIS 11 (+0) CHA 14 (+2)
Saving Throws Str +4, Dex +5, Wis +2
Skills Athletics +4, Deception +4
Senses passive Perception 10
Languages any two languages
Challenge 2 (450 XP)
Proficiency Bonus +2
Actions
Multiattack. The captain makes three melee attacks: two with its scimitar and one with its dagger. Or the captain makes two ranged attacks with its daggers.
Scimitar. Melee Weapon Attack: +5 to hit, reach 5 ft., one target. Hit: 6 (1d6 + 3) slashing damage.
Dagger. Melee or Ranged Weapon Attack: +5 to hit, reach 5 ft. or range 20/60 ft., one target. Hit: 5 (1d4 + 3) piercing damage.
Longsword. Melee Weapon Attack: +5 to hit, reach 5 ft., one target. Hit: 7 (1d8 + 3) slashing damage, or 8 (1d10 + 3) slashing damage if used with two hands.
Reactions
Parry. The captain adds 2 to its AC against one melee attack that would hit it. To do so, the captain must see the attacker and be wielding a melee weapon.
`;

const BOG_THING = `
Bog Thing
Large Plant, Unaligned
AC 15 Initiative +3 (13)
HP 95 (10d10 + 40)
Speed 40 ft.
Mod Save
Str	18	+4	+4
Dex	16	+3	+3
Con	18	+4	+4
Int	5	-3	-3
Wis	10	+0	+0
Cha	5	-3	-3
Senses Blindsight 60 ft.; Passive Perception 10
Languages None
CR 5 (XP 1,800; PB +3)
Actions
Multiattack. The thing makes one Lash attack, and it uses Drag or Choke.
Lash. Melee Attack Roll: +7 (with Advantage if it is raining), reach 10 ft. Hit: 13 (2d8 + 4) damage.
Drag. Strength Saving Throw: DC 15, one creature within 30 feet. Failure: The target is pulled 20 feet toward the thing.
Choke. Constitution Saving Throw: DC 15, one creature Grappled by the thing. Failure: 14 (4d6) Bludgeoning damage, and the target has the Poisoned condition for 1 minute. The target repeats the save at the end of each of its turns, ending the effect on itself on a success. Success: Half damage only.
Bonus Actions
Fade. The thing takes the Hide action.
Reactions
Thorns. Trigger: A creature hits the thing. Response: Dexterity Saving Throw: DC 15, the triggering creature. Failure: 5 (1d10) Piercing damage.
Regional Effects
The swamp smells odd.
`;

const read = (text) => readStatBlock(text, CATALOG);
const find = ({ monster }, name) => ['traits', 'actions', 'bonus_actions', 'reactions'].flatMap((section) => monster[section] ?? []).find((x) => x.name.startsWith(name));
/** Why an ability, or a part of it, is unfinished. */
const why = ({ unfinished }, name) => unfinished.filter((x) => x.name.startsWith(name)).map(({ reason }) => reason).join(' ');
const says = ({ doubtful }, words) => assert.ok(doubtful.some((x) => words.test(x)), `${words} isn't in ${JSON.stringify(doubtful)}`);

test('a 2014 dragon: headers with colons, breath weapons that recharge, and fear and sleep that end', () => {
  const wyrm = read(SHALE_WYRM);
  assert.equal(wyrm.ok, true);
  assert.equal(wyrm.monster.armor_class, 19);
  assert.equal(wyrm.monster.hit_points, 256);
  assert.deepEqual(wyrm.monster.speed, { walk: 40, climb: 40, fly: 80 });
  assert.equal(wyrm.monster.multiattack, 3);
  // "Breath Weapons (Recharge 5-6)" is about the breaths after it: without it they'd be ready every turn.
  assert.equal(find(wyrm, 'Fire Breath').recharge, '5\u20136');
  assert.equal(find(wyrm, 'Sleep Breath').recharge, '5\u20136');
  says(wyrm, /share one recharge/);
  const fear = find(wyrm, 'Frightful Presence').save;
  assert.deepEqual(fear.area, { shape: 'emanation', size: 120, width: 5 });
  assert.deepEqual(fear.effects, [{ immune: true, conditions: ['frightened'], until: 'minute', repeats: 'turn' }]);
  // Nothing in the engine ends after 10 minutes, so the condition isn't kept: it would never end.
  const sleep = find(wyrm, 'Sleep Breath');
  if (sleep.save.conditions?.length) assert.ok(sleep.save.effects.every(({ until, repeats }) => until || repeats));
  else assert.match(why(wyrm, 'Sleep Breath'), /unconscious/i);
});

test('a 2014 knight: a table of abilities, two melee attacks without names, and what comes back after a rest', () => {
  const knight = read(HOLLOW_KNIGHT);
  assert.equal(knight.ok, true);
  assert.deepEqual(knight.monster.abilities, { str: 16, dex: 11, con: 14, int: 11, wis: 11, cha: 15 });
  assert.equal(knight.monster.multiattack, 2);
  assert.match(find(knight, 'Multiattack').text, /two melee attacks, using Greatsword/);
  assert.equal(find(knight, 'Greatsword').attack.damage[0].type, 'slashing');
  assert.equal(find(knight, 'Leadership').per_day, 1);
  assert.equal(find(knight, 'Dread Gaze').per_day, 1);
  // "10d6 psychic damage" without its average isn't damage that the reader knows, and it says so.
  assert.match(why(knight, 'Dread Gaze'), /10d6/);
  assert.equal(find(knight, 'Parry').parry, 2);
  // Kept as a saving throw, it would be something to do on its own turn.
  assert.equal(find(knight, 'Rebuke').save, undefined);
  assert.ok(why(knight, 'Rebuke'));
});

test('a 2014 caster: two armor classes, a speed for water, slots, and names in small letters', () => {
  const oracle = read(MARSH_ORACLE);
  assert.equal(oracle.ok, true);
  assert.equal(oracle.monster.armor_class, 12);
  says(oracle, /mage armor/i);
  assert.equal(oracle.monster.speed.walk, 30);
  says(oracle, /40 ft/);
  assert.equal(oracle.monster.cr, '1/2');
  const cast = Object.fromEntries(find(oracle, 'Spellcasting').casts.spells.map((x) => [x.spell, x]));
  assert.equal(cast.fireball.level, 5);
  assert.equal(cast.fireball.per_day, 2);
  assert.equal(cast['magic-missile'].per_day, 4);
  says(oracle, /share those slots/);
  assert.equal(find(oracle, 'Quarterstaff').attack.damage.length, 1);
  // Its name is in small letters, and its ray isn't part of the staff's attack.
  assert.deepEqual(find(oracle, 'Eye rays').save.effects, [{ conditions: ['paralyzed'], until: 'minute' }]);
  // A save for more damage in an attack is named, whatever is made of it.
  assert.match(why(oracle, 'Venom Fang'), /poison damage/);
  assert.equal(find(oracle, 'Venom Fang').attack.damage.length, 1);
  // Each creature within 10 feet, not one of them.
  assert.deepEqual(find(oracle, 'Shock Ring').save.area, { shape: 'emanation', size: 10, width: 5 });
});

test('a home-made 2024 creature: what a hit does besides damage works or is named', () => {
  const stalker = read(GLASS_STALKER);
  assert.deepEqual(find(stalker, 'Slash').attack.on_hit, [{ max_size: 'large', conditions: ['grappled'], escape_dc: 14 }]);
  assert.equal(why(stalker, 'Slash'), '');
  assert.deepEqual(find(stalker, 'Terrify').save.effects, [{ conditions: ['frightened'], until: 'minute', repeats: 'turn' }]);
  // No end is given for the first, and the engine has none for the second.
  assert.deepEqual(find(stalker, 'Shard Prison').save.conditions ?? [], []);
  assert.match(why(stalker, 'Shard Prison'), /ages 1d10 years\. Restrained condition, without an end/);
  assert.deepEqual(find(stalker, 'Mind Rot').save.conditions ?? [], []);
  assert.match(why(stalker, 'Mind Rot'), /Stunned/);
  assert.match(why(stalker, 'Tail Whip'), /loses its shadow/);
});

test('a creature from a wiki, in bullets and bold: bursts, stenches, circles and lines around it', () => {
  const shaman = read(GOBLIN_SHAMAN);
  assert.equal(shaman.ok, true);
  assert.equal(shaman.monster.armor_class, 13);
  const burst = find(shaman, 'Death Throes');
  assert.equal(burst.trigger, 'death');
  assert.deepEqual(burst.save.area, { shape: 'emanation', size: 10, width: 5 });
  assert.equal(why(shaman, 'Death Throes'), '');
  const stench = find(shaman, 'Stench');
  assert.equal(stench.trigger, 'turn_start');
  assert.equal(stench.save.effects[0].until, 'start_of_its');
  assert.deepEqual(find(shaman, 'Hooked Staff').attack.on_hit, [{ conditions: ['grappled', 'restrained'], escape_dc: 12 }]);
  assert.match(why(shaman, 'Hooked Staff'), /another target/);
  assert.deepEqual(find(shaman, 'Hex Bolt').attack.on_hit, [{ save: { ability: 'str', dc: 12 }, conditions: ['prone'] }]);
  const clap = find(shaman, 'Thunder Clap').save;
  assert.deepEqual(clap.area, { shape: 'emanation', size: 20, width: 5 });
  assert.equal(clap.damage[0].dice, '3d6');
  assert.equal(clap.on_success, 'half');
  assert.deepEqual(clap.effects, [{ push: 10 }, { conditions: ['deafened'], until: 'minute' }]);
  assert.deepEqual(find(shaman, 'Acid Line').save.area, { shape: 'line', size: 30, width: 5 });
  assert.equal(why(shaman, 'Acid Line'), '');
});

test('a name in capitals, and a Multiattack with a second way to do it', () => {
  const captain = read(TWIN_BLADE_CAPTAIN);
  assert.equal(captain.ok, true);
  assert.equal(captain.monster.name, 'Twin Blade Captain');
  assert.equal(captain.monster.multiattack, 3);
  assert.equal(find(captain, 'Longsword').attack.damage[0].dice, '1d8');
  assert.equal(find(captain, 'Parry').parry, 2);
});

test('damage without a type, Advantage in the rain and regional effects are named, not dropped', () => {
  const thing = read(BOG_THING);
  assert.equal(thing.ok, true);
  assert.deepEqual(find(thing, 'Lash').attack.damage, []);
  assert.match(why(thing, 'Lash'), /raining/);
  assert.match(why(thing, 'Lash'), /damage couldn't be read/);
  assert.deepEqual(find(thing, 'Drag').save.effects, [{ pull: 20 }]);
  const choke = find(thing, 'Choke').save;
  assert.deepEqual(choke.targets, { conditions: ['grappled'], mine: true });
  assert.deepEqual(choke.effects, [{ conditions: ['poisoned'], until: 'minute', repeats: 'turn' }]);
  assert.equal(find(thing, 'Thorns').save, undefined);
});

const plain = (extra) => `
Test Beast
Large Beast, Unaligned
AC 12 Initiative +0 (10)
HP 30 (4d10 + 8)
Speed 30 ft.
Str 16 +3 +3 Dex 10 +0 +0 Con 14 +2 +2
Int 2 -4 -4 Wis 10 +0 +0 Cha 5 -3 -3
Senses Passive Perception 10
Languages None
CR 1 (XP 200; PB +2)
${extra}`;

test('traits: a save that nothing sets off, an aura that does more, and the end of an attack\'s line', () => {
  const beast = read(plain(`Traits
Curse of Ages. Wisdom Saving Throw: DC 12, one creature that annoys the beast. Failure: The target has the Poisoned condition for 1 minute.
Fire Aura. At the end of each of the beast's turns, each creature in a 10-foot Emanation originating from the beast takes 5 (1d10) Fire damage. Creatures and flammable objects in the Emanation start burning.
Fire Form. The beast can move through a space as narrow as 1 inch without expending extra movement to do so, and it can enter a creature's space and stop there. The first time it enters a creature's space on a turn, that creature takes 5 (1d10) Fire damage.
Actions
Bite. Melee Attack Roll: +5, reach 5 ft. Hit: 7 (1d8 + 3)
Piercing damage. If the target is a Medium or smaller creature, it has the Prone condition.
Hush. Constitution Saving Throw: DC 12, one creature within 30 feet. Failure: 7 (2d6) Psychic damage, and the target can't cast spells until the start of its next turn.`));
  assert.equal(find(beast, 'Curse of Ages').save, undefined);
  assert.ok(why(beast, 'Curse of Ages'));
  assert.equal(find(beast, 'Fire Aura').aura.size, 10);
  assert.match(why(beast, 'Fire Aura'), /start burning/);
  assert.deepEqual(find(beast, 'Fire Form').entering, { dice: '1d10', type: 'fire' });
  assert.deepEqual(find(beast, 'Bite').attack.on_hit, [{ max_size: 'medium', conditions: ['prone'] }]);
  assert.match(why(beast, 'Hush'), /can't cast/);
  assert.deepEqual(beast.doubtful, []);
});

test('abilities that take turns, one use for all of them, and a Multiattack that casts', () => {
  const beast = read(plain(`Actions
Multiattack. The beast makes two Bite attacks. It can replace one attack with a use of Spellcasting to cast Slow.
Bite. Melee Attack Roll: +5, reach 5 ft. Hit: 7 (1d8 + 3) Piercing damage.
Roar (3/Day). Whenever it roars, the roar has a different effect (the sequence resets when it takes a Long Rest):
First Roar. Wisdom Saving Throw: DC 12, each enemy in a 60-foot Emanation originating from the beast. Failure: The target has the Frightened condition for 1 minute.
Second Roar. Constitution Saving Throw: DC 12, each enemy in a 60-foot Emanation originating from the beast. Failure: 9 (2d8) Thunder damage. Success: Half damage only.`));
  assert.deepEqual(find(beast, 'First Roar').sequence, { of: 'Roar (3/Day)', n: 1 });
  assert.deepEqual(find(beast, 'Second Roar').sequence, { of: 'Roar (3/Day)', n: 2 });
  assert.equal(find(beast, 'Multiattack').casts, undefined);
});

test('two creatures in one text, and a kind of creature that the rules don\'t have, are said to be doubtful', () => {
  says(read(`${plain('Actions\nBite. Melee Attack Roll: +5, reach 5 ft. Hit: 7 (1d8 + 3) Piercing damage.')}\nOther Beast\nMedium Beast, Unaligned\nAC 11\nHP 9 (2d8)`), /creature/i);
  says(read(plain('').replace('Large Beast', 'Large Gloomkin')), /Gloomkin/);
});

test('a condition without an end that is understood is never kept', () => {
  for (const said of [
    'The target has the Stunned condition until the moon rises.',
    'The target has the Restrained condition.',
    'The target has the Paralyzed condition for 8 hours.',
    'The target has the Poisoned condition until it drinks wine.',
  ]) {
    const { effects, left } = readEffects(said);
    assert.deepEqual(effects, [], said);
    assert.match(left, /condition/, said);
  }
  assert.deepEqual(readEffects('The target has the Stunned condition until the end of its next turn.'), { effects: [{ conditions: ['stunned'], until: 'end_of_its' }], left: '' });
});

const ONE_LINE = `Fen Walker
Medium Fiend (Demon), Neutral Evil

AC 14 (natural armor) · Initiative +3 (13) · HP 65 (10d8 + 20) · Speed 30 ft.

Str\tDex\tCon\tInt\tWis\tCha
14 (+2)\t16 (+3)\t14 (+2)\t8 (−1)\t13 (+1)\t14 (+2)

Skills Deception +4, Stealth +7
Resistances Cold, Fire, Lightning
Immunities Poison; Exhaustion, Poisoned
Senses Darkvision 120 ft., Passive Perception 11
Languages Abyssal
CR 3 (XP 700; PB +2)

Actions

Multiattack. The walker makes two Hook attacks.

Hook. Melee Attack Roll: +5, reach 10 ft. Hit: 7 (1d8 + 3) Slashing damage plus 4 (1d8) Psychic damage.

Lost? (Recharge 5–6). Wisdom Saving Throw: DC 12, one creature within 30 feet. Failure: 9 (2d8) Psychic damage, and the target hums until dawn.

Long Grip (Night Only). Wisdom Saving Throw: DC 12, one Incapacitated creature the walker has touched for 1 minute. Failure: The target follows it home.

One walker is a Moderate fight for four 3rd-level characters, and two are a High one.
`;

test('several numbers on one line are all read, whatever is between them', () => {
  const lines = [
    'AC 14 (natural armor) · Initiative +3 (13) · HP 65 (10d8 + 20) · Speed 30 ft., Fly 60 ft. (hover)',
    'AC 14 (natural armor) | Initiative +3 (13) | HP 65 (10d8 + 20) | Speed 30 ft., Fly 60 ft. (hover)',
    'AC 14 (natural armor), Initiative +3 (13), HP 65 (10d8 + 20), Speed 30 ft., Fly 60 ft. (hover)',
    'AC 14 (natural armor); Initiative +3 (13); HP 65 (10d8 + 20); Speed 30 ft., Fly 60 ft. (hover)',
    'AC 14 (natural armor) Initiative +3 (13) HP 65 (10d8 + 20) Speed 30 ft., Fly 60 ft. (hover)',
    '**AC** 14 (natural armor) • **Initiative** +3 (13) • **HP** 65 (10d8 + 20) • **Speed** 30 ft., Fly 60 ft. (hover)',
    'Speed 30 ft., Fly 60 ft. (hover) · HP 65 (10d8 + 20) · AC 14 (natural armor) · Initiative +3 (13)',
  ];
  for (const line of lines) {
    const { monster, doubtful } = read(ONE_LINE.replace(/^AC 14.*$/m, line));
    assert.ok(monster, `${line}: ${doubtful}`);
    assert.equal(monster.armor_class, 14, line);
    assert.equal(monster.hit_points, 65, line);
    assert.equal(monster.initiative, 3, line);
    assert.equal(monster.speed.walk, 30, line);
    assert.equal(monster.speed.fly, 60, line);
    assert.deepEqual(monster.resistances, ['cold', 'fire', 'lightning'], line);
    assert.deepEqual(monster.condition_immunities, ['exhaustion', 'poisoned'], line);
  }
});

test('a name with a question mark, an ability that takes a minute, and advice after the last ability', () => {
  const beast = read(ONE_LINE);
  assert.deepEqual(beast.monster.actions.map((x) => x.name), ['Multiattack', 'Hook', 'Lost?', 'Long Grip (Night Only)']);
  assert.equal(find(beast, 'Lost?').save.dc, 12);
  assert.match(why(beast, 'Lost?'), /hums until dawn/);
  assert.ok(!why(beast, 'Hook'));
  // It can't happen in a fight, so no fight uses it as a quick save.
  assert.equal(find(beast, 'Long Grip (Night Only)').save, undefined);
  assert.ok(!why(beast, 'Long Grip (Night Only)'));
  assert.doesNotMatch(find(beast, 'Long Grip (Night Only)').text, /Moderate/);
  assert.match(beast.notes.join(), /Moderate fight/);
});

test('a missing number is named, and an effect that lasts a minute is no slow ability', () => {
  assert.deepEqual(read(ONE_LINE.replace(' · Speed 30 ft.', '')).missing, ['speed']);
  assert.deepEqual(read(ONE_LINE.replace(' · Speed 30 ft.', '').replace(/^CR.*$/m, '')).missing, ['speed', 'cr']);
  const scores = read(ONE_LINE.replace(/^Str\t[^\n]*\n.*$/m, 'Str 14, Dex 16, Con 14, Int 8, Wis 13, Cha 14')).monster;
  assert.deepEqual([scores.abilities.str, scores.abilities.int, scores.abilities.cha], [14, 8, 14]);
  const quick = read(ONE_LINE.replace('the target hums until dawn', 'the target has the Frightened condition for 1 minute'));
  assert.ok(find(quick, 'Lost?').save);
});

// Pure unit tests for src/rules/stat-block.js: 2024 layout, 2014 layout, messy pasting,
// broken/incomplete stat blocks, and unusual abilities kept as text and named.
// Uses only made-up and SRD-style creatures (no campaign material).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readStatBlock } from '../../src/rules/stat-block.js';

const MOCK_CATALOG = {
  spells: {
    'fireball': { id: 'fireball', name: 'Fireball' },
    'misty-step': { id: 'misty-step', name: 'Misty Step' },
    'shield': { id: 'shield', name: 'Shield' },
    'counterspell': { id: 'counterspell', name: 'Counterspell' },
    'detect-magic': { id: 'detect-magic', name: 'Detect Magic' },
    'fear': { id: 'fear', name: 'Fear' },
    'acid-arrow': { id: 'acid-arrow', name: 'Acid Arrow' },
    'burning-hands': { id: 'burning-hands', name: 'Burning Hands' },
    'scorching-ray': { id: 'scorching-ray', name: 'Scorching Ray' },
    'hold-person': { id: 'hold-person', name: 'Hold Person' },
    'fire-bolt': { id: 'fire-bolt', name: 'Fire Bolt' },
    'mage-hand': { id: 'mage-hand', name: 'Mage Hand' },
  },
};

test('reads a complete 2024 stat block with attacks, breath, spells, reaction, traits and legendary actions', () => {
  const text = `
Ember Sovereign
Large Dragon, Chaotic Neutral
AC 17 Initiative +5 (15)
HP 136 (16d10 + 48)
Speed 40 ft., Fly 80 ft. (hover)
MOD SAVE MOD SAVE MOD SAVE
Str 19 +4 +4 Dex 14 +2 +5 Con 16 +3 +6
Int 12 +1 +1 Wis 13 +1 +4 Cha 16 +3 +6
Skills Perception +7, Stealth +5
Vulnerabilities Cold
Resistances Lightning
Immunities Fire; Frightened, Poisoned
Gear Crown of Embers
Senses Blindsight 30 ft., Darkvision 120 ft.; Passive Perception 17
Languages Common, Draconic
CR 8 (XP 3,900; PB +3)
Traits
Magic Resistance. The sovereign has Advantage on saving throws against spells and other magical effects.
Legendary Resistance (3/Day, or 4/Day in Lair). If the sovereign fails a saving throw, it can choose to succeed instead.
Ember Veil. Nonmagical flames within 30 feet bend toward the sovereign.
Actions
Multiattack. The sovereign makes two Claw attacks and one Tail attack.
Claw. Melee Attack Roll: +7, reach 5 ft. Hit: 11 (2d6 + 4) Slashing damage plus 3 (1d6) Fire damage.
Tail. Melee Attack Roll: +7, reach 10 ft. Hit: 13 (2d8 + 4) Bludgeoning damage.
Cinder Breath (Recharge 5–6). Dexterity Saving Throw: DC 14, each creature in a 30-foot Cone. Failure: 28 (8d6) Fire damage. Success: Half damage.
Spellcasting. The sovereign casts one of the following spells, requiring no Material components and using Charisma as the spellcasting ability (spell save DC 14, +6 to hit with spell attacks):
At Will: Detect Magic, Scorching Ray (level 3 version)
1/Day Each: Fireball, Fear
Bonus Actions
Misty Step (2/Day). The sovereign casts Misty Step, using the same spellcasting ability as Spellcasting.
Reactions
Parry. Trigger: The sovereign is hit by a melee attack roll while holding a weapon. Response: The sovereign adds 3 to its AC against that attack, possibly causing it to miss.
Legendary Actions
Legendary Action Uses: 3 (4 in Lair). Immediately after another creature's turn, the sovereign can expend a use to take one of the following actions.
Tail Sweep. The sovereign makes one Tail attack.
Dread Word. The sovereign uses Spellcasting to cast Fear. The sovereign can't take this action again until the start of its next turn.
`;
  const res = readStatBlock(text, MOCK_CATALOG);
  assert.equal(res.ok, true);
  assert.equal(res.format, '2024');
  assert.deepEqual(res.doubtful, []);

  const m = res.monster;
  assert.equal(m.id, 'ember-sovereign');
  assert.equal(m.name, 'Ember Sovereign');
  assert.equal(m.size, 'Large');
  assert.equal(m.creature_type, 'Dragon');
  assert.equal(m.alignment, 'Chaotic Neutral');
  assert.equal(m.armor_class, 17);
  assert.equal(m.initiative, 5);
  assert.equal(m.hit_points, 136);
  assert.equal(m.hit_dice, '16d10+48');
  assert.deepEqual(m.speed, { walk: 40, fly: 80 });
  assert.equal(m.hover, true);
  assert.deepEqual(m.abilities, { str: 19, dex: 14, con: 16, int: 12, wis: 13, cha: 16 });
  assert.deepEqual(m.saving_throws, { str: 4, dex: 5, con: 6, int: 1, wis: 4, cha: 6 });
  assert.deepEqual(m.skills, { perception: 7, stealth: 5 });
  assert.deepEqual(m.vulnerabilities, ['cold']);
  assert.deepEqual(m.resistances, ['lightning']);
  assert.deepEqual(m.immunities, ['fire']);
  assert.deepEqual(m.condition_immunities, ['frightened', 'poisoned']);
  assert.equal(m.gear, 'Crown of Embers');
  assert.equal(m.passive_perception, 17);
  assert.equal(m.cr, '8');
  assert.equal(m.xp, 3900);
  assert.equal(m.proficiency_bonus, 3);
  assert.equal(m.multiattack, 3);
  assert.deepEqual(m.legendary_resistance, { uses: 3, in_lair: 4 });
  assert.deepEqual(m.legendary_uses, { uses: 3, in_lair: 4 });

  // Traits: Magic Resistance parsed, Ember Veil kept as text and named unfinished.
  assert.equal(m.traits[0].save_advantage, 'magic');
  assert.equal(m.traits[2].name, 'Ember Veil');
  assert.ok(m.traits[2].text.includes('Nonmagical flames'));
  assert.ok(res.unfinished.some((u) => u.name === 'Ember Veil' && u.section === 'traits'));

  // Attacks & Breath
  const claw = m.actions.find((a) => a.name === 'Claw');
  assert.deepEqual(claw.attack, {
    kind: 'melee',
    bonus: 7,
    reach: 5,
    range: null,
    damage: [
      { average: 11, dice: '2d6', bonus: 4, type: 'slashing' },
      { average: 3, dice: '1d6', bonus: 0, type: 'fire' },
    ],
  });
  const breath = m.actions.find((a) => a.name === 'Cinder Breath');
  assert.equal(breath.recharge, '5–6');
  assert.deepEqual(breath.save, {
    ability: 'dex',
    dc: 14,
    damage: [{ average: 28, dice: '8d6', bonus: 0, type: 'fire' }],
    on_success: 'half',
    conditions: [],
    area: { shape: 'cone', size: 30, width: 5 },
    range: null,
  });

  // Spells
  const casting = m.actions.find((a) => a.name === 'Spellcasting');
  assert.equal(casting.casts.ability, 'cha');
  assert.equal(casting.casts.save_dc, 14);
  assert.equal(casting.casts.attack_bonus, 6);
  assert.deepEqual(casting.casts.spells, [
    { spell: 'detect-magic', level: null, per_day: null, note: '' },
    { spell: 'scorching-ray', level: 3, per_day: null, note: '' },
    { spell: 'fireball', level: null, per_day: 1, note: '' },
    { spell: 'fear', level: null, per_day: 1, note: '' },
  ]);

  // Bonus action daily spell & Parry reaction
  assert.equal(m.bonus_actions[0].per_day, 2);
  assert.equal(m.bonus_actions[0].casts.spells[0].spell, 'misty-step');
  assert.equal(m.reactions[0].parry, 3);

  // Legendary actions
  assert.deepEqual(m.legendary_actions[0].attacks, ['Tail']);
  assert.equal(m.legendary_actions[1].once_per_round, true);
  assert.equal(m.legendary_actions[1].casts.spells[0].spell, 'fear');
});

test('reads Legendary Actions that move, teleport or give back Hit Points, and names what it can\'t read', () => {
  const lines = (text) => {
    const { monster, unfinished } = readStatBlock(`
Dusk Regent
Large Monstrosity, Neutral
AC 15 Initiative +2 (12)
HP 95 (10d10 + 40)
Speed 40 ft., Fly 60 ft.
MOD SAVE MOD SAVE MOD SAVE
Str 18 +4 +4 Dex 14 +2 +2 Con 18 +4 +4
Int 10 +0 +0 Wis 12 +1 +1 Cha 14 +2 +2
Senses Passive Perception 11
Languages Common
CR 6 (XP 2,300; PB +3)
Actions
Claw. Melee Attack Roll: +7, reach 5 ft. Hit: 13 (2d8 + 4) Slashing damage.
Sap Will. Wisdom Saving Throw: DC 13, one creature the regent can see within 30 feet. Failure: 14 (4d6) Psychic damage.
Legendary Actions
Legendary Action Uses: 3. Immediately after another creature's turn, the regent can expend a use to take one of the following actions.
${text}
`, MOCK_CATALOG);
    return { made: monster.legendary_actions, left: unfinished.map(({ name }) => name) };
  };
  const { made, left } = lines(`Prowl. The regent moves up to half its Speed, and it makes one Claw attack.
Slip. The regent moves up to its Speed without provoking Opportunity Attacks.
Blink. The regent teleports up to 30 feet to an unoccupied space it can see.
Feast. The regent uses Sap Will and regains 5 (1d10) Hit Points.
Moon Rite. The regent hums, and the moon hums back.`);
  assert.deepEqual([made[0].deed.do, made[0].deed.share, made[0].attacks], ['move', 0.5, ['Claw']]);
  assert.deepEqual([made[1].deed.share, made[1].deed.safe], [1, true]);
  assert.deepEqual([made[2].deed.do, made[2].deed.feet], ['teleport', 30]);
  assert.deepEqual([made[3].uses, made[3].regains], ['Sap Will', '1d10']);
  assert.ok(left.some((name) => name.startsWith('Moon Rite')));
  assert.ok(!left.some((name) => /Prowl|Slip|Blink|Feast/.test(name)), left.join());
});

test('reads a 2014 stat block safely, flagging 2014-only details without guessing silently', () => {
  const text2014 = `
Cinder Drake
Large dragon, neutral evil
Armor Class 16 (natural armor)
Hit Points 114 (12d10 + 48)
Speed 30 ft., climb 30 ft., fly 60 ft.
STR DEX CON INT WIS CHA
19 (+4) 12 (+1) 18 (+4) 8 (-1) 11 (+0) 14 (+2)
Saving Throws Dex +4, Con +7, Wis +3
Skills Perception +3, Stealth +4
Damage Resistances bludgeoning, piercing, and slashing from nonmagical attacks
Damage Immunities fire
Condition Immunities charmed
Senses darkvision 60 ft., passive Perception 13
Languages Draconic
Challenge 6 (2,300 XP)

Pack Tactics. The drake has advantage on an attack roll against a creature if at least one of the drake's allies is within 5 feet of the creature and the ally isn't incapacitated.
Innate Spellcasting. The drake's innate spellcasting ability is Charisma (spell save DC 13). It can innately cast the following spells, requiring no material components:
At will: fire bolt, mage hand
1/day each: burning hands, Melf's acid arrow

Actions
Multiattack. The drake makes three attacks: one with its bite and two with its claws.
Bite. Melee Weapon Attack: +7 to hit, reach 10 ft., one target. Hit: 15 (2d10 + 4) piercing damage plus 4 (1d8) fire damage.
Claw. Melee Weapon Attack: +7 to hit, reach 5 ft., one target. Hit: 11 (2d6 + 4) slashing damage.
Fire Breath (Recharge 5-6). The drake exhales fire in a 30-foot cone. Each creature in that area must make a DC 15 Dexterity saving throw, taking 28 (8d6) fire damage on a failed save, or half as much damage on a successful one.

Legendary Actions
The drake can take 3 legendary actions, choosing from the options below.
Claw Attack. The drake makes one Claw attack.
Wing Buffet (Costs 2 Actions). The drake beats its wings fiercely.
`;
  const res = readStatBlock(text2014, MOCK_CATALOG);
  assert.equal(res.ok, true);
  assert.equal(res.format, '2014');

  const m = res.monster;
  assert.equal(m.armor_class, 16);
  assert.equal(m.initiative, 1); // derived from Dex 12
  assert.equal(m.hit_points, 114);
  assert.equal(m.hit_dice, '12d10+48');
  assert.deepEqual(m.speed, { walk: 30, climb: 30, fly: 60 });
  assert.deepEqual(m.abilities, { str: 19, dex: 12, con: 18, int: 8, wis: 11, cha: 14 });
  assert.deepEqual(m.saving_throws, { str: 4, dex: 4, con: 7, int: -1, wis: 3, cha: 2 });
  assert.deepEqual(m.immunities, ['fire']);
  assert.deepEqual(m.condition_immunities, ['charmed']);
  // Nonmagical resistance is kept as note and flagged doubtful, NOT blindly treated as full resistance.
  assert.deepEqual(m.resistances, undefined);
  assert.match(m.defenses_note, /nonmagical/i);
  assert.ok(res.doubtful.some((d) => /nonmagical/i.test(d)));

  assert.equal(m.cr, '6');
  assert.equal(m.xp, 2300);
  assert.equal(m.proficiency_bonus, 3);
  assert.equal(m.multiattack, 3);

  // Traits without a "Traits" heading still parsed!
  assert.equal(m.traits[0].pack_tactics, true);
  assert.equal(m.traits[1].casts.ability, 'cha');
  assert.deepEqual(
    m.traits[1].casts.spells.map((s) => [s.spell, s.per_day]),
    [['fire-bolt', null], ['mage-hand', null], ['burning-hands', 1], ['acid-arrow', 1]],
  );

  // 2014 attacks and breath weapon
  const breath = m.actions.find((a) => a.name === 'Fire Breath');
  assert.equal(breath.recharge, '5–6');
  assert.equal(breath.save.ability, 'dex');
  assert.equal(breath.save.dc, 15);
  assert.equal(breath.save.on_success, 'half');
  assert.deepEqual(breath.save.area, { shape: 'cone', size: 30, width: 5 });

  // 2014 2-cost legendary action flagged in doubtful and kept in unfinished
  assert.deepEqual(m.legendary_uses, { uses: 3, in_lair: null });
  assert.ok(res.doubtful.some((d) => /costs 2 actions/i.test(d)));
  assert.ok(res.unfinished.some((u) => u.name === 'Wing Buffet (Costs 2 Actions)'));
});

test('copes with messy pasting: curly quotes, dashes, CRLF, hyphenated line wraps, vertical abilities and missing headings', () => {
  const messy = [
    '## **Bramble\u00A0Stalker**\r',
    '_Medium Plant, Neutral_\r',
    'AC 14   Initiative +2 (12)\r',
    'HP 39 (6d8 + 12)\r',
    'Speed 30 ft.,\r',
    'Climb 20 ft.\r',
    'STR\r',
    '14\r',
    '+2\r',
    '+2\r',
    'DEX\r',
    '15\r',
    '+2\r',
    '+4\r',
    'CON\r',
    '14\r',
    '+2\r',
    '+2\r',
    'INT\r',
    '6\r',
    '−2\r',
    '−2\r',
    'WIS\r',
    '12\r',
    '+1\r',
    '+1\r',
    'CHA\r',
    '7\r',
    '−2\r',
    '−2\r',
    'Immunities Poison;\r',
    'Poisoned\r',
    'Senses Darkvision 60 ft.;\r',
    'Passive Perception 11\r',
    'Languages —\r',
    'CR 2 (XP 450; PB +2)\r',
    '***Thorny Hide.*** Anyone who touches the stalker’s bram-\r',
    'bles feels a sharp sting.\r',
    '***Multiattack.*** The stalker makes two Vine Lash attacks.\r',
    '***Vine Lash.*** Melee Attack Roll: +4, reach 10 ft. Hit: 6 (1d8 + 2) Slash-\r',
    'ing damage.\r',
  ].join('\n');

  const res = readStatBlock(messy, MOCK_CATALOG);
  assert.equal(res.ok, true);
  assert.equal(res.monster.name, 'Bramble Stalker');
  assert.equal(res.monster.armor_class, 14);
  assert.equal(res.monster.hit_points, 39);
  assert.equal(res.monster.hit_dice, '6d8+12');
  assert.deepEqual(res.monster.speed, { walk: 30, climb: 20 });
  assert.deepEqual(res.monster.abilities, { str: 14, dex: 15, con: 14, int: 6, wis: 12, cha: 7 });
  assert.deepEqual(res.monster.saving_throws, { str: 2, dex: 4, con: 2, int: -2, wis: 1, cha: -2 });
  assert.deepEqual(res.monster.immunities, ['poison']);
  assert.deepEqual(res.monster.condition_immunities, ['poisoned']);
  assert.equal(res.monster.languages, 'None');
  assert.equal(res.monster.multiattack, 2);

  // Missing Actions heading rescued Multiattack & Vine Lash and noted it in doubtful!
  assert.ok(res.doubtful.some((d) => /No "Actions" heading/i.test(d)));
  assert.equal(res.monster.actions.length, 2);
  assert.equal(res.monster.actions[1].attack.damage[0].type, 'slashing');
  // PDF hyphenated line break rejoined cleanly
  assert.match(res.monster.traits[0].text, /brambles/);
  assert.ok(res.unfinished.some((u) => u.name === 'Thorny Hide'));
});

test('never guesses silently on broken, incomplete, or inconsistent stat blocks', () => {
  // Completely empty input
  const empty = readStatBlock('   \n  ', MOCK_CATALOG);
  assert.equal(empty.ok, false);
  assert.equal(empty.monster, null);
  assert.ok(empty.doubtful.length > 0);

  // Missing AC, abilities, and CR
  const partial = readStatBlock('Mystery Beast\nMedium Beast, Unaligned\nHP 22 (4d8 + 4)\nSpeed 30 ft.', MOCK_CATALOG);
  assert.equal(partial.ok, false);
  assert.equal(partial.monster, null);
  assert.ok(partial.doubtful.some((d) => /Armor Class/i.test(d)));
  assert.ok(partial.doubtful.some((d) => /Missing ability scores/i.test(d)));
  assert.ok(partial.doubtful.some((d) => /Challenge Rating/i.test(d)));

  // Mismatched HP vs hit dice, bad save bonus, unknown spell, and custom ability
  const quirky = `
Clockwork Riddle
Medium Construct, Unaligned
AC 15 Initiative +1 (11)
HP 50 (6d8 + 12)
Speed 30 ft.
MOD SAVE MOD SAVE MOD SAVE
Str 14 +2 +2 Dex 12 +1 +6 Con 14 +2 +2
Int 10 +0 +0 Wis 10 +0 +0 Cha 8 -1 -1
Senses Passive Perception 10
Languages Common
CR 2 (XP 450; PB +2)
Actions
Gear Slam. Melee Attack Roll: +4, reach 5 ft. Hit: 6 (1d8 + 2) Bludgeoning damage.
Spellcasting. The riddle casts one of the following spells, using Intelligence as the spellcasting ability (spell save DC 12):
At Will: Shield, Chrono Warp
Clockwork Rewind. Once per fight, the riddle rewinds time by 6 seconds.
`;
  const res = readStatBlock(quirky, MOCK_CATALOG);
  assert.equal(res.ok, true);
  // Kept stated HP 50, left hit_dice null instead of silently altering HP, and flagged it!
  assert.equal(res.monster.hit_points, 50);
  assert.equal(res.monster.hit_dice, null);
  assert.ok(res.doubtful.some((d) => /Hit Points are 50, but 6d8 \+ 12 averages 39/i.test(d)));
  // Flagged suspicious DEX save (+6 vs +1/+3)
  assert.ok(res.doubtful.some((d) => /DEX saving throw is \+6/i.test(d)));
  // Unknown spell "Chrono Warp" excluded from casts.spells (leaving valid Shield), flagged in doubtful & unfinished!
  const casting = res.monster.actions.find((a) => a.name === 'Spellcasting');
  assert.deepEqual(casting.casts.spells.map((s) => s.spell), ['shield']);
  assert.ok(res.doubtful.some((d) => /unknown spell "Chrono Warp"/i.test(d)));
  assert.ok(res.unfinished.some((u) => u.name.includes('Chrono Warp')));
  // Unusual ability kept as text and named in unfinished!
  assert.ok(res.monster.actions.some((a) => a.name === 'Clockwork Rewind'));
  assert.ok(res.unfinished.some((u) => u.name === 'Clockwork Rewind'));
});

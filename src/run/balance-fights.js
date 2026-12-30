// The fights of the balance report (D247), chosen on 27 December 2026 with SRD classes and monsters
// only, before anything of Allen's was measured: an SRD party wins most of them roughly half to four
// fifths of the time, so there is room to do better and worse.

/** At each level a crowd, a small group and one powerful creature, for whoever has the fourth seat. */
export const CLASS_FIGHTS = {
  3: { crowd: { 'goblin-warrior': 22, 'goblin-boss': 1 }, group: { ogre: 4 }, boss: { 'frost-giant': 1 } },
  5: { crowd: { ogre: 12 }, group: { troll: 4 }, boss: { 'horned-devil': 1 } },
  11: { crowd: { troll: 10 }, group: { 'fire-giant': 5 }, boss: { 'adult-green-dragon': 1 } },
  17: { crowd: { 'fire-giant': 10 }, group: { 'storm-giant': 4 }, boss: { 'ancient-black-dragon': 1 } },
};

/**
 * A fight against spellcasters at each level, which Allen asked for on 29 December 2026. It was chosen
 * with the Sorcerer and the Cleric only, and it isn't one of the three fights that D247 judges.
 */
export const CASTER_FIGHTS = {
  3: { 'cultist-fanatic': 2, priest: 1, druid: 1 },
  5: { mage: 1, priest: 2, 'cultist-fanatic': 2 },
  11: { mage: 4 },
  17: { archmage: 3, mage: 2 },
};

/**
 * For each Challenge Rating that Allen's creatures have, the party's level and how many of a creature
 * it meets. At 19 and 22 one is a little easy and two are far too hard. One Tarrasque beats the party
 * at level 20 every time.
 */
export const CREATURE_FIGHTS = {
  0: { level: 1, count: 22 }, 0.25: { level: 1, count: 7 }, 0.5: { level: 1, count: 5 },
  1: { level: 2, count: 5 }, 2: { level: 3, count: 5 }, 3: { level: 4, count: 3 }, 4: { level: 5, count: 5 },
  5: { level: 5, count: 4 }, 6: { level: 6, count: 3 }, 7: { level: 7, count: 4 }, 8: { level: 8, count: 4 },
  9: { level: 10, count: 3 }, 11: { level: 11, count: 3 }, 12: { level: 11, count: 3 }, 13: { level: 12, count: 2 },
  14: { level: 13, count: 2 }, 15: { level: 14, count: 2 }, 17: { level: 17, count: 2 }, 19: { level: 15, count: 1 },
  22: { level: 17, count: 1 }, 24: { level: 19, count: 1 }, 30: { level: 20, count: 1 },
};

/** The four fights of an adventuring day at each level, in the order they come (balance-days.js). */
export const DAY_FIGHTS = {
  3: [{ 'goblin-warrior': 9 }, { ogre: 2 }, { 'goblin-warrior': 7, 'goblin-boss': 1 }, { ogre: 2, 'goblin-warrior': 3 }],
  5: [{ ogre: 4 }, { troll: 2 }, { ogre: 5 }, { troll: 2, ogre: 1 }],
  11: [{ troll: 4 }, { 'fire-giant': 2 }, { troll: 5 }, { 'fire-giant': 2, troll: 1 }],
  17: [{ 'fire-giant': 4 }, { 'storm-giant': 2 }, { 'fire-giant': 5 }, { 'storm-giant': 2, 'fire-giant': 1 }],
};

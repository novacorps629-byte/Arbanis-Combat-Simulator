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
 * The fights of each pair of parties (balance-parties.js). They were chosen on 29 December 2026 with the
 * classic parties only, 20 fights each, so that the classic party wins roughly between a third and four fifths of
 * them. The same enemies would be far too easy for one classic party and hopeless for another.
 */
export const PARTY_FIGHTS = {
  martial: {
    3: { ...CLASS_FIGHTS[3], boss: { 'stone-giant': 1 }, casters: CASTER_FIGHTS[3] },
    5: { ...CLASS_FIGHTS[5], casters: CASTER_FIGHTS[5] },
    11: { crowd: { troll: 10 }, group: { 'fire-giant': 4 }, boss: { 'adult-green-dragon': 1, 'fire-giant': 1 }, casters: { mage: 4 } },
    17: { ...CLASS_FIGHTS[17], casters: CASTER_FIGHTS[17] },
  },
  wild: {
    3: { ...CLASS_FIGHTS[3], group: { ogre: 6 }, casters: { 'cultist-fanatic': 3, priest: 1, druid: 1 } },
    5: { crowd: { ogre: 17 }, group: { troll: 5 }, boss: { 'storm-giant': 1 }, casters: { mage: 1, priest: 4, 'cultist-fanatic': 3 } },
    11: { crowd: { troll: 16 }, group: { 'fire-giant': 6 }, boss: { 'adult-red-dragon': 1 }, casters: { mage: 6 } },
    17: { crowd: { 'fire-giant': 12 }, group: { 'storm-giant': 4 }, boss: { 'ancient-green-dragon': 1 }, casters: { archmage: 4, mage: 2 } },
  },
  sworn: {
    3: { crowd: { 'goblin-warrior': 15, 'goblin-boss': 1 }, group: { ogre: 5 }, boss: { 'frost-giant': 1 }, casters: CASTER_FIGHTS[3] },
    5: { crowd: { ogre: 14 }, group: { troll: 3 }, boss: { 'storm-giant': 1 }, casters: CASTER_FIGHTS[5] },
    11: { crowd: { troll: 7 }, group: { 'fire-giant': 4 }, boss: { 'adult-green-dragon': 1, 'fire-giant': 1 }, casters: { mage: 5 } },
    17: { crowd: { 'fire-giant': 8 }, group: { 'storm-giant': 3, 'fire-giant': 1 }, boss: { 'ancient-green-dragon': 1 }, casters: { archmage: 2, mage: 2 } },
  },
  hunters: {
    3: { ...CLASS_FIGHTS[3], group: { ogre: 5 }, casters: CASTER_FIGHTS[3] },
    5: { ...CLASS_FIGHTS[5], casters: CASTER_FIGHTS[5] },
    11: { crowd: { troll: 11 }, group: { 'fire-giant': 5 }, boss: { 'adult-green-dragon': 1, 'fire-giant': 1 }, casters: { mage: 4 } },
    17: { crowd: { 'fire-giant': 9 }, group: { 'storm-giant': 4 }, boss: { 'ancient-blue-dragon': 1 }, casters: CASTER_FIGHTS[17] },
  },
};

/** The same fights without trolls, which test mostly who has fire (Allen, 30 December 2026). Hill Giants take their
 * place, as many as the classic party beat nearest to half the time in 16 fights. */
const HILL_GIANTS = {
  martial: { 5: { group: 5 }, 11: { crowd: 10 } },
  wild: { 5: { group: 6 }, 11: { crowd: 14 } },
  sworn: { 5: { group: 5 }, 11: { crowd: 8 } },
  hunters: { 5: { group: 4 }, 11: { crowd: 10 } },
};
export const SINGLE_FIGHTS = Object.fromEntries(Object.entries(PARTY_FIGHTS).map(([pair, levels]) => [pair,
  Object.fromEntries(Object.entries(levels).map(([level, kinds]) => [level, { ...kinds,
    ...Object.fromEntries(Object.entries(HILL_GIANTS[pair][level] ?? {}).map(([fight, count]) => [fight, { 'hill-giant': count }])) }]))]));

/**
 * Other kinds of enemies, because giants could flatter a subclass (Allen's next round, 30 December 2026):
 * undead, fiends and enemies that fly. `size` times as many of the creatures that come in numbers.
 */
const OTHER_KINDS = {
  3: { undead: (n) => ({ ghoul: 4 * n, wight: 1 }), fiends: (n) => ({ 'hell-hound': 2 * n, imp: 2 }), fliers: (n) => ({ griffon: 2 * n, harpy: 1 }) },
  5: { undead: (n) => ({ wight: 4 * n, wraith: 1 }), fiends: (n) => ({ 'barbed-devil': 3 * n, 'bearded-devil': 2 }), fliers: (n) => ({ manticore: 4 * n, wyvern: 1 }) },
  11: { undead: (n) => ({ 'vampire-spawn': 6 * n, vampire: 1 }), fiends: (n) => ({ hezrou: 3 * n, 'bone-devil': 1 }), fliers: (n) => ({ wyvern: 4 * n, 'young-red-dragon': 1 }) },
  17: { undead: (n) => ({ vampire: 3 * n, 'mummy-lord': 1 }), fiends: (n) => ({ glabrezu: 5 * n, marilith: 1 }), fliers: (n) => ({ 'young-red-dragon': 4 * n, 'adult-white-dragon': 1 }) },
};
export const OTHERS = ['undead', 'fiends', 'fliers'];
/** How many of them each classic party beats nearest to half the time. */
export const OTHER_SIZES = {
  martial: {
    3: { undead: 1.25, fiends: 1, fliers: 1.4 },
    5: { undead: 1.4, fiends: 1, fliers: 1.2 },
    11: { undead: 0.7, fiends: 1, fliers: 1.4 },
    17: { undead: 0.3, fiends: 0.5, fliers: 1.2 },
  },
  wild: {
    3: { undead: 1.75, fiends: 1.4, fliers: 2.5 },
    5: { undead: 1.4, fiends: 1, fliers: 1.75 },
    11: { undead: 1, fiends: 1, fliers: 1.75 },
    17: { undead: 0.5, fiends: 1, fliers: 2 },
  },
  sworn: {
    3: { undead: 1.25, fiends: 1.4, fliers: 1.4 },
    5: { undead: 1.25, fiends: 0.7, fliers: 1.2 },
    11: { undead: 0.85, fiends: 0.7, fliers: 1.2 },
    17: { undead: 0.3, fiends: 0.4, fliers: 1 },
  },
  hunters: {
    3: { undead: 1.4, fiends: 1, fliers: 2 },
    5: { undead: 1.4, fiends: 1, fliers: 1.2 },
    11: { undead: 0.7, fiends: 1, fliers: 1.2 },
    17: { undead: 0.3, fiends: 0.5, fliers: 1 },
  },
};
const whole = (enemies) => Object.fromEntries(Object.entries(enemies).map(([id, count]) => [id, Math.max(1, Math.round(count))]));
export const otherFight = (level, kind, size) => whole(OTHER_KINDS[level][kind](size));

/**
 * For each Challenge Rating that Allen's creatures have, the party's level and how many of a creature
 * it meets. At 19 and 22 one is a little easy and two are far too hard. One Tarrasque beats the party
 * at level 20 every time.
 */
export const CREATURE_FIGHTS = {
  0: { level: 1, count: 22 }, 0.125: { level: 1, count: 12 }, 0.25: { level: 1, count: 7 }, 0.5: { level: 1, count: 5 },
  1: { level: 2, count: 5 }, 2: { level: 3, count: 5 }, 3: { level: 4, count: 3 }, 4: { level: 5, count: 5 },
  5: { level: 5, count: 4 }, 6: { level: 6, count: 3 }, 7: { level: 7, count: 4 }, 8: { level: 8, count: 4 },
  9: { level: 10, count: 3 }, 11: { level: 11, count: 3 }, 12: { level: 11, count: 3 }, 13: { level: 12, count: 2 },
  14: { level: 13, count: 2 }, 15: { level: 14, count: 2 }, 16: { level: 15, count: 2 }, 17: { level: 17, count: 2 }, 19: { level: 15, count: 1 },
  22: { level: 17, count: 1 }, 24: { level: 19, count: 1 }, 30: { level: 20, count: 1 },
};

/** The four fights of an adventuring day at each level, in the order they come (balance-days.js). */
export const DAY_FIGHTS = {
  3: [{ 'goblin-warrior': 9 }, { ogre: 2 }, { 'goblin-warrior': 7, 'goblin-boss': 1 }, { ogre: 2, 'goblin-warrior': 3 }],
  5: [{ ogre: 4 }, { troll: 2 }, { ogre: 5 }, { troll: 2, ogre: 1 }],
  11: [{ troll: 4 }, { 'fire-giant': 2 }, { troll: 5 }, { 'fire-giant': 2, troll: 1 }],
  17: [{ 'fire-giant': 4 }, { 'storm-giant': 2 }, { 'fire-giant': 5 }, { 'storm-giant': 2, 'fire-giant': 1 }],
};

/**
 * The same days for whole parties (balance-party-days.js), `harder` times as many enemies in each fight, with a
 * Hill Giant wherever a Troll stood. Both are Challenge Rating 5, but a fight with Trolls mostly tests who has
 * fire (Allen, 29 December 2026).
 */
export function partyDay(level, harder = 1) {
  return DAY_FIGHTS[level].map((fight) => Object.fromEntries(Object.entries(fight).map(([id, count]) =>
    [id === 'troll' ? 'hill-giant' : id, Math.max(1, Math.round(count * harder))])));
}

/** A day with other enemies: undead, fiends, fliers, and then people with a spellcaster. */
const MIXED_DAY = {
  3: [{ ghoul: 4 }, { 'hell-hound': 2 }, { griffon: 2 }, { 'bandit-captain': 1, berserker: 2, 'cultist-fanatic': 1 }],
  5: [{ ghast: 5 }, { 'barbed-devil': 2 }, { manticore: 4 }, { gladiator: 1, 'warrior-veteran': 2, mage: 1 }],
  11: [{ 'vampire-spawn': 5 }, { hezrou: 3 }, { wyvern: 4 }, { gladiator: 5, mage: 2 }],
  17: [{ vampire: 2 }, { glabrezu: 5 }, { 'young-red-dragon': 3 }, { assassin: 5, archmage: 1 }],
};
/** `last` is for the fourth fight, when it needs another size than the three before it. */
export const mixedDay = (level, [harder, last = harder] = [1]) => MIXED_DAY[level]
  .map((fight, i) => whole(Object.fromEntries(Object.entries(fight).map(([id, count]) => [id, count * (i < 3 ? harder : last)]))));

// Tactics profiles: how a creature likes to fight. The format is the Build Plan's. This file
// holds what a profile says when it leaves something out, and the words its rules may use.

/** Someone sensible and ordinary. Every setting a profile leaves out has the value here. */
const ORDINARY = {
  priorities: { kill: 3, control: 3, heal: 3, protect: 3, survive: 3 },
  focusFire: 0.5,
  target: [],
  aggression: 0.5,
  preferredRange: null,
  retreat: { whenHpBelow: 0, whenLeaderFalls: false },
  spending: 0.5,
  teamwork: 0.5,
  cunning: 0.5,
  rules: [],
};

/** Who to go for. The id of a creature or character, such as "ailsa", works too. */
export const TARGETS = {
  nearest: 'whoever is closest',
  weakest: 'whoever has the least left',
  'most-dangerous': 'whoever does the most harm',
  wounded: 'whoever is Bloodied',
  'last-attacker': 'whoever hurt it last',
  spellcaster: 'whoever has been seen casting, or is concentrating',
  'same-as-allies': 'whoever its allies stand next to',
  cursed: "whoever is under a witch's curse",
};

/** A witch's familiar comes back after the fight, so nobody has to spend a potion on it. */
const isAlly = (target) => Boolean(target?.friend && !target.huntsFor);

/** When a rule holds. The ones about an ally also say who the rule is for. */
export const CONDITIONS = {
  always: () => true,
  // For spells that last for hours, such as Mage Armor. createFight casts them, never a turn.
  'before-fight': () => false,
  'first-round': ({ round }) => round === 1,
  'ally-down': (_, target) => isAlly(target) && target.down,
  'ally-hp-at-or-below-half': (_, target) => isAlly(target) && target.left <= target.max / 2,
  'ally-hp-at-or-below-three-quarters': (_, target) => isAlly(target) && target.left <= 0.75 * target.max,
  'self-hp-at-or-below-half': ({ me }) => me.left <= me.max / 2,
  'not-concentrating': ({ me }) => !me.concentrating,
  'enemy-in-reach': ({ me, foes }) => foes.some((x) => x.near <= 5 && !x.down && me),
  'target-dangerous': ({ foes }, target) => Boolean(target && !target.friend && foes.every((x) => x.down || x.power <= target.power)),
};

/** What a rule asks for. The id of a spell or feature, such as "healing-word", works too. */
export const DEEDS = {
  heal: 'heal the one the rule is about',
  attack: 'make an attack',
  'save-slots': "don't cast anything that takes a spell slot",
  'stay-by-front': 'stand beside the ally closest to the enemy',
};

const filled = new WeakMap();

/** A profile with everything in it. Without one, the ordinary settings. */
export function fullProfile(profile) {
  if (!profile) return ORDINARY;
  if (!filled.has(profile)) {
    filled.set(profile, {
      ...ORDINARY,
      ...profile,
      priorities: { ...ORDINARY.priorities, ...profile.priorities },
      retreat: { ...ORDINARY.retreat, ...profile.retreat },
      rules: (profile.rules ?? []).filter(({ on }) => on),
    });
  }
  return filled.get(profile);
}

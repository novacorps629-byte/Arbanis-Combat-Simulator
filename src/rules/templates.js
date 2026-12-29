// The two templates of Arbanis (D178; Build Plan, P38): a Changed Beast with one of ten marks, and a
// Flower-Marked Beast. Each makes a stat block of its own from a Beast that the simulator has.

import { CR_XP } from './stat-block.js';

/** The Challenge Ratings from the lowest to the highest, each with its XP. */
const RATINGS = Object.entries(CR_XP).sort(([, a], [, b]) => a - b);
const ratingOf = (cr) => (cr.includes('/') ? 0 : Number(cr));
const proficiencyOf = (cr) => 2 + Math.max(0, Math.floor((ratingOf(cr) - 1) / 4));
const modifier = (score) => Math.floor((score - 10) / 2);
const damage = (dice, type) => ({ average: Math.floor(Number(dice.split('d')[0]) * (Number(dice.split('d')[1]) + 1) / 2), dice, bonus: 0, type });
const around = (size) => ({ shape: 'emanation', size, width: 5 });

/** The skills that Beasts have. */
const SKILL_OF = { athletics: 'str', acrobatics: 'dex', stealth: 'dex', perception: 'wis', survival: 'wis' };

/** Each mark: what it is called on the page, and the entry that it adds, for a creature called `it` and a save DC. */
const MARKS = {
  glass: {
    name: 'Glass',
    does: 'Its body shatters at the first Bludgeoning or Thunder damage and cuts everyone near it.',
    trait: (it, dc) => ({
      name: 'Glass',
      text: `The first time ${it} takes Bludgeoning or Thunder damage, its glass shatters. _Dexterity Saving Throw:_ DC ${dc}, each creature in a 10-foot Emanation originating from ${it}. _Failure:_ 7 (2d6) Slashing damage. ${it[0].toUpperCase()}${it.slice(1)} then no longer deals Force damage with Charged.`,
      shatters: { types: ['bludgeoning', 'thunder'] },
      save: { ability: 'dex', dc, damage: [damage('2d6', 'slashing')], area: around(10) },
    }),
  },
  'borrowed-voice': {
    name: 'Borrowed Voice',
    does: 'It speaks with a voice that it has heard. This changes nothing in a fight.',
    trait: (it) => ({ name: 'Borrowed Voice', text: `Now and then ${it} speaks with a voice that it has heard.` }),
  },
  'loose-gravity': {
    name: 'Loose Gravity',
    does: 'Others who start a turn near it can float up into the air.',
    trait: (it, dc) => ({
      name: 'Loose Gravity',
      text: `_Strength Saving Throw:_ DC ${dc}, any other creature that starts its turn in a 10-foot Emanation originating from ${it}. _Failure:_ The target floats 10 feet up until the start of its next turn.`,
      trigger: 'turn_start',
      save: { ability: 'str', dc, damage: [], area: around(10), effects: [{ lifts: 10, modifiers: [{ aloft: true }], until: 'start_of_its' }] },
    }),
  },
  stutter: {
    name: 'Stutter',
    does: 'Once a day a hit misses it, and it appears somewhere else within 30 feet.',
    reaction: (it) => ({
      name: 'Stutter',
      text: `_Trigger:_ An attack roll hits ${it}. _Response:_ The attack misses, and ${it} appears in an unoccupied space within 30 feet that it can see.`,
      per_day: 1,
      reacts: { to: 'hit', misses: true, teleports: 30 },
    }),
  },
  'shared-dream': {
    name: 'Shared Dream',
    does: 'Those who sleep near it have the same dream. This changes nothing in a fight.',
    trait: (it) => ({ name: 'Shared Dream', text: `Creatures that sleep near ${it} have the same dream.` }),
  },
  'spell-flowers': {
    name: 'Spell-Flowers',
    does: 'At the end of its turn a flower strikes the nearest enemy with cold, fire or lightning.',
    trait: (it, dc) => ({
      name: 'Spell-Flowers',
      text: `_Dexterity Saving Throw:_ DC ${dc}, one creature within 30 feet at the end of ${it}'s turn. _Failure:_ 4 (1d8) Cold, Fire or Lightning damage, chosen at random.`,
      trigger: 'own_turn_end',
      flowers: ['cold', 'fire', 'lightning'],
      save: { ability: 'dex', dc, damage: [damage('1d8', 'cold')], area: around(30) },
    }),
  },
  'no-shadow': {
    name: 'No Shadow',
    does: 'Attacks against it have Disadvantage in Dim Light.',
    trait: (it) => ({ name: 'No Shadow', text: `${it[0].toUpperCase()}${it.slice(1)} casts no shadow. While it is in Dim Light, attack rolls against it have Disadvantage.`, blurred: 'dim' }),
  },
  secrets: {
    name: 'Secrets',
    does: 'It knows secrets. This changes nothing in a fight.',
    trait: (it) => ({ name: 'Secrets', text: `Whoever listens to ${it} can hear secrets.` }),
  },
  hollow: {
    name: 'Hollow',
    does: 'There is no sound within 15 feet of it, as in a Silence spell.',
    trait: (it) => ({ name: 'Hollow', text: `There is no sound within 15 feet of ${it}.`, hushed: 15 }),
  },
  quicksilver: {
    name: 'Quicksilver',
    does: 'Whoever hits it in melee can become Frightened.',
    trait: (it, dc) => ({
      name: 'Quicksilver',
      text: `_Wisdom Saving Throw:_ DC ${dc}, a creature that touches ${it} or hits it with a melee attack roll. _Failure:_ The target has the Frightened condition until the end of its next turn.`,
      startles: true,
      save: { ability: 'wis', dc, damage: [], effects: [{ conditions: ['frightened'], until: 'end_of_its' }] },
    }),
  },
};
/** The ten marks, in the order of the sheet. */
export const marks = Object.entries(MARKS).map(([id, { name, does }]) => ({ id, name, does }));

/** Whether a template fits a creature: a Beast, or for Flower-Marked a Mirror-Jaguar as well. */
export const fits = (template, { id, creature_type: type }) => /\bBeasts?\b/.test(type) || (template === 'flower-marked' && id === 'mirror-jaguar');

const refuse = (words) => { throw new Error(words); };
/** "the wolf", as its own text says it. */
const called = ({ name }) => `the ${name.toLowerCase()}`;

/** Attack bonuses and save DCs go up with the Proficiency Bonus, in the text as in the data. */
function raised(value, by) {
  if (typeof value === 'string') return value.replace(/(Attack Roll:_? \+)(\d+)/g, (_, before, n) => before + (Number(n) + by)).replace(/\bDC (\d+)/g, (_, n) => `DC ${Number(n) + by}`);
  if (Array.isArray(value)) return value.map((x) => raised(x, by));
  if (value === null || typeof value !== 'object') return value;
  const out = Object.fromEntries(Object.entries(value).map(([key, x]) => [key, (key === 'dc' || key === 'escape_dc') && typeof x === 'number' ? x + by : raised(x, by)]));
  if (value.attack && typeof value.attack.bonus === 'number') out.attack.bonus += by;
  return out;
}

/** The next Challenge Rating, with everything that its Proficiency Bonus changes. */
function stepUp(beast) {
  const [cr, xp] = RATINGS[RATINGS.findIndex(([x]) => x === beast.cr) + 1] ?? refuse(`${beast.name} has no Challenge Rating to go up from.`);
  const old = beast.proficiency_bonus;
  const by = proficiencyOf(cr) - old;
  const out = { ...structuredClone(beast), cr, xp, proficiency_bonus: old + by };
  // What it counts as goes up with it (Mirror-Jaguar).
  if (beast.counts_as) {
    const [more, points] = RATINGS[RATINGS.findIndex(([x]) => x === beast.counts_as.cr) + 1];
    out.counts_as = { ...beast.counts_as, cr: more, xp: points };
  }
  if (!by) return out;
  for (const list of ['traits', 'actions', 'bonus_actions', 'reactions', 'legendary_actions']) out[list] = raised(out[list] ?? [], by);
  for (const [ability, save] of Object.entries(beast.saving_throws)) if (save !== modifier(beast.abilities[ability])) out.saving_throws[ability] = save + by;
  for (const [skill, bonus] of Object.entries(beast.skills ?? {})) {
    // Expertise counts the Proficiency Bonus twice.
    const times = Math.round((bonus - modifier(beast.abilities[SKILL_OF[skill]])) / old);
    out.skills[skill] = bonus + by * times;
  }
  out.passive_perception = 10 + (out.skills?.perception ?? modifier(out.abilities.wis));
  out.senses = out.senses?.replace(/(Passive Perception )\d+/i, (_, words) => words + out.passive_perception);
  return out;
}

/** Half its Hit Points again: the dice stay, and what is added to them grows. */
function tougher({ hit_points: points, hit_dice: dice }) {
  const more = Math.floor(points * 1.5);
  const [, count, sides] = /^(\d+)d(\d+)/.exec(dice);
  const added = more - Math.floor((Number(count) * (Number(sides) + 1)) / 2);
  return { hit_points: more, hit_dice: `${count}d${sides}${added ? `${added < 0 ? '-' : '+'}${Math.abs(added)}` : ''}` };
}

/** @param {string} mark an id of `marks` */
export function changedBeast(beast, mark) {
  const { name, trait, reaction } = MARKS[mark] ?? refuse('Choose one of the ten marks.');
  if (!fits('changed', beast)) refuse(`${beast.name} isn't a Beast, so it can't become a Changed Beast.`);
  const it = called(beast);
  const out = stepUp(beast);
  const dc = 10 + out.proficiency_bonus;
  const dice = ratingOf(out.cr) >= 5 ? '3d6' : '1d6';
  const force = damage(dice, 'force');
  return {
    ...out,
    ...tougher(beast),
    id: `changed-${beast.id}-${mark}`,
    name: `Changed ${beast.name} (${name})`,
    source: 'pasted',
    ...(beast.source === 'srd-5.2.1' ? { made_from: beast.id } : {}),
    description: `${beast.name}, made into a Changed Beast with the mark ${name}.`,
    creature_type: /Swarm/.test(beast.creature_type) ? 'Swarm of Tiny Monstrosities' : 'Monstrosity',
    traits: [
      ...out.traits,
      { name: 'Weathered', text: `The ${beast.name.toLowerCase()} has Advantage on saving throws against spells and other magical effects.`, save_advantage: 'magic' },
      { name: 'Charged', text: `Once per turn when ${it} hits a creature with an attack roll, the target takes an extra ${force.average} (${dice}) Force damage.`, charged: { dice, type: 'force' } },
      ...(trait ? [trait(it, dc)] : []),
    ],
    reactions: [...(out.reactions ?? []), ...(reaction ? [reaction(it)] : [])],
  };
}

export function flowerMarked(beast) {
  if (!fits('flower-marked', beast)) refuse(`${beast.name} is neither a Beast nor a Mirror-Jaguar, so it can't be Flower-Marked.`);
  const it = called(beast);
  return {
    ...structuredClone(beast),
    id: `flower-marked-${beast.id}`,
    name: `Flower-Marked ${beast.name}`,
    source: 'pasted',
    ...(beast.source === 'srd-5.2.1' ? { made_from: beast.id } : {}),
    description: `${beast.name}, made into a Flower-Marked Beast.`,
    condition_immunities: [...new Set([...(beast.condition_immunities ?? []), 'charmed', 'frightened'])],
    traits: [...beast.traits, { name: 'Of One Mind', text: `Every Flower-Marked creature within 1 mile of ${it} knows what it sees, and it knows what they see.`, one_mind: true }],
  };
}

/** The creatures that a template can be put on, by name. What was made with one, or pasted, isn't among them. */
export const beastsFor = (template, monsters) => Object.values(monsters)
  .filter((x) => x.source !== 'pasted' && fits(template, x))
  .map(({ id, name }) => ({ id, name }))
  .sort((a, b) => a.name.localeCompare(b.name));

/** A creature from what the page asks for: `{ template, beast, mark }`. */
export function madeFrom({ template, beast: id, mark }, monsters) {
  const beast = Object.hasOwn(monsters, id) ? monsters[id] : refuse('Choose a Beast first.');
  if (template === 'changed') return changedBeast(beast, mark);
  return template === 'flower-marked' ? flowerMarked(beast) : refuse('Choose a template first.');
}

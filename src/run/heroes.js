// Ready-made characters: the computer makes every choice that a request such as "a level 5 wizard"
// leaves open. It uses the engine's own character builder, so the result is as legal as one made
// by hand, and what is asked for ("with Fireball and a longbow") goes before the computer's taste.
//
// A recipe is what a setup keeps of a character, next to the build that came out of it:
//
//   { class, level, species, background, subclass, wants: ["fireball"], gear: { "longbow": 1 } }
//
// Spells that work (coverage.json) are chosen first, then ones with no use in a fight, and only
// then ones that aren't built yet, so that nobody loses a turn to a spell that does nothing.

import * as engine from '../../engine/dist/index.js';
import { itemOf, withGear } from '../rules/gear.js';
import { bestForms } from '../rules/shapes.js';

const { builder } = engine;

/** A Battle Master's maneuvers, the ones that the computer gets the most out of first. */
const MANEUVERS = ['trip-attack', 'precision-attack', 'riposte', 'menacing-attack', 'parry', 'sweeping-attack', 'feinting-attack', 'rally', 'evasive-footwork'];
/**
 * What suits each class. `then` is what it raises after its main ability. Whoever isn't `back`
 * fights in front. The array itself is the SRD's own (page 21), and so are backgrounds and feats.
 */
const CLASSES = {
  barbarian: { main: 'str', then: 'con', background: 'soldier', wants: ['greataxe', 'handaxe'] },
  bard: { main: 'cha', then: 'dex', background: 'acolyte', back: true },
  cleric: { main: 'wis', then: 'con', background: 'sage', wants: ['protector', 'potent-spellcasting'] },
  druid: { main: 'wis', then: 'con', background: 'sage', back: true, wants: ['warden', 'potent-spellcasting', 'arid'] },
  fighter: { main: 'str', then: 'con', background: 'soldier', wants: ['defense', 'greatsword', 'flail', 'javelin', ...MANEUVERS] },
  monk: { main: 'dex', then: 'wis', background: 'soldier' },
  paladin: { main: 'str', then: 'cha', background: 'soldier', wants: ['defense', 'longsword', 'javelin'] },
  ranger: { main: 'dex', then: 'wis', background: 'soldier', back: true, wants: ['archery', 'longbow', 'shortsword', 'colossus-slayer'] },
  rogue: { main: 'dex', then: 'con', background: 'soldier', back: true, wants: ['shortbow', 'shortsword'] },
  sorcerer: { main: 'cha', then: 'con', background: 'acolyte', back: true, wants: ['fire'] },
  warlock: { main: 'cha', then: 'con', background: 'acolyte', back: true, wants: ['agonizing-blast', 'eldritch-blast', 'armor-of-shadows', 'lessons-of-the-first-ones'] },
  wizard: { main: 'int', then: 'con', background: 'sage', back: true },
  // A Seer unless another tradition is asked for. Whom she curses and what she brews and hangs up are the
  // ones that fit any fight.
  witch: {
    main: 'wis', then: 'con', background: 'sage', back: true,
    wants: [
      'seer', 'evil-eye', 'witchs-brand', 'heavy-limbs', 'hag-ridden', 'death-knock',
      'hagstone', 'evil-eye-bead', 'corn-dolly', 'rekindling', 'puppet-thread', 'wishbone',
      'healing-draught', 'smoke-pot', 'witchfire-flask', 'retching-draught', 'ironbark-tonic', 'vigor-broth', 'spider-silk-flask', 'sleep-dust',
      'poison-spray', 'vicious-mockery', 'chill-touch',
      'hypnotic-pattern', 'slow', 'banishment', 'confusion', 'hold-monster', 'irresistible-dance', 'fear', 'web', 'stinking-cloud', 'witchfire',
    ],
    // It hardly did anything in test fights, so it makes room for Witchfire.
    leaves: ['spike-growth'],
  },
};
// Witch 2.0 is built as the witch of Version 4 is, so that a test compares the rules and not the choices.
CLASSES['witch-2'] = { ...CLASSES.witch, wants: CLASSES.witch.wants.map((id) => (id === 'seer' ? 'seer-2' : id)) };
/** How many bottles a witch brews at a Long Rest (build kit rules, parts 2 and 6), and one more for a Cauldron Witch. */
const BREWS = [[17, 7], [13, 6], [9, 5], [5, 4], [3, 3], [1, 2]];
/** For someone asked for with a bow or a light blade whose class would otherwise rely on Strength. */
const ARCHER = { main: 'dex', then: 'con', background: 'soldier', back: true, equipment: 'b', wants: ['archery', 'longbow', 'shortsword', 'scimitar', ...MANEUVERS] };
/** A Spellwise's techniques and Interrupting Strike go by Intelligence. */
const SPELLWISE = { main: 'str', then: 'int', background: 'soldier', wants: ['defense', 'greatsword', 'flail', 'javelin'] };
/**
 * Subclasses whose spells are chosen in an order of their own. Without it they lacked a spell that the
 * classic subclass of their class does have at the same level: Fireball, Searing Smite or Shatter.
 */
const SUBCLASSES = {
  // Spells that are worth planting with somebody who fights in front, and Fireball from Magical Secrets.
  'college-of-the-cant': { ...CLASSES.bard, wants: ['hypnotic-pattern', 'faerie-fire', 'healing-word', 'fireball'] },
  'oath-of-the-fallen-spire': { ...CLASSES.paladin, wants: [...CLASSES.paladin.wants, 'searing-smite'] },
  inquisitor: { ...CLASSES.wizard, wants: ['shatter', 'scorching-ray'] },
};
const PREPARES = ['cleric', 'druid', 'paladin', 'ranger', 'witch', 'witch-2', 'wizard'];
export const HERO_CLASSES = Object.keys(CLASSES);

/** Spells in the order they are taken, among those that work. */
const SPELLS = [
  'eldritch-blast', 'fire-bolt', 'sacred-flame', 'starry-wisp', 'ray-of-frost', 'vicious-mockery', 'shocking-grasp', 'poison-spray', 'acid-splash',
  'sunburst', 'circle-of-death', 'freezing-sphere', 'cone-of-cold', 'hold-monster', 'flame-strike', 'insect-plague', 'black-tentacles',
  'mass-cure-wounds', 'banishment', 'spirit-guardians',
  'fireball', 'mass-healing-word', 'healing-word', 'hunters-mark', 'magic-missile', 'bless', 'spiritual-weapon', 'hold-person', 'scorching-ray',
  'mage-armor', 'guiding-bolt', 'moonbeam', 'divine-smite', 'cure-wounds', 'shatter', 'web', 'sleep', 'entangle', 'lightning-bolt', 'faerie-fire',
  'spike-growth', 'hideous-laughter', 'command', 'bane', 'shield-of-faith', 'aid', 'ensnaring-strike', 'burning-hands', 'ice-knife', 'inflict-wounds',
  'ray-of-sickness', 'color-spray', 'lesser-restoration', 'magic-weapon', 'protection-from-evil-and-good', 'grease', 'goodberry', 'longstrider', 'fog-cloud',
  'searing-smite', 'shining-smite', 'divine-favor', 'sanctuary', 'heroism', 'blindness-deafness', 'bestow-curse', 'contagion', 'remove-curse', 'protection-from-energy',
];
/** Feats that need no further thought: a better score, and for a Human's extra one a better Initiative. */
const FEATS = ['ability-score-improvement', 'alert', 'savage-attacker', 'skilled'];
const MARK_ORDER = ['works', 'simplified', 'no combat use'];

/** Whether this character stays behind the others. */
export const staysBack = (recipe, catalog) => Boolean(taste(recipe, catalog).back);

/** The weapons and armor among what was asked for, and which one a magic item is where that is known. */
const ordinary = (gear, catalog) => Object.keys(gear).filter((written) => gear[written] > 0).map((written) => {
  const { item, base } = itemOf(written, catalog);
  const { ids } = catalog.magic_items[item]?.base ?? {};
  return base ?? (ids?.length === 1 ? ids[0] : item);
});

function taste({ class: id, subclass, wants = [], gear = {}, prefers }, catalog) {
  const own = CLASSES[id];
  if (!own) throw new Error(`There are no ready-made characters of the class "${id}".`);
  // A list for the whole class (fair-spells.js) goes before a taste of the subclass's own.
  if (prefers) return { ...own, wants: [...prefers, ...(own.wants ?? [])] };
  if (SUBCLASSES[subclass]) return SUBCLASSES[subclass];
  if (own.main !== 'str' || id !== 'fighter') return own;
  const weapons = [...ordinary(gear, catalog), ...wants].map((x) => catalog.weapons[x]).filter(Boolean);
  const isLight = (weapon) => weapon.kind === 'ranged' || weapon.properties?.some((p) => /finesse/i.test(p));
  return weapons.length && weapons.every(isLight) ? ARCHER : subclass === 'spellwise' ? SPELLWISE : own;
}

/**
 * Makes a character.
 * @param {object} recipe
 * @param {object} catalog
 * @param {object} marks coverage.json
 * @param {string} [name] what the character is called: its class unless told otherwise
 * @returns {{ recipe: object, build: object, carry: object, bought: string[] }} the recipe with everything
 *   filled in, and what the character carries besides its starting equipment
 */
export function makeHero(recipe, catalog, marks, name = catalog.classes[recipe.class]?.name) {
  const { class: classId, level, wants = [], gear = {} } = recipe;
  const likes = taste(recipe, catalog);
  if (!Number.isInteger(level) || level < 1 || level > 20) throw new Error(`A character's level is a whole number from 1 to 20, not "${level}".`);
  const full = {
    ...recipe,
    species: recipe.species ?? 'human',
    background: recipe.background ?? likes.background,
  };
  const className = catalog.classes[classId].name;
  let build = builder.setClass(engine.createBuild(), catalog, classId).build;
  build = builder.setSpecies(build, catalog, full.species).build;
  build = builder.setBackground(build, catalog, full.background).build;
  build = builder.setAbilityMethod(build, catalog, 'standard_array').build;
  build = builder.setBaseScores(build, catalog, scoresFor(classId, likes, catalog)).build;
  build = builder.setBackgroundBonus(build, catalog, bonusFor(full.background, likes, catalog)).build;
  build = builder.setName(build, catalog, name).build;
  const order = [...ordinary(gear, catalog), ...wants, likes.equipment ?? 'a', ...(recipe.subclass ? [recipe.subclass] : []), ...(likes.wants ?? [])];
  build = complete(build, { order, likes, catalog, marks });
  for (let i = 2; i <= level; i++) build = complete(builder.levelUp(build, catalog, classId).build, { order, likes, catalog, marks });
  // These prepare their spells anew after every Long Rest, so the best of all they have by now.
  if (PREPARES.includes(classId) && level > 1) {
    build = complete(builder.setChoice(build, catalog, `class:${classId}#prepared`, []).build, { order, likes, catalog, marks });
  }

  // Wild Shape (page 42): the forms asked for, and then the strongest.
  if (classId === 'druid' && level > 1) {
    const moon = engine.computeSheet(build, catalog).rules.includes('circle_forms');
    const asked = wants.filter((id) => engine.formProblem(catalog, id, level, moon) === null);
    build = { ...build, forms: [...new Set([...asked, ...bestForms(catalog, level, moon)])].slice(0, engine.formsKnown(level)) };
  }

  // Some spells come with a subclass, without a choice.
  const taken = new Set([...(build.forms ?? []), ...Object.values(build.choices).flat(), ...engine.computeSheet(build, catalog).spells.map(({ id }) => id)]);
  const missed = wants.filter((want) => !taken.has(want));
  if (missed.length) {
    throw new Error(`A level ${level} ${className} can't have ${missed.map((id) => nameOf(id, catalog)).join(' or ')}.`);
  }
  if (recipe.subclass && !taken.has(recipe.subclass)) {
    const from = catalog.classes[classId].subclass_level;
    throw new Error(level < from ? `A ${className} has a subclass from level ${from}, not at level ${level}.` : `${nameOf(recipe.subclass, catalog)} isn't a subclass of the ${className}.`);
  }
  const subclass = Object.keys(catalog.subclasses).find((id) => taken.has(id) && catalog.subclasses[id].class === classId);
  if (subclass) full.subclass = subclass;
  const bought = shopping(build, gear, catalog);
  // What was asked for goes before what was bought, down to none at all.
  const brewed = ['witch', 'witch-2'].includes(classId) ? brews(build, catalog) : {};
  const carry = Object.fromEntries(Object.entries({ ...brewed, ...bought, ...gear }).filter(([, qty]) => qty > 0));
  return { recipe: full, build, carry, bought: Object.keys(bought).filter((item) => carry[item]) };
}

/**
 * Completes a partially built character using the same choices as ready-made characters,
 * keeping everything the user has already chosen. Works for Arbanis classes as well as SRD ones.
 */
export function fillHero(initial, initialCarry, catalog, marks) {
  let build = initial;
  const filled = [];
  if (!build.class_id) {
    build = builder.setClass(build, catalog, 'fighter').build;
    filled.push(`class (${catalog.classes.fighter.name})`);
  }
  const classId = build.class_id;
  const cls = catalog.classes[classId];
  const likes = CLASSES[classId] ?? { main: cls.primary_abilities[0] ?? 'wis', then: 'con', background: 'sage', back: true, wants: [] };
  if (!build.species_id) {
    build = builder.setSpecies(build, catalog, 'human').build;
    filled.push(`species (${catalog.species.human.name})`);
  }
  if (!build.background_id) {
    build = builder.setBackground(build, catalog, likes.background).build;
    filled.push(`background (${catalog.backgrounds[likes.background].name})`);
  }
  if (!build.ability_method) {
    build = builder.setAbilityMethod(build, catalog, 'standard_array').build;
    filled.push('ability scores (Standard Array)');
  }
  const missingAbilities = engine.ABILITIES.filter((a) => build.base_scores[a] === undefined);
  if (missingAbilities.length) {
    const scores = { ...build.base_scores };
    if (build.ability_method === 'point_buy') {
      const target = scoresFor(classId, likes, catalog);
      const wantAll = Object.keys(build.base_scores).length === 0;
      const min = catalog.creation.point_buy.min_score;
      for (const a of missingAbilities) scores[a] = wantAll ? target[a] : min;
      const status = engine.pointBuyStatus(scores, catalog.creation.point_buy);
      if (status.remaining < 0) {
        for (const a of missingAbilities) scores[a] = min;
      }
    } else {
      const pool = engine.unassignedValues(build.ability_method, scores, catalog.creation, build.rolled_pool).toSorted((a, b) => b - a);
      const pref = scoresFor(classId, likes, catalog);
      const order = missingAbilities.toSorted((a, b) => (pref[b] ?? 10) - (pref[a] ?? 10));
      order.forEach((a, i) => {
        if (pool[i] !== undefined) scores[a] = pool[i];
      });
    }
    build = builder.setBaseScores(build, catalog, scores).build;
    if (!filled.some((x) => x.startsWith('ability scores'))) filled.push('remaining ability scores');
  }
  const bonusTotal = Object.values(build.background_bonus).reduce((sum, n) => sum + (n ?? 0), 0);
  if (bonusTotal < 3) {
    const bg = catalog.backgrounds[build.background_id];
    const cap = catalog.creation.max_score_at_creation;
    const base = build.base_scores;
    const pref = [...new Set([likes.main, likes.then, 'con', ...bg.ability_scores])].filter((a) => bg.ability_scores.includes(a));
    let bonus = null;
    if (pref.length >= 2 && (base[pref[0]] ?? 10) + 2 <= cap && (base[pref[1]] ?? 10) + 1 <= cap) {
      bonus = { [pref[0]]: 2, [pref[1]]: 1 };
    } else if (pref.length >= 3 && pref.slice(0, 3).every((a) => (base[a] ?? 10) + 1 <= cap)) {
      bonus = { [pref[0]]: 1, [pref[1]]: 1, [pref[2]]: 1 };
    } else {
      const first = pref.find((a) => (base[a] ?? 10) + 2 <= cap);
      const second = pref.find((a) => a !== first && (base[a] ?? 10) + 1 <= cap);
      if (first && second) bonus = { [first]: 2, [second]: 1 };
    }
    if (bonus) {
      build = builder.setBackgroundBonus(build, catalog, bonus).build;
      filled.push('background ability bonuses');
    }
  }
  const beforeChoices = JSON.stringify(build.choices);
  const order = [...ordinary(initialCarry, catalog), likes.equipment ?? 'a', ...(likes.wants ?? [])];
  build = complete(build, { order, likes, catalog, marks });
  if (JSON.stringify(build.choices) !== beforeChoices) filled.push('open class, feat, skill, and spell choices');

  const druidLevel = [build.class_id, ...build.levels.map((l) => l.class_id)].filter((id) => id === 'druid').length;
  if (druidLevel >= 2) {
    const current = (build.forms ?? []).filter((id) => engine.formProblem(catalog, id, druidLevel) === null);
    const maxForms = engine.formsKnown(druidLevel);
    if (current.length < maxForms) {
      const next = [...new Set([...current, ...bestForms(catalog, druidLevel)])].slice(0, maxForms);
      build = engine.updateBuild(build, { forms: next });
      filled.push('Wild Shape forms');
    }
  }

  let carry = { ...initialCarry };
  if (!Object.keys(carry).length) {
    const bought = shopping(build, carry, catalog);
    if (Object.keys(bought).length) {
      carry = { ...bought };
      filled.push('level-appropriate armor and healing potions');
    }
  }
  return { build, carry, filled };
}

function scoresFor(classId, likes, catalog) {
  const scores = { ...catalog.classes[classId].standard_array };
  if (likes === ARCHER) [scores.str, scores.dex] = [scores.dex, scores.str];
  if (likes === SPELLWISE) return { str: 15, int: 14, con: 13, dex: 12, wis: 10, cha: 8 };
  return scores;
}

/** Two more for the main ability and one for the next, as far as the background allows (page 21). */
function bonusFor(background, { main, then }, catalog) {
  const allowed = catalog.backgrounds[background].ability_scores;
  const [first, second] = [...new Set([main, then, 'con', ...allowed])].filter((x) => allowed.includes(x));
  return { [first]: 2, [second]: 1 };
}

const nameOf = (id, catalog) => ['subclasses', 'spells', 'feats', 'features', 'weapons'].map((table) => catalog[table][id]?.name).find(Boolean) ?? id.replaceAll('-', ' ');

/** Answers every choice that is still open, one pick at a time. */
function complete(build, how) {
  const { catalog } = how;
  for (let i = 0; i < 2000; i++) {
    const found = engine.resolve(build, catalog);
    const open = found.choices.find((c) => c.fixed === null && found.selected(c).length < found.required(c));
    if (!open) return build;
    const picked = found.selected(open);
    const isScore = open.key.endsWith('#increase');
    const free = found.options(open).filter((o) => !o.unavailable && (isScore || !picked.includes(o.id))).map(({ id }) => id);
    if (!free.length) throw new Error(`Nothing is left to choose for "${open.key}".`);
    const next = isScore ? raise(free, picked, build, how) : open.definition.kind === 'ability' ? highest(free, build, how) : best(news(free, found, how), how);
    build = builder.setChoice(build, catalog, open.key, [...picked, next]).build;
  }
  throw new Error('This character has more choices than expected.');
}

/** The best score, for a choice such as the ability that Magic Initiate casts with (page 87). */
function highest(free, build, { catalog }) {
  const { scores } = engine.computeSheet(build, catalog);
  return free.toSorted((a, b) => scores[b] - scores[a])[0];
}

/** Without the features it has already, such as a second Agonizing Blast for a lesser cantrip. */
function news(free, found, { catalog }) {
  const has = new Set(Object.values(found.build.choices).flat());
  const others = free.filter((id) => !(catalog.features[id] && has.has(id)));
  return others.length ? others : free;
}

function best(free, { order, likes, catalog, marks }) {
  const wanted = order.find((id) => free.includes(id));
  if (wanted) return wanted;
  if (free.every((id) => catalog.spells[id])) return free.toSorted((a, b) => spellRank(a, marks, likes) - spellRank(b, marks, likes))[0];
  const feat = FEATS.find((id) => free.includes(id));
  if (feat) return feat;
  return free.toSorted((a, b) => markRank(marks.options[a]) - markRank(marks.options[b]))[0];
}
const markRank = (entry) => {
  const rank = MARK_ORDER.indexOf(entry?.mark);
  return rank < 0 ? MARK_ORDER.length : rank;
};
function spellRank(id, marks, { leaves = [] }) {
  const rank = markRank(marks.spells[id]);
  const place = SPELLS.indexOf(id);
  if (leaves.includes(id)) return SPELLS.length + 1;
  // Among the ones that work, taste decides. A simplified one is as good as any other.
  return rank < 2 ? (place < 0 ? SPELLS.length : place) : rank * 1000;
}

/** The ability to raise by 1: the main one to 20, then the next, without leaving odd scores where it can. */
function raise(free, picked, build, { likes, catalog }) {
  // The picks made so far are in these scores already.
  const { scores } = engine.computeSheet(build, catalog);
  const now = (ability) => scores[ability];
  const order = [...new Set([likes.main, likes.then, 'con', 'dex', 'wis', 'str', 'int', 'cha'])].filter((x) => free.includes(x) && now(x) < 20);
  const left = 2 - picked.length;
  return order.find((x) => now(x) % 2 === 1 || left === 2) ?? order[0] ?? free[0];
}

/** The money a character starts with besides its normal equipment (SRD page 24), without the 1d10. */
const MONEY = [[17, 20_000], [11, 5000], [5, 500]];
/** D64: what that money goes on. 'nothing' leaves them with their class's and background's equipment. */
const SPENDING = 'armor_and_potions';
const POTION = { id: 'potion-of-healing', cost: 50 };

/** Her bottles: one of each recipe that she knows, the most useful first, and then again. */
function brews(build, catalog) {
  const known = Object.entries(build.choices).filter(([key]) => /^class:witch.*#recipe/.test(key)).flatMap(([, picked]) => picked);
  // A tonic against one type of damage is brewed for an enemy, and she doesn't know whom she will meet.
  const { wants } = CLASSES.witch;
  const place = (id) => (wants.includes(id) ? wants.indexOf(id) : wants.length);
  const recipes = known.filter((id) => !catalog.magic_items[id].variants.length).toSorted((a, b) => place(a) - place(b));
  const level = build.levels.length + 1;
  const count = BREWS.find(([from]) => level >= from)[1] + (Object.values(build.choices).flat().some((id) => ['cauldron-witch', 'cauldron-witch-2'].includes(id)) ? 1 : 0);
  const bottles = {};
  for (let i = 0; i < count; i++) bottles[recipes[i % recipes.length]] = (bottles[recipes[i % recipes.length]] ?? 0) + 1;
  return bottles;
}

/**
 * What that money buys: the best armor the character is trained in and strong enough for, then
 * Potions of Healing, two or from level 11 on four. Magic items are the GM's choice (page 24), so
 * there are none.
 */
function shopping(build, gear, catalog) {
  const level = build.levels.length + 1;
  let money = MONEY.find(([from]) => level >= from)?.[1] ?? 0;
  if (!money || SPENDING === 'nothing') return {};
  const bought = {};
  const start = engine.createState(build, catalog);
  const sheet = engine.computePlaySheet(build, start, catalog);
  const armorClass = (carry) => engine.computePlaySheet(build, withGear(build, start, catalog, carry), catalog).armor_class.total;
  const price = ({ cost }) => (/ GP$/.test(cost) ? Number(cost.replace(/[^\d]/g, '')) : 0);
  const hasArmor = ordinary(gear, catalog).some((id) => catalog.armor[id] && catalog.armor[id].category !== 'shield');
  if (!hasArmor) {
    let best = armorClass({});
    for (const armor of Object.values(catalog.armor)) {
      const fits = sheet.armor_training.includes(armor.category) && armor.category !== 'shield' && sheet.scores.str >= (armor.strength ?? 0);
      if (!fits || price(armor) > money) continue;
      const now = armorClass({ [armor.id]: 1 });
      if (now <= best) continue;
      best = now;
      delete bought[Object.keys(bought)[0]];
      bought[armor.id] = 1;
    }
    for (const id in bought) money -= price(catalog.armor[id]);
  }
  const potions = Math.min(level >= 11 ? 4 : 2, Math.floor(money / POTION.cost));
  if (potions) bought[POTION.id] = potions;
  return bought;
}

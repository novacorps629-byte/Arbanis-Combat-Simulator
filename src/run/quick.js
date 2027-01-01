// Quick fights: from a request such as "four level 5 characters against two trolls" to a setup
// with everything filled in. The setup is an ordinary one, saved with the others. It also holds
// the characters that were made for it, each with what was asked for and its whole build, so that
// a saved fight stays the same when the way characters are made changes.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as engine from '../../engine/dist/index.js';
import { itemOf, itemTitle, unattuned, withGear } from '../rules/gear.js';
import { makeHero, staysBack } from './heroes.js';
import { findNamed, listing, slug } from './names.js';
import { placesFor } from './places.js';
import { readMembers, readRequest, readWants } from './request.js';

/** The folder whose setups and profiles are saved to, unless told otherwise: this repository. */
export const HOME = fileURLToPath(new URL('../../', import.meta.url));
const DEFAULT_MAP = 'open-field-20x12';
const LONGEST_ID = 60;
/** The tactics of a ready-made character, by class. */
export const TACTICS = {
  bard: 'careful-healer', cleric: 'careful-healer', druid: 'careful-healer',
  sorcerer: 'careful-caster', warlock: 'careful-caster', witch: 'careful-caster', 'witch-2': 'careful-caster', wizard: 'careful-caster',
  ranger: 'archer', rogue: 'archer',
  barbarian: 'front-line', fighter: 'front-line', monk: 'front-line', paladin: 'front-line',
};
/** What can be changed about a ready-made character, besides what can be changed about anyone. */
export const HERO_FIELDS = ['class', 'level', 'subclass', 'species', 'background', 'with', 'without'];

/** The source of the fights and tactics that were made on the fight screen (builder.js). */
export const MADE_HERE = 'the fight screen';

/** Whether a setup was made here, by a request or on the fight screen, or has characters that were. */
export const isQuick = ({ request, characters, source }) => Boolean(request || characters || source === MADE_HERE);

/** The content with the characters that these setups bring along. */
export function withCharacters(content, setups) {
  const own = setups.flatMap(({ characters = {} }) => Object.entries(characters));
  if (!own.length) return content;
  const characters = new Map(content.characters);
  for (const [id, { build }] of own) {
    if (characters.has(id) && JSON.stringify(characters.get(id)) !== JSON.stringify(build)) {
      throw new Error(`Two fights of this day each have their own "${id}", and those aren't the same.`);
    }
    characters.set(id, build);
  }
  return { ...content, characters };
}

/**
 * Makes a fight from a request.
 * @param {string} said
 * @param {object} content from loadContent
 * @param {{ map?: string, name?: string }} [how] a map, and a name to save it under
 * @returns {{ setup: object, filled: string[], isNew: boolean }} `filled` says what wasn't asked for. When the same
 *   fight is saved already, that one is given back
 */
export function makeFight(said, content, { map, name } = {}) {
  const asked = readRequest(said, content);
  const words = said.trim().replace(/\s+/g, ' ');
  const setup = {
    id: name ? slug(name) : shortened(slug(words)),
    name: '',
    type: 'setup',
    source: 'quick fight',
    request: words,
    map: map ? findNamed(content.maps, map, 'map').id : asked.map ?? DEFAULT_MAP,
    sides: [{ name: 'party', members: [] }, { name: 'enemies', members: [] }],
    limits: { maxRounds: 30 },
    options: { attackDowned: false },
  };
  if (!setup.id) throw new Error(`"${name}" isn't a name that a fight can be saved under.`);
  addAll(setup, asked.sides, content);
  arrange(setup, content);
  setup.name = name ?? nameOf(setup, content);

  const same = (other) => JSON.stringify({ ...other, id: '', sayAs: 0 }) === JSON.stringify({ ...setup, id: '', sayAs: 0 });
  const base = setup.id;
  for (let i = 2; content.setups.has(setup.id) || content.days.has(setup.id); i++) {
    const saved = content.setups.get(setup.id);
    if (saved && same(saved)) return { setup: saved, filled: asked.filled, isNew: false };
    if (name) throw new Error(`There is already a saved fight called "${setup.id}". Give this one another name, or change that one with "sim change ${setup.id}".`);
    setup.id = `${base}-${i}`;
  }
  return { setup, filled: asked.filled, isNew: true };
}

/** An id that isn't too long for a file, cut between two words. */
export function shortened(id) {
  if (id.length <= LONGEST_ID) return id;
  return id.slice(0, LONGEST_ID + 1).replace(/-[^-]*$/, '').replace(/(?:-(?:a|an|and|in|of|on|the|with|against))+$/, '');
}

// --- members ---------------------------------------------------------------------------------

/** Adds members to the sides, in the order of the sides: what readRequest or readMembers gave. */
function addAll(setup, sides, content) {
  const heroes = sides.flat().filter(({ hero }) => hero);
  const total = (id) => heroes.filter(({ hero }) => hero.class === id).length;
  const lone = Object.fromEntries(heroes.map(({ hero }) => [hero.class, total(hero.class) === 1 && !Object.values(setup.characters ?? {}).some((x) => x.class === hero.class)]));
  sides.forEach((members, i) => {
    for (const { hero, use, profile, carry, lair } of members) {
      const member = hero ? newHero(setup, hero, lone[hero.class], content) : {
        use,
        ...(profile || !content.characters.has(use) ? { profile: profile ?? tacticsOf(content.catalog.monsters[use], lair) } : { profile: 'careful-party' }),
        ...(carry ? { carry } : {}),
        ...(lair ? { lair } : {}),
      };
      setup.sides[i].members.push(member);
    }
  });
}

/** Makes a character and gives it an id that nobody else has. */
function newHero(setup, recipe, isLone, content) {
  const { catalog, characters, coverage } = content;
  setup.characters ??= {};
  // "druid" is also a creature.
  const base = catalog.monsters[recipe.class] || characters.has(recipe.class) ? `${recipe.class}-hero` : recipe.class;
  let id = base;
  let number = '';
  if (!isLone) for (number = 1; setup.characters[(id = `${base}-${number}`)] || (number === 1 && setup.characters[base]); number++);
  const made = makeHero(recipe, catalog, coverage, `${catalog.classes[recipe.class].name}${number && ` ${number}`}`);
  setup.characters[id] = { ...made.recipe, build: made.build };
  return {
    use: id,
    profile: TACTICS[recipe.class] === 'front-line' && staysBack(recipe, catalog) ? 'archer' : TACTICS[recipe.class],
    ...(Object.keys(made.carry).length ? { carry: made.carry } : {}),
  };
}

/** Someone who joins a saved fight, in words such as "a level 5 bard". */
export function joinFight(setup, sideName, said, content) {
  const members = readMembers(said, content, sideName === 'party');
  const levels = Object.values(setup.characters ?? {}).map(({ level }) => level);
  for (const { hero } of members) if (hero) hero.level ??= levels[0] ?? 3;
  joinMembers(setup, sideName, members, content);
}

/** The same for members as readMembers gives them. */
export function joinMembers(setup, sideName, members, content) {
  addAll(setup, setup.sides.map(({ name }) => (name === sideName ? members : [])), content);
}

/**
 * Changes one thing about a ready-made character, and makes it again.
 * @param {object} member of the setup, whose `use` is in its `characters`
 */
export function changeHero(setup, member, field, written, content) {
  const { catalog, coverage } = content;
  const { build: old, ...recipe } = structuredClone(setup.characters[member.use]);
  const wants = recipe.wants ?? [];
  const gear = recipe.gear ?? {};
  if (field === 'level') {
    recipe.level = Number(written);
    if (recipe.level < catalog.classes[recipe.class].subclass_level) delete recipe.subclass;
  } else if (field === 'with') {
    const more = readWants(written, content, recipe.class);
    recipe.wants = [...new Set([...wants, ...more.wants])];
    recipe.gear = { ...gear, ...more.gear };
    if (more.subclass) recipe.subclass = more.subclass;
  } else if (field === 'without') {
    const less = readWants(written, content, recipe.class);
    for (const id of less.wants) if (!wants.includes(id)) throw new Error(`Nobody asked for ${id.replaceAll('-', ' ')}. The computer chose it. Ask for something else with "${member.use}.with=".`);
    recipe.wants = wants.filter((id) => !less.wants.includes(id));
    recipe.gear = { ...gear, ...Object.fromEntries(Object.keys(less.gear).map((id) => [id, 0])) };
  } else {
    const [table, kind] = { class: ['classes', 'class'], subclass: ['subclasses', 'subclass'], species: ['species', 'species'], background: ['backgrounds', 'background'] }[field];
    recipe[field] = findNamed(new Map(Object.entries(catalog[table])), written.toLowerCase(), kind).id;
  }
  if (field === 'class') {
    // The rest belonged to the old class. Its species and what it was given stay.
    for (const key of ['subclass', 'background', 'wants']) delete recipe[key];
    delete setup.characters[member.use];
    const isLone = !Object.values(setup.characters).some((x) => x.class === recipe.class);
    const { carry, ...others } = newHero(setup, recipe, isLone, content);
    delete member.carry;
    Object.assign(member, others, carry ? { carry } : {});
    return;
  }
  const made = makeHero(recipe, catalog, coverage, old.name);
  setup.characters[member.use] = { ...made.recipe, build: made.build };
  delete member.carry;
  if (Object.keys(made.carry).length) member.carry = made.carry;
}

/** Remembers that someone was given this many of an item, for when the character is made again. */
export function rememberItem(setup, member, item, count) {
  const hero = setup.characters?.[member.use];
  if (hero) hero.gear = { ...hero.gear, [item]: count };
}

/** Forgets the characters that nobody in the fight is any more. */
export function prune(setup) {
  if (!setup.characters) return;
  const used = new Set(setup.sides.flatMap(({ members }) => members.map(({ use }) => use)));
  for (const id of Object.keys(setup.characters)) if (!used.has(id)) delete setup.characters[id];
  if (!Object.keys(setup.characters).length) delete setup.characters;
}

// --- tactics and places ----------------------------------------------------------------------

/** How a creature fights unless told otherwise, from what kind of creature it is. */
export function tacticsOf(monster, inLair = false) {
  const { id, name, cr, creature_type: type, abilities, traits, legendary_actions: legendary } = monster;
  const says = `${id} ${name}`;
  const spells = engine.monsterSpells(monster);
  const restored = traits.some((trait) => /\bRestoration\b/.test(trait.name));
  if (/undead/i.test(type) && abilities.int <= 7 || /ooze/i.test(type)) return 'mindless-undead';
  if (/construct/i.test(type) && abilities.int <= 7) return 'walking-armor';
  if (legendary.length && abilities.int <= 3) return 'rampaging-titan';
  // Whoever is at home, guards something or has nothing left to save itself for stays to the end.
  if (legendary.length && (inLair || traits.some((trait) => trait.stands_guard || trait.estranged || trait.name === 'One Fight Left'))) return 'steadfast-guardian';
  if (/\b(?:young|adult|ancient|elder)\b.*\bdragon\b/i.test(says)) return 'proud-dragon';
  // It gets a new body at home, so it has little to fear.
  if (/fiend/i.test(type) && abilities.int >= 8 && (restored || (/demon|devil/i.test(type) && Number(cr) >= 3))) return 'cruel-fiend';
  if (!legendary.length && /\b(?:guard|knight|veteran|soldier|hobgoblin|gladiator|scout|marshal|commander)\b/i.test(says)) return 'disciplined-soldiers';
  if (legendary.length || (spells.length && abilities.int >= 12)) {
    const watches = /celestial/i.test(type) && !traits.some((trait) => trait.feigns);
    return watches || (restored && /undead/i.test(type)) ? 'steadfast-guardian' : 'cunning-mastermind';
  }
  if (/\b(?:goblin|kobold|commoner)\b/.test(id) && !/\bboss\b/.test(id)) return 'cowardly-raiders';
  if (/beast|plant/i.test(type) || (traits.some((trait) => trait.pack_tactics) && abilities.int <= 6)) return 'wolf-pack';
  return 'eager-raiders';
}

/** Gives a place to everyone who has none. Those who have one keep it. */
export function arrange(setup, content) {
  const { catalog, characters, profiles } = content;
  const isBack = ({ use, profile }) => {
    const hero = setup.characters?.[use];
    if (hero) return staysBack(hero, catalog);
    if (characters.has(use)) return (profiles.get(profile)?.preferredRange?.[0] ?? 0) > 5;
    const best = (kind) => Math.max(0, ...catalog.monsters[use].actions.filter(({ attack }) => attack?.kind === kind).map(({ attack }) => attack.damage.reduce((sum, { average = 0 }) => sum + average, 0)));
    return best('ranged') > best('melee');
  };
  const sides = setup.sides.map(({ members }) => members.map((member) => ({ size: catalog.monsters[member.use]?.size ?? 'Medium', swims: Boolean(catalog.monsters[member.use]?.speed?.swim), back: isBack(member), at: member.at })));
  if (sides.flat().every(({ at }) => at)) return;
  const places = placesFor(content.maps.get(setup.map), sides);
  setup.sides.forEach(({ members }, i) => members.forEach((member, k) => {
    member.at = places[i][k];
  }));
}

// --- in words --------------------------------------------------------------------------------

const COUNTS = ['no', 'a', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const articled = (name) => `${/^[aeiou]/i.test(name) ? 'an' : 'a'} ${name}`;
const some = (n, name) => (n === 1 ? articled(name) : `${COUNTS[n] ?? n} ${plural(name)}`);
function plural(name) {
  const [first, ...rest] = name.split(' of ');
  const many = first.replace(/(?:man|f|fe|y|s|x|ch|sh|)$/, (end) => {
    if (end === 'man') return 'men';
    if (/^fe?$/.test(end)) return 'ves';
    if (end === 'y') return /[aeiou]y$/.test(first) ? 'ys' : 'ies';
    return end ? `${end}es` : 's';
  });
  return [many, ...rest].join(' of ');
}

/** "a level 5 Fighter, Cleric, Wizard and Rogue against two Trolls" */
export function nameOf(setup, content) {
  return setup.sides.map(({ members }) => {
    const groups = new Map();
    for (const { use, lair } of members) {
      const hero = setup.characters?.[use];
      const key = hero ? `${hero.level} ${hero.class}` : `${use}${lair ? ' in its lair' : ''}`;
      groups.set(key, { hero, use, lair, n: (groups.get(key)?.n ?? 0) + 1 });
    }
    let level = null;
    return listing([...groups.values()].map(({ hero, use, lair, n }) => {
      if (!hero) {
        level = null;
        return content.characters.get(use)?.name ?? `${some(n, content.catalog.monsters[use].name)}${lair ? ` in ${n > 1 ? 'their' : 'its'} lair` : ''}`;
      }
      const { name } = content.catalog.classes[hero.class];
      // "a level 5 Fighter, Cleric and Rogue": said once while it stays the same.
      const isSame = n === 1 && level === hero.level;
      level = n === 1 ? hero.level : null;
      return isSame ? name : n === 1 ? `a level ${hero.level} ${name}` : `${COUNTS[n] ?? n} level ${hero.level} ${plural(name)}`;
    }));
  }).join(' against ');
}

/** What was chosen for a fight, one line for each kind of member. */
export function choices(setup, content) {
  const { catalog, profiles, maps, coverage } = content;
  const lines = [];
  for (const { name, members, profile: shared } of setup.sides) {
    lines.push(`${name[0].toUpperCase()}${name.slice(1)}:`);
    const groups = Map.groupBy(members, ({ use, profile, lair }) => (setup.characters?.[use] ? use : `${use} ${profile} ${lair ? 'lair' : ''}`));
    for (const group of groups.values()) {
      const [{ use, profile = shared, carry = {}, lair }] = group;
      const fights = `${profiles.get(profile)?.name ?? profile ?? 'ordinary'} (${profile ?? 'no profile'})`;
      const starts = `Start${group.length === 1 ? 's' : ''} at ${listing(group.map(({ at }) => at))}.`;
      const hero = setup.characters?.[use];
      const carried = listing(Object.entries(carry).map(([id, n]) => (n > 1 ? `${n} ${plural(itemTitle(id, catalog))}` : itemTitle(id, catalog))));
      const extra = carried ? ` Carries ${carried} besides starting equipment.` : '';
      if (!hero) {
        const called = content.characters.get(use)?.name ?? (group.length === 1 ? catalog.monsters[use].name : `${group.length} ${plural(catalog.monsters[use].name)}`);
        lines.push(`  ${called}${lair ? `, in ${group.length === 1 ? 'its' : 'their'} lair` : ''}.${extra} Tactics: ${fights}. ${starts}`);
        continue;
      }
      const state = withGear(hero.build, engine.createState(hero.build, catalog), catalog, carry);
      const sheet = engine.computePlaySheet(hero.build, state, catalog);
      const useless = unattuned(state, catalog);
      const kind = [`level ${hero.level}`, catalog.species[hero.species].name, hero.subclass ? catalog.subclasses[hero.subclass].name : ''].filter(Boolean).join(', ');
      lines.push(`  ${hero.build.name} (${use}): ${kind}, ${catalog.backgrounds[hero.background].name}. AC ${sheet.armor_class.total}, ${sheet.max_hp.total} Hit Points.${extra}${useless.length ? ` Can't attune to ${listing(useless)}, so ${useless.length === 1 ? 'it does' : 'they do'} little or nothing.` : ''} Tactics: ${fights}. ${starts}`);
      if (sheet.untrained_armor) lines.push(`    Isn't trained with ${sheet.untrained_armor}, so it can't cast spells and has Disadvantage on everything with Strength or Dexterity (SRD page 92).`);
      const isShield = (written) => {
        const { item, base } = itemOf(written, catalog);
        const made = base ? [base] : catalog.magic_items[item] ? engine.magicItemBases(catalog, item) : [item];
        return made.length > 0 && made.every((id) => catalog.armor[id]?.category === 'shield');
      };
      if (Object.keys(carry).some(isShield) && !sheet.armor_training.includes('shield')) lines.push("    Isn't trained with Shields, so the Shield doesn't help and stays put away.");
      const spells = sheet.spells.map(({ id }) => id);
      if (!spells.length) continue;
      const idle = spells.filter((id) => coverage.spells[id]?.mark === 'no combat use');
      lines.push(`    Spells: ${spells.filter((id) => !idle.includes(id)).map((id) => catalog.spells[id].name).join(', ')}.${idle.length ? ` And ${idle.length === 1 ? 'one that does' : `${idle.length} that do`} nothing in a fight.` : ''}`);
    }
  }
  lines.push(`Map: ${maps.get(setup.map).name}.`);
  return lines;
}

// --- saving ----------------------------------------------------------------------------------

/** Writes a setup or profile to its folder. An older file is only replaced when `isChange`. */
export function saveFile(root, folder, data, { isChange = false } = {}) {
  const file = join(root, folder, `${data.id}.json`);
  const text = `${JSON.stringify(data, null, 2)}\n`;
  if (existsSync(file) && !isChange && readFileSync(file, 'utf8') !== text) throw new Error(`There is already something called "${data.id}" in ${folder}.`);
  writeFileSync(file, text);
}

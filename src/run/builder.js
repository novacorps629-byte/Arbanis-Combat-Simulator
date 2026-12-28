// The fight screen's side of the work (web/fight.html): a fight is made and changed step by step,
// with the same parts as a quick fight (quick.js), and saved with the others. The page holds the
// setup and sends it along with each change, so nothing here is remembered between two of them.

import * as engine from '../../engine/dist/index.js';
import { CONDITIONS, DEEDS, TARGETS } from '../ai/profile.js';
import { companionForms } from '../rules/familiars.js';
import { createFight } from '../rules/fight.js';
import { itemTitle } from '../rules/gear.js';
import { cautions } from './caution.js';
import { profileChecker } from './content.js';
import { problemsIn, preparePlan } from './fight.js';
import { gainsInLair } from './formats.js';
import { HERO_CLASSES } from './heroes.js';
import { idsIn } from './members.js';
import { classesOf, listing, slug } from './names.js';
import { arrange, changeHero, HOME, isQuick, joinMembers, MADE_HERE, nameOf, prune, rememberItem, saveFile, shortened, withCharacters } from './quick.js';
import { asSaved, MOST, ourParty } from './request.js';
import { unfinishedIn } from './unfinished.js';

const FIRST_MAP = 'open-field-20x12';
const LONGEST_NAME = 80;
/** Names that Windows keeps for itself, whatever comes after the dot. */
export const NOT_ON_WINDOWS = /^(?:con|prn|aux|nul|com\d|lpt\d)$/;

const refuse = (words) => { throw new Error(words); };

/** Every fight that uses a tactics profile, by the profile's id. */
function usersOf({ setups }) {
  const users = {};
  for (const { name, id, sides } of setups.values()) {
    const used = sides.flatMap(({ profile, members }) => [profile, ...members.flatMap((x) => [x.profile, x.familiar?.profile])]);
    for (const x of new Set(used.filter(Boolean))) (users[x] ??= []).push(name ?? id);
  }
  return users;
}

/** Creatures of the same name, such as the two Bandit Captains, with what their ids say about the difference. */
function toldApart(monsters) {
  const names = new Map();
  for (const { name } of monsters) names.set(name, (names.get(name) ?? 0) + 1);
  return monsters.map((monster) => {
    const own = `${slug(monster.name)}-`;
    return names.get(monster.name) > 1 && monster.id.startsWith(own) ? { ...monster, name: `${monster.name} (${monster.id.slice(own.length).replaceAll('-', ' ')})` } : monster;
  });
}

/** Everything that can be chosen on the screen. */
export function partsOf(content) {
  const { catalog, characters, maps, profiles } = content;
  const users = usersOf(content);
  const byName = (a, b) => a.name.localeCompare(b.name, 'en');
  return {
    characters: [...characters].map(([id, build]) => ({ id, name: build.name, level: build.levels.length + 1, class: catalog.classes[build.class_id].name, classes: classesOf(build, catalog) })),
    party: ourParty(content).map(({ use }) => use),
    classes: HERO_CLASSES.map((id) => ({
      id, name: catalog.classes[id].name, subclassFrom: catalog.classes[id].subclass_level,
      subclasses: Object.values(catalog.subclasses).filter((x) => x.class === id).map((x) => ({ id: x.id, name: x.name })),
    })),
    monsters: toldApart(Object.values(catalog.monsters)).map(({ id, name, cr, size, creature_type: type, ...rest }) => ({ id, name, cr, size, type, ...(gainsInLair(rest) ? { lair: true } : {}) })).sort(byName),
    maps: [...maps.values()].map((map) => (map.picture ? { ...map, picture: { ...map.picture, data: `/map-picture/${map.id}` } } : map)).sort(byName),
    strategies: [...profiles.values()].map((profile) => ({ ...profile, name: profile.name ?? profile.id, isOwn: profile.source === MADE_HERE, usedBy: users[profile.id] ?? [] })).sort(byName),
    words: { targets: TARGETS, conditions: Object.keys(CONDITIONS), deeds: Object.keys(DEEDS) },
    most: MOST,
  };
}

export const newFight = () => ({
  id: 'new', type: 'setup', source: MADE_HERE, map: FIRST_MAP,
  sides: [{ name: 'party', members: [] }, { name: 'enemies', members: [] }],
  limits: { maxRounds: 30 }, options: { attackDowned: false },
});

/** A saved fight, ready to be changed. Everyone's own tactics are written out. */
export function openFight(id, content) {
  if (content.days.has(id)) refuse('A day has several fights. Open one of those instead.');
  const setup = structuredClone(content.setups.get(id) ?? refuse('That saved fight is not there any more.'));
  for (const { profile, members } of setup.sides) for (const member of members) if (profile) member.profile ??= profile;
  return { ...look(setup, content), isOwn: isQuick(setup) };
}

/** What each change does to the setup. `at` names members, each by the number of its side and its own. */
const STEPS = {
  add(setup, { side, who, count = 1, profile }, content) {
    const { characters, catalog } = content;
    const { name } = setup.sides[side] ?? refuse('There is no such side.');
    if (!Number.isInteger(count) || count < 1) refuse('The number has to be a whole number, 1 or more.');
    const here = setup.sides.flatMap(({ members }) => members);
    let more;
    if (who.party) more = ourParty(content).filter(({ use }) => !here.some((x) => x.use === use));
    else if (who.class) {
      if (!HERO_CLASSES.includes(who.class)) refuse('There is no ready-made character of that class.');
      const { class: id, level, subclass } = who;
      more = Array.from({ length: Math.min(count, MOST + 1) }, () => ({ hero: { class: id, level, ...(subclass ? { subclass } : {}), wants: [], gear: {} } }));
    } else if (characters.has(who.use)) {
      if (count > 1 || here.some(({ use }) => use === who.use)) refuse(`There is only one ${characters.get(who.use).name}.`);
      more = [{ use: who.use, ...asSaved(who.use, content) }];
    } else if (Object.hasOwn(catalog.monsters, who.use)) more = Array.from({ length: Math.min(count, MOST + 1) }, () => ({ use: who.use, ...(profile ? { profile } : {}), ...(who.lair && gainsInLair(catalog.monsters[who.use]) ? { lair: true } : {}) }));
    else refuse('There is no such creature.');
    if (!more.length) refuse('All of them are in this fight already.');
    if (here.length + more.length > MOST) refuse(`${MOST} creatures is the most that one fight can have.`);
    joinMembers(setup, name, more, content);
  },
  hero(setup, { at, field, value }, content) {
    if (!['level', 'subclass'].includes(field)) refuse('Only the level and the subclass can be changed here.');
    const member = memberAt(setup, at);
    if (!setup.characters?.[member.use]) refuse('Only ready-made characters can have another level.');
    changeHero(setup, member, field, String(value), content);
  },
  carry(setup, { at, item, count }) {
    if (!Number.isInteger(count) || count < 0 || count > 1000) refuse('The number has to be a whole number from 0 to 1000.');
    const member = memberAt(setup, at);
    if (!Object.hasOwn(member.carry ?? {}, item)) refuse('Nobody there carries that.');
    member.carry = { ...member.carry, [item]: count };
    if (!count) delete member.carry[item];
    if (!Object.keys(member.carry).length) delete member.carry;
    rememberItem(setup, member, item, count);
  },
  map(setup, { map }, content) {
    if (!content.maps.has(map)) refuse('That map is not there any more.');
    setup.map = map;
    STEPS.arrange(setup);
  },
  /** Forgets every place, so that everyone gets a new one below. */
  arrange(setup) {
    for (const { members } of setup.sides) for (const member of members) {
      delete member.at;
      if (member.familiar) delete member.familiar.at;
    }
  },
};
const memberAt = ({ sides }, [side, i] = []) => sides[side]?.members[i] ?? refuse('Nobody is there any more.');

/** Makes one change to a setup from the page, or none, and says how the fight looks then. */
export function changeFight(sent, step, content) {
  const setup = structuredClone(sent);
  if (!Array.isArray(setup?.sides) || !setup.sides.every((side) => Array.isArray(side?.members)) || !content.maps.has(setup.map)) refuse("This fight can't be read. Open it again.");
  if (step) (Object.hasOwn(STEPS, step.do) ? STEPS[step.do] : refuse('There is no such change.'))(setup, step, content);
  return look(setup, content);
}

/** The setup, with a place for everyone, and what the page shows about it. */
function look(setup, content) {
  prune(setup);
  arrange(setup, content);
  const isFull = setup.sides.every(({ members }) => members.length);
  // The check wants somebody on each side, and until then the engine still refuses a place that is taken.
  const problems = isFull ? problemsIn(setup, content, engine.parseBuild) : [];
  if (problems.length) refuse(problems.join('\n'));
  const all = withCharacters(content, [setup]);
  const isEmpty = setup.sides.every(({ members }) => !members.length);
  const fight = isEmpty ? null : createFight(setup, all, '1');
  const creatures = fight?.opening[0].creatures ?? [];
  /** What a familiar is now and what else it could be, for the page to offer. */
  const formsOf = (id, owner) => {
    const keeper = fight.characters[owner];
    const forms = keeper ? companionForms(keeper.build, keeper.state, all.catalog) : [];
    const { form } = fight.encounter.combatants.find((c) => c.id === id).summon;
    return forms.some((x) => x.id === form) ? { form, forms } : {};
  };
  const ids = idsIn(setup);
  const places = new Map(setup.sides.flatMap(({ members }, side) => members.map((member, i) => [ids.get(member), [side, i]])));
  const unfinished = unfinishedIn(setup, all);
  const carried = setup.sides.flatMap(({ members }) => members.flatMap(({ carry = {} }) => Object.keys(carry)));
  return {
    setup,
    called: isFull ? nameOf(setup, content) : '',
    creatures: creatures.map(({ id, name, side, at, size = 1, hp, max, ac, owner }) => ({ id, name, side, at, size, hp, max, ac, member: places.get(owner ?? id), isFamiliar: Boolean(owner), ...(owner ? formsOf(id, owner) : {}) })),
    items: Object.fromEntries([...new Set(carried)].map((id) => [id, itemTitle(id, content.catalog)])),
    missing: [...Map.groupBy(unfinished.missing, ({ who }) => who)].map(([who, all]) => ({ who, what: listing(all.map(({ what }) => what)) })),
    // The first line is about the results, and there are none yet.
    notes: cautions({ quick: { unfinished } }).slice(1),
  };
}

/** An id for a file, from a name. */
function idFrom(name) {
  const id = shortened(slug(name));
  if (!id) refuse('The name needs at least one letter or digit.');
  if (NOT_ON_WINDOWS.test(id)) refuse(`Windows can't save anything called "${name}". Take another name.`);
  return id;
}
const tidyName = (name = '') => {
  const words = String(name).trim().replace(/\s+/g, ' ');
  return words.length > LONGEST_NAME ? refuse(`That name is too long. ${LONGEST_NAME} signs is the most.`) : words;
};

/**
 * Saves a fight. One that was made here keeps its file while it keeps its name, and any other name
 * makes a new fight. The playtest fights are never written over.
 * @param {{ setup: object, name?: string, from?: string }} sent `from` is the id of the saved fight that was opened
 * @returns {{ id: string, name: string }}
 */
export function saveFight({ setup: sent, name: given, from }, content, root = HOME) {
  const { setup } = changeFight(sent, null, content);
  for (const { name, members } of setup.sides) if (!members.length) refuse(`Nobody is on the side of the ${name} yet.`);
  const wanted = tidyName(given);
  const old = content.setups.get(from);
  const isTaken = (id) => content.setups.has(id) || content.days.has(id);
  let id;
  if (old && isQuick(old) && (!wanted || wanted === old.name)) id = from;
  else {
    const base = idFrom(wanted || nameOf(setup, content));
    id = base;
    if (wanted && isTaken(id)) refuse(`There is already a saved fight called "${(content.setups.get(id) ?? content.days.get(id)).name ?? id}". Take another name.`);
    for (let i = 2; isTaken(id); i++) id = `${base}-${i}`;
  }
  const { map, sides, limits, options, characters } = setup;
  const saved = {
    id, name: wanted || nameOf(setup, content), type: 'setup', source: MADE_HERE,
    ...(id === from && old.sayAs ? { sayAs: old.sayAs } : {}),
    map, sides, ...(limits ? { limits } : {}), ...(options ? { options } : {}), ...(characters ? { characters } : {}),
  };
  // Refuses a fight that can't be played, before it is saved.
  preparePlan({ ...content, setups: new Map([[id, saved]]) }, id, { kind: 'fight' });
  saveFile(root, 'setups', saved, { isChange: id === from });
  return { id, name: saved.name };
}

/**
 * Saves tactics under a name. Those that came with the simulator stay as they are.
 * @param {{ profile: object, name: string }} sent the profile's id is the one that was changed
 * @returns {{ id: string }}
 */
export function saveStrategy({ profile: sent, name: given }, content, root = HOME) {
  const name = tidyName(given) || refuse('Give the strategy a name.');
  const { id: from, priorities, focusFire, target, aggression, preferredRange, retreat, spending, teamwork, cunning, ruthless, rules } = Object(sent);
  const old = content.profiles.get(from);
  const isSame = old?.source === MADE_HERE && old.name === name;
  const id = isSame ? from : idFrom(name);
  if (!isSame && content.profiles.has(id)) refuse(`There is already a strategy called "${content.profiles.get(id).name ?? id}". Take another name.`);
  const profile = JSON.parse(JSON.stringify({ id, name, type: 'profile', source: MADE_HERE, priorities, focusFire, target, aggression, preferredRange, retreat, spending, teamwork, cunning, ruthless, rules }));
  const problems = profileChecker(content.catalog, content.characters)(profile);
  if (problems.length) refuse(problems.join('\n'));
  saveFile(root, 'profiles', profile, { isChange: isSame });
  return { id };
}

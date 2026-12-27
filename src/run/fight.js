// Getting a saved fight or day ready to be run, with any one-off changes, and playing it once.
//
// A plan is plain JSON, so that it can be sent to another processor core and saved with the
// results:
//
//   { id, name, kind: 'fight' | 'day', parts: [{ setup } | { rest }], healers, profiles, settings, changes, quick, opening, characters }
//
// `quick` is only there when a part was made from a request, and says what in it doesn't work yet.
//
// `profiles` holds every tactics profile the plan uses, as it is used. `opening` is a first move that
// the run asks for (opening.js), and `characters` are builds that take the place of the saved ones.
// Both are only there when a run needs them (official.js).

import { decide } from '../ai/decide.js';
import { applyOption, createFight } from '../rules/fight.js';
import { itemTitle } from '../rules/gear.js';
import { fightSettings } from '../rules/settings.js';
import { carriable } from './content.js';
import { checkDay, checkProfile, checkSetup, gainsInLair } from './formats.js';
import { idsIn } from './members.js';
import { findNamed, listing, plainly } from './names.js';
import { openingMove } from './opening.js';
import { arrange, changeHero, HERO_FIELDS, isQuick, joinFight, prune, rememberItem, tacticsOf, withCharacters } from './quick.js';
import { giveItems } from './request.js';
import { unfinishedIn } from './unfinished.js';

/** The side that the results are about: the one called "party", or else the first. */
export const ourSide = ({ sides }) => (sides.find(({ name }) => name === 'party') ?? sides[0]).name;

const DIALS = ['focusFire', 'aggression', 'spending', 'teamwork', 'cunning', 'ruthless', 'target', 'preferredRange'];
const PRIORITIES = ['kill', 'control', 'heal', 'protect', 'survive'];
const HEAL_FIRST = 'ally-hp-at-or-below-half';
/** A fight that hasn't ended after this many choices is stuck. */
const TOO_MANY = 50_000;

/**
 * A saved fight or day by name, with one-off changes. The saved files are never touched.
 * @param {object} content from loadContent
 * @param {string} said its id, its name or what it is spoken as
 * @param {object} [how]
 * @param {string[]} [how.set] changes such as "halvard.profile=eager-raiders" (see README)
 * @param {string[]} [how.add] members to add, such as "party:wizard@C7:careful-party"
 * @param {string[]} [how.without] members to leave out, by square, id or kind
 * @param {'fight'|'day'} [how.kind] to look only among those
 */
export function preparePlan(content, said, { set = [], add = [], without = [], kind } = {}) {
  const among = new Map([...(kind === 'day' ? [] : content.setups), ...(kind === 'fight' ? [] : content.days)]);
  const saved = structuredClone(findNamed(among, said, kind === 'day' ? 'saved day' : 'saved fight'));
  const isDay = saved.type === 'day';
  const plan = {
    id: saved.id,
    name: saved.name ?? saved.id,
    sayAs: saved.sayAs ?? [],
    kind: isDay ? 'day' : 'fight',
    parts: isDay
      ? saved.parts.map(({ fight, without: left = [], rest }) => (rest ? { rest } : { setup: leaveOut(structuredClone(content.setups.get(fight)), left) }))
      : [{ setup: saved }],
    healers: saved.healers ?? [],
    profiles: {},
    settings: {},
    changes: [],
  };
  const setups = plan.parts.flatMap(({ setup }) => setup ?? []);
  const profiles = new Map(content.profiles);

  for (const text of add) addMember(content, plan, setups, text);
  for (const text of without) {
    const before = setups.map(({ sides }) => sides.map(({ members }) => members.length).join());
    setups.forEach((setup) => leaveOut(setup, [text]));
    if (setups.every(({ sides }, i) => sides.map(({ members }) => members.length).join() === before[i])) throw new Error(`Nobody called "${text}" is in ${plan.name}, so nobody can be left out.`);
    plan.changes.push({ change: `without ${text}`, say: `without ${plainly(text)}` });
  }
  for (const text of set) applySet(content, plan, setups, profiles, text);

  for (const setup of setups) {
    prune(setup);
    arrange(setup, content);
  }
  const problems = setups.flatMap((setup) => problemsIn(setup, { ...content, profiles }));
  const all = withCharacters(content, setups);
  if (isDay) problems.push(...checkDay({ ...saved, parts: saved.parts.map(({ without: _, ...part }) => part) }, all));
  if (problems.length) throw new Error([`${plan.name} can't be run like this:`, ...new Set(problems)].join('\n'));
  for (const setup of setups) {
    for (const side of setup.sides) for (const member of side.members) {
      const names = [member.profile ?? side.profile, member.familiar?.profile];
      // A familiar has the profile with its own name unless the setup gives it another.
      if (all.characters.has(member.use)) names.push(...Object.keys(content.catalog.summons).filter((id) => profiles.has(id)));
      for (const name of names) if (name !== undefined) plan.profiles[name] = profiles.get(name);
    }
  }
  const quick = setups.filter(isQuick);
  if (quick.length) plan.quick = { unfinished: unfinishedIn({ sides: quick.flatMap(({ sides }) => sides), characters: Object.assign({}, ...quick.map(({ characters }) => characters)) }, all) };
  return plan;
}

/** What is wrong with a setup, in plain words. `readBuild` also looks at the characters it brings along. */
export function problemsIn(setup, { catalog, characters, maps, profiles }, readBuild) {
  const sizes = new Map([...Object.values(catalog.monsters).map(({ id, size }) => [id, size]), ...[...characters.keys()].map((id) => [id, 'Medium'])]);
  const items = new Set(['weapons', 'armor', 'gear', 'tools', 'magic_items'].flatMap((name) => Object.keys(catalog[name])));
  return checkSetup(setup, { maps, profiles, sizes, items, ...carriable(catalog), ...(readBuild ? { readBuild } : {}) });
}

const nameOfUse = (content, setups, use) => withCharacters(content, setups).characters.get(use)?.name ?? content.catalog.monsters[use]?.name;

function leaveOut(setup, names) {
  for (const side of setup.sides) {
    const ids = idsIn(setup);
    side.members = side.members.filter((member) => !names.some((name) => name === member.at || name === member.use || name === ids.get(member)));
  }
  return setup;
}

function addMember(content, plan, setups, text) {
  const match = /^(?:([^:@]+):)?([a-z0-9-]+)@([A-Z]{1,2}\d+)(?::([a-z0-9-]+))?$/.exec(text);
  if (!match) {
    // In words, for someone who gets a place, gear and tactics like everyone in a quick fight.
    const [, sideName, words] = /^(?:([^:@]+):)?([^:@]+)$/.exec(text) ?? [];
    if (!words) throw new Error(`"--add ${text}" isn't clear. Write it like "enemies:two wolves" or "party:wizard@C7:careful-party".`);
    for (const setup of setups) joinFight(setup, sideOf(setup, sideName).name, words, content);
    plan.changes.push({ change: `add ${text}`, say: `with ${words.trim()} added` });
    return;
  }
  const [, sideName, use, at, profile] = match;
  for (const setup of setups) {
    sideOf(setup, sideName).members.push({ use, at, ...(profile ? { profile } : {}) });
  }
  const known = nameOfUse(content, setups, use) ?? use;
  plan.changes.push({ change: `add ${text}`, say: `with ${known} added` });
}

function sideOf(setup, name = ourSide(setup)) {
  const side = setup.sides.find((x) => x.name === name);
  if (!side) throw new Error(`${setup.name ?? setup.id} has no side called "${name}".`);
  return side;
}

/** One change, "what=value". */
function applySet(content, plan, setups, profiles, text) {
  const cut = text.indexOf('=');
  if (cut < 1) throw new Error(`"--set ${text}" needs a name and a value, such as "halvard.profile=eager-raiders".`);
  const what = text.slice(0, cut).trim();
  const written = text.slice(cut + 1).trim();
  const value = valueOf(written);
  const done = (say) => plan.changes.push({ change: `${what}=${written}`, say });

  if (what === 'map') {
    for (const setup of setups) {
      setup.map = findNamed(content.maps, written, 'map').id;
      // The places of a quick fight were chosen for its map.
      if (isQuick(setup)) for (const { members } of setup.sides) for (const member of members) delete member.at;
    }
    return done(`on the map ${plainly(written)}`);
  }
  if (isSetting(what)) {
    fightSettings({ ...plan.settings, [what]: value }); // Refuses a value it can't have.
    plan.settings[what] = value;
    return done(`with ${what} set to ${written}`);
  }

  const dot = what.indexOf('.');
  const who = what.slice(0, dot < 0 ? undefined : dot);
  const field = dot < 0 ? '' : what.slice(dot + 1);
  const chosen = setups.flatMap((setup) => {
    const ids = idsIn(setup);
    const matching = (test) => setup.sides.flatMap((side) => side.members.filter((m) => test(m, side)).map((member) => ({ setup, side, member })));
    const found = matching((m, side) => [side.name, m.use, ids.get(m)].includes(who));
    // "Fighter" is every ready-made Fighter, whatever their numbers.
    return found.length ? found : matching((m) => setup.characters?.[m.use]?.class === who);
  });
  if (!chosen.length) {
    const names = [...new Set(setups.flatMap((setup) => [...setup.sides.map(({ name }) => name), ...idsIn(setup).values()]))];
    throw new Error(`There is nothing called "${who}" to change in ${plan.name}. You can change ${listing(names)}, a setting such as limits.maxRounds, or the map.`);
  }
  const everyone = [...new Set(chosen.map(({ side, member }) => (side.name === who ? `the ${who}` : nameOfUse(content, setups, member.use) ?? who)))];
  const whose = listing(everyone);
  const its = whose.endsWith('s') ? `${whose}'` : `${whose}'s`;

  if (HERO_FIELDS.includes(field)) {
    const heroes = chosen.filter(({ setup, member }) => setup.characters?.[member.use]);
    if (field === 'with' && heroes.length < chosen.length) {
      giveItems(chosen.filter((x) => !heroes.includes(x)).map(({ member }) => member), written.toLowerCase(), content);
      for (const { setup, member } of heroes) changeHero(setup, member, field, written, content);
      return done(`with ${whose} with ${written}`);
    }
    if (!heroes.length) throw new Error(`${whose} can't get another ${field}. Only ready-made characters can.`);
    for (const { setup, member } of heroes) changeHero(setup, member, field, written, content);
    return done(`with ${['with', 'without'].includes(field) ? `${whose} ${field} ${written}` : `${its} ${field} set to ${written}`}`);
  }
  if (field === 'profile') {
    const profile = findNamed(profiles, written, 'tactics profile');
    for (const { member } of chosen) member.profile = profile.id;
    return done(`with ${its} tactics set to ${profile.name ?? profile.id}`);
  }
  if (field === 'use') {
    // What was carried and the tactics belong to whoever had this place, so the newcomer brings its own.
    for (const { setup, member } of chosen) {
      member.use = written;
      delete member.carry;
      delete member.lair;
      if (profiles.has(`careful-${written}`)) member.profile = `careful-${written}`;
      else if (isQuick(setup) && content.catalog.monsters[written]) {
        member.profile = tacticsOf(content.catalog.monsters[written]);
        delete member.at; // It may need more room.
      }
    }
    return done(`with ${nameOfUse(content, setups, written) ?? written} in place of ${whose}`);
  }
  if (field === 'at') {
    if (chosen.length > setups.length) throw new Error(`"${who}" is more than one creature, and they can't all start at ${written}.`);
    for (const { member } of chosen) member.at = written;
    return done(`with ${whose} starting at ${written}`);
  }
  if (field === 'lair') {
    if (typeof value !== 'boolean') throw new Error(`"--set ${text}" needs yes or no.`);
    const none = value && chosen.find(({ member }) => !gainsInLair(content.catalog.monsters[member.use]));
    if (none) throw new Error(`${nameOfUse(content, setups, none.member.use) ?? who} gets nothing more in a lair by the rules.`);
    for (const { setup, member } of chosen) {
      // At home it fights to the end, unless it was given tactics of its own.
      const monster = content.catalog.monsters[member.use];
      if (isQuick(setup) && member.profile === tacticsOf(monster, member.lair)) member.profile = tacticsOf(monster, value);
      if (value) member.lair = true;
      else delete member.lair;
    }
    return done(`with ${whose} ${value ? 'in' : 'away from'} ${chosen.length > setups.length ? 'their lairs' : 'its lair'}`);
  }
  if (field.startsWith('carry.')) {
    const item = field.slice(6);
    for (const { setup, member } of chosen) {
      member.carry = { ...member.carry, [item]: value };
      rememberItem(setup, member, item, value);
      if (value === 0) delete member.carry[item];
    }
    return done(`with ${whose} carrying ${written} ${item.includes(':') ? itemTitle(item, content.catalog) : plainly(item)}`);
  }

  // Anything else is a part of the tactics profile, changed in a copy of it.
  for (const { side, member } of chosen) {
    const name = member.profile ?? side.profile;
    const old = profiles.get(name) ?? { id: 'ordinary', name: 'Ordinary' };
    const changed = tuned(structuredClone(old), field, value, text);
    const [plain, , before = ''] = /^(.*?)(-with-(.*))?$/.exec(old.id);
    const id = `${plain}-with-${[before, `${field}-${written}`].filter(Boolean).join('-')}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '');
    const profile = { ...changed, id };
    delete profile.sayAs;
    const problems = checkProfile(profile);
    if (problems.length) throw new Error(`"--set ${text}" can't be done. ${problems.join(' ')}`);
    profiles.set(id, profile);
    member.profile = id;
  }
  const said = field === 'heal-first' ? 'healing rule' : field;
  return done(`with ${its} ${said} set to ${written}`);
}

const isSetting = (name) => {
  try {
    fightSettings({ [name]: undefined });
    return true;
  } catch (error) {
    // The name is known, and only the missing value isn't right.
    return !/There is no|isn't a|unknown/i.test(error.message);
  }
};

const WORDS = { on: true, true: true, yes: true, off: false, false: false, no: false };
function valueOf(text) {
  if (Object.hasOwn(WORDS, text)) return WORDS[text];
  if (text !== '' && Number.isFinite(Number(text))) return Number(text);
  return text;
}

/** A profile with one dial, priority or rule changed. */
function tuned(profile, field, value, text) {
  const [group, name] = [field.split('.')[0], field.split('.').slice(1).join('.')];
  if (PRIORITIES.includes(field)) return { ...profile, priorities: { ...profile.priorities, [field]: value } };
  if (group === 'priorities' || group === 'retreat') return { ...profile, [group]: { ...profile[group], [name]: value } };
  if (field === 'target') return { ...profile, target: String(value).split(',') };
  if (field === 'preferredRange') return { ...profile, preferredRange: String(value).split(/[-,]/).map(Number) };
  if (DIALS.includes(field)) return { ...profile, [field]: value };
  if (field === 'heal-first') {
    if (typeof value !== 'boolean') throw new Error(`"--set ${text}" should be on or off.`);
    const others = (profile.rules ?? []).filter((rule) => rule.if !== HEAL_FIRST || rule.do !== 'heal');
    return { ...profile, rules: [{ if: HEAL_FIRST, do: 'heal', strength: 'always', on: value }, ...others] };
  }
  if (group === 'rule') {
    const rules = profile.rules ?? [];
    if (!rules.some((rule) => rule.if === name || rule.do === name)) {
      throw new Error(`The profile ${profile.id} has no rule about "${name}".${rules.length ? ` Its rules are about ${listing(rules.map((rule) => rule.if))}.` : ''}`);
    }
    return { ...profile, rules: rules.map((rule) => (rule.if === name || rule.do === name ? { ...rule, on: value } : rule)) };
  }
  throw new Error(`"${field}" can't be changed. Use profile, use, at, carry.<item>, ${HERO_FIELDS.join(', ')}, heal-first, rule.<name>, ${listing([...DIALS, ...PRIORITIES, 'retreat.whenHpBelow'], 'or')}.`);
}

/** The content a plan is played with: the saved content, and the plan's own profiles and characters. */
export function contentFor(content, plan) {
  const all = withCharacters(content, plan.parts.flatMap(({ setup }) => setup ?? []));
  return {
    ...all,
    characters: plan.characters ? new Map([...all.characters, ...Object.entries(plan.characters)]) : all.characters,
    profiles: new Map(Object.entries(plan.profiles)),
  };
}

/**
 * Plays one fight to its end, with the 'fast' tactics or the 'full' ones, which look ahead. `watch`
 * sees the state before each choice. `opening` is a first move that the run asks for (opening.js).
 */
export function playFight(setup, content, seed, settings = {}, carried = {}, tactics = 'fast', watch = () => {}, opening = null) {
  let state = createFight(setup, content, seed, settings, carried);
  const events = [...state.opening];
  for (let choices = 0; !state.over; choices++) {
    if (choices === TOO_MANY) throw new Error(`The fight didn't end after ${TOO_MANY} choices. It was in round ${state.encounter.round}.`);
    watch(state);
    const done = applyOption(state, (opening && openingMove(state, opening)) ?? decide(state, content.profiles, tactics));
    state = done.state;
    events.push(...done.events);
  }
  return { state, events };
}

/** The seed of one fight of a batch. It doesn't depend on which core plays it, or on the others. */
export const seedOf = (seed, number) => `${seed}-${number}`;

/**
 * Which tactics a batch uses (D9): `wanted` goes by its size, and `used` is that unless the command
 * asked for one of them.
 */
export function tacticsFor(fights, asked, settings = {}) {
  const upTo = fightSettings(settings)['tactics.fullUpTo'];
  const wanted = fights > upTo ? 'fast' : 'full';
  return { wanted, used: asked ?? wanted, upTo, ...(asked ? { asked: true } : {}) };
}

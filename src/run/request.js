// Reading a fight as someone says it: "four level 5 characters against two trolls", or "a level 5
// wizard with fireball, Halvard and a cleric versus six goblins and a goblin boss on the forest road".
//
// Nothing is guessed at in silence. A word that can't be placed is an error that says which word,
// and what the computer had to fill in is said back by whoever uses this.

import { magicItemBases } from '../../engine/dist/index.js';
import { gainsInLair } from './formats.js';
import { HERO_CLASSES } from './heroes.js';
import { listing, plainly } from './names.js';

const EXAMPLE = 'Say it like "four level 5 characters against two trolls".';
const COUNTS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const ORDINALS = ['zeroth', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth',
  'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth'];
/** "An adult red dragon in its lair" */
const IN_LAIR = / (?:in|inside|at) (?:its|their|his|her|the|a) (?:own )?lairs?(?= |$)/;
/** The word between the two sides. "Two weapon fighting" isn't one. */
const AGAINST = /(?<! weapon)\s(?:against|versus|vs|v|fighting|fights?|fought|facing|faces?|taking on|takes? on|battling|battles?(?! ?-?masters?\b))\s/;
const OPENING = /^(?:(?:please|ok|okay|now|can you|could you|i want to|i would like to|lets|let us|simulate|run|play|try|set up|setup|make|do|see|test|a|the|one)\s+)*(?:fight|battle|combat|encounter|simulation)\b\s*(?:(?:with|of|where|for)\s+)?(?=\S)/;
const POLITE = /^(?:please|ok|okay|now|can you|could you|i want to|i would like to|lets|let us|simulate|run|play|try|set up|setup|make|do|see|test|what if|how would|how do|how does)\s+/;
/** The party that "four characters" are, in this order. */
const USUAL = ['fighter', 'cleric', 'wizard', 'rogue', 'ranger', 'paladin', 'bard', 'barbarian', 'druid', 'monk', 'sorcerer', 'warlock'];
const ANYONE = /^(?:characters?|adventurers?|heroe?s?|pcs?|player characters?|players?|party members?|people)$/;
const OUR_PARTY = /^(?:(?:the|my|our) (?:whole |usual )?(?:party|group|team|heroes))$/;
/** Names that the 2024 rules changed, as people still say them. */
const OLD_NAMES = { thug: 'tough', 'cult fanatic': 'cultist fanatic', veteran: 'warrior veteran' };
const GEAR = ['weapons', 'armor', 'gear', 'magic_items'];
const SKILLS = ['spells', 'feats', 'features', 'subclasses'];
/** No map has room for more, and no fight with more ends in a sensible time. */
export const MOST = 60;

/**
 * Reads a request.
 * @param {string} said
 * @param {object} content from loadContent
 * @returns {{ sides: object[][], map?: string, filled: string[] }} two lists of members, each either
 *   `{ hero: recipe }` or `{ use }`, the map if one was named, and what was filled in, in words
 */
export function readRequest(said, content) {
  let text = tidy(said, content);
  if (!text) throw new Error(`Say who fights whom. ${EXAMPLE}`);
  for (let before; before !== text;) {
    before = text;
    text = text.replace(OPENING, '').replace(POLITE, '');
  }
  const place = readMap(text, content);
  text = place.text;
  const filled = [];
  const ways = AGAINST.test(` ${text} `) ? [[text.split(AGAINST)]] : betweenAnd(text);
  let problem;
  for (const [halves] of ways) {
    if (halves.length !== 2 || halves.some((half) => !half?.trim())) throw new Error(`There should be two sides, with "against" between them. ${EXAMPLE}`);
    try {
      const sides = halves.map((half, i) => readSide(half.replace(/^[\s,]+|[\s,]+$/g, ''), content, i === 0));
      if (sides[0].length + sides[1].length > MOST) throw new Error(`That is ${sides[0].length + sides[1].length} creatures, and ${MOST} is the most that one fight can have.`);
      fillLevels(sides, filled);
      return { sides, ...(place.map ? { map: place.map } : {}), filled };
    } catch (error) {
      problem ??= error;
    }
  }
  if (place.unknown && /^I don't know/.test(problem?.message)) problem.message += ` The maps are ${listing([...content.maps.values()].map(({ name }) => name))}.`;
  throw problem ?? new Error(`Say who they are up against. ${EXAMPLE}`);
}

/** One member or several, as "a level 5 wizard with fireball", for adding to a fight. */
export function readMembers(said, content, isParty = true) {
  return readSide(tidy(said, content), content, isParty);
}

/** What someone may be given or know, such as "fireball and a longbow". */
/** `classId` is whose it will be, if that is known: a Wizard's shield is the spell. */
export function readWants(said, content, classId) {
  const hero = { class: classId, wants: [], gear: {} };
  for (const part of tidy(said, content).split(/,| and /).map((x) => x.trim()).filter(Boolean)) want(hero, part, content);
  return hero;
}

/** Small letters and single spaces. Names that hold an "and" keep it, so that they aren't cut in two. */
function tidy(asSaid, { catalog }) {
  // "Witch 2.0" is a name, and not a number of anyone.
  const said = String(asSaid).replace(/\b(witch|seer)(?:es|s)? 2\.0\b/gi, '$1 2');
  // "Level-3" is level 3, but "level -3" is nothing, and neither is "2.5 goblins".
  const [impossible] = /(?<![^\s,])[-−–]\d+|\d+\.\d+/.exec(said) ?? [];
  if (impossible) throw new Error(/\b(?:level|lvl)s?\s*$/i.test(String(said).split(impossible)[0]) ? `Characters have a level from 1 to 20, not ${impossible}.` : `"${impossible}" can't be a number of anyone here.`);
  let asked = ` ${String(said).toLowerCase()} `;
  // "Waking Elder Dragon (Silver)" is one name, and brackets around anything else set it apart.
  for (const { name } of Object.values(catalog.monsters)) {
    const [, kind, which] = /^(.+) \((.+)\)$/.exec(name.toLowerCase()) ?? [];
    if (kind) asked = asked.replaceAll(`${kind} (${which})`, `${kind} ${which}`).replaceAll(`${kind}s (${which})`, `${kind} ${which}`);
  }
  let text = asked
    .replace(/['’]/g, '')
    .replace(/\b(vs?)\./g, '$1')
    .replace(/[.!?;:"“”()]+/g, ' , ')
    .replace(/\b(\d+)\s?x\b|\bx\s?(\d+)\b/g, '$1$2')
    .replace(/-/g, ' ')
    .replace(/&/g, ' and ')
    .replace(/\s+/g, ' ');
  // "Plus one longsword" is how a +1 longsword sounds, but "a wizard plus two trolls" is a list.
  const forged = [...Object.values(catalog.weapons), ...Object.values(catalog.armor)].flatMap(({ name }) => [plain(name), plain(name).replace(/ armor$/, '')]);
  text = text.replace(/\bplus (one|two|three|[1-3]) (?=(\w+(?: \w+)?))/g, (all, n, next) =>
    ([next, next.split(' ')[0]].flatMap(singulars).some((words) => ['weapon', 'armor', ...forged].some((name) => name === words || name.startsWith(`${words} `))) ? `+${number(n)} ` : all));
  for (const table of [...GEAR, ...SKILLS]) {
    for (const { name } of Object.values(catalog[table])) {
      if (!/ and /i.test(name)) continue;
      text = text.replaceAll(` ${plain(name)} `, ` ${plain(name).replaceAll(' and ', ' ~ ')} `);
    }
  }
  return text.replace(/\s*,[\s,]*/g, ',').replace(/^[\s,]+|[\s,]+$/g, '').replaceAll(',', ' , ').replace(/ ?, and /g, ' , ').replace(/\bplus\b/g, 'and');
}
const plain = (text) => String(text).toLowerCase().replaceAll(' ~ ', ' and ').replace(/['’]/g, '').replace(/[^a-z0-9+]+/g, ' ').trim();

/** "Between six goblins and a wizard" can be cut at any "and". The first that makes sense is used. */
function betweenAnd(text) {
  const cuts = [...text.matchAll(/ and /g)].map(({ index }) => [[text.slice(0, index), text.slice(index + 5)]]);
  if (!cuts.length || !/^between /.test(text)) throw new Error(`Say who they are up against, with "against" between the two sides. ${EXAMPLE}`);
  return cuts.map(([[a, b]]) => [[a.replace(/^between /, ''), b]]);
}

function readMap(text, { maps }) {
  let unknown = false;
  // A lair is no map, whatever a map is called.
  for (const { index, 0: word } of [...text.matchAll(/ (?:on|in|at|inside) /g)].reverse()) {
    const said = text.slice(index + word.length).replace(/^(?:the|a|an) /, '').replace(/ map$/, '').replace(/[ ,]+$/, '');
    const words = said.split(' ');
    const found = [...maps.values()].filter(({ id, name, sayAs = [] }) => {
      const names = [id.replace(/-\d+x\d+$/, ''), name, ...sayAs].map(plainly);
      return names.includes(plainly(said)) || plainly(id) === plainly(said) || (words.length > 0 && names.some((x) => words.every((w) => x.split(' ').includes(w))));
    });
    if (found.length === 1) return { map: found[0].id, text: text.slice(0, index).replace(/[ ,]+$/, '') };
    if (found.length > 1) throw new Error(`"${said}" could be the map ${listing(found.map(({ name }) => name), 'or')}. Say which.`);
    unknown = true;
  }
  return { text, unknown };
}

const number = (word) => (/^\d+$/.test(word) ? Number(word) : COUNTS.indexOf(word));

/** Everyone on one side. A level goes on to those after it, until another is said. */
function readSide(text, content, isParty) {
  const members = [];
  let level;
  let last = []; // Whoever "with ..." is about.
  let isGiving = false;
  const parts = text
    .replace(/\b(?:who (?:has|have|knows?|carries|carry)|carrying|wearing|wielding|using|armed with|knowing|and has|and have)\b/g, 'with')
    .split(/ , | and /).map((x) => x.replaceAll(' ~ ', ' and ').trim()).filter(Boolean);
  const giveAll = (words) => {
    giveItems(last, words, content);
  };
  for (const said of parts) {
    const part = said.replace(IN_LAIR, '');
    const [who, ...given] = part.split(/(?:^| )with /);
    const head = who.trim();
    if (head) {
      const found = readLevel(head);
      const words = found.rest.replace(/^(?:all|each|both|every one|everyone)(?: of them)?(?: |$)/, '').replace(/^(?:are|is|at|of|being)(?: |$)/, '').trim();
      if (found.level !== undefined && !words) {
        // "All level 5", for whoever has none yet.
        const without = members.filter(({ hero }) => hero && hero.level === undefined);
        for (const { hero } of without) hero.level = found.level;
        level = found.level;
        continue;
      }
      // "With mace and shield" goes on with the giving, though a Shield Guardian has that word too.
      if (isGiving && found.level === undefined && isThing(words, content) && last.every((x) => x.hero)) {
        giveAll(part);
        continue;
      }
      let more;
      try {
        more = readWho(words, found.level, content, isParty);
      } catch (error) {
        if (!isGiving) throw error;
        try {
          giveAll(part);
          continue;
        } catch {
          throw error;
        }
      }
      level = found.level ?? level;
      if (part !== said) {
        const other = more.find(({ use }) => !gainsInLair(content.catalog.monsters[use]));
        if (other) throw new Error(`${other.hero ? 'A character' : content.catalog.monsters[other.use]?.name ?? 'A character'} gets nothing more in a lair by the rules, so leave that out.`);
        for (const one of more) one.lair = true;
      }
      for (const { hero } of more) if (hero) hero.level ??= level;
      members.push(...more);
      last = more;
      isGiving = false;
    }
    for (const words of given) {
      isGiving = true;
      const found = readLevel(words);
      giveAll(found.rest || words);
    }
  }
  if (!members.length) throw new Error(`Nobody is on ${isParty ? 'the first' : 'the second'} side. ${EXAMPLE}`);
  return members;
}

/** Takes "level 5", "5th level" or "lvl five" out of some words. */
function readLevel(text) {
  const all = [...COUNTS, ...ORDINALS].join('|');
  const match = new RegExp(`\\b(?:(?:levels?|lvl) (\\d+|${all})|(\\d+)(?:st|nd|rd|th) (?:level|lvl)|(${ORDINALS.join('|')}) (?:level|lvl))\\b`).exec(text);
  if (!match) return { rest: text };
  const [whole, after, digits, ordinal] = match;
  const said = after ?? digits ?? ordinal;
  const level = ORDINALS.includes(said) ? ORDINALS.indexOf(said) : number(said);
  if (level < 1 || level > 20) throw new Error(`Characters have a level from 1 to 20, not ${level}.`);
  return { level, rest: text.replace(whole, ' ').replace(/\s+/g, ' ').replace(/ (?:at|of) ?$/, '').trim() };
}

function readCount(text) {
  const all = COUNTS.slice(1).join('|');
  const match = new RegExp(`^(?:(a |one )?(pair|couple)(?: of)?|(?:(a|one|two|three) )?dozen(?: of)?|(\\d+|${all})|(an?|the|some))\\b\\s*(.*)$`).exec(text);
  if (!match) return { count: 1, rest: text };
  const [, , two, dozens, digits, article, rest] = match;
  if (two) return { count: 2, rest, isSaid: true };
  if (/^(?:(?:a|one|two|three) )?dozen/.test(text)) return { count: 12 * ({ two: 2, three: 3 }[dozens] ?? 1), rest, isSaid: true };
  if (digits) return { count: number(digits), rest, isSaid: true };
  if (article === 'some') throw new Error(`Say how many ${rest} there are.`);
  return { count: 1, rest };
}

/** Whoever these words name: characters to be made, characters with a sheet, or creatures. */
function readWho(words, level, content, isParty) {
  const { catalog, characters } = content;
  if (OUR_PARTY.test(words) && level === undefined) return ourParty(content);
  let { count, rest, isSaid } = readCount(words);
  if (/^(?:party|group|team) of /.test(rest)) ({ count, rest, isSaid } = readCount(rest.replace(/^(?:party|group|team) of /, '')));
  if (/^(?:party|group|team|adventuring party)$/.test(rest)) return USUAL.slice(0, 4).map((id) => ({ hero: { class: id, level, wants: [], gear: {} } }));
  if (!rest) throw new Error(`"${words}" doesn't say who they are.`);
  if (count < 1) throw new Error(`There can't be ${count} ${rest}.`);
  if (count > MOST) throw new Error(`${count} ${rest} are too many. ${MOST} creatures is the most that one fight can have.`);
  const isCounted = isSaid || rest !== words;
  const several = (make) => Array.from({ length: count }, (_, i) => make(i));
  if (ANYONE.test(rest)) return several((i) => ({ hero: { class: USUAL[i % USUAL.length], level, wants: [], gear: {} } }));

  const sheet = [...characters].find(([id, { name }]) => [id, name].map(plain).includes(rest) || singulars(rest).some((x) => [id, name].map(plain).includes(x)));
  if (sheet) {
    if (level !== undefined) throw new Error(`${sheet[1].name} has a character sheet of level ${sheet[1].levels.length + 1}, so no other level can be used.`);
    if (count > 1) throw new Error(`There is only one ${sheet[1].name}.`);
    return [{ use: sheet[0], ...asSaved(sheet[0], content) }];
  }

  // A Druid is also a creature. It is the creature when it is an enemy with no level.
  const creature = findCreature(rest, catalog);
  const isEnemy = level === undefined && creature.exact && !isParty;
  const hero = isEnemy ? null : readHero(rest, catalog);
  if (hero?.class && !hero.unknown) return several(() => ({ hero: { ...structuredClone(hero.recipe), level } }));
  if (creature.exact || creature.close?.length === 1) {
    if (level !== undefined) throw new Error(`${catalog.monsters[creature.exact ?? creature.close[0]].name} is a creature from the rules, and those have no level.`);
    if (!isCounted && creature.isPlural) throw new Error(`Say how many ${rest} there are.`);
    return several(() => ({ use: creature.exact ?? creature.close[0] }));
  }
  if (hero?.unknown) throw new Error(`I don't know what "${hero.unknown}" means in "${words}".`);
  if (creature.close?.length) {
    const names = creature.close.map((id) => catalog.monsters[id].name);
    throw new Error(`There are several kinds of ${rest}: ${listing(names.slice(0, 8), 'or')}${names.length > 8 ? ' and others' : ''}. Say which.`);
  }
  const near = nearest(rest, catalog);
  throw new Error(`I don't know anyone called "${rest}".${near.length ? ` Did you mean ${listing(near, 'or')}?` : ' "sim list creatures" has all the names.'}${isSaid || isParty ? '' : ` ${EXAMPLE}`}`);
}

/** The usual party: the characters of the first saved fight where a whole side has sheets. */
export function ourParty(content) {
  const sides = [...content.setups.values()].filter(({ characters }) => !characters).flatMap(({ sides: all }) => all);
  const found = sides.filter(({ members }) => members.every(({ use }) => content.characters.has(use))).sort((a, b) => b.members.length - a.members.length)[0];
  if (!found) throw new Error('No saved fight has a party to take. Name the characters instead.');
  return found.members.map(({ use }) => ({ use, ...asSaved(use, content) }));
}

const SAVED_TACTICS = {
  bard: 'careful-healer', cleric: 'careful-healer', druid: 'careful-healer',
  sorcerer: 'careful-caster', warlock: 'careful-caster', wizard: 'careful-caster', witch: 'careful-caster', 'witch-2': 'careful-caster',
  ranger: 'archer', rogue: 'archer',
  barbarian: 'front-line', fighter: 'front-line', monk: 'front-line', paladin: 'front-line',
};

/** The tactics and extra items that someone with a sheet has in the saved fights, or on its own sheet. */
export function asSaved(use, { setups, profiles, characters }) {
  const member = [...setups.values()].filter(({ characters: own }) => !own).flatMap(({ sides }) => sides.flatMap(({ members }) => members)).find((x) => x.use === use);
  const sheet = characters?.get(use);
  const isFromScreen = sheet?.source === 'the character screen';
  const byClass = isFromScreen ? SAVED_TACTICS[sheet.class_id] : undefined;
  const profile = member?.profile ?? (profiles.has(`careful-${use}`) ? `careful-${use}` : (byClass && profiles.has(byClass) ? byClass : undefined));
  // The character screen says what its own characters carry now. A saved fight may hold what one carried before.
  const carry = isFromScreen ? sheet.carry : member?.carry ?? sheet?.carry;
  return { ...(profile ? { profile } : {}), ...(carry && Object.keys(carry).length ? { carry: { ...carry } } : {}) };
}

const FILLER = ['a', 'an', 'the', 'of', 'human', 'character', 'characters', 'adventurer', 'adventurers', 'domain', 'path', 'college', 'circle', 'oath', 'warrior', 'patron', 'sorcery', 'way'];
/** A class with its subclass and species: "dwarf life cleric", "evoker wizards". */
function readHero(text, catalog) {
  let words = text.split(' ');
  const recipe = { class: undefined, wants: [], gear: {} };
  const take = (names) => {
    for (const name of names) {
      const wanted = name.split(' ');
      const at = words.findIndex((_, i) => wanted.every((w, k) => words[i + k] === w || (k === wanted.length - 1 && words[i + k] !== undefined && singulars(words[i + k]).includes(w))));
      if (at < 0) continue;
      words = [...words.slice(0, at), ...words.slice(at + wanted.length)];
      return true;
    }
    return false;
  };
  // There is no class of that name, but everyone knows what an archer is.
  if (take(['archer'])) {
    recipe.gear.longbow = 1;
    if (!HERO_CLASSES.some((id) => words.some((w) => singulars(w).includes(id)))) words.push('fighter');
  }
  // Witch 2.0 is looked for first, or its first word would be taken for the witch.
  const isSecond = (id) => id === 'witch-2';
  const called = (name) => plain(name).replace(/ 2 0$/, ' 2');
  const own = HERO_CLASSES.toSorted((a, b) => isSecond(b) - isSecond(a)).find((id) => take([called(catalog.classes[id].name)]));
  const subclasses = Object.values(catalog.subclasses).filter((x) => HERO_CLASSES.includes(x.class)).sort((a, b) => isSecond(b.class) - isSecond(a.class));
  const short = (name) => called(name).split(' ').filter((w) => !FILLER.includes(w)).join(' ');
  const subclass = subclasses.find((x) => (own ? x.class === own : true) && take([called(x.name), short(x.name), ...(own ? short(x.name).split(' ').filter((w) => w.length > 3 && w !== 'open') : [])]));
  recipe.class = own ?? subclass?.class;
  if (subclass) recipe.subclass = subclass.id;
  if (!recipe.class) {
    const other = Object.values(catalog.classes).find((x) => take([plain(x.name)]));
    if (!other) return null;
    throw new Error(`There is no ready-made ${other.name}. Name a character who is one instead.`);
  }
  const species = Object.values(catalog.species).find((x) => take([plain(x.name), ...(x.id === 'half-lamp' ? ['dhampir'] : [])]));
  if (species) recipe.species = species.id;
  const unknown = words.filter((w) => !FILLER.includes(w)).join(' ');
  return { class: recipe.class, recipe, ...(unknown ? { unknown } : {}) };
}

/** A word or name without its plural, in every way it could have been made. */
export function singulars(text) {
  const words = text.split(' ');
  const last = words.pop();
  const forms = [last, last.replace(/s$/, ''), last.replace(/es$/, ''), last.replace(/ies$/, 'y'), last.replace(/ves$/, 'f'), last.replace(/ves$/, 'fe'), last.replace(/men$/, 'man'), last.replace(/mice$/, 'mouse')];
  const all = [...new Set(forms)].filter(Boolean).map((form) => [...words, form].join(' '));
  // "Swarms of bats", "potions of healing", "suits of armor".
  const [first, ...others] = text.split(' ');
  if (others[0] === 'of') all.push(...singulars(first).map((form) => [form, ...others].join(' ')));
  return all;
}

function findCreature(said, { monsters }) {
  const names = new Map(Object.values(monsters).map(({ id, name }) => [plain(name).replace(/ or /g, ' '), id]));
  for (const { id } of Object.values(monsters)) if (!names.has(plain(id))) names.set(plain(id), id);
  const forms = singulars(said).flatMap((form) => [form, OLD_NAMES[form]]).filter(Boolean);
  const isPlural = !names.has(said) && !names.has(`${said} warrior`) && /(?:s|men|mice)$/.test(said) && !/ss$/.test(said);
  for (const form of forms) if (names.has(form)) return { exact: names.get(form), isPlural };
  // "Goblins" are Goblin Warriors: the ordinary one of its kind.
  for (const form of forms) if (names.has(`${form} warrior`)) return { exact: names.get(`${form} warrior`), isPlural };
  const close = [...new Set([...names].filter(([name]) => forms.some((form) => form.split(' ').every((w) => name.split(' ').includes(w)))).map(([, id]) => id))];
  return { close, isPlural };
}

/** Names that are spelt almost like this. */
function nearest(said, { monsters, classes }) {
  const [form] = singulars(said).slice(1);
  const names = [...Object.values(monsters), ...HERO_CLASSES.map((id) => classes[id])].map(({ name }) => name);
  return names
    .map((name) => ({ name, apart: Math.min(...[said, form].filter(Boolean).map((x) => editsBetween(x, plain(name)))) }))
    .filter(({ name, apart }) => apart <= Math.max(1, Math.floor(name.length / 3)))
    .sort((a, b) => a.apart - b.apart).slice(0, 3).map(({ name }) => name);
}
function editsBetween(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/**
 * Gives what these words say to everyone in a list: `{ hero }`, or `{ use }` for creatures and
 * characters with a sheet. Anyone can have a magic item, and the rest only suits those made here.
 */
export function giveItems(members, words, content) {
  const { magic_items: magic, monsters } = content.catalog;
  const given = members.map((member) => ({ member, hero: member.hero ?? { wants: [], gear: {}, isCreature: Boolean(monsters[member.use]) } }));
  for (const { hero } of given) want(hero, words, content);
  const isFine = ({ member, hero }) => member.hero || (!hero.wants.length && !hero.subclass && Object.keys(hero.gear).every((id) => magic[id.split(':')[0]]));
  if (!given.length || !given.every(isFine)) throw new Error(`Only characters made here can be given "${words}". Creatures have what their stat block says, and characters with a sheet have what is on it. Magic items can be given to anyone.`);
  for (const { member, hero } of given) {
    if (member.hero) continue;
    for (const [id, qty] of Object.entries(hero.gear)) member.carry = { ...member.carry, [id]: (member.carry?.[id] ?? 0) + qty };
  }
}

/** Whether these words are the whole name of an item, a spell or a feat, and of no creature. */
function isThing(words, { catalog }) {
  const { rest } = readCount(words);
  if (findCreature(rest, catalog).exact) return false;
  if (/\bscrolls?\b/.test(rest) && findKind(rest, catalog)) return true;
  return singulars(rest).some((form) => [...GEAR, 'spells', 'feats'].some((table) => Object.values(catalog[table]).some(({ name }) => plain(name) === form)));
}

/** Gives a character one thing: an item, a spell, a feat or an option of its class. */
function want(hero, said, { catalog }) {
  const { count, rest } = readCount(said.trim());
  const forged = /^\+([1-3]) (.+)$/.exec(rest);
  const find = (words, tables) => {
    for (const form of singulars(words)) {
      for (const table of tables) {
        // What an item does is filed among the spells, and isn't one.
        const all = Object.values(catalog[table]).filter((x) => !x.item_power && !x.item_version);
        const found = all.find(({ id, name }) => plain(name) === form || plain(id) === form) ?? (table === 'armor' ? all.find(({ name }) => plain(name) === `${form} armor`) : undefined);
        if (found) return { id: found.id, table };
      }
    }
    return null;
  };
  const add = (id, n = 1) => {
    hero.gear[id] = (hero.gear[id] ?? 0) + n;
  };
  // "+2 wand of the war mage"
  const numbered = forged && `${forged[2].replaceAll(' ', '-')}-${forged[1]}`;
  if (forged && Object.hasOwn(catalog.magic_items, numbered) && !/^(?:weapon|armor|shield|ammunition)$/.test(forged[2])) {
    add(numbered);
    return;
  }
  if (forged) {
    const [, bonus, what] = forged;
    const base = find(what, ['weapons', 'armor']);
    if (!base && !['weapon', 'armor'].includes(what)) throw new Error(`There is no weapon or armor called "${what}".`);
    const kind = base?.id === 'shield' ? 'shield' : base ? (base.table === 'armor' ? 'armor' : 'weapon') : what;
    if (hero.isCreature) {
      add(`${kind}-${bonus}${base && kind !== 'shield' ? `:${base.id}` : ''}`);
      return;
    }
    add(`${kind}-${bonus}`);
    if (base && kind !== 'shield') add(base.id);
    return;
  }
  if (/^(?:spell )?scrolls?$/.test(rest)) throw new Error('Say which spell is on the scroll, such as "scroll of fireball".');
  // "Two weapon fighting" isn't two of something.
  const whole = rest === said.trim() ? null : find(said.trim(), SKILLS);
  let found = whole ?? find(rest, [...GEAR, ...SKILLS]) ?? findKind(rest, catalog);
  // Whoever has no use for a Shield, such as a Wizard, means the spell of that name.
  if (found?.id === 'shield' && hero.class && !catalog.classes[hero.class].grants.armor_training.includes('shield') && catalog.spells.shield.lists.includes(hero.class)) {
    found = { id: 'shield', table: 'spells' };
  }
  if (found?.table === 'magic_items' && !found.id.includes(':') && catalog.magic_items[found.id].variants.length) {
    const { name, variants } = catalog.magic_items[found.id];
    throw new Error(`There are several kinds of ${name}: ${listing(variants.map((x) => x.name), 'or')}. Say which, such as "${kindNames(name, variants[0].name)[0]}".`);
  }
  if (!found) throw new Error(`There is no item, spell or feat called "${rest}".`);
  if (GEAR.includes(found.table)) add(found.id, count);
  else if (found.table === 'subclasses') hero.subclass = found.id;
  else if (!hero.wants.includes(found.id)) hero.wants.push(found.id);
}

/** What Dragon Scale Mail of a color resists (page 218). */
const DRAGONS = { black: 'acid', blue: 'lightning', brass: 'fire', bronze: 'lightning', copper: 'acid', gold: 'fire', green: 'poison', red: 'fire', silver: 'cold', white: 'cold' };

/** How people say one kind of an item: "potion of fire resistance", "ioun stone of agility", "bronze griffon". */
function kindNames(name, kind) {
  const [item, word] = [plain(name), plain(kind)];
  return [...word.split(' or '), word].flatMap((x) => [item.replace(/^(\w+) of (.+)$/, `$1 of ${x} $2`), `${item} ${x}`, `${x} ${item}`, `${item} of ${x}`, ...(x.includes(' ') ? [x] : [])]).filter((x) => x !== item);
}

/** Names of a magic weapon or armor with what it is made of: "flame tongue greatsword", "vorpal longsword", "mithral plate". */
function baseNames(name, base) {
  const item = plain(name);
  const [whole, short] = [plain(base), plain(base).replace(/ armor$/, '')];
  const stems = [item, item.replace(/ (?:sword|weapon|armor|blade|axe)$/, '')];
  const of = /^(?:weapon|armor|sword|shield) (of .+)$/.exec(item)?.[1];
  return [whole, short].flatMap((x) => [...stems.map((stem) => `${stem} ${x}`), ...(of ? [`${x} ${of}`] : [])]);
}

/** A kind of a magic item, or one made of a certain weapon or armor: "arrow of dragon slaying". */
function findKind(said, catalog) {
  const from = { ...catalog.weapons, ...catalog.armor, ...catalog.gear };
  // "Scroll of Fireball" and "fireball scroll" are both a Spell Scroll.
  const scroll = /^scrolls? of (.+)$/.exec(said)?.[1] ?? /^(?!spell )(.+?)(?: spell)? scrolls?$/.exec(said)?.[1];
  if (scroll) said = `spell scroll of ${scroll}`;
  const forms = singulars(said.replace(/^(\w+) dragon scale mail$/, (all, color) => (DRAGONS[color] ? `${DRAGONS[color]} dragon scale mail` : all)));
  const isSaid = (names) => names.some((words) => forms.includes(words));
  for (const { id, name, variants, base } of Object.values(catalog.magic_items)) {
    // The Belts of Giant Strength are items of their own, called "Belt of Giant Strength (Hill)".
    const [, own, one] = /^(.+) \((.+)\)$/.exec(name) ?? [];
    if (one && isSaid(kindNames(own, one))) return { id, table: 'magic_items' };
    const kind = variants.find((x) => isSaid(kindNames(name, x.name)));
    if (kind) return { id: `${id}:${kind.id}`, table: 'magic_items' };
    if (!base) continue;
    const bases = magicItemBases(catalog, id);
    if (!variants.length) {
      const made = bases.find((x) => isSaid(baseNames(name, from[x].name)));
      if (made) return { id: `${id}:${made}`, table: 'magic_items' };
      continue;
    }
    for (const x of bases) {
      const word = plain(from[x].name).replace(/^crossbow /, '');
      const both = variants.find((y) => isSaid(kindNames(name, y.name).map((words) => words.replace(/^(?:ammunition|armor) of/, `${word} of`))));
      if (both) return { id: `${id}:${both.id}:${x}`, table: 'magic_items' };
    }
  }
  return null;
}

/** Whoever still has no level gets the one that somebody else has, or 3. */
function fillLevels(sides, filled) {
  const heroes = sides.flat().flatMap(({ hero }) => hero ?? []);
  const missing = heroes.filter(({ level }) => level === undefined);
  if (!missing.length) return;
  const known = heroes.find(({ level }) => level !== undefined)?.level;
  for (const hero of missing) hero.level = known ?? 3;
  filled.push(known === undefined ? 'No level was said, so the characters are level 3.' : `Whoever had no level is level ${known}, like the others.`);
}


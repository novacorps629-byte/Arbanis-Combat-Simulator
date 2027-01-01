// Who plays in the fairer subclass tests (balance-fair.js; Allen, 30 December 2026).
//
// Every class has a seat, after the party of Fighter, Rogue, Cleric and Wizard. A character is tested in two parties, in
// its own seat, so that a result doesn't hang on one set of friends. Each class is played without a subclass, with its
// SRD subclass and with Allen's, which shows what a subclass adds to its class.

import { randomFrom } from './fair-dice.js';

/** Classes by seat: in front, light on their feet, healers, and casters at the back. */
export const SEATS = [
  ['fighter', 'barbarian', 'paladin'],
  ['rogue', 'monk', 'ranger'],
  ['cleric', 'druid', 'bard'],
  ['wizard', 'sorcerer', 'warlock', 'witch', 'witch-2'],
];
export const SRD = {
  barbarian: 'path-of-the-berserker', bard: 'college-of-lore', cleric: 'life-domain', druid: 'circle-of-the-land', fighter: 'champion', monk: 'warrior-of-the-open-hand',
  paladin: 'oath-of-devotion', ranger: 'hunter', rogue: 'thief', sorcerer: 'draconic-sorcery', warlock: 'fiend-patron', wizard: 'evoker',
};
/** Allen's, without the Ledger-Keeper and the Spellwise, which he left out. */
export const ARBANIS = [
  'fighter/wyrmguard', 'barbarian/path-of-the-inked-debt', 'paladin/oath-of-the-fallen-spire',
  'rogue/stillhand', 'monk/warrior-of-the-blood-hawk', 'monk/warrior-of-the-weird-sisterhood', 'ranger/mirage-walker', 'ranger/lampbearer',
  'cleric/wild-night-domain', 'druid/circle-of-the-first-song', 'bard/college-of-the-cant',
  'wizard/inquisitor', 'witch/seer', 'witch/cauldron-witch', 'witch/malefic-witch',
];
/** Witch 2.0, Allen's draft of 31 December 2026, which is tested beside the witch of Version 4. */
export const DRAFT = ['witch-2/seer-2', 'witch-2/cauldron-witch-2', 'witch-2/malefic-witch-2'];
const classOf = (words) => words.split('/')[0];
const seatOf = (words) => SEATS.findIndex((classes) => classes.includes(classOf(words)));
const srd = (id) => `${id}/${SRD[id]}`;

/** A subclass that gives nothing at all, for each class: the character builder asks for one from level 3. */
export const plain = (id) => `${id}/plain-${id}`;
export function withPlain(content) {
  const { catalog } = content;
  const none = Object.fromEntries([...Object.keys(SRD), 'witch', 'witch-2'].map((id) => [`plain-${id}`, { id: `plain-${id}`, class: id, name: `No subclass (${catalog.classes[id].name})`, source: 'test', description: 'For tests only.', features: {} }]));
  return { ...content, catalog: { ...catalog, subclasses: { ...catalog.subclasses, ...none } } };
}

/** The two parties that a character is tested in. */
export const TEAMS = { a: ['fighter', 'rogue', 'cleric', 'wizard'].map(srd), b: ['paladin', 'monk', 'druid', 'sorcerer'].map(srd) };

/** Every party with one character under test. Two characters can share a party: all the standard ones of a team do. */
export function singles() {
  const subjects = [...Object.keys(SRD).flatMap((id) => [plain(id), srd(id)]), plain('witch'), ...ARBANIS];
  const parties = new Map();
  const add = (team, seat, words) => {
    const party = TEAMS[team].with(seat, words);
    const key = party.join(' ');
    if (!parties.has(key)) parties.set(key, { party, tests: [] });
    parties.get(key).tests.push(`${team}${seat + 1}:${words}`);
  };
  for (const words of subjects) for (const team of ['a', 'b']) add(team, seatOf(words), words);
  // A witch has no SRD class of her own, so she is compared with every full caster in her seat.
  for (const [team, id] of [['a', 'bard'], ['b', 'bard'], ['b', 'cleric'], ['a', 'druid']]) add(team, 3, srd(id));
  // Last, so that the parties before them keep their numbers.
  for (const words of [plain('witch-2'), ...DRAFT]) for (const team of ['a', 'b']) add(team, 3, words);
  return [...parties.values()].map(({ party, tests }, i) => ({ id: `s${i + 1}`, party, tests }));
}

const EACH = 4;
/**
 * Parties with two of Allen's characters and two standard ones, one in every seat (Allen, 30 December 2026). Each of his
 * is in four of them, never twice with the same partner of his. Each party has a twin of standard characters only, with a
 * Sorcerer for a witch.
 */
export function mixed(seed = 'mixed') {
  for (let attempt = 1; ; attempt++) {
    const { shuffled } = randomFrom(`${seed}-${attempt}`);
    const pairs = pairUp(shuffled(ARBANIS.flatMap((words) => Array(EACH).fill(words))));
    if (!pairs) continue;
    const times = {};
    return pairs.flatMap((pair, i) => {
      const party = SEATS.map((classes, seat) => pair.find((words) => seatOf(words) === seat)
        // The class that has been in this seat least so far.
        ?? srd(shuffled(classes.filter((id) => SRD[id])).reduce((a, b) => ((times[b] ?? 0) < (times[a] ?? 0) ? b : a))));
      for (const words of party) times[classOf(words)] = (times[classOf(words)] ?? 0) + 1;
      const twin = party.map((words) => srd(classOf(words).replace('witch', 'sorcerer')));
      return [{ id: `m${i + 1}`, party, tests: pair }, { id: `m${i + 1}-twin`, party: twin, tests: [] }];
    });
  }
}

/** Pairs from different seats, none of them twice, or null when the last ones don't fit. */
function pairUp(all) {
  const pairs = [];
  const seen = new Set();
  const left = [...all];
  while (left.length) {
    // The seat with the most left goes first, so that nobody is left over with a rival for the same seat.
    const count = (words) => left.filter((other) => seatOf(other) === seatOf(words)).length;
    const first = left.reduce((a, b) => (count(b) > count(a) ? b : a));
    left.splice(left.indexOf(first), 1);
    const fits = left.filter((words) => seatOf(words) !== seatOf(first) && !seen.has([first, words].sort().join()));
    if (!fits.length) return null;
    const second = fits.reduce((a, b) => (count(b) > count(a) ? b : a));
    left.splice(left.indexOf(second), 1);
    seen.add([first, second].sort().join());
    pairs.push([first, second]);
  }
  return pairs;
}

// Which attacks a creature's Multiattack lets it make.
//
// The engine knows how many attacks a Multiattack gives, but not which. This reads the stat
// block's own sentence, such as "The bandit makes two attacks, using Scimitar and Pistol in any
// combination." (SRD 5.2.1 p. 261). It also reads which other abilities are part of it, such as "and
// uses Constrict". Such an ability is written with a star in front: "*Constrict".

const NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
/** In words, or in figures for a summoned creature, whose spell slot decides it. */
const COUNT = [...Object.keys(NUMBERS), '\\d+'].join('|');
const numberOf = (count) => NUMBERS[count] ?? Number(count);

const splitNames = (text) => text.split(/,\s*(?:and|or)?\s*|\s+(?:and|or)\s+/).filter(Boolean);
const repeat = (count, names) => Array.from({ length: count }, () => names);

/**
 * Reads a Multiattack's text.
 * @param {string} text
 * @param {string[]} known the names of the creature's attacks
 * @param {'same'|'mixed'} either what "two Greatsword or Heavy Crossbow attacks" means: both with
 *   the same weapon, or each with either (D32)
 * @param {number | null} heads the number of attacks in the creature's data. Only used for the Hydra, whose
 *   text says "as many Bite attacks as it has heads" and which "has five heads" (page 300)
 * @param {Map<string, string[]>} [abilities] the names of its other abilities as the text says them,
 *   each with the abilities it can be ("Roar": the next one of the sphinx's three; "Spellcasting":
 *   every spell of it)
 * @returns {string[][][] | null} the ways to do it. Each is a list of attacks, and each attack is
 *   the names it can be made with. Null when the text can't be read.
 */
export function readMultiattack(text, known, either = 'same', heads = null, abilities = new Map()) {
  const [sentence, ...rest] = text.replaceAll('_', '')
    // The 2014 rules' "can use its Frightful Presence. It then makes" and ". Or the captain makes".
    .replace(/\bcan use its ([A-Z][\w' -]*?)\. It then makes /, 'uses $1 and makes ')
    // "a use of Spellcasting to cast Acid Arrow (level 3 version)": that spell alone (P32).
    .replace(/\bSpellcasting to cast ([A-Z][\w']*(?: (?:[A-Z][\w']*|of|and|with|from))*)(?: \(level \d version\))?/g, '$1')
    .replace(/\.\s+(?:Or|Alternatively,) (?:it|the [\w' -]+?) makes /, ' or it makes ')
    .split(/\.\s+|\.$/);
  const ways = [];
  for (const part of sentence.split(/,? or it makes |,? or (?=uses |(?:one|two|three|four|five|six) (?:melee|ranged) attacks)/)) {
    let found = [[]];
    const add = (choices) => {
      found = found.flatMap((way) => choices.map((more) => [...way, ...more]));
    };
    let left = part.replace(
      new RegExp(`\\b(${COUNT})(?: other| melee| ranged)? attacks, using (.+?) in any combination`),
      (_, count, names) => {
        add([repeat(numberOf(count), splitNames(names))]);
        return '';
      },
    );
    for (const [, count, words] of left.matchAll(new RegExp(`\\b(${COUNT}) ([A-Z][\\w' -]*?) attacks?\\b`, 'g'))) {
      const names = splitNames(words);
      if (either === 'mixed') add([repeat(numberOf(count), names)]);
      else add(names.map((name) => repeat(numberOf(count), [name])));
    }
    // 2014 phrasing: "makes three attacks: one with its bite and two with its claws".
    if (found.length === 1 && !found[0].length) {
      const matchKnown = (raw) => {
        const clean = raw.trim().toLowerCase();
        return known.find((name) => {
          const low = name.toLowerCase();
          return low === clean || `${low}s` === clean || `${low}es` === clean || low === clean.replace(/s$/, '') || (clean.endsWith('ves') && low.startsWith(clean.slice(0, -3)));
        });
      };
      for (const [, count, raw] of left.matchAll(new RegExp(`\\b(${COUNT})(?:(?: melee| ranged)? attacks?)? with (?:its|his|her|their) ([a-zA-Z][\\w' -]*?)(?=,|\\s+and\\b|\\s+or\\b|$)`, 'gi'))) {
        const matched = matchKnown(raw);
        if (matched) add([repeat(numberOf(count), [matched])]);
      }
      // 2014 phrasing: "makes two greatsword attacks" (lowercase weapon name).
      if (found.length === 1 && !found[0].length) {
        for (const [, count, raw] of left.matchAll(new RegExp(`\\b(${COUNT}) ([a-z][\\w' -]*?) attacks?\\b`, 'g'))) {
          const matched = matchKnown(raw);
          if (matched) add([repeat(numberOf(count), [matched])]);
        }
      }
    }
    const each = /\bas many ([A-Z][\w' -]*?) attacks as it has heads\b/.exec(part);
    if (each && heads) add([repeat(heads, [each[1]])]);
    for (const [, words, twice] of part.matchAll(USES)) {
      const uses = splitNames(words).flatMap((name) => abilities.get(name) ?? []).map(starred);
      if (uses.length) add([repeat(twice ? 2 : 1, uses)]);
    }
    ways.push(...found.filter((way) => way.length));
  }
  if (!ways.length || !ways.flat(2).every((name) => name.startsWith('*') || known.includes(name))) return null;

  const swap = /can replace (one|two|any) attacks? with an? ([A-Z][\w' -]*?) attack\b/.exec(rest.join('. '));
  if (swap && known.includes(swap[2])) {
    for (const way of [...ways]) {
      way.forEach((_, i) => ways.push(way.map((names, j) => (j === i ? [swap[2]] : names))));
    }
  }
  // "It can replace one attack with a use of Shield Bash", "the Claw attack", "any attack", "two attacks".
  const instead = /can replace (one|two|any|the ([A-Z][\w' -]*?)) attacks? with a use of (.*)/.exec(rest.join('. '));
  const uses = instead ? [...abilities.keys()].filter((name) => new RegExp(`\\b${name}\\b`).test(instead[3])).flatMap((name) => abilities.get(name)).map(starred) : [];
  if (uses.length) {
    const [, count, only] = instead;
    const swapped = (way, times) => (times === 0 ? [way] : way.flatMap((slot, i) => {
      if (slot[0].startsWith('*') || (only && !slot.includes(only))) return [];
      return swapped(way.toSpliced(i, 1, uses), times - 1);
    }));
    for (const way of [...ways]) {
      if (count === 'any') for (let times = 1; times <= way.length; times++) ways.push(...swapped(way, times));
      else if (count !== 'two') ways.push(...swapped(way, 1));
      else ways.push(...way.flatMap((_, i) => way.slice(i + 1).map((__, j) => [...way.filter((___, k) => k !== i && k !== i + 1 + j), uses])));
    }
  }
  return ways;
}

const starred = (name) => `*${name}`;
/** "uses Constrict", "uses either Consume Memories or Dominate Mind if available", "uses Antennae twice". */
const USES = /\b(?:uses|can use) (?:either )?([A-Z][\w' -]*?(?:(?:, (?:or )?| or )[A-Z][\w' -]*?)*)(?= twice\b|,? and\b| if available\b|,? uses\b|$)( twice\b)?/g;

/** How many attacks are still open after these, at the most: null when they don't go together. */
export function attacksOpen(ways, made) {
  let most = null;
  const count = (way, names) => {
    if (!names.length) {
      most = Math.max(most ?? 0, way.filter(([name]) => !name.startsWith('*')).length);
      return;
    }
    const [name, ...others] = names;
    way.forEach((slot, i) => {
      if (slot.includes(name)) count(way.toSpliced(i, 1), others);
    });
  };
  for (const way of ways) count(way, made);
  return most;
}

/** Whether the attacks made so far, in any order, are part of one of the ways. */
export function fitsMultiattack(ways, made) {
  const fits = (way, names) => {
    if (!names.length) return true;
    const [name, ...others] = names;
    return way.some((slot, i) => slot.includes(name) && fits(way.toSpliced(i, 1), others));
  };
  return ways.some((way) => fits(way, made));
}

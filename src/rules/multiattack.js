// Which attacks a creature's Multiattack lets it make.
//
// The engine knows how many attacks a Multiattack gives, but not which. This reads the stat
// block's own sentence, such as "The bandit makes two attacks, using Scimitar and Pistol in any
// combination." (SRD 5.2.1 p. 261).

const NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const COUNT = Object.keys(NUMBERS).join('|');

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
 * @returns {string[][][] | null} the ways to do it. Each is a list of attacks, and each attack is
 *   the names it can be made with. Null when the text can't be read.
 */
export function readMultiattack(text, known, either = 'same', heads = null) {
  const [sentence, ...rest] = text.replaceAll('_', '').split(/\.\s+|\.$/);
  const ways = [];
  for (const part of sentence.split(/,? or it makes /)) {
    let found = [[]];
    const add = (choices) => {
      found = found.flatMap((way) => choices.map((more) => [...way, ...more]));
    };
    let left = part.replace(
      new RegExp(`\\b(${COUNT})(?: other)? attacks, using (.+?) in any combination`),
      (_, count, names) => {
        add([repeat(NUMBERS[count], splitNames(names))]);
        return '';
      },
    );
    for (const [, count, words] of left.matchAll(new RegExp(`\\b(${COUNT}) ([A-Z][\\w' -]*?) attacks?\\b`, 'g'))) {
      const names = splitNames(words);
      if (either === 'mixed') add([repeat(NUMBERS[count], names)]);
      else add(names.map((name) => repeat(NUMBERS[count], [name])));
    }
    const each = /\bas many ([A-Z][\w' -]*?) attacks as it has heads\b/.exec(part);
    if (each && heads) add([repeat(heads, [each[1]])]);
    ways.push(...found.filter((way) => way.length));
  }
  if (!ways.length || !ways.flat(2).every((name) => known.includes(name))) return null;

  const swap = /can replace (one|two|any) attacks? with an? ([A-Z][\w' -]*?) attack\b/.exec(rest.join('. '));
  if (swap && known.includes(swap[2])) {
    for (const way of [...ways]) {
      way.forEach((_, i) => ways.push(way.map((names, j) => (j === i ? [swap[2]] : names))));
    }
  }
  return ways;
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

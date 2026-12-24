// What is said about a quick fight wherever its results are: that they are provisional, and what
// in the fight doesn't work yet. It reads the plan only, so it needs no rules engine.

import { listing } from './names.js';

/** How many are named in the sentence that is read aloud. */
const NAMED = 2;

/** The sentence that goes with every result of a quick fight, and nothing for other fights. */
export function caution({ quick }) {
  if (!quick) return '';
  const { missing } = quick.unfinished;
  if (!missing.length) return 'This is provisional until the replays are approved.';
  // One for each of the first few, so that both sides are heard of.
  const firsts = [...new Map(missing.toReversed().map((x) => [x.who, x])).values()].reverse();
  const some = spread(firsts, NAMED);
  const more = missing.length - some.length;
  const names = listing(some.map(({ who, what }) => `${what} for ${who}`).concat(more ? [`${more} more`] : []));
  return `This isn't accurate yet: ${names} ${missing.length === 1 ? "doesn't" : "don't"} work. It is also provisional until the replays are approved.`;
}
/** The first and the last of a list, or all of it when it is short. */
const spread = (list, n) => (list.length <= n ? list : [...list.slice(0, n - 1), list.at(-1)]);

/** All of it, as lines for the details. */
export function cautions({ quick }) {
  if (!quick) return [];
  const { missing, simplified, unlisted, unchecked } = quick.unfinished;
  const by = (list) => {
    const all = new Map();
    for (const x of list) all.set(x.who, [...(all.get(x.who) ?? []), x]);
    return [...all];
  };
  const capital = (words) => words[0].toUpperCase() + words.slice(1);
  const names = (list) => by(list).map(([who, all]) => `  ${capital(who)}: ${all.map(({ what }) => what).join(', ')}.`);
  return [
    'Provisional: the replays of quick fights are still to be approved (P13).',
    ...(missing.length ? ["Doesn't work yet, or only in part:", ...by(missing).flatMap(([who, all]) => [
      ...names(all.filter(({ note }) => !note)),
      ...all.filter(({ note }) => note).map(({ what, note }) => `  ${capital(who)}, ${what}: ${note}`),
    ])] : []),
    ...(simplified.length ? ['Works in a simpler way:', ...simplified.map(({ who, what, note }) => `  ${capital(who)}, ${what}${note ? `: ${note}` : '.'}`)] : []),
    ...(unlisted.length ? ["Not on the coverage list, so it can't be said if it works:", ...names(unlisted)] : []),
    ...(unchecked.length ? [`Not in the SRD, so the numbers can't be compared with it: ${listing(unchecked)}.`] : []),
  ];
}

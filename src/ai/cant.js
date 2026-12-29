// The tactics of the College of the Cant, Allen's own Bard subclass, and of whoever carries one of its
// verses. A verse itself is weighed like a spell from an item (score.js), and which ones are planted is
// in src/rules/verses.js.

import { worthOn } from './score.js';

/** Speaking the line costs the Bard its spell slot for the turn, but no action. */
const SLOT = 0.3;

/**
 * What to answer to a question about the subclass.
 * @returns {object | null | undefined} the option, null for none, undefined for another question
 */
export function cantAnswer({ view: { asked } }, ways) {
  if (asked?.kind !== 'feature_choice') return undefined;
  // The die is there to be used, and a verse with a roll is a good time.
  if (asked.feature === 'Strong Delivery') return ways[0];
  // What it learns can only be planted after the fight, and it is a Reaction less in this one.
  if (asked.feature === 'Lifted Lines') return null;
  return undefined;
}

/** The line that sets off an Earworm: at whoever it hurts the most, with everyone else who stands near enough. */
export function cantSteps(scene, { options }) {
  const { standing } = scene;
  const ways = options.filter(({ kind }) => kind === 'earworm').flatMap((option) => {
    const target = standing.find(({ id }) => id === option.target);
    return target ? [{ option, value: worthOn(scene, option.does, target) - SLOT }] : [];
  }).sort((a, b) => b.value - a.value);
  const [best] = ways;
  return best?.value > 0 ? [{ first: true, value: best.value, option: best.option, why: 'while the tune is in its head' }] : [];
}

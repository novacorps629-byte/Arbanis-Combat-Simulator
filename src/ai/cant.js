// The tactics of the College of the Cant, Allen's own Bard subclass, and of whoever carries one of its
// verses. A verse itself is weighed like a spell from an item (score.js), and which ones are planted is
// in src/rules/verses.js.

import { placeArea } from '../core/area.js';
import { key, spaceSquares } from '../core/grid.js';
import { regret } from './options.js';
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

/** What an Earworm does to everyone it reaches: enemies count for it, and friends against it. */
function blurted(scene, { does, action }, target) {
  if (!does.area) return worthOn(scene, does, target);
  const { friends, grid, standing } = scene;
  const carrier = standing.find(({ id }) => id === action.id) ?? target;
  const { squares } = placeArea(grid, does.area, carrier.space, action.area);
  const isIn = ({ space }) => space && spaceSquares(space).some(({ x, y }) => squares.has(key(x, y)));
  return standing.filter(isIn).reduce((sum, x) => sum + worthOn(scene, does, x), 0) - friends.filter(isIn).reduce((sum, x) => sum + regret(scene, does, x), 0);
}

/** The line that sets off an Earworm: where it hurts the enemies the most, and its own side the least. */
export function cantSteps(scene, { options }) {
  const { standing } = scene;
  const ways = options.filter(({ kind }) => kind === 'earworm').flatMap((option) => {
    const target = standing.find(({ id }) => id === option.target);
    return target ? [{ option, value: blurted(scene, option, target) - SLOT }] : [];
  }).sort((a, b) => b.value - a.value);
  const [best] = ways;
  return best?.value > 0 ? [{ first: true, value: best.value, option: best.option, why: 'while the tune is in its head' }] : [];
}

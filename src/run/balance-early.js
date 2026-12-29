// When a class comparison of the balance report can stop before all of its fights are played.
//
// Only one answer ever comes early: "neither better than all six nor worse than all six". For that
// the fights so far are drawn again at random, many times, up to the full number, and the limits of
// D247 are applied to each drawing. When at least 99 in 100 say "neither", more fights won't change
// it. Whoever may still be too strong or too weak plays them all, so a flag never rests on fewer.

import { createRng, rollDie } from '../core/rng.js';
import { better } from './limits.js';
import { limitsOf } from './totals.js';

export const FIRST = 40;
export const STEP = 20;
const DRAWINGS = 400;
const SURE = 0.99;

/** Draws a run's fights up to `full`: those that were played, and the rest from among them. */
function complete({ each }, full, draw) {
  let [won, hp] = [0, 0];
  for (const [w, h] of each) [won, hp] = [won + w, hp + h];
  // What is still to come is drawn from a drawing, because the fights so far may have been lucky too.
  const likely = each.map(() => each[draw(each.length)]);
  for (let i = each.length; i < full; i++) {
    const [w, h] = likely[draw(likely.length)];
    [won, hp] = [won + w, hp + h];
  }
  return { won, hp };
}

/**
 * Whether it is clear that this class is within the limits at this level.
 * @param {object[]} mine its runs at this level, one for each fight, with `each` as [won, share of Hit Points left]
 * @param {object[][]} others the same for each SRD class
 * @param {number} full how many fights a run has at most
 */
export function isClear(mine, others, full, seed = 'early') {
  if ([mine, ...others].flat().every(({ each }) => each.length >= full)) return true;
  const rng = createRng(seed, 'balance');
  const draw = (n) => rollDie(rng, n) - 1;
  const pooled = (runs) => {
    const all = runs.map((run) => complete(run, full, draw));
    const won = all.reduce((sum, x) => sum + x.won, 0);
    const fights = full * runs.length;
    return { won, fights, hp: all.reduce((sum, x) => sum + x.hp, 0) / fights, ...limitsOf(won, fights) };
  };
  let neither = 0;
  for (let i = 0; i < DRAWINGS; i++) {
    const me = pooled(mine);
    const signs = others.map((runs) => better(me, pooled(runs)).sign);
    if (!signs.every((s) => s > 0) && !signs.every((s) => s < 0)) neither++;
  }
  return neither >= SURE * DRAWINGS;
}

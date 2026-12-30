// The tactics of magic items that aren't weighed like a spell or an attack. What the others do is in
// src/rules/effects.js, and what that is worth in score.js.

import { placeArea } from '../core/area.js';
import { distance, key, spaceSquares } from '../core/grid.js';
import { dangerAt, failChance, has, price, saveOf, wanted, worth } from './score.js';

/** The part of an enemy's next turn that is lost when a furrow stops it: some go around, or have a bow. */
const STOPPED = 0.5;
/** An enemy this near to someone doesn't have to cross anything, and one farther away may not come this way. */
const CLOSE = 10;
const COMING = 60;

/** What else to do in a turn. See martialSteps for what is given back. */
export function itemSteps(scene, { options }) {
  return [...snakeSteps(scene, options), ...furrowSteps(scene, options)];
}

/**
 * Cut a Furrow (the Ploughwife's Share): across the way of enemies on foot who are still coming. It
 * takes the place of an attack, so it waits for a time when it stops more than a blow would do.
 */
function furrowSteps(scene, options) {
  const { me, grid, friends, standing, profile } = scene;
  const entry = scene.view.can.find(({ does }) => does?.halts);
  const option = entry && options.find(({ id }) => id === entry.id);
  if (!option || !me.space || me.space.altitude > 0) return [];
  const { area, dc, ability } = entry.does;
  const own = friends.filter((x) => !x.down && x.space && !(x.space.altitude > 0));
  const middle = ({ position: { x, y }, size }) => ({ x: x + size / 2, y: y + size / 2 });
  const coming = standing.flatMap((x) => {
    if (x.space.altitude > 0 || x.spells || has(x, 'grappled', 'restrained', 'paralyzed', 'stunned', 'unconscious', 'petrified', 'incapacitated')) return [];
    const [near] = own.map((y) => ({ y, feet: distance(grid, x.space, y.space) })).sort((a, b) => a.feet - b.feet);
    if (!near || near.feet <= CLOSE || near.feet > COMING) return [];
    // The squares on the straight way to the nearest of its enemies, without those it stands on.
    const [a, b] = [middle(x.space), middle(near.y.space)];
    const under = new Set(spaceSquares(x.space).map((at) => key(at.x, at.y)));
    const steps = 2 * Math.ceil(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)));
    const way = Array.from({ length: steps }, (_, i) => key(Math.floor(a.x + ((b.x - a.x) * i) / steps), Math.floor(a.y + ((b.y - a.y) * i) / steps))).filter((at) => !under.has(at));
    const lost = failChance(dc, saveOf(x, ability)) * STOPPED * x.power * Math.min(1.5, wanted(scene, x));
    return [{ under, way, value: (profile.priorities.control / 3) * lost }];
  });
  if (!coming.length) return [];
  let best = null;
  const { x: left, y: top } = me.space.position;
  for (let dx = -6; dx <= 6; dx++) {
    for (let dy = -6; dy <= 6; dy++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== 6) continue;
      const toward = { x: left + dx, y: top + dy };
      const { squares } = placeArea(grid, area, me.space, { toward });
      const value = coming.reduce((sum, x) => ([...x.under].some((at) => squares.has(at)) || !x.way.some((at) => squares.has(at)) ? sum : sum + x.value), 0);
      if (value > (best?.value ?? 0)) best = { value, toward };
    }
  }
  if (!best) return [];
  return [{ value: best.value - price(scene, entry.does), option: { ...option, action: { ...option.action, area: { toward: best.toward } } }, why: 'to stop those who come this way' }];
}

function snakeSteps(scene, options) {
  // Staff of the Python: a snake that dies takes the staff with it, and one that is called back in time
  // is whole again (SRD 5.2.1 page 247).
  return options.filter(({ does }) => does?.recalls).flatMap((option) => {
    const snake = scene.friends.find(({ id }) => id === option.does.recalls);
    if (!snake?.space || snake.left > 1.5 * dangerAt(scene, snake, snake.space)) return [];
    return [{ first: true, value: 0.5 * worth(snake), option, why: 'before the snake dies and the staff breaks' }];
  });
}

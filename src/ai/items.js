// The tactics of magic items that aren't weighed like a spell or an attack. What the others do is in
// src/rules/effects.js, and what that is worth in score.js.

import { dangerAt, worth } from './score.js';

/** What else to do in a turn. See martialSteps for what is given back. */
export function itemSteps(scene, { options }) {
  // Staff of the Python: a snake that dies takes the staff with it, and one that is called back in time
  // is whole again (SRD 5.2.1 page 247).
  return options.filter(({ does }) => does?.recalls).flatMap((option) => {
    const snake = scene.friends.find(({ id }) => id === option.does.recalls);
    if (!snake?.space || snake.left > 1.5 * dangerAt(scene, snake, snake.space)) return [];
    return [{ first: true, value: 0.5 * worth(snake), option, why: 'before the snake dies and the staff breaks' }];
  });
}

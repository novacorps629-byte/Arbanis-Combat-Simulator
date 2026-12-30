// The tactics of the spells of levels 6 to 9 that aren't weighed like any other spell (SRD 5.2.1
// pages 107 to 175, Build Plan P27): when to leave a lost fight at once, what to do in stopped time,
// how to get out of a dance or a maze, and whose body to take with Magic Jar. Where areas, walls and
// cages go comes with their options (src/rules/highest-options.js).

import { price, TURNS, worth } from './score.js';

/** Leaving a fight that its profile says to leave: with as many friends as can come along. */
export function departures(scene, options) {
  return options.filter(({ does }) => does?.leaves).map((option) => {
    const { with: along, left } = option.does.leaves;
    // Before running off on foot. It leaves nobody behind who could come along.
    return { value: 1100 + 10 * along - left - option.does.level, option, why: along ? 'gets everyone beside it out of here' : 'gets out of here' };
  });
}

/**
 * What a use can still be for while time stands still: only itself, until the last of those turns.
 * Anything it did to someone else would end the spell (Time Stop, page 169).
 */
export function inStoppedTime({ me }, use) {
  if (!me.stopped) return use;
  const { does } = use.entry;
  // A bead that waits hurts nobody yet, and grows with each of these turns. Nor does a globe do
  // anything to anyone when only its caster is in it.
  if (does.waits || (does.parts && !does.area && does.parts.every(({ target }) => target === me.id))) return use;
  if (does.area || does.parts) return { ...use, targets: [] };
  return { ...use, targets: use.targets.filter(({ x }) => x === me) };
}

/** What someone off the map does: find the way out of a Maze, or take the most dangerous body it can. */
export function fromAfar(scene, options) {
  const out = options.find(({ action }) => action.type === 'recover');
  if (out) return thinking(out, 'to find the way out');
  const { foes } = scene;
  const bodies = options.filter(({ action }) => action.type === 'again' && action.spell === 'magic-jar')
    .map((option) => ({ option, x: foes.find(({ id }) => id === option.target) })).filter(({ x }) => x)
    .sort((a, b) => worth(b.x) - worth(a.x));
  return bodies.length ? thinking(bodies[0].option, 'to fight in its body') : null;
}
const thinking = (option, why) => ({ ...option, thinking: { chosen: option.label, score: 1, why, next: [] } });

/** What else to do in a turn. See martialSteps for what is given back. */
export function highestSteps(scene, { options, uses, elsewhere }) {
  const { me, standing } = scene;
  const steps = [];
  if (!standing.length) return steps;

  // Irresistible Dance (page 143): an action to collect itself. It loses its movement until then, and
  // every attack on it has Advantage.
  const free = options.find(({ action }) => action.type === 'recover');
  // On a wyrmhook it can still fight. An action is a lot for that, unless it can get at nobody.
  if (free && me.onHook) {
    const stuck = elsewhere <= 0.05 ? 0.5 : me.heldBy?.length ? 0.12 : 0.05;
    steps.push({ value: (free.chance ?? 0.4) * stuck * worth({ power: Math.max(me.power, 4) }), option: free, why: 'to get off the hook' });
  } else if (free) steps.push({ value: (free.chance ?? 0.4) * 0.6 * worth({ power: Math.max(me.power, 4) }), option: free, why: 'to be itself again' });

  // Time Stop (page 169): two to five turns for what it can do for itself, one after another.
  const stop = options.find(({ does }) => does?.stops);
  if (stop && !me.stopped) {
    const own = uses.filter(({ slot }) => slot !== 'free')
      .map(({ entry, targets }) => Math.max(0, ...targets.filter(({ x }) => x === me || entry.does.waits).map(({ by }) => by[1])))
      .filter((value) => value > 0).sort((a, b) => b - a).slice(0, TURNS);
    const gain = own.reduce((sum, value) => sum + value, 0) - price(scene, stop.does);
    if (own.length > 1 && gain > elsewhere) steps.push({ value: gain, option: stop, why: `to do ${own.length} things for itself while nobody can stop it` });
  }
  return steps;
}

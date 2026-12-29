// The tactics of the Inquisitor, Allen's own Wizard subclass: whom Arcane Restraint holds, and which
// Arcane Interference goes on whom. The rest of what it can do comes with the spells it casts.

import { distance } from '../core/grid.js';
import { price, worth } from './score.js';

/** What Advantage or Disadvantage changes about a roll. */
const EDGE = 0.22;
const IDLE = ['incapacitated', 'paralyzed', 'petrified', 'stunned', 'unconscious'];
const has = (x, ...names) => names.some((name) => x.conditions.includes(name));
const casts = (x) => Boolean(x.spells || x.concentrating);

/**
 * What it is worth that an enemy is Restrained until the Inquisitor's next turn: friends hit it more
 * often, it hits less often, it stays where it is, and it saves badly against Dexterity.
 */
function holding(scene, x) {
  const { friends, grid } = scene;
  if (!x || x.down) return 0;
  const near = (y, feet) => y.space && x.space && distance(grid, y.space, x.space) <= feet;
  const able = friends.filter((y) => !y.down);
  const helpers = able.filter((y) => y.strikes.some(({ melee }) => (melee ? near(y, 35) : near(y, 90)))).length;
  const reached = able.some((y) => near(y, 10));
  const stopped = (casts(x) ? 0.3 : 1) * EDGE + (reached ? 0 : casts(x) ? 0.05 : 0.25);
  return worth(x) * (0.33 * stopped + 0.04 * Math.min(3, helpers));
}

/** Arcane Restraint: the one that it does the most to, if that is worth one of its uses. */
function restraint(scene, ways) {
  // Those whom the spell itself has left free: the scene is from before it (engine, `aims`).
  const free = ways.filter(({ id }) => scene.view.asked.aims?.includes(id.slice('use:'.length)));
  if (!free.length) return null;
  const valued = free.map((way) => ({ way, value: holding(scene, scene.foes.find(({ id }) => way.id === `use:${id}`)) }));
  const best = valued.reduce((a, b) => (b.value > a.value ? b : a));
  return best.value > price(scene, { share: 0.25 }) * 0.5 ? best.way : null;
}

/** Arcane Interference is free once a turn, so somebody always gets the one that does the most. */
function interference(scene, ways) {
  // Broken Focus is no use on whoever attacks with Disadvantage already (engine, `aims`).
  const { aims, spell } = scene.view.asked;
  const value = ({ id }) => {
    const [, kind, on] = /^use:(broken|weakened|unstable):(.+)$/.exec(id) ?? [];
    const x = scene.foes.find((y) => y.id === on);
    if (!x || x.down) return 0;
    // An enemy that can't act for now has less use of its next attack, but the mark can wait for that.
    const soon = has(x, ...IDLE) ? 0.5 : 1;
    // Whoever fails its save against a Counterspell has just cast something.
    const caster = casts(x) || spell === 'counterspell';
    // Nobody knows which spells an enemy will cast. A save is what most of them ask for, unless it has
    // been seen to use spell attacks more.
    const aimed = (x.rays ?? 0) > (x.blasts ?? 0);
    if (kind === 'weakened') return soon * worth(x) * (caster ? (aimed ? 0.4 : 0.9) : 0);
    if (kind === 'unstable') return soon * worth(x) * (caster ? (aimed ? 0.9 : 0.4) : 0);
    return soon * worth(x) * (caster ? 0.5 : 1) * (aims && !aims.includes(on) ? 0.1 : 1);
  };
  const best = ways.reduce((a, b) => (value(b) > value(a) ? b : a));
  return value(best) > 0 ? best : null;
}

/**
 * What to answer to a question about the subclass.
 * @returns {object | null | undefined} the option, null for none, undefined for another question
 */
export function inquisitorAnswer(scene, ways) {
  const { asked } = scene.view;
  if (asked?.kind !== 'feature_choice') return undefined;
  if (asked.feature === 'Arcane Restraint') return restraint(scene, ways);
  if (asked.feature === 'Arcane Interference') return interference(scene, ways);
  // Whoever it brings down is held for questions, and a slot that comes back is always welcome.
  return ['Nonlethal Spellcasting', 'Investigative Counterspell'].includes(asked.feature) ? ways[0] : undefined;
}

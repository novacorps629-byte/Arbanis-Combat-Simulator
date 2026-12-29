// The tactics of the Wyrmguard, Allen's own Fighter subclass: whom to put the hook in and when, which
// way to haul, when to hold the line, and what the gap it finds is worth to everyone.

import { distance } from '../core/grid.js';
import { failChance, getsThrough, saveOf, shareLost, TURNS, worth, worthOn } from './score.js';

/** A Reaction is also good for an Opportunity Attack, and there are only so many of these. */
const REACTION = 0.4;
const cares = (scene, y) => worth({ power: Math.max(y.power, 4) }) * (y === scene.me ? 1 : 0.5 + 0.5 * scene.profile.teamwork);
const extra = (scene, x, flat, types) => worthOn(scene, { roll: 'none', damage: { dice: flat, flat: 0, types } }, x);
const isUp = (x) => (x.space?.altitude ?? 0) > 0;

/** What it is worth to have this enemy on the chain, apart from what it is read for. */
function holding({ me }, x) {
  const { grounds, eyes } = me.wyrm;
  return ((isUp(x) ? (grounds ? 0.3 : 0.08) : 0.02) + (grounds ? 0.05 : 0) + (eyes ? 0.1 : 0)) * worth(x);
}

/** What it is worth to have read this enemy: a die more every turn, until everyone together has it down. */
function readWorth(scene, x, types) {
  const ours = scene.friends.reduce((sum, y) => sum + (y.down ? 0 : y.power), 0);
  const turns = Math.max(0, Math.min(TURNS, x.left / Math.max(1, ours)) - 0.5);
  return 0.7 * turns * extra(scene, x, scene.me.wyrm.die, types);
}

/** What to do in a turn: throw the hook instead of an attack, and haul on it. See martialSteps for what is given back. */
export function wyrmguardSteps(scene, { options, main, elsewhere, reached }) {
  const { me, standing, grid } = scene;
  if (!me.wyrm) return [];
  const { hooked, read, dc, mod, grounds } = me.wyrm;
  const steps = [];
  const strike = me.strikes.filter(({ melee }) => melee).sort((a, b) => b.damage - a.damage)[0] ?? me.strikes[0];
  const types = strike?.types ?? [];

  // One hook, and it stays where it is while whoever is on it fights on.
  if (!standing.some(({ id }) => id === hooked)) {
    const left = me.attacksLeft || me.attacksPerAction;
    // Instead of an attack from here, or from where it can still walk to.
    const instead = Math.max(main, elsewhere) / Math.max(1, left);
    // Only one creature is read at a time, so another throw gives up what it knows already. It is
    // among whoever it fights now, so the new one has to be worth clearly more.
    const known = standing.find(({ id }) => id === read);
    const loses = known ? 1.5 * readWorth(scene, known, types) : 0;
    const best = options.filter(({ action }) => action.feature?.endsWith(':throw-hook')).map((option) => {
      const x = standing.find(({ id }) => id === option.target);
      if (!x) return { value: 0 };
      const lands = failChance(dc, Math.max(saveOf(x, 'str'), saveOf(x, 'dex')));
      const hurts = extra(scene, x, 4.5 + mod, ['piercing']);
      // The throw reads it even when it misses.
      const gap = x === known ? 0 : readWorth(scene, x, types) - loses;
      return { option, x, value: lands * (hurts + holding(scene, x)) + gap - instead };
    }).sort((a, b) => b.value - a.value)[0];
    if (best?.value > 0.02) steps.push({ first: true, value: best.value, option: best.option, why: `to get a hook in ${best.x.name}` });
    return steps;
  }

  const x = standing.find(({ id }) => id === hooked);
  if (!x?.space || !me.space) return steps;
  const down = options.find(({ action }) => action.feature?.endsWith(':haul-down'));
  const height = x.space.altitude ?? 0;
  if (down) steps.push({ first: true, value: (height <= 20 ? 0.35 : 0.2) * worth(x), option: down, why: `to bring ${x.name} down` });
  const pull = options.find(({ action }) => action.feature?.endsWith(':haul'));
  if (pull) {
    const gap = distance(grid, me.space, x.space);
    const reach = Math.max(5, ...me.strikes.filter(({ melee }) => melee).map(({ reach: far = 5 }) => far));
    const feet = grounds ? 20 : 10;
    const brings = !reached && gap > reach && gap - feet <= reach + Math.max(0, me.speed - me.moved);
    // With a Speed of 0 it stays with whoever fights it, away from the others.
    const friends = scene.friends.filter((y) => y !== me && !y.down && y.space);
    const apart = friends.some((y) => distance(grid, y.space, x.space) > 5);
    const pins = grounds && !isUp(x) ? (apart || !friends.length ? 0.08 : 0.03) * worth(x) : 0;
    const value = (brings ? 0.4 * me.power : 0) + (isUp(x) && !down ? 0.1 * worth(x) : 0) + pins;
    if (value > 0) steps.push({ first: brings || isUp(x), value, option: pull, why: `to keep ${x.name} close` });
  }
  return steps;
}

/** What to answer to a question about the subclass: undefined for another question, and null for no. */
export function wyrmguardAnswer(scene, ways) {
  const { asked } = scene.view;
  if (asked?.kind !== 'feature_choice' || asked.feature !== 'Hold the Line') return undefined;
  const { me, friends } = scene;
  const { less = 15.5, left = 1 } = me.wyrm ?? {};
  let saved = 0;
  let falls = false;
  for (const { id, amount } of asked.hurts ?? []) {
    const y = friends.find((one) => one.id === id);
    if (!y || y.down) continue;
    const after = Math.max(0, amount - less);
    saved += (shareLost(amount, Math.max(1, y.left), y.max) - shareLost(after, Math.max(1, y.left), y.max)) * cares(scene, y);
    if (amount >= y.left && after < y.left) falls = true;
  }
  const prevented = (asked.hurts ?? []).reduce((sum, { amount }) => sum + Math.min(less, amount), 0);
  // With only a few left it waits for something that is worth it.
  const enough = prevented >= less * (left > 2 ? 0.6 : 0.85);
  return falls || (enough && saved > REACTION) ? ways[0] : null;
}

/** What the gap in this enemy adds to each of these attacks: one that is found already, or its own. */
export function gapAdds({ me }, does, x, attacks) {
  if (x.friend) return 0;
  const through = getsThrough({ me, profile: { cunning: 1 } }, does, x);
  const each = Math.max(1, attacks ?? 1);
  const open = (x.gaps ?? 0) * through / each;
  // Its first hit opens the gap for the hits after it, its own or a friend's.
  const { wyrm } = me;
  return open + (wyrm && !wyrm.found && wyrm.read === x.id ? 0.6 * wyrm.die * through / each : 0);
}

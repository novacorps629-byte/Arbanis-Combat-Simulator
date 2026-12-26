// Doors for the tactics. A creature that can open doors plans its ways as if every door that isn't
// locked stood open (`scene.ways`, score.js), so it walks up to one that is on its way. This says when
// to open it: when it has nothing better to do where it is, and gets something out of it this turn.

import { isBetween, doorState } from '../core/doors.js';
import { key, parseSquare, spaceSquares, stepBlocked, stepCost } from '../core/grid.js';
import { aidOf, feetOut, likedRange, plansFor } from './options.js';
import { feetLeft, feetTo, gridWith, worth } from './score.js';

const LITTLE = 0.05;
/** The feet a way round has to be longer before a door is worth an action. */
const DETOUR = 30;
const AROUND = [[0, -1], [-1, 0], [1, 0], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]];

/** The first step on the shortest way to a goal that a closed door is in the way of, or null. */
function doorAhead(scene, feet, at = scene.me.space.position) {
  const { grid, ways, me } = scene;
  while (feet.get(key(at.x, at.y)) > 0) {
    const left = feet.get(key(at.x, at.y));
    const next = AROUND.map(([dx, dy]) => ({ x: at.x + dx, y: at.y + dy }))
      .find((to) => feet.has(key(to.x, to.y)) && !stepBlocked(ways, at, to, me.size) && feet.get(key(to.x, to.y)) + stepCost(ways, at, to, me.size) === left);
    if (!next) return null;
    if (stepBlocked(grid, at, next, me.size)) return { from: at, to: next };
    at = next;
  }
  return null;
}

/** Whether a door is in the way of a step of the whole space. */
const stops = (door, { from, to }, size) => spaceSquares({ position: from, size })
  .some((square) => isBetween(door, square, { x: square.x + to.x - from.x, y: square.y + to.y - from.y }));

/**
 * What to do about a door that is shut, as steps for decide().
 * @param {object} scene
 * @param {object} known
 * @param {object[]} known.options what it can do now, moves aside
 * @param {object[]} known.moves where it can go
 * @param {object[]} known.uses what it can do with this turn, whatever is between
 * @param {object} known.goal whom it wants to get at
 * @param {{ x: number, y: number }[]|null} known.out the ways off the map, when it runs
 * @param {boolean} known.busy whether it can do something to someone without any door
 */
export function doorSteps(scene, { options, moves, uses, goal, out, busy }) {
  const { me, grid, ways, view } = scene;
  if (ways === grid || busy) return [];
  const { doors: now, map } = view.ground;
  const mayAct = !me.used.action || me.attacksLeft > 0;
  const range = likedRange(scene);
  const left = me.speed - me.moved;
  const all = [];
  /** @param {boolean} near whether it is as near as it likes, and only has to see them */
  const go = (feet, straight, why, near) => {
    const step = doorAhead(scene, feet);
    if (!step) return;
    const saves = (straight ?? 500) - feet.get(key(me.space.position.x, me.space.position.y));
    const option = options.find(({ kind, door, cost }) => kind === 'door' && (cost !== 'action' || saves >= DETOUR) && stops(map.doors[door], step, me.size));
    if (option && (left >= 5 || (!out && mayAct && option.cost !== 'action' && seesMore(option)))) all.push({ value: worth({ power: Math.max(me.power, 4) }) / 4, option, why });
    else if (!option && near && mayAct) {
      // Near enough, but for the door: to the door, then.
      const far = (at) => feet.get(key(at.x, at.y)) ?? Infinity;
      const best = moves.filter(({ provokes, crosses, altitude }) => !provokes && !crosses && !altitude)
        .map((move) => ({ move, at: far(parseSquare(move.to)) })).sort((a, b) => a.at - b.at || a.move.feet - b.move.feet)[0];
      if (best && best.at < far(me.space.position)) all.push({ value: worth({ power: Math.max(me.power, 4) }) / 4, option: best.move, why: 'to get to a door' });
    }
  };
  // Too big for every way there: it still opens the door that someone smaller would take, to throw
  // something through it or to let its friends in.
  const small = { ...scene, me: { ...me, size: 1 } };
  const reachIn = (feet, why) => {
    if (!mayAct) return;
    const nearest = (space) => spaceSquares(space).map((at) => ({ at, far: feet.get(key(at.x, at.y)) ?? Infinity })).reduce((a, b) => (b.far < a.far ? b : a));
    const here = nearest(me.space);
    const step = here.far < Infinity && doorAhead(small, feet, here.at);
    if (!step) return;
    const option = options.find(({ kind, door }) => kind === 'door' && stops(map.doors[door], step, 1));
    const best = option ?? moves.filter(({ provokes, crosses, altitude }) => !provokes && !crosses && !altitude)
      .map((move) => ({ move, far: nearest({ position: parseSquare(move.to), size: me.size }).far }))
      .filter(({ far }) => far < here.far).sort((a, b) => a.far - b.far || a.move.feet - b.move.feet)[0]?.move;
    if (best) all.push({ value: worth({ power: Math.max(me.power, 4) }) / 4, option: best, why: option ? why : 'to get to a door' });
  };
  /** Whether it can do something to someone once this door is open, from where it stands. */
  const seesMore = ({ door }) => {
    const opened = { ...scene, grid: gridWith(view.ground, { ...now, [door]: 'open' }) };
    const { does } = plansFor(opened, uses, [{ space: me.space, move: null, feet: 0, cost: 0 }], () => 0).here;
    return (does.main?.value ?? 0) > LITTLE;
  };
  const past = { ...scene, ways: grid };
  if (out) {
    const straight = feetTo(past, 'out now', shutOut(out, grid));
    if (feetOut(scene, out, me.space) > 0) go(feetTo(scene, 'out', out), straight.get(key(me.space.position.x, me.space.position.y)), 'to get away');
    else {
      // The door itself is on the edge of the map.
      const edge = AROUND.slice(0, 4).map(([dx, dy]) => ({ from: me.space.position, to: { x: me.space.position.x + dx, y: me.space.position.y + dy } }))
        .filter(({ to }) => to.x < 0 || to.y < 0 || to.x + me.size > grid.width || to.y + me.size > grid.height);
      const option = options.find(({ kind, door }) => kind === 'door' && edge.some((step) => stops(map.doors[door], step, me.size)));
      if (option && left >= 5) all.push({ value: 900, option, why: 'to get away' });
    }
    return all;
  }
  const aid = aidOf(scene, uses);
  for (const [x, reach, why] of [[aid?.x, aid?.reach, `to get to ${aid?.x.name}`], [goal, range[1], `to get to ${goal?.name}`]]) {
    if (!x) continue;
    const near = feetLeft(scene, x, me.space.position) + 5 <= reach;
    // Once it has acted, there is no hurry to see who is there.
    if (near && !mayAct) continue;
    const name = `${x.space.position.x},${x.space.position.y},${x.size}`;
    const feet = feetTo(scene, name, spaceSquares(x.space));
    if (me.size > 1 && !feet.has(key(me.space.position.x, me.space.position.y))) reachIn(feetTo(small, name, spaceSquares(x.space)), why);
    else go(feet, feetTo(past, name, spaceSquares(x.space)).get(key(me.space.position.x, me.space.position.y)), why, near);
    if (all.length) break;
  }
  return all;
}

/** The ways off the map that no closed door is in. */
const shutOut = (out, grid) => out.filter(({ x, y }) => !grid.moveWalls.some(({ from, to }) =>
  (from.x === to.x && [0, grid.width].includes(from.x) && Math.min(from.y, to.y) <= y && Math.max(from.y, to.y) >= y + 1 && x === (from.x ? grid.width - 1 : 0))
  || (from.y === to.y && [0, grid.height].includes(from.y) && Math.min(from.x, to.x) <= x && Math.max(from.x, to.x) >= x + 1 && y === (from.y ? grid.height - 1 : 0))));

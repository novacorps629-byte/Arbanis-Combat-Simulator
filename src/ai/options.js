// What a creature could do with its turn: places to stand, with the best use of its action and
// Bonus Action from each of them. Everything is scored from the odds. Only the few best places
// are looked at closely, for cover and sight, because that takes longer.

import { placeArea } from '../core/area.js';
import { distance, key, parseSquare, spaceSquares } from '../core/grid.js';
import { coverFrom, look } from '../core/sight.js';
import { caution, dangerAt, feetLeft, feetTo, harm, modeOf, price, ruleWorth, wanted, worth, worthOn } from './score.js';

/** How many places are looked at closely. */
const CLOSER = 8;
const COVER = { none: 0, half: 2, 'three-quarters': 5 };

/** What a use costs, and which of the two actions of a turn it takes. */
const slotOf = ({ cost }) => (cost === 'bonus_action' ? 'bonus' : cost === 'free' ? 'free' : 'main');

/**
 * The uses worth thinking about, each with what it would be worth on each target. The same weapon
 * in worse hands is left out: a Flail never beats a Greatsword at the same reach.
 */
export function usesOf(scene) {
  const { me, foes, friends, view } = scene;
  const uses = [];
  for (const entry of view.can) {
    const { does, kind } = entry;
    if (does.extraAction || does.grants) continue;
    const helps = does.heal || (does.roll === 'none' && does.modifiers?.length);
    const cost = price(scene, does);
    const attacks = kind === 'attack' && entry.cost === 'attack' ? me.attacksLeft || me.attacksPerAction : 1;
    const targets = [];
    const consider = helps
      ? friends.filter((x) => x.space && (entry.aim !== 'self' || x === me))
      : foes.filter((x) => !x.down || (kind === 'attack' && scene.profile.ruthless));
    for (const x of consider) {
      const extra = riders(scene, entry, x);
      const fits = extra.does ?? does;
      const how = (mode) => worthOn(scene, fits, x, { mode, attacks });
      const rule = ruleWorth(scene, entry, x);
      const usual = how(0);
      if (usual <= 0 && !(rule > 0 && (does.heal ? x.left < x.max : usual === 0 && !x.down))) continue;
      const by = fits.roll === 'attack' ? [how(-1), usual, how(1)] : [usual, usual, usual];
      targets.push({ x, by: by.map((value) => value - cost + rule), change: extra.change, does: fits, attacks, extra: rule - cost });
    }
    if (targets.length) uses.push({ entry, slot: slotOf(entry), targets, reach: does.melee && does.reach ? does.reach : does.long || does.range || does.reach || 0 });
  }
  return uses.filter((one) => one.entry.kind !== 'attack' || !uses.some((two) => two !== one && beats(two, one)));
}

const beats = (one, two) =>
  one.entry.kind === 'attack' && one.slot === two.slot && one.reach >= two.reach
  && (one.entry.does.melee || !two.entry.does.melee) && (one.entry.does.melee || one.entry.does.range >= two.entry.does.range)
  && one.targets.length === two.targets.length
  && one.targets.every(({ by }, i) => by.every((value, m) => value >= two.targets[i].by[m]))
  && (one.targets.some(({ by }, i) => by[1] > two.targets[i].by[1]) || one.entry.id < two.entry.id);

/** The extra damage an attack can ask for against this target, such as Colossus Slayer. */
function riders(scene, { does }, x) {
  if (!does.riders && !does.twoHanded) return {};
  const beside = (y) => y.space && x.space && distance(scene.grid, y.space, x.space) <= 5;
  const usable = (does.riders ?? []).filter(({ needs }) =>
    needs === null || (needs === 'target_damaged' ? x.damage > 0 : scene.friends.some((y) => y !== scene.me && !y.down && beside(y))));
  const change = {
    ...(usable.length ? { riders: usable.map(({ id, type }) => ({ rider: id, ...(type ? { type } : {}) })) } : {}),
    ...(does.twoHanded ? { two_handed: true } : {}),
  };
  if (!Object.keys(change).length) return {};
  const damage = { ...does.damage, ...does.twoHanded };
  return { change, does: { ...does, damage: { ...damage, dice: damage.dice + usable.reduce((sum, r) => sum + r.damage, 0) } } };
}

/** Everywhere it can be: where it is now, and where it could move to. */
export function placesOf(scene, moves) {
  const { me } = scene;
  const here = { space: me.space, move: null, feet: 0, cost: 0 };
  return [here, ...moves.map((move) => {
    const at = parseSquare(move.to);
    return { space: { position: at, size: me.size, altitude: move.altitude ?? 0 }, move, feet: move.feet };
  })];
}

/** The harm of getting somewhere: Opportunity Attacks, and areas on the way. */
export function wayHarm(scene, move, disengaged = false) {
  if (!move) return 0;
  let damage = 5 * (move.crosses?.length ?? 0);
  if (!disengaged) for (const id of move.provokes ?? []) damage += scene.foes.find((x) => x.id === id)?.power ?? 5;
  return damage ? harm(scene, damage) : 0;
}

/** The range it likes to fight at: its profile's, or the one its best attack has. */
export function likedRange(scene) {
  const { profile, me } = scene;
  if (profile.preferredRange) return profile.preferredRange;
  const best = (melee) => Math.max(0, ...me.strikes.filter((s) => s.melee === melee).map((s) => (8 + s.bonus) * s.damage));
  if (best(true) >= best(false)) return [0, 5];
  return [20, Math.max(30, ...me.strikes.filter((s) => !s.melee).map((s) => s.range))];
}

/** What standing somewhere is worth, before anything is done there. Zero is a safe, good place. */
export function placeWorth(scene, space, goal, range = likedRange(scene)) {
  const { profile, me, standing, friends, grid, view } = scene;
  const { aggression, teamwork, cunning, priorities } = profile;
  let sum = -harm(scene, dangerAt(scene, me, space)) * (cover(scene, space) ? 0.85 : 1);
  if (!standing.length) return sum;
  const unit = worth({ power: Math.max(me.power, 4) }) / TURNS_TO_MATTER;
  const nearest = Math.min(...standing.map((x) => distance(grid, space, x.space)));
  // Too close is judged by the nearest enemy, and too far by the one it wants to get at.
  if (nearest < range[0]) sum -= ((range[0] - nearest) / 5) * unit * Math.min(1, caution(scene) + 0.2);
  if (goal) {
    const left = feetLeft(scene, goal, space.position) + 5;
    if (left > range[1]) sum -= ((left - range[1]) / 5) * unit * (0.4 + aggression);
  }
  for (const zone of view.zones) {
    if (zone.harms && !zone.spares.includes(me.id) && zone.squares.includes(key(space.position.x, space.position.y))) sum -= harm(scene, 7);
  }
  // Someone sturdy stands between the enemy and those behind them.
  const wards = friends.filter((x) => x !== me && !x.down && x.space && x.left < me.left);
  if (wards.length && range[1] <= 10) {
    const guards = wards.some((x) => distance(grid, space, x.space) <= 15 && nearest < Math.min(...standing.map((y) => distance(grid, x.space, y.space))));
    if (guards) sum += unit * teamwork * (priorities.protect / 3);
  }
  if (me.packTactics || profile.rules.some(({ do: deed }) => deed === 'stay-by-front')) {
    const front = friends.filter((x) => x !== me && !x.down && x.space).sort((a, b) => a.near - b.near)[0];
    if (!me.packTactics && front && distance(grid, space, front.space) <= 5) sum += 3 * unit;
  }
  if (cunning >= 0.6 && friends.some((x) => x !== me && !x.down && x.space && distance(grid, space, x.space) <= 5) && standing.some((x) => x.spells)) sum -= 0.5 * unit;
  return sum;
}
const TURNS_TO_MATTER = 25;

const cover = ({ grid, profile }, { position: { x, y } }) => profile.cunning >= 0.3 && grid.cover.has(key(x, y));

/** Whether a use can reach a target from a space, and with Advantage or not. */
function aimFrom(scene, use, target, space, threatened) {
  const feet = distance(scene.grid, space, target.x.space);
  if (feet > use.reach && !(target.x === scene.me)) return null;
  if (target.does.roll !== 'attack') return 0;
  const ally = scene.friends.some((y) => y !== scene.me && !y.down && y.space && distance(scene.grid, y.space, target.x.space) <= 5);
  return modeOf(scene, target.x, feet, { melee: target.does.melee, normal: target.does.range ?? 0, threatened, ally, tooHeavy: target.does.tooHeavy });
}

/**
 * The best that can be done from a place, for each part of the turn. With `closely`, cover and
 * sight are worked out, and what can't be seen or is behind Total Cover isn't a target.
 */
export function bestFrom(scene, uses, space, closely) {
  const threatened = scene.standing.some((x) => distance(scene.grid, space, x.space) <= 5);
  const best = { main: null, bonus: null, free: null };
  for (const use of uses) {
    if (use.entry.does.area) continue;
    const found = [];
    for (const target of use.targets) {
      const mode = aimFrom(scene, use, target, space, threatened);
      if (mode === null) continue;
      let value = target.by[mode + 1];
      if (closely && target.x !== scene.me) {
        const seen = closer(scene, use, target, space, mode);
        if (seen === null) continue;
        value = seen;
      }
      found.push({ use, target, value });
    }
    if (!found.length) continue;
    found.sort((a, b) => b.value - a.value);
    const { count = 1 } = use.entry.does;
    const taken = found.slice(0, count).filter(({ value }) => value > 0);
    if (!taken.length) continue;
    // The price is paid once, however many it is aimed at.
    const value = taken.reduce((sum, one, i) => sum + one.value - (i ? one.target.extra : 0), 0);
    const choice = { use, target: taken[0].target, targets: taken.map(({ target }) => target.x.id), value };
    if (!best[use.slot] || value > best[use.slot].value) best[use.slot] = choice;
  }
  return best;
}

/** The worth of a use on a target with the cover it really has, or null when it can't be aimed. */
function closer(scene, use, target, space, mode) {
  const { grid, foes, friends, me } = scene;
  const others = [...foes, ...friends].filter((y) => y !== me && y !== target.x && y.space && !y.down).map((y) => y.space);
  const { degree } = coverFrom(grid, space, target.x.space, others);
  if (degree === 'total') return null;
  const murky = grid.opaque.size > 0 || grid.magicalDark.size > 0 || grid.light === 'dark';
  let now = mode;
  if (murky && !look(grid, space, {}, target.x.space).sees) {
    if (use.entry.does.sight) return null;
    now = Math.max(-1, mode - 1);
  }
  const harmless = target.x.friend || (degree === 'none' && now === mode);
  if (harmless) return target.by[now + 1];
  return worthOn(scene, target.does, target.x, { mode: now, cover: COVER[degree], attacks: target.attacks }) + target.extra;
}

/** The best place for an area of effect used from a space: where it catches enemies and no friends. */
export function bestArea(scene, uses, space) {
  const { grid, me, standing, friends } = scene;
  const best = { main: null, bonus: null, free: null };
  for (const use of uses) {
    const { area, range, everyone } = use.entry.does;
    if (!area || everyone) continue;
    const pointed = ['sphere', 'cylinder', 'cube'].includes(area.shape);
    const spots = area.shape === 'emanation' ? [{}] : standing.flatMap(({ space: { position: { x, y } } }) => {
      if (!pointed) {
        // Straight up or down isn't a way to aim: that is someone flying right above it.
        const middle = (at) => at + space.size / 2 - 0.5;
        return x === middle(space.position.x) && y === middle(space.position.y) ? [] : [{ toward: { x, y } }];
      }
      return area.shape === 'cube' ? [{ point: { x, y } }, { point: { x: x - Math.floor(area.size / 10), y: y - Math.floor(area.size / 10) } }] : [{ point: { x: x + 0.5, y: y + 0.5 } }, { point: { x, y } }];
    });
    for (const spot of spots) {
      const { point } = spot;
      if (point && (point.x < 0 || point.y < 0 || distance(grid, space, { position: { x: Math.floor(point.x), y: Math.floor(point.y) }, size: 1 }) > range)) continue;
      const { squares } = placeArea(grid, area, space, spot);
      const isIn = (at) => spaceSquares(at).some(({ x, y }) => squares.has(key(x, y)));
      let value = 0;
      let caught = 0;
      for (const { x, by, extra } of use.targets) {
        if (!isIn(x.space)) continue;
        value += by[1] - (caught ? extra : 0);
        caught++;
      }
      if (!caught) continue;
      for (const x of friends) {
        if (x.down || !x.space || !isIn(x === me ? space : x.space)) continue;
        value -= 1.5 * worthOn(scene, use.entry.does, { ...x, friend: false, damage: x.max - x.left, save: 1 }) / wanted(scene, { ...x, damage: 0 });
      }
      if (value > 0 && (!best[use.slot] || value > best[use.slot].value)) best[use.slot] = { use, target: use.targets[0], targets: [], area: spot, value };
    }
  }
  return best;
}

/** The enemy it most wants to get at, near ones first. */
export function goalOf(scene, uses) {
  let best = null;
  for (const x of scene.standing) {
    const most = Math.max(0.5 * wanted(scene, x), ...uses.flatMap(({ targets }) => targets.filter((t) => t.x === x).map((t) => Math.min(t.by[1], 200))));
    const value = most / (1 + feetLeft(scene, x, scene.me.space.position) / Math.max(20, scene.me.speed));
    if (!best || value > best.value) best = { x, value };
  }
  return best?.x ?? null;
}

const takesSlot = (does) => does?.use.entry.kind === 'spell' && does.use.entry.does.level > 0;
/** What it would do in one turn. Only one spell a turn can take a slot, so two don't add up. */
function sumOf({ main, bonus, free }) {
  const [one, two] = [main?.value ?? 0, bonus?.value ?? 0];
  return (takesSlot(main) && takesSlot(bonus) ? Math.max(one, two) : one + two) + (free?.value ?? 0);
}
const better = (one, two) => Object.fromEntries(['main', 'bonus', 'free'].map((slot) => [slot, (two[slot]?.value ?? -Infinity) > (one[slot]?.value ?? -Infinity) ? two[slot] : one[slot]]));

/**
 * The places it could end up at, best first, each with what it would do there. The first few are
 * worked out closely.
 * @param {(space: object) => number} worthOf what a place is worth in itself
 */
export function plansFor(scene, uses, places, worthOf, { disengaged = false } = {}) {
  const areas = uses.filter(({ entry }) => entry.does.area);
  const rough = places.map((place) => {
    const stand = worthOf(place.space) - wayHarm(scene, place.move, disengaged) - place.feet * 0.002;
    return { place, stand, value: stand + sumOf(bestFrom(scene, uses, place.space, false)) };
  });
  const [here] = rough;
  rough.sort((a, b) => b.value - a.value);
  const looked = rough.slice(0, CLOSER);
  if (!looked.includes(here)) looked.push(here);
  // An area is only worth working out from here and from the likeliest places.
  const plans = looked.map(({ place, stand }) => {
    const single = bestFrom(scene, uses, place.space, true);
    const does = areas.length ? better(single, bestArea(scene, areas, place.space)) : single;
    return { place, stand, does, value: stand + sumOf(does) };
  });
  return { here: plans[looked.indexOf(here)], plans: plans.sort((a, b) => b.value - a.value) };
}

/** The squares beside a way off the map, or an empty list when walls stand all around. */
export function waysOut({ grid }) {
  const open = [];
  const isOpen = (x, y, dx, dy) => !grid.wallSquares.has(key(x, y)) && !grid.moveWalls.some(({ from, to }) =>
    (dx ? from.x === to.x && from.x === x + (dx > 0 ? 1 : 0) && Math.min(from.y, to.y) <= y && Math.max(from.y, to.y) >= y + 1
      : from.y === to.y && from.y === y + (dy > 0 ? 1 : 0) && Math.min(from.x, to.x) <= x && Math.max(from.x, to.x) >= x + 1));
  for (let x = 0; x < grid.width; x++) for (const [y, dy] of [[0, -1], [grid.height - 1, 1]]) if (isOpen(x, y, 0, dy)) open.push({ x, y });
  for (let y = 0; y < grid.height; y++) for (const [x, dx] of [[0, -1], [grid.width - 1, 1]]) if (isOpen(x, y, dx, 0)) open.push({ x, y });
  return open;
}
export const feetOut = (scene, ways, { position: { x, y } }) => feetTo(scene, 'out', ways).get(key(x, y)) ?? 500;

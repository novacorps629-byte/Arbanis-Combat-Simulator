// The Threshold of the Fallen Spire, Allen's own Paladin subclass: where its line or its ring could
// go, and what is said of it. The engine has its rules (subclasses-fallen-spire.ts).

import * as engine from '../../engine/dist/index.js';
import { squareName } from '../core/grid.js';
import { around, isDown, viewOf } from './fight.js';
import { spaceOf } from './movement.js';
import { isHiddenFrom } from './senses.js';

/**
 * The line is up to 40 feet, and some of it within 5 feet. A ring is 20 feet wide on the grid. Shorter
 * lines are for where a longer one has no room.
 */
const LONGEST = 8;
const LENGTHS = [LONGEST, 6, 4];
const NEAR = 5;
/** A line ends when its paladin ends the turn farther away than this. */
const LEASH = 30;
const RANGE = 30;
/** How many places are offered. A line given by hand can go anywhere the rules allow. */
const OFFERED = 4;

/** Which squares a line runs between, such as "between E4 to E7 and F4 to F7". */
export function lineName({ from, to }) {
  const [left, top, right, bottom] = [Math.min(from.x, to.x), Math.min(from.y, to.y), Math.max(from.x, to.x), Math.max(from.y, to.y)];
  const row = (a, b) => [...new Set([a, b].map(squareName))].join(' to ');
  // At the edge of the map there is only one side.
  const sides = left === right
    ? [[left - 1, left - 1], [left, left]].filter(([x]) => x >= 0).map(([x]) => row({ x, y: top }, { x, y: bottom - 1 }))
    : [top - 1, top].filter((y) => y >= 0).map((y) => row({ x: left, y }, { x: right - 1, y }));
  return sides.length > 1 ? `between ${sides.join(' and ')}` : `beside ${sides[0]}`;
}

/** Everyone who is up, with where they stand. An enemy in hiding isn't given away. */
function standing(state, me) {
  const all = state.encounter.combatants.filter((x) => x.position && !isDown(state, x) && (x.side === me.side || !isHiddenFrom(state, me.id, x.id)));
  return { foes: all.filter(({ side }) => side !== me.side), friends: all.filter(({ side }) => side === me.side) };
}

/** Its longest melee reach, for the Guard's Blow. */
const reachOf = (state, me) => Math.max(5, ...viewOf(state, me.id).attacks.filter(({ kind, spell_attack: spell }) => kind === 'melee' && !spell).map(({ reach }) => reach ?? 5));

/**
 * The enemies that would have to go over a Threshold, straight at the nearest of its side:
 * `struck` when the paladin could strike them where they face it, and `short` when they reach nobody
 * from there.
 */
function kept(state, me, threshold) {
  const { grid } = around(state);
  const { foes, friends } = standing(state, me);
  const encounter = { ...state.encounter, zones: [{ id: 'new', by: me.id, threshold: { passed: [], held: [], ...threshold } }] };
  const reach = reachOf(state, me);
  return foes.flatMap((x) => {
    const space = spaceOf(state, x.id);
    const spaces = friends.map((y) => spaceOf(state, y.id));
    const nearest = spaces.map((at) => ({ at, feet: grid.distance(space, at) })).sort((a, b) => a.feet - b.feet)[0];
    // Whoever is beside somebody already has no line to cross.
    if (!nearest || nearest.feet <= NEAR) return [];
    const { position: goal } = nearest.at;
    let at = { ...space.position };
    while (at.x !== goal.x || at.y !== goal.y) {
      const next = { x: at.x + Math.sign(goal.x - at.x), y: at.y + Math.sign(goal.y - at.y) };
      const { altitude } = space;
      if (engine.thresholdsAhead(encounter, x, space.size, { ...at, altitude }, { ...next, altitude }).length) {
        const there = { ...space, position: at };
        return [{ id: x.id, struck: grid.distance(there, spaceOf(state, me.id)) <= reach, short: spaces.every((y) => grid.distance(there, y) > NEAR) }];
      }
      at = next;
    }
    return [];
  });
}
const sizeOf = (state, { id }) => spaceOf(state, id).size;

/** The lines of one length worth drawing: those that keep the most enemies off, near its hand rather than far from it. */
export function linesFor(state, me, long, saved = {}) {
  const { x, y } = me.position;
  const size = sizeOf(state, me);
  const all = [];
  for (let at = -1; at <= size + 1; at++) {
    for (let start = -long - 1; start <= size + 1; start++) {
      all.push({ from: { x: x + at, y: y + start }, to: { x: x + at, y: y + start + long } });
      all.push({ from: { x: x + start, y: y + at }, to: { x: x + start + long, y: y + at } });
    }
  }
  const middle = (line) => Math.hypot((line.from.x + line.to.x - 2 * x - size) / 2, (line.from.y + line.to.y - 2 * y - size) / 2);
  return all
    .filter(({ from, to }) => [from.x, from.y, to.x, to.y].every((n) => n >= 0) && engine.gridLines({ from, to }).some((w) => engine.feetToLine(me.position, size, w) <= NEAR))
    .map((line) => ({ line, kind: line.from.x === line.to.x ? `x${line.from.x}` : `y${line.from.y}`, keeps: kept(state, me, { ...saved, lines: engine.gridLines(line) }), off: middle(line) }))
    .filter(({ keeps }) => keeps.length)
    .sort((a, b) => b.keeps.length - a.keeps.length || Number(b.keeps.some(({ struck }) => struck)) - Number(a.keeps.some(({ struck }) => struck)) || a.off - b.off);
}

/** Where a ring would do something: around enemies, or around whoever they come for. */
function ringsFor(state, me) {
  const { foes, friends } = standing(state, me);
  const size = sizeOf(state, me);
  const points = new Map();
  for (const { position } of [...foes, ...friends]) {
    for (const dx of [-1, 0, 1, 2]) for (const dy of [-1, 0, 1, 2]) {
      const point = { x: position.x + dx, y: position.y + dy };
      if (point.x >= 0 && point.y >= 0 && engine.feetToLine(me.position, size, { from: point, to: point }) <= RANGE) points.set(`${point.x},${point.y}`, point);
    }
  }
  const { grid } = around(state);
  const beside = foes.filter((x) => friends.some((y) => grid.distance(spaceOf(state, x.id), spaceOf(state, y.id)) <= NEAR)).map(({ id }) => id);
  const inside = (x, point) => {
    const { position: at, size: wide } = spaceOf(state, x.id);
    return at.x >= point.x - 2 && at.y >= point.y - 2 && at.x + wide <= point.x + 2 && at.y + wide <= point.y + 2;
  };
  const all = [...points.values()].map((point) => {
    const keeps = kept(state, me, { lines: engine.ringLines(point) });
    // Up in the air nothing holds them.
    const caught = foes.filter((x) => x.altitude < 10 && inside(x, point)).map(({ id }) => id);
    return { point, keeps, caught, kind: `${caught.join()} ${keeps.map(({ id }) => id).join()}`, off: Math.hypot(point.x - me.position.x, point.y - me.position.y) };
  });
  const held = ({ caught }) => caught.filter((id) => beside.includes(id)).length;
  // In turn: those that keep the most enemies off, and those that keep the most in who are beside somebody.
  const off = all.filter(({ keeps }) => keeps.length).sort((a, b) => b.keeps.length - a.keeps.length || b.caught.length - a.caught.length || a.off - b.off);
  const seal = all.filter((x) => held(x)).sort((a, b) => held(b) - held(a) || b.caught.length - a.caught.length || b.keeps.length - a.keeps.length || a.off - b.off);
  return Array.from({ length: Math.max(off.length, seal.length) }, (_, i) => [off[i], seal[i]]).flat().filter(Boolean);
}

/**
 * Offers the best few places that the rules allow, from the first list that has enough. `keeps`: the enemies it stands against, `caught`:
 * those inside a ring, `now`: whom the one that is there already stands against, `dc`: that of the save, and `fresh`: there is a line that
 * nobody has got past yet.
 */
function offerBest(state, me, lists, offer, change, more) {
  const old = state.encounter.zones.find(({ threshold, by }) => threshold && by === me.id);
  const there = old && (old.threshold.ring || old.threshold.lines.some((w) => engine.feetToLine(me.position, sizeOf(state, me), w) <= LEASH));
  const known = { ...(there && !old.threshold.ring && !old.threshold.passed.length ? { fresh: true } : {}), now: there ? kept(state, me, old.threshold) : [], dc: viewOf(state, me.id).spellcasting.find((x) => x.list === 'paladin')?.save_dc ?? 10 };
  let offered = 0;
  const kinds = new Set();
  for (const list of lists) {
    for (const place of list()) {
      if (offered >= OFFERED) return;
      // One of several that are much the same is enough.
      if (kinds.has(place.kind)) continue;
      if (offer(change(place), { ...more(place), threshold: { keeps: place.keeps, caught: place.caught ?? [], ...known } })) {
        offered += 1;
        kinds.add(place.kind);
      }
    }
  }
}
export const offerLines = (state, me, entry, offer) => offerBest(state, me, LENGTHS.map((long) => () => linesFor(state, me, long)), offer, ({ line }) => ({ line }), ({ line }) => ({
  label: `${entry.label} ${lineName(line)}`, choose: { line: { length: 5 * LONGEST, within: NEAR } },
}));
export const offerRings = (state, me, entry, offer) => offerBest(state, me, [() => ringsFor(state, me)], offer, ({ point }) => ({ area: { point } }), ({ point }) => ({
  label: `${entry.label} around the corner of ${squareName({ x: point.x - 1, y: point.y - 1 })} and ${squareName(point)}`, choose: { area: { point: true, range: RANGE } },
}));

/** Moving the Line: the same Threshold somewhere else, for whoever hasn't saved against it yet. */
export function offerMoves(state, me, entry, offer) {
  const old = state.encounter.zones.find(({ threshold, by }) => threshold && by === me.id)?.threshold;
  if (!old || old.ring) return;
  offerBest(state, me, LENGTHS.map((long) => () => linesFor(state, me, long, { passed: old.passed, held: old.held })), offer, ({ line }) => ({ line }), ({ line }) => ({
    label: `${entry.label} to ${lineName(line)}`, choose: { line: { length: 5 * LONGEST, within: NEAR } },
  }));
}

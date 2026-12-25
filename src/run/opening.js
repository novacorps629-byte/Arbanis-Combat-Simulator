// A first move that a run asks for, whatever the tactics would do: throwing an item with an area,
// such as a Smoke Pot, in the first round. The playtest sheet compares two ways of throwing one
// (Fight 5). After it, the tactics play on as always.

import { distance, parseSquare } from '../core/grid.js';
import { around, legalOptions, memberOf, isDown, whoDecides, whyNot } from '../rules/fight.js';

/**
 * @param {object} state the fight
 * @param {{ who: string, item: string, at: string }} opening `at` is a creature by its id, or a side:
 *   then the middle of those of its side who are up
 * @returns {object|null} the option to take now, or null when the tactics choose
 */
export function openingMove(state, { who, item, at }) {
  if (state.encounter.round !== 1 || whoDecides(state) !== who) return null;
  const options = legalOptions(state, { tried: false });
  const thrown = options.find(({ action }) => action.type === 'use_item' && action.item === item);
  const point = thrown && middleOf(state, at);
  if (!point) return null;
  const told = (option) => ({ ...option, thinking: { chosen: option.label, score: 0, why: 'this run asks for it', next: [] } });
  const option = { ...thrown, action: { ...thrown.action, area: { point } } };
  if (!whyNot(state, option).length) return told(option);
  // Too far away: it takes the shortest safe way to where it can throw it.
  const me = memberOf(state, who);
  const space = { position: { x: Math.floor(point.x), y: Math.floor(point.y) }, size: 1 };
  const near = me.moved ? [] : options.filter(({ kind, to, provokes, crosses }) => kind === 'move' && to && !provokes && !crosses
    && distance(around(state).map, { position: parseSquare(to), size: 1 }, space) <= thrown.choose.area.range);
  const [move] = near.sort((a, b) => a.feet - b.feet);
  return move ? told(move) : null;
}

/** The middle of a creature's square, or of a side, to the nearest middle or corner of a square (D25). */
function middleOf(state, at) {
  const { combatants } = state.encounter;
  const there = combatants.filter((c) => (c.id === at || (c.side === at && !c.summon)) && c.position && !isDown(state, c));
  if (!there.length) return null;
  const mean = (axis) => there.reduce((sum, { position }) => sum + position[axis] + 0.5, 0) / there.length;
  const [x, y] = [mean('x'), mean('y')];
  const corner = { x: Math.round(x), y: Math.round(y) };
  const middle = { x: Math.floor(x) + 0.5, y: Math.floor(y) + 0.5 };
  const off = (p) => Math.hypot(p.x - x, p.y - y);
  return off(middle) <= off(corner) ? middle : corner;
}

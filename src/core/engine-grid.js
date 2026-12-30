// Our grid in the form the rules engine asks for (`grid` in its fight context). With it, the
// engine measures, moves, aims and sees on our map instead of its own.

import { placeArea } from './area.js';
import { distance, drop, groundIn, inWater, isRough, jumpBends, offMap, pushBlocked, spaceSquares, standBlocked, stepBlocked, stepCost } from './grid.js';
import { coverFrom, lightAt, look } from './sight.js';

/**
 * @param {object} grid from createGrid
 * @param {(zones: string[]) => object} [without] the same map without the clouds of these lasting
 *   areas, for whoever sees through them (Staff of Swarming Insects)
 */
export function engineGrid(grid, without = () => grid) {
  const ours = (degree) => degree.replace('_', '-');
  return {
    distance: (a, b) => distance(grid, a, b),
    standBlocked: (at, size, body) => standBlocked(grid, at, size, at.altitude ?? 0, body),
    stepBlocked: (from, to, size, body) => stepBlocked(grid, from, to, size, body),
    stepCost: (from, to, size, mover) => stepCost(grid, from, to, size, mover),
    pushBlocked: (from, to, size, way) => pushBlocked(grid, from, to, size, way),
    drop: (from, to, size) => drop(grid, from, to, size),
    jumpBends: (from, to, feet) => jumpBends(grid, from, to, feet),
    offMap: (at, size) => spaceSquares({ position: at, size }).some((square) => offMap(grid, square)),
    water: (at, size) => inWater(grid, at, size),
    difficult: (at, size) => isRough(grid, at, size),
    ground: (at, size) => groundIn(grid, at, size),
    plants: grid.plants,
    trees: grid.trees,
    cover(from, target, creatures, { walls, screens }) {
      const spells = { walls, screens: screens.map((s) => ({ position: s.position, degree: ours(s.degree) })) };
      const { degree, by } = coverFrom(grid, from, target, creatures, spells);
      return { degree: degree.replace('-', '_'), by };
    },
    area: (area, origin, placement, walls) => placeArea(grid, area, origin, placement, walls),
    light(at, size) {
      const squares = Array.from({ length: size * size }, (_, i) => lightAt(grid, at.x + (i % size), at.y + Math.floor(i / size)));
      return ['bright', 'dim'].find((level) => squares.includes(level)) ?? 'dark';
    },
    look: (viewer, senses, target, walls) => look(senses.sees_through ? without(senses.sees_through) : grid, viewer, senses, target, walls),
  };
}

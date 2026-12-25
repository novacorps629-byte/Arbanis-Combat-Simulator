// Ways to walk, climb or fly to each square, and which of them are safe.
//
// This only searches. What a step costs, whether it's possible and what is dangerous about it
// come from the caller, so the rules stay in one place.

const nodeOf = ({ x, y, altitude = 0 }) => `${x},${y},${altitude}`;

/** The steps from a point: to the 8 squares around it, or up and down to the next height. */
function stepsFrom({ x, y, altitude = 0 }, heights) {
  const steps = [];
  const at = heights.indexOf(altitude);
  for (const up of [0, -1, 1]) {
    const to = up ? heights[at + up] : altitude;
    // From a height that isn't one of them, only on the level.
    if (to === undefined || (up && at < 0)) continue;
    // Straight before diagonal, so that of two equal ways the plainer one is found first.
    for (const [dx, dy] of [[0, 0], [0, -1], [-1, 0], [1, 0], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      if (up || dx || dy) steps.push({ x: x + dx, y: y + dy, ...(to ? { altitude: to } : {}) });
    }
  }
  return steps;
}

/**
 * Every place that can be reached, each with the safest way there and the cheapest.
 * @param {object} about
 * @param {{ x, y, altitude? }} about.from
 * @param {number} [about.spent] feet moved already this turn
 * @param {number[]} [about.heights] feet above the ground it may be at, lowest first. Below 0 it
 *   has burrowed
 * @param {(from, to, spent: number) => { cost: number, over: boolean } | { why: string }} about.step
 *   what a step takes after `spent` feet. `over` means there isn't enough movement for it
 * @param {number} [about.least] the least that any step costs, so that fewer of them need to be tried
 * @param {(from, to, step) => string[]} [about.dangers] what is dangerous about a step, by name
 * @param {(at) => boolean} about.canStop whether it can end its move there
 * @returns {{ at, safest: Way, cheapest: Way }[]} nearest first. A Way is
 *   `{ path, feet, dangers: string[] }`. The safest has the fewest dangers, and the cheapest the
 *   fewest feet; when one way is both, they are the same object
 */
export function findWays({ from, spent = 0, heights = [0], step, least = 0, dangers = () => [], canStop }) {
  const start = { at: from, feet: 0, dangers: [], before: null };
  // At each point, the ways worth keeping: no other way there is both as cheap and as safe.
  const kept = new Map([[nodeOf(from), [start]]]);
  const waiting = new Map([[0, [start]]]);
  const worse = (one, two) => two.feet <= one.feet && two.dangers.every((name) => one.dangers.includes(name));

  let furthest = 0;
  for (let feet = 0; feet <= furthest; feet++) {
    const now = waiting.get(feet) ?? [];
    for (let i = 0; i < now.length; i++) {
      const way = now[i];
      if (way.dropped) continue;
      for (const to of stepsFrom(way.at, heights)) {
        const node = nodeOf(to);
        const others = kept.get(node) ?? [];
        // Whatever this step costs, there is a way that is as cheap and as safe.
        if (others.some((other) => worse({ feet: way.feet + least, dangers: way.dangers }, other))) continue;
        const taken = step(way.at, to, spent + way.feet);
        if (taken.why !== undefined || taken.over) continue;
        const found = dangers(way.at, to, taken).filter((name) => !way.dangers.includes(name));
        const next = { at: to, feet: way.feet + taken.cost, dangers: found.length ? [...way.dangers, ...found] : way.dangers, before: way };
        if (others.some((other) => worse(next, other))) continue;
        for (const other of others) if (worse(other, next)) other.dropped = true;
        kept.set(node, [...others.filter(({ dropped }) => !dropped), next]);
        if (!waiting.has(next.feet)) waiting.set(next.feet, []);
        waiting.get(next.feet).push(next);
        furthest = Math.max(furthest, next.feet);
      }
    }
    waiting.delete(feet);
  }

  const told = (way) => {
    const path = [];
    for (let w = way; w.before; w = w.before) path.unshift(w.at);
    return { path, feet: way.feet, dangers: way.dangers };
  };
  const first = (ways, order) => ways.reduce((best, way) => (order(way, best) < 0 ? way : best));
  kept.delete(nodeOf(from));
  return [...kept.values()]
    .filter(([{ at }]) => canStop(at))
    .map((ways) => {
      const safest = first(ways, (a, b) => a.dangers.length - b.dangers.length || a.feet - b.feet);
      const cheapest = first(ways, (a, b) => a.feet - b.feet || a.dangers.length - b.dangers.length);
      const safe = told(safest);
      return { at: safest.at, safest: safe, cheapest: cheapest === safest ? safe : told(cheapest) };
    })
    .sort((a, b) => a.cheapest.feet - b.cheapest.feet || a.at.y - b.at.y || a.at.x - b.at.x || (a.at.altitude ?? 0) - (b.at.altitude ?? 0));
}

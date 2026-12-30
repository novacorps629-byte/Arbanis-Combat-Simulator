// Turns a fight's events into what the replay page shows: the steps to go through, and how the map
// looks after each one. It uses the events alone, so an old log can be shown without playing the
// fight again. It runs in the browser and in the tests, and web/replay.html has it copied in.

/**
 * The steps of a fight. A step is one choice and everything that came of it, or what happens by
 * itself when a turn starts.
 * @param {object[]} events a whole fight's events, from the first
 * @returns {{ from: number, to: number, round: number, turn: string|null, who: string|null, starts: boolean,
 *   decision: object|null }[]} `from` and `to` are places in the list, `to` not included
 */
export function stepsOf(events) {
  const steps = [];
  events.forEach((event, i) => {
    if (i > 0 && event.type !== 'turn' && event.type !== 'decision') return;
    const decision = event.type === 'decision' ? event : null;
    steps.push({ from: i, to: events.length, round: event.round, turn: event.turn, who: decision?.who ?? event.turn, starts: event.type === 'turn', decision });
    if (steps.length > 1) steps.at(-2).to = i;
  });
  return steps;
}

/** A creature as the log introduces it. */
const introduced = ({ id, name, side, at, size = 1, hp, max, ac, owner, has = {} }) => ({
  id, name, side, at, size, hp, max, ac, owner: owner ?? null, up: 0, temporary: 0, conditions: [], effects: [], concentration: null,
  dead: false, stable: false, gone: false, badges: [], has: Object.fromEntries(Object.entries(has).map(([key, x]) => [key, { ...x }])),
});

/** The map before anything has happened. */
function atTheStart(fight) {
  return { round: 0, turn: null, creatures: Object.fromEntries(fight.creatures.map((c) => [c.id, introduced(c)])), zones: {}, lamps: [], doors: {}, over: null };
}

/** Changes a frame by one event. */
export function applyEvent(frame, event) {
  const c = frame.creatures[event.who];
  switch (event.type) {
    case 'turn':
      frame.round = event.round;
      frame.turn = event.who;
      break;
    case 'move':
      for (const zone of Object.values(frame.zones)) if (zone.around === event.who) zone.squares = shifted(zone.squares, c.at, event.to);
      c.at = event.to;
      c.up = event.toUp ?? 0;
      break;
    case 'door':
      frame.doors[event.door] = event.state;
      break;
    case 'arrives':
      frame.creatures[event.creature.id] = introduced(event.creature);
      break;
    case 'body':
    case 'shape':
      c.size = event.size ?? c.size;
      c.ac = event.ac ?? c.ac;
      c.max = event.max ?? c.max;
      break;
    case 'left':
      c.gone = true;
      break;
    case 'hp':
      c.hp = event.to;
      if (event.temporary) c.temporary = Math.max(0, c.temporary - event.temporary);
      if (event.to > 0) c.stable = false;
      break;
    case 'temporary-hp':
      c.temporary = event.to;
      break;
    case 'status':
      c.dead = ['dead', 'knocked-out'].includes(event.status);
      c.stable = event.status === 'stable';
      break;
    case 'condition':
      c.conditions = c.conditions.filter((x) => x !== event.condition);
      if (event.gained) c.conditions.push(event.condition);
      break;
    // What features leave on a creature: who has studied it, or the die that a Bard gave it.
    case 'badges':
      c.badges = event.badges;
      break;
    // Every lit lamp and the squares of its light, whenever any of that has changed.
    case 'lights':
      frame.lamps = event.lamps;
      break;
    case 'effect':
      c.effects = c.effects.filter((x) => x !== event.effect);
      if (event.gained) c.effects.push(event.effect);
      break;
    case 'concentration':
      c.concentration = event.on ?? null;
      break;
    case 'resource': {
      const own = c.has[event.resource];
      if (own) own.left = own.max - event.to;
      break;
    }
    case 'zone-added':
    case 'zone-moved':
      frame.zones[event.zone] = { ...frame.zones[event.zone], label: event.label ?? frame.zones[event.zone]?.label, by: event.by ?? frame.zones[event.zone]?.by, squares: event.squares ?? [], ...(event.lines ? { lines: event.lines } : {}), ...(event.around ? { around: event.around } : {}) };
      break;
    case 'zone-ended':
      delete frame.zones[event.zone];
      break;
    case 'end':
      frame.over = event;
      break;
    default:
  }
  return frame;
}

/**
 * How the map looks after each step, and what to draw over it: who moved where, who aimed at whom,
 * and what it did to their Hit Points.
 * @returns {{ frame: object, drawn: object[] }[]} one for each step
 */
export function framesOf(events, steps = stepsOf(events)) {
  const frame = atTheStart(events.find(({ type }) => type === 'fight'));
  return steps.map(({ from, to }) => {
    const drawn = [];
    for (const event of events.slice(from, to)) {
      const at = (id) => frame.creatures[id] && { square: frame.creatures[id].at, size: frame.creatures[id].size };
      if (event.type === 'move' && event.from !== event.to) {
        drawn.push({ kind: 'move', who: event.who, size: frame.creatures[event.who].size, squares: [event.from, ...(event.path?.length ? event.path : [event.to])], forced: Boolean(event.cause) });
      } else if (event.type === 'attack') {
        drawn.push({ kind: 'aim', who: event.who, from: at(event.who), to: at(event.target), hit: event.hit });
      } else if (event.type === 'action') {
        for (const id of new Set([event.target, ...(event.targets ?? [])])) {
          if (id && id !== event.who && at(id) && at(event.who)) drawn.push({ kind: 'aim', who: event.who, from: at(event.who), to: at(id), hit: true });
        }
      } else if (event.type === 'hp' && event.from !== event.to) {
        drawn.push({ kind: 'hp', who: event.who, ...at(event.who), change: event.to - event.from });
      }
      applyEvent(frame, event);
    }
    return { frame: structuredClone(frame), drawn };
  });
}

/** "C4" as a column and a row, both counted from 0. */
export function placeOf(square) {
  const [, letters, row] = /^([A-Z]+)(\d+)$/.exec(square);
  return { x: [...letters].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0) - 1, y: Number(row) - 1 };
}

/** The name of a column: A to Z, then AA. */
export const columnName = (x) => (x >= 26 ? columnName(Math.floor(x / 26) - 1) : '') + String.fromCharCode(65 + (x % 26));

function shifted(squares, from, to) {
  const [a, b] = [placeOf(from), placeOf(to)];
  return squares.map(placeOf).map(({ x, y }) => ({ x: x + b.x - a.x, y: y + b.y - a.y })).filter(({ x, y }) => x >= 0 && y >= 0).map(({ x, y }) => `${columnName(x)}${y + 1}`);
}

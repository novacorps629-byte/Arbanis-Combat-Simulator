// The First Song of a Druid, Allen's own subclass: which verses there are to sing now, and where the
// Grove would do the most. The engine has its rules (subclasses-first-song.ts).

import * as engine from '../../engine/dist/index.js';
import { areaSquares } from '../core/area.js';
import { spaceSquares, squareName } from '../core/grid.js';
import { around, context, isDead, isDown, viewOf } from './fight.js';
import { spaceOf } from './movement.js';
import { isHiddenFrom } from './senses.js';

const RANGE = 60;
/** Squares that the Grove can move before a verse, and how many verses make it as wide as it gets. */
const DRIFT = 3;
const WIDEST = 3;
/** How many creatures a verse is offered on, and how many places are tried for each. */
const OFFERED = 5;
const TRIED = 4;
export const VERSES = { roots: 'The Roots Wake', bough: 'A Tree Bends', wild: 'The Wild Comes In', thicket: 'The Thicket Closes' };

const cornerName = ({ x, y }) => `the corner of ${squareName({ x: Math.max(0, x - 1), y: Math.max(0, y - 1) })} and ${squareName({ x, y })}`;
export const groveOf = (state, me) => state.encounter.zones.find(({ grove, by }) => grove && by === me.id);

/** Everyone it could be about. An enemy in hiding isn't given away. */
function present(state, me) {
  const all = state.encounter.combatants.filter((x) => x.position && !isDead(state, x) && x.altitude >= 0 && x.altitude < 20);
  return {
    foes: all.filter((x) => x.side !== me.side && !isDown(state, x) && !isHiddenFrom(state, me.id, x.id)),
    friends: all.filter((x) => x.side === me.side),
  };
}

/** The Groves that there could be as the verse is sung: who is in each, and how wide it is by then. */
function grovesFor(state, me, zone, { foes, friends }) {
  const { map: grid } = around(state);
  const points = new Map();
  const put = (x, y) => { if (x >= 0 && y >= 0 && x <= grid.width && y <= grid.height) points.set(`${x},${y}`, { x, y }); };
  if (zone) {
    for (let dx = -DRIFT; dx <= DRIFT; dx++) for (let dy = -DRIFT; dy <= DRIFT; dy++) put(zone.point.x + dx, zone.point.y + dy);
  } else {
    for (const { id } of [...foes, ...friends]) {
      const { position: { x, y }, size } = spaceOf(state, id);
      for (let dx = -1; dx <= size + 1; dx++) for (let dy = -1; dy <= size + 1; dy++) put(x + dx, y + dy);
    }
  }
  const own = spaceOf(state, me.id);
  const trees = [...grid.trees].map((name) => { const [x, y] = name.split(',').map(Number); return { x, y }; });
  const feet = (space, point) => engine.feetToLine(space.position, space.size, { from: point, to: point });
  return [...points.values()].filter((point) => zone || feet(own, point) <= RANGE).map((point) => {
    const rooted = !zone && trees.some((position) => feet({ position, size: 1 }, point) <= 10);
    const sung = (zone ? zone.grove.sung : Number(rooted)) + 1;
    const squares = areaSquares(grid, { shape: 'cylinder', size: 5 * Math.min(WIDEST, sung), height: 20 }, null, { point });
    const isIn = ({ id }) => spaceSquares(spaceOf(state, id)).some(({ x, y }) => squares.has(`${x},${y}`));
    const moved = zone ? Math.max(Math.abs(point.x - zone.point.x), Math.abs(point.y - zone.point.y)) : 0;
    return { point, sung, moved, foes: foes.filter(isIn), friends: friends.filter(isIn), off: feet(own, point) };
  });
}

/**
 * Offers the verses that the rules allow, each where the Grove also reaches the most other enemies.
 * `song` tells the tactics who is in it.
 */
export function offerVerses(state, me, entry, offer) {
  const begun = groveOf(state, me);
  const starts = entry.action.feature.endsWith(':the-first-song');
  if (starts ? begun : !begun) return;
  const { rules } = viewOf(state, me.id);
  const all = present(state, me);
  // "On a turn when the land repeats a verse, you can't sing that verse."
  const repeated = begun?.grove.now.find(({ repeat }) => repeat)?.verse;
  const groves = grovesFor(state, me, begun, all).sort((a, b) => b.foes.length - a.foes.length || b.sung - a.sung || a.moved - b.moved || a.off - b.off);
  const sing = (verse, grove, { change = {}, label = '', target, choose = {} } = {}) => {
    if (verse === repeated) return false;
    const { point, sung, moved } = grove;
    const where = starts ? ` at ${cornerName(point)}` : moved ? `, moving the Grove to ${cornerName(point)}` : '';
    return offer({ verse, ...(starts || moved ? { area: { point } } : {}), ...change }, {
      label: `${entry.label}: ${VERSES[verse]}${label}${where}`,
      ...(target ? { target } : {}),
      choose: { area: { point: true, range: starts ? RANGE : 5 * DRIFT }, ...choose },
      song: { verse, starts, sung, point, foes: grove.foes.map(({ id }) => id), friends: grove.friends.map(({ id }) => id) },
    });
  };
  const firstThat = (list, how) => list.slice(0, TRIED).some(how);

  const near = (x) => engine.feetToLine(spaceOf(state, x.id).position, spaceOf(state, x.id).size, { from: me.position, to: me.position });
  for (const x of [...all.foes].sort((a, b) => near(a) - near(b)).slice(0, OFFERED)) {
    firstThat(groves.filter(({ foes }) => foes.includes(x)), (grove) => sing('roots', grove, { change: { target: x.id }, label: ` on ${x.name}`, target: x.id }));
  }
  const part = ({ id }) => { const { hp, max_hp: most } = viewOf(state, id); return hp / most; };
  for (const x of [...all.friends].sort((a, b) => part(a) - part(b)).slice(0, OFFERED)) {
    firstThat(groves.filter(({ friends }) => friends.includes(x)), (grove) => sing('bough', grove, { change: { target: x.id }, label: ` on ${x.name}`, target: x.id, choose: { to: { feet: 30 } } }));
  }
  if (rules.includes('thicket_closes')) {
    // Around its own side rather than around the enemies.
    const sheltering = [...groves].sort((a, b) => (b.friends.length - b.foes.length) - (a.friends.length - a.foes.length) || a.moved - b.moved || a.off - b.off);
    firstThat(sheltering, (grove) => sing('thicket', grove));
  }
  // The last verse, for whoever it catches and whoever needs it most.
  const last = groves.filter(({ sung }) => sung >= WIDEST);
  const wild = (grove) => {
    const healed = [...grove.friends].sort((a, b) => part(a) - part(b))[0];
    const targets = grove.foes.map(({ id }) => id);
    const change = { targets, ...(healed ? { target: healed.id } : {}) };
    const words = [targets.length ? `on ${grove.foes.map(({ name }) => name).join(', ')}` : '', healed ? `healing ${healed.name}` : ''].filter(Boolean);
    return sing('wild', grove, { change, label: ` ${words.join(', ')}`, choose: { targets } });
  };
  firstThat(last.filter(({ foes }) => foes.length), wild);
  // It heals with nobody to catch as well, or for somebody whom the Grove doesn't reach where it catches the most.
  const [worst] = [...all.friends].filter((x) => part(x) < 1).sort((a, b) => part(a) - part(b));
  const most = last.find(({ foes }) => foes.length);
  if (worst && !most?.friends.includes(worst)) firstThat(last.filter(({ friends }) => friends.includes(worst)), wild);
}

/** What a side knows of its own singers: how hard their verses are to resist, and who is in the Grove now. */
export function songsSeen(state, side) {
  const { catalog } = around(state);
  const singers = state.encounter.combatants.filter((x) => x.side === side && x.character !== null && viewOf(state, x.id).rules.includes('first_song'));
  if (!singers.length) return {};
  return {
    songs: Object.fromEntries(singers.map((me) => {
      const { build, state: now } = state.characters[me.character];
      const { play, spellcasting, classes } = engine.computePlaySheet(build, now, catalog);
      const shape = play.uses.find(({ key }) => key === 'druid:wild-shape');
      const { level } = classes.find(({ class_id: id }) => id === 'druid');
      const zone = groveOf(state, me);
      const squares = zone && engine.zoneArea(state.encounter, context(state), zone);
      const isIn = (x) => x.position && x.altitude < 20 && !isDead(state, x) && spaceSquares(spaceOf(state, x.id)).some(({ x: at, y }) => squares.has(`${at},${y}`));
      return [me.id, {
        dc: spellcasting.find(({ list }) => list === 'druid')?.save_dc ?? 10,
        dice: level >= 14 ? 4 : level >= 10 ? 3 : 2,
        left: shape ? shape.max - shape.spent : 0,
        sung: zone?.grove.sung ?? 0,
        // The squares of The Thicket Closes, while it stands.
        thicket: zone?.grove.thicket ? squares : null,
        inside: squares ? state.encounter.combatants.filter(isIn).map(({ id }) => id) : [],
      }];
    })),
  };
}

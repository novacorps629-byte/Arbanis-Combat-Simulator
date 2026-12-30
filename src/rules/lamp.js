// The lamp of a Lampbearer, Allen's own Ranger subclass, and the second flame that can be lit from
// it: what can be done with it in a turn, the light it sheds, and what each side knows about it.

import * as engine from '../../engine/dist/index.js';
import { squareName, standBlocked } from '../core/grid.js';
import { around, context, isDead, isDown, memberOf, viewOf } from './fight.js';
import { feetBetween, spaceOf } from './movement.js';

/** The light that clings to a creature. Nothing says that the creature sheds any itself. */
export const CLINGS = 'It Shows Them Up';
/** What the engine writes down once someone has set or picked up a lamp in a turn. */
const MOVED = 'lamp-moved';

const lampsOf = (state) => engine.lampsOf(state.encounter, context(state));
const isLit = (all, lamp) => Boolean(all.find(({ by, second }) => by === lamp.by && !second)?.kindled);
const placeOf = (at) => ({ position: at, size: 1, altitude: 0 });

/** The squares within `feet` where someone can put the lamp down, whoever stands there. */
function squaresFor(state, me, feet) {
  const { map } = around(state);
  const { position, size } = spaceOf(state, me.id);
  const reach = feet / 5;
  const sees = viewOf(state, me.id).conditions.includes('blinded') ? engine.seesPlace : engine.seesSpace;
  const found = [];
  for (let x = Math.max(0, position.x - reach); x <= Math.min(map.width - 1, position.x + size - 1 + reach); x++) {
    for (let y = Math.max(0, position.y - reach); y <= Math.min(map.height - 1, position.y + size - 1 + reach); y++) {
      const far = feetBetween(state, spaceOf(state, me.id), placeOf({ x, y }));
      if (far > feet || standBlocked(map, { x, y }, 1)) continue;
      if (far <= 5 || sees(state.encounter, context(state), me, { ...me, position: { x, y }, altitude: 0 })) found.push({ x, y });
    }
  }
  return found;
}

/** Setting the lamp down, taking it up again, shuttering it, and an enemy who smothers it. */
export function addLamps(state, me, { add, canPay }) {
  const all = lampsOf(state);
  if (!all.length) return;
  const dark = around(state).map.light !== 'bright';
  const far = viewOf(state, me.id).rules.includes('come_to_the_light') ? 30 : 5;
  for (const lamp of all) {
    const { id, second } = lamp;
    const what = second ? 'the flame' : 'the lamp';
    const offer = (does, label, more = {}) => {
      const { action, ...others } = more;
      add({ id: `lamp:${does}:${id}`, kind: 'action', cost: 'none', label, ...others, action: { type: 'lamp', id: me.id, lamp: id, does, ...action } });
    };
    if (lamp.bearer === me.id) {
      const reach = second ? 5 : far;
      if (!me.features_used.includes(MOVED)) {
        if (lamp.at) {
          if (feetBetween(state, spaceOf(state, me.id), placeOf(lamp.at)) <= reach) offer('take', `Pick up ${what}`);
        } else {
          const squares = squaresFor(state, me, reach);
          const own = squares.find(({ x, y }) => x === me.position.x && y === me.position.y) ?? squares[0];
          if (own) offer('set', `Set ${what} down`, { choose: { to: { feet: reach, squares: squares.map(squareName) } }, action: { to: own } });
        }
      }
      if (dark && !second && !lamp.kindled) offer(lamp.shut ? 'open' : 'shutter', lamp.shut ? 'Open the lamp' : 'Shutter the lamp');
    } else if (canPay.utilize && lamp.at && isLit(all, lamp) && memberOf(state, lamp.by).side !== me.side
      && feetBetween(state, spaceOf(state, me.id), placeOf(lamp.at)) <= 5) {
      offer('smother', `Smother ${memberOf(state, lamp.by).name}'s ${second ? 'flame' : 'lamp'}`, { cost: 'action' });
    }
  }
}

/** The light on the map: 20 feet of Bright Light and 20 of Dim, or 10 and 10 for the second flame. */
export function lampLights(state) {
  const all = lampsOf(state);
  return all.filter(({ shut }) => !shut).flatMap((lamp) => {
    const space = engine.lampSpace(state.encounter, context(state), lamp);
    if (!space) return [];
    const { position: { x, y }, size } = space;
    const feet = lamp.second ? 10 : 20;
    return [{ at: { x: x + size / 2, y: y + size / 2 }, bright: feet, dim: 2 * feet }];
  });
}

/** What Hit Point Dice would give someone on average, with at most `most` of them. */
function heals(state, x, most) {
  if (x.character === null || isDown(state, x)) return 0;
  const { build, state: now } = state.characters[x.character];
  const { play, modifiers } = engine.computePlaySheet(build, now, around(state).catalog);
  const dice = play.hit_dice.flatMap(({ die, total, spent }) => Array(total - spent).fill((die + 1) / 2 + modifiers.con));
  return Math.min(play.hp.max - play.hp.current, dice.sort((a, b) => b - a).slice(0, most).reduce((sum, one) => sum + Math.max(1, one), 0));
}

/**
 * The lamps as a side knows them. Of its own it also knows what is left to kindle them with, and whom
 * Safe Ground would still help.
 */
export function lampsSeen(state, side) {
  // While The Call goes out, the lamp is set where the action puts it.
  const doing = state.encounter.pending?.action;
  const all = lampsOf(state).map((lamp) => (doing?.type === 'lamp' && doing.does === 'set' && doing.lamp === lamp.id ? { ...lamp, at: doing.to } : lamp));
  const lamps = all.filter((lamp) => {
    const by = memberOf(state, lamp.by);
    return !isDead(state, by) && (by.side === side || isLit(all, lamp));
  }).map((lamp) => {
    const by = memberOf(state, lamp.by);
    const lit = isLit(all, lamp);
    const main = all.find(({ by: whose, second }) => whose === lamp.by && !second);
    const shown = {
      id: lamp.id, by: lamp.by, bearer: lamp.bearer, side: by.side, second: lamp.second, lit, feet: lamp.second ? 10 : 20,
      at: lamp.at && squareName(lamp.at),
      ...(lit ? { squares: [...engine.lampSquares(state.encounter, context(state), lamp) ?? []] } : {}),
    };
    if (by.side !== side) return shown;
    const { play, spellcasting, classes, rules } = engine.computePlaySheet(state.characters[by.character].build, state.characters[by.character].state, around(state).catalog);
    const left = (name) => { const use = play.uses.find(({ key: id }) => id.endsWith(`:${name}`)); return use ? use.max - use.spent : null; };
    const dice = classes.find(({ class_id: id }) => id === 'ranger').level >= 11 ? 2 : 1;
    const rested = main.kindled?.rested ?? [];
    return {
      ...shown,
      kindlings: left('kindling'),
      slot: play.spell_slots.find(({ total, spent }) => spent < total)?.level ?? null,
      saves: left('lamp-goes-dark') > 0,
      calls: rules.includes('come_to_the_light') && !main.kindled?.called,
      lends: rules.includes('light_one_from_another'),
      dc: spellcasting.find(({ list }) => list === 'ranger')?.save_dc ?? 10,
      rests: Object.fromEntries(state.encounter.combatants
        .filter((x) => x.side === side && !rested.includes(x.id) && x.position)
        .map((x) => [x.id, heals(state, x, dice)]).filter(([, amount]) => amount > 0)),
    };
  });
  return lamps.length ? { lamps } : {};
}

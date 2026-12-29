// The tactics of the Lampbearer, Allen's own Ranger subclass: when to kindle the lamp, where to set
// it, who gets the second flame and who comes when it calls. And for its enemies, when putting the
// lamp out is worth an action.

import { placeArea } from '../core/area.js';
import { distance, key, parseSquare, spaceSquares } from '../core/grid.js';
import { dangerAt, failChance, price, saveOf, worth, worthOn } from './score.js';

const D6 = 3.5;
/** How many more turns of its own a kindling should be of use, in a fight that lasts about four rounds. */
const LASTS = 2.5;
/** How likely a friend within reach still stands in the light when its next turn starts. */
const STAYS = 0.6;
/** The same for a friend who first has to come when The Call goes out. */
const COMES = 0.4;
/** The light on somebody who would fall otherwise, as a share of what that friend is worth. */
const SAVES = 0.15;
const LITTLE = 0.05;
/** Being in the light when a blow would drop someone (The Lamp Goes Dark), as a share of what that one is worth. */
const RESCUE = 0.6;
/** From this share of its last Hit Points in danger on, someone may need the lamp to go dark. */
const PERIL = 0.4;

const spotOf = (square) => ({ position: typeof square === 'string' ? parseSquare(square) : square, size: 1, altitude: 0 });
const ownLamp = ({ me, view }) => view.lamps?.find(({ by, second }) => by === me.id && !second);

/** What has been worked out for a scene, because many places are compared. */
const kept = new WeakMap();
function once(scene, name, what) {
  if (!kept.has(scene)) kept.set(scene, new Map());
  const all = kept.get(scene);
  if (!all.has(name)) all.set(name, what());
  return all.get(name);
}

/** The squares that the light reaches from a space: the engine's Emanation, which isn't as wide in the corners as the distance says. */
const lights = new WeakMap();
export function lightFrom(grid, { position: { x, y }, size }, feet) {
  if (!lights.has(grid)) lights.set(grid, new Map());
  const known = lights.get(grid);
  const name = `${x},${y},${size},${feet}`;
  if (!known.has(name)) {
    const { squares } = placeArea(grid, { shape: 'emanation', size: feet }, { position: { x, y }, size });
    known.set(name, new Set([...squares, ...spaceSquares({ position: { x, y }, size }).map((at) => key(at.x, at.y))]));
  }
  return known.get(name);
}
/** Whether any part of a creature's space is in the light from this place. */
const inLight = (grid, from, space, feet) => {
  // Most are too far away for it in any case.
  if (distance(grid, from, { ...space, altitude: 0 }) > feet) return false;
  const squares = lightFrom(grid, from, feet);
  return spaceSquares(space).some(({ x, y }) => squares.has(key(x, y)));
};

/** What the lamp could still save by going dark for somebody in this space (level 15). */
function rescues(scene, lamp, x, space = x.space) {
  if (!lamp.saves || x.down || x.summoned || !space) return 0;
  const danger = dangerAt(scene, x, space) / Math.max(1, x.left);
  return danger <= PERIL ? 0 : RESCUE * Math.min(1, (danger - PERIL) / (1 - PERIL)) * worth(x);
}

/** What 1d6 more Radiant damage a turn does to somebody within `feet` of this place. */
function shows(scene, space, feet) {
  const { me, grid, standing } = scene;
  const blowOn = (x) => once(scene, `blow ${x.id}`, () => Math.max(0, ...me.strikes.map(({ bonus, melee }) =>
    worthOn(scene, { roll: 'attack', bonus, melee, damage: { dice: D6, flat: 0, types: ['radiant'] } }, x))));
  const near = standing.filter((x) => x.space && inLight(grid, space, x.space, feet));
  // More attacks are more chances for the one hit that it goes with.
  return Math.max(0, ...near.map(blowOn)) * (1 + 0.3 * Math.min(1, me.attacksPerAction - 1));
}

/** What the Hit Points of Safe Ground are worth to this friend. */
const restOf = (scene, lamp, x) => (!x || x.down || !lamp.rests[x.id] ? 0
  : once(scene, `rest ${lamp.by} ${x.id}`, () => Math.max(0, worthOn(scene, { roll: 'none', damage: { dice: 0, flat: 0, types: [] }, heal: lamp.rests[x.id] }, x))));

/** How much better it is to end a turn here, in the light of a friend's set lamp, for whoever can still use the ground or may fall. */
export function groundWorth(scene, space) {
  const { me, view, grid } = scene;
  if (!view.lamps) return 0;
  const lamps = view.lamps.filter(({ side, lit, at, rests, saves }) => side === me.side && lit && at && (rests[me.id] || saves));
  const near = lamps.filter((lamp) => inLight(grid, spotOf(lamp.at), space, lamp.feet));
  return Math.max(0, ...near.map((lamp) => STAYS * restOf(scene, lamp, me) + rescues(scene, lamp, me, space)));
}

/** What the lamp does from now on when it is set in this place. */
function setWorth(scene, lamp, space) {
  const { friends, grid, standing } = scene;
  const rests = friends.reduce((sum, x) => {
    if (!x.space) return sum;
    const feet = distance(grid, space, x.space);
    const share = inLight(grid, space, x.space, lamp.feet) ? STAYS : lamp.calls && !x.used?.reaction && feet <= Math.min(60, lamp.feet + x.speed) ? COMES : 0;
    return sum + (share && share * restOf(scene, lamp, x));
  }, 0);
  const value = rests + LASTS * shows(scene, space, lamp.feet) + rescued(scene, lamp, space);
  // Whoever stands beside it can put it out, though that takes an action.
  const beside = standing.filter((x) => x.space && distance(grid, space, x.space) <= 5).length;
  return value * (1 - Math.min(0.3, 0.1 * beside));
}
const carriedWorth = (scene, lamp) => LASTS * shows(scene, scene.me.space, lamp.feet) + rescued(scene, lamp, scene.me.space);
/** It goes dark only once, so whoever needs it most counts. */
function rescued(scene, lamp, from) {
  if (!lamp.saves) return 0;
  return Math.max(0, ...scene.friends.filter((x) => x.space && inLight(scene.grid, from, x.space, lamp.feet))
    .map((x) => once(scene, `rescue ${x.id}`, () => rescues(scene, lamp, x))));
}

/** What kindling it now is worth, before what it costs. */
function kindledWorth(scene, lamp) {
  const { me, friends, standing, grid } = scene;
  // It walks, and then the light goes with it, or it throws the lamp.
  const reach = lamp.feet + (lamp.calls ? 30 : Math.max(0, me.speed - me.moved) / 2);
  const fresh = { ...lamp, lit: true };
  const here = lamp.at ? spotOf(lamp.at) : me.space;
  const hits = LASTS * shows(scene, here, lamp.at ? lamp.feet : reach);
  const rests = friends.reduce((sum, x) => sum + (x.space && distance(grid, here, x.space) <= reach ? STAYS * restOf(scene, fresh, x) : 0), 0);
  const saved = lamp.saves && standing.length ? SAVES * Math.max(0, ...friends.filter((x) => !x.down).map(worth)) : 0;
  const lent = lamp.lends && friends.some((x) => x !== me && !x.down && x.space && x.near <= 20 && x.strikes?.length) ? 0.7 * hits : 0;
  return hits + rests + saved + lent;
}
const costOf = (scene, { kindlings, slot }) => price(scene, kindlings > 0 ? { limited: true, share: 1 / kindlings } : { level: slot ?? 1 });

/** Kindling the lamp, setting it down and picking it up; and smothering that of an enemy. */
export function lampSteps(scene, { options, bonus }) {
  const { me, standing, view } = scene;
  if (!view.lamps || !standing.length) return [];
  const steps = [];
  for (const option of options.filter(({ action }) => action.type === 'lamp' && action.does === 'smother')) {
    const value = smotherWorth(scene, view.lamps.find(({ id }) => id === option.action.lamp));
    if (value > 0) steps.push({ value, option, why: 'to put out the light' });
  }
  const lamp = ownLamp(scene);
  const kindle = options.find(({ id }) => id.endsWith(':kindle-lamp'));
  if (lamp && kindle && !lamp.lit) {
    // With Hunter's Mark it comes along for the same Bonus Action.
    const along = /hunters-mark/.test(bonus?.use?.entry?.id ?? '');
    const value = kindledWorth(scene, lamp) - costOf(scene, lamp) - (bonus?.value ?? 0);
    if (!along && value > 0) steps.push({ first: true, value, option: kindle, why: 'for its light' });
  }
  const mine = view.lamps.filter(({ bearer, lit, side }) => bearer === me.id && lit && side === me.side);
  for (const one of mine) {
    const carried = carriedWorth(scene, one);
    const set = options.find(({ action }) => action.type === 'lamp' && action.does === 'set' && action.lamp === one.id);
    const take = options.find(({ action }) => action.type === 'lamp' && action.does === 'take' && action.lamp === one.id);
    if (set) {
      const places = set.choose.to.squares.map((name) => ({ name, value: setWorth(scene, one, spotOf(name)) }));
      const best = places.reduce((a, b) => (b.value > a.value + 1e-9 ? b : a));
      if (best.value > carried + LITTLE) {
        const { position: to } = spotOf(best.name);
        steps.push({ first: true, value: best.value - carried, option: { ...set, label: `${set.label} at ${best.name}`, action: { ...set.action, to } }, why: 'for whoever stands in its light' });
      }
    } else if (take) {
      const gain = carried - setWorth(scene, { ...one, calls: false }, spotOf(one.at));
      // It has to be a good deal better, or it would go up and down for nothing.
      if (gain > 1) steps.push({ first: true, value: gain, option: take, why: 'to take the light along' });
    }
  }
  return steps;
}

/** What is left of the light for the other side, times the chance to put it out. */
function smotherWorth(scene, lamp) {
  const { me, foes, standing, profile, grid } = scene;
  if (!lamp || profile.cunning < 0.4) return 0;
  const chance = 1 - failChance(14, saveOf(me, 'wis'));
  const inside = standing.filter((x) => x.space && inLight(grid, spotOf(lamp.at), x.space, lamp.feet));
  // Whoever is hurt can get up to half of its Hit Points from the ground it stands on.
  const rests = inside.filter((x) => x.damage > 0).length * 0.12 * worth({ power: 6 });
  const bearer = foes.find(({ id }) => id === lamp.bearer);
  const hits = bearer && !bearer.down ? 0.6 * D6 * LASTS * 0.6 : 0;
  return chance * (rests + hits) * (lamp.second ? 0.6 : 1);
}

/** Who comes when The Call goes out: whoever needs the ground, to the safest place in the light. */
function comes(scene, ways) {
  const { me, view, grid } = scene;
  if (!view.asked.recommended) return null;
  const lamp = view.lamps?.find(({ by, second, at }) => by === view.asked.target && !second && at);
  if (!lamp) return null;
  const spaceOf = ({ to }) => ({ ...me.space, position: parseSquare(to), altitude: 0 });
  const inside = ways.map((option) => ({ option, space: spaceOf(option) }))
    .filter(({ space }) => inLight(grid, spotOf(lamp.at), space, lamp.feet))
    .map((way) => ({ ...way, danger: dangerAt(scene, me, way.space), feet: distance(grid, me.space, way.space) }));
  if (!inside.length) return null;
  return inside.reduce((a, b) => (b.danger < a.danger - 1e-9 || (b.danger <= a.danger + 1e-9 && b.feet < a.feet) ? b : a)).option;
}

/**
 * What to answer to a question about the subclass.
 * @returns {object | null | undefined} the option, null for none, undefined for another question
 */
export function lampAnswer(scene, ways) {
  const { asked } = scene.view;
  if (asked?.kind !== 'feature_choice') return undefined;
  const { feature, recommended } = asked;
  const { me, friends } = scene;
  if (feature === 'Kindling') {
    const lamp = ownLamp(scene);
    return lamp && !lamp.lit && kindledWorth(scene, lamp) > costOf(scene, lamp) ? ways[0] : null;
  }
  if (feature === 'It Shows Them Up') return ways[0];
  if (feature === 'Safe Ground' || feature === 'The Lamp Goes Dark: Hit Point Dice') return recommended ? ways[0] : null;
  if (feature === 'The Call') return comes(scene, ways);
  if (feature === 'Light One from Another') {
    // Whoever strikes hardest makes the most of it.
    const able = ways.map((option) => ({ option, x: friends.find(({ id }) => option.id === `use:${id}`) })).filter(({ x }) => x && !x.down);
    return able.length ? able.reduce((a, b) => (b.x.power > a.x.power ? b : a)).option : ways[0];
  }
  if (feature === 'The Lamp Goes Dark') {
    // Not for a creature that was only called for this fight, while there is somebody else to keep it for.
    const x = asked.target === me.id ? me : friends.find(({ id }) => id === asked.target);
    return x?.summoned && friends.some((y) => !y.summoned && !y.down) ? null : ways[0];
  }
  return undefined;
}

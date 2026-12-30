// Movement: where a creature can go, moves that stop when someone may react, and Opportunity
// Attacks. The engine takes the steps and counts the feet. Page numbers are from the SRD 5.2.1.
//
// A move is sent to the engine in pieces. It is cut just before a step that takes the mover out
// of someone's reach, if they would react to that, and just after a step that takes it into one.
// Both are moments (moments.js), so a rule that acts on them adds a Reaction for:
//
//   leaves_reach  { mover, from, to, flies }   about to step from one square to the next, with
//                 `drags` for those it drags along
//   enters_reach  { mover, from, to, flies }   has just done so
//
// They come at every step, and who has what reach is for the Reaction to say, with crosses().
// Being pushed, pulled or thrown never brings them, because that isn't the creature's own
// movement (page 15).

import * as engine from '../../engine/dist/index.js';
import { findWays } from '../core/path.js';
import { spaceForSize, squareName } from '../core/grid.js';
import { addReaction, addTask, ask, doNext, wouldAsk } from './moments.js';
import { around, blockOf, context, engineCheck, follow, isDead, isDown, memberOf, monsterOf, RefusedOption, viewOf } from './fight.js';
import { canReact, canSee, isCharmedBy, isHiddenFrom, mayStrikeAway } from './senses.js';
import { holdsWeapon } from './hands.js';
import { always } from './more-options.js';

const placeOf = ({ position, altitude }) => ({ ...position, ...(altitude ? { altitude } : {}) });
const placeIn = ({ x, y, altitude = 0 }) => ({ x, y, altitude });
const samePlace = (a, b) => a.x === b.x && a.y === b.y && (a.altitude ?? 0) === (b.altitude ?? 0);

/** A creature's space, where it is or somewhere else. */
export const spaceOf = (state, id, at = placeOf(memberOf(state, id))) => ({
  position: { x: at.x, y: at.y },
  size: spaceForSize(viewOf(state, id).size ?? 'medium'),
  altitude: at.altitude ?? 0,
});
/** The feet of each of its Speeds, whatever it has moved. */
export const speedsOf = (state, me) => engine.moverOf(state.encounter, context(state), me, { extra: 0 }).budgets;
/** Whether it has any movement left this turn. */
export function hasFeetLeft(state, me) {
  const { budgets, spent } = engine.moverOf(state.encounter, context(state), me, {});
  return Object.values(budgets).some((feet) => feet > spent);
}
/** The feet between two spaces. Someone banished has no place, and is as far away as can be. */
export const feetBetween = (state, one, two) =>
  ([one, two].every(({ position }) => position?.x !== undefined) ? around(state).grid.distance(one, two) : Infinity);

/** The state with one creature somewhere else, to ask what would be true there. */
export function withPlace(state, id, at) {
  const c = memberOf(state, id);
  if (samePlace(placeOf(c), at)) return state;
  const moved = { ...c, position: { x: at.x, y: at.y }, altitude: at.altitude ?? 0 };
  const combatants = state.encounter.combatants.map((x) => (x.id === id ? moved : x));
  return follow({ ...state, encounter: { ...state.encounter, combatants } }, state);
}

// --- reach and Opportunity Attacks --------------------------------------------------------------

/** Whether a reach gets to a space: not into the ground after someone who has burrowed. */
function isWithin(state, own, space, reach) {
  const feet = feetBetween(state, own, space);
  return feet <= reach && !engine.groundBetween(own, space, feet);
}

/** Whether the step of a moment goes "out" of a creature's reach or "in"to it, or null. */
export function crosses(state, who, { mover, from, to }, reach) {
  const own = spaceOf(state, who);
  const [before, after] = [from, to].map((at) => isWithin(state, own, spaceOf(state, mover, at), reach));
  return before === after ? null : before ? 'out' : 'in';
}

/** Feet a creature reaches for an Opportunity Attack: with its longest melee weapon, or 5 for an Unarmed Strike (page 15). */
export function reachOf(state, id) {
  const melee = viewOf(state, id).attacks.filter(({ name, kind, spell_attack: spell }) => kind === 'melee' && !spell && holdsWeapon(state, id, { attack: name, opportunity: true }));
  return Math.max(5, ...melee.map(({ reach }) => reach ?? 5));
}

/** The reaches that someone can leave: the longest, or with the setting `opportunity.reach` each. */
function reachesOf(state, id) {
  const longest = reachOf(state, id);
  return state.settings['opportunity.reach'] === 'each' && longest > 5 ? [longest, 5] : [longest];
}

/** Whether a creature's own movement provokes: not after Disengage, nor with Agile or Flyby. */
function provokes(state, id, flies) {
  const c = memberOf(state, id);
  if (c.disengaged) return false;
  const traits = blockOf(state, c)?.traits ?? [];
  return !traits.some(({ no_opportunity_attacks: never }) => never === 'always' || (never === 'flying' && flies));
}

const UNARMED = [
  { id: 'grapple', label: 'Grapple', action: { option: 'grapple' } },
  { id: 'prone', label: 'Knock down', action: { option: 'shove', shove: 'prone' } },
  { id: 'push', label: 'Push', action: { option: 'shove', shove: 'push' } },
];

/**
 * The extra damage an attack made with a Reaction can have, such as Colossus Slayer: "once per
 * turn" also counts on someone else's turn. `allowed` says whether the attack can be made with it.
 * With a choice of damage types it takes the first that `target` hasn't been seen to shrug off.
 * @returns {{ rider: string, type?: string }[]}
 */
export function ridersFor(state, who, attack, allowed, target) {
  const { shrugs = [] } = state.learnt?.[memberOf(state, who).side]?.[target] ?? {};
  const { riders = [] } = viewOf(state, who).attacks.find(({ name }) => name === attack) ?? {};
  return riders.reduce((chosen, { id, type }) => {
    const more = [...chosen, { rider: id, ...(typeof type === 'string' ? {} : { type: type.find((x) => !shrugs.includes(x)) ?? type[0] }) }];
    return allowed(more) ? more : chosen;
  }, []);
}

/** Whether a step in its reach brings someone nearer to the spot that a creature guards (P38). */
export function nearsPost(state, me, reach, before, after) {
  if (!me.post || !engine.standsGuard(context(state), me)) return false;
  const post = { position: me.post, size: 1, altitude: 0 };
  return isWithin(state, spaceOf(state, me.id), before, reach) && feetBetween(state, post, after) < feetBetween(state, post, before);
}

/** What a creature can do as an Opportunity Attack, as the engine's actions by name. */
function opportunities(state, who, moment) {
  const { mover, from } = moment;
  const me = memberOf(state, who);
  // Whoever moved may be down already, by the Opportunity Attack of someone asked earlier.
  if (me.side === memberOf(state, mover).side || [me, memberOf(state, mover)].some((c) => isDown(state, c)) || !canReact(state, who) || isCharmedBy(state, who, mover)) return [];
  if (!provokes(state, mover, moment.flies)) return [];
  if (!reachesOf(state, who).some((reach) => crosses(state, who, moment, reach) === 'out')
    && !nearsPost(state, me, reachOf(state, who), spaceOf(state, mover, from), spaceOf(state, mover, moment.to))) return [];
  // "Right before it leaves your reach": everything is measured from the square it is leaving.
  const there = withPlace(state, mover, from);
  if (!canSee(there, who, mover)) return [];
  const feet = feetBetween(there, spaceOf(there, who), spaceOf(there, mover));
  const name = memberOf(state, mover).name;
  const attacks = viewOf(state, who).attacks.filter(({ name: attack, kind, reach, spell_attack: spell }) =>
    kind === 'melee' && !spell && feet <= (reach ?? 5) && holdsWeapon(state, who, { attack, opportunity: true }));
  const choices = [
    ...[...new Set(attacks.map((line) => line.name))].map((attack) => ({
      id: attack, label: `Opportunity Attack: ${attack} at ${name}`,
      action: { type: 'attack', id: who, attack, target: mover, opportunity: true, ...always(state, who, attack) },
    })),
    ...(feet > 5 ? [] : UNARMED).filter(({ action }) => holdsWeapon(state, who, { ...action, opportunity: true })).map(({ id, label, action }) => ({
      id, label: `Opportunity Attack: ${label} ${name}`,
      action: { type: 'unarmed', id: who, target: mover, ...action, reaction: true },
    })),
  ];
  // The engine leaves an Unarmed Strike's Reaction to us, so what forbids an Opportunity Attack
  // with a weapon is looked for here too.
  if (!mayStrikeAway(state, who)) return [];
  const allowed = (action) => engineCheck(there, action).length === 0;
  return choices.filter(({ action }) => allowed(action)).map(({ action, ...choice }) => {
    const riders = action.type === 'attack' ? ridersFor(there, who, action.attack, (list) => allowed({ ...action, riders: list }), mover) : [];
    return { ...choice, action: { ...action, ...(riders.length ? { riders } : {}) } };
  });
}

addReaction({
  id: 'opportunity',
  moment: 'leaves_reach',
  // Someone dragged along doesn't fall out of its own reach of the one who drags it.
  choices: (state, who, moment) => (moment.drags?.includes(who) ? [] : opportunities(state, who, moment)
    .map(({ id, label }) => ({ id, label, target: moment.mover }))),
  take(work, who, moment, choice) {
    work.act(opportunities(work.state, who, moment).find(({ id }) => id === choice).action);
  },
});

// --- turned Undead ------------------------------------------------------------------------------

/** Who has turned a creature with Turn Undead (page 37), or undefined. */
export const turnedBy = (state, id) => state.encounter.effects
  .find(({ target, label, condition }) => target === id && label === 'Turn Undead' && condition === 'frightened')?.source;

// --- moving -------------------------------------------------------------------------------------

/**
 * Starts a creature's own move along a path. All of it has to be allowed before any of it is
 * done. The rest happens in carryOn, which stops whenever someone can react.
 * @param {number} [apart] for a readied move: the feet of it taken so far. It is up to the
 *   creature's Speed, apart from its turn's movement
 * @param {boolean} [turned] for the flight of a turned creature, which ends when it no longer is
 */
export function startMove(work, { id, path, drags }, apart, turned = false) {
  const own = { ...(apart === undefined ? {} : { apart }), ...(drags ? { drags } : {}) };
  const reasons = engineCheck(work.state, { type: 'move', id, path, ...own });
  if (reasons.length) throw new RefusedOption(reasons);
  doNext(work, { kind: 'move', id, from: placeOf(memberOf(work.state, id)), path, ...own, ...(turned ? { turned } : {}) });
}

/** The steps of a path as moments, with whether the mover flies each one. */
function stepsOf(state, id, path, { apart, drags }) {
  const c = memberOf(state, id);
  const mover = engine.moverOf(state.encounter, context(state), c, { ...(apart === undefined ? {} : { extra: 0 }), ...(drags ? { drags } : {}) });
  let from = placeOf(c);
  let spent = apart ?? mover.spent;
  return path.map((to) => {
    const { cost, kind } = mover.step(from, to, spent);
    const step = { mover: id, from, to, flies: kind === 'fly', cost };
    spent += cost;
    from = to;
    return step;
  });
}

/**
 * The rest of a move: `from` is where it should be now, `path` what is left, `came` the step it
 * has just taken if that may have brought it into a reach, and `asked` whether everyone has been
 * asked about the next step.
 */
addTask('move', (work, { kind, id, from, path, came, asked, prone, apart, drags, turned }) => {
  const { state } = work;
  const c = memberOf(state, id);
  // Whoever was called and drops on the way, such as a mephit in Spirit Guardians, is gone at once.
  if (!c) return;
  const own = { ...(apart === undefined ? {} : { apart }), ...(drags ? { drags } : {}) };
  const rest = { kind, id, from, path, ...own, ...(turned ? { turned } : {}), prone: prone ?? viewOf(state, id).conditions.includes('prone') };
  if (came && samePlace(placeOf(c), from) && wouldAsk(state, { kind: 'enters_reach', ...came })) {
    ask(work, { kind: 'enters_reach', ...came }, rest);
    return;
  }
  // Cut short in the middle of a leap, it comes down where it is.
  const land = () => {
    if (memberOf(state, id)?.leap?.from && !memberOf(state, id).leap.up) work.act({ type: 'land', id });
  };
  if (!path.length) {
    // Something on the last stretch stopped it, such as falling Prone in Grease.
    if (c?.position && !isDown(state, c) && !samePlace(placeOf(c), from) && !c.leap?.from) {
      work.events.push({ type: 'stopped', who: id, at: squareName(c.position), short: squareName(from) });
    }
    const ended = { kind: 'move_ended', who: id };
    if (c?.position && !isDown(state, c) && wouldAsk(state, ended)) ask(work, ended, { kind: 'after-acting' });
    return;
  }
  if (!c || isDown(state, c) || !c.position) {
    land();
    return;
  }
  // It was stopped, moved, slowed, knocked down or freed from Turn Undead on the way. It's still its turn, so it can
  // choose again what to do with the movement it has left.
  const changed = !samePlace(placeOf(c), from) || (turned && !turnedBy(state, id)) || (!rest.prone && viewOf(state, id).conditions.includes('prone'));
  if (changed || engineCheck(state, { type: 'move', id, path, ...own }).length) {
    work.events.push({ type: 'stopped', who: id, at: squareName(c.position), short: squareName(path.at(-1)) });
    land();
    return;
  }

  const costed = stepsOf(state, id, path, own);
  const steps = costed.map(({ cost, ...step }) => step);
  // A Threshold (Fallen Spire): the save comes before the step over it, so whoever it stops hasn't
  // left anybody's reach yet.
  const faces = (step) => engine.thresholdsAhead(state.encounter, c, spaceOf(state, id).size, step.from, step.to).length > 0;
  if (faces(steps[0])) {
    doNext(work, { ...rest, ...(asked ? { asked } : {}) });
    work.act({ type: 'face', id, to: placeIn(steps[0].to) });
    return;
  }
  const leaving = (step) => ({ kind: 'leaves_reach', ...step, ...(drags ? { drags } : {}) });
  if (!asked && wouldAsk(state, leaving(steps[0]))) {
    ask(work, leaving(steps[0]), { ...rest, asked: true });
    return;
  }
  // As far as it can go before anyone has something to say.
  let length = 1;
  while (length < steps.length) {
    const last = steps[length - 1];
    const next = steps[length];
    if (faces(next)) break;
    if (wouldAsk(withPlace(state, id, last.to), { kind: 'enters_reach', ...last })) break;
    if (wouldAsk(withPlace(state, id, next.from), leaving(next))) break;
    length += 1;
  }
  const last = steps[length - 1];
  const left = path.slice(length);
  // A choice in the middle, such as after a save, comes before the rest.
  const feet = costed.slice(0, length).reduce((sum, { cost }) => sum + cost, 0);
  const gone = apart === undefined ? {} : { apart: apart + feet };
  doNext(work, { ...rest, ...gone, from: last.to, path: left, came: last });
  work.act({ type: 'move', id, path: path.slice(0, length), ...own, ...(apart === undefined ? {} : { feet }), ...(left.length ? { onward: true } : {}) });
});

/**
 * Someone who levitates by their own spell goes up or down "as part of your move" (page 144). So it
 * can provoke, like any other movement of their own.
 */
export function startLift(work, action) {
  const { id, target, to } = action;
  const c = memberOf(work.state, id);
  const moment = { kind: 'leaves_reach', mover: id, from: placeOf(c), to: { ...placeOf(c), altitude: to?.altitude ?? 0 }, flies: false };
  if (id !== target || !wouldAsk(work.state, moment)) {
    work.act(action);
    return;
  }
  const reasons = engineCheck(work.state, action);
  if (reasons.length) throw new RefusedOption(reasons);
  ask(work, moment, { kind: 'lift', action });
}

addTask('lift', (work, { action }) => {
  const c = memberOf(work.state, action.id);
  if (!c || isDown(work.state, c)) return;
  // The attack may have broken its Concentration, or its Speed may be 0 now.
  if (!engineCheck(work.state, action).length) work.act(action);
});

// --- where it can go ----------------------------------------------------------------------------

/** How high above the ground the options go. A path given by hand can go higher. */
const HEIGHTS = [0, 5, 10];

/** Where a move ends, up or down from the ground, for its id and for its label. */
const levelId = (altitude) => (altitude < 0 ? ':under' : altitude ? `:${altitude}-up` : '');
const levelName = (altitude) => (altitude < 0 ? `, ${-altitude} feet under the ground` : altitude ? `, ${altitude} feet up` : '');

/** Someone Dazed "can do only one of the following: move or take an action or a Bonus Action" (page 63). */
export const doesOne = ({ encounter }, { id }) => (encounter.marks.some(({ kind, on, ends }) => kind === 'dazed' && on === id && !ends?.skip_current)
    // The Ice Devil's spear (page 300) as well.
    || encounter.marks.some(({ on, modifier }) => modifier?.move_or_action && on === id)
    // Abjure Foes (page 55) does the same.
    || encounter.effects.some(({ dazes, target }) => dazes && target === id));
const hasChosen = (state, me) => (me.used.action || me.used.bonus_action) && doesOne(state, me);

/**
 * Every place a creature can move to, with the safest way there. When a cheaper way is more
 * dangerous, that is an option too. Danger is leaving the reach of an enemy that would get an
 * Opportunity Attack, or getting into an area that harms. An enemy in hiding isn't warned about.
 * @param {number} [extra] for a move that a feature gives: up to this many feet, whatever it has
 *   moved already, and without provoking anyone
 * @param {{ apart?: boolean, drags?: string[], bounds?: boolean }} [how] `bounds` for the leaps of a stat block
 *   alone, `apart` for a readied move: its whole Speed,
 *   whatever it has moved already. It provokes like any other. `drags` are creatures it has
 *   Grappled and takes along
 */
export function moveOptions(state, me, extra = null, { apart = false, drags, bounds = false } = {}) {
  const ctx = context(state);
  if (me.leap?.up) return [];
  if (extra === null && !apart && hasChosen(state, me)) return [];
  const mover = engine.moverOf(state.encounter, ctx, me, { ...(extra === null && !apart ? {} : { extra: 0 }), ...(drags ? { drags } : {}) });
  const spent = apart ? 0 : extra === null ? mover.spent : mover.budgets.walk - extra;
  const speeds = Object.values(mover.budgets).filter((feet) => feet > spent);
  if (!speeds.length) return [];
  const from = placeOf(me);
  const up = me.altitude;
  const def = me.monster === null ? null : monsterOf(state, me);
  const trait = (field) => engine.traitWith(def, field)?.[field];
  const highest = mover.budgets.fly || up > 0 || trait('clings') ? Math.max(10, up) : 0;
  const heights = [0];
  for (let h = 5; h <= highest; h += 5) heights.push(h);
  if (mover.budgets.burrow && !drags) heights.unshift(engine.depthOf(mover.size));

  const memory = (make) => {
    const known = new Map();
    return (at) => {
      const name = `${at.x},${at.y},${at.altitude ?? 0}`;
      if (!known.has(name)) known.set(name, make(at));
      return known.get(name);
    };
  };
  const spaceAt = memory((at) => spaceOf(state, me.id, at));
  const threats = extra !== null ? [] : state.encounter.combatants
    .filter((x) => x.side !== me.side && !drags?.includes(x.id) && x.position && !isHiddenFrom(state, me.id, x.id) && !isDown(state, x) && canReact(state, x.id) && mayStrikeAway(state, x.id) && !isCharmedBy(state, x.id, me.id))
    .map((x) => {
      const reaches = reachesOf(state, x.id);
      const own = spaceOf(state, x.id);
      return {
        id: x.id,
        // How many of its reaches a square is in: with fewer of them, one has been left.
        reaches: memory((at) => reaches.filter((reach) => isWithin(state, own, spaceAt(at), reach)).length),
        // The whole test, once for each square it could be left from.
        reacts: memory((at) => canSee(withPlace(state, me.id, at), x.id, me.id)),
        guards: x.post ? (a, b) => nearsPost(state, x, Math.max(...reaches), spaceAt(a), spaceAt(b)) : () => false,
      };
    });
  const zones = state.encounter.zones
    .filter((z) => !z.unaffected.includes(me.id) && (z.damage.length || z.save) && z.triggers.some((t) => t === 'enter' || t === 'move'))
    .map((z) => {
      const always = z.triggers.includes('move');
      const squares = always ? engine.zoneArea(state.encounter, ctx, z) : engine.zoneEntrance(state.encounter, ctx, z);
      return { id: z.id, always, holds: memory((at) => squares !== null && engine.inArea(squares, spaceAt(at))) };
    });
  const [ground, air] = [false, true].map((flies) => provokes(state, me.id, flies));
  // What its own traits make of the way: water that harms it, and friends that it burns.
  const { grid } = around(state);
  const inWater = trait('harmed_by_water') ? memory((at) => !at.altitude && grid.ground(at, mover.size).water) : () => false;
  const burnt = !trait('entering') ? [] : state.encounter.combatants
    .filter((x) => x.side === me.side && x.id !== me.id && x.position && !isDead(state, x) && !me.entered?.includes(x.id))
    .map((x) => ({ id: `burns:${x.id}`, holds: memory((at) => isWithin(state, spaceOf(state, x.id), spaceAt(at), 0)) }));
  // A Threshold (Fallen Spire) can stop it, so a way around it is another option.
  const thresholds = state.encounter.zones.some(({ threshold }) => threshold)
    ? (a, b) => engine.thresholdsAhead(state.encounter, me, mover.size, a, b).map(({ zone }) => zone) : () => [];
  const dangers = (a, b, { kind }) => [
    ...thresholds(a, b),
    ...(inWater(b) ? [{ id: 'water' }] : []),
    ...burnt.filter((x) => x.holds(b) && !x.holds(a)),
    ...((kind === 'fly' ? air : ground) ? threats.filter((x) => (x.reaches(a) > x.reaches(b) || x.guards(a, b)) && x.reacts(a)) : []),
    ...zones.filter((z) => z.holds(b) && (z.always || !z.holds(a))),
  ].map(({ id }) => id);
  // Whoever flows through a gap can't stop halfway.
  const canStop = (at) => !engine.spaceTakenBy(state.encounter, ctx, me, at) && !(trait('flows') && grid.standBlocked(at, mover.size));
  const ways = findWays({ from, spent, heights, step: mover.step, least: 5, dangers, canStop });

  const prone = viewOf(state, me.id).conditions.includes('prone');
  const nameOf = (id) => id === 'water' ? 'the water' : id.startsWith('burns:') ? `${memberOf(state, id.slice(6)).name}'s space, burning them`
    : state.encounter.zones.find((z) => z.id === id)?.label ?? `${memberOf(state, id).name}'s reach`;
  const taken = drags?.map((id) => memberOf(state, id).name).join(' and ');
  const option = ({ x, y, altitude = 0 }, { path, feet, dangers: found }, short, jumps) => {
    const to = squareName({ x, y });
    const enemies = found.filter((id) => memberOf(state, id));
    const others = found.filter((id) => !memberOf(state, id));
    const lines = others.filter((id) => state.encounter.zones.some((z) => z.id === id && z.threshold));
    const areas = others.filter((id) => !lines.includes(id));
    const risk = [
      ...(lines.length ? [`crosses ${lines.map(nameOf).join(' and ')}`] : []),
      ...(enemies.length ? [`leaves ${enemies.map(nameOf).join(' and ')}`] : []),
      ...(areas.length ? [`goes into ${areas.map(nameOf).join(' and ')}`] : []),
    ];
    const verb = drags ? `Drag ${taken}` : jumps ? 'Jump' : prone ? 'Crawl' : altitude < 0 ? 'Burrow'
      : altitude ? (mover.budgets.fly ? 'Fly' : 'Climb') : up < 0 ? 'Come up and move' : 'Move';
    return {
      id: `${drags ? 'drag' : jumps ? 'jump' : 'move'}:${to}${levelId(altitude)}${short ? ':short' : ''}`,
      who: me.id,
      kind: 'move',
      cost: 'movement',
      label: `${verb} to ${to}${levelName(altitude)} (${[`${feet} feet`, ...risk].join(', ')})`,
      to,
      feet,
      ...(altitude ? { altitude } : {}),
      ...(jumps ? { jumps } : {}),
      ...(drags ? { drags } : {}),
      ...(enemies.length ? { provokes: enemies } : {}),
      ...(others.length ? { crosses: others } : {}),
      action: { type: 'move', id: me.id, path, ...(extra === null ? {} : { extra }), ...(drags ? { drags } : {}) },
    };
  };
  if (bounds) return prone || up ? [] : findBounds(state, me, { from, spent, mover, dangers, canStop, ways }).map((way) => option(way.path.at(-1), way, false, true));
  const leaps = extra === null && !apart && !drags && !prone && !up
    ? [...findLeaps(state, me, { from, spent, mover, dangers, canStop, ways }), ...findBounds(state, me, { from, spent, mover, dangers, canStop, ways })] : [];
  return [
    ...ways.flatMap(({ at, safest, cheapest }) => [
      option(at, safest, false),
      ...(cheapest === safest ? [] : [option(at, cheapest, true)]),
    ]),
    ...leaps.map((way) => option(way.path.at(-1), way, false, true)),
  ];
}

// --- jumping and dragging -----------------------------------------------------------------------

const DIRECTIONS = [[0, -1], [-1, 0], [1, 0], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]];

/**
 * Long Jumps (page 184) that save movement or get somewhere that walking doesn't: straight ahead,
 * from where it stands or after a run-up of 10 feet, over Difficult Terrain, water or lower ground.
 * The option lands only where nothing makes it fall. A path given by hand can jump anywhere the
 * rules allow, with `jump: true` on each square of the leap.
 */
function findLeaps(state, me, { from, spent, mover, dangers, canStop, ways }) {
  const { map } = around(state);
  if (!(map.difficult.size || map.ice.size || map.water.size || map.raised.size || state.encounter.zones.some((z) => z.difficult || z.cost > 1))) return [];
  const walked = new Map(ways.map(({ at, cheapest }) => [`${at.x},${at.y},${at.altitude ?? 0}`, cheapest.feet]));
  const ran = me.leap?.run ?? 0;
  const best = new Map();
  for (const [dx, dy] of DIRECTIONS) {
    for (const squares of ran >= 10 ? [0] : [0, 2]) {
      const far = Math.floor(engine.jumpLimit(context(state), me, { run: ran + squares * 5, up: false }) / 5);
      const path = [];
      const found = [];
      let at = from;
      let feet = 0;
      for (let i = 1; i <= squares + far; i++) {
        const jumps = i > squares;
        const to = { x: at.x + dx, y: at.y + dy, ...(jumps ? { jump: true } : {}) };
        const step = mover.step(at, to, spent + feet);
        if (step.why !== undefined || step.over) break;
        // How it would be to walk there, which says whether the landing is easy.
        const plain = mover.step(at, { x: to.x, y: to.y }, spent + feet);
        for (const id of dangers(at, to, step)) if (!found.includes(id)) found.push(id);
        feet += step.cost;
        path.push(to);
        at = to;
        const name = `${to.x},${to.y},0`;
        if (i < squares + 2 || plain.why !== undefined || plain.cost > 5 || !canStop(to)) continue;
        if (feet >= Math.min(walked.get(name) ?? Infinity, best.get(name)?.feet ?? Infinity)) continue;
        const way = { path: [...path], feet, dangers: [...found] };
        if (!engineCheck(state, { type: 'move', id: me.id, path: way.path }).length) best.set(name, way);
      }
    }
  }
  return [...best.values()];
}

/**
 * The Jump spell: "Once on each of its turns until the spell ends, that creature can jump up to 30 feet
 * by spending 10 feet of movement." Offered wherever that is the cheaper way, or the only one.
 */
function findBounds(state, me, { from, spent, mover, dangers, canStop, ways }) {
  const far = Math.floor(engine.boundsOf(state.encounter, me) / 5);
  const walked = new Map(ways.map(({ at, cheapest }) => [`${at.x},${at.y},${at.altitude ?? 0}`, cheapest.feet]));
  const found = [];
  for (let dx = -far; dx <= far; dx++) {
    for (let dy = -far; dy <= far; dy++) {
      const squares = Math.max(Math.abs(dx), Math.abs(dy));
      const to = { x: from.x + dx, y: from.y + dy };
      if (squares < 2 || !((walked.get(`${to.x},${to.y},0`) ?? Infinity) > 10) || !canStop(to)) continue;
      const path = Array.from({ length: squares }, (_, i) => ({
        x: from.x + Math.round((dx * (i + 1)) / squares), y: from.y + Math.round((dy * (i + 1)) / squares), jump: true, bound: i + 1,
      }));
      const crossed = [];
      let at = from;
      let feet = 0;
      const goes = path.every((square) => {
        const step = mover.step(at, square, spent + feet);
        if (step.why !== undefined || step.over) return false;
        for (const id of dangers(at, square, step)) if (!crossed.includes(id)) crossed.push(id);
        feet += step.cost;
        at = square;
        return true;
      });
      if (goes && !engineCheck(state, { type: 'move', id: me.id, path }).length) found.push({ path, feet, dangers: crossed });
    }
  }
  return found;
}

/** Moves that aren't just walking somewhere: a High Jump at a flyer, and taking the Grappled along. */
export function specialMoves(state, me) {
  const { encounter } = state;
  if (me.leap?.up) {
    return [{ id: 'move:land', who: me.id, kind: 'move', cost: 'none', label: 'Come down from the jump', action: { type: 'land', id: me.id } }];
  }
  const options = [];
  const held = encounter.effects.filter(({ condition, source, place }) => condition === 'grappled' && source === me.id && !place).map(({ target }) => target);
  if (held.length) options.push(...moveOptions(state, me, null, { drags: [...new Set(held)] }).filter(({ action }) => !engineCheck(state, action).length));

  // "each foot of the jump costs a foot of movement" (page 183). The map counts height by fives.
  const reach = reachOf(state, me.id);
  const high = { ...placeOf(me), altitude: 5, jump: true };
  const gets = (x) => feetBetween(state, spaceOf(state, me.id), spaceOf(state, x.id)) > reach &&
    feetBetween(state, spaceOf(state, me.id, high), spaceOf(state, x.id)) <= reach;
  const action = { type: 'move', id: me.id, path: [high] };
  if (!me.altitude && encounter.combatants.some((x) => x.side !== me.side && x.altitude > 0 && x.position && !isHiddenFrom(state, me.id, x.id) && gets(x)) && !engineCheck(state, action).length) {
    options.push({ id: 'jump:up', who: me.id, kind: 'move', cost: 'movement', label: 'Jump 5 feet up', feet: 5, altitude: 5, jumps: true, action });
  }
  return options;
}

// --- actions taken as a Bonus Action ------------------------------------------------------------

const QUICK = ['dash', 'disengage', 'hide', 'dodge', 'help'];

/**
 * Which of Dash, Disengage and Hide a creature can take as a Bonus Action: what its stat block's
 * Bonus Actions say ("takes the Disengage or Hide action"), or its class's features. What the
 * Monk does with a Focus Point on top of that is a feature of its own.
 */
export function quickActions(state, id) {
  const { catalog } = around(state);
  const c = memberOf(state, id);
  const { monster, character } = c;
  // The Monk's Focus: "You can take the Dash action as a Bonus Action" (page 50).
  const plain = monster !== null ? [] : traitsOf(state.characters[character], catalog)
    .flatMap(({ text }) => [...text.matchAll(/You can take the (\w+) action as a\s+Bonus Action\./g)].map((found) => found[1]));
  const texts = monster !== null
    ? monsterOf(state, c).bonus_actions.map(({ text, stoops }) => (stoops ? /^The [\w -]+ takes the ([\w, ]+ or [\w]+|\w+) action\./ : /^The [\w -]+ takes the ([\w, ]+ or [\w]+|\w+) action\.$/).exec(text)?.[1])
    : traitsOf(state.characters[character], catalog)
      .map(({ text }) => /one of the following actions as a Bonus Action: ([\w, ]+)\./.exec(text)?.[1]);
  const named = [...texts, ...plain].filter(Boolean).join(' ').toLowerCase();
  // Conjure Woodland Beings: "you can take the Disengage action as a Bonus Action" (page 118).
  const spells = state.encounter.zones.filter(({ by }) => by === id).flatMap(({ spell }) => catalog.spells[spell]?.mechanics?.quick ?? []);
  // Expeditious Retreat: "until the spell ends, you can take that action again as a Bonus Action".
  if (state.encounter.marks.some(({ on, modifier }) => on === id && modifier?.dashes)) spells.push('dash');
  return QUICK.filter((type) => spells.includes(type) || new RegExp(`\\b${type}\\b`).test(named));
}

const traitsOf = ({ build, state }, catalog) => engine.computePlaySheet(build, state, catalog).traits;

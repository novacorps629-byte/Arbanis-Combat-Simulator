// The tactics for Legendary Actions (P33): what to do with one after someone else's turn, and where
// to put someone back that a gold dragon has banished.
//
// "The monster should use its Legendary Actions as often as it can" (SRD 5.2.1, page 255). So
// anything worth doing is done, and only a creature that has fewer uses left than there are turns to
// come lets a poor chance go by.

import { distance, parseSquare } from '../core/grid.js';
import { bestArea, bestFrom, goalOf, likedRange, placesOf, placeWorth, plansFor, usesOf } from './options.js';
import { bestBlow, harm, worthOn } from './score.js';

/** Below this, something isn't worth doing. */
const LITTLE = 0.05;
/** The part of its best attack that something has to be worth, while there are better chances to come. */
const CHOOSY = 0.1;
/** Standing well counts for this much at least, however soon its own turn comes. */
const SOON = 0.3;
/** How many places to teleport to are looked at for those that would be caught there. */
const AMONG = 8;
const round = (value) => Math.round(value * 100) / 100;

/** What a Legendary Action does, as something the tactics can weigh like any other use. */
const entryOf = (id, does, more = {}) => ({ id, kind: does.roll === 'attack' ? 'attack' : 'ability', cost: 'free', label: id, aim: 'creature', does, action: { type: 'react' }, ...more });

/**
 * How much of a round it still has to live with where it stands: on its own turn it moves again. 1
 * is when every enemy still has a turn before that.
 */
const wait = (scene) => Math.max(SOON, Math.min(1, comingFirst(scene, scene.standing) / Math.max(1, scene.standing.length)));

/** What Invisibility is still worth to it, which ends when it attacks, casts or does damage (page 143). */
function hiding(scene) {
  const { me } = scene;
  if (me.concentrating !== 'Invisibility' || !me.conditions.includes('invisible')) return 0;
  const seen = { ...me, conditions: me.conditions.filter((x) => x !== 'invisible') };
  return wait(scene) * worthOn(scene, { roll: 'none', damage: { dice: 0, flat: 0, types: [] }, hides: true }, seen);
}

/** The best of the options that are aimed at someone, or at a place. */
function aimed(scene, options) {
  const single = new Map();
  const areas = [];
  for (const option of options) {
    if (option.choose?.area) areas.push(entryOf(option.id, option.does, { option }));
    else {
      const id = option.id.slice(0, -option.target.length - 1);
      if (!single.has(id)) single.set(id, entryOf(id, option.does, { ways: new Map() }));
      single.get(id).ways.set(option.target, option);
    }
  }
  const one = bestFrom(scene, usesOf(scene, [...single.values()]), scene.me.space, true).free;
  const many = bestArea(scene, usesOf(scene, areas), scene.me.space).free;
  if (many && !(one?.value >= many.value)) return { value: many.value - hiding(scene), option: placed(many.use.entry.option, { area: many.area }) };
  if (!one) return null;
  // Which word is best with a Command goes with the target, and each has an option of its own.
  const { word } = one.target.change ?? {};
  const listed = one.use.entry.ways.get(one.target.x.id);
  const option = (word && options.find(({ id, target, line }) => line === listed.line && target === listed.target && id.includes(`:${word}:`))) || listed;
  // Psychic Drain gives back Hit Points, however its target saves.
  const gained = harm(scene, Math.min(option.does.regains ?? 0, scene.me.max - scene.me.left));
  // Being Invisible is only for the enemies that come before its own turn.
  const { does } = option;
  const value = does.hides ? one.value * wait(scene) : does.temporary ? one.value : one.value - hiding(scene);
  return { value: value + gained, ...(does.hides ? { hides: true } : {}), option: one.targets.length > 1 ? placed(option, { targets: one.targets }) : option };
}
const placed = (option, change) => ({ ...option, action: { ...option.action, ...change } });

/** The best place to go, with what can be done from there. A move alone is worth what the place is. */
function gone(scene, options) {
  const { goes } = options[0];
  const { attacks = [], there, left } = goes;
  const uses = usesOf(scene, [...attacks.map((does) => entryOf(`${does.attack}`, does)), ...(there ? [entryOf('there', there)] : [])]);
  const goal = goalOf(scene, uses.length ? uses : usesOf(scene, scene.me.strikes.map((s) => entryOf(s.name, {
    roll: 'attack', attack: s.name, bonus: s.bonus, critical: 20, melee: s.melee, reach: s.reach, range: s.range, damage: { dice: s.damage, flat: 0, types: [] },
  }))));
  // What it can walk to on its own turn is near enough: then a step isn't worth a use.
  const [near, far] = likedRange(scene);
  const range = [near, far + scene.me.speed];
  const worthOf = (space) => placeWorth(scene, space, goal, range);
  const moves = options.filter(({ feet }) => feet > 0);
  const stays = options.find(({ feet }) => !feet);
  // Under the ground nobody reaches it, and it reaches nobody: it would lose all its other uses.
  const places = placesOf(scene, moves).filter(({ move, space }) => !move || !(space.altitude < 0));
  const { here, plans } = plansFor(scene, uses, places, worthOf);
  // Where most would be caught in what goes off around it is seldom the best place to stand.
  if (there) {
    const caught = ({ space }) => scene.standing.filter((x) => distance(scene.grid, space, x.space) <= there.range).length;
    const among = places.slice(1).map((place) => ({ place, n: caught(place) })).filter(({ n }) => n).sort((a, b) => b.n - a.n).slice(0, AMONG);
    if (among.length) plans.push(...plansFor(scene, uses, [places[0], ...among.map(({ place }) => place)], worthOf).plans);
  }
  const share = wait(scene);
  const shown = hiding(scene);
  // What goes off where it was does so wherever it goes, and hurts itself when it stays too near.
  const behind = left ? bestArea(scene, usesOf(scene, [entryOf('left', left)]), scene.me.space).free?.value ?? 0 : 0;
  const minds = left && !left.damage.types.every((type) => scene.me.immunities?.includes(type));
  const burns = ({ place }) => (minds && distance(scene.grid, scene.me.space, place.space) <= left.range ? harm(scene, left.damage.flat) : 0);
  let best = null;
  for (const plan of plans) {
    const option = plan.place.move ?? stays;
    const does = plan.value - plan.stand + behind;
    const value = does + share * (plan.stand - here.stand) - burns(plan) - (does > 0 ? shown : 0);
    if (option && !(best?.value >= value)) best = { value, option };
  }
  return best;
}

/** One more of its brood (P38), as near to the enemies as it can come out. */
function brought(scene, options) {
  const near = ({ to }) => Math.min(...scene.standing.map((x) => distance(scene.grid, x.space, { position: parseSquare(to), size: 1, altitude: 0 })));
  const option = options.reduce((a, b) => (near(b) < near(a) ? b : a));
  return { value: worthOn(scene, option.does, scene.me), option };
}

/** Whoever comes when it calls (P38), if that brings it nearer to the enemies too. */
function called(scene, options) {
  const helps = options.filter(({ orders }) => {
    const x = scene.friends.find(({ id }) => id === orders);
    const apart = (space) => Math.min(...scene.standing.map((y) => distance(scene.grid, space, y.space)));
    return x?.space && apart(x.space) > 5 && apart(scene.me.space) < apart(x.space);
  });
  const option = helps.sort((a, b) => b.nearer - a.nearer)[0];
  return option ? { value: 0.004 * option.nearer, option } : null;
}

/** Drink (P38): its own Hit Points for one of its people's, best from someone who can spare them. */
function drunk(scene, options) {
  const { me, friends, profile } = scene;
  const ways = options.flatMap((option) => {
    const x = friends.find(({ id }) => id === option.target);
    // Not while it would waste part of the drink: its own people are worth more than that.
    if (!x || me.max - me.left < option.drinks) return [];
    const gained = harm(scene, Math.min(option.drinks, x.left));
    const lost = harm(scene, Math.min(option.drinks, x.left)) * profile.teamwork * (x.left <= option.drinks ? 1 : 0.4) * Math.max(1, x.power / me.power);
    return [{ value: gained - lost, option }];
  });
  return ways.sort((a, b) => b.value - a.value)[0] ?? null;
}

/** Mercy (P38): someone of its own side who is dying, or an enemy, who can't rise by itself then. */
function spared(scene, options) {
  const kind = (option) => scene.friends.some(({ id }) => id === option.target);
  const option = options.find(kind) ?? options[0];
  return { value: kind(option) ? 0.5 * bestBlow(scene) : 1.5 * LITTLE, option };
}

/** How many of these creatures have a turn before its own. */
function comingFirst({ view, me }, those) {
  const { order, turn, creatures } = view;
  const at = Math.max(0, order.indexOf(turn));
  const next = [...order.slice(at + 1), ...order.slice(0, at + 1)];
  const up = (id) => those.some((x) => x.id === id) && creatures.some((x) => x.id === id && !x.down && !x.dead);
  return next.slice(0, Math.max(0, next.indexOf(me.id))).filter(up).length;
}

/** A Legendary Action after someone's turn, or the next part of one. */
export function legendaryAnswer(scene, ways) {
  const { me, view, standing } = scene;
  if (!standing.length || !me.space) return null;
  const lines = new Map();
  for (const option of ways) lines.set(option.line, [...(lines.get(option.line) ?? []), option]);
  const all = [...lines.values()].map((options) => {
    const [{ goes, does, orders, drinks, spares }] = options;
    return spares ? spared(scene, options) : drinks ? drunk(scene, options) : goes ? gone(scene, options) : does?.summons ? brought(scene, options) : orders ? called(scene, options) : aimed(scene, options);
  }).filter(Boolean);
  // The next use that attacks or casts would end its Invisibility, so that is for when no such use is to come.
  const later = Math.min(me.legendaryLeft - 1, comingFirst(scene, view.creatures));
  const instead = Math.max(0, ...all.filter(({ hides }) => !hides).map(({ value }) => value));
  for (const one of all) if (one.hides) one.value -= later * instead;
  const found = all.filter((one) => one?.value > LITTLE).sort((a, b) => b.value - a.value);
  if (!found.length) return null;
  const [best, ...rest] = found;
  if (view.choice === 'turn_over' && me.legendaryLeft < 1 + comingFirst(scene, view.creatures)) {
    if (best.value < CHOOSY * bestBlow(scene)) return null;
  }
  return {
    ...best.option,
    thinking: {
      chosen: best.option.label, score: round(best.value), why: 'the best it can do before its own turn',
      next: rest.slice(0, 2).map(({ option, value }) => ({ label: option.label, score: round(value) })),
    },
  };
}

/**
 * Where to put back someone it banished: a spellcaster or an archer within its own reach, and
 * anyone else as far from everyone as can be, so that they walk for most of their next turn.
 */
export function putsBack(scene, options) {
  const { me, friends, foes, grid, profile, view } = scene;
  const usual = options.at(-1);
  if (profile.cunning < 0.25 || !me.space) return usual;
  const whom = view.creatures.find(({ id }) => id === view.asked.target);
  const near = Boolean(whom?.spells);
  const size = whom?.size ?? 1;
  const others = near ? [me] : [...friends, ...foes].filter((x) => x.space && !x.down && x.side !== whom?.side);
  const feet = ({ to }) => Math.min(...others.map((x) => distance(grid, x.space, { position: parseSquare(to), size, altitude: 0 })));
  return [usual, ...options.slice(0, -1)].reduce((a, b) => ((near ? feet(b) < feet(a) : feet(b) > feet(a)) ? b : a));
}

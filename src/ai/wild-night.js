// The tactics of the Wild Night Domain, Allen's own Cleric subclass: when to pull down the mask, whom
// a blow that backfires should land on, whose hit to have rolled again, and who should move first.

import { distance } from '../core/grid.js';
import { worthResisting } from './boss.js';
import { hitOf, weighCharge } from './react.js';
import { failChance, getsThrough, has, hitChance, price, saveOf, shareLost, worth } from './score.js';

/** The mask lasts ten rounds, but a fight seldom goes on for more than a few. */
const ROUNDS = 3;
/** How far its allies can be, and how far around it the snow falls. */
const NEAR = 30;
const SNOW = 60;
/** How far an enemy gets with a move and a blow. */
const WALK = 35;
/** What lying on the ground costs an enemy, as a part of what it will still do, for each friend beside it. */
const PRONE = 0.04;
/** How much worse a blow has to be before it is worth waiting for. */
const WORSE = 2;

/** A save that failed with a higher d20 than this will most likely fail again. */
const HOPELESS = 14;
/** A hit that would come again this often isn't worth the Reaction, unless it drops somebody. */
const LONG_SHOT = 0.25;

const attacksOf = (x) => (x.power >= 7 ? 2 : 1);
const HELPLESS = ['paralyzed', 'stunned', 'unconscious', 'petrified', 'incapacitated'];

/** What this much damage takes off what somebody will still do. */
const costs = (x, damage) => shareLost(damage, Math.max(1, x.left), x.max) * worth(x);

/** Whether somebody who hits much harder still acts before the Cleric's next turn, beside one of its friends. */
function worseToCome({ me, standing, friends, grid, view, profile }, attacker) {
  if (profile.cunning < 0.25) return false;
  const { order, turn } = view;
  const at = Math.max(0, order.indexOf(turn));
  const next = [...order.slice(at + 1), ...order.slice(0, at)];
  const before = next.slice(0, Math.max(0, next.indexOf(me.id)));
  return standing.some((x) => x.id !== attacker.id && before.includes(x.id) && !has(x, ...HELPLESS) && hitOf(x) >= WORSE * hitOf(attacker)
    && friends.some((y) => !y.down && y.space && distance(grid, x.space, y.space) <= 10));
}

/**
 * What the blow of `attacker` does to `x`, an enemy who may be known to shrug its damage off. Only a
 * melee attack puts the attacker itself on the ground, which counts for the friends beside it.
 */
function lands(scene, { by, types = [], melee }, attacker, x) {
  const { friends, grid } = scene;
  if (x.down) return 0;
  const hurt = costs(x, hitOf(attacker) * getsThrough(scene, { damage: { types } }, x));
  if (x !== attacker || !melee || !x.space || has(x, 'prone') || x.immuneTo?.includes('prone')) return hurt;
  const beside = friends.filter((y) => y.id !== by && !y.down && y.space && distance(grid, y.space, x.space) <= 5).length;
  return hurt + PRONE * Math.min(3, beside) * worth(x);
}

/** Where the blow does the most: on another enemy, or on whoever struck it. Nowhere, when it would do nothing. */
function backfires(scene, asked, ways) {
  const attacker = scene.foes.find(({ id }) => id === asked.target);
  if (!attacker) return ways[0];
  const valued = ways.map((option) => {
    const [, who] = /^use:friend:(.+)$/.exec(option.id) ?? [];
    const x = who ? scene.foes.find(({ id }) => id === who) : attacker;
    return { option, value: x ? lands(scene, asked, attacker, x) : 0 };
  });
  const best = valued.reduce((a, b) => (b.value > a.value ? b : a));
  return best.value > 0 ? best.option : null;
}

/** Whether the blow would do anything to anybody it could go to. Else a later miss can still backfire. */
function isWasted(scene, asked, attacker) {
  const { standing, grid } = scene;
  const near = standing.filter((x) => x === attacker || !asked.melee || (x.space && attacker.space && distance(grid, x.space, attacker.space) <= 15));
  return ![attacker, ...near].some((x) => lands(scene, asked, attacker, x) > 0);
}

/**
 * Who moves first. It costs that friend its Reaction, so only somebody who couldn't get to an enemy
 * with its next move, or who is badly hurt with an enemy beside it.
 */
function leader({ friends, standing, grid }, ways) {
  const valued = ways.flatMap((option) => {
    const x = friends.find(({ id }) => option.id === `use:${id}`);
    if (!x?.space || x.down || !standing.length) return [];
    const nearest = Math.min(...standing.map((y) => distance(grid, x.space, y.space)));
    const strikes = (x.strikes ?? []).some(({ melee, damage }) => melee && damage >= 5);
    if (nearest <= 5) return x.left < 0.35 * x.max ? [{ option, value: worth(x) }] : [];
    return strikes && nearest > (x.speed ?? 30) + 5 ? [{ option, value: 0.3 * worth(x) }] : [];
  });
  return valued.sort((a, b) => b.value - a.value)[0]?.option ?? null;
}

/**
 * Whether a save that failed is worth rolling again: when what the spell does matters to whoever
 * failed it, and the new d20 is likely to be higher than the one that wasn't enough.
 */
function savesAgain(scene, { target, rolled, amount, stake }) {
  const x = scene.friends.find(({ id }) => id === target);
  return !!x && !x.down && rolled <= HOPELESS && worthResisting({ ...scene, me: { ...x, resistCost: 0 } }, { amount, stake });
}

/**
 * What to answer to a question about the subclass.
 * @returns {object | null | undefined} the option, null for none, undefined for another question
 */
export function wildNightAnswer(scene, ways) {
  const { asked } = scene.view;
  if (asked?.kind !== 'feature_choice') return undefined;
  const { feature, target, aims = [] } = asked;
  const { foes, friends } = scene;
  if (feature === "The Fox's Mask") {
    // It costs nothing, but only one attack can backfire until its next turn, or two in the snow.
    const attacker = foes.find(({ id }) => id === target);
    if (attacker && isWasted(scene, asked, attacker)) return null;
    return attacker && !(scene.me.night?.spare > 1) && worseToCome(scene, attacker) ? null : ways[0];
  }
  if (feature === "The Fox's Mask: Backfire") return backfires(scene, asked, ways);
  if (feature === 'The Youngest Leads') return leader(scene, ways);
  if (feature === 'First Snow') {
    // The free use when it is there. A slot of level 7 or more is worth more as a spell.
    return ways.find(({ id }) => id === 'use:snow') ?? null;
  }
  if (feature === 'Nearly Had Me' && asked.moment === 'save_rolled') return savesAgain(scene, asked) ? ways[0] : null;
  if (feature === 'Nearly Had Me') {
    const attacker = foes.find(({ id }) => id === aims[0]);
    const aimed = friends.find(({ id }) => id === target);
    if (!attacker || !aimed) return ways[0];
    // Temporary Hit Points take the blow first, such as those of a form that Polymorph gave.
    const damage = hitOf(attacker);
    const drops = damage >= aimed.left;
    if (!drops && (1 - hitChance(attacker.hit, aimed.ac) < LONG_SHOT || damage <= (aimed.temporary ?? 0))) return null;
    const { gain, cost } = weighCharge(scene, attacker, aimed, false);
    return gain > cost ? ways[0] : null;
  }
  return undefined;
}

/** Pulling down the mask: worth what the blows that are likely to miss would do to those who strike them. */
export function wildNightSteps(scene, { options }) {
  const { me, friends, standing, grid } = scene;
  const option = options.find(({ id }) => id.endsWith(':the-foxs-mask'));
  if (!option || !me.night || !me.space) return [];
  const far = me.night.snow ? SNOW : NEAR;
  const kept = friends.filter((y) => !y.down && y.space && (y === me || distance(grid, me.space, y.space) <= far));
  let none = 1;
  let sum = 0;
  let count = 0;
  for (const x of standing) {
    if (has(x, ...HELPLESS)) continue;
    const shoots = (x.strikes ?? []).some(({ melee, damage }) => !melee && damage > 0);
    const near = shoots ? kept : kept.filter((y) => distance(grid, x.space, y.space) <= WALK);
    if (!near.length) continue;
    const misses = near.reduce((all, y) => all + 1 - hitChance(x.hit, y.ac), 0) / near.length;
    const fails = failChance(me.night.dc, saveOf(x, 'dex'));
    const big = near.filter((y) => x.size > y.size).length / near.length;
    const chance = misses * (big * (1 - (1 - fails) ** 2) + (1 - big) * fails);
    none *= (1 - chance) ** attacksOf(x);
    sum += costs(x, hitOf(x));
    count += 1;
  }
  if (!count) return [];
  // In the snow a second attack can backfire as well.
  const falls = (1 - none) * (me.night.snow ? 2 - none : 1);
  const value = ROUNDS * falls * (sum / count) - price(scene, option.does ?? { limited: true, share: 1 / Math.max(1, me.night.left) });
  return value > 0 ? [{ first: true, value, option, why: 'to turn their blows against them' }] : [];
}

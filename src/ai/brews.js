// The tactics of two witch's brews that nothing else gives a value: a Smoke Pot, which harms nobody
// and only changes who can see whom, and a Fleetfoot Tonic, which only makes someone faster.

import { placeArea } from '../core/area.js';
import { distance, key, spaceSquares } from '../core/grid.js';
import { caution, dangerAt, feetLeft, has, price, returns, shareLost, TURNS, wanted, worth } from './score.js';

/** Who grants Advantage by the state they are in, and who attacks with Disadvantage (pages 178 to 191). */
const OPEN = ['blinded', 'paralyzed', 'petrified', 'restrained', 'stunned', 'unconscious'];
const HINDERED = ['blinded', 'frightened', 'poisoned', 'restrained', 'manacled', 'evil-eye', 'prone'];
const IDLE = ['paralyzed', 'stunned', 'unconscious', 'petrified', 'incapacitated', 'gone'];
const STUCK = ['grappled', 'restrained', 'aloft', ...IDLE];
/** What Advantage and Disadvantage make of the usual damage: 84 and 36 hits in 100 instead of 60. */
const UP = 0.4;
const DOWN = -0.4;
/** The turns that smoke is taken to matter for, before people have walked out of it. */
const IN_SMOKE = 2;
/** The part of what an enemy does that is lost with a spell it can't aim, once it was seen to cast one that needs a creature in sight. */
const AIMED = 0.5;
/** The same for a caster of its own side, who picks something else instead: a spell with an area, or an attack. */
const OWN_AIMED = 0.2;
/** How many places for the smoke are worked out exactly. */
const SPOTS = 6;

// --- smoke ----------------------------------------------------------------------------------------

/** How well one creature attacks another now, for the state both are in. */
function leaning(scene, a, b, feet) {
  const allies = a.friend ? scene.friends : scene.standing;
  const beside = () => allies.some((x) => x !== a && !x.down && x.space && !has(x, ...IDLE) && distance(scene.grid, x.space, b.space) <= 5);
  const prone = has(b, 'prone');
  const up = Boolean(has(b, ...OPEN) || b.opened || has(a, 'invisible') || (prone && feet <= 5) || a.sureOf?.includes(b.id)
    || (a.huntsFor && b.cursedBy.includes(a.huntsFor)) || (a.packTactics && beside()));
  const down = Boolean(has(a, ...HINDERED) || b.dodging || has(b, 'invisible') || (prone && feet > 5));
  return up === down ? 0 : up ? UP : DOWN;
}

/** How likely a creature is to go for someone this far away, beside others. */
const pull = (feet) => (feet <= 5 ? 1 : feet <= 35 ? 0.4 : 0.1);

/** Someone who does more with cantrips than with a weapon, so that most of its spells need a target it sees. */
const casts = ({ bolt, strikes = [], attacksPerAction = 1 }) => Boolean(bolt) && bolt.damage > Math.max(0, ...strikes.map((s) => s.damage * attacksPerAction));

/** What it is worth to the one who chooses that a friend isn't hurt. */
const careOf = ({ me, profile: { priorities, teamwork } }, x) => (x === me ? priorities.survive / 3 : (priorities.protect * (0.5 + teamwork)) / 3) * returns(me, x);

/**
 * What it changes for each friend and enemy that neither sees the other. An attack between them has
 * Advantage and Disadvantage at once, so it is an ordinary one, whatever else is true (page 9). Spells
 * that need a creature in sight can't be aimed, and nobody strikes at someone who leaves (page 16).
 * `inside` is what it is only worth when the friend stands in the smoke, because an enemy can walk out of it.
 */
function changesOf(scene) {
  const { me, friends, standing, grid, profile } = scene;
  const own = friends.filter((x) => !x.down && x.space && !x.helper);
  const foes = standing.filter((x) => !has(x, ...IDLE));
  if (!own.length || !foes.length) return [];
  const feet = new Map(own.map((x) => [x, new Map(standing.map((y) => [y, distance(grid, x.space, y.space)]))]));
  const all = new Map([...standing.map((y) => [y, own.reduce((sum, x) => sum + pull(feet.get(x).get(y)), 0)]), ...own.map((x) => [x, standing.reduce((sum, y) => sum + pull(feet.get(x).get(y)), 0)])]);
  const changes = [];
  for (const x of own) {
    const care = careOf(scene, x);
    const leaves = x === me || casts(x) || x.left <= x.max / 3;
    for (const y of standing) {
      const far = feet.get(x).get(y);
      let always = 0;
      let inside = 0;
      if (foes.includes(y)) {
        always += care * leaning(scene, y, x, far) * y.power * IN_SMOKE * (pull(far) / all.get(y));
        if (y.aims) inside += (profile.priorities.control / 3) * AIMED * y.power / own.length;
        // Someone who has no business there gets away without being struck at.
        if (far <= 5 && leaves && !x.disengaged && !has(x, ...STUCK) && !y.reactionUsed) always += 0.5 * care * shareLost(y.power / (y.power >= 7 ? 2 : 1), Math.max(1, x.left), x.max) * worth({ power: Math.max(x.power, 4) });
      }
      if (!has(x, ...IDLE)) {
        const share = pull(far) / all.get(x);
        always -= (profile.priorities.kill / 3) * leaning(scene, x, y, far) * x.power * IN_SMOKE * share;
        // Its own side's spells and curses need to see their target too.
        if (casts(x) || x === me) always -= OWN_AIMED * Math.max(x.power, 4) * share;
      }
      // As much as it wants that enemy, as with a curse or a blow, or smoke would never beat either.
      const keen = wanted(scene, y);
      if (always || inside) changes.push({ x, y, always: keen * always, inside: keen * inside });
    }
  }
  return changes;
}

/** Whether squares of smoke are between two spaces, or all around one of them. */
function hidden(one, two, isSmoke) {
  if (spaceSquares(one).every(isSmoke) || spaceSquares(two).every(isSmoke)) return true;
  const middle = ({ position: { x, y }, size }) => ({ x: x + size / 2, y: y + size / 2 });
  const [a, b] = [middle(one), middle(two)];
  const steps = Math.ceil(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)));
  for (let i = 1; i < steps; i++) {
    if (isSmoke({ x: Math.floor(a.x + ((b.x - a.x) * i) / steps), y: Math.floor(a.y + ((b.y - a.y) * i) / steps) })) return true;
  }
  return false;
}

/** The best place for a Smoke Pot, when there is one that does more good than harm. */
function smokeStep(scene, options) {
  const { me, grid, friends, standing } = scene;
  const option = options.find(({ action }) => action.type === 'use_item' && action.item === 'smoke-pot' && action.area);
  if (!option || me.space.altitude < 0) return [];
  const isMurky = ({ x, y }) => grid.opaque.has(key(x, y)) || grid.magicalDark.has(key(x, y));
  const changes = changesOf(scene).filter(({ x, y }) => !hidden(x.space, y.space, isMurky));
  if (!changes.some(({ always, inside }) => always + inside > 0)) return [];
  const { area, range } = option.does;
  const reach = area.size / 5;
  const valueOf = (isSmoke) => changes.reduce((sum, { x, y, always, inside }) => (hidden(x.space, y.space, isSmoke)
    ? sum + always + (spaceSquares(x.space).every(isSmoke) ? inside : 0) : sum), 0);
  const points = new Map();
  // On everybody, and to every side of them, so that it can also hide some and leave out others.
  for (const { space } of [...friends, ...standing]) {
    if (!space) continue;
    for (const dx of [-3, 0, 3]) {
      for (const dy of [-3, 0, 3]) {
        const at = { x: Math.floor(space.position.x + space.size / 2) + dx, y: Math.floor(space.position.y + space.size / 2) + dy };
        if (at.x < 0 || at.y < 0 || at.x >= grid.width || at.y >= grid.height) continue;
        if (distance(grid, me.space, { position: at, size: 1 }) <= range) points.set(key(at.x, at.y), { x: at.x + 0.5, y: at.y + 0.5 });
      }
    }
  }
  // First as if there were no walls, which is quick.
  const likely = [...points.values()]
    .map((point) => ({ point, hoped: valueOf(({ x, y }) => Math.hypot(x + 0.5 - point.x, y + 0.5 - point.y) <= reach) }))
    .filter(({ hoped }) => hoped > 0).sort((a, b) => b.hoped - a.hoped).slice(0, SPOTS);
  let best = null;
  for (const { point } of likely) {
    const { squares } = placeArea(grid, area, me.space, { point });
    const value = valueOf(({ x, y }) => squares.has(key(x, y)));
    if (value > 0 && !(best?.value >= value)) best = { point, value };
  }
  if (!best) return [];
  return [{ value: best.value - price(scene, option.does), option: { ...option, action: { ...option.action, area: { point: best.point } } }, why: 'to hide its side in smoke' }];
}

// --- speed ----------------------------------------------------------------------------------------

/** The turns that someone needs only to get this far, with a Dash in each of them, before it can strike. */
const turnsLost = (feet, speed) => (feet <= speed ? 0 : Math.min(TURNS - 1, Math.ceil((feet - speed) / (2 * speed))));

/**
 * What more Speed is worth to someone: the turns in which it strikes instead of only running, the harm it
 * keeps away from, and the way out for whoever flees. Nothing when it is where it wants to be.
 */
export function hasteWorth(scene, x, more) {
  const { me, standing, profile, grid } = scene;
  if (!standing.length || x.down || !x.space || !x.speed || has(x, ...STUCK)) return 0;
  const power = Math.max(x.power, 4);
  if (x === me && scene.runs) return 0.4 * worth({ power });
  const best = (melee) => Math.max(0, ...x.strikes.filter((s) => s.melee === melee).map((s) => (8 + s.bonus) * s.damage));
  const [close, afar] = [best(true), best(false)];
  if (close > afar && !casts(x)) {
    // An enemy in the air is out of reach, however fast someone runs.
    const reach = Math.max(0, ...x.strikes.filter(({ melee }) => melee).map((s) => s.reach)) - 5;
    const near = standing.filter((y) => x.flies || !(y.space.altitude >= 10));
    if (!near.length) return 0;
    const feet = Math.min(...near.map((y) => feetLeft(scene, y, x.space.position))) - reach;
    // Of its own turn, only what is left of it counts.
    const spent = x === me && !me.used.action ? me.moved : 0;
    const gained = turnsLost(feet + spent, x.speed) - turnsLost(feet + spent, x.speed + more);
    // The enemy may come to it anyway, and until then it can shoot.
    return (profile.priorities.kill / 3) * 0.6 * gained * x.power * (1 - afar / close);
  }
  // Someone who fights from afar gets out of the reach of whoever comes after it.
  const nearest = Math.min(...standing.filter((y) => !has(y, ...STUCK)).map((y) => distance(grid, x.space, y.space)));
  if (nearest > 5 + FOLLOWS || nearest + x.speed > FOLLOWS + 5 || nearest + x.speed + more <= FOLLOWS + 5) return 0;
  const care = x === me ? caution(scene) : careOf(scene, x);
  return care * 0.4 * shareLost(dangerAt(scene, x, x.space), Math.max(1, x.left), x.max) * worth({ power });
}
/** The feet that most creatures walk in a turn. */
const FOLLOWS = 30;

/** A Fleetfoot Tonic for whoever stands beside it comes before it walks away, when nothing better takes the Bonus Action. */
function tonicStep(uses, bonus) {
  const use = uses.find(({ entry }) => entry.action?.item === 'fleetfoot-tonic');
  const near = use?.targets.filter(({ x }) => x.near <= use.reach).sort((a, b) => b.by[1] - a.by[1])[0];
  if (!near || near.by[1] <= bonus) return [];
  return [{ first: true, value: near.by[1], option: use.entry.ways.get(near.x.id), why: 'to be faster from now on' }];
}

/**
 * What to do with them in a turn. See martialSteps for what is given back.
 * @param {{ options: object[], uses: object[], bonus: number }} how `bonus` is the best that its Bonus Action
 *   would do otherwise
 */
export function brewSteps(scene, { options, uses, bonus }) {
  const { me, standing } = scene;
  if (!standing.length || !me.space) return [];
  return [...(me.used.action ? [] : smokeStep(scene, options)), ...(me.used.bonusAction ? [] : tonicStep(uses, bonus))];
}

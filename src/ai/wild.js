// The tactics of the Druid and the Ranger (SRD 5.2.1 pages 41 to 46 and 58 to 61): when another
// shape is worth taking, or giving to a friend, what to trade for spell slots, and whom Superior
// Hunter's Prey hurts. The numbers of a form come with its option (shapes.js).

import { distance } from '../core/grid.js';
import { dangerAt, price, struck, TURNS, worthOn } from './score.js';

/** The best attack a form could make this turn, and how much that is worth. */
function bestStrikeOf(scene, { attacks, strikes, speed }) {
  let best = 0;
  for (const { melee, bonus, damage } of strikes) {
    const does = { roll: 'attack', bonus, critical: 20, melee, damage: { dice: damage, flat: 0, types: [] } };
    for (const x of scene.standing) {
      const near = distance(scene.grid, scene.me.space, x.space) <= (melee ? speed + 5 : 60);
      if (near) best = Math.max(best, worthOn(scene, does, x, { attacks }));
    }
  }
  return best;
}
const powerOf = ({ attacks, strikes }) => Math.max(0, ...strikes.map((strike) => struck(strike, attacks)));
const nothing = { dice: 0, flat: 0, types: [] };
const cushion = (scene, amount, x) => worthOn(scene, { roll: 'none', damage: nothing, temporary: amount }, x);
/** How far a Druid gets in its own form, of most species. */
const OWN_SPEED = 30;

/**
 * What to do about shapes and spell slots before the rest of a turn.
 * @param {object} turn see martialSteps: `elsewhere` is the worth of the best turn as it is now
 */
export function wildSteps(scene, { options, elsewhere, acted }) {
  const { me, standing, friends, view, profile } = scene;
  const steps = [];
  if (!standing.length) return steps;

  // Wild Shape: when its attacks beat what else there is to do, spells too, for as long as the
  // fight may last. With Beast Spells nothing is given up, so its Temporary Hit Points are enough.
  if (!acted && !me.shape) {
    const cost = price(scene, { limited: true });
    let best = null;
    for (const option of options.filter(({ id, does }) => id.startsWith('shape:') && does?.shape)) {
      const { shape } = option.does;
      const more = bestStrikeOf(scene, shape) - elsewhere;
      const armor = ((shape.ac - me.ac) / 20) * 0.5 * me.power;
      const value = (shape.casts ? Math.max(0, more) : more) * TURNS * 0.6 + cushion(scene, shape.temporary, me) + armor - cost;
      if (value > 0 && !(best?.value >= value)) best = { option, value };
    }
    if (best) {
      steps.push({ first: true, value: best.value, option: best.option, why: 'to fight in another shape' });
      // Without a use left, the lowest spell slot gives one back first (Wild Resurgence, page 43). The
      // step above is refused then, and this one comes next.
      const [again] = options.filter(({ action }) => action.feature === 'druid:wild-resurgence').sort((a, b) => a.action.level - b.action.level);
      const value = again && best.value - price(scene, { level: again.action.level });
      if (value > 0) steps.push({ first: true, value, option: again, why: 'to take another shape' });
    }
  }
  // A Druid of the Moon casts with its action first, and has its Bonus Action left for a form (P53).
  if (acted && !me.shape && me.circle?.moon) {
    const cost = price(scene, { limited: true, share: 1 / Math.max(1, me.circle.uses.left) });
    const ways = options.filter(({ id, does }) => id.startsWith('shape:') && does?.shape).map((option) => {
      const { shape } = option.does;
      return { option, value: 0.3 * TURNS * bestStrikeOf(scene, shape) + cushion(scene, shape.temporary, me) + ((shape.ac - me.ac) / 20) * 0.5 * me.power - cost };
    }).sort((a, b) => b.value - a.value);
    if (ways[0]?.value > 0) steps.push({ value: ways[0].value, option: ways[0].option, why: 'to fight in another shape' });
  }
  if (me.shape?.source === 'wild-shape') {
    // Back to its own form with its Bonus Action, when a spell can then wake a friend with its action.
    const own = options.find(({ id }) => id === 'shape:own');
    if (own?.does?.mends && !acted) {
      const { heal, range, level } = own.does.mends;
      const reach = range + Math.max(0, Math.min(me.speed, OWN_SPEED) - me.moved);
      const wakes = friends.filter((x) => x !== me && x.down && !x.dead && x.space && distance(scene.grid, me.space, x.space) <= reach);
      const most = Math.max(0, ...wakes.map((x) => worthOn(scene, { roll: 'none', damage: nothing, heal }, x)));
      const value = most - price(scene, { level }) - elsewhere;
      if (value > 0) steps.push({ first: true, value, option: own, why: 'to heal a dying friend' });
    }
    // The same form again, for new Temporary Hit Points (page 42), while someone can hurt it.
    const same = options.find(({ id }) => id === `shape:${me.shape.form}`);
    if (same?.does?.shape && dangerAt(scene, me, me.space) > 0) {
      const value = cushion(scene, same.does.shape.temporary, me) - price(scene, { limited: true });
      if (value > 0) steps.push({ value, option: same, why: 'for new Temporary Hit Points' });
    }
  }

  // Polymorph on a friend: a strong Beast with Hit Points of its own, for someone who does less.
  // It does no more damage than the enemies can take, and stops no more than they can deal, so that a
  // Shapechange isn't spent on two Bandits (P35).
  const toKill = standing.reduce((sum, x) => sum + x.left, 0);
  const toStop = standing.reduce((sum, x) => sum + x.power, 0) * TURNS;
  for (const option of options.filter(({ action, does }) => action.type === 'cast' && (does?.shape || does?.parts?.[0]?.does.shape))) {
    const { range, level, concentration, limited, backfires, withers, parts = [{ target: option.target, does: option.does }] } = option.does;
    const whom = parts.map(({ target, does: { shape } }) => ({ x: friends.find(({ id }) => id === target), shape }));
    if (whom.some(({ x }) => !x?.space || x.down || x.shape || x.concentrating || (x !== me && distance(scene.grid, me.space, x.space) > range))) continue;
    const gain = whom.reduce((sum, { x, shape }) => sum + (profile.priorities.kill / 3) * Math.min((powerOf(shape) - x.power) * TURNS * 0.6, toKill)
      + (x.left <= x.max / 2 ? 2 : 1) * cushion(scene, Math.min(shape.temporary, toStop), x), 0);
    steps.push({ value: gain - price(scene, { level, concentration, limited, backfires, withers }), option, why: `to make ${whom.map(({ x }) => x.name).join(', ')} a ${whom[0].shape.name}` });
  }

  // A command for its companion (P53): worth what the beast could do with it on its own turn, right after.
  const beast = me.companion && friends.find(({ id }) => id === me.companion.id);
  if (beast?.space && !beast.down) {
    // Exceptional Training lets it Dash there with a Bonus Action, when it is told with one.
    const reach = beast.speed * (me.companion.trained && options.some(({ action }) => action.feature?.endsWith(':command-beast')) ? 2 : 1) + 5;
    const near = standing.filter((x) => distance(scene.grid, beast.space, x.space) <= reach);
    const blow = (who, x, melee) => Math.max(0, ...who.strikes.filter((y) => !melee || y.melee).map(({ melee: close, bonus, damage, types = [] }) =>
      worthOn(scene, { roll: 'attack', bonus, critical: 20, melee: close, damage: { dice: damage, flat: 0, types } }, x)));
    const value = Math.max(0, ...near.map((x) => blow(beast, x, true))) * Math.max(1, beast.attacksPerAction ?? 1);
    const tell = (name) => options.find(({ action }) => action.feature?.endsWith(`:${name}`));
    const command = tell('command-beast');
    if (command && value > 0) steps.push({ value, option: command, why: 'to send its beast at them' });
    // In place of one attack of its own, when the Bonus Action has gone to something else.
    const strike = tell('beasts-strike');
    const own = Math.max(0, ...standing.map((x) => blow(me, x)));
    if (strike && !command && value > 1.1 * own) steps.push({ first: true, value: value - own, option: strike, why: 'because its beast hits harder' });
  }

  // A use of Wild Shape for a spell slot, once there is no better one left (page 43).
  const left = Math.max(0, ...view.can.filter(({ kind }) => kind === 'spell').map(({ does }) => does.level ?? 0));
  if (!acted && !me.shape) {
    const trades = options.filter(({ action }) => action.feature === 'druid:nature-magician').sort((a, b) => b.action.level - a.action.level);
    if (trades.length && left < Math.min(5, trades[0].action.level)) steps.push({ first: true, value: 1, option: trades[0], why: 'to have one more strong spell' });
    const small = options.find(({ action }) => action.feature === 'druid:wild-resurgence-slot');
    if (small && left === 0) steps.push({ first: true, value: 0.5, option: small, why: 'to have one more spell' });
  }
  return steps;
}

/** Superior Hunter's Prey: whoever it does the most to. Undefined for any other question. */
export function wildAnswer(scene, ways) {
  if (!ways[0].id.startsWith('hunters-prey:')) return undefined;
  const { damage = 3.5 } = scene.me.quarry[0] ?? {};
  const does = { roll: 'none', damage: { dice: damage, flat: 0, types: ['force'] } };
  const worthOf = ({ target }) => {
    const x = scene.foes.find(({ id }) => id === target);
    return x ? worthOn(scene, does, x) : 0;
  };
  return ways.reduce((best, way) => (worthOf(way) > worthOf(best) ? way : best));
}

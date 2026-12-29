// The tactics of what monsters do besides attacks, saves and spells (P31): when to break free, to
// reel someone in, to vanish or to slip into the Ethereal Plane, and what a Rampage or a Swoop is
// for. Leaps, charges and teleports are weighed as places to be in, with everyone else's (decide.js).

import { distance } from '../core/grid.js';
import { burden, dangerAt, harm, price, TURNS, worth, worthOn } from './score.js';

const NOTHING = { roll: 'none', damage: { dice: 0, flat: 0, types: [] } };
const isLimited = ({ action }) => /\/Day/.test(action.ability);

/** The best attack from a space on anyone who stands, or on one target; with only one of its attacks if named. */
function strikeFrom(scene, space, { attack, only } = {}) {
  let best = 0;
  for (const s of scene.me.strikes) {
    if (attack && s.name !== attack && !s.name.startsWith(`${attack} (`)) continue;
    const does = { roll: 'attack', bonus: s.bonus, critical: 20, melee: s.melee, damage: { dice: s.damage, flat: 0, types: [] } };
    for (const x of only ? [only] : scene.standing) {
      if (distance(scene.grid, space, x.space) <= (s.melee ? s.reach : s.range)) best = Math.max(best, worthOn(scene, does, x));
    }
  }
  return best;
}

/** The harm of being struck at on the way. */
const provoked = (scene, { provokes = [] }) => harm(scene, provokes.reduce((sum, id) => sum + (scene.foes.find((x) => x.id === id)?.power ?? 5), 0));
const spaceAt = ({ me }, { x, y, altitude = 0 }) => ({ position: { x, y }, size: me.size, altitude });

/**
 * @param {object} turn see martialSteps: `here` is the worth of its action from where it is, and
 *   `moves` the places it can still walk to
 */
export function monsterSteps(scene, { options, here, acted, moves }) {
  const { me, standing, friends, foes } = scene;
  const steps = [];
  const deed = (name) => options.filter(({ action, does }) => action.type === 'deed' && !does && name(action.ability, action));
  const find = (id) => [...friends, ...foes].find((x) => x.id === id);
  const add = (value, option, why, first = false) => steps.push({ value, option, why, first });
  const threat = harm(scene, dangerAt(scene, me, me.space));

  // Getting out of a web, a stomach's slime or a burning cloak, or helping a friend out of it. An attack
  // on what holds them is only one of its attacks.
  for (const option of options.filter(({ frees }) => frees)) {
    const x = find(option.target);
    if (!x || x.down) continue;
    const { chance } = option.frees;
    const tries = option.action.type === 'sever' ? me.attacksLeft || me.attacksPerAction : 1;
    add(chance * tries * burden(scene, x, option.frees), option, x === me ? 'to get free' : `to free ${x.name}`);
  }
  // Nobody holds on to someone who has fallen while others fight.
  for (const option of options.filter(({ action }) => action.type === 'let_go')) {
    if (standing.length && find(option.target)?.down) add(0.2, option, 'to be free for the others', true);
  }

  // On the Ethereal Plane it goes to its prey first, and comes back beside it.
  for (const option of deed((name) => name === 'Ethereal Jaunt')) {
    if (me.ethereal) {
      if (here > 0.05 || !moves.length) add(0.5, option, 'to strike', here > 0.05);
    } else if (acted && standing.some(({ near }) => near <= 30)) add(0.6 * threat + 0.1, option, 'to be out of reach');
  }
  // Etherealness and Ethereal Stride take an action, and nothing can be done from there.
  for (const option of deed((name) => /^Ethereal(ness| Stride)/.test(name))) {
    if (me.ethereal && standing.length) add(0.5, option, 'to fight again');
  }
  if (!standing.length || me.ethereal) return steps;

  // Shape-Shift (P32): the form that fights best, and no disguise that changes nothing in a fight. Not
  // one that has to run to where it could strike from afar as it is.
  const power = ({ near, far, speed }) => {
    const close = Math.min(...standing.map((x) => x.near)) <= speed + 5;
    return close ? Math.max(near, far) : Math.max(0.5 * near, far);
  };
  const shapes = options.filter(({ becomes }) => becomes).map((option) => ({ option, more: power(option.becomes) - power(option.now) }))
    .sort((a, b) => b.more - a.more || b.option.becomes.speed - a.option.becomes.speed);
  if (shapes[0]?.more > 0.3) {
    // One that takes an action costs a turn of attacks.
    const value = shapes[0].more * TURNS * 0.6 * (scene.profile.priorities.kill / 3) - (shapes[0].option.cost === 'action' ? here : 0);
    if (value > 0) add(value, shapes[0].option, 'to fight in a better form', !acted);
  }

  const nearest = Math.min(...standing.map(({ near }) => near));
  // Hasten: Dash and Disengage together, and one more Slam.
  for (const option of deed((name) => name.startsWith('Hasten'))) {
    const far = nearest > me.speed + 5 && nearest <= 2 * me.speed + 5;
    const reaches = nearest <= 2 * me.speed + 5;
    if (!acted && reaches) add(strikeFrom(scene, standing.find(({ near }) => near === nearest).space) * (far ? 2 : 1) + 0.1, option, 'to strike once more', true);
  }
  // Battle Surge (P38): two more attacks, once a day, when there is someone beside it to use them on.
  for (const option of deed((name) => name.startsWith('Battle Surge'))) {
    const more = 2 * strikeFrom(scene, me.space);
    if (!acted && more > 0) add(more - 0.5 * price(scene, { limited: true }), option, 'to strike twice more', true);
  }
  // Sacred Weapon (P38): it costs nothing but one of its uses, with someone in reach to strike.
  for (const option of options.filter(({ action, cost, does }) => action.type === 'deed' && cost === 'free' && does?.weaponBonus)) {
    const { weaponBonus: bonus, attack } = option.does;
    const near = nearest <= (me.strikes.find(({ name }) => name === attack)?.reach ?? 5);
    const { damage = 0 } = me.strikes.find(({ name }) => name === attack) ?? {};
    const more = (scene.profile.priorities.kill / 3) * 0.05 * bonus * damage * me.attacksPerAction * TURNS;
    if (!acted && near) add(more - 0.3 * price(scene, { limited: true }), option, 'to hit more often', true);
  }
  // Stoop (P38), but not a Blood Hawk's, which costs a Focus Point (blood-hawk.js): Dash, or Disengage when it is near enough, for a strike more after a straight run.
  for (const option of options.filter(({ stoops, kind }) => stoops && kind !== 'feature')) {
    const { attack, feet } = option.stoops;
    const dashes = option.action.type === 'dash';
    const far = me.speed * (dashes ? 2 : 1) + 5;
    const prey = standing.filter((x) => x.near >= feet + 5 && x.near <= far);
    const more = Math.max(0, ...prey.map((x) => strikeFrom(scene, x.space, { attack, only: x })));
    if (more > 0) add(more - (dashes ? 0.01 : 0), option, 'to strike once more after a run', !acted);
  }
  // And that strike before anything else, because the next step can end the run.
  for (const option of options.filter(({ stooped }) => stooped)) {
    const x = find(option.target);
    if (x && !x.down) add(strikeFrom(scene, me.space, { attack: option.action.attack, only: x }), option, 'for the run', true);
  }
  // Weak Spot (P38): its spells and Legendary Actions are gone for a turn, which is worth part of what it does.
  for (const option of options.filter(({ silences }) => silences)) {
    const x = find(option.target);
    if (x && !x.down) add(option.chance * 0.4 * harm(scene, x.power), option, `to silence ${x.name}`);
  }
  // Manacles (P38): whoever is held or helpless beside it.
  for (const option of options.filter(({ action, chance }) => action.type === 'deed' && chance !== undefined)) {
    const x = find(option.target);
    if (x && !x.down) add(option.chance * worthOn(scene, option.does, x), option, `to bind ${x.name}`);
  }
  // A wickmite's tricks (P38): the magic of whoever fights best with it, and out of reach in there while
  // others of its side fight on. Nobody can fight what never comes out, so the last one does.
  const others = friends.some((x) => x !== me && !x.down && !x.nestled);
  for (const option of options.filter(({ trick }) => trick)) {
    const x = find(option.target);
    if (!x || x.down) continue;
    const { does, weapon, charges, dc } = option.trick;
    const fight = harm(scene, x.power);
    if (does === 'gnaw') add((weapon || charges ? 0.2 : 0.1) * fight + 0.01, option, `to stop the magic of ${x.name}'s item`);
    else if (does === 'prank') add(0.3 * fight * Math.min(0.95, Math.max(0.05, (dc - 1 - (x.save ?? 1)) / 20)), option, `to spoil ${x.name}'s next attack`);
    else if (others) add(0.5 * threat + 0.1, option, `to be safe in ${x.name}'s item`, !acted);
  }
  if (me.nestled && !others) for (const option of options.filter(({ action }) => action.type === 'let_go')) add(0.5, option, 'to fight on', true);
  // Command the Pack (P38): what one of the pack can do now with its Reaction, which it might have needed later.
  for (const option of options.filter(({ orders }) => orders)) {
    const x = option.does && find(option.target);
    if (x && !x.down) add(0.85 * worthOn(scene, option.does, x), option, `to send its pack at ${x.name}`);
    else if (!option.does) add(0.004 * option.nearer - provoked(scene, option), option, 'to bring its pack nearer');
  }
  // Drop from Above (P38): it costs nothing, and it still has its attacks.
  for (const option of options.filter(({ action, does, cost }) => action.type === 'deed' && does?.roll === 'save' && cost === 'free')) {
    const x = find(option.target);
    if (x && !x.down) add(worthOn(scene, option.does, x), option, `to land on ${x.name}`, true);
  }
  // Reel: whoever it holds from afar comes within reach of its bite.
  for (const option of deed((name) => name.startsWith('Reel'))) {
    const held = option.target ? [find(option.target)] : standing.filter((x) => x.conditions.includes('grappled') && x.near > 5);
    const gain = Math.max(0, ...held.filter((x) => x && !x.down && x.near > 5).map((x) => strikeFrom(scene, x.space, { only: x }) - (x.near <= 10 ? strikeFrom(scene, me.space, { only: x }) : 0)));
    if (gain > 0) add(gain, option, 'to pull it within reach', !acted || me.attacksLeft > 0);
  }
  // Unseen until it attacks, or in a darkness that only it sees through.
  if (!me.concentrating && !me.conditions.includes('invisible')) {
    const unseen = worthOn(scene, { ...NOTHING, unseen: true }, me);
    for (const option of deed((name) => name.startsWith('Vanish'))) add(!acted && here > 0.05 ? 0.35 * unseen : unseen, option, 'to be hard to strike');
    for (const option of deed((name) => name.startsWith('Darkness Aura'))) {
      if (nearest <= 30) add(1.2 * unseen + 0.4 * worth(me) * (nearest <= 10 ? 1 : 0.3) - price(scene, { limited: true }), option, 'to fight in the dark');
    }
  }
  // Shadow Stealth, as with any other Hide for a Bonus Action.
  for (const option of deed((name) => name === 'Shadow Stealth')) {
    if (acted && nearest > 5) add(0.1 * worth(me) + 0.3 * threat, option, 'to be hard to find');
  }

  // Rampage: half its Speed and one more attack, from where it is or from where it can get to.
  for (const option of deed((name) => name.startsWith('Rampage'))) {
    const { attacks } = option;
    const cost = isLimited(option) ? 0.5 * price(scene, { limited: true }) : 0;
    if (!option.choose) {
      add(strikeFrom(scene, me.space, { attack: attacks }) - cost + 0.01, option, 'to attack once more');
      continue;
    }
    const ways = option.choose.to.ways.map((way) => ({ way, value: strikeFrom(scene, spaceAt(scene, way.at), { attack: attacks }) - provoked(scene, way) - way.feet * 0.002 }));
    const top = ways.reduce((a, b) => (!a || b.value > a.value ? b : a), null);
    if (top?.value > 0) add(top.value - cost, { ...option, action: { ...option.action, to: top.way.at } }, 'to attack someone else');
  }
  // Swoop: as high as it gets with whoever it holds, and then it lets go (page 181 for the fall).
  for (const option of deed((name) => name.startsWith('Swoop'))) {
    const held = standing.filter((x) => x.conditions.includes('grappled') && x.near <= 5);
    const high = option.choose?.to.ways.reduce((a, b) => (!a || (b.at.altitude ?? 0) > (a.at.altitude ?? 0) ? b : a), null);
    if (!held.length || !high?.at.altitude) continue;
    const fall = { ...NOTHING, damage: { dice: 3.5 * Math.floor(high.at.altitude / 10), flat: 0, types: ['bludgeoning'] } };
    if (acted) add(Math.max(...held.map((x) => worthOn(scene, fall, x))), { ...option, action: { ...option.action, to: high.at } }, 'to drop it from high up');
  }
  return steps;
}

// What a creature could do with its turn: places to stand, with the best use of its action and
// Bonus Action from each of them. Everything is scored from the odds. Only the few best places
// are looked at closely, for cover and sight, because that takes longer.

import { placeArea } from '../core/area.js';
import { distance, inWater, key, parseSquare, spaceSquares } from '../core/grid.js';
import { coverFrom, lineClear, look } from '../core/sight.js';
import { sparing, transmuted, twins } from './arcane.js';
import { auraWorth } from './holy.js';
import { groundWorth } from './lampbearer.js';
import { formsOf } from './martial.js';
import { decoysOf, nearestOf } from './mirage.js';
import { bestBlow, bestWeapon, brokenWorth, burns, burstHarm, burstsBeside, caution, curseCost, dangerAt, endsLater, feetLeft, feetTo, getsThrough, groundHarm, harm, heldWorth, looksImmune, modeOf, price, ruleWorth, seenAhead, suffers, typeFor, wanted, wasted, worth, worthOn } from './score.js';

/** How many places are looked at closely. */
const CLOSER = 8;
/** The part of what a place promised that cover may take away before more places are looked at. */
const SPOILT = 0.5;
const COVER = { none: 0, half: 2, 'three-quarters': 5 };

/** What a use costs, and which of the two actions of a turn it takes. */
export const slotOf = ({ cost }) => (cost === 'bonus_action' ? 'bonus' : cost === 'free' ? 'free' : 'main');

/** How many attacks it has left, or gets with its action, with this weapon: a pact weapon can have more. */
const attacksWith = (me, { pact }) => (me.attacksLeft
  ? Math.max(1, me.attacksLeft - (pact ? 0 : me.pactOnly ?? 0))
  : Math.max(me.attacksPerAction, pact ? me.pactAttacks ?? 0 : 0));

/** Whether something only does good, so that it is for one's own side. */
const isHelp = (does) => !does.mark && Boolean(does.heal || does.temporary || does.removes || does.weaponBonus || does.hides || does.arms || does.veils || does.wards || does.revives || does.cures || does.boost || does.summons || does.restores || does.flies || does.hastens || does.reveals || does.strike || does.shell || does.boosts
  || (does.roll === 'none' && does.modifiers?.length && !(does.damage.dice + does.damage.flat)));

/**
 * What other files add to the list, as uses like any other: a potion to drink or hand over, moving
 * Hunter's Mark, a Spiritual Weapon's next attack, Preserve Life. The list names everyone, also
 * those it would have to walk to first. Each option says itself what it does.
 */
export function extrasOf({ view, me }, options) {
  const extras = new Map();
  for (const option of options) {
    const { id: name, kind, does, cost, action, label } = option;
    // Something for several at once is one use of its own, whoever it is named after.
    const target = does?.parts ? me.id : option.target ?? me.id;
    // An Earworm goes off where its carrier is, whoever stands there (cant.js).
    if (!does || does.stabilizes || kind === 'earworm' || view.can.some(({ id }) => name.startsWith(id))) continue;
    // What is for several at once has its targets in its parts, and is a use of its own.
    const single = option.target && !does.parts;
    const id = single ? name.slice(0, -target.length - 1) : name;
    // Resilient Sphere does one thing for a friend and another to an enemy.
    const use = `${id} ${does.roll}`;
    if (!extras.has(use)) extras.set(use, { id, kind, cost, label, aim: 'creature', does, action, ways: new Map() });
    extras.get(use).ways.set(single ? target : me.id, option);
  }
  return [...extras.values()];
}

/** Something for several at once, such as Preserve Life, says what it does to each of them. */
function shared(scene, entry) {
  const all = [...scene.friends, ...scene.foes];
  const parts = entry.does.parts.map(({ target, does }) => ({ does, x: all.find(({ id }) => id === target) })).filter(({ x }) => x);
  if (!parts.length) return [];
  const extra = Math.max(...parts.map((part) => ruleWorth(scene, { ...entry, does: part.does }, part.x))) - price(scene, entry.does);
  // A scroll that is hard to read may do nothing at all.
  const value = (entry.does.works ?? 1) * parts.reduce((sum, part) => sum + worthOn(scene, part.does, part.x), 0) + extra;
  return value > 0 ? [{ x: scene.me, by: [value, value, value], does: entry.does, attacks: 1, extra, parts }] : [];
}

/** What has to be chosen along with the target: a Command's word, a weapon, a condition to end. */
function chosenFor(scene, { does }, x) {
  const { me, friends, grid } = scene;
  if (does.commands) {
    // Prone is worth the most when someone stands ready to strike it. Fleeing takes it away from her.
    const ready = friends.some((y) => y !== me && !y.down && y.space && distance(grid, y.space, x.space) <= 30 && y.strikes.some(({ melee, damage }) => melee && damage >= 5));
    const word = ready ? 'grovel' : x.near <= 10 ? 'flee' : 'halt';
    return does.commands.includes(word) ? { word } : { word: does.commands[0] };
  }
  if (does.weaponBonus) return { weapon: bestWeapon(x)?.name };
  // The damage type, ability or curse that goes with it (holy.js in src/rules).
  if (does.picks) return does.picks;
  // Pins and Needles: the first pin goes into the hand, or into the head of whoever is concentrating.
  if (does.pins) return { choice: x.concentrating ? 'head' : 'hand' };
  if (does.removes) return { condition: does.removes.find((id) => suffers(x, id)) };
  // Dragon's Breath is given to a friend, for the enemy who is nearest.
  if (does.choices) return { damage_type: typeFor(does, x.friend ? scene.standing.reduce((a, b) => (a && a.near <= b.near ? a : b), null) ?? {} : x) };
  return null;
}

/** The one condition of several that does the most to someone (Eyebite, Blindness/Deafness), with what comes with it. */
function bestCondition(scene, does, x) {
  const ways = does.conditions.map((one) => ({ ...does, conditions: [one], modifiers: does.modifiers?.filter(({ with_condition: only }) => !only || only === one.condition) }));
  const values = new Map(ways.map((way) => [way, worthOn(scene, way, x)]));
  return ways.reduce((best, way) => (values.get(way) > values.get(best) ? way : best));
}

/** The Help action, for a familiar: against an enemy within 5 feet of it (page 183). */
const HELP = { id: 'action:help', kind: 'action', cost: 'action', label: 'Help', aim: 'creature', does: { roll: 'none', aids: true, range: 5, damage: { dice: 0, flat: 0, types: [] } } };

/**
 * The uses worth thinking about, each with what it would be worth on each target. The same weapon
 * in worse hands is left out: a Flail never beats a Greatsword at the same reach.
 */
export function usesOf(scene, extras = []) {
  const { me, foes, friends, view } = scene;
  const uses = [];
  const help = me.helper && !me.used.action ? [{ ...HELP, action: { type: 'help', id: me.id } }] : [];
  // One's own slots come back, and a scroll or a wand that crumbles does not: the same spell is cast
  // from a slot first, unless the item makes it much stronger.
  const ownFirst = ({ kind, action, does: { charge } }) => kind === 'item' && (charge?.gone || charge?.last)
    && view.can.some((own) => own.kind === 'spell' && own.action.spell === action.spell && own.does.level <= charge.level + 1 && charge.level <= own.does.level + 1);
  // Healing Word in a level 8 slot heals little more than in a level 5 one, and gives up a far better spell (P28).
  const tooDear = ({ kind, action, does: { heal, above, level } }) => kind === 'spell' && heal && level > 5 && above >= 3
    && view.can.some((own) => own.kind === 'spell' && own.action.spell === action.spell && own.does.level < level);
  for (const entry of [...view.can, ...extras, ...help]) {
    const { does, kind } = entry;
    if (ownFirst(entry) || tooDear(entry)) continue;
    // A Wizard never throws daggers, whatever they would do (Allen, P28).
    if (me.wizard && kind === 'attack' && entry.action.thrown) continue;
    // Another shape is weighed against all of a turn (wild.js).
    // So is leaving, and stopping time (highest.js).
    if (does.extraAction || does.grants || does.shape || does.parts?.[0]?.does.shape || does.leaves || does.stops || does.useless || does.recalls) continue;
    // From the Ethereal Plane, nothing but what it comes back for.
    if (me.ethereal && kind !== 'attack') continue;
    if (does.parts) {
      const targets = shared(scene, entry);
      if (targets.length) uses.push({ entry, slot: slotOf(entry), targets, reach: 0 });
      continue;
    }
    const helps = isHelp(does);
    const attacks = kind === 'attack' && entry.cost === 'attack' ? attacksWith(me, does) : 1;
    const targets = [];
    const consider = does.revives ? scene.fallen.filter((x) => entry.ways?.has(x.id))
      : does.dispels ? [...friends, ...foes].filter((x) => x.space && entry.ways?.has(x.id))
      : helps
      ? friends.filter((x) => x.space && (!entry.ways || entry.ways.has(x.id)) && (entry.aim !== 'self' || x === me))
      : foes.filter((x) => (!entry.ways || entry.ways.has(x.id)) && (does.down ? x.down && scene.profile.ruthless : !x.down || burns(scene, does, x) || (kind === 'attack' && scene.profile.ruthless)));
    // Whoever can't tell the image of a Mirage Walker from the ranger strikes at either.
    const fooled = kind === 'attack' && entry.cost === 'attack' && entry.action.type === 'attack' && !entry.ways ? decoysOf(scene) : [];
    // With nothing else to tell them apart it goes for the nearer one, which comes first.
    for (const x of [...consider, ...fooled].sort((a, b) => (fooled.length ? a.near - b.near : 0))) {
      // Some features only work on those it has hit, or done something else to, already.
      if (does.only && !does.only.includes(x.id)) continue;
      // Nor does it walk up to anyone to use a weapon: that is for whoever stands beside it already.
      if (me.wizard && kind === 'attack' && x.near > 5) continue;
      // Entangle and the like take hold of nobody in the air (P28).
      if (does.grounded && x.space.altitude > 0) continue;
      // There is only one of a planted Healing Word, so it isn't for a scratch.
      if (entry.action?.item === 'planted-verse' && does.heal && !x.down && x.left > x.max / 2) continue;
      // An attack can be made in more than one way: the best with Disadvantage, without either, and with Advantage.
      const forms = kind === 'attack' ? [-1, 0, 1].map((mode) => formsOf(scene, does, x, mode, attacks)) : null;
      // Which spells Dispel Magic could end is different for each creature.
      const other = x.friend ? null : transmuted(scene, does, x);
      const picked = does.choosesOne && !x.friend ? bestCondition(scene, does, x) : null;
      const own = picked ? picked : does.dispels ? entry.ways.get(x.id).does : other?.does ?? does;
      const fits = forms?.[1].does ?? own;
      const how = (mode) => worthOn(scene, forms?.[mode + 1].does ?? own, x, { mode, attacks });
      const rule = ruleWorth(scene, entry, x);
      const usual = how(0);
      if (usual <= 0 && (does.dispels || !(rule > 0 && (does.heal ? x.left < x.max : usual === 0 && !x.down)))) continue;
      const by = fits.roll === 'attack' ? [how(-1), usual, how(1)] : [usual, usual, usual];
      const chosen = picked ? { ...does.picks, condition: picked.conditions[0].condition } : other ? { ...chosenFor(scene, entry, x), ...other.change } : chosenFor(scene, entry, x);
      const cost = price(scene, does) + (other?.cost ?? 0) + curseCost(scene, does, x);
      targets.push({
        x, by: by.map((value) => value - cost + rule), change: chosen ?? forms?.[1].change, does: fits, attacks, ...(forms ? { forms } : {}), extra: rule - cost, ahead: seenAhead(scene, does, x) - wasted(scene, does, x) + endsLater(scene, does, x),
        // For looking ahead (ahead.js), which rolls instead of taking the average.
        ...(x.friend ? {} : { dulls: getsThrough(scene, fits, x), immune: looksImmune(scene, fits, x) }),
      });
    }
    if (targets.length) uses.push({ entry, slot: slotOf(entry), targets, scene, reach: does.melee && does.reach ? does.reach : does.long || does.range || does.reach || 0 });
  }
  withSequel(uses);
  withNick(scene, uses);
  uses.push(...withAttacks(scene, uses));
  return uses.filter((one) => one.entry.kind !== 'attack' || !uses.some((two) => two !== one && beats(two, one)));
}

/**
 * An ability that is part of a Multiattack goes with the attacks that are left (P31): it is planned
 * beside them, for what it does less what the attacks it takes the place of would do.
 */
function withAttacks({ me }, uses) {
  const strikes = uses.filter(({ entry, slot }) => entry.kind === 'attack' && slot === 'main');
  const left = me.attacksLeft || me.attacksPerAction;
  const more = [];
  for (const use of uses) {
    const { action, cost, does } = use.entry;
    if (!action?.multiattack) continue;
    const { replaces = 0 } = action;
    const lost = !replaces || (cost === 'free' && !me.attacksLeft) ? 0
      : (Math.max(0, ...strikes.flatMap(({ targets }) => targets.map(({ by }) => by[1]))) / left) * replaces;
    const targets = use.targets.map((target) => ({ ...target, by: target.by.map((value) => value - lost), extra: target.extra - lost }));
    if (cost === 'free') use.targets = targets;
    // Before the first attack it can also be all of the action.
    else if (strikes.length && left > replaces) more.push({ ...use, slot: 'free', targets, entry: { ...use.entry, does: { ...does, attacking: true } } });
  }
  return more;
}

/** Hellfire Spellcasting: a second spell comes with the same action, and its Fireball always can (P32). */
function withSequel(uses) {
  for (const use of uses) {
    const { twice, action, cost } = use.entry;
    const second = twice && cost === 'action' && uses.find(({ entry }) => entry.action?.via === action.via && entry.action.spell === twice);
    if (!second) continue;
    const more = Math.max(0, ...second.targets.map(({ by, does }) => by[1] * (does.half ? 0.9 : 0.6)));
    use.sequel = more;
  }
  for (const use of uses.filter(({ sequel }) => sequel)) {
    use.targets = use.targets.map((target) => ({ ...target, by: target.by.map((value) => value + use.sequel), extra: target.extra + use.sequel }));
  }
}

/**
 * Nick: an attack with one Light weapon brings another with the one that has Nick, for nothing (page
 * 90). So the first of two blades that do the same is the one without it.
 */
function withNick(scene, uses) {
  for (const { first, does } of scene.me.nicks ?? []) {
    for (const use of uses) {
      const { kind, cost, action } = use.entry;
      if (kind !== 'attack' || cost !== 'attack' || action.type !== 'attack' || action.attack !== first || action.thrown || use.nicked) continue;
      use.nicked = true;
      use.targets = use.targets.map((target) => {
        const more = Math.max(0, worthOn(scene, does, target.x));
        return { ...target, by: target.by.map((value) => value + more), extra: target.extra + more };
      });
    }
  }
}

const beats = (one, two) =>
  one.entry.kind === 'attack' && one.slot === two.slot && one.reach >= two.reach
  && (one.entry.does.melee || !two.entry.does.melee) && (one.entry.does.melee || one.entry.does.range >= two.entry.does.range)
  && one.targets.length === two.targets.length
  && one.targets.every(({ by }, i) => by.every((value, m) => value >= two.targets[i].by[m]))
  && (one.targets.some(({ by }, i) => by[1] > two.targets[i].by[1]) || one.entry.id < two.entry.id);

/** Everywhere it can be: where it is now, and where it could move to. */
export function placesOf(scene, moves) {
  const { me } = scene;
  const here = { space: me.space, move: null, feet: 0, cost: 0 };
  return [here, ...moves.map((move) => {
    const at = parseSquare(move.to);
    return { space: { position: at, size: me.size, altitude: move.altitude ?? 0 }, move, feet: move.feet };
  })];
}

/** How much anyone who can think minds being struck at for nothing, however little it fears for itself. */
const FREE_HIT = 0.5;

/**
 * What an area does to it. One that its own side has made, such as Spirit Guardians that came before a
 * mephit did, is no place to be in for anyone who can think, however fearless.
 */
function zoneHarm(scene, zone, usual) {
  if (!zone?.hurts) return harm(scene, usual);
  const { me, profile } = scene;
  const damage = zone.hurts.reduce((sum, { type, amount }) => sum + (me.immunities?.includes(type) ? 0 : me.resistances?.includes(type) ? amount / 2 : amount), 0);
  return harm(scene, damage, profile.cunning >= 0.1 ? Math.max(caution(scene), FREE_HIT) : undefined);
}
const holds = (zone, { x, y }) => zone.squares.includes(key(x, y));

/** The harm of getting somewhere: Opportunity Attacks, and areas on the way. */
export function wayHarm(scene, move, disengaged = false) {
  if (!move) return 0;
  const burnt = (move.crosses ?? []).filter((id) => id.startsWith('burns:'));
  // An area of its own side where it ends up is counted there.
  const own = scene.view.zones.filter(({ id, hurts }) => hurts && move.crosses?.includes(id));
  // A Threshold hurts nobody. About every other time it ends the move there, short of whoever it was after.
  const lines = scene.view.zones.filter(({ id, bars }) => bars && move.crosses?.includes(id));
  const damage = 5 * ((move.crosses?.length ?? 0) - burnt.length - own.length - lines.length);
  const end = move.to && own.length ? parseSquare(move.to) : null;
  const through = own.filter((zone) => !end || !holds(zone, end)).reduce((sum, zone) => sum + zoneHarm(scene, zone), 0);
  let blows = 0;
  if (!disengaged) for (const id of move.provokes ?? []) blows += scene.foes.find((x) => x.id === id)?.power ?? 5;
  // A friend it would burn on the way counts like one caught in an area of effect.
  const friends = burnt.reduce((sum, id) => {
    const x = scene.friends.find((y) => `burns:${y.id}` === id);
    if (!x) return sum;
    const does = { roll: 'none', damage: { dice: scene.me.minds?.burns ?? 5, flat: 0, types: ['fire'] } };
    return sum + (1.5 + 2 * scene.profile.teamwork) * worthOn(scene, does, { ...x, friend: false, damage: x.max - x.left, save: 1 });
  }, 0);
  // One blow on the way can end its Concentration too.
  const struck = !disengaged && move.provokes?.length && scene.me.concentrating;
  // Fearless isn't foolish: only the mindless give away a free hit for nothing (P34).
  // An enemy it is after counts for more, so its own wounds do in the same way, as in regret().
  const care = blows && scene.profile.cunning >= 0.1
    ? Math.max(caution(scene), FREE_HIT * (scene.profile.priorities.kill / 3) * Math.max(1, ...scene.standing.map((x) => wanted(scene, x)))) : undefined;
  return (damage + blows ? harm(scene, damage + blows, care) : 0) + (struck ? 0.25 * heldWorth(scene) : 0) + friends + through + 0.4 * lines.length * (scene.me.power ?? 5);
}

/** The range it likes to fight at: its profile's, or the one its best attack has. */
export function likedRange(scene) {
  const { profile, me } = scene;
  if (profile.preferredRange) return profile.preferredRange;
  const best = (melee) => Math.max(0, ...me.strikes.filter((s) => s.melee === melee).map((s) => (8 + s.bonus) * s.damage));
  // Whoever is careful, and does more with a cantrip than with a weapon in hand, has no business beside an enemy (P28).
  if (profile.aggression < 0.5 && me.bolt && me.bolt.damage > Math.max(0, ...me.strikes.map((s) => s.damage * me.attacksPerAction))) return [20, Math.max(30, me.bolt.range)];
  if (best(true) >= best(false)) return [0, 5];
  // Someone bold who is about as good with a mace as with a crossbow shoots until the enemy comes, and
  // then stays and fights. To step back for a slightly better shot would only give away a free hit (P34).
  const near = profile.aggression >= 0.5 && best(true) >= 0.7 * best(false) ? 0 : 20;
  return [near, Math.max(30, ...me.strikes.filter((s) => !s.melee).map((s) => s.range))];
}

/** What standing somewhere is worth, before anything is done there. Zero is a safe, good place. */
export function placeWorth(scene, space, goal, range = likedRange(scene), aid = null) {
  const { profile, me, standing, friends, grid, view } = scene;
  const { aggression, teamwork, cunning, priorities } = profile;
  // Someone who goes or stays under the ground too far away to strike on its next turn only hides:
  // that is no better than walking there (P38, the Spinwheel).
  const idles = space.altitude < 0 && goal && feetLeft(scene, goal, space.position) > me.speed;
  let sum = -harm(scene, dangerAt(scene, me, idles ? { ...space, altitude: 0 } : space)) * (cover(scene, space) ? 0.85 : 1) - groundHarm(scene, space) - burstHarm(scene, space) - burstsBeside(scene, space);
  // Under the Snow (P38): wherever it moves to it can hardly be seen or hit, until it attacks.
  if (me.minds?.snow && (me.minds.snow.under || space.position.x !== me.space.position.x || space.position.y !== me.space.position.y)) sum *= UNDER_SNOW;
  // Fire Form: coming into an enemy's space burns it.
  if (me.minds?.burns) {
    const on = (at, x) => distance(grid, at, x.space) === 0;
    const burnt = standing.filter((x) => on(space, x) && !on(me.space, x));
    for (const x of burnt) sum += worthOn(scene, { roll: 'none', damage: { dice: me.minds.burns, flat: 0, types: ['fire'] } }, x);
  }
  if (!standing.length) return sum;
  // Up a wall with someone below: it can drop on them for nothing (Drop from Above, P38).
  if (me.minds?.drops && space.altitude >= me.minds.drops.from) {
    sum += Math.max(0, ...standing.filter((x) => distance(grid, { ...space, altitude: x.space.altitude ?? 0 }, x.space) <= 5).map((x) => worthOn(scene, me.minds.drops.does, x)));
  }
  // Under the ground, a dragon can't use its Legendary Actions on anyone.
  if (space.altitude < 0 && me.legendaryLeft) sum -= me.legendaryLeft * LOST_USE * bestBlow(scene);
  const unit = worth({ power: Math.max(me.power, 4) }) / TURNS_TO_MATTER;
  const nearest = Math.min(...standing.map((x) => distance(grid, space, x.space)));
  // When neither side can get at the other, somebody has to come to the ground first (P28).
  if (scene.mustMeet && (space.altitude < 0 || space.altitude >= 10) && nearest > 5) sum -= unit;
  // Too close is judged by the nearest enemy, and too far by the one it wants to get at.
  if (nearest < range[0]) sum -= ((range[0] - nearest) / 5) * unit * Math.min(1, caution(scene) + 0.2);
  if (goal) {
    const left = feetLeft(scene, goal, space.position) + 5;
    if (left > range[1]) sum -= ((left - range[1]) / 5) * unit * (0.4 + aggression);
  }
  if (aid) {
    const left = feetLeft(scene, aid.x, space.position) + 5;
    if (left > aid.reach) sum -= ((left - aid.reach) / 5) * unit * (priorities.heal / 3) * (0.5 + teamwork) * 2.5;
  }
  for (const zone of view.zones) {
    if (zone.harms && !zone.spares.includes(me.id) && holds(zone, space.position)) sum -= zoneHarm(scene, zone, 7);
  }
  sum += auraWorth(scene, space) + groundWorth(scene, space);
  // Someone sturdy stands between the enemy and those behind them.
  const wards = friends.filter((x) => x !== me && !x.down && x.space && x.left < me.left);
  if (wards.length && range[1] <= 10) {
    const guards = wards.some((x) => distance(grid, space, x.space) <= 15 && nearest < Math.min(...standing.map((y) => distance(grid, x.space, y.space))));
    if (guards) sum += unit * teamwork * (priorities.protect / 3);
  }
  if (me.packTactics || profile.rules.some(({ do: deed }) => deed === 'stay-by-front')) {
    const front = friends.filter((x) => x !== me && !x.down && x.space).sort((a, b) => a.near - b.near)[0];
    if (!me.packTactics && front && distance(grid, space, front.space) <= 5) sum += 3 * unit;
  }
  if (cunning >= 0.6 && friends.some((x) => x !== me && !x.down && x.space && distance(grid, space, x.space) <= 5) && standing.some((x) => x.spells)) sum -= 0.5 * unit;
  return sum;
}
const TURNS_TO_MATTER = 25;
/** The part of the danger that is left with Three-Quarters Cover and Disadvantage against it. */
const UNDER_SNOW = 0.45;
/** The part of its best attack that a Legendary Action is worth, on the average. */
const LOST_USE = 0.6;

const cover = ({ grid, profile }, { position: { x, y } }) => profile.cunning >= 0.3 && grid.cover.has(key(x, y));

/** Whether the ground is between two spaces, because someone has burrowed. */
const isBelow = (one, two, feet) => (one.altitude < 0 || two.altitude < 0) && !(one.altitude < 0 && two.altitude < 0 && feet <= 5);

/** Whether a weapon is hard to use from a space because it is underwater (page 16). */
const isImpeded = ({ grid, me }, { weapon, melee }, space) => Boolean(weapon && me.dives && !space.altitude && !(melee && (me.dives.swims || weapon === 'piercing')))
  && inWater(grid, space.position, space.size);

/** Whether a use can reach a target from a space, and with Advantage or not. */
function aimFrom(scene, use, target, space, threatened) {
  const feet = distance(scene.grid, space, target.x.space);
  if (target.x !== scene.me && isBelow(space, target.x.space, feet)) return null;
  if (feet > use.reach && !(target.x === scene.me)) return null;
  if (target.does.roll !== 'attack') return 0;
  const impeded = isImpeded(scene, target.does, space);
  if (impeded && !target.does.melee && feet > (target.does.range ?? 0)) return null;
  const ally = scene.friends.some((y) => y !== scene.me && !y.down && y.space && distance(scene.grid, y.space, target.x.space) <= 5);
  return modeOf(scene, target.x, feet, { melee: target.does.melee, normal: target.does.range ?? 0, threatened, ally, tooHeavy: target.does.tooHeavy, impeded, ability: target.does.ability, attack: target.does.attack, favors: target.does.favors });
}

/**
 * The best that can be done from a place, for each part of the turn. With `closely`, cover and
 * sight are worked out, and what can't be seen or is behind Total Cover isn't a target.
 */
export function bestFrom(scene, uses, space, closely) {
  const all = choicesFrom(scene, uses, space, closely);
  const most = (list) => list.reduce((best, one) => (!best || one.value > best.value ? one : best), null);
  return { main: most(all.main), bonus: most(all.bonus), free: most(all.free) };
}

/** Everything that can be done from a place, for each part of the turn: each use on each target. */
function choicesFrom(scene, uses, space, closely) {
  const threatened = scene.standing.some((x) => distance(scene.grid, space, x.space) <= 5);
  const all = { main: [], bonus: [], free: [] };
  for (const use of uses) {
    if (use.entry.does.area) continue;
    // Engulf and the like: only through someone it can get to from there.
    const { far, parts } = use.entry.does;
    if (far && !parts.every((part) => scene.foes.some(({ id, space: at }) => id === part.target && distance(scene.grid, space, at) <= far))) continue;
    const found = [];
    for (const target of use.targets) {
      const mode = aimFrom(scene, use, target, space, threatened);
      if (mode === null) continue;
      let value = target.by[mode + 1];
      let behind = 0;
      let how = mode;
      if (closely && target.x !== scene.me) {
        const seen = closer(scene, use, target, space, mode);
        if (seen === null) continue;
        ({ value, behind, mode: how } = seen);
      }
      const aimed = target.forms ? { ...target, ...target.forms[how + 1] } : target;
      found.push({ use, target: isImpeded(scene, target.does, space) ? { ...aimed, impeded: true } : aimed, value, behind });
    }
    if (!found.length) continue;
    found.sort((a, b) => b.value - a.value);
    const { everyone, conditions } = use.entry.does;
    let { count = everyone ? Infinity : 1 } = use.entry.does;
    // Banishing everyone at once only puts the fight off, so one of them stays to be fought (P28).
    if (count > 1 && conditions?.some(({ condition }) => condition === 'gone')) count = Math.max(1, Math.min(count, scene.standing.length - 1));
    const taken = found.filter(({ value }) => value > 0);
    // Each target could come first, with the best of the others when it takes several.
    const { chains } = use.entry.does;
    for (const first of count > 1 && !chains ? taken.slice(0, 1) : taken) {
      // Chain Lightning leaps to others within 30 feet of the first.
      const rest = taken.filter((one) => one !== first && (!chains || distance(scene.grid, one.target.x.space, first.target.x.space) <= chains));
      const together = [first, ...rest].slice(0, count);
      // Twinned Spell: one more, when that is worth it.
      const twin = rest[count - 1];
      const twinned = twin && twins(scene, use.entry.does, twin.value - twin.target.extra);
      if (twinned) together.push(twin);
      // The price is paid once, however many it is aimed at.
      const value = together.reduce((sum, one, i) => sum + one.value - (i ? one.target.extra : 0), 0);
      all[use.slot].push({ use, target: { ...first.target, cover: first.behind }, targets: together.map(({ target }) => target.x.id), value, ...(twinned ? { change: { metamagic: { option: 'twinned' } } } : {}) });
    }
  }
  return all;
}

/** The worth of a use on a target with the cover it really has, or null when it can't be aimed. */
function closer(scene, use, target, space, mode) {
  const { grid, foes, friends, me } = scene;
  const others = [...foes, ...friends].filter((y) => y !== me && y !== target.x && y.space && !y.down).map((y) => y.space);
  const { degree } = coverFrom(grid, space, target.x.space, others);
  if (degree === 'total') return null;
  const murky = grid.opaque.size > 0 || grid.magicalDark.size > 0 || grid.light === 'dark';
  let now = mode;
  if (murky && !look(grid, space, {}, target.x.space).sees) {
    if (use.entry.does.sight) return null;
    // Neither sees the other through smoke, so whatever else is true, it is an ordinary attack (page 9).
    // In plain darkness the other may see it well enough.
    const smoky = (grid.opaque.size > 0 || grid.magicalDark.size > 0) && !look(grid, space, { darkvision: Infinity }, target.x.space).sees;
    now = smoky ? 0 : Math.max(-1, mode - 1);
  }
  const harmless = target.x.friend || (degree === 'none' && now === mode);
  if (harmless) return { value: target.by[now + 1], behind: 0, mode: now };
  const behind = COVER[degree];
  const { does } = target.forms?.[now + 1] ?? target;
  return { value: worthOn(scene, does, target.x, { mode: now, cover: behind, attacks: target.attacks }) + target.extra, behind, mode: now };
}

/**
 * What it costs that an area catches a friend, or itself. Enemies count for more when the profile
 * is after them, so friends count for more in the same way. Someone at 0 Hit Points fails a Death
 * Saving Throw by any damage (page 18).
 */
export function regret(scene, does, x) {
  const { me, profile, standing } = scene;
  // As much as the enemy it wants the most, or a blow at that one would outweigh a friend (P28).
  const keen = Math.max(1, ...standing.map((y) => wanted(scene, y)));
  const care = (1.5 + 2 * profile.teamwork) * keen;
  const power = Math.max(x.power, 4);
  if (x.down) return does.damage.dice + does.damage.flat > 0 && does.roll !== 'none' ? care * worth({ power }) / 3 : 0;
  const lost = worthOn(scene, does, { ...x, power, friend: false, damage: x.max - x.left, save: 1 }) / wanted(scene, { ...x, damage: 0 });
  return care * Math.max(0, lost) * (x === me ? Math.max(1, profile.priorities.survive / 3) : 1);
}

/** How many of the likeliest places for one area are worked out exactly. */
const AREAS = 12;

/**
 * Where an area could be placed so that it reaches one of these enemies. A Sphere or Cylinder is
 * centred on a corner between squares or on the middle of one (D25), and a Cube starts at a
 * square. The places on the enemies themselves come first.
 */
function pointsFor(area, enemies) {
  const points = new Map();
  const add = (x, y) => points.set(key(x, y), { x, y });
  const reach = Math.ceil(area.size / 5);
  const cube = area.shape === 'cube';
  const middle = Math.floor(area.size / 10);
  for (const { space: { position: { x, y } } } of enemies) {
    if (!cube) add(x + 0.5, y + 0.5);
    add(x, y);
    if (cube) add(x - middle, y - middle);
  }
  for (const { space: { position: { x, y }, size } } of enemies) {
    for (let i = cube ? 1 - reach : -reach; i < reach + size; i++) {
      for (let j = cube ? 1 - reach : -reach; j < reach + size; j++) {
        if (!cube) add(x + i + 0.5, y + j + 0.5);
        add(x + i, y + j);
      }
    }
  }
  return [...points.values()];
}

/** Whether a square is inside an area with this point, on an open field. */
const covers = ({ shape, size }, point, { x, y }) => {
  const reach = size / 5;
  if (shape === 'cube') return x >= point.x && x < point.x + reach && y >= point.y && y < point.y + reach;
  return Math.hypot(x + 0.5 - point.x, y + 0.5 - point.y) <= reach + 1e-9;
};

/** The best place for an area of effect used from a space: where it catches enemies and no friends. */
export function bestArea(scene, uses, space) {
  const { grid, me, standing, friends } = scene;
  const best = { main: null, bonus: null, free: null };
  if (space.altitude < 0) return best;
  const from = { x: space.position.x + space.size / 2, y: space.position.y + space.size / 2 };
  for (const use of uses) {
    const { does } = use.entry;
    const { area, range, everyone } = does;
    if (!area || everyone) continue;
    const own = does.sparesFriends ? [] : friends.filter((x) => x.space && !(does.grounded && (x === me ? space : x.space).altitude > 0)).map((x) => ({ x, space: x === me ? space : x.space, cost: regret(scene, does, x) }));
    const blow = does.damage.dice + does.damage.flat;
    /** What an area is worth that has these squares in it. */
    const valueOf = (has) => {
      const isIn = (at) => !(at.altitude < 0) && spaceSquares(at).some(has);
      const caught = use.targets.filter(({ x }) => isIn(x.space));
      if (!caught.length) return null;
      const hurt = own.filter((one) => isIn(one.space) || (one.x === me && does.onSelf));
      // A Fireball bead is kept for a group, when most of it would be wasted on the only one it reaches.
      const used = use.entry.kind === 'item' && caught.length === 1 && blow ? Math.min(1, caught[0].x.left / blow) : 1;
      // Sculpt Spells and Careful Spell keep some of them safe.
      const kept = hurt.length ? sparing(scene, does, hurt) : null;
      const value = used * caught.reduce((sum, { by, extra }, i) => sum + by[1] - (i ? extra : 0), 0) - hurt.reduce((sum, { cost }) => sum + cost, 0) + (kept ? kept.saved - kept.price : 0);
      const ids = [...caught, ...(does.roll !== 'none' ? hurt : [])].map(({ x }) => x.id).filter((id) => !kept?.ids.includes(id));
      return { value, ids, ...(kept ? { change: kept.change } : {}) };
    };
    let spots;
    if (['sphere', 'cylinder', 'cube'].includes(area.shape)) {
      const near = (point) => point.x >= 0 && point.y >= 0 && point.x <= grid.width && point.y <= grid.height
        && distance(grid, space, { position: { x: Math.floor(point.x), y: Math.floor(point.y) }, size: 1 }) <= range;
      // First as if there were no walls, which is quick. Only the likeliest are placed exactly.
      spots = pointsFor(area, standing).filter(near)
        .map((point) => ({ spot: { point }, hoped: valueOf((square) => covers(area, point, square))?.value ?? 0 }))
        .filter(({ hoped }) => hoped > 0)
        .sort((a, b) => b.hoped - a.hoped)
        .filter(({ spot: { point } }) => lineClear(from, point, grid.solidWalls))
        .slice(0, AREAS);
    } else if (area.shape === 'emanation') spots = [{ spot: {}, hoped: Infinity }];
    else {
      // Straight up or down isn't a way to aim: that is someone flying right above it.
      const middle = (at) => at + space.size / 2 - 0.5;
      spots = standing.map(({ space: { position: { x, y } } }) => ({ x, y }))
        .filter(({ x, y }) => x !== middle(space.position.x) || y !== middle(space.position.y))
        .map((toward) => ({ spot: { toward }, hoped: Infinity }));
    }
    let top = null;
    for (const { spot, hoped } of spots) {
      if (top && top.value >= hoped) break;
      const { squares } = placeArea(grid, area, space, spot);
      const found = valueOf(({ x, y }) => squares.has(key(x, y)));
      if (found?.value > 0 && !(top?.value >= found.value)) top = { ...found, spot };
    }
    // What an area takes from an enemy that looking ahead doesn't see.
    const broken = !top || !does.breaks ? 0 : use.targets.filter(({ x }) => top.ids.includes(x.id)).reduce((sum, { x }) => sum + brokenWorth(scene, does, x), 0);
    const [first] = use.targets;
    if (top && !(best[use.slot]?.value >= top.value)) best[use.slot] = { use, target: broken ? { ...first, ahead: (first.ahead ?? 0) + broken } : first, targets: [], area: top.spot, caught: top.ids, value: top.value, ...(top.change ? { change: top.change } : {}) };
  }
  return best;
}

/** The enemy it most wants to get at, near ones first. */
export function goalOf(scene, uses) {
  let best = null;
  for (const x of scene.standing) {
    const most = Math.max(0.5 * wanted(scene, x), ...uses.flatMap(({ targets }) => targets.filter((t) => t.x === x).map((t) => Math.min(t.by[1], 200))));
    // Whoever has burrowed is out of reach of everyone above, who does better to go for another one (P28).
    const hidden = x.space.altitude < 0 && !(scene.me.space.altitude < 0) ? 0.1 : 1;
    const value = (hidden * most) / (1 + feetLeft(scene, x, scene.me.space.position) / Math.max(20, scene.me.speed));
    if (!best || value > best.value) best = { x, value };
  }
  return nearestOf(scene, best?.x ?? null);
}

/**
 * An ally it urgently wants to heal, and how near it has to be for that, so that it doesn't back away
 * from someone out of reach. With no healing left this turn, it thinks of the next one.
 */
export function aidOf(scene, uses) {
  let best = null;
  const offer = (x, reach, score) => {
    const value = score / (1 + feetLeft(scene, x, scene.me.space.position) / Math.max(20, scene.me.speed));
    if (!best || value > best.value) best = { x, reach, value };
  };
  for (const use of uses) {
    if (!use.entry.does.heal) continue;
    for (const target of use.targets) {
      if (!target.x.friend || target.x === scene.me || !target.x.space) continue;
      if (target.by[1] >= 100 || target.x.down) offer(target.x, use.reach, target.by[1]);
    }
  }
  if (!best && scene.me.healReach) {
    const stub = { id: 'heal', kind: 'feature', does: { heal: 1 } };
    for (const x of scene.friends) {
      if (x === scene.me || !x.space || x.left >= x.max) continue;
      const rule = ruleWorth(scene, stub, x);
      if (rule >= 100 || x.down) offer(x, scene.me.healReach, Math.max(rule, 100));
    }
  }
  return best;
}

const takesSlot = (choice) => choice?.use.entry.kind === 'spell' && choice.use.entry.does.level > 0;
const holdsOn = (choice) => Boolean(choice?.use.entry.does.concentration || choice?.use.entry.does.holdsCurse);
/** Whether one of them would end the other's Concentration. */
export const endsOther = (one, two) => holdsOn(one) && holdsOn(two);
/** One brew can't be boiled over and also be drunk, thrown or shared (P36). */
const sameBrew = (main, bonus) => Boolean(bonus?.use.entry.does.summons && bonus.use.entry.action?.item && bonus.use.entry.action.item === main?.use.entry.action?.item);
/** Only one spell a turn can take a slot, and only one can be concentrated on. */
const together = (main, bonus) => !sameBrew(main, bonus) && !(takesSlot(main) && takesSlot(bonus)) && !endsOther(main, bonus);
/** What it would do in one turn. Where the action and Bonus Action don't go together, only the better counts. */
function sumOf({ main, bonus, free }) {
  const [one, two] = [main?.value ?? 0, bonus?.value ?? 0];
  return (together(main, bonus) ? one + two : Math.max(one, two)) + (goesWith(free, main) ? free?.value ?? 0 : 0);
}
/** Sacred Weapon starts the Attack action, so it is for a turn that has one (page 56). */
export const goesWith = (free, main) => !free?.use.entry.does.attacking || main?.use.entry.kind === 'attack';
/** An ability can go beside the attacks of a Multiattack: together they can beat it as all of the action (P32). */
function besideAttacks(scene, uses, space, does) {
  const { main, free } = does;
  if (!main?.use.entry.action?.multiattack || !free?.use.entry.does.attacking) return does;
  const strike = bestFrom(scene, uses.filter(({ entry, slot }) => entry.kind === 'attack' && slot === 'main'), space, true).main;
  return strike && strike.value + free.value > main.value ? { ...does, main: strike } : does;
}
const better = (one, two) => Object.fromEntries(['main', 'bonus', 'free'].map((slot) => [slot, (two[slot]?.value ?? -Infinity) > (one[slot]?.value ?? -Infinity) ? two[slot] : one[slot]]));

/**
 * The places it could end up at, best first, each with what it would do there. The first few are
 * worked out closely.
 * @param {(space: object) => number} worthOf what a place is worth in itself
 */
export function plansFor(scene, uses, places, worthOf, { disengaged = false } = {}) {
  const areas = uses.filter(({ entry }) => entry.does.area);
  const rough = places.map((place) => {
    const stand = worthOf(place.space) - wayHarm(scene, place.move, disengaged) - place.feet * 0.002;
    return { place, stand, value: stand + sumOf(bestFrom(scene, uses, place.space, false)) };
  });
  const [here] = rough;
  rough.sort((a, b) => b.value - a.value);
  // An area is only worth working out from here and from the likeliest places.
  const closely = ({ place, stand }) => {
    const single = bestFrom(scene, uses, place.space, true);
    const does = besideAttacks(scene, uses, place.space, areas.length ? better(single, bestArea(scene, areas, place.space)) : single);
    return { place, stand, does, value: stand + sumOf(does) };
  };
  const looked = rough.slice(0, CLOSER);
  if (!looked.includes(here)) looked.push(here);
  const plans = looked.map(closely);
  // The first look sees through walls. When one of them spoils much of what the likeliest places
  // promised, the next ones are looked at too, until one keeps enough of its promise.
  let most = Math.max(...plans.map(({ value }) => value));
  for (const next of rough.slice(CLOSER)) {
    if (next.value - most <= SPOILT * (next.value - next.stand)) break;
    if (next === here) continue;
    looked.push(next);
    plans.push(closely(next));
    most = Math.max(most, plans.at(-1).value);
  }
  return { here: plans[looked.indexOf(here)], plans: plans.sort((a, b) => b.value - a.value) };
}

/** How many targets of the action and the Bonus Action are combined, and how many turns come back. */
const FOR_ACTION = 6;
const FOR_BONUS = 3;

/**
 * Whole turns: a place, an action, a Bonus Action and what is free, that go together. Of the places
 * to do the same things from, only the best is kept.
 * @param {object[]} plans from plansFor()
 * @param {number} most how many to give, best first
 * @returns {{ place: object, stand: number, does: object, value: number }[]}
 */
export function turnsFor(scene, uses, plans, most) {
  const turns = new Map();
  const areas = uses.filter(({ entry }) => entry.does.area);
  const nameOf = (choice) => (choice ? `${choice.use.entry.id}>${choice.area ? 'area' : choice.targets.join()}` : '');
  for (const { place, stand, does } of plans) {
    const all = choicesFrom(scene, uses, place.space, true);
    // Every area on its own, or a weaker one would never be compared.
    for (const use of areas) {
      const aimed = bestArea(scene, [use], place.space)[use.slot];
      if (aimed) all[use.slot].push(aimed);
    }
    const first = (list, count) => [...list].sort((a, b) => b.value - a.value).slice(0, count);
    const mains = first(all.main, FOR_ACTION);
    const bonuses = [...first(all.bonus, FOR_BONUS), null];
    for (const main of mains.length ? mains : [null]) {
      for (const bonus of bonuses) {
        if (!together(main, bonus) || (!main && !bonus)) continue;
        const turn = { place, stand, does: { main, bonus, free: goesWith(does.free, main) ? does.free : null } };
        turn.value = stand + sumOf(turn.does);
        const name = `${nameOf(main)}/${nameOf(bonus)}`;
        if (!(turns.get(name)?.value >= turn.value)) turns.set(name, turn);
      }
    }
  }
  return [...turns.values()].sort((a, b) => b.value - a.value).slice(0, most);
}

/** The squares beside a way off the map, or an empty list when walls stand all around. */
export function waysOut({ grid: now, ways: grid = now }) {
  const open = [];
  const isOpen = (x, y, dx, dy) => !grid.wallSquares.has(key(x, y)) && !grid.moveWalls.some(({ from, to }) =>
    (dx ? from.x === to.x && from.x === x + (dx > 0 ? 1 : 0) && Math.min(from.y, to.y) <= y && Math.max(from.y, to.y) >= y + 1
      : from.y === to.y && from.y === y + (dy > 0 ? 1 : 0) && Math.min(from.x, to.x) <= x && Math.max(from.x, to.x) >= x + 1));
  for (let x = 0; x < grid.width; x++) for (const [y, dy] of [[0, -1], [grid.height - 1, 1]]) if (isOpen(x, y, 0, dy)) open.push({ x, y });
  for (let y = 0; y < grid.height; y++) for (const [x, dx] of [[0, -1], [grid.width - 1, 1]]) if (isOpen(x, y, dx, 0)) open.push({ x, y });
  return open;
}
export const feetOut = (scene, ways, { position: { x, y } }) => feetTo(scene, 'out', ways).get(key(x, y)) ?? 500;

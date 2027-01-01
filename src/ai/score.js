// What things are worth, all in one unit: the harm a creature would still do in the fight.
//
// Someone who does 5 damage a turn and has 3 turns to go is worth 15. Taking half of what they
// have left takes a good part of that away, and dropping them takes the rest. Healing a friend
// gives it back in the same way, and holding someone still takes their turns directly. So damage,
// healing and control can be compared with each other and with the danger of standing somewhere.
//
// Everything here comes from observe(): enemies are judged by their looks and by what has
// happened to them so far, never by their real numbers.

import { createGrid, distance, groundIn, key, parseSquare, spaceSquares, stepBlocked, stepCost } from '../core/grid.js';
import { doorState } from '../core/doors.js';
import { lightAt } from '../core/sight.js';
import { hasteWorth } from './brews.js';
import { CONDITIONS } from './profile.js';

/** How many more turns a creature that is up is expected to have. */
export const TURNS = 3;

/** What to expect of a stranger, by how dangerous it looks: 0 is a Bandit, 3 a Warrior Veteran. */
export const STRANGERS = [
  { hp: 10, ac: 12, power: 3.5, hit: 3, save: 0 },
  { hp: 18, ac: 12, power: 5, hit: 4, save: 1 },
  { hp: 35, ac: 14, power: 8, hit: 5, save: 2 },
  { hp: 65, ac: 16, power: 15, hit: 6, save: 2 },
  { hp: 110, ac: 16, power: 28, hit: 7, save: 4 },
  { hp: 170, ac: 17, power: 45, hit: 9, save: 6 },
  { hp: 250, ac: 19, power: 70, hit: 12, save: 8 },
];

const clamp = (low, value, high) => Math.min(high, Math.max(low, value));
export const has = (creature, ...names) => names.some((name) => creature.conditions.includes(name));

/** A Tiny creature that looks harmless, such as a witch's familiar, and the part of a Bandit's harm that it does. */
const isTrifling = ({ tiny, looks }) => tiny && looks === 0;
const TRIFLE = 0.35;
/** Whether an enemy is one of those, and hasn't shown yet that it does as much harm as a Bandit. */
export const isTrifle = (x) => !x.friend && isTrifling(x) && x.power < STRANGERS[0].power;

/** What a side can tell about an enemy: its AC, Hit Points and how hard it hits. */
export function estimate(x, { round, cunning }) {
  // Without cunning, everyone looks alike and nothing is learnt from what happens.
  const notices = cunning >= 0.25;
  const usual = STRANGERS[notices ? x.looks ?? 1 : 1];
  let { ac } = usual;
  if (notices) ac = clamp((x.acAbove ?? 0) + 1, ac, x.acAtMost ?? 40);
  let max = usual.hp;
  // Bloodied at half: not yet means more than twice what it has lost, and since then at most that.
  if (x.bloodiedAt !== null) max = Math.max(x.whole + x.bloodiedAt, x.damage + 1);
  else max = Math.max(max, 2 * x.damage + 4);
  if (notices && x.regrows?.max) max = x.regrows.max;
  // A raven or a rat does far less than a Bandit, until it shows that it can do more (P34).
  const likely = usual.power * (notices && isTrifling(x) ? TRIFLE : 1);
  const power = notices && round > 1 ? (2 * likely + x.dealt) / (2 + round - 1) : likely;
  return { ac, max, left: Math.max(1, max - x.damage), power: Math.max(power, likely / 2), hit: usual.hit, save: usual.save };
}

/** The damage to expect from a turn of attacks, whoever they are at. */
export const struck = ({ bonus, damage }, attacks) => clamp(0.05, (8 + bonus) / 20, 0.95) * damage * attacks;

/** The best its own attacks do in a turn, or what someone of its level should do. */
function ownPower(x) {
  const strikes = x.strikes.map((strike) => struck(strike, Math.max(x.attacksPerAction, strike.pact ? x.pactAttacks ?? 0 : 0)));
  return Math.max(0, ...strikes, x.concentrating ? 6 : 0);
}

const grids = new WeakMap();
/** The map as it is now, made once for each fight and change of doors, clouds or light. */
function gridOf({ map, doors, clouds, lights, flooded, glows, openings, settings }) {
  const known = grids.get(clouds);
  if (known?.map === map && known.doors === doors && known.lights === lights && known.flooded === flooded && known.glows === glows && known.openings === openings && known.settings === settings) return known.grid;
  const grid = createGrid(map, { doors, clouds, lights, flooded, glows, openings, settings });
  grids.set(clouds, { map, doors, lights, flooded, glows, openings, settings, grid });
  return grid;
}

const doorless = new WeakMap();
/** The same map with every door open that isn't locked: the ways for someone who can open them. */
function openedUp(ground, grid) {
  if (!doorless.has(grid)) {
    const doors = Object.fromEntries((ground.map.doors ?? []).map((door, i) => [i, doorState(door, ground.doors[i]) === 'closed' ? 'open' : doorState(door, ground.doors[i])]));
    doorless.set(grid, gridWith(ground, doors));
  }
  return doorless.get(grid);
}
/** The map as it would be with these doors. */
export const gridWith = ({ map, clouds, lights, flooded, glows, openings, settings }, doors) =>
  createGrid(map, { doors, clouds, lights, flooded, glows, openings, settings });

/** Everything the choice depends on, from what the side can see. */
export function lookAt(view, who, given) {
  const prey = view.creatures.find(({ id }) => id === who).berserk;
  // Berserk: whoever is nearest is an enemy, there are no friends, and nothing else matters.
  const profile = !prey ? given
    : { ...given, aggression: 1, teamwork: 0, priorities: { ...given.priorities, survive: 0 }, retreat: { ...given.retreat, whenHpBelow: 0, whenLeaderFalls: false } };
  const grid = gridOf(view.ground);
  const { cunning } = profile;
  const mine = view.creatures.find(({ id }) => id === who);
  const creatures = view.creatures.filter(({ id, dead }) => !dead || id === who).map((x) => {
    const friend = prey?.length ? !prey.includes(x.id) : x.side === mine.side;
    const at = x.at === null ? null : parseSquare(x.at);
    const space = at && { position: at, size: x.size, altitude: x.altitude ?? 0 };
    const known = x.own
      ? { ac: x.ac, max: x.max, left: x.down ? 0 : x.hp + x.temporary, power: ownPower(x) }
      : estimate(x, { round: view.round, cunning });
    // Calm Emotions leaves it with nothing against anyone, until it is hurt (page 114).
    const conditions = [...x.conditions, ...(x.calm ? ['calm'] : [])];
    return { ...x, ...known, ...(cunning >= 0.25 ? {} : { saves: undefined }), conditions, friend, space, near: 0 };
  });
  const me = creatures.find(({ id }) => id === who);
  if (me.space) for (const x of creatures) if (x.space) x.near = distance(grid, me.space, x.space);
  // Inside a monster there is only that monster to fight, and whoever else it has swallowed.
  const reached = (x) => (me.inside ? x.id === me.inside || x.inside === me.inside : !x.inside);
  const foes = creatures.filter((x) => !x.friend && x.space && !x.enclosed && reached(x));
  const friends = creatures.filter((x) => x.friend && (!prey?.length || x === me));
  // Friends who died, for a spell that brings them back.
  const fallen = view.creatures.filter((x) => x.dead && x.own && x.id !== who && x.at).map((x) => {
    const space = { position: parseSquare(x.at), size: x.size, altitude: 0 };
    return { ...x, max: x.max, left: 0, down: true, power: ownPower(x), friend: true, space, near: me.space ? distance(grid, me.space, space) : 0 };
  });
  return { view, round: view.round, grid, ways: mine.opens ? openedUp(view.ground, grid) : grid, profile, me, everyone: creatures, foes, friends, fallen, standing: foes.filter((x) => !x.down) };
}

// --- chances --------------------------------------------------------------------------------------

const face = (need) => clamp(1, 21 - need, 19) / 20;
/** The chance to hit an AC, with Advantage (1), neither (0) or Disadvantage (-1). */
export function hitChance(bonus, ac, mode = 0) {
  const p = face(ac - bonus);
  return mode > 0 ? 1 - (1 - p) ** 2 : mode < 0 ? p ** 2 : p;
}
const critChance = (from, mode) => {
  const p = (21 - from) / 20;
  return mode > 0 ? 1 - (1 - p) ** 2 : mode < 0 ? p ** 2 : p;
};
export const failChance = (dc, save) => clamp(0, dc - 1 - save, 20) / 20;
/**
 * The bonus an enemy seems to have to its saves with this ability: what creatures of its kind have,
 * and 2 more or less for each save it has been seen to make or fail (P28). So nobody goes on
 * casting Banishment at a Balor that shakes off every one.
 */
export const saveOf = ({ save = 1, saves }, ability) => save + (saves ? clamp(-4, 2 * (saves[ability] ?? 0), 8) : 0);

/** Who grants Advantage by the state they are in (pages 178 to 191). */
const OPEN = ['blinded', 'paralyzed', 'petrified', 'restrained', 'stunned', 'unconscious'];
const HINDERED = ['blinded', 'frightened', 'poisoned', 'prone', 'restrained', 'manacled'];

/** Crann's Ill-Wishing is better against someone under his witch's curse. */
const hunts = (me, target) => Boolean(me.huntsFor) && target.cursedBy.includes(me.huntsFor);

/** Whether it has the Advantage that one of its attacks gets in some cases (`favors`, P31). */
const favored = ({ round }, favors, target) => (favors === 'grappled' ? has(target, 'grappled') : favors === 'damaged' ? target.damage > 0 : round === 1);

/** Advantage or Disadvantage on an attack from `feet` away, as far as it can be seen. */
export function modeOf(scene, target, feet, { melee, normal, threatened, ally, tooHeavy, impeded, ability, attack, favors }) {
  const { me } = scene;
  let up = 0;
  let down = 0;
  if (has(target, ...OPEN) || target.opened) up++;
  if (has(target, 'prone')) feet <= 5 ? up++ : down++;
  if (has(me, 'invisible')) up++;
  if (me.packTactics && ally) up++;
  if (hunts(me, target)) up++;
  // An Oathbow is better against its sworn enemy, and everything else worse while that one lives.
  const oath = me.quarry.find((x) => x.attack);
  if (oath && attack) oath.attack !== attack ? down++ : oath.on === target.id && up++;
  // Reckless Attack, Steady Aim, and what Vex or Studied Attacks left behind.
  if (me.reckless && ability === 'str') up++;
  if (me.steady || me.sureOf?.includes(target.id)) up++;
  if (me.ambushes?.includes(target.id)) up++;
  if (me.attackAdvantage === 'bloodied' && me.bloodied) up++;
  if (me.attackAdvantage === 'bloodied_melee' && me.bloodied && melee) up++;
  if (me.attackAdvantage === 'target_damaged' && target.damage > 0) up++;
  if (me.attackAdvantage === 'avenges' && me.wronged.includes(target.id)) up++;
  if (favors && favored(scene, favors, target)) up++;
  // A Stillhand who feels its steps strikes at it as if it saw it.
  const felt = me.file?.feels.includes(target.id);
  if (has(me, ...(felt ? HINDERED.filter((id) => id !== 'blinded') : HINDERED))) down++;
  // Eyes on Me: whoever is on the hook, against anyone but the Wyrmguard.
  if (me.heldBy?.some((id) => id !== target.id)) down++;
  if ((target.dodging && !has(me, 'invisible')) || (!felt && (has(target, 'invisible') || target.seen === false))) down++;
  if (!melee && (threatened || feet > normal)) down++;
  if (tooHeavy) down++;
  if (impeded) down++;
  return up && down ? 0 : up ? 1 : down ? -1 : 0;
}

// --- worth ----------------------------------------------------------------------------------------

/**
 * How much of a creature a given amount of damage takes away, from 0 to 1. Half counts evenly over
 * its Hit Points. The other half is for dropping it, which stops its turns at once, so damage to
 * someone nearly down is worth more. Damage beyond what it has left counts for nothing.
 */
export function shareLost(damage, left, max) {
  const share = Math.min(damage, left) / Math.max(1, left);
  return 0.5 * Math.min(1, Math.min(damage, left) / Math.max(1, max)) + 0.5 * share * share;
}

/** What a creature will still do in the fight. */
export const worth = (x) => x.power * TURNS;

const isHarmless = (x) => !x.friend && x.shape?.source === 'polymorph' && x.looks !== null && x.looks <= 1;

/** How much a profile wants this target, from about half to several times the usual. */
export function wanted(scene, x) {
  const { profile, me, standing, friends } = scene;
  const { focusFire, target: words, cunning } = profile;
  const beside = (one, two) => distance(scene.grid, one.space, two.space) <= 5;
  const busy = () => friends.some((y) => y !== me && !y.down && y.space && beside(y, x));
  // Focus fire: 1 goes for whoever is hurt already, 0 spreads the attacks around.
  const hurt = x.damage > 0 ? 0.5 + 0.5 * Math.min(1, x.damage / x.max) : 0;
  let factor = 1 + (focusFire - 0.5) * 1.8 * hurt;
  // Nobody with any sense goes for a raven because it is the nearest or the weakest, while others stand (P34).
  const matter = cunning >= 0.25 ? standing.filter((y) => !isTrifle(y)) : standing;
  const passedOver = matter.length > 0 && !matter.includes(x);
  const least = (value) => (matter.length ? matter : standing).every((y) => value(x) <= value(y));
  const fits = {
    nearest: () => least((y) => y.near),
    weakest: () => least((y) => y.left),
    // One Ogre that has hit a little harder than the next is no reason to run past the others (P28).
    'most-dangerous': () => standing.every((y) => x.power >= 0.75 * y.power),
    wounded: () => x.bloodied,
    'last-attacker': () => me.hurtBy === x.id,
    spellcaster: () => x.spells || Boolean(x.concentrating),
    'same-as-allies': busy,
    cursed: () => x.cursedBy.length > 0,
  };
  const weight = [4, 1, 0.5];
  words.forEach((word, i) => {
    // A named target counts for more than any kind of target.
    if (fits[word]) factor += !passedOver && fits[word]() ? weight[i] ?? 0.25 : 0;
    else if (x.id === word || x.id.replace(/-\d+$/, '') === word) factor += 6;
  });
  // Hurting a friend's Polymorph would only bring the enemy back. When nobody else is left, it has to.
  if (cunning >= 0.25 && isHarmless(x) && !standing.every(isHarmless)) return 0.1;
  if (cunning >= 0.6 && x.concentrating) factor += 0.3;
  // Someone who does nothing for now is best left alone while others fight on.
  if (cunning >= 0.25 && x.calm && standing.some((y) => !y.calm)) factor *= 0.25;
  // Hurting it would end the charm that keeps it out of the fight.
  if (x.tamed) factor *= 0.15;
  return Math.max(0.1, factor);
}

/** Whoever has one of these can't act. */
const IDLE = ['paralyzed', 'stunned', 'unconscious', 'petrified', 'incapacitated'];
/** Turns a condition takes away, and what it adds to the attacks of others. */
const HOLDS = {
  paralyzed: 1.5, stunned: 1.2, unconscious: 1.3, petrified: 1, incapacitated: 1, restrained: 0.45,
  blinded: 0.5, frightened: 0.4, poisoned: 0.35, charmed: 0.3, prone: 0.25, grappled: 0.15, deafened: 0,
  'evil-eye': 0.35, 'heavy-limbs': 0.25, aloft: 0.6, manacled: 0.4,
  // The witch's other curses (P35). A brand hurts every turn, and a creature that attacks once loses
  // nothing to a Hag-Ridden's curse.
  'witchs-brand': 0.3, 'stolen-voice': 0.45, 'ill-omen': 0.2, 'hag-ridden': 0.45, wasting: 0.1, 'death-knock': 0.35,
  // What a Festering Hex does is counted as damage (P36).
  'festering-hex': 0,
  // Banishment and Calm Emotions take its turns, and Silence some of a caster's spells.
  gone: 1, calm: 0.8, silenced: 0.6, enclosed: 0.9,
  // In a cage of force it can still shoot and cast, and be shot at.
  caged: 0.6,
  // In the thick of Plant Growth, a creature hardly gets anywhere.
  mired: 0.25,
  // Polymorph makes a harmless Beast of it, until that Beast's Hit Points are gone.
  shaped: 1.3,
  // What monsters do (P31). Someone swallowed fights only what is around them, and what a wound, a
  // fire or poison does later is counted as damage.
  swallowed: 0.8, possessed: 1.2, engulfed: 0.4, babbling: 0.8, cursed: 0.2, attached: 0.15, voiceless: 0.1, 'held-fast': 0.1,
  burning: 0, 'infernal-wound': 0, weakened: 0,
  // Raw magic hurts whoever is nearest, throws it down, or helps it once (Force the Spark, P38).
  sparked: 0.25, upset: 0,
  // It attacks nobody and does no harm with spells, until it is hurt (What Were You Saying?, P38).
  distracted: 0.8,
};

function conditionWorth(target, conditions, chance, others = 1) {
  let best = 0;
  // Someone who can't act already has few turns left to lose (P28).
  const already = Math.max(0, ...IDLE.map((id) => (has(target, id) ? 0.8 * HOLDS[id] : 0)));
  for (const { condition, repeat_save: repeats, until, rounds, ends_on_damage: fragile, dazes, idles, worsens_to: worse, tally_ends: ends, most = Infinity } of conditions) {
    if (has(target, condition) || target.size > most) continue;
    // Only those who cast mind the Silence, and there is little gain in sending the last one away.
    if (['silenced', 'stolen-voice'].includes(condition) && !target.spells) continue;
    if (condition === 'hag-ridden' && target.power < 7) continue;
    if (['gone', 'enclosed', 'caged'].includes(condition) && !others) continue;
    // Flesh to Stone and the like: three saves of a kind, and what three failed ones bring lasts.
    const lasts = ends ? TURNS : until || (condition === 'prone' && !repeats) ? 1 : repeats ? 1 + chance + chance * chance : Math.min(TURNS, rounds ?? TURNS);
    best = Math.max(best, (Math.max(0, (HOLDS[condition] ?? 0.1) - already) + (dazes ? 0.2 : idles ? 0.6 : 0)) * lasts * (fragile ? 0.6 : 1)
      // A second failed save brings something worse, for much longer.
      + (until && worse ? chance * (HOLDS[worse] ?? 0.1) * (TURNS - 1) * (fragile ? 0.6 : 1) : 0)
      + (ends ? chance * chance * (HOLDS[ends] ?? 0.1) : 0));
  }
  return Math.min(TURNS, best) * target.power * chance;
}

/**
 * What it is worth to someone on one's own side that something which holds or hurts them ends (P31).
 * @param {{ conditions: string[], later: number }} what the damage is that of each of its turns
 */
export function burden(scene, x, { conditions, later }) {
  const { me, profile: { priorities, teamwork } } = scene;
  const care = (x === me ? Math.max(1, priorities.survive) : priorities.heal * (0.5 + teamwork)) / 3;
  const power = Math.max(x.power, 4);
  const held = Math.max(0, ...conditions.map((id) => HOLDS[id] ?? 0)) * 1.5 * power;
  return care * (held + shareLost(later * (TURNS - 1), Math.max(1, x.left), x.max) * worth({ power }));
}

/** Protection from Evil and Good only helps against some kinds: the share of the enemies it counts for. */
export const countsAgainst = ({ from_types: types }, kind) => !types?.length || types.some((type) => kind.startsWith(type.toLowerCase()));

/** About two thirds of all damage is of these types. */
const WEAPONS_DEAL = ['bludgeoning', 'piercing', 'slashing'];
const diceOf = (text) => {
  const [count, sides] = text.split('d').map(Number);
  return ((count || 1) * (sides + 1)) / 2;
};

/** Dice and AC that change for a while: Bless on a friend, Bane on an enemy, Shield of Faith. */
function modifierWorth(target, modifiers, danger, foes = []) {
  let sum = 0;
  for (const m of modifiers) {
    const dice = m.dice ? Number(m.dice.split('d')[0] || 1) * (Number(m.dice.split('d')[1]) + 1) / 2 : 0;
    const shift = ((dice + (m.bonus ?? 0)) * (m.sign === 'subtract' ? -1 : 1)) / 20 + (m.mode === 'advantage' ? 0.2 : m.mode === 'disadvantage' ? -0.2 : 0);
    const rolls = m.rolls ?? [];
    // Vicious Mockery only spoils one attack, of the next turn. Bless and Bane go on.
    const lasts = (m.until ? 1 / TURNS : 1) * (m.once && target.power >= 7 ? 0.5 : 1);
    if (rolls.includes('attack')) {
      if (m.against) sum += (target.friend ? -shift : shift) * danger * 1.6 * lasts * (foes.length ? foes.filter(({ kind }) => countsAgainst(m, kind)).length / foes.length : 1);
      else sum += (target.friend ? shift : -shift) * 1.6 * worth(target) * lasts;
    }
    if (rolls.includes('save')) sum += (target.friend ? shift : -shift) * 0.4 * worth(target) * lasts;
    // Haste is one more attack a turn, and Slow leaves an enemy one, without its Reactions.
    if (m.extra_action && target.friend) sum += (0.8 / Math.max(1, target.attacksPerAction)) * worth(target) - 0.5 * target.power;
    // Slowing Breath and the like: no Reactions, and an action or a Bonus Action but not both.
    if (!target.friend) sum += ((m.no_reactions ? 0.05 : 0) + (m.action_or_bonus || m.no_bonus ? 0.05 : 0) + (m.move_or_action ? 0.15 : 0)) * worth(target) * lasts * TURNS;
    if (m.one_attack && !target.friend) sum += (target.power >= 7 ? 0.4 : 0.1) * worth(target);
    // Mirror Image takes about three hits, Enlarge adds a die to each hit, and Reduce takes one off,
    // like Ray of Enfeeblement.
    if (m.duplicates && target.friend) sum += 0.5 * 1.6 * danger;
    const more = m.weapon_dice ? diceOf(m.weapon_dice.dice) * (m.weapon_dice.sign === 'subtract' ? -1 : 1) : m.weaker ? -diceOf(m.weaker) : 0;
    if (more) sum += (target.friend ? 1 : -1) * more * 0.65 * (target.attacksPerAction ?? (target.power >= 7 ? 2 : 1)) * TURNS;
    if ((m.sees_invisible || m.truesight) && target.friend && foes.some((x) => has(x, 'invisible') && x.seen === false)) sum += 0.4 * worth(target);
    if (m.speed_times < 1 && !target.friend) sum += 0.1 * worth(target);
    // Cloud of Insects: worse saves to keep a spell going.
    if (m.concentration_saves === 'disadvantage' && target.concentrating && !target.friend) sum += 0.25 * HELD;
    sum += holyWorth(target, m, danger) + arcaneWorth(target, m, danger, foes);
    // Barkskin: at least this AC, which is nothing for whoever has it already.
    if (m.ac_min && target.friend) sum += (Math.max(0, m.ac_min - target.ac) / 20) * 1.6 * danger * lasts;
    if (m.ac) sum += ((target.friend ? m.ac : -m.ac) / 20) * 1.6 * danger * lasts;
    // Resistance halves a kind of damage, and Immunity stops it all.
    const shares = (types = []) => types.reduce((all, type) => all + (WEAPONS_DEAL.includes(type) ? 0.22 : 0.034), 0);
    if (target.friend) sum += (0.5 * shares(m.resistances) + shares(m.immunities)) * danger * lasts;
  }
  return sum;
}

/** Whether a creature has what a spell or a touch would end. */
export const suffers = (x, id) => (id === 'curse' ? x.curses > 0 : has(x, id));

/** The other things a spell of the Cleric or the Paladin changes (SRD 5.2.1 pages 107 to 175). */
function holyWorth(target, m, danger) {
  // Bestow Curse: a failed save a turn, and all it can do is Dodge.
  if (!target.friend) return m.forced_dodge ? 0.5 * worth(target) : 0;
  let sum = 0;
  // Half of the damage, when it is the kind that keeps coming.
  if (m.resists?.length) sum += (m.resists.includes('all') ? 0.5 : m.known ? 0.3 : 0.03) * danger;
  if (m.reduces) sum += (m.known ? 0.15 : 0.02) * Math.min(danger, 10);
  if (m.shares_damage) sum -= 0.35 * danger;
  // Heroism's Temporary Hit Points come back every turn.
  if (m.temp_hp) sum += 0.8 * Math.min(m.temp_hp, danger);
  if (m.weapon_damage) {
    const [count, sides] = m.weapon_damage.dice.split('d').map(Number);
    const { bonus = 0 } = bestWeapon(target) ?? { bonus: -8 };
    sum += ((count * (sides + 1)) / 2) * clamp(0, (8 + bonus) / 20, 0.95) * target.attacksPerAction * TURNS * 0.6;
  }
  // Fount of Moonlight: more with every melee attack. In test fights it was worth about the action it takes.
  if (m.melee_damage) sum += diceOf(m.melee_damage.dice) * 0.65 * (target.strikes?.some(({ melee }) => melee) ? target.attacksPerAction ?? 1 : 0) * TURNS * 0.3;
  const hurt = target.left <= target.max / 2;
  // Whoever attacks loses Sanctuary, so it is for someone who should be left alone.
  if (m.sanctuary && target.left <= target.max / 3) sum += 0.5 * danger;
  if (m.sure_footed) sum += has(target, 'grappled', 'restrained', 'paralyzed') ? target.power : 0.02 * danger;
  if (m.heals_most && hurt) sum += 0.12 * danger;
  if (m.save_against) sum += 0.02 * danger;
  return sum;
}

/** The other things a higher spell of the Sorcerer or the Wizard changes (SRD 5.2.1 pages 107 to 175). */
function arcaneWorth(target, m, danger, foes) {
  // Fear: it can only run. Confusion: it does what it wants on two faces of a d10.
  // Befuddlement: nothing left for a caster but its hands.
  if (!target.friend) return (m.flees ? 0.5 : m.confused ? 0.55 : m.befuddled && target.spells ? 0.7 : 0) * worth(target);
  let sum = 0;
  // Stoneskin: about two thirds of what hits is Bludgeoning, Piercing or Slashing.
  if (m.resists?.includes('slashing')) sum += 0.3 * danger;
  // A cloud can't attack or cast, and nothing gets at someone in a sphere, or at whom they would.
  if (m.vapor) sum -= 0.9 * worth(target);
  if (m.enclosed) sum += target.left <= target.max / 4 ? 1.2 * danger - 0.9 * worth(target) : 0;
  // Blink: gone after about half of its turns.
  if (m.blinks) sum += 0.45 * 1.6 * danger;
  if (m.double) sum += 0.3 * 1.6 * danger;
  // Globe of Invulnerability: what those seen casting would do with their lower spells.
  if (m.shields_from) sum += 1.3 * danger * (foes.reduce((all, x) => all + (x.spells ? x.power : 0), 0) / Math.max(1, foes.reduce((all, x) => all + x.power, 0)));
  // Holy Aura: Disadvantage on every attack against it.
  if (m.radiates) sum += 0.2 * 1.6 * danger;
  // Fire Shield: only whoever strikes from close by is burnt.
  if (m.strikes_back) sum += 0.3 * TURNS * diceOf(m.strikes_back.dice) * Math.min(2, foes.filter(({ space: { position: { x, y } } }) => Math.max(Math.abs(x - target.space.position.x), Math.abs(y - target.space.position.y)) <= 3).length);
  // Out of reach of those who can't fly, for whoever doesn't have to be close.
  if (m.speeds?.fly && !target.flies) sum += bestWeapon(target)?.melee ? (foes.length && foes.every((x) => x.space.altitude >= 10) ? 0.5 * worth(target) : 0) : 0.2 * danger;
  return sum;
}

/** The weapon someone does the most with, which Magic Weapon should go on. */
export const bestWeapon = ({ strikes = [] }) =>
  strikes.filter(({ weapon }) => weapon).reduce((best, s) => (!best || (8 + s.bonus) * s.damage > (8 + best.bonus) * best.damage ? s : best), null);

/** The part of a creature's worth that being charmed takes out of the fight. */
const CHARMED = { leaves: 0.9, friend: 0.75 };

/** The part of a creature's worth that every attack on it having Advantage is worth, as with Faerie Fire. */
const OUTLINED = 0.25;

/** What giving up any Concentration costs at the least. */
const HELD = 8;

/** And that of a spell of level 6 or higher, for each of its levels: its slot can't be had back. */
const HELD_PER_LEVEL = 3;

/** A witch's curses took no slot, and all that they do is known (the test in which they need Concentration). */
const leastHeld = ({ me }) => (me.concentrating === 'Curses' ? 0 : HELD);
/**
 * What the Concentration of the one who chooses is worth: the turns that whoever it holds would
 * still lose, and the rolls and AC it changes. Never less than HELD, because an area or a mark counts too.
 */
export function heldWorth(scene) {
  const { level = 0 } = scene.me.holding ?? {};
  // One's own form, such as a Shapechange, is worth the rest of the fight in it (P35). A Wild Shape and
  // Animal Shapes don't end with Concentration.
  const { shape, concentrating } = scene.me;
  const form = shape && concentrating && !['wild-shape', 'animal-shapes'].includes(shape.source) ? worth(scene.me) : 0;
  scene.held ??= Math.max(leastHeld(scene), level > 5 ? HELD_PER_LEVEL * level : 0, form, keptWorth(scene) + highWorth(scene) + spiritWorth(scene) + markWorth(scene) + outlineWorth(scene));
  return scene.held;
}
/**
 * What a Hunter's Mark or a Hex still adds to its hits (P28). One laid with the Bonus Action of this
 * same turn isn't thrown away for another spell at once.
 */
function markWorth(scene) {
  const { me, standing, profile: { priorities } } = scene;
  if (!["Hunter's Mark", 'Hex'].includes(me.concentrating)) return 0;
  const { on, damage } = me.quarry.find((x) => !x.attack) ?? {};
  const target = standing.find(({ id }) => id === on);
  // It can be moved to another when the first has dropped.
  if (!target) return standing.length && on ? HELD : 0;
  const hits = 0.65 * TURNS * Math.max(1, me.attacksPerAction);
  // As much as laying it was worth, which counts how much this one is wanted.
  return (priorities.kill / 3) * shareLost(damage * hits, target.left, target.max) * worth(target) * wanted(scene, target) * (me.used.bonusAction && !me.used.action ? 4 : 1);
}
/** The Advantage that a Faerie Fire still gives against those it outlines, as in worthOn(). */
const outlineWorth = (scene) => (scene.me.concentrating !== 'Faerie Fire' ? 0
  : scene.standing.filter(({ opened }) => opened).reduce((sum, x) => sum + OUTLINED * worth(x) * wanted(scene, x), 0));
/** What the spirits still do that would go with it: as much as a new one would, less for one that is hurt. */
function spiritWorth({ me, friends, profile: { priorities }, standing }) {
  if (!standing.length) return 0;
  return friends.filter(({ id, down }) => !down && me.holding?.spirits?.includes(id))
    .reduce((sum, x) => sum + (priorities.kill / 3) * x.power * TURNS * 0.8 * Math.min(1, 0.4 + x.left / x.max), 0);
}
/** What a spell of level 6 to 9 does that isn't a condition or a changed roll. Looking ahead doesn't see it. */
function highWorth(scene) {
  const { me, everyone, profile: { priorities, teamwork }, standing } = scene;
  return (me.holding?.does ?? []).reduce((sum, { on, condition, modifier, goesOn }) => {
    const x = everyone.find(({ id }) => id === on);
    if (!x || x.down) return sum;
    // The payments, pins or healing that are still to come (Allen's own spells).
    if (goesOn) return sum + worthOn(scene, goesOn, x);
    if (modifier) return sum + (x.space ? ((priorities.protect * (0.5 + teamwork)) / 3) * modifierWorth(x, [modifier], dangerAt(scene, x, x.space) * 1.5, standing) : 0);
    // With the form it has now it does more, and an enemy that has one does less than it could.
    if (x.friend) return sum + (condition === 'shaped' ? (priorities.kill / 3) * 0.6 * worth(x) : 0);
    return sum + (priorities.control / 3) * HOLDS[condition] * TURNS * Math.max(x.power, condition === 'shaped' ? 8 : 0);
  }, 0);
}
function keptWorth(scene) {
  const { me, foes, friends, profile, standing } = scene;
  scene.kept ??= (me.keeps ?? []).reduce((sum, { on, condition, dc, modifier, festers = 0 }) => {
    const x = [...foes, ...friends].find(({ id }) => id === on);
    if (!x || x.down) return sum;
    if (modifier?.charmed && modifier.charmed !== 'charmer' && !x.friend) return sum + (profile.priorities.control / 3) * CHARMED[modifier.charmed] * worth(x);
    if (modifier) {
      const guard = x.friend ? (profile.priorities.protect * (0.5 + profile.teamwork)) / 3 : profile.priorities.control / 3;
      const danger = x.friend ? dangerAt(scene, x, x.space) * 1.5 : worth(x);
      return sum + guard * Math.max(0, modifierWorth(x, [modifier], danger, standing)) * (x.friend ? 1 : wanted(scene, x));
    }
    if (x.friend) return sum;
    // It is held for its next turn at least. The save that would free it comes at the end of that.
    const stays = dc ? failChance(dc, x.save ?? 1) : 1;
    const lasts = Math.min(TURNS, (HOLDS[condition] ?? 0.1) * (1 + stays + stays * stays));
    // And a Festering Hex goes on hurting (only in a test does that need Concentration).
    const hurts = festers ? (profile.priorities.kill / 3) * shareLost(festers * (stays + stays * stays + stays ** 3), x.left, x.max) * worth(x) : 0;
    return sum + ((profile.priorities.control / 3) * lasts * x.power + hurts) * wanted(scene, x);
  }, 0);
  return scene.kept;
}
/**
 * Sleet Storm: whoever fails one of the saves there, now or a turn later, loses its Concentration.
 * Looking ahead doesn't see it, because the board doesn't know what an enemy keeps up.
 */
export function brokenWorth({ me, profile }, does, target) {
  if (!(does.breaks || does.loses) || !(target.concentrating || target.id === me.id)) return 0;
  // World-Shaking Movement gives no save.
  const chance = does.loses ? 1 : failChance(does.dc, saveOf(target, does.ability));
  return (profile.priorities.control / 3) * (1 - (1 - chance) ** 2) * 1.5 * HELD;
}
/** The part of that which looking ahead sees for itself, so that it isn't counted twice. */
export const seenAhead = (scene, does, target) => (scene.me.concentrating ? letsGo(scene, does, target) * Math.max(0, keptWorth(scene) - leastHeld(scene)) : 0);
/** How likely this is to end what one concentrates on: a curse only when it takes hold of someone else (a test rule). */
function letsGo({ me }, does, target) {
  if (!does.holdsCurse || !target) return does.concentration ? 1 : 0;
  if (me.concentrating === 'Curses' && target.cursedBy.includes(me.id)) return 0;
  const chance = failChance(does.dc, saveOf(target, does.ability));
  return does.dire ? 1 - (1 - chance) ** 2 : chance;
}
/** What a curse costs by ending her Concentration on something else. What a spell costs is in `price()`. */
export const curseCost = (scene, does, target) => (does.holdsCurse && scene.me.concentrating ? letsGo(scene, does, target) * heldWorth(scene) : 0);

const strikeWorth = ({ bonus, damage }) => (clamp(1, 8 + bonus, 19) / 20) * damage;

/** What someone fights with, for the powers of magic items. The attacks of a stat block don't say which are weapons. */
const armsOf = ({ strikes = [] }) => (strikes.some(({ weapon }) => weapon) ? strikes.filter(({ weapon }) => weapon) : strikes.filter(({ unarmed }) => !unarmed));

/** What the magic items of one's own do for the turns after this one (item-options.js). */
function itemWorth(scene, does, target) {
  const { me, standing, profile: { priorities } } = scene;
  if (target.down || !standing.length) return 0;
  const kill = priorities.kill / 3;
  let sum = 0;
  const { boost } = does;
  if (boost && !(boost.own && target !== me)) {
    const { weapons, hit, melee, once, brief, typed, thrown } = boost;
    const isWasted = typed && standing.every((x) => x.shrugs?.includes(typed.type));
    const damage = boost.damage - (isWasted ? 0.7 * typed.damage : 0);
    const best = (list) => Math.max(0, ...list.map(strikeWorth));
    const able = armsOf(target).filter((s) => (!weapons || weapons.includes(s.name)) && (!melee || s.melee));
    const raised = best(able.map((s) => ({ bonus: s.bonus + hit, damage: s.damage + damage })));
    // Flames on a sword only count when that sword then does more than anything else in its hands.
    const gain = damage < 0 ? raised - best(able) : Math.max(0, raised - best(target.strikes));
    sum += kill * gain * (once ? 1 : target.attacksPerAction * (brief ? 1 : TURNS));
    // Nobody to get at on foot, and a spear to throw at them.
    const out = (x) => x.space.altitude >= 10 || x.near > target.speed + 5;
    if (thrown && standing.every(out) && standing.some((x) => x.near <= target.speed + 20)) {
      sum += kill * target.attacksPerAction * Math.max(0, raised - best(target.strikes.filter((s) => !s.melee)));
    }
  }
  if (target !== me) return sum;
  const own = worth({ power: Math.max(me.power, 4) });
  if (does.summons?.length) {
    const comes = does.summons.reduce((all, looks) => all + STRANGERS[looks].power * TURNS * 0.6, 0);
    sum += kill * Math.min(comes, 0.6 * standing.reduce((all, x) => all + worth(x), 0));
  }
  // A spell slot that comes back is worth most of what one costs.
  if (does.restores) sum += 0.8 * price(scene, { level: does.restores });
  const best = bestWeapon({ strikes: armsOf(me).map((s) => ({ ...s, weapon: true })) });
  const near = Math.min(...standing.map((x) => x.near));
  if (does.flies && !me.flies && best?.melee && standing.every((x) => x.space.altitude >= 10)) sum += 0.5 * own;
  if (does.hastens && best?.melee && near > me.speed + 5) sum += 0.15 * own;
  if (does.reveals && standing.some((x) => has(x, 'invisible') || x.seen === false)) sum += 0.25 * own;
  return sum;
}

/**
 * How easy the fight looks, from 1 to 4: the Hit Points of its own side against the damage the enemies
 * may do. Withering takes Hit Points for up to three Long Rests, so it is for a fight that needs it (P35).
 */
export function easeOf({ friends, standing }) {
  const threat = standing.reduce((sum, x) => sum + x.power, 0) * TURNS;
  return clamp(1, friends.reduce((sum, x) => sum + x.left, 0) / Math.max(1, threat), 4);
}

/** What a Pact Magic slot costs, whatever its level: as much as a slot of this level that comes back with a Long Rest. */
const PACT_SLOT = 1.5;

/** What a use of something with a limit costs. A profile that spends freely hardly minds. */
export function price(scene, { level = 0, above = 0, limited = false, concentration = false, share, backfires = 0, withers = 0, points = false, pactSlot = false, charge, pays = 0 }) {
  const { spending } = scene.profile;
  const each = 5 * (1.1 - spending);
  // A higher slot than a spell needs could have been a better spell. One Focus Point of many is
  // cheap: `share` is the part of what is left.
  // A spell cast with Focus Points takes no slot, whatever its level.
  // Above level 5 there are few slots, and few spells that need them, so each level adds less (P27).
  // A Warlock's slots are all of the same level, and come back with a Short Rest (page 70).
  const slot = pactSlot ? PACT_SLOT : Math.min(level, 5) + 0.4 * Math.max(0, level - 5);
  // Charges of an item come back with the dawn, so they are cheaper than a slot for the same spell.
  // The last ones are dearer, and most of all the very last when the item may break. A scroll is gone
  // for good. An animal's running charge is only a number of feet, and costs nothing.
  const charges = charge?.level ? charge.level * each * (charge.gone ? 1.5 : charge.last ? 1.1 : 0.5 * Math.min(1.5, 0.5 + charge.share)) : 0;
  return charges + (points ? 0 : slot + (pactSlot ? 0 : above)) * each + (limited || share !== undefined ? 0.6 * each * Math.min(1, 2.5 * (share ?? 1)) : 0) + (concentration && scene.me.concentrating ? heldWorth(scene) : 0) + (backfires ? harm(scene, backfires) : 0) + (pays ? harm(scene, pays) * (pays >= scene.me.left ? 3 : 1) : 0) + (withers ? (3 + 2 * withers) * each * easeOf(scene) : 0);
}

/** What anyone knows of a Construct: it doesn't sleep, breathe, feel or fear. */
const CONSTRUCT = { damage: ['poison', 'psychic'], conditions: ['charmed', 'frightened', 'paralyzed', 'petrified', 'poisoned'] };
const noticesKind = ({ profile }) => profile.cunning >= 0.25;
/** Whether a creature is taken to be safe from what a save would do to it, by its kind. */
export const looksImmune = (scene, does, { kind, friend, immuneTo }) =>
  // Hunter's Lore tells for sure.
  (!friend && immuneTo?.length > 0 && does.conditions?.length > 0 && does.conditions.every(({ condition }) => immuneTo.includes(condition))) ||
  !friend && noticesKind(scene) && Boolean(does.sleepless ? kind.startsWith('construct') || kind.startsWith('undead')
    : does.conditions?.length && kind.startsWith('construct') && does.conditions.every(({ condition }) => CONSTRUCT.conditions.includes(condition)));
/** What a creature that isn't Humanoid burns, freezes or shocks others with, it seldom minds itself (P28). */
const OWN_ELEMENT = ['acid', 'cold', 'fire', 'lightning'];
/** How much of the damage gets through, from what has been seen and what is known of its kind. */
export function getsThrough(scene, { damage: { types }, choices }, target) {
  const knows = (type) => target.shrugs?.includes(type) || (noticesKind(scene) && target.kind.startsWith('construct') && CONSTRUCT.damage.includes(type));
  if ((choices ?? types).some((type) => target.weakTo?.includes(type))) return 2;
  // Whoever chooses the damage type takes one that works.
  if (choices) return choices.every((type) => target.stops?.includes(type)) ? 0 : choices.every(knows) ? 0.3 : 1;
  // What did nothing at all to it, or to another of its kind, never will.
  if (types.length > 0 && types.every((type) => target.stops?.includes(type))) return 0;
  if (types.length > 0 && types.every(knows)) return 0.3;
  const own = (type) => !target.friend && noticesKind(scene) && OWN_ELEMENT.includes(type) && target.deals?.[type] > 0 && !target.takes?.includes(type) && !target.kind.startsWith('humanoid');
  return types.length > 0 && types.every((type) => knows(type) || own(type)) ? 0.5 : 1;
}

/** Whether this would stop the wounds of a creature from closing, which they still would by themselves. */
export const burns = (scene, { damage: { types }, choices }, { friend, regrows }) => !friend && Boolean(regrows) && !regrows.stopped && scene.profile.cunning >= 0.25
  && (choices ?? types).some((type) => regrows.stoppedBy.includes(type));

/** What a weapon does more against a kind of creature, as a Dragon Slayer does. Anyone can see what it is. */
const againstKind = (scene, { against = [] }, { kind }) => against.reduce((sum, { versus, spares, damage }) => {
  const is = (types) => types.some((type) => kind.startsWith(type.toLowerCase()));
  return sum + ((versus.length ? noticesKind(scene) && is(versus) : !is(spares)) ? damage : 0);
}, 0);
/** The damage type to choose: the first that hasn't been seen to do less. */
export const typeFor = ({ choices }, { shrugs = [] }) => choices.find((type) => !shrugs.includes(type)) ?? choices[0];

/** Average damage of one hit or one failed save. */
const full = ({ dice, flat }) => dice + flat;

/** What a stat block's attack does more on someone it has Grappled, after a charge, or once hurt. */
function caseDamage({ me }, { damage: { cases }, charge }, target) {
  if (!cases) return 0;
  const { near } = target;
  const is = {
    grappled: has(target, 'grappled'), bloodied: me.bloodied, target_bloodied: target.bloodied,
    // It has come running, or has the room to.
    charge: me.moved >= charge || (near >= charge + 5 && near <= me.speed + 5),
  };
  return Object.entries(cases).reduce((sum, [name, damage]) => sum + (is[name] ? damage : 0), 0);
}

/** The average damage of one attack, with the chance to miss and to hit critically. */
function strikeDamage(scene, does, target, mode, cover) {
  const { me } = scene;
  const marked = me.quarry.find(({ on, attack }) => on === target.id && (!attack || attack === does.attack))?.damage ?? 0;
  const chance = hitChance(does.bonus, target.ac + cover, mode);
  const more = (mode > 0 ? does.damage.withAdvantage ?? 0 : 0) + (hunts(me, target) ? does.damage.onCursed ?? 0 : 0) + caseDamage(scene, does, target);
  const boosted = me.boosted?.reduce((sum, { feet, damage }) => sum + (target.near <= feet ? damage : 0), 0) ?? 0;
  return chance * (full(does.damage) + more + boosted + againstKind(scene, does.damage, target)) + critChance(does.critical ?? 20, mode) * (does.damage.dice + more + boosted) + chance * marked + (1 - chance) * (does.onMiss ?? 0);
}

/**
 * Whether an enemy will stay up long enough for it to matter that it is held, from 0 to 1. One that
 * is all but dropped by the next attack that costs nothing isn't worth a spell. Nor is one that is hurt
 * already, when the friends who can get at it would finish it before its turn.
 */
function outlasts(scene, target) {
  const { left } = target;
  scene.usual ??= Math.max(0, ...scene.view.can
    .filter(({ does }) => !does.level && !does.limited && !does.area && does.roll !== 'none')
    .map(({ kind, does }) => (full(does.damage) * (does.times ?? 1) * (kind === 'attack' ? scene.me.attacksPerAction : 1))));
  const together = target.damage > 0 && target.space ? 0.75 * othersFor(scene, target).reduce((sum, { power }) => sum + power, 0) : 0;
  const usual = Math.max(scene.usual, together);
  return usual ? clamp(0.1, left / usual, 1) : 1;
}

/** What the familiar or the mephit that goes along with a curse does to its target, whether or not the curse lands (Witch 2.0). */
export function sentDamage(scene, { sends }, target, lands) {
  const sent = sends?.[target.id];
  if (!sent?.near) return 0;
  const cursed = target.cursedBy.includes(scene.me.id) ? 1 : lands;
  return Math.max(0, ...sent.does.map((does) => {
    const { onCursed = 0 } = does.damage;
    if (does.roll === 'save') return full(does.damage) * (1 + failChance(does.dc, saveOf(target, does.ability))) / 2;
    const plain = hitChance(does.bonus, target.ac) * full(does.damage);
    return (does.times ?? 1) * (onCursed ? cursed * hitChance(does.bonus, target.ac, 1) * (full(does.damage) + onCursed) + (1 - cursed) * plain : plain);
  }));
}

const careFor = ({ me, profile: { priorities, teamwork } }, x) => ((x === me ? priorities.survive : priorities.heal * (0.5 + teamwork)) / 3) * returns(me, x);
/** The best that a spell ends for a friend: what the condition takes from its next turns. A curse goes on for longer. */
function endsWorth(scene, { removes }, target) {
  const worst = Math.max(0, ...removes.filter((id) => suffers(target, id)).map((id) => (id === 'curse' ? 0.8 : HOLDS[id] ?? 0)));
  return careFor(scene, target) * worst * 1.5 * Math.max(target.power, 4);
}
/** The part of that which comes after the two rounds that looking ahead plays: a curse doesn't wear off. */
export const endsLater = (scene, does, target) => (target.friend && does.removes?.includes('curse') && suffers(target, 'curse') ? 0.5 * endsWorth(scene, does, target) : 0);

/** What holding an enemy with a spell loses because it will soon drop. Looking ahead sees the hold, and not that friends finish the wounded first. */
export function wasted(scene, does, target) {
  // Its friends go on to hurt the last one left, and that ends a Hypnotic Pattern.
  const dazes = does.conditions?.some(({ condition, ends_on_damage: fragile }) => condition === 'incapacitated' && fragile);
  if (dazes && !target.friend && scene.standing.length === 1 && othersFor(scene, target).length) {
    const chance = does.roll === 'save' ? failChance(does.dc, saveOf(target, does.ability)) : 1;
    return 0.7 * (scene.profile.priorities.control / 3) * conditionWorth(target, does.conditions, chance, 0) * wanted(scene, target);
  }
  if (target.friend || !does.level || !(does.conditions || does.commands) || !(target.damage > 0) || full(does.damage)) return 0;
  const chance = does.roll === 'save' ? failChance(does.dc, saveOf(target, does.ability)) : 1;
  const held = does.commands ? 1.1 * chance * target.power : conditionWorth(target, does.conditions, chance, scene.standing.length - 1);
  return (1 - outlasts(scene, target)) * (scene.profile.priorities.control / 3) * held * wanted(scene, target);
}

/** What a hit brings with it, such as a Cunning Strike's save against Prone (`also` in martial.js). */
function alsoWorth(scene, also, target) {
  let sum = 0;
  for (const { id, dc, conditions, stops = 0, modifiers, marks, later, most = Infinity } of also) {
    if (target.size > most) continue;
    if (id === 'poison' && noticesKind(scene) && target.kind.startsWith('construct')) continue;
    const chance = dc ? failChance(dc, target.save ?? 1) : 1;
    const able = conditions?.filter(({ charge = 0 }) => target.near >= charge || scene.me.moved >= charge);
    sum += able ? conditionWorth(target, able, chance) : stops * target.power * chance;
    if (modifiers) sum += chance * modifierWorth(target, modifiers, worth(target));
    if (marks?.includes('advantage_against')) sum += 0.1 * chance * worth(target);
    if (later) sum += chance * shareLost(later, target.left, target.max) * worth(target);
  }
  return sum;
}

/** What the conditions a spell keeps on a creature are worth to it. */
const holding = (x, conditions = []) => (x ? Math.max(0, ...conditions.map((id) => HOLDS[id] ?? 0)) * 1.5 * Math.max(x.power, 4) : 0);

/** A witch's familiar comes back after the fight, so its friends spend less on keeping it up (P35). */
export const returns = (me, x) => (x.friend && x !== me && x.huntsFor ? 0.4 : 1);

/** Whether a creature is under this spell already. */
const again = ({ lays }, { under }) => lays !== undefined && Boolean(under?.includes(lays));

/**
 * What ending spells is worth: those the other side cast count for it, and one's own against it. A
 * spell that holds someone costs it its turns for as long as it lasts.
 */
function dispelWorth({ me }, { dispels, level }, counts, held = null) {
  return dispels.reduce((sum, spell) => {
    const chance = spell.level <= level ? 1 : Math.max(0.05, (15 - spell.level) / 20);
    return sum + (counts(spell.side) ? 1 : spell.side === me.side ? -1 : 0) * chance * (4 * (spell.level + 1) + holding(held, spell.conditions));
  }, 0);
}

/** Creatures of these kinds are sent home by Divine Word, whatever their Hit Points (SRD page 125). */
const FROM_AFAR = ['celestial', 'elemental', 'fey', 'fiend'];
/** What a Power Word or Divine Word does, by the Hit Points the target is thought to have left. */
function heeded(does, { left, kind }) {
  const { word, most, damage = 0 } = does.heeds;
  const falls = { ...does, damage: { dice: 0, flat: left, types: [] } };
  if (word === 'dies') return left <= most ? falls : { ...does, damage: { dice: damage, flat: 0, types: ['psychic'] } };
  if (word === 'stunned') return left <= most ? { ...does, conditions: [{ condition: 'stunned', repeat_save: true }] } : does;
  if (left <= 20) return falls;
  if (FROM_AFAR.some((type) => kind.startsWith(type))) return { ...does, conditions: [{ condition: 'gone' }] };
  const condition = left <= 30 ? 'stunned' : left <= 40 ? 'blinded' : left <= 50 ? 'deafened' : null;
  return { ...does, conditions: condition ? [{ condition }] : [] };
}

/**
 * What one use is worth against one target, before its price and before the profile's rules.
 * @param {object} does from effectOf (src/rules/effects.js)
 * @param {{ mode?: number, cover?: number, attacks?: number }} how
 */
export function worthOn(scene, given, target, { mode = 0, cover = 0, attacks = 1 } = {}) {
  // With few Hit Points left, something else happens instead of the damage (Nightmare).
  // A scroll that is hard to read may do nothing at all.
  if (given.works < 1) return given.works * worthOn(scene, { ...given, works: 1 }, target, { mode, cover, attacks });
  const { below } = given;
  // Weird Words reach a Pale Lurker as a Humanoid, with Disadvantage, and their Psychic damage doubles (P38).
  if (given.words && target.minds?.words) {
    const { creatureTypes: _, words: __, damage, ...rest } = given;
    const twice = damage && { ...damage, dice: 2 * damage.dice, flat: 2 * damage.flat };
    return worthOn(scene, { ...rest, ...(twice ? { damage: twice } : {}), dire: true }, target, { mode, cover, attacks });
  }
  const does = given.heeds && !target.friend ? heeded(given, target)
    : below && !target.friend && target.left <= below.hp ? { ...given, damage: { ...given.damage, dice: 0, flat: 0 }, ...below } : given;
  const { priorities, teamwork } = scene.profile;
  const { me } = scene;
  if (does.creatureTypes && !does.creatureTypes.some((type) => target.kind.startsWith(type))) return 0;
  if (target.friend) {
    // A second Potion of Speed does nothing that the first doesn't already do.
    if (does.name && target.under?.includes(does.name)) return 0;
    const care = careFor(scene, target);
    let sum = 0;
    if (does.heal && target.left < target.max) {
      const from = target.left / target.max;
      const to = Math.min(1, from + does.heal / target.max);
      // Waking someone gives back all their turns, a scratch hardly matters. The Hit Points up to a
      // quarter are worth the most, and those above half the least (P28).
      const part = (low, high) => Math.max(0, Math.min(to, high) - Math.max(from, low));
      sum += care * Math.max(target.power, 4) * TURNS * (target.down ? 0.75 + 0.4 * (to - from) : 1.6 * part(0, 0.25) + 1.3 * part(0.25, 0.5) + 0.3 * part(0.5, 1));
    }
    if (does.temporary > target.temporary && !target.down) sum += care * Math.max(target.power, 4) * TURNS * 0.3 * (does.temporary - target.temporary) / target.max;
    if (does.removes) sum += endsWorth(scene, does, target);
    if (does.cures) sum += care * Math.max(0, ...does.cures.filter((id) => has(target, id)).map((id) => HOLDS[id] ?? 0)) * 1.5 * Math.max(target.power, 4);
    sum += itemWorth(scene, does, target);
    if (does.revives && target.dead) sum += care * 0.9 * Math.max(target.power, 4) * TURNS;
    if ((does.wards || does.hides) && !target.down) {
      // Worth more to whoever is likely to fall soon.
      const guard = (target === me ? priorities.survive : priorities.protect * (0.5 + teamwork)) / 3;
      const risk = Math.min(1, dangerAt(scene, target, target.space) / Math.max(1, target.left));
      if (does.wards && !target.warded) sum += guard * 0.5 * risk * worth({ power: Math.max(target.power, 4) });
      if (does.hides && !has(target, 'invisible')) sum += guard * 0.3 * risk * worth({ power: Math.max(target.power, 4) });
    }
    // Greater Invisibility lasts, whatever it does (page 137).
    if (does.unseen && !target.down && !has(target, 'invisible')) {
      sum += 0.2 * 1.6 * (((target === me ? priorities.survive : priorities.protect * (0.5 + teamwork)) / 3) * 1.5 * dangerAt(scene, target, target.space) + (priorities.kill / 3) * (0.5 + teamwork) * worth(target));
    }
    // Conjure Minor Elementals: more damage from each hit of the turns after this one.
    if (does.boosts && scene.standing.some(({ near }) => near <= 30) && !again(does, target)) sum += (priorities.kill / 3) * 0.6 * does.boosts * (TURNS - 1);
    if (does.dispels) sum += dispelWorth(scene, does, (side) => side !== me.side, target) * (0.5 + teamwork);
    // Flame Blade, Dragon's Breath: what it does with that on its turns, over what it does anyway.
    if (does.arms && !target.down && !again(does, target)) sum += 0.6 * (priorities.kill / 3) * Math.max(0, does.arms - target.power) * TURNS;
    // An image between it and the enemy: whoever can't see it attacks with Disadvantage.
    if (does.veils && !target.down) sum += ((target === me ? priorities.survive : priorities.protect) / 3) * 0.2 * 1.6 * does.veils * dangerAt(scene, target, target.space);
    // To move it from one friend who fights to another wins nothing (P28).
    if (does.weaponBonus && !target.down && !again(does, target) && !scene.friends.some(({ id, down }) => !down && does.endsOn?.includes(id))) {
      const { damage = 0 } = bestWeapon(target) ?? {};
      sum += (priorities.kill / 3) * does.weaponBonus * (0.05 * damage + 0.6) * (damage ? target.attacksPerAction * TURNS : 0);
    }
    // Nature's Sanctuary: Half Cover.
    if (does.shelters && !target.down) {
      const guard = (target === me ? priorities.survive : priorities.protect * (0.5 + teamwork)) / 3;
      sum += guard * modifierWorth(target, [{ ac: 2 }], dangerAt(scene, target, target.space) * 1.5);
    }
    // Shillelagh: what the better weapon adds to its turns.
    if (does.strike) sum += (priorities.kill / 3) * Math.max(0, struck(does.strike, target.attacksPerAction) - ownPower(target)) * TURNS * 0.8;
    // Giant Insect: one more on its side, for as long as it and the spell last.
    if (does.summons && !Array.isArray(does.summons)) sum += (priorities.kill / 3) * struck(does.summons, does.summons.attacks) * TURNS * 0.8;
    // A Healing Draught that is boiled over heals nobody, and there may be several who need it (P36).
    if (does.denies) sum -= [...new Set([me, ...scene.friends])].reduce((all, x) => all + (x.dead || x.summoned ? 0 : worthOn(scene, { roll: 'none', damage: does.damage, heal: does.denies }, x)), 0);
    // Antilife Shell: nobody who lives comes close.
    if (does.shell && scene.standing.length) {
      const kept = scene.standing.filter(({ kind }) => !does.shell.except.some((type) => kind.startsWith(type))).length / scene.standing.length;
      const risk = Math.min(1, dangerAt(scene, target, target.space) / Math.max(1, target.left));
      sum += (priorities.survive / 3) * 0.6 * kept * risk * worth({ power: Math.max(target.power, 4) });
    }
    // The same spell twice doesn't add up (page 106). Its own Sanctuary would end with its next attack or spell, so it is for the end of a turn.
    const helps = again(does, target) ? [] : (does.modifiers ?? []).filter(({ on = 'target', sanctuary }) => on === 'target' && !(sanctuary && target === me && !me.used.action));
    if (helps.length && !target.down && does.roll === 'none') {
      const guard = (target === me ? priorities.survive : priorities.protect * (0.5 + teamwork)) / 3;
      sum += guard * modifierWorth(target, helps, dangerAt(scene, target, target.space) * 1.5, scene.standing);
      // A Fleetfoot Tonic, and not a spell that costs a slot and an action.
      if (!does.level) for (const { speed } of helps) if (speed > 0) sum += hasteWorth(scene, target, speed);
    }
    return sum;
  }
  if (does.dispels) return dispelWorth(scene, does, (side) => side === target.side, target);
  if (target.down && burns(scene, does, target)) {
    const lands = does.roll === 'attack' ? hitChance(does.bonus, target.ac + cover, mode) : does.roll === 'save' && !does.half ? failChance(does.dc, saveOf(target, does.ability)) : 1;
    return (priorities.kill / 3) * lands * worth(target);
  }
  if (target.down) return shareLost(full(does.damage), 5, 5) * 2;

  if (looksImmune(scene, does, target)) return 0;
  // A familiar's Help: Advantage on the next attack that someone makes against it.
  if (does.aids) {
    const strikes = scene.friends.filter((x) => x !== me && !x.down && x.space && !x.helper).map(({ power, attacksPerAction }) => power / Math.max(1, attacksPerAction));
    return strikes.length ? 0.35 * Math.max(...strikes) * wanted(scene, target) : 0;
  }
  const dulls = getsThrough(scene, does, target);
  const save = saveOf(target, does.ability);
  let chance = 1;
  let expected = 0;
  if (does.roll === 'attack') {
    // A Brutal Strike gives up its Advantage (page 29).
    const now = does.forgoes && mode > 0 ? 0 : mode;
    chance = hitChance(does.bonus, target.ac + cover, now);
    expected = strikeDamage(scene, does, target, now, cover);
    // What comes once a turn is only in the first of its attacks.
    if (attacks > 1 && does.rest) {
      expected += (attacks - 1) * strikeDamage(scene, does.rest, target, mode, cover);
      attacks = 1;
    }
  } else if (does.roll === 'save') {
    chance = failChance(does.dc, save + (does.ability === 'dex' ? cover : 0));
    if (does.wary) chance **= 2;
    // Baleful: a creature has Disadvantage on the first save against each curse (P36).
    if (does.dire) chance = 1 - (1 - chance) ** 2;
    expected = full(does.damage) * (chance + (does.half ? (1 - chance) / 2 : 0));
    // The fissure of a talisman swallows whoever fails, and only hurts the others.
    if (does.slays) expected = chance * target.left + (1 - chance) * full(does.damage);
  } else expected = full(does.damage);
  expected *= attacks * (does.times ?? 1) * dulls * (does.waits ? 0.7 : 1);
  // A wound, a stomach or a fire goes on hurting (P31).
  if (does.later) expected += does.later * chance * dulls;
  if (does.starts) expected += does.starts * dulls;
  // Pins and Needles: once the doll is bound, a pin on each later turn as well, as with Heat Metal.
  if (does.pins) expected += 0.6 * (TURNS - 1) * chance * does.pins * dulls;
  // Festering Hex: again with each failed save, as long as they go on failing. Ripening needs another of her curses.
  // Witch 2.0: whoever carries as many curses as it can only trades one for another, for the bite.
  const trades = Boolean(does.full?.includes(target.id));
  if (does.festers && !trades) {
    const again = failChance(does.dc, save);
    expected += does.festers.reduce((all, hurts, i) => all + chance * again ** (does.sooner ? i : i + 1) * hurts, 0) * dulls;
  }
  expected += sentDamage(scene, does, target, chance);
  if (does.ripens && target.cursedBy.includes(me.id)) expected += chance * does.ripens * dulls;
  // Catchy Tune: when it sticks, it goes on to the enemies beside this one, two more at most.
  if (does.jumps && target.space) {
    const near = scene.standing.filter((x) => x !== target && x.space && distance(scene.grid, x.space, target.space) <= 30).length;
    expected += [chance, chance ** 2].slice(0, near).reduce((all, comes) => all + 0.75 * comes * full(does.damage), 0) * dulls;
  }
  // Dissonant Whispers: whoever fails runs, past the strikes of everyone beside it.
  if (does.bolts && target.space) {
    const strikers = scene.friends.filter((x) => !x.down && x.space && distance(scene.grid, x.space, target.space) <= 5);
    expected += chance * strikers.reduce((all, x) => all + 0.6 * Math.max(0, ...x.strikes.filter(({ melee }) => melee).map(({ damage }) => damage)), 0);
  }
  // Envenom Weapons: with each failed save against the poison, now and at the end of its turns.
  const venom = does.also?.find(({ hurts }) => hurts);
  if (venom) {
    const fails = failChance(venom.dc, save);
    expected += chance * venom.hurts * (fails + fails ** 2 + fails ** 3);
  }
  // Phantasmal Killer hurts again with every failed save.
  if (does.modifiers?.some(({ repeat_hurts: again }) => again)) expected += full(does.damage) * dulls * (chance ** 2 + chance ** 3);
  // Call Lightning, Heat Metal, Conjure Animals: again on later turns, instead of an attack or with it.
  if (does.keeps) expected += 0.6 * (TURNS - 1) * (does.keeps === 'action' ? Math.max(0, expected - me.power) : expected);

  const { left, max } = target;
  // All or nothing: a chance to drop it is worth more than the same damage spread out.
  const lost = does.slays && does.roll === 'save'
    ? chance * shareLost(left, left, max) + (1 - chance) * shareLost(full(does.damage), left, max)
    : shareLost(expected, left, max);
  let sum = (priorities.kill / 3) * lost * worth(target);
  // Fire keeps a troll from closing its wounds, and from getting up again.
  if (expected > 0 && burns(scene, does, target)) {
    sum += (priorities.kill / 3) * chance * (shareLost(target.regrows.amount, left, max) + (expected >= left ? 0.5 : 0)) * worth(target);
  }
  // When two ways should both be enough, the harder hit is the safer one.
  sum += 0.01 * expected;
  const control = priorities.control / 3;
  if (does.conditions && !trades) sum += control * conditionWorth(target, does.conditions, chance, scene.standing.length - 1) * (does.level ? outlasts(scene, target) : 1);
  sum += brokenWorth(scene, does, target);
  // A scratch would only wake it.
  if (target.wakes && expected > 0 && expected < left) sum -= chance * HOLDS.unconscious * target.power * (comesFirst(scene, target) ? 1 - strengthOf(scene, expected, target) : 1);
  // Whoever is paralyzed as well stays helpless when the laughing stops (P28).
  if (target.rouses && !has(target, 'paralyzed', 'stunned', 'petrified') && expected > 0 && expected < left) sum -= control * rousedWorth(scene, does, target, { chance, expected, attacks });
  // Whoever a Hypnotic Pattern holds can wait, as long as someone else is still fighting.
  if (target.dazed && expected > 0 && expected < left && !comesFirst(scene, target) && scene.standing.some(({ dazed, wakes }) => !dazed && !wakes)) sum -= chance * HOLDS.incapacitated * target.power;
  if (does.also) {
    // It only matters for someone the hit itself doesn't drop.
    const stays = clamp(0, 2 * (1.25 - full(does.damage) * dulls / left), 1);
    sum += control * chance * stays * alsoWorth(scene, does.also, target);
  }
  // A Command takes one whole turn.
  if (does.commands && !has(target, ...IDLE)) sum += control * chance * 1.1 * target.power * outlasts(scene, target);
  const hinders = again(does, target) ? [] : (does.modifiers ?? []).filter(({ on = 'target' }) => on !== 'saved' && (on !== 'target' || does.roll !== 'none'));
  // Ray of Enfeeblement does something to whoever saves, too.
  const least = again(does, target) ? [] : (does.modifiers ?? []).filter(({ on }) => on === 'saved');
  if (least.length) sum += control * (1 - chance) * modifierWorth(target, least, worth(target));
  // Charm Person and Suggestion take someone out of the fight, as long as nobody hurts it.
  const charm = hinders.find(({ charmed }) => charmed && charmed !== 'charmer');
  // One charm for another is only a gain when it is on someone much worse.
  const quiet = (id) => scene.standing.some((x) => x.id === id && x.tamed && worth(x) >= chance * worth(target));
  const swaps = does.letsGo?.some(quiet) || (does.concentration && (me.keeps ?? []).some(({ on, modifier }) => modifier?.charmed && quiet(on)));
  // Friends go on to hurt the last one left, and that ends the charm (P28).
  if (charm && !target.tamed && !swaps) sum += control * chance * CHARMED[charm.charmed] * worth(target) * (target.damage > 0 ? 0.8 : 1) * (scene.standing.length > 1 || !scene.friends.some((x) => x !== me && !x.down) ? 1 : 0.3);
  // Dominate Person: out of the fight, and in it on the other side.
  if (does.dominates) sum += control * chance * 1.5 * worth(target);
  // Gust of Wind: whoever has to walk back loses some of its attacks.
  // Grasping Vine: worth something when it comes to someone who can strike it there (P35).
  if (does.drags && target.near > 5) sum += control * chance * 0.15 * target.power;
  // Crown of Madness: its action goes to a blow against its own side.
  if (does.crowns && scene.standing.some((x) => x !== target && distance(scene.grid, x.space, target.space) <= 10)) sum += control * chance * 1.2 * target.power;
  if (does.pushes && target.near <= 15) sum += control * chance * (does.pushes / 50) * target.power;
  // Whoever saves again at the end of each turn, as against Slow, is free of it before long. Against
  // Fear it only saves out of its caster's sight.
  const goesOn = (1 + chance + chance * chance) / TURNS;
  for (const m of hinders) sum += control * chance * (m.repeat_save && !m.flees ? goesOn : 1) * modifierWorth(target, [m], worth(target));
  if (does.marks?.includes('advantage_against')) sum += 0.1 * chance * worth(target);
  // Faerie Fire: every attack on it has Advantage, and not only the next one.
  if (does.marks?.includes('outlined') && !target.opened) sum += OUTLINED * chance * worth(target);
  // Marked Fate costs nothing, so it goes on whoever matters most.
  if (does.marks?.includes('fated')) sum += 0.05 * worth(target);
  // One mark is enough while whoever has it is still up.
  if (does.mark && !scene.standing.some(({ id }) => me.quarry.some(({ on }) => on === id))) {
    const hits = 0.65 * TURNS * Math.max(1, me.attacksPerAction);
    sum += (priorities.kill / 3) * shareLost(does.mark * hits, left, max) * worth(target);
  }
  // Any damage ends the charm that keeps it out of the fight, while there are others to go for.
  const freed = target.tamed && expected > 0 && scene.profile.cunning >= 0.25 && !onlyHeld(scene) && scene.standing.some((x) => !x.tamed) ? chance * CHARMED.friend * worth(target) * (1 - shareLost(expected, left, max)) : 0;
  // `gains` is what a hit does for itself, such as staying hidden.
  return sum * wanted(scene, target) - freed + chance * (does.gains ?? 0);
}

/**
 * Whether every enemy still up is asleep, charmed, laughing or dazed (P28). Then waiting wins nothing:
 * those who hit hard finish them one by one, and only what was summoned leaves them be.
 */
const onlyHeld = ({ me, standing }) => !me.summoned && !me.huntsFor && standing.every((x) => x.wakes || x.tamed || x.rouses || x.dazed);
/**
 * Whether this is the one to begin with when all of them are held: the one hurt the most, or else the
 * nearest to everybody. The others can sleep on until it is their turn, so nobody wakes two at once.
 */
function comesFirst(scene, target) {
  if (!onlyHeld(scene)) return false;
  scene.comesFirst ??= [...scene.standing].sort((a, b) => b.damage - a.damage || feetFromAll(scene, a) - feetFromAll(scene, b))[0].id;
  return scene.comesFirst === target.id;
}
const feetFromAll = ({ friends, grid }, x) => friends.filter(({ down, space }) => !down && space).reduce((sum, { space }) => sum + distance(grid, space, x.space), 0);
/** Friends who can act, and get at this enemy on their next turn. */
function othersFor({ me, friends, grid }, target) {
  const gets = ({ space, strikes, speed }) => strikes.some(({ melee, reach, range }) => distance(grid, space, target.space) <= (melee ? speed + reach : range));
  return friends.filter((x) => x !== me && !x.down && x.space && !x.summoned && !x.huntsFor && !has(x, ...IDLE) && gets(x));
}
/**
 * How hard a blow is, from 0 to 1, beside what a stronger friend could do to the same enemy on its
 * next turn. When there is none who can act and get at it, there is nobody to wait for.
 */
function strengthOf(scene, expected, target) {
  const better = othersFor(scene, target).filter(({ power, keeps = [] }) => power > scene.me.power && !keeps.some(({ on, condition }) => on === target.id && condition));
  return better.length ? Math.min(1, expected / Math.max(1, ...better.map(({ power }) => power))) : 1;
}

/**
 * What it costs to hurt someone who gets a new save with each blow, with Advantage (Hideous Laughter):
 * the turns it would have lost. Whoever holds it gives up a spell as well. When nobody else is left to
 * fight, those who hit the hardest go ahead, because waiting wins nothing. The others leave it be, and
 * so do a familiar and whatever else was summoned, unless it is nearly dead.
 */
function rousedWorth(scene, { roll, half, festers }, target, { chance, expected, attacks }) {
  const { me } = scene;
  const mine = (me.keeps ?? []).some(({ on, condition }) => on === target.id && condition);
  const alone = comesFirst(scene, target);
  const strength = strengthOf(scene, expected, target);
  // Half damage is damage too, and a Festering Hex hurts again and again.
  const wakes = 1 - (1 - 0.6) ** (Math.max(1, attacks) + (festers ? 1 : 0));
  return (roll === 'none' || half ? 1 : chance) * wakes * 1.5 * (mine && !(alone && !othersFor(scene, target).length) ? 1.5 : alone ? 1 - 0.9 * strength ** 2 : 1) * HOLDS.incapacitated * target.power;
}

/** What the best of its attacks is worth against whoever it would hurt most. */
export function bestBlow(scene) {
  const { me, standing } = scene;
  scene.bestBlow ??= Math.max(0, ...standing.flatMap((x) => me.strikes.map((s) => worthOn(scene, { roll: 'attack', bonus: s.bonus, critical: 20, melee: s.melee, damage: { dice: s.damage, flat: 0, types: [] } }, x))));
  return scene.bestBlow;
}

// --- places ---------------------------------------------------------------------------------------

/** The damage a creature can expect in a round when it stands in a space. */
export function dangerAt(scene, who, space) {
  // Nobody gets at someone who has burrowed, or whom a Banishment has taken off the map.
  if (!space || (space.altitude < 0 && !scene.mustMeet)) return 0;
  // When only a fight close by can end this, out of reach is no safer than beside them (P28).
  const waits = scene.mustMeet && (space.altitude < 0 || space.altitude >= 10);
  let sum = 0;
  for (const x of scene.standing) {
    if (has(x, 'paralyzed', 'stunned', 'unconscious', 'incapacitated', 'petrified')) continue;
    const feet = distance(scene.grid, space, x.space);
    // Next to it, a walk away from it, or only in range of a bow or a spell.
    const reached = feet <= 5 || (waits && feet <= 35) ? 1 : feet <= 35 ? 0.75 : feet <= 65 ? 0.45 : 0.3;
    // Up in the air it is out of reach of whoever stands on the ground, and has only that to fear
    // that flies too or shoots.
    const above = !waits && space.altitude >= 10 && !(x.altitude > 0) && feet > 5 && feet <= 35;
    sum += x.power * (above ? 0.45 : reached);
  }
  // They won't all go for the same one.
  const others = scene.friends.filter((y) => !y.down && y.space).length;
  return (sum * 1.5) / (0.5 + others);
}

/** What its own traits make of a space: the damage it will take there, and that its rolls suffer. */
export function groundHarm(scene, space) {
  const { me, grid } = scene;
  if (!me.minds) return 0;
  const { light, runningWater, water, inside } = me.minds;
  const under = space.altitude < 0;
  const ground = groundIn(grid, { ...space.position, altitude: space.altitude }, space.size);
  let damage = 0;
  if (runningWater && ground.running) damage += runningWater;
  if (water && ground.water) damage += water;
  if (inside && ground.inside) damage += inside;
  let sum = damage ? harm(scene, damage) : 0;
  const lit = light && !under && (light.light === 'sunlight' ? ground.sunlit : spaceSquares(space).some(({ x, y }) => lightAt(grid, x, y) === 'bright'));
  // Attacks with Disadvantage do about a third less.
  if (lit) sum += 0.3 * worth({ power: Math.max(me.power, 4) }) / TURNS + (light.damage ? harm(scene, light.damage) + 0.02 * light.damage : 0);
  return sum + 0.02 * damage;
}

/** Where something that flies ends up when it dies, and bursts: it falls first. */
const fallen = (space) => (space.altitude > 0 ? { ...space, altitude: 0 } : space);
/** What a friend that bursts as it dies, such as a mephit, will do to whoever stands beside it (P36). */
export function burstHarm(scene, space) {
  const { me, friends, grid, standing } = scene;
  if (!standing.length || me.summoned && me.bursts) return 0;
  const near = friends.filter((x) => x !== me && !x.down && x.space && x.bursts && distance(grid, space, fallen(x.space)) <= x.bursts.feet);
  return near.reduce((sum, { bursts: { damage } }) => sum + Math.max(harm(scene, damage), 0.3 * shareLost(damage, Math.max(1, me.left), me.max) * worth({ power: Math.max(me.power, 4) })) + (me.concentrating ? 0.25 * heldWorth(scene) : 0), 0);
}
/** The other way round: a creature that bursts keeps away from its friends when it can. */
export function burstsBeside(scene, space) {
  const { me, friends, grid, profile } = scene;
  if (!me.bursts) return 0;
  // Another mephit is no loss, but a witch's familiar is. Nearly always there is a place as good that is
  // clear of friends, so even a small blast counts for more than being a few steps nearer to the enemy.
  // For a friend who is down it is a failed death save.
  const least = 0.5 * Math.max(me.power, 4);
  return friends.filter((x) => x !== me && !x.dead && x.space && (!x.summoned || x.huntsFor) && distance(grid, fallen(space), x.space) <= me.bursts.feet)
    .reduce((sum, x) => sum + least + (0.5 + profile.teamwork) * shareLost(me.bursts.damage, Math.max(1, x.left), x.max) * worth({ power: Math.max(x.power, 4) }) + (x.concentrating ? 0.25 * HELD : 0) + (x.down ? least : 0), 0);
}

/** How little a creature minds danger. Someone fearless minds none at all. */
export const caution = ({ profile }) => (profile.priorities.survive / 3) * Math.max(0, 1.4 - 1.4 * profile.aggression);

/** What being hurt this much would take from the creature that is choosing. */
export const harm = (scene, damage, care = caution(scene)) => {
  const { me } = scene;
  return care * shareLost(damage, Math.max(1, me.left), me.max) * worth({ power: Math.max(me.power, 4) });
};

/** The feet from every square to a goal, round walls, over rough ground and through doors it can open. Kept for the map. */
const fields = new WeakMap();
export function feetTo(scene, name, goals) {
  const { ways: grid = scene.grid, me } = scene;
  if (!fields.has(grid)) fields.set(grid, new Map());
  const kept = fields.get(grid);
  const label = `${name}/${me.size}`;
  if (kept.has(label)) return kept.get(label);
  const feet = new Map(goals.map(({ x, y }) => [key(x, y), 0]));
  const waiting = [goals];
  for (let near = 0; near < waiting.length; near++) {
    for (const at of waiting[near] ?? []) {
      if (feet.get(key(at.x, at.y)) !== near * 5) continue;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const from = { x: at.x + dx, y: at.y + dy };
          if ((!dx && !dy) || from.x < 0 || from.y < 0 || from.x >= grid.width || from.y >= grid.height) continue;
          if (stepBlocked(grid, from, at, me.size)) continue;
          const far = near * 5 + stepCost(grid, from, at, me.size);
          if (far >= (feet.get(key(from.x, from.y)) ?? Infinity)) continue;
          feet.set(key(from.x, from.y), far);
          (waiting[far / 5] ??= []).push(from);
        }
      }
    }
  }
  kept.set(label, feet);
  return feet;
}

const isOpenField = (grid) => !grid.moveWalls.length && !grid.wallSquares.size && !grid.raised.size;

/** The feet a creature would still have to go from a place to stand next to an enemy. */
export function feetLeft(scene, x, at) {
  if (isOpenField(scene.ways ?? scene.grid)) return Math.max(0, distance(scene.grid, { position: at, size: scene.me.size }, x.space) - 5);
  const feet = feetTo(scene, `${x.space.position.x},${x.space.position.y},${x.size}`, spaceSquares(x.space));
  const far = feet.get(key(at.x, at.y));
  return far === undefined ? 500 : Math.max(0, far - 5);
}

// --- rules ----------------------------------------------------------------------------------------

/** What the profile's own rules add to doing something: 1,000 for "always", a little for "prefer". */
export function ruleWorth(scene, entry, target) {
  let sum = 0;
  for (const { if: when, do: deed, strength } of scene.profile.rules) {
    const { does, kind } = entry;
    const isIt = deed === 'heal' ? Boolean(does?.heal) && target?.friend
      : deed === 'attack' ? kind === 'attack'
      : deed === 'save-slots' ? kind === 'spell' && does?.level > 0
      : entry.id.split(':').includes(deed);
    if (!isIt || !CONDITIONS[when]?.(scene, target)) continue;
    sum += (deed === 'save-slots' ? -1 : 1) * (strength === 'always' ? 1000 : 5);
  }
  return sum;
}

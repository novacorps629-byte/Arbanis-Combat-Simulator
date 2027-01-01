// Looking ahead: plays the best few turns forward for two rounds, many times each, and says how
// well each of them turns out.
//
// This isn't played with the rules engine, for two reasons. The engine would use the enemies' real
// AC, Hit Points and saves, which the side doesn't know. And it takes thousands of times longer. So
// the fight is played on a small board of its own, made from what the side can see: everyone's
// place, and what they have left, how well they hit and how hard, as far as that can be told. On it
// everybody makes a quick decision, attacks someone they can get to, and rolls. Walls, cover and
// later Opportunity Attacks are left out there. The tactics have weighed walls and cover already
// (options.js).
//
// The rolls are the board's own and are the same for every turn that is compared. They never touch
// the dice of the fight, and the same situation always gives the same answer.

import { createRng, nextUint32 } from '../core/rng.js';
import { countsAgainst, isTrifle, returns, saveOf, STRANGERS, TURNS, wanted } from './score.js';

/** How often each turn is played forward: every face of a d20 comes up twice for its first roll. */
export const TRIES = 40;
/** How many times everyone gets a turn after the one that is being chosen. */
const ROUNDS = 2;

const HELPLESS = ['paralyzed', 'stunned', 'unconscious', 'petrified', 'incapacitated', 'gone', 'calm', 'tamed'];
const OPEN = ['blinded', 'paralyzed', 'petrified', 'restrained', 'stunned', 'unconscious'];
const HINDERED = ['blinded', 'frightened', 'poisoned', 'prone', 'restrained', 'manacled'];
const STUCK = ['aloft', 'grappled', 'restrained', 'paralyzed', 'stunned', 'unconscious', 'petrified', 'knotted'];

// --- the board --------------------------------------------------------------------------------------

/** What a creature does in a quick turn: how often it attacks, how well and how hard. */
function habitsOf(scene, x) {
  if (!x.own) {
    // `power` is what it does in a turn with the usual misses.
    const attacks = x.power >= 7 ? 2 : 1;
    return { attacks, bonus: x.hit, damage: x.power / 0.6 / attacks, reach: 5, range: 60, afar: 0.6 };
  }
  let best = { attacks: 1, bonus: 4, damage: 3, reach: 5, range: 0, afar: 0, worth: 0 };
  let shot = 0;
  // A familiar or a mephit of Witch 2.0 does nothing without a command.
  if (x.commanded && x !== scene.me) return { ...best, damage: 0 };
  for (const s of x.strikes) {
    const worth = (8 + s.bonus) * s.damage;
    if (!s.melee) shot = Math.max(shot, worth);
    if (worth > best.worth) best = { attacks: x.attacksPerAction, bonus: s.bonus, damage: s.damage, reach: s.melee ? Math.max(5, s.reach) : 5, range: s.melee ? 0 : s.range, afar: 1, worth, melee: s.melee };
  }
  if (!best.range && shot) Object.assign(best, { range: 60, afar: shot / best.worth });
  if (x === scene.me) {
    // Someone who casts goes on with what costs nothing.
    for (const { does } of scene.view.can) {
      if (does.level > 0 || does.limited || does.area || !(does.damage.dice + does.damage.flat)) continue;
      const damage = (does.damage.dice + does.damage.flat) * (does.times ?? 1);
      const bonus = does.roll === 'attack' ? does.bonus : does.dc - 8;
      if (does.roll !== 'none' && (8 + bonus) * damage > best.worth * (does.attack ? best.attacks : 1)) {
        best = { attacks: 1, bonus, damage, reach: does.reach ?? 5, range: does.range ?? 0, afar: 1, worth: (8 + bonus) * damage };
      }
    }
  }
  return best;
}

/** A changed roll with nothing else to it. */
const PLAIN = { by: null, rolls: ['attack'], ac: 0, against: false, once: false, shift: 0, quick: 0, copies: 0, adds: 0, more: 0, renews: 0, dodges: 0, halves: false, mode: 0, turns: 9 };
/** What a curse is taken to do, whoever laid it: Disadvantage on attack rolls. */
const CURSED = { ...PLAIN, curse: true, mode: -1 };

/** Everyone as a small set of numbers, and what each of them is worth to the one who chooses. */
export function boardOf(scene) {
  const { me, profile, view } = scene;
  const { priorities, teamwork } = profile;
  const here = [...scene.friends, ...scene.foes, ...scene.fallen].filter((x) => x.space && (!x.dead || scene.fallen.includes(x)));
  const liked = new Map(scene.standing.map((x) => [x.id, wanted(scene, x)]));
  const usual = [...liked.values()].reduce((sum, w) => sum + w, 0) / Math.max(1, liked.size);
  // What the side's own Concentration keeps up goes when that ends.
  const keeps = scene.friends.flatMap((x) => (x.keeps ?? []).map((k) => [x.id, k]));
  const pieces = here.map((x) => ({
    id: x.id,
    friend: x.friend,
    kind: x.kind,
    x: x.space.position.x + (x.size - 1) / 2,
    y: x.space.position.y + (x.size - 1) / 2,
    middle: (x.size - 1) / 2,
    left: x.down ? 0 : x.left,
    max: x.max,
    ac: x.ac,
    under: x.under ?? [],
    save: x.own ? 2 : x.save,
    saves: x.own ? undefined : x.saves,
    speed: x.own ? x.speed : 30,
    power: Math.max(x.power, x.friend ? 4 : 1),
    ...habitsOf(scene, x),
    dodging: x.dodging,
    holds: [
      ...x.conditions.map((condition) => {
        const [by, kept] = keeps.find(([, k]) => k.on === x.id && k.condition === condition) ?? [];
        return { condition, dc: kept?.dc ?? 13, repeats: !kept || kept.dc !== null, by: by ?? null, curse: Boolean(kept?.curse), turns: 9, onDamage: Boolean(x.rouses) && ['incapacitated', 'prone'].includes(condition) };
      }),
      // Charmed out of the fight, until someone hurts it.
      ...(x.tamed ? [{ condition: 'tamed', dc: 13, repeats: false, fragile: true, by: null, turns: 9 }] : []),
    ],
    mods: x.friend && x.curses ? [CURSED] : [],
    concentrates: Boolean(x.friend && x.concentrating),
    trifle: profile.cunning >= 0.25 && isTrifle(x),
    struck: 0,
    told: 0,
    lost: 0,
    marked: me.quarry.some(({ on }) => on === x.id) ? me.quarry[0].damage : 0,
    cares: !x.friend ? 0.5 + 0.5 * Math.min(4, (liked.get(x.id) ?? 0) / usual) : x === me ? priorities.survive / 3 : ((priorities.heal + priorities.protect) / 6) * (0.5 + teamwork) * returns(me, x),
  }));
  for (const [by, { on, modifier }] of keeps) {
    const p = modifier && pieces.find(({ id }) => id === on);
    if (!p) continue;
    const mod = modOf(modifier, by);
    p.mods.push(mod);
    if (modifier.flees || modifier.enclosed) p.holds.push(heldBy(modifier, by));
    const tame = p.holds.find(({ condition }) => condition === 'tamed');
    if (modifier.charmed && modifier.charmed !== 'charmer' && tame) tame.by = by;
    // A friend's AC has it in already.
    if (p.friend) p.ac -= mod.ac;
  }
  // Everybody after the one whose turn it is, round and round.
  const { order } = view;
  const now = Math.max(0, order.indexOf(view.turn));
  const next = [...order.slice(now + 1), ...order.slice(0, now + 1)];
  const at = new Map(pieces.map(({ id }, i) => [id, i]));
  // A blow at an image that passes for the ranger counts as one at the ranger.
  for (const { id, by, fools } of view.images ?? []) if (fools && at.has(by)) at.set(id, at.get(by));
  return { pieces, me: at.get(me.id), at, turns: next.filter((id) => at.has(id)).map((id) => at.get(id)), priorities };
}

const copyOf = (board) => {
  const pieces = board.pieces.map((p) => ({ ...p, holds: p.holds.length ? p.holds.map((h) => ({ ...h })) : [], mods: p.mods.length ? p.mods.map((m) => ({ ...m })) : [] }));
  return { ...board, pieces };
};

// --- dice -------------------------------------------------------------------------------------------

/**
 * The dice of one try. The first few d20s of the turn that is compared go through all faces evenly
 * over the tries, so that a turn doesn't look good by luck.
 */
function diceOf(number) {
  starts[number] ??= [createRng(number, 'ahead: the turn'), createRng(number, 'ahead: the rounds after it')];
  const [own, others] = starts[number].map((rng) => ({ ...rng }));
  let rolled = 0;
  let rng = own;
  return {
    after() { rng = others; },
    d20() {
      if (rng === own && rolled < EVEN.length) {
        const [step, start] = EVEN[rolled++];
        return ((number * step + start + Math.floor(number / 20) * 3) % 20) + 1;
      }
      return (nextUint32(rng) % 20) + 1;
    },
    /** Damage or healing around its average. */
    about: (average) => average * (0.6 + 0.8 * (nextUint32(rng) / 0x100000000)),
  };
}
const EVEN = [[7, 3], [3, 11], [9, 6], [13, 1]];
/** Where the generators of each try start. Making one takes longer than copying it. */
const starts = [];

// --- what happens on the board --------------------------------------------------------------------------

const isHeld = (p, names) => p.holds.length > 0 && p.holds.some(({ condition }) => names.includes(condition));
const feet = (a, b) => 5 * Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

function letGo(board, by) {
  for (const p of board.pieces) {
    if (p.holds.length) p.holds = p.holds.filter((h) => h.by !== by);
    if (p.mods.length) p.mods = p.mods.filter((m) => m.by !== by);
  }
}

function hurt(board, dice, p, amount) {
  if (amount <= 0) return;
  if (p.left <= 0) {
    // Any damage is a failed Death Saving Throw (page 18).
    if (p.friend) p.struck++;
    return;
  }
  // Resistance to all damage, or to the kind that this enemy side does.
  p.left -= p.mods.length && p.mods.some(({ halves }) => halves) ? amount / 2 : amount;
  if (p.holds.length) p.holds = p.holds.filter((h) => !h.fragile && !(h.onDamage && Math.max(dice.d20(), dice.d20()) + p.save >= h.dc));
  if (p.left <= 0) {
    p.left = 0;
    if (p.concentrates) letGo(board, p.id);
    p.concentrates = false;
  } else if (p.concentrates && dice.d20() + 2 < Math.max(10, amount / 2)) {
    p.concentrates = false;
    letGo(board, p.id);
  }
}

/** Dice added to or taken from a roll, and Advantage. */
function shift(p, roll) {
  let sum = 0;
  for (const m of p.mods) if (m.rolls.includes(roll) && !m.against) sum += m.shift;
  return sum;
}
function modes(p, roll) {
  let mode = 0;
  for (const m of p.mods) {
    if (!m.mode || m.against || !m.rolls.includes(roll)) continue;
    mode += m.mode;
    if (m.once) m.turns = 0;
  }
  if (p.mods.length) p.mods = p.mods.filter(({ turns }) => turns > 0);
  return mode;
}

function strike(board, dice, p, target, { bonus, damage, dice: rolled = damage * 0.7, melee, mode = 0, cover = 0, critical = 20 }) {
  let sum = mode + modes(p, 'attack');
  if (isHeld(target, OPEN)) sum += 1;
  if (isHeld(target, ['prone'])) sum += melee ? 1 : -1;
  if (isHeld(p, HINDERED)) sum -= 1;
  if (target.dodging) sum -= 1;
  if (p.eyed) {
    sum -= 1;
    p.eyed = false;
  }
  let ac = target.ac + cover;
  for (const m of target.mods) {
    ac += m.ac;
    if (m.against && m.mode && countsAgainst(m, p.kind)) sum += m.mode;
  }
  let face = dice.d20();
  if (sum) {
    const other = dice.d20();
    face = sum > 0 ? Math.max(face, other) : Math.min(face, other);
  }
  if (face !== 20 && (face === 1 || face + bonus + shift(p, 'attack') < ac)) return false;
  // Mirror Image: any d6 of 3 or more, one for each duplicate.
  const image = target.mods.find((m) => m.copies > 0);
  if (image && dice.d20() > 20 / 3 ** image.copies) {
    image.copies--;
    return false;
  }
  damage += p.mods.reduce((sum, m) => sum + m.adds, 0);
  // Fire Shield.
  if (melee) hurt(board, dice, p, target.mods.reduce((sum, m) => sum + (m.burns ?? 0), 0));
  const crit = face >= critical || (melee && isHeld(target, ['paralyzed', 'unconscious']));
  hurt(board, dice, target, dice.about(damage + (crit ? rolled : 0)) + (p.id === board.pieces[board.me].id ? target.marked : 0));
  return true;
}

/** Whether a creature fails a save. */
function fails(dice, p, { dc, ability }, cover = 0) {
  if (['str', 'dex'].includes(ability) && isHeld(p, HELPLESS)) return true;
  const mode = modes(p, 'save');
  let face = dice.d20();
  if (mode) face = mode > 0 ? Math.max(face, dice.d20()) : Math.min(face, dice.d20());
  return face + saveOf(p, ability) + shift(p, 'save') + cover < dc;
}

const averageOf = (text) => {
  const [count, sides] = text.split('d').map(Number);
  return ((count || 1) * (sides + 1)) / 2;
};

/** Puts the conditions and changed rolls of a spell on a creature. */
function lay(board, me, p, does, only) {
  const by = does.concentration || does.holdsCurse ? me.id : null;
  // A test rule: her Concentration is on the curses of one creature, and starts when one takes hold.
  if (does.holdsCurse) {
    if (me.concentrates && !p.holds.some((h) => h.curse && h.by === me.id)) letGo(board, me.id);
    me.concentrates = true;
  }
  for (const c of does.conditions ?? []) {
    if (only && !only.includes(c.condition)) continue;
    const condition = c.idles ? 'incapacitated' : c.condition;
    if (p.holds.some((h) => h.condition === condition)) continue;
    p.holds.push({
      condition: condition === 'enclosed' ? 'gone' : condition, dc: does.dc, by, repeats: Boolean(c.repeat_save), fragile: Boolean(c.ends_on_damage), dazes: Boolean(c.dazes), onDamage: Boolean(c.repeat_on_damage),
      turns: c.until ? 1 : c.rounds ?? 9, first: Boolean(c.curse), curse: Boolean(c.curse), worsens: c.worsens_to ?? null,
    });
  }
  // The same spell twice doesn't add up (page 106).
  if (does.lays && p.under.includes(does.lays)) return;
  for (const m of does.modifiers ?? []) {
    if (m.on === 'saved') continue;
    // Someone charmed leaves the fight alone until it is hurt.
    if (m.charmed && m.charmed !== 'charmer') p.holds.push({ condition: 'tamed', dc: does.dc, by, repeats: false, fragile: true, onDamage: false, turns: 9, first: false, worsens: null });
    p.mods.push(modOf(m, by, does.dc));
    // A Fleetfoot Tonic.
    if (p.friend && m.speed > 0 && !does.level) p.speed += m.speed;
    if (m.flees || m.enclosed) p.holds.push(heldBy(m, by, does.dc));
  }
  if (does.dominates) {
    p.holds.push({ condition: 'tamed', dc: does.dc, by, repeats: false, fragile: false, onDamage: true, turns: 9, first: false, worsens: null });
    board.turns = [...board.turns, board.pieces.length];
    board.pieces.push({ ...me, id: `called-${board.pieces.length}`, x: p.x, y: p.y, left: p.left, max: p.max, ac: p.ac, save: p.save, power: p.power, attacks: p.attacks, bonus: p.bonus, damage: p.damage, reach: p.reach, range: p.range, afar: p.afar, concentrates: false, under: [], holds: [], mods: [], struck: 0, told: 0, lost: 0, marked: 0, cares: 0.4 });
  }
}

/** Fear makes it run instead of fighting, and nothing reaches whoever is in a Resilient Sphere. */
const heldBy = ({ enclosed, repeat_save: repeats }, by, dc = 13) => ({ condition: enclosed ? 'gone' : 'calm', dc, by, repeats: Boolean(repeats), fragile: false, onDamage: false, turns: 9, first: false, worsens: null });

/** A changed roll or AC as the board keeps it. `by` is whose Concentration it needs, or null. */
const modOf = (m, by, dc = 0) => ({
  copies: m.duplicates ?? (m.double ? 1 : 0),
  adds: m.weapon_dice ? averageOf(m.weapon_dice.dice) * (m.weapon_dice.sign === 'subtract' ? -1 : 1) : m.weaker ? -averageOf(m.weaker) : 0,
  by, rolls: m.rolls ?? [], ac: m.ac ?? 0, against: Boolean(m.against || m.blinks), from_types: m.from_types, once: Boolean(m.once),
  shift: ((m.dice ? averageOf(m.dice) : 0) + (m.bonus ?? 0)) * (m.sign === 'subtract' ? -1 : 1),
  quick: Boolean(m.extra_action) ? 1 : m.one_attack ? -1 : 0,
  mode: m.mode === 'advantage' ? 1 : m.mode === 'disadvantage' || m.blinks ? -1 : 0,
  turns: m.until ? 2 : 9,
  halves: Boolean(m.resists?.includes('all') || m.resists?.includes('slashing') || (m.resists?.length && m.known)),
  burns: m.strikes_back ? averageOf(m.strikes_back.dice) : 0,
  strays: Boolean(m.confused),
  more: m.weapon_damage || m.melee_damage ? averageOf((m.weapon_damage ?? m.melee_damage).dice) : 0,
  renews: m.temp_hp ?? 0,
  dodges: m.forced_dodge ? dc : 0,
});

/** Someone who was called stands beside whoever called, and fights as well as one of its looks. */
function join(board, p, looks) {
  const { hp, ac, power, hit, save } = STRANGERS[looks];
  const attacks = power >= 7 ? 2 : 1;
  board.turns = [...board.turns, board.pieces.length];
  board.pieces.push({
    ...p, id: `called-${board.pieces.length}`, left: hp, max: hp, ac, under: [], save, speed: 30, power, attacks, bonus: hit, damage: power / 0.6 / attacks,
    reach: 5, range: 0, afar: 0, dodging: false, concentrates: false, holds: [], mods: [], struck: 0, told: 0, lost: 0, marked: 0, cares: 0.4,
  });
}

/** A spirit with numbers of its own, such as the Draconic Spirit. */
function call(board, p, { bonus, damage, attacks, hp }) {
  join(board, p, 3);
  Object.assign(board.pieces.at(-1), { left: hp ?? 40, max: hp ?? 40, bonus, damage, attacks, power: damage * attacks * 0.6 });
}
const unseen = (by) => ({ ...PLAIN, by });

/** One use of the turn that is being compared, as decide() would do it. */
function carryOut(board, dice, me, { use, target, targets, caught }) {
  const { entry } = use;
  if (target.parts) {
    for (const part of target.parts) carryOut(board, dice, me, { use, target: part });
    return;
  }
  const does = target.does ?? entry.does;
  if (does.works < 1 && dice.d20() > 20 * does.works) return;
  if (does.concentration) {
    if (me.concentrates) letGo(board, me.id);
    me.concentrates = true;
  }
  if (does.keeps && !me.keeps) {
    // What it does again on later turns: instead of its attacks, or as well (Call Lightning, Heat Metal).
    const usual = does.roll === 'none' ? 1 : does.half ? 0.75 : 0.5;
    const again = (usual * (does.damage.dice + does.damage.flat)) / 0.65;
    const own = me.attacks * me.damage;
    me.keeps = true;
    if (does.keeps === 'free' || again > own) Object.assign(me, { attacks: 1, damage: again + (does.keeps === 'free' ? own : 0) });
  }
  const by = does.concentration ? me.id : null;
  const ids = caught ?? (targets?.length ? targets : [target.x.id]);
  const aimed = ids.map((id) => board.pieces[board.at.get(id)]).filter(Boolean);
  const { dice: rolled, flat } = does.damage;
  const full = rolled + flat;
  for (const p of aimed) {
    // An area also catches friends, but help only ever goes to them.
    if (p.friend && does.roll === 'none') {
      if (does.heal) {
        if (p.left <= 0) {
          p.holds = p.holds.filter(({ condition }) => condition === 'prone');
          p.struck = 0;
        }
        p.left = Math.min(p.max, p.left + dice.about(does.heal));
      }
      if (does.revives) p.left = Math.max(p.left, does.revives);
      if (does.temporary) p.left += does.temporary;
      if (does.arms > p.damage * p.attacks * 0.65) Object.assign(p, { attacks: 1, damage: does.arms / 0.65 });
      if (does.veils) p.mods.push({ ...PLAIN, by, against: true, mode: -1, turns: 3 });
      if (does.removes) {
        p.holds = p.holds.filter(({ condition }) => !does.removes.includes(condition));
        if (does.removes.includes('curse')) p.mods = p.mods.filter(({ curse }) => !curse);
      }
      if (does.weaponBonus) {
        p.bonus += does.weaponBonus;
        p.damage += does.weaponBonus;
      }
      if (does.boost && (p.melee || !does.boost.melee)) {
        p.bonus += does.boost.hit;
        p.damage += does.boost.damage;
      }
      if (does.cures) p.holds = p.holds.filter(({ condition }) => !does.cures.includes(condition));
      if (Array.isArray(does.summons)) for (const looks of does.summons) join(board, p, looks);
      else if (does.summons) call(board, p, does.summons);
      if (does.boosts) p.damage += (does.boosts / p.attacks) * 0.8;
      if (does.unseen) p.mods.push({ ...unseen(by), against: true, mode: -1 }, { ...unseen(by), mode: 1 });
      lay(board, me, p, does);
      continue;
    }
    if (p.left <= 0) {
      if (caught && full) hurt(board, dice, p, full);
      continue;
    }
    if (does.aids) {
      p.mods.push({ ...PLAIN, against: true, mode: 1, turns: 1 });
      continue;
    }
    if (does.mark) {
      for (const other of board.pieces) other.marked = 0;
      p.marked = does.mark;
      continue;
    }
    const dulls = target.dulls ?? 1;
    if (does.roll === 'attack') {
      const count = (target.attacks ?? 1) * (does.times ?? 1);
      let on = p;
      for (let i = 0; i < count; i++) {
        // What is left of its attacks goes to whoever else stands near.
        if (on.left <= 0) on = board.pieces.find((q) => !q.friend && q.left > 0 && feet(me, q) <= Math.max(use.reach, 5)) ?? on;
        if (on.left <= 0) break;
        // What comes once a turn, such as a Sneak Attack, is only in the first.
        const { dice: dies, flat: fixed } = (i ? does.rest ?? does : does).damage;
        const whole = dies + fixed;
        const hit = strike(board, dice, me, on, { bonus: does.bonus, damage: whole * dulls, dice: dies * dulls, melee: Boolean(does.melee), mode: target.impeded ? -1 : 0, cover: target.cover ?? 0, critical: does.critical });
        if (!hit && does.onMiss) hurt(board, dice, on, does.onMiss);
        if (hit && !i && on.left > 0) {
          for (const { dc, conditions } of does.also ?? []) {
            if (conditions && (!dc || fails(dice, on, { dc }))) lay(board, me, on, { dc, conditions });
          }
        }
      }
    } else if (does.roll === 'save') {
      const failed = !target.immune && fails(dice, p, does, does.ability === 'dex' ? target.cover ?? 0 : 0);
      // With few Hit Points left, something else happens instead of the damage (Death Glare, Nightmare).
      const weak = does.below && p.left <= does.below.hp ? does.below : null;
      if (weak) {
        if (failed && weak.slays) hurt(board, dice, p, p.left);
        else if (failed) lay(board, me, p, { ...does, ...weak });
        continue;
      }
      if (failed && does.slays) hurt(board, dice, p, p.left);
      else if (full && (failed || does.half)) hurt(board, dice, p, dice.about(full * dulls) * (failed ? 1 : 0.5));
      if (failed && p.left > 0) {
        lay(board, me, p, does);
        if (does.pins && !me.keeps) {
          // A pin on each later turn, next to its attacks. It always hits, unlike those.
          me.keeps = true;
          Object.assign(me, { attacks: 1, damage: me.attacks * me.damage + (does.pins * dulls) / 0.65 });
        }
        if (does.commands) p.told = 1;
      }
    } else if (full) hurt(board, dice, p, dice.about(full * dulls));
    // Whom a witch sends at the creature she curses.
    const sent = does.sends?.[p.id];
    const servant = sent?.near && board.pieces[board.at.get(sent.id)];
    if (servant && servant.left > 0 && p.left > 0) {
      const [blow] = sent.does.filter(({ roll }) => roll === 'attack');
      const cursed = blow?.damage.onCursed && p.holds.some(({ first }) => first);
      for (let i = 0; i < (blow?.times ?? 0) && p.left > 0; i++) strike(board, dice, servant, p, { bonus: blow.bonus, damage: blow.damage.dice + blow.damage.flat + (cursed ? blow.damage.onCursed : 0), melee: true, mode: cursed ? 1 : 0 });
    }
  }
}

/** A quick turn: get to someone, the one it can hurt the most, and attack. */
function quickTurn(board, dice, p) {
  if (p.left <= 0) return;
  p.dodging = false;
  p.eyed = p.holds.length > 0 && isHeld(p, ['evil-eye']);
  let more = 0;
  let cursed = false;
  for (const m of p.mods) {
    more += m.more;
    // Heroism's Temporary Hit Points, and Bestow Curse's save at the start of each turn.
    p.left += m.renews;
    // Confusion leaves it one turn in five.
    if (m.strays && dice.d20() > 4) cursed = true;
    if (m.dodges && dice.d20() + p.save < m.dodges) cursed = true;
  }
  if (p.told || cursed || isHeld(p, HELPLESS)) {
    p.lost++;
    if (p.told) p.holds.push({ condition: 'prone', turns: 1, by: null });
    p.told = 0;
  } else {
    if (p.holds.length) p.holds = p.holds.filter(({ condition, repeats }) => condition !== 'prone' || repeats);
    const speed = isHeld(p, STUCK) ? 0 : p.speed * (isHeld(p, ['heavy-limbs', 'prone']) ? 0.5 : 1);
    // Someone who shoots or casts stays where it is, and the others go up to their target.
    const shoots = p.range > 0 && p.afar === 1;
    let best = null;
    for (const q of board.pieces) {
      // Someone banished can't be reached.
      if (q.friend === p.friend || q.left <= 0 || isHeld(q, ['gone'])) continue;
      const far = feet(p, q);
      const melee = !shoots && far <= speed + p.reach;
      const reached = melee ? 1 : far <= p.range + speed ? p.afar : 0;
      // Nobody wakes a sleeper while there is someone else to fight.
      const asleep = q.holds.some(({ fragile, onDamage }) => fragile || onDamage) ? 0.3 : 1;
      // Nor does anyone go for a raven then (P34).
      const matters = q.trifle ? 0.3 : 1;
      const share = Math.min(1, (p.damage * p.attacks * 0.6) / q.left);
      const value = reached * asleep * matters * (1 + share + (p.friend ? 0 : 8 / (8 + far)) + (isHeld(q, OPEN) ? 0.4 : 0)) - far / 1000;
      if (!best || value > best.value) best = { q, value, far, melee, reached };
    }
    if (!best) return;
    const { q, far, melee } = best;
    let { reached } = best;
    const nearer = far - (melee || !p.range ? p.reach : p.range);
    // After Abjure Foes it can move or attack in a turn, and not both (page 55).
    if (nearer > 0 && p.holds.some(({ dazes }) => dazes)) reached = 0;
    if (nearer > 0) {
      const step = Math.min(speed, nearer) / far;
      p.x += (q.x - p.x) * step;
      p.y += (q.y - p.y) * step;
    }
    if (reached) {
      const damage = (melee || shoots ? p.damage : p.damage * p.afar) + more;
      const quick = p.mods.reduce((sum, m) => sum + m.quick, 0);
      const attacks = quick < 0 ? 1 : p.attacks + quick;
      for (let i = 0; i < attacks && q.left > 0; i++) strike(board, dice, p, q, { bonus: p.bonus, damage, melee });
    } else p.lost += 0.5;
  }
  // What lasts gets another save at the end of the turn, or runs out.
  if (p.mods.length) p.mods = p.mods.filter((m) => --m.turns > 0);
  if (!p.holds.length) return;
  p.holds = p.holds.filter((h) => {
    if (h.first) {
      h.first = false;
      return true;
    }
    if (h.repeats && dice.d20() + p.save + shift(p, 'save') >= h.dc) return false;
    if (h.worsens) {
      h.condition = h.worsens;
      h.worsens = null;
      h.repeats = false;
    }
    return --h.turns > 0;
  });
}

/** How the board looks for the one who chooses, in the unit of score.js: harm still to be done. */
function standing(board) {
  const { kill, control } = board.priorities;
  let sum = 0;
  for (const p of board.pieces) {
    const share = p.left <= 0 ? 0 : 0.5 + 0.5 * Math.min(1.2, p.left / p.max);
    const worth = p.power * TURNS * share * p.cares;
    if (p.friend) sum += worth - (Math.min(3, p.struck) / 3) * p.power * TURNS * p.cares;
    else sum += ((control - 1) / 3) * 0.6 * p.lost * p.power * p.cares - (0.3 + (0.7 * kill) / 3) * worth;
  }
  return sum;
}

// --- comparing ------------------------------------------------------------------------------------------

/**
 * How well each turn works out: the average of how things stand two rounds later.
 * @param {object} scene from lookAt()
 * @param {object[]} turns whole turns from turnsFor() (options.js)
 * @returns {number[]} one value for each turn, comparable only with each other
 */
export function playForward(scene, turns, { tries = TRIES } = {}) {
  const start = boardOf(scene);
  return turns.map((turn) => average(tries, start, (board, dice) => {
    const me = board.pieces[board.me];
    if (turn.place.move) {
      me.x = turn.place.space.position.x + me.middle;
      me.y = turn.place.space.position.y + me.middle;
      // Whoever it walks away from strikes at it, unless it slips away first.
      if (!turn.slips) for (const id of turn.place.move.provokes ?? []) {
        const x = board.pieces[board.at.get(id)];
        if (x) hurt(board, dice, me, dice.about(x.power / x.attacks));
      }
      if (me.left <= 0) return;
    }
    for (const part of inOrder(turn.does)) carryOut(board, dice, me, part);
    if (turn.dodges) me.dodging = true;
  }));
}

/** The same for something that happens now, in the middle of someone's turn, such as a hit. */
export function playFrom(scene, happens, { tries = TRIES } = {}) {
  return average(tries, boardOf(scene), (board, dice) => happens({
    dice,
    hurt: (id, amount) => {
      const p = board.pieces[board.at.get(id)];
      if (p) hurt(board, dice, p, amount);
    },
  }));
}

function average(tries, start, begin) {
  let sum = 0;
  for (let number = 0; number < tries; number++) {
    const board = copyOf(start);
    const dice = diceOf(number);
    begin(board, dice);
    dice.after();
    for (let round = 0; round < ROUNDS; round++) for (const i of board.turns) quickTurn(board, dice, board.pieces[i]);
    sum += standing(board);
  }
  return sum / tries;
}

/** What helps the rest of the turn comes first, such as Hunter's Mark, and then the action. */
export function inOrder({ main, bonus, free }) {
  const does = bonus?.use.entry.does;
  const early = does && (does.mark || does.boost || does.cures || (does.modifiers && does.roll === 'none'));
  // A smite is for the hit just made, so nothing may come before it.
  if (does?.smites) return [bonus, free, main].filter(Boolean);
  if (rousedBy(bonus, main)) return [free, bonus, main].filter(Boolean);
  if (undoes(main, free)) return [main, free, bonus].filter(Boolean);
  return [free, ...(early ? [bonus, main] : [main, bonus])].filter(Boolean);
}

/** Whether a Bonus Action would hurt whom the action holds, and give it a new save (Hideous Laughter): then it comes first. */
export const rousedBy = (bonus, main) => {
  const does = bonus?.target.does ?? bonus?.use.entry.does;
  return Boolean(does && main?.target.x && !main.target.x.friend && main.target.x === bonus.target.x && does.damage.dice + does.damage.flat > 0
    && main.use.entry.does.conditions?.some(({ repeat_on_damage: again, ends_on_damage: ends }) => again || ends));
};

/**
 * Whether an attack would end the charm that goes with it: on the same creature, as Charm Person ends when
 * its target takes damage. Then the attack comes first, and the charm keeps the target quiet afterwards.
 */
export const undoes = (main, charm) => main?.use.entry.kind === 'attack' && charm?.target.x === main.target.x
  && !charm.use.entry.does.dominates && Boolean(charm.use.entry.does.modifiers?.some(({ charmed }) => charmed && charmed !== 'charmer'));

/**
 * Casting a spell from the catalog: its `mechanics` against one or more combatants.
 *
 * Like `makeAttack`, casting changes nothing. The result lists what happens to each target
 * (attack or save, damage instances, healing, conditions) and the play actions that apply it:
 * `caster_actions` (spend the slot, start Concentration) and each target's `actions`.
 */

import type { Ability, DamageType, SPELL_MARKS, SpellDef, SpellMechanics } from "../models/content";
import type { Message } from "../models/messages";
import type { PlayAction } from "../models/state";
import {
  type AttackDice,
  aimTrue,
  usualDamage,
  attackMode,
  type Combatant,
  type CombatantSpellcasting,
  type D20Roll,
  type Decide,
  d20Or,
  type HitReroll,
  inspire,
  lastingDice,
  likelierSave,
  lucky,
  type ModeReason,
  modeReason,
  orderly,
  othersReact,
  overcomes,
  type ParryReaction,
  parryHit,
  peerlessSkill,
  type RollMode,
  reactBefore,
  rerollHit,
  rerollInspired,
  resistsMagic,
  rollD20,
  rollDoubted,
  rollLowAgain,
  rollSavingThrow,
  type SaveResult,
  spellcastingFor,
} from "./combatant";
import {
  type DamageInstance,
  type DamagePart,
  type DamageResult,
  mostOf,
  type RolledDamage,
  rollDamage,
  takeDamage,
} from "./damage";
import { parseDiceExpression } from "./dice";
import { message, RuleError } from "./messages";
import { averageDamage } from "./odds";
import { mathRng, type Rng } from "./rng";

/** What a spell's hit does besides damage (`mechanics.on_hit`). */
export type SpellOnHit = (typeof SPELL_MARKS)[number];

export interface CastOptions {
  /** Damage that rides an attack's Critical Hit: its dice are doubled (Divine Smite). */
  critical?: boolean;
  /** The spell slot's level (default: the spell's level). Cantrips take none. */
  slot_level?: number;
  /** Spend a Pact Magic slot instead of a spell slot. */
  pact?: boolean;
  /** Which spellcasting feature to use, by source (default: the best one whose list has it). */
  spellcasting?: string;
  /** Advantage or Disadvantage on spell attack rolls. */
  mode?: RollMode;
  /**
   * Rolled by hand: no targets (`targets` is ignored), nothing resolved; the result's `by_hand`
   * has the caster's dice.
   */
  by_hand?: boolean;
  /** Cast without a spell slot (a feature's free casting: Wild Companion): no slot is spent. */
  no_slot?: boolean;
  rng?: Rng;
  /** Answers decisions (Bardic Inspiration, Legendary Resistance); default: `recommended`. */
  decide?: Decide;
  /** More reasons for Advantage or Disadvantage on ranged spell attacks (an enemy within 5 ft). */
  modes?: readonly ModeReason[];
  /**
   * Reasons for Advantage or Disadvantage on one spell attack roll, melee or ranged: the
   * `shot`-th roll (0, 1…) against `targets[target]`. Called once per roll, in order.
   */
  modesFor?: (target: number, shot: number) => readonly ModeReason[];
  /** The reaction to a melee hit that `targets[target]` has (Parry). */
  parryFor?: (target: number) => readonly ParryReaction[];
  /** What a warning adds to the AC of a target against its next attack roll (Guard; our addition). */
  guardFor?: (target: number) => number;
  /**
   * What a feature does with one attack roll, asked for each roll in order (Precision Attack,
   * Combat Inspiration; ours). `aim` says whom it is at, which a reaction can change.
   */
  strikeFor?: (aim: () => number) => SpellStrike;
  /**
   * Another target for a spell attack roll at `targets[target]`, by index (it can be added to
   * `targets`), or `null`: asked with `total: null` before the roll and with the total once it
   * hits. Redirect Attack answers one of the two.
   */
  redirect?: (target: number, total: number | null, expects?: number) => number | null;
  /** Whether that someone takes the hit as it is, with its Critical Hit or without one (our addition). */
  as_it_is?: (target: number) => boolean;
  /** Creatures within the follow-up's radius of the target, besides it (Ice Knife). */
  nearby?: readonly Combatant[];
  /** The damage type picked for a spell that offers several (`mechanics.damage_types`). */
  damage_type?: DamageType;
  /** Whether the caster is within 5 feet of each target (default: a melee spell attack is). */
  within_5ft?: readonly (boolean | undefined)[];
  /**
   * Levels added to the spell's effective level, not to the slot spent (Twinned Spell: one more
   * level for a spell whose higher levels target more creatures).
   */
  effective_levels?: number;
  /** Targets (by index) that succeed on the spell's save automatically (Careful Spell). */
  careful?: readonly number[];
  /** Targets (by index) with Disadvantage on the spell's save (Heightened Spell). */
  heightened?: readonly number[];
  /** The condition picked, for a spell whose caster chooses one (`mechanics.choose_condition`). */
  condition?: string;
  /** More reasons for Advantage or Disadvantage on `targets[target]`'s save (Ensnaring Strike). */
  saveModesFor?: (target: number) => readonly ModeReason[];
  /** Somebody who takes a target's place after its failed save (Stand Between; our addition). */
  intercept?: Intercept;
  /** Targets (by index) that succeed on the save without a roll, and why (Sleep: Trance). */
  succeed?: ReadonlyMap<number, string>;
  /** More damage when an attack roll hits `targets[target]` (Hunter's Mark; our addition). */
  extraOnHit?: (target: number) => readonly DamagePart[];
  /** Targets (by index) that don't resist: no save, as if it failed (Levitate; our addition). */
  willing?: ReadonlySet<number>;
  /** It isn't magic, though it does what a spell does: a witch's thrown brew (our addition). */
  nonmagical?: boolean;
  /** It is magic, but not a spell: what a rod or a staff does (P46; our addition). */
  not_a_spell?: boolean;
  /** Whether a duplicate of `targets[target]` takes the hit instead (Mirror Image; ours). */
  decoyFor?: (target: number) => boolean;
  /**
   * The next target of a spell that leaps, by index (it can be added to `targets`), or `null` when
   * it leaps no further (Chromatic Orb; ours). Asked after a hit whose dice allow it.
   */
  leapFrom?: (target: number) => number | null;
  /**
   * Told of each attack roll that misses, before the next beam is rolled (Studied Attacks; ours).
   * `damage` rolls what a hit would have dealt; `null` when a duplicate took the hit. `before` is
   * what the attack rolls before it did, or `null` for the last one. Returns the caster as it is
   * now when the miss changed it (The Fox's Mask), and `"stops"` when it can't go on.
   */
  missed?: (
    target: number,
    damage: (() => readonly DamageInstance[]) | null,
    before: readonly SpellTargetResult[] | null,
  ) => Combatant | "stops" | null;
  /** Called with each attack roll that hits (Multiattack Defense). */
  landed?: (target: number) => void;
  /** Concentration already goes on for this spell (Spiritual Weapon's later attacks). */
  keeps_concentration?: boolean;
  // Our additions, for the Sorcerer and the Evoker (P24).
  /** A damage roll of the spell with some of its dice rolled again, or as it was (Empowered Spell). */
  empower?: (rolled: RolledDamage) => RolledDamage;
  /** The new d20 for an attack roll that missed `targets[target]`, or `null` (Seeking Spell). */
  seek?: (target: number, total: number, ac: number) => number | null;
  /** Every damage die shows its highest number (Overchannel). */
  maximized?: boolean;
  /** Damage that Radiant Soul adds to the Radiant or Fire damage to one target (P53). */
  radiance?: number;
  /**
   * Added once to one damage or healing roll (Strong Delivery of the College of the Cant). It is only
   * called for such a roll, so an attack that misses doesn't use up the die.
   */
  delivery?: () => number;
  /** Targets past the spell's own number (Share Spells, P53). */
  more_targets?: number;
}

export interface SpellAttackRoll {
  readonly roll: D20Roll;
  readonly total: number;
  readonly hit: boolean;
  readonly critical_hit: boolean;
  readonly critical_miss: boolean;
  /** Why the roll had Advantage or Disadvantage (conditions), if it did. */
  readonly reasons: readonly string[];
  /** `reasons` as messages (for translation). */
  readonly reason_messages: readonly Message[];
  /** The Bardic Inspiration die rolled and added to a miss, if any. */
  readonly inspiration: number | null;
  /** The d20 rolled again with Heroic Inspiration: the die it replaced, and the new one. */
  readonly heroic?: { readonly from: number; readonly again: number };
  /** The d20 rolled again because of a reaction (Hagstone): `roll.d20` is the lower one. */
  readonly reroll?: HitReroll;
  /** AC a reaction added after the hit (Parry). */
  readonly parry?: { readonly feature: string; readonly bonus: number };
  /** A duplicate took the hit instead (Mirror Image; our addition). */
  readonly decoy?: true;
  /** Peerless Aim made this miss a hit (our addition). */
  readonly peerless_aim?: boolean;
  /** Peerless Skill (SRD p. 35; P26): `true` if it turned a miss into a hit (spends BI). */
  readonly peerless_skill?: boolean;
}

/** What a feature adds to a spell's attack roll (our addition). */
export interface SpellStrike {
  /** Added to a roll that misses. */
  boost(total: number, ac: number): number;
  /** More damage on a hit. */
  on_hit(total: number, critical: boolean): readonly DamagePart[];
  /** Told how the roll went. */
  rolled(attack: SpellAttackRoll): void;
}

export interface SpellTargetResult {
  /** Index into the `targets` given to `castSpell` (several beams can hit the same one). */
  readonly target: number;
  /** The target's combatant id (in an encounter); `null` for a combatant without one. */
  readonly id: string | null;
  readonly name: string;
  readonly attack: SpellAttackRoll | null;
  readonly save: SaveResult | null;
  /** It let the spell work without a save (our addition). */
  readonly willing?: boolean;
  /** Damage the target takes, before its own defenses. */
  readonly instances: readonly DamageInstance[];
  readonly critical: boolean;
  /** A preview of the damage on the target as it is now. */
  readonly outcome: DamageResult | null;
  readonly healing: number;
  readonly conditions: readonly string[];
  /**
   * What the hit or failed save does besides damage and conditions (`advantage_against`: Guiding
   * Bolt; `outlined`: Faerie Fire).
   */
  readonly on_hit: readonly SpellOnHit[];
  /** Play actions that apply all this to a character target's state. */
  readonly actions: readonly PlayAction[];
}

/** A spell's dice rolled by hand (`CastOptions.by_hand`): no targets, no outcome. */
export interface SpellDice {
  /** One per spell attack roll (each beam or ray), with its damage. */
  readonly attacks: readonly AttackDice[];
  /** Damage rolled once: a save's, darts', an automatic hit's, or the follow-up save's (Ice Knife). */
  readonly damage: RolledDamage | null;
  readonly healing: number | null;
  /** The saving throw it forces: its ability and the caster's DC. */
  readonly save: { readonly ability: Ability; readonly dc: number } | null;
}

export interface SpellCastResult {
  readonly spell: string;
  readonly slot_level: number | null;
  /** The spellcasting feature used. */
  readonly spellcasting: string | null;
  readonly save_dc: number | null;
  readonly attack_bonus: number | null;
  /** Damage rolled once for every target (a save or an automatic hit). */
  readonly damage: RolledDamage | null;
  /**
   * The spell's damage at this level (upcasting, Cantrip Upgrade, the damage type picked),
   * without features' bonuses: what a zone deals again later.
   */
  readonly damage_parts: readonly DamagePart[];
  readonly targets: readonly SpellTargetResult[];
  /**
   * The saving throw after the spell attack (Ice Knife); each result's `target` is an index into
   * the `targets` given to `castSpell` followed by `nearby`.
   */
  readonly follow_up: SpellFollowUpResult | null;
  /** Play actions for the caster: spend the slot, start Concentration. */
  readonly caster_actions: readonly PlayAction[];
  readonly notes: readonly string[];
  /** `notes` as messages (for translation). */
  readonly messages: readonly Message[];
  /** Rolled by hand (`by_hand`): the caster's dice. */
  readonly by_hand?: SpellDice;
  /** Which of the results Radiant Soul added its damage to (P53; our addition). */
  readonly radiant?: number;
}

export interface SpellFollowUpResult {
  readonly ability: Ability;
  readonly dc: number;
  /** Damage rolled once for every creature. */
  readonly damage: RolledDamage | null;
  readonly targets: readonly SpellTargetResult[];
}

/** Cantrip Upgrade tier: 1, then 2 at level 5, 3 at 11, 4 at 17. */
export function cantripTier(level: number): number {
  return level >= 17 ? 4 : level >= 11 ? 3 : level >= 5 ? 2 : 1;
}

type Upcast = NonNullable<SpellMechanics["upcast"]>;

/** Feet that so many slot levels above the spell's own add to its area. */
export const upcastFeet = (m: SpellMechanics | null | undefined, above: number): number =>
  above > 0 ? (m?.upcast?.area ?? 0) * above + (m?.upcast?.first?.area ?? 0) : 0;

/** The same higher slots with other damage, such as another type. */
export const withUpcastDamage = (
  upcast: Upcast,
  change: (parts: Upcast["damage"]) => Upcast["damage"],
): Upcast => ({
  ...upcast,
  damage: change(upcast.damage),
  ...(upcast.first ? { first: { ...upcast.first, damage: change(upcast.first.damage) } } : {}),
});

/**
 * Cast `spell` at `targets` (combatants, or none for a spell without targets). Each result's
 * `target` is an index into `targets`; each damage preview is against the target as it is now.
 *
 * - A spell attack is rolled per target (per beam or ray: Eldritch Blast, Scorching Ray), with
 *   its own damage roll and Critical Hit; a natural 1 misses and a natural 20 hits.
 * - Beams, rays and darts go at one target, or one entry of `targets` per projectile (repeat a
 *   target to aim several at it). Darts that hit automatically (Magic Missile) share one damage
 *   roll; each dart is its own damage.
 * - A follow-up saving throw (Ice Knife) comes after the attack, hit or miss, for the target and
 *   `nearby`.
 * - Damage from a save (or an automatic hit) is rolled once for all targets (SRD "Damage against
 *   Multiple Targets"); on a successful save, each damage type is halved (rounded down) or
 *   ignored, per `save.on_success`.
 * - Healing is rolled once too, and each target regains it.
 *
 * Throws `RangeError` for an illegal slot level or too many targets. A spell without
 * `mechanics` is still cast (slot, Concentration), with a note that its effects are text.
 */
export function castSpell(
  caster: Combatant,
  spell: SpellDef,
  targets: readonly Combatant[],
  {
    slot_level,
    pact = false,
    spellcasting,
    mode = "normal",
    by_hand = false,
    rng = mathRng,
    decide = (d) => d.recommended,
    modes = [],
    modesFor,
    parryFor,
    guardFor,
    strikeFor,
    redirect,
    as_it_is,
    within_5ft,
    nearby = [],
    damage_type,
    critical = false,
    no_slot = false,
    effective_levels = 0,
    careful = [],
    heightened = [],
    condition,
    saveModesFor,
    intercept,
    succeed,
    extraOnHit,
    willing,
    nonmagical = false,
    not_a_spell = false,
    decoyFor,
    leapFrom,
    missed,
    landed,
    keeps_concentration = false,
    empower = (rolled) => rolled,
    seek,
    maximized = false,
    radiance = 0,
    delivery = () => 0,
    more_targets = 0,
  }: CastOptions = {},
): SpellCastResult {
  if (caster.no_spells)
    throw new RuleError(message("rule.cant_cast_spells_right", { name: caster.name }));
  const m = spell.mechanics;
  const cantrip = spell.level === 0;
  const slot = cantrip ? null : (slot_level ?? spell.level);
  if (cantrip && slot_level !== undefined) {
    throw new RuleError(message("rule.cantrip_doesnt_use_spell", { spell: spell.name }));
  }
  if (slot !== null && (slot < spell.level || slot > 9)) {
    throw new RuleError(
      message("rule.needs_spell_slot_level", { spell: spell.name, level: spell.level }),
    );
  }
  const above = slot === null ? 0 : slot - spell.level + effective_levels;
  const tier = cantripTier(caster.level);
  // Beams (Eldritch Blast), rays or darts: how many, each with its own attack or hit.
  const projectiles = m?.projectiles;
  const beams = projectiles
    ? projectiles.count + projectiles.upcast * above
    : cantrip && m?.cantrip_scaling === "beams"
      ? tier
      : 1;
  // Words of Creation (Bard level 20, SRD p. 33; P26): target a second creature within 10 ft of the first.
  const wordsOfCreation =
    caster.rules.includes("words_of_creation") &&
    (spell.id === "power-word-heal" || spell.id === "power-word-kill");
  const maxTargets = wordsOfCreation
    ? 2
    : m?.targets == null
      ? null
      : m.targets + (m.upcast?.targets ?? 0) * above + more_targets;
  if (by_hand) {
    // No targets to check.
  } else if (beams > 1) {
    const what = projectiles ? (m?.attack ? "rays" : "darts") : "beams";
    if (targets.length !== 1 && targets.length !== beams) {
      throw new RuleError(message("rule.give_target", { spell: spell.name, beams, what }));
    }
  } else if (maxTargets !== null && targets.length > maxTargets) {
    throw new RuleError(
      message("rule.target_most_level", { spell: spell.name, max_targets: maxTargets }),
    );
  }

  const casterActions: PlayAction[] = [];
  if (slot !== null && !no_slot) {
    casterActions.push(pact ? { type: "spend_pact_slot" } : { type: "spend_slot", level: slot });
  }
  if (spell.concentration && !keeps_concentration)
    casterActions.push({ type: "set_concentration", spell: spell.name });
  const base = { spell: spell.id, slot_level: slot, caster_actions: casterActions };
  if (!m) {
    const manual = message("spell.manual", { spell: spell.name });
    return {
      ...base,
      spellcasting: null,
      save_dc: null,
      attack_bonus: null,
      damage: null,
      damage_parts: [],
      targets: [],
      follow_up: null,
      notes: [manual.text],
      messages: [manual],
      ...(by_hand ? { by_hand: { attacks: [], damage: null, healing: null, save: null } } : {}),
    };
  }

  // Blindness/Deafness: "the Blinded or Deafened condition (your choice)".
  if (m.choose_condition && !by_hand) {
    const listed = m.conditions.map((x) => x.condition);
    if (!condition || !listed.includes(condition)) {
      throw new RuleError(
        message("rule.choose_condition", { spell: spell.name, conditions: listed.join(", ") }),
      );
    }
  }
  const conditionsOn = (on: "hit" | "failed_save"): string[] =>
    m.conditions
      .filter((x) => x.on === on && (!m.choose_condition || x.condition === condition))
      .map((x) => x.condition);
  const line = pickSpellcasting(caster, spell, spellcasting);
  const needsLine = m.attack !== null || m.save !== null || m.follow_up !== null;
  const modifierUsed = m.damage.some((d) => d.add_modifier) || m.heal?.add_modifier === true;
  if (!line && (needsLine || modifierUsed)) {
    throw new RuleError(
      message("rule.no_spellcasting_feature_cast", { name: caster.name, spell: spell.name }),
    );
  }
  const modifier = line?.modifier ?? 0;

  // Damage parts: the base dice, times the cantrip tier, plus upcast dice of the same type.
  const parts: DamagePart[] = m.damage.map((d) => {
    const { count, sides } = parseDiceExpression(d.dice);
    const scaled = cantrip && m.cantrip_scaling === "dice" ? count * tier : count;
    return {
      dice: `${scaled}d${sides}`,
      bonus: (d.add_modifier ? modifier : 0) + d.bonus,
      type: d.type,
    };
  });
  const extras = [
    ...(m.upcast?.damage ?? []).map((extra) => ({ ...extra, times: above })),
    ...(m.upcast?.first?.damage ?? []).map((extra) => ({ ...extra, times: 1 })),
  ];
  for (const { dice, type, times } of above ? extras : []) {
    const { count, sides } = parseDiceExpression(dice);
    const i = parts.findIndex((p) => p.type === type);
    const part = parts[i];
    if (part?.dice && parseDiceExpression(part.dice).sides === sides) {
      parts[i] = {
        ...part,
        dice: `${parseDiceExpression(part.dice).count + count * times}d${sides}`,
      };
    } else {
      parts.push({ dice: `${count * times}d${sides}`, bonus: 0, type });
    }
  }

  // A damage type the caster picks (Spirit Guardians), for every part.
  if (m.damage_types.length) {
    const options = m.damage_types.join(" or ");
    if (!damage_type)
      throw new RuleError(message("rule.choose_damage_type", { spell: spell.name, options }));
    if (!m.damage_types.includes(damage_type)) {
      throw new RuleError(message("rule.damage_not", { spell: spell.name, options, damage_type }));
    }
    for (const [i, part] of parts.entries()) parts[i] = { ...part, type: damage_type };
  } else if (damage_type) {
    throw new RuleError(message("rule.damage_type_isnt_choice", { spell: spell.name }));
  }

  // Spell damage bonuses from features (Potent Spellcasting): an ability modifier added to the
  // first damage part, to every roll or to the first one only (`one_roll`).
  const types = new Set(parts.map((p) => p.type));
  const matching = caster.spell_damage.filter(
    (d) =>
      parts.length > 0 &&
      (!d.cantrip || cantrip) &&
      (d.list === null || spell.lists.includes(d.list) || d.also?.includes(spell.id)) &&
      (d.school === null || spell.school.toLowerCase() === d.school) &&
      (d.damage_type === null || types.has(d.damage_type)) &&
      (d.spell == null || d.spell === spell.id),
  );
  const extra = (first: boolean) =>
    matching.reduce((sum, d) => sum + (!d.one_roll || first ? d.bonus : 0), 0);
  // Dice a feature adds (a d8 to one damage roll), of the spell's first damage type.
  const extraDice = (first: boolean) =>
    matching.filter((d) => d.dice && (!d.one_roll || first)).map((d) => d.dice as string);
  const partsFor = (first: boolean): DamagePart[] => {
    const add = extra(first);
    const withBonus =
      add && parts[0] ? [{ ...parts[0], bonus: parts[0].bonus + add }, ...parts.slice(1)] : parts;
    const type = parts[0]?.type;
    return type
      ? [...withBonus, ...extraDice(first).map((dice) => ({ dice, bonus: 0, type }))]
      : withBonus;
  };
  /** Strong Delivery goes on the first roll that deals damage, for everyone who shares that roll. */
  let undelivered = true;
  const delivered = (which: DamagePart[]): DamagePart[] => {
    const [head, ...rest] = which;
    if (!undelivered || !head) return which;
    const more = { ...head, bonus: head.bonus + delivery() };
    undelivered = false;
    return [more, ...rest];
  };
  // Overchannel: "you can deal maximum damage with that spell on the turn you cast it". Nothing is
  // rolled then. Empowered Spell can roll some of the dice again.
  const most: Rng = { ...rng, int: (_, max) => max };
  const damageRoll: typeof rollDamage = (which, how = {}) =>
    empower(rollDamage(which, { ...how, rng: maximized ? most : rng }));
  // Potent Cantrip: a cantrip that misses or is saved against still deals half damage.
  const potent = cantrip && !spell.item_power && caster.rules.includes("potent_cantrip");

  if (by_hand) {
    // The caster's dice only: an attack roll per beam or ray with its damage, else the damage
    // rolled once; the save's DC; healing.
    const attacks: AttackDice[] = [];
    if (m.attack) {
      const bonus = line?.attack_bonus ?? 0;
      for (let beam = 0; beam < beams; beam++) {
        const effective = attackMode(caster, null, {
          spell: true,
          mode,
          within_5ft: m.attack === "melee",
        });
        const roll = rollD20({ mode: effective.mode, rng });
        const critical_hit = roll.d20 === 20;
        attacks.push({
          attack: spell.name,
          roll,
          bonus,
          total: roll.d20 + bonus,
          critical_hit,
          critical_miss: roll.d20 === 1,
          reasons: effective.reasons,
          reason_messages: effective.reason_messages,
          damage: parts.length
            ? rollDamage(partsFor(beam === 0), { critical: critical_hit, rng })
            : null,
          riders: [],
        });
      }
    }
    const dc = line?.save_dc ?? 0;
    let damage: RolledDamage | null = null;
    let save: SpellDice["save"] = null;
    if (m.save) {
      save = { ability: m.save.ability, dc };
      damage = parts.length ? rollDamage(partsFor(true), { rng }) : null;
    } else if (!m.attack && parts.length) {
      damage = rollDamage(projectiles ? parts : partsFor(true), { critical, rng });
    }
    if (m.follow_up) {
      save = { ability: m.follow_up.save.ability, dc };
      damage = rollDamage(followUpParts(m.follow_up, above), { rng });
    }
    const healing = m.heal ? healRoll(healParts(m, modifier, above), caster, rng) : null;
    return {
      ...base,
      spellcasting: line?.source ?? null,
      save_dc: m.save || m.follow_up ? (line?.save_dc ?? null) : null,
      attack_bonus: m.attack ? (line?.attack_bonus ?? null) : null,
      damage,
      damage_parts: parts,
      targets: [],
      follow_up: null,
      notes: [],
      messages: [],
      by_hand: { attacks, damage, healing, save },
    };
  }

  // Indices into `targets`: every beam at the one target, or one entry per target.
  const aimed =
    beams > 1 && targets.length === 1 ? Array<number>(beams).fill(0) : [...targets.keys()];
  const results: SpellTargetResult[] = [];
  let shared: RolledDamage | null = null;
  const sharedDamage = () => {
    shared ??=
      parts.length && targets.length ? damageRoll(delivered(partsFor(true)), { rng }) : null;
    return shared;
  };

  if (m.attack) {
    const bonus = line?.attack_bonus ?? 0;
    // What the caster has left for its attack rolls: each is spent by one beam.
    let roller = caster;
    // The caster as its own misses have left it: on the ground, for one (The Fox's Mask).
    let striker = caster;
    const shots = new Map<number, number>();
    /** AC that a target's own Reaction added, which counts for the next beams too (Shield). */
    const raised = new Map<number, number>();
    for (const [beam, aim] of aimed.entries()) {
      let index = redirect?.(aim, null) ?? aim;
      let target = targets[index] as Combatant;
      const more = raised.get(index);
      if (more) target = { ...target, armor_class: target.armor_class + more };
      const called = guardFor?.(index) ?? 0;
      if (called) target = { ...target, armor_class: target.armor_class + called };
      const what = message("roll.spell_attack_with", { spell: spell.name });
      const strike = strikeFor?.(() => index);
      const shot = shots.get(index) ?? 0;
      shots.set(index, shot + 1);
      // Conditions change the roll like a weapon attack's; a melee spell attack is within 5 ft.
      const near = () => within_5ft?.[index] ?? m.attack === "melee";
      const how = {
        spell: true,
        mode,
        within_5ft: near(),
        modes: [...(m.attack === "ranged" ? modes : []), ...(modesFor?.(index, shot) ?? [])],
      };
      const plain = attackMode(striker, target, how).mode;
      const before = reactBefore(
        { kind: "attack", roller: caster, at: target, mode: () => plain },
        what,
        decide,
      );
      const effective = attackMode(striker, target, {
        ...how,
        modes: [...how.modes, ...before.modes],
        balanced: before.balanced,
      });
      let roll = orderly(caster, d20Or(before.d20, effective.mode, rng), rng);
      let critical_miss = roll.d20 === 1;
      let total = roll.d20 + bonus;
      total += lastingDice(caster, "attack", null, before.dice, rng);
      const first = roll.rolls;
      const heroic =
        critical_miss || (roll.d20 !== 20 && total < target.armor_class)
          ? rerollInspired(
              roller,
              roll,
              { kind: "attack", total, target: target.armor_class, at: target },
              what,
              decide,
              rng,
            )
          : null;
      if (heroic) {
        roller = { ...roller, heroic_inspiration: false };
        ({ roll, total } = heroic);
        critical_miss = roll.d20 === 1;
      }
      // Bardic Inspiration on a miss (not a natural 1 or 20).
      const inspiration =
        roll.d20 === 20 || critical_miss
          ? null
          : inspire(roller, total, target.armor_class, what, decide, rng);
      if (inspiration !== null) roller = { ...roller, inspiration_die: null };
      total += inspiration ?? 0;
      // Peerless Skill (College of Lore level 14, SRD p. 35; P26): on a missed spell attack roll.
      const peerless =
        roll.d20 === 20 || critical_miss || total >= target.armor_class
          ? null
          : peerlessSkill(
              roller,
              { kind: "attack", total, target: target.armor_class, at: target },
              what,
              decide,
              rng,
            );
      if (peerless) total += peerless.rolled;
      if (strike && roll.d20 !== 20 && !critical_miss && total < target.armor_class)
        total += strike.boost(total, target.armor_class);
      if (roll.d20 !== 20 && !critical_miss) {
        total += othersReact(
          { kind: "attack", roller: caster, total, target: target.armor_class, at: target },
          what,
          decide,
          rng,
        );
      }
      // Greater Magic Resistance: "the attack rolls of spells automatically miss it" (our addition).
      const lands = () =>
        !target.magic_proof && (roll.d20 === 20 || (!critical_miss && total >= target.armor_class));
      let hit = lands();
      // Seeking Spell: "If you make an attack roll for a spell and miss, you can … reroll the d20,
      // and you must use the new roll."
      const again = hit ? null : (seek?.(index, total, target.armor_class) ?? null);
      const sought =
        again === null
          ? null
          : {
              by: caster.id ?? caster.name,
              feature: "Seeking Spell",
              from: roll.d20,
              again,
              d20: again,
            };
      if (sought) {
        total += sought.d20 - roll.d20;
        roll = { ...roll, d20: sought.d20 };
        critical_miss = roll.d20 === 1;
        hit = lands();
      }
      // Stroke of Luck (p. 63) and Peerless Aim (p. 88) are for any attack roll, a spell's too (p. 177).
      const tryLuck = () => {
        if (hit) return;
        const about = { kind: "attack", total, target: target.armor_class, at: target } as const;
        const luck = lucky(roller, roll, about, what, decide);
        if (!luck) return;
        roller = { ...roller, stroke_of_luck: false };
        ({ roll, total } = luck);
        critical_miss = false;
        hit = lands();
      };
      tryLuck();
      // Rally the Corps (P38), for the attack roll of a spell as well.
      let lifted: HitReroll | null = null;
      const tryRally = () => {
        const rally = hit || lifted ? null : (decide.rallies?.(caster) ?? null);
        if (!rally) return;
        const { from, again, ...now } = rollLowAgain(roll, total, rng);
        ({ roll, total } = now);
        lifted = { ...rally, from, again, d20: roll.d20 };
        critical_miss = roll.d20 === 1;
        hit = lands();
      };
      tryRally();
      let { critical_on_hit } = effective;
      const instead = hit ? redirect?.(index, total, averageDamage(partsFor(beam === 0))) : null;
      // Into the Wind (Blood Hawk): whoever takes this hit takes it as it is, a Critical Hit or not.
      const kept = instead != null && as_it_is?.(instead) === true;
      const fated = kept && decide.dooms?.(caster, target) === true;
      if (instead != null && kept) {
        index = instead;
        target = targets[index] as Combatant;
      } else if (instead != null) {
        index = instead;
        target = targets[index] as Combatant;
        // The ally is the target now, so its own conditions say whether a hit is a Critical Hit.
        const now = attackMode(caster, target, { spell: true, within_5ft: near() });
        ({ critical_on_hit } = now);
        hit = lands();
      }
      let reroll = hit
        ? rerollHit(caster, target, { d20: roll.d20, total }, what, decide, rng)
        : null;
      const doubted = hit && !reroll ? (decide.again?.(caster, "attack", target) ?? null) : null;
      if (doubted) reroll = rollDoubted(doubted, roll, total, rng);
      if (reroll) {
        total += reroll.d20 - roll.d20;
        roll = { ...roll, d20: reroll.d20 };
        critical_miss = roll.d20 === 1;
        hit = lands();
        tryRally();
      }
      const thread = hit
        ? (decide.thwarts?.(caster, target, total, roll.d20 === 20) ?? false)
        : false;
      // The Puppet Thread of Witch 2.0 takes a number off the roll, which may still hit.
      if (typeof thread === "number") {
        total -= thread;
        hit = lands();
      }
      const thwarted = thread === true || (thread !== false && !hit);
      if (thwarted) hit = false;
      const decoy = hit && decoyFor?.(index) === true;
      let parry: ReturnType<typeof parryHit> = null;
      let lasts = false;
      for (const way of hit && !decoy ? (parryFor?.(index) ?? []) : []) {
        if (parry) break;
        parry = parryHit(caster, target, { d20: roll.d20, total }, what, way, decide);
        lasts = !!way.lasts;
      }
      const dodged = parry?.misses === true;
      if (dodged) hit = false;
      else if (parry) {
        if (lasts) raised.set(index, parry.bonus);
        target = { ...target, armor_class: target.armor_class + parry.bonus };
        hit = lands();
        tryLuck();
        tryRally();
      }
      const aimed_true =
        !hit && !thwarted && !dodged && aimTrue(roller, target, total, what, decide);
      if (aimed_true) {
        roller = { ...roller, peerless_aim: false };
        hit = true;
        critical_miss = false;
      }
      // A Blow (the Ledger-Keeper; our addition), once nothing else helps.
      const lent =
        !hit &&
        !thwarted &&
        !dodged &&
        !decoy &&
        !target.magic_proof &&
        decide.lends?.(caster, target, total, roll.d20, usualDamage(partsFor(beam === 0))) ===
          true;
      if (lent) {
        hit = true;
        critical_miss = false;
      }
      if (decoy) hit = false;
      if (peerless && hit) {
        const uses = (roller.peerless_uses ?? 1) - 1;
        roller = { ...roller, peerless_uses: uses, ...(uses > 0 ? {} : { peerless_skill: null }) };
      }
      const natural = roll.d20 === 20 && !target.magic_proof && !thwarted && !dodged;
      const doomed = fated || (hit && !lent && !kept && decide.dooms?.(caster, target) === true);
      const critical_hit = !decoy && !lent && (natural || (hit && (critical_on_hit || doomed)));
      decide.attacked?.(caster, target, { hit, melee: m.attack === "melee" });
      const { reasons, reason_messages } = effective;
      const attack = {
        ...{ roll, total, hit, critical_hit, critical_miss },
        ...{ reasons, reason_messages, inspiration },
        ...(peerless ? { peerless_skill: hit } : {}),
        ...(heroic ? { heroic: { from: heroic.from, again: heroic.again } } : {}),
        ...(sought ? { reroll: sought } : {}),
        ...(lifted ? { reroll: lifted } : {}),
        ...(reroll ? { reroll } : {}),
        ...(parry ? { parry } : {}),
        ...(decoy ? { decoy } : {}),
        ...(thwarted ? { thwarted } : {}),
        ...(aimed_true ? { peerless_aim: true } : {}),
      };
      const dice = [
        ...first,
        ...(heroic ? [heroic.again] : []),
        ...(sought ? [sought.again] : []),
        ...(lifted ? [(lifted as HitReroll).again] : []),
        ...(reroll ? [reroll.again] : []),
      ];
      const names = { attacker: caster.name, target: target.name, attack: spell.name };
      const result = { ...names, attack_bonus: bonus, target_ac: target.armor_class, ...attack };
      rng.note?.({ kind: "attack", by: caster.id, target: target.id, dice, result });
      let stops = false;
      if (hit) landed?.(index);
      else {
        const would = () => [...partsFor(beam === 0), ...(extraOnHit?.(index) ?? [])];
        const now = missed?.(
          index,
          decoy ? null : () => toInstances(rollDamage(would(), { rng }), caster),
          beam < aimed.length - 1 ? results : null,
        );
        if (now === "stops") stops = true;
        // Whoever only counts the misses can return anything.
        else if (now && typeof now === "object") striker = now;
      }
      const more_on_hit: DamagePart[] = [
        ...(hit ? (extraOnHit?.(index) ?? []) : []),
        ...(hit ? (strike?.on_hit(total, critical_hit) ?? []) : []),
      ];
      strike?.rolled(attack);
      // Overwhelming Strike (p. 88): "When you roll a 20 on the d20 for an attack roll … The extra
      // damage's type is the same as the attack's type."
      if (hit && roll.d20 === 20 && caster.overwhelming_strike && parts[0]) {
        more_on_hit.push({ dice: null, bonus: caster.overwhelming_strike, type: parts[0].type });
      }
      const rolled =
        (hit || (!decoy && (potent || m.half_on_miss))) && (parts.length || more_on_hit.length)
          ? damageRoll(
              [...(hit ? delivered(partsFor(beam === 0)) : partsFor(beam === 0)), ...more_on_hit],
              {
                critical: critical_hit,
                rng,
                ...(m.bursts ? { bursts: Math.max(0, modifier) } : {}),
              },
            )
          : null;
      let instances = rolled ? toInstances(rolled, caster) : [];
      if (!hit) instances = instances.map((d) => ({ ...d, amount: Math.floor(d.amount / 2) }));
      const conditions = hit ? conditionsOn("hit") : [];
      const on_hit = hit ? m.on_hit : [];
      const r = { attack, instances, critical: critical_hit, conditions, on_hit };
      results.push(targetResult(index, target, r));
      if (stops) break;
      // "If you roll the same number on two or more of the d8s, the orb leaps": a new attack roll
      // and new damage, no more times than the slot's level.
      const own = rolled?.parts[0]?.rolls ?? [];
      if (hit && m.leaps && beam < (slot ?? 0) && new Set(own).size < own.length) {
        const next = leapFrom?.(index);
        if (next != null) aimed.push(next);
      }
    }
  } else if (m.save) {
    const effect = {
      ...m.save,
      dc: line?.save_dc ?? 0,
      conditions: conditionsOn("failed_save"),
      ...(m.pushes || m.carries ? { against: [...conditionsOn("failed_save"), "moved"] } : {}),
      // Steady Note helps against the Confusion spell, which gives no condition (our addition).
      ...(m.modifiers?.some((x) => x.confused) ? { against: ["confused"] } : {}),
    };
    const resolved = resolveSave(effect, delivered(partsFor(true)), targets, rng, decide, potent, {
      careful,
      heightened,
      magic: !nonmagical,
      spell: !not_a_spell,
      modesFor: saveModesFor,
      intercept,
      succeed,
      willing,
      damageRoll,
      dealer: caster,
    });
    shared = resolved.damage;
    // Faerie Fire: "Each creature in the Cube is also outlined if it fails".
    const marks = m.on_failed_save;
    results.push(
      ...resolved.targets.map((t) =>
        marks.length && t.save && !t.save.success ? { ...t, on_hit: marks } : t,
      ),
    );
  } else if (projectiles) {
    // Darts that hit automatically: one roll for all of them, a feature's `one_roll` bonus on
    // the first dart only.
    const more = parts.length && targets.length ? delivery() : 0;
    shared = parts.length && targets.length ? damageRoll(parts, { rng }) : null;
    for (const [dart, index] of aimed.entries()) {
      // Everyone who is hit by one of the darts shares their roll.
      const add = extra(dart === 0) + (aimed.indexOf(index) === dart ? more : 0);
      const instances = shared
        ? toInstances(shared, caster).map((d, i) =>
            i === 0 ? { ...d, amount: d.amount + add } : d,
          )
        : [];
      results.push(targetResult(index, targets[index] as Combatant, { instances }));
    }
  } else {
    if (critical && parts.length && targets.length) {
      shared = damageRoll(delivered(partsFor(true)), { critical: true, rng });
    }
    const rolled = sharedDamage();
    for (const [i, target] of targets.entries()) {
      const instances = rolled ? toInstances(rolled, caster) : [];
      // Shining Smite's light, after the hit it rides on.
      const on_hit = m.after_hit ? m.on_hit : [];
      results.push(targetResult(i, target, { instances, critical, on_hit }));
    }
  }

  // A saving throw after the attack, hit or miss: the target and the creatures near it.
  let follow_up: SpellFollowUpResult | null = null;
  if (m.follow_up) {
    const f = m.follow_up;
    const followParts = followUpParts(f, above);
    const dc = line?.save_dc ?? 0;
    const effect = { ...f.save, dc, conditions: [] };
    const resolved = resolveSave(effect, followParts, [...targets, ...nearby], rng, decide, false, {
      magic: !nonmagical,
      spell: !not_a_spell,
      damageRoll,
      dealer: caster,
    });
    follow_up = { ability: f.save.ability, dc, damage: resolved.damage, targets: resolved.targets };
  }

  // Radiant Soul of the Celestial Patron: "add your Charisma modifier to that spell's damage
  // against one of those targets". Here that is the first one the spell has its full effect on.
  const lit = (r: SpellTargetResult) =>
    r.instances.findIndex((x) => x.amount > 0 && (x.type === "radiant" || x.type === "fire"));
  let radiant: number | undefined;
  if (radiance) {
    const able = [...results.keys()].filter((i) => lit(results[i] as SpellTargetResult) >= 0);
    radiant = able.find((i) => !results[i]?.save?.success) ?? able[0];
    const r = radiant === undefined ? undefined : results[radiant];
    if (radiant !== undefined && r) {
      const at = lit(r);
      const instances = r.instances.map((x, i) =>
        i === at ? { ...x, amount: x.amount + radiance } : x,
      );
      const target = targets[r.target] as Combatant;
      const again = targetResult(r.target, target, { instances, critical: r.critical });
      const actions = [...again.actions, ...r.actions.filter((x) => x.type !== "damage")];
      results[radiant] = { ...r, instances, outcome: again.outcome, actions };
    }
  }

  if (m.heal) {
    const strong = delivery();
    const healing = healRoll(healParts(m, modifier, above), caster, rng) + strong;
    // Disciple of Life: "that creature regains additional Hit Points … 2 plus the spell slot's
    // level", for a spell cast with a spell slot.
    const slotted = slot !== null && !no_slot;
    const disciple = slotted && caster.rules.includes("disciple_of_life") ? 2 + slot : 0;
    for (const [i, target] of targets.entries()) {
      const current = results[i] ?? targetResult(i, target, {});
      // Beacon of Hope (p. 112): it "regains the maximum number of Hit Points possible".
      const amount =
        (target.heals_most ? mostOf(healParts(m, modifier, above)) + strong : healing) + disciple;
      const actions: PlayAction[] = [...current.actions, { type: "heal", amount }];
      results[i] = { ...current, healing: amount, actions };
    }
    // Blessed Healer: "Immediately after you cast a spell with a spell slot that restores Hit
    // Points to one or more creatures other than yourself, you regain … 2 plus the spell slot's
    // level."
    const self = caster.id ?? caster.name;
    if (slotted && caster.rules.includes("blessed_healer")) {
      if (targets.some((t) => (t.id ?? t.name) !== self))
        casterActions.push({ type: "heal", amount: 2 + slot });
    }
  }

  return {
    ...base,
    spellcasting: line?.source ?? null,
    save_dc: m.save || m.follow_up ? (line?.save_dc ?? null) : null,
    attack_bonus: m.attack ? (line?.attack_bonus ?? null) : null,
    damage: shared,
    damage_parts: parts,
    targets: results,
    follow_up,
    ...(radiant === undefined ? {} : { radiant }),
    notes: [],
    messages: [],
  };
}

/** A follow-up save's damage parts (Ice Knife), with the dice a higher slot adds. */
function followUpParts(f: NonNullable<SpellMechanics["follow_up"]>, above: number): DamagePart[] {
  const parts: DamagePart[] = f.damage.map((d) => ({ dice: d.dice, bonus: 0, type: d.type }));
  for (const more of f.upcast) {
    if (!above) break;
    const { count, sides } = parseDiceExpression(more.dice);
    const i = parts.findIndex(
      (p) => p.type === more.type && parseDiceExpression(p.dice ?? "").sides === sides,
    );
    const part = parts[i];
    if (part?.dice) {
      parts[i] = {
        ...part,
        dice: `${parseDiceExpression(part.dice).count + count * above}d${sides}`,
      };
    } else parts.push({ dice: `${count * above}d${sides}`, bonus: 0, type: more.type });
  }
  return parts;
}

/** Healing rolled, or every die at its highest with Supreme Healing. */
function healRoll(parts: readonly DamagePart[], caster: Combatant, rng: Rng): number {
  if (!caster.rules.includes("supreme_healing")) return rollDamage(parts, { rng }).total;
  // "instead use the highest number possible for each die"
  return mostOf(parts);
}

/** A healing spell's parts, with the dice a higher slot adds. */
function healParts(m: SpellMechanics, modifier: number, above: number): DamagePart[] {
  const heal = m.heal as NonNullable<SpellMechanics["heal"]>;
  const parts: DamagePart[] = [
    {
      dice: heal.dice,
      bonus: (heal.add_modifier ? modifier : 0) + (heal.bonus ?? 0) + (heal.upcast ?? 0) * above,
      type: "healing",
    },
  ];
  if (m.upcast?.heal && above) {
    const { count, sides } = parseDiceExpression(m.upcast.heal);
    parts.push({ dice: `${count * above}d${sides}`, bonus: 0, type: "healing" });
  }
  return parts;
}

/**
 * The spellcasting feature to cast with: the one named by `source`, else what `spellcastingFor`
 * finds.
 */
function pickSpellcasting(
  caster: Combatant,
  spell: SpellDef,
  source: string | undefined,
): CombatantSpellcasting | null {
  if (source !== undefined) {
    const named = caster.spellcasting.find((s) => s.source === source);
    if (!named) throw new RuleError(message("rule.no_spellcasting", { name: caster.name, source }));
    return named;
  }
  return spellcastingFor(caster.spellcasting, spell) ?? null;
}

function toInstances(rolled: RolledDamage, dealer?: Combatant): DamageInstance[] {
  return rolled.parts.map((p) => ({
    amount: p.total,
    type: p.type,
    ...(dealer && overcomes(dealer, p.type) ? { ignores_resistance: true } : {}),
  }));
}

/** One target's result: the damage preview and the play actions that apply it. */
function targetResult(
  index: number,
  target: Combatant,
  r: {
    attack?: SpellAttackRoll;
    save?: SaveResult;
    instances?: DamageInstance[];
    critical?: boolean;
    conditions?: string[];
    on_hit?: readonly SpellOnHit[];
  },
): SpellTargetResult {
  const instances = r.instances ?? [];
  const critical = r.critical ?? false;
  // A target immune to a condition doesn't get it (a monster's condition Immunities).
  const conditions = (r.conditions ?? []).filter((c) => !target.condition_immunities.includes(c));
  const outcome = instances.length
    ? takeDamage(
        { hp: target.hp, temp: target.temp_hp, max: target.max_hp },
        instances,
        target.defenses,
        { critical },
      )
    : null;
  const actions: PlayAction[] = [];
  if (instances.length) actions.push({ type: "damage", instances, critical });
  for (const condition of conditions) actions.push({ type: "add_condition", condition });
  return {
    target: index,
    id: target.id ?? null,
    name: target.name,
    attack: r.attack ?? null,
    save: r.save ?? null,
    instances,
    critical,
    outcome,
    healing: 0,
    conditions,
    on_hit: r.on_hit ?? [],
    actions,
  };
}

/**
 * Who saves instead of the target with this index, that has failed (our addition). Asked once all of
 * the targets have saved. `failed`: the indices of those who did, or who didn't resist.
 */
export type Intercept = (
  target: number,
  save: SaveResult,
  failed: readonly number[],
) => Combatant | null;

/** A saving throw effect: an ability, a DC, what happens on a success and on a failure. */
export interface SaveEffect {
  readonly ability: Ability;
  readonly dc: number;
  readonly on_success: "half" | "none";
  readonly conditions: readonly string[];
  /** Another ability that each target can choose instead (Seize; P38). */
  readonly or?: Ability;
  /** What the save is to avoid, when `conditions` doesn't say it. */
  readonly against?: readonly string[];
}

/**
 * Every target saves; the damage is rolled once for all of them (SRD "Damage against Multiple
 * Targets") and each damage type is halved (rounded down) or ignored on a success.
 */
function resolveSave(
  effect: SaveEffect,
  parts: readonly DamagePart[],
  aimed: readonly Combatant[],
  rng: Rng,
  decide: Decide,
  potent = false,
  metamagic: {
    careful?: readonly number[];
    heightened?: readonly number[];
    /** A spell's save (Magic Resistance applies). */
    magic?: boolean;
    /** `false`: a magical effect that isn't a spell. */
    spell?: boolean;
    modesFor?: CastOptions["saveModesFor"];
    intercept?: Intercept;
    succeed?: CastOptions["succeed"];
    willing?: CastOptions["willing"];
    /** How its damage is rolled (Empowered Spell, Overchannel). */
    damageRoll?: typeof rollDamage;
    /** Whose damage it is (Overcome Defenses; our addition). */
    dealer?: Combatant;
  } = {},
): { damage: RolledDamage | null; targets: SpellTargetResult[] } {
  const targets = [...aimed];
  const saveOf = (t: Combatant, i: number): SaveResult | null => {
    if (metamagic.willing?.has(i)) return null;
    // Careful Spell: "A chosen creature automatically succeeds on its saving throw".
    const automatic =
      metamagic.succeed?.get(i) ??
      (metamagic.careful?.includes(i) ? "Careful Spell" : null) ??
      (metamagic.magic ? (t.magic_proof ?? null) : null);
    if (automatic) {
      const result: SaveResult = {
        name: t.name,
        ability: effect.ability,
        dc: effect.dc,
        bonus: t.saving_throws[effect.ability],
        roll: { rolls: [], d20: 0, mode: "normal" },
        total: 0,
        success: true,
        automatic_failure: null,
        automatic_success: automatic,
        legendary_resistance: false,
        reasons: [],
        reason_messages: [],
        inspiration: null,
      };
      rng.note?.({ kind: "save", by: t.id, dice: [], result, why: undefined });
      return result;
    }
    const modes: ModeReason[] = [...(metamagic.modesFor?.(i) ?? [])];
    // Heightened Spell: "Disadvantage on saves against the spell".
    if (metamagic.heightened?.includes(i)) {
      modes.push(modeReason("disadvantage", message("reason.heightened")));
    }
    // Magic Resistance: "Advantage on saving throws against spells".
    if (metamagic.magic && resistsMagic(t, metamagic.spell !== false)) {
      modes.push(modeReason("advantage", message("reason.magic_resistance", { name: t.name })));
    }
    const ability = effect.or ? likelierSave(t, effect.ability, effect.or) : effect.ability;
    return rollSavingThrow(t, ability, effect.dc, {
      rng,
      decide,
      modes,
      against: effect.against ?? effect.conditions,
      deals: averageDamage(parts, { defenses: t.defenses }),
    });
  };
  const saves = aimed.map(saveOf);
  if (metamagic.intercept) {
    const failed = saves.flatMap((save, i) => (save?.success ? [] : [i]));
    for (const i of failed) {
      const save = saves[i];
      const other = save ? metamagic.intercept(i, save, failed) : null;
      if (!other) continue;
      targets[i] = other;
      saves[i] = saveOf(other, i);
    }
  }
  const damageRoll = metamagic.damageRoll ?? rollDamage;
  const damage = parts.length && targets.length ? damageRoll(parts, { rng }) : null;
  const results = targets.map((target, i) => {
    if (metamagic.willing?.has(i)) {
      const conditions = [...effect.conditions];
      return { ...targetResult(i, target, { conditions }), willing: true };
    }
    const save = saves[i] as SaveResult;
    let instances = damage ? toInstances(damage, metamagic.dealer) : [];
    const half = () => instances.map((d) => ({ ...d, amount: Math.floor(d.amount / 2) }));
    // Evasion: no damage on a success and half on a failure, for a Dexterity save that halves.
    const evasion =
      effect.ability === "dex" &&
      effect.on_success === "half" &&
      target.rules.includes("evasion") &&
      !target.conditions.includes("incapacitated");
    if (save.success) instances = effect.on_success === "half" || potent ? half() : [];
    // "it takes no damage if it would normally take half damage on a successful save"
    // Greater Magic Resistance and Stillsong only succeed.
    const plain = [target.magic_proof, target.sure_saves];
    if (save.automatic_success && !plain.includes(save.automatic_success)) instances = [];
    if (evasion) instances = save.success ? [] : half();
    const conditions = save.success ? [] : [...effect.conditions];
    return targetResult(i, target, { save, instances, conditions });
  });
  return { damage, targets: results };
}

/**
 * Targets save against an effect, the damage rolled once for all of them (`resolveSave`): a
 * zone's save when creatures enter it or end their turn there.
 */
export function saveAgainst(
  effect: SaveEffect,
  parts: readonly DamagePart[],
  targets: readonly Combatant[],
  {
    rng = mathRng,
    decide = (d) => d.recommended,
    magic = false,
    dealer,
  }: { rng?: Rng; decide?: Decide; magic?: boolean; dealer?: Combatant } = {},
): { damage: RolledDamage | null; targets: SpellTargetResult[] } {
  return resolveSave(effect, parts, targets, rng, decide, false, { magic, dealer });
}

export interface SaveActionResult {
  readonly action: string;
  readonly ability: Ability;
  readonly dc: number;
  /** Damage rolled once for every target. */
  readonly damage: RolledDamage | null;
  readonly targets: readonly SpellTargetResult[];
}

/** What a failed save against an effect brings: its conditions, and whether it moves its target. */
export const threatens = (x: {
  readonly conditions: readonly string[];
  readonly push?: number | undefined;
  readonly pull?: number | undefined;
}): string[] => [...x.conditions, ...(x.push || x.pull ? ["moved"] : [])];

/**
 * Use one of the combatant's saving throw effects (a monster's breath weapon) against targets.
 * Like `castSpell`, it changes nothing: each target's `actions` apply the result. Recharge is
 * the caller's to track.
 */
export function useSaveAction(
  user: Combatant,
  name: string,
  targets: readonly Combatant[],
  {
    rng = mathRng,
    decide = (d) => d.recommended,
    intercept,
  }: { rng?: Rng; decide?: Decide; intercept?: Intercept } = {},
): SaveActionResult {
  const action = user.save_actions.find((a) => a.name === name);
  if (!action) {
    const known = user.save_actions.map((a) => a.name).join(", ");
    throw new RuleError(
      message("rule.no_saving_throw_action", { name: user.name, action: name, known }),
    );
  }
  // What a failure brings is in its effects when it has any.
  const against = action.effects?.flatMap(threatens) ?? action.conditions;
  const resolved = resolveSave(
    { ...action, against },
    action.damage_parts,
    targets,
    rng,
    decide,
    false,
    {
      intercept,
    },
  );
  return {
    action: action.name,
    ability: action.ability,
    dc: action.dc,
    damage: resolved.damage,
    targets: resolved.targets,
  };
}

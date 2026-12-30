/**
 * Damage: rolling it and taking it (SRD 5.2.1 "Playing the Game" > "Damage and Healing").
 *
 * Pure functions shared by play (`applyAction` → `damage`) and encounters, so the rules for
 * Resistance, Temporary Hit Points, dropping to 0 and death live in one place.
 */

import type { DamageWhen } from "../models/content";
import type { Message } from "../models/messages";
import { parseDiceExpression, roll, signed } from "./dice";
import { message, texts } from "./messages";
import { mathRng, type Rng } from "./rng";

/** What can change the damage a creature takes. */
export type DefenseKind = "immunity" | "resistance" | "vulnerability";

/** One part of an attack's damage: `dice` (or none, for a fixed amount) + `bonus`, of a type. */
export interface DamagePart {
  /** `1d8`, `2d6`; `null` for fixed damage (an Unarmed Strike without Martial Arts). */
  readonly dice: string | null;
  readonly bonus: number;
  readonly type: string;
  /** Only dealt when this is so (the goblins' extra 1d4: `advantage`; our addition for the rest). */
  readonly when?: DamageWhen;
  // Our additions, for magic weapons (P45).
  /** Not the weapon's own damage, but what its magic adds. */
  readonly extra?: true;
  /** Only against creatures of these types, or not against these; only when thrown. */
  readonly versus?: readonly string[];
  readonly not_versus?: readonly string[];
  readonly thrown?: boolean;
  /** Whoever deals it can regain as many Hit Points (Borrowed Life; our addition). */
  readonly drains?: true;
  /** The feature or spell it comes from, for a log that names it (our addition). */
  readonly from?: string;
}

/** Whether a part always counts, whoever is hit and however. */
export const isPlain = (p: DamagePart): boolean =>
  !p.when && !p.versus?.length && !p.not_versus?.length && !p.thrown;

/** Whether a part counts against a creature of this type, for a weapon that is thrown or not. */
export const countsAgainst = (p: DamagePart, foe: string, thrown: boolean): boolean =>
  (!p.versus?.length || p.versus.includes(foe)) &&
  !p.not_versus?.includes(foe) &&
  (!p.thrown || thrown);

/** `1d8+3`, `1d6-1`, `4` (fixed); several parts joined with ` + `: `1d8+3 + 2d6`. */
export function formatDamage(parts: readonly DamagePart[]): string {
  return parts
    .map((p) => {
      if (p.dice === null) return String(p.bonus);
      return p.bonus === 0 ? p.dice : `${p.dice}${signed(p.bonus)}`;
    })
    .join(" + ");
}

export interface RolledDamagePart extends DamagePart {
  readonly rolls: readonly number[];
  /** Dice + bonus, never below 0. */
  readonly total: number;
  /** What counting low dice as more added to it (Great Weapon Fighting; our addition). */
  readonly raised?: number;
}

export interface RolledDamage {
  readonly parts: readonly RolledDamagePart[];
  readonly total: number;
  readonly critical: boolean;
  /** The weapon's dice that Savage Attacker rolled and didn't use. */
  readonly unused?: readonly number[];
}

/** A damage roll with `amount` taken off (our addition): the first parts first, never below 0. */
export function lessDamage(rolled: RolledDamage, amount: number): RolledDamage {
  let left = amount;
  const parts = rolled.parts.map((part) => {
    const off = Math.min(left, part.total);
    left -= off;
    return { ...part, total: part.total - off };
  });
  return { ...rolled, parts, total: parts.reduce((n, p) => n + p.total, 0) };
}

/**
 * Roll every part. A Critical Hit rolls each part's dice twice (not the bonus). A penalty can
 * bring a part to 0 but not below (SRD "Damage Rolls").
 */
export function rollDamage(
  parts: readonly DamagePart[],
  {
    critical = false,
    rng = mathRng,
    bursts = 0,
    least = 1,
  }: {
    critical?: boolean;
    rng?: Rng;
    /** Dice more, at most, that the first part's highest rolls add (Sorcerous Burst; ours). */
    bursts?: number;
    /** No die counts as less than this (Great Weapon Fighting: 3; our addition). */
    least?: number;
  } = {},
): RolledDamage {
  const rolled = parts.map((part, i): RolledDamagePart => {
    if (part.dice === null) return { ...part, rolls: [], total: Math.max(0, part.bonus) };
    const { count, sides } = parseDiceExpression(part.dice);
    const result = roll(`${critical ? count * 2 : count}d${sides}`, rng);
    const rolls = [...result.rolls];
    // `rolls` grows as it's walked, so an added die can add another.
    let left = i === 0 ? bursts : 0;
    for (const die of rolls) if (die === sides && left-- > 0) rolls.push(rng.int(1, sides));
    const raised = rolls.reduce((n, d) => n + Math.max(0, least - d), 0);
    return {
      ...part,
      rolls,
      total: Math.max(0, rolls.reduce((n, die) => n + die, 0) + raised + part.bonus),
      ...(raised ? { raised } : {}),
    };
  });
  const whole = { parts: rolled, total: rolled.reduce((n, p) => n + p.total, 0), critical };
  const result = rng.damage?.(whole) ?? whole;
  rng.note?.({ kind: "damage", dice: rolled.flatMap((p) => p.rolls), rolled: result });
  return result;
}

/**
 * The lowest dice of a damage roll, at most `most` of them and only those below their average,
 * rolled again (Empowered Spell; our addition). `gain` is what that adds on average.
 */
export function lowDice(
  rolled: RolledDamage,
  most: number,
): { gain: number; again: (rng: Rng) => RolledDamage } {
  const dice = rolled.parts.flatMap((part, at) => {
    const sides = part.dice === null ? 0 : parseDiceExpression(part.dice).sides;
    return part.rolls.map((die, i) => ({ at, i, sides, gain: (sides + 1) / 2 - die }));
  });
  const low = dice
    .filter(({ gain }) => gain > 0)
    .sort((a, b) => b.gain - a.gain)
    .slice(0, most);
  return {
    gain: low.reduce((n, { gain }) => n + gain, 0),
    again: (rng) => {
      const parts = rolled.parts.map((part) => ({ ...part, rolls: [...part.rolls] }));
      const shown: number[] = [];
      for (const { at, i, sides } of low) {
        const part = parts[at] as (typeof parts)[number];
        const die = rng.int(1, sides);
        shown.push(die);
        part.total = Math.max(0, part.total - (part.rolls[i] as number) + die);
        part.rolls[i] = die;
      }
      const whole = { ...rolled, parts, total: parts.reduce((n, p) => n + p.total, 0) };
      rng.note?.({ kind: "empowered", dice: shown, rolled: whole });
      return whole;
    },
  };
}

/**
 * `rollDamage` with the first `count` parts (the weapon's own) rolled twice, and the higher of the
 * two rolls used (Savage Attacker; our addition).
 */
export function rollDamageTwice(
  parts: readonly DamagePart[],
  count: number,
  {
    critical = false,
    rng = mathRng,
    least = 1,
  }: { critical?: boolean; rng?: Rng; least?: number } = {},
): RolledDamage {
  const quiet: Rng = { int: (min, max) => rng.int(min, max) };
  const own = parts.slice(0, count);
  const one = rollDamage(own, { critical, rng: quiet, least });
  const two = rollDamage(own, { critical, rng: quiet, least });
  const rest = rollDamage(parts.slice(count), { critical, rng: quiet, least });
  const [used, left] = two.total > one.total ? [two, one] : [one, two];
  const unused = left.parts.flatMap((p) => p.rolls);
  const whole = {
    parts: [...used.parts, ...rest.parts],
    total: used.total + rest.total,
    critical,
    unused,
  };
  const result = rng.damage?.(whole) ?? whole;
  const dice = [...result.parts.flatMap((p) => p.rolls), ...unused];
  rng.note?.({ kind: "damage", dice, rolled: result });
  return result;
}

/** One instance of damage: an amount and its type (`null`: untyped). */
export interface DamageInstance {
  readonly amount: number;
  readonly type?: string | null;
  /** Resistance or Immunity that something lends the target for a while (Warding Bond; P22). */
  readonly lent?: "resistance" | "immunity";
  /** Resistance doesn't lessen it (Overcome Defenses; our addition). */
  readonly ignores_resistance?: boolean;
  /** Neither Resistance nor Immunity lessens it (Overchannel; our addition). */
  readonly unstoppable?: boolean;
  /** Whoever deals it regains as many Hit Points as gets through (Borrowed Life; our addition). */
  readonly drains?: true;
}

/** The most that damage or healing dice can come to. */
export const mostOf = (parts: readonly DamagePart[]): number =>
  parts.reduce((total, p) => {
    if (!p.dice) return total + p.bonus;
    const { count, sides } = parseDiceExpression(p.dice);
    return total + count * sides + p.bonus;
  }, 0);

/**
 * Damage types the target resists, is vulnerable to, or is immune to. `"all"` in a list means
 * every type (Petrified: Resistance to all damage).
 */
export interface Defenses {
  readonly resistances?: readonly string[];
  readonly vulnerabilities?: readonly string[];
  readonly immunities?: readonly string[];
}

/**
 * The damage an instance really deals, after Immunity, then Resistance (halved, rounded down),
 * then Vulnerability (doubled) (SRD "Order of Application"). Several Resistances to the same
 * damage count once ("No Stacking").
 */
export function adjustDamage(
  instance: DamageInstance,
  defenses: Defenses = {},
): { amount: number; applied: DefenseKind[]; notes: string[]; messages: Message[] } {
  const type = instance.type?.toLowerCase() ?? null;
  const has = (list: readonly string[] = []) =>
    list.includes("all") || (type !== null && list.includes(type));
  const label = type ?? "all";
  const base = Math.max(0, Math.floor(instance.amount));
  if (!instance.unstoppable && (has(defenses.immunities) || instance.lent === "immunity")) {
    const messages = base ? [message("damage.immunity", { type: label, amount: base })] : [];
    return { amount: 0, applied: ["immunity"], notes: texts(messages), messages };
  }
  let amount = base;
  const applied: DefenseKind[] = [];
  const messages: Message[] = [];
  if (
    (has(defenses.resistances) || instance.lent === "resistance") &&
    !instance.ignores_resistance &&
    !instance.unstoppable
  ) {
    amount = Math.floor(amount / 2);
    applied.push("resistance");
    messages.push(message("damage.resistance", { type: label, amount: base, after: amount }));
  }
  if (has(defenses.vulnerabilities)) {
    messages.push(message("damage.vulnerability", { type: label, amount, after: amount * 2 }));
    amount *= 2;
    applied.push("vulnerability");
  }
  return { amount, applied, notes: texts(messages), messages };
}

/** What a creature has before taking damage. */
export interface Vitals {
  readonly hp: number;
  readonly temp: number;
  readonly max: number;
}

export interface DamageResult {
  /** Damage dealt after Immunity, Resistance and Vulnerability, before Temporary Hit Points. */
  readonly dealt: number;
  /** The part of it that Temporary Hit Points absorbed. */
  readonly absorbed: number;
  /** Hit Points and Temporary Hit Points afterwards. */
  readonly hp: number;
  readonly temp: number;
  /** Went from above 0 to 0 Hit Points without dying. */
  readonly dropped_to_zero: boolean;
  /** Died outright: massive damage, or damage at 0 HP at least the Hit Point maximum. */
  readonly died: boolean;
  /** Death Saving Throw failures to add (damage at 0 HP: 1, or 2 from a Critical Hit). */
  readonly death_save_failures: number;
  /** The Constitution save to keep Concentration, if the damage calls for one. */
  readonly concentration_dc: number | null;
  readonly notes: readonly string[];
  /** `notes` as messages (for translation). */
  readonly messages: readonly Message[];
}

/**
 * Bloodied (SRD Rules Glossary): at half its Hit Point maximum or fewer, 0 included; Temporary
 * Hit Points don't count. `maxHp` is the current maximum (after any reduction).
 */
export function isBloodied(hp: number, maxHp: number): boolean {
  return hp * 2 <= maxHp;
}

/**
 * Take one or more instances of damage (SRD "Damage and Healing"): each is adjusted for the
 * target's defenses, Temporary Hit Points absorb the total first, then Hit Points drop.
 *
 * Interpretations (flagged in docs/ARCHITECTURE.md): damage fully absorbed by Temporary Hit
 * Points causes no Death Saving Throw failure. It does call for a Concentration save, and the DC
 * uses all the damage dealt (ruling D37).
 */
export function takeDamage(
  vitals: Vitals,
  instances: readonly DamageInstance[],
  defenses: Defenses = {},
  { critical = false }: { critical?: boolean } = {},
): DamageResult {
  const messages: Message[] = [];
  let dealt = 0;
  for (const instance of instances) {
    const adjusted = adjustDamage(instance, defenses);
    dealt += adjusted.amount;
    messages.push(...adjusted.messages);
  }
  const absorbed = Math.min(vitals.temp, dealt);
  if (absorbed) messages.push(message("damage.absorbed", { amount: absorbed }));
  const rest = dealt - absorbed;
  const result = {
    dealt,
    absorbed,
    hp: vitals.hp,
    temp: vitals.temp - absorbed,
    dropped_to_zero: false,
    died: false,
    death_save_failures: 0,
    concentration_dc: dealt > 0 ? Math.min(30, Math.max(10, Math.floor(dealt / 2))) : null,
  };
  const done = (more: Partial<DamageResult>, last?: Message): DamageResult => {
    const all = last ? [...messages, last] : messages;
    return { ...result, ...more, notes: texts(all), messages: all };
  };
  if (vitals.hp === 0) {
    if (rest >= vitals.max) return done({ died: true }, message("damage.at_zero_dies"));
    if (rest > 0) {
      const failures = critical ? 2 : 1;
      return done({ death_save_failures: failures }, message("damage.at_zero", { failures }));
    }
    return done({});
  }
  const after = vitals.hp - rest;
  if (after > 0) return done({ hp: after });
  if (-after >= vitals.max) return done({ hp: 0, died: true }, message("damage.massive"));
  return done({ hp: 0, dropped_to_zero: true });
}

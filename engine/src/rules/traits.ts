/**
 * Monsters' traits of moving, light and touch (P30; our addition). `MonsterActionSchema` has their
 * data, and `services/encounter.ts` asks here what they change.
 */

import type { DamageType, MonsterAction, MonsterDef } from "../models/content";
import type { EncounterCombatant } from "../models/encounter";
import type { Combatant, RollDie, RollModeEffect } from "./combatant";
import type { Body, Ground } from "./grid";
import type { AttackLine } from "./sheet";

type With<K extends keyof MonsterAction> = MonsterAction & {
  [P in K]-?: NonNullable<MonsterAction[P]>;
};

/** Its trait that has this field, or `undefined`. */
export const traitWith = <K extends keyof MonsterAction>(
  def: MonsterDef | null,
  field: K,
): With<K> | undefined => def?.traits.find((t) => t[field]) as With<K> | undefined;

/** Feet below the ground a creature this many squares wide is once it has burrowed. */
export const depthOf = (size: number): number => -5 * size;
export const isBuried = (x: { readonly altitude?: number }): boolean => (x.altitude ?? 0) < 0;

/**
 * Whether the ground is between two creatures: one of them has burrowed, unless both have and are
 * beside each other. It gives Total Cover and stops sight.
 */
export const groundBetween = (
  a: { readonly altitude?: number },
  b: { readonly altitude?: number },
  feet: number,
): boolean => isBuried(a) !== isBuried(b) || (isBuried(a) && feet > 5);

/** What its body gets past, for its own steps. */
export function bodyOf(def: MonsterDef | null): Body {
  if (!def) return {};
  return {
    ...(traitWith(def, "incorporeal") ? { ghostly: true } : {}),
    ...(traitWith(def, "flows") ? { flows: true } : {}),
    ...(traitWith(def, "burrows_rock") ? { rock: true } : {}),
  };
}

/** Whether a creature with one stat block can stop in the space of one with the other. */
export function sharesSpace(
  mover: MonsterDef | null,
  other: MonsterDef | null,
  allies: boolean,
): boolean {
  const own = traitWith(mover, "shares_space")?.shares_space;
  const its = traitWith(other, "shares_space")?.shares_space;
  return own === "swarm" || own === "all" || (own === "enemies" && !allies) || its === "swarm";
}

/** Feet it jumps by its own trait, or `null` when it jumps like anyone else. */
export function leapOf(
  def: MonsterDef,
  { run, up }: { run: number; up: boolean },
): { feet: number | null; score: number } {
  const leap = traitWith(def, "leap")?.leap;
  const score = leap?.by_dexterity ? def.abilities.dex : def.abilities.str;
  const feet = leap && run >= leap.run ? ((up ? leap.high : leap.long) ?? null) : null;
  return { feet, score };
}

/** SRD "Exhaustion" (p. 181): "your Speed is reduced by a number of feet equal to 5 times your Exhaustion level". */
export const slowedByExhaustion = (c: EncounterCombatant): number => 5 * (c.exhaustion ?? 0);

/** Whether the light in a space counts for a trait: sunlight, or any Bright Light. */
const lightCounts = (
  kind: "sunlight" | "bright",
  ground: Ground | null,
  light: "bright" | "dim" | "dark" | null,
): boolean => (kind === "sunlight" ? ground?.sunlit === true : light === "bright");

/** The sunlight damage it takes when it starts its turn where it is, or 0. */
export function sunDamage(
  def: MonsterDef,
  ground: Ground | null,
): { name: string; amount: number } {
  const trait = traitWith(def, "light_weakness");
  const amount = trait?.light_weakness.damage ?? 0;
  return { name: trait?.name ?? "", amount: ground?.sunlit ? amount : 0 };
}

/** Attack lines after acid: a penalty to attack rolls, and none left at -5 (Corrosive Form). */
function corrodedAttacks(c: EncounterCombatant, attacks: readonly AttackLine[]): AttackLine[] {
  const worn = c.corroded?.weapons ?? {};
  return attacks
    .filter((a) => (worn[a.name] ?? 0) < 5)
    .map((a) => (worn[a.name] ? { ...a, attack_bonus: a.attack_bonus - (worn[a.name] ?? 0) } : a));
}

/**
 * A creature's view with what its traits, its Exhaustion and its corroded gear change. `def` is
 * `null` for a character, whose sheet counts its Exhaustion.
 */
export function withTraits(
  view: Combatant,
  c: EncounterCombatant,
  def: MonsterDef | null,
  ground: () => Ground | null,
  light: () => "bright" | "dim" | "dark" | null,
  soaked: () => boolean = () => false,
): Combatant {
  let out = view;
  if (c.corroded) {
    out = {
      ...out,
      armor_class: out.armor_class - c.corroded.armor,
      attacks: corrodedAttacks(c, out.attacks),
    };
  }
  if (c.exposed?.length) {
    const vulnerabilities = [...(out.defenses.vulnerabilities ?? []), ...c.exposed];
    out = { ...out, defenses: { ...out.defenses, vulnerabilities } };
  }
  if (!def) return out;
  const modes: RollModeEffect[] = [];
  const weak = traitWith(def, "light_weakness");
  if (weak && lightCounts(weak.light_weakness.light, ground(), light())) {
    const { rolls } = weak.light_weakness;
    modes.push({ label: weak.name, mode: "disadvantage", rolls, abilities: [], against: false });
  }
  const blurred = traitWith(def, "blurred");
  const shows =
    (blurred?.blurred !== "dim" || light() === "dim") && !(blurred?.washes_off && soaked());
  if (blurred && shows && !view.conditions.includes("incapacitated")) {
    const what = { mode: "disadvantage", rolls: ["attack"], abilities: [], against: true } as const;
    modes.push({ label: blurred.name, ...what });
  }
  // "When you make a D20 Test, the roll is reduced by 2 times your Exhaustion level" (p. 181).
  const tired: RollDie[] = c.exhaustion
    ? [
        {
          label: "Exhaustion",
          rolls: ["attack", "save", "check"],
          abilities: [],
          dice: null,
          bonus: 2 * c.exhaustion,
          sign: -1,
        },
      ]
    : [];
  const proof = traitWith(def, "magic_proof");
  return {
    ...out,
    ...(modes.length ? { roll_modes: [...(out.roll_modes ?? []), ...modes] } : {}),
    ...(tired.length ? { roll_dice: [...(out.roll_dice ?? []), ...tired] } : {}),
    ...(proof ? { magic_proof: proof.name } : {}),
  };
}

const MADE = new WeakMap<MonsterDef, Map<string, MonsterDef>>();
/**
 * A stat block with what it leaves to the GM: the Half-Dragon's Draconic Origin, whose Resistance
 * and damage are of that type, and whether a Swarm of Insects climbs or flies.
 */
export const awayFromHome = (def: MonsterDef): MonsterDef => {
  const made = AWAY.get(def) ?? { ...def, actions: def.actions.filter((a) => !a.at_home) };
  AWAY.set(def, made);
  return made;
};
const AWAY = new WeakMap<MonsterDef, MonsterDef>();

export function withChoices(
  def: MonsterDef,
  origin: DamageType | undefined,
  insects: "climb" | "fly" | undefined,
  home?: "away" | "home",
): MonsterDef {
  if (home !== "home" && def.actions.some((a) => a.at_home)) return awayFromHome(def);
  const written = traitWith(def, "origin")?.origin;
  const feet = traitWith(def, "climbs_or_flies")?.climbs_or_flies;
  if (!written && !feet) return def;
  const born = origin ?? written;
  const way = insects ?? "climb";
  const known = MADE.get(def) ?? new Map<string, MonsterDef>();
  MADE.set(def, known);
  const key = `${born} ${way}`;
  let made = known.get(key);
  if (!made) {
    const swap = <T extends { type: DamageType }>(parts: readonly T[]) =>
      parts.map((p) => (born && p.type === written ? { ...p, type: born } : p));
    made = {
      ...def,
      speed: feet ? { ...def.speed, [way]: feet } : def.speed,
      resistances: written && born ? [...def.resistances, born] : def.resistances,
      actions: def.actions.map((a) => ({
        ...a,
        attack: a.attack && { ...a.attack, damage: swap(a.attack.damage) },
        save: a.save && { ...a.save, damage: swap(a.save.damage) },
      })),
    };
    known.set(key, made);
  }
  return made;
}

/**
 * Whether an attack is made with a weapon and not with claws or teeth. A stat block doesn't say
 * so, but it names a weapon after one in the weapons table, or calls it a Blade.
 */
export const usesWeapon = (line: AttackLine, weapons: readonly string[]): boolean =>
  line.weapon || [...weapons, "Blade"].some((name) => ` ${line.name} `.includes(` ${name} `));

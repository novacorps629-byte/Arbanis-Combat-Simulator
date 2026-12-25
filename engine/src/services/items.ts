/**
 * Magic items in an encounter (our addition, P45): what a creature carries, the powers it can use,
 * and what items change on a stat block's creature. A character's sheet has its items in it already.
 */

import { type Catalog, lookup } from "../content/catalog";
import {
  ABILITIES,
  type Ability,
  type Grants,
  type ItemPower,
  type MagicItemDef,
  type SpellDef,
  type WeaponDef,
} from "../models/content";
import type { EncounterCombatant } from "../models/encounter";
import type { ItemInstance } from "../models/state";
import type { Combatant } from "../rules/combatant";
import { formatDamage } from "../rules/damage";
import { abilityModifier } from "../rules/dice";
import { changedWeapon, itemGrants, withAmmunition, withBonus, withItemHits } from "../rules/items";
import type { AttackLine, CarriedItem } from "../rules/sheet";
import { parseRange } from "../rules/weapons";
import { carriedItems, usesOfPower } from "./play";

/** One of a carried item's powers, and whether it can be used. */
export interface CarriedPower {
  readonly item: CarriedItem;
  readonly instance: ItemInstance;
  readonly power: ItemPower;
  /** What using it does, as a spell; `null` when it switches a toggle. */
  readonly spell: SpellDef | null;
  /** The toggle it switches (`item:i1:flames`), and whether it's on. */
  readonly toggle: string | null;
  readonly on: boolean;
  /** Charges it could take now, the least first; empty without enough of them. */
  readonly charges: readonly number[];
  /** Uses left; `null` when they aren't limited. */
  readonly uses: number | null;
  /** Why it can't be used, if so. */
  readonly blocked: "inactive" | "toggle" | "class" | "charges" | "uses" | null;
}

/** The id under which `createCatalog` files what a power does. */
export const powerSpell = (item: string, power: string): string => `${item}--${power}`;

/** What something is carried by: its items, the toggles it has on, and its classes. */
export interface Carrier {
  readonly inventory: readonly ItemInstance[];
  readonly active: readonly string[];
  readonly classes: readonly string[];
}

/** Every power of everything it carries. */
export function carriedPowers(carrier: Carrier, catalog: Catalog): CarriedPower[] {
  const items = carriedItems(carrier, catalog);
  return items.flatMap((item, i) =>
    (item.magic?.powers ?? []).map((power): CarriedPower => {
      const instance = carrier.inventory[i] as ItemInstance;
      const magic = item.magic as MagicItemDef;
      const key = (toggle: string) => `item:${item.id}:${toggle}`;
      const toggle = power.toggles ? key(power.toggles) : null;
      const on = toggle !== null && carrier.active.includes(toggle);
      const left = item.charges_left ?? 0;
      const most = Math.min(power.most ?? power.cost, left);
      const charges = Array.from(
        { length: Math.max(0, most - power.cost + 1) },
        (_, n) => power.cost + n,
      );
      const uses =
        power.uses === undefined
          ? null
          : Math.max(0, power.uses - (instance.powers_spent?.[usesOfPower(power)] ?? 0));
      // A potion or a thrown bead needs no hand before it's used.
      const usable = item.active || (power.uses_up && !magic.attunement);
      const wrongClass =
        power.classes.length > 0 && !power.classes.some((x) => carrier.classes.includes(x));
      const variant = power.variants && !power.variants.includes(item.variant ?? "");
      let blocked: CarriedPower["blocked"] = null;
      if (!usable || variant) blocked = "inactive";
      else if (power.while_active && !carrier.active.includes(key(power.while_active))) {
        blocked = "toggle";
      } else if (wrongClass) blocked = "class";
      else if (!on && !charges.length) blocked = "charges";
      else if (!on && uses === 0) blocked = "uses";
      const spell = power.toggles
        ? null
        : (lookup(catalog.spells, power.spell ?? powerSpell(magic.id, power.id)) ?? null);
      return { item, instance, power, spell, toggle, on, charges, uses, blocked };
    }),
  );
}

// --- a stat block's creature with items -------------------------------------------------------

/** What its active items and their toggles grant a creature with a stat block. */
export function grantsOf(
  c: EncounterCombatant,
  catalog: Catalog,
): { name: string; grants: Grants }[] {
  if (!c.items?.length) return [];
  return carriedItems({ inventory: c.items }, catalog).flatMap((i) => {
    if (!i.active || !i.magic) return [];
    const grants = itemGrants(i.magic, i.variant);
    const on = grants.toggles.filter((t) => c.active?.includes(`item:${i.id}:${t.id}`));
    return [grants, ...on.map((t) => t.grants)].map((x) => ({ name: i.name, grants: x }));
  });
}

/** The sum of the plain bonuses to `target`; what depends on armor isn't known for a stat block. */
const added = (all: readonly { grants: Grants }[], target: string): number =>
  all
    .flatMap(({ grants }) => grants.effects)
    .filter((x) => x.target === target && x.op === "add" && x.when === null)
    .reduce((sum, x) => sum + (typeof x.value === "number" ? x.value : 0), 0);

/** The best that its items set `target` to, or 0. */
const best = (all: readonly { grants: Grants }[], target: string): number =>
  Math.max(
    0,
    ...all
      .flatMap(({ grants }) => grants.effects)
      .filter((x) => x.target === target && x.op !== "add")
      .map((x) => (typeof x.value === "number" ? x.value : 0)),
  );

/** One of its speeds with its items: Boots of Speed, Wings of Flying. */
export function speedWithItems(
  c: EncounterCombatant,
  catalog: Catalog,
  kind: "walk" | "climb" | "fly" | "swim",
  own: (kind: "walk" | "climb" | "fly" | "swim") => number,
): number {
  const all = grantsOf(c, catalog);
  if (!all.length) return own(kind);
  const walk = Math.max(own("walk"), best(all, "speed")) + added(all, "speed");
  if (kind === "walk") return own("walk") > 0 ? walk : 0;
  const equal = all.some(({ grants }) =>
    grants.effects.some((x) => x.target === `speed.${kind}` && x.op === "add"),
  );
  const lent = Math.max(best(all, `speed.${kind}`), equal ? walk : 0);
  return Math.max(own(kind), own("walk") > 0 ? lent : 0);
}

/** An attack line with a magic weapon a stat block doesn't have an attack for. */
function newLine(weapon: WeaponDef, name: string, view: Combatant): AttackLine {
  const { str, dex } = view.modifiers;
  const finesse = weapon.properties.includes("finesse") && dex > str;
  const ability: Ability = finesse || weapon.kind === "ranged" ? "dex" : "str";
  const modifier = view.modifiers[ability];
  const part = (dice: string) =>
    /^\d+$/.test(dice)
      ? { dice: null, bonus: Number(dice), type: weapon.damage_type }
      : { dice, bonus: modifier, type: weapon.damage_type };
  const damage_parts = [part(weapon.damage)];
  return {
    name,
    kind: weapon.kind,
    ability: null,
    weapon: true,
    properties: weapon.properties,
    riders: [],
    attack_bonus: modifier + view.proficiency_bonus,
    damage: formatDamage(damage_parts),
    damage_type: weapon.damage_type,
    damage_parts,
    two_handed_damage_parts: weapon.versatile_damage ? [part(weapon.versatile_damage)] : null,
    light_extra_damage_parts: null,
    cleave_damage_parts: null,
    mastery: null,
    notes: [],
    reach: weapon.kind === "melee" ? (weapon.properties.includes("reach") ? 10 : 5) : null,
    range: parseRange(weapon.range),
  };
}

/** Its attacks with its magic weapons: its own attack of that name is made with it. */
function attacksWith(
  view: Combatant,
  c: EncounterCombatant,
  items: readonly CarriedItem[],
  catalog: Catalog,
): AttackLine[] {
  const attacks = [...view.attacks];
  for (const i of items) {
    const plain = lookup(catalog.weapons, i.base);
    const magic = i.magic;
    if (!plain || !magic || (magic.attunement && !i.attuned)) continue;
    const weapon = changedWeapon(plain, magic, i.charges_left ?? null);
    const at = attacks.findIndex((a) => !a.item && a.name === plain.name);
    const own = attacks[at];
    const on = (toggle: string) => c.active?.includes(`item:${i.id}:${toggle}`) ?? false;
    let line = own ?? newLine(weapon, i.name, view);
    if (own && magic.weapon) {
      const type = weapon.damage_type;
      line = {
        ...own,
        damage_type: type,
        damage_parts: own.damage_parts.map((p, n) => (n === 0 ? { ...p, type } : p)),
        range: own.range ?? parseRange(weapon.range),
      };
    }
    const { attack, damage } = magic.bonus;
    line = { ...withBonus(line, attack, damage), item: i.id, base: plain.id };
    line = withItemHits(line, magic, on, i.variant);
    if (own) attacks[at] = line;
    else attacks.push(line);
  }
  // Magic ammunition for each weapon that fires it.
  return attacks.flatMap((line) => {
    const weapon = Object.values(catalog.weapons).find(
      (w) => w.id === line.base || (!line.base && w.name === line.name),
    );
    if (!weapon?.properties.includes("ammunition")) return [line];
    const held = items.find((i) => i.id === line.item);
    const more = withAmmunition(line, weapon, held?.magic ?? null, items).map((x) => {
      const ammo = items.find((i) => i.id === x.ammunition) as CarriedItem;
      return withItemHits(x, ammo.magic as MagicItemDef, () => false, ammo.variant);
    });
    return [line, ...more];
  });
}

/**
 * A stat block's creature with the magic items it carries. The SRD's stat blocks have their armor,
 * Strength and weapons worked in, so an item only adds what it changes: +1 for Armor, +1.
 */
export function withItems(view: Combatant, c: EncounterCombatant, catalog: Catalog): Combatant {
  if (!c.items?.length) return view;
  const items = carriedItems({ inventory: c.items }, catalog);
  const all = grantsOf(c, catalog);
  const working = items.filter((i) => i.active && i.magic);
  // Belt of Giant Strength: its melee attacks, checks and saves go by the new score.
  const raise = (a: Ability): number => {
    const score = best(all, `score.${a}`);
    const now = view.modifiers[a];
    return (score ? Math.max(0, abilityModifier(score) - now) : 0) + added(all, `score.${a}`) / 2;
  };
  const up = Object.fromEntries(ABILITIES.map((a) => [a, Math.floor(raise(a))])) as Record<
    Ability,
    number
  >;
  const plus = <K extends string>(of: Readonly<Record<K, number>>, more: (key: K) => number) =>
    Object.fromEntries(
      (Object.entries(of) as [K, number][]).map(([k, v]) => [k, v + more(k)]),
    ) as Record<K, number>;
  const saves = added(all, "saves");
  const checks = added(all, "checks");
  const armor = working.reduce((sum, i) => sum + (i.magic?.bonus.ac ?? 0), 0);
  const spells = working.reduce((sum, i) => sum + (i.magic?.bonus.spell_attack ?? 0), 0);
  const dc = added(all, "spell.save_dc");
  const strong = up.str
    ? view.attacks.map((a) =>
        a.kind === "melee" && a.weapon !== false ? withBonus(a, up.str, up.str) : a,
      )
    : view.attacks;
  const each = <T>(list: (g: Grants) => readonly T[]) => all.flatMap(({ grants }) => list(grants));
  const stronger = { ...view, modifiers: plus(view.modifiers, (a) => up[a]), attacks: strong };
  return {
    ...stronger,
    armor_class: view.armor_class + armor + added(all, "ac"),
    ranged_ac: added(all, "ac.ranged"),
    saving_throws: plus(view.saving_throws, (a) => saves + added(all, `save.${a}`) + up[a]),
    ability_checks: plus(view.ability_checks, (a) => checks + up[a]),
    defenses: {
      resistances: [...(view.defenses.resistances ?? []), ...each((g) => g.resistances)],
      vulnerabilities: [
        ...(view.defenses.vulnerabilities ?? []),
        ...each((g) => g.vulnerabilities ?? []),
      ],
      immunities: [...(view.defenses.immunities ?? []), ...each((g) => g.immunities ?? [])],
    },
    condition_immunities: [
      ...view.condition_immunities,
      ...each((g) => g.condition_immunities.map((x) => x.condition)),
    ],
    advantages: [
      ...view.advantages,
      ...each((g) => g.advantages.map((x) => (typeof x === "string" ? x : x.target))),
    ],
    rules: [...view.rules, ...each((g) => g.rules)],
    spellcasting: view.spellcasting.map((x) => ({
      ...x,
      save_dc: x.save_dc + dc,
      attack_bonus: x.attack_bonus + spells,
    })),
    attacks: attacksWith(stronger, c, items, catalog),
  };
}

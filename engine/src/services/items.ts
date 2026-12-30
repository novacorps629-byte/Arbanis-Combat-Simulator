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
  type MonsterDef,
  type SpellDef,
  type WeaponDef,
} from "../models/content";
import type { EncounterCombatant } from "../models/encounter";
import type { ItemInstance } from "../models/state";
import type { Combatant } from "../rules/combatant";
import { formatDamage } from "../rules/damage";
import { abilityModifier, parseDiceExpression } from "../rules/dice";
import { changedWeapon, itemGrants, withAmmunition, withBonus, withItemHits } from "../rules/items";
import { type AttackLine, type CarriedItem, withPlainRiders } from "../rules/sheet";
import { parseRange } from "../rules/weapons";
import { carriedItems, usesOfPower } from "./play";
import { type Verse, versePower } from "./verses";

/** One of a carried item's powers, and whether it can be used. */
export interface CarriedPower {
  readonly item: CarriedItem;
  readonly instance: ItemInstance;
  /** A planted verse has a spellcasting ability modifier of its own as well. */
  readonly power: ItemPower & { readonly modifier?: number };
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
  readonly blocked: "inactive" | "toggle" | "class" | "charges" | "uses" | "slow" | null;
}

/** The id under which `createCatalog` files what a power does. */
export const powerSpell = (item: string, power: string): string => `${item}--${power}`;

/** What something is carried by: its items, the toggles it has on, and its classes. */
export interface Carrier {
  readonly inventory: readonly ItemInstance[];
  readonly active: readonly string[];
  readonly classes: readonly string[];
  /** It can read any Spell Scroll (Use Magic Device; P46). */
  readonly reads_all?: boolean;
  /** A verse that a Bard of the College of the Cant planted with it. */
  readonly verse?: Verse;
}

/**
 * SRD p. 245, Spell Scroll (P46): "The level of the spell on the scroll determines the spell's saving
 * throw DC and attack bonus".
 */
const SCROLL_NUMBERS = [
  { most: 2, dc: 13, attack_bonus: 5 },
  { most: 4, dc: 15, attack_bonus: 7 },
  { most: 6, dc: 17, attack_bonus: 9 },
  { most: 8, dc: 18, attack_bonus: 10 },
  { most: 9, dc: 19, attack_bonus: 11 },
] as const;

/** Reading a scroll takes "the spell's normal casting time" (SRD p. 245). `null`: too long. */
const readingTime = ({ casting_time: time }: SpellDef): ItemPower["economy"] | null =>
  /^Bonus Action/.test(time) ? "bonus_action" : /^Action/.test(time) ? "action" : null;

/** The power of a scroll, for the spell that is written on it. */
function written(power: ItemPower, spell: SpellDef): ItemPower {
  const { dc, attack_bonus } = SCROLL_NUMBERS.find(({ most }) => spell.level <= most) as {
    dc: number;
    attack_bonus: number;
  };
  const economy = readingTime(spell) ?? "action";
  return { ...power, spell: spell.id, name: spell.name, economy, dc, attack_bonus };
}

/** Every power of everything it carries. */
export function carriedPowers(carrier: Carrier, catalog: Catalog): CarriedPower[] {
  const items = carriedItems(carrier, catalog);
  const planted = carrier.verse && lookup(catalog.spells, carrier.verse.spell);
  const verses = carrier.verse && planted ? [versePower(carrier.verse, planted)] : [];
  const own = items.flatMap((item, i) =>
    (item.magic?.powers ?? []).map((own): CarriedPower => {
      const instance = carrier.inventory[i] as ItemInstance;
      const magic = item.magic as MagicItemDef;
      const text =
        own.spell === "$variant" ? lookup(catalog.spells, item.variant ?? "") : undefined;
      const power = text ? written(own, text) : own;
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
      // The snake that a Staff of the Python has become still answers its owner.
      const answers = power.recalls && item.away && (!magic.attunement || item.attuned);
      const usable = item.active || answers || (power.uses_up && !magic.attunement);
      const wrongClass =
        power.classes.length > 0 && !power.classes.some((x) => carrier.classes.includes(x));
      const variant = power.variants && !power.variants.includes(item.variant ?? "");
      let blocked: CarriedPower["blocked"] = null;
      if (!usable || variant) blocked = "inactive";
      else if (text && !carrier.reads_all && !text.lists.some((x) => carrier.classes.includes(x))) {
        // "If the spell is on your spell list, you can read the scroll". For others it is unintelligible.
        blocked = "class";
      } else if (text && !readingTime(text)) blocked = "slow";
      else if (power.while_active && !carrier.active.includes(key(power.while_active))) {
        blocked = "toggle";
      } else if (wrongClass) blocked = "class";
      else if (!on && !charges.length) blocked = "charges";
      else if (!on && uses === 0) blocked = "uses";
      const spell = power.toggles
        ? null
        : (lookup(
            catalog.spells,
            power.spell && !power.changes ? power.spell : powerSpell(magic.id, power.id),
          ) ?? null);
      return { item, instance, power, spell, toggle, on, charges, uses, blocked };
    }),
  );
  return [...own, ...verses];
}

// --- a stat block's creature with items -------------------------------------------------------

/** What its active items and their toggles grant a creature with a stat block. */
export function grantsOf(
  c: EncounterCombatant,
  catalog: Catalog,
): { name: string; grants: Grants }[] {
  if (!c.items?.length) return [];
  return carriedItems({ inventory: c.items, active: c.active }, catalog).flatMap((i) => {
    if (!i.active || !i.magic) return [];
    const grants = itemGrants(i.magic, i.variant);
    const on = grants.toggles.filter((t) => c.active?.includes(`item:${i.id}:${t.id}`));
    return [grants, ...on.map((t) => t.grants)].map((x) => ({ name: i.name, grants: x }));
  });
}

/**
 * The sum of the plain bonuses to `target`. Without armor and Shield, those that ask for that count
 * too (Bracers of Defense).
 */
const added = (all: readonly { grants: Grants }[], target: string, unarmored = false): number =>
  all
    .flatMap(({ grants }) => grants.effects)
    .filter((x) => x.target === target && x.op === "add")
    .filter((x) => x.when === null || (unarmored && x.when === "unarmored"))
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

/** The classes a stat block names after the creature type: "Humanoid (Wizard)" (SRD p. 256). */
export const classesOf = (def: MonsterDef | undefined, catalog: Catalog): string[] =>
  Object.values(catalog.classes)
    .filter(({ name }) => def?.creature_type.includes(`(${name})`))
    .map(({ id }) => id);

/**
 * How many Hit Points more its maximum is, with a higher Constitution from its items (Amulet of
 * Health): one for each of its Hit Dice for each point its modifier rises.
 */
export function extraHitPoints(def: MonsterDef, c: EncounterCombatant, catalog: Catalog): number {
  if (!c.items?.length || !def.hit_dice) return 0;
  const all = grantsOf(c, catalog);
  const own = def.abilities.con;
  const score = Math.max(own, best(all, "score.con")) + added(all, "score.con");
  const { count } = parseDiceExpression(def.hit_dice);
  return Math.max(0, count * (abilityModifier(score) - abilityModifier(own)));
}

/**
 * Its Armor Class with what it wears. Its stat block has its own armor and Shield worked in, and
 * they are in its Gear entry. "You may equip monsters with additional gear however you like", and
 * "Monsters have proficiency with their equipment" (SRD p. 255): so a Shield adds its 2 for whoever
 * has none yet, and other armor counts as it would for anyone, if that is better.
 */
function armorWith(
  view: Combatant,
  gear: string,
  items: readonly CarriedItem[],
  all: readonly { grants: Grants }[],
  modifiers: Record<Ability, number>,
  catalog: Catalog,
): number {
  const own = Object.values(catalog.armor).filter(({ name }) => gear.split(", ").includes(name));
  const hasShield = own.some(({ category }) => category === "shield");
  const worn = items.flatMap((i) => {
    const armor = i.equipped ? lookup(catalog.armor, i.base) : undefined;
    const bonus = i.active && i.magic ? i.magic.bonus.ac : 0;
    return armor ? [{ armor, bonus }] : [];
  });
  const shield = worn.find(({ armor }) => armor.category === "shield");
  const body = worn.find(({ armor }) => armor.category !== "shield");
  const plain = items
    .filter((i) => i.active && i.magic && !lookup(catalog.armor, i.base))
    .reduce((sum, i) => sum + (i.magic?.bonus.ac ?? 0), 0);
  let ac = view.armor_class;
  if (body && own.some(({ id }) => id === body.armor.id)) ac += body.bonus;
  else if (body) {
    const { base_ac, dex_cap } = body.armor;
    const total =
      base_ac + body.bonus + (dex_cap === null ? modifiers.dex : Math.min(modifiers.dex, dex_cap));
    ac = Math.max(ac, total + (hasShield ? 2 : 0));
  }
  // Magic armor without a base is its own armor, or armor all the same.
  const clad = items.some(
    (i) => i.equipped && ["armor", "shield"].includes(i.magic?.base?.kind ?? ""),
  );
  if (!clad && !own.length) {
    // Robe of the Archmagi: "If you aren't wearing armor, your base Armor Class is 15 plus your
    // Dexterity modifier."
    for (const calc of all.flatMap(({ grants }) => grants.ac_calculations)) {
      ac = Math.max(
        ac,
        calc.abilities.reduce((sum, a) => sum + modifiers[a], calc.base),
      );
    }
  }
  if (shield) ac += shield.bonus + (hasShield ? 0 : shield.armor.base_ac);
  return ac + plain + added(all, "ac", !own.length && !clad);
}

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
    if (!plain || !magic || i.away || (magic.attunement && !i.attuned)) continue;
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
        // A range of its own counts before the stat block's: the Knotted Spear flies 60 feet for a Guard too.
        range: magic.weapon.range ? parseRange(weapon.range) : (own.range ?? parseRange(weapon.range)),
      };
    }
    const { attack, damage } = magic.bonus;
    line = { ...withBonus(line, attack, damage), item: i.id, base: plain.id };
    line = withItemHits(line, magic, on, i.variant, i.knots);
    if (own) attacks[at] = line;
    else attacks.push(line);
  }
  // Bracers of Archery, and the flames of a Helm of Brilliance.
  const riders = grantsOf(c, catalog).flatMap(({ grants }) => grants.damage_riders);
  for (const [i, line] of riders.length ? attacks.entries() : []) {
    const named = Object.values(catalog.weapons).find(({ name }) => name === line.name)?.id;
    const base = line.base ?? named;
    const weapon = line.weapon || base !== undefined;
    attacks[i] = {
      ...withPlainRiders({ ...line, weapon, ...(base && { base }) }, riders),
      weapon: line.weapon,
      base: line.base,
    };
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
  const items = carriedItems({ inventory: c.items, active: c.active }, catalog);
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
  const gear = lookup(catalog.monsters, c.monster ?? "")?.gear ?? "";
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
    armor_class: armorWith(view, gear, items, all, stronger.modifiers, catalog),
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

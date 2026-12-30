/**
 * What magic weapons and ammunition change about an attack (our addition, P45). Shared by a
 * character's sheet and by a stat block's creature that carries one.
 */

import type { Grants, ItemHit, MagicItemDef, WeaponDef } from "../models/content";
import { mergeGrants } from "./build-resolution";
import { type DamagePart, formatDamage, isPlain } from "./damage";
import type { AttackLine, CarriedItem } from "./sheet";

/** What an item grants, with what its kind adds (Ring of Resistance: the damage type). */
export function itemGrants(magic: MagicItemDef, variant: string | null): Grants {
  const kind = magic.variants.find((v) => v.id === variant);
  return kind ? mergeGrants(magic.grants, kind.grants) : magic.grants;
}

/** The weapon a magic weapon is made from, as its magic changes it (Sun Blade, Dwarven Thrower). */
export function changedWeapon(
  weapon: WeaponDef,
  magic: MagicItemDef,
  chargesLeft: number | null,
): WeaponDef {
  const change = magic.weapon;
  if (!change) return weapon;
  // Without a charge it can't be thrown.
  const throws = !change.throw_charge || (chargesLeft ?? 0) > 0;
  return {
    ...weapon,
    damage_type: change.damage_type ?? weapon.damage_type,
    properties: [...new Set([...weapon.properties, ...(throws ? (change.properties ?? []) : [])])],
    range: (throws && change.range) || weapon.range,
  };
}

/** SRD p. 89 to 91: what each weapon fires. */
export const FIRES: Readonly<Record<string, string>> = {
  blowgun: "blowgun-needle",
  "hand-crossbow": "crossbow-bolt",
  "heavy-crossbow": "crossbow-bolt",
  "light-crossbow": "crossbow-bolt",
  longbow: "arrow",
  musket: "firearm-bullet",
  pistol: "firearm-bullet",
  shortbow: "arrow",
  sling: "sling-bullet",
};

/**
 * One more attack for each kind of magic ammunition a weapon can fire: "You have a bonus to attack
 * rolls and damage rolls made with this piece of magic ammunition" (SRD p. 210).
 */
export function withAmmunition(
  line: AttackLine,
  weapon: WeaponDef,
  magic: MagicItemDef | null,
  items: readonly CarriedItem[],
): AttackLine[] {
  if (!FIRES[weapon.id] || magic?.weapon?.no_ammunition) return [];
  return items
    .filter((i) => i.magic?.base?.kind === "ammunition" && i.base === FIRES[weapon.id] && i.qty > 0)
    .map((i) => {
      const { attack, damage } = (i.magic as MagicItemDef).bonus;
      const more = withBonus(line, attack, damage);
      return { ...more, name: `${line.name} with ${i.name}`, ammunition: i.id };
    });
}

/** A line with a bonus on the attack roll and on the weapon's own damage. */
export function withBonus(line: AttackLine, attack: number, damage: number): AttackLine {
  const more = <T extends readonly DamagePart[] | null>(parts: T) =>
    (parts?.map((p, i) => (i === 0 ? { ...p, bonus: p.bonus + damage } : p)) ?? null) as T;
  const damage_parts = more(line.damage_parts);
  return {
    ...line,
    attack_bonus: line.attack_bonus + attack,
    damage: formatDamage(damage_parts.filter(isPlain)),
    damage_parts,
    two_handed_damage_parts: more(line.two_handed_damage_parts),
    light_extra_damage_parts: more(line.light_extra_damage_parts),
    cleave_damage_parts: more(line.cleave_damage_parts),
  };
}

/** Whether a hit does more than damage. What takes a use of a power is asked about then (P46). */
const doesMore = (h: ItemHit): boolean =>
  !!(
    h.power ||
    h.save ||
    h.kills ||
    h.beheads ||
    h.exhaustion ||
    h.drains ||
    h.ends_toggle ||
    h.sunders
  );

/**
 * An attack line with what the item's magic adds: its damage becomes parts of the line, and the
 * rest is left in `on_hit`. `on` says which of the item's toggles are active.
 */
export function withItemHits(
  bare: AttackLine,
  magic: MagicItemDef,
  on: (toggle: string) => boolean,
  variant: string | null,
  knots = 0,
): AttackLine {
  let line = bare;
  const all = (magic.on_hit ?? [])
    .filter((h) => !h.while_active || on(h.while_active))
    // Ammunition of Slaying: "creatures of a particular type", the kind of the item.
    .map((h) => ({ ...h, versus: h.versus.map((t) => (t === "$variant" ? (variant ?? "") : t)) }))
    // Tie a Knot (the Warden's Knotted Spear): only so many of them add to the damage.
    .map((h) =>
      h.knotted ? { ...h, bonus: h.bonus + Math.min(knots, magic.knots?.most ?? 0) } : h,
    );
  // A plain bonus isn't damage of its own (Defender: its +3 less).
  const plain = (h: ItemHit): boolean =>
    h.type === "weapon" &&
    !h.dice &&
    !h.on_20 &&
    !h.thrown &&
    !h.versus.length &&
    !h.not_versus.length &&
    !doesMore(h);
  for (const h of all.filter(plain)) line = withBonus(line, h.attack, h.bonus);
  const hits = all.filter((h) => !plain(h));
  const change = magic.weapon;
  const parts = hits
    .filter((h) => !h.power && (h.dice !== null || h.bonus !== 0))
    .map(
      (h): DamagePart => ({
        dice: h.dice,
        bonus: h.bonus,
        type: h.type === "weapon" ? line.damage_type : h.type,
        extra: true,
        ...(h.on_20 ? { when: "twenty" as const } : {}),
        ...(h.versus.length ? { versus: h.versus } : {}),
        ...(h.not_versus.length ? { not_versus: h.not_versus } : {}),
        ...(h.thrown ? { thrown: true } : {}),
      }),
    );
  const add = <T extends readonly DamagePart[] | null>(to: T) => (to ? [...to, ...parts] : to) as T;
  const always = hits.filter((h) => !h.versus.length && !h.not_versus.length && !h.thrown);
  const damage_parts = add(line.damage_parts);
  const both = add(line.two_handed_damage_parts);
  const shown = formatDamage(damage_parts.filter(isPlain));
  const rest = hits.filter((h) => doesMore(h) || (h.attack && !always.includes(h)));
  return {
    ...line,
    attack_bonus: line.attack_bonus + always.reduce((n, h) => n + h.attack, 0),
    damage: both ? `${shown} (${formatDamage(both.filter(isPlain))} two-handed)` : shown,
    damage_parts,
    two_handed_damage_parts: both,
    light_extra_damage_parts: add(line.light_extra_damage_parts),
    cleave_damage_parts: add(line.cleave_damage_parts),
    ...(rest.length ? { on_hit: [...(line.on_hit ?? []), ...rest] } : {}),
    ...(change?.ignores_resistance ? { ignores_resistance: true } : {}),
    ...(change?.returns ? { returns: true } : {}),
    ...(change?.throw_charge ? { throw_charge: true } : {}),
    ...(change?.bonus_attack ? { bonus_attack: change.bonus_attack } : {}),
  };
}

/**
 * Changing shape (our addition; SRD 5.2.1 pp. 42–43 "Wild Shape", p. 153 "Polymorph" and p. 187
 * "Shape-Shifting"): which forms a Druid may take, and what the sheet or the stat block of a
 * creature is while it has the form of a Beast. The document keeps the form's id and what it comes
 * from, so its true form is there again as soon as that goes.
 */

import { type Catalog, lookup } from "../content/catalog";
import type { CharacterBuild } from "../models/build";
import {
  ABILITIES,
  type Ability,
  type MonsterDef,
  type Size,
  SKILL_ABILITY,
  SKILLS,
  type Skill,
  type SpellDef,
} from "../models/content";
import type { ShapeSource } from "../models/state";
import type { ActiveSource, Resolution } from "./build-resolution";
import { combatantFromMonster } from "./combatant";
import { abilityModifier } from "./dice";
import { type AttackLine, computeSheet, type DerivedSheet, type PlayContext, stat } from "./sheet";

export type { ShapeSource };

const isMind = (a: Ability): boolean => a === "int" || a === "wis" || a === "cha";

/** The Beast Shapes table (p. 42), by Druid level: how many forms, their highest CR, and flying. */
const BEAST_SHAPES = [
  { level: 8, known: 8, cr: 1, fly: true },
  { level: 4, known: 6, cr: 1 / 2, fly: false },
  { level: 2, known: 4, cr: 1 / 4, fly: false },
] as const;

/**
 * A Challenge Rating as a number: `1/4` is 0.25. "None", which only creatures called by a spell or a
 * feature have, counts as 0.
 */
export function challenge(cr: string): number {
  if (cr === "None") return 0;
  const [over, under = "1"] = cr.split("/");
  return Number(over) / Number(under);
}

/** A Beast stat block. A swarm has a type of its own, "Swarm of Tiny Beasts". */
export const isBeast = (def: MonsterDef): boolean => /^Beast\b/.test(def.creature_type);

/** Why a Druid of this level can't know a form, or `null`. */
export function formProblem(
  catalog: Catalog,
  id: string,
  druidLevel: number,
  moon = false,
): "unknown" | "no_beast" | "challenge" | "flies" | null {
  const def = lookup(catalog.monsters, id);
  if (!def) return "unknown";
  if (!isBeast(def)) return "no_beast";
  const row = BEAST_SHAPES.find((x) => druidLevel >= x.level);
  // Circle Forms (Circle of the Moon; our addition): a third of the Druid level, rounded down.
  const most = Math.max(row?.cr ?? 0, moon ? Math.floor(druidLevel / 3) : 0);
  if (!row || challenge(def.cr) > most) return "challenge";
  return !row.fly && (def.speed.fly ?? 0) > 0 ? "flies" : null;
}

/** How many forms a Druid of this level knows. */
export const formsKnown = (druidLevel: number): number =>
  BEAST_SHAPES.find((x) => druidLevel >= x.level)?.known ?? 0;

/** The forms a character can take with Wild Shape: those of its build that its level allows. */
export function knownForms(
  build: CharacterBuild,
  catalog: Catalog,
  druidLevel: number,
  moon = false,
): readonly string[] {
  return [...new Set(build.forms ?? [])]
    .filter((id) => formProblem(catalog, id, druidLevel, moon) === null)
    .slice(0, formsKnown(druidLevel));
}

/** Its first size, lowercase. */
export const formSize = (form: MonsterDef): Size =>
  (form.size.split(" ")[0]?.toLowerCase() ?? "medium") as Size;

/** The feet of a sense in a stat block. */
export const senseFeet = (senses: string, sense: string): number =>
  Number(new RegExp(`${sense} (\\d+) ft`, "i").exec(senses)?.[1] ?? 0);

/** A form's own attack lines, its Unarmed Strike included. */
const formAttacks = (form: MonsterDef): readonly AttackLine[] => combatantFromMonster(form).attacks;

/** What a species gives, but not the feat it grants: only feats and class features are kept. */
const ofSpecies = (src: ActiveSource): boolean =>
  src.key.startsWith("species:") && src.feat === null;

/**
 * Beast Spells (p. 43): "except for any spell that has a Material component with a cost specified
 * or that consumes its Material component".
 */
const castInBeastForm = (spell: SpellDef | undefined): boolean =>
  !!spell && !/\d[\d,]*\+? ?GP|consume/i.test(spell.components);

/** The Circle of the Moon Spells, which its Druid can cast in a form (our addition). */
const MOON_SPELLS = [
  "cure-wounds",
  "moonbeam",
  "starry-wisp",
  "conjure-animals",
  "fount-of-moonlight",
  "mass-cure-wounds",
];

/**
 * A character's sheet in a Wild Shape form (p. 43): "Your game statistics are replaced by the
 * Beast's stat block, but you retain your creature type; Hit Points; Hit Point Dice; Intelligence,
 * Wisdom, and Charisma scores; class features; languages; and feats. You also retain your skill and
 * saving throw proficiencies". Its equipment merges with the form, so it has no effect.
 */
export function wildShapeSheet(
  own: DerivedSheet,
  form: MonsterDef,
  build: CharacterBuild,
  catalog: Catalog,
  res: Resolution,
  play: PlayContext,
): DerivedSheet {
  const shape = { form, attacks: formAttacks(form), own: res };
  const kept = res.without(ofSpecies);
  const sheet = computeSheet(build, catalog, kept, { ...play, items: [], shape });
  const casts = sheet.rules.includes("beast_spells");
  const spells = casts
    ? own.spells.filter((x) => castInBeastForm(lookup(catalog.spells, x.id)))
    : sheet.rules.includes("circle_forms")
      ? own.spells.filter((x) => MOON_SPELLS.includes(x.id))
      : [];
  return {
    ...sheet,
    max_hp: own.max_hp,
    tools: own.tools,
    languages: own.languages,
    limited_uses: own.limited_uses,
    equipment: own.equipment,
    spells,
    cantrips: spells.filter((x) => x.level === 0).map((x) => x.id),
    actions: sheet.actions.filter((a) => !a.cast || casts),
    form,
  };
}

/**
 * A character's sheet while Polymorph lasts on it (p. 153): "The target's game statistics are
 * replaced by the stat block of the chosen Beast, but the target retains its alignment,
 * personality, creature type, Hit Points, and Hit Point Dice", and it "can't speak or cast spells".
 */
export function polymorphSheet(
  own: DerivedSheet,
  form: MonsterDef,
  play: PlayContext,
): DerivedSheet {
  const view = combatantFromMonster(form);
  const { modifiers } = view;
  const tired = -2 * play.exhaustion;
  const zero = own.speed.parts.some((p) => p.source.endsWith("(Speed 0)"));
  const feet = (own: number | undefined) =>
    zero || !own ? 0 : Math.max(0, own - 5 * play.exhaustion);
  const line = (value: number, more = tired) =>
    stat([
      { source: form.name, value },
      ...(more ? [{ source: `Exhaustion ${play.exhaustion}`, value: more }] : []),
    ]);
  const each = <T>(fn: (a: Ability) => T) =>
    Object.fromEntries(ABILITIES.map((a) => [a, fn(a)])) as Record<Ability, T>;
  const skill = (x: Skill) => form.skills[x] ?? modifiers[SKILL_ABILITY[x]];
  const walk = feet(form.speed.walk);
  return {
    ...own,
    scores: { ...form.abilities },
    modifiers,
    proficiency_bonus: form.proficiency_bonus,
    armor_class: line(form.armor_class, 0),
    armor_worn: null,
    untrained_armor: null,
    ranged_ac: 0,
    initiative: line(form.initiative),
    speed: stat([{ source: form.name, value: walk }]),
    special_speeds: {
      climb: feet(form.speed.climb),
      fly: feet(form.speed.fly),
      swim: feet(form.speed.swim),
      ...(form.speed.burrow ? { burrow: feet(form.speed.burrow) } : {}),
    },
    size: formSize(form),
    darkvision: senseFeet(form.senses, "Darkvision"),
    blindsight: senseFeet(form.senses, "Blindsight"),
    truesight: senseFeet(form.senses, "Truesight"),
    saving_throws: each((a) => ({
      modifier: form.saving_throws[a] + tired,
      proficient: form.saving_throws[a] !== abilityModifier(form.abilities[a]),
    })),
    ability_checks: each((a) => modifiers[a] + tired),
    skills: SKILLS.map((x) => ({
      skill: x,
      ability: SKILL_ABILITY[x],
      modifier: skill(x) + tired,
      proficient_from: x in form.skills ? form.name : null,
      expertise: false,
    })),
    passive_perception: form.passive_perception + tired,
    attacks_per_action: form.multiattack ?? 1,
    critical_hit_on: 20,
    attacks: formAttacks(form).map((a) => ({ ...a, attack_bonus: a.attack_bonus + tired })),
    resistances: [...form.resistances],
    immunities: [...form.immunities],
    vulnerabilities: [...form.vulnerabilities],
    condition_immunities: [
      ...form.condition_immunities,
      ...(play.conditions.has("petrified") ? ["poisoned"] : []),
    ],
    advantages: [],
    actions: [],
    rules: [],
    spell_damage: [],
    spell_range: [],
    spell_push: [],
    overwhelming_strike: null,
    recovery_spells: [],
    // One that was switched on before still ends when it would.
    toggles: own.toggles.filter((t) => t.active),
    cantrips: [],
    spells: [],
    traits: [],
    features: [],
    weapon_masteries: [],
    wild_shape: null,
    warnings: [],
    form,
  };
}

/** Animal Shapes (p. 108): as with Polymorph, but it retains these three scores. */
export function animalSheet(own: DerivedSheet, form: MonsterDef, play: PlayContext): DerivedSheet {
  const sheet = polymorphSheet(own, form, play);
  const tired = -2 * play.exhaustion;
  const kept = <T>(mine: Record<Ability, T>, its: Record<Ability, T>) =>
    Object.fromEntries(ABILITIES.map((a) => [a, isMind(a) ? mine[a] : its[a]])) as Record<
      Ability,
      T
    >;
  const plain = (a: Ability) => own.modifiers[a] + tired;
  return {
    ...sheet,
    scores: kept(own.scores, sheet.scores),
    modifiers: kept(own.modifiers, sheet.modifiers),
    saving_throws: Object.fromEntries(
      ABILITIES.map((a) => [
        a,
        isMind(a) ? { modifier: plain(a), proficient: false } : sheet.saving_throws[a],
      ]),
    ) as DerivedSheet["saving_throws"],
    ability_checks: Object.fromEntries(
      ABILITIES.map((a) => [a, isMind(a) ? plain(a) : sheet.ability_checks[a]]),
    ) as DerivedSheet["ability_checks"],
    skills: sheet.skills.map((x) =>
      isMind(x.ability) && !x.proficient_from ? { ...x, modifier: plain(x.ability) } : x,
    ),
  };
}

/**
 * A character's sheet while its own Shapechange lasts (p. 161, P27): as with Polymorph, but it
 * retains its "Intelligence, Wisdom, and Charisma scores", its proficiencies and its Spellcasting.
 */
export function shapechangeSheet(
  own: DerivedSheet,
  form: MonsterDef,
  play: PlayContext,
): DerivedSheet {
  const sheet = polymorphSheet(own, form, play);
  const mind = isMind;
  const kept = <T>(mine: Record<Ability, T>, its: Record<Ability, T>) =>
    Object.fromEntries(ABILITIES.map((a) => [a, mind(a) ? mine[a] : its[a]])) as Record<Ability, T>;
  const modifiers = kept(own.modifiers, sheet.modifiers);
  const bonus = own.proficiency_bonus;
  const tired = -2 * play.exhaustion;
  return {
    ...sheet,
    scores: kept(own.scores, sheet.scores),
    modifiers,
    proficiency_bonus: bonus,
    saving_throws: Object.fromEntries(
      ABILITIES.map((a) => {
        const { proficient } = own.saving_throws[a];
        const mine = modifiers[a] + (proficient ? bonus : 0) + tired;
        const its = sheet.saving_throws[a];
        return [
          a,
          mind(a)
            ? own.saving_throws[a]
            : { modifier: Math.max(mine, its.modifier), proficient: proficient || its.proficient },
        ];
      }),
    ) as DerivedSheet["saving_throws"],
    ability_checks: kept(own.ability_checks, sheet.ability_checks),
    skills: own.skills.map((x) => {
      const its = sheet.skills.find((y) => y.skill === x.skill);
      const add = x.expertise ? 2 * bonus : x.proficient_from ? bonus : 0;
      const modifier = mind(x.ability) ? x.modifier : modifiers[x.ability] + add + tired;
      return { ...x, modifier: Math.max(modifier, its?.modifier ?? modifier) };
    }),
    spells: own.spells,
    cantrips: own.cantrips,
    spell_damage: own.spell_damage,
  };
}

/** The Beast's statistics with the target's own Intelligence, Wisdom and Charisma (Animal Shapes). */
function withMind(own: MonsterDef, form: MonsterDef): Partial<MonsterDef> {
  const kept = <T>(mine: (a: Ability) => T, its: Record<Ability, T>) =>
    Object.fromEntries(ABILITIES.map((a) => [a, isMind(a) ? mine(a) : its[a]])) as Record<
      Ability,
      T
    >;
  return {
    abilities: kept((a) => own.abilities[a], form.abilities),
    saving_throws: kept((a) => abilityModifier(own.abilities[a]), form.saving_throws),
  };
}

/** Stat blocks in another's form, made once: the reducer asks for them often. */
const SHAPED = new WeakMap<MonsterDef, WeakMap<MonsterDef, Map<ShapeSource, MonsterDef>>>();

/** A monster's stat block while Polymorph lasts on it: the Beast's, with what the target retains. */
export function shapedMonster(
  own: MonsterDef,
  form: MonsterDef,
  source: ShapeSource = "polymorph",
): MonsterDef {
  const known = SHAPED.get(own)?.get(form)?.get(source);
  if (known) return known;
  const made: MonsterDef = {
    ...form,
    id: own.id,
    name: own.name,
    // True Polymorph (p. 170) doesn't say that the target retains its creature type.
    creature_type: source === "true-polymorph" ? form.creature_type : own.creature_type,
    ...(source === "animal-shapes" ? withMind(own, form) : {}),
    alignment: own.alignment,
    hit_points: own.hit_points,
    hit_dice: own.hit_dice,
    cr: own.cr,
    xp: own.xp,
  };
  const forms = SHAPED.get(own) ?? new WeakMap<MonsterDef, Map<ShapeSource, MonsterDef>>();
  const ways = forms.get(form) ?? new Map<ShapeSource, MonsterDef>();
  SHAPED.set(own, forms.set(form, ways.set(source, made)));
  return made;
}

type Shift = Extract<NonNullable<MonsterDef["actions"][number]["deed"]>, { do: "shift" }>;
export type MonsterForm = Shift["forms"][number];

/** What a stat block's Shape-Shift can do, found once (P32). */
const SHIFTS = new WeakMap<MonsterDef, Shift | null>();
export function shiftOf(def: MonsterDef): Shift | null {
  const known = SHIFTS.get(def);
  if (known !== undefined) return known;
  const deeds = [...def.actions, ...def.bonus_actions].map((x) => x.deed);
  const found = deeds.find((x): x is Shift => x?.do === "shift") ?? null;
  SHIFTS.set(def, found);
  return found;
}

/** Whether an ability is there in a form: "Bite (Wolf or Hybrid Form Only)". */
const inForm = (name: string, { is }: MonsterForm): boolean => {
  const only = /\(([^()]*) Form Only\)/i.exec(name)?.[1];
  if (!only) return true;
  // A mimic's "small object" is an object as well.
  const words = only.toLowerCase().split(/,\s*|\s+or\s+/);
  return words.some((word) => is === word || is.endsWith(` ${word}`));
};

/** Stat blocks in one of their own forms, made once. */
const FORMED = new WeakMap<MonsterDef, Map<string, MonsterDef>>();

/** A stat block in one of the forms of its own Shape-Shift: its size, Speeds and abilities (P32). */
export function formedMonster(own: MonsterDef, form: MonsterForm): MonsterDef {
  const known = FORMED.get(own)?.get(form.is);
  if (known) return known;
  const has = <T extends { name: string }>(list: readonly T[]) =>
    list.filter(({ name }) => inForm(name, form));
  const actions = has(own.actions);
  const several = actions.some(({ name }) => name.startsWith("Multiattack"));
  // Nor a Legendary Action whose attack it doesn't have in this form, or Command without a voice:
  // "You speak a one-word command" (p. 116).
  const lacks = (name: string) => !actions.some((a) => a.name === name);
  const fits = ({ attacks, casts }: MonsterDef["legendary_actions"][number]) =>
    !(attacks.length && attacks.every(lacks)) &&
    !(form.mute && casts?.spells.some(({ spell }) => spell === "command"));
  const made: MonsterDef = {
    ...own,
    ...(form.size ? { size: form.size } : {}),
    ...(form.speed ? { speed: form.speed, hover: form.hover ?? false } : {}),
    ...(several ? {} : { multiattack: null }),
    traits: has(own.traits),
    actions,
    bonus_actions: has(own.bonus_actions),
    reactions: has(own.reactions),
    legendary_actions: has(own.legendary_actions).filter(fits),
  };
  const forms = FORMED.get(own) ?? new Map<string, MonsterDef>();
  FORMED.set(own, forms.set(form.is, made));
  return made;
}

/**
 * Schemas for static rules content (species, classes, backgrounds, feats, items).
 *
 * Content is data: it lives in YAML under `content/` and is validated against these schemas
 * at load time. Every top-level entity carries a stable slug `id` and a `source` tag so SRD
 * material can always be told apart from homebrew.
 */

import { z } from "zod";

export const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"] as const;
export type Ability = (typeof ABILITIES)[number];

export const ABILITY_NAMES: Readonly<Record<Ability, string>> = {
  str: "Strength",
  dex: "Dexterity",
  con: "Constitution",
  int: "Intelligence",
  wis: "Wisdom",
  cha: "Charisma",
};

export const SKILLS = [
  "acrobatics",
  "animal-handling",
  "arcana",
  "athletics",
  "deception",
  "history",
  "insight",
  "intimidation",
  "investigation",
  "medicine",
  "nature",
  "perception",
  "performance",
  "persuasion",
  "religion",
  "sleight-of-hand",
  "stealth",
  "survival",
] as const;
export type Skill = (typeof SKILLS)[number];

export const SKILL_ABILITY: Readonly<Record<Skill, Ability>> = {
  acrobatics: "dex",
  "animal-handling": "wis",
  arcana: "int",
  athletics: "str",
  deception: "cha",
  history: "int",
  insight: "wis",
  intimidation: "cha",
  investigation: "int",
  medicine: "wis",
  nature: "int",
  perception: "wis",
  performance: "cha",
  persuasion: "cha",
  religion: "int",
  "sleight-of-hand": "dex",
  stealth: "dex",
  survival: "wis",
};

export function isSkill(value: string): value is Skill {
  return (SKILLS as readonly string[]).includes(value);
}

export function skillName(skill: Skill): string {
  return titleCase(skill.replaceAll("-", " ")).replace(" Of ", " of ");
}

/** Python-style `str.title()` for plain ASCII labels: "light armor" → "Light Armor". */
export function titleCase(text: string): string {
  return text.toLowerCase().replace(/(^|[^a-z])([a-z])/g, (_, pre, c) => pre + c.toUpperCase());
}

export const SIZES = ["small", "medium"] as const;
export type Size = (typeof SIZES)[number];

/**
 * Builder steps, in the order they are presented.
 *
 * Ordered by dependency: each step only needs what earlier steps decided. Equipment comes
 * before features so Weapon Mastery / Fighting Style can be picked knowing your gear, and
 * proficiencies come late so every skill grant (species, background, feats) is known before
 * you spend free picks. Spells come after features because features can decide which list
 * you pick from (Magic Initiate, Divine Order).
 */
export const STEPS = [
  "class",
  "species",
  "background",
  "abilities",
  "equipment",
  "features",
  "spells",
  "proficiencies",
  "languages",
  "details",
] as const;
export type Step = (typeof STEPS)[number];

export const CHOICE_KINDS = [
  "option", // pick among inline options, each with its own grants
  "ability",
  "skill",
  "tool",
  "skill_or_tool",
  "language",
  "feat",
  "weapon_mastery",
  "spell",
  "expertise", // a skill you're already proficient in
  "subclass", // the class's subclass (options: subclasses of the source's class)
  "ability_increase", // each pick is +1 to an ability; the same ability can be picked again
  "feature", // a selectable class feature (Eldritch Invocation, Metamagic): `features` table
] as const;
export type ChoiceKind = (typeof CHOICE_KINDS)[number];

const DEFAULT_STEP_BY_KIND: Partial<Record<ChoiceKind, Step>> = {
  skill: "proficiencies",
  tool: "proficiencies",
  skill_or_tool: "proficiencies",
  language: "languages",
  feat: "features",
  weapon_mastery: "features",
  spell: "spells",
  expertise: "proficiencies",
  subclass: "features",
  ability_increase: "features",
  feature: "features",
};

export const EFFECT_OPS = ["add", "set", "max", "min"] as const;
export type EffectOp = (typeof EFFECT_OPS)[number];

/** Effect targets the sheet reads, besides the per-skill, per-save and per-score ones. */
const EFFECT_TARGET_NAMES = [
  "ac",
  "attack.critical",
  "attack.ranged",
  "attacks",
  "checks",
  "darkvision",
  /** Our addition (Boon of Truesight). */
  "truesight",
  "hp_per_class_level",
  "hp_per_level",
  "initiative",
  "martial_arts.die",
  "saves",
  "skill.unproficient",
  "speed",
  /** Special speeds (our addition): `add` for "equal to your Speed" plus the value, else feet. */
  "speed.climb",
  "speed.fly",
  "speed.swim",
  "spell.save_dc",
  "attack.weapon",
  /** How many magic items the character can attune to (3; `max` raises it). */
  "attunement",
] as const;
export type EffectTarget =
  | (typeof EFFECT_TARGET_NAMES)[number]
  | `skill.${Skill}`
  | `save.${Ability}`
  | `score.${Ability}`;
/** Every effect target the sheet understands; content using any other target is rejected. */
export const EFFECT_TARGETS: readonly EffectTarget[] = [
  ...EFFECT_TARGET_NAMES,
  ...SKILLS.map((s) => `skill.${s}` as const),
  ...ABILITIES.map((a) => `save.${a}` as const),
  ...ABILITIES.map((a) => `score.${a}` as const),
];

/** Conditions an effect can depend on (`when`), evaluated from what the character wears. */
export const EFFECT_CONDITIONS = [
  "wearing_armor",
  "wielding_shield",
  "wearing_heavy_armor",
  "not_wearing_heavy_armor",
  "unarmored",
] as const;
export type EffectCondition = (typeof EFFECT_CONDITIONS)[number];

/**
 * A declarative numeric modifier. Minimal precursor of the full Effect engine.
 *
 * `target` is one of `EFFECT_TARGETS`. `value` is an integer, the token `"prof"` (Proficiency
 * Bonus), `"half_prof"` (half of it, rounded down) or an ability (`"wis"`: that ability's
 * modifier). `min` is a floor for the value ("Wisdom modifier, minimum of +1"). `when` is one
 * of `EFFECT_CONDITIONS`.
 */
export const EffectSchema = z.strictObject({
  target: z.enum(EFFECT_TARGETS as [EffectTarget, ...EffectTarget[]], {
    error: (issue) => `unknown effect target '${String(issue.input)}' (see docs/CONTENT.md)`,
  }),
  op: z.enum(EFFECT_OPS).default("add"),
  value: z.union([z.int(), z.literal("prof"), z.literal("half_prof"), z.enum(ABILITIES)]),
  min: z.int().nullable().default(null),
  when: z
    .enum(EFFECT_CONDITIONS, {
      error: (issue) => `unknown effect condition '${String(issue.input)}' (see docs/CONTENT.md)`,
    })
    .nullable()
    .default(null),
});
export type Effect = z.infer<typeof EffectSchema>;

export const DAMAGE_TYPES = [
  "acid",
  "bludgeoning",
  "cold",
  "fire",
  "force",
  "lightning",
  "necrotic",
  "piercing",
  "poison",
  "psychic",
  "radiant",
  "slashing",
  "thunder",
] as const;
export type DamageType = (typeof DAMAGE_TYPES)[number];

const Dice = z.string().regex(/^\d+d\d+$/, "dice like 8d6");

/**
 * What a feature can give Advantage on: `save.<ability>`, `check.<ability>`, `initiative`,
 * `check.athletics` (Remarkable Athlete) and `save_against.charmed` (Fey Ancestry: saves to avoid
 * or end the Charmed condition), both our additions,
 * `attack.str` (attack rolls using Strength), or `attacked` (attack rolls against you: Reckless
 * Attack's price).
 */
export type AdvantageTarget =
  | `save.${Ability}`
  | `check.${Ability}`
  | "check.athletics"
  | "save_against.charmed"
  | "initiative"
  | "attack.str"
  | "attack.spell"
  | "attacked";
export const ADVANTAGE_TARGETS: readonly AdvantageTarget[] = [
  "initiative",
  "attack.str",
  "attack.spell",
  "attacked",
  "check.athletics",
  "save_against.charmed",
  ...ABILITIES.map((a) => `save.${a}` as const),
  ...ABILITIES.map((a) => `check.${a}` as const),
];

/**
 * Extra damage on some attacks (Rage Damage, Sneak Attack, Divine Strike). `damage` is dice
 * (`1d8`), a flat amount (`+2`), or a column of the source class's table (`{progression:
 * "Sneak Attack"}`) read at its current level. An `automatic` rider is part of every matching
 * attack line's damage; the others are listed on the line for `makeAttack` to apply on request.
 * A later rider with the same `id` replaces an earlier one (Divine Strike: 1d8, then 2d8).
 */
export const DamageRiderSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  /**
   * `{progression, die}`: that many dice of the column's value (Frenzy: "a number of d6s equal
   * to your Rage Damage bonus").
   */
  damage: z.union([
    Dice,
    z.string().regex(/^[+-]\d+$/, "a flat amount like +2"),
    z.strictObject({ progression: z.string(), die: z.int().min(2).optional() }),
  ]),
  /** The weapon's damage type, a type, or a choice of types made when it's applied. */
  type: z
    .union([z.literal("weapon"), z.enum(DAMAGE_TYPES), z.array(z.enum(DAMAGE_TYPES)).min(2)])
    .default("weapon"),
  /** Which attacks: using an ability, with a weapon (not an Unarmed Strike), with a property or kind. */
  applies_to: z
    .strictObject({
      ability: z.enum(ABILITIES).nullable().default(null),
      weapon: z.boolean().default(false),
      /** Any of these weapon properties or kinds (`finesse`, `ranged`). */
      any_of: z.array(z.string()).default([]),
    })
    .prefault({}),
  automatic: z.boolean().default(false),
  once_per_turn: z.boolean().default(false),
  /**
   * Sneak Attack: Advantage on the roll, or an ally next to the target (and no Disadvantage);
   * `target_damaged`: the target is missing any of its Hit Points (Colossus Slayer).
   */
  requires: z.enum(["advantage_or_ally", "target_damaged"]).nullable().default(null),
  /** Only while all these toggles (by id) are active: Frenzy needs `rage` and `reckless-attack`. */
  while_active: z.array(z.string()).default([]),
  /** Only on your own turns (Divine Strike: "once on each of your turns"). */
  own_turn: z.boolean().default(false),
});
export type DamageRider = z.infer<typeof DamageRiderSchema>;

/**
 * Rules in code that a feature switches on (listed under "Named rules in code" in
 * ARCHITECTURE.md): `evasion` (Dexterity saves for half damage: none on a success, half on a
 * failure), `reliable_talent` (a d20 of 9 or lower counts as 10 on checks with a skill you're
 * proficient in), `potent_cantrip` (a cantrip that misses, or is saved against, still deals half
 * damage).
 */
export const FEATURE_RULES = [
  "evasion",
  "reliable_talent",
  "potent_cantrip",
  "indomitable",
  "cunning_strike",
  "improved_cunning_strike",
  "devious_strikes",
  "brutal_strike",
  "improved_brutal_strike",
  "relentless_rage",
  "defy_death",
  "heroic_rally",
  "sculpt_spells",
  "dark_ones_blessing",
  "open_hand_technique",
  "disciple_of_life",
  "blessed_healer",
  "supreme_healing",
  // Our additions: Savage Attacker (the weapon's dice twice, once per turn), Trance (magic can't
  // put it to sleep), and the Champion's move after a Critical Hit (the caller's to offer).
  "savage_attacker",
  "sleepless",
  "critical_move",
  // Its jumps go by Dexterity (Second-Story Work).
  "dexterity_jump",
  // Our additions, for the martial classes (P21). The caller offers the ones that are a choice.
  "primal_knowledge",
  "instinctive_pounce",
  "retaliation",
  "indomitable_might",
  "tactical_mind",
  "tactical_shift",
  "tactical_master",
  "studied_attacks",
  "heroic_warrior",
  "slow_fall",
  "empowered_strikes",
  "self_restoration",
  "disciplined_survivor",
  "fleet_step",
  "supreme_sneak",
  "fast_hands",
  "elusive",
  "thiefs_reflexes",
  "stroke_of_luck",
  // Fighting Style feats and Epic Boons.
  "great_weapon_fighting",
  "peerless_aim",
  "blink_steps",
  "improve_fate",
  "overcome_defenses",
  "overwhelming_strike",
  "merge_with_shadows",
] as const;
export type FeatureRule = (typeof FEATURE_RULES)[number];

/**
 * An ability modifier added to spell damage (Potent Spellcasting: Wisdom to Cleric cantrips;
 * Empowered Evocation: Intelligence to Wizard evocation spells), to the spells matching every
 * filter given.
 */
export const SpellDamageSchema = z
  .strictObject({
    name: z.string(),
    /** The ability whose modifier it adds, and/or `dice` it adds (a d8 to one damage roll). */
    ability: z.enum(ABILITIES).nullable().default(null),
    dice: z
      .string()
      .regex(/^\d+d\d+$/, "dice like 1d8")
      .nullable()
      .default(null),
    cantrip: z.boolean().default(false),
    list: z.string().nullable().default(null),
    school: z.string().nullable().default(null),
    /** Spells dealing this damage type (Elemental Affinity). */
    damage_type: z.enum(DAMAGE_TYPES).nullable().default(null),
    /** To "one damage roll of that spell" (the first beam), not to each. */
    one_roll: z.boolean().default(false),
    /** Only this spell (an id, or `$<choice id>`: Agonizing Blast's cantrip). */
    spell: z.string().nullable().default(null),
  })
  .refine(
    (d) => d.ability !== null || d.dice !== null,
    "a spell damage bonus adds an ability or dice",
  );
export type SpellDamage = z.infer<typeof SpellDamageSchema>;

/** An Advantage, unless the character has one of these conditions (Danger Sense: Incapacitated). */
export const AdvantageGrantSchema = z.union([
  z.enum(ADVANTAGE_TARGETS as [AdvantageTarget, ...AdvantageTarget[]]),
  z.strictObject({
    target: z.enum(ADVANTAGE_TARGETS as [AdvantageTarget, ...AdvantageTarget[]]),
    unless: z.array(z.string()).default([]),
  }),
]);
export type AdvantageGrant = AdvantageTarget | { target: AdvantageTarget; unless: string[] };

/**
 * Creatures a spell or a feature brings (`mechanics.summon`, `FeatureAction.summon`): the forms
 * picked from (a `summons` template, or a monster's stat block as it is), how many, where their
 * turns go, and what ends them.
 */
export const SummonSpecSchema = z.strictObject({
  forms: z
    .array(
      z
        .strictObject({
          id: z.string(),
          name: z.string(),
          /** A `summons` template (its stat block scales with the spell). */
          summon: z.string().nullable().default(null),
          /** Or a monster's stat block as it is (a familiar's animal form, a Skeleton). */
          monster: z.string().nullable().default(null),
          /** The template's choices this form decides (`{ form: spider }`). */
          choices: z.record(z.string(), z.string()).default({}),
          /** How much of `count` one creature of this form takes (a Huge object: 3). */
          weight: z.int().min(1).default(1),
          /** The lowest spell slot that can make it (Create Undead's Mummies: 9). */
          min_level: z.int().min(1).max(9).nullable().default(null),
          /**
           * How many of this form one cast makes, by spell slot level (Create Undead: three
           * Ghouls, four at level 7…); a cast makes only one form then. Overrides `count`.
           */
          count_by_level: z
            .record(z.string().regex(/^[1-9]$/), z.int().min(1))
            .nullable()
            .default(null),
        })
        .refine(
          (f) => (f.summon === null) !== (f.monster === null),
          "a form uses a `summon` template or a `monster`, one of them",
        ),
    )
    .min(1),
  /** How many it makes at the spell's level (the forms' weights add up to it at most). */
  count: z.int().min(1).default(1),
  /** More for each spell slot level above the spell's (Animate Dead: 2). */
  count_per_level: z.int().min(0).default(0),
  /** The count is the caster's spellcasting ability modifier (Animate Objects). */
  count_ability: z.boolean().default(false),
  /**
   * `after_caster`: it shares the caster's Initiative count and takes its turn right after
   * the caster's; `own`: it rolls its own Initiative (Find Familiar).
   */
  turn: z.enum(["after_caster", "own"]).default("after_caster"),
  /**
   * It disappears when it drops to 0 Hit Points, when the spell ends (Concentration), or when
   * its caster dies (Find Steed).
   */
  ends: z.array(z.enum(["zero_hp", "spell", "caster_dies"])).default(["zero_hp", "spell"]),
  /** One at a time per caster: a new cast replaces the one there (a familiar, a steed). */
  unique: z.boolean().default(false),
  /** Creature types the caster picks from instead of the stat block's (a familiar's). */
  creature_types: z.array(z.string()).default([]),
  /** It can't attack ("A familiar can't attack"). */
  cannot_attack: z.boolean().default(false),
  /** Its summoner's spells with a range of touch can come from it, this many feet away (ours). */
  delivers: z.int().min(5).optional(),
});
export type SummonSpec = z.infer<typeof SummonSpecSchema>;

/** Changes to a spell's `summon` when a feature casts it (Wild Companion: the familiar is Fey). */
export const SummonOverridesSchema = z.strictObject({
  creature_types: z.array(z.string()).optional(),
  ends: z.array(z.enum(["zero_hp", "spell", "caster_dies"])).optional(),
  unique: z.boolean().optional(),
  cannot_attack: z.boolean().optional(),
});
export type SummonOverrides = z.infer<typeof SummonOverridesSchema>;

/**
 * A feature you use in a turn (Second Wind, Action Surge, Flurry of Blows): its economy, the
 * resource it spends, and what it does. The encounter action `feature` resolves it; the play
 * action `use_feature` spends it (and heals you, for a self-healing feature).
 */
export const FeatureActionSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  /** `free`: no action, on your turn (Action Surge, Stunning Strike). */
  /** `attack` (our addition): in place of one attack of the Attack action (Breath Weapon). */
  /** `spell` (our addition): what the casting time of its `cast` spell takes. */
  /** `before_fight` (our addition): only before the first turn (Familiar Bond). */
  /** `initiative` (our addition): when Initiative is rolled (Uncanny Metabolism). */
  economy: z.enum([
    "action",
    "bonus_action",
    "reaction",
    "free",
    "attack",
    "spell",
    "before_fight",
    "initiative",
  ]),
  // Our additions, for the martial classes (P21).
  /** It switches on this toggle of the same source, which spends the toggle's own use (Rage). */
  activates: z.string().optional(),
  /** Only while this toggle of the same source is active (extending a Rage). */
  while_active: z.string().optional(),
  /** Only at the first attack roll of the turn, before it is made (Reckless Attack). */
  first_attack: z.boolean().optional(),
  /** Only at the start of the turn, before anything else is done on it (Superior Defense). */
  turn_start: z.boolean().optional(),
  /** All expended uses of this resource of the same source come back, or up to `up_to` of them. */
  restores: z.strictObject({ resource: z.string(), up_to: z.int().optional() }).optional(),
  /** Temporary Hit Points for its user (Patient Defense). */
  temp_hp: z
    .strictObject({
      dice: Dice,
      scaling: z.array(z.strictObject({ level: z.int(), dice: Dice })).default([]),
    })
    .optional(),
  /** Its user's jumps are twice as far this turn (Step of the Wind). */
  doubles_jump: z.boolean().optional(),
  /** `target`, a willing creature within `range`, moves along with its user until the turn ends. */
  carries: z.boolean().optional(),
  /** Advantage on the next attack roll of the turn, for a Speed of 0 (Steady Aim). */
  steadies: z.boolean().optional(),
  /** `sets` lethal vibrations in a creature hit with an Unarmed Strike, or `ends` them (Quivering Palm). */
  vibrations: z.enum(["sets", "ends"]).optional(),
  /** The hit it follows was with an Unarmed Strike, or with one or a Monk weapon (`after_hit`). */
  after_hit_with: z.enum(["unarmed", "monk"]).optional(),
  /** It teleports its user up to this far, to a space they can see, right after an Attack or Magic action. */
  teleports: z.int().optional(),
  /** Invisible until just after its user's next action, Bonus Action or Reaction, from Dim Light or Darkness. */
  vanishes: z.boolean().optional(),
  /** Only while unarmored and without a Shield (Martial Arts). */
  unarmored: z.boolean().optional(),
  /** The resource (of the same source) it spends. */
  uses: z.string().nullable().default(null),
  cost: z.int().min(1).default(1),
  /** The caller says how much of the resource to spend (Lay on Hands' pool). */
  pool: z.boolean().default(false),
  /** Who it's used on: yourself, any creature (you included), or another creature. */
  target: z.enum(["self", "creature", "other"]).default("self"),
  /** Healing: dice + bonus (a number, an ability modifier, or `class_level`), or the pool spent. */
  heal: z
    .strictObject({
      dice: Dice.nullable().default(null),
      /** More dice at higher class levels: `[{level: 7, dice: 2d8}]`. */
      scaling: z.array(z.strictObject({ level: z.int(), dice: Dice })).default([]),
      bonus: z.union([z.int(), z.enum(ABILITIES), z.literal("class_level")]).default(0),
      pooled: z.boolean().default(false),
    })
    .nullable()
    .default(null),
  /**
   * Hit Points divided among Bloodied creatures in range, this many for each class level, each
   * restored to no more than half its maximum (Preserve Life; our addition).
   */
  shares: z.strictObject({ per_level: z.int().min(1) }).optional(),
  /** One additional action this turn (Action Surge), not the Magic action. */
  extra_action: z.boolean().default(false),
  /** Standard actions it takes along (Patient Defense: Disengage and Dodge). */
  also: z.array(z.enum(["dash", "disengage", "dodge"])).default([]),
  /**
   * Attacks it grants this turn (Flurry of Blows: two Unarmed Strikes); `*`: with any weapon or
   * an Unarmed Strike (War Priest; our addition).
   */
  attacks: z
    .strictObject({ attack: z.string(), count: z.int().min(1) })
    .nullable()
    .default(null),
  /** Used after hitting the target this turn (Stunning Strike). */
  after_hit: z.boolean().default(false),
  /**
   * Used right after its user's `reduces_attack_damage` reaction took an attack's damage to 0
   * (Deflect Attacks' redirect): its target within 5 feet after a melee attack, or 60 feet after a
   * ranged one; its damage is the attack's type.
   */
  after_damage_reduced: z.boolean().default(false),
  once_per_turn: z.boolean().default(false),
  /**
   * The target's saving throw, DC 8 + `dc_ability` modifier + Proficiency Bonus (`spell`: the
   * spell save DC of the source class's Spellcasting, Channel Divinity's): on a failure, the
   * conditions until the start of your next turn (or for `rounds`) and `damage` (half on a
   * success with `half`); on a success, `on_success` (Stunning Strike: Speed halved, Advantage
   * on the next attack roll against it, until the start of your next turn).
   */
  save: z
    .strictObject({
      ability: z.enum(ABILITIES),
      dc_ability: z.union([z.enum(ABILITIES), z.literal("spell")]),
      conditions: z.array(z.string()).default([]),
      rounds: z.int().min(1).nullable().default(null),
      /** The conditions also end when the target takes damage, or you're Incapacitated (Turn Undead). */
      ends_on: z.array(z.enum(["damage", "source_incapacitated"])).default([]),
      damage: z
        .strictObject({
          dice: Dice,
          /** More dice at higher class levels: `[{level: 7, dice: 2d8}]`. */
          scaling: z.array(z.strictObject({ level: z.int(), dice: Dice })).default([]),
          bonus: z.union([z.int(), z.enum(ABILITIES)]).default(0),
          /** The damage type, or the user's choice among several. */
          types: z.array(z.enum(DAMAGE_TYPES)).min(1),
          half: z.boolean().default(true),
        })
        .nullable()
        .default(null),
      on_success: z.array(z.enum(["speed_halved", "advantage_against"])).default([]),
      /**
       * A witch's curse (our addition). On a success its use comes back, and that curse can't be put
       * on the creature again. On a failure the creature repeats the save at the end of each of its
       * turns, except that the first can't end it. The user has to see the target.
       */
      curse: z.boolean().optional(),
      /** The conditions last until the start of the target's next turn (Knotted Cord; our addition). */
      until_its_turn: z.boolean().optional(),
      /** The target repeats the save at the end of each of its turns (Intimidating Presence). */
      repeats: z.boolean().optional(),
    })
    .nullable()
    .default(null),
  /**
   * It marks an enemy its user can see, until the end of that enemy's next turn (Marked Fate; our
   * addition). Once a round, so also `once_per_turn`.
   */
  marks_fate: z.boolean().optional(),
  /** Its user has to see its target (Divine Spark; our addition). */
  needs_sight: z.boolean().optional(),
  /**
   * Against a creature its user has marked with `marks_fate`, this Reaction can spend a use of this
   * resource instead of the Reaction (the Seer's charms; our addition).
   */
  fate: z.string().optional(),
  /** How far its target can be, in feet (checked with positions). */
  range: z.int().min(0).nullable().default(null),
  /**
   * The area its save falls on, starting at its user (Breath Weapon; our addition), or for a
   * Sphere centered on a point within `range` (Land's Aid). There its user picks who is affected
   * (`unaffected`), and `heal` is for one creature in it (`target`), if any.
   */
  area: z.lazy(() => SpellAreaSchema).optional(),
  /** It affects several creatures at once (`targets`), of these creature types if any. */
  many: z.boolean().default(false),
  creature_types: z.array(z.string()).default([]),
  /** Conditions it ends on the target (Lay On Hands: Poisoned). */
  removes: z.array(z.string()).default([]),
  /**
   * Your reaction when an attack hits you: reduce its damage by `dice` + the abilities'
   * modifiers (+ the class level), if it deals one of `types` (Deflect Attacks).
   */
  reduces_attack_damage: z
    .strictObject({
      dice: Dice,
      abilities: z.array(z.enum(ABILITIES)).default([]),
      class_level: z.boolean().default(false),
      types: z.array(z.enum(DAMAGE_TYPES)).default([]),
    })
    .nullable()
    .default(null),
  /** Gives the target a die (a class table column: "Bardic Die") to add to a failed D20 Test. */
  inspiration: z.strictObject({ progression: z.string() }).nullable().default(null),
  /**
   * A reaction to another creature's d20 roll (Cutting Words: subtract a Bardic Inspiration die
   * from a successful attack roll or ability check), offered after the roll and before its
   * outcome: which rolls, on a success or a failure, a die (a class table column) and/or a flat
   * bonus added or subtracted, and whose rolls (`ally` includes yourself). `range` is the action's.
   * `sign: reroll` (our addition: Hagstone) is offered once an enemy's attack roll is known to hit
   * you or an ally: the attacker rolls the d20 again and the lower counts. There, `range` is
   * measured to the creature that was hit.
   *
   * `damage` (our addition): a damage roll, only to `subtract` from it; `when` says nothing there.
   *
   * `when: before` (our addition) is offered before any die is rolled: `add` or `subtract` as
   * above, `advantage` or `disadvantage`, or `replace`, where the d20 is `bonus` instead of being
   * rolled. `against` limits attack rolls to those aimed at you, or at you or an ally. The reactor
   * must see the creature the range is measured to, unless `sees` is false.
   */
  modifies_roll: z
    .strictObject({
      rolls: z.array(z.enum(["attack", "save", "check", "damage"])).min(1),
      when: z.enum(["before", "success", "failure"]),
      sign: z.enum(["add", "subtract", "reroll", "advantage", "disadvantage", "replace"]),
      against: z.enum(["any", "you", "ally"]).default("any"),
      sees: z.boolean().default(true),
      die: z.strictObject({ progression: z.string() }).nullable().default(null),
      /** Dice that don't come from a class table (Improve Fate: 2d4; our addition). */
      dice: z.strictObject({ count: z.int().min(1), sides: z.int().min(2) }).optional(),
      bonus: z
        .union([z.int(), z.enum(ABILITIES)])
        .nullable()
        .default(null),
      /** The smallest the bonus can be ("minimum of +1"). */
      min: z.int().default(0),
      who: z.enum(["any", "ally", "enemy"]).default("any"),
      /** On your own roll it takes no Reaction (Guided Strike; our addition). */
      own_roll_free: z.boolean().optional(),
    })
    .nullable()
    .default(null),
  /** Your reaction when an attack hits you: halve its damage (Uncanny Dodge). */
  halves_attack_damage: z.boolean().default(false),
  /**
   * Spell slots and its `uses` exchanged (Font of Magic), at a slot `level` the user gives:
   * `to_uses` expends a slot to regain as many uses as its level (no more than the maximum);
   * `to_slot` spends `costs[level - 1]` uses to create a slot of that level, from the class
   * level `min_levels[level - 1]`. A created slot vanishes on a Long Rest.
   */
  slot_exchange: z
    .strictObject({
      direction: z.enum(["to_uses", "to_slot"]),
      costs: z.array(z.int().min(1)).default([]),
      min_levels: z.array(z.int().min(1)).default([]),
    })
    .nullable()
    .default(null),
  /**
   * It casts a spell without a spell slot, spending its `uses` instead (Wild Companion: Find
   * Familiar with a use of Wild Shape), at the spell's level; `summon` changes what the spell
   * brings (the familiar is Fey). `$spell`: the spell picked in the source's choice of that name
   * (Magic Initiate; our addition).
   */
  cast: z
    .strictObject({ spell: z.string(), summon: SummonOverridesSchema.optional() })
    .nullable()
    .default(null),
  /**
   * It brings creatures itself, no spell (a companion): their stat blocks scale with the class
   * level (`class_level` in the template) and the class's spellcasting.
   */
  summon: SummonSpecSchema.nullable().default(null),
});
export type FeatureActionDef = z.infer<typeof FeatureActionSchema>;

export const TraitSchema = z.strictObject({ name: z.string(), text: z.string() });
export type Trait = z.infer<typeof TraitSchema>;

/**
 * An alternative way to compute Armor Class while wearing no armor (Unarmored Defense, Mage
 * Armor): `base` + the listed ability modifiers. The sheet uses whichever option is best; they
 * never stack with each other or with worn armor.
 */
export const AcCalculationSchema = z.strictObject({
  name: z.string(),
  base: z.int().default(10),
  abilities: z.array(z.enum(ABILITIES)),
  /** Whether a Shield can still be used (Barbarian: yes; Monk: no). */
  shield: z.boolean().default(true),
});
export type AcCalculation = z.infer<typeof AcCalculationSchema>;

/**
 * A spellcasting feature. `list` is a class spell list id (`null` for a fixed set of spells,
 * like a species' cantrips); `ability` is the spellcasting ability. Either can be
 * `"$<choice id>"` to use the answer to one of the same source's choices (Magic Initiate lets
 * you pick both).
 */
export const SpellcastingSchema = z.strictObject({
  list: z.string().nullable().default(null),
  ability: z.string(),
  /**
   * How class levels turn into spell slots: `full` (each level counts), `half` (half, rounded
   * up), `third` (a third, rounded up: spellcasting from a subclass), all through the Multiclass
   * Spellcaster table in the creation rules; `pact` (Warlock Pact Magic, from `pact_slots`);
   * `null` for spells cast without class slots.
   */
  progression: z.enum(["full", "half", "third", "pact", "own"]).nullable().default(null),
  /** With `own`: the slots of each spell level, by class level (the witch; our addition). */
  own_slots: z
    .array(z.array(z.int().min(0)))
    .length(20)
    .optional(),
  /** Pact Magic by class level (20 entries): number of slots and their level. */
  pact_slots: z.array(z.strictObject({ count: z.int(), level: z.int() })).default([]),
});
export type Spellcasting = z.infer<typeof SpellcastingSchema>;

/** A fixed ability score increase with its own cap (Primal Champion: Str +4, max 25). */
export const AbilityBonusSchema = z.strictObject({
  ability: z.enum(ABILITIES),
  value: z.int(),
  max: z.int().default(20),
});
export type AbilityBonus = z.infer<typeof AbilityBonusSchema>;

/**
 * A limited-use feature (Rage, Channel Divinity, Sorcery Points…). The maximum is one of:
 * `value`, a class table column (`progression`), an ability modifier (`ability`, with `min`),
 * the Proficiency Bonus (`proficiency`), or `per_class_level` × the class level. A later source
 * with the same `id` in the same class replaces the earlier definition (Action Surge: 2 uses at
 * level 17).
 */
export const ResourceSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  max: z.strictObject({
    value: z.int().nullable().default(null),
    progression: z.string().nullable().default(null),
    ability: z.enum(ABILITIES).nullable().default(null),
    proficiency: z.boolean().default(false),
    per_class_level: z.int().nullable().default(null),
    min: z.int().default(0),
  }),
  /** `short`: all uses back on a Short or Long Rest; `long`: on a Long Rest. */
  recharge: z.enum(["short", "long"]),
  /** For `long` resources that also regain some uses on a Short Rest (Rage: 1). */
  short_rest_regain: z.int().nullable().default(null),
});
export type ResourceDef = z.infer<typeof ResourceSchema>;

export const ItemGrantSchema = z.strictObject({
  item: z.string(),
  qty: z.int().min(1).default(1),
});
export type ItemGrant = z.infer<typeof ItemGrantSchema>;

export const FeatGrantSchema = z.strictObject({
  feat: z.string(),
  /** Pre-filled answers to the feat's own choices, e.g. `{spell_list: cleric}`. */
  params: z.record(z.string(), z.string()).default({}),
});
export type FeatGrant = z.infer<typeof FeatGrantSchema>;

// Grants → ChoiceDef → ChoiceOption → Grants is recursive, so these three types are written
// out by hand and the schemas are annotated with them.

export interface ChoiceOption {
  id: string;
  name: string;
  description: string;
  grants: Grants;
}

export interface ChoiceDef {
  id: string;
  label: string;
  kind: ChoiceKind;
  count: number;
  /** For `kind: option`. */
  options: ChoiceOption[];
  /** Restricts ids for other kinds; `null` means any. */
  allowed: string[] | null;
  /** Feat/tool/language/weapon category filter (any of these). */
  category: string[] | null;
  step: Step | null;
  hint: string;
  /** `kind: spell`: only spells of this level. */
  spell_level: number | null;
  /** `kind: spell`: spells of level 1 up to this one (a level you have slots for). */
  max_spell_level: number | null;
  /**
   * `kind: spell`: class spell lists (any of them), each possibly `"$<choice id>"` for the
   * answer to a sibling choice. `null` means any list.
   */
  spell_list: string[] | null;
  /** `kind: spell`: only spells you already have from another source (Agonizing Blast). */
  known_only: boolean;
  /** A label shared by related choices; `subset_of` refers to it. */
  tag: string | null;
  /** `kind: ability_increase`: the score can't go above this. */
  max_score: number;
  /** `kind: spell`: only spells with the Ritual tag. */
  ritual: boolean;
  /** `kind: spell`: only spells of this school (Evoker: evocation). */
  school: string | null;
  /** `kind: spell`: the picks are always prepared (they don't count against a class's limit). */
  always_prepared: boolean;
  /**
   * A list that grows with the class and can be changed freely (SRD: "after a Long Rest"):
   * `count` / `max_spell_level` by the source class's current level (20 values each).
   */
  scaling: { count: number[] | null; max_spell_level: number[] | null } | null;
  /**
   * The picks can be replaced one at a time later (SRD: "whenever you gain a level, you can
   * replace one…"): `class_level` at each later level in the source's class, `any_level` at every
   * later character level (Magic Initiate). Choices with the same `tag` form one family.
   */
  swap: "class_level" | "any_level" | null;
  /** A replacement spell must be of the same level as the one it replaces. */
  same_level: boolean;
  /**
   * The picks can be changed after a rest (SRD: "whenever you finish a Long Rest, you can
   * change…"). The build holds a starting set; the play state holds today's picks.
   */
  rest_change: "short" | "long" | null;
  /** Options are limited to what the choices with this `tag` picked (Wizard: prepare from the spellbook). */
  subset_of: string | null;
  /** `kind: weapon_mastery`: only melee or ranged weapons. */
  weapon_kind: "melee" | "ranged" | null;
  /**
   * `kind: tool`: this tool, unless the character already has it from elsewhere; then a tool of
   * the choice's category ("If you already have this proficiency, you gain proficiency with one
   * other type of Artisan's Tools of your choice").
   */
  unless_proficient: string | null;
}

/** A feature you switch on in play (Rage). Its key is like a resource's: `barbarian:rage`. */
export interface ToggleDef {
  id: string;
  name: string;
  /** A resource of the same source spent to switch it on (`rage`). */
  uses: string | null;
  /** What it gives while active. */
  grants: Grants;
  /** Can't be switched on, and ends, while one of these holds (`wearing_heavy_armor`). */
  blocked_when: EffectCondition[];
  /** Ends when the character has one of these conditions (`incapacitated`, implied ones too). */
  ends_on: string[];
  /** No Concentration and no spellcasting while active. */
  no_spells: boolean;
  /**
   * In an encounter, it ends at the end of each of your turns unless you extended it that turn
   * (Rage: an attack roll, forcing a save, or a Bonus Action), except the turn it started.
   */
  extends_each_turn: boolean;
  /** In an encounter, it ends at the start of your next turn (Reckless Attack). */
  ends_at_turn_start: boolean;
  /** In an encounter, it lasts at most this many rounds (Rage: 100, ten minutes). */
  rounds: number | null;
}

export interface Grants {
  size: Size | null;
  skills: Skill[];
  tools: string[];
  languages: string[];
  saving_throws: Ability[];
  armor_training: string[];
  weapon_proficiencies: string[];
  feats: FeatGrant[];
  resistances: string[];
  cantrips: string[];
  /** Spells you always have prepared (Hunter's Mark, Speak with Animals…). */
  spells: string[];
  /**
   * Spells added to the spell list of each Spellcasting or Pact Magic feature you have ("the
   * spells on the table are added to that feature's spell list"): you can then pick them like the
   * list's own.
   */
  expanded_spells: string[];
  spellcasting: Spellcasting | null;
  ac_calculations: AcCalculation[];
  ability_bonuses: AbilityBonus[];
  /** Limited-use features tracked in play (Rage, Second Wind…). */
  resources: ResourceDef[];
  /** Things a Long Rest gives besides recovery (Human: Heroic Inspiration). */
  on_long_rest: "heroic_inspiration"[];
  effects: Effect[];
  /** Extra damage on some attacks. */
  damage_riders: DamageRider[];
  /** Conditions it can't have, while these toggles are active (Mindless Rage: while raging). */
  condition_immunities: { condition: string; while_active: string[] }[];
  /** Advantage on saving throws, ability checks, Initiative or attack rolls. */
  advantages: AdvantageGrant[];
  /** Rules in code it switches on (Evasion). */
  rules: FeatureRule[];
  /** Ability modifiers added to some spells' damage. */
  spell_damage: SpellDamage[];
  /** Features you use in a turn (Second Wind, Action Surge). */
  actions: FeatureActionDef[];
  /** Features you switch on in play (Rage); their grants apply while active. */
  toggles: ToggleDef[];
  items: ItemGrant[];
  gp: number;
  traits: Trait[];
  choices: ChoiceDef[];
  /**
   * More grants that switch on as the source's class gains levels, e.g. a subclass's spells at
   * class levels 5, 7 and 9, or what a Land type gives at level 10.
   */
  at_class_level: { level: number; grants: Grants }[];
  /**
   * More grants from a character level on, for a source without a class (a species' lineage
   * spells at levels 3 and 5, a feat's): the character's total level.
   */
  at_level: { level: number; grants: Grants }[];
}

/** Grants fields that are plain lists of ids, usable with `Resolution.granted()`. */
export type GrantedIdList =
  | "armor_training"
  | "weapon_proficiencies"
  | "resistances"
  | "cantrips"
  | "spells";

export const ChoiceOptionSchema: z.ZodType<ChoiceOption, unknown> = z
  .lazy(() =>
    z.strictObject({
      id: z.string(),
      name: z.string(),
      description: z.string().default(""),
      grants: GrantsSchema.prefault({}),
    }),
  )
  .meta({ id: "ChoiceOption" });

export const ChoiceDefSchema: z.ZodType<ChoiceDef, unknown> = z
  .lazy(() =>
    z
      .strictObject({
        id: z.string(),
        label: z.string(),
        kind: z.enum(CHOICE_KINDS),
        count: z.int().min(1).default(1),
        options: z.array(ChoiceOptionSchema).default([]),
        allowed: z.array(z.string()).nullable().default(null),
        category: z
          .union([z.string(), z.array(z.string())])
          .transform((c) => (typeof c === "string" ? [c] : c))
          .nullable()
          .default(null),
        step: z.enum(STEPS).nullable().default(null),
        hint: z.string().default(""),
        spell_level: z.int().min(0).max(9).nullable().default(null),
        max_spell_level: z.int().min(1).max(9).nullable().default(null),
        spell_list: z
          .union([z.string(), z.array(z.string())])
          .transform((c) => (typeof c === "string" ? [c] : c))
          .nullable()
          .default(null),
        known_only: z.boolean().default(false),
        tag: z.string().nullable().default(null),
        max_score: z.int().default(20),
        ritual: z.boolean().default(false),
        school: z.string().nullable().default(null),
        always_prepared: z.boolean().default(false),
        subset_of: z.string().nullable().default(null),
        scaling: z
          .strictObject({
            count: z.array(z.int().min(0)).length(20).nullable().default(null),
            max_spell_level: z.array(z.int().min(0).max(9)).length(20).nullable().default(null),
          })
          .nullable()
          .default(null),
        swap: z.enum(["class_level", "any_level"]).nullable().default(null),
        same_level: z.boolean().default(false),
        rest_change: z.enum(["short", "long"]).nullable().default(null),
        weapon_kind: z.enum(["melee", "ranged"]).nullable().default(null),
        unless_proficient: z.string().nullable().default(null),
      })
      .refine((c) => c.swap === null || c.tag !== null, {
        error: (issue) =>
          `choice '${(issue.input as { id?: string }).id}': a choice with \`swap\` needs a \`tag\` (its family)`,
      })
      .refine((c) => (c.kind === "option") === c.options.length > 0, {
        error: (issue) =>
          `choice '${(issue.input as { id?: string }).id}': inline options are required iff kind=option`,
      }),
  )
  .meta({ id: "ChoiceDef" });

/** Everything a content source gives the character, plus the choices it asks for. */
const ToggleSchema: z.ZodType<ToggleDef, unknown> = z.lazy(() =>
  z.strictObject({
    id: z.string(),
    name: z.string(),
    uses: z.string().nullable().default(null),
    grants: GrantsSchema,
    blocked_when: z.array(z.enum(EFFECT_CONDITIONS)).default([]),
    ends_on: z.array(z.string()).default([]),
    no_spells: z.boolean().default(false),
    extends_each_turn: z.boolean().default(false),
    ends_at_turn_start: z.boolean().default(false),
    rounds: z.int().min(1).nullable().default(null),
  }),
);

export const GrantsSchema: z.ZodType<Grants, unknown> = z
  .lazy(() =>
    z.strictObject({
      size: z.enum(SIZES).nullable().default(null),
      skills: z.array(z.enum(SKILLS)).default([]),
      tools: z.array(z.string()).default([]),
      languages: z.array(z.string()).default([]),
      saving_throws: z.array(z.enum(ABILITIES)).default([]),
      armor_training: z.array(z.string()).default([]),
      weapon_proficiencies: z.array(z.string()).default([]),
      feats: z.array(FeatGrantSchema).default([]),
      resistances: z.array(z.string()).default([]),
      cantrips: z.array(z.string()).default([]),
      spells: z.array(z.string()).default([]),
      expanded_spells: z.array(z.string()).default([]),
      spellcasting: SpellcastingSchema.nullable().default(null),
      ac_calculations: z.array(AcCalculationSchema).default([]),
      ability_bonuses: z.array(AbilityBonusSchema).default([]),
      resources: z.array(ResourceSchema).default([]),
      on_long_rest: z.array(z.enum(["heroic_inspiration"])).default([]),
      effects: z.array(EffectSchema).default([]),
      damage_riders: z.array(DamageRiderSchema).default([]),
      condition_immunities: z
        .array(
          z.strictObject({
            condition: z.string(),
            /** Only while all these toggles (by id) are active (Mindless Rage: `rage`). */
            while_active: z.array(z.string()).default([]),
          }),
        )
        .default([]),
      advantages: z.array(AdvantageGrantSchema).default([]),
      rules: z.array(z.enum(FEATURE_RULES)).default([]),
      spell_damage: z.array(SpellDamageSchema).default([]),
      actions: z.array(FeatureActionSchema).default([]),
      toggles: z.array(ToggleSchema).default([]),
      items: z.array(ItemGrantSchema).default([]),
      gp: z.int().default(0),
      traits: z.array(TraitSchema).default([]),
      choices: z.array(ChoiceDefSchema).default([]),
      at_class_level: z
        .array(z.strictObject({ level: z.int().min(1).max(20), grants: GrantsSchema }))
        .default([]),
      at_level: z
        .array(z.strictObject({ level: z.int().min(1).max(20), grants: GrantsSchema }))
        .default([]),
    }),
  )
  .meta({ id: "Grants" });

/** The builder step a choice is asked in. */
export function choiceStep(choice: ChoiceDef): Step {
  return choice.step ?? DEFAULT_STEP_BY_KIND[choice.kind] ?? "features";
}

/**
 * Where content comes from when an entity doesn't say: `createCatalog` fills in the pack's name
 * instead (`srd-5.2.1` for the SRD folder), so this default only applies to schemas used alone.
 */
export const DEFAULT_SOURCE = "homebrew";

const entity = {
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "ids are lowercase slugs"),
  name: z.string(),
  source: z.string().default(DEFAULT_SOURCE),
  description: z.string().default(""),
};

export const SpeciesSchema = z.strictObject({
  ...entity,
  creature_type: z.string().default("Humanoid"),
  grants: GrantsSchema,
});
export type SpeciesDef = z.infer<typeof SpeciesSchema>;

export const BackgroundSchema = z.strictObject({
  ...entity,
  ability_scores: z.array(z.enum(ABILITIES)).length(3),
  grants: GrantsSchema,
});
export type BackgroundDef = z.infer<typeof BackgroundSchema>;

export const ClassSchema = z.strictObject({
  ...entity,
  primary_abilities: z.array(z.enum(ABILITIES)),
  /** `any` (Str OR Dex) or `all` (Dex AND Wis). */
  primary_mode: z.enum(["any", "all"]).default("any"),
  hit_die: z.int(),
  complexity: z.string(),
  standard_array: z.record(z.enum(ABILITIES), z.int()),
  /** Core traits, gained only when this is your first class: saves, skills, proficiencies, gear. */
  grants: GrantsSchema,
  /** What you gain instead of `grants` when you multiclass into this class. */
  multiclass: GrantsSchema.prefault({}),
  /** Features by class level (`1`–`20`). Level 1 features apply to both starting and multiclass. */
  features: z.record(z.string().regex(/^([1-9]|1[0-9]|20)$/), GrantsSchema).default({}),
  /**
   * Named columns of the class table, one value per class level (20 values), shown on the
   * sheet as class resources, e.g. `Rages: [2, 2, 3, …]`.
   */
  progression: z.record(z.string(), z.array(z.union([z.int(), z.string()])).length(20)).default({}),
  /** The class level at which you choose a subclass. */
  subclass_level: z.int().min(1).max(20).default(3),
});
export type ClassDef = z.infer<typeof ClassSchema>;

export const SubclassSchema = z.strictObject({
  ...entity,
  /** The class this subclass belongs to. */
  class: z.string(),
  /** Features by class level. */
  features: z.record(z.string().regex(/^([1-9]|1[0-9]|20)$/), GrantsSchema).default({}),
});
export type SubclassDef = z.infer<typeof SubclassSchema>;

/**
 * What you need to take a feat or a class feature option. Every listed condition must hold.
 * Character level counts levels in all classes; `class_level` counts one class.
 */
export const PrerequisiteSchema = z.strictObject({
  level: z.int().nullable().default(null),
  class_level: z
    .strictObject({ class: z.string(), level: z.int().default(1) })
    .nullable()
    .default(null),
  /** At least one of these abilities must have a score of `min` or more. */
  abilities: z
    .strictObject({ any_of: z.array(z.enum(ABILITIES)), min: z.int() })
    .nullable()
    .default(null),
  /** Feats or features (ids) you must already have. */
  requires: z.array(z.string()).default([]),
  /** A trait you must have, by name (e.g. "Fighting Style"). */
  trait: z.string().nullable().default(null),
  /** You must have a Spellcasting or Pact Magic feature. */
  spellcasting: z.boolean().default(false),
  /** You must know at least one of these spells. */
  spells: z.array(z.string()).default([]),
});
export type Prerequisite = z.infer<typeof PrerequisiteSchema>;

export const FeatSchema = z.strictObject({
  ...entity,
  /** origin, general, fighting_style, epic_boon; features: eldritch_invocation, metamagic */
  category: z.string(),
  prerequisite: PrerequisiteSchema.nullable().default(null),
  repeatable: z.boolean().default(false),
  /** A character can have only one feat of this feat's category. */
  exclusive: z.boolean().default(false),
  /** For repeatable feats: each instance must pick a different value for this choice id. */
  repeat_requires_different: z.string().nullable().default(null),
  grants: GrantsSchema.prefault({}),
  /** Notes about parts of the feat the builder does not automate yet. */
  unsupported: z.string().default(""),
});
export type FeatDef = z.infer<typeof FeatSchema>;

export const WeaponSchema = z.strictObject({
  ...entity,
  category: z.enum(["simple", "martial"]),
  kind: z.enum(["melee", "ranged"]),
  damage: z.string(),
  damage_type: z.string(),
  properties: z.array(z.string()).default([]),
  versatile_damage: z.string().nullable().default(null),
  range: z.string().nullable().default(null),
  mastery: z.string(),
  weight: z.string().default(""),
  cost: z.string().default(""),
});
export type WeaponDef = z.infer<typeof WeaponSchema>;

export const ArmorSchema = z.strictObject({
  ...entity,
  category: z.enum(["light", "medium", "heavy", "shield"]),
  base_ac: z.int(),
  /** `null` = no cap; `0` = Dex not added. */
  dex_cap: z.int().nullable().default(null),
  strength: z.int().nullable().default(null),
  stealth_disadvantage: z.boolean().default(false),
  weight: z.string().default(""),
  cost: z.string().default(""),
});
export type ArmorDef = z.infer<typeof ArmorSchema>;

export const GearSchema = z.strictObject({
  ...entity,
  /** Its price (`2 GP`, `5 SP`), for a `bundle` of this many (Arrows: 20). */
  cost: z.string().default(""),
  weight: z.string().default(""),
  bundle: z.int().min(1).default(1),
  /** Ammunition (SRD "Ammunition" table): what a magic item of kind `ammunition` is made from. */
  ammunition: z.boolean().default(false),
  /**
   * Uses it has, each of which makes a creature at 0 Hit Points Stable with the Utilize action
   * (Healer's Kit: 10; our addition).
   */
  stabilizes: z.int().min(1).optional(),
  /** Hit Points eating one restores, with a Bonus Action (Goodberry: 1; our addition). */
  restores: z.int().min(1).optional(),
});
export type GearDef = z.infer<typeof GearSchema>;

export const ToolSchema = z.strictObject({
  ...entity,
  /** artisan | gaming-set | musical-instrument | other */
  category: z.string(),
  cost: z.string().default(""),
  weight: z.string().default(""),
});
export type ToolDef = z.infer<typeof ToolSchema>;

export const LanguageSchema = z.strictObject({
  ...entity,
  /** standard | rare */
  category: z.string(),
});
export type LanguageDef = z.infer<typeof LanguageSchema>;

export const MasterySchema = z.strictObject({ ...entity });
export type MasteryDef = z.infer<typeof MasterySchema>;

export const SPELL_AREAS = ["cone", "cube", "cylinder", "emanation", "line", "sphere"] as const;

/**
 * An area of effect (SRD "Area of Effect"): `size` is a Sphere's, Cylinder's or Emanation's
 * radius, a Cone's or Line's length, or a Cube's side, in feet; a Line's `width` (5 by default).
 * A Cylinder's `height` only counts with a caller's `grid`; without one it has no top.
 */
export const SpellAreaSchema = z.strictObject({
  shape: z.enum(SPELL_AREAS),
  size: z.int().min(1),
  width: z.int().min(1).default(5),
  height: z.int().min(5).optional(),
});
export type SpellArea = z.infer<typeof SpellAreaSchema>;

/**
 * Something that changes a creature's numbers or rolls for a while (our addition): a die or a flat
 * bonus on its attack rolls, saves or checks (Bless, Bane), Advantage or Disadvantage on them or
 * on attack rolls `against` it, Armor Class (Shield of Faith) and Speed. `abilities` limits saves
 * and checks to some abilities. The same effect twice doesn't add up: the newest counts.
 */
export const ModifierSchema = z.object({
  rolls: z.array(z.enum(["attack", "save", "check"])).default([]),
  abilities: z.array(z.enum(ABILITIES)).default([]),
  dice: Dice.nullable().default(null),
  bonus: z.int().default(0),
  sign: z.enum(["add", "subtract"]).default("add"),
  mode: z.enum(["advantage", "disadvantage"]).nullable().default(null),
  against: z.boolean().default(false),
  ac: z.int().default(0),
  /** AC can't be lower than this (Barkskin). */
  ac_min: z.int().nullable().default(null),
  /** Feet added to its Speed; negative to take away. */
  speed: z.int().default(0),
  /** Special speeds it has meanwhile: feet, or `speed` for "equal to its Speed" (Fly). */
  speeds: z
    .partialRecord(z.enum(["climb", "fly", "swim"]), z.union([z.int().min(0), z.literal("speed")]))
    .optional(),
  /** Only attack rolls by creatures of these types (Protection from Evil and Good). */
  from_types: z.array(z.string()).optional(),
  /** Conditions it can't be given by creatures of `from_types`. */
  prevents: z.array(z.string()).optional(),
  /** Used up by the next roll it changes (Vicious Mockery). */
  once: z.boolean().optional(),
  /** Only this attack line, whose attack and damage rolls get this bonus (Magic Weapon). */
  weapon: z.strictObject({ attack: z.string(), bonus: z.int() }).optional(),
  /** Its Speed is doubled or halved (Haste: 2, Slow: 0.5). */
  speed_times: z.number().positive().optional(),
  /** Its Speed is 0 (the end of Haste). */
  speed_zero: z.boolean().optional(),
  /** One more action on each of its turns, only for these (Haste). Attack is one attack. */
  extra_action: z.array(z.enum(["attack", "dash", "disengage", "hide", "utilize"])).optional(),
  no_reactions: z.boolean().optional(),
  /** An action or a Bonus Action on its turn, not both (Slow). */
  action_or_bonus: z.boolean().optional(),
  /** It can't take a Bonus Action; it can move or take one action, not both (Ice Spear). */
  no_bonus: z.boolean().optional(),
  move_or_action: z.boolean().optional(),
  /** One attack when it takes the Attack action (Slow). */
  one_attack: z.boolean().optional(),
  /** The chance in a hundred that a spell with a Somatic component fails (Slow). */
  spell_fails: z.int().min(1).max(100).optional(),
  /** What it has until the end of its next turn, once this ends for whatever reason (Haste). */
  after: z.strictObject({ condition: z.string(), speed_zero: z.boolean() }).optional(),
  /** Held in the air: it moves only along what it can hold on to, and floats down (Levitate). */
  aloft: z.boolean().optional(),
  /** Dropping to 0 Hit Points leaves it at 1 instead, once (Death Ward). */
  wards: z.boolean().optional(),
  // For the spells of the Wizard and Sorcerer (P23).
  /** Darkvision up to this many feet (Darkvision). */
  darkvision: z.int().min(5).optional(),
  /** It sees Invisible creatures as if they were visible (See Invisibility). */
  sees_invisible: z.boolean().optional(),
  /** With `against`: attackers with one of these senses in range aren't hindered (Blur). */
  unless_senses: z.array(z.enum(["blindsight", "truesight"])).optional(),
  /** Duplicates left that a hit can fall on instead (Mirror Image). */
  duplicates: z.int().min(1).optional(),
  /** Dice taken off each of its damage rolls (Ray of Enfeeblement). */
  weaker: Dice.optional(),
  /** Dice added to, or taken from, the damage of its weapons and Unarmed Strikes (Enlarge). */
  weapon_dice: z.strictObject({ dice: Dice, sign: z.enum(["add", "subtract"]) }).optional(),
  /** Its size is one category larger or smaller (Enlarge/Reduce). */
  size: z.int().min(-1).max(1).optional(),
  /** It can take the Dash action as a Bonus Action (Expeditious Retreat). */
  dashes: z.boolean().optional(),
  /** Once a turn it can jump this many feet for 10 feet of movement (Jump). */
  bounds: z.int().min(5).optional(),
  /**
   * While Charmed it attacks nobody on its caster's side (`friend`), or leaves the fight too
   * (`leaves`), until that side damages it (Charm Person, Suggestion).
   */
  charmed: z.enum(["friend", "leaves"]).optional(),
  /** Spells whose damage it doesn't take, by id (Shield: Magic Missile). */
  spared_by: z.array(z.string()).optional(),
  /** Its Unarmed Strike: this die, with its caster's modifier and attack bonus (Alter Self). */
  unarmed: z
    .strictObject({
      dice: Dice,
      type: z.enum(DAMAGE_TYPES),
      attack_bonus: z.int().optional(),
      modifier: z.int().optional(),
    })
    .optional(),
  /** What it can do again with a Magic action, as it was cast (Flame Blade, Dragon's Breath). */
  wields: z
    .strictObject({
      spell: z.string(),
      slot_level: z.int(),
      dc: z.int(),
      damage_type: z.enum(DAMAGE_TYPES).optional(),
    })
    .optional(),
});
export type Modifier = z.infer<typeof ModifierSchema>;

/** A modifier in a spell's mechanics: whom it goes on, and for how long. */
const SpellModifierSchema = ModifierSchema.extend({
  on: z.enum(["target", "hit", "failed_save", "saved"]).default("target"),
  until: z
    .enum(["start_of_your_next_turn", "end_of_your_next_turn", "end_of_its_next_turn"])
    .nullable()
    .default(null),
  /** It repeats the spell's save at the end of each of its turns to end it (Slow). */
  repeat_save: z.boolean().optional(),
}).strict();

/** What a spell's hit or failed save leaves on a creature (`on_hit`, `on_failed_save`). */
export const SPELL_MARKS = [
  "advantage_against",
  "no_opportunity_attacks",
  "slowed",
  "no_healing",
  "revealed",
  "outlined",
  // Our addition (Mind Spike).
  "tracked",
] as const;

/**
 * What a spell does, as data (`castSpell` uses it). Anything not listed here stays in the
 * spell's text: durations, movement, repeated saves, choices made while casting.
 */
export const SpellMechanicsSchema = z
  .strictObject({
    /** A spell attack roll against each target. */
    attack: z.enum(["melee", "ranged"]).nullable().default(null),
    /** A saving throw each target makes; on a success, half damage or none. */
    save: z
      .strictObject({
        ability: z.enum(ABILITIES),
        on_success: z.enum(["half", "none"]).default("none"),
        /** Half and Three-Quarters Cover don't help (Sacred Flame; our addition). */
        ignores_cover: z.boolean().optional(),
        /** Creatures of these sizes have Advantage (Ensnaring Strike; our addition). */
        advantage_sizes: z.array(z.string()).optional(),
        /** Creatures of these types have Disadvantage (Shatter: Constructs; our addition). */
        disadvantage_types: z.array(z.string()).optional(),
        /** Creatures that don't sleep, or can't be exhausted, succeed (Sleep; our addition). */
        sleepless_succeed: z.boolean().optional(),
        /** Only the ground is in the area, not creatures in the air (Entangle, Grease; our addition). */
        grounded: z.boolean().optional(),
        /** Creatures in the area it spares: the caster, or those the caster picks (`unaffected`). */
        spares: z.enum(["caster", "chosen"]).optional(),
        /** The caster and its allies don't resist it (Levitate: "an unwilling creature"). */
        unwilling_only: z.boolean().optional(),
        /** Creatures the caster's side is fighting have Advantage (Charm Person). */
        advantage_in_fight: z.boolean().optional(),
      })
      .nullable()
      .default(null),
    /** Damage on a hit or a failed save (rolled once for all targets of a save). */
    damage: z
      .array(
        z.strictObject({
          dice: Dice,
          type: z.enum(DAMAGE_TYPES),
          /** Add the spellcasting ability modifier. */
          add_modifier: z.boolean().default(false),
          /** A flat bonus: Magic Missile's `1d4 + 1`. */
          bonus: z.int().min(0).default(0),
        }),
      )
      .default([]),
    /** Hit Points each target regains. */
    heal: z
      .strictObject({ dice: Dice, add_modifier: z.boolean().default(false) })
      .nullable()
      .default(null),
    /** How many creatures it can target (`null`: an area, or not limited). */
    targets: z.int().min(1).nullable().default(null),
    /** Per spell slot level above the spell's level. */
    upcast: z
      .strictObject({
        /** Dice added to the damage of the same type. */
        damage: z.array(z.strictObject({ dice: Dice, type: z.enum(DAMAGE_TYPES) })).default([]),
        heal: Dice.nullable().default(null),
        /** More targets. */
        targets: z.int().min(0).default(0),
        /** Feet added to the area's size (Fog Cloud; our addition). */
        area: z.int().min(0).optional(),
      })
      .nullable()
      .default(null),
    /**
     * Cantrip Upgrade at character levels 5, 11 and 17: more damage dice (`dice`: 2, 3, 4 times
     * the dice), or more attacks (`beams`: Eldritch Blast).
     */
    cantrip_scaling: z.enum(["dice", "beams"]).nullable().default(null),
    /**
     * Conditions a target gets on a failed save or when hit; `until`: they end at the start or end
     * of the caster's next turn (otherwise a Concentration spell's last while it does).
     */
    conditions: z
      .array(
        z.strictObject({
          condition: z.string(),
          on: z.enum(["failed_save", "hit"]),
          until: z
            .enum(["start_of_your_next_turn", "end_of_your_next_turn", "end_of_its_turn"])
            .nullable()
            .default(null),
          /** The creature can take an action to end it with a check against the spell save DC. */
          escape: z.enum(["athletics"]).nullable().default(null),
          /** The condition ends when the target takes damage (Mass Suggestion). */
          ends_on_damage: z.boolean().default(false),
          /**
           * The target repeats the spell's save at the end of each of its turns, ending the
           * condition on a success (Hold Person).
           */
          repeat_save: z.boolean().default(false),
          /** What a failed repeat of the save turns it into (Sleep: Unconscious; our addition). */
          worsens_to: z.string().optional(),
          /** It repeats the save, with Advantage, each time it takes damage (Hideous Laughter). */
          repeat_on_damage: z.boolean().optional(),
          /** It can't end the condition on itself (Hideous Laughter's Prone). */
          held: z.boolean().optional(),
          /** An action by someone within 5 feet ends it (Sleep). */
          wakes: z.boolean().optional(),
          /** A creature within reach can make the `escape` check too (Ensnaring Strike). */
          escape_by_others: z.boolean().optional(),
          /** Damage at the start of each of its turns, plus dice per higher slot level. */
          turn_damage: z
            .strictObject({ dice: Dice, type: z.enum(DAMAGE_TYPES), upcast: Dice.optional() })
            .optional(),
          /** Its own duration in rounds, when the spell's isn't it (Sunburst: "for 1 minute"). */
          rounds: z.int().min(1).nullable().default(null),
        }),
      )
      .default([]),
    /**
     * What changes on the spell's targets for a while (`ModifierSchema`): on every target, or only
     * when hit or on a failed save. It lasts as long as the spell, unless `until` says otherwise.
     */
    modifiers: z.array(SpellModifierSchema).optional(),
    /** It ends, with its Concentration, once it holds nobody (Ensnaring Strike; our addition). */
    ends_when_free: z.boolean().optional(),
    // Our additions, for the spells of the Wizard and Sorcerer (P23).
    /**
     * The caster picks one of these with `word`, each with what it changes (Enlarge/Reduce). With
     * `reforms`, a Magic action later swaps it for another (Alter Self).
     */
    forms: z.record(z.string(), z.array(SpellModifierSchema)).optional(),
    reforms: z.boolean().optional(),
    /**
     * Casting it only puts its magic on the target. Its attack, save and damage are for the Magic
     * action that whoever has it can take later (Flame Blade, Dragon's Breath).
     */
    wielded: z.boolean().optional(),
    /**
     * One attack with a weapon of the caster's (`weapon`), with its spellcasting ability, for the
     * weapon's damage type or `type`; `extra` dice of `type` for each cantrip upgrade (True Strike).
     */
    weapon_attack: z.strictObject({ type: z.enum(DAMAGE_TYPES), extra: Dice }).optional(),
    /** Each die that shows its highest number adds one more, up to the caster's modifier. */
    bursts: z.boolean().optional(),
    /**
     * Two dice alike make it leap to another creature within this many feet, at most once for each
     * level of its slot, and to each creature once (Chromatic Orb).
     */
    leaps: z.int().min(5).optional(),
    /** A miss still does half of its damage (Acid Arrow). */
    half_on_miss: z.boolean().optional(),
    /** On a hit, damage at the end of the target's next turn, `upcast` more for each level. */
    later_damage: z
      .strictObject({ dice: Dice, type: z.enum(DAMAGE_TYPES), upcast: Dice.optional() })
      .optional(),
    /** Temporary Hit Points, `upcast` more for each slot level above the spell's (False Life). */
    temp_hp: z
      .strictObject({ dice: Dice, bonus: z.int().min(0), upcast: z.int().min(0).default(0) })
      .optional(),
    /** Its caster takes the Dash action as part of it (Expeditious Retreat). */
    dashes: z.boolean().optional(),
    /** Cast as a Reaction to creatures falling, up to this many, who take no damage (Feather Fall). */
    catches: z.int().min(1).optional(),
    /** On a failed save, this damage on each of its caster's turns, until seen through. */
    phantasm: z.strictObject({ dice: Dice, type: z.enum(DAMAGE_TYPES) }).optional(),
    /** Light it sheds, in feet from whoever or whatever has it. Darkness puts it out. */
    sheds: z.int().min(0).optional(),
    /**
     * What it changes on a character for hours: through fights and Short Rests, until a Long Rest
     * (our addition). `unarmored_ac`: its base AC plus Dexterity while it wears no armor (Mage
     * Armor). `hit_points`: added to its maximum and its current Hit Points, with `upcast` more
     * for each slot level above the spell's (Aid).
     */
    lasts: z
      .strictObject({
        unarmored_ac: z.int().min(10).optional(),
        hit_points: z.int().min(1).optional(),
        upcast: z.int().min(0).optional(),
        /** The first drop to 0 Hit Points leaves it at 1 instead, and ends this (Death Ward). */
        wards: z.boolean().optional(),
      })
      .optional(),
    // Our additions, for the effects that many spells share.
    /**
     * A condition its targets get without a save (Invisibility). `ends_on_acting`: "immediately
     * after the target makes an attack roll, deals damage, or casts a spell".
     */
    grants: z
      .strictObject({ condition: z.string(), ends_on_acting: z.boolean().optional() })
      .optional(),
    /** Its caster appears in a free space it can see, up to this many feet away (Misty Step). */
    teleports: z.int().min(5).optional(),
    /** Ends the ongoing spells on a creature, or an area or wall that lasts (Dispel Magic). */
    dispels: z.boolean().optional(),
    /** Cast as a Reaction to a creature casting a spell, which may come to nothing (Counterspell). */
    counters: z.boolean().optional(),
    /** Dispel Magic has nothing to end: it can't be dispelled, or it isn't magical any more. */
    undispellable: z.boolean().optional(),
    /** Raises its target this many feet, and moves it as far up or down later (Levitate). */
    levitates: z.int().min(5).optional(),
    /** On a failed save, moves its target this many feet any way, now and later (Telekinesis). */
    carries: z.int().min(5).optional(),
    /** The largest creature it works on. */
    max_size: z.enum(["tiny", "small", "medium", "large", "huge", "gargantuan"]).optional(),
    /** Brings back a creature that died in the last `rounds` rounds (Revivify). */
    revives: z.strictObject({ hp: z.int().min(1), rounds: z.int().min(1) }).optional(),
    /** An item in the caster's inventory that casting it uses up (Revivify's diamond). */
    consumes: z.string().optional(),
    /**
     * Cast as a Reaction once an attack is known to hit its caster: this much AC until the start
     * of the caster's next turn, against that attack too (Shield; our addition).
     */
    shields: z.int().min(1).optional(),
    /** Only creatures of these types can be chosen (Hold Person: Humanoids; our addition). */
    only_types: z.array(z.string()).optional(),
    /** Ends one of these conditions, picked with `condition` (Lesser Restoration; our addition). */
    removes: z.array(z.string()).optional(),
    /** Makes a creature at 0 Hit Points Stable (Spare the Dying; our addition). */
    stabilizes: z.boolean().optional(),
    /** Its range doubles at character levels 5, 11 and 17 (Spare the Dying; our addition). */
    range_doubles: z.boolean().optional(),
    /** Puts items in the caster's inventory (Goodberry; our addition). */
    creates: z
      .strictObject({
        item: z.string(),
        qty: z.int().min(1),
        /** What is left of them disappears with a Long Rest. */
        expires: z.boolean().optional(),
      })
      .optional(),
    /** On a hit, pulls the target toward the caster, up to this size (Thorn Whip; our addition). */
    pulls: z.strictObject({ feet: z.int().min(5), sizes: z.array(z.string()) }).optional(),
    /** On a failed save, pushes the target this many feet away (Thunderwave; our addition). */
    pushes: z.int().min(5).optional(),
    /**
     * A nonmagical weapon of the target, picked with `weapon`, gets this bonus to attack and
     * damage rolls, by the lowest slot level that gives it (Magic Weapon; our addition).
     */
    weapon_bonus: z
      .array(z.strictObject({ level: z.int().min(1), bonus: z.int().min(1) }))
      .optional(),
    /**
     * Its attack comes from a force that stays (a zone) at the point chosen: against a creature
     * within 5 feet of it, then again on later turns with `strike`, a Bonus Action that moves it
     * up to `moves` feet first (Spiritual Weapon; our addition).
     */
    force: z.strictObject({ moves: z.int().min(5) }).optional(),
    /** One-word commands to pick from with `word`; the caller carries them out (Command). */
    commands: z.array(z.string()).optional(),
    /** Listed so that nobody looks for more: it does nothing in a fight (Light; our addition). */
    no_combat_effect: z.boolean().optional(),
    /** The caster picks one of `conditions` when casting (Blindness/Deafness). */
    choose_condition: z.boolean().default(false),
    area: SpellAreaSchema.nullable().default(null),
    /**
     * Darts or rays (Magic Missile, Scorching Ray): `count`, plus `upcast` per slot level above
     * the spell's. Each is a spell attack with `attack`, else it hits automatically; aimed at one
     * target or split among several.
     */
    projectiles: z
      .strictObject({ count: z.int().min(2), upcast: z.int().min(0).default(0) })
      .nullable()
      .default(null),
    /**
     * A saving throw after the spell attack, hit or miss, by the target and each creature within
     * `radius` feet of it (Ice Knife); its damage is rolled once for all of them.
     */
    follow_up: z
      .strictObject({
        save: z.strictObject({
          ability: z.enum(ABILITIES),
          on_success: z.enum(["half", "none"]).default("none"),
        }),
        damage: z.array(z.strictObject({ dice: Dice, type: z.enum(DAMAGE_TYPES) })).min(1),
        /** Dice added per spell slot level above the spell's level. */
        upcast: z.array(z.strictObject({ dice: Dice, type: z.enum(DAMAGE_TYPES) })).default([]),
        radius: z.int().min(0).default(0),
      })
      .nullable()
      .default(null),
    /**
     * What a hit does besides damage and conditions: `advantage_against` gives the next attack
     * roll against the target Advantage, until the end of the caster's next turn (Guiding Bolt);
     * `no_opportunity_attacks` until the start of the target's next turn (Shocking Grasp);
     * `slowed`, its Speed 10 feet less until the start of the caster's next turn (Ray of Frost);
     * `no_healing`, it can't regain Hit Points until the end of the caster's next turn (Chill
     * Touch); `revealed`, it can't benefit from the Invisible condition until the end of the
     * caster's next turn (Starry Wisp); `outlined`, attack rolls against it have Advantage.
     */
    on_hit: z.array(z.enum(SPELL_MARKS)).default([]),
    /**
     * The same marks on each creature that fails the spell's save, for as long as the caster
     * concentrates on it (Faerie Fire: `outlined` and `revealed`).
     */
    on_failed_save: z.array(z.enum(SPELL_MARKS)).default([]),
    /**
     * Damage types the caster picks from when casting, for every damage part (Spirit Guardians:
     * Radiant or Necrotic); empty when the damage types are fixed.
     */
    damage_types: z.array(z.enum(DAMAGE_TYPES)).default([]),
    /**
     * An area that lasts (Moonbeam, Spirit Guardians): its save, damage and conditions happen
     * again when a creature enters it (or it moves onto one), or starts or ends its turn there;
     * `move`: its damage for every 5 feet a creature moves into or within it (Spike Growth).
     */
    zone: z
      .strictObject({
        /** None for an area that only obscures or slows (Fog Cloud; our addition). */
        triggers: z.array(z.enum(["enter", "start_turn", "end_turn", "move"])),
        /** "A creature makes this save only once per turn." */
        once_per_turn: z.boolean().default(true),
        /** Creatures in the area save when it appears (Spirit Guardians and Web: no). */
        on_cast: z.boolean().default(true),
        /** The caster can designate creatures it doesn't affect (Spirit Guardians). */
        designate: z.boolean().default(false),
        /** The caster chooses each time whether to force the save (Conjure Animals). */
        optional: z.boolean().default(false),
        /**
         * Where an Emanation spreads from: the caster, or a point it's placed at (Conjure
         * Animals' pack, Flaming Sphere) whose space is `space` squares wide.
         */
        anchor: z.enum(["caster", "point"]).default("caster"),
        space: z.int().min(1).max(4).default(1),
        /** Moving it into a creature's space makes that creature save (Flaming Sphere). */
        ram: z.boolean().default(false),
        /** What a failed save also does: no action or Bonus Action this turn, Concentration lost. */
        on_fail: z.array(z.enum(["no_actions", "lose_concentration"])).default([]),
        /** Its area is Difficult Terrain while it lasts (Web, Spike Growth). */
        difficult: z.boolean().default(false),
        /**
         * Its area is Lightly or Heavily Obscured, or magical Darkness (our addition). The engine's
         * own map has no sight, so only a caller's `grid` can act on it.
         */
        obscures: z.enum(["light", "heavy", "darkness"]).optional(),
        /** Other creatures' Speed is halved in it (Spirit Guardians). */
        speed_halved: z.boolean().default(false),
        /** Its caster can take a Magic action to move it this many feet (Moonbeam; our addition). */
        moves: z.int().min(5).optional(),
        /** Moving or turning it is a Bonus Action instead (Flaming Sphere, Gust of Wind). */
        quick: z.boolean().optional(),
        /** It can be put anywhere in the spell's range, instead of so many feet away. */
        anywhere: z.boolean().optional(),
        /** An image that nobody sees past until they touch it or see through it (Silent Image). */
        image: z.boolean().optional(),
        /**
         * Wind along a Line from its caster, whom it follows. Coming closer to the caster in it
         * takes twice the movement, and it ends gas and vapor in its way (Gust of Wind).
         */
        wind: z.boolean().optional(),
        /** Gas or vapor, which wind disperses (Fog Cloud). */
        gas: z.boolean().optional(),
      })
      .nullable()
      .default(null),
    /**
     * A wall placed from point to point (`cast` `wall: {from, to}`), up to `length` feet. `between`:
     * it stands on grid lines between squares and nothing passes it (Wall of Force, Stone, Ice);
     * otherwise it fills a line of 5-foot squares (Blade Barrier, Wall of Thorns, Wall of Fire):
     * creatures in it save when it appears (`save`, `damage`), and with a `zone` they save again
     * (`later: save`, with `later_type` if it differs) or just take damage (`later: damage`).
     */
    /** Cast right after hitting the target with a melee attack this turn (Divine Smite). */
    after_hit: z.boolean().default(false),
    /**
     * The hit `after_hit` follows: a melee attack (the smites, also with an Unarmed Strike), a
     * ranged one, or either with a weapon (Ensnaring Strike).
     */
    after_hit_with: z.enum(["melee", "ranged", "any"]).default("melee"),
    /**
     * Its save also falls on each creature within this many feet of the target (after a hit:
     * "the target of the attack and each creature within 5 feet of it").
     */
    around_target: z.int().min(5).nullable().default(null),
    /** More dice against these creature types (Divine Smite: Fiends and Undead). */
    bonus_vs: z
      .strictObject({ creature_types: z.array(z.string()).min(1), dice: Dice })
      .nullable()
      .default(null),
    /**
     * A mark on the target while the caster concentrates: extra damage when the caster hits it
     * with an attack roll (Hunter's Mark, Hex), moved with `move_mark` once the target drops.
     */
    mark: z
      .strictObject({ dice: Dice, type: z.enum(DAMAGE_TYPES) })
      .nullable()
      .default(null),
    wall: z
      .strictObject({
        length: z.int().min(5),
        between: z.boolean().default(false),
        /** What lines through its squares get: Three-Quarters (Blade Barrier) or Total Cover. */
        cover: z.enum(["three_quarters", "total"]).nullable().default(null),
        difficult: z.boolean().default(false),
        /** Feet of movement per foot moved through it (Wall of Thorns: 4). */
        cost: z.int().min(1).default(1),
        /** Feet beyond its chosen side that its zone reaches (Wall of Fire: 10). */
        side: z.int().min(0).nullable().default(null),
        later: z.enum(["save", "damage"]).default("save"),
        /** The later damage's type, when it differs (Wall of Thorns: Slashing). */
        later_type: z.enum(DAMAGE_TYPES).nullable().default(null),
        // Our additions.
        /** It can close on itself, as a ring or a dome of up to this radius in feet. */
        round: z.int().min(5).optional(),
        /** It stops sight, although not movement (Wall of Fire). */
        opaque: z.boolean().optional(),
        /** Every 10 feet of it can be broken, with this AC and as many Hit Points. */
        breaks: z
          .strictObject({
            ac: z.int(),
            hp: z.int().min(1),
            immune: z.array(z.enum(DAMAGE_TYPES)).default([]),
            vulnerable: z.array(z.enum(DAMAGE_TYPES)).default([]),
          })
          .optional(),
        /** A creature it closes in can save to get out with its Reaction (Wall of Stone). */
        slips_out: z.enum(ABILITIES).optional(),
      })
      .nullable()
      .default(null),
    /**
     * Creatures the spell brings (Find Familiar, Giant Insect, Animate Dead): the forms the
     * caster picks from, how many, where their turns go, and what ends them.
     */
    summon: SummonSpecSchema.nullable().default(null),
  })
  .refine((m) => !(m.attack && m.save), "a spell has an attack roll or a saving throw, not both")
  .refine((m) => !m.follow_up || m.attack, "a follow-up saving throw comes after a spell attack")
  .refine((m) => !m.projectiles || !m.save, "projectiles are spell attacks or automatic hits")
  .refine(
    (m) =>
      !m.zone ||
      ((m.area || m.wall) &&
        (m.save || m.wall?.later === "damage" || m.zone.triggers.every((t) => t === "move"))),
    "a zone has an area or a wall, and a saving throw unless it only deals damage",
  )
  .meta({ id: "SpellMechanics" });
export type SpellMechanics = z.infer<typeof SpellMechanicsSchema>;

export const SpellDefSchema = z.strictObject({
  ...entity,
  level: z.int().min(0).max(9),
  school: z.string(),
  /** Class spell lists that include this spell, e.g. `[cleric, druid]`. */
  lists: z.array(z.string()),
  casting_time: z.string(),
  ritual: z.boolean().default(false),
  range: z.string(),
  components: z.string(),
  duration: z.string(),
  concentration: z.boolean().default(false),
  /** What the spell does, as data; `null` while it's only text. */
  mechanics: SpellMechanicsSchema.nullable().default(null),
});
export type SpellDef = z.infer<typeof SpellDefSchema>;

/** Advantage or Disadvantage on a D20 Test. */
const RollModeSchema = z.enum(["advantage", "disadvantage"]);

/** A condition (SRD Rules Glossary). Exhaustion has levels; others are on or off. */
export const ConditionSchema = z.strictObject({
  ...entity,
  /** Your Speed is 0 and can't increase. */
  speed_zero: z.boolean().default(false),
  /** Conditions this one includes (Unconscious: Incapacitated and Prone). */
  implies: z.array(z.string()).default([]),
  /** Stacks in levels (Exhaustion: 1–6). */
  levels: z.boolean().default(false),
  /** Advantage or Disadvantage on its own attack rolls (Blinded, Poisoned: Disadvantage). */
  attack_rolls: RollModeSchema.nullable().default(null),
  /** On attack rolls against it from within 5 feet… */
  attacked: RollModeSchema.nullable().default(null),
  /** …and from farther away (Prone: Advantage within 5 feet, Disadvantage beyond). */
  attacked_beyond_5ft: RollModeSchema.nullable().default(null),
  /** A hit on it from within 5 feet is a Critical Hit (Paralyzed, Unconscious). */
  critical_within_5ft: z.boolean().default(false),
  /** Saving throws it fails automatically (Paralyzed: Strength and Dexterity). */
  fail_saves: z.array(z.enum(ABILITIES)).default([]),
  /** Saving throws it makes with Disadvantage (Restrained: Dexterity). */
  save_disadvantage: z.array(z.enum(ABILITIES)).default([]),
  /** Advantage or Disadvantage on Initiative (Invisible, Incapacitated). */
  initiative: RollModeSchema.nullable().default(null),
  /** Advantage or Disadvantage on ability checks (Poisoned, Frightened: Disadvantage). */
  ability_checks: RollModeSchema.nullable().default(null),
  /**
   * `attack_rolls` doesn't apply to attacks against the condition's source (Grappled: "any
   * target other than the grappler"), when the source is known.
   */
  except_against_source: z.boolean().default(false),
  /** `attack_rolls` counts only for the first one on each of its own turns (Evil Eye; our addition). */
  first_attack_only: z.boolean().optional(),
  /** Its Speed is halved (Heavy Limbs; our addition). */
  speed_halved: z.boolean().optional(),
  /** It can't take Reactions (Heavy Limbs; our addition). */
  no_reactions: z.boolean().optional(),
  // Our additions, for monsters' special abilities (P31).
  /** It takes no action or Bonus Action (Gibbering). */
  no_actions: z.boolean().optional(),
  /** It can't cast spells with a Verbal component (inside a Gelatinous Cube). */
  no_verbal: z.boolean().optional(),
  /** It can't teleport (in the Tarrasque's jaws). */
  no_teleport: z.boolean().optional(),
  /** A curse: one creature has at most one of them from the same witch (our addition). */
  curse: z.boolean().optional(),
});
export type ConditionDef = z.infer<typeof ConditionSchema>;

export const MAGIC_ITEM_CATEGORIES = [
  "armor",
  "weapon",
  "ammunition",
  "potion",
  "ring",
  "rod",
  "scroll",
  "staff",
  "wand",
  "wondrous",
] as const;

/**
 * A magic item. Armor, weapons and some staffs are magic versions of a mundane item: `base`
 * says which ones, and each item in an inventory records the one it is. While the item is
 * active (worn or held, and attuned if it requires Attunement) its `grants` apply, and `bonus`
 * adds to the base weapon's attacks or the base armor's AC.
 */
export const MagicItemSchema = z.strictObject({
  ...entity,
  category: z.enum(MAGIC_ITEM_CATEGORIES),
  rarity: z.string(),
  attunement: z.boolean().default(false),
  /** Who can attune, as the SRD words it ("a Paladin", "a Spellcaster"). */
  attunement_by: z.string().nullable().default(null),
  /** Classes allowed to attune, parsed from `attunement_by` (empty: anyone, or see the text). */
  attunement_classes: z.array(z.string()).default([]),
  /** Attunement needs a Spellcasting or Pact Magic feature. */
  attunement_spellcaster: z.boolean().default(false),
  base: z
    .strictObject({
      kind: z.enum(["weapon", "armor", "shield", "ammunition"]),
      ids: z.array(z.string()).nullable().default(null),
      categories: z.array(z.string()).nullable().default(null),
      except: z.array(z.string()).default([]),
      /** For weapons: only melee (Flame Tongue: "Any Melee Weapon") or only ranged. */
      weapon_kind: z.enum(["melee", "ranged"]).nullable().default(null),
    })
    .nullable()
    .default(null),
  bonus: z
    .strictObject({
      attack: z.int().default(0),
      damage: z.int().default(0),
      ac: z.int().default(0),
      spell_attack: z.int().default(0),
    })
    .prefault({}),
  grants: GrantsSchema.prefault({}),
  /** `equipped` (worn or held) or `carried` ("while it is on your person"). */
  active_when: z.enum(["equipped", "carried"]).default("equipped"),
  charges: z.int().nullable().default(null),
  consumable: z.boolean().default(false),
  /** The base armor loses its Strength requirement and Stealth Disadvantage (Mithral). */
  ignores_armor_penalties: z.boolean().default(false),
  /** Hit Points regained when used (potions), as dice: `2d4+2`. */
  heal: z.string().nullable().default(null),
  /** Temporary Hit Points gained when used (Vigor Broth; our addition). */
  temp_hp: z.int().min(1).optional(),
  /**
   * Thrown with the Magic action, it does what this spell does, with this save DC whoever throws it
   * (Smoke Pot, Sleep Dust; our addition).
   */
  throws: z.strictObject({ spell: z.string(), dc: z.int() }).optional(),
  /** Kinds of this item; each inventory item picks one (Ring of Resistance: the damage type). */
  variants: z
    .array(z.strictObject({ id: z.string(), name: z.string(), grants: GrantsSchema.prefault({}) }))
    .default([]),
});
export type MagicItemDef = z.infer<typeof MagicItemSchema>;

/** When a part of a monster's damage counts, if it doesn't always (P31, our addition). */
export const DAMAGE_WHEN = [
  "advantage",
  "unless_advantage",
  "cursed",
  "grappled",
  "unless_grappled",
  "charge",
  "unless_charge",
  "bloodied",
  "unless_bloodied",
  "target_bloodied",
  "unless_target_bloodied",
] as const;
export type DamageWhen = (typeof DAMAGE_WHEN)[number];

/** Damage as a stat block writes it: `13 (1d10 + 8) Slashing`, or a fixed `1 Piercing`. */
const MonsterDamageSchema = z.strictObject({
  average: z.int(),
  dice: Dice.nullable().default(null),
  bonus: z.int().default(0),
  type: z.enum(DAMAGE_TYPES),
  /**
   * Only "if the attack roll had Advantage" (the goblins' extra 1d4), or if something else is so
   * (P31, our additions): the target is under its witch's curse, Grappled by it or Bloodied, it is
   * Bloodied itself, or it moved the attack's `charge` straight toward the target. `unless_…` is
   * the damage of the usual hit, which the other one replaces.
   */
  when: z.enum(DAMAGE_WHEN).optional(),
});
export type MonsterDamage = z.infer<typeof MonsterDamageSchema>;

/** When something that a monster's ability started ends (P31, our addition). `mine`: its turns. */
export const MONSTER_UNTIL = [
  "start_of_mine",
  "end_of_mine",
  "start_of_its",
  "end_of_its",
  "end_of_turn",
  "minute",
  "ten_minutes",
  "hour",
  "day",
] as const;
const MonsterUntil = z.enum(MONSTER_UNTIL);
/** What else ends it early. `out_of_sight`: at the end of a turn without a line to its source. */
const MonsterEndsOn = z.array(
  z.enum([
    "damage",
    "healing",
    "source_down",
    "source_incapacitated",
    "target_down",
    "out_of_sight",
  ]),
);

/**
 * What a monster's attack does on a hit, or its saving throw effect on a failure, besides the
 * damage and conditions written next to it (P31, our addition). Everything it says has to be so for
 * it to happen at all: whom it works on, then a saving throw of its own.
 */
export const MonsterEffectSchema = z.strictObject({
  /** "If the target is a Large or smaller creature". */
  max_size: z.string().optional(),
  /** Only these creature types or species, or any but these ("a creature that isn't an Undead or elf"). */
  types: z.array(z.string()).optional(),
  not_types: z.array(z.string()).optional(),
  /** It moved this many feet straight toward the target immediately before the hit. */
  charge: z.int().min(5).optional(),
  /** The attack roll had Advantage. */
  advantage: z.boolean().optional(),
  /** The damage reduced the target to 0 Hit Points. */
  drops: z.boolean().optional(),
  /** The target has this many Hit Points or fewer: this comes instead of the damage. */
  hp_at_most: z.int().optional(),
  /** Only on a "Failure by 5 or More"; the failure's other effects still count. */
  fails_by: z.int().optional(),
  /** The monster can do this instead of the damage (Smother). */
  instead: z.boolean().optional(),
  /** Its own saving throw, after a hit. */
  save: z.strictObject({ ability: z.enum(ABILITIES), dc: z.int() }).optional(),
  /** "_Success:_ The target is immune to this … for 24 hours." */
  immune: z.boolean().optional(),
  /** Conditions it gives, and how they end. The first one carries the rest: they end together. */
  conditions: z.array(z.string()).default([]),
  until: MonsterUntil.optional(),
  ends_on: MonsterEndsOn.default([]),
  /** The save is repeated at the end of each of the target's turns, or when it takes damage. */
  repeats: z.enum(["turn", "damage", "turn_and_damage"]).optional(),
  /** "a creature within 5 feet of it takes an action to wake it". */
  wakes: z.boolean().optional(),
  /** What a second failure gives instead of the first one's conditions. */
  second: z
    .strictObject({
      conditions: z.array(z.string()).min(1),
      until: MonsterUntil.optional(),
      ends_on: MonsterEndsOn.default([]),
      wakes: z.boolean().optional(),
      repeats: z.boolean().optional(),
    })
    .optional(),
  /** The Grappled condition's escape DC; how many creatures it can hold so; escaping is harder. */
  escape_dc: z.int().optional(),
  holds: z.int().min(1).optional(),
  /** It lets go of whoever it held with this before (Entangling Rope). */
  only_one: z.boolean().optional(),
  slippery: z.boolean().optional(),
  /** Damage at the start or end of each of the target's turns, or of the monster's. */
  turn_damage: z
    .strictObject({
      damage: z.array(MonsterDamageSchema).min(1),
      at: z.enum(["start", "end"]).default("start"),
      of: z.enum(["target", "monster"]).default("target"),
      /** Hit Points are lost: no damage, so nothing resists it (an infernal wound). */
      loses: z.boolean().optional(),
    })
    .optional(),
  /** An action that ends it: with a check or without, by the target, someone beside it, or both. */
  undo: z
    .strictObject({
      by: z.enum(["target", "others", "anyone"]),
      skill: z.enum(["athletics", "medicine"]).optional(),
      dc: z.int().optional(),
      /** It also gives itself the Prone condition (burning). */
      prone: z.boolean().optional(),
    })
    .optional(),
  /** What holds it can be attacked and destroyed (a web, a rope, a tentacle). */
  object: z
    .strictObject({
      ac: z.int(),
      hp: z.int(),
      immune: z.array(z.string()).default([]),
      vulnerable: z.array(z.string()).default([]),
      /** It's back at the start of the monster's next turn (the Roper's tentacles). */
      regrows: z.boolean().optional(),
    })
    .optional(),
  /**
   * Where the target is meanwhile. `inside`: in the monster's space, with Total Cover from outside,
   * carried along (Swallow); `engulfed`: the same, but others can reach it; `attached`: the monster
   * hangs on to the target and goes where it goes; `possessing`: the same, out of everyone's reach.
   */
  place: z.enum(["inside", "engulfed", "attached", "possessing"]).optional(),
  /** A swallowed creature is let out: damage it does in one turn, and the save to keep it in. */
  spits: z
    .strictObject({ damage: z.int(), dc: z.int(), within: z.int(), all: z.boolean().default(true) })
    .optional(),
  /** Once its `turn_damage` came, the target is let out (the frog's Swallow). */
  lets_out: z.boolean().optional(),
  /** It lasts while the monster concentrates on it (Luring Song). */
  concentrates: z.boolean().optional(),
  /** On its turns the target goes to the monster by the shortest way (Luring Song). */
  lures: z.boolean().optional(),
  /** It rolls for what it does this turn: nothing, or an attack on anyone near it (Gibbering). */
  babbles: z.boolean().optional(),
  /** Attached, the monster attacks only the target, with Advantage (Darkmantle). */
  clings: z.boolean().optional(),
  /** Half of the damage to the monster goes to the target instead (Cloaker, Rug of Smothering). */
  shares_damage: z.boolean().optional(),
  /** The grapple ends: it is thrown (Fling). */
  frees: z.boolean().optional(),
  /** The monster can make this attack at once (the allosaurus's Claws). */
  grants: z.string().optional(),
  /** The monster regains these Hit Points (Consume Life). */
  regains: Dice.optional(),
  /** Under it already, the target's Hit Point maximum drops by this instead (the death dog). */
  again_drains: Dice.optional(),
  /** Feet straight away from the monster, or toward it. */
  push: z.int().optional(),
  pull: z.int().optional(),
  /** Rolls and Speed that change for the target, or for the monster itself, until `until`. */
  modifiers: z.array(ModifierSchema).default([]),
  own: z.array(ModifierSchema).default([]),
  /** The next attack roll against the target has Advantage; it can't regain Hit Points. */
  marks: z.array(z.enum(["advantage_against", "no_healing"])).default([]),
  /** More damage, such as a charge's. */
  damage: z.array(MonsterDamageSchema).default([]),
  /** The target's Hit Point maximum drops by the damage taken: all of it, or of this type. */
  drains: z.union([z.literal("all"), z.enum(DAMAGE_TYPES)]).optional(),
  /** The monster regains as many Hit Points as were drained. */
  heals: z.boolean().optional(),
  /** An ability score goes down, and at 0 the target dies (Shadow). */
  weakens: z.strictObject({ ability: z.enum(ABILITIES), dice: Dice }).optional(),
  /** The target drops to 0 Hit Points, is dead, or is Stable at 0. */
  kills: z.enum(["zero", "dead", "stable"]).optional(),
  /** A cursed creature that drops to 0 Hit Points becomes this monster, with 10 Hit Points. */
  becomes: z.string().optional(),
  /** Its nonmagical armor takes a −1 penalty; `any`: armor, or else a weapon (Antennae). */
  corrodes: z.enum(["armor", "any"]).optional(),
  /** The target is on the monster's side while the first condition lasts (Dominate Mind). */
  controls: z.boolean().optional(),
});
export type MonsterEffect = z.infer<typeof MonsterEffectSchema>;

/** Who can be the target of a monster's saving throw effect (P31, our addition). */
export const MonsterTargetsSchema = z.strictObject({
  max_size: z.string().optional(),
  types: z.array(z.string()).optional(),
  not_types: z.array(z.string()).optional(),
  /** It has one of these conditions, from the monster itself with `mine`. */
  conditions: z.array(z.string()).optional(),
  mine: z.boolean().optional(),
  /** "each enemy": its own side is left out. */
  enemies: z.boolean().optional(),
  /** It can see the monster, or the monster can see it. */
  sees: z.boolean().optional(),
  seen: z.boolean().optional(),
  /** It has 0 Hit Points (Consume Life). */
  down: z.boolean().optional(),
  /** Creatures of these types succeed automatically (Stunning Screech). */
  safe: z.array(z.string()).optional(),
  /** Every creature that fits is a target, not one of them ("each creature Grappled by it"). */
  each: z.boolean().optional(),
  /** Not someone who is under this effect already (Weakening Breath). */
  unaffected: z.boolean().optional(),
});

export type MonsterTargets = z.infer<typeof MonsterTargetsSchema>;

/** Something a monster does without an attack roll or a saving throw (P31, our addition). */
const MonsterDeedSchema = z.discriminatedUnion("do", [
  /** To an unoccupied space it can see. */
  z.strictObject({
    do: z.literal("teleport"),
    feet: z.int(),
    /** It takes a willing creature of this type within 10 feet instead of itself. */
    or_ally: z.string().optional(),
  }),
  /** A move of part of its Speed. */
  z.strictObject({
    do: z.literal("move"),
    share: z.number().positive().optional(),
    feet: z.int().optional(),
    /** Movement it costs, for a leap. */
    costs: z.int().optional(),
    /** Straight toward an enemy it can see. */
    toward: z.boolean().optional(),
    /** It provokes no Opportunity Attacks. */
    safe: z.boolean().optional(),
    flies: z.boolean().optional(),
    /** Then it can Hide, or make this attack, or let go of whom it holds. */
    followed_by: z.string().optional(),
    /** Only right after it damaged someone who was Bloodied already (Rampage). */
    after_bloodied: z.boolean().optional(),
    /** Only while it has Grappled a creature, which it takes along (Swoop). */
    carrying: z.boolean().optional(),
  }),
  /** The plain actions it takes, all of them (Hasten). `dark`: only in Dim Light or Darkness. */
  z.strictObject({
    do: z.literal("actions"),
    actions: z.array(z.enum(["dash", "disengage", "hide"])).min(1),
    dark: z.boolean().optional(),
  }),
  /** It pulls whom it holds with this ability toward itself (Reel). */
  z.strictObject({
    do: z.literal("reel"),
    feet: z.int(),
    range: z.int().optional(),
    label: z.string(),
    all: z.boolean().optional(),
  }),
  /** It is Invisible while it concentrates, until it attacks or uses one of these (Vanish). */
  z.strictObject({ do: z.literal("vanish"), ends_with: z.array(z.string()).default([]) }),
  /** It goes to the Ethereal Plane, or comes back. */
  z.strictObject({ do: z.literal("ethereal") }),
  /** Temporary Hit Points and changed rolls for itself or a creature that sees or hears it. */
  z.strictObject({
    do: z.literal("bolster"),
    temp_hp: z.strictObject({ dice: Dice, bonus: z.int() }),
    modifiers: z.array(ModifierSchema),
  }),
  /** Magical Darkness around it while it concentrates (Darkness Aura). */
  z.strictObject({ do: z.literal("darkness"), size: z.int() }),
  /** It swallows a creature it has Grappled, without a save. */
  z.strictObject({
    do: z.literal("swallow"),
    max_size: z.string(),
    count: z.int().min(1).default(1),
    effect: MonsterEffectSchema,
  }),
]);
export type MonsterDeed = z.infer<typeof MonsterDeedSchema>;

/** What a monster's reaction does (P31, our addition). The rules of a fight say when. */
const MonsterReactionSchema = z.discriminatedUnion("to", [
  /** It splits in two when it's Bloodied, or damage of these types hurts it (Split). */
  z.strictObject({
    to: z.literal("split"),
    types: z.array(z.enum(DAMAGE_TYPES)),
    min_hp: z.int(),
    sizes: z.array(z.string()),
  }),
  /** More AC against any attack that hit it; `parry` is for melee attacks only. */
  z.strictObject({
    to: z.literal("hit"),
    ac: z.int(),
    melee: z.boolean().default(false),
    /** Then: it teleports this far and blinds those beside it; or, on a miss, it makes this attack. */
    teleports: z.int().optional(),
    blinds: z.int().optional(),
    strikes: z.string().optional(),
  }),
  /** The one it guards gets more AC until its next turn (Protection). */
  z.strictObject({ to: z.literal("ward_hit"), ac: z.int(), within: z.int() }),
  /** Less damage from a ranged attack, and at 0 its `save` hits someone else (Deflect Missile). */
  z.strictObject({
    to: z.literal("missile"),
    dice: Dice,
    bonus: z.int(),
    types: z.array(z.string()),
  }),
  /** It adds to an ability check or a saving throw near it (Burst of Ingenuity). */
  z.strictObject({ to: z.literal("roll"), bonus: z.int(), within: z.int() }),
  /** Its own `save` against someone who starts a turn near it (Unnerving Gaze). */
  z.strictObject({ to: z.literal("turn_start"), within: z.int() }),
  /** It uses its Teleport to get near someone who has moved (Pursuit). */
  z.strictObject({
    to: z.literal("moved"),
    within: z.int(),
    uses: z.string(),
    /** Its destination is no farther from that creature than this. */
    beside: z.int(),
  }),
  /** It uses another of its abilities on whoever hit it (Reflexive Antennae). */
  z.strictObject({ to: z.literal("struck"), uses: z.string() }),
]);
export type MonsterReaction = z.infer<typeof MonsterReactionSchema>;

/**
 * A trait or action of a stat block. `text` is always the SRD's; `attack` (an attack roll) or
 * `save` (a saving throw effect, like a breath weapon) hold what combat can resolve.
 */
export const MonsterActionSchema = z.strictObject({
  name: z.string(),
  text: z.string(),
  /** `5–6`: it recharges on those d6 rolls. */
  recharge: z.string().nullable().default(null),
  /** A legendary action it can't take again until the start of its next turn. */
  once_per_round: z.boolean().default(false),
  /** A legendary action's attacks, by the monster's action names (one of them). */
  attacks: z.array(z.string()).default([]),
  /** A legendary action that uses another of its actions ("uses Lightning Strike"). */
  uses: z.string().nullable().default(null),
  /** Uses per day from its name ("Divine Aid (2/Day)"), shared by everything it does. */
  per_day: z.int().min(1).nullable().default(null),
  /**
   * The spells it casts (SRD "Spellcasting"): the Spellcasting action's lists, an action that
   * casts one of a few spells, or a legendary action that uses Spellcasting.
   */
  casts: z
    .strictObject({
      ability: z.enum(ABILITIES),
      save_dc: z.int().nullable(),
      attack_bonus: z.int().nullable(),
      spells: z.array(
        z.strictObject({
          spell: z.string(),
          /** "(level 3 version)": always cast at that level; `null`: the spell's level. */
          level: z.int().min(1).max(9).nullable().default(null),
          /** "1/Day Each": uses per day of this spell; `null`: at will (or the action's `per_day`). */
          per_day: z.int().min(1).nullable().default(null),
          /** A restriction from the stat block ("self only", "Beast or Humanoid form only…"). */
          note: z.string().default(""),
        }),
      ),
    })
    .nullable()
    .default(null),
  attack: z
    .strictObject({
      kind: z.enum(["melee", "ranged", "melee_or_ranged"]),
      bonus: z.int(),
      reach: z.int().nullable().default(null),
      /** `80/320` feet. */
      range: z.string().nullable().default(null),
      /** On a hit; conditions and other riders stay in the text. */
      damage: z.array(MonsterDamageSchema).default([]),
      /**
       * Against a creature under a curse of its summoner it has Advantage, and the damage parts
       * with `when: cursed` count (Ill-Wishing; our addition).
       */
      hunts_cursed: z.boolean().optional(),
      // P31, our additions.
      /** Feet straight toward the target that make the damage with `when: charge` count. */
      charge: z.int().min(5).optional(),
      /** Advantage against a creature it has Grappled, or that is hurt, or in the first round. */
      advantage: z.enum(["grappled", "damaged", "first_round"]).optional(),
      /** Not against a creature it has Grappled itself (the Tail of whoever bites). */
      spares_held: z.boolean().optional(),
      /** Not while its ability of this name holds someone: not at all, or not against others. */
      busy: z.strictObject({ label: z.string(), others: z.boolean().default(false) }).optional(),
      on_hit: z.array(MonsterEffectSchema).min(1).optional(),
    })
    .nullable()
    .default(null),
  save: z
    .strictObject({
      ability: z.enum(ABILITIES),
      dc: z.int(),
      /** On a failed save. */
      damage: z.array(MonsterDamageSchema).default([]),
      on_success: z.enum(["half", "none"]).default("none"),
      /** Conditions on a failed save. */
      conditions: z.array(z.string()).default([]),
      /** The area it fills ("60-foot Cone"); `null`: the creatures it names. */
      area: SpellAreaSchema.nullable().default(null),
      /** "within 90 feet": how far its target, or its area's point, can be. */
      range: z.int().nullable().default(null),
      // P31, our additions.
      targets: MonsterTargetsSchema.optional(),
      /** On a failure. When there are any, they take the place of `conditions`. */
      effects: z.array(MonsterEffectSchema).min(1).optional(),
      /** On a failure or a success. */
      always: z.array(MonsterEffectSchema).min(1).optional(),
      /** On a success it is put in a free space beside the monster, or fails for want of one (Engulf). */
      aside: z.boolean().optional(),
      /** On a success it is pushed this many feet (Deadly Leap). */
      pushes: z.int().optional(),
      /**
       * The monster moves first, provoking nothing, and the save is for each creature of at most
       * `max_size` whose space it enters: its Speed (Engulf, Trampling Charge), or a jump of `leap`
       * feet that costs `costs` feet of movement (Deadly Leap). `stops`: only in a free space.
       */
      sweeps: z
        .strictObject({
          max_size: z.string(),
          leap: z.int().optional(),
          costs: z.int().optional(),
          stops: z.boolean().optional(),
        })
        .optional(),
    })
    .nullable()
    .default(null),
  /**
   * A reaction (our addition) that adds this much to its AC against a melee attack that hit it
   * (Parry). What it holds isn't followed, so it's taken to be holding its weapon.
   */
  parry: z.int().min(1).optional(),
  /**
   * A reaction (our addition) to an attack roll against it by a creature it can see: it swaps
   * places with an ally of these sizes within `within` feet, who becomes the target (Redirect
   * Attack).
   */
  redirect: z
    .strictObject({ within: z.int().min(5), sizes: z.array(z.string()).min(1) })
    .optional(),
  /**
   * A trait's `save` happens when the monster dies (Death Burst), in its area; or when a creature
   * starts its turn in its area, unless the monster is Incapacitated (Stench; P31, our addition).
   */
  trigger: z.enum(["death", "turn_start"]).nullable().default(null),
  /** One of several that take turns: the `n`th use of the ability `of` (the Sphinx's Roar). */
  sequence: z.strictObject({ of: z.string(), n: z.int().min(1) }).optional(),
  /** What it does without a roll (P31, our addition). */
  deed: MonsterDeedSchema.optional(),
  /** What a reaction does (P31, our addition), when the rules above don't say it. */
  reacts: MonsterReactionSchema.optional(),
  /** Its heads (Hydra): one dies for so much damage in a turn, and two grow for each that did. */
  heads: z
    .strictObject({
      count: z.int(),
      damage: z.int(),
      grows: z.int(),
      heals: z.int(),
      stopped_by: z.array(z.enum(DAMAGE_TYPES)),
    })
    .optional(),
  /** An extra Reaction for each head after the first, for Opportunity Attacks only. */
  head_reactions: z.boolean().optional(),
  /** Its limbs (Troll): one comes off when it ends a turn Bloodied and this much was cut. */
  limbs: z
    .strictObject({
      count: z.int(),
      damage: z.int(),
      type: z.enum(DAMAGE_TYPES),
      monster: z.string(),
    })
    .optional(),
  /** A spell that needs a ranged attack roll, or Magic Missile, never affects it: on a 6 it turns. */
  reflects_spells: z.boolean().optional(),
  /**
   * Damage at the end of each of its turns to each creature in an Emanation of `size` feet (Fire
   * Aura); `choice`: the creatures of its choice (its enemies, by default); `not_incapacitated`:
   * not while it's Incapacitated.
   */
  aura: z
    .strictObject({
      size: z.int().min(5),
      damage: z.array(MonsterDamageSchema).min(1),
      /** What it leaves on them besides (the Fire Elemental's burning; P31). */
      effects: z.array(MonsterEffectSchema).min(1).optional(),
      choice: z.boolean().default(false),
      not_incapacitated: z.boolean().default(false),
    })
    .nullable()
    .default(null),
  /**
   * Advantage on saving throws against spells ("and other magical effects": Magic Resistance), or
   * on all of them while it's Bloodied (Bloodied Frenzy).
   */
  save_advantage: z.enum(["magic", "bloodied"]).nullable().default(null),
  /**
   * Damage that would reduce it to 0 Hit Points allows a Constitution save, DC `dc` plus the
   * damage taken, to drop to 1 instead, unless any of the damage is of a `stopped_by` type or
   * it's from a Critical Hit (Undead Fortitude).
   */
  fortitude: z.strictObject({ dc: z.int(), stopped_by: z.array(z.enum(DAMAGE_TYPES)) }).optional(),
  /**
   * Advantage on an attack roll against a creature when one of its allies, not Incapacitated, is
   * within 5 feet of that creature (Pack Tactics).
   */
  pack_tactics: z.boolean().default(false),
  /**
   * Advantage on its attack rolls while it's Bloodied (Bloodied Fury; `bloodied_melee`: melee
   * ones), or against a creature that doesn't have all its Hit Points (Blood Frenzy).
   */
  attack_advantage: z
    .enum(["bloodied", "bloodied_melee", "target_damaged"])
    .nullable()
    .default(null),
  /** It doesn't provoke Opportunity Attacks when it moves (Agile) or flies (Flyby) out of reach. */
  no_opportunity_attacks: z.enum(["always", "flying"]).nullable().default(null),
  /** Damage of this type heals it instead (Lightning Absorption, Acid Absorption). */
  absorbs: z.enum(DAMAGE_TYPES).nullable().default(null),
  /** It can't regain Hit Points or gain Temporary Hit Points (Swarm). */
  no_healing: z.boolean().default(false),
  /** Advantage on attack rolls and saves for it and its allies within `size` feet (Aura of Authority). */
  advantage_aura: z
    .strictObject({ size: z.int().min(5) })
    .nullable()
    .default(null),
  /**
   * It regains `amount` Hit Points at the start of each of its turns unless it took damage of a
   * `stopped_by` type since its last turn, and dies only if it starts its turn at 0 Hit Points
   * and doesn't regenerate (Troll).
   */
  regeneration: z
    .strictObject({ amount: z.int().min(1), stopped_by: z.array(z.enum(DAMAGE_TYPES)) })
    .nullable()
    .default(null),
});
export type MonsterAction = z.infer<typeof MonsterActionSchema>;

const abilityRecord = z.strictObject({
  str: z.int(),
  dex: z.int(),
  con: z.int(),
  int: z.int(),
  wis: z.int(),
  cha: z.int(),
});

/** A monster or animal stat block (SRD "Monsters A–Z", "Animals"). */
export const MonsterSchema = z.strictObject({
  ...entity,
  /** The SRD heading it's listed under, when several stat blocks share one (Animated Objects). */
  group: z.string().nullable().default(null),
  /** `Large`, or `Medium or Small`. */
  size: z.string(),
  /** `Dragon (Chromatic)`. */
  creature_type: z.string(),
  alignment: z.string(),
  armor_class: z.int(),
  initiative: z.int(),
  hit_points: z.int(),
  /** `19d12+133`; `null` when the stat block gives only a number. */
  hit_dice: z.string().nullable().default(null),
  /** Feet by mode: `{ walk: 40, fly: 80 }`. */
  speed: z.record(z.string(), z.int()),
  hover: z.boolean().default(false),
  /** Speeds with a qualifier: "Climb 30 ft. (bear form only)". */
  speed_note: z.string().default(""),
  /** Ability scores. */
  abilities: abilityRecord,
  /** Saving throw bonuses (the stat block's SAVE column). */
  saving_throws: abilityRecord,
  skills: z.record(z.string(), z.int()).default({}),
  resistances: z.array(z.enum(DAMAGE_TYPES)).default([]),
  vulnerabilities: z.array(z.enum(DAMAGE_TYPES)).default([]),
  immunities: z.array(z.enum(DAMAGE_TYPES)).default([]),
  condition_immunities: z.array(z.string()).default([]),
  /** Defense entries that aren't plain damage types ("…from weapons wielded by…"). */
  defenses_note: z.string().default(""),
  gear: z.string().default(""),
  senses: z.string().default(""),
  passive_perception: z.int(),
  languages: z.string().default(""),
  /** Challenge Rating: `17`, `1/4`. */
  cr: z.string(),
  xp: z.int(),
  proficiency_bonus: z.int(),
  /** Attacks its Multiattack makes (`null`: no Multiattack, or not a plain count). */
  multiattack: z.int().min(1).nullable().default(null),
  traits: z.array(MonsterActionSchema).default([]),
  actions: z.array(MonsterActionSchema).default([]),
  bonus_actions: z.array(MonsterActionSchema).default([]),
  reactions: z.array(MonsterActionSchema).default([]),
  /** The paragraph before the Legendary Actions (uses per round). */
  legendary_text: z.string().default(""),
  /** Legendary action uses per round, and in its lair. */
  legendary_uses: z
    .strictObject({ uses: z.int().min(1), in_lair: z.int().min(1).nullable().default(null) })
    .nullable()
    .default(null),
  /** Legendary Resistance uses per day, and in its lair: a failed save can succeed instead. */
  legendary_resistance: z
    .strictObject({ uses: z.int().min(1), in_lair: z.int().min(1).nullable().default(null) })
    .nullable()
    .default(null),
  legendary_actions: z.array(MonsterActionSchema).default([]),
});
export type MonsterDef = z.infer<typeof MonsterSchema>;

/**
 * A summoned creature's stat block, which scales with the spell or the summoner (`rules/
 * templates.ts`): a monster's stat block (`MonsterSchema` without `id`, `name`, `source`) whose
 * values can be expressions over `spell_level`, `pb`, `spell_attack`, `spell_dc`, `ability_mod`
 * and the `choices` made when summoning. Checked when the catalog loads, for every choice and
 * spell level.
 */
export const SummonSchema = z.strictObject({
  ...entity,
  /** Choices made when summoning, with their values (`form: [centipede, spider, wasp]`). */
  choices: z.record(z.string(), z.array(z.string()).min(1)).default({}),
  stat_block: z.record(z.string(), z.unknown()),
});
export type SummonDef = z.infer<typeof SummonSchema>;

export const PointBuySchema = z.strictObject({
  budget: z.int(),
  min_score: z.int(),
  max_score: z.int(),
  /** Score → cost. Keys are strings once parsed from JSON/YAML. */
  costs: z.record(z.string().regex(/^\d+$/), z.int()),
});
export type PointBuyRules = z.infer<typeof PointBuySchema>;

export const CreationSchema = z.strictObject({
  source: z.string().default(DEFAULT_SOURCE),
  standard_array: z.array(z.int()),
  point_buy: PointBuySchema,
  max_score_at_creation: z.int(),
  base_grants: GrantsSchema,
  /** Fixed Hit Points per level after 1 are hit die / 2 + 1 (SRD "Gaining a Level"). */
  max_level: z.int().default(20),
  /** Minimum score in the primary abilities to multiclass (into and out of a class). */
  multiclass_min_score: z.int().default(13),
  /**
   * Multiclass Spellcaster table: spell slots per spell level for each caster level (1–20).
   * Single-class full and half casters use it too (their tables match it).
   */
  spell_slots: z.array(z.array(z.int())).length(20),
});
export type CreationRules = z.infer<typeof CreationSchema>;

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
  /** Only against ranged attack rolls (Arrow-Catching Shield; our addition). */
  "ac.ranged",
  "attack.critical",
  "attack.ranged",
  "attacks",
  "checks",
  "darkvision",
  /** Our addition (Boon of Truesight). */
  "truesight",
  /** Our addition (Feral Senses). */
  "blindsight",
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
  /** Checks with one ability, skills or not (Otherworldly Glamour; our addition). */
  | `checks.${Ability}`
  | `score.${Ability}`;
/** Every effect target the sheet understands; content using any other target is rejected. */
export const EFFECT_TARGETS: readonly EffectTarget[] = [
  ...EFFECT_TARGET_NAMES,
  ...SKILLS.map((s) => `skill.${s}` as const),
  ...ABILITIES.map((a) => `save.${a}` as const),
  ...ABILITIES.map((a) => `checks.${a}` as const),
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
  /** `add` to an ability score, no higher than this (Belt of Dwarvenkind: 20; our addition). */
  cap: z.int().optional(),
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
 * `check.athletics` (Remarkable Athlete), `check.acrobatics` (Peerless Athlete), `check.stealth` (Cloak of Elvenkind),
 * `check.perception` (Rod of Alertness),
 * `save_against.poisoned` (Periapt of Health) and `save_against.charmed` (Fey Ancestry: saves to avoid
 * or end the Charmed condition), both our additions,
 * `attack.str` (attack rolls using Strength), or `attacked` (attack rolls against you: Reckless
 * Attack's price).
 */
export type AdvantageTarget =
  | `save.${Ability}`
  | `check.${Ability}`
  | "check.acrobatics"
  | "check.athletics"
  | "check.stealth"
  | "check.perception"
  | "save_against.charmed"
  | "save_against.frightened"
  | "save_against.poisoned"
  | "initiative"
  | "attack.str"
  | "attack.spell"
  | "attacked";
export const ADVANTAGE_TARGETS: readonly AdvantageTarget[] = [
  "initiative",
  "attack.str",
  "attack.spell",
  "attacked",
  "check.acrobatics",
  "check.athletics",
  "check.stealth",
  "check.perception",
  "save_against.charmed",
  "save_against.frightened",
  "save_against.poisoned",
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
  /** Half the source class's level on top, rounded down (Divine Fury; our addition). */
  half_level: z.boolean().optional(),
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
      /** Only these weapons (Bracers of Archery; our addition). */
      weapons: z.array(z.string()).optional(),
      /** The attacks of a Wild Shape form too, whatever the others say (Primal Strike). */
      beast_form: z.boolean().optional(),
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
  // Our additions, for the Sorcerer and the Evoker (P24): two Metamagic options on a spell and one
  // free option a turn while Innate Sorcery is active, and Overchannel.
  "sorcery_incarnate",
  "arcane_apotheosis",
  "overchannel",
  // Summon Dragon needs no Material component, and Concentration only if its caster wants (P24).
  "dragon_companion",
  // Its jumps go by Dexterity (Second-Story Work).
  "dexterity_jump",
  // The Paladin's aura and what grows in it, and Radiant Strikes (P22).
  "aura_of_protection",
  "aura_of_courage",
  "aura_of_devotion",
  "aura_expansion",
  "smite_of_protection",
  "radiant_strikes",
  // Sear Undead, and the Temporary Hit Points of Improved Blessed Strikes (Cleric, P22).
  "sear_undead",
  "sustaining_cantrips",
  // Lay On Hands ends more conditions (P22).
  "restoring_touch",
  // Our additions, for magic items (P45). Critical Hits against it are normal hits (Adamantine
  // Armor). Advantage on saves against spells (Mantle of Spell Resistance), and Disadvantage on
  // spell attacks against it (Spellguard Shield).
  "no_criticals",
  "spell_resistance",
  // The same against every magical effect (Spellguard Shield, Robe of the Archmagi; P46).
  "magic_resistance",
  "spell_guard",
  // Attacks against it have Disadvantage until it takes damage (Cloak of Displacement).
  "displaced",
  // Difficult Terrain costs it nothing more (Ring of Free Action).
  "sure_footed",
  // Magic can't slow it, or make it Paralyzed or Restrained (the same ring).
  "free_action",
  // Magic Missile does nothing to it (Brooch of Shielding).
  "missile_proof",
  // A failed Dexterity save can be a success, for a charge and its Reaction (Ring of Evasion).
  "evasion_charges",
  // Half Cover doesn't help against its spell attacks (Wand of the War Mage; P46).
  "spells_past_half_cover",
  // A failed save can be a success; given by the engine while a Staff of Charming can do it (P46).
  "resist_enchantment",
  // A 6 on a d6 saves the charges it uses, and it can read any Spell Scroll (Use Magic Device; P46).
  "use_magic_device",
  // Its Speed is doubled, and Opportunity Attacks against it have Disadvantage (Boots of Speed).
  "quick_heels",
  // Cold damage it takes is 2d8 less (Ring of Warmth).
  "warmth",
  // A spell of level 7 or lower that it saves against does nothing (Ring of Spell Turning).
  "spell_turning",
  // Its Death Saving Throws are at least 10, and its Hit Dice heal twice as much (Periapt of Wound
  // Closure).
  "wound_closure",
  // Falling does it no harm (Ring of Feather Falling), and it has Resistance to the damage of
  // attacks made with Ranged weapons (Shield of Missile Attraction).
  "feather_fall",
  "missile_resistance",
  // It can cast most of its spells in a Wild Shape form (Beast Spells).
  "beast_spells",
  // Our additions, for the Druid and the Ranger (P25).
  "far_cantrips",
  "tireless",
  "relentless_hunter",
  "precise_hunter",
  "foe_slayer",
  "hunters_lore",
  "horde_breaker",
  "escape_the_horde",
  "multiattack_defense",
  "superior_hunters_defense",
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
  // Our additions, for the Assassin (P51): the first round, Steady Aim on the move, poison that hurts,
  // and an ambush that deals double damage.
  "surprising_strikes",
  "roving_aim",
  "envenom_weapons",
  "death_strike",
  // Fighting Style feats and Epic Boons.
  "great_weapon_fighting",
  "peerless_aim",
  "blink_steps",
  "improve_fate",
  // P37: two foretelling rolls each Long Rest, and the Proficiency Bonus on Passive Perception.
  "prescience",
  "uncanny_observation",
  // P35: the Seer's two or three omens, One Shadow, and The Old Magic Remembers.
  "omens",
  "threads_in_hand",
  "one_shadow",
  // P36: what the Malefic Witch does with her curses, and the Cauldron Witch's Potent Brewing.
  "layered_hex",
  "malign_bite",
  "harsher_curses",
  "baleful",
  "ripening",
  "curse_burst",
  "passed_down",
  "potent_brewing",
  // Witch 2.0 (Allen's draft of 31 December 2026): everything that differs for the whole class, and
  // what the Cauldron Witch adds to her support brews.
  "witch_2",
  "good_measure",
  // For tests only, no class has it: ongoing curses need Concentration (Allen, 1 January 2027).
  "curses_concentrate",
  /** Finger of Death doesn't raise whom its caster kills with it. */
  "leaves_the_dead",
  "old_magic_remembers",
  "overcome_defenses",
  "overwhelming_strike",
  "merge_with_shadows",
  "free_casting",
  // Our additions, for the Bard and the Warlock (P26; SRD pp. 33-35 and 72-76).
  "words_of_creation",
  "peerless_skill",
  "eldritch_master",
  "dark_ones_own_luck",
  "hurl_through_hell",
  "devils_sight",
  "eldritch_mind",
  "pact_of_the_blade",
  "thirsting_blade",
  "devouring_blade",
  "eldritch_smite",
  "lifedrinker",
  "pact_of_the_chain",
  "chain_master",
  "gift_of_the_protectors",
  // P50, P51 and P53, the first group: Battle Master (and its maneuvers), Gloom Stalker, Oath of
  // Vengeance, Path of the Zealot, College of Valor.
  "maneuver_ambush",
  "maneuver_bait_and_switch",
  "maneuver_commanders_strike",
  "maneuver_commanding_presence",
  "maneuver_disarming_attack",
  "maneuver_distracting_strike",
  "maneuver_evasive_footwork",
  "maneuver_feinting_attack",
  "maneuver_goading_attack",
  "maneuver_lunging_attack",
  "maneuver_maneuvering_attack",
  "maneuver_menacing_attack",
  "maneuver_parry",
  "maneuver_precision_attack",
  "maneuver_pushing_attack",
  "maneuver_rally",
  "maneuver_riposte",
  "maneuver_sweeping_attack",
  "maneuver_tactical_assessment",
  "maneuver_trip_attack",
  "relentless_maneuvers",
  "dread_ambusher",
  "dreadful_strike",
  "stalkers_flurry",
  "umbral_sight",
  "shadowy_dodge",
  "relentless_avenger",
  "soul_of_vengeance",
  "fanatical_focus",
  "rage_of_the_gods",
  "combat_inspiration",
  "cantrip_attack",
  "war_magic",
  "rage_of_the_wilds",
  "power_of_the_wilds",
  "vitality_of_the_tree",
  "branches_of_the_tree",
  "battering_roots",
  "dazzling_footwork",
  "inspiring_movement",
  "tandem_footwork",
  "leading_evasion",
  "elemental_attunement",
  "elemental_epitome",
  "hand_of_harm",
  "physicians_touch",
  "shadow_arts",
  "improved_shadow_step",
  "cloaked",
  "aura_of_alacrity",
  "glorious_defense",
  "living_legend",
  "aura_of_warding",
  "undying_sentinel",
  "swift_spells",
  "spell_in_attacks",
  "eldritch_strike",
  "magical_ambush",
  "versatile_trickster",
  "spell_thief",
  "improved_warding_flare",
  "circle_forms",
  "improved_circle_forms",
  "lunar_form",
  "archer_constellation",
  "dragon_constellation",
  "chalice_constellation",
  "twinkling_constellations",
  "cosmic_omen",
  "beguiling_magic",
  // P53, group 4.
  "celestial_resilience",
  "radiant_soul",
  "searing_vengeance",
  "portent",
  "greater_portent",
  "expert_divination",
  "steps_of_the_fey",
  "misty_escape",
  "beguiling_defenses",
  "bewitching_magic",
  "trance_of_order",
  "arcane_ward",
  "projected_ward",
  "spell_breaker",
  "spell_shell",
  "wild_magic_surge",
  "controlled_chaos",
  // P53, group 5.
  "psychic_spells",
  "truth_sense",
  "eldritch_hex",
  "thought_shield",
  "create_thrall",
  "improved_illusions",
  "phantasmal_creatures",
  "illusory_self",
  "dreadful_strikes",
  "beguiling_twist",
  "fey_reinforcements",
  "misty_wanderer",
  "invoke_duplicity",
  "tricksters_transposition",
  "improved_duplicity",
  "bestial_fury",
  "share_spells",
  // The Spellwise, Allen's own Fighter subclass.
  "arcane_education",
  "spellwise_techniques",
  "forewarning",
  "interrupting_strike",
  "unraveling_technique",
  "complete_mastery",
  // The Wyrmguard, Allen's own Fighter subclass.
  "find_the_gap",
  "ground_it",
  "hold_the_line",
  "eyes_on_me",
  "everyone_kills_it",
  // The Inquisitor, Allen's own Wizard subclass.
  "containment_specialist",
  "investigative_counterspell",
  "arcane_interference",
  "inescapable_binding",
  // The Warrior of the Blood Hawk, Allen's own Monk subclass.
  "hold_the_nest",
  "into_the_wind",
  "answer_in_kind",
  "stoop",
  "talon_strike",
  "advanced_into_the_wind",
  "master_of_the_nest",
  // The Path of the Inked Debt, Allen's own Barbarian subclass.
  "inked_debts",
  "name_the_price",
  "no_debt_outrun",
  "goats_iron_service",
  "unpaid_debts",
  // The Wild Night Domain, Allen's own Cleric subclass.
  "foxs_mask",
  "nearly_had_me",
  "first_snow",
  // The College of the Cant, Allen's own Bard subclass.
  "planted_verse",
  "lifted_lines",
  "earworm",
  // The Oath of the Fallen Spire, Allen's own Paladin subclass.
  "guards_blow",
  "stand_between",
  "last_of_the_guard",
  // The Circle of the First Song, Allen's own Druid subclass.
  "first_song",
  "voices_join_in",
  "thicket_closes",
  "land_sings_back",
  // The Stillhand, Allen's own Rogue subclass.
  "quiet_file",
  "hand_signal",
  "read_the_ground",
  "silent_strikes",
  "first_sign",
  "felt_through_the_floor",
  "the_closed_hand",
  // The Lampbearer, Allen's own Ranger subclass.
  "kept_lamp",
  "come_to_the_light",
  "light_one_from_another",
  "lamp_goes_dark",
  // The Ledger-Keeper Patron, Allen's own Warlock subclass.
  "on_credit",
  "stand_surety",
  // The Mirage Walker, Allen's own Ranger subclass.
  "afterimage",
  "nobody_there",
  "two_places_at_once",
  "never_there",
  // The half-lamp's Bite, a way to make an Unarmed Strike, and what it can draw from the bitten.
  "half_lamp_bite",
  "borrowed_life",
  // Its Half-Dead ("you can't suffocate or drown") and its Tracker of the Dead.
  "never_suffocates",
  "tracker_of_the_dead",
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
  ends: z
    .array(z.enum(["zero_hp", "spell", "caster_dies", "damaged"]))
    .default(["zero_hp", "spell"]),
  /** Its caster rides it from the start (Phantom Steed), and its Speed is this (P24). */
  mounts: z.boolean().optional(),
  speed: z.int().min(5).optional(),
  /** Its caster has Resistance to the damage type picked for it, as long as the spell lasts (P24). */
  shares: z.string().optional(),
  /** One at a time per caster: a new cast replaces the one there (a familiar, a steed). */
  unique: z.boolean().default(false),
  /** Creature types the caster picks from instead of the stat block's (a familiar's). */
  creature_types: z.array(z.string()).default([]),
  /** Which form comes is rolled (Bag of Tricks), or every one of `count` comes (our additions). */
  random: z.boolean().optional(),
  all: z.boolean().optional(),
  /** It can't attack ("A familiar can't attack"). */
  cannot_attack: z.boolean().default(false),
  /** Its summoner's spells with a range of touch can come from it, this many feet away (ours). */
  delivers: z.int().min(5).optional(),
  /** With a feature: at most this many at a time, a new one replacing the oldest, and for this many rounds (P36). */
  at_most: z.int().min(1).optional(),
  rounds: z.int().min(1).optional(),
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

/** The witch's charms that `modifies_roll` and `save` can't say (P35, our addition). */
export const CHARMS = [
  "blackthorn",
  "evil_eye_bead",
  "witch_bottle",
  "iron_nail",
  "corn_dolly",
  "poppet",
  "hand_of_glory",
  "witchs_ladder",
  "puppet_thread",
  "rekindling",
  "wishbone",
  "broken_mirror",
  "coffin_nail",
  "straw_double",
] as const;
export type Charm = (typeof CHARMS)[number];

/** Features of subclasses outside the SRD that you use in a turn (`services/subclasses.ts`). */
export const SUBCLASS_FEATURES = [
  "know_your_enemy",
  "study_opponent",
  "throw_hook",
  "haul",
  "haul_down",
  "let_go",
  "ear_in_every_room",
  "read_the_ground",
  "evasive_footwork",
  "feinting_attack",
  "lunging_attack",
  "rally",
  "bait_and_switch",
  "commanders_strike",
  "vow_of_enmity",
  "warrior_of_the_gods",
  "zealous_presence",
  "rage_of_the_gods",
  "battle_magic",
  "travel_along_the_tree",
  "elemental_attunement",
  "hand_of_healing",
  "hand_of_healing_in_flurry",
  "shadow_step",
  "move_darkness",
  "cloak_of_shadows",
  "inspiring_smite",
  "arcane_charge",
  "mage_hand_legerdemain",
  "radiance_of_the_dawn",
  "mantle_of_inspiration",
  "moonlight_step",
  "wrath_of_the_sea",
  "crashing_waves",
  "oceanic_gift",
  "oceanic_gift_for_both",
  "starry_form",
  "healing_light",
  "revelation_in_flesh",
  "warping_implosion",
  "bastion_of_law",
  "clockwork_cavalcade",
  "arcane_ward",
  "surge_teleport",
  "clairvoyant_combatant",
  "blessing_of_the_trickster",
  "invoke_duplicity",
  "move_duplicity",
  "end_duplicity",
  "command_beast",
  "beast_strikes",
  "the_reckoning",
  "hold_the_threshold",
  "move_the_line",
  "close_the_ring",
  "last_of_the_guard",
  "every_door_is_yours",
  "kindle_lamp",
  "settle_up",
  "settle_up_with_slot",
  "sell_the_debt",
  "open_account",
  "close_account",
  "the_foxs_mask",
  "first_song",
  "sing_on",
  "leave_image",
  "image_step",
] as const;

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
  /** Only below this level of its class (a witch's Command the Familiar; our addition). */
  below_level: z.int().min(2).optional(),
  // Our additions, for the martial classes (P21).
  /** What it does is in `services/subclasses.ts` (P50 to P53). */
  subclass: z.enum(SUBCLASS_FEATURES).optional(),
  /** It switches on this toggle of the same source, which spends the toggle's own use (Rage). */
  activates: z.string().optional(),
  /** Only while this toggle of the same source is active (extending a Rage). */
  while_active: z.string().optional(),
  /** Only at the first attack roll of the turn, before it is made (Reckless Attack). */
  first_attack: z.boolean().optional(),
  /** Only at the start of the turn, before anything else is done on it (Superior Defense). */
  turn_start: z.boolean().optional(),
  /** All expended uses of this resource of the same source come back, or up to `up_to` of them. */
  restores: z
    .strictObject({
      resource: z.string(),
      up_to: z.int().optional(),
      /** Regain this many expended uses regardless of how many remain (Font of Inspiration, SRD p. 33; P26). */
      amount: z.int().min(1).optional(),
      /** For a spell slot, whose level its user gives (Wild Resurgence, Font of Inspiration). */
      for_slot: z.boolean().optional(),
      /** The lowest level that this slot can have (Drawn from the Day, Witch 2.0). */
      slot_from: z.int().min(1).max(9).optional(),
      /** For a Pact Magic spell slot (Hurl Through Hell, SRD p. 76; P26). */
      for_pact_slot: z.boolean().optional(),
    })
    .optional(),
  // Our additions, for the Bard and the Warlock (P26).
  /** Conjures or bonds a melee pact weapon (Pact of the Blade, SRD p. 74). */
  binds_blade: z.boolean().optional(),
  /** Expends a Pact Magic slot for (1 + level)d8 Force damage and optional Prone (Eldritch Smite, SRD p. 72). */
  eldritch_smite: z.boolean().optional(),
  /** Deals 1d6 Necrotic/Psychic/Radiant and optionally spends a Hit Point Die to heal (Lifedrinker, SRD p. 73). */
  lifedrinker: z.boolean().optional(),
  /** Target saves vs CHA or vanishes until end of next turn, Incapacitated, 8d10 Psychic if non-Fiend (Hurl Through Hell, SRD p. 76). */
  hurls_through_hell: z.boolean().optional(),
  /** 1-minute rite regains up to half (or all with Eldritch Master) of Pact Magic slots (Magical Cunning, SRD p. 72). */
  magical_cunning: z.boolean().optional(),
  /** Names up to CHA mod (min 1) creatures in Book of Shadows to ward against 0 HP (Gift of the Protectors, SRD p. 73). */
  protects: z.boolean().optional(),
  /** Commands familiar to attack: `attack` forgoes one attack (familiar uses Reaction), `bonus` uses Bonus Action (Pact of the Chain / Chain Master, SRD pp. 73-74). */
  commands_familiar: z.enum(["attack", "bonus"]).optional(),
  /** Temporary Hit Points for its user (Patient Defense). */
  temp_hp: z
    .strictObject({
      dice: Dice,
      scaling: z.array(z.strictObject({ level: z.int(), dice: Dice })).default([]),
      /** An ability modifier added to the dice, and the least it gives (Tireless). */
      bonus: z.enum(ABILITIES).optional(),
      min: z.int().optional(),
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
  /** The hit it follows was with an Unarmed Strike, Monk weapon, or Pact weapon (`after_hit`). */
  after_hit_with: z.enum(["unarmed", "monk", "pact"]).optional(),
  /** It teleports its user up to this far, to a space they can see, right after an Attack or Magic action. */
  teleports: z.int().optional(),
  /** Invisible until just after its user's next action, Bonus Action or Reaction, from Dim Light or Darkness. */
  vanishes: z.boolean().optional(),
  // Our additions, for the Druid and the Ranger (P25).
  /** Another resource of the same source, of which it spends one use as well (Nature Magician). */
  limited_by: z.string().optional(),
  /** Invisible until the end of its user's next turn (Nature's Veil). */
  veils: z.boolean().optional(),
  /** The damage of Hunter's Mark for a creature within 30 feet of the one just hurt by it. */
  spreads_mark: z.boolean().optional(),
  /**
   * A Cube of this `size` on the ground within `range`: Half Cover for its user's side, and for its
   * allies the Resistance of its user's Nature's Ward. A Bonus Action moves it this many feet.
   */
  shelters: z.strictObject({ size: z.int(), moves: z.int() }).optional(),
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
          bonus: z.union([z.int(), z.enum(ABILITIES), z.literal("class_level")]).default(0),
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
      /** While it lasts, only one of moving, an action or a Bonus Action a turn (Abjure Foes; P22). */
      dazes: z.boolean().optional(),
      /** The conditions last until the start of the target's next turn (Knotted Cord; our addition). */
      until_its_turn: z.boolean().optional(),
      /** The conditions last until the end of the target's next turn (Ill Omen; P35). */
      until_its_turn_ends: z.boolean().optional(),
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
  /** How often it can be used in one turn, each time on another enemy (Twice-Marked Fate; P35). */
  per_turn: z.int().min(2).optional(),
  /** A witch's charm that answers something other than a roll's outcome (`witchcraft.ts`; P35). */
  charm: z.enum(CHARMS).optional(),
  /** It calls its user's familiar back beside them with all its Hit Points (One Shadow; P35). */
  recalls: z.boolean().optional(),
  /**
   * What a Cauldron Witch does with a finished brew of her inventory, the action's `item` (P36):
   * `boil_over` uses it up for the creature of `summon`, `transmute` makes the brew `becomes` of it,
   * and `share` gives what it does to her and to each of the `targets`.
   */
  cauldron: z.enum(["boil_over", "transmute", "share"]).optional(),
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
  /** Those creatures are the ones in an Emanation of `range` feet, so not behind Total Cover (ours). */
  emanates: z.boolean().optional(),
  /** With `many`: at most this ability's modifier of them, and at least one (Abjure Foes; P22). */
  most: z.enum(ABILITIES).optional(),
  /** With `many`: its user must see them (Abjure Foes; P22). */
  sees: z.boolean().optional(),
  /** It goes on one held Melee weapon as the Attack action begins (Sacred Weapon; P22). */
  hallows: z.boolean().optional(),
  /** Its user presents or points something it holds, such as its Holy Symbol (P24). */
  presents: z.boolean().optional(),
  /** A spell slot of this level brings back the use it spends (Holy Nimbus; P22). */
  slot_restores: z.int().min(1).max(9).optional(),
  /** A slot of a higher level does too: the lowest one left is spent (Moonlight Step). */
  slot_or_higher: z.boolean().optional(),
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
   * above, `advantage` or `disadvantage`, `normal` (neither counts; P53), or `replace`, where the d20 is `bonus` instead of being
   * rolled. `against` limits attack rolls to those aimed at you, or at you or an ally. The reactor
   * must see the creature the range is measured to, unless `sees` is false.
   */
  modifies_roll: z
    .strictObject({
      rolls: z.array(z.enum(["attack", "save", "check", "damage"])).min(1),
      when: z.enum(["before", "success", "failure"]),
      sign: z.enum([
        "add",
        "subtract",
        "reroll",
        "reroll_advantage",
        "advantage",
        "disadvantage",
        "normal",
        "replace",
      ]),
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
      /** Only saves against an effect applying one of these conditions (Countercharm, SRD p. 33; P26). */
      conditions: z.array(z.string()).optional(),
      /** The reactor can also react to its own roll (Countercharm, SRD p. 33; P26). */
      self_ok: z.boolean().optional(),
      /** Only for another creature's roll (Bend Luck; our addition, P53). */
      others_only: z.boolean().optional(),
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
    /** This many more than the rest says (a Malefic Witch's Curse Points; P36). */
    plus: z.int().optional(),
  }),
  /** `short`: all uses back on a Short or Long Rest; `long`: on a Long Rest. */
  recharge: z.enum(["short", "long"]),
  /** For `long` resources that also regain some uses on a Short Rest (Rage: 1). */
  short_rest_regain: z.int().nullable().default(null),
  /**
   * Spells one use casts without a spell slot (P22): these, or those on a class list (`any`: on
   * any), up to a level. `magic_action`: whatever its casting time, but no Reaction, and without
   * Material components (Divine Intervention).
   */
  casts: z
    .strictObject({
      spells: z.array(z.string()).optional(),
      list: z.string().optional(),
      max_level: z.int().min(0).max(9).default(9),
      magic_action: z.boolean().optional(),
      /**
       * It can be Wish instead, for any spell of up to this level; then it takes this many Long
       * Rests before its use comes back (Greater Divine Intervention).
       */
      wish: z.strictObject({ max_level: z.int().min(1).max(8), long_rests: Dice }).optional(),
      /** The spell picked with this choice of the same feature (Signature Spells; P24). */
      chosen: z.strictObject({ choice: z.string(), second: z.boolean().optional() }).optional(),
      /** Its use isn't spent (Spell Mastery, Eldritch Invocations; P24, P26). */
      at_will: z.boolean().optional(),
      /** Each casting takes as many uses of this resource as the spell's level (Psionic Sorcery; P53). */
      points: z.string().optional(),
      /** Without Verbal or Somatic components (Psionic Sorcery; P53). */
      silent: z.boolean().optional(),
      /** Only targeting its caster ("on yourself", SRD pp. 72-74; P26). */
      self_only: z.boolean().optional(),
      /** Every die of its healing or Temporary Hit Points shows its highest number (Fiendish Vigor, SRD p. 73; P26). */
      max_dice: z.boolean().optional(),
      /** Its spells take a Bonus Action (Mantle of Majesty; our addition). */
      bonus_action: z.boolean().optional(),
      /** Only while its caster is in Dim Light or Darkness (One with Shadows, SRD p. 74; P26). */
      in_shadow: z.boolean().optional(),
      /**
       * P37: what these spells take instead of one use, from which class level. `later` marks those
       * that came with a later feature than the first (the `raised` setting asks).
       */
      costs: z
        .array(
          z.strictObject({
            spells: z.array(z.string()).min(1),
            uses: z.int().min(1),
            level: z.int().min(1).max(20),
            later: z.boolean().optional(),
            /** Each casting also takes a use of this other resource (Weird Mastery). */
            limit: z.string().optional(),
          }),
        )
        .optional(),
      /**
       * P37: from each class `level`, more uses raise a spell that has an enhanced effect at a
       * higher level, by one level each, up to `most` uses for one spell. The last one counts.
       */
      raises: z
        .array(z.strictObject({ level: z.int().min(1).max(20), most: z.int().min(1) }))
        .optional(),
      /** P37: its targets must be able to hear the caster. */
      heard: z.boolean().optional(),
      /** Ki and not magic, so that Counterspell can't stop it (Weird Words). */
      ki: z.boolean().optional(),
      /**
       * P35: her Hit Point maximum drops by twice her class level, until she has finished three Long
       * Rests (one with `old_magic_remembers`), and only then its use comes back (Withering).
       */
      withers: z.boolean().optional(),
      /**
       * P35: without Concentration, for 1 minute, until its caster casts that spell again, is
       * Incapacitated or dies (War God's Blessing).
       */
      blessed: z.boolean().optional(),
      /** P35: it spends a use of this other resource of the class (Channel Divinity), not its own. */
      spends: z.string().optional(),
    })
    .optional(),
  /** For `long` resources that regain only this many uses on a Long Rest (our addition). */
  long_rest_regain: z.int().min(1).nullable().default(null),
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
   * `count_ability` adds that ability's modifier to `count`, minimum 1 (our addition).
   */
  scaling: {
    count: number[] | null;
    count_ability: Ability | null;
    max_spell_level: number[] | null;
  } | null;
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
  /**
   * `kind: spell`: this spell, unless another choice with the same `tag` has it by then; then one of
   * the choice's own ("If it's already there, add another", our addition). `kind: language`: this
   * language, unless the character knows it from elsewhere; then another.
   */
  unless_known: string | null;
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
  /** Our additions, for magic items (Armor of Vulnerability). */
  immunities?: string[];
  vulnerabilities?: string[];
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
  /** Extra range on a chosen spell (Eldritch Spear, SRD p. 73; P26). */
  spell_range?: { spell: string; per_class_level: number; min_range: number }[];
  /** Push on a hit with a chosen spell (Repelling Blast, SRD p. 74; P26). */
  spell_push?: { spell: string; feet: number; max_size: string }[];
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
            count_ability: z.enum(ABILITIES).nullable().default(null),
            max_spell_level: z.array(z.int().min(0).max(9)).length(20).nullable().default(null),
          })
          .nullable()
          .default(null),
        swap: z.enum(["class_level", "any_level"]).nullable().default(null),
        same_level: z.boolean().default(false),
        rest_change: z.enum(["short", "long"]).nullable().default(null),
        weapon_kind: z.enum(["melee", "ranged"]).nullable().default(null),
        unless_proficient: z.string().nullable().default(null),
        unless_known: z.string().nullable().default(null),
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
      immunities: z.array(z.string()).optional(),
      vulnerabilities: z.array(z.string()).optional(),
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
      spell_range: z
        .array(
          z.strictObject({
            spell: z.string(),
            per_class_level: z.int().min(5),
            min_range: z.int().min(0).default(10),
          }),
        )
        .optional(),
      spell_push: z
        .array(
          z.strictObject({
            spell: z.string(),
            feet: z.int().min(5),
            max_size: z
              .enum(["tiny", "small", "medium", "large", "huge", "gargantuan"])
              .default("large"),
          }),
        )
        .optional(),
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
  /** Its Hit Points for a level are always the fixed value, never a roll (the witch; P35, ours). */
  fixed_hit_points: z.boolean().optional(),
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
  /** It can't use this ability of its stat block (Doused; P38). */
  locks: z.string().optional(),
  /** This item of its own, by its id, doesn't work and is only what it was made from (Gnaw; P38). */
  gnaws: z.string().optional(),
  /** Only attack rolls made with this item of its own, by its id (Prank; P38). */
  with_item: z.string().optional(),
  /** It can't see whoever did this to it (Forget Me; P38). */
  overlooks: z.boolean().optional(),
  /** Its allies can't choose it for a helpful spell or action (Who?; P38). */
  forgotten: z.boolean().optional(),
  /** Special speeds it has meanwhile: feet, or `speed` for "equal to its Speed" (Fly). */
  speeds: z
    .partialRecord(
      z.enum(["climb", "fly", "swim", "burrow"]),
      z.union([z.int().min(0), z.literal("speed")]),
    )
    .optional(),
  /** Only attack rolls by creatures of these types (Protection from Evil and Good). */
  from_types: z.array(z.string()).optional(),
  /** Conditions it can't be given by creatures of `from_types`. */
  prevents: z.array(z.string()).optional(),
  /** Used up by the next roll it changes (Vicious Mockery). */
  once: z.boolean().optional(),
  /** Only this attack line, whose attack and damage rolls get this bonus (Magic Weapon). */
  weapon: z
    .strictObject({
      attack: z.string(),
      bonus: z.int(),
      /** Its melee attacks use another ability, this much better, and other dice (Shillelagh). */
      imbued: z
        .strictObject({ better: z.int(), dice: Dice, type: z.enum(DAMAGE_TYPES) })
        .optional(),
    })
    .optional(),
  /** Its Constitution saves to maintain Concentration only (Cloud of Insects; P33). */
  concentration_saves: z.enum(["advantage", "disadvantage"]).optional(),
  /** What it adds to the DC of those saves (Disrupt; our addition). */
  concentration_dc: z.number().int().positive().optional(),
  /** Its Speed is doubled or halved (Haste: 2, Slow: 0.5). */
  speed_times: z.number().positive().optional(),
  /** Its Speed is 0 (the end of Haste). */
  speed_zero: z.boolean().optional(),
  /** It can't fly any higher than this altitude, and not at all with 0 (Ground It; our addition). */
  ceiling: z.number().int().min(0).optional(),
  /** The Temporary Hit Points that came with it are lost when it ends (Vigor Broth; P35, ours). */
  lends_temp_hp: z.boolean().optional(),
  /** One more action on each of its turns, only for these (Haste). Attack is one attack. */
  extra_action: z.array(z.enum(["attack", "dash", "disengage", "hide", "utilize"])).optional(),
  no_reactions: z.boolean().optional(),
  /**
   * It makes no sound and no vibration, and saves against what has to be heard succeed (Stillsong;
   * our addition).
   */
  stilled: z.boolean().optional(),
  /** An action or a Bonus Action on its turn, not both (Slow). */
  action_or_bonus: z.boolean().optional(),
  /** It can't take a Bonus Action; it can move or take one action, not both (Ice Spear). */
  no_bonus: z.boolean().optional(),
  move_or_action: z.boolean().optional(),
  /** This attack of its has a bonus to hit, and can deal another type of damage (Sacred Weapon; P38). */
  hallows: z
    .strictObject({ attack: z.string(), bonus: z.int(), type: z.enum(DAMAGE_TYPES) })
    .optional(),
  /** It can't cast spells (Weak Spot; P38). */
  no_spells: z.boolean().optional(),
  // For Allen's own magic weapons.
  /** Its AC is this much lower, whatever its AC comes from (Bite Through). */
  sundered: z.int().min(1).optional(),
  /** It can't fly, whatever lets it, and falls even if it can hover (Bring It Down). */
  no_fly: z.boolean().optional(),
  /** Its weapon rings, so that it can't hide, except where magic silences it (Never Quiet). */
  rings: z.boolean().optional(),
  /** One attack when it takes the Attack action (Slow). */
  one_attack: z.boolean().optional(),
  /** It can't take Legendary Actions (Coffin Nail; P35). */
  no_legendary: z.boolean().optional(),
  /** The chance in a hundred that a spell with a Somatic component fails (Slow). */
  spell_fails: z.int().min(1).max(100).optional(),
  /** What it has until the end of its next turn, once this ends for whatever reason (Haste). */
  after: z.strictObject({ condition: z.string(), speed_zero: z.boolean() }).optional(),
  /** Held in the air: it moves only along what it can hold on to, and floats down (Levitate). */
  aloft: z.boolean().optional(),
  /** Dropping to 0 Hit Points leaves it at 1 instead, once (Death Ward). */
  wards: z.boolean().optional(),
  /** Such a ward stays for as long as it lasts, however often it helps (Corn Dolly, P35). */
  keeps_warding: z.boolean().optional(),
  // What the Cleric's and the Paladin's spells and auras do (P22).
  /** Resistance to these types, or to `all` (Protection from Energy, Warding Bond). */
  resists: z.array(z.string()).optional(),
  /** Immunity to these types (Silence: Thunder). */
  immune: z.array(z.string()).optional(),
  /** Damage of `type` is this much less, once a turn (Resistance). */
  reduces: z.strictObject({ dice: Dice, type: z.string() }).optional(),
  /** These conditions have no effect on it, and it can't get them (Heroism). */
  unaffected_by: z.array(z.string()).optional(),
  /** Spells can't give it these conditions, or lower its Speed (Freedom of Movement). */
  magic_proof: z.array(z.string()).optional(),
  /** Conditions it has while this lasts (Silence: Deafened). */
  gives: z.array(z.string()).optional(),
  /** Advantage on saves against these conditions (Protection from Poison). */
  save_against: z.array(z.string()).optional(),
  /** Advantage on saves that a creature of these types makes it roll (Holy Nimbus). */
  save_from_types: z.array(z.string()).optional(),
  /** Temporary Hit Points at the start of each of its turns (Heroism). */
  temp_hp: z.union([z.int().min(0), z.literal("spellcasting")]).optional(),
  /** Its hits with weapons deal this much more (Divine Favor), with `unarmed` its fists too (P35). */
  weapon_damage: z
    .strictObject({ dice: Dice, type: z.string(), unarmed: z.boolean().optional() })
    .optional(),
  /** Its next hit deals this much more (a forced spark; P38). */
  next_hit: z.strictObject({ dice: Dice, type: z.string() }).optional(),
  /** Its melee hits of any kind deal this much more (Fount of Moonlight; P53). */
  melee_damage: z.strictObject({ dice: Dice, type: z.string() }).optional(),
  /** Dice that heal it count as their highest number (Beacon of Hope). */
  heals_most: z.boolean().optional(),
  /** Advantage on its Death Saving Throws (Beacon of Hope). */
  death_saves: z.boolean().optional(),
  /** Added to its Death Saving Throws alone (another Paladin's aura on a dying Paladin). */
  death_save_bonus: z.int().optional(),
  /** Whoever put this on it takes the same damage (Warding Bond). */
  shares_damage: z.boolean().optional(),
  /** It ends when the two are more than this many feet apart (Warding Bond). */
  leash: z.int().min(5).optional(),
  /** The DC of the Wisdom save for whoever aims at it (Sanctuary). It ends once it acts. */
  sanctuary: z.union([z.int(), z.literal("spell_dc")]).optional(),
  /** It moves through Difficult Terrain at no extra cost (Freedom of Movement). */
  sure_footed: z.boolean().optional(),
  /** 5 feet of movement frees it from a grapple (Freedom of Movement). */
  slips_free: z.boolean().optional(),
  /** It harms nobody on the other side until it or a friend it sees is hurt (Calm Emotions). */
  indifferent: z.boolean().optional(),
  /** `mode` is only for rolls against whoever put this on it (Bestow Curse). */
  only_against_source: z.boolean().optional(),
  /** On its attack rolls against anyone but whoever gave it (Goading Attack; our addition). */
  spares_source: z.boolean().optional(),
  /** Hits and spells of whoever put this on it deal this much more (Bestow Curse). */
  suffers: z.strictObject({ dice: Dice, type: z.string() }).optional(),
  /** A failed save as its turn starts leaves it nothing but the Dodge action (Bestow Curse). */
  forced_dodge: z.union([z.int(), z.literal("spell_dc")]).optional(),
  /** A curse, which Remove Curse and Greater Restoration end. */
  curse: z.boolean().optional(),
  /** Nothing passes in or out: Total Cover both ways, and no moving (Resilient Sphere; P24). */
  enclosed: z.boolean().optional(),
  /**
   * An illusory double (Mislead; P24): while it is Invisible because of the same spell, the first
   * hit of each creature goes through the double. `seen_by`: who knows by now.
   */
  double: z.boolean().optional(),
  seen_by: z.array(z.string()).optional(),
  /** Half Cover (Smite of Protection). */
  half_cover: z.boolean().optional(),
  /** It can't cast spells with a Verbal component (Silence). */
  no_verbal: z.boolean().optional(),
  /** At 0 Hit Points it regains this many at the start of its turn (Aura of Life). */
  revives: z.int().min(1).optional(),
  /** Its Hit Point maximum can't be reduced (Aura of Life; P31). */
  keeps_maximum: z.boolean().optional(),
  /** The Aura of Protection of whoever has this gives Half Cover (Smite of Protection). */
  aura_cover: z.boolean().optional(),
  /**
   * This attack line gets a bonus on its attack rolls alone, and its hits can deal Radiant damage
   * instead of the weapon's own type (Sacred Weapon). It sheds light.
   */
  hallowed: z.strictObject({ attack: z.string(), bonus: z.int() }).optional(),
  // For magic items (P45).
  /** Damage it has Resistance or Immunity to meanwhile (Potion of Resistance). */
  resistances: z.array(z.enum(DAMAGE_TYPES)).optional(),
  immunities: z.array(z.enum(DAMAGE_TYPES)).optional(),
  /** Conditions it can't get meanwhile. */
  condition_immunities: z.array(z.string()).optional(),
  /** Its Strength is this, unless it is higher already (Potion of Giant Strength). */
  strength: z.int().optional(),
  // For the spells of the Wizard and Sorcerer (P23).
  /** Darkvision up to this many feet (Darkvision). */
  darkvision: z.int().min(5).optional(),
  /** It sees Invisible creatures as if they were visible (See Invisibility), or those within so many feet. */
  sees_invisible: z.union([z.boolean(), z.int().min(5)]).optional(),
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
   * (`leaves`), until that side damages it (Charm Person, Suggestion). `charmer`: it spares only
   * its caster, as anyone Charmed, but such damage ends the whole spell (Animal Friendship).
   */
  charmed: z.enum(["friend", "leaves", "charmer"]).optional(),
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
  // For the higher spells of the Wizard and Sorcerer (P24).
  /** Whoever hits it with a melee attack roll from within 5 feet takes this (Fire Shield). */
  strikes_back: z.strictObject({ dice: Dice, type: z.enum(DAMAGE_TYPES) }).optional(),
  /**
   * It is a cloud of mist: a Fly Speed of 10 feet is all it moves with, it shares others' spaces,
   * and it can't attack, cast or use anything (Gaseous Form).
   */
  vapor: z.boolean().optional(),
  /** It can hover: without a Speed, or Incapacitated or Prone, it stays in the air (Fly). */
  hover: z.boolean().optional(),
  /** At the end of each of its turns it can be gone until its next one starts (Blink). */
  blinks: z.boolean().optional(),
  no_bonus_actions: z.boolean().optional(),
  /** A d10 at the start of each of its turns says what it does (Confusion). */
  confused: z.boolean().optional(),
  /**
   * It runs from whoever put this on it, and repeats the save only at the end of a turn out of the
   * caster's line of sight (Fear).
   */
  flees: z.boolean().optional(),
  /** What it can do again with a Magic action, as it was cast (Flame Blade, Dragon's Breath). */
  wields: z
    .strictObject({
      spell: z.string(),
      slot_level: z.int(),
      dc: z.int(),
      damage_type: z.enum(DAMAGE_TYPES).optional(),
    })
    .optional(),
  // For the Bard and the Warlock (P26).
  /** Directed to move in a horizontal direction on its next turn, then repeats the save (Compulsion, SRD p. 117). */
  compelled: z.boolean().optional(),
  // For the spells of levels 6 to 9 (P27).
  /** It can't cast spells or take the Magic action (Befuddlement). */
  befuddled: z.boolean().optional(),
  /** Truesight up to this many feet (True Seeing). */
  truesight: z.int().min(5).optional(),
  /** Hit Points it regains at the start of each of its turns (Regenerate). */
  regenerates: z.int().min(1).optional(),
  /**
   * Attack rolls against it have Disadvantage, and a Fiend or an Undead that hits it with a melee
   * attack roll saves against this DC or is Blinded (Holy Aura).
   */
  radiates: z.union([z.int(), z.literal("spell_dc")]).optional(),
  /** Gravity pulls it up: it is held in the air, and only a Fly Speed moves it (Reverse Gravity). */
  upended: z.boolean().optional(),
  /** Feet it still has to climb out of a fissure (Earthquake; our addition). */
  pit: z.int().min(1).optional(),
  /** Named in this Warlock's Book of Shadows: drops to 1 HP instead of 0 once (Gift of the Protectors, SRD p. 73). */
  protector: z.string().optional(),
});
export type Modifier = z.infer<typeof ModifierSchema>;

/** A modifier in a spell's mechanics: whom it goes on, and for how long. */
const SpellModifierSchema = ModifierSchema.extend({
  on: z.enum(["target", "hit", "failed_save", "saved"]).default("target"),
  until: z
    .enum([
      "start_of_your_next_turn",
      "end_of_your_next_turn",
      "start_of_its_next_turn",
      "end_of_its_next_turn",
    ])
    .nullable()
    .default(null),
  /** It repeats the spell's save at the end of each of its turns to end it (Slow). */
  repeat_save: z.boolean().optional(),
  /** Each of those saves that fails deals the spell's damage again (Phantasmal Killer; P24). */
  repeat_hurts: z.boolean().optional(),
  /** Those dice instead, when the later damage is less (Weird; P27). */
  repeat_dice: Dice.optional(),
  /** Only when the spell has just given its target this condition (Eyebite; P27). */
  with_condition: z.string().optional(),
  // P22: its `abilities`, or the type it `resists` or `reduces`, is the one picked when casting; it
  // is only for one of `choices`, or for one side; it ends with the spell's condition on the same
  // creature (Contagion).
  chosen_ability: z.boolean().optional(),
  chosen_type: z.boolean().optional(),
  choice: z.string().optional(),
  side: z.enum(["ally", "enemy"]).optional(),
  tied: z.boolean().optional(),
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

/** Spells of levels 6 to 9 with something of their own (our addition for P27). */
export const UNIQUE_SPELLS = [
  "contingency",
  "delayed_blast",
  "divine_word",
  "earthquake",
  "finger_of_death",
  "forcecage",
  "magic_jar",
  "maze",
  "prismatic_spray",
  "prismatic_wall",
  "reverse_gravity",
  "simulacrum",
  "storm",
  "symbol",
  "time_stop",
  "tsunami",
  // Allen's own spells (arbanis-spells.ts; our additions).
  "compound_interest",
  "pins_and_needles",
  "witchs_vigil",
  "catchy_tune",
  "stillsong",
  "roots_reclaiming",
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
        /** Creatures of these types succeed (Dust of Sneezing and Choking; our addition). */
        succeed_types: z.array(z.string()).optional(),
        /** Only the ground is in the area, not creatures in the air (Entangle, Grease; our addition). */
        grounded: z.boolean().optional(),
        /** Creatures in the area it spares: the caster, or those the caster picks (`unaffected`). */
        spares: z.enum(["caster", "chosen"]).optional(),
        /** The caster and its allies don't resist it (Levitate: "an unwilling creature"). */
        unwilling_only: z.boolean().optional(),
        /** Creatures the caster's side is fighting have Advantage (Charm Person). */
        advantage_in_fight: z.boolean().optional(),
        // For the higher spells of the Wizard and Sorcerer (P24).
        /** Creatures of these types fail it without a roll (Blight: Plants). */
        fail_types: z.array(z.string()).optional(),
        /** Only creatures that can see it are in its area (Hypnotic Pattern). */
        sighted: z.boolean().optional(),
        /** Only creatures its caster can see (Rod of Rulership, Terrify; P46). */
        seen: z.boolean().optional(),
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
      .strictObject({
        /** `null`: only the flat bonus (Heal). */
        dice: Dice.nullable(),
        add_modifier: z.boolean().default(false),
        /** A flat bonus (Periapt of Health: `2d4 + 2`; our addition). */
        bonus: z.int().min(0).optional(),
        /** More of that for each slot level above the spell's (Heal: 10). */
        upcast: z.int().min(1).optional(),
      })
      .nullable()
      .default(null),
    /** Its targets must hear and understand the caster (Suggestion; P24). */
    heard: z.boolean().optional(),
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
        /** What the first of those levels adds besides that, and only once (Witchfire; our addition). */
        first: z
          .strictObject({
            damage: z.array(z.strictObject({ dice: Dice, type: z.enum(DAMAGE_TYPES) })).default([]),
            area: z.int().min(0).default(0),
          })
          .optional(),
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
          escape: z.enum(["athletics", "either"]).nullable().default(null),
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
          /** It repeats the save then, without Advantage and at no other time (Dominate Person; P24). */
          plain_on_damage: z.boolean().optional(),
          /** It can't end the condition on itself (Hideous Laughter's Prone). */
          held: z.boolean().optional(),
          /** An action by someone within 5 feet ends it (Sleep). */
          wakes: z.boolean().optional(),
          /** It can repeat the save with an action, and no other way (Irresistible Dance; P27). */
          action_save: z.boolean().optional(),
          /** What the last failure of its `tally` turns it into (Flesh to Stone: Petrified; P27). */
          tally_ends: z.string().optional(),
          /** A creature within reach can make the `escape` check too (Ensnaring Strike). */
          escape_by_others: z.boolean().optional(),
          /** Damage at the start of each of its turns, plus dice per higher slot level. */
          turn_damage: z
            .strictObject({ dice: Dice, type: z.enum(DAMAGE_TYPES), upcast: Dice.optional() })
            .optional(),
          /** Its own duration in rounds, when the spell's isn't it (Sunburst: "for 1 minute"). */
          rounds: z.int().min(1).nullable().default(null),
          /**
           * Its repeated saves are counted: so many successes end it, and as many failures end the
           * saves (Contagion). Whatever else would end it needs a save first (P22).
           */
          tally: z.int().min(1).optional(),
          /** It only comes with this other condition of the spell (Hypnotic Pattern; P24). */
          needs: z.string().optional(),
          /** Another spell that targets the creature ends it (Modify Memory; P24). */
          ends_on_spell: z.boolean().optional(),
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
    /** What it gives is used at this range in feet, instead of within 5 feet (Produce Flame). */
    hurls: z.int().min(5).optional(),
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
    /**
     * On a hit or a failed save, damage at the end of the target's next turn, `upcast` more for
     * each level.
     */
    later_damage: z
      .strictObject({ dice: Dice, type: z.enum(DAMAGE_TYPES), upcast: Dice.optional() })
      .optional(),
    /**
     * Temporary Hit Points for each target, `upcast` more for each slot level above the spell's
     * (False Life, Potion of Heroism).
     */
    temp_hp: z
      .strictObject({
        dice: Dice.nullable().default(null),
        bonus: z.int().min(0).default(0),
        upcast: z.int().min(0).default(0),
      })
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
        /**
         * Dice added to its Hit Points and their maximum, rolled as it is cast, with Resistance to
         * and conditions it can't get (Heroes' Feast; P27).
         */
        rolled: Dice.optional(),
        resists: z.array(z.string()).optional(),
        prevents: z.array(z.string()).optional(),
      })
      .optional(),
    // For the higher spells of the Wizard and Sorcerer (P24).
    /** Its caster regains half of the damage it deals (Vampiric Touch). */
    drains: z.boolean().optional(),
    /** Whoever fails its save drops what it holds (Fear). */
    disarms: z.boolean().optional(),
    // For the Cleric's and the Paladin's spells (P22).
    /** The abilities its caster picks one of, with `ability` (Enhance Ability). */
    choose_ability: z.array(z.enum(ABILITIES)).optional(),
    /** What its caster picks one of, with `choice` (Bestow Curse). */
    choices: z.array(z.string()).optional(),
    /** Conditions it ends on its targets as it is cast (Protection from Poison, Elixir of Health). */
    cures: z.array(z.string()).optional(),
    /**
     * The target goes on burning: this damage at the start of each of its turns, plus dice per
     * higher slot level, and then a save that ends it (Searing Smite).
     */
    burns: z
      .strictObject({
        dice: Dice,
        type: z.enum(DAMAGE_TYPES),
        upcast: Dice.optional(),
        ability: z.enum(ABILITIES),
      })
      .optional(),
    /** Its caster picks up to `targets` creatures in its area (Mass Cure Wounds). */
    picks: z.boolean().optional(),
    /** The creature it is on sheds this light, in feet (Shining Smite). */
    glows: z
      .strictObject({
        bright: z.int().min(0),
        dim: z.int().min(0),
        /** This light is above its caster while the spell lasts, and it is sunlight (Sunbeam). */
        sunlight: z.boolean().optional(),
      })
      .optional(),
    /** Clears fog out of its area (Create or Destroy Water). */
    clears_fog: z.boolean().optional(),
    /** Its targets get the benefits of a Short Rest too, once a day (Prayer of Healing). */
    short_rest: z.boolean().optional(),
    /** Worth casting before a fight: it takes too long in one, or lasts (Animate Dead). */
    before_fight: z.boolean().optional(),
    /**
     * On a failed save its target is gone from the map until the spell ends. One of these
     * `forever_types` doesn't come back once the spell has lasted its whole duration (Banishment).
     */
    banishes: z.strictObject({ forever_types: z.array(z.string()) }).optional(),
    /** Magic actions its caster can end it with, at creatures of `types` (Dispel Evil and Good). */
    invokes: z
      .strictObject({
        uses: z.array(z.enum(["break_enchantment", "dismissal"])),
        types: z.array(z.string()),
      })
      .optional(),
    /** Ends every curse on its target (Remove Curse). */
    lifts_curses: z.boolean().optional(),
    /** It puts a curse on its target (Hex, Bestow Curse). */
    curse: z.boolean().optional(),
    /** From this slot level it needs no Concentration, and from another it lasts longer. */
    longer: z
      .array(
        z.strictObject({
          level: z.int().min(1).max(9),
          duration: z.string(),
          concentration: z.boolean(),
        }),
      )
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
    /** Only on its caster and allies: "a willing creature" (Haste; our addition). */
    willing: z.boolean().optional(),
    teleports: z.int().min(5).optional(),
    /** It can be somewhere unseen, along with a willing creature this near (Dimension Door; P24). */
    brings: z.int().min(5).optional(),
    /** Whoever is Charmed by it fights for its caster's side (Dominate Person; P24). */
    dominates: z.boolean().optional(),
    /**
     * What its force does instead of its attack, picked with `word` (Arcane Hand; P24): these
     * mechanics in place of the spell's. `needs_held`: only to whoever it holds. `shoves`: feet,
     * and as many again for each point of the spellcasting ability modifier.
     */
    acts: z
      .record(
        z.string(),
        z.strictObject({
          mechanics: z.record(z.string(), z.unknown()),
          needs_held: z.boolean().optional(),
          shoves: z.int().min(5).optional(),
        }),
      )
      .optional(),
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
    /** Exhaustion levels its targets lose (Potion of Vitality). */
    rests: z.boolean().optional(),
    /** A failed save is the end of a creature; a success only deals this damage (Talismans). */
    slays: z.strictObject({ dice: Dice.nullable(), type: z.enum(DAMAGE_TYPES) }).optional(),
    /** Its caster regains a spent slot of this level or lower (Pearl of Power). */
    restores_slot: z.int().min(1).max(9).optional(),
    /** …or one of exactly the level it is cast at, no higher than its own (Rod of Absorption; P46). */
    makes_slot: z.boolean().optional(),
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
    /** Only this stat block (Dust of Dryness: a Water Elemental). */
    only_monsters: z.array(z.string()).optional(),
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
    force: z
      .strictObject({
        moves: z.int().min(0),
        space: z.int().min(1).optional(),
        /** How far it reaches, when that isn't 5 feet (Grasping Vine; P35). */
        reach: z.int().min(5).optional(),
        /** It appears in an unoccupied space that its caster can see (Grasping Vine; P35). */
        unoccupied: z.boolean().optional(),
      })
      .optional(),
    // Our additions, for the witch's and the War Domain's spells that aren't in the SRD (P35).
    /** On a hit or a failed save its force pulls the target so many feet to itself (Grasping Vine). */
    drags: z.int().min(5).optional(),
    /**
     * Its force then has a target of these sizes Grappled, one creature at a time and `upcast` more
     * for each slot level above the spell's. With no room it lets go of the first (Grasping Vine).
     */
    grips: z.strictObject({ sizes: z.array(z.string()), upcast: z.int().min(0) }).optional(),
    /** Its caster can appear in a free space within so many feet of a target (Steel Wind Strike). */
    arrives: z.int().min(5).optional(),
    /** Its Material component is a melee weapon, which its caster has to carry (Steel Wind Strike). */
    needs_melee_weapon: z.boolean().optional(),
    /**
     * As each of its turns starts, its target uses its action for a melee attack against a creature
     * of the caster's choice, if one is in reach. The caster spends an action on each later turn to
     * keep it up, or the spell ends (Crown of Madness).
     */
    crowns: z.boolean().optional(),
    /**
     * On a failed save its target takes the form of a Beast, picked with `form`, of its Challenge
     * Rating or level at most, for as long as the spell lasts (Polymorph; our addition).
     */
    shapes: z.boolean().optional(),
    /**
     * Which forms that can be, and how it ends, when it isn't as with Polymorph (P27): `any` kind
     * except `without`, up to `most_cr` and `max_size`. `lasting`: it doesn't end with the Temporary
     * Hit Points. `casts`: whoever has the form can cast spells in it.
     */
    form_rules: z
      .strictObject({
        any: z.boolean().optional(),
        without: z.array(z.string()).optional(),
        most_cr: z.int().optional(),
        max_size: z.enum(["tiny", "small", "medium", "large", "huge", "gargantuan"]).optional(),
        lasting: z.boolean().optional(),
        casts: z.boolean().optional(),
      })
      .optional(),
    // Our additions, for the Druid's and the Ranger's spells.
    /**
     * While its caster concentrates, it does the same again on later turns with this. `around`: at
     * a point within this many feet of where its caster stood (Call Lightning's cloud).
     */
    again: z
      .strictObject({
        economy: z.enum(["action", "bonus_action"]),
        around: z.int().min(5).optional(),
        /** At a creature that hasn't saved against this casting yet (Eyebite; P27). */
        another: z.boolean().optional(),
      })
      .optional(),
    /** Its target holds or wears metal, which burns it and may be dropped (Heat Metal). */
    heats_metal: z.boolean().optional(),
    /** The caster's side has this bonus on Stealth checks within `size` feet of the caster. */
    conceals: z.strictObject({ size: z.int().min(5), bonus: z.int().min(1) }).optional(),
    /**
     * A weapon in the caster's hands, picked with `weapon`, uses the spellcasting ability instead
     * of Strength, and these dice at character levels 1, 5, 11 and 17 (Shillelagh).
     */
    imbues: z
      .strictObject({
        weapons: z.array(z.string()).min(1),
        dice: z.array(Dice).length(4),
        type: z.enum(DAMAGE_TYPES),
      })
      .optional(),
    /** While it lasts, its caster can do these as a Bonus Action (Conjure Woodland Beings). */
    quick: z.array(z.enum(["dash", "disengage", "hide"])).optional(),
    /** Once on each of its turns, its caster moves from tree to tree this far (Tree Stride). */
    strides: z.int().min(5).optional(),
    /** Plants in its area clear the way or close it, picked with `word` (Speak with Plants). */
    tends_plants: z.boolean().optional(),
    /** One-word commands to pick from with `word`; the caller carries them out (Command). */
    commands: z.array(z.string()).optional(),
    // Our additions, for the Bard and the Warlock (P26).
    /** Any number of seen creatures in range; Bonus Action sets a horizontal direction for Charmed targets (Compulsion, SRD p. 117). */
    compels: z.boolean().optional(),
    /**
     * P37: on a failed save the target uses its Reaction, if it has one, to run from the caster
     * (Dissonant Whispers); the caller moves it.
     */
    bolts: z.boolean().optional(),
    // Our additions, for the spells of levels 6 to 9 (P27).
    /**
     * Hit Points back without a roll: all that a target lacks, or with `pool` this many divided
     * among the targets in their order. `stands`: it can use its Reaction to stand up.
     */
    restores: z
      .strictObject({
        pool: z.int().min(1).optional(),
        stands: z.boolean().optional(),
        /** Conditions that end on whoever got any Hit Points back (Mass Heal). */
        cures: z.array(z.string()).optional(),
      })
      .optional(),
    /** Whoever has `most` Hit Points or fewer dies or is Stunned; `dice`: what others take. */
    power_word: z
      .strictObject({
        most: z.int().min(1),
        effect: z.enum(["dies", "stunned"]),
        dice: Dice.optional(),
      })
      .optional(),
    /** A failed save lowers the target's Hit Point maximum by the damage it took (Harm). */
    lowers_maximum: z.boolean().optional(),
    /** At 0 Hit Points its target is dust, and a creation of force it is aimed at is gone. */
    dusts: z.boolean().optional(),
    /** Its other targets are within this many feet of the first (Chain Lightning). */
    chains: z.int().min(5).optional(),
    /** Its targets are within this many feet of its caster, whatever its range says (Eyebite). */
    within: z.int().min(5).optional(),
    /** It covers this many of its areas at once: `area.points` (Meteor Swarm, Fire Storm). */
    areas: z.strictObject({ count: z.int().min(2), joined: z.boolean().optional() }).optional(),
    /** It ends the magical Darkness in its area, of whatever level (Sunburst). */
    clears_darkness: z.boolean().optional(),
    /** Its caster takes itself and its targets out of the fight (Teleport, Plane Shift). */
    leaves: z.boolean().optional(),
    /** What it does is in code, because no other spell does it (`services/highest-spells.ts`). */
    unique: z.enum(UNIQUE_SPELLS).optional(),
    /** Listed so that nobody looks for more: it does nothing in a fight (Light; our addition). */
    no_combat_effect: z.boolean().optional(),
    /** The caster picks one of `conditions` when casting (Blindness/Deafness). */
    choose_condition: z.boolean().default(false),
    area: SpellAreaSchema.nullable().default(null),
    /** Its Emanation also takes in whoever uses it (Dust of Disappearance; our addition). */
    includes_self: z.boolean().optional(),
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
        /** Its caster sees through it (Staff of Swarming Insects; P46). */
        clear_to_caster: z.boolean().optional(),
        /** It comes from the item itself, until someone pulls that up (Rod of Alertness; P46). */
        planted: z.boolean().optional(),
        /**
         * Light it sheds: `"dim"` fills its area with Dim Light (Moonbeam), or feet of Bright and
         * Dim Light from its middle (Daylight).
         */
        light: z
          .union([
            z.enum(["dim"]),
            z.strictObject({
              bright: z.int().min(0),
              dim: z.int().min(0),
              sunlight: z.boolean().optional(),
            }),
          ])
          .optional(),
        /** Other creatures' Speed is halved in it (Spirit Guardians). */
        speed_halved: z.boolean().default(false),
        /** Feet it moves away from its caster at the start of each of its caster's turns (Cloudkill). */
        drifts: z.int().min(5).optional(),
        /** When it ends, if the spell's duration doesn't say so (Ice Storm). */
        until: z.enum(["end_of_your_next_turn"]).optional(),
        /** Its caster can take a Magic action to move it this many feet (Moonbeam; our addition). */
        moves: z.int().min(5).optional(),
        // For the Cleric's and the Paladin's spells (P22).
        /**
         * What it changes on the creatures in it, for as long as they are in it: `allies` are its
         * caster and its side (Aura of Life, Silence). `entirely`: only with their whole space in it.
         */
        aura: z
          .strictObject({
            who: z.enum(["allies", "enemies", "all"]),
            entirely: z.boolean().optional(),
            modifier: ModifierSchema.partial().strict(),
          })
          .optional(),
        /** Only its caster's enemies set it off (Guardian of Faith). */
        enemies_only: z.boolean().optional(),
        /** Fixed damage, instead of the spell's dice, until it has dealt `pool` (Guardian of Faith). */
        flat_damage: z
          .strictObject({
            amount: z.int().min(1),
            type: z.enum(DAMAGE_TYPES),
            pool: z.int().min(1),
          })
          .optional(),
        /** Its caster's enemies can't go through its space (Guardian of Faith). */
        solid: z.boolean().optional(),
        /** Whoever sets it off makes it explode, this many feet around it, and it is over (a glyph). */
        bursts: z.int().min(5).optional(),
        /**
         * Creatures of the types picked can't walk into it, or out of it when it is turned around,
         * and it guards whoever is on the other side from them (Magic Circle).
         */
        keeps_out: z.array(z.string()).optional(),
        /** It ends magical Darkness of up to this level that it overlaps (Daylight). */
        ends_darkness: z.int().min(0).optional(),
        /** What it does to the water in it, on a map with water (Control Water). */
        water: z.boolean().optional(),
        /** Its caster can move it this far on a turn it moves itself, free (Conjure Animals). */
        moves_along: z.int().min(5).optional(),
        /** Its caster has Advantage on these saves within 5 feet of it (Conjure Animals). */
        braces: z.array(z.enum(ABILITIES)).optional(),
        /** Only squares of the caller's `grid` where plants grow (Plant Growth). */
        plants: z.boolean().optional(),
        /** Feet of movement per foot moved in it (Plant Growth: 4). */
        cost: z.int().min(2).optional(),
        // For the Wizard's and the Sorcerer's spells of levels 3 to 5 (P24).
        /** Its area is Difficult Terrain only for its caster's enemies (Conjure Minor Elementals). */
        hinders_foes: z.boolean().optional(),
        /** Its caster's hits on creatures in it deal more, of one of these types (the same). */
        boosts: z
          .strictObject({
            dice: Dice,
            upcast: Dice.optional(),
            types: z.array(z.enum(DAMAGE_TYPES)).min(1),
          })
          .optional(),
        /**
         * It holds one creature at a time: nobody saves while it has someone Restrained, who saves
         * again as its turns start and takes `again` on a failure (Conjure Elemental).
         */
        seizes: z.strictObject({ again: Dice, upcast: Dice.optional() }).optional(),
        /** One enemy in it saves at the start of each of its caster's turns (Faithful Hound). */
        bites: z.boolean().optional(),
        /** It is over when it and its caster are more than this many feet apart (the same). */
        leash: z.int().min(5).optional(),
        /** A way through a wall, up to this many feet deep (Passwall). */
        passage: z.int().min(5).optional(),
        /**
         * Creatures pass or reach neither in nor out, except these types (Antilife Shell). It ends
         * when its caster moves so that one would have to.
         */
        bars_except: z.array(z.string()).optional(),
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
        /**
         * Damage without a save for whoever starts its turn in it (Hunger of Hadar; P35). `upcast`:
         * dice per higher slot level, unless the caster picks the spell's own `upcast` instead.
         */
        starts: z
          .strictObject({ dice: Dice, type: z.enum(DAMAGE_TYPES), upcast: Dice.optional() })
          .optional(),
        // For the spells of levels 6 to 9 (P27).
        /** It stays where its caster was when it was cast (Globe of Invulnerability), a Line too. */
        stays: z.boolean().optional(),
        /**
         * Only creatures that move into it by themselves save, and a failure stops them there: their
         * Speed is 0 until the end of the turn (Cut a Furrow; ours).
         */
        halts: z.boolean().optional(),
        /** Spells of this level or lower from outside don't affect what is in it, 1 more per level. */
        shields_from: z.int().min(1).optional(),
        /** No magic works in it (Antimagic Field). */
        antimagic: z.boolean().optional(),
        /** Only creatures of the types picked take its damage, without a save (Forbiddance). */
        hurts_types: z.array(z.string()).optional(),
        /** Its caster's side regains Hit Points in it instead of saving (Conjure Celestial). */
        heals: z.strictObject({ dice: Dice, upcast: Dice.optional() }).optional(),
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
        /** Ordinary projectiles miss across it, and Small creatures can't fly through (Wind Wall). */
        windy: z.boolean().optional(),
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
        (m.save ||
          m.unique ||
          m.zone.hurts_types ||
          m.wall?.later === "damage" ||
          m.zone.triggers.every((t) => t === "move"))),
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
  /** Not a spell, but what a magic item does, written like one (`ItemPowerSchema`; our addition). */
  item_power: z.boolean().optional(),
  /** Not a spell, but what a witch's thrown brew does (P35, our addition). */
  brew: z.boolean().optional(),
  /** A spell as one magic item changes it, such as the longer Fear of a Wand of Fear (our addition, P46). */
  item_version: z.boolean().optional(),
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
  /** It can't attack whoever it comes from, or aim harmful magic at them (False Face; P38). */
  spares_source: z.boolean().optional(),
  /** No attack rolls, and no spells that deal damage (What Were You Saying?; P38). */
  no_harm: z.boolean().optional(),
  /** A curse: one creature has at most one of them from the same witch (our addition). */
  curse: z.boolean().optional(),
  // Our additions, for the witch's curses (P35).
  /**
   * It hurts when it is laid and on each failed save, with a bigger die each time, and the save at
   * the end of its first turn counts for that too (Festering Hex; P36).
   */
  festers: z.boolean().optional(),
  /** The first damage it takes each turn is this much more: its source's Proficiency Bonus. */
  branded: z.boolean().optional(),
  /** It makes one fewer attack with the Attack action or a Multiattack, but at least one. */
  fewer_attacks: z.boolean().optional(),
  /** It can't regain Hit Points, and has no Resistance to Necrotic damage. */
  wastes: z.boolean().optional(),
  /** The first attack each round that hits it while it is Bloodied is a Critical Hit. */
  dooms: z.boolean().optional(),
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
 * Something a magic item lets its holder do (our addition, P45): cast a spell, do something written
 * like one (`does`), or switch one of the item's toggles on or off.
 */
export const ItemPowerSchema = z
  .strictObject({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
    name: z.string(),
    /** `utilize`: an action that isn't the Magic action. `free`: no action, on its turn. */
    /** `attack`: in place of one attack of the Attack action (Cut a Furrow; ours). */
    economy: z.enum(["action", "utilize", "bonus_action", "free", "attack"]).default("action"),
    /** A spell, cast without a slot or components, at `level` if that is higher than its own. */
    spell: z.string().optional(),
    level: z.int().min(1).max(9).optional(),
    /** Written like a spell. */
    does: z
      .strictObject({
        range: z.string().default("Self"),
        duration: z.string().default("Instantaneous"),
        concentration: z.boolean().default(false),
        /** Its level: each charge above the least counts as a level more (`upcast`). */
        level: z.int().min(0).max(9).default(0),
        mechanics: SpellMechanicsSchema,
      })
      .optional(),
    /** The toggle of the same item (its `grants.toggles`) that it switches. */
    toggles: z.string().optional(),
    // For wands, staffs, rods and scrolls (P46).
    /**
     * What the item changes about that spell, by the path of what it changes: Wand of Fear's 60-foot
     * Cone is `{"mechanics.area.size": 60}`.
     */
    changes: z.record(z.string(), z.unknown()).optional(),
    /**
     * Not something to do on a turn, but used when its moment comes: right after a hit with the item
     * (`on_hit` says what it does), or when a spell targets only the holder (Staff of Charming).
     */
    reacts: z.enum(["hit", "resist_enchantment", "reflect_enchantment"]).optional(),
    /** Whatever this other power of the item brought turns back into the item (Staff of the Python). */
    recalls: z.string().optional(),
    /** It happens by itself, as one of the effects of a Wand of Wonder. */
    hidden: z.boolean().optional(),
    /** Its effect comes from the Wand of Wonder's table (`services/wonder.ts`). */
    wonders: z.boolean().optional(),
    /**
     * It breaks the item (Retributive Strike): this much Force damage for each charge left on a failed
     * save, half of it on a success. Its user escapes it half the time, or takes 16 for each charge.
     */
    breaks: z.int().min(1).optional(),
    /** Only while this toggle is active. */
    while_active: z.string().optional(),
    /** The item's save DC and attack bonus; without them, the holder's own spellcasting. */
    dc: z.int().optional(),
    attack_bonus: z.int().optional(),
    /** Its attack roll adds this modifier and the Proficiency Bonus (Iron Bands: Dexterity). */
    attack_ability: z.enum(ABILITIES).optional(),
    /** The chance in a hundred that using it destroys it and hurts its user (Horn of Blasting). */
    backfires: z
      .strictObject({ chance: z.int().min(1).max(100), dice: Dice, type: z.enum(DAMAGE_TYPES) })
      .optional(),
    /** Charges it takes, and the most it can take: each one more counts as a level higher. */
    cost: z.int().min(0).default(0),
    most: z.int().min(1).optional(),
    /** How often, until a Long Rest (which stands for the next dawn) or a Short Rest too. */
    uses: z.int().min(1).optional(),
    recharge: z.enum(["short", "long", "never"]).default("long"),
    /** Powers with the same word share their uses. */
    shares: z.string().optional(),
    /** One of the item is gone afterwards (a potion). */
    uses_up: z.boolean().default(false),
    /** Only for these classes, or for these kinds of the item. */
    classes: z.array(z.string()).default([]),
    variants: z.array(z.string()).optional(),
  })
  .refine(
    (p) =>
      [p.spell, p.does, p.toggles, p.reacts, p.recalls].filter((x) => x !== undefined).length === 1,
    "a power casts a `spell`, `does`, `toggles`, `reacts` to or `recalls` something: one of them",
  );
export type ItemPower = z.infer<typeof ItemPowerSchema>;

/** What a hit with a magic weapon or a piece of magic ammunition does more (our addition, P45). */
export const ItemHitSchema = z.strictObject({
  name: z.string(),
  /**
   * Only when the attacker uses this power of the item for the hit (Staff of Striking; P46). With
   * more charges its dice are rolled as many times.
   */
  power: z.string().optional(),
  /** A bonus to the attack roll, and extra damage; `weapon`: of the weapon's type. */
  attack: z.int().default(0),
  dice: Dice.nullable().default(null),
  bonus: z.int().default(0),
  type: z.union([z.literal("weapon"), z.enum(DAMAGE_TYPES)]).default("weapon"),
  /** Only against creatures of these types, or not against these. */
  versus: z.array(z.string()).default([]),
  not_versus: z.array(z.string()).default([]),
  /** Only when the d20 shows a 20. Its damage isn't doubled when it has no dice. */
  on_20: z.boolean().default(false),
  // For Allen's own magic weapons.
  /** Only against a creature that is flying, and with a `power`, only once per turn. */
  flying: z.boolean().optional(),
  once_per_turn: z.boolean().optional(),
  /** The knots tied in the item's cord add to its bonus (Tie a Knot). */
  knotted: z.boolean().optional(),
  /**
   * Once on each of the wielder's turns, the target's AC is 1 lower, down to `most`. It ends when
   * nothing has hit it with the weapon for this many rounds (Bite Through).
   */
  sunders: z.strictObject({ most: z.int().min(1), rounds: z.int().min(1) }).optional(),
  /** Only while a toggle of the item is active, or only when the weapon is thrown. */
  while_active: z.string().optional(),
  thrown: z.boolean().default(false),
  /** Beyond the damage: only if the target has this many Hit Points or fewer after the hit. */
  hp_at_most: z.int().min(1).optional(),
  /** …or had this many or fewer before it (Nine Lives Stealer). */
  hp_before: z.int().min(1).optional(),
  /** Killing the target takes a charge, and it does nothing without one (Nine Lives Stealer). */
  charge: z.boolean().default(false),
  /** The toggle of `while_active` ends with it (Dagger of Venom). */
  ends_toggle: z.boolean().default(false),
  save: z
    .strictObject({
      ability: z.enum(ABILITIES),
      dc: z.int(),
      /** Damage on a failed save, and half of it on a success. */
      damage: z
        .strictObject({ dice: Dice, type: z.enum(DAMAGE_TYPES), half: z.boolean() })
        .optional(),
      conditions: z.array(z.string()).default([]),
      /** How long, in rounds; without it, until the end of the attacker's next turn. */
      rounds: z.int().min(1).optional(),
      repeats: z.boolean().default(false),
      ends_on_damage: z.boolean().default(false),
      /** What a success still does until the end of the attacker's next turn (Mace of Disruption). */
      on_success: z.array(z.string()).default([]),
      /** What changes on it on a failed save, for as long (Staff of Withering; P46). */
      modifiers: z.array(ModifierSchema).optional(),
      /** The attacker regains half of the damage dealt (Rod of Lordly Might; P46). */
      heals_half: z.boolean().optional(),
      /** The target dies. */
      kills: z.boolean().default(false),
      /** Pushed this far. */
      pushes: z.int().min(5).optional(),
      /** It can't regain Hit Points while the effect lasts. */
      no_healing: z.boolean().default(false),
      /** Every creature this near the target saves too, but not the attacker. */
      radius: z.int().min(5).optional(),
    })
    .optional(),
  /** Without a save: it dies, or takes this many Exhaustion levels. */
  kills: z.boolean().default(false),
  /** It loses its head, or takes this much more damage if that wouldn't kill it (Vorpal Sword). */
  beheads: z.int().min(1).optional(),
  exhaustion: z.int().min(1).optional(),
  /** The attacker gains Temporary Hit Points equal to this extra damage dealt. */
  drains: z.boolean().default(false),
});
export type ItemHit = z.infer<typeof ItemHitSchema>;

/** What a brew does from a witch level on (P35, our addition). */
export const BrewSchema = z.strictObject({
  level: z.int().min(1).max(20),
  /** Hit Points regained, as dice. */
  heal: z.string().optional(),
  /** Temporary Hit Points: this many, and the witch's level on top. */
  temp_hp: z.int().min(0).optional(),
  /** Thrown, as `throws`. */
  throws: z.strictObject({ spell: z.string(), dc: z.int() }).optional(),
  /** Whoever drinks it is rid of these conditions: of one of them, or with `all` of every one. */
  removes: z.array(z.string()).default([]),
  all: z.boolean().default(false),
  /**
   * What it changes for whoever drinks it, for so many rounds. A `resists` of `$variant` is the type
   * that this kind of the item is named after (Warding Tonic).
   */
  modifiers: z.array(ModifierSchema).default([]),
  rounds: z.int().min(1).default(10),
});
export type Brew = z.infer<typeof BrewSchema>;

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
  /** Its curse does something here: Remove Curse ends the Attunement to it (our addition). */
  cursed: z.boolean().optional(),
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
  /**
   * A witch's brew by the level of whoever brewed it: the last of these that isn't above it counts
   * (strong brews at 9, deep-steeped ones at 15; P35, our addition).
   */
  brew: z.array(BrewSchema).min(1).optional(),
  // For Allen's own magic weapons.
  /** It deals double damage to objects and structures, such as a Wall of Stone (Gate-Breaker). */
  breaks_objects: z.boolean().optional(),
  /** A creature it hits has Disadvantage on the save to keep Concentration (Break Focus). */
  breaks_focus: z.boolean().optional(),
  /** After a hit its wielder can't hide until the end of their next turn (this property's name). */
  rings: z.string().optional(),
  /**
   * While it is held, its holder and their allies this near have Advantage on saves against these:
   * conditions, or `confused` for the Confusion spell (Steady Note).
   */
  steadies: z
    .strictObject({ name: z.string(), feet: z.int().min(5), against: z.array(z.string()) })
    .optional(),
  /**
   * It ties a knot for each enemy of this Challenge Rating or higher, Large or bigger, that a hit
   * with it brings to 0 Hit Points. So many of them count (Tie a Knot).
   */
  knots: z.strictObject({ most: z.int().min(1), cr: z.int().min(0) }).optional(),
  /** What its holder can do with it, and what its hits do more (our additions, P45). */
  powers: z.array(ItemPowerSchema).optional(),
  on_hit: z.array(ItemHitSchema).optional(),
  /** Charges it regains with a Long Rest, which stands for the next dawn; `all`: every one. */
  regains: z
    .union([z.literal("all"), z.int().min(1), z.string().regex(/^\d+d\d+(\+\d+)?$/)])
    .optional(),
  /** The charges it has when it is new, if not all of them (Rod of Absorption; P46). */
  starts: z.int().min(0).optional(),
  /**
   * "If you expend the last charge, roll 1d20" (P46). On a 1 it is `destroyed`, or becomes another
   * item with the same base weapon; on a 20 it regains some charges.
   */
  last_charge: z
    .strictObject({
      on_1: z.string().optional(),
      on_20: z
        .string()
        .regex(/^\d+d\d+(\+\d+)?$/)
        .optional(),
    })
    .optional(),
  /**
   * Its holder's Reaction takes in a spell that targets only the holder, for charges equal to its
   * level (P46). `explodes`: with too many, it does what this power of it does.
   */
  absorbs: z.strictObject({ explodes: z.string().optional() }).optional(),
  /** The item breaks when a creature that one of its powers brought dies (Staff of the Python; P46). */
  shatters: z.boolean().optional(),
  /** While one of these toggles is on, it is this weapon (Rod of Lordly Might; P46). */
  shifts: z.record(z.string(), z.string()).optional(),
  /** What it changes about the weapon it is made from. */
  weapon: z
    .strictObject({
      damage: Dice.optional(),
      versatile_damage: Dice.optional(),
      damage_type: z.enum(DAMAGE_TYPES).optional(),
      /** More properties, and the range it can be thrown (`20/60`). */
      properties: z.array(z.string()).optional(),
      range: z.string().optional(),
      /** It needs no ammunition. */
      no_ammunition: z.boolean().optional(),
      /** It ignores Resistance to its damage (Vorpal Sword). */
      ignores_resistance: z.boolean().optional(),
      /** Each throw takes a charge (Hammer of Thunderbolts). */
      throw_charge: z.boolean().optional(),
      /** It is back in hand right after a throw (Returning; ours). */
      returns: z.boolean().optional(),
      /** One attack with it can be a Bonus Action, at this range in feet (Scimitar of Speed: 5). */
      bonus_attack: z.int().min(5).optional(),
    })
    .optional(),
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
  "twenty",
  "grappled",
  "unless_grappled",
  "charge",
  "unless_charge",
  "bloodied",
  "unless_bloodied",
  "target_bloodied",
  "unless_target_bloodied",
  "undead",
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
    /** The creature it comes from damages the target (False Face; P38). */
    "source_damage",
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
  /** Damage by the monster itself doesn't count for that (Luring Song). */
  others_hurt: z.boolean().optional(),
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
  /** A Large one takes all of that room ("one Large creature or up to two Medium or smaller"). */
  large_fills: z.boolean().optional(),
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
      skill: z.enum(["athletics", "medicine", "sleight-of-hand", "persuasion"]).optional(),
      dc: z.int().optional(),
      /** Another way to do it: whichever is the likelier for whoever tries (Manacles; P38). */
      or: z.strictObject({ skill: z.enum(["athletics"]), dc: z.int() }).optional(),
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
  /**
   * The target is suffocating (page 189): 1 Exhaustion level at the end of each of its turns, until
   * it can breathe again. `air`: unless it can breathe water (Whelm).
   */
  suffocates: z.enum(["always", "air"]).optional(),
  /** It rolls for what it does this turn: nothing, or an attack on anyone near it (Gibbering). */
  babbles: z.boolean().optional(),
  /** Attached, the monster attacks only the target, with Advantage (Darkmantle). */
  clings: z.boolean().optional(),
  /** Half of the damage to the monster goes to the target instead (Cloaker, Rug of Smothering). */
  shares_damage: z.boolean().optional(),
  /** The grapple ends: it is thrown (Fling). */
  frees: z.boolean().optional(),
  /** The monster's own movement provokes nothing for the rest of the turn (Ricochet; P38). */
  slips_away: z.boolean().optional(),
  /** The monster can make this attack at once (the allosaurus's Claws). */
  grants: z.string().optional(),
  /** The monster regains these Hit Points (Consume Life). */
  regains: Dice.optional(),
  /**
   * These Temporary Hit Points go to the monster or to a creature on its side within 10 feet of the
   * target, whoever is worst off (a Celestial Spirit's Radiant Mace; P53).
   */
  shields: Dice.optional(),
  /** Under it already, the target's Hit Point maximum drops by this instead (the death dog). */
  again_drains: Dice.optional(),
  /** Feet straight away from the monster, or toward it. */
  push: z.int().optional(),
  pull: z.int().optional(),
  /** Feet straight up, where an `aloft` modifier keeps it (Loose Gravity; P38). */
  lifts: z.int().min(5).optional(),
  /** Rolls and Speed that change for the target, or for the monster itself, until `until`. */
  modifiers: z.array(ModifierSchema).default([]),
  own: z.array(ModifierSchema).default([]),
  /** The next attack roll against the target has Advantage; it can't regain Hit Points. */
  marks: z.array(z.enum(["advantage_against", "no_healing", "no_opportunity_attacks"])).default([]),
  /** Its `no_healing` counts only out of the water (Mucus Cloud). */
  dries: z.boolean().optional(),
  /** More damage, such as a charge's. */
  damage: z.array(MonsterDamageSchema).default([]),
  /** The target's Hit Point maximum drops by the damage taken: all of it, or of this type. */
  drains: z.union([z.literal("all"), z.enum(DAMAGE_TYPES)]).optional(),
  /** The monster regains as many Hit Points as the damage of this type that was dealt (Dace's Bite; P38). */
  feeds: z.enum(DAMAGE_TYPES).optional(),
  /** Only this part of it (half of Payment Due's; P38). */
  feeds_share: z.number().positive().optional(),
  /** Only the first hit in a turn brings it (the Blood Hawk Abbess's Talon Strike; P38). */
  once_a_turn: z.boolean().optional(),
  /** The target loses its Reaction, if it has one left (Remember; P38). */
  spends_reaction: z.boolean().optional(),
  /** The monster regains as many Hit Points as were drained. */
  heals: z.boolean().optional(),
  /** An ability score goes down, and at 0 the target dies (Shadow). */
  weakens: z.strictObject({ ability: z.enum(ABILITIES), dice: Dice }).optional(),
  /** The target drops to 0 Hit Points, is dead, or is Stable at 0. */
  kills: z.enum(["zero", "dead", "stable"]).optional(),
  /** A cursed creature that drops to 0 Hit Points becomes this monster, with 10 Hit Points. */
  becomes: z.string().optional(),
  /**
   * Its conditions don't depend on each other ("has the Blinded and Deafened conditions"), so a cure
   * for one leaves the others. Without it they are gone with the first ("while Poisoned, the target
   * has the Paralyzed condition").
   */
  apart: z.boolean().optional(),
  /** Its nonmagical armor takes a −1 penalty; `any`: armor, or else a weapon (Antennae). */
  corrodes: z.enum(["armor", "any"]).optional(),
  /**
   * A wound that rests don't heal until a Wisdom (Medicine) check of this DC treats it. It has a save
   * of its own under this name (Gray Wound; P38).
   */
  wounds: z.strictObject({ name: z.string(), dc: z.int() }).optional(),
  /** The target is on the monster's side while the first condition lasts (Dominate Mind). */
  controls: z.boolean().optional(),
  // P33, for legendary actions.
  /**
   * The target is on a harmless demiplane while the first condition lasts, and comes back in a
   * place that the monster chooses, within so many feet of the monster (Banish).
   */
  banishes: z.int().min(5).optional(),
  /** So many Exhaustion levels (Weight of Years). */
  exhausts: z.int().min(1).optional(),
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
  /** It has Grappled the target since before this turn (the Snow Swimmer's Swallow; P38). */
  held_before: z.boolean().optional(),
  /** Or it's Charmed by the monster's spell of this name, and so willing (a vampire's Bite; P32). */
  or_charmed: z.string().optional(),
  /** "each enemy": its own side is left out. */
  enemies: z.boolean().optional(),
  /** It doesn't have this trait (The Heart Answers: `attuned`; P38). */
  lacks: z.enum(["attuned"]).optional(),
  /** It isn't Deafened (Hum; P38). */
  hears: z.boolean().optional(),
  /** Up to so many of them (The Offer; P38). */
  count: z.int().min(2).optional(),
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
  /** The monster has room for so many at a time (Swallow). */
  holds: z.int().min(1).optional(),
  /** It wears or holds something nonmagical of metal (Antennae). */
  metal: z.boolean().optional(),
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
    /** From one tree to another, which it needn't see (the dryad's Tree Stride): the caller knows where they are. */
    trees: z.boolean().optional(),
    /** What a Fey Spirit does right after it (Summon Fey, P53): its mood. */
    then: z.enum(["fuming", "mirthful", "tricksy"]).optional(),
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
    /** With its Swim Speed, and only in the water (Bubble Dash, Aquatic Charge). */
    swims: z.boolean().optional(),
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
    actions: z.array(z.enum(["dash", "disengage", "hide"])),
    /** Its Multiattack has so many attacks more this turn. */
    attacks: z.int().min(1).optional(),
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
  /** It goes to the Ethereal Plane, or comes back, with this many willing creatures near it (P32). */
  z.strictObject({
    do: z.literal("ethereal"),
    /** It casts this spell for it, without components (the ghost's Etherealness). */
    spell: z.string().optional(),
    brings: z.strictObject({ count: z.int().min(1), feet: z.int() }).optional(),
  }),
  /**
   * Shape-Shift (P32): it takes one of these forms. The first is its true form. Abilities named
   * "(… Form Only)" are there in the forms whose `is` those words name.
   */
  z.strictObject({
    do: z.literal("shift"),
    forms: z
      .array(
        z.strictObject({
          is: z.string(),
          name: z.string(),
          /** Its size and Speeds in this form, when they aren't the stat block's. */
          size: z.string().optional(),
          speed: z.record(z.string(), z.int()).optional(),
          hover: z.boolean().optional(),
          /** A cloud of mist: no actions, in anyone's space, Resistance to all damage but sunlight's. */
          mist: z.boolean().optional(),
          /** It can't speak (the vampire's bat). */
          mute: z.boolean().optional(),
          /** The one a mimic lies in wait in, and the one to fight in (settings `mimic`, `shapes`). */
          starts: z.enum(["hiding", "fighting", "always"]).optional(),
        }),
      )
      .min(2),
    /** Once in its true form it stays in it for the rest of the fight (Unfold; P38). */
    stays: z.boolean().optional(),
    /** Not in sunlight or running water (the vampire). */
    dry: z.boolean().optional(),
  }),
  /** A creature rises from a corpse near it and fights for it (Create Specter; P32). */
  z.strictObject({
    do: z.literal("raise"),
    monster: z.string(),
    type: z.string(),
    feet: z.int(),
    /** The corpse has been dead for no longer than this many rounds. */
    rounds: z.int(),
    /** It has no more than so many of them at a time. */
    most: z.int().min(1),
    /** Whoever rises acts right after its turn, not on an Initiative of its own (The Dead Listen; P38). */
    follows: z.boolean().optional(),
  }),
  /** Trees near it rise and fight for it, with its own stat block (Animate Trees; P32). */
  z.strictObject({
    do: z.literal("animate"),
    count: z.int().min(1),
    feet: z.int(),
    /** They take root again when they are farther away from it than this. */
    leash: z.int(),
    abilities: z.partialRecord(z.enum(ABILITIES), z.int().min(1)),
  }),
  /** Temporary Hit Points and changed rolls for itself or a creature that sees or hears it. */
  z.strictObject({
    do: z.literal("bolster"),
    /** Without dice: just the number (Draconic Hide; P38). */
    temp_hp: z.strictObject({ dice: Dice.nullable(), bonus: z.int() }),
    modifiers: z.array(ModifierSchema),
    /** For itself or a creature within so many feet that it can see (Shimmering Shield; P33); 0: for itself alone. */
    feet: z.int().optional(),
    /** When it ends, if not at the start of the monster's next turn. */
    until: MonsterUntil.optional(),
  }),
  /** Magical Darkness around it while it concentrates (Darkness Aura). */
  z.strictObject({ do: z.literal("darkness"), size: z.int() }),
  /**
   * It binds a creature within 5 feet that has one of these conditions, with an ability check
   * against `dc` (Manacles; P38).
   */
  z.strictObject({
    do: z.literal("bind"),
    skill: z.enum(["sleight-of-hand"]),
    dc: z.int(),
    conditions: z.array(z.string()).min(1),
    sizes: z.array(z.string()).min(1),
    effect: MonsterEffectSchema,
  }),
  /**
   * One of these monsters on its side uses its Reaction to move up to its Speed or make one attack
   * (Command the Pack; P38). The caller makes the move or the attack. `called`: it only moves, toward
   * the one that calls, and without its Reaction (Call the Stalkers).
   */
  z.strictObject({
    do: z.literal("command"),
    /** Only these; without it anyone on its side, within `feet` feet, who isn't Deafened ("Earn Your Keep"). */
    monsters: z.array(z.string()).min(1).optional(),
    feet: z.int().min(5).optional(),
    /** The part of its Speed that the one who is told can move, if not all of it. */
    share: z.number().positive().optional(),
    /** So many of them, one after the other. */
    count: z.int().min(2).optional(),
    called: z.boolean().optional(),
  }),
  /** It goes into a magic item that a creature beside it carries (Nestle; P38). `dice`: a dispelling's Force damage. */
  z.strictObject({ do: z.literal("nestle"), dice: Dice }),
  /** A magic item beside it or around it doesn't work until its next turn, and loses a charge (Gnaw; P38). */
  z.strictObject({ do: z.literal("gnaw") }),
  /** Whoever uses the item that it is in saves, or has Disadvantage on the next attack with it (Prank; P38). */
  z.strictObject({ do: z.literal("prank"), ability: z.enum(ABILITIES), dc: z.int() }),
  /**
   * One of these appears within so many feet, fights for it, and takes its turns right after the
   * creature whose turn it is now, so at once (Chewers from the Wall, Split Cocoon; P38).
   */
  z.strictObject({ do: z.literal("summon"), monster: z.string(), feet: z.int().min(5) }),
  /**
   * It lets go of a wall at least `from` feet up and lands on a creature under it or beside the
   * wall, which costs it nothing (Drop from Above; P38). `effect` has the save.
   */
  z.strictObject({ do: z.literal("drop"), from: z.int().min(5), effect: MonsterEffectSchema }),
  /** A creature within so many feet that has 0 Hit Points becomes Stable (Mercy; P38). */
  z.strictObject({ do: z.literal("stabilize"), feet: z.int().min(5) }),
  /** A touch: it or a creature within 5 feet regains Hit Points, and these conditions end (Lay On Hands; P38). */
  z.strictObject({
    do: z.literal("mend"),
    hp: z.int().min(1),
    ends: z.array(z.string()).default([]),
    /** `hp` is a pool for the whole day, and ending a condition costs this much of it. */
    pool: z.strictObject({ ends: z.int().min(1) }).optional(),
  }),
  /** For ten minutes this attack of its hits more easily, and can deal this type (Sacred Weapon; P38). */
  z.strictObject({
    do: z.literal("hallow"),
    attack: z.string(),
    bonus: z.int().min(1),
    type: z.enum(DAMAGE_TYPES),
  }),
  /** One of these near it, on its side, takes this damage, and it regains as much (Drink; P38). */
  z.strictObject({
    do: z.literal("drink"),
    monsters: z.array(z.string()).min(1),
    feet: z.int().min(5),
    dice: Dice,
    type: z.enum(DAMAGE_TYPES),
  }),
  /** Temporary Hit Points for itself, and a spent use of one of its spells is back (A Pinch of Dust; P38). */
  z.strictObject({ do: z.literal("refresh"), temp_hp: z.int().min(1) }),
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
    ac: z.int().default(0),
    /** Only against an attacker it can see (Read the Blow; P38). */
    sees: z.boolean().optional(),
    /** The hit misses, whatever the roll was (Stutter; P38). */
    misses: z.boolean().optional(),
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
  // P38, for the creatures of Arbanis.
  /** An ally it sees within so many feet that misses with an attack roll makes it again. */
  z.strictObject({ to: z.literal("ally_miss"), within: z.int() }),
  /**
   * An ally it sees within `within` feet is hit: it moves up to `share` of its Speed there without
   * provoking anyone, and takes the hit instead when it gets within 5 feet (Into the Wind).
   */
  z.strictObject({ to: z.literal("ally_hit"), within: z.int(), share: z.number().nonnegative() }),
  /**
   * An ally within so many feet is hit: it adds this much to its AC against that attack. Only one of
   * `monsters` that hears it ("Hold"), or an ally that it sees hit by one of these `types` ("Behind You").
   */
  z.strictObject({
    to: z.literal("guards"),
    ac: z.int(),
    within: z.int().optional(),
    monsters: z.array(z.string()).min(1).optional(),
    types: z.array(z.string()).min(1).optional(),
    /** It is a Shield spell on someone else: the AC stays until the start of its caster's next turn. */
    lasts: z.boolean().optional(),
  }),
  /**
   * A creature it sees within so many feet, on its own side, fails a save against one of these
   * conditions, or against being moved (`moved`): it rolls again and uses the new roll (Nobody Is Forced).
   */
  z.strictObject({
    to: z.literal("ally_fails"),
    within: z.int(),
    against: z.array(z.string()).min(1),
  }),
  /**
   * An enemy within so many feet succeeds on a D20 Test, or only one that hits it (`hit`), and rolls
   * again, using the new roll. With a `save` it does only when it fails that (Are You Sure?).
   */
  z.strictObject({
    to: z.literal("rerolls"),
    within: z.int(),
    hit: z.boolean().optional(),
    hears: z.boolean().optional(),
    save: z.strictObject({ ability: z.enum(ABILITIES), dc: z.int() }).optional(),
  }),
  /** It is hit: an ally within so many feet is hit instead (Someone Else's Blood). */
  z.strictObject({ to: z.literal("passes_hit"), within: z.int() }),
  /** An ally it sees within `within` feet drops to 0 Hit Points: it moves up to its Speed toward whoever did it and makes one attack with `uses` (Answer for It). */
  z.strictObject({ to: z.literal("ally_drops"), within: z.int(), uses: z.string() }),
  /** Someone within so many feet is hurt: it takes all of that damage instead, down to 1 Hit Point (Take the Wound). */
  z.strictObject({ to: z.literal("wound"), within: z.int() }),
  /** Someone it sees within so many feet hurts someone else: its `save` for them, with as much damage as they dealt, up to `most` (Feel It). */
  z.strictObject({ to: z.literal("wounds"), within: z.int(), most: z.int() }),
  /**
   * An enemy it sees within `within` feet misses: one of its side with the ability `uses`, as near
   * to it, moves up to half its Speed toward that enemy and uses it, with a Reaction of its own.
   * The caller makes the move.
   */
  z.strictObject({ to: z.literal("miss"), within: z.int(), uses: z.string() }),
  /**
   * An enemy it sees moves to within `within` feet of it: one attack with `uses`, and on a hit its
   * Speed is 0 until the end of the turn (No Farther).
   */
  z.strictObject({ to: z.literal("enters"), within: z.int(), uses: z.string() }),
  /** It becomes Bloodied and isn't down: its own `save` for everyone near it (The Heart Answers). */
  z.strictObject({ to: z.literal("bloodied") }),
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
  z.strictObject({
    to: z.literal("struck"),
    uses: z.string(),
    /** `uses` is an attack, at whoever hit it from within its reach (Berserk Lashing; P53). */
    lashes: z.boolean().optional(),
  }),
  /**
   * In the water, when it takes damage or a creature ends its turn within `within` feet: ink fills
   * a Cube of `size` feet around it, and then it swims away (Ink Cloud). The caller makes the move.
   */
  z.strictObject({
    to: z.literal("inks"),
    when: z.enum(["damage", "turn_end"]),
    within: z.int().optional(),
    size: z.int(),
  }),
]);
export type MonsterReaction = z.infer<typeof MonsterReactionSchema>;

/**
 * A trait or action of a stat block. `text` is always the SRD's; `attack` (an attack roll) or
 * `save` (a saving throw effect, like a breath weapon) hold what combat can resolve.
 */
const MonsterActionObject = z.strictObject({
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
  /** Those uses are shared by every ability with this word: spell slots, one breath in two shapes (P38). */
  pool: z.string().optional(),
  /**
   * The spells it casts (SRD "Spellcasting"): the Spellcasting action's lists, an action that
   * casts one of a few spells, or a legendary action that uses Spellcasting.
   */
  casts: z
    .strictObject({
      ability: z.enum(ABILITIES),
      save_dc: z.int().nullable(),
      attack_bonus: z.int().nullable(),
      /** The ability modifier, when it is someone else's (Spell Storing; P32). */
      modifier: z.int().optional(),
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
      /** It casts two of them at once, and at least one is this spell (Hellfire Spellcasting; P32). */
      twice: z.string().optional(),
      /**
       * They are words and no magic: Counterspell can't stop them, Magic Resistance doesn't help, and
       * whoever can't hear them is no target (Weird Words; P38).
       */
      spoken: z.boolean().optional(),
      /** Its spells end when it starts or ends its turn in Bright Light (Phantasms; P32). */
      shuns_light: z.boolean().optional(),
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
      /** Only while it is Bloodied itself (Dace's Bite; P38). */
      when_bloodied: z.boolean().optional(),
      on_hit: z.array(MonsterEffectSchema).min(1).optional(),
      /** An attack roll of a spell, and no weapon, so no Opportunity Attack (our addition). */
      spell_attack: z.boolean().optional(),
    })
    .nullable()
    .default(null),
  save: z
    .strictObject({
      ability: z.enum(ABILITIES),
      /** Or this one, as the target chooses (Seize; P38). */
      or: z.enum(ABILITIES).optional(),
      dc: z.int(),
      /** A character with this rule, or a creature with this trait, has Advantage (Forget Me; P38). */
      eased_by: z.string().optional(),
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
      /** Its area stays while the monster concentrates, and whoever enters it saves (Create Whirlwind). */
      stays: z.boolean().optional(),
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
          /**
           * Or it goes under the snow to a free space, and the save is for each creature on the snow
           * within so many feet of where it bursts out (From Below; P38).
           */
          bursts: z.int().min(5).optional(),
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
   * starts its turn in its area, unless the monster is Incapacitated (Stench; P31, our addition);
   * or at the end of each of the monster's own turns, for everyone in its area (Mucus Cloud), or at
   * the start of them, for all but its summoner (an Aberrant Spirit's Whispering Aura; P53).
   */
  trigger: z
    .enum(["death", "turn_start", "own_turn_start", "own_turn_end"])
    .nullable()
    .default(null),
  /** Hit Points that each use costs it, after so many that are free (Failing Breath; P38). */
  costs_hp: z.strictObject({ hp: z.int().min(1), free: z.int().min(0).default(0) }).optional(),
  /** Never on two of its turns in a row (Failing Breath; P38). */
  rests: z.boolean().optional(),
  /** It can do this only at home, when the setting says that the fight is there (P38). */
  at_home: z.boolean().optional(),
  /** It only works while the monster is in the water (P31, our addition). */
  underwater: z.boolean().optional(),
  /** One of several that take turns: the `n`th use of the ability `of` (the Sphinx's Roar). */
  sequence: z.strictObject({ of: z.string(), n: z.int().min(1) }).optional(),
  /** What it does without a roll (P31, our addition). */
  deed: MonsterDeedSchema.optional(),
  // P33, our additions for legendary actions, which can do several things one after the other.
  /** Its `deed` comes after its spell or saving throw, not before (Cloaked Flight, Toxic Ink). */
  deed_last: z.boolean().optional(),
  /** Then it regains these Hit Points (Psychic Drain). */
  regains: Dice.optional(),
  /**
   * What happens to each creature within `feet` of it, or of the space that it has just left, with
   * no saving throw (Deathly Teleport, World-Shaking Movement).
   */
  wave: z
    .strictObject({
      feet: z.int().min(5),
      from: z.enum(["here", "left"]).default("here"),
      damage: z.array(MonsterDamageSchema).default([]),
      effects: z.array(MonsterEffectSchema).default([]),
      breaks_concentration: z.boolean().optional(),
    })
    .optional(),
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
   * ones), or against a creature that doesn't have all its Hit Points (Blood Frenzy), or one that
   * has damaged it or an ally since the start of its last turn (`avenges`; P38).
   */
  attack_advantage: z
    .enum(["bloodied", "bloodied_melee", "target_damaged", "avenges"])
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
    .strictObject({
      amount: z.int().min(1),
      stopped_by: z.array(z.enum(DAMAGE_TYPES)),
      /** "if it has at least 1 Hit Point": at 0 it dies like anyone else (Oni; our addition). */
      needs_life: z.boolean().optional(),
    })
    .nullable()
    .default(null),
  // --- moving, light and touch (P30; our additions, used by rules/traits.ts) ---
  /**
   * Disadvantage on these rolls while it's in sunlight, or in Bright Light, and the Radiant damage
   * it takes when it starts its turn there (Sunlight Sensitivity, Light Sensitivity, Sunlight).
   */
  light_weakness: z
    .strictObject({
      light: z.enum(["sunlight", "bright"]),
      rolls: z.array(z.enum(["attack", "save", "check"])).min(1),
      damage: z.int().min(1).optional(),
    })
    .optional(),
  /** Acid damage when it ends its turn in running water (Running Water). */
  running_water: z.int().min(1).optional(),
  /** A Piercing weapon driven into its heart while it's Incapacitated destroys it. */
  stake: z.boolean().optional(),
  /**
   * It can stop in the space of `all` creatures or of its `enemies` (Air Form, Water Form); a
   * `swarm` can, and others can stop in its space (Swarm).
   */
  shares_space: z.enum(["all", "enemies", "swarm"]).optional(),
  /** It goes through a gap of an inch, so its own size doesn't stop it (Amorphous). */
  flows: z.boolean().optional(),
  /** Creatures and objects are Difficult Terrain to it; Force damage inside an object. */
  incorporeal: z.strictObject({ dice: Dice }).optional(),
  /** It burrows through solid rock, at this share of its Burrow Speed (Tunneler, Earth Glide). */
  burrows_rock: z.enum(["half", "full"]).optional(),
  /** Webs don't slow or hold it (Web Walker). */
  web_walker: z.boolean().optional(),
  /** Ice isn't Difficult Terrain to it (Ice Walk). */
  ice_walk: z.boolean().optional(),
  /** It clings to walls, so that it can stop partway up one (Spider Climb). */
  clings: z.boolean().optional(),
  /** It climbs or flies at this Speed, by the setting `insects` ("GM's choice"). */
  climbs_or_flies: z.int().min(5).optional(),
  /** Moving a creature it has Grappled costs nothing extra (Abduct). */
  light_drag: z.boolean().optional(),
  /**
   * How many feet it jumps, `long` and `high`, after a run of at least `run` feet; or its jumps
   * go by its Dexterity (Standing Leap, Running Leap, Jumper).
   */
  leap: z
    .strictObject({
      long: z.int().min(5).optional(),
      high: z.int().min(5).optional(),
      run: z.int().min(0).default(0),
      by_dexterity: z.boolean().optional(),
    })
    .optional(),
  /** Damage to a creature the first time in a turn that it enters that creature's space. */
  entering: z.strictObject({ dice: Dice, type: z.enum(DAMAGE_TYPES) }).optional(),
  /** Damage to it for every 5 feet it moves in water (Water Susceptibility). */
  harmed_by_water: z.strictObject({ dice: Dice, type: z.enum(DAMAGE_TYPES) }).optional(),
  /**
   * Nonmagical weapons that hurt it corrode; `damage` is for whoever hits it with a melee attack
   * roll (Corrosive Form).
   */
  corrodes: z
    .strictObject({
      damage: z.strictObject({ dice: Dice, type: z.enum(DAMAGE_TYPES) }).optional(),
    })
    .optional(),
  /** Damage to whoever hits it with a melee attack roll (a Construct Spirit's Heated Body; P53). */
  scorches: z.strictObject({ dice: Dice, type: z.enum(DAMAGE_TYPES) }).optional(),
  /** …and whoever starts its turn Grappled by it (Heated Body of a Construct Spirit; P53). */
  scorches_held: z.boolean().optional(),
  /** Damage at the start of its turns to whoever it grapples or is grappled by (Barbed Hide). */
  barbed: z.strictObject({ dice: Dice, type: z.enum(DAMAGE_TYPES) }).optional(),
  /** Bloodied at the start of its turn, it goes berserk on a 6 on 1d6 (Berserk). */
  berserk: z.boolean().optional(),
  // P32.
  /** A spell of this level or lower can be stored in it before a fight (Spell Storing). */
  stores: z.int().min(0).max(9).optional(),
  /** At 0 Hit Points it becomes mist and gets away, unless it can't shape-shift (Misty Escape). */
  escapes: z.boolean().optional(),
  /** Damage of this type gives it Disadvantage on attack rolls and checks (Aversion to Fire). */
  averse_to: z.enum(DAMAGE_TYPES).optional(),
  /** Damage of this type slows it by so many feet (Freeze). */
  slowed_by: z.strictObject({ type: z.enum(DAMAGE_TYPES), feet: z.int().min(5) }).optional(),
  /** Damage of this type, or being underwater, keeps it from using this ability until the end of its next turn (Doused; P38). */
  doused_by: z.strictObject({ type: z.enum(DAMAGE_TYPES), ability: z.string() }).optional(),
  /**
   * The first damage of one of these types breaks something of its body: its `save` hits everyone
   * near it, and its attack `attack` no longer deals damage of the type `loses` (Glass Antlers; P38).
   * What it is `charged` with is lost as well.
   */
  shatters: z
    .strictObject({
      types: z.array(z.enum(DAMAGE_TYPES)).min(1),
      attack: z.string().optional(),
      loses: z.enum(DAMAGE_TYPES).optional(),
    })
    .optional(),
  /**
   * It moves under the snow with its Burrow Speed: any ground but ice, water or a map whose floor is
   * rock. There nobody sees it and it has Three-Quarters Cover, until it attacks (Under the Snow; P38).
   */
  under_snow: z.boolean().optional(),
  /**
   * Beyond its Blindsight it senses only creatures on snow within so many feet, and none that has
   * neither moved nor acted since the start of its own last turn (Feels Footsteps; P38).
   */
  feels: z.int().min(5).optional(),
  /**
   * To the spells that Weird Words cast it is a Humanoid, with Disadvantage on its saves, and
   * Vulnerable to this type of damage from them (P38).
   */
  worded: z.enum(DAMAGE_TYPES).optional(),
  /**
   * It senses vibration: whoever stays completely still it notices only within so many feet, whatever
   * its other senses are (The Humming; P38). Not someone who hums along with it, by the setting.
   */
  senses_moving: z.int().min(5).optional(),
  /**
   * Those that a setting names have Disadvantage on their saves: in any stage of the hum (Hum), or
   * marked before the fight (the Old Vampire; P38).
   */
  preys: z.enum(["dreaming", "marked"]).optional(),
  /** Once per turn, a hit of its deals this much more damage (Charged; P38). */
  charged: z.strictObject({ dice: Dice, type: z.enum(DAMAGE_TYPES) }).optional(),
  /** Its `save`, at the end of its turn, is for one enemy, with damage of one of these types at random (Spell-Flowers; P38). */
  flowers: z.array(z.enum(DAMAGE_TYPES)).min(1).optional(),
  /** Whoever hits it with a melee attack roll makes its `save` (Quicksilver; P38). */
  startles: z.boolean().optional(),
  /** There is no sound within so many feet of it, as in the Silence spell (Hollow; P38). */
  hushed: z.int().min(5).optional(),
  /** A creature with this trait on its side that sees someone tells it where they are (Of One Mind; P38). */
  one_mind: z.boolean().optional(),
  /** Advantage on saves against spells and abilities of creatures of these types (Tomb Knight; P38). */
  saves_from: z.array(z.string()).min(1).optional(),
  /** It doesn't sleep, or magic can't put it to sleep (P38). */
  sleepless: z.boolean().optional(),
  /** So many Reactions more in a round, one in a turn at most (P38). */
  more_reactions: z.int().min(1).optional(),
  /** So many d20s rolled before the fight, to replace a roll with, one in a turn (Prescience; P38). */
  foresees: z.int().min(1).optional(),
  /** The Heart Answers does nothing to it (P38). */
  attuned: z.boolean().optional(),
  /**
   * When it dies, whoever is `attuned` within so many feet can't use this ability for so many rounds,
   * and has Disadvantage on attack rolls until the end of its next turn (When It Dies; P38).
   */
  dims: z
    .strictObject({ feet: z.int().min(5), ability: z.string(), rounds: z.int().min(1) })
    .optional(),
  /**
   * It drops to 1 Hit Point instead of 0, once a day, unless it is killed outright, and each of
   * these monsters on its side that sees it gains Temporary Hit Points (Last Stand; P38).
   */
  last_stand: z
    .strictObject({ monsters: z.array(z.string()).min(1), temp_hp: z.int().min(1) })
    .optional(),
  /** A 1 on the d20 of its attack rolls, checks and saves is rolled again (Lucky; P38). */
  lucky: z.boolean().optional(),
  /** Advantage on saves to keep Concentration (Long Practice; P38). */
  focused: z.boolean().optional(),
  /**
   * Once per turn, more damage to a creature that another one of these monsters on its side has hit
   * since the end of its own last turn (Fight as One; P38).
   */
  together: z.strictObject({ dice: Dice, type: z.enum(DAMAGE_TYPES) }).optional(),
  /**
   * It attacks nobody who has sworn before the fight to leave, unless they break their word by
   * attacking or hurting its side. Then it has Advantage against them (At Their Word; P38).
   */
  honors: z.boolean().optional(),
  /**
   * Within so many feet of where it began the fight nothing moves it or knocks it Prone, and an enemy
   * in its reach that goes nearer to that spot provokes an Opportunity Attack (P38).
   */
  stands_guard: z.int().min(5).optional(),
  /** Being Frightened doesn't keep it from going nearer (P38). */
  undaunted: z.boolean().optional(),
  /** Its save does nothing to those who aren't fooled, by the setting (False Face; P38). */
  feigns: z.boolean().optional(),
  /** Away from home its damage of one type is of another, by the setting (Undead Champion; P38). */
  estranged: z.strictObject({ from: z.enum(DAMAGE_TYPES), to: z.enum(DAMAGE_TYPES) }).optional(),
  /** What the settings can take from it: a trait that heals it, dice of an attack, its face (P38). */
  weakening: z
    .strictObject({
      heals: z.string(),
      attack: z.string(),
      average: z.int(),
      dice: Dice,
      face: z.string(),
    })
    .optional(),
  /** Fog and smoke don't block its sight within so many feet (Knows the Fog; P38). */
  fog_sight: z.int().min(5).optional(),
  /** Its allies within so many feet add this to their saves; its own have it (Aura of Protection; P38). */
  save_aura: z.strictObject({ feet: z.int().min(5), bonus: z.int().min(1) }).optional(),
  /**
   * An enemy that knows its secret can use an action against it from so many feet, up to `times` in a
   * fight, and it saves without Legendary Resistance or loses its spells and Legendary Actions until
   * the end of its next turn. Only with the setting for it (Weak Spot; P38).
   */
  weak_spot: z
    .strictObject({ ability: z.enum(ABILITIES), dc: z.int(), feet: z.int(), times: z.int().min(1) })
    .optional(),
  /**
   * After Dash or Disengage as its Bonus Action: one such attack against a creature that it has moved
   * so many feet straight toward this turn (Stoop; P38).
   */
  stoops: z.strictObject({ attack: z.string(), feet: z.int().min(5) }).optional(),
  /** Attack rolls against it have Advantage while it is Bloodied (Bloodied Hand; P38). */
  bloodied_open: z.boolean().optional(),
  /**
   * It is upset once it is Bloodied, or sees another one with this trait hurt. Then it saves against
   * this DC whenever its Reaction could be used, or has to use it (Can't Stop; P38).
   */
  upsets: z.strictObject({ dc: z.int(), calm: z.int() }).optional(),
  /**
   * In a magic item at the start of its turn, with a rarer one within so many feet, it saves (Wisdom)
   * or comes out to look. It can't go into an item so close to a creature with one of these names
   * (Easily Tempted; P38).
   */
  tempted: z
    .strictObject({ dc: z.int(), feet: z.int().min(5), shuns: z.array(z.string()).min(1) })
    .optional(),
  /** Nobody else's side pushes or pulls it (Not to Be Moved; P38). */
  immovable: z.boolean().optional(),
  /** Advantage on saves against any spell that it has been a target of already (Not Twice; P38). */
  wary: z.boolean().optional(),
  /** Immune to these conditions while an ally with this stat block is still up (Hive Mind; P38). */
  hive: z.strictObject({ monster: z.string(), conditions: z.array(z.string()).min(1) }).optional(),
  /** The ground in an Emanation of so many feet is Difficult Terrain (Aberrant Ground). */
  rough_ground: z.int().min(5).optional(),
  /** Attack rolls against it have Disadvantage unless it's Incapacitated (Blurred Form); `dim`: in Dim Light (No Shadow; P38). */
  blurred: z.union([z.boolean(), z.literal("dim")]).optional(),
  /** `blurred` stops while it is underwater (Never Quite There; P38). */
  washes_off: z.boolean().optional(),
  /**
   * Advantage on saves against these conditions while an ally is within so many feet, or while it
   * sees its company's `banner`, which the setting of that name says (P38).
   */
  save_against: z
    .strictObject({
      conditions: z.array(z.string()).min(1),
      ally_within: z.int().min(5).optional(),
      banner: z.boolean().optional(),
      /**
       * Its allies have it too within so many feet, or anywhere (0), while it isn't Incapacitated;
       * `heeded`: those who see or hear it (The Steward's Word).
       */
      shares: z.int().min(0).optional(),
      heeded: z.boolean().optional(),
      /** Only its allies have it, not itself. */
      others: z.boolean().optional(),
    })
    .optional(),
  /**
   * Once half of its kind on its side is out of the fight, it saves at the start of each of its
   * turns, and flees for good on a failure (Desperate; P38).
   */
  breaks: z.strictObject({ ability: z.enum(ABILITIES), dc: z.int() }).optional(),
  /** Difficult Terrain ends its charge, and standing up takes its action (Easily Stopped; P38). */
  easily_stopped: z.boolean().optional(),
  /** A condition it always has (Invisibility). */
  always_has: z.string().optional(),
  /** It has a Reaction on every turn (Reactive). */
  reactive: z.boolean().optional(),
  /** Its saves against magic succeed and spell attacks miss it (Greater Magic Resistance). */
  magic_proof: z.boolean().optional(),
  /** Vulnerable to this type from weapons wielded by creatures under this spell (Rakshasa). */
  opened_by: z.strictObject({ type: z.enum(DAMAGE_TYPES), spell: z.string() }).optional(),
  /** Half the damage of whoever wears its amulet, within so many feet, goes to it (Bound). */
  bound: z.int().min(5).optional(),
  /** Whoever touches it while it's an object sticks to it: Grappled, with this escape DC. */
  adhesive: z.int().optional(),
  /**
   * Its data is written for this type of damage, which the setting `origin` can change. It has
   * Resistance to it.
   */
  origin: z.enum(DAMAGE_TYPES).optional(),
});
export interface MonsterAction extends z.infer<typeof MonsterActionObject> {}
interface MonsterActionInput extends z.input<typeof MonsterActionObject> {}
/** Typed by name: a stat block has five lists of them, too long for the compiler to write out (TS7056). */
export const MonsterActionSchema: z.ZodType<MonsterAction, MonsterActionInput> =
  MonsterActionObject;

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
  /** The SRD creature that a template changed (P38): what it had before works as it does there. */
  made_from: z.string().optional(),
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
  /** What it counts as when a fight is judged, and until when (Mirror-Jaguar; P38). It changes nothing else. */
  counts_as: z.strictObject({ cr: z.string(), xp: z.int(), until: z.string() }).optional(),
  proficiency_bonus: z.int(),
  /** It was made from a character of this level, whose Proficiency Bonus it has (P38). */
  as_level: z.int().min(1).max(20).optional(),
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
    .strictObject({
      uses: z.int().min(0),
      in_lair: z.int().min(1).nullable().default(null),
      /** Hit Points that each use costs it (Dying Elder Dragon; P38). */
      hp: z.int().min(1).optional(),
    })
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
  /** A choice that isn't made is the same as another one (`{breath: resistance}`; P24). */
  same_as: z.record(z.string(), z.string()).optional(),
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

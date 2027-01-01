/**
 * Compute the derived character sheet from a (possibly partial) build, at any level.
 *
 * Derived values are never stored; they are recomputed from the build every time. Each
 * headline number keeps its list of contributions so a UI can explain it
 * ("AC 17 = 16 Chain Mail + 1 Defense"). The sheet is plain JSON-serializable data.
 */

import { type Catalog, lookup } from "../content/catalog";
import type { CharacterBuild } from "../models/build";
import {
  ABILITIES,
  ABILITY_NAMES,
  type Ability,
  type AdvantageTarget,
  type ArmorDef,
  type Charm,
  type DamageRider,
  type Effect,
  type EffectCondition,
  type EffectOp,
  type EffectTarget,
  type FeatureActionDef,
  type FeatureRule,
  type ItemHit,
  type MagicItemDef,
  type MonsterDef,
  type MonsterEffect,
  type ResourceDef,
  type Size,
  SKILL_ABILITY,
  SKILLS,
  type Skill,
  type SpellArea,
  type SpellDamage,
  type SummonOverrides,
  type SummonSpec,
  type WeaponDef,
} from "../models/content";
import { MAX_ATTUNED } from "../models/state";
import { finalScores } from "./ability-scores";
import { type ActiveSource, type Resolution, resolve } from "./build-resolution";
import { type DamagePart, formatDamage } from "./damage";
import { abilityModifier, proficiencyBonus } from "./dice";
import { changedWeapon, itemGrants, withAmmunition, withItemHits } from "./items";
import { formSize, knownForms, senseFeet } from "./shapes";
import type { SummonVars } from "./summons";
import { isMonkWeapon, isWeaponProficient, parseRange } from "./weapons";

export interface Contribution {
  readonly source: string;
  readonly value: number;
}

/** A number together with where it comes from. */
export interface Stat {
  readonly total: number;
  readonly parts: readonly Contribution[];
}

export interface SkillLine {
  readonly skill: Skill;
  readonly ability: Ability;
  readonly modifier: number;
  readonly proficient_from: string | null;
  /** Proficiency Bonus counted twice. */
  readonly expertise: boolean;
}

export interface SaveLine {
  readonly modifier: number;
  readonly proficient: boolean;
}

/** An optional rider on an attack line (Sneak Attack, Divine Strike): `makeAttack` applies it. */
export interface AttackRider {
  readonly id: string;
  readonly name: string;
  readonly dice: string | null;
  readonly bonus: number;
  /** The damage type, or the types to choose from. */
  readonly type: string | readonly string[];
  readonly once_per_turn: boolean;
  /** Only on the attacker's own turns (Divine Strike). */
  readonly own_turn?: boolean;
  readonly requires: "advantage_or_ally" | "target_damaged" | null;
}

export interface AttackLine {
  readonly name: string;
  /** Only when a feature gives it (the Archer of a Starry Form; P53, our addition). */
  readonly granted_only?: true;
  // P31, our additions, from a monster's stat block (`MonsterActionSchema.attack`).
  readonly charge?: number;
  readonly advantage?: "grappled" | "damaged" | "first_round";
  readonly spares_held?: boolean;
  /** Only while it is Bloodied itself (P38). */
  readonly when_bloodied?: boolean;
  readonly busy?: { readonly label: string; readonly others: boolean };
  readonly brings?: readonly MonsterEffect[];
  readonly kind: "melee" | "ranged";
  /** The ability the attack uses (`null` for a monster's attack, which doesn't say). */
  readonly ability: Ability | null;
  /** A weapon attack (not an Unarmed Strike). */
  readonly weapon: boolean;
  /** An Unarmed Strike under a name of its own (the half-lamp's Bite; our addition). */
  readonly unarmed?: true;
  readonly properties: readonly string[];
  /** Extra damage you can add on a hit (automatic riders are already in `damage_parts`). */
  readonly riders: readonly AttackRider[];
  readonly attack_bonus: number;
  /** For display: `1d8+3`, or `1d8+3 (1d10+3 two-handed)` for a Versatile weapon. */
  readonly damage: string;
  readonly damage_type: string;
  /** The damage on a hit, ready to roll (`rollDamage`). */
  readonly damage_parts: readonly DamagePart[];
  /** A Versatile weapon's damage when used with two hands. */
  readonly two_handed_damage_parts: readonly DamagePart[] | null;
  /**
   * A Light weapon's damage for the Light property's extra attack: no positive ability modifier,
   * unless the Two-Weapon Fighting feat adds it back. `null` for other attacks.
   */
  readonly light_extra_damage_parts: readonly DamagePart[] | null;
  /** The Cleave mastery's attack damage: no positive ability modifier. `null` without Cleave. */
  readonly cleave_damage_parts: readonly DamagePart[] | null;
  readonly mastery: string | null;
  readonly notes: readonly string[];
  /** A melee attack's reach in feet (5; 10 with the Reach property); `null` for a ranged one. */
  readonly reach: number | null;
  /** Normal and long range in feet: a ranged or thrown weapon, a monster's ranged attack. */
  readonly range: { readonly normal: number; readonly long: number } | null;
  /** A Heavy weapon whose user has less than 13 in this ability: Disadvantage (SRD p. 89). */
  readonly too_heavy?: Ability;
  /** Advantage, and more damage, against creatures its summoner has cursed (Ill-Wishing). */
  readonly hunts_cursed?: boolean;
  // Our additions, for magic weapons (P45): the inventory entries of the weapon and of the magic
  // ammunition, and what a hit does besides damage.
  readonly item?: string;
  readonly ammunition?: string;
  /** The kind of weapon (`longsword`). */
  readonly base?: string;
  readonly on_hit?: readonly ItemHit[];
  readonly ignores_resistance?: boolean;
  /** Throwing it takes one of the weapon's charges. */
  readonly throw_charge?: boolean;
  /** It is back in hand right after a throw (our addition). */
  readonly returns?: boolean;
  /** One attack with it can be a Bonus Action, against a creature this many feet away. */
  readonly bonus_attack?: number;
  /** A spell attack of a creature's own, such as Ill-Wishing (our addition). */
  readonly spell_attack?: boolean;
  /** A Monk weapon: Simple Melee, or Martial Melee with the Light property (p. 50). */
  readonly monk_weapon?: boolean;
  /** Pact of the Blade (SRD p. 74; P26): bonded/conjured pact weapon. */
  readonly pact_weapon?: boolean;
  /** Made with a magic weapon, which acid doesn't corrode. */
  readonly magical?: boolean;
}

/** A feature used in a turn, with its numbers worked out for the character. */
export interface FeatureActionLine {
  readonly key: string;
  readonly name: string;
  readonly economy:
    | "action"
    | "bonus_action"
    | "reaction"
    | "free"
    | "attack"
    | "before_fight"
    | "initiative";
  // Our additions, for the martial classes: `FeatureActionSchema` says what they mean. Toggles and
  // limited uses are given by their keys.
  readonly activates: string | null;
  readonly while_active: string | null;
  readonly first_attack: boolean;
  readonly turn_start: boolean;
  readonly restores: {
    readonly key: string;
    readonly up_to: number | null;
    readonly amount?: number | null;
    readonly for_slot: boolean;
    readonly slot_from?: number;
    readonly for_pact_slot?: boolean;
  } | null;
  // Our additions, for the Bard and the Warlock (P26).
  readonly binds_blade?: boolean;
  readonly eldritch_smite?: boolean;
  readonly lifedrinker?: boolean;
  readonly hurls_through_hell?: boolean;
  readonly magical_cunning?: boolean;
  readonly protects?: boolean;
  readonly commands_familiar?: "attack" | "bonus" | null;
  readonly temp_hp: { readonly dice: string; readonly bonus: number; readonly min: number } | null;
  readonly doubles_jump: boolean;
  readonly carries: boolean;
  readonly steadies: boolean;
  readonly vibrations: "sets" | "ends" | null;
  readonly after_hit_with: "unarmed" | "monk" | "pact" | null;
  readonly teleports: number | null;
  readonly vanishes: boolean;
  // Our additions, for the Druid and the Ranger.
  readonly limited_by: string | null;
  readonly veils: boolean;
  readonly spreads_mark: boolean;
  readonly shelters: { readonly size: number; readonly moves: number } | null;
  /** The limited use it spends (`fighter:second-wind`), if any. */
  readonly uses: string | null;
  readonly cost: number;
  readonly pool: boolean;
  /**
   * Spell slots and its uses exchanged (Font of Magic): `costs[level - 1]` uses for a slot of that
   * level, `null` before the class level it needs.
   */
  readonly slot_exchange: {
    readonly direction: "to_uses" | "to_slot";
    readonly costs: readonly (number | null)[];
  } | null;
  readonly target: "self" | "creature" | "other";
  readonly heal: {
    readonly dice: string | null;
    readonly bonus: number;
    readonly pooled: boolean;
  } | null;
  /** Hit Points it divides among Bloodied creatures (Preserve Life). */
  readonly shares: number | null;
  readonly extra_action: boolean;
  readonly also: readonly ("dash" | "disengage" | "dodge")[];
  readonly attacks: { readonly attack: string; readonly count: number } | null;
  readonly after_hit: boolean;
  /** Right after its user's reaction took an attack's damage to 0 (Deflect Attacks' redirect). */
  readonly after_damage_reduced: boolean;
  readonly once_per_turn: boolean;
  readonly save: {
    readonly ability: Ability;
    readonly dc: number;
    readonly conditions: readonly string[];
    readonly rounds: number | null;
    readonly ends_on: readonly ("damage" | "source_incapacitated")[];
    /** Damage on a failed save, at the class level: dice + bonus, of one of `types`. */
    readonly damage: {
      readonly dice: string;
      readonly bonus: number;
      readonly types: readonly string[];
      readonly half: boolean;
    } | null;
    readonly on_success: readonly ("speed_halved" | "advantage_against")[];
    /** A witch's curse: `FeatureActionSchema` says what that means. */
    readonly curse: boolean;
    readonly until_its_turn: boolean;
    readonly until_its_turn_ends?: true;
    readonly dazes?: boolean;
    readonly repeats: boolean;
  } | null;
  /** It marks its target for `fate` (Marked Fate). */
  readonly marks_fate: boolean;
  readonly per_turn?: number;
  readonly charm?: Charm;
  readonly recalls?: true;
  readonly cauldron?: "boil_over" | "transmute" | "share";
  readonly needs_sight: boolean;
  /** The limited use it can spend instead of the Reaction, against a creature so marked. */
  readonly fate: string | null;
  readonly range: number | null;
  /** The area its save falls on, starting at its user (Breath Weapon). */
  readonly area: SpellArea | null;
  readonly many: boolean;
  /** Those creatures are the ones in an Emanation of `range` feet (ours). */
  readonly emanates?: true;
  /** P22 (`FeatureActionSchema` says what they mean); `most` as a number. */
  readonly most?: number;
  readonly sees?: boolean;
  readonly hallows?: boolean;
  /** What it does is in `services/subclasses.ts` (P50 to P53). */
  readonly subclass?: NonNullable<FeatureActionDef["subclass"]>;
  readonly presents?: boolean;
  readonly slot_restores?: number;
  readonly slot_or_higher?: boolean;
  readonly creature_types: readonly string[];
  readonly removes: readonly string[];
  /** The damage its reaction takes off an attack that hits (Deflect Attacks). */
  readonly reduces_attack_damage: {
    readonly dice: string;
    readonly bonus: number;
    readonly types: readonly string[];
  } | null;
  /** The die it gives (8 for a d8). */
  readonly inspiration_die: number | null;
  readonly halves_attack_damage: boolean;
  /**
   * A spell it casts without a spell slot, spending its uses (Wild Companion: Find Familiar),
   * and changes to what that spell brings.
   */
  readonly cast: {
    readonly spell: string;
    readonly summon: SummonOverrides | null;
  } | null;
  /** Creatures it brings itself, and the values their stat blocks are made with. */
  readonly summon: { readonly spec: SummonSpec; readonly vars: SummonVars } | null;
  /** A reaction to another creature's d20 roll (Cutting Words), at this level. */
  readonly modifies_roll: {
    readonly rolls: readonly ("attack" | "save" | "check" | "damage")[];
    readonly when: "before" | "success" | "failure";
    /** 0: it doesn't change the total (Advantage, or a number in place of the d20). */
    readonly sign: 1 | -1 | 0;
    /** Before the roll: what it gives it. */
    readonly mode: "advantage" | "disadvantage" | "normal" | null;
    readonly replaces: boolean;
    /** Attack rolls aimed at anyone, at the reactor, or at the reactor or an ally. */
    readonly against: "any" | "you" | "ally";
    /** The reactor must see the creature. */
    readonly sees: boolean;
    /** The attacker rerolls a hit's d20 and the lower counts (Hagstone), instead of a change. */
    readonly reroll: boolean;
    /** The saver rerolls a failed save with Advantage (Countercharm, SRD p. 33; P26). */
    readonly reroll_advantage?: boolean;
    /** Only saves against an effect applying one of these conditions (Countercharm; P26). */
    readonly conditions?: readonly string[];
    /** The reactor can also react to its own roll (Countercharm; P26). */
    readonly self_ok?: boolean;
    /** Never on its own roll (Bend Luck; P53). */
    readonly others_only?: boolean;
    /** The die rolled (8 for a d8), or `null`. */
    readonly die: number | null;
    /** How many of them (our addition). */
    readonly dice: number;
    readonly bonus: number;
    readonly who: "any" | "ally" | "enemy";
    /** It takes no Reaction on its user's own roll (Guided Strike). */
    readonly own_roll_free: boolean;
  } | null;
}

export interface ClassLine {
  readonly class_id: string;
  readonly name: string;
  readonly level: number;
  readonly subclass: string | null;
  readonly hit_die: number;
}

/** A class table column at the character's level in that class (Rages 3, Sneak Attack 2d6). */
export interface ResourceLine {
  readonly class_id: string;
  readonly name: string;
  readonly value: number | string;
}

/** A feature or trait, with where and when it was gained. */
export interface TraitLine {
  readonly name: string;
  readonly text: string;
  readonly source: string;
  /** Character level at which it was gained. */
  readonly level: number;
}

/** A limited-use feature, with its maximum at the character's current level. */
export interface UsesLine {
  /** Stable key: `<class>:<id>` for class features, `<source key>:<id>` otherwise. */
  readonly key: string;
  readonly name: string;
  readonly max: number;
  readonly recharge: "short" | "long";
  readonly short_rest_regain: number | null;
  /** The spells one use casts without a slot (Divine Intervention; P22). */
  readonly casts?: ResourceDef["casts"];
  readonly long_rest_regain: number | null;
}

/** An item the character carries (play state), resolved against the catalog. */
export interface CarriedItem {
  /** Inventory entry id. */
  readonly id: string;
  readonly name: string;
  /** The mundane weapon, armor or gear this item is (or is a magic version of). */
  readonly base: string | null;
  readonly magic: MagicItemDef | null;
  readonly qty: number;
  readonly equipped: boolean;
  /** Its magic applies: worn or held (or carried, for some), and attuned if it must be. */
  readonly active: boolean;
  readonly attuned: boolean;
  /** It isn't in its holder's hands: planted in the ground, or a snake (P46; our addition). */
  readonly away?: boolean;
  readonly variant: string | null;
  /** Knots tied in its cord (our addition). */
  readonly knots?: number;
  /** Charges it has left; `null` without any. */
  readonly charges_left?: number | null;
}

/** What play state changes on the sheet: carried items, conditions, Exhaustion. */
/** A feature switched on in play (Rage). */
export interface ToggleLine {
  readonly key: string;
  readonly name: string;
  /** The limited use spent to switch it on (`barbarian:rage`). */
  readonly uses: string | null;
  readonly active: boolean;
  /** Why it can't be active now (`wearing_heavy_armor`), if so. */
  readonly blocked: string | null;
  readonly ends_on: readonly string[];
  readonly no_spells: boolean;
  /** In an encounter: ends at the end of a turn it wasn't extended in (Rage). */
  readonly extends_each_turn: boolean;
  /** In an encounter, it ends at the start of your next turn (Reckless Attack). */
  readonly ends_at_turn_start: boolean;
  /** In an encounter, it lasts at most this many rounds. */
  readonly rounds: number | null;
}

export interface PlayContext {
  readonly items: readonly CarriedItem[];
  /** Keys of the toggles switched on (`barbarian:rage`). */
  readonly active?: ReadonlySet<string>;
  /** Active condition ids, including implied ones (Unconscious → Prone, Incapacitated). */
  readonly conditions: ReadonlySet<string>;
  readonly exhaustion: number;
  /** What its ability scores lost (P31, our addition). */
  readonly ability_lost?: Partial<Record<Ability, number>>;
  /** Spells on it that last for hours (Mage Armor, Aid). */
  readonly lasting?: readonly {
    readonly spell: string;
    readonly slot_level: number;
    readonly rolled?: number;
  }[];
  /** It holds a weapon that isn't a Monk weapon (our addition). */
  readonly other_weapon?: boolean;
  /** Pact of the Blade (SRD p. 74; P26): conjured weapon or bonded carried item. */
  readonly pact_weapon?: { readonly weapon: string; readonly item: string | null } | null;
  /**
   * The Wild Shape form it is in, with the form's attacks, and where its own skills and saving
   * throw proficiencies come from (`wildShapeSheet`).
   */
  readonly shape?: {
    readonly form: MonsterDef;
    readonly attacks: readonly AttackLine[];
    readonly own: Resolution;
  };
}

export interface DerivedSheet {
  /** Total character level. */
  readonly level: number;
  readonly classes: readonly ClassLine[];
  readonly scores: Readonly<Record<Ability, number>>;
  readonly modifiers: Readonly<Record<Ability, number>>;
  readonly scores_complete: boolean;
  readonly proficiency_bonus: number;
  readonly max_hp: Stat | null;
  /** Hit Dice pools: die size → count, e.g. `{ "10": 3, "8": 2 }`. */
  readonly hit_dice: Readonly<Record<string, number>>;
  readonly armor_class: Stat;
  readonly armor_worn: string | null;
  /** The Light, Medium or Heavy armor it wears without training (SRD p. 92), if any. */
  readonly untrained_armor: string | null;
  readonly initiative: Stat;
  readonly speed: Stat;
  /** Climb, Fly and Swim Speeds in feet; 0 without one (our addition). Only a form can burrow. */
  readonly special_speeds: Readonly<Record<"climb" | "fly" | "swim", number>> & {
    readonly burrow?: number;
  };
  readonly size: Size | null;
  readonly darkvision: number;
  /** Feet of Truesight, 0 without it (Boon of Truesight; our addition). */
  readonly truesight: number;
  /** Our addition (Feral Senses); a form's own comes from its stat block. */
  readonly blindsight: number;
  /** Level 1+ spells that Natural Recovery can cast without a slot, while it can (our addition). */
  readonly recovery_spells: readonly string[];
  /**
   * Overwhelming Strike: "extra damage … equal to the ability score increased by this feat", when a
   * 20 is rolled for an attack (our addition); `null` without the feat.
   */
  readonly overwhelming_strike: number | null;
  /** How many magic items it can attune to (3, or more from a feature). */
  readonly attunement_max: number;
  readonly saving_throws: Readonly<Record<Ability, SaveLine>>;
  /** Ability check bonuses without a skill (the modifier, `checks` effects, Exhaustion). */
  readonly ability_checks: Readonly<Record<Ability, number>>;
  readonly skills: readonly SkillLine[];
  readonly passive_perception: number;
  /** Attacks you make when you take the Attack action (Extra Attack and its upgrades). */
  readonly attacks_per_action: number;
  /** Extra attacks for your pact weapon only (Thirsting Blade: 2, Devouring Blade: 3; SRD pp. 72, 74; P26). */
  readonly pact_attacks?: number;
  /** The lowest d20 roll that's a Critical Hit (20, or 19 for a Champion). */
  readonly critical_hit_on: number;
  readonly attacks: readonly AttackLine[];
  /** Tool id → source of the proficiency. */
  readonly tools: Readonly<Record<string, string>>;
  /** Language id → source. */
  readonly languages: Readonly<Record<string, string>>;
  readonly resistances: readonly string[];
  /** Conditions it can't have now (Mindless Rage, while raging). */
  /** Damage it takes none or twice of, from magic items (our additions). */
  readonly immunities: readonly string[];
  readonly vulnerabilities: readonly string[];
  /** AC it has only against ranged attack rolls (Arrow-Catching Shield; our addition). */
  readonly ranged_ac: number;
  readonly condition_immunities: readonly string[];
  /** Advantage on saving throws or checks (`save.str`), with where it comes from. */
  readonly advantages: readonly { readonly target: AdvantageTarget; readonly source: string }[];
  /** Features used in turns (Second Wind, Action Surge), keyed like toggles (`fighter:second-wind`). */
  readonly actions: readonly FeatureActionLine[];
  /** Rules in code switched on by features (`evasion`, `reliable_talent`, `potent_cantrip`). */
  readonly rules: readonly FeatureRule[];
  /** The brews a witch knows how to make, by the ids of the items (P36). */
  readonly recipes?: readonly string[];
  /** Ability modifiers added to some spells' damage, with the modifier now (`bonus`). */
  readonly spell_damage: readonly (SpellDamage & {
    readonly bonus: number;
    /** Spells of other lists that count for it too: a Druid's Circle Spells (our addition). */
    readonly also?: readonly string[];
  })[];
  /** Extra range on chosen spells (Eldritch Spear, SRD p. 73; P26). */
  readonly spell_range?: readonly {
    readonly spell: string;
    readonly bonus: number;
    readonly min_range: number;
  }[];
  /** Push on a hit with chosen spells (Repelling Blast, SRD p. 74; P26). */
  readonly spell_push?: readonly {
    readonly spell: string;
    readonly feet: number;
    readonly max_size: string;
  }[];
  /** Current Bardic Inspiration die size (6, 8, 10, 12) for Peerless Skill (SRD p. 35; P26). */
  readonly bardic_die?: number | null;
  /** Features you can switch on in play. */
  readonly toggles: readonly ToggleLine[];
  /** Ids of every cantrip you know (a shortcut into `spells`). */
  readonly cantrips: readonly string[];
  readonly spellcasting: readonly SpellcastingLine[];
  /** Spell slots per spell level from the Spellcasting feature(s): `[4, 3, 2]`. */
  readonly spell_slots: readonly number[];
  /** Warlock Pact Magic slots, recovered on a Short Rest. */
  readonly pact_magic: { readonly slots: number; readonly slot_level: number } | null;
  /** Cantrips and prepared spells: what you can cast. */
  readonly spells: readonly SpellLine[];
  /** Spells in your spellbook (Wizard), prepared or not. */
  readonly spellbook: readonly string[];
  readonly resources: readonly ResourceLine[];
  /** Limited uses (Rage, Second Wind…) and how they recharge. */
  readonly limited_uses: readonly UsesLine[];
  readonly armor_training: readonly string[];
  readonly weapon_proficiencies: readonly string[];
  readonly feats: readonly string[];
  /** Chosen class feature options (Eldritch Invocations, Metamagic). */
  readonly features: readonly string[];
  readonly traits: readonly TraitLine[];
  readonly weapon_masteries: readonly string[];
  /** Item id → quantity. */
  readonly equipment: Readonly<Record<string, number>>;
  readonly gp: number;
  readonly warnings: readonly string[];
  /** Wild Shape: its limited use, the forms it can take, and their Temporary Hit Points. */
  readonly wild_shape: {
    readonly uses: string;
    readonly forms: readonly string[];
    readonly temp_hp: number;
  } | null;
  /** The stat block of the Beast whose form it has now, or `null` in its own. */
  readonly form: MonsterDef | null;
}

export function stat(parts: Contribution[]): Stat {
  return { total: parts.reduce((sum, p) => sum + p.value, 0), parts };
}

/** `16 Chain Mail + 1 Defense`. */
export function explainStat(s: Stat): string {
  return s.parts
    .map((p, i) =>
      i === 0
        ? `${p.value} ${p.source}`
        : `${p.value >= 0 ? "+" : "-"} ${Math.abs(p.value)} ${p.source}`,
    )
    .join(" ");
}

type ResolvedEffect = [op: EffectOp, value: number, source: string, from: ActiveSource];

/** Template for the sources that stand in for active magic items. */
const itemSource: ActiveSource = {
  key: "",
  name: "",
  grants: {} as ActiveSource["grants"],
  params: {},
  feat: null,
  feature: null,
  description: "",
  granted_by: "",
  level: 1,
  class_id: null,
};
type Conditions = ReadonlyMap<EffectCondition, boolean>;

export interface SpellcastingLine {
  /** The feature's source, e.g. `Wizard` or `Magic Initiate`. */
  readonly source: string;
  /** Spell list id; `null` for a fixed set of spells or while it depends on an unanswered choice. */
  readonly list: string | null;
  readonly ability: Ability | null;
  readonly save_dc: number | null;
  readonly attack_bonus: number | null;
  /** How the class's levels count toward spell slots (`full`, `half`, `pact`), if at all. */
  readonly progression: "full" | "half" | "third" | "pact" | "own" | null;
  /**
   * The spells this feature gives, itself or through its class: those chosen for it, a subclass's
   * always prepared ones and those a limited use casts (Withering). Our addition.
   */
  readonly spells: readonly string[];
}

export interface SpellLine {
  readonly id: string;
  readonly name: string;
  readonly level: number;
  readonly source: string;
  /** Granted by a feature (Favored Enemy, Druidic…); doesn't count against prepared spells. */
  readonly always_prepared: boolean;
}

export function computeSheet(
  build: CharacterBuild,
  catalog: Catalog,
  res: Resolution = resolve(build, catalog),
  play?: PlayContext,
): DerivedSheet {
  const level = res.characterLevel;
  const pb = proficiencyBonus(level);
  const known = finalScores(build.base_scores, build.background_bonus);
  const scores = { ...res.abilityScores() };
  // Active magic items act as extra sources (Ring of Protection, Gauntlets of Ogre Power…),
  // and so do active toggles (Rage).
  // A magic item's own toggles too, such as Boots of Speed (our addition).
  const items: ActiveSource[] = (play?.items ?? [])
    .filter((i) => i.active && i.magic)
    .map((i) => ({
      ...itemSource,
      key: `item:${i.id}`,
      name: i.name,
      grants: itemGrants(i.magic as MagicItemDef, i.variant),
      level,
    }));
  // A later one of the same key takes the place of an earlier one (Persistent Rage; our addition).
  const toggleDefs = latest(
    [...res.sources, ...items].flatMap((src) =>
      src.grants.toggles.map((toggle) => ({ key: `${usesScope(src)}:${toggle.id}`, toggle, src })),
    ),
  );
  const itemSources: ActiveSource[] = [
    ...items,
    ...toggleDefs
      .filter((t) => play?.active?.has(t.key))
      .map((t) => ({
        ...t.src,
        key: `toggle:${t.key}`,
        name: t.toggle.name,
        grants: t.toggle.grants,
      })),
  ];
  for (const src of itemSources) {
    for (const e of src.grants.effects) {
      const ability = /^score\.(\w+)$/.exec(e.target)?.[1] as Ability | undefined;
      if (ability && typeof e.value === "number" && (e.op === "max" || e.op === "set")) {
        scores[ability] = e.op === "set" ? e.value : Math.max(scores[ability], e.value);
      }
    }
  }
  // "Your Constitution increases by 2, to a maximum of 20" (Belt of Dwarvenkind; our addition).
  for (const { grants } of itemSources) {
    for (const { target, op, value, cap } of grants.effects) {
      const ability = /^score\.(\w+)$/.exec(target)?.[1] as Ability | undefined;
      if (!ability || typeof value !== "number" || op !== "add") continue;
      scores[ability] = Math.max(scores[ability], Math.min(cap ?? 30, scores[ability] + value));
    }
  }
  const { form = null, attacks: formAttacks = [], own = res } = play?.shape ?? {};
  if (form) for (const a of ["str", "dex", "con"] as const) scores[a] = form.abilities[a];
  // A Shadow's Draining Swipe takes some away (P31, our addition).
  for (const a of ABILITIES) scores[a] = Math.max(0, scores[a] - (play?.ability_lost?.[a] ?? 0));
  const mod = mapAbilities((a) => abilityModifier(scores[a]));
  const classLevels = res.classLevels();
  const warnings: string[] = [];

  // Equipment: what the character carries in play, or else the starting equipment (fixed item
  // grants plus chosen packages).
  const equipment: Record<string, number> = {};
  if (play) {
    for (const i of play.items) {
      const id = i.magic?.id ?? i.base ?? i.id;
      equipment[id] = (equipment[id] ?? 0) + i.qty;
    }
  } else {
    for (const src of res.sources) {
      for (const grant of src.grants.items) {
        equipment[grant.item] = (equipment[grant.item] ?? 0) + grant.qty;
      }
    }
  }
  const gp = res.sources.reduce((sum, src) => sum + src.grants.gp, 0);
  const training = [
    ...new Set([
      ...res.granted("armor_training"),
      ...itemSources.flatMap((s) => s.grants.armor_training),
    ]),
  ];

  const effectsFor = (target: EffectTarget, conditions: Conditions): ResolvedEffect[] => {
    const out: ResolvedEffect[] = [];
    const all = [
      ...res.effects(),
      ...itemSources.flatMap((s) => s.grants.effects.map((e): [Effect, ActiveSource] => [e, s])),
    ];
    for (const [effect, source] of all) {
      if (effect.target !== target) continue;
      if (effect.when !== null && !conditions.get(effect.when)) continue;
      let value: number;
      if (effect.value === "prof") value = pb;
      else if (effect.value === "half_prof") value = Math.floor(pb / 2);
      else if (typeof effect.value === "string") value = mod[effect.value];
      else value = effect.value;
      if (effect.min !== null) value = Math.max(value, effect.min);
      out.push([effect.op, value, source.name, source]);
    }
    return out;
  };

  // Armor Class: the best of every legal way to compute it (see `bestArmorClass`).
  const ac = bestArmorClass(equipment, training, res, catalog, mod, effectsFor, play, itemSources);
  const repeated = new Set<string>();
  const untrainedArmor =
    play && ac.armor && !training.includes(ac.armor.category) ? ac.armor.name : null;
  if (untrainedArmor !== null) {
    warnings.push(
      `You aren't trained with ${untrainedArmor}: Disadvantage on Str and Dex tests and attacks, and no spellcasting.`,
    );
  }
  const { armor, shield } = ac;
  const conditions = armorConditions(armor, shield);
  const effects = (target: EffectTarget) => effectsFor(target, conditions);
  const sum = (list: ResolvedEffect[]) =>
    list.reduce((total, [op, v]) => total + (op === "add" ? v : 0), 0);
  // Exhaustion: every D20 Test is reduced by 2 per level (SRD Rules Glossary).
  const exhaustion = play?.exhaustion ?? 0;
  const d20Penalty = -2 * exhaustion;
  const checks = sum(effects("checks"));

  // Classes
  const classes: ClassLine[] = [...classLevels].flatMap(([id, lvl]) => {
    const cls = lookup(catalog.classes, id);
    if (!cls) return [];
    const sub = res.subclassOf(id);
    return [
      {
        class_id: id,
        name: cls.name,
        level: lvl,
        subclass: sub?.name ?? null,
        hit_die: cls.hit_die,
      },
    ];
  });
  const hitDice: Record<string, number> = {};
  for (const c of classes) hitDice[c.hit_die] = (hitDice[c.hit_die] ?? 0) + c.level;

  // Hit points: max die at level 1, then the fixed value or the roll for each level, plus Con
  // for every level (at least 1 HP per level).
  let maxHp: Stat | null = null;
  const first = res.levels[0];
  const firstClass = first ? lookup(catalog.classes, first.class_id) : undefined;
  if (first && firstClass) {
    const parts: Contribution[] = [
      { source: `${firstClass.name} d${firstClass.hit_die}`, value: firstClass.hit_die },
    ];
    const groups = new Map<string, { value: number; levels: number }>();
    let minimumBump = 0;
    for (const l of res.levels.slice(1)) {
      const cls = lookup(catalog.classes, l.class_id);
      if (!cls) continue;
      const gained = l.hp ?? Math.floor(cls.hit_die / 2) + 1;
      const label = `${cls.name} ×LEVELS ${l.hp === null ? "fixed" : "rolled"}`;
      const g = groups.get(label) ?? { value: 0, levels: 0 };
      groups.set(label, { value: g.value + gained, levels: g.levels + 1 });
      if (gained + mod.con < 1) minimumBump += 1 - (gained + mod.con);
    }
    for (const [label, g] of groups) {
      parts.push({ source: label.replace("×LEVELS", `×${g.levels}`), value: g.value });
    }
    parts.push({ source: level > 1 ? `Con ×${level}` : "Con", value: mod.con * level });
    if (first && firstClass.hit_die + mod.con < 1)
      minimumBump += 1 - (firstClass.hit_die + mod.con);
    if (minimumBump) parts.push({ source: "minimum 1 HP per level", value: minimumBump });
    for (const [op, value, source] of effects("hp_per_level")) {
      if (op === "add") parts.push({ source, value: value * level });
    }
    for (const [op, value, source, from] of effects("hp_per_class_level")) {
      const classLevel = from.class_id ? (classLevels.get(from.class_id) ?? 0) : 0;
      if (op === "add") parts.push({ source, value: value * classLevel });
    }
    for (const { spell: id, slot_level, rolled } of play?.lasting ?? []) {
      const spell = lookup(catalog.spells, id);
      const lasts = spell?.mechanics?.lasts;
      if (spell && rolled) parts.push({ source: spell.name, value: rolled });
      if (!spell || !lasts?.hit_points) continue;
      const more = (lasts.upcast ?? 0) * (slot_level - spell.level);
      parts.push({ source: spell.name, value: lasts.hit_points + more });
    }
    maxHp = stat(parts);
  }

  // What spells that last for hours give besides (Heroes' Feast; P27)
  const lastingSpells = (play?.lasting ?? []).map(
    ({ spell }) => lookup(catalog.spells, spell)?.mechanics?.lasts,
  );

  // Initiative
  const initiative = stat([
    { source: "Dex", value: mod.dex },
    ...effects("initiative")
      .filter(([op]) => op === "add")
      .map(([, value, source]) => ({ source, value })),
    ...effects("checks").map(([, value, source]) => ({ source, value })),
    ...(exhaustion ? [{ source: `Exhaustion ${exhaustion}`, value: d20Penalty }] : []),
  ]);

  // Speed: base from `set`, raised by `max`, then flat adjustments.
  let speedValue = form ? (form.speed.walk ?? 0) : 30;
  let speedSource = form ? form.name : "default";
  for (const [op, value, source] of effects("speed")) {
    if (op === "set" || (op === "max" && value > speedValue)) {
      speedValue = value;
      speedSource = source;
    }
  }
  const speedParts: Contribution[] = [{ source: speedSource, value: speedValue }];
  for (const [op, value, source] of effects("speed")) {
    if (op === "add") speedParts.push({ source, value });
  }
  if (armor?.strength && scores.str < armor.strength) {
    speedParts.push({ source: `${armor.name} (Str < ${armor.strength})`, value: -10 });
    warnings.push(
      `${armor.name} needs Strength ${armor.strength}: your Speed drops by 10 ft ` +
        `(Strength is ${scores.str}).`,
    );
  }
  if (armor?.stealth_disadvantage) {
    warnings.push(`${armor.name} gives Disadvantage on Dexterity (Stealth) checks.`);
  }
  if (exhaustion) speedParts.push({ source: `Exhaustion ${exhaustion}`, value: -5 * exhaustion });
  const stopped = [...(play?.conditions ?? [])]
    .map((id) => lookup(catalog.conditions, id))
    .find((c) => c?.speed_zero);
  const speedSoFar = speedParts.reduce((total, p) => total + p.value, 0);
  if (stopped) speedParts.push({ source: `${stopped.name} (Speed 0)`, value: -speedSoFar });
  else if (speedSoFar < 0) speedParts.push({ source: "minimum 0", value: -speedSoFar });
  // SRD "Changes to Your Speeds": what lowers the Speed lowers the special speeds as much.
  const speedNow = speedParts.reduce((total, p) => total + p.value, 0);
  const slowed = speedParts.reduce((total, p) => total + Math.min(0, p.value), 0);
  const specialSpeed = (kind: "climb" | "fly" | "swim" | "burrow"): number =>
    Math.max(
      0,
      form?.speed[kind] && !stopped ? form.speed[kind] + slowed : 0,
      ...(kind === "burrow" ? [] : effects(`speed.${kind}`)).map(([op, value]) =>
        stopped ? 0 : op === "add" ? speedNow + value : value + slowed,
      ),
    );

  // Goggles of Night: "If you already have Darkvision, wearing the goggles increases its range by
  // 60 feet" (our addition).
  const sees = effects("darkvision");
  const darkvision =
    Math.max(
      form ? senseFeet(form.senses, "Darkvision") : 0,
      ...sees.map(([op, v]) => (op === "add" ? 0 : v)),
    ) + sum(sees);
  const truesight = Math.max(
    form ? senseFeet(form.senses, "Truesight") : 0,
    ...effects("truesight").map(([, v]) => v),
  );
  // Attunement: three items (SRD "Attunement"), unless a feature raises it.
  let attunement = MAX_ATTUNED;
  for (const [op, value] of effects("attunement")) {
    if (op === "set") attunement = value;
    else if (op === "max") attunement = Math.max(attunement, value);
    else if (op === "add") attunement += value;
  }

  // Saves and skills
  // Wild Shape (p. 43): "If a skill or saving throw modifier in the Beast's stat block is higher
  // than yours, use the one in the stat block."
  const orForm = (mine: number, beast: number | undefined, more: number) =>
    beast === undefined ? mine : Math.max(mine, beast + more);
  const saveProfs = own.savingThrows();
  const allSaves = sum(effects("saves"));
  // Improved Circle Forms (Circle of the Moon; our addition): Wisdom on Constitution saves in a form.
  const moonlit = form && res.sources.some((x) => x.grants.rules.includes("improved_circle_forms"));
  const savingThrows = mapAbilities((a) => ({
    modifier:
      (moonlit && a === "con" ? mod.wis : 0) +
      orForm(
        mod[a] + (saveProfs.has(a) ? pb : 0) + allSaves + sum(effects(`save.${a}`)) + d20Penalty,
        form?.saving_throws[a],
        allSaves + d20Penalty,
      ),
    proficient: saveProfs.has(a),
  }));
  const ownedSkills = own.skills();
  const expertise = own.expertise();
  const unproficientBonus = sum(effects("skill.unproficient"));
  const skills: SkillLine[] = SKILLS.map((skill) => {
    const ability = SKILL_ABILITY[skill];
    const proficient = ownedSkills.has(skill);
    const expert = proficient && expertise.has(skill);
    const bonus =
      sum(effects(`skill.${skill}`)) +
      sum(effects(`checks.${ability}`)) +
      (proficient ? 0 : unproficientBonus) +
      checks +
      d20Penalty;
    return {
      skill,
      ability,
      modifier: orForm(
        mod[ability] + (proficient ? pb : 0) + (expert ? pb : 0) + bonus,
        form?.skills[skill],
        checks + d20Penalty,
      ),
      proficient_from: ownedSkills.get(skill) ?? (form && skill in form.skills ? form.name : null),
      expertise: expert,
    };
  });
  const perception = skills.find((line) => line.skill === "perception") as SkillLine;

  // Attacks
  const masteries = res.weaponMasteries();
  const weaponProfs = [
    ...new Set([
      ...res.granted("weapon_proficiencies"),
      ...itemSources.flatMap((s) => s.grants.weapon_proficiencies),
    ]),
  ];
  const martialArtsDie = Math.max(0, ...effects("martial_arts.die").map(([, v]) => v));
  // Extra Attack from several classes doesn't stack: take the best.
  const attacksPerAction = Math.max(
    form?.multiattack ?? 1,
    ...effects("attacks").map(([, v]) => v),
  );
  const criticalHitOn = Math.min(20, ...effects("attack.critical").map(([, v]) => v));
  const attackContext: AttackContext = {
    catalog,
    scores,
    pb,
    weaponProfs,
    masteries,
    rangedBonus: effects("attack.ranged"),
    weaponBonus: effects("attack.weapon"),
    featIds: new Set(res.featSources().map((s) => s.feat.id)),
    // Martial Arts works only "while you are unarmed or wielding only Monk weapons and you aren't
    // wearing armor or wielding a Shield" (p. 50).
    martialArtsDie: armor === null && shield === null && !play?.other_weapon ? martialArtsDie : 0,
    danceDie: 0,
  };
  if (martialArtsDie && attackContext.martialArtsDie === 0) {
    warnings.push("Martial Arts doesn't work while you wear armor or wield a Shield.");
  }
  const recipes = [
    ...new Set(
      res.choices
        .filter((c) => c.definition.tag === "witch-recipes")
        .flatMap((c) => res.selected(c)),
    ),
  ];
  const allRules = [
    ...new Set([...res.sources, ...itemSources].flatMap((src) => src.grants.rules)),
  ];
  // Dazzling Footwork (College of Dance; our addition): without armor or a Shield.
  if (allRules.includes("dazzling_footwork") && armor === null && shield === null) {
    const bard = classLevels.get("bard") ?? 0;
    const die = lookup(catalog.classes, "bard")?.progression["Bardic Die"]?.[bard - 1];
    attackContext.danceDie = Number(/(\d+)$/.exec(String(die))?.[1] ?? 0);
  }
  const pactWeapon = allRules.includes("pact_of_the_blade") ? (play?.pact_weapon ?? null) : null;
  const attacks: AttackLine[] = [unarmedStrike(attackContext)];
  if (allRules.includes("half_lamp_bite")) attacks.push(biteLine(attackContext));
  if (form) {
    // Its own Unarmed Strike goes by the form's Strength.
    attacks.unshift(...formAttacks.filter((a) => a.name !== "Unarmed Strike"));
  } else if (play) {
    // Every weapon carried (you wield it to attack); a magic weapon adds its bonus if you're
    // attuned to it when it needs Attunement.
    let bondedFound = false;
    for (const item of play.items) {
      const plain = lookup(catalog.weapons, item.base);
      if (!plain || item.away) continue;
      const works = item.magic && (!item.magic.attunement || item.attuned);
      const magic = works ? item.magic : null;
      const weapon = magic ? changedWeapon(plain, magic, item.charges_left ?? null) : plain;
      const { attack, damage } = magic?.bonus ?? { attack: 0, damage: 0 };
      const isPact = pactWeapon !== null && pactWeapon.item === item.id;
      if (isPact) bondedFound = true;
      const line = attackLine(weapon, attackContext, {
        name: item.name,
        attack,
        damage,
        pact: isPact,
      });
      const held = {
        ...line,
        item: item.id,
        base: plain.id,
        ...(item.magic ? { magical: true } : {}),
      };
      attacks.push(held, ...withAmmunition(held, plain, magic, play.items));
    }
    // Pact of the Blade (SRD p. 74; P26): conjured Simple or Martial Melee weapon.
    if (pactWeapon && !bondedFound && pactWeapon.item === null) {
      const conjured = lookup(catalog.weapons, pactWeapon.weapon);
      if (conjured && conjured.kind === "melee") {
        const line = attackLine(conjured, attackContext, {
          name: `${conjured.name} (Pact Weapon)`,
          attack: 0,
          damage: 0,
          pact: true,
        });
        attacks.push({ ...line, base: conjured.id });
      }
    }
  } else {
    for (const itemId of Object.keys(equipment)) {
      const weapon = lookup(catalog.weapons, itemId);
      if (weapon) attacks.push(attackLine(weapon, attackContext));
    }
  }
  // Damage riders (Rage Damage, Sneak Attack, Divine Strike): the latest of each id wins.
  const riders = new Map<string, { rider: ResolvedRider; level: number }>();
  const activeToggles = new Set(
    toggleDefs.filter((t) => play?.active?.has(t.key)).map((t) => t.toggle.id),
  );
  for (const src of [...res.sources, ...itemSources]) {
    for (const def of src.grants.damage_riders) {
      // Frenzy: only while Rage and Reckless Attack are both active.
      if (!def.while_active.every((id) => activeToggles.has(id))) continue;
      const rider = resolveRider(def, src, catalog, classLevels);
      const previous = riders.get(def.id);
      if (rider && (!previous || src.level >= previous.level)) {
        riders.set(def.id, { rider, level: src.level });
      }
    }
  }
  const resolvedRiders = [...riders.values()].map((r) => r.rider);
  const beastly = new Set(form ? attacks.filter((a) => a.name !== "Unarmed Strike") : []);
  for (const [i, a] of attacks.entries()) {
    attacks[i] = withRiders(a, resolvedRiders, beastly.has(a));
  }
  // What the magic of a weapon and its ammunition does on a hit (our addition).
  for (const [i, a] of attacks.entries()) {
    for (const id of [a.item, a.ammunition]) {
      const item = play?.items.find((x) => x.id === id);
      if (!item?.magic || (item.magic.attunement && !item.attuned)) continue;
      const on = (toggle: string) => play?.active?.has(`item:${item.id}:${toggle}`) ?? false;
      attacks[i] = withItemHits(attacks[i] as AttackLine, item.magic, on, item.variant, item.knots);
    }
  }
  if (d20Penalty) {
    for (const [i, a] of attacks.entries()) {
      attacks[i] = {
        ...a,
        attack_bonus: a.attack_bonus + d20Penalty,
        notes: [...a.notes, `Exhaustion ${d20Penalty}`],
      };
    }
  }

  // Spells
  const spellAttackBonus =
    (play?.items ?? []).reduce(
      (total, i) => total + (i.active && i.magic ? i.magic.bonus.spell_attack : 0),
      0,
    ) + d20Penalty;
  // Spell save DC bonuses (Innate Sorcery while active).
  const spellSaveBonus = effects("spell.save_dc").reduce(
    (total, [op, value]) => total + (op === "add" ? value : 0),
    0,
  );
  const magic = spellcastingSummary(
    res,
    catalog,
    mod,
    pb,
    classLevels,
    spellAttackBonus,
    spellSaveBonus,
  );

  // The Archer of a Starry Form (Circle of the Stars; our addition): a ranged spell attack.
  if (allRules.includes("archer_constellation")) {
    const strong = allRules.includes("twinkling_constellations");
    const parts = [{ dice: strong ? "2d8" : "1d8", bonus: mod.wis, type: "radiant" }];
    attacks.push({
      name: "Luminous Arrow",
      granted_only: true,
      kind: "ranged",
      ability: "wis",
      weapon: false,
      properties: [],
      riders: [],
      attack_bonus: pb + mod.wis + spellAttackBonus,
      damage: formatDamage(parts),
      damage_type: "radiant",
      damage_parts: parts,
      two_handed_damage_parts: null,
      light_extra_damage_parts: null,
      cleave_damage_parts: null,
      mastery: null,
      notes: [],
      reach: null,
      range: { normal: 60, long: 60 },
    });
  }

  /** The spell save DC of a class's Spellcasting (Channel Divinity's DC). */
  const casting = res.sources.filter((src) => src.grants.spellcasting);
  const spellDc = (classId: string | null): number =>
    magic.spellcasting[casting.findIndex((src) => src.class_id === classId)]?.save_dc ?? 8 + pb;

  // Class table columns (Rages, Sneak Attack…) at the character's level in each class.
  const resources: ResourceLine[] = [];
  for (const c of classes) {
    const cls = lookup(catalog.classes, c.class_id);
    for (const [name, values] of Object.entries(cls?.progression ?? {})) {
      const value = values[c.level - 1];
      if (value !== undefined && value !== "—" && value !== 0) {
        resources.push({ class_id: c.class_id, name, value });
      }
    }
  }

  let size: Size | null = null;
  for (const src of res.sources) size = src.grants.size ?? size;
  if (form) size = formSize(form);
  const armorClass = ac.parts.reduce((total, p) => total + p.value, 0);
  const druid = classLevels.get("druid") ?? 0;
  // Circle Forms (Circle of the Moon; our addition): better Beasts, a better AC and more
  // Temporary Hit Points.
  const moon = allRules.includes("circle_forms");
  const moonAc = moon ? 13 + mod.wis : 0;

  const irresistible = res.sources.find((src) => src.grants.rules.includes("overwhelming_strike"));
  const overwhelming =
    irresistible && (res.resolveRef(irresistible, "$increase") as Ability | null);

  const traits: TraitLine[] = res.sources
    .filter((src) => src.feat === null && src.key !== "creation")
    .flatMap((src) => src.grants.traits.map((t) => ({ ...t, source: src.name, level: src.level })));

  return {
    level,
    classes,
    scores,
    modifiers: mod,
    scores_complete: Object.keys(known).length === ABILITIES.length,
    proficiency_bonus: pb,
    max_hp: maxHp,
    hit_dice: hitDice,
    // A feature's own way to work it out counts too, when that is better than the form's.
    armor_class:
      form && moonAc > Math.max(form.armor_class, armorClass)
        ? stat([
            { source: "Circle Forms", value: 13 },
            { source: ABBREVIATIONS.wis, value: mod.wis },
          ])
        : form && form.armor_class >= armorClass
          ? stat([{ source: form.name, value: form.armor_class }])
          : stat(ac.parts),
    armor_worn: armor ? armor.name : null,
    untrained_armor: untrainedArmor,
    initiative,
    speed: stat(speedParts),
    special_speeds: {
      climb: specialSpeed("climb"),
      fly: specialSpeed("fly"),
      swim: specialSpeed("swim"),
      ...(form?.speed.burrow ? { burrow: specialSpeed("burrow") } : {}),
    },
    size,
    overwhelming_strike: overwhelming ? scores[overwhelming] : null,
    darkvision,
    truesight,
    blindsight: Math.max(0, ...effects("blindsight").map(([, v]) => v)),
    recovery_spells: classLevels.get("druid") ? landSpells(res) : [],
    attunement_max: attunement,
    saving_throws: savingThrows,
    ability_checks: mapAbilities((a) => mod[a] + sum(effects(`checks.${a}`)) + checks + d20Penalty),
    skills,
    passive_perception:
      10 +
      perception.modifier +
      (res.sources.some((s) => s.grants.rules.includes("uncanny_observation")) ? pb : 0),
    attacks_per_action: attacksPerAction,
    ...(allRules.includes("devouring_blade")
      ? { pact_attacks: 3 }
      : allRules.includes("thirsting_blade")
        ? { pact_attacks: 2 }
        : {}),
    critical_hit_on: criticalHitOn,
    attacks,
    tools: Object.fromEntries(res.tools()),
    languages: Object.fromEntries(res.languages()),
    resistances: [
      ...new Set([
        ...res.granted("resistances"),
        ...(form?.resistances ?? []),
        ...itemSources.flatMap((s) => s.grants.resistances),
        ...lastingSpells.flatMap((x) => x?.resists ?? []),
      ]),
    ],
    immunities: itemSources.flatMap((s) => s.grants.immunities ?? []),
    vulnerabilities: itemSources.flatMap((s) => s.grants.vulnerabilities ?? []),
    ranged_ac: sum(effects("ac.ranged")),
    condition_immunities: [
      ...new Set([
        ...[...res.sources, ...itemSources].flatMap((src) =>
          src.grants.condition_immunities
            .filter((x) => x.while_active.every((id) => activeToggles.has(id)))
            .map((x) => x.condition),
        ),
        ...(form?.condition_immunities ?? []),
        ...lastingSpells.flatMap((x) => x?.prevents ?? []),
        // Petrified: "You have Immunity to the Poisoned condition" (SRD p. 186).
        ...(play?.conditions.has("petrified") ? ["poisoned"] : []),
      ]),
    ],
    advantages: [...res.sources, ...itemSources].flatMap((src) =>
      src.grants.advantages.flatMap((grant) => {
        // Danger Sense: "unless you have the Incapacitated condition".
        if (typeof grant === "string") return [{ target: grant, source: src.name }];
        if (grant.unless.some((c) => play?.conditions.has(c))) return [];
        return [{ target: grant.target, source: src.name }];
      }),
    ),
    rules: allRules,
    ...(recipes.length ? { recipes } : {}),
    // A later one of the same key takes the place of an earlier one (Flurry of Blows at level 10).
    actions: latest(
      // Items' too, such as Gloves of Missile Snaring.
      [...res.sources, ...items].flatMap((src) =>
        src.grants.actions.flatMap((a): (FeatureActionLine & { src: ActiveSource })[] => {
          // Martial Arts: "while you are … not wearing armor or wielding a Shield".
          if (a.unarmored && (armor !== null || shield !== null)) return [];
          const casts = a.cast && res.resolveRef(src, a.cast.spell);
          // Its spell hasn't been picked yet.
          if (a.cast && !casts) return [];
          const scope = usesScope(src);
          const classLevel = src.class_id ? (classLevels.get(src.class_id) ?? 0) : level;
          if (a.below_level !== undefined && classLevel >= a.below_level) return [];
          const column = (name: string) =>
            lookup(catalog.classes, src.class_id ?? "")?.progression[name]?.[classLevel - 1];
          /** Dice at this class level: the last `scaling` step reached. */
          const scaled = (dice: string, steps: readonly { level: number; dice: string }[]) =>
            steps.filter((x) => x.level <= classLevel).at(-1)?.dice ?? dice;
          const heal = a.heal && {
            dice: a.heal.dice === null ? null : scaled(a.heal.dice, a.heal.scaling),
            bonus:
              a.heal.bonus === "class_level"
                ? classLevel
                : typeof a.heal.bonus === "number"
                  ? a.heal.bonus
                  : mod[a.heal.bonus],
            pooled: a.heal.pooled,
          };
          const die = a.inspiration
            ? /(\d+)$/.exec(String(column(a.inspiration.progression)))?.[1]
            : null;
          const line: FeatureActionLine = {
            key: `${scope}:${a.id}`,
            activates: a.activates ? `${scope}:${a.activates}` : null,
            while_active: a.while_active ? `${scope}:${a.while_active}` : null,
            first_attack: a.first_attack ?? false,
            turn_start: a.turn_start ?? false,
            restores: a.restores
              ? {
                  key: `${scope}:${a.restores.resource}`,
                  up_to: a.restores.up_to ?? null,
                  ...(a.restores.amount !== undefined ? { amount: a.restores.amount } : {}),
                  for_slot: a.restores.for_slot ?? false,
                  ...(a.restores.slot_from ? { slot_from: a.restores.slot_from } : {}),
                  ...(a.restores.for_pact_slot ? { for_pact_slot: true } : {}),
                }
              : null,
            ...(a.binds_blade ? { binds_blade: true } : {}),
            ...(a.eldritch_smite ? { eldritch_smite: true } : {}),
            ...(a.lifedrinker ? { lifedrinker: true } : {}),
            ...(a.hurls_through_hell ? { hurls_through_hell: true } : {}),
            ...(a.magical_cunning ? { magical_cunning: true } : {}),
            ...(a.protects ? { protects: true } : {}),
            ...(a.commands_familiar ? { commands_familiar: a.commands_familiar } : {}),
            temp_hp: a.temp_hp
              ? {
                  dice: scaled(a.temp_hp.dice, a.temp_hp.scaling),
                  bonus: a.temp_hp.bonus ? mod[a.temp_hp.bonus] : 0,
                  min: a.temp_hp.min ?? 0,
                }
              : null,
            doubles_jump: a.doubles_jump ?? false,
            carries: a.carries ?? false,
            steadies: a.steadies ?? false,
            vibrations: a.vibrations ?? null,
            after_hit_with: a.after_hit_with ?? null,
            teleports: a.teleports ?? null,
            vanishes: a.vanishes ?? false,
            limited_by: a.limited_by ? `${scope}:${a.limited_by}` : null,
            veils: a.veils ?? false,
            spreads_mark: a.spreads_mark ?? false,
            shelters: a.shelters ?? null,
            // Magic Initiate's action is named after the spell that was picked.
            name: a.cast?.spell.startsWith("$")
              ? `${lookup(catalog.spells, casts)?.name ?? casts} (${a.name})`
              : a.name,
            economy:
              a.economy === "spell"
                ? spellEconomy(lookup(catalog.spells, casts)?.casting_time)
                : a.economy,
            uses: a.uses === null ? null : `${scope}:${a.uses}`,
            cost: a.cost,
            pool: a.pool,
            slot_exchange: a.slot_exchange && {
              direction: a.slot_exchange.direction,
              costs: a.slot_exchange.costs.map((cost, i) =>
                classLevel >= (a.slot_exchange?.min_levels[i] ?? 0) ? cost : null,
              ),
            },
            target: a.target,
            heal,
            shares: a.shares ? a.shares.per_level * classLevel : null,
            extra_action: a.extra_action,
            also: a.also,
            attacks: a.attacks,
            after_hit: a.after_hit,
            after_damage_reduced: a.after_damage_reduced,
            once_per_turn: a.once_per_turn,
            save: a.save && {
              ability: a.save.ability,
              dc:
                a.save.dc_ability === "spell"
                  ? spellDc(src.class_id)
                  : 8 + mod[a.save.dc_ability] + pb,
              conditions: a.save.conditions,
              rounds: a.save.rounds,
              ends_on: a.save.ends_on,
              damage: a.save.damage && {
                dice: scaled(a.save.damage.dice, a.save.damage.scaling),
                bonus:
                  typeof a.save.damage.bonus === "number"
                    ? a.save.damage.bonus
                    : a.save.damage.bonus === "class_level"
                      ? classLevel
                      : mod[a.save.damage.bonus],
                types: a.save.damage.types,
                half: a.save.damage.half,
              },
              on_success: a.save.on_success,
              curse: a.save.curse ?? false,
              until_its_turn: a.save.until_its_turn ?? false,
              ...(a.save.until_its_turn_ends ? { until_its_turn_ends: true as const } : {}),
              repeats: a.save.repeats ?? false,
              ...(a.save.dazes ? { dazes: true } : {}),
            },
            marks_fate: a.marks_fate ?? false,
            ...(a.per_turn ? { per_turn: a.per_turn } : {}),
            ...(a.charm ? { charm: a.charm } : {}),
            ...(a.recalls ? { recalls: true as const } : {}),
            ...(a.cauldron ? { cauldron: a.cauldron } : {}),
            needs_sight: a.needs_sight ?? false,
            fate: a.fate ? `${scope}:${a.fate}` : null,
            range: a.range,
            area: a.area ?? null,
            many: a.many,
            ...(a.emanates ? { emanates: true as const } : {}),
            ...(a.most ? { most: Math.max(1, mod[a.most]) } : {}),
            ...(a.sees ? { sees: true } : {}),
            ...(a.hallows ? { hallows: true } : {}),
            ...(a.subclass ? { subclass: a.subclass } : {}),
            ...(a.presents ? { presents: true } : {}),
            ...(a.slot_restores ? { slot_restores: a.slot_restores } : {}),
            ...(a.slot_or_higher ? { slot_or_higher: true } : {}),
            creature_types: a.creature_types,
            removes: a.removes,
            reduces_attack_damage: a.reduces_attack_damage && {
              dice: a.reduces_attack_damage.dice,
              bonus:
                a.reduces_attack_damage.abilities.reduce((t, ab) => t + mod[ab], 0) +
                (a.reduces_attack_damage.class_level ? classLevel : 0),
              types: a.reduces_attack_damage.types,
            },
            inspiration_die: die ? Number(die) : null,
            halves_attack_damage: a.halves_attack_damage,
            cast:
              a.cast && casts
                ? {
                    spell: casts,
                    summon: a.cast.summon ?? null,
                  }
                : null,
            modifies_roll: a.modifies_roll && {
              rolls: a.modifies_roll.rolls,
              when: a.modifies_roll.when,
              sign:
                ({ add: 1, subtract: -1, reroll: -1, reroll_advantage: 1 } as const)[
                  a.modifies_roll.sign as "add"
                ] ?? 0,
              mode:
                a.modifies_roll.sign === "advantage" ||
                a.modifies_roll.sign === "disadvantage" ||
                a.modifies_roll.sign === "normal"
                  ? a.modifies_roll.sign
                  : null,
              replaces: a.modifies_roll.sign === "replace",
              against: a.modifies_roll.against,
              sees: a.modifies_roll.sees,
              reroll: a.modifies_roll.sign === "reroll",
              ...(a.modifies_roll.sign === "reroll_advantage" ? { reroll_advantage: true } : {}),
              ...(a.modifies_roll.conditions ? { conditions: a.modifies_roll.conditions } : {}),
              ...(a.modifies_roll.self_ok ? { self_ok: true } : {}),
              ...(a.modifies_roll.others_only ? { others_only: true } : {}),
              die: (() => {
                const p = a.modifies_roll.die?.progression;
                const d = p ? /(\d+)$/.exec(String(column(p)))?.[1] : null;
                return d ? Number(d) : (a.modifies_roll.dice?.sides ?? null);
              })(),
              dice: a.modifies_roll.dice?.count ?? 1,
              bonus: Math.max(
                a.modifies_roll.min,
                typeof a.modifies_roll.bonus === "number"
                  ? a.modifies_roll.bonus
                  : a.modifies_roll.bonus
                    ? mod[a.modifies_roll.bonus]
                    : 0,
              ),
              who: a.modifies_roll.who,
              own_roll_free: a.modifies_roll.own_roll_free ?? false,
            },
            summon: a.summon && {
              spec: a.summon,
              vars: (() => {
                // The class's spellcasting, when it has one (a companion's attack and DC).
                const sc =
                  magic.spellcasting[casting.findIndex((x) => x.class_id === src.class_id)];
                return {
                  spell_level: 0,
                  class_level: classLevel,
                  pb,
                  spell_attack: sc?.attack_bonus ?? pb,
                  spell_dc: sc?.save_dc ?? 8 + pb,
                  ability_mod: sc?.ability ? mod[sc.ability] : 0,
                };
              })(),
            },
          };
          return [{ ...line, src }];
        }),
      ),
    ).map(({ src: _, ...line }) => line),
    spell_damage: [...res.sources, ...itemSources].flatMap((src) =>
      src.grants.spell_damage.flatMap((d) => {
        // `$cantrip`: the spell picked in the source's choice (Agonizing Blast).
        const spell = d.spell === null ? null : (res.resolveRef(src, d.spell) ?? d.spell);
        // A feature whose repeats must differ counts once for each spell, whatever the build says.
        const owner = src.feat ?? src.feature;
        const repeat = `${owner?.id}/${spell}`;
        if (owner?.repeat_requires_different && spell !== null) {
          if (repeated.has(repeat)) return [];
          repeated.add(repeat);
        }
        return [
          {
            ...d,
            bonus: d.ability ? mod[d.ability] : 0,
            spell,
            ...(d.list === "druid" ? { also: landSpells(res) } : {}),
          },
        ];
      }),
    ),
    spell_range: [...res.sources, ...itemSources].flatMap((src) =>
      (src.grants.spell_range ?? []).flatMap((sr) => {
        const spell = res.resolveRef(src, sr.spell) ?? sr.spell;
        if (!spell || spell.startsWith("$")) return [];
        const classLevel = src.class_id ? (classLevels.get(src.class_id) ?? 0) : level;
        return [{ spell, bonus: sr.per_class_level * classLevel, min_range: sr.min_range }];
      }),
    ),
    spell_push: [...res.sources, ...itemSources].flatMap((src) =>
      (src.grants.spell_push ?? []).flatMap((sp) => {
        const spell = res.resolveRef(src, sp.spell) ?? sp.spell;
        if (!spell || spell.startsWith("$")) return [];
        return [{ spell, feet: sp.feet, max_size: sp.max_size }];
      }),
    ),
    bardic_die: (() => {
      const bardLevel = classLevels.get("bard") ?? 0;
      if (!bardLevel) return null;
      const val = lookup(catalog.classes, "bard")?.progression["Bardic Die"]?.[bardLevel - 1];
      const m = /(\d+)$/.exec(String(val ?? ""));
      return m ? Number(m[1]) : null;
    })(),
    toggles: toggleDefs.map(({ key, toggle, src }) => {
      const armorBlock = toggle.blocked_when.find((c) => conditions.get(c));
      const conditionBlock = toggle.ends_on.find((c) => play?.conditions.has(c));
      return {
        key,
        name: toggle.name,
        uses: toggle.uses === null ? null : `${usesScope(src)}:${toggle.uses}`,
        active: play?.active?.has(key) ?? false,
        blocked: armorBlock ?? conditionBlock ?? null,
        ends_on: toggle.ends_on,
        no_spells: toggle.no_spells,
        extends_each_turn: toggle.extends_each_turn,
        ends_at_turn_start: toggle.ends_at_turn_start,
        rounds: toggle.rounds,
      };
    }),
    cantrips: magic.spells.filter((s) => s.level === 0).map((s) => s.id),
    spellcasting: magic.spellcasting,
    spell_slots: magic.slots,
    pact_magic: magic.pact,
    spells: magic.spells,
    spellbook: magic.spellbook,
    resources,
    limited_uses: limitedUses(res, catalog, mod, pb, classLevels),
    armor_training: training,
    weapon_proficiencies: weaponProfs,
    feats: res.featSources().map((s) => s.name),
    features: res.featureSources().map((s) => s.name),
    traits,
    weapon_masteries: masteries,
    equipment,
    gp,
    warnings,
    wild_shape:
      druid >= 2
        ? {
            uses: "druid:wild-shape",
            forms: knownForms(build, catalog, druid, moon),
            // "you gain a number of Temporary Hit Points equal to your Druid level"
            temp_hp: moon ? 3 * druid : druid,
          }
        : null,
    form,
  };
}

/** Of those with the same key, the one from the highest level, in the place of the first. */
function latest<T extends { readonly key: string; readonly src: ActiveSource }>(
  list: readonly T[],
): T[] {
  const found = new Map<string, T>();
  for (const x of list) {
    const known = found.get(x.key);
    if (!known || x.src.level >= known.src.level) found.set(x.key, x);
  }
  return [...found.values()];
}

/** What casting a spell takes on a turn, from its casting time; long ones count as an action. */
function spellEconomy(castingTime = ""): "action" | "bonus_action" | "reaction" {
  if (/^Bonus Action/i.test(castingTime)) return "bonus_action";
  return /^Reaction/i.test(castingTime) ? "reaction" : "action";
}

/** Conditions that effects can depend on (`when`), given what the character wears. */
function armorConditions(armor: ArmorDef | null, shield: ArmorDef | null): Conditions {
  const when: Record<EffectCondition, boolean> = {
    wearing_armor: armor !== null,
    wielding_shield: shield !== null,
    wearing_heavy_armor: armor?.category === "heavy",
    not_wearing_heavy_armor: armor?.category !== "heavy",
    unarmored: armor === null && shield === null,
  };
  return new Map(Object.entries(when) as [EffectCondition, boolean][]);
}

function mapAbilities<T>(fn: (a: Ability) => T): Record<Ability, T> {
  return Object.fromEntries(ABILITIES.map((a) => [a, fn(a)])) as Record<Ability, T>;
}

const ABBREVIATIONS: Record<Ability, string> = {
  str: "Str",
  dex: "Dex",
  con: "Con",
  int: "Int",
  wis: "Wis",
  cha: "Cha",
};

interface ArmorClassOption {
  parts: Contribution[];
  armor: ArmorDef | null;
  shield: ArmorDef | null;
}

/**
 * Assume the character uses the best legal configuration: each armor they own and are trained
 * in, or no armor (plain 10 + Dex, or an alternative such as Unarmored Defense), with or without
 * a Shield. Effects that depend on it (`when: wearing_armor`) are included in the comparison.
 * Ties go to the earlier option, so you aren't put in armor that doesn't help.
 */
function bestArmorClass(
  equipment: Record<string, number>,
  training: readonly string[],
  res: Resolution,
  catalog: Catalog,
  mod: Record<Ability, number>,
  effectsFor: (target: EffectTarget, conditions: Conditions) => ResolvedEffect[],
  play?: PlayContext,
  items: readonly ActiveSource[] = [],
): ArmorClassOption {
  if (play)
    return wornArmorClass([...res.sources, ...items], training, catalog, mod, effectsFor, play);
  const owned = Object.keys(equipment)
    .map((id) => lookup(catalog.armor, id))
    .filter((a): a is ArmorDef => a !== undefined);
  const shieldItem = training.includes("shield")
    ? (owned.find((a) => a.category === "shield") ?? null)
    : null;

  const bodies: { parts: Contribution[]; armor: ArmorDef | null; shieldAllowed: boolean }[] = [
    {
      parts: [
        { source: "base (unarmored)", value: 10 },
        { source: "Dex", value: mod.dex },
      ],
      armor: null,
      shieldAllowed: true,
    },
  ];
  for (const src of res.sources) {
    for (const calc of src.grants.ac_calculations) {
      bodies.push({
        parts: [
          { source: calc.name, value: calc.base },
          ...calc.abilities.map((a) => ({ source: ABBREVIATIONS[a], value: mod[a] })),
        ],
        armor: null,
        shieldAllowed: calc.shield,
      });
    }
  }
  for (const armor of owned) {
    if (armor.category === "shield" || !training.includes(armor.category)) continue;
    const parts: Contribution[] = [{ source: armor.name, value: armor.base_ac }];
    if (armor.dex_cap !== 0) {
      const dex = armor.dex_cap === null ? mod.dex : Math.min(mod.dex, armor.dex_cap);
      const cap = armor.dex_cap === null ? "" : ` (max ${armor.dex_cap})`;
      parts.push({ source: `Dex${cap}`, value: dex });
    }
    bodies.push({ parts, armor, shieldAllowed: true });
  }

  let best: ArmorClassOption | null = null;
  let bestTotal = Number.NEGATIVE_INFINITY;
  for (const body of bodies) {
    for (const shield of body.shieldAllowed && shieldItem ? [null, shieldItem] : [null]) {
      const conditions = armorConditions(body.armor, shield);
      const parts = [...body.parts];
      if (shield) parts.push({ source: shield.name, value: shield.base_ac });
      for (const [op, value, source] of effectsFor("ac", conditions)) {
        if (op === "add") parts.push({ source, value });
      }
      const total = parts.reduce((sum, p) => sum + p.value, 0);
      if (total > bestTotal) {
        best = { parts, armor: body.armor, shield };
        bestTotal = total;
      }
    }
  }
  return best as ArmorClassOption;
}

/**
 * In play, AC comes from what the character actually wears: the equipped armor (or no armor,
 * with the best unarmored calculation) and the equipped Shield, plus magic bonuses.
 */
function wornArmorClass(
  sources: readonly ActiveSource[],
  training: readonly string[],
  catalog: Catalog,
  mod: Record<Ability, number>,
  effectsFor: (target: EffectTarget, conditions: Conditions) => ResolvedEffect[],
  play: PlayContext,
): ArmorClassOption {
  const worn = (category: (c: string) => boolean) => {
    const item = play.items.find((i) => {
      const a = lookup(catalog.armor, i.base);
      return i.equipped && a && category(a.category);
    });
    if (!item) return null;
    let def = lookup(catalog.armor, item.base) as ArmorDef;
    if (item.magic?.ignores_armor_penalties)
      def = { ...def, strength: null, stealth_disadvantage: false };
    const bonus = item.magic && item.active ? item.magic.bonus.ac : 0;
    return { def: { ...def, name: item.name }, bonus };
  };
  const body = worn((c) => c !== "shield");
  const shield = worn((c) => c === "shield");
  const options: { parts: Contribution[]; ok: boolean }[] = [];
  if (body) {
    const parts: Contribution[] = [{ source: body.def.name, value: body.def.base_ac + body.bonus }];
    if (body.def.dex_cap !== 0) {
      const dex = body.def.dex_cap === null ? mod.dex : Math.min(mod.dex, body.def.dex_cap);
      parts.push({
        source: `Dex${body.def.dex_cap === null ? "" : ` (max ${body.def.dex_cap})`}`,
        value: dex,
      });
    }
    options.push({ parts, ok: true });
  } else {
    options.push({
      parts: [
        { source: "base (unarmored)", value: 10 },
        { source: "Dex", value: mod.dex },
      ],
      ok: true,
    });
    for (const src of sources) {
      for (const calc of src.grants.ac_calculations) {
        options.push({
          parts: [
            { source: calc.name, value: calc.base },
            ...calc.abilities.map((a) => ({ source: ABBREVIATIONS[a], value: mod[a] })),
          ],
          ok: calc.shield || !shield,
        });
      }
    }
    for (const { spell: id } of play.lasting ?? []) {
      const spell = lookup(catalog.spells, id);
      const base = spell?.mechanics?.lasts?.unarmored_ac;
      if (!spell || !base) continue;
      const parts = [
        { source: spell.name, value: base },
        { source: "Dex", value: mod.dex },
      ];
      options.push({ parts, ok: true });
    }
  }
  const conditions = armorConditions(body?.def ?? null, shield?.def ?? null);
  let best: ArmorClassOption | null = null;
  let bestTotal = Number.NEGATIVE_INFINITY;
  for (const option of options.filter((o) => o.ok)) {
    const parts = [...option.parts];
    // SRD p. 92: "You gain the Armor Class benefit of a Shield only if you have training with it."
    if (shield && training.includes("shield"))
      parts.push({ source: shield.def.name, value: shield.def.base_ac + shield.bonus });
    for (const [op, value, source] of effectsFor("ac", conditions)) {
      if (op === "add") parts.push({ source, value });
    }
    const total = parts.reduce((sum, p) => sum + p.value, 0);
    if (total > bestTotal) {
      best = { parts, armor: body?.def ?? null, shield: shield?.def ?? null };
      bestTotal = total;
    }
  }
  return best as ArmorClassOption;
}

/** The spells of the Circle of the Land that a Druid has now (Natural Recovery; our addition). */
export function landSpells(res: Resolution): string[] {
  return res.sources
    .filter((s) => /^subclass:.*#land=/.test(s.key))
    .flatMap((s) => s.grants.spells);
}

/** Limited-use features with their maximum now; a later definition of the same key wins. */
/** Resources and toggles of a class are keyed by the class (`barbarian:rage`), others by source. */
function usesScope(src: ActiveSource): string {
  return src.feat === null && src.feature === null && src.class_id ? src.class_id : src.key;
}

function limitedUses(
  res: Resolution,
  catalog: Catalog,
  mod: Record<Ability, number>,
  pb: number,
  classLevels: ReadonlyMap<string, number>,
): UsesLine[] {
  const byKey = new Map<string, { line: UsesLine; level: number }>();
  for (const src of res.sources) {
    for (const r of src.grants.resources) {
      const key = `${usesScope(src)}:${r.id}`;
      const classLevel = src.class_id ? (classLevels.get(src.class_id) ?? 0) : 0;
      let max = 0;
      if (r.max.value !== null) max = r.max.value;
      else if (r.max.progression !== null) {
        const cls = lookup(catalog.classes, src.class_id);
        const value = cls?.progression[r.max.progression]?.[classLevel - 1];
        max = typeof value === "number" ? value : 0;
      } else if (r.max.ability !== null)
        // "twice your Wizard level plus your Intelligence modifier" (Arcane Ward; P53)
        max = mod[r.max.ability] + (r.max.per_class_level ?? 0) * classLevel;
      else if (r.max.proficiency) max = pb;
      else if (r.max.per_class_level !== null) max = r.max.per_class_level * classLevel;
      max = Math.max(max, r.max.min) + (r.max.plus ?? 0);
      const previous = byKey.get(key);
      const { chosen } = r.casts ?? {};
      const pick = chosen ? res.choice(`${src.key}#${chosen.choice}`) : undefined;
      const spell = pick && res.selected(pick)[chosen?.second ? 1 : 0];
      let casts = r.casts && chosen ? { ...r.casts, spells: spell ? [spell] : [] } : r.casts;
      // Only what the class level has reached (P37).
      if (casts?.costs) {
        const costs = casts.costs.filter((x) => x.level <= classLevel);
        const raises = casts.raises?.filter((x) => x.level <= classLevel).slice(-1);
        casts = { ...casts, costs, raises, spells: costs.flatMap((x) => x.spells) };
      }
      if (!previous || src.level >= previous.level) {
        byKey.set(key, {
          line: {
            key,
            name: r.name,
            max,
            recharge: r.recharge,
            short_rest_regain: r.short_rest_regain,
            ...(casts ? { casts } : {}),
            long_rest_regain: r.long_rest_regain,
          },
          level: src.level,
        });
      }
    }
  }
  return [...byKey.values()].map(({ line }) => {
    // War God's Blessing has no uses of its own, but those of Channel Divinity (P35).
    const pool = poolOf(line);
    return pool ? { ...line, max: byKey.get(pool)?.line.max ?? 0 } : line;
  });
}

/** The key of the resource whose uses this one spends instead of its own (P35). */
export function poolOf({ key, casts }: Pick<UsesLine, "key" | "casts">): string | null {
  return casts?.spends ? `${key.split(":")[0]}:${casts.spends}` : null;
}

function spellcastingSummary(
  res: Resolution,
  catalog: Catalog,
  mod: Record<Ability, number>,
  pb: number,
  classLevels: ReadonlyMap<string, number>,
  spellAttackBonus = 0,
  spellSaveBonus = 0,
): {
  spellcasting: SpellcastingLine[];
  slots: number[];
  pact: DerivedSheet["pact_magic"];
  spells: SpellLine[];
  spellbook: string[];
} {
  const spellcasting: SpellcastingLine[] = [];
  const given = spellsGiven(res);
  let casterLevel = 0;
  let pact: DerivedSheet["pact_magic"] = null;
  let own: { level: number; slots: readonly number[] } | null = null;
  for (const src of res.sources) {
    const sc = src.grants.spellcasting;
    if (!sc) continue;
    const ability = res.resolveRef(src, sc.ability) as Ability | null;
    spellcasting.push({
      source: src.name,
      list: sc.list === null ? null : res.resolveRef(src, sc.list),
      ability,
      save_dc: ability ? 8 + pb + mod[ability] + spellSaveBonus : null,
      attack_bonus: ability ? pb + mod[ability] + spellAttackBonus : null,
      progression: sc.progression,
      spells: [...(given.get(src) ?? [])],
    });
    const classLevel = src.class_id ? (classLevels.get(src.class_id) ?? 0) : 0;
    if (sc.progression === "full") casterLevel += classLevel;
    else if (sc.progression === "half") casterLevel += Math.ceil(classLevel / 2);
    // A third, rounded up: what the one-third casters' own slot tables give at every level.
    else if (sc.progression === "third") casterLevel += Math.ceil(classLevel / 3);
    else if (sc.progression === "own") {
      own = { level: classLevel, slots: sc.own_slots?.[classLevel - 1] ?? [] };
    } else if (sc.progression === "pact") {
      const row = sc.pact_slots[classLevel - 1];
      if (row) pact = { slots: row.count, slot_level: row.level };
    }
  }
  // The witch's own table. With another class's slots, her levels count as two-thirds of a full
  // caster's instead.
  if (own && casterLevel > 0) casterLevel += Math.floor((own.level * 2) / 3);
  else if (own) return { spellcasting, slots: [...own.slots], pact, ...spellLines(res, catalog) };
  const slots =
    casterLevel > 0 ? [...(catalog.creation.spell_slots[Math.min(casterLevel, 20) - 1] ?? [])] : [];

  return { spellcasting, slots, pact, ...spellLines(res, catalog) };
}

/**
 * The spells that come from each spellcasting feature. A source without spellcasting of its own gives
 * them through what it is a part of (a lineage through its species), else through its class (a
 * subclass). Our addition.
 */
function spellsGiven(res: Resolution): Map<ActiveSource, Set<string>> {
  const casting = res.sources.filter((src) => src.grants.spellcasting);
  const given = new Map(casting.map((src) => [src, new Set<string>()]));
  const add = (src: ActiveSource, ids: readonly string[]) => {
    const through =
      casting.find((x) => x === src) ??
      casting.find(
        (x) => src.key.startsWith(x.key) && "#+@".includes(src.key.charAt(x.key.length)),
      ) ??
      casting.find((x) => src.class_id !== null && x.class_id === src.class_id);
    if (through) for (const id of ids) given.get(through)?.add(id);
  };
  for (const src of res.sources) {
    add(src, src.grants.cantrips);
    add(src, src.grants.spells);
    for (const { casts } of src.grants.resources) {
      add(src, casts?.spells ?? []);
      add(src, casts?.costs?.flatMap(({ spells }) => spells) ?? []);
    }
  }
  for (const choice of res.choices) {
    if (choice.definition.kind === "spell") add(choice.source, res.contributed(choice));
  }
  return given;
}

/** The spells a character knows or has prepared, and those in its spellbook. */
function spellLines(
  res: Resolution,
  catalog: Catalog,
): { spells: SpellLine[]; spellbook: string[] } {
  const spells = new Map<string, SpellLine>();
  const add = (id: string, source: string, always: boolean) => {
    const spell = lookup(catalog.spells, id);
    if (spell && !spells.has(id)) {
      spells.set(id, { id, name: spell.name, level: spell.level, source, always_prepared: always });
    }
  };
  for (const src of res.sources) {
    for (const id of src.grants.cantrips) add(id, src.name, false);
    for (const id of src.grants.spells) add(id, src.name, true);
  }
  const spellbook: string[] = [];
  for (const choice of res.choices) {
    if (choice.definition.kind !== "spell" || choice.definition.known_only) continue;
    // A choice that others prepare from (a spellbook) isn't itself prepared.
    const tag = choice.definition.tag;
    const isPool = tag !== null && res.choices.some((c) => c.definition.subset_of === tag);
    for (const id of res.contributed(choice)) {
      if (isPool) spellbook.push(id);
      else add(id, choice.source.name, choice.definition.always_prepared);
    }
  }
  const sorted = [...spells.values()].sort((a, b) => a.level - b.level);
  return { spells: sorted, spellbook };
}

interface AttackContext {
  catalog: Catalog;
  scores: Record<Ability, number>;
  pb: number;
  weaponProfs: readonly string[];
  masteries: readonly string[];
  rangedBonus: readonly ResolvedEffect[];
  /** Bonuses to every weapon attack roll (Sacred Weapon). */
  weaponBonus: readonly ResolvedEffect[];
  featIds: ReadonlySet<string>;
  /** Martial Arts die size (6 = d6) while it applies, else 0. */
  martialArtsDie: number;
  /** The Bardic Inspiration die of Dazzling Footwork (College of Dance), else 0 (our addition). */
  danceDie: number;
}

/** What an Unarmed Strike with Dazzling Footwork says of itself (College of Dance; our addition). */
export const DANCING = "Dazzling Footwork";

function unarmedStrike(ctx: AttackContext): AttackLine {
  const strMod = abilityModifier(ctx.scores.str);
  const dexMod = abilityModifier(ctx.scores.dex);
  const line = (bonus: number, parts: DamagePart[], notes: string[]): AttackLine => ({
    name: "Unarmed Strike",
    kind: "melee",
    // Martial Arts uses Dexterity when it's higher.
    ability: ctx.martialArtsDie && dexMod > strMod ? "dex" : "str",
    weapon: false,
    properties: [],
    riders: [],
    attack_bonus: bonus,
    damage: formatDamage(parts),
    damage_type: "bludgeoning",
    damage_parts: parts,
    two_handed_damage_parts: null,
    light_extra_damage_parts: null,
    cleave_damage_parts: null,
    mastery: null,
    notes,
    reach: 5,
    range: null,
  });
  if (ctx.danceDie && ctx.danceDie >= ctx.martialArtsDie) {
    const best = Math.max(strMod, dexMod);
    const parts = [{ dice: `1d${ctx.danceDie}`, bonus: dexMod, type: "bludgeoning" }];
    const made = line(best + ctx.pb, parts, [DANCING]);
    return { ...made, ability: dexMod >= strMod ? "dex" : "str" };
  }
  if (!ctx.martialArtsDie) {
    // 1 + Strength modifier, never below 0.
    const parts = [{ dice: null, bonus: Math.max(0, 1 + strMod), type: "bludgeoning" }];
    return line(strMod + ctx.pb, parts, []);
  }
  const abilityMod = Math.max(strMod, dexMod);
  const parts = [{ dice: `1d${ctx.martialArtsDie}`, bonus: abilityMod, type: "bludgeoning" }];
  return line(abilityMod + ctx.pb, parts, [
    "Martial Arts",
    "Bonus Action: one extra Unarmed Strike",
  ]);
}

/** Whether an attack is an Unarmed Strike, whatever it is called (our addition). */
export const isUnarmed = (line: Pick<AttackLine, "name" | "unarmed"> | undefined): boolean =>
  line?.name === "Unarmed Strike" || line?.unarmed === true;

/**
 * The half-lamp's Bite (Arbanis, Chapter 5; our addition): an Unarmed Strike with "Strength or
 * Dexterity for the attack and damage rolls", and 1d4 plus that modifier "in place of the strike's
 * normal damage", so also in place of a Monk's Martial Arts die.
 */
function biteLine(ctx: AttackContext): AttackLine {
  const strMod = abilityModifier(ctx.scores.str);
  const dexMod = abilityModifier(ctx.scores.dex);
  const ability = dexMod > strMod ? "dex" : "str";
  const bonus = Math.max(strMod, dexMod);
  const parts = [{ dice: "1d4", bonus, type: "piercing" }];
  return {
    ...unarmedStrike(ctx),
    name: "Bite",
    unarmed: true,
    ability,
    attack_bonus: bonus + ctx.pb,
    damage: formatDamage(parts),
    damage_type: "piercing",
    damage_parts: parts,
    notes: ["an Unarmed Strike"],
  };
}

function attackLine(
  w: WeaponDef,
  ctx: AttackContext,
  magic: { name: string; attack: number; damage: number; pact?: boolean } = {
    name: w.name,
    attack: 0,
    damage: 0,
  },
): AttackLine {
  const strMod = abilityModifier(ctx.scores.str);
  const dexMod = abilityModifier(ctx.scores.dex);
  const chaMod = abilityModifier(ctx.scores.cha);
  const martialArts = ctx.martialArtsDie > 0 && isMonkWeapon(w);
  // Finesse (and Martial Arts): the better of Strength and Dexterity.
  let ability: Ability;
  if (w.properties.includes("finesse") || martialArts) ability = dexMod > strMod ? "dex" : "str";
  else ability = w.kind === "ranged" ? "dex" : "str";
  let abilityMod = ability === "dex" ? dexMod : strMod;
  // Pact of the Blade (SRD p. 74; P26): proficiency and Charisma for attack and damage rolls.
  if (magic.pact && chaMod >= abilityMod) {
    ability = "cha";
    abilityMod = chaMod;
  }
  const proficient = Boolean(magic.pact) || isWeaponProficient(w, ctx.weaponProfs);
  let bonus = abilityMod + (proficient ? ctx.pb : 0);
  const notes: string[] = [];
  if (magic.pact) notes.push("Pact Weapon");
  if (w.kind === "ranged") bonus += ctx.rangedBonus.reduce((sum, [, v]) => sum + v, 0);
  bonus += ctx.weaponBonus.reduce((sum, [, v]) => sum + v, 0);
  if (!proficient) notes.push("not proficient");
  const needed: Ability = w.kind === "melee" ? "str" : "dex";
  const tooHeavy = w.properties.includes("heavy") && ctx.scores[needed] < 13;
  if (tooHeavy) notes.push(`Disadvantage (Heavy, ${ABILITY_NAMES[needed]} < 13)`);
  if (w.range) notes.push(`range ${w.range}`);
  const twoHandedMelee =
    w.kind === "melee" &&
    (w.properties.includes("two-handed") || w.properties.includes("versatile"));
  if (ctx.featIds.has("great-weapon-fighting") && twoHandedMelee) {
    notes.push("GWF: treat 1-2 on damage dice as 3 (two hands)");
  }
  let die = w.damage;
  if (martialArts) {
    notes.push("Martial Arts");
    const sides = Number(/^1d(\d+)$/.exec(w.damage)?.[1] ?? 0);
    if (sides < ctx.martialArtsDie) die = `1d${ctx.martialArtsDie}`;
  }
  // A fixed amount (Blowgun: 1) gets no ability modifier (SRD "Damage Rolls").
  const part = (dice: string): DamagePart =>
    /^\d+$/.test(dice)
      ? { dice: null, bonus: Number(dice) + magic.damage, type: w.damage_type }
      : { dice, bonus: abilityMod + magic.damage, type: w.damage_type };
  const parts = [part(die)];
  const twoHanded = w.versatile_damage ? [part(w.versatile_damage)] : null;
  // The Light property's extra attack: "you don't add your ability modifier to the extra
  // attack's damage unless that modifier is negative" (Two-Weapon Fighting: you do).
  const keepModifier = abilityMod < 0 || ctx.featIds.has("two-weapon-fighting");
  const withoutModifier = (keep: boolean) =>
    parts.map((p) => (keep || p.dice === null ? p : { ...p, bonus: p.bonus - abilityMod }));
  const lightExtra = w.properties.includes("light") ? withoutModifier(keepModifier) : null;
  let damage = formatDamage(parts);
  if (twoHanded) damage += ` (${formatDamage(twoHanded)} two-handed)`;
  const mastery = ctx.masteries.includes(w.id)
    ? (lookup(ctx.catalog.masteries, w.mastery)?.name ?? null)
    : null;
  // Cleave: "don't add your ability modifier to that damage unless that modifier is negative".
  const cleave =
    mastery !== null && w.mastery === "cleave" ? withoutModifier(abilityMod < 0) : null;
  return {
    name: magic.name,
    kind: w.kind,
    ability,
    weapon: true,
    properties: w.properties,
    riders: [],
    attack_bonus: bonus + magic.attack,
    damage,
    damage_type: w.damage_type,
    damage_parts: parts,
    two_handed_damage_parts: twoHanded,
    light_extra_damage_parts: lightExtra,
    cleave_damage_parts: cleave,
    mastery,
    notes,
    // Reach adds 5 feet; a thrown or ranged weapon has a range ("20/60").
    reach: w.kind === "melee" ? (w.properties.includes("reach") ? 10 : 5) : null,
    range: parseRange(w.range),
    ...(isMonkWeapon(w) ? { monk_weapon: true } : {}),
    ...(magic.pact ? { pact_weapon: true } : {}),
    ...(tooHeavy ? { too_heavy: needed } : {}),
  };
}

/** A rider with its damage worked out for its source's class level. */
interface ResolvedRider {
  readonly def: DamageRider;
  readonly source: string;
  readonly dice: string | null;
  readonly bonus: number;
}

function resolveRider(
  def: DamageRider,
  src: ActiveSource,
  catalog: Catalog,
  classLevels: ReadonlyMap<string, number>,
): ResolvedRider | null {
  const rider = plainRider(def, src, catalog, classLevels);
  if (!rider || !def.half_level) return rider;
  const level = src.class_id ? (classLevels.get(src.class_id) ?? 0) : 0;
  return { ...rider, bonus: rider.bonus + Math.floor(level / 2) };
}

function plainRider(
  def: DamageRider,
  src: ActiveSource,
  catalog: Catalog,
  classLevels: ReadonlyMap<string, number>,
): ResolvedRider | null {
  let value: string | number | undefined;
  if (typeof def.damage === "string") value = def.damage;
  else {
    const cls = lookup(catalog.classes, src.class_id);
    const classLevel = src.class_id ? (classLevels.get(src.class_id) ?? 0) : 0;
    value = cls?.progression[def.damage.progression]?.[classLevel - 1];
  }
  // "{progression, die}": that many dice ("+2" Rage Damage → 2d6).
  if (typeof def.damage !== "string" && def.damage.die && value !== undefined) {
    const count = typeof value === "number" ? value : Number(value);
    return count > 0
      ? { def, source: src.name, dice: `${count}d${def.damage.die}`, bonus: 0 }
      : null;
  }
  if (typeof value === "number") return { def, source: src.name, dice: null, bonus: value };
  if (value === undefined) return null;
  if (/^\d+d\d+$/.test(value)) return { def, source: src.name, dice: value, bonus: 0 };
  if (/^[+-]?\d+$/.test(value)) return { def, source: src.name, dice: null, bonus: Number(value) };
  return null;
}

function riderApplies(rider: DamageRider, line: AttackLine, beastly: boolean): boolean {
  const to = rider.applies_to;
  // Primal Strike: "using a weapon or a Beast form's attack in Wild Shape".
  if (beastly && to.beast_form) return true;
  if (to.ability !== null && line.ability !== to.ability) return false;
  if (to.weapon && !line.weapon) return false;
  if (to.weapons && !(line.base && to.weapons.includes(line.base))) return false;
  if (to.any_of.length && !to.any_of.some((x) => x === line.kind || line.properties.includes(x))) {
    return false;
  }
  return true;
}

/**
 * An attack line with the damage that something it wears adds, as text such as "+2" or "1d6" (our
 * addition): Bracers of Archery on a creature with a stat block.
 */
export function withPlainRiders(line: AttackLine, defs: readonly DamageRider[]): AttackLine {
  const riders = defs.flatMap((def): ResolvedRider[] => {
    if (typeof def.damage !== "string") return [];
    const dice = /^\d+d\d+$/.test(def.damage) ? def.damage : null;
    return [{ def, source: def.name, dice, bonus: dice ? 0 : Number(def.damage) }];
  });
  return riders.length
    ? { ...withRiders(line, riders), base: line.base, riders: line.riders }
    : line;
}

/**
 * Add riders to the attack lines they apply to: automatic ones (Rage Damage) become a damage part
 * of the weapon's type; the others are listed for `makeAttack`.
 */
function withRiders(
  line: AttackLine,
  riders: readonly ResolvedRider[],
  /** One of the attacks of the Wild Shape form it is in. */
  beastly = false,
): AttackLine {
  let parts = [...line.damage_parts];
  let twoHanded = line.two_handed_damage_parts ? [...line.two_handed_damage_parts] : null;
  let lightExtra = line.light_extra_damage_parts ? [...line.light_extra_damage_parts] : null;
  let cleave = line.cleave_damage_parts ? [...line.cleave_damage_parts] : null;
  const notes = [...line.notes];
  const optional: AttackRider[] = [];
  for (const r of riders) {
    if (!riderApplies(r.def, line, beastly)) continue;
    const type = r.def.type === "weapon" ? line.damage_type : r.def.type;
    if (r.def.automatic && typeof type === "string") {
      const part = { dice: r.dice, bonus: r.bonus, type, from: r.def.name };
      parts = [...parts, part];
      if (twoHanded) twoHanded = [...twoHanded, part];
      if (lightExtra) lightExtra = [...lightExtra, part];
      if (cleave) cleave = [...cleave, part];
      notes.push(`${r.def.name} ${formatDamage([part]).replace(/^(\d)/, "+$1")}`);
    } else {
      optional.push({
        id: r.def.id,
        name: r.def.name,
        dice: r.dice,
        bonus: r.bonus,
        type,
        once_per_turn: r.def.once_per_turn,
        own_turn: r.def.own_turn,
        requires: r.def.requires,
      });
    }
  }
  let damage = formatDamage(parts);
  if (twoHanded) damage += ` (${formatDamage(twoHanded)} two-handed)`;
  return {
    ...line,
    damage,
    damage_parts: parts,
    two_handed_damage_parts: twoHanded,
    light_extra_damage_parts: lightExtra,
    cleave_damage_parts: cleave,
    riders: optional,
    notes,
  };
}

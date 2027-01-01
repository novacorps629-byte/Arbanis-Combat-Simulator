/**
 * Combatants: what combat needs to know about a creature, whatever it comes from (a character's
 * build and play state, a monster stat block, the old `Character` snapshot).
 *
 * A combatant is a read-only view. Resolving an attack doesn't change anything: it returns the
 * rolls and the damage instances, and the caller applies them to the target's own state (for a
 * character, the play action `{ type: "damage", instances, critical }`).
 */

import type { Table } from "../content/catalog";
import type { Character } from "../models/character";
import {
  ABILITIES,
  ABILITY_NAMES,
  type Ability,
  type AdvantageTarget,
  type ConditionDef,
  DAMAGE_TYPES,
  type DamageType,
  type DamageWhen,
  type FeatureRule,
  type MonsterDamage,
  type MonsterDef,
  type MonsterEffect,
  type MonsterTargets,
  SKILL_ABILITY,
  type Skill,
  type SpellArea,
  type SpellDef,
  skillName,
} from "../models/content";
import type { Message } from "../models/messages";
import {
  countsAgainst,
  type DamageInstance,
  type DamagePart,
  type DamageResult,
  type Defenses,
  formatDamage,
  isBloodied,
  isPlain,
  type RolledDamage,
  rollDamage,
  rollDamageTwice,
  takeDamage,
} from "./damage";
import { abilityModifier, parseDiceExpression, roll as rollDice } from "./dice";
import { spaceForSize } from "./grid";
import { message, plainMessage, RuleError, texts } from "./messages";
import { mathRng, type Rng } from "./rng";
import type { AttackLine } from "./sheet";
import { parseRange } from "./weapons";

export const ROLL_MODES = ["normal", "advantage", "disadvantage"] as const;
export type RollMode = (typeof ROLL_MODES)[number];

/** A way the combatant casts spells: the list it covers, its save DC and attack bonus. */
export interface CombatantSpellcasting {
  /** `Wizard`, `Magic Initiate`… */
  readonly source: string;
  /** Spell list id, or `null` for a fixed set of spells. */
  readonly list: string | null;
  readonly ability: Ability;
  readonly save_dc: number;
  readonly attack_bonus: number;
  /** The spellcasting ability modifier (added by Cure Wounds and similar). */
  readonly modifier: number;
  /** The spells that come from this feature, for a character (our addition). */
  readonly spells?: readonly string[];
}

/**
 * The spellcasting feature that a creature casts a spell with: the one that gives it the spell, else
 * one whose list has it (a scroll), else any. Of several, the one with the highest save DC. So a
 * subclass's spells use the class's ability, even when a feat's list has them too. Our addition.
 */
export function spellcastingFor<T extends Omit<CombatantSpellcasting, "ability">>(
  lines: readonly T[],
  spell: Pick<SpellDef, "id" | "lists">,
): T | undefined {
  const gives = lines.filter((x) => x.spells?.includes(spell.id));
  const listed = lines.filter((x) => x.list !== null && spell.lists.includes(x.list));
  const from = gives.length ? gives : listed.length ? listed : lines;
  return from.reduce<T | undefined>(
    (top, x) => (!top || x.save_dc > top.save_dc ? x : top),
    undefined,
  );
}

export interface Combatant {
  /** Its id in an encounter, when it comes from one (who answers its decisions). */
  readonly id?: string;
  readonly name: string;
  /** Character level (cantrip damage grows at 5, 11 and 17). */
  readonly level: number;
  readonly armor_class: number;
  readonly hp: number;
  readonly temp_hp: number;
  readonly max_hp: number;
  /** At half its Hit Point maximum or fewer (`isBloodied`). */
  readonly bloodied: boolean;
  readonly proficiency_bonus: number;
  readonly modifiers: Readonly<Record<Ability, number>>;
  /** Saving throw bonuses (proficiency and penalties such as Exhaustion included). */
  readonly saving_throws: Readonly<Record<Ability, number>>;
  /** Ability check bonuses without a skill. */
  readonly ability_checks: Readonly<Record<Ability, number>>;
  /** Skill check bonuses by skill id (a monster lists only its proficient skills). */
  readonly skills: Readonly<Record<string, number>>;
  readonly defenses: Readonly<Required<Defenses>>;
  /** Its Resistance to Fire comes only from being underwater (our addition). */
  readonly soaked?: boolean;
  /** Active condition ids, implied ones included. */
  readonly conditions: readonly string[];
  readonly attacks: readonly AttackLine[];
  /** The lowest d20 roll that's a Critical Hit with these attacks (20; 19 for a Champion). */
  readonly critical_hit_on: number;
  readonly attacks_per_action: number;
  readonly spellcasting: readonly CombatantSpellcasting[];
  /** Advantage on saving throws or checks (`save.str` while raging). */
  readonly advantages: readonly AdvantageTarget[];
  /** Can't cast spells or concentrate (Rage), or can't cast in armor it isn't trained with. */
  readonly no_spells: boolean;
  /** Armor worn without training: Disadvantage on every Strength and Dexterity test (SRD p. 92). */
  readonly untrained_armor?: string | null;
  /** Conditions it can't have (a monster's Immunities). */
  readonly condition_immunities: readonly string[];
  /** Advantage on saving throws against spells (Magic Resistance). */
  readonly magic_resistance?: boolean;
  /** Whose Enchantment spell it saves against, for a Staff of Charming (our addition, P46). */
  readonly enchanted?: { readonly by: string; readonly spell: string; readonly level: number };
  /** Its saves against magic succeed and spell attacks miss it, by this trait (our addition). */
  readonly magic_proof?: string;
  /** Saving throw effects it can use (a breath weapon), resolved by `useSaveAction`. */
  readonly save_actions: readonly SaveActionLine[];
  /** How its conditions change rolls (`conditionRolls`). */
  readonly condition_rolls: ConditionRolls;
  /** The save being made succeeds without a roll, because of this (Stillsong; our addition). */
  readonly sure_saves?: string;
  /** Legendary actions it can take after another creature's turn (a monster's). */
  readonly legendary_actions: readonly LegendaryActionLine[];
  /**
   * Legendary Resistance uses left: while above 0, a failed saving throw succeeds instead (SRD
   * "Legendary Resistance"), and the result says so.
   */
  readonly legendary_resistance: number;
  /** Its size, lowercase (`medium`; the first of a stat block's "Medium or Small"), if known. */
  readonly size: string | null;
  /** Squares on a side of its space on the grid (`spaceForSize`: Large 2, Huge 3…). */
  readonly space: number;
  /** Rules in code its features switch on (`evasion`, `reliable_talent`, `potent_cantrip`). */
  readonly rules: readonly FeatureRule[];
  /** Skills it's proficient in (Reliable Talent). */
  readonly proficient_skills: readonly string[];
  /** Ability modifiers its features add to some spells' damage (Potent Spellcasting). */
  readonly spell_damage: readonly SpellDamageBonus[];
  /**
   * A Bardic Inspiration die it holds (8 for a d8): rolled and added to its next failed D20 Test
   * that a die can change (not a natural 1 attack roll, not an automatic failure).
   */
  readonly inspiration_die: number | null;
  /**
   * Indomitable: the bonus a reroll of a failed save gets (the Fighter level), while a use is
   * left; `null` without it.
   */
  readonly indomitable?: number | null;
  /** The bonus of a reroll with Fanatical Focus, while it can (Path of the Zealot; our addition). */
  readonly fanatical_focus?: number | null;
  /** It can take a Reaction to reroll it (Living Legend of the Oath of Glory; our addition). */
  readonly living_legend?: boolean;
  /** The Superiority Die it can add to a failed check with one of these skills (our addition). */
  readonly maneuver_checks?: { readonly die: number; readonly skills: readonly string[] } | null;
  /** Dice on its rolls for a while (Bless, Bane). */
  readonly roll_dice?: readonly RollDie[];
  /** Advantage or Disadvantage on its rolls, or on attacks against it, for a while. */
  readonly roll_modes?: readonly RollModeEffect[];
  /** Advantage on saves against these conditions for a while (Protection from Poison; P22). */
  readonly save_against?: readonly string[];
  /** A 1 on its d20 is rolled again (Lucky; P38). */
  readonly luck?: boolean;
  /** Dice that heal it count as their highest number (Beacon of Hope; P22). */
  readonly heals_most?: boolean;
  /** It has Heroic Inspiration to spend (a character's; the caller takes it away). */
  readonly heroic_inspiration?: boolean;
  /** AC it has only against ranged attack rolls (Arrow-Catching Shield; our addition). */
  readonly ranged_ac?: number;
  // Our additions, for the martial classes (P21).
  /** Its Strength score (Indomitable Might). */
  readonly strength?: number;
  /** Damage it adds when it rolls a 20 for an attack (Overwhelming Strike). */
  readonly overwhelming_strike?: number | null;
  /** It can still use these: Second Wind, a Focus Point, Stroke of Luck, Peerless Aim. */
  readonly tactical_mind?: boolean;
  readonly disciplined_survivor?: boolean;
  readonly stroke_of_luck?: boolean;
  readonly peerless_aim?: boolean;
  // Our additions, for the Bard and the Warlock (P26).
  /** College of Lore level 14 (SRD p. 35): Bardic Die size while a use is left. */
  readonly peerless_skill?: number | null;
  /** How many uses are left for it: each attack of a spell can take one. */
  readonly peerless_uses?: number;
  /** Fiend Patron level 6 (SRD p. 76): add 1d10 to an ability check or saving throw while a use is left. */
  readonly dark_ones_own_luck?: boolean;
}

/** An ability modifier added to the damage of matching spells, worked out (`bonus`). */
export interface SpellDamageBonus {
  readonly name: string;
  readonly bonus: number;
  /** Dice it adds, of the spell's (first) damage type; `null`: none. */
  readonly dice?: string | null;
  readonly cantrip: boolean;
  readonly list: string | null;
  /** Spells of other lists that count for it too: a Druid's Circle Spells (our addition). */
  readonly also?: readonly string[];
  readonly school: string | null;
  readonly damage_type: string | null;
  readonly one_roll: boolean;
  /** Only this spell's damage (Agonizing Blast's cantrip), or any matching one. */
  readonly spell?: string | null;
}

/**
 * A choice made after seeing a roll and before its consequences: add a Bardic Inspiration die
 * to a failed D20 Test, spend Legendary Resistance on a failed save, halve a hit with Uncanny
 * Dodge. `recommended` is the automatic answer: only when it can turn the failure into a success
 * (always, for the last two).
 */
export interface Decision {
  readonly kind:
    | "inspiration"
    | "legendary_resistance"
    | "uncanny_dodge"
    | "hunters_defense"
    | "zone_force"
    | "indomitable"
    | "ring_of_evasion"
    // Our additions, for staffs and rods (P46): what a hit does more, a spell to absorb, and an
    // Enchantment spell to resist or to turn back.
    | "item_hit"
    | "absorb_spell"
    | "resist_enchantment"
    | "reflect_enchantment"
    | "deflect_attacks"
    | "relentless_rage"
    | "roll_reaction"
    | "before_roll"
    | "parry"
    | "redirect"
    | "heroic_inspiration"
    /** Whom to aim at instead (Sanctuary); no loses the attack or the spell (P22). */
    | "new_target"
    | "feather_fall"
    | "leap"
    // Our additions, for the Sorcerer (P24).
    | "empowered_spell"
    | "seeking_spell"
    // Our additions, for the martial classes (P21).
    | "tactical_mind"
    | "disciplined_survivor"
    | "stroke_of_luck"
    | "peerless_aim"
    | "slow_fall"
    | "fall_into_water"
    | "counterspell"
    /** Where to come back (Blink), one of several places (P24). */
    | "returns"
    /** Where someone else comes back (Banish), one of several places (P33). */
    | "puts_back"
    // Our additions, for the Bard and the Warlock (P26).
    | "peerless_skill"
    | "dark_ones_own_luck"
    | "chain_resistance"
    // Our additions, for monsters (P31): a hit's other effect, and a stat block's own reactions.
    | "instead"
    | "monster_reaction"
    // Our addition, for the witch (P35): a charm, whose options say what it costs and does.
    | "charm"
    // Our addition: whom a creature under a Crown of Madness attacks (P35).
    | "crown"
    /** A feature of a subclass outside the SRD, named in `about` (P50 to P53). */
    | "feature_choice";
  /** Who decides. */
  readonly combatant: Combatant;
  /** The question for the table, with the roll: "Brakka: Dexterity saving throw 7 vs 15…". */
  readonly question: string;
  /** `question` as a message (for translation). */
  readonly message: Message;
  readonly recommended: boolean;
  /**
   * More ways than yes: one is picked by its id (Redirect Attack: which ally). The first is the
   * one a plain yes takes.
   */
  readonly options?: readonly DecisionOption[];
  /** What it's about, as data a program can weigh. */
  readonly about?: DecisionAbout;
}

/** One way to say yes to a decision. */
export interface DecisionOption {
  readonly id: string;
  readonly label: string;
}

/** The moment a decision interrupts: who acts (`by`), on whom, and the feature it would use. */
export interface DecisionAbout {
  readonly moment:
    | "attack_declared"
    | "attack_rolled"
    | "attack_hits"
    | "save_declared"
    | "save_rolled"
    | "check_declared"
    | "initiative_declared"
    | "check_rolled"
    | "damage_rolled"
    | "damage"
    | "spell_cast"
    | "turn_starts"
    | "falls"
    | "missiles"
    // For the witch's charms (P35), and Passed Down (P36).
    | "creature_dies"
    | "save_succeeds"
    | "save_fails"
    | "legendary_action"
    | "spell_leaps"
    // For Banish (P33).
    | "comes_back"
    // Our additions, for staffs and rods (P46).
    | "item_hits"
    | "absorb"
    | "absorb_too_much"
    | "save_made";
  readonly by: string | null;
  readonly target: string | null;
  readonly feature: string;
  /** After a roll: its total so far, and what the feature adds (a die's size, with `die`). */
  readonly total?: number;
  readonly amount?: number;
  readonly die?: boolean;
  /** The d20 of a save that failed (Nearly Had Me; our addition). */
  readonly rolled?: number;
  /** An attack that missed: its damage types, and whether it was a melee attack (The Fox's Mask). */
  readonly types?: readonly string[];
  readonly melee?: boolean;
  /** The spell being cast and its level, when the one who reacts may know them (our addition). */
  readonly spell?: string;
  readonly level?: number;
  /** The Ledger-Keeper lends the slot for it (our addition). */
  readonly loan?: boolean;
  /** Whom that spell is about to affect, as declared (Spellwise; our addition). */
  readonly aims?: readonly string[];
  /** Whom it is about to hurt, and how much each (Hold the Line; our addition). */
  readonly hurts?: readonly { readonly id: string; readonly amount: number }[];
  /** What the rest of a hit should do on average (our addition). */
  readonly expects?: number;
  /** The conditions a failed save would bring (our addition, P34). */
  readonly against?: readonly string[];
  /** And the damage it would do to this creature on average, when that is known (our addition, P34). */
  readonly deals?: number;
}

/**
 * Whether it has Advantage on a save against magic: "against spells and other magical effects" (Magic
 * Resistance, Spellguard Shield), or only against `spell`s (Mantle of Spell Resistance; P46).
 */
export const resistsMagic = (c: Combatant, spell: boolean): boolean =>
  !!c.magic_resistance ||
  c.rules.includes("magic_resistance") ||
  (spell && c.rules.includes("spell_resistance"));

/** A decision asking `message` (its text is the `question`). */
export function decision(
  kind: Decision["kind"],
  combatant: Combatant,
  message: Message,
  recommended: boolean,
  more: Pick<Decision, "options" | "about"> = {},
): Decision {
  return { kind, combatant, question: message.text, message, recommended, ...more };
}

/** A d20 roll others can react to, after the roller's own choices and before its outcome. */
export interface ReactableRoll {
  readonly kind: "attack" | "save" | "check";
  readonly roller: Combatant;
  readonly total: number;
  /** The AC or DC it's against. */
  readonly target: number;
  /** The creature an attack is known to hit: only rerolls (Hagstone) are offered then. */
  readonly hits?: Combatant;
  /** Whom an attack is aimed at. */
  readonly at?: Combatant;
  /** Conditions a saving throw avoids or ends (Countercharm, SRD p. 33; P26). */
  readonly against?: readonly string[];
}

/** A d20 roll about to be made. */
export type RollToCome = Pick<ReactableRoll, "roller" | "at"> & {
  /** An Initiative roll is a check too, but nothing depends on whether it succeeds. */
  readonly kind: ReactableRoll["kind"] | "initiative";
  /** What it has to reach, for a save (P37). */
  readonly dc?: number;
  /** Advantage or Disadvantage it is about to be made with (Restore Balance; P53). */
  readonly mode?: () => RollMode;
};

/** What a reaction before a roll does to it: Advantage or Disadvantage, a die, or a d20 set. */
export interface BeforeReaction {
  readonly by: Combatant;
  readonly name: string;
  /** `normal`: neither Advantage nor Disadvantage counts (Restore Balance; P53). */
  readonly mode: "advantage" | "disadvantage" | "normal" | null;
  /** `die` and `bonus` are added or subtracted (0: no change to the total). */
  readonly sign: 1 | -1 | 0;
  readonly die: number | null;
  readonly bonus: number;
  /** The d20 is this number instead of being rolled. */
  readonly d20: number | null;
  /** Whether `auto` says yes to it: always, unless it says otherwise (P37). */
  readonly wise?: boolean;
  readonly used?: (amount: number) => void;
  /** Whether it can't be used any more: what was used before it took the Reaction (P35). */
  readonly gone?: () => boolean;
}

/** A die added to or taken from a creature's rolls for a while (Bless, Bane). */
export interface RollDie {
  readonly label: string;
  readonly rolls: readonly ReactableRoll["kind"][];
  /** Only with these abilities (saves and checks); empty: any. */
  readonly abilities: readonly Ability[];
  readonly dice: string | null;
  readonly bonus: number;
  readonly sign: 1 | -1;
}

/** Advantage or Disadvantage that lasts for a while, on some of a creature's rolls. */
export interface RollModeEffect {
  readonly label: string;
  readonly mode: "advantage" | "disadvantage";
  readonly rolls: readonly ReactableRoll["kind"][];
  /** Only with these abilities (saves and checks); empty: any. */
  readonly abilities: readonly Ability[];
  /** On attack rolls against it instead of its own. */
  readonly against: boolean;
}

/** Parry: `bonus` more AC against the melee attack that hit. Shield: against any attack. */
export interface ParryReaction {
  readonly name: string;
  readonly bonus: number;
  /** The hit misses, a Critical Hit too (Stutter; P38). */
  readonly misses?: boolean;
  /** The AC stays for later attacks (Shield). */
  readonly lasts?: boolean;
  /** The bonus is a die that `used` rolls, about this much (Combat Inspiration; our addition). */
  readonly likely?: number;
  /**
   * Pays for it. `false`: it came to nothing (a Shield that is countered). A number is the bonus.
   */
  readonly used: () => unknown;
}

/**
 * Another creature's reaction to a roll (Cutting Words: subtract a Bardic Inspiration die),
 * offered as a decision to `by`: `die` rolled (or not) plus `bonus`, added or subtracted
 * (`sign`); `used` hears how much it changed the roll, when taken.
 */
export interface RollReaction {
  readonly by: Combatant;
  readonly name: string;
  readonly sign: 1 | -1;
  readonly die: number | null;
  /** How many of them (Improve Fate: 2; our addition). */
  readonly dice?: number;
  readonly bonus: number;
  /** Whether the reactor wants this roll to fail (an enemy's) or succeed (an ally's). */
  readonly against: boolean;
  /** Countercharm (SRD p. 33; P26): reroll the failed save with Advantage. */
  readonly reroll_advantage?: boolean;
  /** Nobody Is Forced (P38): reroll the failed save as it was rolled. */
  readonly reroll_plain?: boolean;
  readonly used?: (amount: number, reroll?: HitReroll) => void;
}

/** A hit's d20 rolled again because of a reaction (Hagstone): the lower of the two counts. */
export interface HitReroll {
  /** Who reacted, and with what. */
  readonly by: string;
  readonly feature: string;
  /** The d20 that hit, the new one, and the one that counts. */
  readonly from: number;
  readonly again: number;
  readonly d20: number;
}

/**
 * Answers decisions; without one, the rolls follow each decision's `recommended`. It can also
 * offer other creatures' reactions to a d20 roll (`reactions`: the encounter's, by positions,
 * reactions and uses left), each asked as a `roll_reaction` decision.
 */
export type Decide = ((decision: Decision) => boolean) & {
  readonly reactions?: (roll: ReactableRoll) => readonly RollReaction[];
  /** Reactions to a roll about to be made, each asked as a `before_roll` decision. */
  readonly before?: (roll: RollToCome) => readonly BeforeReaction[];
  // The witch's charms and curses (P35, our additions).
  /** An attack roll that hits is made to miss (Puppet Thread). */
  readonly thwarts?: (
    attacker: Combatant,
    target: Combatant,
    total: number,
    sure: boolean,
  ) => boolean | number;
  /** An attack that hits is a Critical Hit whatever its roll (Death Knock). */
  readonly dooms?: (attacker: Combatant, target: Combatant) => boolean;
  /** An attack roll that misses is made again: who allows it, and with what (Rally the Corps; P38). */
  readonly rallies?: (attacker: Combatant) => { by: string; feature: string } | null;
  /** A success on a D20 Test is rolled again: who has it so (Are You Sure?; P38). */
  readonly again?: (
    roller: Combatant,
    kind: ReactableRoll["kind"],
    hits?: Combatant,
    /** `alone`: with one new d20, whatever the mode of the roll was (Nearly Had Me). */
  ) => { by: string; feature: string; alone?: true } | null;
  /** How an attack roll came out. */
  readonly attacked?: (
    attacker: Combatant,
    target: Combatant,
    how: { hit: boolean; melee: boolean },
  ) => void;
  /** A save that succeeds is made to fail, or is rolled again (Witch's Ladder). */
  readonly undoes?: (roller: Combatant, total: number, dc: number) => "fail" | "reroll" | null;
  /** A save that fails is made again with one new d20: who has it so (Nearly Had Me; our addition). */
  readonly retries?: (
    roller: Combatant,
    failed: {
      total: number;
      rolled: number;
      why?: string;
      against: readonly string[];
      deals?: number;
    },
  ) => { by: string; feature: string } | null;
  /** A save that fails is made to succeed (Wishbone). */
  readonly rescues?: (
    roller: Combatant,
    total: number,
    dc: number,
    /** What the save is for, for whoever weighs it. */
    how?: { against?: readonly string[]; deals?: number; why?: string },
  ) => string | null;
  /** An attack roll that misses hits instead, without a Critical Hit (A Blow; the Ledger-Keeper). */
  readonly lends?: (
    attacker: Combatant,
    target: Combatant,
    total: number,
    d20: number,
    expects: number,
  ) => boolean;
  /** What is added to an ability check that fails (A Word; the Ledger-Keeper). */
  readonly lendsWord?: (roller: Combatant, total: number, dc: number) => number;
  /** How a save came out in the end, and the conditions it was to avoid or end. */
  readonly saved?: (roller: Combatant, success: boolean, against: readonly string[]) => void;
};
const recommend: Decide = (d) => d.recommended;

/** The Bardic Inspiration die added to a failed roll (`total` short of `target`), if chosen. */
export function inspire(
  c: Combatant,
  total: number,
  target: number,
  what: Message,
  decide: Decide,
  rng: Rng,
): number | null {
  const die = c.inspiration_die;
  if (!die || total >= target) return null;
  const question = message("decision.inspiration", { name: c.name, what, total, target, die });
  const use = decide(decision("inspiration", c, question, target - total <= die));
  if (!use) return null;
  const rolled = rng.int(1, die);
  const why = "Bardic Inspiration";
  rng.note?.({ kind: "bonus_die", by: c.id, dice: [rolled], total: rolled, why });
  return rolled;
}

/**
 * Peerless Skill (College of Lore level 14, SRD p. 35; P26): when you fail an ability check or
 * attack roll, roll your Bardic Inspiration die and add it to the d20. On a failure, the Bardic
 * Inspiration use isn't expended (`succeeded: false`).
 */
export function peerlessSkill(
  c: Combatant,
  { kind, total, target, at }: Omit<ReactableRoll, "roller" | "hits" | "against">,
  what: Message,
  decide: Decide,
  rng: Rng,
): { rolled: number; succeeded: boolean } | null {
  const die = c.peerless_skill;
  if (!die || total >= target) return null;
  const question = message("decision.peerless_skill", { name: c.name, what, total, target, die });
  const about = {
    moment: `${kind}_rolled`,
    by: c.id ?? null,
    target: at?.id ?? null,
    feature: "Peerless Skill",
    total,
    amount: die,
    die: true,
  } as const;
  if (!decide(decision("peerless_skill", c, question, target - total <= die, { about })))
    return null;
  const rolled = rng.int(1, die);
  rng.note?.({ kind: "bonus_die", by: c.id, dice: [rolled], total: rolled, why: "Peerless Skill" });
  return { rolled, succeeded: total + rolled >= target };
}

/**
 * Dark One's Own Luck (Fiend Patron level 6, SRD p. 76; P26): add 1d10 to an ability check or
 * saving throw after seeing the roll and before effects occur. Spending the use is the caller's.
 */
export function darkOnesOwnLuck(
  c: Combatant,
  { kind, total, target }: Omit<ReactableRoll, "roller" | "hits" | "at" | "against">,
  what: Message,
  decide: Decide,
  rng: Rng,
): number | null {
  if (!c.dark_ones_own_luck || total >= target) return null;
  const question = message("decision.dark_ones_own_luck", { name: c.name, what, total, target });
  const about = {
    moment: `${kind}_rolled`,
    by: c.id ?? null,
    target: null,
    feature: "Dark One's Own Luck",
    total,
    amount: 10,
    die: true,
  } as const;
  if (!decide(decision("dark_ones_own_luck", c, question, target - total <= 10, { about })))
    return null;
  const rolled = rng.int(1, 10);
  rng.note?.({
    kind: "bonus_die",
    by: c.id,
    dice: [rolled],
    total: rolled,
    why: "Dark One's Own Luck",
  });
  return rolled;
}

/** What reactions taken before a roll do to it (`reactBefore`). */
interface BeforeRoll {
  readonly modes: ModeReason[];
  readonly dice: RollDie[];
  readonly d20: { readonly value: number; readonly why: string } | null;
  /** Why it is a normal roll whatever else there is, if it is. */
  readonly balanced: Message | null;
}

/** A roll that a reaction made a normal one. */
function balance<T extends { mode: RollMode; reasons: string[]; reason_messages: Message[] }>(
  resolved: T,
  why: Message | null | undefined,
): T {
  if (!why) return resolved;
  const told = message("reason.balanced", { why });
  return {
    ...resolved,
    mode: "normal",
    reasons: [...resolved.reasons, told.text],
    reason_messages: [...resolved.reason_messages, told],
  };
}

/** Lucky (P38): "When you roll a 1 on the d20 of a D20 Test, reroll it and use the new roll." */
function luckier(roll: D20Roll, rng: Rng): D20Roll {
  if (roll.d20 !== 1 || !roll.rolls.length) return roll;
  const again = rng.int(1, 20);
  const others = [...roll.rolls];
  others.splice(others.indexOf(1), 1);
  const pick = roll.mode === "advantage" ? Math.max : Math.min;
  return { ...roll, rolls: [...roll.rolls, again], d20: pick(again, ...others) };
}

/** Trance of Order (Clockwork Sorcery; P53): "you can treat a roll of 9 or lower on the d20 as a 10". */
export function orderly(c: Combatant, first: D20Roll, rng?: Rng): D20Roll {
  const roll = rng && c.luck ? luckier(first, rng) : first;
  return c.rules.includes("trance_of_order") && roll.d20 < 10 ? { ...roll, d20: 10 } : roll;
}

/** Ask who reacts to a roll about to be made, before any die of it is rolled. */
export function reactBefore(roll: RollToCome, what: Message, decide: Decide): BeforeRoll {
  const modes: ModeReason[] = [];
  const dice: RollDie[] = [];
  let d20: BeforeRoll["d20"] = null;
  let balanced: Message | null = null;
  for (const r of decide.before?.(roll) ?? []) {
    if ((r.d20 !== null && d20) || r.gone?.()) continue;
    const question = message("decision.before_roll", {
      name: r.by.name,
      feature: r.name,
      roller: roll.roller.name,
      what,
    });
    const about = {
      moment: `${roll.kind}_declared`,
      by: roll.roller.id ?? null,
      target: roll.at?.id ?? null,
      feature: r.name,
      ...(roll.dc === undefined ? {} : { dc: roll.dc }),
      ...(r.d20 === null ? {} : { d20: r.d20 }),
    } as const;
    if (!decide(decision("before_roll", r.by, question, r.wise ?? true, { about }))) continue;
    if (r.mode === "normal") {
      balanced = message("reason.reaction", { name: r.by.name, feature: r.name });
    } else if (r.mode) {
      modes.push(
        modeReason(r.mode, message("reason.reaction", { name: r.by.name, feature: r.name })),
      );
    }
    if (r.sign !== 0) {
      const die = r.die ? `1d${r.die}` : null;
      dice.push({
        label: r.name,
        rolls: roll.kind === "initiative" ? [] : [roll.kind],
        abilities: [],
        dice: die,
        bonus: r.bonus,
        sign: r.sign,
      });
    }
    if (r.d20 !== null) d20 = { value: r.d20, why: r.name };
    r.used?.(r.sign * r.bonus);
  }
  return { modes, dice, d20, balanced };
}

/**
 * Stroke of Luck (SRD p. 63; our addition): "If you fail a D20 Test, you can turn the roll into a
 * 20." Spending it is the caller's, when it answers yes. Returns the new roll, or `null`.
 */
export function lucky(
  c: Combatant,
  roll: D20Roll,
  { kind, total, target, at }: Omit<ReactableRoll, "roller" | "hits">,
  what: Message,
  decide: Decide,
): { roll: D20Roll; total: number } | null {
  if (!c.stroke_of_luck || roll.replaced === LUCK) return null;
  const raised = total - roll.d20 + 20;
  const question = message("decision.stroke_of_luck", { name: c.name, what, total, target });
  const about = {
    moment: `${kind}_rolled`,
    by: c.id ?? null,
    target: at?.id ?? null,
    feature: LUCK,
    total,
  } as const;
  const helps = kind === "attack" || raised >= target;
  if (!decide(decision("stroke_of_luck", c, question, helps, { about }))) return null;
  return { roll: { ...roll, d20: 20, replaced: LUCK }, total: raised };
}
const LUCK = "Stroke of Luck";

/**
 * Peerless Aim (p. 88; our addition): "When you miss with an attack roll, you can hit instead."
 * Whether it does. Spending it is the caller's.
 */
export function aimTrue(
  c: Combatant,
  at: Combatant,
  total: number,
  what: Message,
  decide: Decide,
): boolean {
  if (!c.peerless_aim) return false;
  const told = { name: c.name, what, total, target: at.armor_class };
  const question = message("decision.peerless_aim", told);
  const about = {
    moment: "attack_rolled",
    by: c.id ?? null,
    target: at.id ?? null,
    feature: "Peerless Aim",
    total,
  } as const;
  return decide(decision("peerless_aim", c, question, true, { about }));
}

/** Roll the d20, or take the number a reaction put in its place (no die is rolled then). */
export function d20Or(set: BeforeRoll["d20"], mode: RollMode, rng: Rng): D20Roll {
  return set
    ? { rolls: [], d20: set.value, mode: "normal", replaced: set.why }
    : rollD20({ mode, rng });
}

/** Roll the dice that last on `c`'s rolls of this kind (Bless, Bane): how much they change it. */
export function lastingDice(
  c: Combatant,
  kind: RollDie["rolls"][number],
  ability: Ability | null,
  more: readonly RollDie[],
  rng: Rng,
): number {
  let change = 0;
  for (const d of [...(c.roll_dice ?? []), ...more]) {
    if (!d.rolls.includes(kind)) continue;
    if (d.abilities.length && (!ability || !d.abilities.includes(ability))) continue;
    const rolled = d.dice ? rollDice(d.dice, rng) : null;
    const total = d.sign * ((rolled?.total ?? 0) + d.bonus);
    rng.note?.({ kind: "bonus_die", by: c.id, dice: rolled?.rolls ?? [], total, why: d.label });
    change += total;
  }
  return change;
}

/**
 * Other creatures' reactions to a d20 roll that `decide` offers, each asked in turn: a success
 * an enemy can spoil (subtract), a failure an ally can save (add). Recommended when it can turn
 * the outcome the reactor's way. Returns the total change.
 */
export function othersReact(roll: ReactableRoll, what: Message, decide: Decide, rng: Rng): number {
  let total = roll.total;
  for (const r of decide.reactions?.(roll) ?? []) {
    if (r.reroll_advantage || r.reroll_plain) continue;
    const succeeds = total >= roll.target;
    // Only on the outcome it changes: a subtraction on a success, an addition on a failure.
    if (r.sign < 0 !== succeeds) continue;
    const count = r.dice ?? 1;
    const most = (r.die ?? 0) * count + r.bonus;
    const flips = r.sign < 0 ? total - most < roll.target : total + most >= roll.target;
    const question = message("decision.roll_reaction", {
      name: r.by.name,
      feature: r.name,
      roller: roll.roller.name,
      what,
      total,
      target: roll.target,
    });
    const about = {
      moment: `${roll.kind}_rolled`,
      by: roll.roller.id ?? null,
      target: roll.at?.id ?? null,
      feature: r.name,
      total,
      amount: most,
      ...(r.die ? { die: true } : {}),
    } as const;
    const wise = flips && r.against === r.sign < 0;
    if (!decide(decision("roll_reaction", r.by, question, wise, { about }))) {
      continue;
    }
    const { die } = r;
    const dice = die ? Array.from({ length: count }, () => rng.int(1, die)) : [];
    const amount = dice.reduce((n, d) => n + d, r.bonus);
    rng.note?.({ kind: "bonus_die", by: r.by.id, dice, total: r.sign * amount, why: r.name });
    total += r.sign * amount;
    r.used?.(amount);
  }
  return total - roll.total;
}

/**
 * Others' reactions that make the attacker reroll an attack known to hit (Hagstone), the first
 * one taken. A Critical Hit can be rerolled too, so it can be lost.
 */
export function rerollHit(
  attacker: Combatant,
  target: Combatant,
  { d20, total }: { d20: number; total: number },
  what: Message,
  decide: Decide,
  rng: Rng,
): HitReroll | null {
  const roll = { kind: "attack", roller: attacker, total, target: target.armor_class } as const;
  for (const r of decide.reactions?.({ ...roll, hits: target }) ?? []) {
    const question = message("decision.roll_reaction", {
      name: r.by.name,
      feature: r.name,
      roller: attacker.name,
      what,
      total,
      target: target.armor_class,
    });
    const about = {
      moment: "attack_hits",
      by: attacker.id ?? null,
      target: target.id ?? null,
      feature: r.name,
    } as const;
    if (!decide(decision("roll_reaction", r.by, question, true, { about }))) continue;
    const again = rng.int(1, 20);
    const lower = Math.min(d20, again);
    const reroll = { by: r.by.name, feature: r.name, from: d20, again, d20: lower };
    r.used?.(d20 - lower, reroll);
    return reroll;
  }
  return null;
}

/**
 * Parry: the target of a melee attack that hits it may add to its AC against that attack. Asked
 * whatever the total, since the creature doesn't know it; recommended when it makes the attack
 * miss. A natural 20 hits whatever the AC, so nothing is asked then.
 */
export function parryHit(
  attacker: Combatant,
  target: Combatant,
  { d20, total }: { d20: number; total: number },
  what: Message,
  parry: ParryReaction | null | undefined,
  decide: Decide,
): { feature: string; bonus: number; misses?: boolean } | null {
  if (!parry || (d20 === 20 && !parry.misses)) return null;
  const hit = {
    name: target.name,
    feature: parry.name,
    roller: attacker.name,
    what,
    total,
    ac: target.armor_class,
  };
  const question = parry.misses
    ? message("decision.parry_misses", hit)
    : message("decision.parry", { ...hit, bonus: parry.bonus });
  const about = {
    moment: "attack_hits",
    by: attacker.id ?? null,
    target: target.id ?? null,
    feature: parry.name,
  } as const;
  const wise = !!parry.misses || total < target.armor_class + (parry.likely ?? parry.bonus);
  if (!decide(decision("parry", target, question, wise, { about }))) return null;
  const paid = parry.used();
  if (paid === false) return null;
  const bonus = typeof paid === "number" ? paid : parry.bonus;
  return { feature: parry.name, bonus, ...(parry.misses ? { misses: true } : {}) };
}

/** A legendary action: an attack it makes, an action it uses, a saving throw effect, or text. */
export interface LegendaryActionLine {
  readonly name: string;
  /** Can't be taken again until the start of the monster's next turn. */
  readonly once_per_round: boolean;
  /** Attack lines it can make (one of them). */
  readonly attacks: readonly string[];
  /** Another action it uses (an attack line or a saving throw effect). */
  readonly uses: string | null;
  readonly save: SaveActionLine | null;
  readonly text: string;
}

/** Advantage or Disadvantage from a condition, with the condition's name for notes. */
export interface ConditionMode {
  readonly mode: "advantage" | "disadvantage";
  readonly condition: string;
  /** The condition's id (Grappled's exception: `except_against_source`). */
  readonly id: string;
  readonly except_against_source: boolean;
}

/** How a creature's conditions change rolls (SRD Rules Glossary, conditions). */
export interface ConditionRolls {
  /** On its own attack rolls. */
  readonly attack_rolls: readonly ConditionMode[];
  /** On attack rolls against it, from within 5 feet and from farther. */
  readonly attacked: readonly ConditionMode[];
  readonly attacked_beyond_5ft: readonly ConditionMode[];
  /** Conditions that make a hit from within 5 feet a Critical Hit. */
  readonly critical_within_5ft: readonly string[];
  /** Ability → the condition that makes it fail that saving throw. */
  readonly fail_saves: Readonly<Partial<Record<Ability, string>>>;
  /** Ability → the condition that gives Disadvantage on that saving throw. */
  readonly save_disadvantage: Readonly<Partial<Record<Ability, string>>>;
  readonly initiative: readonly ConditionMode[];
  readonly ability_checks: readonly ConditionMode[];
}

export const NO_CONDITION_ROLLS: ConditionRolls = {
  attack_rolls: [],
  attacked: [],
  attacked_beyond_5ft: [],
  critical_within_5ft: [],
  fail_saves: {},
  save_disadvantage: {},
  initiative: [],
  ability_checks: [],
};

/** Condition ids with the ones they imply (Unconscious → Incapacitated, Prone). */
export function expandConditions(ids: readonly string[], table: Table<ConditionDef>): string[] {
  const out: string[] = [];
  const add = (id: string) => {
    if (out.includes(id)) return;
    out.push(id);
    for (const next of (Object.hasOwn(table, id) ? table[id] : undefined)?.implies ?? []) add(next);
  };
  for (const id of ids) add(id);
  return out;
}

/** The reasons `c`'s lasting effects give for Advantage or Disadvantage on a roll. */
function lastingModes(
  c: Combatant,
  kind: ReactableRoll["kind"],
  ability: Ability | null,
  against = false,
): ModeReason[] {
  return (c.roll_modes ?? [])
    .filter((x) => x.against === against && x.rolls.includes(kind))
    .filter((x) => !x.abilities.length || (ability !== null && x.abilities.includes(ability)))
    .map((x) => modeReason(x.mode, message("reason.lasting", { name: c.name, label: x.label })));
}

/** What a creature's conditions (implied ones included) do to its rolls and to rolls against it. */
export function conditionRolls(ids: readonly string[], table: Table<ConditionDef>): ConditionRolls {
  const rolls = {
    attack_rolls: [] as ConditionMode[],
    attacked: [] as ConditionMode[],
    attacked_beyond_5ft: [] as ConditionMode[],
    critical_within_5ft: [] as string[],
    fail_saves: {} as Partial<Record<Ability, string>>,
    save_disadvantage: {} as Partial<Record<Ability, string>>,
    initiative: [] as ConditionMode[],
    ability_checks: [] as ConditionMode[],
  };
  for (const id of expandConditions(ids, table)) {
    const def = Object.hasOwn(table, id) ? table[id] : undefined;
    if (!def) continue;
    const entry = (mode: "advantage" | "disadvantage") => ({
      mode,
      condition: def.name,
      id: def.id,
      except_against_source: def.except_against_source,
    });
    if (def.attack_rolls) rolls.attack_rolls.push(entry(def.attack_rolls));
    if (def.attacked) rolls.attacked.push(entry(def.attacked));
    if (def.attacked_beyond_5ft) rolls.attacked_beyond_5ft.push(entry(def.attacked_beyond_5ft));
    if (def.critical_within_5ft) rolls.critical_within_5ft.push(def.name);
    if (def.initiative) rolls.initiative.push(entry(def.initiative));
    if (def.ability_checks) rolls.ability_checks.push(entry(def.ability_checks));
    for (const a of def.fail_saves) rolls.fail_saves[a] ??= def.name;
    for (const a of def.save_disadvantage) rolls.save_disadvantage[a] ??= def.name;
  }
  return rolls;
}

/** One reason for Advantage or Disadvantage on a roll. */
export interface ModeReason {
  readonly mode: "advantage" | "disadvantage";
  readonly reason: string;
  /** The reason as a message (for translation); `reason` is its text. */
  readonly message?: Message;
}

/** A reason for Advantage or Disadvantage, from its message. */
export function modeReason(mode: "advantage" | "disadvantage", why: Message): ModeReason {
  return { mode, reason: why.text, message: why };
}

/**
 * The mode of a D20 Test: Advantage if anything gives it, Disadvantage likewise, and a normal
 * roll when both apply, however many of each (SRD "Advantage", "Disadvantage").
 */
export function resolveMode(
  asked: RollMode,
  reasons: readonly ModeReason[],
): { mode: RollMode; reasons: string[]; reason_messages: Message[] } {
  const all: ModeReason[] = [...reasons];
  if (asked !== "normal") all.unshift({ mode: asked, reason: "asked" });
  const advantage = all.some((r) => r.mode === "advantage");
  const disadvantage = all.some((r) => r.mode === "disadvantage");
  const mode =
    advantage && disadvantage
      ? "normal"
      : advantage
        ? "advantage"
        : disadvantage
          ? "disadvantage"
          : "normal";
  const reason_messages = all
    .filter((r) => r.reason !== "asked")
    .map((r) => message("roll.reason", { mode: r.mode, why: r.message ?? plainMessage(r.reason) }));
  return { mode, reasons: texts(reason_messages), reason_messages };
}

export interface AttackModeOptions {
  /** Advantage or Disadvantage from elsewhere (the caller, a feature). */
  mode?: RollMode;
  /** The attacker is within 5 feet of the target (Prone, Paralyzed, Unconscious). */
  within_5ft: boolean;
  /** The attacker's condition ids whose source is this target (Grappled by it). */
  against_source_of?: readonly string[];
  /** More reasons for Advantage or Disadvantage (Help, Dodge…). */
  modes?: readonly ModeReason[];
  /** The attack's ability (`attack.str` Advantage: Reckless Attack); `null` for a spell. */
  ability?: Ability | null;
  /** A spell attack (`attack.spell` Advantage: Innate Sorcery). */
  spell?: boolean;
  /** A reaction made it a normal roll (Restore Balance; P53). */
  balanced?: Message | null;
}

/** An Unarmed Strike's Damage option for a stat block, which doesn't list it (SRD p. 190). */
function monsterUnarmedStrike(strength: number, proficiency: number): AttackLine {
  const parts = [{ dice: null, bonus: Math.max(0, 1 + strength), type: "bludgeoning" }];
  return {
    name: "Unarmed Strike",
    kind: "melee",
    ability: null,
    weapon: false,
    properties: [],
    riders: [],
    attack_bonus: strength + proficiency,
    damage: formatDamage(parts),
    damage_type: "bludgeoning",
    damage_parts: parts,
    two_handed_damage_parts: null,
    light_extra_damage_parts: null,
    cleave_damage_parts: null,
    mastery: null,
    notes: [],
    reach: 5,
    range: null,
  };
}

/**
 * An attack roll's mode from the attacker's and the target's conditions, and whether a hit is a
 * Critical Hit (a Paralyzed or Unconscious target within 5 feet). Without a target (`null`), the
 * attacker's side only.
 */
export function attackMode(
  attacker: Combatant,
  target: Combatant | null,
  {
    mode = "normal",
    within_5ft,
    against_source_of = [],
    modes = [],
    ability = null,
    spell = false,
    balanced = null,
  }: AttackModeOptions,
): {
  mode: RollMode;
  reasons: string[];
  reason_messages: Message[];
  critical_on_hit: boolean;
  /** Something gives it Disadvantage, also when Advantage cancels that out. */
  hindered: boolean;
} {
  const reasons: ModeReason[] = [...modes];
  // Innate Sorcery: Advantage on the attack rolls of spells.
  if (spell && attacker.advantages.includes("attack.spell")) {
    reasons.push(modeReason("advantage", message("reason.features", { name: attacker.name })));
  }
  // Reckless Attack: Advantage on attack rolls using Strength, and on attack rolls against you.
  if (ability === "str" && attacker.advantages.includes("attack.str")) {
    reasons.push(modeReason("advantage", message("reason.features", { name: attacker.name })));
  }
  if (target?.advantages.includes("attacked")) {
    reasons.push(modeReason("advantage", message("reason.reckless", { name: target.name })));
  }
  for (const c of attacker.condition_rolls.attack_rolls) {
    if (c.except_against_source && against_source_of.includes(c.id)) continue;
    reasons.push(
      modeReason(c.mode, message("reason.is", { name: attacker.name, condition: c.condition })),
    );
  }
  if (target) {
    const against = within_5ft
      ? target.condition_rolls.attacked
      : target.condition_rolls.attacked_beyond_5ft;
    for (const c of against) {
      const why = message("reason.is_at", {
        name: target.name,
        condition: c.condition,
        within_5ft,
      });
      reasons.push(modeReason(c.mode, why));
    }
  }
  reasons.push(...lastingModes(attacker, "attack", ability));
  if (target) reasons.push(...lastingModes(target, "attack", null, true));
  // Elusive (p. 63; our addition): "No attack roll can have Advantage against you unless you have
  // the Incapacitated condition."
  // Trance of Order (P53): "Attack rolls against you can't benefit from Advantage".
  const elusive =
    (target?.rules.includes("elusive") === true && !target.conditions.includes("incapacitated")) ||
    target?.rules.includes("trance_of_order") === true;
  const resolved = elusive
    ? resolveMode(
        mode === "advantage" ? "normal" : mode,
        reasons.filter((x) => x.mode !== "advantage"),
      )
    : resolveMode(mode, reasons);
  const critical_on_hit =
    target !== null && within_5ft && target.condition_rolls.critical_within_5ft.length > 0;
  const hindered =
    !balanced && (mode === "disadvantage" || reasons.some((x) => x.mode === "disadvantage"));
  return { ...balance(resolved, balanced), critical_on_hit, hindered };
}

/** A saving throw effect with a fixed DC (a monster's breath weapon or gaze). */
export interface SaveActionLine {
  readonly name: string;
  readonly ability: Ability;
  /** Or this one, as the target chooses (P38). */
  readonly or?: Ability;
  /** Whoever has this rule or trait has Advantage on the save (P38). */
  readonly eased_by?: string;
  readonly dc: number;
  /** Damage on a failed save. */
  readonly damage_parts: readonly DamagePart[];
  readonly on_success: "half" | "none";
  /** Conditions on a failed save. */
  readonly conditions: readonly string[];
  /** `5–6`: recharges on those d6 rolls (tracked by the caller). */
  readonly recharge: string | null;
  /** The area it fills (a breath weapon's Cone), or `null` for the creatures it names. */
  readonly area?: SpellArea | null;
  /** How far its target or its area's point can be, in feet. */
  readonly range?: number | null;
  // P31, our additions: whom it works on, what a failure does (instead of `conditions`), what it
  // does either way, and what it costs.
  readonly targets?: MonsterTargets;
  readonly effects?: readonly MonsterEffect[];
  readonly always?: readonly MonsterEffect[];
  /** On a success: it goes beside the monster, or is pushed so many feet. */
  readonly aside?: boolean;
  readonly pushes?: number;
  /** The monster moves through its targets first. */
  readonly stays?: boolean;
  readonly sweeps?: NonNullable<MonsterDef["actions"][number]["save"]>["sweeps"];
  readonly cost?: "action" | "bonus_action" | "reaction";
}

export interface D20Roll {
  /** One die, or two with Advantage or Disadvantage. */
  readonly rolls: readonly number[];
  /** The die that counts. */
  readonly d20: number;
  readonly mode: RollMode;
  /** The reaction that put a number in place of the roll, if one did. */
  readonly replaced?: string;
}

/** Roll a d20 for a D20 Test: two dice and the higher (Advantage) or lower (Disadvantage). */
export function rollD20({
  mode = "normal",
  rng = mathRng,
}: {
  mode?: RollMode;
  rng?: Rng;
} = {}): D20Roll {
  if (mode === "normal") {
    const d20 = rng.int(1, 20);
    return { rolls: [d20], d20, mode };
  }
  const rolls = [rng.int(1, 20), rng.int(1, 20)];
  const d20 = mode === "advantage" ? Math.max(...rolls) : Math.min(...rolls);
  return { rolls, d20, mode };
}

export interface AttackResult {
  readonly attacker: string;
  readonly target: string;
  /** The attack line used. */
  readonly attack: string;
  readonly attack_bonus: number;
  readonly target_ac: number;
  readonly roll: D20Roll;
  readonly total: number;
  readonly hit: boolean;
  readonly critical_hit: boolean;
  /** A natural 1: the attack misses whatever the total. */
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
  /** AC added by a reaction after the hit (Parry); `target_ac` includes it. */
  readonly parry?: { readonly feature: string; readonly bonus: number };
  /** What spells add to the target's AC, which this attack ignored (Unhindered Strikes; ours). */
  readonly ignored_ac?: number;
  /** It would have hit, but a duplicate took the hit instead (Mirror Image). */
  readonly decoy?: true;
  /** It would have hit, but a charm made it miss (Puppet Thread; P35). */
  readonly thwarted?: true;
  /** It would have hit, but its target was struck down first (Interrupting Strike; our addition). */
  readonly outrun?: true;
  /** Peerless Aim made this miss a hit (our addition). */
  readonly peerless_aim?: boolean;
  /** Peerless Skill (SRD p. 35; P26) was used; `true` if it turned a miss into a hit (spends BI). */
  readonly peerless_skill?: boolean;
  /** The damage rolled on a hit. */
  readonly damage: RolledDamage | null;
  /** Names of the riders added to the damage. */
  readonly riders: readonly string[];
  /** What the target takes, before its own defenses (the play action's `instances`). */
  readonly instances: readonly DamageInstance[];
  /** The damage applied to the target as it is now (a preview; nothing is changed). */
  readonly outcome: DamageResult | null;
  /** It was never made: a Sanctuary held it back, with nobody else to aim at (P22). */
  readonly lost?: true;
}

export interface AttackOptions {
  rng?: Rng;
  mode?: RollMode;
  /** Wield a Versatile weapon with two hands. */
  two_handed?: boolean;
  /**
   * Riders of the attack line to add on a hit (by id or name), with the damage type when there's
   * a choice: `[{ rider: "sneak-attack" }, { rider: "divine-strike", type: "radiant" }]`.
   * Once-per-turn limits are the caller's to track (turns come with encounters).
   */
  riders?: readonly { rider: string; type?: string }[];
  /** An ally is within 5 feet of the target and not Incapacitated (Sneak Attack without Advantage). */
  ally_adjacent?: boolean;
  /** The attacker is within 5 feet of the target (default: a melee attack is, a ranged one isn't). */
  within_5ft?: boolean;
  /** The attacker's condition ids whose source is the target (Grappled by it). */
  against_source_of?: readonly string[];
  /** More reasons for Advantage or Disadvantage (Help: `{ mode: "advantage", reason: "…" }`). */
  modes?: readonly ModeReason[];
  /** A reaction made it a normal roll (Restore Balance; P53). */
  balanced?: Message | null;
  /**
   * The Light property's extra attack: the line's `light_extra_damage_parts` (no positive ability
   * modifier). Throws for an attack that isn't with a Light weapon.
   */
  light_extra?: boolean;
  /** The Cleave mastery's attack: the line's `cleave_damage_parts`. */
  cleave?: boolean;
  /** Answers the attacker's decisions (Bardic Inspiration on a miss). */
  decide?: Decide;
  /** Dice taken off a requested rider before rolling (Cunning Strike: Sneak Attack dice). */
  forgo?: readonly { rider: string; dice: number }[];
  /** Extra damage on a hit, of the weapon's type when `type` is `weapon` (Brutal Strike). */
  extra_damage?: readonly { dice: string; type: "weapon" | string; from?: string }[];
  /** More damage from one rider, if it is used, in its own type (the Assassin; our addition). */
  rider_bonus?: { rider: string; bonus: number };
  /** No Advantage on this roll (Brutal Strike); refused if it has Disadvantage. */
  forgo_advantage?: boolean;
  /** A flat bonus to the attack roll (Sundering Blow: +5). */
  bonus?: number;
  /** The target's reaction to being hit by it (Parry): the first of several it agrees to. */
  parry?: ParryReaction | readonly ParryReaction[] | null;
  /** Whether the target was struck down while it answered the hit, so there is nothing to hit. */
  outrun?: () => boolean;
  /** What spells add to the target's AC that this attack ignores (Unhindered Strikes; ours). */
  ignored_ac?: () => number;
  /** What it adds to a roll that misses (Precision Attack; our addition). */
  boost?: (total: number, ac: number) => number;
  /** Whether a miss hits after all, a natural 1 too (Unerring Strike; our addition). */
  certain?: () => boolean;
  /** More damage, chosen once it is known to hit (maneuvers, Dreadful Strike; our addition). */
  on_hit?: (total: number, critical: boolean) => readonly DamagePart[];
  /** Asked once the attack is known to hit: a duplicate takes the hit instead (Mirror Image). */
  decoy?: () => boolean;
  /**
   * Told that it missed, before the result is given: `damage` rolls what a hit would have dealt,
   * without what is only chosen on a hit (The Fox's Mask; our addition).
   */
  missed?: (damage: () => readonly DamageInstance[]) => void;
  /**
   * Asked once the attack is known to hit: someone else it hits instead, or `null` (Redirect
   * Attack, read as coming after the roll). The same roll counts against the new target.
   */
  redirect?: (total: number) => Combatant | null;
  /** Whether that someone takes the hit as it is, with its Critical Hit or without one (our addition). */
  as_it_is?: () => boolean;
  /** The target isn't the one the attack was announced against (Redirect Attack before the roll). */
  redirected?: boolean;
  /**
   * Savage Attacker (SRD p. 87): "you can roll the weapon's damage dice twice and use either roll
   * against the target". The higher counts.
   */
  savage?: boolean;
  /** The target is under a curse the attack hunts, so parts with `when: cursed` count. */
  cursed?: boolean;
  /** What else is so, for parts with another `when` (P31, our addition). */
  holds?: ReadonlySet<DamageWhen>;
  /** The weapon is thrown, so not held in two hands (our addition). */
  thrown?: boolean;
  /** The target's creature type, for what a weapon does to some (Dragon Slayer; our addition). */
  foe?: string;
  /** Pact of the Blade / Chain Master (SRD pp. 73-74; P26): replace attack damage type. */
  damage_type?: DamageType;
}

/**
 * Heroic Inspiration (SRD "Heroic Inspiration"): "you can expend it to reroll any die immediately
 * after rolling it, and you must use the new roll". Offered on a failed D20 Test. With Advantage or
 * Disadvantage only one of the two dice is rolled again: the lower. Returns the new roll and the
 * total it gives, or `null`. Spending it is the caller's, when it answers yes.
 */
export function rerollInspired(
  c: Combatant,
  roll: D20Roll,
  { kind, total, target, at }: Omit<ReactableRoll, "roller" | "hits">,
  what: Message,
  decide: Decide,
  rng: Rng,
): { roll: D20Roll; total: number; again: number; from: number } | null {
  if (!c.heroic_inspiration || !roll.rolls.length) return null;
  const { counts } = lowDie(roll);
  const best = counts(20);
  const wise = (kind === "attack" && best === 20) || total - roll.d20 + best >= target;
  const question = message("decision.heroic_inspiration", { name: c.name, what, total, target });
  const about = {
    moment: `${kind}_rolled`,
    by: c.id ?? null,
    target: at?.id ?? null,
    feature: "Heroic Inspiration",
    total,
  } as const;
  if (!decide(decision("heroic_inspiration", c, question, wise, { about }))) return null;
  return rollLowAgain(roll, total, rng);
}

/** The lower die of a roll, and which d20 would count with another number on it. */
function lowDie(roll: D20Roll) {
  const low = roll.rolls.indexOf(Math.min(...roll.rolls));
  const other = roll.rolls.find((_, i) => i !== low);
  const counts = (d: number) =>
    other === undefined || roll.mode === "normal"
      ? d
      : roll.mode === "advantage"
        ? Math.max(d, other)
        : Math.min(d, other);
  return { low, counts };
}

/** Rolls the die that counts again, and only that one of the two (SRD p. 8). */
export function rollAgain(
  roll: D20Roll,
  total: number,
  rng: Rng,
): { roll: D20Roll; total: number; again: number; from: number } {
  const kept = roll.rolls.indexOf(roll.d20);
  const again = rng.int(1, 20);
  const rolls = roll.rolls.map((d, i) => (i === kept ? again : d));
  const d20 =
    kept < 0 || roll.mode === "normal"
      ? again
      : roll.mode === "advantage"
        ? Math.max(...rolls)
        : Math.min(...rolls);
  return { roll: { ...roll, rolls, d20 }, total: total - roll.d20 + d20, again, from: roll.d20 };
}

/** The new roll that someone else makes it take, `alone` or as `rollAgain` has it (our addition). */
export function rollDoubted(
  { alone, ...doubted }: { by: string; feature: string; alone?: true },
  roll: D20Roll,
  total: number,
  rng: Rng,
): HitReroll {
  const fresh = alone ? rng.int(1, 20) : null;
  if (fresh !== null) return { ...doubted, from: roll.d20, again: fresh, d20: fresh };
  const { again, from, roll: now } = rollAgain(roll, total, rng);
  return { ...doubted, from, again, d20: now.d20 };
}

/** Rolls the lower die again: with Advantage "you can reroll only one" of the two (SRD p. 8). */
export function rollLowAgain(
  roll: D20Roll,
  total: number,
  rng: Rng,
): { roll: D20Roll; total: number; again: number; from: number } {
  const { low, counts } = lowDie(roll);
  const again = rng.int(1, 20);
  const d20 = counts(again);
  const rolls = roll.rolls.map((d, i) => (i === low ? again : d));
  return {
    roll: { ...roll, rolls, d20 },
    total: total - roll.d20 + d20,
    again,
    from: roll.rolls[low] as number,
  };
}

/** SRD p. 92: Disadvantage on a D20 Test with Strength or Dexterity in armor without training. */
export function armorModes(c: Combatant, ability: Ability | null | undefined): ModeReason[] {
  if (!c.untrained_armor || (ability !== "str" && ability !== "dex")) return [];
  const why = message("reason.untrained_armor", { name: c.name, armor: c.untrained_armor });
  return [modeReason("disadvantage", why)];
}

/** What the attacker's own gear does to an attack: a weapon too heavy for it, armor without training. */
function gearModes(attacker: Combatant, line: AttackLine): ModeReason[] {
  const untrained = armorModes(attacker, line.ability);
  // SRD p. 89: Disadvantage with a Heavy weapon in hands too weak for it.
  if (!line.too_heavy) return untrained;
  const { name } = attacker;
  const ability = message(`ability.${line.too_heavy}`);
  return [
    ...untrained,
    modeReason("disadvantage", message("reason.too_heavy", { attack: line.name, name, ability })),
  ];
}

/**
 * The ability an attack uses. A stat block doesn't say, so it's the one its attack bonus comes
 * from: Strength when that fits (Dexterity too, for a ranged attack), else Dexterity (ours).
 */
function abilityOf(attacker: Combatant, line: AttackLine): Ability | null {
  if (line.ability !== null) return line.ability;
  const { modifiers: m, proficiency_bonus: proficiency } = attacker;
  const fits = (x: Ability) => line.attack_bonus === m[x] + proficiency;
  if (fits("str") && !(line.kind === "ranged" && fits("dex"))) return "str";
  return fits("dex") ? "dex" : null;
}

/** Check an attack and work out its mode, rider damage and extra damage, before any roll. */
function prepareAttack(
  attacker: Combatant,
  attack: string | AttackLine,
  target: Combatant | null,
  {
    mode = "normal",
    riders = [],
    ally_adjacent = false,
    within_5ft,
    against_source_of = [],
    modes = [],
    light_extra = false,
    cleave = false,
    forgo = [],
    rider_bonus,
    extra_damage = [],
    forgo_advantage = false,
    balanced = null,
  }: AttackOptions,
) {
  const line =
    typeof attack === "string" ? attacker.attacks.find((a) => a.name === attack) : attack;
  if (!line) {
    const known = attacker.attacks.map((a) => a.name).join(", ");
    throw new RuleError(
      message("rule.no_attack_named", { name: attacker.name, attack: String(attack), known }),
    );
  }
  const moded = attackMode(attacker, target, {
    mode,
    within_5ft: within_5ft ?? line.kind === "melee",
    against_source_of,
    modes: [...modes, ...gearModes(attacker, line)],
    ability: abilityOf(attacker, line),
    balanced,
  });
  // "The chosen attack roll mustn't have Disadvantage" (Brutal Strike, SRD p. 29): with the Advantage
  // forgone, nothing cancels a Disadvantage out any more (p. 8).
  if (forgo_advantage && moded.hindered) {
    throw new RuleError(message("rule.attack_roll_disadvantage_advantage"));
  }
  const forgone = message("reason.advantage_forgone");
  const effective =
    forgo_advantage && moded.mode === "advantage"
      ? {
          ...moded,
          mode: "normal" as const,
          reasons: [...moded.reasons, forgone.text],
          reason_messages: [...moded.reason_messages, forgone],
        }
      : moded;
  if (light_extra && !line.light_extra_damage_parts) {
    throw new RuleError(message("rule.isnt_light_weapon", { attack: line.name }));
  }
  if (cleave && !line.cleave_damage_parts) {
    throw new RuleError(message("rule.doesnt_cleave_mastery_property", { attack: line.name }));
  }
  // Check the riders before rolling, so a refused request rolls nothing.
  const extra: DamagePart[] = [];
  const riderNames: string[] = [];
  for (const request of riders) {
    const rider = line.riders.find((r) => r.id === request.rider || r.name === request.rider);
    if (!rider)
      throw new RuleError(message("rule.no_rider", { attack: line.name, rider: request.rider }));
    // Without a target (rolled by hand), the table judges what the rider needs.
    if (rider.requires === "target_damaged" && target && target.hp >= target.max_hp) {
      throw new RuleError(message("rule.needs_target_missing_some", { rider: rider.name }));
    }
    if (rider.requires === "advantage_or_ally" && target) {
      const ok =
        effective.mode === "advantage" || (ally_adjacent && effective.mode !== "disadvantage");
      if (!ok) {
        throw new RuleError(message("rule.needs_advantage_ally_next", { rider: rider.name }));
      }
    }
    let type: string;
    if (typeof rider.type === "string") type = rider.type;
    else {
      const choice = request.type?.toLowerCase();
      if (!choice || !rider.type.includes(choice)) {
        throw new RuleError(
          message("rule.choose_rider_damage_type", { rider: rider.name, types: rider.type }),
        );
      }
      type = choice;
    }
    if (!(DAMAGE_TYPES as readonly string[]).includes(type)) {
      throw new RuleError(message("rule.unknown_damage_type", { rider: rider.name, type }));
    }
    let dice = rider.dice;
    const taken = forgo.filter((f) => f.rider === rider.id).reduce((n, f) => n + f.dice, 0);
    if (taken && dice) {
      const m = /^(\d+)d(\d+)$/.exec(dice);
      const count = Number(m?.[1] ?? 0);
      if (taken > count)
        throw new RuleError(message("rule.dice_forgo", { rider: rider.name, count }));
      dice = count - taken > 0 ? `${count - taken}d${m?.[2]}` : null;
    }
    const bonus = rider.bonus + (rider_bonus?.rider === rider.id ? rider_bonus.bonus : 0);
    if (dice !== null || bonus) extra.push({ dice, bonus, type, from: rider.name });
    riderNames.push(rider.name);
  }
  for (const x of extra_damage) {
    const type = x.type === "weapon" ? line.damage_type : x.type;
    extra.push({ dice: x.dice, bonus: 0, type, ...(x.from ? { from: x.from } : {}) });
  }
  return { line, effective, extra, riderNames };
}

/** Throws why an attack can't be made as asked, before anyone reacts to it. */
export function checkAttack(
  attacker: Combatant,
  attack: string,
  target: Combatant,
  options: AttackOptions,
): void {
  prepareAttack(attacker, attack, target, options);
}

/**
 * `prepareAttack` once a reaction has changed the attack. It was allowed when it was announced, so
 * what no longer fits (Sneak Attack against a new target, or with Disadvantage) is left out
 * instead of refusing it.
 */
function prepareChanged(
  attacker: Combatant,
  attack: string | AttackLine,
  target: Combatant,
  options: AttackOptions,
) {
  try {
    return prepareAttack(attacker, attack, target, options);
  } catch (error) {
    if (!(error instanceof RuleError)) throw error;
    const plain = { riders: [], forgo: [], extra_damage: [], forgo_advantage: false };
    return prepareAttack(attacker, attack, target, { ...options, ...plain });
  }
}

/**
 * Make one attack with one of the attacker's attack lines (by name, or the line itself).
 *
 * A natural 1 always misses. A roll of `critical_hit_on` or more (a natural 20, or 19 with
 * Improved Critical) is a Critical Hit, which hits regardless of the target's AC (SRD "Critical
 * Hit") and rolls the damage dice twice. Conditions add Advantage or Disadvantage (`attackMode`),
 * and a hit on a Paralyzed or Unconscious target within 5 feet is a Critical Hit.
 */
export function makeAttack(
  attacker: Combatant,
  attack: string | AttackLine,
  aimed: Combatant,
  options: AttackOptions = {},
): AttackResult {
  let target = aimed;
  const {
    rng = mathRng,
    two_handed = false,
    light_extra = false,
    cleave = false,
    decide = recommend,
    bonus = 0,
  } = options;
  // Refused before anyone is asked, so that nobody reacts to an attack that can't be made.
  const announced = (options.redirected ? prepareChanged : prepareAttack)(
    attacker,
    attack,
    target,
    options,
  );
  const what = message("roll.attack_with", { attack: announced.line.name });
  const before = reactBefore(
    { kind: "attack", roller: attacker, at: target, mode: () => announced.effective.mode },
    what,
    decide,
  );
  const { line, effective, extra, riderNames } = prepareChanged(attacker, attack, target, {
    ...options,
    modes: [...(options.modes ?? []), ...before.modes],
    balanced: before.balanced,
  });
  let roll = orderly(attacker, d20Or(before.d20, effective.mode, rng), rng);
  let total = roll.d20 + line.attack_bonus + bonus;
  total += lastingDice(attacker, "attack", line.ability, before.dice, rng);
  let critical_miss = roll.d20 === 1;
  const crits = () => !critical_miss && roll.d20 >= Math.min(20, attacker.critical_hit_on);
  let criticalRoll = crits();
  const first = roll.rolls;
  const heroic =
    critical_miss || (!criticalRoll && total < target.armor_class)
      ? rerollInspired(
          attacker,
          roll,
          { kind: "attack", total, target: target.armor_class, at: target },
          what,
          decide,
          rng,
        )
      : null;
  if (heroic) {
    ({ roll, total } = heroic);
    const least = orderly(attacker, roll);
    total += least.d20 - roll.d20;
    roll = least;
    critical_miss = roll.d20 === 1;
    criticalRoll = crits();
  }
  // Bardic Inspiration on a miss (not a natural 1, which misses whatever the total).
  const inspiration =
    criticalRoll || critical_miss
      ? null
      : inspire(attacker, total, target.armor_class, what, decide, rng);
  total += inspiration ?? 0;
  // Peerless Skill (College of Lore level 14, SRD p. 35; P26): on a miss, roll Bardic Inspiration
  // die and add it; use is only expended on success.
  const peerless =
    criticalRoll || critical_miss || total >= target.armor_class
      ? null
      : peerlessSkill(
          attacker,
          { kind: "attack", total, target: target.armor_class, at: target },
          what,
          decide,
          rng,
        );
  if (peerless) total += peerless.rolled;
  if (options.boost && !criticalRoll && !critical_miss && total < target.armor_class)
    total += options.boost(total, target.armor_class);
  if (!criticalRoll && !critical_miss) {
    total += othersReact(
      { kind: "attack", roller: attacker, total, target: target.armor_class, at: target },
      what,
      decide,
      rng,
    );
  }
  const lands = () => criticalRoll || (!critical_miss && total >= target.armor_class);
  let hit = lands();
  // Stroke of Luck: a 20 on the d20 is a Critical Hit.
  const tryLuck = () => {
    if (hit) return;
    const about = { kind: "attack", total, target: target.armor_class, at: target } as const;
    const luck = lucky(attacker, roll, about, what, decide);
    if (!luck) return;
    ({ roll, total } = luck);
    critical_miss = false;
    criticalRoll = crits();
    hit = lands();
  };
  tryLuck();
  // Rally the Corps (P38): an ally's Reaction, when nothing of its own has helped.
  let rallied: HitReroll | null = null;
  const tryRally = () => {
    const rally = hit || rallied ? null : (decide.rallies?.(attacker) ?? null);
    if (!rally) return;
    const { from, again, ...now } = rollLowAgain(roll, total, rng);
    ({ roll, total } = now);
    rallied = { ...rally, from, again, d20: roll.d20 };
    critical_miss = roll.d20 === 1;
    criticalRoll = crits();
    hit = lands();
  };
  tryRally();
  let critical_on_hit = effective.critical_on_hit;
  let reroll = hit
    ? rerollHit(attacker, target, { d20: roll.d20, total }, what, decide, rng)
    : null;
  const doubted = hit && !reroll ? (decide.again?.(attacker, "attack", target) ?? null) : null;
  if (doubted) reroll = rollDoubted(doubted, roll, total, rng);
  if (reroll) {
    total += reroll.d20 - roll.d20;
    roll = { ...roll, d20: reroll.d20 };
    critical_miss = roll.d20 === 1;
    criticalRoll = crits();
    hit = lands();
    tryRally();
  }
  const thread = hit ? (decide.thwarts?.(attacker, target, total, criticalRoll) ?? false) : false;
  // The Puppet Thread of Witch 2.0 takes a number off the roll, which may still hit.
  if (typeof thread === "number") {
    total -= thread;
    hit = lands();
  }
  const thwarted = thread === true || (thread !== false && !hit);
  if (thwarted) hit = false;
  const decoy = hit && options.decoy?.() === true;
  const canParry = hit && !decoy;
  let parry: ReturnType<typeof parryHit> = null;
  for (const way of canParry ? [options.parry ?? []].flat() : []) {
    if (criticalRoll && !way.misses) continue;
    parry ??= parryHit(attacker, target, { d20: roll.d20, total }, what, way, decide);
  }
  const dodged = parry?.misses === true;
  if (dodged) hit = false;
  else if (parry) {
    target = { ...target, armor_class: target.armor_class + parry.bonus };
    hit = lands();
    tryLuck();
    tryRally();
  }
  const outrun = canParry && options.outrun?.() === true;
  if (outrun) hit = false;
  // Someone else takes the hit only when the target's own Reactions haven't turned it aside.
  const instead = hit && !decoy ? options.redirect?.(total) : null;
  // Into the Wind (Blood Hawk): whoever takes this hit takes it as it is, a Critical Hit or not.
  let kept: boolean | null = null;
  if (instead && options.as_it_is?.()) {
    const crit = criticalRoll || critical_on_hit || decide.dooms?.(attacker, target) === true;
    kept = crit && !target.rules.includes("no_criticals");
    target = instead;
  } else if (instead) {
    target = instead;
    // The ally is the target now, so its own conditions say whether a hit is a Critical Hit.
    ({ critical_on_hit } = prepareChanged(attacker, attack, target, options).effective);
    hit = lands();
  }
  const aimed_true =
    !hit &&
    !thwarted &&
    !dodged &&
    !outrun &&
    (aimTrue(attacker, target, total, what, decide) || options.certain?.() === true);
  if (aimed_true) {
    hit = true;
    critical_miss = false;
  }
  // A Blow (the Ledger-Keeper; our addition), once nothing else helps: "The hit isn't a Critical Hit."
  const missed = !hit && !decoy && !thwarted && !dodged && !outrun;
  const lent =
    missed &&
    decide.lends?.(
      attacker,
      target,
      total,
      roll.d20,
      usualDamage([...line.damage_parts, ...extra]),
    ) === true;
  if (lent) {
    hit = true;
    critical_miss = false;
  }
  if (decoy) hit = false;
  // Adamantine Armor (our addition): "any Critical Hit against you becomes a normal hit".
  const doomed = hit && !lent && kept === null && decide.dooms?.(attacker, target) === true;
  const critical_hit =
    !decoy &&
    !thwarted &&
    !dodged &&
    !outrun &&
    !lent &&
    (kept ?? (criticalRoll || (hit && (critical_on_hit || doomed)))) &&
    !target.rules.includes("no_criticals");
  const ignored_ac = options.ignored_ac?.() ?? 0;
  decide.attacked?.(attacker, target, { hit, melee: line.kind === "melee" && !options.thrown });
  const base = {
    attacker: attacker.name,
    target: target.name,
    attack: line.name,
    attack_bonus: line.attack_bonus,
    target_ac: target.armor_class,
    roll,
    total,
    hit,
    critical_hit,
    critical_miss,
    reasons: effective.reasons,
    reason_messages: effective.reason_messages,
    inspiration,
    ...(peerless ? { peerless_skill: hit } : {}),
    ...(heroic ? { heroic: { from: heroic.from, again: heroic.again } } : {}),
    ...((reroll ?? rallied) ? { reroll: (reroll ?? rallied) as HitReroll } : {}),
    ...(parry ? { parry } : {}),
    ...(ignored_ac ? { ignored_ac } : {}),
    ...(decoy ? { decoy } : {}),
    ...(thwarted ? { thwarted } : {}),
    ...(outrun ? { outrun } : {}),
    ...(aimed_true ? { peerless_aim: true } : {}),
  };
  const dice = [
    ...first,
    ...(heroic ? [heroic.again] : []),
    ...(rallied ? [(rallied as HitReroll).again] : []),
    ...(reroll ? [reroll.again] : []),
  ];
  rng.note?.({ kind: "attack", by: attacker.id, target: target.id, dice, result: base });
  let base_parts = line.damage_parts;
  if (light_extra && line.light_extra_damage_parts) base_parts = line.light_extra_damage_parts;
  else if (cleave && line.cleave_damage_parts) base_parts = line.cleave_damage_parts;
  else if (two_handed && line.two_handed_damage_parts) base_parts = line.two_handed_damage_parts;
  if (options.damage_type) {
    // Pact of the Blade (SRD p. 74): weapon deals Necrotic, Psychic, or Radiant instead of normal type.
    // Investment of the Chain Master (SRD p. 73): familiar B/P/S deals Necrotic or Radiant instead.
    base_parts = base_parts.map((p) =>
      line.pact_weapon || PHYSICAL.includes(p.type)
        ? { ...p, type: options.damage_type as string }
        : p,
    );
  }
  const whens = {
    advantage: roll.mode === "advantage",
    unless_advantage: roll.mode !== "advantage",
    cursed: options.cursed,
    twenty: roll.d20 === 20,
  };
  const isSo = ({ when }: DamagePart): boolean | undefined =>
    !when ||
    (when in whens
      ? whens[when as keyof typeof whens]
      : options.holds
        ? options.holds.has(when)
        : when.startsWith("unless_"));
  const counts = (p: DamagePart) =>
    isSo(p) && countsAgainst(p, options.foe ?? "", options.thrown ?? false);
  const parts = [...base_parts, ...extra].filter(counts);
  if (hit) parts.push(...(options.on_hit?.(total, critical_hit) ?? []));
  const own = base_parts.filter((p) => !p.extra && counts(p)).length;
  // Overwhelming Strike (p. 88; our addition): "When you roll a 20 on the d20 for an attack roll".
  if (hit && attacker.overwhelming_strike && roll.d20 === 20) {
    parts.push({
      dice: null,
      bonus: attacker.overwhelming_strike,
      type: line.damage_type,
      from: "Overwhelming Strike",
    });
  }
  // Great Weapon Fighting (p. 87; our addition): "When you roll damage for an attack you make with a
  // Melee weapon that you are holding with two hands, you can treat any 1 or 2 on a damage die as
  // a 3 … The weapon must have the Two-Handed or Versatile property".
  const both = line.properties.includes("two-handed") || two_handed;
  const great =
    attacker.rules.includes("great_weapon_fighting") &&
    line.weapon &&
    line.kind === "melee" &&
    both;
  const least = great && !options.thrown ? 3 : 1;
  // The Boon of Irresistible Offense, and a magic weapon whose own damage ignores Resistance.
  const ignores = (type: string) =>
    overcomes(attacker, type) || (line.ignores_resistance && type === line.damage_type);
  const deals = (rolled: RolledDamage): DamageInstance[] =>
    rolled.parts.map((p) => ({
      amount: p.total,
      type: p.type,
      ...(ignores(p.type) ? { ignores_resistance: true } : {}),
      ...(p.drains ? { drains: true as const } : {}),
    }));
  if (!hit) {
    if (!decoy && !outrun) options.missed?.(() => deals(rollDamage(parts, { rng, least })));
    return { ...base, damage: null, riders: [], instances: [], outcome: null };
  }
  const damage = options.savage
    ? rollDamageTwice(parts, own, { critical: critical_hit, rng, least })
    : rollDamage(parts, { critical: critical_hit, rng, least });
  const instances = deals(damage);
  const outcome = takeDamage(
    { hp: target.hp, temp: target.temp_hp, max: target.max_hp },
    instances,
    target.defenses,
    { critical: critical_hit },
  );
  return { ...base, damage, riders: riderNames, instances, outcome };
}

/** What the plain parts of some damage come to on average, for whoever weighs a hit (our addition). */
export function usualDamage(parts: readonly DamagePart[]): number {
  return parts.filter(usually).reduce((sum, { dice, bonus }) => {
    if (!dice) return sum + bonus;
    const { count, sides } = parseDiceExpression(dice);
    return sum + bonus + (count * (sides + 1)) / 2;
  }, 0);
}

/** Whether a part of the damage counts when nothing special is so (P31, our addition). */
export const usually = (part: DamagePart): boolean => !part.when || part.when.startsWith("unless_");

/** The damage that always gets past Resistance with Overcome Defenses (p. 88; our addition). */
const PHYSICAL: readonly string[] = ["bludgeoning", "piercing", "slashing"];

/**
 * Overcome Defenses (p. 88; our addition): "The Bludgeoning, Piercing, and Slashing damage you deal
 * always ignores Resistance", whatever it is dealt with.
 */
export const overcomes = (c: Combatant, type: string | null): boolean =>
  type !== null && PHYSICAL.includes(type) && c.rules.includes("overcome_defenses");

/** One attack's dice rolled without a target (`rollAttack`). */
export interface AttackDice {
  readonly attack: string;
  readonly roll: D20Roll;
  readonly bonus: number;
  readonly total: number;
  readonly critical_hit: boolean;
  readonly critical_miss: boolean;
  /** Why the roll had Advantage or Disadvantage, if it did. */
  readonly reasons: readonly string[];
  readonly reason_messages: readonly Message[];
  /** `null` for an attack without damage. */
  readonly damage: RolledDamage | null;
  /** The riders added to the damage (Sneak Attack). */
  readonly riders: readonly string[];
}

/**
 * Roll one attack without a target (played by hand): the d20 with the mode from the attacker's
 * own state and `mode` / `modes`, and the damage, rolled whatever the d20 (the table decides
 * whether it hits), its dice doubled on a Critical Hit (the attacker's crit range). Riders asked
 * for are added; what they need from a target is the table's to judge.
 */
export function rollAttack(
  attacker: Combatant,
  attack: string | AttackLine,
  options: AttackOptions = {},
): AttackDice {
  const { rng = mathRng, two_handed = false, light_extra = false, cleave = false } = options;
  const { line, effective, extra, riderNames } = prepareAttack(attacker, attack, null, options);
  const roll = rollD20({ mode: effective.mode, rng });
  const bonus = line.attack_bonus + (options.bonus ?? 0);
  const critical_miss = roll.d20 === 1;
  const critical_hit = !critical_miss && roll.d20 >= Math.min(20, attacker.critical_hit_on);
  let base_parts = line.damage_parts;
  if (light_extra && line.light_extra_damage_parts) base_parts = line.light_extra_damage_parts;
  else if (cleave && line.cleave_damage_parts) base_parts = line.cleave_damage_parts;
  else if (two_handed && line.two_handed_damage_parts) base_parts = line.two_handed_damage_parts;
  const parts = [...base_parts.filter(isPlain), ...extra];
  return {
    attack: line.name,
    roll,
    bonus,
    total: roll.d20 + bonus,
    critical_hit,
    critical_miss,
    reasons: effective.reasons,
    reason_messages: effective.reason_messages,
    damage: parts.length ? rollDamage(parts, { critical: critical_hit, rng }) : null,
    riders: riderNames,
  };
}

export interface SaveResult {
  readonly name: string;
  readonly ability: Ability;
  readonly dc: number;
  readonly bonus: number;
  readonly roll: D20Roll;
  readonly total: number;
  readonly success: boolean;
  /** The condition that made it fail without a roll (Paralyzed: Strength and Dexterity). */
  readonly automatic_failure: string | null;
  /** What made it succeed without a roll (Careful Spell). */
  readonly automatic_success?: string;
  /** It failed, and Legendary Resistance made it a success (one use spent). */
  readonly legendary_resistance: boolean;
  /** A failure turned into a success with a Ring of Evasion (our addition). */
  readonly evaded?: boolean;
  /** A witch's charm made it fail, or succeed, whatever was rolled (P35, our additions). */
  readonly undone?: boolean;
  readonly rescued?: boolean;
  /** And what did that, by name. */
  readonly rescued_by?: string;
  /** A success through a Staff of Charming's Resist Enchantment (our addition, P46). */
  readonly resisted?: boolean;
  /** Why the roll had Advantage or Disadvantage, if it did. */
  readonly reasons: readonly string[];
  /** `reasons` as messages (for translation). */
  readonly reason_messages: readonly Message[];
  /** The Bardic Inspiration die rolled and added (it failed without it), if any. */
  readonly inspiration: number | null;
  /** It failed and was rerolled with Indomitable (one use spent): `roll` is the new roll. */
  readonly indomitable?: boolean;
  /** It was rerolled with Fanatical Focus instead (our addition). */
  readonly refocused?: boolean;
  /** It was rerolled with Living Legend instead (our addition). */
  readonly rewritten?: boolean;
  /** The d20 rolled again with Heroic Inspiration: the die it replaced, and the new one. */
  readonly heroic?: { readonly from: number; readonly again: number };
  /** Someone else had it rolled again with one new d20 (Nearly Had Me; our addition). */
  readonly reroll?: HitReroll;
  /** Dark One's Own Luck (SRD p. 76; P26): 1d10 added to the saving throw. */
  readonly dark_ones_own_luck?: number;
  /** Countercharm (SRD p. 33; P26): the failed save was rerolled with Advantage. */
  readonly countercharmed?: boolean;
}

/**
 * A saving throw against a DC. Unlike attacks, a natural 20 or 1 has no special effect. A
 * condition can make it fail without a roll (Paralyzed, Stunned…: Strength and Dexterity) or give
 * Disadvantage (Restrained: Dexterity); a feature can give Advantage (Rage: Strength).
 */
export function rollSavingThrow(
  combatant: Combatant,
  ability: Ability,
  dc: number,
  {
    rng = mathRng,
    mode = "normal",
    decide = recommend,
    modes = [],
    why,
    against = [],
    deals,
  }: {
    rng?: Rng;
    mode?: RollMode;
    decide?: Decide;
    /** More reasons for Advantage or Disadvantage (Magic Resistance, Heightened Spell). */
    modes?: readonly ModeReason[];
    /** What it's for, for `Rng.note`. */
    why?: string;
    /** The conditions it avoids or ends (Fey Ancestry: Charmed). */
    against?: readonly string[];
    /** The damage a failed save does to it on average (our addition, P34). */
    deals?: number;
  } = {},
): SaveResult {
  const noted = (result: SaveResult, dice: readonly number[]): SaveResult => {
    rng.note?.({ kind: "save", by: combatant.id, dice, result, why });
    decide.saved?.(combatant, result.success, against);
    return result;
  };
  const bonus = combatant.saving_throws[ability];
  const base = { name: combatant.name, ability, dc, bonus };
  // Legendary Resistance: "If the monster fails a saving throw, it can choose to succeed instead."
  const resist = (total: number | null) => {
    const left = combatant.legendary_resistance;
    if (left <= 0) return false;
    const question = message("decision.legendary_resistance", {
      name: combatant.name,
      ability: message(`ability.${ability}`),
      rolled: total !== null,
      total: total ?? 0,
      dc,
      left,
    });
    // Our addition (P34): what the save is for, the conditions and the damage it avoids and the uses left, for whoever weighs it.
    const about = {
      moment: "save_fails",
      by: null,
      target: combatant.id,
      feature: why ?? "",
      amount: left,
      against,
      ...(deals === undefined ? {} : { deals }),
    } as const;
    return decide(decision("legendary_resistance", combatant, question, true, { about }));
  };
  if (combatant.sure_saves) {
    const sure: SaveResult = {
      ...base,
      roll: { rolls: [], d20: 0, mode: "normal" },
      total: 0,
      success: true,
      automatic_failure: null,
      automatic_success: combatant.sure_saves,
      legendary_resistance: false,
      reasons: [],
      reason_messages: [],
      inspiration: null,
    };
    return noted(sure, []);
  }
  const failing = combatant.condition_rolls.fail_saves[ability];
  if (failing) {
    const resisted = resist(null);
    const how = { against, deals, why };
    const rescued = resisted ? null : (decide.rescues?.(combatant, 0, dc, how) ?? null);
    const roll = { rolls: [], d20: 0, mode: "normal" as const };
    const failed: SaveResult = {
      ...base,
      roll,
      total: 0,
      success: resisted || !!rescued,
      automatic_failure: failing,
      legendary_resistance: resisted,
      ...(rescued ? { rescued: true, rescued_by: rescued } : {}),
      reasons: [],
      reason_messages: [],
      inspiration: null,
    };
    return noted(failed, []);
  }
  const what = message("roll.save", { ability: message(`ability.${ability}`) });
  const reasons = [...saveModes(combatant, ability), ...modes];
  if (
    (["charmed", "frightened", "poisoned"] as const).some(
      (x) => against.includes(x) && combatant.advantages.includes(`save_against.${x}`),
    )
  ) {
    reasons.push(modeReason("advantage", message("reason.features", { name: combatant.name })));
  }
  if (combatant.save_against?.some((x) => against.includes(x))) {
    reasons.push(modeReason("advantage", message("reason.features", { name: combatant.name })));
  }
  const plain = resolveMode(mode, reasons);
  const before = reactBefore(
    { kind: "save", roller: combatant, dc, mode: () => plain.mode },
    what,
    decide,
  );
  const resolved = balance(resolveMode(mode, [...reasons, ...before.modes]), before.balanced);
  let roll = orderly(combatant, d20Or(before.d20, resolved.mode, rng), rng);
  const dice = [...roll.rolls];
  // The Dragon of a Starry Form (Circle of the Stars; our addition).
  if (
    why === "Concentration" &&
    combatant.rules.includes("dragon_constellation") &&
    roll.d20 < 10
  ) {
    roll = { ...roll, d20: 10 };
    const counts = message("reason.dragon_constellation");
    resolved.reasons.push(counts.text);
    resolved.reason_messages.push(counts);
  }
  const lasting = lastingDice(combatant, "save", ability, before.dice, rng);
  let total = roll.d20 + bonus + lasting;
  // Indomitable: "If you fail a saving throw, you can reroll it with a bonus equal to your
  // Fighter level. You must use the new roll."
  let indomitable = false;
  // Fanatical Focus (Path of the Zealot; our addition) does the same with the Rage Damage bonus.
  const focus = combatant.indomitable == null ? (combatant.fanatical_focus ?? null) : null;
  // Living Legend (Oath of Glory; our addition), without a bonus.
  const legend = combatant.indomitable == null && focus === null && !!combatant.living_legend;
  const reroll = combatant.indomitable ?? focus ?? (legend ? 0 : null);
  if (total < dc && reroll !== null) {
    const question = message(
      legend
        ? "decision.rewrite_save"
        : focus === null
          ? "decision.indomitable"
          : "decision.refocus",
      {
        name: combatant.name,
        what,
        total,
        dc,
        bonus: reroll,
      },
    );
    const kind = focus === null ? "indomitable" : "feature_choice";
    if (decide(decision(kind, combatant, question, dc - bonus - reroll - lasting <= 20))) {
      indomitable = true;
      roll = orderly(combatant, rollD20({ mode: resolved.mode, rng }), rng);
      dice.push(...roll.rolls);
      total = roll.d20 + bonus + reroll + lasting;
    }
  }
  // Disciplined Survivor (p. 51; our addition): "whenever you make a saving throw and fail, you can
  // expend 1 Focus Point to reroll it, and you must use the new roll."
  if (total < dc && combatant.disciplined_survivor) {
    const question = message("decision.disciplined_survivor", {
      name: combatant.name,
      what,
      total,
      dc,
    });
    const can = dc - bonus - lasting <= 20;
    if (decide(decision("disciplined_survivor", combatant, question, can))) {
      const more = indomitable ? (reroll ?? 0) : 0;
      roll = orderly(combatant, rollD20({ mode: resolved.mode, rng }), rng);
      dice.push(...roll.rolls);
      total = roll.d20 + bonus + more + lasting;
    }
  }
  // Countercharm (Bard level 7, SRD p. 33; P26): on a failed save against Charmed or Frightened,
  // a Bard within 30 feet (including self) can take a Reaction to reroll the save with Advantage.
  let countercharmed = false;
  if (total < dc && against.length) {
    const reactable: ReactableRoll = {
      kind: "save",
      roller: combatant,
      total,
      target: dc,
      against,
    };
    for (const r of decide.reactions?.(reactable) ?? []) {
      if (!r.reroll_advantage && !r.reroll_plain) continue;
      const question = message("decision.roll_reaction", {
        name: r.by.name,
        feature: r.name,
        roller: combatant.name,
        what,
        total,
        target: dc,
      });
      const about = {
        moment: "save_rolled",
        by: combatant.id ?? null,
        target: null,
        feature: r.name,
        total,
      } as const;
      if (!decide(decision("roll_reaction", r.by, question, !r.against, { about }))) continue;
      countercharmed = !r.reroll_plain;
      const again = r.reroll_plain ? resolved.mode : "advantage";
      roll = orderly(combatant, rollD20({ mode: again, rng }), rng);
      dice.push(...roll.rolls);
      const more = indomitable ? (reroll ?? 0) : 0;
      total = roll.d20 + bonus + more + lasting;
      r.used?.(0);
      break;
    }
  }
  const might = mightOf(combatant, ability, total, dc, rng);
  total += might;
  const heroic =
    total < dc
      ? rerollInspired(combatant, roll, { kind: "save", total, target: dc }, what, decide, rng)
      : null;
  if (heroic) {
    ({ roll, total } = heroic);
    dice.push(heroic.again);
  }
  const darkLuck =
    total < dc
      ? darkOnesOwnLuck(combatant, { kind: "save", total, target: dc }, what, decide, rng)
      : null;
  total += darkLuck ?? 0;
  const inspiration = inspire(combatant, total, dc, what, decide, rng);
  total += inspiration ?? 0;
  total += othersReact(
    { kind: "save", roller: combatant, total, target: dc, against },
    what,
    decide,
    rng,
  );
  const luck =
    total < dc ? lucky(combatant, roll, { kind: "save", total, target: dc }, what, decide) : null;
  if (luck) ({ roll, total } = luck);
  // Witch's Ladder (P35, our addition): a success is a failure after all, or is rolled again. It
  // comes before Legendary Resistance, which it can't undo.
  const undoing = total >= dc ? (decide.undoes?.(combatant, total, dc) ?? null) : null;
  if (undoing === "reroll") {
    const change = total - roll.d20;
    roll = rollD20({ mode: resolved.mode, rng });
    dice.push(...roll.rolls);
    total = roll.d20 + change;
  }
  const undone = undoing === "fail";
  if (total >= dc && !undone && decide.again?.(combatant, "save")) {
    const now = rollAgain(roll, total, rng);
    ({ roll, total } = now);
    dice.push(now.again);
  }
  // Nearly Had Me (the Wild Night Domain; our addition): "roll one new d20, ignoring Advantage and
  // Disadvantage, and add the same modifiers as before. The new roll must be used."
  const failed = { total, rolled: roll.d20, why, against, deals };
  const retried = total < dc && !undone ? (decide.retries?.(combatant, failed) ?? null) : null;
  let remade: HitReroll | null = null;
  if (retried) {
    remade = rollDoubted({ ...retried, alone: true }, roll, total, rng);
    total += remade.d20 - roll.d20;
    roll = { ...roll, d20: remade.d20 };
    dice.push(remade.again);
  }
  const fails = total < dc || undone;
  const legendary = fails && resist(total);
  // Ring of Evasion (our addition): "When you fail a Dexterity saving throw while wearing the ring,
  // you can take a Reaction to expend 1 charge to succeed on that save instead."
  const evades = combatant.rules.includes("evasion_charges") && ability === "dex" && !legendary;
  const asked = message("decision.ring_of_evasion", { name: combatant.name, what, total, dc });
  const evaded = evades && fails && decide(decision("ring_of_evasion", combatant, asked, true));
  // Staff of Charming (P46): "you can turn your failed save into a successful one". The caller gives
  // the rule while it can, against an Enchantment spell at this creature alone.
  const resists = combatant.rules.includes("resist_enchantment") && !legendary && !evaded;
  const staff = message("decision.resist_enchantment", { name: combatant.name, what, total, dc });
  const turned =
    resists &&
    fails &&
    decide(
      decision("resist_enchantment", combatant, staff, true, {
        about: {
          moment: "save_rolled",
          by: combatant.enchanted?.by ?? null,
          target: combatant.id ?? null,
          feature: "resist_enchantment",
          spell: combatant.enchanted?.spell,
          level: combatant.enchanted?.level,
        },
      }),
    );
  // Wishbone (P35, our addition).
  const rescued =
    fails && !legendary && !evaded && !turned
      ? (decide.rescues?.(combatant, total, dc, { against, deals, why }) ?? null)
      : null;
  const saved: SaveResult = {
    ...base,
    roll,
    total,
    indomitable: indomitable && focus === null && !legend,
    ...(indomitable && focus !== null ? { refocused: true } : {}),
    ...(indomitable && legend ? { rewritten: true } : {}),
    ...(turned ? { resisted: true } : {}),
    ...(evaded ? { evaded } : {}),
    ...(darkLuck !== null ? { dark_ones_own_luck: darkLuck } : {}),
    ...(countercharmed ? { countercharmed: true } : {}),
    ...(undone ? { undone } : {}),
    ...(rescued ? { rescued: true, rescued_by: rescued } : {}),
    success: !fails || legendary || evaded || turned || !!rescued,
    automatic_failure: null,
    legendary_resistance: legendary,
    reasons: resolved.reasons,
    reason_messages: resolved.reason_messages,
    inspiration,
    ...(heroic ? { heroic: { from: heroic.from, again: heroic.again } } : {}),
    ...(remade ? { reroll: remade } : {}),
  };
  return noted(saved, dice);
}

/**
 * What a character's features and Exhaustion change on its Death Saving Throws (our addition).
 * Disciplined Survivor (p. 52) gives "proficiency in all saving throws", and Exhaustion takes 2 per
 * level off every D20 Test (p. 181).
 */
export function deathSaveModifiers(
  rules: readonly string[],
  proficiency: number,
  exhaustion: number,
): { trained: number; tired: number } {
  const trained = rules.includes("disciplined_survivor") ? proficiency : 0;
  return { trained, tired: exhaustion ? -2 * exhaustion : 0 };
}

/**
 * A Death Saving Throw in a fight (our addition), with what can be done about a failed one. It is a
 * D20 Test and a saving throw (p. 180-181), so Disciplined Survivor's reroll (p. 52), Stroke of Luck
 * (p. 63) and others' reactions such as Improve Fate (p. 88) are for it too. `bonus` is what lasts
 * on the roll or was added to it; the character's own `modifiers` go on top of that.
 */
export function rollDeathSave(
  c: Combatant,
  modifiers: { trained: number; tired: number },
  {
    rng = mathRng,
    decide = recommend,
    advantage = false,
    lent = 0,
  }: { rng?: Rng; decide?: Decide; advantage?: boolean; lent?: number } = {},
): { d20: number; dice: number[]; bonus: number } {
  const defy = c.rules.includes("defy_death");
  const mode = defy || advantage ? "advantage" : "normal";
  const dc = 10;
  const what = message("roll.death_save");
  // A foretelling roll can be put in its place (P37), and so can whatever else comes before a save.
  const before = reactBefore({ kind: "save", roller: c, dc, mode: () => mode }, what, decide);
  const resolved = balance(resolveMode(mode, [...before.modes]), before.balanced).mode;
  let bonus = lent + lastingDice(c, "save", null, before.dice, rng);
  let roll = orderly(c, d20Or(before.d20, resolved, rng), rng);
  const dice = [...roll.rolls];
  const total = () => roll.d20 + bonus + modifiers.trained + modifiers.tired;
  // A 1 fails and a 20 succeeds whatever the total; Defy Death's 18 or 19 counts as a 20, and a
  // Periapt of Wound Closure turns every failure into a success.
  const fails = () =>
    !c.rules.includes("wound_closure") &&
    roll.d20 < (defy ? 18 : 20) &&
    (roll.d20 === 1 || total() < dc);
  if (fails() && c.disciplined_survivor) {
    const told = { name: c.name, what, total: total(), dc };
    const question = message("decision.disciplined_survivor", told);
    if (decide(decision("disciplined_survivor", c, question, true))) {
      roll = rollD20({ mode, rng });
      dice.push(...roll.rolls);
    }
  }
  // Nothing added to a natural 1 helps, and nothing taken off a natural 20 hurts.
  if (roll.d20 > 1 && roll.d20 < (defy ? 18 : 20) && !c.rules.includes("wound_closure")) {
    // Dark One's Own Luck (SRD p. 76; D116): a Death Saving Throw is a saving throw.
    if (fails()) {
      bonus +=
        darkOnesOwnLuck(c, { kind: "save", total: total(), target: dc }, what, decide, rng) ?? 0;
    }
    bonus += othersReact(
      { kind: "save", roller: c, total: total(), target: dc },
      what,
      decide,
      rng,
    );
  }
  if (fails()) {
    const about = { kind: "save", total: total(), target: dc } as const;
    roll = lucky(c, roll, about, what, decide)?.roll ?? roll;
  }
  // Wishbone (P35): "when she or an ally … fails a saving throw, it succeeds instead".
  const rescued = fails() && decide.rescues?.(c, total(), dc, { why: "Death Saving Throw" });
  if (rescued) {
    if (roll.d20 === 1) roll = { ...roll, d20: 2, replaced: rescued };
    bonus += dc - total();
  }
  return { d20: roll.d20, dice, bonus };
}

/**
 * Indomitable Might (p. 30; our addition): "If your total for a Strength check or Strength saving
 * throw is less than your Strength score, you can use that score in place of the total." What it
 * adds to a roll: nothing where the score isn't enough, so that rerolls can still be used.
 */
function mightOf(c: Combatant, ability: Ability, total: number, dc: number | null, rng: Rng) {
  const score = c.strength ?? 0;
  if (ability !== "str" || !c.rules.includes("indomitable_might") || total >= score) return 0;
  if (dc !== null && (total >= dc || score < dc)) return 0;
  const more = score - total;
  rng.note?.({ kind: "bonus_die", by: c.id, dice: [], total: more, why: "Indomitable Might" });
  return more;
}

/** Skills that can be a Strength check while raging (Primal Knowledge, p. 29; our addition). */
const PRIMAL: readonly string[] = [
  "acrobatics",
  "intimidation",
  "perception",
  "stealth",
  "survival",
];

/** Which of two saves a creature would rather make (Seize; P38): Advantage counts as 4. */
export function likelierSave(c: Combatant, one: Ability, other: Ability): Ability {
  const chance = (ability: Ability) => {
    if (c.condition_rolls.fail_saves[ability]) return Number.NEGATIVE_INFINITY;
    const { mode } = resolveMode("normal", saveModes(c, ability));
    return c.saving_throws[ability] + { advantage: 4, normal: 0, disadvantage: -4 }[mode];
  };
  return chance(other) > chance(one) ? other : one;
}

/** Advantage or Disadvantage on `combatant`'s saving throws with `ability` (features, conditions). */
function saveModes(combatant: Combatant, ability: Ability): ModeReason[] {
  const reasons: ModeReason[] = [];
  if (combatant.advantages.includes(`save.${ability}`)) {
    reasons.push(modeReason("advantage", message("reason.features", { name: combatant.name })));
  }
  reasons.push(...armorModes(combatant, ability), ...lastingModes(combatant, "save", ability));
  const hindered = combatant.condition_rolls.save_disadvantage[ability];
  if (hindered) {
    reasons.push(
      modeReason(
        "disadvantage",
        message("reason.is", { name: combatant.name, condition: hindered }),
      ),
    );
  }
  return reasons;
}

/** A D20 Test to roll on its own: a check (skill or ability), a saving throw, an attack roll. */
export type D20TestRequest =
  | { skill: Skill }
  | { ability: Ability }
  | { save: Ability }
  | { attack: string };

/** A D20 Test rolled on its own (`rollD20Test`). */
export interface D20TestResult {
  readonly kind: "check" | "save" | "attack";
  readonly name: string;
  /** `Stealth check`, `Dexterity saving throw`, `Longsword attack roll`. */
  readonly label: string;
  /** `label` as a message (`roll.check`, `roll.save`, `roll.attack_label`), for translation. */
  readonly label_message: Message;
  /** The ability rolled with (`null`: an attack line with none). */
  readonly ability: Ability | null;
  readonly skill: string | null;
  readonly attack: string | null;
  /** The DC, or the AC for an attack; `null`: none given. */
  readonly dc: number | null;
  readonly bonus: number;
  readonly roll: D20Roll;
  readonly total: number;
  /** Against `dc`; `null` without one. */
  readonly success: boolean | null;
  /** A save failed outright by a condition (Paralyzed: Strength and Dexterity). */
  readonly automatic_failure: string | null;
  /** An attack's natural roll in its Critical Hit range (or a natural 1: `critical_miss`). */
  readonly critical: boolean;
  readonly critical_miss: boolean;
  /** Why it has Advantage or Disadvantage, Reliable Talent… */
  readonly reasons: readonly string[];
  /** `reasons` as messages (for translation). */
  readonly reason_messages: readonly Message[];
}

/**
 * A D20 Test for a sheet's roll button (SRD "D20 Tests"): an ability check, a saving throw or an
 * attack roll with no target, with the Advantage and Disadvantage the combatant's features and
 * conditions give, combined with `mode`. Nothing is spent: no Indomitable, Legendary Resistance
 * or Bardic Inspiration is offered. An attack against `dc` (the target's AC) hits on a natural 20
 * or its Critical Hit range and misses on a natural 1.
 */
export function rollD20Test(
  combatant: Combatant,
  request: D20TestRequest,
  {
    rng = mathRng,
    mode = "normal",
    dc = null,
  }: { rng?: Rng; mode?: RollMode; dc?: number | null } = {},
): D20TestResult {
  const never: Decide = () => false;
  const none = { attack: null, automatic_failure: null, critical: false, critical_miss: false };
  if ("skill" in request || "ability" in request) {
    const check = rollAbilityCheck(combatant, request, dc, { rng, mode, decide: never });
    const label = check.skill ? skillName(check.skill as Skill) : ABILITY_NAMES[check.ability];
    return {
      ...none,
      kind: "check",
      name: combatant.name,
      label: `${label} check`,
      label_message: message("roll.check", {
        label: message(check.skill ? `skill.${check.skill as Skill}` : `ability.${check.ability}`),
      }),
      ability: check.ability,
      skill: check.skill,
      dc,
      bonus: check.bonus,
      roll: check.roll,
      total: check.total,
      success: check.success,
      reasons: check.reasons,
      reason_messages: check.reason_messages,
    };
  }
  if ("save" in request) {
    const ability = request.save;
    const label = `${ABILITY_NAMES[ability]} saving throw`;
    const label_message = message("roll.save", { ability: message(`ability.${ability}`) });
    const base = {
      ...none,
      kind: "save",
      name: combatant.name,
      label,
      label_message,
      ability,
      skill: null,
      dc,
    };
    if (dc !== null) {
      const save = rollSavingThrow(combatant, ability, dc, { rng, mode, decide: never });
      return {
        ...base,
        kind: "save",
        bonus: save.bonus,
        roll: save.roll,
        total: save.total,
        success: save.success,
        automatic_failure: save.automatic_failure,
        reasons: save.reasons,
        reason_messages: save.reason_messages,
      };
    }
    const bonus = combatant.saving_throws[ability];
    const failing = combatant.condition_rolls.fail_saves[ability];
    if (failing) {
      const roll = { rolls: [], d20: 0, mode: "normal" as const };
      return {
        ...base,
        kind: "save",
        bonus,
        roll,
        total: 0,
        success: false,
        automatic_failure: failing,
        reasons: [],
        reason_messages: [],
      };
    }
    const resolved = resolveMode(mode, saveModes(combatant, ability));
    const roll = rollD20({ mode: resolved.mode, rng });
    return {
      ...base,
      kind: "save",
      bonus,
      roll,
      total: roll.d20 + bonus,
      success: null,
      reasons: resolved.reasons,
      reason_messages: resolved.reason_messages,
    };
  }
  const line = combatant.attacks.find((a) => a.name === request.attack);
  if (!line) {
    const known = combatant.attacks.map((a) => a.name).join(", ");
    throw new RuleError(
      message("rule.no_attack", { combatant: combatant.name, attack: request.attack, known }),
    );
  }
  const moded = attackMode(combatant, null, {
    mode,
    within_5ft: line.kind === "melee",
    modes: gearModes(combatant, line),
    ability: line.ability,
  });
  const roll = rollD20({ mode: moded.mode, rng });
  const total = roll.d20 + line.attack_bonus;
  const critical_miss = roll.d20 === 1;
  const critical = !critical_miss && roll.d20 >= Math.min(20, combatant.critical_hit_on);
  return {
    kind: "attack",
    name: combatant.name,
    label: `${line.name} attack roll`,
    label_message: message("roll.attack_label", { attack: line.name }),
    ability: line.ability,
    skill: null,
    attack: line.name,
    dc,
    bonus: line.attack_bonus,
    roll,
    total,
    success: dc === null ? null : critical || (!critical_miss && total >= dc),
    automatic_failure: null,
    critical,
    critical_miss,
    reasons: moded.reasons,
    reason_messages: moded.reason_messages,
  };
}

export interface CheckResult {
  readonly name: string;
  readonly ability: Ability;
  /** The skill, when it's a skill check. */
  readonly skill: string | null;
  readonly dc: number | null;
  readonly bonus: number;
  readonly roll: D20Roll;
  readonly total: number;
  /** Against a DC; `null` when none was given (a contest, or the GM decides). */
  readonly success: boolean | null;
  readonly reasons: readonly string[];
  /** `reasons` as messages (for translation). */
  readonly reason_messages: readonly Message[];
  /** The Bardic Inspiration die rolled and added, if any. */
  readonly inspiration: number | null;
  /** The d20 rolled again with Heroic Inspiration: the die it replaced, and the new one. */
  readonly heroic?: { readonly from: number; readonly again: number };
  /** Tactical Mind was used, and whether that made it a success, which takes a Second Wind. */
  readonly tactical_mind?: boolean;
  /** A Superiority Die was added to it (our addition). */
  readonly maneuver?: true;
  /** Peerless Skill (SRD p. 35; P26): whether it made the check a success (spends BI only then). */
  readonly peerless_skill?: boolean;
  /** Dark One's Own Luck (SRD p. 76; P26): 1d10 added to the check. */
  readonly dark_ones_own_luck?: number;
}

/** What its own features, armor and conditions do to an ability check. */
function checkModes(combatant: Combatant, skill: Skill | null, ability: Ability): ModeReason[] {
  const reasons: ModeReason[] = [];
  if (
    combatant.advantages.includes(`check.${ability}`) ||
    ((skill === "athletics" || skill === "stealth") &&
      combatant.advantages.includes(`check.${skill}`))
  ) {
    reasons.push(modeReason("advantage", message("reason.features", { name: combatant.name })));
  }
  reasons.push(...armorModes(combatant, ability), ...lastingModes(combatant, "check", ability));
  for (const c of combatant.condition_rolls.ability_checks) {
    reasons.push(
      modeReason(c.mode, message("reason.is", { name: combatant.name, condition: c.condition })),
    );
  }
  return reasons;
}

/** Whether it would have Disadvantage on a Dexterity (Stealth) check of its own (our addition). */
export const stealthHindered = (combatant: Combatant): boolean =>
  resolveMode("normal", checkModes(combatant, "stealth", "dex")).mode === "disadvantage";

/**
 * An ability check (SRD "Ability Check"): with a skill, the skill's bonus (proficiency,
 * Expertise, Jack of All Trades on the sheet; a monster's listed skills), else the ability's.
 * Advantage from features (`check.str` while raging) and conditions (Poisoned, Frightened:
 * Disadvantage) combine with `mode`.
 */
export function rollAbilityCheck(
  combatant: Combatant,
  what: { skill: Skill } | { ability: Ability },
  dc: number | null = null,
  {
    rng = mathRng,
    mode = "normal",
    modes = [],
    decide = recommend,
    unreliable = false,
  }: {
    rng?: Rng;
    mode?: RollMode;
    modes?: readonly ModeReason[];
    decide?: Decide;
    /** Without Reliable Talent: a check that the Stillhand shares with someone at a Disadvantage. */
    unreliable?: boolean;
  } = {},
): CheckResult {
  const skill = "skill" in what ? what.skill : null;
  let ability = skill ? SKILL_ABILITY[skill] : (what as { ability: Ability }).ability;
  let bonus = (skill ? combatant.skills[skill] : undefined) ?? combatant.ability_checks[ability];
  // Primal Knowledge: made as a Strength check when that is better. A Rage gives those Advantage,
  // which is worth about 3 on the roll.
  if (skill && PRIMAL.includes(skill) && combatant.rules.includes("primal_knowledge")) {
    const strong = bonus - combatant.modifiers[ability] + combatant.modifiers.str;
    if (strong + 3 >= bonus) [ability, bonus] = ["str", strong];
  }
  const reasons: ModeReason[] = [...modes, ...checkModes(combatant, skill, ability)];
  const label = message(skill ? `skill.${skill}` : `ability.${ability}`);
  const rolled = message("roll.check", { label });
  const before = reactBefore(
    { kind: "check", roller: combatant, mode: () => resolveMode(mode, reasons).mode },
    rolled,
    decide,
  );
  const resolved = balance(resolveMode(mode, [...reasons, ...before.modes]), before.balanced);
  let roll = orderly(combatant, d20Or(before.d20, resolved.mode, rng), rng);
  const dice = [...roll.rolls];
  // Reliable Talent: "treat a d20 roll of 9 or lower as a 10" with a proficient skill.
  const reliable =
    skill !== null &&
    !unreliable &&
    combatant.rules.includes("reliable_talent") &&
    combatant.proficient_skills.includes(skill);
  const starry =
    combatant.rules.includes("dragon_constellation") && (ability === "int" || ability === "wis");
  if ((reliable || starry) && roll.d20 < 10) {
    roll = { ...roll, d20: 10 };
    const why = message(reliable ? "reason.reliable_talent" : "reason.dragon_constellation");
    resolved.reasons.push(why.text);
    resolved.reason_messages.push(why);
  }
  let total = roll.d20 + bonus + lastingDice(combatant, "check", ability, before.dice, rng);
  total += mightOf(combatant, ability, total, dc, rng);
  // Tactical Mind (p. 48; our addition): "When you fail an ability check, you can expend a use of
  // your Second Wind … you roll 1d10 and add the number rolled to the ability check, potentially
  // turning it into a success. If the check still fails, this use of Second Wind isn't expended."
  let tactical: boolean | null = null;
  if (dc !== null && total < dc && combatant.tactical_mind) {
    const question = message("decision.tactical_mind", {
      name: combatant.name,
      what: rolled,
      total,
      dc,
    });
    if (decide(decision("tactical_mind", combatant, question, dc - total <= 10))) {
      const d10 = rng.int(1, 10);
      const why = "Tactical Mind";
      rng.note?.({ kind: "bonus_die", by: combatant.id, dice: [d10], total: d10, why });
      total += d10;
      tactical = total >= dc;
    }
  }
  // Ambush, Commanding Presence and Tactical Assessment (Battle Master; our addition).
  const maneuver = combatant.maneuver_checks;
  let maneuvered = false;
  const able = !combatant.conditions.includes("incapacitated");
  if (dc !== null && total < dc && skill && able && maneuver?.skills.includes(skill)) {
    const told = { name: combatant.name, what: rolled, total, dc, die: maneuver.die };
    const ask = message("decision.maneuver_check", told);
    if (decide(decision("feature_choice", combatant, ask, dc - total <= maneuver.die))) {
      const die = rng.int(1, maneuver.die);
      const why = "Superiority Die";
      rng.note?.({ kind: "bonus_die", by: combatant.id, dice: [die], total: die, why });
      total += die;
      maneuvered = true;
    }
  }
  const heroic =
    dc !== null && total < dc
      ? rerollInspired(combatant, roll, { kind: "check", total, target: dc }, rolled, decide, rng)
      : null;
  if (heroic) {
    ({ roll, total } = heroic);
    dice.push(heroic.again);
  }
  const darkLuck =
    dc !== null && total < dc
      ? darkOnesOwnLuck(combatant, { kind: "check", total, target: dc }, rolled, decide, rng)
      : null;
  total += darkLuck ?? 0;
  const inspiration = dc === null ? null : inspire(combatant, total, dc, rolled, decide, rng);
  total += inspiration ?? 0;
  // Peerless Skill (College of Lore level 14, SRD p. 35; P26): on a failed check, add Bardic Die.
  const peerless =
    dc !== null && total < dc
      ? peerlessSkill(combatant, { kind: "check", total, target: dc }, rolled, decide, rng)
      : null;
  if (peerless) total += peerless.rolled;
  if (dc !== null) {
    total += othersReact(
      { kind: "check", roller: combatant, total, target: dc },
      rolled,
      decide,
      rng,
    );
  }
  if (dc !== null && total >= dc && decide.again?.(combatant, "check")) {
    const now = rollAgain(roll, total, rng);
    ({ roll, total } = now);
    dice.push(now.again);
  }
  const luck =
    dc !== null && total < dc
      ? lucky(combatant, roll, { kind: "check", total, target: dc }, rolled, decide)
      : null;
  if (luck) ({ roll, total } = luck);
  if (dc !== null && total < dc) total += decide.lendsWord?.(combatant, total, dc) ?? 0;
  const result: CheckResult = {
    name: combatant.name,
    ability,
    skill,
    ...(tactical === null ? {} : { tactical_mind: tactical }),
    ...(maneuvered ? { maneuver: true } : {}),
    ...(peerless === null ? {} : { peerless_skill: dc !== null && total >= dc }),
    ...(darkLuck === null ? {} : { dark_ones_own_luck: darkLuck }),
    dc,
    bonus,
    roll,
    total,
    success: dc === null ? null : total >= dc,
    reasons: resolved.reasons,
    reason_messages: resolved.reason_messages,
    inspiration,
    ...(heroic ? { heroic: { from: heroic.from, again: heroic.again } } : {}),
  };
  rng.note?.({ kind: "check", by: combatant.id, dice, result });
  return result;
}

const FULL_NAMES = {
  str: "strength",
  dex: "dexterity",
  con: "constitution",
  int: "intelligence",
  wis: "wisdom",
  cha: "charisma",
} as const satisfies Record<Ability, keyof Character["ability_scores"]>;

/**
 * A combatant from the old hand-filled `Character` snapshot: no attacks (pass an `AttackLine`
 * to `makeAttack`), no spellcasting, no saving throw proficiencies, no Temporary Hit Points or
 * defenses.
 */
export function combatantFromSnapshot(character: Character): Combatant {
  const modifiers = Object.fromEntries(
    ABILITIES.map((a) => [a, abilityModifier(character.ability_scores[FULL_NAMES[a]])]),
  ) as Record<Ability, number>;
  return {
    name: character.name,
    level: character.level,
    armor_class: character.armor_class,
    hp: character.current_hit_points,
    temp_hp: 0,
    max_hp: character.max_hit_points,
    bloodied: isBloodied(character.current_hit_points, character.max_hit_points),
    proficiency_bonus: character.proficiency_bonus,
    modifiers,
    saving_throws: modifiers,
    ability_checks: modifiers,
    skills: {},
    defenses: { resistances: [], vulnerabilities: [], immunities: [] },
    conditions: [],
    attacks: [],
    critical_hit_on: 20,
    attacks_per_action: 1,
    spellcasting: [],
    advantages: [],
    no_spells: false,
    condition_immunities: [],
    save_actions: [],
    condition_rolls: NO_CONDITION_ROLLS,
    legendary_actions: [],
    legendary_resistance: 0,
    size: null,
    space: 1,
    rules: [],
    proficient_skills: [],
    spell_damage: [],
    inspiration_die: null,
  };
}

/** Where a monster's spell is cast from, with its limits (see `monsterSpells`). */
export interface MonsterSpellLine {
  /** The catalog spell id. */
  readonly spell: string;
  /** The action that casts it (`Spellcasting`, `Divine Aid (2/Day)`): the spellcasting source. */
  readonly action: string;
  readonly section: "traits" | "actions" | "bonus_actions" | "reactions" | "legendary_actions";
  /** The level it's always cast at (`null`: the spell's level). */
  readonly level: number | null;
  /** Uses per day of this spell ("1/Day Each"); `null`: at will. */
  readonly per_day: number | null;
  /** Uses per day of the action, shared by its spells ("Divine Aid (2/Day)"). */
  readonly action_per_day: number | null;
  /** What those are counted by: the action's name, or the pool that it shares (P38). */
  readonly action_key: string;
  /** The action's Recharge (`5–6`), if any. */
  readonly recharge: string | null;
  /** A restriction from the stat block ("self only"), not enforced. */
  readonly note: string;
}

const MONSTER_SECTIONS = [
  "traits",
  "actions",
  "bonus_actions",
  "reactions",
  "legendary_actions",
] as const;

/** A dragon's Shapechange is a disguise: "no Temporary Hit Points gained from the spell" (P27). */
export const isDisguise = ({ spell, note }: MonsterSpellLine): boolean =>
  spell === "shapechange" && note.includes("no Temporary Hit Points");

/** Every spell a monster can cast, by the action that casts it (SRD "Spellcasting"). */
export function monsterSpells(monster: MonsterDef): MonsterSpellLine[] {
  return MONSTER_SECTIONS.flatMap((section) =>
    monster[section].flatMap((action) =>
      (action.casts?.spells ?? []).map((s) => ({
        spell: s.spell,
        action: action.name,
        section,
        level: s.level,
        per_day: s.per_day,
        action_per_day: action.per_day,
        /** What its uses are counted by: its own name, or the pool that it shares (P38). */
        action_key: action.pool ?? action.name,
        recharge: action.recharge,
        note: s.note,
      })),
    ),
  );
}

/**
 * One spellcasting line per action that casts spells, named after it. A stat block that gives no
 * save DC or attack bonus gets 8 + modifier + Proficiency Bonus and the DC − 8 (the bonus a DC
 * implies), so an attack spell listed without one can still be cast.
 */
function monsterSpellcasting(
  monster: MonsterDef,
  modifiers: Readonly<Record<Ability, number>>,
): CombatantSpellcasting[] {
  return MONSTER_SECTIONS.flatMap((section) =>
    monster[section].flatMap((action) => {
      const casts = action.casts;
      if (!casts) return [];
      const modifier = casts.modifier ?? modifiers[casts.ability];
      const save_dc = casts.save_dc ?? 8 + modifier + monster.proficiency_bonus;
      return [
        {
          source: action.name,
          list: null,
          ability: casts.ability,
          save_dc,
          attack_bonus: casts.attack_bonus ?? save_dc - 8,
          modifier,
        },
      ];
    }),
  );
}

/** A monster's current state in play (the stat block holds the maxima). */
export interface MonsterState {
  readonly hp?: number;
  readonly temp_hp?: number;
  readonly conditions?: readonly string[];
  /** In its lair: more legendary action and Legendary Resistance uses, when it has lair values. */
  readonly in_lair?: boolean;
  /** Legendary Resistance uses already spent today. */
  readonly legendary_resistance_used?: number;
  /** `false`: never spend Legendary Resistance automatically (the GM decides). Default true. */
  readonly auto_legendary_resistance?: boolean;
  /** Its own Hit Point maximum, and how much of it is drained (P31, our addition). */
  readonly max_hp?: number;
  readonly max_hp_lost?: number;
}

/**
 * A combatant from a monster stat block: its attacks become attack lines (for `makeAttack`), its
 * saving throw effects become `save_actions` (for `useSaveAction`); spellcasting and legendary
 * actions stay in the stat block's text. With the catalog's `conditions`, its conditions change
 * rolls (`condition_rolls`).
 */
export function combatantFromMonster(
  monster: MonsterDef,
  state: MonsterState = {},
  { conditions: table }: { conditions?: Table<ConditionDef> } = {},
): Combatant {
  const modifiers = Object.fromEntries(
    ABILITIES.map((a) => [a, abilityModifier(monster.abilities[a])]),
  ) as Record<Ability, number>;
  const parts = (damage: readonly MonsterDamage[]): DamagePart[] =>
    damage.map((d) => ({
      dice: d.dice,
      bonus: d.dice === null ? d.average : d.bonus,
      type: d.type,
      ...(d.when ? { when: d.when } : {}),
    }));
  const all = [...monster.actions, ...monster.bonus_actions, ...monster.reactions];
  const attacks: AttackLine[] = all.flatMap((action) => {
    const a = action.attack;
    if (!a || (!a.damage.length && !a.on_hit)) return [];
    const damage = parts(a.damage);
    const always = damage.filter(usually);
    const notes = [
      ...(a.reach !== null ? [`reach ${a.reach} ft.`] : []),
      ...(a.range !== null ? [`range ${a.range} ft.`] : []),
      ...(action.recharge ? [`Recharge ${action.recharge}`] : []),
    ];
    return [
      {
        name: action.name,
        kind: a.kind === "ranged" ? "ranged" : "melee",
        ability: null,
        weapon: false,
        // "Melee or Ranged Attack Roll": it can be thrown.
        properties: a.kind === "melee_or_ranged" ? ["thrown"] : [],
        riders: [],
        attack_bonus: a.bonus,
        damage: formatDamage(always),
        damage_type: damage[0]?.type ?? "",
        damage_parts: damage,
        two_handed_damage_parts: null,
        light_extra_damage_parts: null,
        cleave_damage_parts: null,
        mastery: null,
        notes,
        reach: a.kind === "ranged" ? null : (a.reach ?? 5),
        range: parseRange(a.range),
        ...(a.hunts_cursed ? { hunts_cursed: true } : {}),
        ...(a.charge ? { charge: a.charge } : {}),
        ...(a.advantage ? { advantage: a.advantage } : {}),
        ...(a.spares_held ? { spares_held: true } : {}),
        ...(a.busy ? { busy: a.busy } : {}),
        ...(a.when_bloodied ? { when_bloodied: true } : {}),
        ...(a.on_hit ? { brings: a.on_hit } : {}),
        ...(a.spell_attack ? { spell_attack: true } : {}),
      },
    ];
  });
  // SRD p. 256: a monster can also "take one of the actions available to all creatures", and the
  // Attack action allows an Unarmed Strike (p. 177 and p. 190). Last, after its own attacks.
  if (!attacks.some(({ name }) => name === "Unarmed Strike")) {
    attacks.push(monsterUnarmedStrike(modifiers.str, monster.proficiency_bonus));
  }
  const saveLine = (
    action: MonsterDef["actions"][number],
    cost?: SaveActionLine["cost"],
  ): SaveActionLine | null =>
    action.save
      ? {
          name: action.name,
          ability: action.save.ability,
          ...(action.save.or ? { or: action.save.or } : {}),
          ...(action.save.eased_by ? { eased_by: action.save.eased_by } : {}),
          dc: action.save.dc,
          damage_parts: parts(action.save.damage),
          on_success: action.save.on_success,
          conditions: action.save.conditions,
          recharge: action.recharge,
          area: action.save.area,
          range: action.save.range,
          ...(action.save.targets ? { targets: action.save.targets } : {}),
          ...(action.save.effects?.length ? { effects: action.save.effects } : {}),
          ...(action.save.aside ? { aside: true } : {}),
          ...(action.save.pushes ? { pushes: action.save.pushes } : {}),
          ...(action.save.stays ? { stays: true } : {}),
          ...(action.save.sweeps ? { sweeps: action.save.sweeps } : {}),
          ...(action.save.always?.length ? { always: action.save.always } : {}),
          ...(cost ? { cost } : {}),
        }
      : null;
  // Legendary actions' own saving throw effects are only usable as legendary actions.
  // A reaction's save is made when its trigger comes (P31): it isn't an action.
  const saveActions = [
    ...monster.actions.flatMap((action) => saveLine(action, "action") ?? []),
    ...monster.bonus_actions.flatMap((action) => saveLine(action, "bonus_action") ?? []),
    ...monster.reactions.flatMap((action) =>
      action.reacts ? [] : (saveLine(action, "reaction") ?? []),
    ),
  ];
  const legendaryActions: LegendaryActionLine[] = monster.legendary_actions.map((action) => ({
    name: action.name,
    once_per_round: action.once_per_round,
    attacks: action.attacks,
    uses: action.uses,
    save: saveLine(action),
    text: action.text,
  }));
  const resistance = monster.legendary_resistance;
  const resistanceUses = resistance
    ? state.in_lair && resistance.in_lair !== null
      ? resistance.in_lair
      : resistance.uses
    : 0;
  const resistanceLeft =
    state.auto_legendary_resistance === false
      ? 0
      : Math.max(0, resistanceUses - (state.legendary_resistance_used ?? 0));
  const max = Math.max(0, (state.max_hp ?? monster.hit_points) - (state.max_hp_lost ?? 0));
  const hp = Math.min(state.hp ?? max, max);
  // It doesn't spend its last Hit Points on it (Dying Elder Dragon; P38).
  const affordable = !resistance?.hp || hp > resistance.hp ? resistanceLeft : 0;
  const petrified = !!state.conditions?.includes("petrified");
  return {
    name: monster.name,
    // Cantrip Upgrade doesn't apply to monsters (their spells are text).
    level: 1,
    armor_class: monster.armor_class,
    hp,
    temp_hp: state.temp_hp ?? 0,
    max_hp: max,
    bloodied: isBloodied(hp, max),
    proficiency_bonus: monster.proficiency_bonus,
    modifiers,
    saving_throws: monster.saving_throws,
    ability_checks: modifiers,
    skills: monster.skills,
    defenses: {
      // Petrified: "You have Resistance to all damage."
      resistances: petrified ? [...monster.resistances, "all"] : monster.resistances,
      vulnerabilities: monster.vulnerabilities,
      immunities: monster.immunities,
    },
    conditions: table ? expandConditions(state.conditions ?? [], table) : (state.conditions ?? []),
    attacks,
    critical_hit_on: 20,
    // Multiattack: that many attacks for one action.
    attacks_per_action: monster.multiattack ?? 1,
    spellcasting: monsterSpellcasting(monster, modifiers),
    // Bloodied Frenzy: "While Bloodied, the berserker has Advantage on … saving throws."
    advantages:
      isBloodied(hp, max) && monster.traits.some((t) => t.save_advantage === "bloodied")
        ? ABILITIES.map((a) => `save.${a}` as const)
        : [],
    no_spells: false,
    condition_immunities: petrified
      ? [...monster.condition_immunities, "poisoned"]
      : monster.condition_immunities,
    magic_resistance: monster.traits.some((t) => t.save_advantage === "magic"),
    save_actions: saveActions,
    condition_rolls: table ? conditionRolls(state.conditions ?? [], table) : NO_CONDITION_ROLLS,
    legendary_actions: legendaryActions,
    legendary_resistance: affordable,
    size: monster.size.split(" ")[0]?.toLowerCase() || null,
    space: spaceForSize(monster.size.split(" ")[0]),
    // The Assassin's Evasion trait works like the Rogue's feature.
    rules: [
      ...(monster.traits.some((t) => t.name === "Evasion") ? (["evasion"] as const) : []),
      ...(monster.traits.some((t) => t.sleepless) ? (["sleepless"] as const) : []),
    ],
    proficient_skills: Object.keys(monster.skills),
    spell_damage: [],
    inspiration_die: null,
  };
}

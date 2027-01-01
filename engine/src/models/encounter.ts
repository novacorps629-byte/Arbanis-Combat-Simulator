/**
 * An encounter: combatants in initiative order, the round and whose turn it is, and what each has
 * spent this turn. A saved document of its own, like `CharacterState`.
 *
 * Characters are referenced by a key into the caller's characters (build + state): their HP and
 * conditions stay in their `CharacterState`. Monsters live here, with their current HP and
 * conditions (the stat block in the catalog holds the rest).
 */

import { z } from "zod";
import {
  ABILITIES,
  DAMAGE_TYPES,
  ModifierSchema,
  MonsterEffectSchema,
  SKILLS,
  SpellAreaSchema,
  UNIQUE_SPELLS,
} from "./content";
import { MessageSchema } from "./messages";
import { ItemInstanceSchema, PlayActionSchema, SPELL_SHAPES } from "./state";
import { DocumentVersionSchema } from "./version";

const id = z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "ids are lowercase slugs");

/** The space a creature was in when it was hit, for one that disappears when it drops (our addition). */
const StruckAtSchema = z.object({
  position: z.object({ x: z.int(), y: z.int() }),
  size: z.int(),
  altitude: z.int().optional(),
});

const SummonedSchema = z.object({
  by: z.string(),
  /** The spell's id, or the feature's key, that brought it. */
  source: z.string(),
  label: z.string(),
  form: z.string(),
  /** A `summons` template; `null`: the `monster`'s stat block as it is. */
  template: z.string().nullable().default(null),
  /** The values its stat block was made with (`spell_level`, `spell_attack`…) and the choices. */
  vars: z.record(z.string(), z.union([z.number(), z.string()])).default({}),
  choices: z.record(z.string(), z.string()).default({}),
  /** Its creature type instead of the stat block's (a familiar: Celestial, Fey or Fiend). */
  creature_type: z.string().nullable().default(null),
  turn: z.enum(["after_caster", "own"]).default("after_caster"),
  /** It takes its turns right after this creature's, whoever brought it (Split Cocoon; P38). */
  after: z.string().optional(),
  ends: z.array(z.enum(["zero_hp", "spell", "caster_dies", "damaged"])).default([]),
  /** Turns of its caster it has left, without Concentration (P24). */
  rounds_left: z.int().optional(),
  /** Its walking Speed instead of the stat block's (Phantom Steed; P24). */
  speed: z.int().optional(),
  /** Concentration: it ends with the caster's Concentration on `label`. */
  concentration: z.boolean().default(false),
  cannot_attack: z.boolean().default(false),
  /** What is different from its stat block, and how far from its caster it lasts (Animate Trees; P32). */
  lacks: z.string().optional(),
  abilities: z.partialRecord(z.enum(ABILITIES), z.int().min(1)).optional(),
  leash: z.int().optional(),
  /** Investment of the Chain Master (SRD p. 73; P26): 40 ft Fly or Swim Speed, owner's save DC, Necrotic/Radiant, Reaction Resistance. */
  chain_master: z.object({ speed: z.enum(["fly", "swim"]) }).optional(),
});

/** A spell planted in a line of verse (College of the Cant; our addition). */
const VerseSchema = z.object({
  /** The bard. */
  by: z.string(),
  spell: z.string(),
  level: z.int().min(1).max(3),
  ability: z.enum(ABILITIES),
  save_dc: z.int(),
  attack_bonus: z.int(),
  modifier: z.int(),
  earworm: z.boolean().optional(),
});

export const EncounterCombatantSchema = z.object({
  id,
  name: z.string(),
  /** Who's on whose side (`party`, `enemies`…): informational. */
  side: z.string().default(""),
  /** A monster's catalog id… */
  monster: z.string().nullable().default(null),
  /** …or the key of a character in the caller's `characters`. */
  character: z.string().nullable().default(null),
  /** The Initiative count; `null` until rolled. */
  initiative: z.int().nullable().default(null),
  /** Monsters only: current HP, Temporary HP and conditions. */
  hp: z.int().min(0).nullable().default(null),
  temp_hp: z.int().min(0).default(0),
  conditions: z.array(z.string()).default([]),
  /** A monster at 0 Hit Points (SRD "Monster Death"): skipped in the turn order. */
  defeated: z.boolean().default(false),
  /** It is `defeated`, but it lives: Unconscious and Stable (Nonlethal Spellcasting; our addition). */
  captured: z.boolean().optional(),
  /** Regeneration doesn't work at the start of its next turn (it took Acid or Fire damage). */
  regeneration_blocked: z.boolean().default(false),
  /** Spent this turn (the reaction until the start of its next turn). */
  used: z
    .object({
      action: z.boolean().default(false),
      bonus_action: z.boolean().default(false),
      reaction: z.boolean().default(false),
    })
    .prefault({}),
  /** Feet moved this turn, and extra movement from Dash. */
  moved: z.int().min(0).default(0),
  extra_movement: z.int().min(0).default(0),
  /** What a Dash with a special speed added for that speed alone (the setting `dash`). */
  extra_special: z
    .object({ climb: z.int(), fly: z.int(), swim: z.int(), burrow: z.int() })
    .partial()
    .optional(),
  /**
   * Its jump (our addition). `run`: feet it has just moved, for a Long Jump, and `on_foot`
   * those that count for a High Jump, so without climbing or swimming. While it's in a leap, `from` is
   * where that started, `feet` how far it has come, and `up` that it's a High Jump, which lasts
   * until it does something else.
   */
  leap: z
    .object({
      run: z.int().min(0),
      on_foot: z.int().min(0).default(0),
      feet: z.int().min(0),
      from: z.object({ x: z.int(), y: z.int() }).nullable(),
      up: z.boolean(),
      /** The Jump spell's leap, whose length doesn't cost movement. */
      bound: z.boolean().optional(),
    })
    .optional(),
  // Our additions, for an action that a spell adds (Haste). `extra_used`: it has taken it this
  // turn. `first_action`: what it did with its own action, when the added one allows that too.
  extra_used: z.boolean().optional(),
  /** It has made the Jump spell's leap this turn. */
  bounded: z.boolean().optional(),
  /** It has used a Metamagic option for nothing this turn (Arcane Apotheosis; ours for P24). */
  free_metamagic: z.boolean().optional(),
  /** How many categories larger or smaller a spell has made it (Enlarge/Reduce; our addition). */
  resized: z.int().min(-1).max(1).optional(),
  first_action: z.string().optional(),
  /** The round it died in, for Revivify (our addition). */
  died: z.int().optional(),
  /** The side it is really on, while someone else commands it (Dominate Person; P24). */
  dominated: z.object({ by: z.string(), label: z.string(), side: z.string() }).optional(),
  // P22. `away`: it is gone from the map for a while, and this is where it was (Banishment).
  // `rides`: the steed under it, which goes where it goes (Find Steed).
  away: z
    .object({
      x: z.int(),
      y: z.int(),
      altitude: z.int(),
      spell: z.string(),
      by: z.string(),
      /** It comes back within so many feet of `by`, who chooses where (Banish; P33). */
      within: z.int().optional(),
    })
    .optional(),
  rides: z.string().optional(),

  /** Attacks left in this turn's Attack action (Extra Attack). */
  attacks_left: z.int().min(0).default(0),
  /** Once-per-turn riders already used this turn (Sneak Attack), reset at every turn's start. */
  riders_used: z.array(z.string()).default([]),
  /**
   * Spells it cast on the current turn (anyone's), reset at every turn's start: with a spell slot
   * ("On a turn, you can expend only one spell slot to cast a spell"), of level 1+, Quickened.
   */
  /** The turn it last used one of its foretelling rolls on, as "round:turn" (P37). */
  foretold_on: z.string().optional(),
  /** A monster's own foretelling rolls that are left (Prescience; P38). */
  foretold: z.array(z.int().min(1).max(20)).optional(),
  /** Whom it has told to act with this ability this turn ("Earn Your Keep"; P38). */
  orders: z.object({ ability: z.string(), told: z.array(z.string()) }).optional(),
  /** Take the Wound left it at 1 Hit Point: not again until a Long Rest (P38). */
  worn_out: z.boolean().optional(),
  /** How many Reactions more it has taken this round (P38). */
  more_reactions: z.int().optional(),
  /** The turn Witch's Brand last hurt it, as "round:turn", and Death Knock's last round (P35). */
  branded_on: z.string().optional(),
  knocked: z.int().optional(),
  cast_this_turn: z
    .object({
      slot: z.boolean().default(false),
      leveled: z.boolean().default(false),
      quickened: z.boolean().default(false),
    })
    .prefault({}),
  /** The spell cast with Extended Spell that it concentrates on: Advantage on its saves. */
  extended_spell: z.string().nullable().default(null),
  /** Abilities with a Recharge that were used and haven't recharged (`Fire Breath`). */
  expended: z.array(z.string()).default([]),
  /**
   * Monsters only: daily uses spent, by action name ("Divine Aid (2/Day)") and by
   * `<action>#<spell>` for a spell's own uses ("Spellcasting#fireball"). Not reset in the
   * encounter (no rests).
   */
  daily_used: z.record(z.string(), z.int().min(0)).default({}),
  /** Monsters only: magic items it carries, and their toggles that are on (our addition). */
  items: z.array(ItemInstanceSchema).optional(),
  active: z.array(z.string()).optional(),
  // P27. `time_stop`: the turns it still has while time stands still; `dusted`: nothing is left of
  // its body to bring back; `departed`: it isn't here any more, and it isn't dead (Teleport);
  // `suppressed`: what lasts on it, put aside while it is in an Antimagic Field.
  time_stop: z.object({ left: z.int().min(0) }).optional(),
  dusted: z.boolean().optional(),
  departed: z.boolean().optional(),
  /** It is a copy of `of`, made of ice or snow by `by` (Simulacrum): a Construct. */
  simulacrum: z.object({ of: z.string(), by: z.string() }).optional(),
  suppressed: z
    .object({
      effects: z.array(z.lazy(() => EncounterEffectSchema)),
      marks: z.array(z.lazy(() => SpellMarkSchema)),
      /** The form a spell gave it, with the Temporary Hit Points it had. */
      shape: z
        .object({ form: z.string(), source: SPELL_SHAPES, temp_hp: z.int().min(0) })
        .optional(),
      /** What lasts for hours on a character (Mage Armor). */
      lasting: z
        .array(
          z.object({
            spell: z.string(),
            slot_level: z.int().min(1).max(9),
            rolled: z.int().min(1).optional(),
          }),
        )
        .optional(),
    })
    .optional(),
  /** Its Cloak of Displacement does nothing until the start of its next turn (our addition). */
  seen_through: z.boolean().optional(),
  /** Monsters only: the Beast whose form Polymorph gives it, by id (our addition). */
  shape: z.string().optional(),
  /** Monsters only: which spell gave it that form, when it isn't Polymorph. */
  shape_source: SPELL_SHAPES.optional(),
  /** Monsters only: what it's concentrating on. */
  concentration: z.string().nullable().default(null),
  /** Toggles (Rage) switched on this turn, and whether one was extended this turn. */
  toggled_on: z.array(z.string()).default([]),
  /** Rounds left of toggles with a duration (Rage: 100), counted at the start of its turns. */
  toggle_rounds: z.record(z.string(), z.int().min(0)).default({}),
  extended: z.boolean().default(false),
  /** Monsters only: in its lair (more legendary uses, when the stat block says so). */
  in_lair: z.boolean().default(false),
  /** Legendary action uses spent since the start of its last turn, and once-per-round ones taken. */
  legendary_used: z.int().min(0).default(0),
  legendary_taken: z.array(z.string()).default([]),
  /**
   * A legendary action it has begun (`begins`), the parts it has done of it, and the space it left
   * with it. Until the next turn starts (P33, our addition).
   */
  legendary_owed: z
    .object({
      action: z.string(),
      done: z.array(z.string()),
      left: z.object({ x: z.int(), y: z.int(), altitude: z.int() }).optional(),
    })
    .optional(),
  /** Legendary Resistance uses spent, and whether it spends them automatically on a failed save. */
  legendary_resistance_used: z.int().min(0).default(0),
  auto_legendary_resistance: z.boolean().default(true),
  /** Took the Dodge action: its benefits last until the start of its next turn. */
  dodging: z.boolean().default(false),
  /** Took the Disengage action: its movement doesn't provoke Opportunity Attacks this turn. */
  disengaged: z.boolean().default(false),
  /** Light weapons it attacked with in this turn's Attack action (the Light property's extra attack). */
  light_attacks: z.array(z.string()).default([]),
  /** Made the Light property's extra attack as part of the Attack action this turn (Nick). */
  nick_used: z.boolean().default(false),
  /** Made the Light property's extra attack this turn, with Nick or as a Bonus Action. */
  light_extra_used: z.boolean().default(false),
  /** A hit this turn that allows a Cleave attack (the weapon and the creature hit), until used. */
  cleave: z
    .object({ attack: z.string(), target: z.string(), at: StruckAtSchema.optional() })
    .nullable()
    .default(null),
  /** Made its Cleave attack this turn. */
  cleave_used: z.boolean().default(false),
  /** Took Action Surge this turn: its additional action can't be the Magic action. */
  surged: z.boolean().default(false),
  /** Attacks a feature granted this turn (Flurry of Blows), used with `attack` `granted: true`. */
  granted_attacks: z
    .object({
      attack: z.string(),
      count: z.int().min(0),
      /** The feature that granted them (Open Hand Technique needs Flurry of Blows). */
      feature: z.string().optional(),
      /** Only against a creature that it has moved so many feet straight toward (Stoop; P38). */
      run: z.int().optional(),
    })
    .nullable()
    .default(null),
  /**
   * Its reaction just took an attack's damage to 0 (Deflect Attacks): the attack's damage type and
   * whether it was a melee attack, until the next action (the redirect).
   */
  deflected: z
    .object({ type: z.string().nullable(), melee: z.boolean(), attacker: z.string() })
    .nullable()
    .default(null),
  /** Creatures it hit this turn (Stunning Strike needs a hit). */
  hits: z.array(z.string()).default([]),
  /** It has made an attack roll on this turn of its own (Evil Eye; our addition). */
  attacked: z.boolean().optional(),
  // Our additions, for the monsters' special abilities (P31).
  /** A monster's own Hit Point maximum (half a pudding), size, and what is drained of the maximum. */
  max_hp: z.int().min(1).optional(),
  size: z.string().optional(),
  max_hp_lost: z.int().min(0).optional(),
  /** A monster's ability scores that went down. */
  ability_lost: z.partialRecord(z.enum(ABILITIES), z.int().min(0)).optional(),
  /** Living heads, those that died since its last turn, and whether they can't grow back now. */
  heads: z.object({ alive: z.int(), died: z.int(), stopped: z.boolean() }).optional(),
  /** Reactions it took for Opportunity Attacks with its other heads since its last turn. */
  head_reactions: z.int().min(0).optional(),
  limbs_lost: z.int().min(0).optional(),
  /** Exhaustion levels from suffocating, which go as soon as it can breathe. */
  suffocated: z.int().min(1).optional(),
  /** Damage it took this turn: all of it, by type, and by who dealt it. */
  taken: z
    .object({
      total: z.int(),
      types: z.record(z.string(), z.int()),
      by: z.record(z.string(), z.int()),
    })
    .optional(),
  // P38.
  /** Who has damaged its side since the start of its turn, and in the round before that. */
  /** Where it began the fight, for one that guards that place (P38). */
  post: z.strictObject({ x: z.int(), y: z.int() }).optional(),
  /** It has broken its word to a creature that let it go (At Their Word; P38). */
  forsworn: z.boolean().optional(),
  /** The round of its last use of an ability that it can't use two turns in a row (P38). */
  rested: z.record(z.string(), z.int()).optional(),
  /** Whom others of its band have hit since the end of its last turn (Fight as One; P38). */
  banded: z.array(z.string()).optional(),
  wronged: z.object({ now: z.array(z.string()), before: z.array(z.string()) }).optional(),
  /**
   * Stoop (Blood Hawk): the squares it has moved over this turn, whom it has come straight at from 20
   * feet, and whom of them it can strike right now.
   */
  stoop: z
    .object({
      run: z.array(z.object({ x: z.int(), y: z.int() })),
      did: z.array(z.string()),
      now: z.array(z.string()),
    })
    .optional(),
  /**
   * Master of the Nest (Blood Hawk): the extra Reaction is spent; the usual one is only held back
   * until this turn is over; and the usual one was used on an earlier turn.
   */
  nest_spent: z.boolean().optional(),
  nest_holds: z.boolean().optional(),
  reacted_before: z.boolean().optional(),
  /** Never Relieved (Fallen Spire): its additional Reaction is spent. */
  guard_spent: z.boolean().optional(),
  /** Moving the Line (Fallen Spire): it has moved its Threshold this turn. */
  line_moved: z.boolean().optional(),
  /**
   * The Ledger-Keeper Patron: the turn of its last loan, whether the Keeper has tried to collect in
   * this fight, and its open account, with the turns that has left.
   */
  ledger: z
    .object({
      borrowed: z.string().optional(),
      collected: z.boolean().optional(),
      account: z.object({ total: z.int().min(0), left: z.int().min(0) }).optional(),
    })
    .optional(),
  /**
   * A Mirage Walker (our addition): which enemies have seen its trick, and which effects that stay
   * have reached it already.
   */
  mirage: z.object({ seen: z.array(z.string()), reached: z.array(z.string()) }).optional(),
  /** It is under the snow, as long as there is any where it is. */
  snowed: z.boolean().optional(),
  /** The spells that it has been a target of, for whoever is wary of them. */
  met_spells: z.array(z.string()).optional(),
  /** The number of the first effect that could begin on its turn, to tell what it held before. */
  turn_from: z.int().optional(),
  /** What could shatter of its body has. */
  shattered: z.boolean().optional(),
  /** Its nerve has broken: it flees for the rest of the fight. */
  routed: z.boolean().optional(),
  /** Attacks more with its Multiattack this turn (Hasten: a third Slam). */
  hastened: z.int().optional(),
  /** Feet it can leap once this turn for 10 feet of movement (Leap). */
  leaps: z.int().optional(),
  /** The squares it moved over since it last did something else (a charge). */
  run: z.array(z.object({ x: z.int(), y: z.int() })).optional(),
  /** It just damaged a creature that was Bloodied already (Rampage). */
  bloodlust: z.boolean().optional(),
  /** Its body is someone else's now: out of the fight, though not dead. */
  turned: z.boolean().optional(),
  /** On the Ethereal Plane: out of everyone's reach there, and they out of its. */
  ethereal: z.boolean().optional(),
  // P32.
  /** The form its Shape-Shift gave it (`is` in the stat block); left out, the one it starts in. */
  form: z.string().optional(),
  /** Dead: its spirit has risen as something else since (Create Specter). */
  risen: z.boolean().optional(),
  /** The Moonbeam that has given it its true form back, and keeps it so. */
  beamed: z.string().optional(),
  /** The second spell of an action that casts two: through what, and which one, when only one can. */
  casts_on: z.object({ via: z.string(), spell: z.string().nullable() }).optional(),
  /** The spell somebody stored in it (Spell Storing), with that caster's numbers. */
  stored: z
    .object({
      spell: z.string(),
      level: z.int().min(0).max(9),
      ability: z.enum(ABILITIES),
      save_dc: z.int(),
      attack_bonus: z.int(),
      modifier: z.int(),
    })
    .optional(),
  /**
   * A verse that a Bard of the College of the Cant planted with it, with that bard's numbers. An
   * `earworm` was planted without its knowing, and somebody else's words release it.
   */
  verse: VerseSchema.optional(),
  /** The verse it released last, while that spell lasts. */
  released: VerseSchema.optional(),
  /** The spells that it has learnt from others (Lifted Lines; College of the Cant). */
  lifted: z.array(z.string()).optional(),
  /** What its reaction still has to do: move somewhere (Whirlwind of Sand), by the ability's name. */
  owed: z.string().optional(),
  // Our additions, for the martial classes (P21).
  /** Creatures it hit this turn with an Unarmed Strike or a Monk weapon (Stunning Strike). */
  monk_hits: z.array(z.object({ on: z.string(), unarmed: z.boolean() })).optional(),
  /** Creatures it hit this turn with its Pact weapon (Eldritch Smite, Lifedrinker; SRD pp. 72-73; P26). */
  pact_hits: z.array(z.object({ on: z.string(), critical: z.boolean() })).optional(),
  /** How many of `attacks_left` are for its Pact weapon only (Thirsting Blade, SRD p. 74; P26). */
  pact_extra: z.int().min(1).optional(),
  /** Steady Aim this turn: Advantage on its next attack roll until used, and a Speed of 0. */
  steady: z.object({ advantage: z.boolean() }).optional(),
  /** Its jumps are twice as far until its turn ends (Step of the Wind). */
  long_jumps: z.boolean().optional(),
  /** A willing creature that moves with it until its turn ends (Heightened Focus). */
  carries: z.string().optional(),
  /** It just took a Bonus Action, so Step of the Wind can follow (Fleet Step). */
  fleet: z.boolean().optional(),
  /** Peerless Aim is used up until the start of its next turn. */
  aimed: z.boolean().optional(),
  /** It just took the Attack or Magic action, so it can teleport (Blink Steps). */
  blinks: z.boolean().optional(),
  /** Hidden, it attacked with Supreme Sneak: it stays hidden if its turn ends behind enough cover. */
  sneaking: z.boolean().optional(),
  /**
   * The hit it has just made, until it does something else: a melee attack, a Critical Hit (Divine
   * Smite rides it), and whether it was with a weapon (Ensnaring Strike needs that; our addition).
   */
  last_hit: z
    .object({
      target: z.string(),
      melee: z.boolean(),
      critical: z.boolean(),
      weapon: z.boolean().optional(),
      pact: z.boolean().optional(),
    })
    .nullable()
    .default(null),
  /** Once-per-turn features used this turn. */
  features_used: z.array(z.string()).default([]),
  /** It has given a knot to the Warden's Knotted Spear, and gives no other (our addition). */
  knotted: z.boolean().optional(),
  // Our additions, for P50 to P53: a failed save was rerolled in this Rage (Fanatical Focus); a
  // move it may make at once, up to half its Speed, without Opportunity Attacks (until the next
  // action).
  refocused: z.boolean().optional(),
  free_move: z.string().optional(),
  // Our additions, for the Hunter (P25). Attacks with a weapon this turn, for Horde Breaker, and
  // everyone it attacked; whom it has just hurt with Hunter's Mark (Superior Hunter's Prey, until
  // the next action); who has hit it this turn (Multiattack Defense); what it resists until the
  // turn ends (Superior Hunter's Defense).
  horde: z
    .array(
      z.object({
        attack: z.string(),
        thrown: z.boolean(),
        target: z.string(),
        at: StruckAtSchema.optional(),
      }),
    )
    .optional(),
  attacked_ids: z.array(z.string()).optional(),
  prey: z.string().optional(),
  hit_by: z.array(z.string()).optional(),
  braced: z.array(z.string()).optional(),
  /**
   * Its square on a 5-foot grid (the top-left one, for a creature larger than Medium), or `null`
   * when positions aren't used: then the caller says what's within 5 feet or in range.
   */
  position: z.object({ x: z.int(), y: z.int() }).nullable().default(null),
  /**
   * Feet it is above the ground under it, when it is flying or clings to a wall. Below 0 it has
   * burrowed: it's as deep as it is tall, so that all of it is under the ground (our addition).
   */
  altitude: z.int().default(0),
  // Our additions, for monsters' traits (P30).
  /** Exhaustion levels of a monster (a character's are in its state). */
  exhaustion: z.int().min(0).max(6).optional(),
  /** What acid has done to its gear: the penalty to AC, and to attack rolls by attack name. */
  corroded: z
    .object({
      armor: z.int().min(0).default(0),
      weapons: z.record(z.string(), z.int().min(0)).default({}),
    })
    .optional(),
  /** It has gone Berserk, until it's no longer Bloodied. */
  berserk: z.boolean().optional(),
  /** Whose spaces it has entered this turn (Fire Form). */
  entered: z.array(z.string()).optional(),
  /** Vulnerable to these types against the attack that is hitting it now. */
  exposed: z.array(z.string()).optional(),
  /**
   * Hidden (the Hide action): its Stealth check's total, the DC to find it with Perception; it has
   * the Invisible condition while hidden. `null`: not hidden.
   */
  hidden: z.int().nullable().default(null),
  /**
   * The Ready action: what triggers its reaction (the caller's to watch) and the action it takes
   * then (`release`), until the start of its next turn. `held`: a readied spell, cast already
   * (slot spent) and held with Concentration.
   */
  readied: z
    .object({
      trigger: z.string(),
      action: z.lazy(() => ReadiedActionSchema),
      held: z.boolean().default(false),
      /** Attacks of a readied Multiattack made so far, while more can follow (our addition). */
      made: z.int().optional(),
    })
    .nullable()
    .default(null),
  /** A Bardic Inspiration die it holds, and who gave it; used on its next failed D20 Test. */
  inspiration: z
    .object({ die: z.int().min(2), by: z.string() })
    .nullable()
    .default(null),
  /**
   * A creature a spell brought (`mechanics.summon`): who cast it, the spell (and its name, for
   * Concentration), its form, its stat block's template and the values it was made with, where its
   * turn goes and what ends it. Its stat block is `monster` (a catalog monster) or `template`.
   */
  summon: SummonedSchema.nullable().default(null),
});
export type EncounterCombatant = z.infer<typeof EncounterCombatantSchema>;

/**
 * When a timed effect ends: at the start or end of the `count`-th turn of combatant `of` (from
 * now). "Until the end of its next turn" is `{ at: end, of: it, count: 1 }`; "1 minute" is
 * `{ at: start, of: the source, count: 10 }`.
 */
export const EffectEndSchema = z.object({
  at: z.enum(["start", "end"]),
  of: z.string(),
  count: z.int().min(1),
  /** Created during `of`'s own turn: that turn's end doesn't count. */
  skip_current: z.boolean().default(false),
});
export type EffectEnd = z.infer<typeof EffectEndSchema>;

/** A condition with a duration or tied to someone's Concentration (Hold Person). */
export const EncounterEffectSchema = z.object({
  id: z.string(),
  target: z.string(),
  condition: z.string(),
  /** What caused it: `Hold Person`. With `concentration`, the source's Concentration on it. */
  label: z.string(),
  source: z.string().nullable().default(null),
  concentration: z.boolean().default(false),
  ends: EffectEndSchema.nullable().default(null),
  /** A grapple: the DC of the `escape` check (Athletics or Acrobatics) that ends it. */
  escape_dc: z.int().nullable().default(null),
  /** The only skill the `escape` check can use (Black Tentacles: Athletics); `null`: either. */
  escape_skill: z.enum(["athletics", "acrobatics"]).nullable().default(null),
  /** It also ends when the target takes damage, or when its source is Incapacitated. */
  ends_on: z
    .array(
      z.enum([
        ...(["damage", "source_damage", "source_incapacitated", "acting", "spell"] as const),
        // Our additions (P31): Hit Points restored by magic, its source down, and at the end of a
        // turn without a line to its source.
        ...(["healing", "source_down", "target_down", "out_of_sight"] as const),
      ]),
    )
    .default([]),
  /** The target repeats this save at the end of each of its turns, ending it on a success. */
  repeat_save: z
    .object({
      ability: z.enum(ABILITIES),
      /** Or with this one, whichever it would rather make (the wyrmhook; our addition). */
      or: z.enum(ABILITIES).optional(),
      dc: z.int(),
      /** At the start of its turns instead, with this damage on a failure (Conjure Elemental; P24). */
      starts: z.object({ dice: z.string(), type: z.string() }).optional(),
      /** Damage on each failure, whatever its target resists (Envenom Weapons; our addition). */
      hurts: z.object({ dice: z.string(), type: z.string() }).optional(),
      /** The end of this turn comes too soon for the save to end it (a curse; our addition). */
      too_soon: z.boolean().optional(),
      /** Only when it takes damage, not at the end of its turns (our addition). */
      on_damage_only: z.boolean().optional(),
      /** Heightened Spell: Disadvantage on it (P24). */
      heightened: z.boolean().optional(),
    })
    .nullable()
    .default(null),
  // Our additions, from the spell's condition of the same name (`SpellMechanicsSchema`).
  /** How often a Festering Hex has hurt it, which says what die is next (P36). */
  festers: z.int().optional(),
  /** The Concentration it needs, when that isn't on `label`: one covers all of a witch's curses (a test rule). */
  held_by: z.string().optional(),
  worsens_to: z.string().optional(),
  repeat_on_damage: z.boolean().optional(),
  plain_on_damage: z.boolean().optional(),
  held: z.boolean().optional(),
  wakes: z.boolean().optional(),
  escape_by_others: z.boolean().optional(),
  /** Checks to escape it have Disadvantage (Adhesive). */
  escape_hard: z.boolean().optional(),
  turn_damage: z.object({ dice: z.string(), type: z.enum(DAMAGE_TYPES) }).optional(),
  /** Its source stops concentrating on `label` once no creature is held by it. */
  ends_when_free: z.boolean().optional(),
  /** A grapple's range in feet, when it isn't the reach of the grappler's longest melee attack. */
  range: z.int().optional(),
  /** The level of the spell it comes from, while that can be dispelled. */
  level: z.int().optional(),
  /** Weird Words made it, which are ki and not magic, so Dispel Magic can't end it. */
  ki: z.boolean().optional(),
  /** It is held in the air meanwhile (Telekinesis). */
  suspended: z.boolean().optional(),
  // Our additions, for what a monster's ability does (P31, `MonsterEffectSchema`).
  /** It ends together with this effect, which has the rest. */
  tied_to: z.string().optional(),
  /** Those that are tied to it don't depend on its own condition, and stay when only that is cured. */
  apart: z.boolean().optional(),
  /** Hurt, the target repeats the save without Advantage (Dominate Mind). */
  repeat_plain: z.boolean().optional(),
  /** Damage by its source gives no such save (Luring Song). */
  repeat_spares: z.boolean().optional(),
  /** What a second failure gives instead. */
  second: MonsterEffectSchema.shape.second,
  /** Damage at the start or end of `of`'s turns; `loses`: Hit Points are lost instead. */
  harm: z
    .object({
      damage: z.array(z.object({ dice: z.string().nullable(), bonus: z.int(), type: z.string() })),
      at: z.enum(["start", "end"]),
      of: z.string(),
      loses: z.boolean().optional(),
      /** Turns that go by first (the frog's Swallow: the end of its next turn). */
      skip: z.boolean().optional(),
    })
    .optional(),
  undo: MonsterEffectSchema.shape.undo,
  object: MonsterEffectSchema.shape.object,
  place: MonsterEffectSchema.shape.place,
  /** The magic item that its source is in, by its id (Nestle; P38). */
  item: z.string().optional(),
  spits: MonsterEffectSchema.shape.spits,
  shares_damage: z.boolean().optional(),
  /** Its target fights for the source's side meanwhile, as with `dominates` (Dominate Mind). */
  controls: z.boolean().optional(),
  /** At 0 Hit Points the target becomes this monster (a werewolf's curse). */
  becomes: z.string().optional(),
  /** Its hold is let go of after this many times its damage came (the frog lets out its meal). */
  lets_out: z.boolean().optional(),
  suffocates: z.boolean().optional(),
  lures: z.boolean().optional(),
  /** Changed rolls or a mark of the same name go when it ends. */
  with_marks: z.boolean().optional(),
  // P22. `tally`: its repeated saves so far, and the save that anything else needs to end it
  // (Contagion). `dazes`: moving, an action or a Bonus Action on its turns, only one of them
  // (Abjure Foes).
  tally: z
    .object({
      needs: z.int(),
      successes: z.int(),
      failures: z.int(),
      ability: z.enum(ABILITIES),
      dc: z.int(),
    })
    .optional(),
  dazes: z.boolean().optional(),
  // P27: its save is repeated with an action only (Irresistible Dance), and the last failure of its
  // `tally` turns it into this (Flesh to Stone).
  action_save: z.boolean().optional(),
  tally_ends: z.string().optional(),
});
export type EncounterEffect = z.infer<typeof EncounterEffectSchema>;

/**
 * The Help action's benefit, until it's used or the start of the helper's next turn: Advantage on
 * the next attack roll by one of `by`'s allies against `on` (no `skill`), or on `on`'s next check
 * with `skill`.
 */
export const HelpSchema = z.object({
  by: z.string(),
  on: z.string(),
  skill: z.enum(SKILLS).nullable().default(null),
});
export type Help = z.infer<typeof HelpSchema>;

/**
 * A Weapon Mastery's lasting effect, until used or `ends`: Vex (`by`'s next attack roll against
 * `on` has Advantage), Sap (`on`'s next attack roll has Disadvantage), Slow (`on`'s Speed −10 ft).
 */
export const MasteryMarkSchema = z.object({
  /** `studied` (our addition): Studied Attacks, as Vex but after a miss. */
  mastery: z.enum(["vex", "sap", "slow", "studied"]),
  by: z.string(),
  on: z.string(),
  ends: EffectEndSchema,
});
export type MasteryMark = z.infer<typeof MasteryMarkSchema>;

/**
 * Metamagic options used when casting (SRD Sorcerer), with their cost in Sorcery Points; the
 * feature options are `<option>-spell`. Empowered and Seeking Spell come after a roll.
 */
export const METAMAGIC_OPTIONS = [
  "careful",
  "distant",
  "extended",
  "heightened",
  "quickened",
  "subtle",
  "transmuted",
  "twinned",
] as const;
export type MetamagicOption = (typeof METAMAGIC_OPTIONS)[number];
export const METAMAGIC_COST: Readonly<Record<MetamagicOption, number>> = {
  careful: 1,
  distant: 1,
  extended: 1,
  heightened: 2,
  quickened: 2,
  subtle: 1,
  transmuted: 1,
  twinned: 1,
};

/**
 * Cunning Strike effects (SRD Rogue), with Devious Strikes' (`daze`, `knock_out`, `obscure`), and
 * what each costs in Sneak Attack dice.
 */
export const CUNNING_STRIKES = [
  "poison",
  "trip",
  "withdraw",
  "daze",
  "knock_out",
  "obscure",
  // The Thief's Supreme Sneak (our addition).
  "stealth_attack",
  // The Stillhand's Silent Strikes (our addition).
  "point",
  "muffle",
] as const;
export type CunningStrike = (typeof CUNNING_STRIKES)[number];
export const CUNNING_STRIKE_DICE: Readonly<Record<CunningStrike, number>> = {
  poison: 1,
  trip: 1,
  withdraw: 1,
  daze: 2,
  knock_out: 6,
  obscure: 3,
  stealth_attack: 1,
  point: 2,
  muffle: 1,
};

/**
 * A spell's lasting effect on `on`, until used or `ends`: `advantage_against` gives the next
 * attack roll against it Advantage, whoever makes it (Guiding Bolt); `outlined`, every attack
 * roll against it (Faerie Fire); `revealed`: it can't benefit from the Invisible condition
 * (Starry Wisp, Faerie Fire). `dazed` (Devious Strikes' Daze): on its next turn, `on` can only
 * move, or take an action, or take a Bonus Action.
 */
/** An area's point: a corner between squares, or the middle of one (x and y and a half). */
const half = z.number().multipleOf(0.5);

export const SpellMarkSchema = z.object({
  /** Kept going by War God's Blessing, until its caster is Incapacitated or casts it again (P35). */
  blessed: z.boolean().optional(),
  // `quarry`: `by`'s attack hits on `on` deal `damage` more, while `by` concentrates on `label`
  // (Hunter's Mark, Hex).
  /**
   * `speed_halved`: `on`'s Speed is halved (Stunning Strike's successful save); `hamstrung`: −15
   * feet (Hamstring Blow); `staggered`: Disadvantage on its next save, no Opportunity Attacks
   * (Staggering Blow); `sundered`: +5 to the next attack roll against it by someone else than
   * `by` (Sundering Blow).
   */
  kind: z.enum([
    "advantage_against",
    "speed_halved",
    "hamstrung",
    "staggered",
    "sundered",
    "quarry",
    "no_opportunity_attacks",
    "slowed",
    "no_healing",
    "revealed",
    "outlined",
    // Our additions: `by` always knows where `on` is (Mind Spike); a phantasm of `by`'s hurts `on`
    // on each of `by`'s turns (Phantasmal Force); and `on` takes `damage` when this ends (Acid Arrow).
    "tracked",
    // The Stillhand: `by` reads the ground, and has felt `on` walk on it.
    "grounded",
    "felt",
    "phantasm",
    "corroding",
    "dazed",
    // Our addition: `modifier` changes `on`'s rolls, AC or Speed (Bless, Shield of Faith).
    "modifier",
    // Our addition: on its next turn `on` follows `word` (Command); the caller carries it out.
    "commanded",
    // P37: `on` has used its Reaction to run from `by` (Dissonant Whispers); the caller moves it.
    "bolting",
    // P24: what Confusion makes of the turn that `on` is taking, as `word`; the caller carries it out.
    "confused",
    // Our additions, for the witch: `on` resisted the curse `label`, for as long as the encounter
    // lasts (no rest comes in it), and `by`'s Marked Fate is on `on`.
    "curse_resisted",
    "fated",
    // P22: `on` takes `damage` at the start of each of its turns, and then saves to end it.
    "burning",
    // Our addition: the spell `label` gives `on` another form (Polymorph).
    "shaped",
    // Our additions: `by`'s spell `label` can be used again on later turns (Call Lightning, Heat
    // Metal, Tree Stride); its side is hard to notice near it (Pass without Trace).
    "kept",
    "conceals",
    // Our addition: Quivering Palm's vibrations in `on`, until `by` ends them.
    "vibrations",
    // Our addition: `on` is immune to `by`'s ability `label` for 24 hours (P31).
    "immune",
    // Our addition: one of `by`'s tentacles is gone until its next turn (P31).
    "severed",
    // P27: a spell that comes into effect by itself, `word` (Contingency); a corpse that rises as
    // `by`'s Zombie (Finger of Death); and `on` saves when this ends, or is gone (Prismatic Spray).
    "contingent",
    "rising",
    "violet",
    // P50 to P53: `on` is under `by`'s Vow of Enmity; `by` has feinted at `on`; `on` is lunging; and
    // `by` knows what `on` resists (Know Your Enemy).
    "vowed",
    "feinted",
    "lunging",
    "known",
    // P53: `on` has Temporary Hit Points, `word` of them, that go with `by`'s Rage; and `on` has just
    // taken a Shadow Step.
    "tree_life",
    "stepped",
    // P53: `on` saves badly against `by`'s next spell (Eldritch Strike); `by`'s Mage Hand hovers
    // beside `on`; and `by` has stolen the spell `word` from `on` (Spell Thief).
    "opened",
    "handed",
    "stolen",
    "omen",
    // P53: `on` is within `by`'s Bastion of Law, which has `word` dice left.
    "bastion",
    // P53: what `word` says of a Wild Magic Surge is still going on for `on`.
    "surge",
    // P53: `by` sees through `on` (Clairvoyant Combatant).
    "linked",
    // P53: `on` has the Blessing of the Trickster; and `by` has an illusion of itself, whose zone is
    // `word` (Invoke Duplicity).
    "sly",
    "doubled",
    // P53: `by` has told its companion `on` what to do on its turn: `any` action, or only a `strike`.
    "heeding",
    // The Spellwise: `by` has studied `on`; and `by` has +2 AC against the attacks of `on` (Anticipate).
    "studied",
    "anticipated",
    // The Inquisitor: Unstable Casting and Weakened Casting, on `on`.
    "unstable",
    "weakened",
    // The Inquisitor: `by` has used Arcane Restraint on `on` for its latest casting of each of `spells`.
    "bound_once",
    // The Blood Hawk: `by` has taken a hit of `on`'s, and has Advantage against them (Answer in Kind).
    "answers",
    // The Inked Debt: the next hit of `on` deals half damage (Iron).
    "ironed",
    // The Wild Night Domain (ours): snow falls around `by`; an attack has backfired for `by`.
    "snowing",
    "backfired",
    // The College of the Cant: `by` hears what its carrier `on` hears (An Ear in Every Room).
    "listens",
    // The Wyrmguard: `by` has read `on`, in the form `word`; and `by` has found the gap in `on`, for
    // `word` more damage.
    "read",
    "gap",
    // Allen's own spells: `on` owes `by` the next payment (Compound Interest); it heals on each of its
    // turns (Witch's Vigil); and it hums (Catchy Tune), or with a `word` the last notes linger.
    "debt",
    "vigil",
    "tune",
  ]),
  /** How far a spell has come on `on`: payments made, turns healed (Compound Interest, Witch's Vigil). */
  stage: z.int().optional(),
  /** The spells that `on` has cast since it is `weakened`, by name; or those of a `bound_once`. */
  spells: z.array(z.string()).optional(),
  /** What a `kept` spell needs to do the same again. */
  kept: z
    .object({
      slot_level: z.int(),
      round: z.int(),
      point: z.object({ x: half, y: half }).optional(),
      target: z.string().optional(),
      metal: z.enum(["armor", "weapon"]).optional(),
      /** Who has saved against this casting (Eyebite), and whose body its caster has (Magic Jar). */
      saved: z.array(z.string()).optional(),
      host: z.string().optional(),
    })
    .optional(),
  word: z.string().optional(),
  /** `no_healing` only while `on` is out of the water (Mucus Cloud; P31). */
  dries: z.boolean().optional(),
  /** Whom a confused creature attacks (P24), or whom a `heeding` one has to (Witch 2.0). */
  target: z.string().optional(),
  /** `advantage_against` for anyone but `by` (Distracting Strike; our addition). */
  others: z.boolean().optional(),
  /** And only for allies of `by` (Expose; our addition). */
  allies: z.boolean().optional(),
  /** Who has made use of a `gap` already (Everyone Kills It Together; our addition). */
  shared: z.array(z.string()).optional(),
  /** The spell's name: `Guiding Bolt`. */
  label: z.string(),
  by: z.string(),
  on: z.string(),
  /** `null` for a mark that lasts while `by` concentrates on `label`. */
  ends: EffectEndSchema.nullable(),
  damage: z.object({ dice: z.string(), type: z.string() }).nullable().default(null),
  modifier: ModifierSchema.optional(),
  /** It ends with `by`'s Concentration on `label`, even if `ends` would come later. */
  concentration: z.boolean().optional(),
  // Our additions: the level of its spell, while that can be dispelled, and the save `on` repeats
  // at the end of each of its turns to end it (Slow).
  level: z.int().optional(),
  /** Weird Words made it, which are ki and not magic, so Dispel Magic can't end it. */
  ki: z.boolean().optional(),
  repeat_save: z
    .object({ ability: z.enum(ABILITIES), dc: z.int(), heightened: z.boolean().optional() })
    .optional(),
  // P22. `aura`: it is there because `on` stands in an area or an Aura of Protection, and is worked
  // out again whenever someone moves. `spent`: used this turn (Resistance). `tied`: it ends with
  // the condition from the same source.
  aura: z.boolean().optional(),
  spent: z.boolean().optional(),
  tied: z.boolean().optional(),
  /** Only for attacks with this weapon it carries (Oathbow). */
  item: z.string().optional(),
  /** The check that sees through it (Phantasmal Force). */
  dc: z.int().optional(),
});
export type SpellMark = z.infer<typeof SpellMarkSchema>;

/**
 * A spell's area that lasts (Moonbeam, Spirit Guardians): creatures in it save again when they
 * enter it (or it moves onto them), or start or end their turn there (`triggers`). Its square
 * comes from `point`, or from its caster's space for an Emanation (`point: null`); without
 * positions, `zone_save` makes the creatures the caller names save.
 */
/** The verses of the First Song (our addition). */
export const VERSES = ["roots", "bough", "wild", "thicket"] as const;
export type SongVerse = (typeof VERSES)[number];
/** A verse as it was sung: at whom, where to, and whether the land repeated it. */
const SungSchema = z.object({
  verse: z.enum(VERSES),
  on: z.string().nullable(),
  repeat: z.boolean(),
});
export type SungVerse = z.infer<typeof SungSchema>;

export const ZoneSchema = z.object({
  /** As for a mark (War God's Blessing; P35). */
  blessed: z.boolean().optional(),
  id: z.string(),
  /** The spell's id and name. */
  spell: z.string(),
  label: z.string(),
  by: z.string(),
  area: SpellAreaSchema,
  point: z.object({ x: half, y: half }).nullable().default(null),
  save: z
    .object({
      ability: z.enum(ABILITIES),
      on_success: z.enum(["half", "none"]),
      dc: z.int(),
      /** Only the ground is in the area: creatures in the air aren't (Entangle, Grease). */
      grounded: z.boolean().optional(),
    })
    .nullable(),
  damage: z
    .array(z.object({ dice: z.string().nullable(), bonus: z.int(), type: z.string() }))
    .default([]),
  /** Conditions on a failed save; `escape_dc`: an action's check against it ends one. */
  conditions: z.array(z.string()).default([]),
  escape_dc: z.int().nullable().default(null),
  escape_skill: z.enum(["athletics", "acrobatics"]).nullable().default(null),
  /** Conditions that end at the end of the creature's turn (Stinking Cloud's Poisoned). */
  until: z.enum(["end_of_its_turn"]).nullable().default(null),
  triggers: z.array(z.enum(["enter", "start_turn", "end_turn", "move"])),
  once_per_turn: z.boolean().default(true),
  /** The caster decides each time whether to force the save. */
  optional: z.boolean().default(false),
  /** An Emanation from `point` (not its caster): its space, in squares. */
  space: z.int().min(1).default(1),
  /** The save and effects are those of this ability of the monster `by` (Create Whirlwind; P31). */
  ability: z.string().optional(),
  /** Its squares are obscured: the caller's `grid` must know (Fog Cloud). */
  obscures: z.enum(["light", "heavy", "darkness"]).optional(),
  /**
   * Light it sheds: `"dim"` fills its squares with Dim Light (Moonbeam), or feet of Bright and
   * Dim Light from its middle (Daylight).
   */
  light: z
    .union([
      z.enum(["dim"]),
      z.object({ bright: z.int(), dim: z.int(), sunlight: z.boolean().optional() }),
    ])
    .optional(),
  /** It appeared this turn, so its caster can't move it yet (Moonbeam). */
  fresh: z.boolean().optional(),
  /** Its squares are Difficult Terrain (Web, Spike Growth). */
  difficult: z.boolean().default(false),
  /** A wall spell's squares (instead of its area), or the grid-line segments it stands on. */
  squares: z
    .array(z.object({ x: z.int(), y: z.int() }))
    .nullable()
    .default(null),
  segments: z
    .array(
      z.object({
        from: z.object({ x: z.int(), y: z.int() }),
        to: z.object({ x: z.int(), y: z.int() }),
      }),
    )
    .default([]),
  /** The wall's own squares, when the zone also reaches beyond them (Wall of Fire's side). */
  wall_squares: z.array(z.object({ x: z.int(), y: z.int() })).default([]),
  /** Lines through `wall_squares` get this cover (Blade Barrier: Three-Quarters). */
  cover: z.enum(["three_quarters", "total"]).nullable().default(null),
  /** Feet of movement per foot moved in its squares (Wall of Thorns: 4). */
  cost: z.int().min(1).default(1),
  /**
   * The trees and vines of Nature's Sanctuary (our addition): Half Cover in it for its caster's
   * side, and this Resistance for the caster's allies. `moves`: feet, for a Bonus Action.
   */
  shelters: z
    .object({ resistance: z.string().nullable(), moves: z.int(), range: z.int() })
    .optional(),
  // For the Wizard's and the Sorcerer's spells of levels 3 to 5 (P24), as in the spell's `zone`.
  hinders_foes: z.boolean().optional(),
  boosts: z.object({ dice: z.string(), types: z.array(z.enum(DAMAGE_TYPES)) }).optional(),
  seizes: z.object({ dice: z.string(), type: z.string() }).optional(),
  bites: z.boolean().optional(),
  leash: z.int().optional(),
  /** Its squares are a way through a wall: the caller's `grid` must know (Passwall). */
  passage: z.boolean().optional(),
  /** Its plants part: none of its squares are Difficult Terrain (Speak with Plants; ours). */
  clears: z.boolean().optional(),
  /** Other creatures' Speed is halved in it (Spirit Guardians). */
  speed_halved: z.boolean().default(false),
  /** Its later triggers deal `damage` without a save (Wall of Fire). */
  no_save: z.boolean().default(false),
  /** `move_zone` onto a creature makes it save. */
  ram: z.boolean().default(false),
  on_fail: z.array(z.enum(["no_actions", "lose_concentration"])).default([]),
  /** Creatures the caster designated: the zone doesn't affect them. */
  unaffected: z.array(z.string()).default([]),
  /** It ends when its caster stops concentrating on `label`. */
  concentration: z.boolean().default(false),
  /** A force that attacks (Spiritual Weapon; our addition): the slot it was cast with. */
  force: z
    .object({
      slot_level: z.int(),
      moves: z.int(),
      space: z.int().optional(),
      reach: z.int().optional(),
    })
    .optional(),
  /** Damage for whoever starts its turn in it (Hunger of Hadar; P35). */
  starts: z.object({ dice: z.string(), type: z.string() }).optional(),
  // Our additions: the level of its spell, while that can be dispelled; that it stops sight; and
  // the pieces of a wall that can be broken, whose lines `segments` has too.
  level: z.int().optional(),
  opaque: z.boolean().optional(),
  /**
   * A Threshold (Fallen Spire): the grid lines it lies on, who can cross it since a save, and who
   * can't until the start of its next turn. It stops nothing but that, so `segments` has none of it.
   */
  threshold: z
    .object({
      ring: z.boolean(),
      lines: z.array(
        z.object({
          from: z.object({ x: z.int(), y: z.int() }),
          to: z.object({ x: z.int(), y: z.int() }),
        }),
      ),
      dc: z.int(),
      passed: z.array(z.string()).default([]),
      held: z.array(z.string()).default([]),
    })
    .optional(),
  /**
   * The Grove of a First Song: how many verses it has grown by, those of its druid's last turn and
   * of this one, the last one that the land could repeat, and whether the thicket stands around it.
   */
  grove: z
    .object({
      sung: z.int(),
      last: z.array(SungSchema).default([]),
      now: z.array(SungSchema).default([]),
      recent: SungSchema.nullable().default(null),
      thicket: z.boolean().default(false),
    })
    .optional(),
  /** An illusion of its caster, who can cast from there (Invoke Duplicity; P53). */
  double: z.object({ altitude: z.int() }).optional(),
  /** An image that a Mirage Walker has left of itself, which stops nothing (our addition). */
  after: z.object({ altitude: z.int() }).optional(),
  /** An image that stops the sight of everyone but `unaffected`, and the check to see through it. */
  image: z.object({ dc: z.int() }).optional(),
  /** Where a Line from its caster points, as squares from the caster's space (Gust of Wind). */
  toward: z.object({ x: z.int(), y: z.int() }).optional(),
  /** Feet it moves away from its caster as each of its caster's turns starts (Cloudkill; P24). */
  drifts: z.int().optional(),
  /** Feet it pushes whoever fails its save away from its caster. */
  pushes: z.int().optional(),
  wind: z.boolean().optional(),
  gas: z.boolean().optional(),
  /** Only who moves into it by itself saves, and stops there on a failure (Cut a Furrow). */
  halts: z.boolean().optional(),
  /** A strong wind blows in it, which disperses gas and vapor (Storm of Vengeance, from turn 5). */
  gusts: z.boolean().optional(),
  /** Disintegrate has made a hole in it: it keeps nobody in (a Forcecage's cage). */
  breached: z.boolean().optional(),
  /** Whoever made it sees through it (Staff of Swarming Insects; P46). */
  clear_to_caster: z.boolean().optional(),
  /** The item in its maker's inventory that is stuck in the ground here (Rod of Alertness; P46). */
  planted: z.string().optional(),
  /** The round and turn it was cast in, when it can only be moved on a later one. */
  since: z.object({ round: z.int(), turn: z.int() }).optional(),
  breaks: z
    .object({
      ac: z.int(),
      immune: z.array(z.string()),
      vulnerable: z.array(z.string()),
      sections: z.array(
        z.object({
          id: z.string(),
          hp: z.int().min(1),
          segments: z.array(
            z.object({
              from: z.object({ x: z.int(), y: z.int() }),
              to: z.object({ x: z.int(), y: z.int() }),
            }),
          ),
        }),
      ),
    })
    .optional(),
  // P22, as in the spell's own `zone`: `pool` is the damage it can still deal, `cleared` squares
  // that other magic took out of it, and `keeps_out` the types it keeps out, or in.
  aura: z
    .object({
      who: z.enum(["allies", "enemies", "all"]),
      entirely: z.boolean().optional(),
      modifier: ModifierSchema,
    })
    .optional(),
  enemies_only: z.boolean().optional(),
  pool: z.int().optional(),
  solid: z.boolean().optional(),
  bursts: z.int().optional(),
  keeps_out: z.object({ types: z.array(z.string()), inside: z.boolean() }).optional(),
  cleared: z.array(z.string()).optional(),
  water: z.enum(["flood", "whirlpool"]).optional(),
  // P27. `unique`: what it does is in `services/highest-spells.ts`, with `choice` (Symbol,
  // Forcecage), `count` (its turns so far) and `way` (the direction a Tsunami moves in).
  unique: z.enum(UNIQUE_SPELLS).optional(),
  choice: z.string().optional(),
  count: z.int().optional(),
  way: z.object({ x: z.int(), y: z.int() }).optional(),
  /** Spells of this level or lower from outside don't affect who is in it. */
  shields_from: z.int().optional(),
  /** Who was within 20 feet of a Prismatic Wall after the last action. */
  close: z.array(z.string()).optional(),
  /** No magic works in it. */
  antimagic: z.boolean().optional(),
  /** Its caster's side regains Hit Points in it. */
  heals: z.boolean().optional(),
  /** Only creatures of these types take its damage (Forbiddance). */
  only_types: z.array(z.string()).optional(),
  ends: EffectEndSchema.nullable().default(null),
  /** Creatures that saved against it this turn. */
  saved: z.array(z.string()).default([]),
});
export type Zone = z.infer<typeof ZoneSchema>;

/**
 * An action stopped for a decision: the action, the dice it rolled so far and the answers given;
 * `decide` replays it with the same dice and one more answer.
 */
export const PendingSchema = z.object({
  action: z.lazy(() => EncounterActionSchema),
  rolls: z.array(z.int()),
  /** Yes, no, or the id of the option picked. */
  answers: z.array(z.union([z.boolean(), z.string()])),
  /** Who decides, and what. */
  combatant: z.string(),
  kind: z.enum([
    "inspiration",
    "legendary_resistance",
    "uncanny_dodge",
    // Our addition: Resistance to the damage being taken (Superior Hunter's Defense).
    "hunters_defense",
    "zone_force",
    "indomitable",
    "ring_of_evasion",
    // Our additions, for staffs and rods (P46).
    "item_hit",
    "absorb_spell",
    "resist_enchantment",
    "reflect_enchantment",
    "deflect_attacks",
    "relentless_rage",
    "roll_reaction",
    "before_roll",
    "parry",
    "redirect",
    "heroic_inspiration",
    "tactical_mind",
    "disciplined_survivor",
    "stroke_of_luck",
    "peerless_aim",
    "fall_into_water",
    "slow_fall",
    // Our addition: cast Counterspell on the spell a creature is casting.
    "counterspell",
    "returns",
    // Our addition: where someone else comes back (Banish; P33).
    "puts_back",
    // Our addition: what a monster does instead of its attack's damage (Smother).
    "instead",
    "monster_reaction",
    "charm",
    "crown",
    "new_target",
    // Our addition: cast Feather Fall as someone falls.
    "feather_fall",
    // Our addition: the creature a spell leaps to next (Chromatic Orb).
    "leap",
    // Our additions, for the Sorcerer (P24).
    "empowered_spell",
    "seeking_spell",
    // Our additions, for the Bard and the Warlock (P26).
    "peerless_skill",
    "dark_ones_own_luck",
    "chain_resistance",
    // P50 to P53: a feature of a subclass outside the SRD, with its name in `about`.
    "feature_choice",
  ]),
  question: z.string(),
  /** `question` as a message (for translation); absent in documents saved before it. */
  question_message: MessageSchema.optional(),
  /** What `auto` would answer (only when it can turn the failure into a success). */
  recommended: z.boolean().default(true),
  /** The ways to say yes, when there are several: `decide` takes one's id. */
  options: z.array(z.object({ id: z.string(), label: z.string() })).optional(),
  /** What it's about, as data: who acts on whom, and the feature it would use. */
  about: z
    .object({
      moment: z.string(),
      by: z.string().nullable(),
      target: z.string().nullable(),
      feature: z.string(),
      /** The roll as it stands, and what the feature would add (a die's size, with `die`). */
      total: z.int().optional(),
      amount: z.int().optional(),
      die: z.boolean().optional(),
      /** Counterspell: the spell being cast and its level, when `settings.counterspell` tells. */
      spell: z.string().optional(),
      level: z.int().optional(),
      /** The Ledger-Keeper lends the slot for it. */
      loan: z.boolean().optional(),
      /** P37: a save before it is rolled: its DC. */
      dc: z.int().optional(),
      /** P37: the number the d20 would be. */
      d20: z.int().optional(),
      /** What the rest of a hit should do on average, for a die that would go on top of it. */
      expects: z.int().optional(),
      /** The conditions a failed save would bring (our addition, P34). */
      against: z.array(z.string()).optional(),
      /** Whom the spell is about to affect, as declared (Spellwise). */
      aims: z.array(z.string()).optional(),
      /** And the damage it would do on average. */
      deals: z.number().optional(),
      /** Whom it is about to hurt, and how much (Hold the Line). */
      hurts: z.array(z.object({ id: z.string(), amount: z.int() })).optional(),
      /** The d20 of a save that failed (Nearly Had Me; our addition). */
      rolled: z.int().optional(),
      /** An attack that missed: its damage types, and whether it was a melee attack (The Fox's Mask). */
      types: z.array(z.string()).optional(),
      melee: z.boolean().optional(),
    })
    .optional(),
});
export type Pending = z.infer<typeof PendingSchema>;

const square = z.object({ x: z.int(), y: z.int() });

/**
 * The battlefield, on the 5-foot grid: walls between squares (segments between grid corners:
 * corner `x,y` is the top-left corner of square `x,y`), squares of Difficult Terrain, and squares
 * that can't be entered (a pillar, solid rock).
 */
export const BattleMapSchema = z.object({
  walls: z.array(z.object({ from: square, to: square })).default([]),
  difficult: z.array(square).default([]),
  blocked: z.array(square).default([]),
});
export type BattleMap = z.infer<typeof BattleMapSchema>;

/** What a point of interest is (an app picks its icon from it). */
export const POINT_KINDS = [
  "door",
  "trap",
  "puzzle",
  "detail",
  "fight",
  "room",
  "passage",
  "scene",
  "person",
  "treasure",
] as const;
export type PointKind = (typeof POINT_KINDS)[number];

/**
 * A point of interest: a place on the map the GM prepared (a door, a trap, a clue). The players
 * don't know it until the GM reveals it. With a `dc`, a character can notice it: within `within`
 * feet, with a clear line to its square (walls and blocked squares stop it), and a Passive
 * Perception of at least the DC; the engine adds it to `noticed_by` after a move or a placing,
 * for the GM to reveal it (or not).
 */
export const PointOfInterestSchema = z.object({
  id: z.string(),
  at: square,
  title: z.string().min(1),
  kind: z.enum(POINT_KINDS).default("detail"),
  /** What the players read or are told, once it's revealed. */
  text: z.string().default(""),
  /** The GM's own notes: secrets, what happens here, where it leads. */
  notes: z.string().default(""),
  revealed: z.boolean().default(false),
  /** Passive Perception that notices it (0: anyone who sees it); `null`: only the GM reveals it. */
  dc: z.int().min(0).nullable().default(null),
  /** How near a character must be to notice it, in feet. */
  within: z.int().min(0).default(30),
  /** Characters (combatant ids) that noticed it while it was hidden. */
  noticed_by: z.array(z.string()).default([]),
});
export type PointOfInterest = z.infer<typeof PointOfInterestSchema>;

/**
 * The lamp of a Lampbearer, or the second flame lit from it (our addition). Without one here, a
 * Lampbearer carries an open lamp that isn't kindled.
 */
export const LampSchema = z.object({
  id: z.string(),
  /** Whose lamp it is. */
  by: z.string(),
  /** Who carries it, or may pick it up. */
  bearer: z.string(),
  second: z.boolean().default(false),
  /** The square where it is set, or `null` while it is carried. */
  at: z.object({ x: z.int(), y: z.int() }).nullable().default(null),
  shut: z.boolean().default(false),
  /** While it is kindled. */
  kindled: z
    .object({
      /** How many more of its owner's turns begin before it ends. */
      left: z.int().min(1),
      /** Who has used Safe Ground. */
      rested: z.array(z.string()).default([]),
      /** The Call has been used. */
      called: z.boolean().default(false),
    })
    .nullable()
    .default(null),
});
export type Lamp = z.infer<typeof LampSchema>;

export const EncounterSchema = z.object({
  /** The document format (`DOCUMENT_VERSION`); missing means 1. */
  version: DocumentVersionSchema,
  /** 0 before the fight starts. */
  round: z.int().min(0).default(0),
  /** Index into `order` of whose turn it is. */
  turn: z.int().min(0).default(0),
  /**
   * The turn has ended and the next one hasn't begun: the moment for legendary actions, when it is
   * nobody's turn (P33, our addition).
   */
  turn_over: z.boolean().optional(),
  /** Combatant ids in initiative order (set when the fight starts). */
  order: z.array(z.string()).default([]),
  combatants: z.array(EncounterCombatantSchema).default([]),
  /** Timed and Concentration effects in play. */
  effects: z.array(EncounterEffectSchema).default([]),
  /** Next effect id number. */
  next_effect: z.int().min(1).default(1),
  /** Help actions not used yet. */
  helps: z.array(HelpSchema).default([]),
  /** Weapon Mastery effects in play (Vex, Sap, Slow). */
  masteries: z.array(MasteryMarkSchema).default([]),
  /** Spell effects on the next attack roll against a creature (Guiding Bolt). */
  marks: z.array(SpellMarkSchema).default([]),
  /** Spell areas that last (Moonbeam, Spirit Guardians). */
  zones: z.array(ZoneSchema).default([]),
  /** The lamps of Lampbearers. */
  lamps: z.array(LampSchema).optional(),
  /** An action waiting for a decision (`decide`); nothing else can happen until it's answered. */
  pending: z
    .preprocess(
      // Older documents: a stop for dice rolled at the table (no longer supported) is dropped.
      (p) => ((p as { kind?: unknown } | null | undefined)?.kind === "roll" ? null : p),
      PendingSchema.nullable(),
    )
    .default(null),
  /** Walls and terrain on the grid (positions only). */
  map: BattleMapSchema.prefault({}),
  /** Points of interest on the map (`add_point`). */
  points: z.array(PointOfInterestSchema).default([]),
  /** Next point id number. */
  next_point: z.int().min(1).default(1),
  /**
   * Outside a fight, the group's travel pace (SRD "Travel Pace"): Fast gives Disadvantage on
   * Wisdom (Perception) checks (−5 to Passive Perception), Slow gives Advantage (+5).
   */
  pace: z.enum(["fast", "normal", "slow"]).default("normal"),
});
export type Encounter = z.infer<typeof EncounterSchema>;

export function parseEncounter(input: unknown): Encounter {
  return EncounterSchema.parse(input);
}

const DecisionMode = z.enum(["ask", "auto"]);

/**
 * A table's settings for an encounter: how it plays, not state the rules keep. They're given with
 * each call (`EncounterContext.settings`), not stored in the encounter.
 */
export const EncounterSettingsSchema = z
  .object({
    /**
     * Decisions after a roll (Bardic Inspiration, Legendary Resistance, Uncanny Dodge): `ask`
     * stops the action for an answer (`pending`, then `decide`), `auto` takes the recommendation.
     */
    decisions: DecisionMode.default("auto"),
    /** The same, for some combatants: by combatant id, or by a character's key. */
    decisions_by: z.record(z.string(), DecisionMode).default({}),
    /** Roll a dying character's Death Saving Throw at the start of its turn (else just a reminder). */
    auto_death_saves: z.boolean().default(true),
    /**
     * Creatures off the map: `optional`, a distance with an unplaced creature is unknown and
     * passes; `required`, once anyone is on the map, an action that checks reach or range is
     * refused when the actor or a target has no position.
     */
    positions: z.enum(["optional", "required"]).default("optional"),
    /**
     * When a monster can redirect an attack to an ally (Redirect Attack): once the attack is
     * announced, before its roll (the default), or once the roll is known to hit.
     */
    redirect: z.enum(["before_roll", "after_hit"]).optional(),
    /** Whether who could cast Counterspell is told which spell it is ("unknown" when left out; our addition). */
    counterspell: z.enum(["unknown", "known"]).optional(),
    /** Whether Dispel Magic ends a spell on its target alone, as when left out, or everywhere (our addition). */
    dispel: z.enum(["target", "everywhere"]).optional(),
    /**
     * Frightened counts "while the source of fear is within line of sight": while it's `seen` (the
     * default), or in a straight `line` that nothing on the map blocks, though it's Invisible.
     */
    fear: z.enum(["seen", "line"]).optional(),
    /**
     * Whether the Blinded condition changes attack rolls when Blindsight sees the other creature:
     * it `counts` (the default), or Blindsight `ignores_blinded`.
     */
    blindsight: z.enum(["counts", "ignores_blinded"]).optional(),
    /**
     * What the extra movement of a Dash with a special speed is for: `any` movement (the default),
     * or its `own` speed, while the others get no more than a Dash with its Speed gives.
     */
    dash: z.enum(["any", "own"]).optional(),
    /**
     * Whether a creature that is all in the water fights `underwater` (the default; SRD p. 16), or
     * at the `surface`, where nothing changes (our addition).
     */
    swimming: z.enum(["underwater", "surface"]).optional(),
    /**
     * Where a creature lands that falls, or floats down, on someone: in the `same` space (the
     * default), where whoever ends a turn is Prone (p. 14), or in the `nearest` free one (our addition).
     */
    landing: z.enum(["same", "nearest"]).optional(),
    /**
     * The Hit Point maximum of each half when a pudding splits: the `half` it has then (the
     * default), or the stat block's `whole` maximum (P31, our addition).
     */
    split_maximum: z.enum(["half", "whole"]).optional(),
    /** Who is in any stage of the Deep Mother's hum, and who hums already, so that its brood knows where they are (P38). */
    dreaming: z.array(z.string()).optional(),
    humming: z.array(z.string()).optional(),
    /** Whose spells are arcane, and whose aren't, against what their stat block suggests (Spellwise). */
    arcane: z.array(z.string()).optional(),
    not_arcane: z.array(z.string()).optional(),
    /** Whether a company fights in sight of its banner (P38). */
    banner: z.enum(["none", "flying"]).optional(),
    /** Whether a fight is at an archmage's home (P38). */
    home: z.enum(["away", "home"]).optional(),
    /** Whom an old vampire has marked, who has sworn to a dying dragon to leave, and whom a false face doesn't fool (P38). */
    marked: z.array(z.string()).optional(),
    sworn: z.array(z.string()).optional(),
    undeceived: z.array(z.string()).optional(),
    /** Whether the Undead Champion fights away from home (P38). */
    champion: z.enum(["home", "away"]).optional(),
    /** What was done against the Whisperer before the fight (P38). */
    whisperer: z
      .strictObject({ resistance: z.int().min(0), fed: z.boolean(), face: z.boolean() })
      .optional(),
    /** Whether its enemies know a creature's weak spot (P38). */
    weak_spot: z.enum(["secret", "known"]).optional(),
    /**
     * What Polymorph goes by for a creature with neither a Challenge Rating nor a level (a Giant
     * Insect): a rating of `zero` (the default), or the level of the spell that called it.
     */
    unrated: z.enum(["zero", "spell_level"]).optional(),
    /**
     * Whether whoever "is suffocating" gains Exhaustion from its next turn on (`at_once`, the
     * default), or first holds its breath, which outlasts any fight (P31, our addition).
     */
    suffocating: z.enum(["at_once", "holds_breath"]).optional(),
    // Our additions, for monsters' traits (P30). The first of each is used when it's left out.
    /** The Half-Dragon's Draconic Origin ("GM's choice"); left out, what its data says. */
    origin: z.enum(["acid", "cold", "fire", "lightning", "poison"]).optional(),
    /** The Swarm of Insects' "Climb or Fly 20 ft. (GM's choice)"; left out, it climbs. */
    insects: z.enum(["climb", "fly"]).optional(),
    /** Who wears a Shield Guardian's amulet: the first ally on its side, or nobody. */
    amulet: z.enum(["first_ally", "nobody"]).optional(),
    /** Whether a Mimic fights as the object it looks like, so that it's Adhesive. */
    mimic: z.enum(["object", "own_form"]).optional(),
    /** Whether a lycanthrope starts in its true form, as when left out, or in the one it fights in (P32). */
    shapes: z.enum(["own", "fighting"]).optional(),
    /** Whether a melee hit with a Piercing weapon drives a stake into an Incapacitated vampire. */
    stake: z.enum(["melee_hit", "never"]).optional(),
    /** Whether the caster of an image sees through it, as when left out, or not (our addition). */
    images: z.enum(["caster_knows", "caster_fooled"]).optional(),
    /**
     * Whether turning a Gust of Wind makes the creatures it now blows on save at once, or only at
     * the end of their turns, as when left out (our addition).
     */
    wind: z.enum(["end_of_turn", "at_once"]).optional(),
    /**
     * P37: which spells more uses can raise, and must be heard: `all` a use casts, as when left
     * out, or only the `first` feature's.
     */
    raised: z.enum(["all", "first"]).optional(),
    /**
     * P35: whether a charm for someone hurt "while below" a number of Hit Points looks at those it
     * had `before` the damage, as when left out, or `after` it.
     */
    charms_hurt: z.enum(["before", "after"]).optional(),
    /** P35: a Corn Dolly works until the start of its witch's next turn, or for one damage only. */
    corn_dolly: z.enum(["turn", "damage"]).optional(),
  })
  .meta({ id: "EncounterSettings" });
export type EncounterSettings = z.infer<typeof EncounterSettingsSchema>;
export type EncounterSettingsInput = z.input<typeof EncounterSettingsSchema>;

/**
 * The settings an encounter saved before format 2 kept inside it (`decisions`,
 * `auto_death_saves`, `positions`, each combatant's `decisions`), for a client that moves them
 * to its own storage. Settings it doesn't hold get their defaults.
 */
export function legacyEncounterSettings(input: unknown): EncounterSettings {
  const e = (input ?? {}) as Record<string, unknown>;
  const decisions_by: Record<string, unknown> = {};
  for (const c of (Array.isArray(e.combatants) ? e.combatants : []) as Record<string, unknown>[]) {
    if (typeof c?.id === "string" && (c.decisions === "ask" || c.decisions === "auto")) {
      decisions_by[c.id] = c.decisions;
    }
  }
  return EncounterSettingsSchema.parse({
    decisions: e.decisions === "ask" ? "ask" : undefined,
    decisions_by,
    auto_death_saves: e.auto_death_saves === false ? false : undefined,
    positions: e.positions === "required" ? "required" : undefined,
  });
}

const n = z.int();
/**
 * `force` on an action taken in turns: the GM overrides a refusal of legality
 * (`FORCEABLE_REFUSALS`: turn, economy, range, movement, resources); the action applies, a cost
 * that can't be paid isn't spent, and the log notes each override (`override.applied`).
 */
const force = z.boolean().optional();
export const ECONOMY = ["action", "bonus_action", "reaction"] as const;

const mode = z.enum(["normal", "advantage", "disadvantage"]).optional();
/**
 * What's rolled by hand (`rollByHand`, the encounter's `roll` action): an attack, a Grapple or
 * Shove, a spell, a feature, a saving throw effect or a legendary action, with the fields of the
 * action that would take it, less its target, area and economy.
 */
export const RollWhatSchema = z
  .discriminatedUnion("type", [
    z.object({
      type: z.literal("attack"),
      attack: z.string(),
      mode,
      two_handed: z.boolean().optional(),
      riders: z.array(z.object({ rider: z.string(), type: z.string().optional() })).optional(),
      light_extra: z.boolean().optional(),
      cleave: z.boolean().optional(),
      /** Cunning Strike effects, paid with Sneak Attack dice (needs the `sneak-attack` rider). */
      cunning: z.array(z.enum(CUNNING_STRIKES)).optional(),
      /** Brutal Strike effects: Advantage forgone while Reckless, for 1d10 and an effect. */
      brutal: z.array(z.enum(["forceful", "hamstring", "staggering", "sundering"])).optional(),
    }),
    /** The DC only: the target picks Strength or Dexterity, unless `save` gives it. */
    z.object({
      type: z.literal("unarmed"),
      option: z.enum(["grapple", "shove"]),
      save: z.enum(["str", "dex"]).optional(),
    }),
    z.object({
      type: z.literal("cast"),
      spell: z.string(),
      /** A monster's action that casts it, when several do. */
      via: z.string().optional(),
      slot_level: n.min(1).max(9).optional(),
      pact: z.boolean().optional(),
      mode,
      damage_type: z.enum(DAMAGE_TYPES).optional(),
    }),
    /** A character's feature (`sheet.actions`, by key or name); `amount` for a pool. */
    z.object({
      type: z.literal("feature"),
      feature: z.string(),
      amount: n.min(1).optional(),
      damage_type: z.enum(DAMAGE_TYPES).optional(),
    }),
    /** A saving throw effect (a breath weapon), by name. */
    z.object({ type: z.literal("save_action"), ability: z.string() }),
    z.object({
      type: z.literal("legendary"),
      action: z.string(),
      attack: z.string().optional(),
      mode,
    }),
  ])
  .meta({ id: "RollWhat" });
export type RollWhat = z.infer<typeof RollWhatSchema>;

/**
 * What a roll by hand costs (`rollByHand`'s `costs`; the `spend` action pays them): a play
 * action on the character's state (a spell slot, Concentration, a feature's uses), one of a
 * monster's daily uses (`key` counts up to `per_day`; `name` is what's used), or a monster's
 * ability expended until it recharges.
 */
export const RollCostSchema = z
  .discriminatedUnion("type", [
    z.object({ type: z.literal("play"), action: PlayActionSchema }),
    z.object({
      type: z.literal("daily"),
      key: z.string(),
      per_day: n.min(1),
      name: z.string(),
    }),
    z.object({ type: z.literal("recharge"), name: z.string() }),
  ])
  .meta({ id: "RollCost" });
export type RollCost = z.infer<typeof RollCostSchema>;

const AttackActionSchema = z.object({
  type: z.literal("attack"),
  force,
  id: z.string(),
  /** Part of the legendary action it has begun (P33, our addition). */
  legendary: z.boolean().optional(),
  target: z.string(),
  attack: z.string(),
  mode: z.enum(["normal", "advantage", "disadvantage"]).optional(),
  two_handed: z.boolean().optional(),
  riders: z.array(z.object({ rider: z.string(), type: z.string().optional() })).optional(),
  ally_adjacent: z.boolean().optional(),
  /** Within 5 feet of the target (default: a melee attack is, a ranged one isn't). */
  within_5ft: z.boolean().optional(),
  reaction: z.boolean().optional(),
  opportunity: z.boolean().optional(),
  /** The stat block's own Reaction that this attack is (No Farther; P38). */
  by_reaction: z.string().optional(),
  /** As a Bonus Action, with a weapon that allows it (Scimitar of Speed; our addition). */
  bonus: z.boolean().optional(),
  light_extra: z.boolean().optional(),
  cleave: z.boolean().optional(),
  /** The type of the extra damage of Conjure Minor Elementals (P24). */
  element: z.enum(DAMAGE_TYPES).optional(),
  /** Radiant damage instead of the weapon's own type, with Sacred Weapon on it (P22). */
  radiant: z.boolean().optional(),
  /** Horde Breaker's attack (our addition). */
  horde: z.boolean().optional(),
  /** A Blow from Elsewhere: the image (a zone) from whose space it is made (Mirage Walker). */
  from_image: z.string().optional(),
  /** `false` leaves it out; another property takes its place with Tactical Master (our addition). */
  mastery: z.union([z.boolean(), z.enum(["push", "sap", "slow"])]).optional(),
  /** Empowered Strikes: Force damage instead of the Unarmed Strike's own (our addition). */
  force_damage: z.boolean().optional(),
  /** One of the attacks a feature granted this turn (Flurry of Blows). */
  granted: z.boolean().optional(),
  /** Throw a melee weapon with the Thrown property: a ranged attack at its range. */
  thrown: z.boolean().optional(),
  /** The target's cover from this attack: +2 or +5 AC; Total Cover can't be targeted. */
  cover: z.enum(["half", "three_quarters", "total"]).optional(),
  /** Cunning Strike effects, paid with Sneak Attack dice (needs the `sneak-attack` rider). */
  cunning: z.array(z.enum(CUNNING_STRIKES)).optional(),
  /** Brutal Strike effects: Advantage forgone while Reckless, for 1d10 and an effect. */
  brutal: z.array(z.enum(["forceful", "hamstring", "staggering", "sundering"])).optional(),
  /** Open Hand Technique, on a hit with a Flurry of Blows attack (`granted`). */
  technique: z.enum(["addle", "push", "topple"]).optional(),
  /** Pact of the Blade / Chain Master (SRD pp. 73-74; P26): replace attack damage type. */
  damage_type: z
    .enum(["necrotic", "psychic", "radiant", "acid", "cold", "fire", "lightning", "thunder"])
    .optional(),
});

const UnarmedActionSchema = z.object({
  type: z.literal("unarmed"),
  force,
  id: z.string(),
  target: z.string(),
  option: z.enum(["grapple", "shove"]),
  shove: z.enum(["push", "prone"]).optional(),
  save: z.enum(["str", "dex"]).optional(),
  reaction: z.boolean().optional(),
  /** The attack a feature granted this turn (War Priest; our addition). */
  granted: z.boolean().optional(),
});

/**
 * What to summon (a spell's or a feature's `summon`): one form id per creature (default: one of
 * the first form), the stat block's choices (`{ resistance: fire }`), and a creature type when
 * the caster picks it (a familiar).
 */
export const SummonRequestSchema = z.object({
  forms: z.array(z.string()).min(1).optional(),
  choices: z.record(z.string(), z.string()).optional(),
  creature_type: z.string().optional(),
  /** Where the creatures' turns go, instead of what the spell or feature says (our addition). */
  turn: z.enum(["after_caster", "own"]).optional(),
  /** Investment of the Chain Master (SRD p. 73; P26): Fly or Swim Speed 40 ft for the familiar. */
  chain_speed: z.enum(["fly", "swim"]).optional(),
});

export type SummonRequest = z.infer<typeof SummonRequestSchema>;

const CastActionSchema = z.object({
  type: z.literal("cast"),
  force,
  id: z.string(),
  /** Part of the legendary action it has begun (P33, our addition). */
  legendary: z.boolean().optional(),
  spell: z.string(),
  /** Borrowed from the Ledger-Keeper: no slot is expended (A Spell; our addition). */
  loan: z.boolean().optional(),
  via: z.string().optional(),
  /** Part of a monster's Multiattack, in the place of `replaces` of its attacks (P32, our addition). */
  multiattack: z.boolean().optional(),
  replaces: z.int().min(0).optional(),
  /** A cantrip in place of one attack of the Attack action (College of Valor; our addition). */
  in_attack: z.boolean().optional(),
  targets: z.array(z.string()).optional(),
  /** An area spell or effect: its point (Sphere, Cube) or the square it's aimed toward (Cone,
   * Line); its targets are the positioned creatures in it. */
  area: z
    .object({
      point: z.object({ x: half, y: half }).optional(),
      toward: z.object({ x: n, y: n }).optional(),
      /** The places of a spell with several areas at once (Meteor Swarm, Fire Storm; P27). */
      points: z
        .array(z.object({ x: half, y: half }))
        .max(10)
        .optional(),
    })
    .optional(),
  /** From the space of its caster's illusion (Invoke Duplicity; P53). */
  from_double: z.boolean().optional(),
  /** This spell is what Wish duplicates (P27). */
  wish: z.boolean().optional(),
  /** Targets' cover, by id: +2 or +5 to AC and Dexterity saves; Total Cover can't be targeted. */
  cover: z.record(z.string(), z.enum(["half", "three_quarters", "total"])).optional(),
  /** Our addition: from a magic item, as a Bonus Action with Fast Hands. */
  bonus_action: z.boolean().optional(),
  /** Cast as a Reaction off-turn (Hellish Rebuke, SRD p. 140; P26). */
  reaction: z.boolean().optional(),
  /** Repelling Blast (SRD p. 74; P26): `false` opts out of pushing the target. */
  push: z.boolean().optional(),
  slot_level: n.min(1).max(9).optional(),
  pact: z.boolean().optional(),
  /** Our addition: with Natural Recovery, at its own level and without a slot. */
  recovery: z.boolean().optional(),
  /** Our addition: squares its caster keeps out of its area (Plant Growth). */
  except: z.array(z.object({ x: n, y: n })).optional(),
  /**
   * A wall spell's placement: from square `from` to square `to` (its squares), or from grid corner
   * to grid corner for a wall between squares; `side` is Wall of Fire's damaging side, left or
   * right of the line from `from` to `to`, and the side a creature in the way is pushed to. A ring
   * or a dome has a `center`, a grid corner, and a `radius` in feet instead, and its sides are
   * `in` and `out` (our addition).
   */
  wall: z
    .object({
      from: z.object({ x: n, y: n }).optional(),
      to: z.object({ x: n, y: n }).optional(),
      center: z.object({ x: n, y: n }).optional(),
      radius: n.min(5).optional(),
      side: z.enum(["left", "right", "in", "out"]).optional(),
    })
    .optional(),
  /**
   * Where it takes its caster or its target (Misty Step, Telekinesis, Levitate), so many feet above
   * the ground there with `altitude`; our addition.
   */
  to: z.object({ x: n, y: n, altitude: n.optional() }).optional(),
  /** Passwall's opening: a straight row of squares, from one side of the wall to the other (P24). */
  passage: z.object({ from: z.object({ x: n, y: n }), to: z.object({ x: n, y: n }) }).optional(),
  /**
   * The squares under a door that Roots Reclaiming takes apart: `passage` goes through that door, and
   * the caller's map opens it (our addition).
   */
  door: z.array(z.object({ x: n, y: n })).optional(),
  /** The type of the extra damage of Conjure Minor Elementals (P24). */
  element: z.enum(DAMAGE_TYPES).optional(),
  /** The familiar that delivers a spell with a range of touch (Find Familiar); our addition. */
  through: z.string().optional(),
  /** True Strike's weapon is held in two hands; our addition. */
  two_handed: z.boolean().optional(),
  /** The lasting area or wall that Dispel Magic ends, instead of targets; our addition. */
  zone: z.string().optional(),
  mode: z.enum(["normal", "advantage", "disadvantage"]).optional(),
  /**
   * A follow-up saving throw's other creatures, within its radius of the target (Ice Knife),
   * when positions aren't used; with positions they're found on the grid.
   */
  nearby: z.array(z.string()).optional(),
  /** The damage type, for a spell that offers a choice (Spirit Guardians). */
  damage_type: z.enum(DAMAGE_TYPES).optional(),
  /**
   * A Metamagic option (Sorcerer), its Sorcery Points spent: `targets` are Careful Spell's
   * protected creatures or Heightened Spell's one target; `damage_type`, Transmuted Spell's new
   * type.
   */
  /** The condition picked, for a spell whose caster chooses one (Blindness/Deafness). */
  condition: z.string().optional(),
  /**
   * Sculpt Spells (Evoker): creatures that succeed on an Evocation spell's save automatically and
   * take no damage, up to 1 plus the spell's level.
   */
  sculpt: z.array(z.string()).optional(),
  metamagic: z
    .object({
      option: z.enum(METAMAGIC_OPTIONS),
      targets: z.array(z.string()).optional(),
      damage_type: z.enum(DAMAGE_TYPES).optional(),
    })
    .optional(),
  /**
   * A second Metamagic option on the same spell, for a Sorcerer whose Innate Sorcery is active
   * (Sorcery Incarnate, SRD p. 67; our addition for P24).
   */
  metamagic_more: z
    .object({
      option: z.enum(METAMAGIC_OPTIONS),
      targets: z.array(z.string()).optional(),
      damage_type: z.enum(DAMAGE_TYPES).optional(),
    })
    .optional(),
  /** Summon Dragon for 1 minute without Concentration (Dragon Companion; P24). */
  unbound: z.boolean().optional(),
  /** All of its damage dice show their highest number (Overchannel, SRD p. 83; ours for P24). */
  overchannel: z.boolean().optional(),
  /** The weapon (its attack line) a spell like Magic Weapon goes on; our addition. */
  weapon: z.string().optional(),
  /**
   * Not cast by its caster but through a magic item it carries (`item`: the inventory entry), with
   * one of its powers, taking `charges` of it; our addition.
   */
  item: z.string().optional(),
  power: z.string().optional(),
  charges: n.min(0).optional(),
  /** Who speaks the trigger line of the Earworm that is released (College of the Cant). */
  spoken_by: z.string().optional(),
  /** The word of a Command; our addition. */
  word: z.string().optional(),
  // P22: the ability and the effect picked (Enhance Ability, Bestow Curse), the creature types a
  // Magic Circle is for, the feature whose use it takes instead of a spell slot (Divine
  // Intervention), and who gets the Temporary Hit Points of Improved Blessed Strikes.
  ability: z.enum(ABILITIES).optional(),
  choice: z.string().optional(),
  creature_types: z.array(z.string()).optional(),
  free: z.string().optional(),
  vitality: z.string().optional(),
  /** The Beast a creature turns into, by monster id (Polymorph); our addition. */
  form: z.string().optional(),
  /** Creatures a zone doesn't affect, for a spell whose caster designates them. */
  unaffected: z.array(z.string()).optional(),
  /** A summoning spell's creatures (`mechanics.summon`). */
  summon: SummonRequestSchema.optional(),
});

const MoveActionSchema = z.object({
  type: z.literal("move"),
  force,
  id: z.string(),
  feet: n.min(0).optional(),
  to: z.object({ x: n, y: n }).optional(),
  /**
   * Each square after the one it's on. With `altitude` it flies there, so many feet above the
   * ground; the same square again with another `altitude` is straight up or down. Below 0 it
   * burrows.
   */
  path: z
    .array(
      z.object({
        x: n,
        y: n,
        altitude: n.optional(),
        /** It's in the middle of a leap, or at its end: a Long Jump, or a High Jump straight up. */
        jump: z.literal(true).optional(),
        /** The leap is the Jump spell's, and this is so many squares into it. */
        bound: n.min(1).optional(),
      }),
    )
    .min(1)
    .optional(),
  /** Creatures it has Grappled that it takes along (our addition). Others are let go of. */
  drags: z.array(z.string()).min(1).optional(),
  /** The path is only the first part of a longer move: it can end in another creature's space. */
  onward: z.boolean().optional(),
  /**
   * A move of up to this many feet that a feature gives, apart from its turn's own movement and
   * even on someone else's turn; it provokes nothing (Remarkable Athlete; our addition).
   */
  extra: n.min(0).optional(),
  /**
   * Part of a readied move, apart from its turn's movement: up to its whole Speed, of which the
   * parts before took this many feet. The Reaction is spent already (our addition).
   */
  apart: n.min(0).optional(),
});

const SaveActionSchema = z.object({
  type: z.literal("save_action"),
  force,
  id: z.string(),
  /** Part of the legendary action it has begun (P33, our addition). */
  legendary: z.boolean().optional(),
  ability: z.string(),
  /** Part of its Multiattack, in the place of `replaces` of its attacks (P31, our addition). */
  multiattack: z.boolean().optional(),
  replaces: z.int().min(0).optional(),
  targets: z.array(z.string()).optional(),
  /** Where the monster goes first, when its ability moves it (Engulf; P31). */
  path: z.array(z.object({ x: n, y: n, altitude: n.min(0).optional() })).optional(),
  /** An area spell or effect: its point (Sphere, Cube) or the square it's aimed toward (Cone,
   * Line); its targets are the positioned creatures in it. */
  area: z
    .object({
      point: z.object({ x: half, y: half }).optional(),
      toward: z.object({ x: n, y: n }).optional(),
    })
    .optional(),
  /** Targets' cover, by id: +2 or +5 to Dexterity saves; Total Cover can't be targeted. */
  cover: z.record(z.string(), z.enum(["half", "three_quarters", "total"])).optional(),
});

/** Where an area goes, given when a readied action is taken. */
const PlacementSchema = z.object({
  point: z.object({ x: half, y: half }).optional(),
  toward: z.object({ x: n, y: n }).optional(),
});

const HelpActionSchema = z.object({
  type: z.literal("help"),
  force,
  id: z.string(),
  target: z.string(),
  skill: z.enum(SKILLS).optional(),
  /** Exceptional Training (Beast Master; our addition). */
  bonus_action: z.boolean().optional(),
  /** First aid: try to stabilize the target, which is dying at 0 Hit Points (our addition). */
  stabilize: z.boolean().optional(),
});

/**
 * What the Ready action can hold for the reaction. The target can wait until the trigger, when
 * `release` gives it (our addition, like `save_action`).
 */
export const ReadiedActionSchema = z.discriminatedUnion("type", [
  AttackActionSchema.partial({ target: true }),
  UnarmedActionSchema.partial({ target: true }),
  CastActionSchema,
  SaveActionSchema,
  MoveActionSchema,
  HelpActionSchema,
]);

/** Everything that can happen in an encounter, as plain JSON. */
export const EncounterActionSchema = z
  .discriminatedUnion("type", [
    z.object({
      type: z.literal("add_monster"),
      monster: z.string(),
      /** Default: the monster's id, numbered if taken (`goblin-warrior-2`). */
      id: id.optional(),
      name: z.string().optional(),
      side: z.string().optional(),
      /** Fixed HP; default the stat block's average, or `roll_hp` to roll its Hit Dice. */
      hp: n.min(1).optional(),
      roll_hp: z.boolean().optional(),
      /** In its lair: the stat block's lair values for legendary uses. */
      /** Magic items it carries, such as `{ id: "i1", item: "flame-tongue" }` (our addition). */
      items: z.array(ItemInstanceSchema).optional(),
      in_lair: z.boolean().optional(),
      /** `false`: don't spend Legendary Resistance automatically on a failed save. */
      auto_legendary_resistance: z.boolean().optional(),
    }),
    z.object({
      type: z.literal("add_character"),
      character: z.string(),
      id: id.optional(),
      name: z.string().optional(),
      side: z.string().optional(),
    }),
    /** Answer the pending decision. */
    /** Answer it: yes, no, or the id of one of its `options` (yes takes the first). */
    z.object({ type: z.literal("decide"), use: z.union([z.boolean(), z.string()]) }),
    z.object({ type: z.literal("remove"), id: z.string() }),
    /** The fight is over: what comes due then does (the Ledger-Keeper Patron; our addition). */
    z.object({ type: z.literal("end_combat") }),
    /**
     * Our addition: what a spell its caster still concentrates on does again. Levitate moves its
     * target up or down, with a Magic action unless that is the caster. Telekinesis takes hold of a
     * creature again, or of another one, with a Magic action.
     */
    z.object({
      type: z.literal("lift"),
      force,
      id: z.string(),
      spell: z.string(),
      target: z.string(),
      to: z.object({ x: n, y: n, altitude: n.optional() }).optional(),
    }),
    /** Our addition: a spell its caster keeps up does the same again (Call Lightning, Heat Metal, Compulsion). */
    z.object({
      type: z.literal("again"),
      force,
      id: z.string(),
      spell: z.string(),
      area: z
        .object({
          point: z.object({ x: half, y: half }).optional(),
          /** The square a Line is aimed toward (Sunbeam; P27). */
          toward: z.object({ x: n, y: n }).optional(),
        })
        .optional(),
      /** The effect picked this time (Eyebite), or another form (Shapechange, Animal Shapes; P27). */
      condition: z.string().optional(),
      form: z.string().optional(),
      /** Whom it attacks this time (Vampiric Touch; P24). */
      target: z.string().optional(),
      /** Horizontal direction for Compulsion (SRD p. 117; P26): one of the eight on the map, such as "northeast". */
      word: z.string().optional(),
    }),
    /**
     * An action to get out of what a spell of level 6 to 9 did (P27): the save against Irresistible
     * Dance, or the way out of a Maze.
     */
    z.object({ type: z.literal("recover"), force, id: z.string() }),
    /** A Magic action that ends Gaseous Form on itself (our addition for P24). */
    z.object({ type: z.literal("take_shape"), force, id: z.string() }),
    /** Our addition: into this `tree`, and out beside another; the caller knows the trees. */
    z.object({
      type: z.literal("stride"),
      force,
      id: z.string(),
      tree: z.object({ x: n, y: n }),
      to: z.object({ x: n, y: n }),
    }),
    /**
     * Our addition: a Magic action with what a spell has given it: Flame Blade's attack, Dragon's
     * Breath, or another form for Alter Self (`word`).
     */
    z.object({
      type: z.literal("wield"),
      force,
      id: z.string(),
      spell: z.string(),
      targets: z.array(z.string()).optional(),
      area: z.object({ toward: z.object({ x: n, y: n }).optional() }).optional(),
      word: z.string().optional(),
    }),
    /**
     * Our addition: an attack on a section of a wall that can be broken (Wall of Stone), or on the
     * image of a Mirage Walker, which has no sections.
     */
    z.object({
      type: z.literal("batter"),
      force,
      id: z.string(),
      zone: z.string(),
      section: z.string().optional(),
      attack: z.string(),
    }),
    z.object({
      type: z.literal("roll_initiative"),
      /** Who rolls (default: everyone without an Initiative yet). */
      ids: z.array(z.string()).optional(),
      /** Surprised combatants roll with Disadvantage. */
      surprised: z.array(z.string()).optional(),
      /** Identical monsters (same stat block) share one roll. */
      group: z.boolean().optional(),
    }),
    z.object({ type: z.literal("set_initiative"), id: z.string(), value: n }),
    /** Put tied combatants in the order the GM and players decide: every id, in order. */
    z.object({ type: z.literal("set_order"), ids: z.array(z.string()) }),
    z.object({ type: z.literal("start") }),
    /** `phase: end` only ends the turn. The next `next_turn` then goes on from there (P33). */
    z.object({ type: z.literal("next_turn"), phase: z.literal("end").optional() }),
    z.object({ type: z.literal("end") }),
    z.object({ type: z.literal("use"), force, id: z.string(), what: z.enum(ECONOMY) }),
    /**
     * Move `feet`, or to the square `to`, or along `path` (each square next to the one before,
     * ending at the destination). Each square costs 5 feet, 10 if it's Difficult Terrain (the
     * map's, a zone's, or a creature's space that isn't an ally's or a Tiny creature's); walls,
     * blocked squares and creatures that can't be passed through stop a step. `to` goes straight
     * (diagonals first) when nothing is in the way, else by the cheapest path around. Zones on
     * the way count: entering one, and damage for moving in it. Leaving an enemy's reach is
     * noted: it can make an Opportunity Attack (unless the mover Disengaged).
     */
    MoveActionSchema,
    /** Put a combatant on a square without spending movement (setup, a shove, a teleport). */
    z.object({
      type: z.literal("place"),
      id: z.string(),
      x: n,
      y: n,
      altitude: n.optional(),
    }),
    /** Make squares Difficult Terrain, blocked (can't be entered) or clear again (the GM's). */
    z.object({
      type: z.literal("set_terrain"),
      squares: z.array(z.object({ x: n, y: n })).min(1),
      kind: z.enum(["difficult", "blocked", "clear"]),
    }),
    /** Put up or take down a wall between grid corners `from` and `to` (the GM's). */
    z.object({
      type: z.literal("add_wall"),
      from: z.object({ x: n, y: n }),
      to: z.object({ x: n, y: n }),
    }),
    z.object({
      type: z.literal("remove_wall"),
      from: z.object({ x: n, y: n }),
      to: z.object({ x: n, y: n }),
    }),
    /** Put a point of interest on the map (the GM's); it starts hidden unless `revealed`. */
    z.object({
      type: z.literal("add_point"),
      at: z.object({ x: n, y: n }),
      title: z.string().min(1),
      kind: z.enum(POINT_KINDS).optional(),
      text: z.string().optional(),
      notes: z.string().optional(),
      revealed: z.boolean().optional(),
      dc: n.min(0).nullable().optional(),
      within: n.min(0).optional(),
    }),
    /** Change a point: move it, rewrite it, reveal or hide it (hiding clears `noticed_by`). */
    z.object({
      type: z.literal("update_point"),
      id: z.string(),
      at: z.object({ x: n, y: n }).optional(),
      title: z.string().min(1).optional(),
      kind: z.enum(POINT_KINDS).optional(),
      text: z.string().optional(),
      notes: z.string().optional(),
      revealed: z.boolean().optional(),
      dc: n.min(0).nullable().optional(),
      within: n.min(0).optional(),
    }),
    z.object({ type: z.literal("remove_point"), id: z.string() }),
    /** The group's travel pace outside a fight (`Encounter.pace`). */
    z.object({
      type: z.literal("set_exploration"),
      pace: z.enum(["fast", "normal", "slow"]).optional(),
    }),

    /**
     * The Dash action: uses the action, adds the combatant's Speed to this turn's movement.
     * `bonus_action: true` takes it as a Bonus Action instead (a feature that allows it: Cunning
     * Action), as for `disengage` and `dodge`.
     */
    z.object({
      type: z.literal("dash"),
      force,
      id: z.string(),
      /** Which of its speeds it adds (default: its Speed). */
      speed: z.enum(["walk", "climb", "fly", "swim", "burrow"]).optional(),
      bonus_action: z.boolean().optional(),
    }),
    /** Wild Shape (our addition): a Bonus Action for one of the forms it knows, or for its own. */
    z.object({ type: z.literal("shift"), force, id: z.string(), form: z.string().nullable() }),
    /** It comes down from a leap that was cut short, or from a High Jump (our addition). */
    z.object({ type: z.literal("land"), id: z.string() }),
    /** It is about to step there, over a Threshold (Fallen Spire; our addition). */
    z.object({
      type: z.literal("face"),
      id: z.string(),
      to: z.object({ x: z.int(), y: z.int(), altitude: z.int().optional() }),
    }),
    /** The Disengage action: its movement doesn't provoke Opportunity Attacks this turn. */
    z.object({
      type: z.literal("disengage"),
      force,
      id: z.string(),
      bonus_action: z.boolean().optional(),
    }),
    /**
     * The Dodge action: until the start of its next turn, attack rolls against it have
     * Disadvantage and it makes Dexterity saves with Advantage (not while Incapacitated or at
     * Speed 0).
     */
    z.object({
      type: z.literal("dodge"),
      force,
      id: z.string(),
      bonus_action: z.boolean().optional(),
    }),
    /**
     * The Help action: Advantage on an ally's next attack roll against `target` (an enemy), or,
     * with `skill` (one the helper is proficient in), on `target`'s (an ally's) next check with
     * it. Either expires at the start of the helper's next turn.
     */
    HelpActionSchema,
    /**
     * An Unarmed Strike to grapple or shove (in place of one attack, like `attack`): the target
     * saves (Strength or Dexterity: default the better) against 8 + Strength modifier + Proficiency
     * Bonus, or is Grappled (escape DC the same) or shoved (`push` 5 feet, or `prone`).
     */
    UnarmedActionSchema,
    /**
     * Escape a grapple or a spell's hold (Black Tentacles, Web): the action, a Strength (Athletics)
     * or Dexterity (Acrobatics) check (default the better; some allow only Athletics) against its
     * escape DC. `effect` picks the one when there are several.
     */
    z.object({
      type: z.literal("escape"),
      force,
      id: z.string(),
      skill: z.enum(["athletics", "acrobatics"]).optional(),
      effect: z.string().optional(),
      /** Another creature in reach that it frees instead (Ensnaring Strike; our addition). */
      target: z.string().optional(),
      /** With 5 feet of movement and no check (Freedom of Movement; P22). */
      slip: z.boolean().optional(),
    }),
    /** P22: a Magic action that ends the caster's own spell for something else (Dispel Evil and Good). */
    z.object({
      type: z.literal("invoke"),
      force,
      id: z.string(),
      spell: z.string(),
      use: z.enum(["break_enchantment", "dismissal"]),
      target: z.string(),
    }),
    /** P22: what the steed under a rider does on the rider's turn (Find Steed). */
    z.object({
      type: z.literal("steed"),
      force,
      id: z.string(),
      does: z.enum(["dash", "disengage", "dodge", "healing_touch", "fey_step", "fell_glare"]),
      target: z.string().optional(),
      to: z.object({ x: n, y: n }).optional(),
    }),
    /** An action that shakes a creature within 5 feet out of a spell (Sleep; our addition). */
    z.object({ type: z.literal("wake"), force, id: z.string(), target: z.string() }),
    /**
     * An action that ends what a monster's ability left on it or on a creature within 5 feet (an
     * infernal wound, burning, a stirge), with a check when the ability asks for one (P31; ours).
     */
    z.object({
      type: z.literal("undo"),
      force,
      id: z.string(),
      target: z.string().optional(),
      effect: z.string(),
    }),
    /** An action against a creature whose secret the actor knows (Weak Spot; P38). */
    z.object({ type: z.literal("weak_spot"), force, id: z.string(), target: z.string() }),
    /** An attack on what holds a creature (a web, a tentacle): one of its attacks (P31; ours). */
    z.object({
      type: z.literal("sever"),
      force,
      id: z.string(),
      effect: z.string(),
      attack: z.string(),
    }),
    /** Lets go of a creature it holds, or detaches itself for 5 feet of movement (P31; ours). */
    z.object({ type: z.literal("let_go"), force, id: z.string(), effect: z.string() }),
    /**
     * What a monster does without an attack roll or a save (`deed`; P31, ours): by the ability's
     * name, and where to, or whom.
     */
    z.object({
      type: z.literal("deed"),
      force,
      id: z.string(),
      /** Part of the legendary action it has begun, or the `wave` that comes last (P33). */
      legendary: z.boolean().optional(),
      wave: z.boolean().optional(),
      ability: z.string(),
      to: z.object({ x: n, y: n, altitude: n.min(0).optional() }).optional(),
      target: z.string().optional(),
      /** Whom it calls to act with a Reaction of its own (Take Them!; P38). */
      ally: z.string().optional(),
      /** The attack it calls for, or else a move (Command the Pack; P38). */
      attack: z.string().optional(),
      /** Part of its Multiattack: it takes no action of its own. */
      multiattack: z.boolean().optional(),
      /** The magic item of the target's, by its id (Nestle, Gnaw, Prank; P38). */
      item: z.string().optional(),
      /** The spell it gets a use of back (A Pinch of Dust; P38). */
      regains: z.string().optional(),
      /** The form it takes (Shape-Shift; P32). */
      form: z.string().optional(),
      /** Whom it takes along to the Ethereal Plane and back (Ethereal Stride; P32). */
      targets: z.array(z.string()).optional(),
      /** The trees it animates: the caller knows where they are (P32). */
      trees: z.array(z.object({ x: n, y: n })).optional(),
    }),
    /** Before a fight: `by` stores a spell of its own in a creature (Spell Storing; P32). */
    z.object({
      type: z.literal("store"),
      id: z.string(),
      by: z.string(),
      spell: z.string(),
      level: n.min(0).max(9),
    }),
    /** Before a fight: a Bard plants a verse with an ally, or an Earworm with somebody else. */
    z.object({
      type: z.literal("plant"),
      id: z.string(),
      target: z.string(),
      spell: z.string(),
      level: n.min(1).max(3),
      earworm: z.boolean().optional(),
    }),
    /** Before a fight: the spells that a Bard has lifted from others by then (Lifted Lines). */
    z.object({ type: z.literal("lift_lines"), id: z.string(), spells: z.array(z.string()) }),
    /**
     * Use a carried item on itself or a creature within 5 feet (our addition): a potion or a
     * Goodberry as a Bonus Action, a Healer's Kit with the Utilize action.
     */
    z.object({
      type: z.literal("use_item"),
      force,
      id: z.string(),
      item: z.string(),
      /** A power that switches one of the item's toggles on or off (Flame Tongue; our addition). */
      power: z.string().optional(),
      /** As a Bonus Action, with Fast Hands (our addition). */
      bonus_action: z.boolean().optional(),
      target: z.string().optional(),
      /** The condition it ends, when it can end one of several (Restoring Draught; P35). */
      condition: z.string().optional(),
      /** Where a thrown item bursts. */
      area: z.object({ point: z.object({ x: half, y: half }).optional() }).optional(),
    }),
    /**
     * A Bonus Action: a spell's force moves to `point` and attacks `target` (Spiritual Weapon;
     * our addition).
     */
    z.object({
      type: z.literal("strike"),
      force,
      id: z.string(),
      zone: z.string(),
      target: z.string(),
      point: z.object({ x: half, y: half }).optional(),
      /** What it does there, when it can do several things (Arcane Hand; P24). */
      word: z.string().optional(),
      element: z.enum(DAMAGE_TYPES).optional(),
    }),
    /** Right itself from Prone: half its Speed in movement. */
    z.object({ type: z.literal("stand"), force, id: z.string() }),
    /**
     * The Hide action: a DC 15 Dexterity (Stealth) check; on a success it's hidden (Invisible,
     * `hidden` holds the total). With positions it needs Three-Quarters or Total Cover from every
     * enemy, unless it's Heavily Obscured (`obscured: true`, the caller's to judge). It stops
     * being hidden when it makes an attack roll, casts a spell with a Verbal component, or is
     * found (`search`); `reveal` ends it for anything else (a sound).
     */
    z.object({
      type: z.literal("hide"),
      force,
      id: z.string(),
      bonus_action: z.boolean().optional(),
      obscured: z.boolean().optional(),
    }),
    z.object({ type: z.literal("reveal"), id: z.string() }),
    /**
     * The Search action: a Wisdom check (Perception by default); with Perception it finds the
     * hidden enemies (or the `target`) whose Stealth total it equals or beats, and notices the
     * hidden points of interest it could see (SRD "Finding Hidden Objects": within the point's
     * range, in sight) whose DC it equals or beats. Outside a fight it takes no action, and the
     * travel pace applies (Fast: Disadvantage, Slow: Advantage).
     */
    z.object({
      type: z.literal("search"),
      force,
      id: z.string(),
      skill: z.enum(["perception", "insight", "medicine", "survival"]).optional(),
      target: z.string().optional(),
      dc: n.optional(),
    }),
    /** The Study action: an Intelligence check (Arcana, History, Investigation, Nature, Religion). */
    z.object({
      type: z.literal("study"),
      force,
      id: z.string(),
      skill: z.enum(["arcana", "history", "investigation", "nature", "religion"]).optional(),
      dc: n.optional(),
      /** Our addition: the image it examines (a zone), or whose phantasm of its own. */
      zone: z.string().optional(),
      phantasm: z.string().optional(),
    }),
    /**
     * The Influence action: a Charisma (Deception, Intimidation, Performance, Persuasion) or Wisdom
     * (Animal Handling) check; against a monster `target`, the DC defaults to 15 or its
     * Intelligence score, whichever is higher.
     */
    z.object({
      type: z.literal("influence"),
      force,
      id: z.string(),
      skill: z.enum(["deception", "intimidation", "performance", "persuasion", "animal-handling"]),
      target: z.string().optional(),
      dc: n.optional(),
    }),
    /**
     * The Utilize action: use an object that needs an action (`what`, for the notes).
     * `bonus_action`: with Fast Hands (our addition).
     */
    z.object({
      type: z.literal("utilize"),
      force,
      id: z.string(),
      what: z.string().optional(),
      bonus_action: z.boolean().optional(),
    }),
    /**
     * The Ready action: `trigger` (the caller watches for it) and the action to take then with the
     * reaction (`action`: an attack, an Unarmed Strike, a spell with a casting time of an action, a
     * move up to its Speed, Help). A readied spell is cast now (slot spent) and held with
     * Concentration; it's lost if Concentration ends. Lasts until the start of its next turn.
     */
    z.object({
      type: z.literal("ready"),
      force,
      id: z.string(),
      trigger: z.string(),
      action: ReadiedActionSchema,
    }),
    /** Take the readied action now, with the reaction (the trigger happened). */
    z.object({
      type: z.literal("release"),
      force,
      id: z.string(),
      /** What is only known at the trigger, in place of what was readied (our addition). */
      with: z
        .strictObject({
          target: z.string().optional(),
          targets: z.array(z.string()).optional(),
          area: PlacementSchema.optional(),
          word: z.string().optional(),
          condition: z.string().optional(),
          /** Another attack of the same Multiattack. */
          attack: z.string().optional(),
          thrown: z.boolean().optional(),
          riders: z.array(z.object({ rider: z.string(), type: z.string().optional() })).optional(),
        })
        .optional(),
      /** More attacks of the same Reaction can follow: a readied Multiattack (our addition). */
      onward: z.boolean().optional(),
    }),
    /**
     * Apply play actions to a combatant (what `makeAttack`, `castSpell` and `useSaveAction` return):
     * a character's go to its state; a monster supports damage, heal, set_temp_hp and conditions.
     */
    z.object({
      type: z.literal("effects"),
      id: z.string(),
      actions: z.array(PlayActionSchema),
      /** Who caused them: a condition added here becomes a timed effect when a duration is given. */
      source: z.string().optional(),
      /** `N` rounds (ends at the start of the source's turn, or the target's), or… */
      rounds: n.min(1).optional(),
      /** …until the start or end of someone's next turn (default: the source's). */
      until: z.object({ at: z.enum(["start", "end"]), of: z.string().optional() }).optional(),
      /** The conditions end when the source's Concentration on `label` ends. */
      concentration: z.boolean().optional(),
      label: z.string().optional(),
      /** A grapple from `source` (a stat block's "escape DC 13"): `escape` checks against it. */
      escape_dc: n.optional(),
    }),
    z.object({ type: z.literal("end_effect"), effect: z.string() }),
    /**
     * Change a creature's rolls, AC or Speed for a while (`ModifierSchema`; our addition), for
     * rules the engine doesn't run itself. Without a duration it needs `concentration`. A new one
     * with the same `label` from the same source takes the place of the old one.
     */
    z.object({
      type: z.literal("modify"),
      id: z.string(),
      source: z.string(),
      label: z.string(),
      modifiers: z.array(ModifierSchema).min(1),
      rounds: n.min(1).optional(),
      until: z.object({ at: z.enum(["start", "end"]), of: z.string().optional() }).optional(),
      concentration: z.boolean().optional(),
    }),
    /**
     * One attack with an attack line (`makeAttack`), applied to the target. The first attack of a
     * turn uses the action (Extra Attack allows more); `reaction: true` uses the reaction instead
     * (`opportunity: true`: an Opportunity Attack, melee only, refused against a Disengaged
     * target). `light_extra: true` is the Light property's extra attack: a Bonus Action after
     * attacking with a Light weapon in the Attack action, with a different Light weapon, without a
     * positive ability modifier on damage (with a Nick weapon: part of the Attack action), once per
     * turn. `cleave: true` is the Cleave mastery's attack against a second creature after a hit.
     * The weapon's mastery property applies unless `mastery: false`. Once-per-turn riders are
     * enforced; an attack roll extends Rage; Help against the target is used up.
     */
    AttackActionSchema,
    /**
     * A character's feature used in a turn (`sheet.actions`, by key or name): its economy and
     * resource are spent, then it heals, gives an additional action (Action Surge), takes
     * standard actions (Patient Defense), grants attacks (Flurry of Blows), forces a save after a
     * hit (Stunning Strike), or gives a Bardic Inspiration die. `amount` for a pool (Lay on Hands).
     */
    z.object({
      type: z.literal("feature"),
      force,
      id: z.string(),
      feature: z.string(),
      target: z.string().optional(),
      /** The creatures a feature that affects several takes (Turn Undead). */
      targets: z.array(z.string()).optional(),
      amount: n.min(1).optional(),
      /** Where it takes someone, or the middle of a spell it moves (P53; our addition). */
      to: z.object({ x: half, y: half, altitude: n.min(0).optional() }).optional(),
      /** The straight line of a Threshold, from corner to corner (Fallen Spire; our addition). */
      line: z.object({ from: square, to: square }).optional(),
      /** The verse of a First Song; `target` is who The Wild Comes In heals (our addition). */
      verse: z.enum(VERSES).optional(),
      /** The spell slot level a slot exchange expends or creates (Font of Magic). */
      level: n.min(1).max(9).optional(),
      /** The square a feature's Cone or Line is aimed toward (Breath Weapon; our addition). */
      area: z
        .object({
          /** The middle of a feature's Sphere (Land's Aid). */
          point: z.object({ x: half, y: half }).optional(),
          toward: z.object({ x: n, y: n }).optional(),
        })
        .optional(),
      /** Creatures in the Sphere that its user leaves out (Land's Aid). */
      unaffected: z.array(z.string()).optional(),
      /** Hit Points for each creature, by id (Preserve Life). */
      shares: z.record(z.string(), n.min(1)).optional(),
      /** The damage type, for a feature that offers a choice (Divine Spark). */
      damage_type: z.enum(DAMAGE_TYPES).optional(),
      /** The weapon it goes on (Sacred Weapon), and the conditions it ends (Restoring Touch; P22). */
      weapon: z.string().optional(),
      cures: z.array(z.string()).optional(),
      /** The creatures a feature brings, or the spell it casts brings (`SummonRequest`). */
      summon: SummonRequestSchema.optional(),
      /** It spends the feature's `fate` instead of the Reaction (our addition). */
      fate: z.boolean().optional(),
      /** The recipe that the brew `item` turns into, and its kind (Master of the Cauldron; P36). */
      becomes: z.string().optional(),
      variant: z.string().optional(),
      // P26: Pact of the Blade (`item`), Eldritch Smite (`prone`), Lifedrinker (`heal`), Pact of the Chain / Chain Master (`attack`, `familiar`).
      item: z.string().optional(),
      prone: z.boolean().optional(),
      heal: z.boolean().optional(),
      attack: z.string().optional(),
      familiar: z.string().optional(),
      /** The familiar or mephit that a witch commands with it (Witch 2.0; our addition). */
      commands: z.string().optional(),
    }),
    /** A saving throw effect (a monster's breath weapon) against targets; uses the action. */
    SaveActionSchema,
    /**
     * Cast a catalog spell (`castSpell`): uses the action, Bonus Action or reaction its casting
     * time says, spends the slot, applies the effects; a Concentration spell's conditions last
     * while the caster concentrates, up to its duration. A monster casts it through the action
     * that lists it (`via` when several do): that action's section decides the economy, its level
     * is fixed, and daily uses and Recharge are counted.
     */
    CastActionSchema,
    /**
     * Creatures save against a zone (when positions don't tell who enters it or ends its turn
     * there); each saves once per turn when the spell says so.
     */
    z.object({
      type: z.literal("zone_save"),
      zone: z.string(),
      targets: z.array(z.string()),
    }),
    /**
     * Move a zone's point (Moonbeam's Magic action, Cloudkill drifting): the creatures it moves
     * onto save. The action it takes is the caller's.
     */
    z.object({
      type: z.literal("move_zone"),
      zone: z.string(),
      /** Its caster, who takes a Magic action for it (Moonbeam). Without one, a free correction. */
      id: z.string().optional(),
      point: z.object({ x: half, y: half }),
      /** The creature whose space it's moved into, for a zone that rams (Flaming Sphere). */
      onto: z.string().optional(),
    }),
    z.object({ type: z.literal("end_zone"), zone: z.string() }),
    /** Our addition: a Magic action to pull a planted rod from the ground (Rod of Alertness; P46). */
    z.object({ type: z.literal("pull_up"), force, id: z.string(), zone: z.string() }),
    /**
     * Our addition: something done with the lamp of a Lampbearer, or with the flame lit from it. Its
     * bearer sets it down in the square `to`, takes it up again, shutters or opens it, and an enemy
     * smothers it.
     */
    z.object({
      type: z.literal("lamp"),
      force,
      id: z.string(),
      lamp: z.string(),
      does: z.enum(["set", "take", "shutter", "open", "smother"]),
      to: z.object({ x: z.int(), y: z.int() }).optional(),
    }),
    /**
     * Move a Hunter's Mark or Hex to a new creature (a Bonus Action), once its target dropped to 0
     * Hit Points; `spell` picks the mark when the caster has several.
     */
    z.object({
      type: z.literal("move_mark"),
      id: z.string(),
      target: z.string(),
      spell: z.string().optional(),
    }),
    /** P26: Compulsion (SRD p. 117) — after moving in the designated direction, target repeats the Wisdom save. */
    z.object({
      type: z.literal("compulsion_save"),
      id: z.string(),
    }),
    /**
     * An ability check, with a skill or not, or a saving throw (`save`), against a DC or not. Uses
     * no action by itself; a save applies nothing (the table does).
     */
    z.object({
      type: z.literal("check"),
      id: z.string(),
      skill: z.enum(SKILLS).optional(),
      ability: z.enum(ABILITIES).optional(),
      save: z.enum(ABILITIES).optional(),
      dc: n.optional(),
      mode: z.enum(["normal", "advantage", "disadvantage"]).optional(),
    }),
    /** Extend Rage this turn some other way (forcing a saving throw). */
    z.object({ type: z.literal("extend"), id: z.string() }),
    /**
     * Roll by hand (`rollByHand`), a free roll: the actor's dice for `what`, and nothing else. No
     * target, no action economy, no turn, nothing spent, no outcome (the table applies it with
     * `effects`). The result is a `DeclaredResult` with what it costs and whether each cost can be
     * paid now; `spend` pays them.
     */
    z.object({ type: z.literal("roll"), id: z.string(), what: RollWhatSchema }),
    /**
     * Pay a roll's costs (`DeclaredResult.costs`): spell slots, Concentration and feature uses on
     * the character's state, a monster's daily uses and Recharge. Refused when one can't be paid
     * (`force` pays what it can).
     */
    z.object({ type: z.literal("spend"), force, id: z.string(), costs: z.array(RollCostSchema) }),
    /**
     * A legendary action, taken right after another creature's turn: an attack (`target`, and
     * `attack` when it offers a choice), a saving throw effect (`targets`), another action it uses,
     * or text. Uses per round come back at the start of the monster's turn.
     */
    z.object({
      type: z.literal("legendary"),
      force,
      id: z.string(),
      action: z.string(),
      /**
       * It only begins: the use is spent. What it does follows as actions of their own with
       * `legendary`, in the order of its text, and its moves with `apart` (P33, our addition).
       */
      begins: z.boolean().optional(),
      target: z.string().optional(),
      targets: z.array(z.string()).optional(),
      /** An area spell or effect: its point (Sphere, Cube) or the square it's aimed toward (Cone,
       * Line); its targets are the positioned creatures in it. */
      area: z
        .object({
          point: z.object({ x: half, y: half }).optional(),
          toward: z.object({ x: n, y: n }).optional(),
        })
        .optional(),
      attack: z.string().optional(),
      mode: z.enum(["normal", "advantage", "disadvantage"]).optional(),
      within_5ft: z.boolean().optional(),
    }),
  ])
  .meta({ id: "EncounterAction" });
export type EncounterAction = z.infer<typeof EncounterActionSchema>;

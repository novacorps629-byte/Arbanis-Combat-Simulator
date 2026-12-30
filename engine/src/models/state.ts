/**
 * Play state: what changes at the table, kept apart from the build (the character's
 * characteristics). A state belongs to one build and is checked against it; changing the build
 * (a level-up, an override edit) doesn't touch the state, and `reconcileState` fixes up anything
 * that no longer fits.
 */

import { z } from "zod";
import { ABILITIES } from "./content";
import { DocumentVersionSchema } from "./version";

export const ItemInstanceSchema = z.object({
  /** Stable id within this state's inventory (`i1`, `i2`…). */
  id: z.string(),
  /** A catalog item: a weapon, armor, gear, tool, or magic item id. */
  item: z.string(),
  /** For a magic item made from a mundane one (Weapon, +1): which one (`longsword`). */
  base: z.string().nullable().default(null),
  /** For a magic item with kinds (Ring of Resistance): which one (`fire`). */
  variant: z.string().nullable().default(null),
  qty: z.int().min(1).default(1),
  /** Worn or held. */
  equipped: z.boolean().default(false),
  attuned: z.boolean().default(false),
  charges_spent: z.int().min(0).default(0),
  /** Uses spent of its powers with a limit, by the power's id or its `shares` (our addition). */
  powers_spent: z.record(z.string(), z.int().min(1)).optional(),
  /** A spell made it, and it disappears with the next Long Rest (Goodberry; our addition). */
  expires: z.boolean().optional(),
  /** Nobody holds it: it is planted in the ground, or has become a snake (P46; our addition). */
  away: z.boolean().optional(),
  /** Its magic doesn't work for now (Gnaw, P38; our addition). */
  gnawed: z.boolean().optional(),
  /** Knots its owner has tied in its cord (the Warden's Knotted Spear; our addition). */
  knots: z.int().min(1).optional(),
  notes: z.string().default(""),
});
export type ItemInstance = z.infer<typeof ItemInstanceSchema>;

/**
 * What a Warlock of the Ledger-Keeper owes (our addition): one loan with its interest die, `called`
 * in or not, or the outstanding `balance` of an account in Hit Points. `waits`: its borrower died with
 * the loan open. `saved`: whom A Reprieve was for, when that was somebody else.
 */
export const DebtSchema = z.object({
  loan: z
    .object({
      kind: z.enum(["blow", "word", "spell", "reprieve"]),
      die: z.int().min(1).max(6),
      called: z.boolean().optional(),
      waits: z.boolean().optional(),
      saved: z.string().optional(),
    })
    .optional(),
  balance: z.int().min(1).optional(),
});
export type Debt = z.infer<typeof DebtSchema>;

/** The spells that give someone another form (our addition). */
export const SPELL_SHAPES = z.enum(["polymorph", "shapechange", "true-polymorph", "animal-shapes"]);
const SHAPE_SOURCES = z.enum(["wild-shape", ...SPELL_SHAPES.options]);
export type ShapeSource = z.infer<typeof SHAPE_SOURCES>;

export const CURRENCIES = ["cp", "sp", "ep", "gp", "pp"] as const;
export type Currency = (typeof CURRENCIES)[number];

export const CharacterStateSchema = z.object({
  /** The document format (`DOCUMENT_VERSION`); missing means 1. */
  version: DocumentVersionSchema,
  hp: z
    .object({
      /** Current Hit Points; `null` means at the maximum (it follows the maximum if it changes). */
      current: z.int().min(0).nullable().default(null),
      temp: z.int().min(0).default(0),
    })
    .prefault({}),
  /** Spent Hit Point Dice by die size: `{ "10": 2 }`. */
  hit_dice_spent: z.record(z.string(), z.int().min(0)).default({}),
  death_saves: z
    .object({
      successes: z.int().min(0).max(3).default(0),
      failures: z.int().min(0).max(3).default(0),
    })
    .prefault({}),
  stable: z.boolean().default(false),
  dead: z.boolean().default(false),
  exhaustion: z.int().min(0).max(6).default(0),
  /** What is drained of the Hit Point maximum and of ability scores (P31, our addition). */
  max_hp_lost: z.int().min(0).optional(),
  ability_lost: z.partialRecord(z.enum(ABILITIES), z.int().min(0)).optional(),
  /** A wound that rests don't heal until a Medicine check of this DC treats it (P38, our addition). */
  open_wound: z.object({ name: z.string(), dc: z.int().min(1) }).optional(),
  /** What it owes the Ledger-Keeper (the Ledger-Keeper Patron; our addition). */
  debt: DebtSchema.optional(),
  /** Condition ids (Exhaustion is `exhaustion`, above). */
  conditions: z.array(z.string()).default([]),
  /** The spell or effect you're concentrating on. */
  concentration: z.string().nullable().default(null),
  /** Toggles switched on (`barbarian:rage`): their grants apply while active. */
  active: z.array(z.string()).default([]),
  heroic_inspiration: z.boolean().default(false),
  /** Spells on you that last for hours, until a Long Rest (Mage Armor, Aid; our addition). */
  lasting: z
    .array(
      z.object({
        spell: z.string(),
        slot_level: z.int().min(1).max(9),
        /** What its dice gave (Heroes' Feast; P27). */
        rolled: z.int().optional(),
      }),
    )
    .default([]),
  /** The Beast's form it has now, and what gave it (Wild Shape, Polymorph; our addition). */
  shape: z.object({ form: z.string(), source: SHAPE_SOURCES }).nullable().optional(),
  /** Spent spell slots per spell level: `[1, 0, 2]`. */
  spell_slots_spent: z.array(z.int().min(0)).default([]),
  /**
   * Spell slots created per spell level (Font of Magic), on top of the build's: they count as
   * slots until a Long Rest, when they vanish.
   */
  spell_slots_created: z.array(z.int().min(0)).default([]),
  /**
   * How many of the spent slots per level are committed to a Planted Verse (College of the Cant, our
   * addition): "you can't regain a committed slot".
   */
  spell_slots_committed: z.array(z.int().min(0)).optional(),
  pact_slots_spent: z.int().min(0).default(0),
  /** Spent uses of limited features by key (`barbarian:rage`). */
  uses_spent: z.record(z.string(), z.int().min(0)).default({}),
  /** Uses that come back only after more than one Long Rest, and how many still (a Wish; P22). */
  uses_owed: z.record(z.string(), z.int().min(1)).optional(),
  /** What Withering takes off its Hit Point maximum until that use comes back (P35). */
  withered: z.int().min(1).optional(),
  /** A Prayer of Healing has helped it since its last Long Rest, and can't again (P22). */
  prayed_for: z.boolean().optional(),
  /** Pact of the Blade's bonded weapon (SRD p. 74; P26): a conjured weapon id, or a carried magic item id. */
  pact_weapon: z
    .object({ weapon: z.string(), item: z.string().nullable().default(null) })
    .nullable()
    .optional(),
  /** The marks of a Barbarian of the Inked Debt (our addition). */
  inked: z.int().min(1).optional(),
  /** The foretelling rolls it has left from its last Long Rest (P37). */
  foretold: z.array(z.int().min(1).max(20)).optional(),
  /**
   * Today's picks for choices you can change after a rest (Cleric prepared spells, Weapon
   * Mastery…), by choice key. They replace the build's starting picks while playing.
   */
  choices: z.record(z.string(), z.array(z.string())).default({}),
  inventory: z.array(ItemInstanceSchema).default([]),
  currency: z
    .object({
      cp: z.int().min(0).default(0),
      sp: z.int().min(0).default(0),
      ep: z.int().min(0).default(0),
      gp: z.int().min(0).default(0),
      pp: z.int().min(0).default(0),
    })
    .prefault({}),
  /** Next inventory id number. */
  next_item: z.int().min(1).default(1),
  /**
   * Whether the build's starting equipment and gold are in the inventory (`createState` on a
   * finished build, or the `take_starting_equipment` action later). Missing in states saved
   * before it existed: `parseState` reads them as taken when the inventory or the purse isn't
   * empty (see `startingEquipmentTaken`).
   */
  starting_equipment: z.boolean().optional(),
});
export type CharacterState = z.infer<typeof CharacterStateSchema>;

/** Parse a state, e.g. one loaded from JSON. Throws a `ZodError` if invalid. */
export function parseState(input: unknown): CharacterState {
  const state = CharacterStateSchema.parse(input);
  return { ...state, starting_equipment: startingEquipmentTaken(state) };
}

/**
 * Whether the starting equipment was taken. A state from before `starting_equipment` existed
 * has it if anything is in the inventory or the purse (`createState` always put it there).
 */
export function startingEquipmentTaken(state: CharacterState): boolean {
  return (
    state.starting_equipment ??
    (state.inventory.length > 0 || Object.values(state.currency).some((n) => n > 0))
  );
}

/** Maximum number of magic items a creature can be attuned to (SRD Rules Glossary). */
export const MAX_ATTUNED = 3;

const n = z.int();
const id = z.string();

/**
 * Everything that can happen to a character in play, as plain JSON. `applyAction` checks each
 * one against the build and the rules.
 */
export const PlayActionSchema = z
  .discriminatedUnion("type", [
    z.object({
      type: z.literal("damage"),
      /** One amount of one type… */
      amount: n.min(0).optional(),
      damage_type: z.string().optional(),
      /** …or several, each adjusted for its own type (a Flame Tongue hit: slashing and fire). */
      instances: z
        .array(
          z.object({
            amount: n.min(0),
            type: z.string().nullable().optional(),
            /** What something else lends it for a while (Warding Bond; P22). */
            lent: z.enum(["resistance", "immunity"]).optional(),
            /** Overcome Defenses (our addition). */
            ignores_resistance: z.boolean().optional(),
            /** Overchannel (our addition). */
            unstoppable: z.boolean().optional(),
          }),
        )
        .optional(),
      /** Resistances and Immunities it has just now, besides its own (our addition). */
      resistances: z.array(z.string()).optional(),
      immunities: z.array(z.string()).optional(),
      critical: z.boolean().optional(),
    }),
    z.object({ type: z.literal("heal"), amount: n.min(0) }),
    z.object({ type: z.literal("set_hp"), current: n.min(0) }),
    z.object({ type: z.literal("set_temp_hp"), amount: n.min(0), replace: z.boolean().optional() }),
    /** Omit `roll` to roll the d20. `bonus`: what lasts on its saves adds (Bless, Bane). */
    z.object({
      type: z.literal("death_save"),
      roll: n.min(1).max(20).optional(),
      /** The dice `roll` came from, for the log (our addition). */
      dice: z.array(n).optional(),
      bonus: n.optional(),
      /** With Advantage, from something that lasts (Beacon of Hope; P22). */
      advantage: z.boolean().optional(),
    }),
    z.object({ type: z.literal("stabilize") }),
    /** Hit Point Dice to spend, one entry per die; omit `roll` to roll it. */
    z.object({
      type: z.literal("short_rest"),
      hit_dice: z.array(z.object({ die: n, roll: n.min(1).optional() })).optional(),
      /** The levels of the spell slots Arcane Recovery gives back (our addition). */
      recover_slots: z.array(n.min(1).max(9)).optional(),
      /** Sorcerous Restoration is used at the end of it (our addition). */
      recover_points: z.boolean().optional(),
    }),
    z.object({ type: z.literal("long_rest") }),
    z.object({ type: z.literal("spend_slot"), level: n.min(1).max(9) }),
    z.object({ type: z.literal("restore_slot"), level: n.min(1).max(9) }),
    z.object({ type: z.literal("spend_pact_slot") }),
    z.object({ type: z.literal("restore_pact_slot") }),
    /** A limited-use feature by its key (see the play sheet's `uses`). */
    z.object({
      type: z.literal("use"),
      key: z.string(),
      amount: n.min(1).optional(),
      /** Its uses only come back after this many Long Rests (a Wish; P22). */
      long_rests: n.min(1).optional(),
    }),
    z.object({ type: z.literal("restore_use"), key: z.string(), amount: n.min(1).optional() }),
    /**
     * Use a feature (`sheet.actions`: `fighter:second-wind`): spends its resource (`amount` for a
     * pool like Lay on Hands) and, for one that heals you (Second Wind), rolls and heals. Its other
     * effects need an encounter (`feature`).
     */
    z.object({
      type: z.literal("use_feature"),
      key: z.string(),
      amount: n.min(1).optional(),
      /** The spell slot level a slot exchange expends or creates (Font of Magic). */
      level: n.min(1).max(9).optional(),
      /** Spend its uses only: what it heals is the table's (manual play). */
      manual: z.boolean().optional(),
    }),
    z.object({ type: z.literal("add_condition"), condition: id }),
    z.object({ type: z.literal("remove_condition"), condition: id }),
    z.object({ type: z.literal("set_exhaustion"), level: n.min(0).max(6) }),
    // Our additions (P31): the Hit Point maximum, or an ability score, goes down until a Long Rest.
    z.object({ type: z.literal("drain"), amount: n.min(0) }),
    /** `null`: it has been treated (Gray Wound; P38). */
    z.object({
      type: z.literal("set_open_wound"),
      wound: z.object({ name: z.string(), dc: n.min(1) }).nullable(),
    }),
    /** The levels of the spent slots that its planted verses hold now (College of the Cant). */
    z.object({ type: z.literal("commit_slots"), levels: z.array(n.min(1).max(9)) }),
    /** The marks it has now (Path of the Inked Debt). */
    z.object({ type: z.literal("set_inked"), amount: n.min(0) }),
    /** `null`: nothing is owed (the Ledger-Keeper Patron). */
    z.object({ type: z.literal("set_debt"), debt: DebtSchema.nullable() }),
    z.object({ type: z.literal("make_whole"), what: z.enum(["max_hp", "ability_score"]) }),
    z.object({ type: z.literal("weaken"), ability: z.enum(ABILITIES), amount: n.min(0) }),
    z.object({ type: z.literal("set_concentration"), spell: z.string().nullable() }),
    z.object({ type: z.literal("set_inspiration"), value: z.boolean() }),
    /** A spell that lasts for hours starts or ends on you (Mage Armor, Aid; our addition). */
    z.object({
      type: z.literal("add_lasting"),
      spell: id,
      slot_level: n.min(1).max(9),
      rolled: n.min(1).optional(),
      /** It works again after an Antimagic Field, and gives no Hit Points anew. */
      back: z.boolean().optional(),
    }),
    z.object({ type: z.literal("remove_lasting"), spell: id }),
    /** Prayer of Healing: Hit Points and a Short Rest's benefits, once until a Long Rest (P22). */
    z.object({ type: z.literal("prayed_for") }),
    z.object({ type: z.literal("wither"), amount: n.min(1) }),
    /** Foretelling rolls are rolled anew, or one of them is used up (P37). */
    z.object({ type: z.literal("foretell") }),
    z.object({ type: z.literal("use_foretold"), d20: n.min(1).max(20) }),
    /** It takes a Beast's form, with its Temporary Hit Points, or its own again (our additions). */
    z.object({
      type: z.literal("take_shape"),
      form: id,
      source: SHAPE_SOURCES,
      /** The second form of the same spell brings no new Temporary Hit Points (Shapechange; P27). */
      again: z.boolean().optional(),
    }),
    z.object({ type: z.literal("leave_shape") }),
    /** A dead character is alive again, with this many Hit Points (Revivify; our addition). */
    z.object({ type: z.literal("revive"), hp: n.min(1) }),
    /** Pact of the Blade (SRD p. 74; P26): conjure or bond a pact weapon, or end the bond (`null`). */
    z.object({
      type: z.literal("set_pact_weapon"),
      weapon: id.nullable(),
      item: id.nullable().optional(),
    }),
    /** Lifedrinker (SRD p. 73; P26): expend one Hit Point Die to roll it and regain Hit Points. */
    z.object({
      type: z.literal("spend_hit_die"),
      die: n.min(4).max(12).optional(),
      /** It is rolled already, and heals by an action of its own (Lampbearer; our addition). */
      rolled: z.boolean().optional(),
    }),
    /** Switch a toggle on (spending its use) or off: `barbarian:rage`. */
    z.object({ type: z.literal("activate"), key: z.string() }),
    z.object({ type: z.literal("deactivate"), key: z.string() }),
    /** Today's picks for a choice you can change after a rest (prepared spells…). */
    z.object({ type: z.literal("set_choice"), key: z.string(), values: z.array(id) }),
    /** Go back to the build's picks. */
    z.object({ type: z.literal("reset_choice"), key: z.string() }),
    z.object({
      type: z.literal("add_item"),
      item: id,
      /** It disappears with the next Long Rest (our addition). */
      expires: z.boolean().optional(),
      qty: n.min(1).optional(),
      base: id.optional(),
      variant: id.optional(),
    }),
    z.object({ type: z.literal("remove_item"), id, qty: n.min(1).optional() }),
    /**
     * Put the build's starting equipment (worn armor and Shield equipped) and gold in the
     * inventory, once: for a state made before the build had its equipment.
     */
    z.object({ type: z.literal("take_starting_equipment") }),
    z.object({ type: z.literal("equip"), id, equipped: z.boolean() }),
    z.object({ type: z.literal("attune"), id, attuned: z.boolean() }),
    /** Drink a potion, spend a charge… `roll` overrides the healing roll. */
    z.object({
      type: z.literal("use_item"),
      id,
      roll: n.min(0).optional(),
      /** Only take it from the inventory: what it does is applied elsewhere (our addition). */
      spend_only: z.boolean().optional(),
    }),
    z.object({ type: z.literal("set_charges"), id, spent: n.min(0) }),
    /** The item leaves its holder's hands, or is back in them (our addition, P46). */
    z.object({ type: z.literal("set_away"), id, away: z.boolean() }),
    /** The item's magic stops working for now, or works again (our addition, P38). */
    z.object({ type: z.literal("set_gnawed"), id, gnawed: z.boolean() }),
    /** How many knots are in the item's cord (our addition). */
    z.object({ type: z.literal("set_knots"), id, knots: n.min(0) }),
    /** Pays for a magic item's power: `charges` of it, a use, or the item itself (our addition). */
    z.object({
      type: z.literal("spend_power"),
      id,
      power: z.string().optional(),
      charges: n.min(0).optional(),
    }),
    /**
     * Buy an item at its price (`qty` times its bundle: 20 Arrows for 1 GP), paying from the coins
     * with change; `price` overrides it (`"40 GP"`: a deal, or an item without a listed price).
     */
    z.object({
      type: z.literal("buy"),
      item: id,
      qty: n.min(1).optional(),
      price: z.string().optional(),
      base: id.optional(),
      variant: id.optional(),
    }),
    /** Sell an inventory entry (or `qty` of it) for half its price (SRD "Selling Equipment"). */
    z.object({
      type: z.literal("sell"),
      id,
      qty: n.min(1).optional(),
      price: z.string().optional(),
    }),
    z.object({
      type: z.literal("adjust_currency"),
      changes: z.partialRecord(z.enum(CURRENCIES), n),
    }),
  ])
  .meta({ id: "PlayAction" });
export type PlayAction = z.infer<typeof PlayActionSchema>;

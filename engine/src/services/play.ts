/**
 * Play: the character at the table. A `CharacterState` records what changes during play (HP,
 * spent slots and uses, conditions, inventory, today's prepared spells…); the build stays the
 * character's characteristics. Every change is an action applied by `applyAction`, which checks
 * it against the rules and the build, like the builder's setters do for the build.
 *
 * Actions are plain JSON (`{ type: "damage", amount: 7, damage_type: "fire" }`), so they can be
 * sent over HTTP, logged, replayed, or synced between players.
 */

import { type Catalog, lookup } from "../content/catalog";
import type { CharacterBuild } from "../models/build";
import type { ConditionDef, ItemPower, MagicItemDef } from "../models/content";
import type { Message } from "../models/messages";
import type { OptionReason } from "../models/options";
import {
  type CharacterState,
  CURRENCIES,
  type ItemInstance,
  type PlayAction,
  parseState,
  startingEquipmentTaken,
} from "../models/state";
import { type Resolution, resolve } from "../rules/build-resolution";
import { choiceIssues } from "../rules/build-validation";
import {
  type Combatant,
  combatantFromMonster,
  conditionRolls,
  type D20TestRequest,
  type D20TestResult,
  deathSaveModifiers,
  type RollMode,
  rollD20Test,
} from "../rules/combatant";
import { coinsFor, formatCp, pay, priceInCp, purseValue } from "../rules/currency";
import { type Defenses, isBloodied, rollDamage, takeDamage } from "../rules/damage";
import { roll } from "../rules/dice";
import { spaceForSize } from "../rules/grid";
import { message, texts, toMessage } from "../rules/messages";
import { mathRng, type Rng } from "../rules/rng";
import { animalSheet, polymorphSheet, shapechangeSheet, wildShapeSheet } from "../rules/shapes";
import {
  type CarriedItem,
  computeSheet,
  type DerivedSheet,
  type FeatureActionLine,
  type PlayContext,
  poolOf,
  type SpellLine,
} from "../rules/sheet";
import { BuildError, setChoice } from "./builder";
import { optionReason } from "./refusals";

export class PlayError extends Error {
  override name = "PlayError";
  readonly messages: readonly string[];
  /** The same as `messages`, as data to translate: a code, its parameters and the English text. */
  readonly details: readonly Message[];

  constructor(messages: readonly (Message | string)[]) {
    const details = messages.map(toMessage);
    super(texts(details).join("; "));
    this.details = details;
    this.messages = texts(details);
  }
}

export interface PlayResult {
  readonly state: CharacterState;
  /** What happened, for the player to read ("Concentration: Constitution save, DC 10"). */
  readonly notes: readonly string[];
  /** The same as `notes`, as data to translate: a code, its parameters and the English text. */
  readonly messages: readonly Message[];
}

// --- the sheet in play --------------------------------------------------------------------

export interface PlaySheet extends DerivedSheet {
  /** The spells it can cast, with the slots each can be cast with now. */
  readonly spells: readonly PlaySpellLine[];
  readonly play: {
    readonly hp: {
      readonly current: number;
      readonly max: number;
      readonly temp: number;
      /** At half the maximum or fewer, 0 included (`isBloodied`); Temporary Hit Points don't count. */
      readonly bloodied: boolean;
    };
    readonly dying: boolean;
    readonly stable: boolean;
    readonly dead: boolean;
    /** The marks of a Barbarian of the Inked Debt. */
    readonly inked: number;
    readonly death_saves: { readonly successes: number; readonly failures: number };
    readonly hit_dice: readonly { die: number; total: number; spent: number }[];
    readonly exhaustion: number;
    /** Active conditions, including implied ones (Unconscious → Incapacitated, Prone). */
    readonly conditions: readonly {
      id: string;
      name: string;
      description: string;
      implied: boolean;
    }[];
    readonly concentration: string | null;
    readonly heroic_inspiration: boolean;
    /** `committed`: how many of the spent ones can't be regained yet (Planted Verse; our addition). */
    readonly spell_slots: readonly {
      level: number;
      total: number;
      spent: number;
      committed?: number;
    }[];
    readonly pact_magic: {
      readonly slots: number;
      readonly slot_level: number;
      readonly spent: number;
    } | null;
    readonly uses: readonly {
      key: string;
      name: string;
      max: number;
      spent: number;
      recharge: "short" | "long";
    }[];
    readonly inventory: readonly {
      id: string;
      item: string;
      name: string;
      category: string;
      qty: number;
      equipped: boolean;
      attuned: boolean;
      requires_attunement: boolean;
      active: boolean;
      charges: number | null;
      charges_spent: number;
      weight: number | null;
    }[];
    readonly attuned: number;
    readonly currency: CharacterState["currency"];
    /** Known weights only (gear without a listed weight isn't counted). */
    readonly carried_weight: number;
    readonly carrying_capacity: number;
    /** Choice keys whose picks come from the state (today's prepared spells…). */
    readonly rest_choices: readonly string[];
    /**
     * Whether the build's starting equipment and gold are in the inventory. While they aren't,
     * `take_starting_equipment` adds them (`startingEquipment` lists what it would add).
     */
    readonly starting_equipment_taken: boolean;
  };
}

/** The ability scores that are still reduced once the worst of them is whole again. */
export function withoutWorst<K extends string>(
  lost: Partial<Record<K, number>> | undefined,
): Partial<Record<K, number>> | undefined {
  const [worst, ...rest] = (Object.entries(lost ?? {}) as [K, number][]).sort(
    ([, a], [, b]) => b - a,
  );
  if (!worst || !rest.length) return undefined;
  return Object.fromEntries(rest) as Partial<Record<K, number>>;
}

/**
 * The build as played today: rest-changeable choices use the state's picks. Evaluate it (or
 * `resolve` it) for those choices' options as `set_choice` will judge them.
 */
export function playBuild(
  build: CharacterBuild,
  state: CharacterState,
  catalog: Catalog,
): CharacterBuild {
  const keys = restChoiceKeys(resolve(build, catalog));
  const overrides = Object.fromEntries(Object.entries(state.choices).filter(([k]) => keys.has(k)));
  if (!Object.keys(overrides).length) return build;
  return { ...build, choices: { ...build.choices, ...overrides } };
}

function restChoiceKeys(res: Resolution): Set<string> {
  return new Set(res.choices.filter((c) => c.definition.rest_change !== null).map((c) => c.key));
}

/** Resolve inventory entries against the catalog: names, bases, whether their magic works. */
export function carriedItems(
  state: { readonly inventory: readonly ItemInstance[]; readonly active?: readonly string[] },
  catalog: Catalog,
): CarriedItem[] {
  return state.inventory.map((i) => {
    const own = lookup(catalog.magic_items, i.item) ?? null;
    // Gnaw (P38): a gnawed item is only what it was made from.
    const magic = i.gnawed ? null : own;
    // Rod of Lordly Might (P46): the weapon that its button has turned it into.
    const shifted = Object.entries(magic?.shifts ?? {}).find(([toggle]) =>
      state.active?.includes(`item:${i.id}:${toggle}`),
    )?.[1];
    const base = shifted ?? (own ? (i.base ?? onlyBase(own)) : i.item);
    const active = magic
      ? (magic.active_when === "carried" || i.equipped) &&
        (!magic.attunement || i.attuned) &&
        !i.away
      : false;
    return {
      id: i.id,
      name: itemName(catalog, i, own, base),
      base,
      magic,
      qty: i.qty,
      equipped: i.equipped,
      active,
      attuned: i.attuned,
      ...(i.away ? { away: true } : {}),
      variant: i.variant,
      ...(i.knots ? { knots: i.knots } : {}),
      charges_left: magic?.charges == null ? null : magic.charges - i.charges_spent,
    };
  });
}

function onlyBase(magic: MagicItemDef): string | null {
  return magic.base?.ids?.length === 1 ? (magic.base.ids[0] ?? null) : null;
}

function itemName(
  catalog: Catalog,
  i: ItemInstance,
  magic: MagicItemDef | null,
  base: string | null,
): string {
  if (!magic) return mundaneName(catalog, i.item) ?? i.item;
  const baseName = base ? mundaneName(catalog, base) : null;
  // "Weapon, +1" on a Longsword reads "Longsword, +1".
  let name = magic.name;
  const generic = /^(Weapon|Armor|Shield|Ammunition)(, \+\d)$/.exec(magic.name);
  if (generic && baseName) name = `${baseName}${generic[2]}`;
  else if (baseName && magic.base && !magic.base.ids) name = `${magic.name} (${baseName})`;
  const variant = magic.variants.find((v) => v.id === i.variant);
  return variant ? `${name} (${variant.name})` : name;
}

function mundaneName(catalog: Catalog, id: string): string | undefined {
  return (
    lookup(catalog.weapons, id)?.name ??
    lookup(catalog.armor, id)?.name ??
    lookup(catalog.gear, id)?.name ??
    lookup(catalog.tools, id)?.name
  );
}

/** Active conditions with the ones they imply. */
function activeConditions(state: CharacterState, catalog: Catalog): Map<string, boolean> {
  const out = new Map<string, boolean>(); // id → implied?
  const add = (id: string, implied: boolean) => {
    if (out.has(id)) return;
    out.set(id, implied);
    for (const next of lookup(catalog.conditions, id)?.implies ?? []) add(next, true);
  };
  for (const id of state.conditions) add(id, false);
  if (state.exhaustion > 0) out.set("exhaustion", false);
  return out;
}

/** What a character's sheet is worked out from, and the sheet, before HP and resources spent. */
interface PlayedSheet {
  readonly sheet: DerivedSheet;
  readonly items: readonly CarriedItem[];
  readonly restKeys: ReadonlySet<string>;
}

/** Sheets already worked out, by build and catalog, then by the parts of the state they use. */
const playedSheets = new WeakMap<CharacterBuild, WeakMap<Catalog, Map<string, PlayedSheet>>>();
const MAX_PLAYED_SHEETS = 64;

/** The same by the state itself, for one that is frozen all the way down and so can't change. */
const frozenStates = new WeakMap<
  CharacterState,
  { build: CharacterBuild; catalog: Catalog; played: PlayedSheet }
>();

/**
 * The sheet for a build in play. An encounter asks for it many times an action, and it only
 * depends on the parts of the state in `key`, so each one is worked out once and kept (frozen).
 * Whatever else of the state it comes to depend on must be added to `key`. A frozen state is
 * looked up without its key; whoever freezes one must freeze everything in it.
 */
function playedSheet(
  build: CharacterBuild,
  state: CharacterState,
  catalog: Catalog,
  other_weapon = false,
): PlayedSheet {
  // A build that isn't frozen could still change: don't keep its sheet.
  const keep = Object.isFrozen(build);
  const fixed = keep && Object.isFrozen(state) && !other_weapon;
  const seen = fixed ? frozenStates.get(state) : undefined;
  if (seen && seen.build === build && seen.catalog === catalog) return seen.played;
  const remember = (played: PlayedSheet) => {
    if (fixed) frozenStates.set(state, { build, catalog, played });
    return played;
  };
  const {
    choices,
    inventory,
    conditions,
    exhaustion,
    active,
    lasting = [],
    shape = null,
    pact_weapon = null,
    ability_lost,
  } = state;
  const key = keep
    ? JSON.stringify([
        choices,
        inventory,
        conditions,
        exhaustion,
        active,
        lasting,
        shape,
        pact_weapon,
        ability_lost,
        other_weapon,
      ])
    : "";
  const known = keep ? playedSheets.get(build)?.get(catalog)?.get(key) : undefined;
  if (known) return remember(known);
  const played = playBuild(build, state, catalog);
  const res = resolve(played, catalog);
  // Copies: what is kept (and frozen) must not share anything with the state.
  const own = structuredClone({ choices, inventory, conditions, exhaustion, active });
  const items = carriedItems({ ...state, ...own }, catalog);
  const context: PlayContext = {
    items,
    conditions: new Set(activeConditions(state, catalog).keys()),
    exhaustion,
    active: new Set(active),
    lasting: lasting.map((x) => ({ ...x })),
    pact_weapon: pact_weapon ? { ...pact_weapon } : null,
    ...(ability_lost ? { ability_lost: { ...ability_lost } } : {}),
    other_weapon,
  };
  const trueForm = computeSheet(played, catalog, res, context);
  const form = shape && lookup(catalog.monsters, shape.form);
  const sheet = !form
    ? trueForm
    : shape.source === "polymorph" || shape.source === "true-polymorph"
      ? polymorphSheet(trueForm, form, context)
      : shape.source === "animal-shapes"
        ? animalSheet(trueForm, form, context)
        : shape.source === "shapechange"
          ? shapechangeSheet(trueForm, form, context)
          : wildShapeSheet(trueForm, form, played, catalog, res, context);
  const made = { sheet, items, restKeys: restChoiceKeys(res) };
  if (!keep) return made;
  deepFreeze(sheet);
  const byCatalog = playedSheets.get(build) ?? new WeakMap<Catalog, Map<string, PlayedSheet>>();
  playedSheets.set(build, byCatalog);
  const sheets = byCatalog.get(catalog) ?? new Map<string, PlayedSheet>();
  byCatalog.set(catalog, sheets);
  if (sheets.size >= MAX_PLAYED_SHEETS) sheets.delete(sheets.keys().next().value as string);
  sheets.set(key, made);
  return remember(made);
}

/** `computePlaySheet(…).size` without the rest of the sheet: asked for with every distance. */
export const playedSize = (
  build: CharacterBuild,
  state: CharacterState,
  catalog: Catalog,
): PlaySheet["size"] => playedSheet(build, state, catalog).sheet.size;

function deepFreeze(value: unknown): void {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) return;
  Object.freeze(value);
  for (const part of Object.values(value)) deepFreeze(part);
}

export function computePlaySheet(
  build: CharacterBuild,
  state: CharacterState,
  catalog: Catalog,
  { other_weapon = false }: { other_weapon?: boolean } = {},
): PlaySheet {
  // A frozen build and state can't change, so their sheet is made once (and frozen).
  const fixed = !other_weapon && Object.isFrozen(build) && Object.isFrozen(state);
  const seen = fixed ? fixedSheets.get(state) : undefined;
  if (seen && seen.build === build && seen.catalog === catalog) return seen.sheet;
  const made = makePlaySheet(build, state, catalog, other_weapon);
  if (fixed) {
    deepFreeze(made);
    fixedSheets.set(state, { build, catalog, sheet: made });
  }
  return made;
}

/** The sheets of frozen states, by the state itself. */
const fixedSheets = new WeakMap<
  CharacterState,
  { build: CharacterBuild; catalog: Catalog; sheet: PlaySheet }
>();

function makePlaySheet(
  build: CharacterBuild,
  state: CharacterState,
  catalog: Catalog,
  other_weapon: boolean,
): PlaySheet {
  const conditions = activeConditions(state, catalog);
  const { sheet, items, restKeys } = playedSheet(build, state, catalog, other_weapon);
  // What is drained of it comes back with a Long Rest (P31, our addition).
  const whole = sheet.max_hp?.total ?? 0;
  const max = Math.max(
    Math.min(whole, 1),
    whole - (state.max_hp_lost ?? 0) - (state.withered ?? 0),
  );
  const current = Math.min(state.hp.current ?? max, max);
  const weightOf = (id: string | null) => {
    if (!id) return null;
    const gear = lookup(catalog.gear, id);
    const w =
      lookup(catalog.weapons, id)?.weight ??
      lookup(catalog.armor, id)?.weight ??
      gear?.weight ??
      lookup(catalog.tools, id)?.weight;
    const n = w ? pounds(w) : null;
    // A bundle's weight (20 Arrows: 1 lb.) is shared by its items.
    return n === null ? null : n / (gear?.bundle ?? 1);
  };
  const inventory = state.inventory.map((i, n) => {
    const carried = items[n] as CarriedItem;
    const magic = carried.magic;
    return {
      id: i.id,
      item: i.item,
      name: carried.name,
      category: magic ? magic.category : itemCategory(catalog, i.item),
      qty: i.qty,
      equipped: i.equipped,
      attuned: i.attuned,
      requires_attunement: magic?.attunement ?? false,
      active: carried.active,
      charges: magic?.charges ?? lookup(catalog.gear, i.item)?.stabilizes ?? null,
      charges_spent: i.charges_spent,
      weight: weightOf(carried.base),
    };
  });
  const play: PlaySheet["play"] = {
    hp: { current, max, temp: state.hp.temp, bloodied: isBloodied(current, max) },
    dying: current === 0 && !state.stable && !state.dead,
    stable: state.stable,
    dead: state.dead,
    inked: state.inked ?? 0,
    death_saves: { ...state.death_saves },
    hit_dice: Object.entries(sheet.hit_dice).map(([die, total]) => ({
      die: Number(die),
      total,
      spent: state.hit_dice_spent[die] ?? 0,
    })),
    exhaustion: state.exhaustion,
    conditions: [...conditions].map(([id, implied]) => {
      const def = lookup(catalog.conditions, id) as ConditionDef | undefined;
      return { id, name: def?.name ?? id, description: def?.description ?? "", implied };
    }),
    concentration: state.concentration,
    heroic_inspiration: state.heroic_inspiration,
    // Created slots (Font of Magic) count on top of the build's.
    spell_slots: slotTotals(sheet.spell_slots, state).map((total, i) => ({
      level: i + 1,
      total,
      spent: state.spell_slots_spent[i] ?? 0,
      ...(state.spell_slots_committed?.[i] ? { committed: state.spell_slots_committed[i] } : {}),
    })),
    pact_magic: sheet.pact_magic ? { ...sheet.pact_magic, spent: state.pact_slots_spent } : null,
    uses: sheet.limited_uses.map((u) => ({
      key: u.key,
      name: u.name,
      max: u.max,
      spent: state.uses_spent[poolOf(u) ?? u.key] ?? 0,
      recharge: u.recharge,
    })),
    inventory,
    attuned: state.inventory.filter((i) => i.attuned).length,
    currency: { ...state.currency },
    carried_weight: inventory.reduce((sum, i) => sum + (i.weight ?? 0) * i.qty, 0),
    carrying_capacity: sheet.scores.str * 15,
    rest_choices: Object.keys(state.choices).filter((k) => restKeys.has(k)),
    starting_equipment_taken: startingEquipmentTaken(state),
  };
  const spells = sheet.spells.map((line) => ({ ...line, ...spellSlots(line.level, play) }));
  return { ...sheet, spells, play };
}

/** A slot a spell could be cast with: spell slots of a level, or the Pact Magic slot. */
export interface SpellSlotChoice {
  readonly level: number;
  /** The Pact Magic slot (cast with `pact: true`). */
  readonly pact: boolean;
  /** Slots of this kind left. */
  readonly left: number;
  readonly available: boolean;
  /** Why not (none left), with its code and category; `null` when available. */
  readonly reason: OptionReason | null;
}

/** A spell on the play sheet, with the slots it can be cast with now. */
export interface PlaySpellLine extends SpellLine {
  /** Slot levels it can be cast with now (a slot left); empty for a cantrip. */
  readonly slot_levels: readonly number[];
  /** The Pact Magic slot's level when it can use one now, else `null`. */
  readonly pact_slot: number | null;
  /** Every slot it could use (its level or higher), those with none left included. */
  readonly slots: readonly SpellSlotChoice[];
}

/** The slots a spell of `level` can be cast with, from the play sheet's slots (SRD "Spell Slots"). */
export function spellSlots(
  level: number,
  play: Pick<PlaySheet["play"], "spell_slots" | "pact_magic">,
): Pick<PlaySpellLine, "slot_levels" | "pact_slot" | "slots"> {
  if (level === 0) return { slot_levels: [], pact_slot: null, slots: [] };
  const slots: SpellSlotChoice[] = play.spell_slots
    .filter((s) => s.total > 0 && s.level >= level)
    .map((s) => {
      const left = Math.max(0, s.total - s.spent);
      const reason = left
        ? null
        : optionReason(message("refusal.no_level_spell_slots", { level: s.level }));
      return { level: s.level, pact: false, left, available: left > 0, reason };
    });
  const pact = play.pact_magic;
  if (pact && pact.slots > 0 && pact.slot_level >= level) {
    const left = Math.max(0, pact.slots - pact.spent);
    const reason = left ? null : optionReason(message("refusal.no_pact_magic_slots"));
    slots.push({ level: pact.slot_level, pact: true, left, available: left > 0, reason });
  }
  return {
    slot_levels: slots.filter((s) => !s.pact && s.available).map((s) => s.level),
    pact_slot: slots.find((s) => s.pact && s.available)?.level ?? null,
    slots,
  };
}

/** Damage defenses from the sheet and the active conditions (Petrified: Resistance to all). */
function characterDefenses(
  sheet: DerivedSheet,
  conditions: ReadonlySet<string>,
  more: Pick<Defenses, "resistances" | "immunities"> = {},
): Required<Defenses> {
  const resistances = [...sheet.resistances, ...(more.resistances ?? [])];
  if (conditions.has("petrified")) resistances.push("all");
  const { vulnerabilities: formVuln = [], immunities: formImm = [] } = sheet.form ?? {};
  const vulnerabilities = [...sheet.vulnerabilities, ...formVuln];
  const immunities = [...sheet.immunities, ...formImm, ...(more.immunities ?? [])];
  return { resistances, vulnerabilities, immunities };
}

/**
 * A character's roll outside an encounter (a sheet's roll button): an ability check, a saving
 * throw, or an attack roll on one of its attack lines, from its build and play state, with the
 * Advantage and Disadvantage its conditions and features give (`rollD20Test`). Nothing is spent.
 */
export function rollCheck(
  build: CharacterBuild,
  state: CharacterState,
  catalog: Catalog,
  request: D20TestRequest,
  options: { rng?: Rng; mode?: RollMode; dc?: number | null } = {},
): D20TestResult {
  return rollD20Test(combatantFromCharacter(build, state, catalog), request, options);
}

/**
 * The character as a combatant: AC, HP, saves, attack lines and defenses from its play sheet.
 * Resolve attacks with `makeAttack`, then apply the damage to the target's state with the play
 * action `{ type: "damage", instances, critical }`.
 */
export function combatantFromCharacter(
  build: CharacterBuild,
  state: CharacterState,
  catalog: Catalog,
  /** It holds a weapon that isn't a Monk weapon, so Martial Arts doesn't work (our addition). */
  how: { other_weapon?: boolean } = {},
): Combatant {
  const sheet = computePlaySheet(build, state, catalog, how);
  const conditions = sheet.play.conditions.map((c) => c.id);
  const left = (id: string, cost = 1) =>
    sheet.play.uses.some((u) => u.key.endsWith(`:${id}`) && u.max - u.spent >= cost);
  const raging = sheet.toggles.some((t) => t.active && t.key.endsWith(":rage"));
  const saves = Object.fromEntries(
    Object.entries(sheet.saving_throws).map(([a, line]) => [a, line.modifier]),
  ) as Combatant["saving_throws"];
  return {
    name: build.name || "Character",
    level: sheet.level,
    armor_class: sheet.armor_class.total,
    hp: sheet.play.hp.current,
    temp_hp: sheet.play.hp.temp,
    max_hp: sheet.play.hp.max,
    bloodied: sheet.play.hp.bloodied,
    proficiency_bonus: sheet.proficiency_bonus,
    modifiers: sheet.modifiers,
    saving_throws: saves,
    ability_checks: sheet.ability_checks,
    skills: Object.fromEntries(sheet.skills.map((line) => [line.skill, line.modifier])),
    defenses: characterDefenses(sheet, new Set(conditions)),
    conditions,
    attacks: sheet.attacks,
    critical_hit_on: sheet.critical_hit_on,
    attacks_per_action: sheet.attacks_per_action,
    advantages: sheet.advantages.map((a) => a.target),
    no_spells: sheet.untrained_armor !== null || sheet.toggles.some((t) => t.active && t.no_spells),
    untrained_armor: sheet.untrained_armor,
    condition_immunities: sheet.condition_immunities,
    // The saving throw effects of a form it has (a Giant Spider's Web).
    save_actions: sheet.form ? combatantFromMonster(sheet.form).save_actions : [],
    condition_rolls: conditionRolls(conditions, catalog.conditions),
    legendary_actions: [],
    legendary_resistance: 0,
    size: sheet.size,
    space: spaceForSize(sheet.size),
    // Primal Knowledge: "while your Rage is active" (p. 29).
    rules: raging ? sheet.rules : sheet.rules.filter((x) => x !== "primal_knowledge"),
    // Our additions, for the martial classes: what they can still use on a D20 Test.
    strength: sheet.scores.str,
    overwhelming_strike: sheet.overwhelming_strike,
    tactical_mind: sheet.rules.includes("tactical_mind") && left("second-wind"),
    disciplined_survivor: sheet.rules.includes("disciplined_survivor") && left("focus-points"),
    stroke_of_luck: sheet.rules.includes("stroke_of_luck") && left("stroke-of-luck"),
    peerless_aim: sheet.rules.includes("peerless_aim"),
    // P26: Peerless Skill (College of Lore, SRD p. 35) and Dark One's Own Luck (Fiend Patron, SRD p. 76).
    peerless_skill:
      sheet.rules.includes("peerless_skill") && left("bardic-inspiration")
        ? (sheet.bardic_die ?? null)
        : null,
    peerless_uses: sheet.play.uses.reduce(
      (sum, u) => (u.key === "bard:bardic-inspiration" ? sum + u.max - u.spent : sum),
      0,
    ),
    dark_ones_own_luck: sheet.rules.includes("dark_ones_own_luck") && left("dark-ones-own-luck"),
    proficient_skills: sheet.skills.flatMap((line) => (line.proficient_from ? [line.skill] : [])),
    spell_damage: sheet.spell_damage,
    inspiration_die: null,
    heroic_inspiration: sheet.play.heroic_inspiration,
    // Indomitable (a named rule): the Fighter level, while a use is left.
    indomitable: sheet.rules.includes("indomitable") ? indomitableBonus(sheet) : null,
    ranged_ac: sheet.ranged_ac,
    spellcasting: sheet.spellcasting.flatMap((line) =>
      line.ability === null || line.save_dc === null || line.attack_bonus === null
        ? []
        : [
            {
              source: line.source,
              list: line.list,
              ability: line.ability,
              save_dc: line.save_dc,
              attack_bonus: line.attack_bonus,
              modifier: sheet.modifiers[line.ability],
              spells: line.spells,
            },
          ],
    ),
  };
}

function itemCategory(catalog: Catalog, id: string): string {
  if (lookup(catalog.weapons, id)) return "weapon";
  if (lookup(catalog.armor, id))
    return lookup(catalog.armor, id)?.category === "shield" ? "shield" : "armor";
  if (lookup(catalog.tools, id)) return "tool";
  return "gear";
}

// --- creating, checking and repairing a state ---------------------------------------------

/**
 * A fresh state for a build: full HP, nothing spent, and the starting equipment in the
 * inventory (wearing the armor and Shield the sheet picks) with the starting gold.
 */
export function createState(build: CharacterBuild, catalog: Catalog): CharacterState {
  const kit = startingKit(build, catalog, 1);
  return parseState({
    inventory: kit.inventory,
    currency: { gp: kit.gp },
    next_item: kit.inventory.length + 1,
    // A build without its equipment yet (a new character) takes it later.
    starting_equipment: kit.inventory.length > 0 || kit.gp > 0,
  });
}

/**
 * The build's starting equipment and gold: what `createState` puts in a new state, and
 * `take_starting_equipment` in one made before the build had its equipment.
 */
export function startingEquipment(
  build: CharacterBuild,
  catalog: Catalog,
): { items: { item: string; name: string; qty: number }[]; gp: number } {
  const kit = startingKit(build, catalog, 1);
  return {
    items: kit.inventory.map(({ item, qty }) => ({
      item,
      name: mundaneName(catalog, item) ?? lookup(catalog.magic_items, item)?.name ?? item,
      qty,
    })),
    gp: kit.gp,
  };
}

/** The build's starting equipment as inventory entries (from id `i<first>`), and its gold. */
function startingKit(
  build: CharacterBuild,
  catalog: Catalog,
  first: number,
): { inventory: ItemInstance[]; gp: number } {
  const sheet = computeSheet(build, catalog);
  const worn = new Set(sheet.armor_class.parts.map((part) => part.source));
  const inventory: ItemInstance[] = [];
  let n = first;
  for (const [item, qty] of Object.entries(sheet.equipment)) {
    const armor = lookup(catalog.armor, item);
    const equipped =
      !!armor &&
      (armor.category === "shield" ? worn.has(armor.name) : armor.name === sheet.armor_worn);
    inventory.push({
      id: `i${n++}`,
      item,
      base: null,
      variant: null,
      qty,
      equipped,
      attuned: false,
      charges_spent: 0,
      notes: "",
    });
  }
  return { inventory, gp: sheet.gp };
}

export interface StateIssue {
  readonly severity: "error" | "warning";
  readonly message: string;
  /** `message` as a message (for translation). */
  readonly detail: Message;
}

/** Everything in a state that doesn't fit the build or the rules. */
export function validateState(
  build: CharacterBuild,
  state: CharacterState,
  catalog: Catalog,
): StateIssue[] {
  const issues: StateIssue[] = [];
  const error = (detail: Message) =>
    issues.push({ severity: "error", message: detail.text, detail });
  const res = resolve(build, catalog);
  const restKeys = restChoiceKeys(res);
  const played = playBuild(build, state, catalog);
  const playedRes = resolve(played, catalog);
  for (const key of Object.keys(state.choices)) {
    if (!restKeys.has(key)) {
      error(message("state.isnt_choice_you_change", { key }));
      continue;
    }
    const choice = playedRes.choice(key);
    if (choice) {
      for (const i of choiceIssues(playedRes, choice)) if (i.severity === "error") error(i.detail);
    }
  }
  const sheet = computePlaySheet(build, state, catalog);
  const p = sheet.play;
  if ((state.hp.current ?? 0) > p.hp.max)
    error(message("state.hit_points_are_above", { current: state.hp.current ?? 0, max: p.hp.max }));
  for (const d of p.hit_dice)
    if (d.spent > d.total)
      error(message("state.hit_dice_spent", { spent: d.spent, die: d.die, total: d.total }));
  for (const [die, spent] of Object.entries(state.hit_dice_spent)) {
    if (spent && !p.hit_dice.some((d) => String(d.die) === die))
      error(message("state.no_hit_dice_spend", { die }));
  }
  const totals = slotTotals(sheet.spell_slots, state);
  state.spell_slots_spent.forEach((spent, i) => {
    const total = totals[i] ?? 0;
    if (spent > total) error(message("state.slots_spent", { spent, level: i + 1, total }));
  });
  if (state.pact_slots_spent > (sheet.pact_magic?.slots ?? 0))
    error(message("state.more_pact_magic_slots"));
  for (const [key, spent] of Object.entries(state.uses_spent)) {
    const use = p.uses.find((u) => u.key === key);
    if (!use) error(message("state.no_limited_use", { key }));
    else if (spent > use.max) error(message("state.used", { use: use.name, spent, max: use.max }));
  }
  for (const id of state.conditions)
    if (!lookup(catalog.conditions, id)) error(message("state.unknown_condition", { id }));
  const items = carriedItems(state, catalog);
  for (const [n, i] of state.inventory.entries()) {
    const carried = items[n] as CarriedItem;
    const magic = carried.magic;
    if (!magic && !mundaneName(catalog, i.item))
      error(message("state.unknown_item", { item: i.item }));
    if (magic) {
      if (magic.base && !carried.base)
        error(message("state.choose_which", { item: magic.name, kind: magic.base.kind }));
      if (magic.base && carried.base && !allowedBases(catalog, magic).includes(carried.base)) {
        error(
          message("state.item_cant_be", {
            item: magic.name,
            base: mundaneName(catalog, carried.base) ?? carried.base,
          }),
        );
      }
      if (magic.variants.length && !magic.variants.some((v) => v.id === i.variant)) {
        error(
          message("state.item_choose_variant", {
            item: magic.name,
            variants: magic.variants.map((v) => v.name),
          }),
        );
      }
      if (magic.charges !== null && i.charges_spent > magic.charges)
        error(message("state.too_many_charges_spent", { carried: carried.name }));
    }
    if (i.attuned && !magic?.attunement)
      error(message("state.doesnt_need_attunement", { carried: carried.name }));
    if (i.attuned && magic) {
      const reason = attunementBlocker(res, magic);
      if (reason) error(message("state.item_why", { item: carried.name, why: reason }));
    }
  }
  const maxAttuned = computeSheet(build, catalog, res).attunement_max;
  if (state.inventory.filter((i) => i.attuned).length > maxAttuned) {
    error(message("state.attuned_more_than_magic", { max_attuned: maxAttuned }));
  }
  for (const kind of ["armor", "shield"] as const) {
    const worn = items.filter((i) => i.equipped && wornKind(catalog, i.base) === kind);
    if (worn.length > 1) error(message("state.worn_twice", { kind }));
  }
  return issues;
}

/**
 * Make a state fit its build again after the build changed (a level removed, an override edit):
 * clamp HP, slots, uses and Hit Dice, drop picks that are no longer legal, and unattune what
 * can't stay attuned. Returns notes for what changed.
 */
export function reconcileState(
  build: CharacterBuild,
  state: CharacterState,
  catalog: Catalog,
): PlayResult {
  const notes: Message[] = [];
  let s = structuredClone(state) as CharacterState;
  const res = resolve(build, catalog);
  const restKeys = restChoiceKeys(res);
  for (const key of Object.keys(s.choices)) {
    let drop = !restKeys.has(key);
    if (!drop) {
      const trial = resolve(playBuild(build, s, catalog), catalog);
      const choice = trial.choice(key);
      drop = !choice || choiceIssues(trial, choice).some((i) => i.severity === "error");
    }
    if (drop) {
      delete s.choices[key];
      notes.push(message("play.choice_reset", { choice: res.choice(key)?.label ?? key }));
    }
  }
  s.conditions = s.conditions.filter((id) => lookup(catalog.conditions, id));
  // Toggles end when the feature is gone, or when armor or a condition blocks them (Rage:
  // Heavy armor, Incapacitated).
  const before = computePlaySheet(build, s, catalog);
  s.active = s.active.filter((key) => {
    const toggle = before.toggles.find((t) => t.key === key);
    if (toggle && !toggle.blocked) return true;
    notes.push(
      toggle
        ? message("play.toggle_blocked", {
            toggle: toggle.name,
            blocked: toggle.blocked ?? "",
            label: (toggle.blocked ?? "").replaceAll("_", " "),
          })
        : message("play.toggle_gone", { key }),
    );
    return false;
  });
  if (s.concentration && before.toggles.some((t) => t.no_spells && s.active.includes(t.key))) {
    notes.push(message("concentration.ends", { spell: s.concentration }));
    s.concentration = null;
  }
  const sheet = computePlaySheet(build, s, catalog);
  const p = sheet.play;
  if (s.hp.current !== null && s.hp.current > p.hp.max) s.hp.current = null;
  const dice: Record<string, number> = {};
  for (const d of p.hit_dice) if (d.spent) dice[d.die] = Math.min(d.spent, d.total);
  s.hit_dice_spent = dice;
  s.spell_slots_spent = slotTotals(sheet.spell_slots, s).map((total, i) =>
    Math.min(s.spell_slots_spent[i] ?? 0, total),
  );
  while (s.spell_slots_spent.length && s.spell_slots_spent.at(-1) === 0) s.spell_slots_spent.pop();
  s.pact_slots_spent = Math.min(s.pact_slots_spent, sheet.pact_magic?.slots ?? 0);
  const uses: Record<string, number> = {};
  for (const u of p.uses)
    if (s.uses_spent[u.key]) uses[u.key] = Math.min(s.uses_spent[u.key] ?? 0, u.max);
  s.uses_spent = uses;
  let attuned = 0;
  const maxAttuned = computeSheet(build, catalog, res).attunement_max;
  for (const i of s.inventory) {
    const magic = lookup(catalog.magic_items, i.item);
    const blocked =
      i.attuned &&
      (!magic?.attunement || (magic && attunementBlocker(res, magic)) || attuned >= maxAttuned);
    if (blocked) {
      i.attuned = false;
      notes.push(message("play.unattuned", { item: magic?.name ?? i.item }));
    } else if (i.attuned) attuned++;
  }
  s = parseState(s);
  return { state: s, notes: texts(notes), messages: notes };
}

/**
 * The catalog items a magic item can be made from (its `base`: kind, categories, `ids`,
 * `except`, melee or ranged): weapon or armor ids, shields, or ammunition from the gear. Empty
 * for a magic item with no base (a wondrous item) or an unknown id.
 */
export function magicItemBases(catalog: Catalog, magicItemId: string): string[] {
  const magic = lookup(catalog.magic_items, magicItemId);
  return magic ? allowedBases(catalog, magic) : [];
}

function allowedBases(catalog: Catalog, magic: MagicItemDef): string[] {
  const base = magic.base;
  if (!base) return [];
  const fits = (id: string, category: string | null) =>
    (!base.ids || base.ids.includes(id)) &&
    (!base.categories || (category !== null && base.categories.includes(category))) &&
    !base.except.includes(id);
  switch (base.kind) {
    case "weapon":
      return Object.values(catalog.weapons)
        .filter((w) => fits(w.id, w.category) && (!base.weapon_kind || w.kind === base.weapon_kind))
        .map((w) => w.id);
    case "armor":
      return Object.values(catalog.armor)
        .filter((a) => a.category !== "shield" && fits(a.id, a.category))
        .map((a) => a.id);
    case "shield":
      return Object.values(catalog.armor)
        .filter((a) => a.category === "shield" && fits(a.id, null))
        .map((a) => a.id);
    case "ammunition":
      return Object.values(catalog.gear)
        .filter((g) => g.ammunition && fits(g.id, null))
        .map((g) => g.id);
  }
}

function wornKind(catalog: Catalog, base: string | null): "armor" | "shield" | null {
  const armor = lookup(catalog.armor, base);
  if (!armor) return null;
  return armor.category === "shield" ? "shield" : "armor";
}

/** Why this character can't attune to an item, or `null`. */
function attunementBlocker(res: Resolution, magic: MagicItemDef): Message | null {
  if (magic.attunement_classes.length) {
    const classes = res.classLevels();
    if (!magic.attunement_classes.some((c) => classes.has(c))) {
      return message("refusal.attunement_requires", { by: magic.attunement_by ?? "" });
    }
  }
  if (
    magic.attunement_spellcaster &&
    !res.sources.some((s) => s.grants.spellcasting?.progression)
  ) {
    return message("refusal.attunement_spellcaster");
  }
  return null;
}

// --- actions ------------------------------------------------------------------------------

/** Back to its true form. Polymorph's Temporary Hit Points "vanish if any remain". */
function leaveShape(s: CharacterState): void {
  if (s.shape && s.shape.source !== "wild-shape") s.hp.temp = 0;
  delete s.shape;
}

/**
 * Apply one action. Throws `PlayError` (with readable messages) if the action isn't possible;
 * otherwise returns the new state (the old one is untouched) and notes.
 */
export function applyAction(
  build: CharacterBuild,
  state: CharacterState,
  catalog: Catalog,
  action: PlayAction,
  /** `by`: whose dice these are, for `Rng.note` (our addition, P46). */
  { rng = mathRng, by }: { rng?: Rng; by?: string } = {},
): PlayResult {
  const sheet = computePlaySheet(build, state, catalog);
  const p = sheet.play;
  const s = structuredClone(state) as CharacterState;
  const notes: Message[] = [];
  const fail = (reason: Message): never => {
    throw new PlayError([reason]);
  };
  const needItem = (id: string) =>
    s.inventory.find((i) => i.id === id) ?? fail(message("refusal.no_item_inventory", { id }));
  const conditionsNow = new Set(p.conditions.map((c) => c.id));
  const dropConcentration = (why: Message) => {
    if (s.concentration) {
      notes.push(message("concentration.ends_because", { spell: s.concentration, why }));
    }
    s.concentration = null;
  };
  const current = p.hp.current;
  /** Prescience: "you roll two d20s and record the numbers rolled", and lose the old ones (P37). */
  const foretell = () => {
    delete s.foretold;
    // A Seer's omens are the same thing: two of them, or three with Threads in Hand (P35).
    const threads = sheet.rules.includes("threads_in_hand");
    const omens = threads || sheet.rules.includes("omens");
    // And so is the Portent of a Diviner, three of them with Greater Portent (P53).
    const portent = sheet.rules.includes("portent");
    if (!omens && !portent && !sheet.rules.includes("prescience")) return;
    const three = threads || sheet.rules.includes("greater_portent");
    s.foretold = Array.from({ length: three ? 3 : 2 }, () => rng.int(1, 20));
    const why = omens ? "Omens" : portent ? "Portent" : "Prescience";
    rng.note?.({ kind: "foretold", by: undefined, dice: [...s.foretold], why });
  };

  switch (action.type) {
    case "damage": {
      if (s.dead) fail(message("refusal.character_dead"));
      if ((action.amount === undefined) === (action.instances === undefined)) {
        fail(message("refusal.give_either_amount_list"));
      }
      const hit = takeDamage(
        { hp: current, temp: s.hp.temp, max: p.hp.max },
        action.instances ?? [{ amount: action.amount ?? 0, type: action.damage_type ?? null }],
        characterDefenses(sheet, conditionsNow, action),
        { critical: action.critical },
      );
      notes.push(...hit.messages);
      s.hp.temp = hit.temp;
      if (current > 0) s.hp.current = hit.hp;
      if (hit.death_save_failures) {
        s.stable = false;
        s.death_saves.failures = Math.min(3, s.death_saves.failures + hit.death_save_failures);
        if (s.death_saves.failures >= 3) {
          s.dead = true;
          notes.push(message("death_save.dies"));
        }
      }
      if (hit.died) s.dead = true;
      if (hit.dropped_to_zero) {
        if (!s.conditions.includes("unconscious")) s.conditions.push("unconscious");
        s.death_saves = { successes: 0, failures: 0 };
        s.stable = false;
        notes.push(message("play.down"));
      }
      if (current > 0 && hit.hp === 0) dropConcentration(message("why.down_to_zero"));
      if (current > 0 && hit.concentration_dc !== null && s.concentration) {
        notes.push(
          message("concentration.save", { spell: s.concentration, dc: hit.concentration_dc }),
        );
      }
      break;
    }
    case "heal": {
      if (s.dead) fail(message("refusal.character_dead"));
      const amount = Math.max(0, Math.floor(action.amount));
      s.hp.current = Math.min(p.hp.max, current + amount);
      if (s.hp.current >= p.hp.max) s.hp.current = null;
      if (current === 0 && amount > 0) regainConsciousness(s, notes);
      break;
    }
    case "set_hp": {
      if (action.current < 0 || action.current > p.hp.max)
        fail(message("refusal.hit_points_go", { max: p.hp.max }));
      s.hp.current = action.current >= p.hp.max ? null : action.current;
      if (current === 0 && action.current > 0) regainConsciousness(s, notes);
      break;
    }
    case "add_lasting": {
      const spell =
        lookup(catalog.spells, action.spell) ??
        fail(message("refusal.unknown_spell", { spell: action.spell }));
      const lasts =
        spell.mechanics?.lasts ?? fail(message("refusal.doesnt_last", { spell: spell.name }));
      if (s.dead) fail(message("refusal.character_dead"));
      const old = s.lasting?.find((x) => x.spell === spell.id);
      // The same spell twice doesn't add up: the stronger one counts.
      const slot_level = Math.max(action.slot_level, old?.slot_level ?? 0);
      const more = (slot: number) =>
        lasts.hit_points ? lasts.hit_points + (lasts.upcast ?? 0) * (slot - spell.level) : 0;
      const rolled = Math.max(action.rolled ?? 0, old?.rolled ?? 0);
      const gained =
        more(slot_level) - (old ? more(old.slot_level) : 0) + rolled - (old?.rolled ?? 0);
      const added = { spell: spell.id, slot_level, ...(rolled ? { rolled } : {}) };
      s.lasting = [...(s.lasting ?? []).filter((x) => x !== old), added];
      if (gained > 0 && !action.back) {
        // Aid: "Each target's Hit Point maximum and current Hit Points increase".
        s.hp.current = current >= p.hp.max ? null : current + gained;
        if (current === 0) regainConsciousness(s, notes);
      }
      break;
    }
    case "remove_lasting": {
      s.lasting = (s.lasting ?? []).filter((x) => x.spell !== action.spell);
      if (s.hp.current !== null) {
        const { max } = computePlaySheet(build, s, catalog).play.hp;
        if (s.hp.current >= max) s.hp.current = null;
      }
      break;
    }
    case "take_shape": {
      const form =
        lookup(catalog.monsters, action.form) ??
        fail(message("refusal.unknown_monster", { monster: action.form }));
      if (s.dead) fail(message("refusal.character_dead"));
      const { temp } = s.hp;
      leaveShape(s);
      s.shape = { form: form.id, source: action.source };
      // "you gain a number of Temporary Hit Points equal to your Druid level" (p. 43); "The target
      // gains a number of Temporary Hit Points equal to the Hit Points of the Beast form" (p. 153).
      if (action.again) s.hp.temp = temp;
      else if (action.source !== "wild-shape") s.hp.temp = form.hit_points;
      else s.hp.temp = Math.max(s.hp.temp, sheet.wild_shape?.temp_hp ?? 0);
      break;
    }
    case "leave_shape": {
      leaveShape(s);
      break;
    }
    case "revive": {
      if (!s.dead) fail(message("refusal.character_not_dead"));
      s.dead = false;
      s.hp.current = Math.min(action.hp, p.hp.max);
      if (s.hp.current >= p.hp.max) s.hp.current = null;
      regainConsciousness(s, notes);
      // "If the creature died with any Exhaustion levels, it returns with 1 fewer level. If the
      // creature had Attunement to one or more magic items, it is no longer attuned to them" (p. 180).
      s.exhaustion = Math.max(0, s.exhaustion - 1);
      for (const x of s.inventory) x.attuned = false;
      break;
    }
    case "set_pact_weapon": {
      // Pact of the Blade (SRD p. 74; P26): conjure or bond a pact weapon, or end the bond.
      s.pact_weapon = action.weapon ? { weapon: action.weapon, item: action.item ?? null } : null;
      break;
    }
    case "spend_hit_die": {
      // Lifedrinker (SRD p. 73; P26): expend one Hit Point Die to roll it and regain Hit Points.
      if (s.dead) fail(message("refusal.character_dead"));
      const available = p.hit_dice
        .filter((d) => (s.hit_dice_spent[String(d.die)] ?? 0) < d.total)
        .sort((a, b) => b.die - a.die);
      const pool =
        (action.die ? available.find((d) => d.die === action.die) : available[0]) ??
        fail(message("refusal.no_hit_point_dice", { die: action.die ?? 8 }));
      const spent = s.hit_dice_spent[String(pool.die)] ?? 0;
      if (action.rolled) {
        s.hit_dice_spent[String(pool.die)] = spent + 1;
        break;
      }
      const d = rng.int(1, pool.die);
      const twice = sheet.rules.includes("wound_closure") ? 2 : 1;
      const gained = twice * Math.max(1, d + sheet.modifiers.con);
      rng.note?.({ kind: "hit_die", by: undefined, dice: [d], total: gained, why: "Lifedrinker" });
      s.hit_dice_spent[String(pool.die)] = spent + 1;
      const after = Math.min(p.hp.max, current + gained);
      s.hp.current = after >= p.hp.max ? null : after;
      if (current === 0 && gained > 0) regainConsciousness(s, notes);
      notes.push(message("rest.hit_die", { die: pool.die, roll: d, hp: gained }));
      break;
    }
    case "set_temp_hp": {
      const amount = Math.max(0, Math.floor(action.amount));
      if (action.replace || amount > s.hp.temp) s.hp.temp = amount;
      else notes.push(message("play.temp_hp_kept", { amount: s.hp.temp }));
      break;
    }
    case "death_save": {
      if (current !== 0 || s.stable || s.dead) fail(message("refusal.death_saving_throws_are"));
      // Defy Death (Survivor): "Advantage on Death Saving Throws … when you roll 18–20 on a Death
      // Saving Throw, you gain the benefit of rolling a 20 on it". A roll given by hand is final.
      const defy = sheet.rules.includes("defy_death");
      const dice = action.roll
        ? (action.dice ?? [])
        : [rng.int(1, 20), ...(defy || action.advantage ? [rng.int(1, 20)] : [])];
      const d20 = action.roll ?? Math.max(...dice);
      // A Death Saving Throw is a D20 Test, which Exhaustion reduces by 2 per level (p. 180-181).
      const { trained, tired } = deathSaveModifiers(
        sheet.rules,
        sheet.proficiency_bonus,
        s.exhaustion,
      );
      rng.note?.({
        kind: "death_save",
        by: undefined,
        dice,
        total: d20,
        why: "Death Saving Throw",
        ...(tired ? { exhaustion: tired } : {}),
        ...(trained ? { trained } : {}),
      });
      if (d20 === 20 || (defy && d20 >= 18)) {
        s.hp.current = 1;
        regainConsciousness(s, notes);
        notes.push(message("death_save.natural_20"));
        break;
      }
      // Periapt of Wound Closure (our addition): "you can change a roll of 9 or lower to a 10,
      // turning a failed save into a successful one".
      if (sheet.rules.includes("wound_closure")) s.death_saves.successes += 1;
      else if (d20 === 1) s.death_saves.failures = Math.min(3, s.death_saves.failures + 2);
      else if (d20 + (action.bonus ?? 0) + trained + tired >= 10) s.death_saves.successes += 1;
      else s.death_saves.failures += 1;
      notes.push(
        message("death_save.rolled", {
          roll: d20,
          successes: s.death_saves.successes,
          failures: s.death_saves.failures,
        }),
      );
      if (s.death_saves.failures >= 3) {
        s.dead = true;
        notes.push(message("death_save.dies"));
      } else if (s.death_saves.successes >= 3) {
        s.stable = true;
        s.death_saves = { successes: 0, failures: 0 };
        notes.push(message("death_save.stable"));
      }
      break;
    }
    case "stabilize": {
      if (current !== 0 || s.dead) fail(message("refusal.dying_character_stabilized"));
      s.stable = true;
      s.death_saves = { successes: 0, failures: 0 };
      break;
    }
    case "short_rest": {
      if (s.dead || current < 1) fail(message("refusal.you_need_least_hit"));
      endToggles(s, sheet, notes, message("why.rest"));
      leaveShape(s);
      let hp = current;
      for (const spend of action.hit_dice ?? []) {
        const pool = p.hit_dice.find((d) => d.die === spend.die);
        const spent = s.hit_dice_spent[String(spend.die)] ?? 0;
        if (!pool || spent >= pool.total)
          fail(message("refusal.no_hit_point_dice", { die: spend.die }));
        const d = spend.roll ?? rng.int(1, spend.die);
        if (d < 1 || d > spend.die) fail(message("refusal.roll_between", { die: spend.die }));
        // Periapt of Wound Closure doubles it (our addition).
        const twice = sheet.rules.includes("wound_closure") ? 2 : 1;
        // Gray Wound (P38): "regains no Hit Points from Short or Long Rests until it is treated".
        const gained = s.open_wound ? 0 : twice * Math.max(1, d + sheet.modifiers.con);
        const dice = spend.roll === undefined ? [d] : [];
        rng.note?.({ kind: "hit_die", by: undefined, dice, total: gained, why: "Hit Point Die" });
        hp = Math.min(p.hp.max, hp + gained);
        s.hit_dice_spent[String(spend.die)] = spent + 1;
        notes.push(message("rest.hit_die", { die: spend.die, roll: d, hp: gained }));
      }
      s.hp.current = hp >= p.hp.max ? null : hp;
      for (const u of sheet.limited_uses) {
        const spent = s.uses_spent[u.key] ?? 0;
        if (!spent) continue;
        if (u.recharge === "short") delete s.uses_spent[u.key];
        else if (u.short_rest_regain)
          s.uses_spent[u.key] = Math.max(0, spent - u.short_rest_regain);
      }
      s.pact_slots_spent = 0;
      for (const i of s.inventory) restoreUses(i, catalog, "short");
      // Tireless (Ranger, SRD p. 59; our addition): "Whenever you finish a Short Rest, your
      // Exhaustion level, if any, decreases by 1."
      if (sheet.rules.includes("tireless") && s.exhaustion > 0) s.exhaustion -= 1;
      if (action.recover_slots?.length) recoverSlots(action.recover_slots, s, sheet, notes);
      if (action.recover_points) recoverPoints(s, sheet, notes);
      notes.push(message("rest.short"));
      break;
    }
    case "long_rest": {
      if (s.dead || current < 1) fail(message("refusal.you_need_least_hit_2"));
      endToggles(s, sheet, notes, message("why.rest"));
      leaveShape(s);
      s.lasting = [];
      s.inventory = s.inventory.filter((i) => !i.expires);
      // "If your Hit Point maximum or any of your ability scores were reduced, they return to normal"
      // (Long Rest; our addition).
      delete s.max_hp_lost;
      delete s.ability_lost;
      s.hp = { current: s.open_wound && current < p.hp.max ? current : null, temp: 0 };
      s.hit_dice_spent = {};
      s.death_saves = { successes: 0, failures: 0 };
      s.stable = false;
      // "you can't regain a committed slot" (Planted Verse).
      s.spell_slots_spent = [...(s.spell_slots_committed ?? [])];
      s.spell_slots_created = []; // "Any spell slot you create … vanishes when you finish a Long Rest"
      s.pact_slots_spent = 0;
      // A Wish keeps Divine Intervention away for 2d4 Long Rests, this one included (P22).
      const before = s.uses_spent;
      const owed = Object.entries(s.uses_owed ?? {}).filter(([, rests]) => rests > 1);
      s.uses_spent = Object.fromEntries(owed.map(([key]) => [key, 1]));
      for (const u of sheet.limited_uses) {
        const left = Math.max(0, (before[u.key] ?? 0) - (u.long_rest_regain ?? Infinity));
        if (left) s.uses_spent[u.key] = Math.max(s.uses_spent[u.key] ?? 0, left);
      }
      delete s.uses_owed;
      if (owed.length) s.uses_owed = Object.fromEntries(owed.map(([key, n]) => [key, n - 1]));
      if (!owed.some(([key]) => sheet.limited_uses.some((u) => u.key === key && u.casts?.withers)))
        delete s.withered;
      delete s.prayed_for;
      delete s.inked;
      foretell();
      if (s.exhaustion > 0) {
        s.exhaustion -= 1;
        notes.push(message("rest.exhaustion", { level: s.exhaustion }));
      }
      for (const i of s.inventory) rechargeItem(i, catalog, rng);
      const played = resolve(playBuild(build, state, catalog), catalog);
      if (played.sources.some((src) => src.grants.on_long_rest.includes("heroic_inspiration"))) {
        s.heroic_inspiration = true;
        notes.push(message("rest.heroic_inspiration"));
      }
      notes.push(message("rest.long"));
      break;
    }
    case "spend_slot": {
      const slot = p.spell_slots.find((x) => x.level === action.level);
      if (!slot || slot.spent >= slot.total)
        fail(message("refusal.no_level_spell_slots", { level: action.level }));
      s.spell_slots_spent[action.level - 1] = (s.spell_slots_spent[action.level - 1] ?? 0) + 1;
      for (let i = 0; i < s.spell_slots_spent.length; i++) s.spell_slots_spent[i] ??= 0;
      break;
    }
    case "restore_slot": {
      if (!regainable(s, action.level))
        fail(message("refusal.no_spent_level_slot", { level: action.level }));
      s.spell_slots_spent[action.level - 1] = (s.spell_slots_spent[action.level - 1] ?? 1) - 1;
      break;
    }
    case "spend_pact_slot": {
      if (!p.pact_magic || p.pact_magic.spent >= p.pact_magic.slots)
        fail(message("refusal.no_pact_magic_slots"));
      s.pact_slots_spent += 1;
      break;
    }
    case "restore_pact_slot": {
      if (!s.pact_slots_spent) fail(message("refusal.no_spent_pact_magic"));
      s.pact_slots_spent -= 1;
      break;
    }
    case "use": {
      const use =
        p.uses.find((u) => u.key === action.key) ??
        fail(message("refusal.no_limited_use", { key: action.key }));
      const amount = action.amount ?? 1;
      if (use.spent + amount > use.max)
        fail(message("refusal.uses_left_count", { name: use.name, left: use.max - use.spent }));
      const line = sheet.limited_uses.find((u) => u.key === use.key);
      s.uses_spent[(line && poolOf(line)) ?? use.key] = use.spent + amount;
      if (action.long_rests) s.uses_owed = { ...s.uses_owed, [use.key]: action.long_rests };
      break;
    }
    case "wither": {
      // Withering (the witch; P35): the slot she doesn't spend is paid with her Hit Point maximum.
      s.withered = Math.min(action.amount, Math.max(0, p.hp.max - 1)) || undefined;
      s.hp.current = Math.min(current, p.hp.max - (s.withered ?? 0));
      break;
    }
    case "prayed_for":
      s.prayed_for = true;
      break;
    case "foretell":
      foretell();
      break;
    case "use_foretold": {
      const at = s.foretold?.indexOf(action.d20) ?? -1;
      if (at < 0) fail(message("refusal.not_foretold", { d20: action.d20 }));
      s.foretold = s.foretold?.filter((_, i) => i !== at);
      break;
    }
    case "use_feature": {
      const feature =
        sheet.actions.find((a) => a.key === action.key) ??
        fail(message("refusal.no_feature_2", { key: action.key }));
      if (feature.pool && action.amount === undefined)
        fail(message("refusal.how_much_amount", { feature: feature.name }));
      const amount = feature.pool ? (action.amount as number) : feature.cost;
      if (feature.limited_by) {
        // "you can't do so again until you finish a Long Rest" (our addition).
        const limit = p.uses.find((u) => u.key === feature.limited_by);
        if (!limit || limit.spent >= limit.max)
          fail(message("refusal.no_uses", { feature: feature.name }));
        else s.uses_spent[limit.key] = limit.spent + 1;
      }
      if (feature.slot_exchange) {
        exchangeSlot(feature, action.level, s, p, notes);
        break;
      }
      if (feature.uses) {
        const use =
          p.uses.find((u) => u.key === feature.uses) ??
          fail(message("refusal.no_uses", { feature: feature.name }));
        if (use.spent + amount > use.max)
          fail(
            message("refusal.uses_left_count", { name: feature.name, left: use.max - use.spent }),
          );
        s.uses_spent[use.key] = use.spent + amount;
      }
      if (feature.magical_cunning && p.pact_magic) {
        // Magical Cunning / Eldritch Master (Warlock L2/L20, SRD p. 72; P26).
        const maxRegain = sheet.rules.includes("eldritch_master")
          ? p.pact_magic.slots
          : Math.ceil(p.pact_magic.slots / 2);
        const regained = Math.min(s.pact_slots_spent, maxRegain);
        s.pact_slots_spent -= regained;
        notes.push(
          message("feature.magical_cunning", {
            name: build.name || "Character",
            count: regained,
          }),
        );
      }
      if (feature.heal && feature.target === "self" && !action.manual) {
        if (s.dead) fail(message("refusal.character_dead"));
        const healed = feature.heal.pooled
          ? amount
          : rollDamage([{ dice: feature.heal.dice, bonus: feature.heal.bonus, type: "healing" }], {
              rng,
            }).total;
        const after = Math.min(p.hp.max, current + healed);
        s.hp.current = after >= p.hp.max ? null : after;
        if (current === 0 && healed > 0) regainConsciousness(s, notes);
        notes.push(
          message("play.feature_heals", {
            feature: feature.name,
            amount: after - current,
            capped: after - current < healed,
            rolled: healed,
          }),
        );
      }
      break;
    }
    case "restore_use": {
      const use =
        p.uses.find((u) => u.key === action.key) ??
        fail(message("refusal.no_limited_use", { key: action.key }));
      s.uses_spent[use.key] = Math.max(0, use.spent - (action.amount ?? 1));
      break;
    }
    case "add_condition": {
      const def =
        lookup(catalog.conditions, action.condition) ??
        fail(message("refusal.unknown_condition", { condition: action.condition }));
      if (def.levels) fail(message("refusal.use_set_exhaustion_exhaustion_levels"));
      // Immunity (Mindless Rage while raging): it doesn't take hold.
      if (sheet.condition_immunities.includes(def.id)) {
        notes.push(message("play.immune", { condition: def.name }));
        break;
      }
      if (!s.conditions.includes(def.id)) s.conditions.push(def.id);
      const incapacitated = def.id === "incapacitated" || def.implies.includes("incapacitated");
      if (incapacitated) dropConcentration(message("why.condition", { condition: def.name }));
      break;
    }
    case "remove_condition": {
      if (!s.conditions.includes(action.condition))
        fail(message("refusal.not", { condition: action.condition }));
      s.conditions = s.conditions.filter((c) => c !== action.condition);
      break;
    }
    case "drain": {
      s.max_hp_lost = (s.max_hp_lost ?? 0) + Math.min(action.amount, Math.max(0, p.hp.max - 1));
      s.hp.current = Math.min(
        current,
        (sheet.max_hp?.total ?? 0) - s.max_hp_lost - (s.withered ?? 0),
      );
      break;
    }
    case "set_open_wound": {
      if (action.wound) s.open_wound = action.wound;
      else delete s.open_wound;
      break;
    }
    case "commit_slots": {
      const held: number[] = [];
      for (const level of action.levels) held[level - 1] = (held[level - 1] ?? 0) + 1;
      if (held.length) s.spell_slots_committed = Array.from(held, (x) => x ?? 0);
      else delete s.spell_slots_committed;
      break;
    }
    case "set_inked": {
      if (action.amount) s.inked = Math.min(action.amount, sheet.proficiency_bonus);
      else delete s.inked;
      break;
    }
    case "set_debt": {
      if (action.debt) s.debt = action.debt;
      else delete s.debt;
      break;
    }
    case "make_whole": {
      if (action.what === "max_hp") delete s.max_hp_lost;
      else s.ability_lost = withoutWorst(s.ability_lost);
      break;
    }
    case "weaken": {
      const { ability, amount } = action;
      s.ability_lost = { ...s.ability_lost, [ability]: (s.ability_lost?.[ability] ?? 0) + amount };
      break;
    }
    case "set_exhaustion": {
      if (action.level < 0 || action.level > 6) fail(message("refusal.exhaustion_levels_go"));
      s.exhaustion = action.level;
      if (action.level === 6) {
        s.dead = true;
        notes.push(message("play.exhaustion_dies"));
      }
      break;
    }
    case "set_concentration": {
      if (action.spell && conditionsNow.has("incapacitated"))
        fail(message("refusal.you_cant_concentrate_while"));
      const blocking = sheet.toggles.find((t) => t.active && t.no_spells);
      if (action.spell && blocking)
        fail(message("refusal.you_cant_concentrate_during", { blocking: blocking.name }));
      if (action.spell && s.concentration) {
        notes.push(message("concentration.ends", { spell: s.concentration }));
      }
      s.concentration = action.spell;
      break;
    }
    case "activate": {
      const toggle =
        sheet.toggles.find((t) => t.key === action.key) ??
        fail(message("refusal.no_feature_2", { key: action.key }));
      if (toggle.active) fail(message("refusal.already_active", { toggle: toggle.name }));
      if (toggle.blocked)
        fail(
          message("refusal.toggle_blocked", {
            toggle: toggle.name,
            blocked: toggle.blocked,
            label: toggle.blocked.replaceAll("_", " "),
          }),
        );
      if (toggle.uses) {
        const use = p.uses.find((u) => u.key === toggle.uses);
        if (!use || use.spent >= use.max)
          fail(message("refusal.no_uses_left", { toggle: toggle.name }));
        s.uses_spent[toggle.uses] = (use?.spent ?? 0) + 1;
      }
      s.active.push(toggle.key);
      if (toggle.no_spells) dropConcentration(message("why.toggle", { toggle: toggle.name }));
      // "If you're Charmed or Frightened when you enter your Rage, the condition ends on you."
      const immune = computePlaySheet(build, s, catalog).condition_immunities;
      for (const id of s.conditions.filter((c) => immune.includes(c))) {
        s.conditions = s.conditions.filter((c) => c !== id);
        const name = lookup(catalog.conditions, id)?.name ?? id;
        notes.push(message("play.condition_ends_immune", { condition: name, toggle: toggle.name }));
      }
      break;
    }
    case "deactivate": {
      if (!s.active.includes(action.key)) fail(message("refusal.isnt_active", { key: action.key }));
      s.active = s.active.filter((k) => k !== action.key);
      break;
    }
    case "set_inspiration": {
      s.heroic_inspiration = action.value;
      break;
    }
    case "set_choice": {
      const res = resolve(build, catalog);
      const choice = res.choice(action.key);
      if (!choice?.definition.rest_change)
        fail(message("refusal.isnt_choice_you_change", { key: action.key }));
      // Check the picks the way the builder would, against the build as played today.
      const played = playBuild(build, state, catalog);
      try {
        setChoice(played, catalog, action.key, action.values);
      } catch (error) {
        if (error instanceof BuildError) throw new PlayError(error.details);
        throw error;
      }
      s.choices[action.key] = [...action.values];
      break;
    }
    case "reset_choice": {
      delete s.choices[action.key];
      break;
    }
    case "take_starting_equipment": {
      if (startingEquipmentTaken(s)) fail(message("refusal.starting_equipment_already_inventory"));
      const kit = startingKit(build, catalog, s.next_item);
      if (!kit.inventory.length && !kit.gp) fail(message("refusal.build_no_starting_equipment"));
      s.inventory.push(...kit.inventory);
      s.next_item += kit.inventory.length;
      s.currency.gp += kit.gp;
      s.starting_equipment = true;
      const items = kit.inventory.map((i) =>
        message("item.qty", { item: mundaneName(catalog, i.item) ?? i.item, qty: i.qty }),
      );
      if (kit.gp) items.push(message("coins.gp", { amount: kit.gp }));
      notes.push(message("play.starting_equipment", { items }));
      break;
    }
    case "add_item": {
      const qty = Math.max(1, Math.floor(action.qty ?? 1));
      const magic = lookup(catalog.magic_items, action.item);
      if (!magic && !mundaneName(catalog, action.item))
        fail(message("refusal.unknown_item", { item: action.item }));
      let base: string | null = null;
      if (magic?.base) {
        const allowed = allowedBases(catalog, magic);
        base = action.base ?? (allowed.length === 1 ? (allowed[0] as string) : null);
        if (!base)
          fail(message("refusal.say_which_base", { item: magic.name, kind: magic.base.kind }));
        if (!allowed.includes(base as string))
          fail(
            message("refusal.item_cant_be", {
              item: magic.name,
              base: mundaneName(catalog, base as string) ?? (base as string),
            }),
          );
      }
      const variant = magic?.variants.length ? (action.variant ?? null) : null;
      if (magic?.variants.length && !magic.variants.some((v) => v.id === variant)) {
        fail(
          message("refusal.item_choose_variant", {
            item: magic.name,
            variants: magic.variants.map((v) => v.id),
          }),
        );
      }
      const same =
        !magic &&
        s.inventory.find(
          (i) => i.item === action.item && !i.equipped && !i.expires === !action.expires,
        );
      if (same) same.qty += qty;
      else {
        s.inventory.push({
          id: `i${s.next_item++}`,
          item: action.item,
          base,
          variant,
          qty,
          equipped: false,
          attuned: false,
          charges_spent: spentAtFirst(magic),
          notes: "",
          ...(action.expires ? { expires: true } : {}),
        });
      }
      break;
    }
    case "remove_item": {
      const item = needItem(action.id);
      const qty = action.qty ?? item.qty;
      if (qty >= item.qty) s.inventory = s.inventory.filter((i) => i.id !== action.id);
      else item.qty -= qty;
      break;
    }
    case "equip": {
      const item = needItem(action.id);
      item.equipped = action.equipped;
      const kind = wornKind(
        catalog,
        carriedItems(s, catalog).find((c) => c.id === item.id)?.base ?? null,
      );
      // Mage Armor: "The spell ends early if the target dons armor."
      if (action.equipped && kind === "armor") {
        s.lasting = (s.lasting ?? []).filter(
          (x) => !lookup(catalog.spells, x.spell)?.mechanics?.lasts?.unarmored_ac,
        );
      }
      if (action.equipped && kind) {
        // One suit of armor and one Shield at a time: take the other one off.
        const carried = carriedItems(s, catalog);
        for (const other of s.inventory) {
          const otherKind = wornKind(catalog, carried.find((c) => c.id === other.id)?.base ?? null);
          if (other.id !== item.id && other.equipped && otherKind === kind) {
            other.equipped = false;
            notes.push(
              message("play.took_off", {
                item: carried.find((c) => c.id === other.id)?.name ?? other.item,
              }),
            );
          }
        }
      }
      break;
    }
    case "attune": {
      const item = needItem(action.id);
      const magic = lookup(catalog.magic_items, item.item);
      if (action.attuned) {
        if (!magic?.attunement)
          fail(message("refusal.no_attunement", { item: magic?.name ?? item.item }));
        const res = resolve(build, catalog);
        const reason = attunementBlocker(res, magic as MagicItemDef);
        if (reason) fail(reason);
        const count = s.inventory.filter((i) => i.attuned && i.id !== item.id).length;
        const maxAttuned = computeSheet(build, catalog, res).attunement_max;
        if (count >= maxAttuned)
          fail(message("refusal.you_attuned_most_magic", { max_attuned: maxAttuned }));
        notes.push(message("play.attuning"));
      }
      item.attuned = action.attuned;
      break;
    }
    case "use_item": {
      const item = needItem(action.id);
      const magic = lookup(catalog.magic_items, item.item);
      const gear = lookup(catalog.gear, item.item);
      if (gear?.stabilizes) {
        if (item.charges_spent >= gear.stabilizes)
          fail(message("refusal.no_charges_left", { item: gear.name }));
        item.charges_spent += 1;
        break;
      }
      if (magic?.charges != null) {
        if (item.charges_spent >= magic.charges)
          fail(message("refusal.no_charges_left", { item: magic.name }));
        item.charges_spent += 1;
        break;
      }
      if (!magic?.consumable && !gear?.restores)
        fail(message("refusal.not_consumable", { item: magic?.name ?? item.item }));
      const def = magic as MagicItemDef;
      if (def?.heal && !action.spend_only) {
        const rolled = action.roll === undefined ? roll(def.heal, rng) : null;
        const healed = action.roll ?? rolled?.total ?? 0;
        const dice = rolled?.rolls ?? [];
        rng.note?.({ kind: "item", by: undefined, dice, total: healed, why: def.name });
        if (s.dead) fail(message("refusal.character_dead"));
        s.hp.current = Math.min(p.hp.max, current + healed);
        if (s.hp.current >= p.hp.max) s.hp.current = null;
        if (current === 0 && healed > 0) regainConsciousness(s, notes);
        notes.push(message("play.item_heals", { item: def.name, amount: healed }));
      }
      if (item.qty > 1) item.qty -= 1;
      else s.inventory = s.inventory.filter((i) => i.id !== item.id);
      break;
    }
    case "set_charges": {
      const item = needItem(action.id);
      const magic = lookup(catalog.magic_items, item.item);
      if (magic?.charges == null) fail(message("refusal.item_no_charges"));
      if (action.spent < 0 || action.spent > (magic?.charges ?? 0))
        fail(message("refusal.charges_range", { max: magic?.charges ?? 0 }));
      item.charges_spent = action.spent;
      break;
    }
    case "set_away": {
      const item = needItem(action.id);
      if (action.away) item.away = true;
      else delete item.away;
      break;
    }
    case "set_gnawed": {
      const item = needItem(action.id);
      if (action.gnawed) item.gnawed = true;
      else delete item.gnawed;
      break;
    }
    case "set_knots": {
      const item = needItem(action.id);
      if (!lookup(catalog.magic_items, item.item)?.knots)
        fail(message("refusal.no_knots", { item: item.item }));
      if (action.knots) item.knots = action.knots;
      else delete item.knots;
      break;
    }
    case "spend_power": {
      const item = needItem(action.id);
      const magic =
        lookup(catalog.magic_items, item.item) ??
        fail(message("refusal.not_magic", { item: item.item }));
      spendPower(s, item, magic, action.power, action.charges ?? 0, { fail, rng, by });
      break;
    }
    case "buy": {
      const qty = action.qty ?? 1;
      const def = itemPrice(catalog, action.item);
      const each = action.price !== undefined ? priceInCp(action.price) : def.cp;
      if (each === null) {
        fail(message("refusal.no_listed_price_give", { item: def.name }));
      }
      const paid = pay(s.currency, (each as number) * qty);
      if (!paid) {
        fail(
          message("refusal.not_enough_coins", {
            item: def.name,
            price: formatCp((each as number) * qty),
            purse: formatCp(purseValue(s.currency)),
          }),
        );
      }
      s.currency = paid as typeof s.currency;
      const bought = applyAction(build, parseState(s), catalog, {
        type: "add_item",
        item: action.item,
        qty: qty * def.bundle,
        base: action.base,
        variant: action.variant,
      });
      notes.push(
        message("shop.bought", {
          qty: qty * def.bundle,
          item: def.name,
          price: formatCp((each as number) * qty),
        }),
      );
      const all = [...notes, ...bought.messages];
      return { state: bought.state, notes: texts(all), messages: all };
    }
    case "sell": {
      const entry =
        s.inventory.find((i) => i.id === action.id) ??
        fail(message("refusal.no_item", { id: action.id }));
      const qty = action.qty ?? entry.qty;
      if (qty > entry.qty) fail(message("refusal.sell", { qty: entry.qty }));
      const def = itemPrice(catalog, entry.item);
      // "Equipment fetches half its cost when sold."
      const listed = action.price !== undefined ? priceInCp(action.price) : def.cp;
      if (listed === null) fail(message("refusal.no_listed_price_give_2", { item: def.name }));
      const worth =
        action.price !== undefined
          ? (listed as number)
          : Math.floor(((listed as number) * qty) / def.bundle / 2);
      const total = action.price !== undefined ? worth * qty : worth;
      const coins = coinsFor(total);
      for (const c of CURRENCIES) s.currency[c] += coins[c];
      entry.qty -= qty;
      if (entry.qty <= 0) s.inventory = s.inventory.filter((i) => i !== entry);
      notes.push(message("shop.sold", { qty, item: def.name, price: formatCp(total) }));
      break;
    }
    case "adjust_currency": {
      for (const c of CURRENCIES) {
        const next = s.currency[c] + (action.changes[c] ?? 0);
        if (next < 0)
          fail(message("refusal.not_enough_currency", { coin: c, amount: s.currency[c] }));
        s.currency[c] = next;
      }
      break;
    }
    default:
      fail(message("refusal.unknown_action", { type: (action as { type: string }).type }));
  }
  // Pact of the Blade (SRD p. 74; P26): bond ends if you die.
  if (s.dead && s.pact_weapon) s.pact_weapon = null;
  const repaired = reconcileState(build, parseState(s), catalog);
  const all = [...notes, ...repaired.messages];
  // Inked Debts: "Your marks vanish when your Rage ends", until Unpaid Debts.
  if (
    repaired.state.inked &&
    !repaired.state.active.includes("barbarian:rage") &&
    !sheet.rules.includes("unpaid_debts")
  )
    delete repaired.state.inked;
  return { state: repaired.state, notes: texts(all), messages: all };
}

/** Spell slots per level: the build's, and the ones created (Font of Magic) on top. */
function slotTotals(build: readonly number[], state: CharacterState): number[] {
  const created = state.spell_slots_created ?? [];
  const n = Math.max(build.length, created.length);
  return Array.from({ length: n }, (_, i) => (build[i] ?? 0) + (created[i] ?? 0));
}

/**
 * Font of Magic: "expend a spell slot to gain a number of Sorcery Points equal to the slot's
 * level", or "transform unexpended Sorcery Points into one spell slot".
 */
function exchangeSlot(
  feature: FeatureActionLine,
  level: number | undefined,
  s: CharacterState,
  p: PlaySheet["play"],
  notes: Message[],
): void {
  const fail = (reason: Message): never => {
    throw new PlayError([reason]);
  };
  const exchange = feature.slot_exchange as NonNullable<FeatureActionLine["slot_exchange"]>;
  if (level === undefined) {
    fail(message("refusal.slot_level_needed", { feature: feature.name }));
    return;
  }
  const use =
    p.uses.find((u) => u.key === feature.uses) ??
    fail(message("refusal.no_uses", { feature: feature.name }));
  const i = level - 1;
  if (exchange.direction === "to_uses") {
    const slot = p.spell_slots.find((x) => x.level === level);
    if (!slot || slot.spent >= slot.total) fail(message("refusal.no_level_spell_slots", { level }));
    s.spell_slots_spent[i] = (s.spell_slots_spent[i] ?? 0) + 1;
    for (let k = 0; k < s.spell_slots_spent.length; k++) s.spell_slots_spent[k] ??= 0;
    // "You can't have more Sorcery Points than the number shown in the table for your level."
    const gained = Math.min(level, use.spent);
    s.uses_spent[use.key] = use.spent - gained;
    notes.push(
      message("play.slot_to_uses", {
        feature: feature.name,
        level,
        uses: use.name,
        gained,
        lost: level - gained,
      }),
    );
    return;
  }
  const listed = exchange.costs[i];
  if (listed === undefined)
    fail(
      message("refusal.slot_level_too_high", {
        feature: feature.name,
        level: exchange.costs.length,
      }),
    );
  const cost =
    listed ?? fail(message("refusal.slot_level_class_level", { feature: feature.name, level }));
  if (use.spent + cost > use.max)
    fail(message("refusal.uses_left_count", { name: feature.name, left: use.max - use.spent }));
  s.uses_spent[use.key] = use.spent + cost;
  s.spell_slots_created = [...(s.spell_slots_created ?? [])];
  s.spell_slots_created[i] = (s.spell_slots_created[i] ?? 0) + 1;
  for (let k = 0; k < s.spell_slots_created.length; k++) s.spell_slots_created[k] ??= 0;
  notes.push(message("play.uses_to_slot", { feature: feature.name, level, uses: use.name, cost }));
}

/** How many spent slots of a level can come back: not those that hold a planted verse. */
const regainable = (s: CharacterState, level: number): number =>
  Math.max(0, (s.spell_slots_spent[level - 1] ?? 0) - (s.spell_slots_committed?.[level - 1] ?? 0));

/**
 * Arcane Recovery: "you can choose expended spell slots to recover … a combined level equal to no
 * more than half your Wizard level (round up), and none of the slots can be level 6 or higher",
 * once per Long Rest.
 */
function recoverSlots(
  levels: readonly number[],
  s: CharacterState,
  sheet: PlaySheet,
  notes: Message[],
): void {
  const use = sheet.play.uses.find(
    (u) => /:(arcane|natural)-recovery$/.test(u.key) && u.spent < u.max,
  );
  if (!use) throw new PlayError([message("refusal.no_uses", { feature: "Arcane Recovery" })]);
  // Natural Recovery (Circle of the Land, SRD p. 46) is the same for a Druid (our addition).
  const from = use.key.split(":")[0];
  const most = Math.ceil((sheet.classes.find((c) => c.class_id === from)?.level ?? 0) / 2);
  if (levels.reduce((sum, level) => sum + level, 0) > most || levels.some((level) => level > 5))
    throw new PlayError([message("refusal.recover_too_much", { most })]);
  for (const level of levels) {
    const spent = s.spell_slots_spent[level - 1] ?? 0;
    if (!regainable(s, level))
      throw new PlayError([message("refusal.no_spent_level_slot", { level })]);
    s.spell_slots_spent[level - 1] = spent - 1;
  }
  s.uses_spent[use.key] = use.spent + 1;
  notes.push(message("rest.arcane_recovery", { name: use.name, levels: levels.map(String) }));
}

/**
 * Sorcerous Restoration (Sorcerer, SRD p. 66; our addition): "When you finish a Short Rest, you can
 * regain expended Sorcery Points, but no more than a number equal to half your Sorcerer level (round
 * down)", once until a Long Rest.
 */
function recoverPoints(s: CharacterState, sheet: PlaySheet, notes: Message[]): void {
  const find = (id: string) => sheet.play.uses.find((u) => u.key.endsWith(`:${id}`));
  const [use, pool] = [find("sorcerous-restoration"), find("sorcery-points")];
  if (!use || !pool || use.spent >= use.max)
    throw new PlayError([message("refusal.no_uses", { feature: "Sorcerous Restoration" })]);
  const level = sheet.classes.find((c) => c.class_id === "sorcerer")?.level ?? 0;
  const points = Math.min(pool.spent, Math.floor(level / 2));
  s.uses_spent[pool.key] = pool.spent - points;
  s.uses_spent[use.key] = use.spent + 1;
  notes.push(message("rest.sorcerous_restoration", { points }));
}

/** Every active toggle ends (a rest lasts longer than Rage's 10 minutes). */
function endToggles(s: CharacterState, sheet: PlaySheet, notes: Message[], why: Message): void {
  for (const key of s.active) {
    const name = sheet.toggles.find((t) => t.key === key)?.name ?? key;
    notes.push(message("toggle.ends", { toggle: name, why }));
  }
  s.active = [];
}

/** How often one of an item's powers was used since it came back, by what counts its uses. */
export const usesOfPower = (power: ItemPower): string => power.shares ?? power.id;

/** The charges that a new magic item lacks (Rod of Absorption; P46). */
export const spentAtFirst = (magic: MagicItemDef | null | undefined): number =>
  magic?.starts === undefined ? 0 : (magic.charges ?? 0) - magic.starts;

/** Another item takes this one's place in the bag, with the same weapon (P46). */
function becomes(item: ItemInstance, id: string, magic: MagicItemDef): void {
  const base = item.base ?? onlyBase(magic);
  item.item = id;
  item.base = id === base ? null : base;
  item.variant = null;
  item.attuned = false;
  item.charges_spent = 0;
  delete item.powers_spent;
}

/**
 * "If you expend the last charge, roll 1d20. On a 1, the wand crumbles into ashes and is destroyed"
 * (SRD p. 250; P46), and what other items do then. Says whether it is destroyed.
 */
function lastCharge(item: ItemInstance, magic: MagicItemDef, rng: Rng, by: string): boolean {
  const { on_1: one, on_20: twenty } = magic.last_charge ?? {};
  const d20 = rng.int(1, 20);
  const why = `${magic.name}, its last charge`;
  rng.note?.({ kind: "chance", by, dice: [d20], total: d20, why });
  if (d20 === 20 && twenty) {
    const { rolls: dice, total } = roll(twenty, rng);
    rng.note?.({ kind: "item", by, dice, total, why: `${magic.name}, charges regained` });
    item.charges_spent = Math.max(0, item.charges_spent - total);
  }
  if (d20 !== 1 || !one) return false;
  const does = one === "destroyed" ? "is destroyed" : "loses its powers";
  rng.note?.({ kind: "item_does", by, dice: [], item: magic.name, does });
  if (one !== "destroyed") becomes(item, one, magic);
  return one === "destroyed";
}

/** Takes what a magic item's power costs from it: charges, a use, or the item (our addition). */
export function spendPower(
  s: { inventory: ItemInstance[] },
  item: ItemInstance,
  magic: MagicItemDef,
  powerId: string | undefined,
  charges: number,
  { fail, rng, by = "" }: { fail: (why: Message) => never; rng: Rng; by?: string },
): void {
  const power = magic.powers?.find((x) => x.id === powerId);
  if (powerId !== undefined && !power) {
    fail(message("refusal.no_power", { item: magic.name, power: powerId }));
  }
  if (charges > (magic.charges ?? 0) - item.charges_spent) {
    fail(message("refusal.no_charges_left", { item: magic.name }));
  }
  item.charges_spent += charges;
  if (power?.uses !== undefined) {
    const key = usesOfPower(power);
    const spent = item.powers_spent?.[key] ?? 0;
    if (spent >= power.uses) fail(message("refusal.no_uses_left", { toggle: power.name }));
    item.powers_spent = { ...item.powers_spent, [key]: spent + 1 };
  }
  const isLast = charges > 0 && magic.charges != null && item.charges_spent >= magic.charges;
  const gone = isLast && magic.last_charge ? lastCharge(item, magic, rng, by) : false;
  if (!power?.uses_up && !gone) return;
  if (item.qty > 1) item.qty -= 1;
  else s.inventory = s.inventory.filter((i) => i.id !== item.id);
}

/** Gives an item's powers back the uses that this rest restores. */
function restoreUses(item: ItemInstance, catalog: Catalog, rest: "short" | "long"): void {
  if (!item.powers_spent) return;
  const powers = lookup(catalog.magic_items, item.item)?.powers ?? [];
  const kept = Object.entries(item.powers_spent).filter(([key]) =>
    powers.some(
      (p) =>
        usesOfPower(p) === key &&
        (p.recharge === "never" || (rest === "short" && p.recharge === "long")),
    ),
  );
  if (kept.length) item.powers_spent = Object.fromEntries(kept);
  else delete item.powers_spent;
}

/** A Long Rest stands for the next dawn, when most magic items regain charges and uses. */
function rechargeItem(item: ItemInstance, catalog: Catalog, rng: Rng): void {
  restoreUses(item, catalog, "long");
  const regains = lookup(catalog.magic_items, item.item)?.regains;
  if (!regains || !item.charges_spent) return;
  const back =
    regains === "all"
      ? item.charges_spent
      : typeof regains === "number"
        ? regains
        : roll(regains, rng).total;
  item.charges_spent = Math.max(0, item.charges_spent - back);
}

function regainConsciousness(s: CharacterState, notes: Message[]): void {
  s.death_saves = { successes: 0, failures: 0 };
  s.stable = false;
  if (s.conditions.includes("unconscious")) {
    s.conditions = s.conditions.filter((c) => c !== "unconscious");
    if (!s.conditions.includes("prone")) s.conditions.push("prone");
    notes.push(message("play.conscious"));
  }
}

/** Indomitable's reroll bonus (the Fighter level) while a use is left, else `null`. */
function indomitableBonus(sheet: PlaySheet): number | null {
  const use = sheet.play.uses.find((u) => u.key.endsWith(":indomitable"));
  if (!use || use.spent >= use.max) return null;
  return sheet.classes.find((c) => c.class_id === "fighter")?.level ?? null;
}

/** An item's listed price (copper, per bundle) and its bundle size. */
function itemPrice(
  catalog: Catalog,
  id: string,
): { name: string; cp: number | null; bundle: number } {
  const gear = lookup(catalog.gear, id);
  if (gear) return { name: gear.name, cp: priceInCp(gear.cost), bundle: gear.bundle };
  const priced =
    lookup(catalog.weapons, id) ?? lookup(catalog.armor, id) ?? lookup(catalog.tools, id);
  if (priced) return { name: priced.name, cp: priceInCp(priced.cost), bundle: 1 };
  const magic = lookup(catalog.magic_items, id);
  if (magic) return { name: magic.name, cp: null, bundle: 1 };
  throw new PlayError([message("refusal.unknown_item", { item: id })]);
}

/** Pounds in a listed weight: `8 lb.`, `1/2 lb.`, `58½ lb.`, `5 lb. (full)`; `null` if none. */
function pounds(weight: string): number | null {
  const m = /^(\d+)?(½|\s*1\/2)?(?:\s*lb)?/.exec(weight.trim());
  if (!m || (!m[1] && !m[2])) return null;
  return Number(m[1] ?? 0) + (m[2] ? 0.5 : 0);
}

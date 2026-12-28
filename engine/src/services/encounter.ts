/**
 * Encounters: initiative, rounds and turns, the action economy, and applying the results of
 * attacks, spells and saving throw effects to monsters and characters.
 *
 * Like play, every change is a JSON action applied by `applyEncounterAction`, which checks it
 * against the rules and throws `EncounterError` otherwise. Characters are referenced by key: the
 * caller passes their build and state in `characters`, and gets changed states back in `states`.
 */

import { type Catalog, lookup } from "../content/catalog";
import type { CharacterBuild } from "../models/build";
import {
  type Ability,
  DAMAGE_TYPES,
  type DamageType,
  type DamageWhen,
  type ItemHit,
  type ItemPower,
  type Modifier,
  ModifierSchema,
  type MonsterAction,
  MonsterActionSchema,
  type MonsterDef,
  MonsterEffectSchema,
  type ResourceDef,
  SKILL_ABILITY,
  type Skill,
  type SpellArea,
  type SpellDef,
  SpellMechanicsSchema,
  type SummonOverrides,
  type SummonSpec,
  SummonSpecSchema,
} from "../models/content";
import {
  type CunningStrike,
  type EffectEnd,
  type Encounter,
  type EncounterAction,
  EncounterActionSchema,
  type EncounterCombatant,
  EncounterCombatantSchema,
  type EncounterEffect,
  EncounterSchema,
  type EncounterSettingsInput,
  EncounterSettingsSchema,
  type Help,
  type MasteryMark,
  type MetamagicOption,
  type Pending,
  type PointOfInterest,
  type SpellMark,
  type SummonRequest,
  type Zone,
  ZoneSchema,
} from "../models/encounter";
import { type EncounterEvent, FORCEABLE_REFUSALS, type RefusalCode } from "../models/events";
import type { Message } from "../models/messages";
import { type CharacterState, type PlayAction, SPELL_SHAPES } from "../models/state";
import {
  type AreaPlacement,
  areaSquares,
  distanceToPoint,
  type GridPoint,
  type GridSpace,
  inArea,
} from "../rules/areas";
import { resolve } from "../rules/build-resolution";
import {
  type CastOptions,
  cantripTier,
  castSpell,
  type SaveActionResult,
  type SpellCastResult,
  type SpellTargetResult,
  saveAgainst,
  useSaveAction,
} from "../rules/casting";
import {
  type AttackResult,
  armorModes,
  attackMode,
  type BeforeReaction,
  type CheckResult,
  type Combatant,
  type ConditionMode,
  type ConditionRolls,
  checkAttack,
  spellcastingFor,
  combatantFromMonster,
  type D20TestResult,
  type Decide,
  type Decision,
  d20Or,
  deathSaveModifiers,
  decision,
  type HitReroll,
  isDisguise,
  lastingDice,
  type ModeReason,
  makeAttack,
  modeReason,
  monsterSpells,
  overcomes,
  type ParryReaction,
  type ReactableRoll,
  type RollMode,
  type RollReaction,
  type RollToCome,
  reactBefore,
  resistsMagic,
  resolveMode,
  rollAbilityCheck,
  rollD20,
  rollD20Test,
  rollDeathSave,
  likelierSave,
  rollSavingThrow,
  type SaveActionLine,
  type SaveResult,
} from "../rules/combatant";
import {
  adjustDamage,
  type DamageInstance,
  type DamagePart,
  formatDamage,
  lessDamage,
  lowDice,
  mostOf,
  type RolledDamage,
  rollDamage,
  takeDamage,
} from "../rules/damage";
import { abilityModifier, parseDiceExpression, roll } from "../rules/dice";
import {
  type AirPoint,
  type CallerGrid,
  type CoverDegree,
  coverDegree,
  findPath,
  reachable,
  type Wall as GridWall,
  type Ground,
  gridDistance,
  lineClear,
  type Occupant,
  obstacles,
  type Senses,
  segmentsMeet,
  spaceCorners,
  spaceForSize,
  spaceSquares,
  key as squareKey,
  stepBlocked,
  stepCost,
  straightPath,
  type Terrain,
} from "../rules/grid";
import { withBonus } from "../rules/items";
import { message, plainMessage, ruleReason, texts, toMessage } from "../rules/messages";
import { becauseOf, mathRng, passNotes, type Rng } from "../rules/rng";
import {
  challenge,
  formedMonster,
  isBeast,
  type MonsterForm,
  type ShapeSource,
  senseFeet,
  shapedMonster,
  shiftOf,
} from "../rules/shapes";
import type { AttackLine, FeatureActionLine } from "../rules/sheet";
import { type SummonVars, summonLimit, summonMonster } from "../rules/summons";
import { TemplateError } from "../rules/templates";
import {
  bodyOf,
  depthOf,
  groundBetween,
  isBuried,
  leapOf,
  sharesSpace,
  slowedByExhaustion,
  sunDamage,
  traitWith,
  usesWeapon,
  withChoices,
  withTraits,
} from "../rules/traits";
import {
  type ByHandRoll,
  type CheckedCost,
  checkCosts,
  type DeclaredRolls,
  monsterCastLine,
  rollWith,
  strikeDice,
} from "./by-hand";
import { encounterEvents } from "./events";
import { type HighestTools, highestSpells } from "./highest-spells";
import {
  type CarriedPower,
  type Carrier,
  carriedPowers,
  classesOf,
  extraHitPoints,
  grantsOf,
  speedWithItems,
  withItems,
} from "./items";
import {
  countDown,
  effectEnding,
  type SweepCombatant,
  type SweepReason,
  summonEnding,
  sweepOutcome,
} from "./lifetimes";
import {
  attachedTo,
  EMPTY,
  nestledIn,
  chargedFeet,
  hangsOn,
  heldBy,
  insideOf,
  lineAdvantage,
  lineBusy,
  type MonsterTools,
  monsterEffects,
  placeOf,
  swallowedApart,
} from "./monster-effects";
import {
  applyAction,
  carriedItems,
  combatantFromCharacter,
  computePlaySheet,
  PlayError,
  playedSize,
  spendPower,
  withoutWorst,
} from "./play";
import { refusalCode } from "./refusals";
import { afterCast, castTurnRefusals, dazeRefusal, planMetamagic, turnUses } from "./spell-turn";
import {
  ATTACK_ACTION,
  CANTRIP_ATTACK,
  CAST_ACTION,
  isGranted,
  maneuverSkills,
  subclassFeatures,
  superiorityOf,
} from "./subclasses";
import {
  canTurnPsychic,
  isWarlocks,
  neededComponents,
  psychicSpell,
  schoolOf,
  UNBOUND,
} from "./subclasses-fifth";
import { ELEMENTS, isRooted, SMITTEN } from "./subclasses-second";
import { burnsOf } from "./subclasses-third";
import { brewDose, hexedBy, type SaveSource, witchcraft } from "./witchcraft";
import { wonderOf } from "./wonder";

export class EncounterError extends Error {
  override name = "EncounterError";
  readonly messages: readonly string[];
  /** A code per message, for a UI (`REFUSAL_CODES`). */
  readonly codes: readonly RefusalCode[];
  /** The same as `messages`, as data to translate: a code, its parameters and the English text. */
  readonly details: readonly Message[];
  /** With `force`: the refusals overridden before the one that stopped the action. */
  overridden: readonly Message[] = [];
  constructor(messages: readonly (Message | string)[]) {
    const details = messages.map(toMessage);
    super(texts(details).join("; "));
    this.details = details;
    this.messages = texts(details);
    this.codes = this.messages.map(refusalCode);
  }
}

export interface CharacterRef {
  readonly build: CharacterBuild;
  readonly state: CharacterState;
}

export interface EncounterContext {
  readonly catalog: Catalog;
  /** Characters by the key their combatants use (`character`). */
  readonly characters?: Readonly<Record<string, CharacterRef>>;
  readonly rng?: Rng;
  /** The table's settings (decisions, death saves, positions); each one defaults when left out. */
  readonly settings?: EncounterSettingsInput;
  /** A map the caller keeps, used for distances, steps, cover, areas and sight. */
  readonly grid?: CallerGrid;
  /** Combatants that hold no weapon now, which the caller keeps track of: they can't Parry. */
  readonly empty_handed?: readonly string[];
  /** Combatants that hold a weapon that isn't a Monk weapon, likewise: Martial Arts doesn't work. */
  readonly other_weapons?: readonly string[];
  /** Only whether an action is allowed is asked: nobody casts Counterspell on it. */
  readonly trial?: boolean;
}

/**
 * An action rolled by hand (`roll`), a free roll: the actor's dice, with no target, no action
 * economy, nothing spent and no outcome. The table applies what happens (`effects`) and pays
 * its costs (`spend`) if it wants to.
 */
export interface DeclaredResult {
  readonly manual: true;
  /** Who acted (combatant id). */
  readonly by: string;
  readonly action: "attack" | "unarmed" | "cast" | "feature" | "save_action" | "legendary";
  /** The attack, spell, feature, saving throw effect or legendary action. */
  readonly name: string;
  /** A spell's slot level (`null` for a cantrip or anything else). */
  readonly slot_level: number | null;
  readonly rolls: DeclaredRolls;
  /**
   * What it costs, nothing spent: each cost and whether it can be paid now, with the reason when
   * it can't (`spend` pays them).
   */
  readonly costs: readonly CheckedCost[];
}

export interface EncounterResult {
  readonly encounter: Encounter;
  /** Character states changed by the action, by character key. */
  readonly states: Readonly<Record<string, CharacterState>>;
  /** What happened, in English (each one is `messages[i].text`). */
  readonly notes: readonly string[];
  /** The same as `notes`, as data to translate: a code, its parameters and the English text. */
  readonly messages: readonly Message[];
  /**
   * The rolls of an `attack`, `save_action`, `cast`, `legendary`, `check`, `unarmed` or `escape`;
   * what was declared for one played by hand (`manual`).
   */
  readonly result:
    | DeclaredResult
    | AttackResult
    | SaveActionResult
    | SpellCastResult
    | CheckResult
    | SaveResult
    | D20TestResult
    | null;
  /** The decision the action stopped for (also in `encounter.pending`), if any. */
  readonly pending?: Pending | null;
  /** What changed, as data (turns, moves, HP, conditions, resources, effects, zones…). */
  readonly events: readonly EncounterEvent[];
  /**
   * The dice the action drew from `rng`, in order: replaying the action with them (`scriptedRng`)
   * gives the same result (`replayHistory`).
   */
  readonly rolls: readonly number[];
}

/** A new, empty encounter. How the table plays it is in each call's `settings`. */
export function createEncounter(): Encounter {
  return EncounterSchema.parse({});
}

/** Whose turn it is, or `null` before the fight starts. */
export function currentCombatant(encounter: Encounter): EncounterCombatant | null {
  if (encounter.round === 0) return null;
  const id = encounter.order[encounter.turn];
  return encounter.combatants.find((c) => c.id === id) ?? null;
}

/** A curse on a creature: who laid it, its name, and the item it comes from, if it is one. */
interface Curse {
  readonly by: string | null;
  readonly label: string;
  readonly item?: string;
}

/** What a combatant carries its magic items with (our addition). */
export function carrierOf(ctx: EncounterContext, c: EncounterCombatant): Carrier {
  if (c.character === null)
    return {
      inventory: c.items ?? [],
      active: c.active ?? [],
      classes: classesOf(lookup(ctx.catalog.monsters, c.monster ?? ""), ctx.catalog),
    };
  const { build, state } = characterRef(ctx, c);
  const { classes, rules } = computePlaySheet(build, state, ctx.catalog);
  const reads_all = rules.includes("use_magic_device");
  return { ...state, classes: classes.map((x) => x.class_id), reads_all };
}

/** Battering Roots and Elemental Attunement take some attacks 10 feet further (P53; our addition). */
function reaching(e: Encounter, c: EncounterCombatant, base: Combatant): Combatant["attacks"] {
  const own = e.order[e.turn] === c.id;
  const roots = own && base.rules.includes("battering_roots");
  const attuned = base.rules.includes("elemental_attunement");
  if (!roots && !attuned) return base.attacks;
  return base.attacks.map((a) =>
    (roots && isRooted(a)) || (attuned && a.name === "Unarmed Strike")
      ? { ...a, reach: (a.reach ?? 5) + 10 }
      : a,
  );
}

/** Fanatical Focus and the maneuvers for checks, while they can be used (P50, P53; our addition). */
function subclassRolls(
  c: EncounterCombatant,
  ref: ReturnType<typeof characterRef>,
  rules: readonly string[],
  ctx: EncounterContext,
): Pick<Combatant, "fanatical_focus" | "living_legend" | "maneuver_checks"> {
  const skills = maneuverSkills(rules);
  const focus = rules.includes("fanatical_focus") && !c.refocused;
  const legend =
    rules.includes("living_legend") &&
    !c.used.reaction &&
    !conditionsOf(ctx, c).has("incapacitated") &&
    !conditionSays(ctx, c, "no_reactions");
  if (!skills.length && !focus && !legend) return {};
  const sheet = computePlaySheet(ref.build, ref.state, ctx.catalog);
  const raging = sheet.toggles.some((t) => t.active && t.key.endsWith(":rage"));
  const damage = sheet.resources.find((x) => x.name === "Rage Damage")?.value;
  const next = skills.length ? superiorityOf(sheet, c.features_used) : null;
  return {
    ...(focus && raging ? { fanatical_focus: Number(damage ?? 2) } : {}),
    ...(legend ? { living_legend: true } : {}),
    ...(next ? { maneuver_checks: { die: next.die, skills } } : {}),
  };
}

/** A combatant as combat sees it (for `makeAttack`, `castSpell`, `useSaveAction`). */
export function encounterCombatant(
  encounter: Encounter,
  id: string,
  ctx: EncounterContext,
): Combatant {
  const c =
    encounter.combatants.find((x) => x.id === id) ??
    fail(message("refusal.no_combatant_encounter", { id }));
  if (c.monster !== null) {
    const def = lessened(monsterDef(ctx, c), c);
    const base = combatantFromMonster(
      def,
      {
        hp: c.hp ?? maxOf(ctx, c),
        max_hp: maxOf(ctx, c),
        temp_hp: c.temp_hp,
        conditions: c.conditions,
        in_lair: c.in_lair,
        legendary_resistance_used: c.legendary_resistance_used,
        auto_legendary_resistance: c.auto_legendary_resistance,
      },
      { conditions: ctx.catalog.conditions },
    );
    // An ability waiting to recharge can't be used.
    const locked = modifiersOn(encounter, c.id).flatMap(({ modifier: m }) => m.locks ?? []);
    const ready = (name: string) => !c.expended.includes(name) && !locked.includes(name);
    // Investment of the Chain Master (SRD p. 73; P26): familiar uses Warlock's spell save DC.
    let ownerDc: number | null = null;
    if (c.summon?.chain_master) {
      const by = encounter.combatants.find((x) => x.id === c.summon?.by);
      if (by && by.character !== null) {
        const ref = characterRef(ctx, by);
        const sc = computePlaySheet(ref.build, ref.state, ctx.catalog).spellcasting;
        const dc = sc.find((x) => x.list === "warlock")?.save_dc ?? sc[0]?.save_dc ?? null;
        if (dc !== null) ownerDc = dc;
      } else if (typeof c.summon.vars.spell_dc === "number" && c.summon.vars.spell_dc > 0) {
        ownerDc = c.summon.vars.spell_dc;
      }
    }
    const own = {
      ...base,
      ...(c.size ? { size: sizeOf(ctx, c) ?? null, space: spaceForSize(c.size) } : {}),
      ...(c.heads ? { attacks_per_action: Math.max(1, c.heads.alive) } : {}),
      ...(c.hastened ? { attacks_per_action: base.attacks_per_action + c.hastened } : {}),
      // Hag-Ridden (P35): "it makes one fewer attack, to a minimum of one".
      ...(hagRidden(ctx, c)
        ? {
            attacks_per_action: Math.max(
              1,
              (c.heads ? Math.max(1, c.heads.alive) : base.attacks_per_action) +
                (c.hastened ?? 0) -
                1,
            ),
          }
        : {}),
      id: c.id,
      name: c.name,
      inspiration_die: c.inspiration?.die ?? null,
      attacks: base.attacks
        .filter((a) => ready(a.name))
        .map((a) => (c.shattered ? withoutAntlers(def, a) : a)),
      save_actions: base.save_actions
        .filter((a) => ready(a.name) && inTurn(def, c, a.name))
        .map((sa) => (ownerDc !== null ? { ...sa, dc: ownerDc } : sa)),
      ...(ownerDc !== null
        ? { spellcasting: base.spellcasting.map((sc) => ({ ...sc, save_dc: ownerDc as number })) }
        : {}),
    };
    return withDodge(ctx, encounter, c, withItems(own, c, ctx.catalog));
  }
  const ref = characterRef(ctx, c);
  const other_weapon = ctx.other_weapons?.includes(c.id) ?? false;
  const base = combatantFromCharacter(ref.build, ref.state, ctx.catalog, { other_weapon });
  // A form's ability waiting to recharge (a Giant Spider's Web).
  const ready = c.expended.length
    ? { save_actions: base.save_actions.filter((a) => !c.expended.includes(a.name)) }
    : {};
  const shadowy = [
    ...shadowyForm(ctx, c, base.rules),
    ...(c.braced ?? []),
    ...shelteredBy(ctx, encounter, c),
  ];
  return withDodge(ctx, encounter, c, {
    ...base,
    ...ready,
    ...(hagRidden(ctx, c) ? { attacks_per_action: Math.max(1, base.attacks_per_action - 1) } : {}),
    id: c.id,
    name: c.name,
    inspiration_die: c.inspiration?.die ?? null,
    ...subclassRolls(c, ref, base.rules, ctx),
    attacks: reaching(encounter, c, base),
    // Peerless Aim: not "again until the start of your next turn" (our addition).
    ...(c.aimed ? { peerless_aim: false } : {}),
    ...(shadowy.length
      ? {
          defenses: {
            ...base.defenses,
            resistances: [...(base.defenses.resistances ?? []), ...shadowy],
          },
        }
      : {}),
  });
}

/** What someone does for another (Who?; P38). An area takes in whoever is there. */
const HELPFUL: ReadonlySet<string> = new Set([
  "cast",
  "feature",
  "help",
  "undo",
  "use",
  "use_item",
  "wake",
]);

/** An attack without the damage that went with what has shattered (Glass Antlers; P38). */
const withoutAntlers = <T extends { name: string; damage_parts: readonly DamagePart[] }>(
  def: MonsterDef,
  a: T,
): T => {
  const lost = traitWith(def, "shatters")?.shatters;
  return lost?.attack === a.name
    ? { ...a, damage_parts: a.damage_parts.filter((d) => d.type !== lost.loses) }
    : a;
};

/** Under a curse that takes one of its attacks away (Hag-Ridden; P35). */
const hagRidden = (ctx: EncounterContext, c: EncounterCombatant): boolean =>
  (c.monster !== null ? c.conditions : characterRef(ctx, c).state.conditions).some(
    (id) => lookup(ctx.catalog.conditions, id)?.fewer_attacks === true,
  );

/** A monster's Hit Point maximum: its stat block's, or its own, less what is drained of it. */
export const maxOf = (ctx: EncounterContext, c: EncounterCombatant): number =>
  Math.max(1, (c.max_hp ?? monsterDef(ctx, c).hit_points) - (c.max_hp_lost ?? 0));

/** Whether an ability that takes turns with others is the next one (First Roar, Second Roar). */
function inTurn(def: MonsterDef, c: EncounterCombatant, name: string): boolean {
  const next = def.actions.find((a) => a.name === name)?.sequence;
  return !next || (c.daily_used[next.of] ?? 0) === next.n - 1;
}

/** A stat block with the ability scores the creature has left, and the saves that go with them. */
function lessened(def: MonsterDef, c: EncounterCombatant): MonsterDef {
  if (!c.ability_lost) return def;
  const abilities = { ...def.abilities };
  const saving_throws = { ...def.saving_throws };
  for (const [a, lost] of Object.entries(c.ability_lost) as [Ability, number][]) {
    const was = abilities[a];
    abilities[a] = Math.max(0, was - lost);
    saving_throws[a] += abilityModifier(abilities[a]) - abilityModifier(was);
  }
  return { ...def, abilities, saving_throws };
}

/** The nonmagical armor it wears, that can corrode: a character's, or a stat block's gear. */
function armorOf(
  ctx: EncounterContext,
  c: EncounterCombatant,
  metal = false,
): { id: string; name: string; base: number } | null {
  const suits = Object.values(ctx.catalog.armor).filter(
    (a) => a.category !== "shield" && (!metal || metalArmor(ctx, a.id)),
  );
  if (c.monster !== null) {
    const { gear } = monsterDef(ctx, c);
    const worn = suits.find((a) => (gear ?? "").toLowerCase().includes(a.name.toLowerCase()));
    if (!worn || (c.corroded?.armor ?? 0) >= worn.base_ac - 10) return null;
    return { id: worn.id, name: worn.name, base: worn.base_ac };
  }
  for (const i of characterRef(ctx, c).state.inventory) {
    const worn = i.equipped ? suits.find((a) => a.id === i.item) : undefined;
    if (worn) return { id: i.id, name: worn.name, base: worn.base_ac };
  }
  return null;
}

/** Without a charge or its Reaction, a Ring of Evasion doesn't help (our addition). */
function withReaction(
  ctx: EncounterContext,
  e: Encounter,
  c: EncounterCombatant,
  view: Combatant,
): Combatant {
  if (!view.rules.includes("evasion_charges")) return view;
  const charged = carrierOf(ctx, c).inventory.some((x) => {
    const magic = lookup(ctx.catalog.magic_items, x.item);
    if (!magic?.grants.rules.includes("evasion_charges")) return false;
    return (magic.charges ?? 0) > x.charges_spent;
  });
  const free =
    !c.used.reaction &&
    !conditionSays(ctx, c, "no_reactions") &&
    !lastingSays(e, c.id, "no_reactions") &&
    !conditionsOf(ctx, c).has("incapacitated");
  if (charged && free) return view;
  return { ...view, rules: view.rules.filter((r) => r !== "evasion_charges") };
}

/** The Nature's Sanctuary of its side that a creature stands in, if any (SRD p. 46). */
function shelterOf(ctx: EncounterContext, e: Encounter, c: EncounterCombatant): Zone | undefined {
  if (!c.position || !e.zones.some((z) => z.shelters)) return undefined;
  const own = spaceSquares(c.position, spaceOf(ctx, c)).map(squareKey);
  return e.zones.find((z) => {
    if (!z.shelters || !alliesOf(e, z.by, c)) return false;
    const squares = zoneArea(e, ctx, z);
    return !!squares && own.some((x) => squares.has(x));
  });
}
/** "your allies gain the current Resistance of your Nature's Ward while there". */
function shelteredBy(ctx: EncounterContext, e: Encounter, c: EncounterCombatant): string[] {
  const shelter = shelterOf(ctx, e, c);
  return shelter?.shelters?.resistance && shelter.by !== c.id ? [shelter.shelters.resistance] : [];
}

/** What the spell of a lasting area does. */
const spellOf = (ctx: EncounterContext, z: Zone) =>
  lookup(ctx.catalog.spells, z.spell)?.mechanics ?? null;

/** Whether a creature is kept out of, or in, this area (Antilife Shell). */
function isBarred(ctx: EncounterContext, z: Zone, c: EncounterCombatant): boolean {
  const except = spellOf(ctx, z)?.zone?.bars_except;
  const type = except && creatureTypeOf(ctx, c).toLowerCase();
  return !!except && !except.some((x) => x.toLowerCase() === type);
}

/** Whether the way between two spaces goes through one of these squares. */
function goesThrough(a: GridSpace, b: GridSpace, squares: ReadonlySet<string>): boolean {
  const middle = ({ position: p, size }: GridSpace) => ({ x: p.x + size / 2, y: p.y + size / 2 });
  const [from, to] = [middle(a), middle(b)];
  const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) * 20);
  for (let i = 0; i <= steps; i++) {
    const x = from.x + ((to.x - from.x) * i) / steps;
    const y = from.y + ((to.y - from.y) * i) / steps;
    if (squares.has(`${Math.floor(x)},${Math.floor(y)}`)) return true;
  }
  return false;
}

/** Weapons without a metal head or blade. */
const WOODEN = new Set([
  "club",
  "greatclub",
  "quarterstaff",
  "sling",
  "shortbow",
  "longbow",
  "blowgun",
  "whip",
]);
/** Medium or Heavy armor that isn't hide. */
const metalArmor = (ctx: EncounterContext, id: string): boolean =>
  ["medium", "heavy"].includes(lookup(ctx.catalog.armor, id)?.category ?? "") &&
  id !== "hide-armor";
const metalWeapon = (ctx: EncounterContext, id: string): boolean =>
  !!lookup(ctx.catalog.weapons, id) && !WOODEN.has(id);

/** A nonmagical metal weapon it attacks with, by the name of the attack (Antennae). */
function rustable(ctx: EncounterContext, e: Encounter, c: EncounterCombatant): string | null {
  const weapons = Object.values(ctx.catalog.weapons);
  const line = encounterCombatant(e, c.id, ctx).attacks.find((a) => {
    if (a.magical || a.name === "Unarmed Strike" || /\+\d/.test(a.name)) return false;
    const kinds = weapons.filter((w) => usesWeapon(a, [w.name]));
    // The longest name is the weapon's own: a Greatclub isn't a Club.
    kinds.sort((x, y) => y.name.length - x.name.length);
    return !!kinds[0] && metalWeapon(ctx, kinds[0].id);
  });
  return line?.name ?? null;
}

/**
 * The metal something wears or holds, for Heat Metal: Medium or Heavy armor that isn't hide, else a
 * weapon with a metal head or blade. A stat block says so under Gear or by the name of its attack.
 */
export function metalOn(ctx: EncounterContext, c: EncounterCombatant): "armor" | "weapon" | null {
  if (statBlockOf(ctx, c) && c.monster === null) return null; // merged into its form
  if (c.monster !== null && c.shape) return null;
  const heavy = (id: string) => metalArmor(ctx, id);
  const isMetal = (id: string) => metalWeapon(ctx, id);
  if (c.character !== null) {
    const items = characterRef(ctx, c).state.inventory.map((i) => ({ ...i, is: i.base ?? i.item }));
    if (items.some((i) => i.equipped && heavy(i.is))) return "armor";
    return items.some((i) => isMetal(i.is)) ? "weapon" : null;
  }
  const def = monsterDef(ctx, c);
  const gear = (def.gear ?? "").split(/,\s*/).map(slugify);
  if (gear.some((id) => heavy(id) || heavy(`${id}-armor`))) return "armor";
  const attacks = def.actions.filter((a) => a.attack).map((a) => slugify(a.name));
  return [...gear, ...attacks].some((id) => isMetal(id.replace(/s$/, "")) || isMetal(id))
    ? "weapon"
    : null;
}

/** The label of the Invisible condition from Merge with Shadows. */
const MERGED = "Merge with Shadows";
/** What the Assassin's Envenom Weapons adds to a failed save against Cunning Strike's Poison. */
const ENVENOM = { dice: "2d6", type: "poison" };

/** Whether all of `c`'s space is in Dim Light or Darkness, by the caller's map (our addition). */
export function inShadow(ctx: EncounterContext, c: EncounterCombatant): boolean {
  const light = lightOn(ctx, c);
  return light !== null && light !== "bright";
}

/** The light in a creature's space, by the caller's map, or `null`. It's dark under the ground. */
function lightOn(ctx: EncounterContext, c: EncounterCombatant): "bright" | "dim" | "dark" | null {
  if (!c.position || !ctx.grid?.light) return null;
  return isBuried(c) ? "dark" : ctx.grid.light(c.position, spaceOf(ctx, c));
}

/** What the ground is like where a creature is, by the caller's map, or `null` (our addition). */
function groundUnder(ctx: EncounterContext, c: EncounterCombatant): Ground | null {
  if (!c.position || !ctx.grid?.ground) return null;
  return ctx.grid.ground({ ...c.position, altitude: c.altitude }, spaceOf(ctx, c));
}

/** Under the snow (P38): it is there, and the ground where it is has any. */
const isSnowed = (ctx: EncounterContext, c: EncounterCombatant): boolean =>
  c.snowed === true && groundUnder(ctx, c)?.bare !== true;

/**
 * Feels Footsteps (P38): whether someone on the snow has moved or acted since the start of its own
 * last turn. Before its first turn it is walking about like anyone else.
 */
function isFelt(e: Encounter, ctx: EncounterContext, t: EncounterCombatant): boolean {
  if (t.altitude || groundUnder(ctx, t)?.bare) return false;
  return hasStirred(e, t);
}

/** Whether someone has moved or acted since the start of its own last turn, or hasn't had one. */
function hasStirred(e: Encounter, t: EncounterCombatant): boolean {
  const waits = e.round <= 1 && e.order.indexOf(t.id) > e.turn;
  return waits || t.moved > 0 || t.used.action || t.used.bonus_action || t.used.reaction;
}

/**
 * Whether `c`, which goes by vibration, doesn't notice `t` (The Humming; P38): too far away, and
 * completely still since the start of its own last turn. A spell that it keeps up gives it away.
 */
export function isUnnoticed(
  e: Encounter,
  ctx: EncounterContext,
  c: EncounterCombatant,
  t: EncounterCombatant,
): boolean {
  const feet = traitWith(defOf(ctx, c), "senses_moving")?.senses_moving;
  if (feet === undefined || c.side === t.side || (feetApart(ctx, c, t) ?? 0) <= feet) return false;
  if (hasStirred(e, t) || ctx.settings?.humming?.includes(t.id)) return false;
  // Whoever it holds it doesn't lose.
  if (e.effects.some((x) => x.source === c.id && x.target === t.id && x.condition === "grappled"))
    return false;
  return !(t.monster === null ? characterRef(ctx, t).state.concentration : t.concentration);
}

/**
 * The squares that a creature gets to under the snow with its Speed (From Below; P38): beneath
 * whoever stands there, but not through a wall, rock, ice or water.
 */
export function waysUnder(
  e: Encounter,
  ctx: EncounterContext,
  c: EncounterCombatant,
): ReadonlySet<string> {
  const start = c.position;
  if (!start) return new Set();
  const size = spaceOf(ctx, c);
  const ground = { ...terrainOf(e, ctx, c, 0), creatures: new Map() };
  const bare = (at: AirPoint) => ctx.grid?.ground?.(at, size).bare === true;
  const found = new Set([squareKey(start)]);
  let edge: AirPoint[] = [{ x: start.x, y: start.y, altitude: 0 }];
  for (let left = speedOf(ctx, c, e); left >= 5 && edge.length; left -= 5) {
    const next: AirPoint[] = [];
    for (const at of edge)
      for (const [dx, dy] of AROUND) {
        const to = { x: at.x + dx, y: at.y + dy, altitude: 0 };
        if (found.has(squareKey(to)) || bare(to) || stepBlocked(ground, at, to, size)) continue;
        found.add(squareKey(to));
        next.push(to);
      }
    edge = next;
  }
  return found;
}

/** The eight squares around one. */
const AROUND = [-1, 0, 1].flatMap((dx) =>
  [-1, 0, 1].filter((dy) => dx || dy).map((dy) => [dx, dy] as const),
);

/** Whether a creature is underwater: all of it in the water, by the caller's map (our addition). */
export function isUnderwater(ctx: EncounterContext, c: EncounterCombatant): boolean {
  if (ctx.settings?.swimming === "surface" || !c.position || c.altitude) return false;
  return ctx.grid?.water?.(c.position, spaceOf(ctx, c)) ?? false;
}

/** Whether a creature has a Swim Speed, also while something stops it from moving (our addition). */
export function hasSwimSpeed(ctx: EncounterContext, c: EncounterCombatant, e: Encounter): boolean {
  if (modifiersOn(e, c.id).some(({ modifier: m }) => m.speeds?.swim)) return true;
  if (c.monster === null) {
    const ref = characterRef(ctx, c);
    const free = { ...ref.state, conditions: [] };
    return computePlaySheet(ref.build, free, ctx.catalog).special_speeds.swim > 0;
  }
  if (c.summon?.chain_master?.speed === "swim") return true;
  const { speed } = monsterDef(ctx, c);
  return speedWithItems(c, ctx.catalog, "swim", (kind) => speed[kind] ?? 0) > 0;
}

/** Kinds of weapon in stat blocks that the weapons table doesn't have ("Necrotic Sword", "Harpoon"). */
const OTHER_WEAPONS =
  /(?:^| )(?:Axe|Blade|Bow|Chain|Cudgel|Fork|Hammer|Harpoon|Hook|Pick|Staff|Sword)(?: |$)/;

/**
 * Whether an attack's name is that of a weapon (our addition): one in the weapons table, as in
 * "Ritual Sickle", or another kind. A stat block doesn't say which of its attacks are weapons'.
 */
export const namesWeapon = (catalog: Catalog, attack: string): boolean =>
  OTHER_WEAPONS.test(attack) ||
  Object.values(catalog.weapons).some(({ name }) => ` ${attack} `.includes(` ${name} `));

/** Whether an attack is one with a weapon, of a character or of a stat block (our addition). */
export const isWeaponAttack = (catalog: Catalog, line: AttackLine): boolean =>
  !line.spell_attack && (line.weapon || namesWeapon(catalog, line.name));

/**
 * SRD "Impeded Weapons" (p. 16; our addition): Disadvantage underwater with a ranged weapon, and
 * with a melee weapon that doesn't deal Piercing damage for whoever lacks a Swim Speed.
 */
function isImpeded(
  ctx: EncounterContext,
  e: Encounter,
  c: EncounterCombatant,
  line: AttackLine,
  ranged: boolean,
): boolean {
  if (!isUnderwater(ctx, c) || !isWeaponAttack(ctx.catalog, line)) return false;
  if (ranged) return true;
  // The weapon's own damage type, whatever this attack turns it into (True Strike).
  const own = encounterCombatant(e, c.id, ctx).attacks.find(({ name }) => name === line.name);
  return (own ?? line).damage_type !== "piercing" && !hasSwimSpeed(ctx, c, e);
}

/**
 * A creature's view underwater (SRD p. 16; our addition). "Anything underwater has Resistance to
 * Fire damage", and a ranged attack with a weapon "automatically misses a target beyond the
 * weapon's normal range", so it reaches no farther.
 */
function withWater(ctx: EncounterContext, c: EncounterCombatant, view: Combatant): Combatant {
  if (!isUnderwater(ctx, c)) return view;
  const resistances = view.defenses.resistances ?? [];
  const safe = resistances.includes("fire") || resistances.includes("all");
  return {
    ...view,
    ...(safe
      ? {}
      : { soaked: true, defenses: { ...view.defenses, resistances: [...resistances, "fire"] } }),
    attacks: view.attacks.map((line) =>
      line.range && isWeaponAttack(ctx.catalog, line)
        ? { ...line, range: { normal: line.range.normal, long: line.range.normal } }
        : line,
    ),
  };
}

/** "Being underwater doesn't grant Resistance to this Fire damage" (our addition). */
const BOILS = /Being\s+underwater\s+doesn't\s+grant\s+Resistance/;

/** A monster's stat block, or `null` for a character. */
const defOf = (ctx: EncounterContext, c: EncounterCombatant): MonsterDef | null =>
  c.monster === null ? null : monsterDef(ctx, c);

/** Whether two spaces are over the same ground and touch the same height (our addition). */
const overlap = (
  ctx: EncounterContext,
  a: EncounterCombatant,
  b: EncounterCombatant,
  at: AirPoint | null = a.position && { ...a.position, altitude: a.altitude },
): boolean =>
  !!at &&
  !!b.position &&
  gridDistance(at, spaceOf(ctx, a), b.position, spaceOf(ctx, b)) === 0 &&
  sameHeight(at.altitude ?? 0, spaceOf(ctx, a), b.altitude, spaceOf(ctx, b));

/**
 * Shadowy Form (Boon of the Night Spirit, SRD p. 88; our addition): "While within Dim Light or
 * Darkness, you have Resistance to all damage except Psychic and Radiant."
 */
function shadowyForm(
  ctx: EncounterContext,
  c: EncounterCombatant,
  rules: readonly string[],
): string[] {
  if (!rules.includes("merge_with_shadows") || !inShadow(ctx, c)) return [];
  return DAMAGE_TYPES.filter((type) => type !== "psychic" && type !== "radiant");
}

/**
 * The Dodge action's benefits (SRD "Dodge"): attack rolls against it have Disadvantage, and it
 * makes Dexterity saves with Advantage; lost while Incapacitated or at Speed 0.
 */
/**
 * The monster whose Aura of Authority covers `c` (it or an ally on its side within the aura, not
 * Incapacitated), by name, or `null`; positions only.
 */
export function authorityOver(
  e: Encounter,
  ctx: EncounterContext,
  c: EncounterCombatant,
): string | null {
  if (!c.position) return null;
  for (const x of e.combatants) {
    if (x.monster === null || x.defeated || !x.position || x.side !== c.side) continue;
    const aura = monsterDef(ctx, x).traits.find((t) => t.advantage_aura)?.advantage_aura;
    if (!aura) continue;
    const d = x.id === c.id ? 0 : feetApart(ctx, x, c);
    if (d === null || d > aura.size) continue;
    if (conditionsOf(ctx, x).has("incapacitated")) continue;
    return x.name;
  }
  return null;
}

/** The conditions it can't have while the one who leads its hive is still up (Hive Mind; P38). */
function hiveImmunities(
  ctx: EncounterContext,
  e: Encounter,
  c: EncounterCombatant,
): readonly string[] {
  const led = (statBlockOf(ctx, c)?.traits ?? []).flatMap(({ hive }) =>
    hive &&
    e.combatants.some((x) => x.monster === hive.monster && x.side === c.side && !outOfFight(ctx, x))
      ? hive.conditions
      : [],
  );
  return standsGuard(ctx, c) ? [...led, "prone"] : led;
}

/** Away from home, the Undead Champion's spells deal the other type of damage too (P38). */
const SPELLS_AWAY = new WeakMap<SpellDef, SpellDef>();
function asCastBy(ctx: EncounterContext, c: EncounterCombatant, spell: SpellDef): SpellDef {
  if (ctx.settings?.champion !== "away" || !spell.mechanics) return spell;
  const estranged = traitWith(defOf(ctx, c), "estranged")?.estranged;
  if (!estranged) return spell;
  const { from, to } = estranged;
  const swap = <T extends { type: DamageType }>(parts: readonly T[]): T[] =>
    parts.map((part) => (part.type === from ? { ...part, type: to } : part));
  const { mechanics } = spell;
  const { upcast } = mechanics;
  const made = SPELLS_AWAY.get(spell) ?? {
    ...spell,
    mechanics: {
      ...mechanics,
      damage: swap(mechanics.damage),
      upcast: upcast && { ...upcast, damage: swap(upcast.damage) },
    },
  };
  SPELLS_AWAY.set(spell, made);
  return made;
}

/** Whether it is near the place it guards, where nothing moves it (Waking Elder Dragon; P38). */
export function standsGuard(ctx: EncounterContext, c: EncounterCombatant): boolean {
  if (!c.post || !c.position) return false;
  const feet = traitWith(defOf(ctx, c), "stands_guard")?.stands_guard;
  return feet !== undefined && gridDistance(c.position, spaceOf(ctx, c), c.post, 1) <= feet;
}

/** The conditions it has Advantage on saves against: Hold the Nest, Under the Banner (P38). */
function steadiedAgainst(
  ctx: EncounterContext,
  e: Encounter,
  c: EncounterCombatant,
): readonly string[] {
  const near = (feet: number) =>
    e.combatants.some(
      (x) =>
        x.id !== c.id &&
        x.side === c.side &&
        !outOfFight(ctx, x) &&
        (feetApart(ctx, c, x) ?? Number.POSITIVE_INFINITY) <= feet,
    );
  const own = (statBlockOf(ctx, c)?.traits ?? []).flatMap(({ save_against: rule }) =>
    rule &&
    !rule.others &&
    // "While the trooper can see its company's banner"
    (!rule.banner || (ctx.settings?.banner === "flying" && !conditionsOf(ctx, c).has("blinded"))) &&
    (rule.ally_within === undefined || near(rule.ally_within))
      ? rule.conditions
      : [],
  );
  // Those of someone near it (The Crown's Peace), or whom it sees or hears (The Steward's Word).
  const lent = e.combatants.flatMap((x) => {
    if (x.id === c.id || x.side !== c.side || x.monster === null) return [];
    return (statBlockOf(ctx, x)?.traits ?? []).flatMap(({ save_against: rule }) => {
      if (rule?.shares === undefined || outOfFight(ctx, x)) return [];
      if (conditionsOf(ctx, x).has("incapacitated")) return [];
      if (rule.shares && (feetApart(ctx, c, x) ?? Number.POSITIVE_INFINITY) > rule.shares) return [];
      const has = conditionsOf(ctx, c);
      const heeds = !has.has("deafened") || canSee(e, ctx, c, x);
      return rule.heeded && !heeds ? [] : rule.conditions;
    });
  });
  return [...own, ...lent];
}

/** Condition rolls without one condition's entries (a creature that can't benefit from it). */
function withoutCondition(rolls: ConditionRolls, id: string): ConditionRolls {
  const keep = (list: readonly ConditionMode[]) => list.filter((x) => x.id !== id);
  return {
    ...rolls,
    attack_rolls: keep(rolls.attack_rolls),
    attacked: keep(rolls.attacked),
    attacked_beyond_5ft: keep(rolls.attacked_beyond_5ft),
    initiative: keep(rolls.initiative),
    ability_checks: keep(rolls.ability_checks),
  };
}

/** What lasts on a creature for a while (Bless, Shield of Faith): the newest of each name. */
function modifiersOn(
  e: Encounter,
  id: string,
): { label: string; modifier: Modifier; by: string; mark: SpellMark }[] {
  const newest = new Map<string, string>();
  for (const m of e.marks) if (m.modifier && m.on === id) newest.set(m.label, m.by);
  return e.marks.flatMap((m) =>
    m.modifier && m.on === id && newest.get(m.label) === m.by
      ? [{ label: m.label, modifier: m.modifier, by: m.by, mark: m }]
      : [],
  );
}

/** Whether a condition has no effect on it for a while (Heroism, Aura of Courage). */
const shrugsOff = (e: Encounter, id: string, condition: string): boolean =>
  e.marks.some((m) => m.on === id && m.modifier?.unaffected_by?.includes(condition));

/** Whether anything lasting on a creature says this (Slow: `no_reactions`). */
const lastingSays = (
  e: Encounter,
  id: string,
  rule:
    | "speed_zero"
    | "no_reactions"
    | "action_or_bonus"
    | "no_bonus"
    | "move_or_action"
    | "forgotten"
    | "no_legendary"
    | "no_spells"
    | "one_attack"
    | "spell_fails"
    | "aloft"
    | "wards"
    | "vapor"
    | "befuddled"
    | "upended"
    | "hover",
): boolean => e.marks.some((m) => m.on === id && m.modifier?.[rule] !== undefined);

/** What a spell lets it do with an action more on its turn, while it still has it (Haste). */
export const extraAction = (e: Encounter, c: EncounterCombatant): readonly string[] =>
  c.extra_used || currentCombatant(e)?.id !== c.id
    ? []
    : modifiersOn(e, c.id).flatMap(({ modifier: m }) => m.extra_action ?? []);

/** Whether it has its own action left, or did with it what its additional one allows too. */
export const hasOwnAction = (e: Encounter, c: EncounterCombatant): boolean =>
  !c.used.action || (!!c.first_action && extraAction(e, c).includes(c.first_action));

/** An attack line with a bonus on its attack rolls and its weapon damage. */
function withWeaponBonus(line: AttackLine, bonus: number): AttackLine {
  if (!bonus) return line;
  const more = <T extends AttackLine["damage_parts"] | null>(parts: T) =>
    (parts?.map((p, i) => (i === 0 ? { ...p, bonus: p.bonus + bonus } : p)) ?? null) as T;
  const damage_parts = more(line.damage_parts);
  return {
    ...line,
    attack_bonus: line.attack_bonus + bonus,
    damage: formatDamage(damage_parts),
    damage_parts,
    two_handed_damage_parts: more(line.two_handed_damage_parts),
    light_extra_damage_parts: more(line.light_extra_damage_parts),
    cleave_damage_parts: more(line.cleave_damage_parts),
  };
}

/** A new Strength score for a while (Potion of Giant Strength; our addition). */
function withStrength(view: Combatant, on: readonly { modifier: Modifier }[]): Combatant {
  const score = Math.max(0, ...on.map(({ modifier: m }) => m.strength ?? 0));
  const up = score ? Math.max(0, abilityModifier(score) - view.modifiers.str) : 0;
  if (!up) return view;
  // Finesse with a better Dexterity already counts that.
  const gain = (a: AttackLine) => {
    if (a.kind === "melee" && a.ability === "dex")
      return Math.max(0, abilityModifier(score) - view.modifiers.dex);
    return a.kind === "melee" ? up : 0;
  };
  return {
    ...view,
    modifiers: { ...view.modifiers, str: view.modifiers.str + up },
    saving_throws: { ...view.saving_throws, str: view.saving_throws.str + up },
    ability_checks: { ...view.ability_checks, str: view.ability_checks.str + up },
    attacks: view.attacks.map((line) => {
      const more = gain(line);
      return more ? withBonus(line, more, more) : line;
    }),
  };
}

type Imbued = NonNullable<NonNullable<Modifier["weapon"]>["imbued"]>;
/** A melee weapon's line with another ability and other dice (Shillelagh). */
function imbuedLine(line: AttackLine, how: Imbued | undefined): AttackLine {
  if (!how || line.kind !== "melee") return line;
  const parts = <T extends AttackLine["damage_parts"] | null>(list: T, better: number) =>
    (list?.map((p, i) =>
      i === 0 ? { ...p, dice: how.dice, type: how.type, bonus: p.bonus + better } : p,
    ) ?? null) as T;
  const damage_parts = parts(line.damage_parts, how.better);
  return {
    ...line,
    attack_bonus: line.attack_bonus + how.better,
    damage: formatDamage(damage_parts),
    damage_type: how.type,
    damage_parts,
    two_handed_damage_parts: parts(line.two_handed_damage_parts, how.better),
    light_extra_damage_parts: parts(line.light_extra_damage_parts, 0),
    cleave_damage_parts: parts(line.cleave_damage_parts, 0),
  };
}

/** An Unarmed Strike with what a spell makes of it (Alter Self's claws); other attacks as is. */
function withClaws(line: AttackLine, claws: NonNullable<Modifier["unarmed"]>): AttackLine {
  if (line.name !== "Unarmed Strike") return line;
  const part = { dice: claws.dice, bonus: claws.modifier ?? 0, type: claws.type };
  return {
    ...line,
    attack_bonus: claws.attack_bonus ?? line.attack_bonus,
    damage: formatDamage([part]),
    damage_type: claws.type,
    damage_parts: [part, ...line.damage_parts.slice(1)],
  };
}

/** A creature with the modifiers on it: its AC, and the dice and Advantage on its rolls. */
function withModifiers(e: Encounter, c: EncounterCombatant, view: Combatant): Combatant {
  const on = modifiersOn(e, c.id);
  if (!on.length) return view;
  const floor = Math.max(0, ...on.map(({ modifier: m }) => m.ac_min ?? 0));
  const ac = view.armor_class + on.reduce((sum, { modifier: m }) => sum + m.ac, 0);
  // Magic Weapon: the best bonus on each weapon ("Combining Spell Effects").
  const weapons = new Map<string, number>();
  const imbued = new Map<string, Imbued>();
  for (const { modifier: m } of on) {
    if (!m.weapon) continue;
    const { attack, bonus } = m.weapon;
    if (m.weapon.imbued) imbued.set(attack, m.weapon.imbued);
    weapons.set(attack, Math.max(bonus, weapons.get(attack) ?? 0));
  }
  const all = (what: "resists" | "immune" | "unaffected_by" | "gives" | "save_against") =>
    on.flatMap(({ modifier: m }) => m[what] ?? []);
  const nothing = all("unaffected_by");
  const conditions = [...new Set([...view.conditions, ...all("gives")])];
  const each = <T>(list: (m: Modifier) => readonly T[] | undefined) =>
    on.flatMap(({ modifier: m }) => list(m) ?? []);
  const fists = on.find(({ modifier: m }) => m.unarmed)?.modifier.unarmed;
  const strong = withStrength(view, on);
  // Sacred Weapon (P38): to hit alone, not to the damage.
  const hallowed = (name: string) =>
    Math.max(0, ...on.map(({ modifier: { hallows: h } }) => (h?.attack === name ? h.bonus : 0)));
  const attacks =
    weapons.size || imbued.size
      ? strong.attacks.map((a) =>
          withWeaponBonus(imbuedLine(a, imbued.get(a.name)), weapons.get(a.name) ?? 0),
        )
      : on.some(({ modifier: m }) => m.hallows)
        ? strong.attacks.map((a) => ({ ...a, attack_bonus: a.attack_bonus + hallowed(a.name) }))
        : strong.attacks;
  const size = c.resized && view.size ? resizedTo(view.size, c.resized) : view.size;
  return {
    ...strong,
    size,
    space: size === view.size ? view.space : spaceForSize(size),
    defenses: {
      ...view.defenses,
      resistances: [
        ...(view.defenses.resistances ?? []),
        ...all("resists"),
        ...each((m) => m.resistances),
      ],
      immunities: [
        ...(view.defenses.immunities ?? []),
        ...all("immune"),
        ...each((m) => m.immunities),
      ],
    },
    conditions: conditions.filter((x) => !nothing.includes(x)),
    condition_rolls: nothing.reduce(withoutCondition, view.condition_rolls),
    condition_immunities: [
      ...view.condition_immunities,
      ...nothing,
      ...each((m) => m.condition_immunities),
    ],
    save_against: all("save_against"),
    heals_most: on.some(({ modifier: m }) => m.heals_most),
    attacks: (fists ? attacks.map((a) => withClaws(a, fists)) : attacks).map((a) => {
      const holy = on.find(({ modifier: m }) => m.hallowed?.attack === a.name)?.modifier.hallowed;
      return holy && a.weapon ? { ...a, attack_bonus: a.attack_bonus + holy.bonus } : a;
    }),
    armor_class: Math.max(floor, ac),
    roll_dice: on
      .filter(({ modifier: m }) => m.rolls.length && (m.dice || m.bonus))
      .map(({ label, modifier: m }) => ({
        label,
        rolls: m.rolls,
        abilities: m.abilities,
        dice: m.dice,
        bonus: m.bonus,
        sign: m.sign === "add" ? 1 : -1,
      })),
    // Those for one roll only, or against some creature types, are added as each roll is made.
    roll_modes: on.flatMap(({ label, modifier: m }) =>
      m.mode &&
      !m.once &&
      !m.from_types &&
      !m.only_against_source &&
      !m.spares_source &&
      !m.unless_senses
        ? [{ label, mode: m.mode, rolls: m.rolls, abilities: m.abilities, against: m.against }]
        : [],
    ),
  };
}

/**
 * Frightened (SRD p. 182) hinders attack rolls and checks only "while the source of fear is within
 * line of sight": nothing when every source is known and out of it. The setting `fear` says whether
 * that means seeing the source, or only that nothing on the map is in the way.
 */
function fearOutOfSight(ctx: EncounterContext, e: Encounter, c: EncounterCombatant): boolean {
  const fears = e.effects.filter((x) => x.target === c.id && x.condition === "frightened");
  return (
    fears.length > 0 &&
    fears.every(({ source }) => {
      const by = e.combatants.find((x) => x.id === source);
      if (by === undefined) return false;
      return ctx.settings?.fear === "line" ? !seesSpace(e, ctx, c, by) : !canSee(e, ctx, c, by);
    })
  );
}

/** It's its own turn, and it hasn't made an attack roll on it yet. */
const isFirstAttack = (e: Encounter, c: EncounterCombatant): boolean =>
  !c.attacked && currentCombatant(e)?.id === c.id;

/** Without the conditions that only count for a first attack roll (Evil Eye). */
function withoutFirstOnly(
  ctx: EncounterContext,
  rolls: Combatant["condition_rolls"],
): Combatant["condition_rolls"] {
  const counts = (x: { id: string }) => !lookup(ctx.catalog.conditions, x.id)?.first_attack_only;
  if (rolls.attack_rolls.every(counts)) return rolls;
  return { ...rolls, attack_rolls: rolls.attack_rolls.filter(counts) };
}

function withDodge(
  ctx: EncounterContext,
  encounter: Encounter,
  c: EncounterCombatant,
  plain: Combatant,
): Combatant {
  let modified = withWater(
    ctx,
    c,
    withTraits(
      withModifiers(encounter, c, withReaction(ctx, encounter, c, plain)),
      c,
      defOf(ctx, c),
      () => groundUnder(ctx, c),
      () => lightOn(ctx, c),
      () => isUnderwater(ctx, c),
    ),
  );
  const steady = steadiedAgainst(ctx, encounter, c);
  if (traitWith(defOf(ctx, c), "lucky")) modified = { ...modified, luck: true };
  if (steady.length)
    modified = { ...modified, save_against: [...(modified.save_against ?? []), ...steady] };
  const minded = hiveImmunities(ctx, encounter, c);
  if (minded.length)
    modified = {
      ...modified,
      condition_immunities: [...modified.condition_immunities, ...minded],
    };
  // Conjure Animals: Advantage on Strength saves "while you're within 5 feet of the pack".
  const { position } = c;
  if (position) {
    for (const z of encounter.zones) {
      const saves = z.by === c.id && z.point ? spellOf(ctx, z)?.zone?.braces : undefined;
      if (!saves || gridDistance(z.point as GridPoint, z.space, position, spaceOf(ctx, c)) > 5)
        continue;
      const line = { label: z.label, mode: "advantage" as const, against: false };
      modified = {
        ...modified,
        roll_modes: [
          ...(modified.roll_modes ?? []),
          { ...line, rolls: ["save"], abilities: saves },
        ],
      };
    }
  }
  const calmer =
    plain.conditions.includes("frightened") && fearOutOfSight(ctx, encounter, c)
      ? { ...modified, condition_rolls: withoutCondition(modified.condition_rolls, "frightened") }
      : modified;
  // Blessing of the Trickster (Trickery Domain; P53).
  const original = encounter.marks.some((m) => m.kind === "sly" && m.on === c.id)
    ? { ...calmer, advantages: [...calmer.advantages, "check.stealth" as const] }
    : calmer;
  // Aura of Authority: Advantage on saving throws (attack rolls: in the encounter's modes).
  const hexed = encounter.effects.length ? hexedBy(encounter, ctx, c) : 0;
  const saves = original.saving_throws;
  const layered = hexed
    ? { ...original, saving_throws: { ...saves, cha: saves.cha - hexed } }
    : original;
  const view = authorityOver(encounter, ctx, c)
    ? {
        ...layered,
        advantages: [
          ...original.advantages,
          ...(["str", "dex", "con", "int", "wis", "cha"] as const).map((a) => `save.${a}` as const),
        ],
      }
    : layered;
  // Starry Wisp, Faerie Fire: it "can't benefit from the Invisible condition" (its own attack
  // rolls, the ones against it, and its Initiative).
  // Staggering Blow: Disadvantage on its next saving throw.
  const staggers = encounter.marks.some((m) => m.kind === "staggered" && m.on === c.id);
  // Evil Eye: Disadvantage on "the first attack roll the creature makes on each of its turns".
  const eyed = isFirstAttack(encounter, c)
    ? view
    : { ...view, condition_rolls: withoutFirstOnly(ctx, view.condition_rolls) };
  const seen = encounter.marks.some((m) => m.kind === "revealed" && m.on === c.id)
    ? { ...eyed, condition_rolls: withoutCondition(eyed.condition_rolls, "invisible") }
    : eyed;
  const base = staggers
    ? {
        ...seen,
        condition_rolls: {
          ...seen.condition_rolls,
          save_disadvantage: Object.fromEntries(
            (["str", "dex", "con", "int", "wis", "cha"] as const).map((a) => [a, "staggered"]),
          ),
        },
      }
    : seen;
  if (!c.dodging || base.conditions.includes("incapacitated") || speedOf(ctx, c, encounter) === 0) {
    return base;
  }
  const dodge = {
    mode: "disadvantage",
    condition: "Dodging",
    id: "dodging",
    except_against_source: false,
  } as const;
  const rolls = base.condition_rolls;
  return {
    ...base,
    advantages: [...base.advantages, "save.dex"],
    condition_rolls: {
      ...rolls,
      attacked: [...rolls.attacked, dodge],
      attacked_beyond_5ft: [...rolls.attacked_beyond_5ft, dodge],
    },
  };
}

export function applyEncounterAction(
  encounter: Encounter,
  action: EncounterAction,
  outer: EncounterContext,
  /** `events: false` skips working out `events` (a dry run doesn't need them). */
  { events: withEvents = true }: { events?: boolean } = {},
): EncounterResult {
  const pending = encounter.pending;
  const drawn: number[] = [];
  const base = outer.rng ?? mathRng;
  const counted: EncounterContext = {
    ...outer,
    rng: {
      int: (min, max) => {
        const value = base.int(min, max);
        drawn.push(value);
        return value;
      },
      ...passNotes(base),
    },
  };
  let r: Omit<EncounterResult, "events" | "rolls">;
  if (action.type === "decide") {
    if (!pending) fail(message("refusal.there_no_decision_make"));
    const { use } = action;
    if (typeof use === "string" && !pending.options?.some((x) => x.id === use)) {
      fail(message("refusal.not_an_option", { option: use }));
    }
    // Replay the stopped action with the same dice and one more answer.
    const clear = { ...encounter, pending: null };
    r = attempt(clear, pending.action, counted, pending.rolls, [...pending.answers, use]);
  } else {
    if (pending) {
      const question = pending.question_message ?? plainMessage(pending.question);
      fail(message("refusal.waiting_decision", { question }));
    }
    r = attempt(encounter, action, counted, [], []);
  }
  if (!withEvents) return { ...r, events: [], rolls: drawn };
  const events = encounterEvents(
    encounter,
    r.encounter,
    outer.catalog,
    outer.characters,
    r.states,
    action.type === "decide" && pending ? pending.action : action,
  );
  return { ...r, events, rolls: drawn };
}

/** Thrown when an action needs an answer it doesn't have: the action stops with nothing applied. */
class PendingDecision {
  constructor(
    readonly combatant: string,
    readonly kind: Decision["kind"],
    readonly question: Message,
    readonly recommended: boolean,
    readonly more: Pick<Pending, "options" | "about">,
  ) {}
}

/** Every die in the middle, for a trial. */
const AVERAGE: Rng = { int: (min, max) => Math.floor((min + max) / 2) };

/** Run an action with recorded dice; a decision without an answer leaves it pending. */
function attempt(
  encounter: Encounter,
  action: EncounterAction,
  outer: EncounterContext,
  rolls: readonly number[],
  answers: readonly (boolean | string)[],
): Omit<EncounterResult, "events" | "rolls"> {
  const recorded: number[] = [];
  const base = outer.rng ?? mathRng;
  const rng: Rng = {
    int: (min, max) => {
      const value =
        recorded.length < rolls.length ? (rolls[recorded.length] as number) : base.int(min, max);
      recorded.push(value);
      return value;
    },
    ...passNotes(base),
  };
  const overridden: Message[] = [];
  try {
    return run(encounter, action, { ...outer, rng }, answers, overridden);
  } catch (error) {
    if (error instanceof EncounterError) error.overridden = overridden;
    if (!(error instanceof PendingDecision)) throw error;
    const stopped = {
      action,
      rolls: recorded,
      answers: [...answers],
      combatant: error.combatant,
      kind: error.kind,
      question: error.question.text,
      question_message: error.question,
      recommended: error.recommended,
      ...error.more,
    };
    return {
      encounter: EncounterSchema.parse({ ...encounter, pending: stopped }),
      states: {},
      notes: [error.question.text],
      messages: [error.question],
      result: null,
      pending: stopped,
    };
  }
}

function run(
  encounter: Encounter,
  action: EncounterAction,
  outer: EncounterContext,
  answers: readonly (boolean | string)[],
  overridden: Message[],
): Omit<EncounterResult, "events" | "rolls"> {
  const e = structuredClone(encounter) as Encounter;
  const asked = action;
  // What happened, as messages; sentences from play and damage have code `text` for now.
  const notes: Message[] = [];
  const states: Record<string, CharacterState> = {};
  // `force`: the GM overrides a refusal of legality (`FORCEABLE_REFUSALS`), noted in the log.
  const forcing = "force" in action && action.force === true;
  const forceable = (reason: Message) =>
    forcing && (FORCEABLE_REFUSALS as readonly string[]).includes(refusalCode(reason.text));
  /** A refusal the GM can override: with `force`, a note instead, and the action goes on. */
  const refuse = (reason: Message): void => {
    if (!forceable(reason)) fail(reason);
    overridden.push(reason);
    notes.push(message("override.applied", { reason }));
  };
  // `release`: the readied action, taken with the reaction (checked here, spent at the end).
  let releasing: { id: string; held: boolean; onward: boolean; legendary?: string } | null = null;
  if (action.type === "release") {
    const id = action.id;
    const c =
      e.combatants.find((x) => x.id === id) ??
      fail(message("refusal.no_combatant_encounter", { id }));
    const readied = c.readied ?? fail(message("refusal.nothing_readied", { name: c.name }));
    // The later attacks of a readied Multiattack are part of the same Reaction.
    if (!readied.made) {
      checkReaction(outer, e, c, refuse);
      notes.push(message("readied.taken", { name: c.name, trigger: readied.trigger }));
    }
    releasing = { id: c.id, held: readied.held, onward: action.onward ?? false };
    // The target may only be known now.
    action = EncounterActionSchema.parse({ ...readied.action, ...action.with });
  }
  // What a legendary action does, once it has begun, takes nothing else of its economy (P33).
  if ("legendary" in action && action.legendary) {
    const { id } = action;
    const owed = e.combatants.find((x) => x.id === id)?.legendary_owed;
    if (!owed) fail(message("refusal.no_legendary_begun", { id }));
    else {
      if (owed.done.includes(partOf(action)))
        fail(message("refusal.legendary_done", { action: owed.action }));
      releasing = { id, held: false, onward: false, legendary: owed.action };
    }
  }
  // A working copy of the characters: several can change in one action (attacker and target).
  const chars: Record<string, CharacterRef> = { ...(outer.characters ?? {}) };
  const ctx: EncounterContext = { ...outer, characters: chars };
  const settings = EncounterSettingsSchema.parse(outer.settings ?? {});
  const dice = ctx.rng ?? mathRng;
  /** The dice, and others' Reactions to the damage rolls (`damageReactions`; our addition). */
  const rng: Rng = {
    int: (min, max) => dice.int(min, max),
    ...(dice.note ? { note: (note) => dice.note?.(note) } : {}),
    damage: (rolled) => damageReactions(rolled),
  };
  let result: EncounterResult["result"] = null;
  /** What monsters' special abilities do (P31, our addition). */
  const tools: MonsterTools = {
    e,
    ctx,
    rng,
    decide: (d) => decide(d),
    notes,
    find: (id) => find(id),
    current: () => current(),
    view: (id) => encounterCombatant(e, id, ctx),
    sizeOf: (c) => sizeOf(ctx, c) ?? "medium",
    typesOf: (c) => [
      creatureTypeOf(ctx, c),
      ...(c.character === null ? [] : [characterRef(ctx, c).build.species_id ?? ""]),
    ],
    spaceOf: (c) => spaceOf(ctx, c),
    conditionsOf: (c) => conditionsOf(ctx, c),
    outOfFight: (c) => outOfFight(ctx, c),
    canSee: (a, b) => canSee(e, ctx, a, b),
    canHear: (a, b) => canHear(a, b),
    seesSpace: (a, b) => seesSpace(e, ctx, a, b),
    feetApart: (a, b) => feetApart(ctx, a, b),
    applyTo: (c, actions) => applyTo(c, actions),
    play: (c, action) => play(c, action),
    addEffects: (t, conditions, opts) => addEffects(t, conditions, opts),
    addModifiers: (t, by, label, list, on) => addModifiers(t, by, label, list, on),
    endEffect: (effect, why) => endEffect(effect, why),
    displace: (t, from, feet, way) => displace(t, from, feet, way),
    raise: (t, altitude) => raise(t, altitude),
    putAt: (c, to) => putAt(c, to),
    placeWith: (c, t, place) => placeWith(c, t, place),
    sheds: (t, condition) => sheds(t, condition),
    canHeal: (t) => !noHealingOf(t),
    isFree: (c, to) => {
      const size = spaceOf(ctx, c);
      if (ctx.grid?.standBlocked(to, size)) return false;
      const blocked = new Set(e.map.blocked.map(squareKey));
      for (let dx = 0; dx < size; dx++)
        for (let dy = 0; dy < size; dy++)
          if (blocked.has(`${to.x + dx},${to.y + dy}`)) return false;
      return !spaceTaken(c, to);
    },
    spendLegendaryResistance: (c, save) => spendLegendaryResistance(c, save),
    saveText: (save) => saveText(save),
    dealt: (parts) => dealtMsg(parts),
    abilityScore: (c, ability) => {
      if (c.monster !== null) return lessened(monsterDef(ctx, c), c).abilities[ability];
      const ref = characterRef(ctx, c);
      return computePlaySheet(ref.build, ref.state, ctx.catalog).scores[ability];
    },
    mends: (c, amount) => mends(c, amount),
    banish: (c, t, label, within) => sendAway(c, t, label, within),
    tire: (t, levels) => tire(t, levels),
    armorOf: (c, metal) => armorOf(ctx, c, metal),
    rustable: (c) => rustable(ctx, e, c),
    guarded: (c, t) => guarded(c, t, encounterCombatant(e, t.id, ctx)),
    prevented: (c, t) => guardsAgainst(t, c).flatMap((g) => g.prevents),
    exhaustion: (c) =>
      c.character === null ? (c.exhaustion ?? 0) : characterRef(ctx, c).state.exhaustion,
    breathesWater: (c) =>
      c.monster !== null &&
      monsterDef(ctx, c).traits.some((x) => /Water Breathing|Amphibious/.test(x.name)),
    keepsMaximum: (c) => modifiersOn(e, c.id).some(({ modifier: m }) => m.keeps_maximum),
    concentrate: (c, label) => {
      if (concentrationOf(c) === label) return;
      if (c.monster !== null) applyTo(c, [{ type: "set_concentration", spell: label }]);
      else play(c, { type: "set_concentration", spell: label });
    },
    lashOut: (c, why) => {
      const near = e.combatants.filter((x) => {
        const d = feetApart(ctx, c, x);
        const reach = meleeReach(ctx, e, c);
        return (
          x.id !== c.id &&
          !outOfFight(ctx, x) &&
          d !== null &&
          reach !== null &&
          d <= reach &&
          !swallowedApart(e, c.id, x.id)
        );
      });
      if (!near.length) return;
      const whom = near.length > 1 ? rng.int(1, near.length) : 1;
      if (near.length > 1)
        rng.note?.({
          kind: "chance",
          by: c.id,
          dice: [whom],
          total: whom,
          why: `${why}, which one`,
        });
      const t = near[whom - 1] as EncounterCombatant;
      const d = feetApart(ctx, c, t) ?? 0;
      const line = encounterCombatant(e, c.id, ctx).attacks.find(
        (x) => x.kind === "melee" && (x.reach ?? 5) >= d,
      );
      const was = damager;
      damager = c;
      if (line) attackOn(c, t, line.name, {});
      damager = was;
    },
  };
  const special = monsterEffects(tools);
  /** What the spells of levels 6 to 9 do that no other spell does (P27, our addition). */
  const wider: HighestTools = {
    ...tools,
    allied: (a, b) => alliesOf(e, a, b),
    typeOf: (c) => creatureTypeOf(ctx, c),
    zoneSquares: (z) => zoneSquares(z),
    inZone: (z) => inZone(z),
    feetToZone: (c, z) => feetToZone(c, z),
    standsIn: (squares, c, entirely) => standsIn(squares, c, entirely),
    zoneSave: (z, ids, why) => zoneSave(z, ids, why),
    endZone: (z, why) => endZone(z, why),
    endSpell: (by, label, on) => endSpell(by, label, on),
    endMarks: (marks) => endMarks(marks),
    sendAway: (by, t, label) => sendAway(by, t, label),
    goneForGood: (t, label) => goneForGood(t, label),
    slay: (t, label) => slay(t, label),
    drain: (by, t, amount, label) => special.drain(by, t, amount, label),
    fall: (t, feet) => fall(t, feet),
    cure: (t, condition, why) => cure(t, condition, why),
    nearestPlace: (t, feet, fits) => nearestPlace(t, feet, fits),
    concentrationOf: (c) => concentrationOf(c),
    loseConcentration: (c, label) => {
      if (concentrationOf(c) !== label) return;
      if (c.monster !== null) c.concentration = null;
      else play(c, { type: "set_concentration", spell: null });
    },
    spellDc: (c, spell) => spellDc(c, spell),
    hasReaction: (c) => hasReaction(c),
    strike: (by, t, { ability, dc, half, damage = [], against: conditions = [] }, label) => {
      rng.note?.({ kind: "because", by: t.id, dice: [], why: label });
      const rules = {
        ability,
        dc,
        on_success: half ? "half" : "none",
        conditions: [...conditions],
      };
      const view = guardedFromSpell(by, t, encounterCombatant(e, t.id, ctx));
      const hit = against(by ? { by, what: "spell" } : null, () =>
        saveAgainst(rules as Parameters<typeof saveAgainst>[0], damage, [view], {
          rng,
          decide,
          magic: true,
          ...(by ? { dealer: encounterCombatant(e, by.id, ctx) } : {}),
        }),
      ).targets[0];
      if (!hit) return undefined;
      spendLegendaryResistance(t, hit.save);
      notes.push(targetNote(`${label}: ${t.name}`, { ...hit, conditions: [] }));
      const was = damager;
      damager = by ?? null;
      applyTo(
        t,
        hit.actions.filter((a) => a.type !== "add_condition"),
      );
      damager = was;
      return hit;
    },
    hurt: (by, t, instances, label) => {
      const dealt = dealtMsg(instances);
      notes.push(message("effect.turn_damage", { label, name: t.name, dealt }));
      const was = damager;
      damager = by ?? null;
      applyTo(t, [{ type: "damage", instances: [...instances] }]);
      damager = was;
    },
    castFreely: (c, spell, targets, slot_level) => {
      castBy(c, spell, targets, { no_slot: true, no_materials: true, slot_level });
    },
    bring: (c, monster, at, label) => bringOne(c, monster, at, label),
    slotFor: (c, level) => {
      if (c.character === null) return null;
      const ref = characterRef(ctx, c);
      const { spell_slots } = computePlaySheet(ref.build, ref.state, ctx.catalog);
      const { spell_slots_spent: spent } = ref.state;
      const free = spell_slots.findIndex((n, i) => i + 1 >= level && n > (spent[i] ?? 0));
      return free < 0 ? null : free + 1;
    },
    knows: (c, id) => {
      if (c.character !== null) {
        const ref = characterRef(ctx, c);
        const { spells } = computePlaySheet(ref.build, ref.state, ctx.catalog);
        return spells.some((x) => x.id === id);
      }
      return monsterSpells(monsterDef(ctx, c)).some((x) => x.spell === id);
    },
    beside: (t) => besideFixed(t),
    speed: (c, kind) => speedOf(ctx, c, e, kind),
    seesWall: (z, c) => {
      if (conditionsOf(ctx, c).has("blinded")) return false;
      if (!ctx.grid || !c.position) return true;
      const { grid } = ctx;
      // The wall doesn't hide itself: what counts is what stands before it.
      const own = new Set<GridWall>(z.segments);
      const walls = sightWallsOf(e, ctx, c).filter((w) => !own.has(w));
      const senses = sensesOf(e, ctx, c);
      const here = gridSpace(ctx, c);
      return z.segments.some(({ from, to }) => {
        const [dx, dy] = [Math.sign(to.x - from.x), Math.sign(to.y - from.y)];
        const steps = Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y));
        for (let i = 0; i < steps; i++) {
          const [x, y] = [
            Math.min(from.x + dx * i, from.x + dx * (i + 1)),
            Math.min(from.y + dy * i, from.y + dy * (i + 1)),
          ];
          // The squares on both sides of this piece of it.
          const sides = dx && dy ? [{ x, y }] : [{ x, y }, dx ? { x, y: y - 1 } : { x: x - 1, y }];
          for (const position of sides) {
            if (position.x < 0 || position.y < 0 || grid.offMap?.(position, 1)) continue;
            if (grid.look(here, senses, { ...here, position, size: 1 }, walls).sees) return true;
          }
        }
        return false;
      });
    },
    lastingOn: (c) => {
      if (c.character === null) return [];
      // What is Instantaneous isn't an ongoing spell any more (Heroes' Feast).
      return (characterRef(ctx, c).state.lasting ?? []).filter(
        ({ spell }) => lookup(ctx.catalog.spells, spell)?.duration !== "Instantaneous",
      );
    },
    unshape: (c) => {
      const shape = shapeOf(c);
      if (!shape || shape.source === "wild-shape") return null;
      const { temp_hp } = encounterCombatant(e, c.id, ctx);
      resized(c, () => dropForm(c));
      surfaces(c);
      return { form: shape.form, source: shape.source, temp_hp };
    },
    reshape: (c, { form, source, temp_hp }) => {
      resized(c, () => {
        if (c.monster === null) {
          play(c, { type: "take_shape", form, source, again: true });
          play(c, { type: "set_temp_hp", amount: temp_hp, replace: true });
        } else {
          c.shape = form;
          c.shape_source = source === "polymorph" ? undefined : source;
          c.temp_hp = temp_hp;
        }
      });
    },
    canLeave: (t, label) => leavesCage(t, null, label),
    copy: (c, t, label) => copyOf(c, t, label),
    offMap: (at) => at.x < 0 || at.y < 0 || (ctx.grid?.offMap?.(at, 1) ?? false),
  };
  const highest = highestSpells(wider);
  // A move that a feature gave is made right after it, or not at all (P50 to P53).
  for (const x of e.combatants) delete x.free_move;
  /** What subclasses outside the SRD do (P50 to P53, our addition). */
  const subclasses = subclassFeatures({
    ...wider,
    pick: (d) => pick(d),
    sheetOf: (c) => {
      if (c.character === null) return null;
      const ref = characterRef(ctx, c);
      return computePlaySheet(ref.build, ref.state, ctx.catalog);
    },
    strikes: (c, t, line, more, thrown) => {
      const was = damager;
      damager = c;
      attackOn(c, t, line.name, { thrown, more });
      damager = was;
    },
    canStrike: (c, t, line, thrown = false) => {
      if (ctx.empty_handed?.includes(c.id) && line.weapon) return false;
      if (outOfFight(ctx, t) || !canSee(e, ctx, c, t) || indifferent(c)) return false;
      const d = feetApart(ctx, c, t);
      const far = line.kind === "melee" && !thrown ? (line.reach ?? 5) : (line.range?.normal ?? 0);
      if (d !== null && d > far) return false;
      if (d !== null && coverBetween(e, ctx, c, t).degree === "total") return false;
      try {
        const { modes, within_5ft, ally_adjacent } = attackGeometry(c, t, line, { thrown });
        const [by, at] = [encounterCombatant(e, c.id, ctx), encounterCombatant(e, t.id, ctx)];
        checkAttack(by, line.name, at, { modes, within_5ft, ally_adjacent });
        return true;
      } catch (error) {
        if (error instanceof EncounterError || error instanceof RangeError) return false;
        throw error;
      }
    },
    startAttacking: (c) => startAttacking(c),
    walks: (c) => speedOf(ctx, c, e),
    auraOf: (c) => paladinAuras().find(({ by }) => by === c)?.squares ?? null,
    fail: (why) => fail(why),
    sees: (c, t) => canSee(e, ctx, c, t),
    seesSpace: (c, t) => seesSpace(e, ctx, c, t),
    seesAt: (c, t, at) => seesPlace(e, ctx, c, { ...t, position: at, altitude: c.altitude }),
    inShadow: (c) => inShadow(ctx, c),
    checkTeleport: (c, name, feet, to) =>
      checkTeleport(c, { name, mechanics: { teleports: feet } } as unknown as SpellDef, to),
    checkPlace: (c, name, feet, to) =>
      checkTeleport(c, { name, mechanics: { teleports: feet } } as unknown as SpellDef, to, false),
    teleport: (c, to) => teleport(c, to),
    comesBack: (c) => comeBack(c, false),
    isDead: (c) => c.character !== null && characterRef(ctx, c).state.dead,
    revives: (c, hp, label) => revive(c, hp, { name: label } as SpellDef),
    visits: (c, monster, label, ends) => {
      if (!c.position) return;
      const had = new Set(e.combatants);
      wider.bring(c, monster, c.position, label);
      const guest = e.combatants.find((x) => !had.has(x));
      if (!guest) return;
      e.marks.push({
        kind: "surge",
        label,
        by: c.id,
        on: guest.id,
        ends,
        damage: null,
        word: "visitor",
      });
    },
    castWildly: (c, id, targets, slot_level, form) => {
      const found = lookup(ctx.catalog.spells, id);
      if (!found || !c.position) return;
      const duration = found.duration.replace(/^Concentration, up to /i, "");
      const spell: SpellDef = { ...found, concentration: false, duration };
      const how = { no_slot: true, no_materials: true, slot_level, form };
      if (targets) {
        castBy(c, spell, targets, how);
        return;
      }
      // Only where nobody is asked, and nothing is noted yet.
      const said = notes.length;
      const caught = (point: GridPoint): string[] | null => {
        try {
          return spellArea(c, spell, { point }, [], slot_level);
        } catch (error) {
          if (error instanceof EncounterError || error instanceof RangeError) return null;
          throw error;
        }
      };
      const worth = (ids: readonly string[]) =>
        ids.reduce((sum, x) => sum + (alliesOf(e, x, c) ? -2 : 1), 0);
      const best = e.combatants
        .filter((x) => x.position && !outOfFight(ctx, x) && !alliesOf(e, x.id, c))
        .flatMap(({ position }) => {
          const point = { ...(position as GridPoint) };
          const ids = caught(point);
          return ids ? [{ point, worth: worth(ids) }] : [];
        })
        .sort((a, b) => b.worth - a.worth)[0];
      notes.length = said;
      if (!best) return;
      const { zone } = spell.mechanics ?? {};
      const ids = zone && !zone.on_cast ? [] : (caught(best.point) ?? []);
      castBy(c, spell, ids, { ...how, area: true, point: best.point });
    },
    goesTo: (c, label, feet, spoken) => {
      if (!c.position || conditionSays(ctx, c, "no_teleport") || highest.deadened(c)) return null;
      const mute = modifiersOn(e, c.id).some(({ modifier: m }) => m.no_verbal);
      if (spoken && (mute || conditionSays(ctx, c, "no_verbal"))) return null;
      const from = { ...c.position, altitude: c.altitude };
      const to = returnsTo(c, from, { spell: label, squares: Math.floor(feet / 5) });
      return to && squareKey(to) !== squareKey(from) ? { ...to, altitude: c.altitude } : null;
    },
  });
  /** Whether something fixed is right beside it: a wall, or a square nobody can stand on. */
  const besideFixed = (t: EncounterCombatant): boolean => {
    if (!t.position) return false;
    const at = { ...t.position, altitude: 0 };
    const size = spaceOf(ctx, t);
    const plain = { ...terrainOf(e, ctx, t, 0), creatures: new Map() };
    return [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ].some(
      ([dx = 0, dy = 0]) =>
        !!stepBlocked(plain, at, { x: at.x + dx, y: at.y + dy, altitude: 0 }, size),
    );
  };
  /** What the saving throw being made is against, when it isn't what the action says (P35). */
  let saving: SaveSource | null | undefined;
  const against = <T>(source: SaveSource | null, run: () => T): T => {
    const was = saving;
    saving = source;
    try {
      return run();
    } finally {
      saving = was;
    }
  };
  /** Something of `by`'s with a spell's name: the spell, or a witch's brew. */
  const spellSource = (by: string | null, label: string): SaveSource | null => {
    const c = e.combatants.find((x) => x.id === by);
    return c ? { by: c, what: spellNamed(label)?.brew ? "brew" : "spell" } : null;
  };
  /** Whether a spell does the damage that `t` is taking now. */
  const bySpell = (t: EncounterCombatant): boolean => {
    if (tumbling) return false;
    if (zoneOwner) return true;
    const from = savingFrom();
    return from?.what === "spell" && (damager === null || damager === from.by || from.by === t);
  };
  /** Whether the item being used is a witch's brew, looked up before the last one is used up (P35). */
  const usesBrew = ((): boolean => {
    if (action.type !== "use_item") return false;
    const by = e.combatants.find((x) => x.id === action.id);
    const held = by && carrierOf(ctx, by).inventory.find((i) => i.id === action.item);
    const item = lookup(ctx.catalog.magic_items, held?.item ?? action.item);
    return Boolean(item?.throws || item?.brew);
  })();
  /** By default a save is against what the creature whose action it is does. */
  const savingFrom = (): SaveSource | null => {
    if (saving !== undefined) return saving;
    const by = "id" in action ? e.combatants.find((x) => x.id === action.id) : undefined;
    if (!by) return null;
    switch (action.type) {
      case "cast":
      case "again":
      case "lift":
        return { by, what: "spell" };
      case "use_item":
        return { by, what: usesBrew ? "brew" : "effect" };
      case "feature":
      case "attack":
      case "unarmed":
      case "wield":
      case "save_action":
      case "strike":
      case "legendary":
      case "deed":
        return { by, what: "effect" };
      default:
        return null;
    }
  };
  /** What the witch's charms, curses and brews do (P35, our addition). */
  const witch = witchcraft({
    ...tools,
    sheetOf: (c) => characterRestSheet(c),
    allied: (a, b) => alliesOf(e, a, b),
    hasReaction: (c) => hasReaction(c),
    unpaid: (c) => reacted.slice(paidFor).filter((r) => r.by === c.id),
    fatedBy: (c, t) => fatedBy(c, t),
    inTurnOrder: () => inTurnOrder(),
    pick: (d) => pick(d),
    saving: () => savingFrom(),
    against: (source, run) => against(source, run),
    hurt: (by, t, instances, label) => {
      const told = { label, name: t.name, dealt: dealtMsg(instances) };
      notes.push(message("effect.turn_damage", told));
      const was = damager;
      damager = by;
      applyTo(t, [{ type: "damage", instances: [...instances] }]);
      damager = was;
    },
    places: (c, feet, eyes = true) => {
      const from = c.position;
      if (!from) return [];
      const size = spaceOf(ctx, c);
      const blocked = new Set(e.map.blocked.map(squareKey));
      const reach = Math.floor(feet / 5);
      const sees = eyes ? seesPlace : seesSpace;
      const found: { at: GridPoint; far: number }[] = [];
      for (let dy = -reach; dy <= reach; dy++) {
        for (let dx = -reach; dx <= reach; dx++) {
          const at = { x: from.x + dx, y: from.y + dy };
          const to = { ...at, altitude: c.altitude };
          if (at.x < 0 || at.y < 0 || blocked.has(squareKey(at))) continue;
          if (ctx.grid?.offMap?.(at, size) || ctx.grid?.standBlocked(to, size)) continue;
          if (spaceTaken(c, to) || !sees(e, ctx, c, spaceAt(c, to))) continue;
          found.push({ at, far: Math.max(Math.abs(dx), Math.abs(dy)) + Math.hypot(dx, dy) / 100 });
        }
      }
      return found.sort((a, b) => a.far - b.far).map(({ at }) => at);
    },
    cursesOf: (t, by) => cursesOf(e, ctx, t.id, by.id),
    settings,
  });
  /**
   * Forcecage (p. 134): "If the creature tries to use teleportation or interplanar travel to leave,
   * it must first make a Charisma saving throw." No magic goes in or out of an Antimagic Field, and
   * nobody can teleport into a Forbiddance. `to`: `null` for another place altogether.
   */
  const leavesCage = (t: EncounterCombatant, to: AirPoint | null, label: string): boolean => {
    const there = { ...t, position: to && { x: to.x, y: to.y } };
    const warded = e.zones.some((z) => {
      const squares = z.only_types && to ? zoneSquares(z) : null;
      return !!squares && standsIn(squares, there);
    });
    if (warded || highest.deadened(t) || (to && highest.deadened(there))) {
      notes.push(message("spell.stopped", { spell: label, name: t.name }));
      return false;
    }
    for (const z of e.zones) {
      const squares = z.unique === "forcecage" && !z.breached ? zoneSquares(z) : null;
      if (!squares || !standsIn(squares, t) || (to && standsIn(squares, there))) continue;
      const save = rollSavingThrow(encounterCombatant(e, t.id, ctx), "cha", z.save?.dc ?? 10, {
        rng,
        decide,
        why: z.label,
      });
      spendLegendaryResistance(t, save);
      const told = { name: t.name, label: z.label, save: saveText(save) };
      notes.push(message("effect.repeat_save", told));
      if (!save.success) return false;
    }
    return true;
  };
  /** Simulacrum (p. 162): "Its Hit Point maximum is half as much", and it can't be healed. */
  const copyOf = (c: EncounterCombatant, t: EncounterCombatant, label: string): void => {
    // "If you cast this spell again, any simulacrum you created with this spell is instantly
    // destroyed."
    for (const x of e.combatants)
      if (x.simulacrum?.by === c.id && !outOfFight(ctx, x)) goneForGood(x, label);
    const id = freeId(e, `${t.id}-simulacrum`);
    const { max_hp } = encounterCombatant(e, t.id, ctx);
    const lost = max_hp - Math.max(1, Math.floor(max_hp / 2));
    const name = `${t.name} (simulacrum)`;
    const made = { id, name, side: c.side, simulacrum: { of: t.id, by: c.id } };
    if (t.character !== null) {
      const ref = characterRef(ctx, t);
      const state = structuredClone(ref.state);
      state.hp = { ...state.hp, current: null, temp: 0 };
      state.max_hp_lost = (state.max_hp_lost ?? 0) + lost;
      state.concentration = null;
      chars[id] = { build: ref.build, state };
      states[id] = state;
      e.combatants.push(combatant({ ...made, character: id }));
    } else {
      const own = {
        monster: t.monster,
        hp: max_hp - lost,
        max_hp_lost: (t.max_hp_lost ?? 0) + lost,
      };
      e.combatants.push(combatant({ ...made, ...own, ...(t.items ? { items: t.items } : {}) }));
    }
    const copy = find(id);
    const near = c.position ?? t.position;
    if (near) {
      copy.position = { ...near };
      copy.position = nearestPlace(copy, 60, () => true) ?? copy.position;
    }
    const mark = { label, by: c.id, on: id, ends: null, damage: null, concentration: false };
    e.marks.push({ kind: "no_healing", ...mark });
    notes.push(message("summon.appears", { name, by: c.name, spell: label }));
    if (e.round > 0) reorder(e, ctx);
  };
  /** Takes marks away, with all that ends with them. */
  const endMarks = (marks: readonly SpellMark[]): void => {
    e.marks = e.marks.filter((m) => !marks.includes(m));
    modifiersEnd(marks);
    for (const m of marks) {
      const by = e.combatants.find((x) => x.id === m.by);
      if (by && m.concentration !== false && !holdsSomeone(by.id, m.label))
        stopConcentrating(by, m.label);
    }
  };
  /** Whoever has time stopped, and whether it has just affected someone else (Time Stop). */
  const timeless = () => e.combatants.find((x) => x.time_stop);
  let disturbed = false;
  const touches = (t: EncounterCombatant): void => {
    const still = timeless();
    if (still && still.id !== t.id) disturbed = true;
  };
  /** An action played by hand: its note, the dice rolled and their notes. */
  const byHand = (
    c: EncounterCombatant,
    kind: DeclaredResult["action"],
    name: string,
    slot: number | null,
    rolled: Partial<DeclaredRolls>,
    costs: readonly CheckedCost[],
  ): DeclaredResult => {
    const rolls = { attacks: [], damage: null, healing: null, save: null, ...rolled };
    notes.push(message("manual.declared", { name: c.name, what: name, level: slot ?? 0 }));
    for (const a of rolls.attacks) {
      notes.push(
        message("manual.attack", {
          attack: a.attack,
          total: a.total,
          d20: a.roll.d20,
          critical: a.critical_hit ? "hit" : a.critical_miss ? "miss" : "none",
          count: a.reasons.length,
          reasons: [...a.reason_messages],
        }),
      );
      if (a.damage) notes.push(damageRolled(a.attack, a.damage));
    }
    if (rolls.save) {
      notes.push(
        message("manual.save", {
          what: name,
          ability: rolls.save.ability ? abilityMsg(rolls.save.ability) : "none",
          dc: rolls.save.dc,
        }),
      );
    }
    if (rolls.damage) notes.push(damageRolled(name, rolls.damage));
    if (rolls.healing !== null) {
      notes.push(message("manual.healing", { what: name, amount: rolls.healing }));
    }
    return { manual: true, by: c.id, action: kind, name, slot_level: slot, rolls, costs };
  };
  // Decisions after a roll: `auto` takes the recommendation; `ask` uses the next answer given,
  // or stops the action for one.
  let answered = 0;
  const given = (d: Decision): boolean | string => {
    const c = d.combatant.id ? e.combatants.find((x) => x.id === d.combatant.id) : undefined;
    if (!c) return d.recommended;
    const mode =
      settings.decisions_by[c.id] ??
      (c.character !== null ? settings.decisions_by[c.character] : undefined) ??
      settings.decisions;
    if (mode === "auto") return d.recommended;
    if (answered < answers.length) return answers[answered++] as boolean | string;
    throw new PendingDecision(c.id, d.kind, d.message, d.recommended, {
      ...(d.options ? { options: d.options.map((x) => ({ ...x })) } : {}),
      ...(d.about ? { about: { ...d.about } } : {}),
    });
  };
  const answer = (d: Decision): boolean => {
    const yes = given(d) !== false;
    // What a yes costs, for the martial classes' own and Dark One's Own Luck (P26, SRD p. 76).
    const cost =
      d.kind === "disciplined_survivor"
        ? "focus-points"
        : d.kind === "stroke_of_luck"
          ? "stroke-of-luck"
          : d.kind === "dark_ones_own_luck"
            ? "dark-ones-own-luck"
            : null;
    if (cost && yes) spendUse(find(d.combatant.id as string), cost, d.kind);
    const c = d.kind === "heroic_inspiration" && yes ? find(d.combatant.id as string) : null;
    if (c) {
      play(c, { type: "set_inspiration", value: false });
      notes.push(message("heroic_inspiration.used", { name: c.name }));
    }
    return yes;
  };
  /** The id of the option picked in a decision that has several, or `null` for no. */
  const pick = (d: Decision): string | null => {
    const use = given(d);
    return use === false ? null : use === true ? (d.options?.[0]?.id ?? null) : use;
  };
  // Reactions to another creature's d20 roll (Cutting Words) taken during this action: their
  // reactions and uses are spent once the action has resolved.
  const reacted: {
    by: string;
    key: string;
    name: string;
    amount: number;
    sign: number;
    reroll?: HitReroll;
    reroll_advantage?: boolean;
    reroll_plain?: boolean;
    before?: boolean;
    /** Whom the attack it changes is at (Improved Warding Flare). */
    at?: string | undefined;
    /** It took no Reaction (Guided Strike on its user's own roll). */
    free?: boolean;
    /** The use it spends instead of the Reaction (Marked Fate). */
    fate?: string | null;
  }[] = [];
  /** How many of those have been paid for: all of them, once the action itself is over. */
  let paidFor = 0;
  /**
   * The reactions others can take to a roll: a character with a `modifies_roll` reaction for
   * this kind of roll, its reaction and a use left, not Incapacitated, within range of the roller
   * (or no positions), on the side it allows, and in its interest (a subtraction on an enemy's
   * roll, an addition on an ally's), that sees the creature it needs to. One each per action.
   */
  const reactors = (
    roll: Omit<RollToCome, "kind"> &
      Pick<ReactableRoll, "hits" | "against"> & { kind: RollToCome["kind"] | "damage" },
    before: boolean,
  ): {
    x: EncounterCombatant;
    f: FeatureActionLine;
    m: NonNullable<FeatureActionLine["modifies_roll"]>;
    ally: boolean;
    free: boolean;
    fate: string | null;
  }[] => {
    const { kind } = roll;
    // On Initiative rolls only Prescience is used (D138).
    if (e.round === 0 || kind === "initiative" || !roll.roller.id) return [];
    const roller = e.combatants.find((x) => x.id === roll.roller.id);
    if (!roller) return [];
    const struck = roll.hits && e.combatants.find((x) => x.id === roll.hits?.id);
    if (roll.hits && !struck) return [];
    const aimedAt = roll.at && e.combatants.find((x) => x.id === roll.at?.id);
    const out: ReturnType<typeof reactors> = [];
    for (const x of inTurnOrder()) {
      const self = x.id === roller.id;
      const reacts = hasReaction(x);
      const fated = fatedBy(x, roller) && !conditionsOf(ctx, x).has("incapacitated");
      // Burst of Ingenuity (P31): a stat block's own way to add to a check or a save.
      const adds = x.monster === null ? undefined : ingenuity(x, roller, roll.kind, roll.against);
      if (adds && !before && !struck && reacts) {
        out.push({ x, ...adds, ally: true, free: false, fate: null });
      }
      if (x.character === null) continue;
      if (outOfFight(ctx, x) || reacted.some((r) => r.by === x.id)) continue;
      const ref = characterRef(ctx, x);
      const sheet = computePlaySheet(ref.build, ref.state, ctx.catalog);
      // Improve Fate takes no Reaction at all (Boon of Fate, SRD p. 88; our addition).
      const freely = sheet.rules.includes("improve_fate");
      if (!(reacts || self || fated || freely)) continue;
      const ally = self || alliesOf(e, x.id, roller);
      const f = sheet.actions.find((a) => {
        const m = a.modifies_roll;
        const costless = a.economy === "free";
        if (!m || !(a.economy === "reaction" || costless) || !m.rolls.includes(kind)) return false;
        if (!reacts && !costless && !m.own_roll_free && !fateOf(a, sheet, fated)) return false;
        if ((m.when === "before") !== before || m.reroll !== !!struck) return false;
        // Its notes and words are more than a cloud can give (Gaseous Form, SRD p. 135).
        if (a.presents && lastingSays(e, x.id, "vapor")) return false;
        // Countercharm (SRD p. 33; P26): only saves against Charmed or Frightened.
        if (m.conditions?.length && !m.conditions.some((cond) => roll.against?.includes(cond)))
          return false;
        if (m.against !== "any" && roll.kind === "attack") {
          if (!aimedAt) return false;
          if (aimedAt.id !== x.id && (m.against === "you" || !alliesOf(e, x.id, aimedAt))) {
            return false;
          }
        }
        // A reroll protects the reactor or an ally that was hit, within range of the reactor.
        if (struck && struck.id !== x.id && !alliesOf(e, x.id, struck)) return false;
        // Improve Fate (p. 88) is for "you or another creature" and takes no Reaction; Countercharm (p. 32) sets self_ok.
        if (self && m.others_only) return false;
        if (m.who === "ally" ? !ally : m.who === "enemy" ? ally : self && !costless && !m.self_ok)
          return false;
        // Only in the reactor's interest: spoiling an enemy's roll, helping an ally's.
        const helps =
          m.sign > 0 ||
          m.mode === "advantage" ||
          (m.mode === "normal" && roll.mode?.() === "disadvantage");
        // Tides of Chaos (Wild Magic Sorcery; P53) would add nothing.
        if (a.key.endsWith(":tides-of-chaos") && roll.mode?.() === "advantage") return false;
        // Restore Balance (Clockwork Sorcery; P53): nothing to put right.
        if (m.mode === "normal" && (roll.mode?.() ?? "normal") === "normal") return false;
        if (!m.replaces && helps !== ally) return false;
        const use = a.uses ? sheet.play.uses.find((u) => u.key === a.uses) : null;
        if (a.uses && (!use || use.max - use.spent < a.cost)) return false;
        if (!subclasses.foretold(x, a.key)) return false;
        const near = struck ?? roller;
        if (m.sees && !canSee(e, ctx, x, near)) return false;
        const d = a.range === null || near.id === x.id ? null : feetApart(ctx, x, near);
        return d === null || d <= (a.range as number);
      });
      const m = f?.modifies_roll;
      if (!f || !m) continue;
      const free = f.economy === "free" || (self && m.own_roll_free);
      if (reacts || free) out.push({ x, f, m, ally, free, fate: null });
      // A second way to say yes, once the first was turned down or isn't there.
      const fate = m.reroll ? fateOf(f, sheet, fated) : null;
      if (fate) out.push({ x, f, m, ally, free: true, fate });
    }
    return out;
  };
  /** What a monster's reaction adds to an ally's check or save, while it has uses of it (P31). */
  const ingenuity = (
    x: EncounterCombatant,
    roller: EncounterCombatant,
    kind: string,
    against?: readonly string[],
  ) => {
    if (kind !== "save" && kind !== "check") return undefined;
    if (x.id !== roller.id && !alliesOf(e, x.id, roller)) return undefined;
    // One Reaction, however many creatures an area makes save.
    if (reacted.some((r) => r.by === x.id)) return undefined;
    const forced = monsterDef(ctx, x).reactions.find((a) => a.reacts?.to === "ally_fails");
    if (forced?.reacts?.to === "ally_fails") {
      const { within, against: from } = forced.reacts;
      if (kind !== "save" || !against?.some((id) => from.includes(id))) return undefined;
      if (x !== roller && (feetApart(ctx, x, roller) ?? 0) > within) return undefined;
      if (x !== roller && !canSee(e, ctx, x, roller)) return undefined;
      return {
        f: { name: forced.name, key: forced.name } as FeatureActionLine,
        m: { sign: 1, die: null, bonus: 0, reroll_plain: true } as unknown as NonNullable<
          FeatureActionLine["modifies_roll"]
        >,
      };
    }
    const found = monsterDef(ctx, x).reactions.find((a) => a.reacts?.to === "roll");
    if (found?.reacts?.to !== "roll") return undefined;
    const max = dailyUses(ctx, x, found.name);
    if (max !== null && (x.daily_used[found.name] ?? 0) >= max) return undefined;
    if (x.id !== roller.id && (feetApart(ctx, x, roller) ?? 0) > found.reacts.within)
      return undefined;
    const { bonus } = found.reacts;
    return {
      f: { name: found.name, key: found.name } as FeatureActionLine,
      m: { sign: 1, die: null, bonus } as unknown as NonNullable<
        FeatureActionLine["modifies_roll"]
      >,
    };
  };
  /** The use a charm can spend instead of its Reaction, while one is left. */
  const fateOf = (
    f: FeatureActionLine,
    sheet: ReturnType<typeof computePlaySheet>,
    fated: boolean,
  ): string | null => {
    const use = fated && f.fate ? sheet.play.uses.find((u) => u.key === f.fate) : undefined;
    return use && use.spent < use.max ? use.key : null;
  };
  /** `t` is marked by `c`'s Marked Fate. */
  const fatedBy = (c: EncounterCombatant, t: EncounterCombatant): boolean =>
    e.marks.some((m) => m.kind === "fated" && m.by === c.id && m.on === t.id);
  const rollReactions = (roll: ReactableRoll): RollReaction[] =>
    reactors(roll, false).map(({ x, f, m, ally, free, fate }) => ({
      by: encounterCombatant(e, x.id, ctx),
      name: fate ? `${f.name} (no Reaction)` : f.name,
      sign: m.sign < 0 ? -1 : 1,
      die: m.die,
      dice: m.dice,
      bonus: m.bonus,
      against: !ally,
      ...(m.reroll_advantage ? { reroll_advantage: true } : {}),
      ...("reroll_plain" in m ? { reroll_plain: true } : {}),
      used: (amount, reroll) =>
        reacted.push({
          by: x.id,
          key: f.key,
          name: f.name,
          amount,
          sign: m.sign,
          reroll,
          ...(m.reroll_advantage ? { reroll_advantage: true } : {}),
          ...("reroll_plain" in m ? { reroll_plain: true } : {}),
          free,
          fate,
        }),
    }));
  /** Whose damage the dice are, while the action of one creature is being carried out. */
  let damager: EncounterCombatant | null = null;
  /** Whoever does damage that being underwater doesn't lessen, with the ability it uses now. */
  let boiling: EncounterCombatant | null = null;
  const startsBoiling = (c: EncounterCombatant, ability: string): void => {
    const used = defOf(ctx, c)?.actions.find(({ name }) => name === ability);
    boiling = used && BOILS.test(used.text) ? c : null;
  };
  /** Whose zone does the damage being applied now, if one does. */
  let zoneOwner: EncounterCombatant | null = null;
  /** Hit Points come back now, and not by a spell. */
  let unspelled = false;
  /** The damage being applied now is a fall's, which nobody deals. */
  let tumbling = false;
  /**
   * SRD "Cutting Words" (p. 35): "When a creature that you can see within 60 feet of yourself makes
   * a damage roll … subtract the number rolled from the creature's roll, reducing the damage".
   */
  const damageReactions = (plain: RolledDamage): RolledDamage => {
    const by = damager;
    if (!by) return plain;
    // Healing, and what a feature takes off the damage, are rolled like damage.
    if (!plain.total || plain.parts.every((p) => p.type === "healing" || p.type === "none"))
      return plain;
    const rolled = weakened(by, plain);
    if (e.round === 0) return rolled;
    let left = rolled;
    const roller = encounterCombatant(e, by.id, ctx);
    for (const { x, f, m } of reactors({ kind: "damage", roller }, false)) {
      if (!left.total) break;
      const view = encounterCombatant(e, x.id, ctx);
      const most = (m.die ?? 0) + m.bonus;
      const total = left.total;
      const names = { name: x.name, feature: f.name, roller: by.name, total };
      const about = {
        moment: "damage_rolled",
        by: by.id,
        target: null,
        feature: f.name,
        total,
        amount: most,
        ...(m.die ? { die: true } : {}),
      } as const;
      // Wise when all of it is likely to count.
      const wise = total >= (most + 1) / 2;
      const question = message("decision.damage_reaction", names);
      if (!answer(decision("roll_reaction", view, question, wise, { about }))) continue;
      const die = m.die ? [dice.int(1, m.die)] : [];
      const amount = (die[0] ?? 0) + m.bonus;
      dice.note?.({ kind: "bonus_die", by: x.id, dice: die, total: -amount, why: f.name });
      reacted.push({ by: x.id, key: f.key, name: f.name, amount, sign: -1 });
      left = lessDamage(left, amount);
    }
    return left;
  };
  /** Whether the damage being rolled is a weapon's or an Unarmed Strike's (Reduce). */
  let striking = false;
  /**
   * Ray of Enfeeblement: "it also subtracts 1d8 from all its damage rolls". Reduce: "1d4 less
   * damage on a hit (this can't reduce the damage below 1)", for its weapons and Unarmed Strikes.
   */
  const weakened = (by: EncounterCombatant, rolled: RolledDamage): RolledDamage => {
    let left = rolled;
    for (const { label, modifier: m } of modifiersOn(e, by.id)) {
      const less = m.weapon_dice?.sign === "subtract" && striking ? m.weapon_dice.dice : null;
      for (const [dice, least] of [
        [m.weaker, 0],
        [less, 1],
      ] as const) {
        if (!dice || left.total <= least) continue;
        const { count, sides } = parseDiceExpression(dice);
        const rolls = Array.from({ length: count }, () => rng.int(1, sides));
        const amount = Math.min(
          left.total - least,
          rolls.reduce((n, die) => n + die, 0),
        );
        rng.note?.({ kind: "bonus_die", by: by.id, dice: rolls, total: -amount, why: label });
        left = lessDamage(left, amount);
      }
    }
    return left;
  };
  /** The same before a roll is made (`when: before`). */
  const beforeReactions = (roll: RollToCome): BeforeReaction[] => [
    ...reactors(roll, true).map(({ x, f, m, free }) => ({
      by: encounterCombatant(e, x.id, ctx),
      name: f.name,
      mode: m.mode,
      sign: m.sign,
      die: m.die,
      bonus: m.bonus,
      d20: m.replaces ? m.bonus : null,
      used: () =>
        reacted.push({
          by: x.id,
          key: f.key,
          name: f.name,
          amount: 0,
          sign: 1,
          before: true,
          free,
          at: roll.at?.id,
        }),
    })),
    ...witch.before(roll),
    ...foretellings(roll),
  ];
  /**
   * Prescience (P37): "You can replace any attack roll, saving throw, or ability check made by you or
   * a creature that you can see with one of these foretelling rolls. You must choose to do so before
   * the roll, and you can replace a roll in this way only once per turn." It takes no Reaction, and
   * each roll is used once. Unconscious, it only sees its own rolls coming.
   */
  const foretellings = (roll: RollToCome): BeforeReaction[] => {
    const roller = e.combatants.find((x) => x.id === roll.roller.id);
    // Initiative is "a Dexterity check" (p. 13), and rolling it for everyone counts as one turn.
    if ((e.round === 0 && roll.kind !== "initiative") || !roller) return [];
    const now = `${e.round}:${e.turn}`;
    return inTurnOrder().flatMap((x) => {
      if (x.foretold_on === now) return [];
      if (x.character === null) return monsterForetells(x, roller, now);
      const ref = characterRef(ctx, x);
      const left = ref.state.foretold;
      if (!left?.length || ref.state.dead) return [];
      // A Seer's omens (P35): "As a reaction, she can replace an attack roll or saving throw made by
      // a creature she can see". With Threads in Hand it takes no Reaction, and any D20 Test does.
      const { rules } = computePlaySheet(ref.build, ref.state, ctx.catalog);
      const omen = rules.includes("omens");
      // The form of a Shapechange has no class features (p. 161), and nor has a Polymorph's.
      const portent = rules.includes("portent");
      if (!omen && !portent && !rules.includes("prescience")) return [];
      const free = !omen || rules.includes("threads_in_hand");
      const asked = roll.kind === "attack" || roll.kind === "save";
      if (!free && (!asked || e.round === 0 || !hasReaction(x))) return [];
      if (x.id !== roller.id) {
        if (outOfFight(ctx, x) || conditionsOf(ctx, x).has("unconscious")) return [];
        if (!canSee(e, ctx, x, roller)) return [];
      }
      const by = encounterCombatant(e, x.id, ctx);
      const name = omen ? "Omen" : portent ? "Portent" : "Prescience";
      return [...new Set(left)].map((d20) => ({
        by,
        name: `${name} (${d20})`,
        ...(free ? {} : { gone: () => !hasReaction(x) }),
        mode: null,
        sign: 0 as const,
        die: null,
        bonus: 0,
        d20,
        // Without anyone to ask: a high number for its own side, and a low one for the others.
        wise: x.id === roller.id || alliesOf(e, x.id, roller) ? d20 > 14 : d20 < 7,
        used: () => {
          if (free) x.foretold_on = now;
          else x.used.reaction = true;
          play(x, { type: "use_foretold", d20 });
          notes.push(message("feature.foretold", { name: x.name, roller: roller.name, d20 }));
        },
      }));
    });
  };
  /** Prescience of a Senior Sister (P38): any attack roll, save or check of someone it can see. */
  const monsterForetells = (
    x: EncounterCombatant,
    roller: EncounterCombatant,
    now: string,
  ): BeforeReaction[] => {
    const trait = traitWith(defOf(ctx, x), "foresees");
    if (!trait || !x.foretold?.length || outOfFight(ctx, x)) return [];
    if (x.id !== roller.id) {
      if (conditionsOf(ctx, x).has("unconscious") || !canSee(e, ctx, x, roller)) return [];
    }
    const by = encounterCombatant(e, x.id, ctx);
    return [...new Set(x.foretold)].map((d20) => ({
      by,
      name: `${trait.name} (${d20})`,
      mode: null,
      sign: 0 as const,
      die: null,
      bonus: 0,
      d20,
      wise: x.id === roller.id || alliesOf(e, x.id, roller) ? d20 > 14 : d20 < 7,
      used: () => {
        x.foretold_on = now;
        const at = x.foretold?.indexOf(d20) ?? -1;
        x.foretold = x.foretold?.filter((_, i) => i !== at);
        notes.push(message("feature.foretold", { name: x.name, roller: roller.name, d20 }));
      },
    }));
  };
  /** Whether a class feature attacks, casts, or takes something in hand, which mist can't do (P24). */
  const needsHands = (c: EncounterCombatant, feature: string): boolean => {
    if (c.character === null) return false;
    const ref = characterRef(ctx, c);
    const f = computePlaySheet(ref.build, ref.state, ctx.catalog).actions.find(
      (a) => a.key === feature || a.name === feature,
    );
    return !!f && !!(f.attacks || f.cast || f.hallows || f.presents);
  };
  /** It could take a Reaction now: it has one left, and nothing stops it. */
  const hasReaction = (x: EncounterCombatant): boolean =>
    !outOfFight(ctx, x) &&
    !(timeless() && !x.time_stop) &&
    !x.used.reaction &&
    !conditionSays(ctx, x, "no_reactions") &&
    !lastingSays(e, x.id, "no_reactions") &&
    !reacted.some((r) => r.by === x.id && !r.free) &&
    !conditionsOf(ctx, x).has("incapacitated");
  /** Everyone, in Initiative order from the creature whose turn it is: who is asked first. */
  const inTurnOrder = (): EncounterCombatant[] => {
    const order = [...e.order.slice(e.turn), ...e.order.slice(0, e.turn)];
    const at = (x: EncounterCombatant) => {
      const i = order.indexOf(x.id);
      return i < 0 ? order.length : i;
    };
    return [...e.combatants].sort((a, b) => at(a) - at(b));
  };
  /** A yes to one of a stat block's own reactions (P31): recommended, and paid for with it. */
  const reactsWith = (x: EncounterCombatant, name: string, by: EncounterCombatant | null) => {
    if (e.round === 0 || !hasReaction(x)) return false;
    const max = dailyUses(ctx, x, name);
    if (max !== null && (x.daily_used[name] ?? 0) >= max) return false;
    if (x.expended.includes(name)) return false;
    const question = message("decision.monster_reaction", { name: x.name, reaction: name });
    const about = {
      moment: "attack_hits",
      by: by?.id ?? null,
      target: x.id,
      feature: name,
    } as const;
    const view = encounterCombatant(e, x.id, ctx);
    if (!decide(decision("monster_reaction", view, question, true, { about }))) return false;
    x.used.reaction = true;
    if (max !== null) x.daily_used[name] = (x.daily_used[name] ?? 0) + 1;
    if (x.monster !== null && monsterDef(ctx, x).reactions.find((a) => a.name === name)?.recharge)
      x.expended.push(name);
    notes.push(message("reaction.uses", { name: x.name, reaction: name }));
    return true;
  };
  /**
   * What adds to its AC against an attack that hit it (P31): its own reaction (Whirlwind of Sand),
   * or a Shield Guardian's beside it, whose +5 lasts until the start of the guardian's next turn.
   */
  const guardOf = (t: EncounterCombatant, by: EncounterCombatant): ParryReaction | null => {
    if (e.round === 0) return null;
    const own = t.monster !== null && hasReaction(t) ? monsterDef(ctx, t).reactions : [];
    for (const { name, reacts } of own) {
      if (reacts?.to !== "hit" || reacts.melee) continue;
      if (reacts.sees && !canSee(e, ctx, t, by)) continue;
      const most = dailyUses(ctx, t, name);
      if (most !== null && (t.daily_used[name] ?? 0) >= most) continue;
      return {
        name,
        bonus: reacts.ac,
        ...(reacts.misses ? { misses: true } : {}),
        used: () => {
          t.used.reaction = true;
          if (most !== null) t.daily_used[name] = (t.daily_used[name] ?? 0) + 1;
          if (reacts.teleports) t.owed = name;
          if (reacts.misses) notes.push(message("reaction.uses", { name: t.name, reaction: name }));
          else
            notes.push(message("reaction.parry", { name: t.name, feature: name, bonus: reacts.ac }));
        },
      };
    }
    // "Hold" and "Behind You" (P38): someone else's Reaction makes the hit a miss.
    for (const x of inTurnOrder()) {
      if (x.monster === null || x.id === t.id || !alliesOf(e, x.id, t) || !hasReaction(x)) continue;
      const found = monsterDef(ctx, x).reactions.find((a) => a.reacts?.to === "guards");
      if (found?.reacts?.to !== "guards") continue;
      const { ac, within, monsters, types, lasts } = found.reacts;
      const most = dailyUses(ctx, x, found.name);
      const key = dailyKey(ctx, x, found.name);
      if (most !== null && (x.daily_used[key] ?? 0) >= most) continue;
      if (lasts && (lastingSays(e, x.id, "no_spells") || !canSee(e, ctx, x, t))) continue;
      if (within !== undefined && (feetApart(ctx, x, t) ?? 0) > within) continue;
      if (monsters) {
        if (t.monster === null || !monsters.includes(t.monster)) continue;
        if (conditionsOf(ctx, t).has("deafened")) continue;
      }
      if (types) {
        if (!types.includes(creatureTypeOf(ctx, by).toLowerCase())) continue;
        if (!canSee(e, ctx, x, by)) continue;
      }
      return {
        name: found.name,
        bonus: ac,
        ...(lasts ? { lasts: true } : {}),
        used: () => {
          x.used.reaction = true;
          if (most !== null) x.daily_used[key] = (x.daily_used[key] ?? 0) + 1;
          notes.push(message("reaction.parry", { name: x.name, feature: found.name, bonus: ac }));
          if (!lasts) return;
          // It is the Shield spell, so Magic Missile does nothing either (SRD p. 161).
          const modifier = ModifierSchema.parse({ ac, spared_by: ["magic-missile"] });
          const ends = { at: "start" as const, of: x.id, count: 1, skip_current: false };
          addModifiers(t, x.id, found.name, [{ modifier, ends }], false);
          return true;
        },
      };
    }
    for (const x of e.combatants) {
      if (x.monster === null || !bound(x) || wearerOf(x) !== t.id || !hasReaction(x)) continue;
      const found = monsterDef(ctx, x).reactions.find((a) => a.reacts?.to === "ward_hit");
      if (found?.reacts?.to !== "ward_hit") continue;
      const { ac, within } = found.reacts;
      if ((feetApart(ctx, x, t) ?? 0) > within) continue;
      return {
        name: found.name,
        bonus: ac,
        lasts: true,
        used: () => {
          x.used.reaction = true;
          const modifier = ModifierSchema.parse({ ac });
          const ends = { at: "start" as const, of: x.id, count: 1, skip_current: false };
          addModifiers(t, x.id, found.name, [{ modifier, ends }], false);
          notes.push(message("reaction.parry", { name: x.name, feature: found.name, bonus: ac }));
          return true;
        },
      };
    }
    return null;
  };
  /** A monster's Parry, while it can react. */
  const parryOf = (t: EncounterCombatant): ParryReaction | null => {
    if (t.monster === null || e.round === 0 || lastingSays(e, t.id, "vapor")) return null;
    // "… is hit by a melee attack roll while holding a weapon".
    if (ctx.empty_handed?.includes(t.id)) return null;
    const found = monsterDef(ctx, t).reactions.find(
      (a) => a.parry || (a.reacts?.to === "hit" && a.reacts.melee),
    );
    const bonus = found?.parry ?? (found?.reacts?.to === "hit" ? found.reacts.ac : 0);
    if (!found || !bonus || !hasReaction(t)) return null;
    return {
      name: found.name,
      bonus,
      used: () => {
        t.used.reaction = true;
        notes.push(message("reaction.parry", { name: t.name, feature: found.name, bonus }));
      },
    };
  };
  /**
   * What a monster's Reaction casts, while it can: Counterspell or Shield, with what it pays (P32).
   */
  const reactionSpell = (x: EncounterCombatant, does: "counters" | "shields") => {
    if (lastingSays(e, x.id, "no_spells")) return null;
    const castable = (id: string) => {
      const spell = lookup(ctx.catalog.spells, id);
      return spell?.mechanics?.[does] ? spell : undefined;
    };
    const line = monsterSpells(monsterDef(ctx, x)).find(
      (y) => y.section === "reactions" && castable(y.spell),
    );
    const spell = line && castable(line.spell);
    if (!line || !spell || (line.recharge && x.expended.includes(line.action))) return null;
    const each = `${line.action}#${line.spell}`;
    const spent = (key: string, most: number | null) =>
      most !== null && (x.daily_used[key] ?? 0) >= most;
    if (spent(line.action_key, line.action_per_day) || spent(each, line.per_day)) return null;
    return {
      spell,
      line,
      pay: () => {
        spendDaily(x, line.action_key, line.action_per_day, line.action);
        spendDaily(x, each, line.per_day, spell.name);
        if (line.recharge) x.expended.push(line.action);
      },
    };
  };
  /**
   * A creature's Shield, while it can react and cast it: "Until the start of your next turn, you
   * have a +5 bonus to AC, including against the triggering attack". It takes the lowest slot left.
   */
  const shieldOf = (t: EncounterCombatant): ParryReaction | null => {
    if (e.round === 0 || !hasReaction(t)) return null;
    // "On a turn, you can expend only one spell slot to cast a spell."
    if (t.cast_this_turn.slot || slotting.has(t.id)) return null;
    // Raging, for example, or in armor it isn't trained for.
    if (encounterCombatant(e, t.id, ctx).no_spells || lastingSays(e, t.id, "vapor")) return null;
    if (lastingSays(e, t.id, "befuddled")) return null;
    // Protective Magic (P32): a use of its own, where a character spends a slot.
    const own = t.monster !== null ? reactionSpell(t, "shields") : null;
    if (t.monster !== null && !own) return null;
    const sheet =
      t.character === null
        ? null
        : computePlaySheet(characterRef(ctx, t).build, characterRef(ctx, t).state, ctx.catalog);
    const spell =
      own?.spell ??
      sheet?.spells.map((x) => lookup(ctx.catalog.spells, x.id)).find((x) => x?.mechanics?.shields);
    const bonus = spell?.mechanics?.shields;
    const slot = sheet?.play.spell_slots.find((x) => x.level >= 1 && x.spent < x.total);
    if (!spell || !bonus || !(slot || own)) return null;
    // Nor in a Silence: it has a Verbal component.
    if (modifiersOn(e, t.id).some(({ modifier: m }) => m.no_verbal)) return null;
    return {
      name: spell.name,
      bonus,
      lasts: true,
      used: () => {
        t.used.reaction = true;
        acted.add(t.id);
        const said = own ? lineComponents(t, own.line, spell) : spell.components;
        const stopped = spellStopped(t, spell, said);
        t.cast_this_turn = afterCast(t.cast_this_turn, {
          level: spell.level,
          slotted: !own && stopped !== "countered",
          quickened: false,
        });
        own?.pay();
        if (slot && stopped !== "countered") play(t, { type: "spend_slot", level: slot.level });
        if (slot && !stopped) subclasses.wards(t, spell, slot.level);
        if (stopped) {
          unhide(t, message("why.cast_spell", { spell: spell.name }));
          return false;
        }
        const modifier = ModifierSchema.parse({ ac: bonus, spared_by: ["magic-missile"] });
        const ends = { at: "start" as const, of: t.id, count: 1, skip_current: false };
        addModifiers(t, t.id, spell.name, [{ modifier, ends }], false);
        notes.push(message("reaction.shield", { name: t.name, spell: spell.name, bonus }));
        unhide(t, message("why.cast_spell", { spell: spell.name }));
        return true;
      },
    };
  };
  /** Who made an attack roll, dealt damage or cast a spell in this action (Invisibility). */
  const acted = new Set<string>();
  const effectsBefore = new Set(e.effects.map((x) => x.id));
  const marksBefore = [...e.marks];
  /** Who is casting a spell with a slot now: a second one in the same turn isn't allowed. */
  const slotting = new Set<string>();
  /** A creature's Counterspell, while it can cast it: its save DC, and what casting it costs. */
  const counterOf = (x: EncounterCombatant) => {
    if (!hasReaction(x)) return null;
    const counters = (id: string) => {
      const spell = lookup(ctx.catalog.spells, id);
      return spell?.mechanics?.counters ? spell : undefined;
    };
    const view = encounterCombatant(e, x.id, ctx);
    if (view.no_spells || lastingSays(e, x.id, "vapor")) return null;
    if (lastingSays(e, x.id, "befuddled")) return null;
    if (x.character === null) {
      const own = reactionSpell(x, "counters");
      if (!own) return null;
      return {
        spell: own.spell,
        slotted: false,
        slot: 0,
        failed: undefined,
        dc: view.spellcasting.find((y) => y.source === own.line.action)?.save_dc ?? 0,
        // "If that spell was cast with a spell slot, the slot isn't expended": a use is.
        pay: (_countered: boolean) => own.pay(),
      };
    }
    if (x.cast_this_turn.slot || slotting.has(x.id)) return null;
    const ref = characterRef(ctx, x);
    const sheet = computePlaySheet(ref.build, ref.state, ctx.catalog);
    const spell = sheet.spells.map((y) => counters(y.id)).find((y) => y);
    if (!spell) return null;
    const slot = sheet.play.spell_slots.find((y) => y.level >= spell.level && y.spent < y.total);
    const pact = sheet.play.pact_magic;
    const magic = !slot && pact && pact.slot_level >= spell.level && pact.spent < pact.slots;
    if (!slot && !magic) return null;
    return {
      spell,
      slotted: true,
      slot: slot?.level ?? pact?.slot_level ?? spell.level,
      dc: spellcastingFor(view.spellcasting, spell)?.save_dc ?? 0,
      // Spell Breaker (Abjurer; P53): "the slot isn't expended" when the spell isn't stopped.
      failed: () => {
        if (view.rules.includes("spell_breaker"))
          play(
            x,
            slot ? { type: "restore_slot", level: slot.level } : { type: "restore_pact_slot" },
          );
      },
      pay: (countered: boolean) => {
        x.cast_this_turn = afterCast(x.cast_this_turn, {
          level: spell.level,
          slotted: !countered,
          quickened: false,
        });
        if (countered) return;
        play(x, slot ? { type: "spend_slot", level: slot.level } : { type: "spend_pact_slot" });
      },
    };
  };
  let tested = false;
  /**
   * SRD "Counterspell" (p. 120): "when you see a creature within 60 feet of yourself casting a spell
   * with Verbal, Somatic, or Material components … The creature makes a Constitution saving throw. On
   * a failed save, the spell dissipates with no effect". Its enemies are asked, in turn order.
   */
  const countered = (c: EncounterCombatant, spell: SpellDef, components: string): boolean => {
    if (ctx.trial || e.round === 0 || !/\b[VSM]\b/.test(components)) return false;
    for (const x of inTurnOrder()) {
      if (x.id === c.id || alliesOf(e, x.id, c)) continue;
      const way = counterOf(x);
      const range = way && spellRangeFeet(way.spell);
      if (!way || (feetApart(ctx, x, c) ?? 0) > (range || 60) || !canSee(e, ctx, x, c)) continue;
      // Nobody is asked about a spell that turns out not to be allowed.
      if (!tested) {
        const alone = { ...settings, decisions: "auto" as const, decisions_by: {} };
        run(encounter, asked, { ...outer, rng: AVERAGE, trial: true, settings: alone }, [], []);
      }
      tested = true;
      const known = settings.counterspell === "known";
      const question = message("decision.counterspell", {
        name: x.name,
        feature: way.spell.name,
        caster: c.name,
        what: known ? spell.name : "a spell",
      });
      const about = {
        moment: "spell_cast" as const,
        by: c.id,
        target: null,
        feature: way.spell.name,
        ...(known ? { spell: spell.id, level: spell.level } : {}),
      };
      const view = encounterCombatant(e, x.id, ctx);
      if (!answer(decision("counterspell", view, question, true, { about }))) continue;
      x.used.reaction = true;
      acted.add(x.id);
      notes.push(
        message("reaction.counterspell", { name: x.name, spell: way.spell.name, caster: c.name }),
      );
      rng.note?.({ kind: "reacts", by: x.id, target: c.id, dice: [], why: way.spell.name });
      if (way.slotted) slotting.add(x.id);
      const stopped = spellStopped(x, way.spell, way.spell.components);
      slotting.delete(x.id);
      way.pay(stopped === "countered");
      if (!stopped && way.slotted) subclasses.wards(x, way.spell, way.slot);
      if (stopped) continue;
      const target = warded(x.id, c, encounterCombatant(e, c.id, ctx));
      const save = rollSavingThrow(target, "con", way.dc, {
        rng,
        decide,
        modes: resistsMagic(target, true)
          ? [modeReason("advantage", message("reason.magic_resistance", { name: c.name }))]
          : [],
        why: way.spell.name,
      });
      spendLegendaryResistance(c, save);
      const told = { name: c.name, spell: way.spell.name, save: saveText(save) };
      notes.push(message(save.success ? "spell.goes_on" : "spell.countered", told));
      if (!save.success) return true;
      way.failed?.();
    }
    return false;
  };
  /**
   * What stops a spell while it is cast: a Counterspell, or Slow's "25 percent chance the spell
   * fails" when it has a Somatic component. The second spends its slot.
   */
  const spellStopped = (
    c: EncounterCombatant,
    spell: SpellDef,
    components: string,
    /** Weird Words: "They are ki, not magic … Counterspell can't stop them". */
    ki = false,
  ): "countered" | "failed" | null => {
    if (!ki && countered(c, spell, components)) {
      rng.note?.({ kind: "fizzles", by: c.id, dice: [], why: "Counterspell" });
      return "countered";
    }
    const slow = modifiersOn(e, c.id).find(({ modifier: m }) => m.spell_fails);
    const chance = slow?.modifier.spell_fails;
    if (!slow || !chance || ctx.trial || !/\bS\b/.test(components)) return null;
    const d100 = rng.int(1, 100);
    rng.note?.({
      kind: "chance",
      by: c.id,
      dice: [d100],
      total: d100,
      why: `${slow.label}, a d100 for a Somatic spell`,
    });
    const fails = d100 <= chance;
    if (fails) rng.note?.({ kind: "fizzles", by: c.id, dice: [], why: slow.label });
    notes.push(
      message("spell.fumbled", { name: c.name, spell: spell.name, label: slow.label, d100, fails }),
    );
    return fails ? "failed" : null;
  };
  /**
   * Boon of Spell Recall (p. 88): "Whenever you cast a spell with a level 1–4 spell slot, roll 1d4.
   * If the number you roll is the same as the slot's level, the slot isn't expended."
   */
  const recallSlot = (c: EncounterCombatant, spent: PlayAction): void => {
    if (c.character === null) return; // a monster has no slots
    if (spent.type !== "spend_slot" && spent.type !== "spend_pact_slot") return;
    const { pact_magic, rules } = characterRestSheet(c);
    if (!rules.includes("free_casting")) return;
    const level = spent.type === "spend_slot" ? spent.level : (pact_magic?.slot_level ?? 9);
    if (level > 4) return;
    const { rolls: dice, total } = roll("1d4", rng);
    rng.note?.({ kind: "item", by: c.id, dice, total, why: "Boon of Spell Recall" });
    if (total !== level) return;
    play(
      c,
      spent.type === "spend_slot" ? { type: "restore_slot", level } : { type: "restore_pact_slot" },
    );
  };
  /** A stopped spell: what it costs its caster all the same. */
  const castInVain = (c: EncounterCombatant, spell: SpellDef, components: string): void => {
    acted.add(c.id);
    if (/\bV\b/.test(components)) unhide(c, message("why.cast_spell", { spell: spell.name }));
    // "You lose Concentration on an effect the moment you start casting a spell that requires
    // Concentration" (p. 179).
    if (spell.concentration && concentrationOf(c)) {
      if (c.monster !== null) c.concentration = null;
      else play(c, { type: "set_concentration", spell: null });
    }
  };
  /**
   * Concentrating on a spell that `c` concentrates on already: what the first casting keeps up
   * ends now. Afterwards the two couldn't be told apart, because both have the same label.
   */
  const startAnew = (c: EncounterCombatant, spell: SpellDef): void => {
    if (concentrationOf(c) !== spell.name) return;
    if (c.monster !== null) c.concentration = null;
    else play(c, { type: "set_concentration", spell: null });
    sweep();
  };
  /**
   * Redirect Attack: `t` may swap places with an ally next to it, who becomes the target of `c`'s
   * attack. Returns that ally. `total` is the roll that hits, or `null` before the roll; the
   * settings say which of the two it is asked at.
   */
  const redirectAttack = (
    c: EncounterCombatant,
    t: EncounterCombatant,
    attack: string,
    total: number | null,
  ): EncounterCombatant | null => {
    if (t.monster === null || e.round === 0 || !t.position) return null;
    if ((settings.redirect === "after_hit") !== (total !== null)) return null;
    const found = monsterDef(ctx, t).reactions.find((a) => a.redirect);
    const rule = found?.redirect;
    if (!found || !rule || !hasReaction(t) || !canSee(e, ctx, t, c)) return null;
    const allies = e.combatants.filter((x) => {
      if (x.id === t.id || x.id === c.id || !alliesOf(e, t.id, x) || !standing(x)) return false;
      if (!x.position || !rule.sizes.includes(sizeOf(ctx, x) ?? "")) return false;
      return (feetApart(ctx, t, x) ?? Number.POSITIVE_INFINITY) <= rule.within;
    });
    if (!allies.length) return null;
    const question = message("decision.redirect", {
      name: t.name,
      roller: c.name,
      attack,
      hits: total !== null,
      feature: found.name,
    });
    const chosen = pick(
      decision("redirect", encounterCombatant(e, t.id, ctx), question, true, {
        options: allies.map((x) => ({ id: x.id, label: x.name })),
        about: {
          moment: total === null ? "attack_declared" : "attack_hits",
          by: c.id,
          target: t.id,
          feature: found.name,
        },
      }),
    );
    const ally = allies.find((x) => x.id === chosen);
    if (!ally) return null;
    t.used.reaction = true;
    [t.position, ally.position] = [ally.position, t.position];
    [t.altitude, ally.altitude] = [ally.altitude, t.altitude];
    rng.note?.({ kind: "swap", by: t.id, with: ally.id, dice: [], why: found.name });
    notes.push(
      message("reaction.redirect", { name: t.name, feature: found.name, ally: ally.name }),
    );
    return ally;
  };
  /**
   * Into the Wind (P38): someone on `t`'s side that sees it, near enough, moves up to a part of its
   * Speed there without provoking anyone, and takes the hit. Returns who does.
   */
  const takesHitFor = (c: EncounterCombatant, t: EncounterCombatant): EncounterCombatant | null => {
    if (e.round === 0 || !t.position) return null;
    const pushed = passesHit(c, t);
    if (pushed) return pushed;
    for (const x of inTurnOrder()) {
      if (x.monster === null || x.id === t.id || x.id === c.id || !alliesOf(e, x.id, t)) continue;
      const found = monsterDef(ctx, x).reactions.find((a) => a.reacts?.to === "ally_hit");
      if (found?.reacts?.to !== "ally_hit" || !hasReaction(x) || !x.position) continue;
      const { within, share } = found.reacts;
      if ((feetApart(ctx, x, t) ?? 0) > within || !canSee(e, ctx, x, t)) continue;
      const to = placeBeside(x, t, Math.floor((speedOf(ctx, x, e) * share) / 5) * 5);
      if (!to) continue;
      const view = encounterCombatant(e, x.id, ctx);
      const question = message("decision.takes_hit", {
        name: x.name,
        reaction: found.name,
        target: t.name,
      });
      const about = { moment: "attack_hits", by: c.id, target: t.id, feature: found.name } as const;
      if (!decide(decision("monster_reaction", view, question, true, { about }))) continue;
      x.used.reaction = true;
      const from = { ...x.position };
      const entered = zoneOccupants();
      putAt(x, to);
      if (from.x !== to.x || from.y !== to.y) zoneEntries(entered);
      notes.push(
        message("reaction.takes_hit", { name: x.name, reaction: found.name, target: t.name }),
      );
      rng.note?.({ kind: "takes_hit", by: x.id, for: t.id, dice: [], why: found.name });
      if (!outOfFight(ctx, x)) return x;
    }
    return null;
  };
  /** Someone Else's Blood (P38): `t` pulls an ally beside it into the way, who is hit instead. */
  const passesHit = (c: EncounterCombatant, t: EncounterCombatant): EncounterCombatant | null => {
    if (t.monster === null || !hasReaction(t)) return null;
    const found = monsterDef(ctx, t).reactions.find((a) => a.reacts?.to === "passes_hit");
    if (found?.reacts?.to !== "passes_hit") return null;
    const { within } = found.reacts;
    const near = e.combatants.filter(
      (x) =>
        x.id !== t.id &&
        x.id !== c.id &&
        alliesOf(e, t.id, x) &&
        standing(x) &&
        inReach(e, ctx, t, x, within),
    );
    if (!near.length) return null;
    const question = message("decision.passes_hit", { name: t.name, reaction: found.name });
    const about = { moment: "attack_hits", by: c.id, target: t.id, feature: found.name } as const;
    const options = near.map((x) => ({ id: x.id, label: x.name }));
    const view = encounterCombatant(e, t.id, ctx);
    const chosen = pick(decision("redirect", view, question, true, { options, about }));
    const ally = near.find((x) => x.id === chosen);
    if (!ally) return null;
    t.used.reaction = true;
    notes.push(
      message("reaction.passes_hit", { name: t.name, reaction: found.name, target: ally.name }),
    );
    rng.note?.({ kind: "takes_hit", by: ally.id, for: t.id, dice: [], why: found.name });
    return ally;
  };
  /** The nearest place within 5 feet of `t` that `x` can walk to for so many feet, or where it is. */
  const placeBeside = (
    x: EncounterCombatant,
    t: EncounterCombatant,
    feet: number,
  ): AirPoint | null => {
    if (!x.position) return null;
    const here = { ...x.position, altitude: x.altitude };
    const beside = (at: AirPoint) => (feetApart(ctx, spaceAt(x, at), t) ?? 99) <= 5;
    if (beside(here)) return here;
    if (!canMove(ctx, x, e) || x.altitude) return null;
    const terrain = terrainOf(e, ctx, x);
    const ways = reachable(terrain, x.position, { size: spaceOf(ctx, x), maxCost: feet });
    const found = [...ways.values()]
      .filter(({ point }) => beside(point) && !spaceTaken(x, point))
      .sort((a, b) => a.cost - b.cost || a.point.y - b.point.y || a.point.x - b.point.x)[0];
    return found ? { ...found.point } : null;
  };
  /**
   * Sanctuary (p. 159): "any creature who targets the warded creature with an attack roll or a
   * damaging spell must succeed on a Wisdom saving throw or either choose a new target or lose the
   * attack or spell." Returns whom `c` may aim at after all, or `null` for a lost one.
   */
  const pastSanctuary = (
    c: EncounterCombatant,
    t: EncounterCombatant,
    what: string,
    others: () => readonly EncounterCombatant[],
  ): EncounterCombatant | null => {
    const tried = new Set<string>();
    let aim = t;
    for (;;) {
      const ward = modifiersOn(e, aim.id).find(({ modifier: m }) => m.sanctuary !== undefined);
      if (!ward || aim === c) return aim;
      tried.add(aim.id);
      const by = e.combatants.find((x) => x.id === ward.by);
      const view = encounterCombatant(e, c.id, ctx);
      const save = rollSavingThrow(
        by ? guardedFromSpell(by, c, view) : view,
        "wis",
        ward.modifier.sanctuary as number,
        { rng, decide, why: ward.label },
      );
      spendLegendaryResistance(c, save);
      const told = { name: c.name, target: aim.name, label: ward.label, save: saveText(save) };
      notes.push(message("sanctuary.save", told));
      if (save.success) return aim;
      const left = others().filter((x) => !tried.has(x.id));
      const chosen = left.length
        ? pick(
            decision(
              "new_target",
              encounterCombatant(e, c.id, ctx),
              message("decision.new_target", { name: c.name, target: aim.name, what }),
              true,
              {
                options: left.map((x) => ({ id: x.id, label: x.name })),
                about: { moment: "attack_declared", by: c.id, target: aim.id, feature: what },
              },
            ),
          )
        : null;
      const next = left.find((x) => x.id === chosen);
      if (!next) {
        notes.push(message("sanctuary.lost", { name: c.name, what }));
        rng.note?.({ kind: "fizzles", by: c.id, dice: [], why: ward.label });
        return null;
      }
      rng.note?.({ kind: "aims_at", by: c.id, target: next.id, dice: [], why: ward.label });
      notes.push(message("sanctuary.new_target", { name: c.name, target: next.name, what }));
      aim = next;
    }
  };
  /** The enemies a spell could be aimed at instead, not those it is aimed at already. */
  const otherTargets = (c: EncounterCombatant, spell: SpellDef, not: readonly string[]) => {
    const range = spellRangeFeet(spell);
    return e.combatants.filter((x) => {
      if (x === c || not.includes(x.id) || alliesOf(e, x.id, c) || outOfFight(ctx, x)) return false;
      const d = feetApart(ctx, c, x);
      if (d === null) return true;
      if (range !== null && d > range) return false;
      return canSee(e, ctx, c, x) && coverBetween(e, ctx, c, x).degree !== "total";
    });
  };
  /** The targets a damaging spell is left with after the Sanctuary of any of them. */
  const spellPastSanctuary = (
    c: EncounterCombatant,
    spell: SpellDef,
    ids: readonly string[],
  ): string[] => {
    const m = spell.mechanics;
    if (!m?.attack && !m?.damage.length) return [...ids];
    const aimed = new Map<string, string | null>();
    for (const id of new Set(ids)) {
      const others = () => otherTargets(c, spell, ids);
      aimed.set(id, pastSanctuary(c, find(id), spell.name, others)?.id ?? null);
    }
    return ids.flatMap((id) => aimed.get(id) ?? []);
  };
  /** Someone who swore to leave fights those it swore to after all (At Their Word; P38). */
  const breaksWord = (c: EncounterCombatant, t: EncounterCombatant): void => {
    if (c.forsworn || !ctx.settings?.sworn?.includes(c.id) || alliesOf(e, c.id, t)) return;
    const honest = e.combatants.find(
      (x) => (x === t || alliesOf(e, x.id, t)) && !outOfFight(ctx, x) && traitWith(defOf(ctx, x), "honors"),
    );
    if (!honest) return;
    c.forsworn = true;
    notes.push(message("monster.forsworn", { name: c.name }));
  };
  /** Someone who can still say "Are you sure?" to a success of `roller` (P38). */
  const again: Decide["again"] = (roller, kind, hits) => {
    const c = e.combatants.find((x) => x.id === roller.id);
    if (!c || e.round === 0) return null;
    for (const x of inTurnOrder()) {
      if (x.monster === null || x.id === c.id || alliesOf(e, x.id, c)) continue;
      const found = monsterDef(ctx, x).reactions.find((a) => a.reacts?.to === "rerolls");
      if (found?.reacts?.to !== "rerolls") continue;
      const { within, hit, hears: heard, save } = found.reacts;
      if (hit && (kind !== "attack" || hits?.id !== x.id)) continue;
      // Whoever has to roll is its target, and Total Cover keeps it from being one (pp. 190 and 179).
      if (!inReach(e, ctx, x, c, within)) continue;
      if (heard && !canHear(x, c)) continue;
      if (!reactsWith(x, found.name, c)) continue;
      if (save) {
        const view = guarded(x, c, encounterCombatant(e, c.id, ctx));
        const rolled = rollSavingThrow(view, save.ability, save.dc, { rng, decide, why: found.name });
        spendLegendaryResistance(c, rolled);
        const told = { name: c.name, label: found.name, save: saveText(rolled) };
        notes.push(message("monster.save", told));
        if (rolled.success) return null;
      }
      return { by: x.id, feature: found.name };
    }
    return null;
  };
  /** Rally the Corps (P38): someone who sees `roller`, an ally, miss lets it roll again. */
  const rallies = (roller: Combatant): { by: string; feature: string } | null => {
    const c = e.combatants.find((x) => x.id === roller.id);
    if (!c || e.round === 0) return null;
    for (const x of inTurnOrder()) {
      if (x.monster === null || x.id === c.id || !alliesOf(e, x.id, c)) continue;
      const found = monsterDef(ctx, x).reactions.find((a) => a.reacts?.to === "ally_miss");
      if (found?.reacts?.to !== "ally_miss") continue;
      if ((feetApart(ctx, x, c) ?? 0) > found.reacts.within || !canSee(e, ctx, x, c)) continue;
      if (reactsWith(x, found.name, c)) return { by: x.id, feature: found.name };
    }
    return null;
  };
  const decide: Decide = Object.assign(answer, {
    reactions: rollReactions,
    rallies,
    again,
    before: beforeReactions,
    thwarts: witch.thwarts,
    dooms: witch.dooms,
    attacked: witch.attacked,
    undoes: witch.undoes,
    rescues: witch.rescues,
    saved: (roller: Combatant, success: boolean, against: readonly string[]) => {
      witch.saved(roller, success);
      if (success) subclasses.withstood(roller, against);
    },
  });
  const play = (c: EncounterCombatant, a: PlayAction): void => {
    const ref = characterRef(ctx, c);
    let r: ReturnType<typeof applyAction>;
    try {
      r = applyAction(ref.build, ref.state, ctx.catalog, a, { rng, by: c.id });
    } catch (error) {
      // Forced, a cost the character can't pay (a slot, a feature's use) isn't spent.
      if (error instanceof PlayError && error.details.every(forceable)) {
        overridden.push(...error.details);
        notes.push(...error.details.map((reason) => message("override.applied", { reason })));
        return;
      }
      if (error instanceof PlayError) {
        throw new EncounterError(
          error.details.map((reason) => message("refusal.character", { name: c.name, reason })),
        );
      }
      throw error;
    }
    let { state } = r;
    let told = r.messages;
    // Chill Touch: a feature or a potion of its own doesn't heal it either (our addition).
    const barred = noHealingOf(c);
    if (barred && (a.type === "use_feature" || a.type === "use_item")) {
      const { current: had } = ref.state.hp;
      if (had && state.hp.current !== had) {
        state = { ...state, hp: { ...state.hp, current: had } };
        told = told.filter((m) => !["play.feature_heals", "play.item_heals"].includes(m.code));
        told = [...told, message("mark.no_healing_blocks", { name: c.name, label: barred.label })];
      }
    }
    chars[c.character as string] = { build: ref.build, state };
    states[c.character as string] = state;
    notes.push(...told);
  };
  const concentrationOf = (c: EncounterCombatant): string | null =>
    c.monster !== null ? c.concentration : characterRef(ctx, c).state.concentration;
  /** The damage that whoever deals it takes past Resistances (Overcome Defenses; our addition). */
  const overcoming = (
    c: EncounterCombatant,
    instances: readonly DamageInstance[],
  ): DamageInstance[] => {
    const by = zoneOwner ?? damager;
    if (!by || by.id === c.id || tumbling) return [...instances];
    const dealer = encounterCombatant(e, by.id, ctx);
    return instances.map((d) =>
      overcomes(dealer, d.type ?? null) ? { ...d, ignores_resistance: true } : d,
    );
  };
  /** Damage with what a potion or an item does about it (our addition). */
  const withDefenses = (
    c: EncounterCombatant,
    a: Extract<PlayAction, { type: "damage" }>,
  ): Extract<PlayAction, { type: "damage" }> => {
    const { defenses, rules } = encounterCombatant(e, c.id, ctx);
    let instances = a.instances;
    if (rules.includes("warmth") && instances?.some((d) => d.type === "cold" && d.amount > 0)) {
      // Ring of Warmth: "the ring reduces the damage you take by 2d8".
      const off = roll("2d8", rng);
      rng.note?.({
        kind: "item",
        by: c.id,
        dice: off.rolls,
        total: off.total,
        why: "Ring of Warmth",
      });
      instances = instances.map((d) =>
        d.type === "cold" ? { ...d, amount: Math.max(0, d.amount - off.total) } : d,
      );
    }
    // Overcome Defenses is for all the damage it deals: a feature's or a zone's too.
    if (instances?.length) instances = overcoming(c, instances);
    return {
      ...a,
      ...(instances ? { instances } : {}),
      resistances: [...(a.resistances ?? []), ...(defenses.resistances ?? [])],
      immunities: [...(a.immunities ?? []), ...(defenses.immunities ?? [])],
    };
  };
  /** Whether an item or a potion keeps a condition off it (Periapt of Proof against Poison). */
  const keptOff = (c: EncounterCombatant, id: string): boolean => {
    const lent = modifiersOn(e, c.id).some(({ modifier: m }) =>
      m.condition_immunities?.includes(id),
    );
    const worn = grantsOf(c, ctx.catalog).some(({ grants }) =>
      grants.condition_immunities.some((x) => x.condition === id),
    );
    if (!lent && !worn && !hiveImmunities(ctx, e, c).includes(id)) return false;
    const condition = lookup(ctx.catalog.conditions, id)?.name ?? id;
    notes.push(message("monster.immune", { name: c.name, condition }));
    return true;
  };
  /** Apply play actions to a combatant; a concentrating one saves against damage. */
  /** All of its space is in the water. */
  const inWater = (c: EncounterCombatant): boolean =>
    !!c.position && !c.altitude && (ctx.grid?.water?.(c.position, spaceOf(ctx, c)) ?? false);
  /** Why it can't regain Hit Points: Chill Touch, a mummy's curse, or a Mucus Cloud's on dry land. */
  const noHealingOf = (c: EncounterCombatant): { label: string } | undefined =>
    e.marks.find((m) => m.kind === "no_healing" && m.on === c.id && !(m.dries && inWater(c))) ??
    wasting(c);
  /** The damage that would get through its defenses, for a witch's charms (P35). */
  const toTake = (c: EncounterCombatant, a: Extract<PlayAction, { type: "damage" }>): number => {
    const { defenses } = encounterCombatant(e, c.id, ctx);
    const all = {
      ...defenses,
      resistances: [...(defenses.resistances ?? []), ...(a.resistances ?? [])],
      immunities: [...(defenses.immunities ?? []), ...(a.immunities ?? [])],
    };
    const dealt = a.instances ?? [{ amount: a.amount ?? 0, type: a.damage_type ?? null }];
    const parts = a.instances && all.resistances.length ? overcoming(c, dealt) : dealt;
    return parts.reduce((sum, d) => sum + adjustDamage(d, all).amount, 0);
  };
  /** Wasting (P35): the creature "loses any Resistance to Necrotic damage". */
  const unresisted = (
    c: EncounterCombatant,
    a: Extract<PlayAction, { type: "damage" }>,
  ): Extract<PlayAction, { type: "damage" }> => {
    if (!wasting(c)) return a;
    if (!a.instances)
      return a.damage_type === "necrotic"
        ? {
            type: "damage",
            critical: a.critical,
            instances: [{ amount: a.amount ?? 0, type: "necrotic", ignores_resistance: true }],
          }
        : a;
    const instances = a.instances.map((d) =>
      d.type === "necrotic" ? { ...d, ignores_resistance: true } : d,
    );
    return { ...a, instances };
  };
  const wasting = (c: EncounterCombatant) =>
    e.effects.find((x) => x.target === c.id && lookup(ctx.catalog.conditions, x.condition)?.wastes);
  /** The reaction of a creature that lashes out at whoever damages it (Berserk Lashing; P53). */
  const lashOf = (c: EncounterCombatant): { name: string; uses: string } | null => {
    if (c.monster === null) return null;
    for (const { name, reacts } of monsterDef(ctx, c).reactions)
      if (reacts?.to === "struck" && reacts.lashes) return { name, uses: reacts.uses };
    return null;
  };
  /** Whom something that lashes out has been damaged by in this action. */
  const lashed: { t: EncounterCombatant; by: EncounterCombatant }[] = [];
  const applyTo = (c: EncounterCombatant, actions: readonly PlayAction[]): void => {
    if (actions.length) touches(c);
    for (const original of actions) {
      const source = zoneOwner ?? damager;
      let given = original;
      let consumed: (() => void) | null = null;
      if (given.type === "damage" && e.round > 0 && !outOfFight(ctx, c)) {
        // A witch's charms and curses (P35): Straw Double, Witch's Brand, Corn Dolly.
        if (witch.strawDouble(c, toTake(c, given), source)) continue;
        if (woundTaken(c, given)) continue;
        given = unresisted(c, given);
        if (boiling && boiling === source && encounterCombatant(e, c.id, ctx).soaked) {
          const { amount = 0, damage_type: type } = given;
          const parts = given.instances ?? [{ amount, type: type ?? null }];
          given = {
            type: "damage",
            critical: given.critical,
            ...(given.resistances ? { resistances: given.resistances } : {}),
            ...(given.immunities ? { immunities: given.immunities } : {}),
            instances: parts.map((d) =>
              d.type === "fire" ? { ...d, ignores_resistance: true } : d,
            ),
          };
        }
        const more = toTake(c, given) > 0 ? witch.brand(c) : null;
        if (more) {
          const { amount = 0, damage_type: type } = given;
          const parts = given.instances ?? [{ amount, type: type ?? null }];
          const { amount: _, damage_type: __, ...rest } = given;
          given = unresisted(c, { ...rest, instances: [...parts, more] });
        }
        consumed = witch.cornDolly(c, toTake(c, given), source);
      }
      // Other Temporary Hit Points take the place of a brew's, and don't end with it.
      if (
        given.type === "set_temp_hp" &&
        e.marks.some((m) => m.on === c.id && m.modifier?.lends_temp_hp)
      ) {
        const { temp_hp: had } = encounterCombatant(e, c.id, ctx);
        if (given.replace !== false || given.amount > had)
          e.marks = e.marks.filter((m) => !(m.on === c.id && m.modifier?.lends_temp_hp));
      }
      let a: PlayAction =
        given.type === "damage"
          ? sharedWithGuardian(c, withDefenses(c, softened(c, given)))
          : given;
      // A cloaker or a rug "halves the damage it takes (round down), and the target takes the same
      // amount of damage" (P31).
      const cover =
        a.type === "damage" ? e.effects.find((x) => x.shares_damage && x.source === c.id) : null;
      const shared = cover ? e.combatants.find((x) => x.id === cover.target) : undefined;
      if (a.type === "damage" && shared && !outOfFight(ctx, shared)) {
        const t = encounterCombatant(e, c.id, ctx);
        const whole = a.instances ?? [{ amount: a.amount ?? 0, type: a.damage_type ?? null }];
        const amount = Math.floor(
          whole.reduce((sum, d) => sum + adjustDamage(d, t.defenses).amount, 0) / 2,
        );
        a = { type: "damage", amount, ...(a.critical ? { critical: true } : {}) };
        if (amount) {
          notes.push(message("monster.shares", { name: c.name, target: shared.name }));
          applyTo(shared, [{ type: "damage", amount }]);
        }
      }
      if (a.type === "add_condition" && keptOff(c, a.condition)) continue;
      // Heroism, Aura of Courage: "immune to the Frightened condition".
      if (a.type === "add_condition" && shrugsOff(e, c.id, a.condition)) {
        const condition = lookup(ctx.catalog.conditions, a.condition)?.name ?? a.condition;
        notes.push(message("monster.immune", { name: c.name, condition }));
        continue;
      }
      // Chill Touch: "it can't regain Hit Points" while its mark lasts.
      const noHealing = noHealingOf(c);
      if (a.type === "heal" && noHealing) {
        notes.push(message("mark.no_healing_blocks", { name: c.name, label: noHealing.label }));
        continue;
      }
      let dc: number | null = null;
      let dealt = 0;
      const before = encounterCombatant(e, c.id, ctx);
      let survives = false;
      let warded: ReturnType<typeof wardOf> = null;
      let rescued: number | null = null;
      let shadowy: string[] = [];
      if (a.type === "damage") {
        const t = encounterCombatant(e, c.id, ctx);
        let instances = a.instances ?? [{ amount: a.amount ?? 0, type: a.damage_type ?? null }];
        const vitals = { hp: t.hp, temp: t.temp_hp, max: t.max_hp };
        if (c.character !== null) {
          huntersDefense(c, before, instances);
          if (before.rules.includes("merge_with_shadows"))
            shadowy = shadowyForm(ctx, c, before.rules);
          shadowy = [...shadowy, ...(c.braced ?? []), ...shelteredBy(ctx, e, c)];
        } else if (c.summon?.chain_master) {
          // Investment of the Chain Master (SRD p. 73; P26): Warlock Reaction grants familiar Resistance.
          if (chainResistance(c, before, instances)) shadowy = [...shadowy, "all"];
        }
        // Spell Resistance (Abjurer; P53): "Resistance to the damage of spells".
        if (t.rules.includes("spell_shell") && bySpell(c)) shadowy = [...shadowy, "all"];
        const resistances = [
          ...(t.defenses.resistances ?? []),
          ...(a.resistances ?? []),
          ...shadowy,
        ];
        const immunities = [...(t.defenses.immunities ?? []), ...(a.immunities ?? [])];
        const defenses = { ...t.defenses, resistances, immunities };
        const shielded = drawsIn(c, instances, defenses);
        if (shielded) {
          shadowy = [...shadowy, shielded];
          defenses.resistances.push(shielded);
        }
        // A ward takes some of it (Arcane Ward, Bastion of Law; P53).
        const past = subclasses.absorbs(c, instances, defenses);
        if (past) {
          instances = past;
          a = {
            type: "damage",
            instances,
            ...(a.critical ? { critical: true } : {}),
            ...(a.resistances ? { resistances: a.resistances } : {}),
            ...(a.immunities ? { immunities: a.immunities } : {}),
          };
        }
        const taken = takeDamage(vitals, instances, defenses, { critical: a.critical });
        dc = taken.concentration_dc;
        dealt = taken.dealt;
        hurt(c, before, instances, defenses);
        warded = t.hp > 0 && taken.hp === 0 ? wardOf(c, taken.died) : null;
        // Rekindling (P35): nothing else keeps it up, and it can regain Hit Points.
        if (!warded && !noHealing && e.round > 0 && t.hp > 0 && taken.hp === 0) {
          consumed = witch.lastEmber(c, dealt, source);
          if (consumed) warded = wardOf(c, taken.died);
        }
        if (!warded && t.hp > 0 && taken.hp === 0) rescued = subclasses.rescues(c, taken.died);
        if (warded || rescued) survives = true;
        else if (c.monster !== null && t.hp > 0 && taken.hp === 0) {
          survives =
            fortitude(c, t, instances, dealt, a.critical ?? false) || lastStand(c, taken.died);
        }
        if (dealt > 0) subclasses.taken(c);
        if (dealt > 0 && damager && damager.id !== c.id) {
          acted.add(damager.id);
          subclasses.wounded(c, damager);
          if (c.monster !== null && lashOf(c)) lashed.push({ t: c, by: damager });
          const psychic = instances.filter((d) => d.type === "psychic");
          const felt = psychic.reduce((sum, d) => sum + adjustDamage(d, defenses).amount, 0);
          subclasses.reflects(c, damager, felt);
        }
      }
      if (c.monster !== null) {
        const alive = !c.defeated;
        const applied =
          a.type === "damage" && shadowy.length
            ? { ...a, resistances: [...(a.resistances ?? []), ...shadowy] }
            : a;
        notes.push(...monsterEffect(ctx, c, applied, survives));
        if (rescued) c.hp = Math.min(rescued, maxOf(ctx, c));
        if (alive && c.defeated) deathBurst(c);
      } else {
        const relentless = warded
          ? 1
          : a.type === "damage"
            ? (rescued && Math.min(rescued, before.max_hp)) || relentlessRage(c, a)
            : null;
        if (relentless === null)
          play(
            c,
            a.type === "damage" && shadowy.length
              ? { ...a, resistances: [...(a.resistances ?? []), ...shadowy] }
              : a,
          );
        else {
          // "your Hit Points instead change to a number equal to twice your Barbarian level":
          // the damage takes its Temporary Hit Points, then its Hit Points become that number.
          const view = encounterCombatant(e, c.id, ctx);
          if (view.hp + view.temp_hp > relentless) {
            play(c, { type: "damage", amount: view.hp + view.temp_hp - relentless });
          } else {
            if (view.temp_hp) play(c, { type: "set_temp_hp", amount: 0 });
            if (relentless > view.hp) play(c, { type: "heal", amount: relentless - view.hp });
          }
          if (!warded && !rescued) {
            notes.push(message("relentless_rage.hp", { name: c.name, hp: relentless }));
          }
        }
        if (a.type === "activate") {
          c.toggled_on.push(a.key);
          if (a.key.endsWith(":rage")) {
            delete c.refocused; // "once per active Rage"
            subclasses.rages(c);
          }
          const ref = characterRef(ctx, c);
          const t = computePlaySheet(ref.build, ref.state, ctx.catalog).toggles.find(
            (x) => x.key === a.key,
          );
          if (t?.rounds) c.toggle_rounds[a.key] = t.rounds;
        }
      }
      if (a.type === "damage") {
        noteTaken(c, before, { ...a, resistances: [...(a.resistances ?? []), ...shadowy] });
        hurtBy(c, before, a);
        afterDamage(c, before, a);
        witch.dies(c);
      }
      // Cloak of Displacement: "If you take damage, the property ceases to function until the start
      // of your next turn."
      if (dealt > 0 && before.rules.includes("displaced")) c.seen_through = true;
      // "after a spell restores Hit Points to the target" (an infernal wound; P31).
      if (
        a.type === "heal" &&
        !unspelled &&
        a.amount > 0 &&
        encounterCombatant(e, c.id, ctx).hp > before.hp
      ) {
        for (const x of e.effects.filter((y) => y.target === c.id && y.ends_on.includes("healing")))
          endEffect(x, message("why.healed"));
      }
      if (warded) {
        notes.push(message("death_ward.saves", { name: c.name, label: warded.label }));
        warded.end();
      }
      consumed?.();
      if (a.type === "heal" && encounterCombatant(e, c.id, ctx).hp !== before.hp) {
        const to = encounterCombatant(e, c.id, ctx).hp;
        rng.note?.({ kind: "healed", target: c.id, dice: [], from: before.hp, to });
      }
      if (dealt > 0 && source && source.id !== c.id) feltBy(c, source, dealt);
      if (dealt > 0) {
        shareDamage(c, dealt);
        stirred(c);
        witch.rekindling(c, before.hp, source);
      }
      // "This effect ends early on the creature if it takes any damage" (Turn Undead).
      if (dealt > 0) {
        for (const effect of e.effects.filter(
          (x) => x.target === c.id && x.ends_on.includes("damage"),
        )) {
          endEffect(effect, message("why.took_damage"));
        }
        // Charm Person, Suggestion: "until you or your allies damage it".
        const hurtBy = zoneOwner ?? damager;
        // False Face (P38): "or until the shadow damages it".
        for (const effect of e.effects.filter(
          (x) => x.target === c.id && x.ends_on.includes("source_damage"),
        ))
          if (hurtBy?.id === effect.source) endEffect(effect, message("why.took_damage"));
        if (hurtBy) breaksWord(hurtBy, c);
        for (const m of e.marks.filter((x) => x.on === c.id && x.modifier?.charmed)) {
          if (!hurtBy || !alliesOf(e, m.by, hurtBy)) continue;
          // A vampire's Bite "doesn't end the spell" of its own Charm (P32).
          if (gentle && gentle.by === m.by && gentle.spell === m.label) continue;
          // Animal Friendship: "the spell ends", for every Beast it charmed.
          const all = m.modifier?.charmed === "charmer";
          const same = e.marks.filter(
            (x) => x === m || (all && x.modifier?.charmed && x.by === m.by && x.label === m.label),
          );
          for (const x of same) releaseCharm(find(x.on), x);
        }
        // Hideous Laughter: "each time it takes damage, it makes another Wisdom saving throw … with
        // Advantage".
        if (!outOfFight(ctx, c)) {
          repeatSaves(
            c,
            e.effects.filter(
              (x) =>
                x.target === c.id &&
                x.repeat_on_damage &&
                // "from a source other than the harpy" (Luring Song).
                !(x.repeat_spares && x.source === (zoneOwner ?? damager)?.id),
            ),
            true,
          );
        }
      }
      const spell = concentrationOf(c);
      const hunts = c.character !== null && before.rules.includes("relentless_hunter");
      if (dc !== null && spell && hunts && spell === "Hunter's Mark") {
        // "Taking damage can't break your Concentration on Hunter's Mark" (Ranger, SRD p. 59).
        notes.push(message("concentration.unbroken", { name: c.name, spell }));
      } else if (dc !== null && spell) {
        // Extended Spell (SRD p. 69) and Eldritch Mind (Warlock invocation, SRD p. 72; P26):
        // Advantage on Constitution saving throws to maintain Concentration.
        // And Disadvantage in a Cloud of Insects (P33). With both, it has neither.
        const changes = modifiersOn(e, c.id).map(({ modifier: m }) => m.concentration_saves);
        const helped =
          c.extended_spell === spell ||
          before.rules.includes("eldritch_mind") ||
          !!traitWith(defOf(ctx, c), "focused") ||
          changes.includes("advantage");
        const hindered = changes.includes("disadvantage");
        const mode = helped === hindered ? "normal" : helped ? "advantage" : "disadvantage";
        const save = against(null, () =>
          rollSavingThrow(encounterCombatant(e, c.id, ctx), "con", dc, {
            rng,
            decide,
            mode,
            why: "Concentration",
          }),
        );
        spendLegendaryResistance(c, save);
        const outcome = saveText(save);
        if (save.success) {
          notes.push(message("concentration.kept", { name: c.name, spell, save: outcome }));
        } else {
          notes.push(message("concentration.lost", { name: c.name, spell, save: outcome }));
          if (c.monster !== null) c.concentration = null;
          else play(c, { type: "set_concentration", spell: null });
        }
      }
    }
  };
  /**
   * Damage as what lasts on `c` changes it, before its own defenses: Resistance (the cantrip,
   * p. 158) takes 1d4 off the damage of its type "only once per turn", and the Resistance or
   * Immunity a spell or an aura gives is marked on each part, so that it counts once with its own.
   */
  const softened = (
    c: EncounterCombatant,
    a: Extract<PlayAction, { type: "damage" }>,
  ): Extract<PlayAction, { type: "damage" }> => {
    const on = modifiersOn(e, c.id);
    if (!on.some(({ modifier: m }) => m.resists ?? m.immune ?? m.reduces)) return a;
    let instances = a.instances ?? [{ amount: a.amount ?? 0, type: a.damage_type ?? null }];
    for (const { label, modifier: m, mark } of on) {
      const { reduces } = m;
      if (!reduces || mark.spent) continue;
      if (!instances.some((d) => d.type === reduces.type && d.amount > 0)) continue;
      mark.spent = true;
      const rolled = roll(reduces.dice, rng);
      rng.note?.({
        kind: "bonus_die",
        by: c.id,
        dice: rolled.rolls,
        total: -rolled.total,
        why: label,
      });
      let left = rolled.total;
      instances = instances.map((d) => {
        if (d.type !== reduces.type) return d;
        const off = Math.min(left, d.amount);
        left -= off;
        return { ...d, amount: d.amount - off };
      });
      const amount = rolled.total - left;
      notes.push(message("modifier.reduces", { label, name: c.name, amount }));
    }
    const has = (what: "resists" | "immune", type: string | null | undefined) =>
      on.some(({ modifier: m }) => m[what]?.some((x) => x === "all" || x === type));
    return {
      type: "damage",
      ...(a.critical === undefined ? {} : { critical: a.critical }),
      instances: instances.map((d) =>
        has("immune", d.type)
          ? { ...d, lent: "immunity" as const }
          : has("resists", d.type)
            ? { ...d, lent: "resistance" as const }
            : d,
      ),
    };
  };
  /** Warding Bond (p. 173): "each time it takes damage, you take the same amount of damage." */
  const shareDamage = (c: EncounterCombatant, amount: number): void => {
    for (const m of e.marks.filter((x) => x.on === c.id && x.modifier?.shares_damage)) {
      const by = e.combatants.find((x) => x.id === m.by);
      if (!by || by.id === c.id || sharing.has(by.id) || outOfFight(ctx, by)) continue;
      sharing.add(c.id);
      notes.push(message("modifier.shares", { label: m.label, name: by.name, amount }));
      rng.note?.({ kind: "because", by: by.id, dice: [], why: m.label });
      applyTo(by, [{ type: "damage", instances: [{ amount, type: null }] }]);
      sharing.delete(c.id);
    }
  };
  const sharing = new Set<string>();
  /**
   * Calm Emotions (p. 114): "This indifference ends if the target takes damage or witnesses its
   * allies taking damage."
   */
  const stirred = (c: EncounterCombatant): void => {
    const over = e.marks.filter((m) => {
      if (!m.modifier?.indifferent) return false;
      const x = e.combatants.find((y) => y.id === m.on);
      return !!x && (x === c || (alliesOf(e, x.id, c) && canSee(e, ctx, x, c)));
    });
    if (!over.length) return;
    e.marks = e.marks.filter((m) => !over.includes(m));
    modifiersEnd(over);
  };
  /** Healing dice on `t`: every die at its highest with Beacon of Hope. */
  const healing = (t: EncounterCombatant, parts: readonly DamagePart[]): number =>
    encounterCombatant(e, t.id, ctx).heals_most ? mostOf(parts) : rollDamage(parts, { rng }).total;
  /**
   * Superior Hunter's Defense (SRD p. 61; our addition): "When you take damage, you can take a
   * Reaction to give yourself Resistance to that damage and any other damage of the same type until
   * the end of the current turn." Of several types, it is for the one it takes the most of.
   */
  const huntersDefense = (
    c: EncounterCombatant,
    view: Combatant,
    instances: readonly { amount: number; type?: string | null }[],
  ): void => {
    if (!view.rules.includes("superior_hunters_defense") || !hasReaction(c) || view.hp < 1) return;
    const safe = [...(view.defenses.resistances ?? []), ...(view.defenses.immunities ?? [])];
    const [worst] = instances
      .filter((d) => d.amount > 0 && d.type && !safe.includes(d.type) && !safe.includes("all"))
      .sort((a, b) => b.amount - a.amount);
    if (!worst?.type) return;
    const told = { name: c.name, type: worst.type };
    if (!decide(decision("hunters_defense", view, message("decision.hunters_defense", told), true)))
      return;
    c.used.reaction = true;
    c.braced = [...(c.braced ?? []), worst.type];
    notes.push(message("reaction.hunters_defense", told));
  };
  /**
   * Investment of the Chain Master (SRD p. 73; P26): "When the familiar takes damage, you can take
   * a Reaction to grant it Resistance against that damage."
   */
  const chainResistance = (
    c: EncounterCombatant,
    view: Combatant,
    instances: readonly { amount: number; type?: string | null }[],
  ): boolean => {
    const owner = c.summon ? e.combatants.find((x) => x.id === c.summon?.by) : undefined;
    if (!owner || !hasReaction(owner) || view.hp < 1) return false;
    const safe = [...(view.defenses.resistances ?? []), ...(view.defenses.immunities ?? [])];
    const [worst] = instances
      .filter((d) => d.amount > 1 && (!d.type || (!safe.includes(d.type) && !safe.includes("all"))))
      .sort((a, b) => b.amount - a.amount);
    if (!worst) return false;
    const ownerView = encounterCombatant(e, owner.id, ctx);
    const told = { name: owner.name, target: c.name, type: worst.type ?? "incoming" };
    const about = {
      moment: "damage" as const,
      by: owner.id,
      target: c.id,
      feature: "Investment of the Chain Master",
    };
    if (
      !decide(
        decision("chain_resistance", ownerView, message("decision.chain_resistance", told), true, {
          about,
        }),
      )
    ) {
      return false;
    }
    owner.used.reaction = true;
    notes.push(message("reaction.chain_resistance", told));
    return true;
  };
  /**
   * SRD "Death Ward" (p. 122) and "Gift of the Protectors" (p. 73; P26): "The first time the target
   * would drop to 0 Hit Points ... the target instead drops to 1 Hit Point". Only the second leaves
   * out a creature that is "killed outright" (`outright`).
   */
  const wardOf = (
    c: EncounterCombatant,
    outright = false,
  ): { label: string; end: () => void } | null => {
    if (c.character !== null) {
      const { lasting = [] } = characterRef(ctx, c).state;
      const spell = lasting
        .map((x) => lookup(ctx.catalog.spells, x.spell))
        .find((x) => x?.mechanics?.lasts?.wards);
      if (spell) {
        return {
          label: spell.name,
          end: () => play(c, { type: "remove_lasting", spell: spell.id }),
        };
      }
    }
    const mark = e.marks.find((m) => m.on === c.id && m.modifier?.wards);
    if (mark) {
      return {
        label: mark.label,
        end: () => {
          if (mark.modifier?.keeps_warding) return;
          e.marks = e.marks.filter((m) => m !== mark);
          modifiersEnd([mark]);
        },
      };
    }
    if (outright) return null;
    // Gift of the Protectors (Warlock invocation, SRD p. 73; P26): once per Long Rest across all named
    // creatures. The book is gone once its Warlock is dead (Pact of the Tome, p. 74).
    const prot = e.marks.find((m) => m.on === c.id && m.modifier?.protector);
    if (prot?.modifier?.protector) {
      const warlock = e.combatants.find((x) => x.id === prot.modifier?.protector);
      if (warlock && warlock.character !== null) {
        const ref = characterRef(ctx, warlock);
        const use = ref.state.dead
          ? undefined
          : computePlaySheet(ref.build, ref.state, ctx.catalog).play.uses.find(
              (u) => u.key.endsWith(":gift-of-the-protectors") && u.spent < u.max,
            );
        if (use) {
          return {
            label: "Gift of the Protectors",
            end: () => {
              play(warlock, { type: "use", key: use.key });
              const gone = e.marks.filter((m) => m.modifier?.protector === warlock.id);
              e.marks = e.marks.filter((m) => !gone.includes(m));
              modifiersEnd(gone);
            },
          };
        }
      }
    }
    return null;
  };
  /** What a damage action did to `c`, for `Rng.note`. */
  const noteTaken = (
    c: EncounterCombatant,
    before: Combatant,
    a: Extract<PlayAction, { type: "damage" }>,
  ): void => {
    if (!rng.note) return;
    const after = encounterCombatant(e, c.id, ctx);
    const instances = a.instances ?? [{ amount: a.amount ?? 0, type: a.damage_type ?? null }];
    const absorbs = c.monster !== null && monsterDef(ctx, c).traits.find((t) => t.absorbs)?.absorbs;
    // With what only counted for this damage (Shield of Missile Attraction; our addition).
    const { resistances = [], immunities = [] } = a;
    const defenses = {
      ...before.defenses,
      resistances: [...(before.defenses.resistances ?? []), ...resistances],
      immunities: [...(before.defenses.immunities ?? []), ...immunities],
    };
    const takenOf = ({ amount, applied }: ReturnType<typeof adjustDamage>) => ({
      taken: amount,
      defenses: applied,
    });
    const parts = instances.map((d) => ({
      type: d.type ?? null,
      amount: d.amount,
      ...(absorbs && d.type === absorbs
        ? { taken: 0, defenses: [] }
        : takenOf(adjustDamage(d, defenses))),
    }));
    rng.note({
      kind: "taken",
      target: c.id,
      dice: [],
      critical: a.critical ?? false,
      parts,
      absorbed: Math.max(0, before.temp_hp - after.temp_hp),
      from: before.hp,
      to: after.hp,
    });
  };
  /**
   * Undead Fortitude (SRD Zombie): "If damage reduces the zombie to 0 Hit Points, it makes a
   * Constitution saving throw (DC 5 plus the damage taken) unless the damage is Radiant or from a
   * Critical Hit. On a successful save, the zombie drops to 1 Hit Point instead."
   */
  const fortitude = (
    c: EncounterCombatant,
    view: Combatant,
    instances: readonly DamageInstance[],
    dealt: number,
    critical: boolean,
  ): boolean => {
    const trait = monsterDef(ctx, c).traits.find((t) => t.fortitude);
    const rule = trait?.fortitude;
    if (!trait || !rule || critical) return false;
    const stopped = instances.some(
      (d) => rule.stopped_by.includes(d.type as never) && adjustDamage(d, view.defenses).amount > 0,
    );
    if (stopped) return false;
    const save = against(null, () =>
      rollSavingThrow(view, "con", rule.dc + dealt, { rng, decide, why: trait.name }),
    );
    spendLegendaryResistance(c, save);
    notes.push(
      message("trait.fortitude", {
        name: c.name,
        trait: trait.name,
        success: save.success,
        save: saveText(save),
      }),
    );
    return save.success;
  };
  /** Last Stand (P38): 1 Hit Point instead of 0, and heart for its knights who see it. */
  const lastStand = (c: EncounterCombatant, outright: boolean): boolean => {
    const trait = traitWith(defOf(ctx, c), "last_stand");
    if (!trait?.last_stand || outright || c.daily_used[trait.name]) return false;
    c.daily_used[trait.name] = 1;
    notes.push(message("monster.last_stand", { name: c.name, label: trait.name }));
    const { monsters, temp_hp: amount } = trait.last_stand;
    for (const x of e.combatants) {
      if (x.monster === null || !monsters.includes(x.monster) || !alliesOf(e, x.id, c)) continue;
      if (x.id === c.id || outOfFight(ctx, x) || !canSee(e, ctx, x, c)) continue;
      applyTo(x, [{ type: "set_temp_hp", amount, replace: false }]);
      notes.push(message("feature.temp_hp", { name: x.name, amount }));
    }
    return true;
  };
  /**
   * Relentless Rage (SRD): damage that would drop a raging Barbarian to 0 Hit Points without
   * killing it outright allows a Constitution save, DC 10 + 5 per use since its last rest; on a
   * success its Hit Points become twice its Barbarian level (returned), else `null`.
   */
  const relentlessRage = (
    c: EncounterCombatant,
    a: Extract<PlayAction, { type: "damage" }>,
  ): number | null => {
    const ref = characterRef(ctx, c);
    const sheet = computePlaySheet(ref.build, ref.state, ctx.catalog);
    if (!sheet.rules.includes("relentless_rage")) return null;
    if (!sheet.toggles.some((t) => t.active && t.key.endsWith(":rage"))) return null;
    const view = encounterCombatant(e, c.id, ctx);
    const instances = a.instances ?? [{ amount: a.amount ?? 0, type: a.damage_type ?? null }];
    const taken = takeDamage(
      { hp: view.hp, temp: view.temp_hp, max: view.max_hp },
      instances,
      view.defenses,
      { critical: a.critical },
    );
    if (!taken.dropped_to_zero || taken.died) return null;
    const use = sheet.play.uses.find((u) => u.key.endsWith(":relentless-rage"));
    const dc = 10 + 5 * (use?.spent ?? 0);
    const question = message("decision.relentless_rage", { name: c.name, dc });
    if (!decide(decision("relentless_rage", view, question, true))) return null;
    if (use) play(c, { type: "use", key: use.key });
    const save = against(null, () => rollSavingThrow(view, "con", dc, { rng, decide }));
    notes.push(
      message("relentless_rage.save", {
        name: c.name,
        success: save.success,
        save: saveText(save),
      }),
    );
    if (!save.success) return null;
    return 2 * (sheet.classes.find((x) => x.class_id === "barbarian")?.level ?? 0);
  };
  /** Envenom Weapons (the Assassin; our addition): Poison damage that ignores Resistance. */
  const envenom = (
    t: EncounterCombatant,
    by: EncounterCombatant | undefined,
    { dice, type }: { dice: string; type: string },
  ): void => {
    const rolled = rollDamage([{ dice, bonus: 0, type }], { rng });
    const instances = rolled.parts.map((p) => ({
      amount: p.total,
      type: p.type,
      ignores_resistance: true,
    }));
    notes.push(message("cunning.envenomed", { name: t.name, dealt: dealtMsg(instances) }));
    const before = damager;
    damager = by ?? null;
    applyTo(t, [{ type: "damage", instances }]);
    damager = before;
  };
  /** Its levels in Rogue. */
  const rogueLevel = (c: EncounterCombatant): number => {
    if (c.character === null) return 0;
    const { build } = characterRef(ctx, c);
    return [build, ...build.levels].filter((l) => l.class_id === "rogue").length;
  };
  /**
   * `c` repeats the save against each spell that holds it (one save for all of a spell's
   * conditions): a success ends them, a failure can make them worse (Sleep: Unconscious).
   */
  const repeatSaves = (
    c: EncounterCombatant,
    effects: readonly EncounterEffect[],
    hurt = false,
  ): void => {
    const done = new Set<string>();
    for (const effect of effects) {
      const from = `${effect.source} ${effect.label}`;
      if (!effect.repeat_save || done.has(from) || !e.effects.includes(effect)) continue;
      done.add(from);
      const same = effects.filter(
        (x) => x.source === effect.source && x.label === effect.label && x.repeat_save,
      );
      const by = e.combatants.find((x) => x.id === effect.source);
      // Dominate Person repeats it whenever it is hurt, without that Advantage (P24).
      const eased = hurt && !effect.repeat_plain && !same.some((x) => x.plain_on_damage);
      const modes: ModeReason[] = eased ? [modeReason("advantage", message("reason.hurt"))] : [];
      if (effect.repeat_save.heightened)
        modes.push(modeReason("disadvantage", message("reason.heightened")));
      // Protection from Evil and Good: Advantage on a new save against an effect it now prevents.
      const guard = by && guardsAgainst(c, by).find((g) => g.prevents.includes(effect.condition));
      if (guard) {
        const why = message("reason.protected", { label: guard.label, target: c.name });
        modes.push(modeReason("advantage", why));
      }
      const { ability, dc } = effect.repeat_save;
      const curse = lookup(ctx.catalog.conditions, effect.condition)?.curse;
      const source: SaveSource | null =
        by && curse
          ? { by, what: "curse" }
          : by && !spellNamed(effect.label)
            ? { by, what: "effect" }
            : spellSource(effect.source, effect.label);
      const save = against(source, () =>
        rollSavingThrow(
          basking(effect.label, warded(effect.source, c, encounterCombatant(e, c.id, ctx)), c),
          ability,
          dc,
          {
            rng,
            decide,
            modes,
            why: effect.label,
            against: same.map((x) => x.condition),
            deals: 0,
          },
        ),
      );
      spendLegendaryResistance(c, save);
      const told = { name: c.name, label: effect.label, save: saveText(save) };
      notes.push(message(hurt ? "effect.repeat_save_hurt" : "effect.repeat_save", told));
      if (effect.tally) {
        // Contagion (p. 119): "until it gets three successes or failures".
        const { tally } = effect;
        if (save.success) tally.successes += 1;
        else tally.failures += 1;
        const { needs, successes, failures } = tally;
        notes.push(message("effect.tally", { label: effect.label, successes, failures }));
        if (successes >= needs) for (const x of same) endEffect(x, message("why.saved"));
        else if (failures >= needs)
          for (const x of same) {
            x.repeat_save = null;
            if (x.tally_ends) worsen(c, x, x.tally_ends);
          }
        continue;
      }
      const again = effect.repeat_save?.starts;
      if (!save.success && again) {
        const rolled = rollDamage([{ ...again, bonus: 0 }], { rng });
        const instances = rolled.parts.map((p) => ({ amount: p.total, type: p.type }));
        const hits = { label: effect.label, name: c.name, dealt: dealtMsg(instances) };
        notes.push(message("effect.turn_damage", hits));
        const before = damager;
        damager = by ?? null;
        applyTo(c, [{ type: "damage", instances }]);
        damager = before;
      }
      if (!save.success && effect.repeat_save?.hurts) envenom(c, by, effect.repeat_save.hurts);
      if (!save.success && effect.festers) witch.fester(c, effect);
      // Festering Hex (P36): "A success ends it, but not on its first turn."
      if (save.success && effect.repeat_save?.too_soon)
        notes.push(message("curse.too_soon", { label: effect.label, name: c.name }));
      else if (save.success) for (const x of same) endEffect(x, message("why.saved"));
      else if (!hurt && effect.second) special.failsAgain(c, effect);
      else if (!hurt) for (const x of same) if (x.worsens_to) worsen(c, x, x.worsens_to);
    }
  };
  /** Fear: "a space where it doesn't have line of sight to you", because of what is on the map. */
  const outOfLine = (c: EncounterCombatant, by: string): boolean => {
    const x = e.combatants.find((y) => y.id === by);
    return !!x && !seesSpace(e, ctx, c, x);
  };
  /** The same against what only changes its numbers (Slow): "ending the spell on itself". */
  const repeatMarkSaves = (c: EncounterCombatant): void => {
    if (outOfFight(ctx, c)) return;
    const done = new Set<string>();
    // A fire's save comes at the start of the turn, with its damage (`burning`).
    for (const mark of e.marks.filter(
      (m) => m.on === c.id && m.repeat_save && m.kind !== "burning",
    )) {
      const from = `${mark.by} ${mark.label}`;
      if (!mark.repeat_save || done.has(from)) continue;
      if (mark.modifier?.flees && !outOfLine(c, mark.by)) continue;
      done.add(from);
      const { ability, dc } = mark.repeat_save;
      const { heightened } = mark.repeat_save;
      const save = against(spellSource(mark.by, mark.label), () =>
        rollSavingThrow(
          basking(mark.label, warded(mark.by, c, encounterCombatant(e, c.id, ctx)), c),
          ability,
          dc,
          {
            rng,
            decide,
            why: mark.label,
            modes: heightened ? [modeReason("disadvantage", message("reason.heightened"))] : [],
          },
        ),
      );
      spendLegendaryResistance(c, save);
      const told = { name: c.name, label: mark.label, save: saveText(save) };
      notes.push(message("effect.repeat_save", told));
      if (!save.success) {
        // Phantasmal Killer: "On a failed save, it takes the Psychic damage again."
        if (mark.damage) markDamage(mark);
        continue;
      }
      const over = e.marks.filter(
        (m) => m.on === c.id && m.by === mark.by && m.label === mark.label,
      );
      e.marks = e.marks.filter((m) => !over.includes(m));
      modifiersEnd(over);
      // The condition that came with it is over too (Fear; P24).
      for (const x of e.effects.filter(
        (y) => y.target === c.id && y.source === mark.by && y.label === mark.label,
      ))
        endEffect(x, message("why.saved"));
      const by = e.combatants.find((x) => x.id === mark.by);
      if (by && !holdsSomeone(by.id, mark.label)) stopConcentrating(by, mark.label);
    }
  };
  /** The ability at work whose damage doesn't end its user's charm (a vampire's Bite; P32). */
  const biting =
    "id" in action && action.type === "save_action"
      ? encounter.combatants.find((x) => x.id === action.id && x.monster !== null)
      : undefined;
  const willing =
    biting && action.type === "save_action"
      ? monsterDef(ctx, biting).actions.find((x) => x.name === action.ability)?.save?.targets
          ?.or_charmed
      : undefined;
  const gentle = biting && willing ? { by: biting.id, spell: willing } : null;
  /** Someone on the caster's side has hurt who the caster charmed: the spell ends for it. */
  const releaseCharm = (c: EncounterCombatant, mark: SpellMark): void => {
    const why = message("why.took_damage");
    const mine = e.effects.filter(
      (x) => x.target === c.id && x.source === mark.by && x.label === mark.label,
    );
    for (const x of mine) endEffect(x, why);
    e.marks = e.marks.filter((m) => m !== mark);
    modifiersEnd([mark]);
    const by = e.combatants.find((x) => x.id === mark.by);
    if (by && !holdsSomeone(by.id, mark.label)) stopConcentrating(by, mark.label);
  };
  /** An effect's condition turns into a worse one, which lasts as long and needs no more saves. */
  const worsen = (c: EncounterCombatant, effect: EncounterEffect, condition: string): void => {
    applyTo(c, [{ type: "add_condition", condition }]);
    if (!conditionsOf(ctx, c).has(condition)) return;
    const { worsens_to: _, ...rest } = effect;
    e.effects.push({ ...rest, id: `effect-${e.next_effect++}`, condition, repeat_save: null });
    const name = lookup(ctx.catalog.conditions, condition)?.name ?? condition;
    notes.push(message("effect.worsens", { name: c.name, condition: name, label: effect.label }));
    // The old one goes without a word: the new one is told instead.
    e.effects = e.effects.filter((x) => x.id !== effect.id);
    const still = e.effects.some((x) => x.target === c.id && x.condition === effect.condition);
    if (still) return;
    if (c.monster !== null) c.conditions = c.conditions.filter((x) => x !== effect.condition);
    else if (characterRef(ctx, c).state.conditions.includes(effect.condition)) {
      play(c, { type: "remove_condition", condition: effect.condition });
    }
  };
  /** Hit Points back by something that isn't a spell (a potion, Lay On Hands). */
  const mends = (t: EncounterCombatant, amount: number): void => {
    unspelled = true;
    applyTo(t, [{ type: "heal", amount }]);
    unspelled = false;
  };
  /** The effects on `t` that protect it from `c`'s creature type (Protection from Evil and Good). */
  const guardsAgainst = (
    t: EncounterCombatant,
    c: EncounterCombatant,
  ): { label: string; mode: Modifier["mode"]; prevents: readonly string[] }[] => {
    const type = creatureTypeOf(ctx, c).toLowerCase();
    const guards = modifiersOn(e, t.id).flatMap(({ label, modifier: m }) =>
      m.from_types?.some((x) => x.toLowerCase() === type)
        ? [{ label, mode: m.against ? m.mode : null, prevents: m.prevents ?? [] }]
        : [],
    );
    // Magic Circle (p. 145) does the same for whoever is in it, or with it reversed, out of it.
    for (const z of e.zones) {
      if (!z.keeps_out?.types.some((x) => x.toLowerCase() === type)) continue;
      const squares = zoneSquares(z);
      if (!squares || !t.position || !c.position) continue;
      const { inside } = z.keeps_out;
      if (standsIn(squares, t) === inside) continue;
      if (inside && !standsIn(squares, c)) continue;
      const prevents = ["charmed", "frightened", "possessed"];
      guards.push({ label: z.label, mode: "disadvantage" as const, prevents });
    }
    return guards;
  };
  /** `t`'s view for something `c` does to it: conditions its protection keeps `c` from giving. */
  const guarded = (c: EncounterCombatant, t: EncounterCombatant, view: Combatant): Combatant => {
    const prevented = guardsAgainst(t, c).flatMap((g) => g.prevents);
    // Ring of Free Action (our addition): magic can't "cause you to have the Paralyzed or
    // Restrained condition".
    if (view.rules.includes("free_action")) prevented.push("paralyzed", "restrained");
    const plain = prevented.length
      ? { ...view, condition_immunities: [...view.condition_immunities, ...prevented] }
      : view;
    return subclasses.defied(c, t, preyedOn(t, warded(c.id, t, plain)));
  };
  /** What a monster does now is worse for those of this setting (Hum; P38). */
  let preys: MonsterAction["preys"];
  const preyedOn = (t: EncounterCombatant, view: Combatant): Combatant => {
    if (!preys || !ctx.settings?.[preys]?.includes(t.id)) return view;
    const mode = { label: preys, mode: "disadvantage" as const, rolls: ["save" as const] };
    const modes = [...(view.roll_modes ?? []), { ...mode, abilities: [], against: false }];
    return { ...view, roll_modes: modes };
  };
  const preysWith = (c: EncounterCombatant, name: string | undefined): MonsterAction["preys"] => {
    const def = c.monster === null ? null : monsterDef(ctx, c);
    const all = def ? [...def.actions, ...def.bonus_actions, ...def.legendary_actions] : [];
    return all.find((a) => a.name === name)?.preys;
  };
  /** Holy Ward: "Advantage on any saving throw you are forced to make by a Fiend or an Undead". */
  const warded = (
    by: string | null | undefined,
    t: EncounterCombatant,
    view: Combatant,
  ): Combatant => {
    const c = e.combatants.find((x) => x.id === by);
    if (!c) return view;
    const type = creatureTypeOf(ctx, c).toLowerCase();
    const ward = modifiersOn(e, t.id).find(({ modifier: m }) =>
      m.save_from_types?.some((x) => x.toLowerCase() === type),
    );
    const own = defOf(ctx, t)?.traits.find((x) => x.saves_from?.some((y) => y === type));
    const label = ward?.label ?? own?.name;
    if (!label) return view;
    const mode = { label, mode: "advantage" as const, rolls: ["save" as const], abilities: [] };
    return { ...view, roll_modes: [...(view.roll_modes ?? []), { ...mode, against: false }] };
  };
  /** Corona of Light, on a later save against a spell that burns. */
  const basking = (label: string, view: Combatant, t: EncounterCombatant): Combatant => {
    const spell = spellNamed(label);
    return spell ? subclasses.dazzled(t, burnsOf(spell), view) : view;
  };
  /** Advantage for someone who sees through it (Forget Me against Truth Sense; P38). */
  const eased = (by: string | undefined, t: EncounterCombatant, view: Combatant): Combatant => {
    const rules: readonly string[] = view.rules;
    const trait = (name: string) => name.toLowerCase().replaceAll(" ", "_") === by;
    const has = by && (rules.includes(by) || defOf(ctx, t)?.traits.some((x) => trait(x.name)));
    if (!has) return view;
    const label = by.replaceAll("_", " ").replace(/\b[a-z]/g, (x) => x.toUpperCase());
    const mode = { label, mode: "advantage" as const, rolls: ["save" as const] };
    const modes = [...(view.roll_modes ?? []), { ...mode, abilities: [], against: false }];
    return { ...view, roll_modes: modes };
  };
  /** The creatures that Weird Words reach differently (P38), while such a spell is cast. */
  let wordsCast = false;
  /** Words that are no magic: a Weird Sister's (P38). */
  let spokenOnly = false;
  const wordedBy = (t: EncounterCombatant) =>
    wordsCast ? traitWith(defOf(ctx, t), "worded") : undefined;
  const throughWords = (t: EncounterCombatant, view: Combatant): Combatant => {
    const trait = wordedBy(t);
    if (spokenOnly && view.magic_resistance)
      return throughWords(t, { ...view, magic_resistance: false });
    if (!trait) return view;
    const mode = { label: trait.name, mode: "disadvantage" as const, rolls: ["save" as const] };
    const modes = [...(view.roll_modes ?? []), { ...mode, abilities: [], against: false }];
    return { ...view, roll_modes: modes };
  };
  /** Not Twice (P38): Advantage against a spell that it has been a target of already. */
  const notTwice = (t: EncounterCombatant, spell: SpellDef, view: Combatant): Combatant => {
    const trait = traitWith(defOf(ctx, t), "wary");
    if (!trait) return view;
    const met = t.met_spells ?? [];
    if (!met.includes(spell.id)) {
      t.met_spells = [...met, spell.id];
      return view;
    }
    const mode = { label: trait.name, mode: "advantage" as const, rolls: ["save" as const] };
    const modes = [...(view.roll_modes ?? []), { ...mode, abilities: [], against: false }];
    return { ...view, roll_modes: modes };
  };
  /** The same for a spell: Freedom of Movement keeps magic from holding `t` (p. 134). */
  const guardedFromSpell = (
    c: EncounterCombatant | undefined,
    t: EncounterCombatant,
    view: Combatant,
  ): Combatant => {
    const proof = modifiersOn(e, t.id).flatMap(({ modifier: m }) => m.magic_proof ?? []);
    const plain = proof.length
      ? { ...view, condition_immunities: [...view.condition_immunities, ...proof] }
      : view;
    return c ? guarded(c, t, plain) : plain;
  };
  /** Advantage or Disadvantage on `c`'s attack rolls against `t` because of what `c` is. */
  const guardModes = (
    c: EncounterCombatant,
    t: EncounterCombatant,
    melee = false,
  ): ModeReason[] => [
    ...subclasses.modes(c, t, melee),
    ...guardsAgainst(t, c).flatMap((g) =>
      g.mode
        ? [modeReason(g.mode, message("reason.protected", { label: g.label, target: t.name }))]
        : [],
    ),
    // At Their Word (P38).
    ...(t.forsworn && traitWith(defOf(ctx, c), "honors")
      ? [modeReason("advantage", message("reason.forsworn", { name: t.name }))]
      : []),
    // Bloodied Hand (P38).
    ...(traitWith(defOf(ctx, t), "bloodied_open") && encounterCombatant(e, t.id, ctx).bloodied
      ? [modeReason("advantage", message("reason.bloodied_open", { name: t.name }))]
      : []),
    // Holy Aura (p. 141): "other creatures have Disadvantage on attack rolls against them".
    ...modifiersOn(e, t.id).flatMap(({ label, modifier: m }) =>
      typeof m.radiates === "number"
        ? [modeReason("disadvantage", message("reason.lasting", { name: t.name, label }))]
        : [],
    ),
    // Cloak of Displacement (our addition): "suppressed while your Speed is 0".
    ...(!t.seen_through &&
    encounterCombatant(e, t.id, ctx).rules.includes("displaced") &&
    speedOf(ctx, t, e) > 0
      ? [modeReason("disadvantage", message("reason.displaced", { name: t.name }))]
      : []),
    // Blur: "An attacker is immune to this effect if it perceives you with Blindsight or Truesight."
    ...modifiersOn(e, t.id).flatMap(({ label, modifier: m }) =>
      m.mode && m.against && m.unless_senses && !perceives(c, t, m.unless_senses)
        ? [modeReason(m.mode, message("reason.lasting", { name: t.name, label }))]
        : [],
    ),
  ];
  /** Toggles of a stat block's items that end, or count down, as its turn starts (our addition). */
  const itemToggles = (c: EncounterCombatant): void => {
    if (!c.items || !c.active?.length) return;
    for (const { item, power, toggle } of powersOf(c)) {
      if (!toggle || !c.active.includes(toggle)) continue;
      const def = item.magic?.grants.toggles.find((x) => x.id === power.toggles);
      const left = c.toggle_rounds[toggle];
      if (!def?.ends_at_turn_start && left === undefined) continue;
      if (left !== undefined && left > 1) c.toggle_rounds[toggle] = left - 1;
      else switchToggle(c, toggle, false);
    }
  };
  /** The powers of everything it carries (our addition). */
  const powersOf = (c: EncounterCombatant): CarriedPower[] =>
    carriedPowers(carrierOf(ctx, c), ctx.catalog);
  /** Switches an item's toggle: a character's in its state, a stat block's in the encounter. */
  const switchToggle = (c: EncounterCombatant, key: string, on: boolean): void => {
    if (c.character !== null) {
      applyTo(c, [{ type: on ? "activate" : "deactivate", key }]);
      return;
    }
    c.active = (c.active ?? []).filter((x) => x !== key);
    if (!on) {
      delete c.toggle_rounds[key];
      return;
    }
    c.active.push(key);
    const [, id, toggle] = key.split(":");
    const item = c.items?.find((x) => x.id === id)?.item;
    const def = lookup(ctx.catalog.magic_items, item)?.grants.toggles.find((x) => x.id === toggle);
    if (def?.rounds) c.toggle_rounds[key] = def.rounds;
  };
  /**
   * Fast Hands (Thief, SRD p. 64): "As a Bonus Action, you can … Take the Utilize action, or take the
   * Magic action to use a magic item that requires that action" (our addition).
   */
  const needsFastHands = (c: EncounterCombatant, bonus: boolean | undefined): void => {
    if (bonus && !encounterCombatant(e, c.id, ctx).rules.includes("fast_hands"))
      fail(message("refusal.no_fast_hands", { name: c.name }));
  };
  /** What using a power takes on its turn (our addition). */
  const payEconomy = (
    c: EncounterCombatant,
    power: ItemPower,
    name: string,
    bonus?: boolean,
  ): void => {
    if (highest.deadened(c)) fail(message("refusal.antimagic", { name: c.name }));
    const slow = power.economy === "action" || power.economy === "utilize";
    if (bonus && !slow) fail(message("refusal.not_an_action", { power: name }));
    needsFastHands(c, bonus);
    if (power.economy === "free") {
      onTurn(c, "act");
      canAct(c);
    } else if (power.economy === "bonus_action") takeAction(c, name, true);
    else {
      // SRD p. 205: activating a magic item takes the Magic action, unless it says Utilize.
      const magic = power.economy === "action";
      if (magic && !bonus && c.surged) fail(message("refusal.action_surge_additional_action"));
      takeAction(c, magic ? "Magic" : "Utilize", bonus);
      if (magic) magicBy = c.id;
    }
  };
  /** Tells the log what an item does by itself (P46). */
  const tellItem = (c: EncounterCombatant, item: string, does: string): void =>
    rng.note?.({ kind: "item_does", by: c.id, dice: [], item, does });
  /**
   * Rod of Absorption (p. 241) and Staff of the Magi (p. 246; P46): "you can take a Reaction to absorb a
   * spell that is targeting only you and doesn't create an area of effect". Says whether it did.
   */
  const absorbed = (
    c: EncounterCombatant,
    spell: SpellDef,
    aimed: readonly string[],
    level: number,
  ): boolean => {
    const [id] = new Set(aimed);
    const x = id === undefined ? undefined : e.combatants.find((y) => y.id === id);
    const m = spell.mechanics;
    if (!x || x.id === c.id || new Set(aimed).size > 1 || alliesOf(e, x.id, c)) return false;
    if (ctx.trial || e.round === 0 || m?.area || m?.around_target || !hasReaction(x)) return false;
    const carried = carriedItems(carrierOf(ctx, x), ctx.catalog).find(
      (y) => y.active && y.magic?.absorbs,
    );
    const magic = carried?.magic;
    if (!carried || !magic?.absorbs) return false;
    const room = (magic.charges ?? 0) - (carried.charges_left ?? 0);
    const explodes = magic.absorbs.explodes;
    // "If you are targeted by a spell that the rod can't store, the rod has no effect on that spell."
    if (level > room && !explodes) return false;
    const names = { name: x.name, caster: c.name, spell: spell.name, item: carried.name };
    const about = {
      moment: level > room ? "absorb_too_much" : "absorb",
      by: c.id,
      target: x.id,
      feature: carried.name,
      spell: spell.id,
      level,
    } as const;
    const view = encounterCombatant(e, x.id, ctx);
    const question = message("decision.absorb_spell", names);
    if (!answer(decision("absorb_spell", view, question, level <= room, { about }))) return false;
    x.used.reaction = true;
    acted.add(x.id);
    notes.push(message("item.absorbs", { ...names, count: level }));
    tellItem(x, carried.name, `absorbs ${spell.name}${level ? ` (level ${level})` : ""}`);
    fillItem(x, carried.id, Math.min(level, room));
    if (level > room) {
      const way = powersOf(x).find((y) => y.instance.id === carried.id && y.power.id === explodes);
      const strike = way?.spell;
      if (way && strike) {
        const hit = spellArea(x, strike, {});
        const dc = itemNumbers(x, way.power, false);
        breakStaff(x, way, castBy(x, strike, hit, { no_slot: true, area: true, brew: dc }));
      }
    }
    return true;
  };
  /** An item leaves its holder's hands (planted, or turned into a snake), or is back in them (P46). */
  const setAway = (c: EncounterCombatant, id: string, away: boolean): void => {
    const item = carrierOf(ctx, c).inventory.find((x) => x.id === id);
    if (!item || !!item.away === away) return;
    if (c.character !== null) play(c, { type: "set_away", id, away });
    else
      c.items = c.items?.map((x) => {
        const { away: _, ...rest } = x;
        return x.id !== id ? x : away ? { ...rest, away } : rest;
      });
  };
  /** The magic items that someone carries and that work, by their ids. */
  const magicOn = (t: EncounterCombatant) =>
    carriedItems(carrierOf(ctx, t), ctx.catalog).filter((x) => x.magic && x.active);
  /** Gnaw (P38): what has been gnawed stops working, and works again once that is over. */
  const settleGnawed = (): void => {
    for (const c of e.combatants) {
      const all = c.character === null ? c.items : characterRef(ctx, c).state.inventory;
      if (!all?.length) continue;
      const gnawed = new Set(modifiersOn(e, c.id).map(({ modifier: m }) => m.gnaws));
      for (const { id, gnawed: was = false } of [...all]) {
        const now = gnawed.has(id);
        if (now === was) continue;
        if (c.character !== null) play(c, { type: "set_gnawed", id, gnawed: now });
        else
          c.items = c.items?.map((x) => {
            const { gnawed: _, ...rest } = x;
            return x.id !== id ? x : now ? { ...rest, gnawed: true } : rest;
          });
      }
    }
  };
  /** Gives an item charges back. */
  const fillItem = (c: EncounterCombatant, id: string, charges: number): void => {
    const item = carrierOf(ctx, c).inventory.find((x) => x.id === id);
    if (!item || !charges) return;
    const spent = Math.max(0, item.charges_spent - charges);
    if (c.character !== null) play(c, { type: "set_charges", id, spent });
    else for (const x of c.items ?? []) if (x.id === id) x.charges_spent = spent;
  };
  /**
   * Retributive Strike (Staffs of Power and of the Magi, p. 245 and 246; P46): Force damage for each
   * charge in the staff on whoever saved, then its user, who may be on another plane by then.
   */
  const breakStaff = (c: EncounterCombatant, way: CarriedPower, hits: SpellCastResult): void => {
    const { instance, item, power } = way;
    const charges = powerCharges(c, instance.id);
    tellItem(c, item.name, `breaks, with ${charges} charges in it`);
    notes.push(message("item.breaks", { item: item.name, count: charges }));
    useUp(c, instance.id);
    const whole = charges * (power.breaks ?? 0);
    const force = (t: EncounterCombatant, amount: number) => {
      rng.note?.({ kind: "because", by: t.id, dice: [], why: power.name });
      if (amount) applyTo(t, [{ type: "damage", instances: [{ amount, type: "force" }] }]);
    };
    const ids = hits.targets.flatMap(({ id, save }) => (id && save ? [{ id, save }] : []));
    for (const { id, save } of ids) {
      const t = find(id);
      if (outOfFight(ctx, t)) continue;
      const evades =
        encounterCombatant(e, t.id, ctx).rules.includes("evasion") &&
        !conditionsOf(ctx, t).has("incapacitated");
      const half = Math.floor(whole / 2);
      force(t, save.success ? (evades ? 0 : half) : evades ? half : whole);
    }
    const d100 = ctx.trial ? 100 : rng.int(1, 100);
    if (!ctx.trial)
      rng.note?.({
        kind: "chance",
        by: c.id,
        dice: [d100],
        total: d100,
        why: `${power.name} (50 or lower: gone to another plane)`,
      });
    if (d100 <= 50) goneForGood(c, power.name);
    else force(c, 16 * charges);
  };
  /**
   * Reflect Enchantment (Staff of Charming, p. 245; P46): "you can take a Reaction to expend 1 charge
   * from the staff and turn the spell back on its caster as if you had cast the spell".
   */
  const turnedBack = (
    c: EncounterCombatant,
    spell: SpellDef,
    done: SpellCastResult,
    aimed: readonly string[],
    level: number,
  ): void => {
    const [id] = new Set(aimed);
    if (ctx.trial || new Set(aimed).size !== 1 || id === c.id || e.round === 0) return;
    if (spell.item_power || spell.school.toLowerCase() !== "enchantment") return;
    const x = e.combatants.find((y) => y.id === id);
    if (!x || outOfFight(ctx, x) || !done.targets.some((hit) => hit.save?.success)) return;
    const staff = hasReaction(x) ? reactPower(x, "reflect_enchantment") : undefined;
    if (!staff || outOfFight(ctx, c)) return;
    const names = { name: x.name, spell: spell.name, caster: c.name };
    const question = message("decision.reflect_enchantment", names);
    const feature = staff.item.name;
    const about = {
      moment: "save_made",
      by: c.id,
      target: x.id,
      feature,
      spell: spell.id,
      level,
    } as const;
    const view = encounterCombatant(e, x.id, ctx);
    if (!answer(decision("reflect_enchantment", view, question, true, { about }))) return;
    x.used.reaction = true;
    payPower(x, staff.instance.id, staff.power.id, 1);
    tellItem(x, feature, `turns ${spell.name} back on ${c.name}`);
    castBy(x, spell, [c.id], {
      no_slot: true,
      no_materials: true,
      ...(level > spell.level ? { slot_level: level } : {}),
      ...(action.type === "cast" && action.word ? { word: action.word } : {}),
      // "as if you had cast the spell": a cantrip goes by its holder's level.
      brew: { ...itemNumbers(x, staff.power, true), own_level: true },
      item: staff.instance.id,
    });
  };
  /**
   * Spell Scroll (p. 245; P46): a spell of a higher level than its reader can normally cast takes "an
   * ability check using your spellcasting ability … The DC equals 10 plus the spell's level. On a
   * failed check, the spell disappears from the scroll". Use Magic Device asks for Intelligence
   * (Arcana) from level 2 up (p. 64). Says whether it can be read.
   */
  const readsScroll = (c: EncounterCombatant, spell: SpellDef): boolean => {
    const view = encounterCombatant(e, c.id, ctx);
    const own = [...view.spellcasting].sort((a, b) => b.save_dc - a.save_dc)[0];
    const { classes } = carrierOf(ctx, c);
    const listed = spell.lists.some((x) => classes.includes(x));
    const thief = view.rules.includes("use_magic_device") && !(listed && own);
    let most = 1;
    if (!thief && c.character !== null) {
      const ref = characterRef(ctx, c);
      const { play: p } = computePlaySheet(ref.build, ref.state, ctx.catalog);
      most = Math.max(0, ...p.spell_slots.map((x) => x.level), p.pact_magic?.slot_level ?? 0);
    } else if (!thief) {
      const lines = monsterSpells(monsterDef(ctx, c));
      const levels = lines.map((x) => lookup(ctx.catalog.spells, x.spell)?.level ?? 0);
      most = Math.max(0, ...levels);
    }
    if (spell.level <= most || ctx.trial) return true;
    const what = thief ? { skill: "arcana" as const } : { ability: own?.ability ?? "int" };
    const check = rollAbilityCheck(view, what, 10 + spell.level, { rng, decide });
    useInspiration(c, check.inspiration);
    tacticalMind(c, check);
    if (check.success) return true;
    const item = `Spell Scroll (${spell.name})`;
    notes.push(message("item.scroll_fails", { name: c.name, item }));
    tellItem(c, item, "goes blank, and nothing happens");
    return false;
  };
  /**
   * The Wand of Wonder's table (p. 251 and 252; P46), at `point`. What does nothing in a fight is
   * only told. `way`'s item has the effects that aren't spells as powers of their own.
   */
  const wonder = (
    c: EncounterCombatant,
    way: CarriedPower,
    own: SpellDef,
    point: GridPoint,
  ): SpellCastResult => {
    const { name } = way.item;
    const brew = itemNumbers(c, way.power, true);
    const nothing = () => castBy(c, { ...own, mechanics: null }, [], { no_slot: true, brew });
    if (ctx.trial) return nothing();
    const die = (sides: number, why: string): number => {
      const rolled = rng.int(1, sides);
      rng.note?.({ kind: "chance", by: c.id, dice: [rolled], total: rolled, why });
      return rolled;
    };
    const effect = wonderOf(die(100, name), (sides) => die(sides, `${name}, which one`));
    tellItem(c, name, effect.tells);
    notes.push(message("item.wonder", { name: c.name, effect: effect.tells }));
    const far = (t: EncounterCombatant) => {
      const at = middleOf(t);
      return Math.hypot(at.x - point.x, at.y - point.y);
    };
    const nearest = () =>
      e.combatants
        .filter((t) => t.position && !outOfFight(ctx, t))
        .sort((a, b) => far(a) - far(b))[0] as EncounterCombatant;
    const id = effect.spell ?? (effect.power ? `${way.instance.item}--${effect.power}` : null);
    const found = id ? lookup(ctx.catalog.spells, id) : undefined;
    if (effect.stuns) {
      const ends = { at: "start" as const, of: c.id, count: 1, skip_current: false };
      applyTo(c, [{ type: "add_condition", condition: "stunned" }]);
      addEffects(c, ["stunned"], { source: c.id, label: name, concentration: false, ends });
    }
    if (effect.hurts) {
      const [dice, type] = effect.hurts;
      const amount = rollDamage([{ dice, bonus: 0, type }], { rng }).total;
      applyTo(c, [{ type: "damage", instances: [{ amount, type }] }]);
    }
    if (!found) return nothing();
    // "If a spell's maximum range is normally less than 120 feet, it becomes 120 feet".
    const feet = spellRangeFeet(found);
    let spell = feet !== null && feet > 0 && feet < 120 ? { ...found, range: "120 feet" } : found;
    const cast = { no_slot: true, no_materials: true, area: true, item: way.instance.id };
    const itself = { ...brew, spell: !!effect.spell };
    const shape = spell.mechanics?.area?.shape;
    const lines = shape === "line" || shape === "cone";
    // A Line starts from its holder and goes toward the point.
    const toward = { x: Math.floor(point.x), y: Math.floor(point.y) };
    if (effect.spell && shape === "line" && c.position) {
      // "The Line created by the spell extends from you to the chosen point of origin."
      const from = middleOf(c);
      const squares = Math.hypot(toward.x + 0.5 - from.x, toward.y + 0.5 - from.y);
      const size = Math.max(5, Math.ceil(5 * (squares - spaceOf(ctx, c) / 2)));
      const mechanics = spell.mechanics as NonNullable<SpellDef["mechanics"]>;
      const area = { ...(mechanics.area as SpellArea), size };
      spell = { ...spell, mechanics: { ...mechanics, area } };
    }
    const aim = lines ? { toward } : shape === "emanation" ? {} : { point };
    if (effect.on) {
      let t = effect.on === "self" ? c : nearest();
      if (spell.mechanics?.form_rules || effect.form) {
        const mechanics = spell.mechanics as NonNullable<SpellDef["mechanics"]>;
        // The table says which form it is, whatever the target's Challenge Rating.
        spell = { ...spell, mechanics: { ...mechanics, form_rules: { most_cr: 30 } } };
        // Polymorph does nothing to a creature that can't change its shape.
        if (keepsShape(ctx, t)) {
          tellItem(c, name, `does nothing to ${t.name}`);
          return nothing();
        }
      } else if (effect.spell && t !== c && !canSee(e, ctx, c, t)) {
        // "If the target isn't you and can't be affected by that spell, you become the target
        // instead" (Enlarge/Reduce takes "a creature … you can see").
        t = c;
      }
      return castBy(c, spell, [t.id], {
        ...cast,
        brew: itself,
        ...(effect.word ? { word: effect.word } : {}),
        ...(effect.form ? { form: effect.form } : {}),
      });
    }
    const placed = spell.mechanics?.zone && !spell.mechanics.zone.on_cast;
    let hit = placed ? [] : spellArea(c, spell, aim, [], null);
    // "If an effect has multiple possible subjects, the GM determines randomly which".
    const most = spell.mechanics?.targets;
    while (most && hit.length > most) {
      const out = die(hit.length, `${name}, which one isn't affected`);
      hit = hit.filter((_, i) => i !== out - 1);
    }
    if (effect.gems) {
      const each = hit.length ? Math.floor((die(4, `${name}, tens of gems`) * 10) / hit.length) : 0;
      const done = nothing();
      for (const x of hit)
        applyTo(find(x), [{ type: "damage", instances: [{ amount: each, type: "bludgeoning" }] }]);
      return done;
    }
    return castBy(c, spell, hit, { ...cast, ...aim, brew: itself });
  };
  /** The power of something it holds for such a moment, if it can be used now (P46). */
  const reactPower = (c: EncounterCombatant, to: ItemPower["reacts"]): CarriedPower | undefined =>
    powersOf(c).find((x) => x.power.reacts === to && !x.blocked);
  /** The power that is filed among the spells under this id (`feather-token--whip`). */
  const powerOfSpell = (id: string): ItemPower => {
    const [item, power] = id.split("--");
    return lookup(ctx.catalog.magic_items, item)?.powers?.find((x) => x.id === power) as ItemPower;
  };
  /**
   * The save DC and attack bonus of an item's power: its own, or else its holder's. SRD p. 205: "If
   * you don't have a spellcasting ability, your spellcasting ability modifier is +0 for the item,
   * and your Proficiency Bonus applies" (our addition).
   */
  const itemNumbers = (c: EncounterCombatant, power: ItemPower, spell: boolean, scroll = false) => {
    const view = encounterCombatant(e, c.id, ctx);
    const own = [...view.spellcasting].sort((a, b) => b.save_dc - a.save_dc)[0];
    return {
      dc: power.dc ?? own?.save_dc ?? 8 + view.proficiency_bonus,
      attack_bonus:
        power.attack_bonus ??
        (power.attack_ability
          ? view.modifiers[power.attack_ability] + view.proficiency_bonus
          : (own?.attack_bonus ?? view.proficiency_bonus)),
      // Use Magic Device (p. 64): "using Intelligence as your spellcasting ability for the spell".
      modifier:
        scroll && view.rules.includes("use_magic_device")
          ? view.modifiers.int
          : (own?.modifier ?? 0),
      spell,
    };
  };
  /** Pays for a power of an item it carries. */
  const payPower = (
    c: EncounterCombatant,
    item: string,
    power: string | undefined,
    cost: number,
  ) => {
    let charges = cost;
    // Use Magic Device (Thief, SRD p. 64; P46): "Whenever you use a magic item property that expends
    // charges, roll 1d6. On a roll of 6, you use the property without expending the charges."
    if (charges > 0 && encounterCombatant(e, c.id, ctx).rules.includes("use_magic_device")) {
      const d6 = rng.int(1, 6);
      if (!ctx.trial)
        rng.note?.({ kind: "chance", by: c.id, dice: [d6], total: d6, why: "Use Magic Device" });
      if (d6 === 6) charges = 0;
    }
    if (c.character !== null) {
      play(c, { type: "spend_power", id: item, ...(power ? { power } : {}), charges });
      return;
    }
    const carried = c.items?.find((x) => x.id === item);
    const magic = lookup(ctx.catalog.magic_items, carried?.item);
    if (!c.items || !carried || !magic) return;
    const bag = { inventory: c.items };
    spendPower(bag, carried, magic, power, charges, { fail, rng, by: c.id });
    c.items = bag.inventory;
  };
  /** One less of something it carries: magic ammunition, a weapon that was thrown. */
  const useUp = (c: EncounterCombatant, id: string): void => {
    if (c.character !== null) {
      play(c, { type: "remove_item", id, qty: 1 });
      return;
    }
    const item = c.items?.find((x) => x.id === id);
    if (item && item.qty > 1) item.qty -= 1;
    else c.items = c.items?.filter((x) => x.id !== id);
  };
  /** The power an action names, or why it can't be used (our addition). */
  const powerFor = (
    c: EncounterCombatant,
    item: string,
    power: string | undefined,
  ): CarriedPower => {
    const all = powersOf(c).filter((x) => x.instance.id === item || x.instance.item === item);
    const found =
      all.find((x) => x.power.id === power && !x.power.reacts && !x.power.hidden) ??
      fail(message("refusal.no_power", { item, power: power ?? "" }));
    if (found.blocked === "charges") {
      fail(message("refusal.no_charges_left", { item: found.item.name }));
    }
    if (found.blocked === "uses") {
      fail(message("refusal.no_uses_left", { toggle: found.power.name }));
    }
    if (found.blocked) {
      fail(message("refusal.power_blocked", { name: c.name, power: found.power.name }));
    }
    return found;
  };
  /**
   * What a hit with a magic weapon does besides its damage (our addition): saves, and what comes
   * with a 20 on the d20.
   */
  const itemHits = (
    c: EncounterCombatant,
    t: EncounterCombatant,
    line: AttackLine,
    hit: AttackResult,
    hpBefore: number,
    thrown: boolean,
  ): void => {
    // "When you hit a creature with a melee attack using the rod": each of its properties can be used.
    const asked = new Set<string>();
    while (!thrown) {
      const chosen = hitPower(c, t, line, asked);
      if (!chosen) break;
      asked.add(chosen.power);
      for (const h of line.on_hit ?? [])
        if (h.power === chosen.power) moreFor(c, t, h, chosen.charges, hit.critical_hit, line.name);
    }
    for (const h of line.on_hit ?? []) {
      if (h.power) continue;
      const type = creatureTypeOf(ctx, t).toLowerCase();
      const counts =
        (!h.versus.length || h.versus.includes(type)) &&
        !h.not_versus.includes(type) &&
        (!h.thrown || thrown) &&
        (!h.on_20 || hit.roll.d20 === 20) &&
        (h.hp_before === undefined || hpBefore <= h.hp_before);
      const [owner] = [line.ammunition, line.item].filter((x) => x !== undefined);
      const left = powerCharges(c, line.item);
      if (!counts || (h.charge && !left)) continue;
      if (h.ends_toggle && h.while_active && owner) {
        switchToggle(c, `item:${owner}:${h.while_active}`, false);
      }
      if (h.drains && !outOfFight(ctx, c)) {
        const rolled = hit.damage?.parts.find((p) => p.extra && p.type === h.type)?.total ?? 0;
        const { defenses } = encounterCombatant(e, t.id, ctx);
        const amount = Math.min(
          hpBefore,
          adjustDamage({ amount: rolled, type: h.type }, defenses).amount,
        );
        applyTo(c, [{ type: "set_temp_hp", amount, replace: false }]);
        notes.push(message("item.drains", { name: c.name, item: h.name, amount }));
      }
      const save = h.save;
      if (save) {
        const near = save.radius
          ? e.combatants.filter(
              (x) =>
                x !== t &&
                x !== c &&
                !outOfFight(ctx, x) &&
                (feetApart(ctx, x, t) ?? 999) <= (save.radius ?? 0),
            )
          : [];
        for (const x of [t, ...near]) itemSave(c, x, h);
        continue;
      }
      if (outOfFight(ctx, t)) continue;
      const view = encounterCombatant(e, t.id, ctx);
      if (h.hp_at_most !== undefined && view.hp > h.hp_at_most) continue;
      if (h.exhaustion) tire(t, h.exhaustion);
      if (h.kills) slay(t, h.name);
      if (h.beheads) behead(t, h.name, h.beheads, line);
    }
  };
  /**
   * "When you hit with a melee attack using it, you can expend up to 3 charges" (Staff of Striking,
   * SRD p. 246; P46): the attacker is asked which of the weapon's powers to use for this hit.
   */
  const hitPower = (
    c: EncounterCombatant,
    t: EncounterCombatant,
    line: AttackLine,
    asked: ReadonlySet<string>,
  ): { power: string; charges: number } | null => {
    const ids = new Set((line.on_hit ?? []).flatMap((h) => (h.power ? [h.power] : [])));
    if (!ids.size || line.kind !== "melee" || outOfFight(ctx, t)) return null;
    const ways = powersOf(c).filter(
      (x) =>
        x.instance.id === line.item && ids.has(x.power.id) && !asked.has(x.power.id) && !x.blocked,
    );
    const options = ways.flatMap(({ power, charges }) => {
      // "Immediately after you hit … you can take a Bonus Action" (Thunder and Lightning).
      const late = power.economy === "bonus_action";
      if (late && (current()?.id !== c.id || c.used.bonus_action)) return [];
      return charges.map((n) => ({
        id: power.cost ? `${power.id}:${n}` : power.id,
        label: message("decision.item_hit_option", { power: power.name, count: n }),
        power,
        charges: n,
      }));
    });
    if (!options.length) return null;
    const item = ways[0]?.item.name ?? line.name;
    const question = message("decision.item_hit", { name: c.name, target: t.name, item });
    const about = { moment: "item_hits", by: c.id, target: t.id, feature: item } as const;
    const said = pick(
      decision("item_hit", encounterCombatant(e, c.id, ctx), question, true, {
        about,
        options: options.map(({ id, label }) => ({ id, label: label.text })),
      }),
    );
    const way = options.find(({ id }) => id === said);
    if (!way) return null;
    if (way.power.economy === "bonus_action") c.used.bonus_action = true;
    payPower(c, line.item as string, way.power.id, way.charges);
    notes.push(message("item.power", { name: c.name, power: way.power.name }));
    return { power: way.power.id, charges: way.charges };
  };
  /** The extra damage and the save of a power used for a hit. A Critical Hit doubles its dice. */
  const moreFor = (
    c: EncounterCombatant,
    t: EncounterCombatant,
    h: ItemHit,
    charges: number,
    critical: boolean,
    weapon: string,
  ): void => {
    if (h.dice && !outOfFight(ctx, t)) {
      const [count, sides] = h.dice.split("d").map(Number) as [number, number];
      const type = h.type === "weapon" ? "force" : h.type;
      const dice = `${count * Math.max(1, charges)}d${sides}`;
      rng.note?.({ kind: "because", by: t.id, dice: [], why: h.name });
      const amount = rollDamage([{ dice, bonus: h.bonus, type }], { rng, critical }).total;
      applyTo(t, [{ type: "damage", instances: [{ amount, type }], critical }]);
    }
    itemSave(c, t, h);
    // Whatever the hit does next, such as Topple, is the weapon's doing again.
    rng.note?.({ kind: "because", by: t.id, dice: [], why: weapon });
  };
  /** Charges left in something it carries. */
  const powerCharges = (c: EncounterCombatant, id: string | undefined): number => {
    const item = carrierOf(ctx, c).inventory.find((x) => x.id === id);
    const magic = lookup(ctx.catalog.magic_items, item?.item);
    return item && magic?.charges != null ? magic.charges - item.charges_spent : 0;
  };
  const tire = (t: EncounterCombatant, levels: number): void => {
    if (t.character === null) {
      // "the roll is reduced by 2 times your Exhaustion level", and its Speed by 5 feet for each.
      const had = e.marks.find((m) => m.on === t.id && m.label === "Exhaustion")?.modifier;
      const level = (had?.bonus ?? 0) / 2 + levels;
      const rolls = ["attack", "save", "check"];
      const change = { rolls, bonus: 2 * level, sign: "subtract", speed: -5 * level };
      const modifier = ModifierSchema.parse(change);
      notes.push(message("item.tires", { name: t.name, count: levels }));
      if (level >= 6) slay(t, "Exhaustion");
      else addModifiers(t, t.id, "Exhaustion", [{ modifier, ends: null }], false);
      return;
    }
    const level = Math.min(6, characterRef(ctx, t).state.exhaustion + levels);
    applyTo(t, [{ type: "set_exhaustion", level }]);
    notes.push(message("item.tires", { name: t.name, count: levels }));
  };
  /** It dies, whatever its Hit Points. */
  const slay = (t: EncounterCombatant, label: string): void => {
    notes.push(message("item.slays", { name: t.name, item: label }));
    rng.note?.({ kind: "because", by: t.id, dice: [], why: label });
    const { hp, temp_hp, max_hp } = encounterCombatant(e, t.id, ctx);
    // Twice as much, for a creature with Resistance to everything.
    const amount = 2 * (hp + temp_hp + (t.monster === null ? max_hp : 0));
    applyTo(t, [{ type: "damage", instances: [{ amount, type: null }] }]);
    if (t.monster !== null) t.defeated = true;
  };
  /**
   * Vorpal Sword: "The creature dies if it can't survive without the lost head." What has no head,
   * needs none, has several or is too big takes more damage instead (the GM's to say).
   */
  const behead = (t: EncounterCombatant, label: string, amount: number, line: AttackLine): void => {
    const view = encounterCombatant(e, t.id, ctx);
    const type = creatureTypeOf(ctx, t).toLowerCase();
    const def = t.monster !== null ? monsterDef(ctx, t) : null;
    const spared =
      view.defenses.immunities?.includes("slashing") ||
      ["construct", "elemental", "ooze", "plant", "undead"].includes(type) ||
      sizeOf(ctx, t) === "gargantuan" ||
      /\b(heads|headed|swarm|ettin|chimera|hydra)\b/i.test(
        def ? `${def.name} ${def.creature_type} ${def.traits.map((x) => x.text).join(" ")}` : "",
      );
    const resists = !spared && view.legendary_resistance > 0;
    if (resists) t.legendary_resistance_used += 1;
    if (!spared && !resists) {
      slay(t, label);
      return;
    }
    const instances = [
      {
        amount,
        type: line.damage_type,
        ...(line.ignores_resistance ? { ignores_resistance: true } : {}),
      },
    ];
    applyTo(t, [{ type: "damage", instances }]);
  };
  /** One creature's saving throw against what a magic weapon's hit does. */
  const itemSave = (c: EncounterCombatant, t: EncounterCombatant, h: ItemHit): void => {
    const save = h.save;
    if (!save || outOfFight(ctx, t)) return;
    const before = warded(c.id, t, encounterCombatant(e, t.id, ctx));
    if (h.hp_at_most !== undefined && before.hp > h.hp_at_most) return;
    const { ability, dc } = save;
    const modes = resistsMagic(before, false)
      ? [modeReason("advantage", message("reason.magic_resistance", { name: t.name }))]
      : [];
    const rolled = rollSavingThrow(before, ability, dc, {
      rng,
      decide,
      modes,
      against: save.conditions,
      why: h.name,
    });
    spendLegendaryResistance(t, rolled);
    notes.push(message("item.save", { name: t.name, item: h.name, save: saveText(rolled) }));
    const mine = { at: "end" as const, of: c.id, count: 1, skip_current: current()?.id === c.id };
    const ends = save.rounds
      ? { at: "start" as const, of: c.id, count: save.rounds, skip_current: false }
      : mine;
    if (save.damage && (!rolled.success || save.damage.half)) {
      const { dice, type } = save.damage;
      const total = rollDamage([{ dice, bonus: 0, type }], { rng }).total;
      const amount = rolled.success ? Math.floor(total / 2) : total;
      applyTo(t, [{ type: "damage", instances: [{ amount, type }] }]);
      // Rod of Lordly Might (p. 241): "you regain a number of Hit Points equal to half that
      // Necrotic damage".
      const { defenses } = encounterCombatant(e, t.id, ctx);
      const taken = adjustDamage({ amount, type }, defenses).amount;
      if (save.heals_half && taken && !outOfFight(ctx, c)) mends(c, Math.floor(taken / 2));
    }
    if (outOfFight(ctx, t)) return;
    if (rolled.success) {
      for (const condition of save.on_success) {
        applyTo(t, [{ type: "add_condition", condition }]);
        addEffects(t, [condition], {
          source: c.id,
          label: h.name,
          concentration: false,
          ends: mine,
        });
      }
      return;
    }
    if (save.kills) {
      if (h.charge) payPower(c, chargedItem(c, h.name) ?? "", undefined, 1);
      slay(t, h.name);
      return;
    }
    const again = save.repeats ? { ability, dc } : null;
    for (const condition of save.conditions) {
      applyTo(t, [{ type: "add_condition", condition }]);
      // Prone lasts until it stands up.
      if (condition === "prone") continue;
      addEffects(t, [condition], {
        source: c.id,
        label: h.name,
        concentration: false,
        ends,
        repeat_save: again,
        ends_on: save.ends_on_damage ? ["damage"] : [],
      });
    }
    if (save.modifiers) {
      e.marks = e.marks.filter((m) => !(m.on === t.id && m.label === h.name));
      const list = save.modifiers.map((modifier) => ({ modifier, ends }));
      addModifiers(t, c.id, h.name, list, false);
    }
    if (save.no_healing) {
      e.marks = e.marks.filter((m) => !(m.on === t.id && m.label === h.name));
      const mark = { kind: "no_healing" as const, label: h.name, by: c.id, on: t.id, damage: null };
      e.marks.push({ ...mark, ends, ...(again ? { repeat_save: again } : {}) });
      notes.push(message("mark.no_healing", { label: h.name, target: t.name }));
    }
    if (save.pushes) displace(t, c, save.pushes);
  };
  /** The item with this effect on a hit that still has a charge. */
  const chargedItem = (c: EncounterCombatant, effect: string): string | undefined =>
    carrierOf(ctx, c).inventory.find(
      (x) =>
        powerCharges(c, x.id) > 0 &&
        lookup(ctx.catalog.magic_items, x.item)?.on_hit?.some((h) => h.name === effect),
    )?.id;
  /** Whether `c` has one of these senses, and `t` is within its range. */
  const perceives = (
    c: EncounterCombatant,
    t: EncounterCombatant,
    which: readonly ("blindsight" | "truesight")[],
  ): boolean => {
    const senses = sensesOf(e, ctx, c);
    const feet = feetApart(ctx, c, t) ?? 0;
    return which.some((x) => senses[x] > 0 && senses[x] >= feet);
  };
  /**
   * Mirror Image: "Each time a creature hits you with an attack roll …, roll a d6 for each of your
   * remaining duplicates. If any of the d6s rolls a 3 or higher, one of the duplicates is hit
   * instead of you, and the duplicate is destroyed."
   */
  const duplicateHit = (c: EncounterCombatant, t: EncounterCombatant): boolean => {
    // Mislead (p. 150): "an illusory double of you appears where you are standing". Our reading: the
    // first hit of each creature goes through it, while nobody sees the caster.
    if (subclasses.majestic(c, t)) return true;
    const twin = e.marks.find((m) => m.on === t.id && m.modifier?.double);
    if (twin?.modifier && !canSee(e, ctx, c, t)) {
      const seen_by = twin.modifier.seen_by ?? [];
      const unseen = e.effects.some(
        (x) => x.target === t.id && x.condition === "invisible" && x.label === twin.label,
      );
      if (unseen && !seen_by.includes(c.id)) {
        twin.modifier = { ...twin.modifier, seen_by: [...seen_by, c.id] };
        notes.push(message("mislead.hit", { name: t.name, by: c.name }));
        return true;
      }
    }
    const mark = e.marks.find((m) => m.on === t.id && m.modifier?.duplicates);
    const left = mark?.modifier?.duplicates;
    if (!mark?.modifier || !left) return false;
    // "A creature is unaffected by this spell if it has the Blinded condition, Blindsight, or
    // Truesight." Someone who can't see the space is Blinded there.
    if (conditionsOf(ctx, c).has("blinded") || !seesSpace(e, ctx, c, t)) return false;
    if (perceives(c, t, ["blindsight", "truesight"])) return false;
    const rolls = Array.from({ length: left }, () => rng.int(1, 6));
    const total = Math.max(...rolls);
    rng.note?.({ kind: "duplicates", by: t.id, dice: rolls, why: mark.label });
    if (total < 3) return false;
    notes.push(message("mirror.hit", { name: t.name, label: mark.label, left: left - 1 }));
    if (left > 1) mark.modifier = { ...mark.modifier, duplicates: left - 1 };
    else {
      e.marks = e.marks.filter((m) => m !== mark);
      modifiersEnd([mark]);
    }
    return true;
  };
  /** What changes only `c`'s next attack roll (Vicious Mockery), or the next with this item (Prank). */
  const onceMarks = (c: EncounterCombatant, item?: string): SpellMark[] =>
    e.marks.filter(
      ({ on, modifier: m }) =>
        on === c.id && m?.once && m.mode && (m.with_item === undefined || m.with_item === item),
    );
  const onceReason = (c: EncounterCombatant, m: SpellMark): ModeReason =>
    modeReason(
      m.modifier?.mode ?? "disadvantage",
      message("reason.lasting", { name: c.name, label: m.label }),
    );
  /** Bestow Curse: "Disadvantage on attack rolls against you" (p. 112). */
  const curseModes = (c: EncounterCombatant, t: EncounterCombatant): ModeReason[] =>
    modifiersOn(e, c.id).flatMap(({ label, by, modifier: m }) =>
      ((m.only_against_source && by === t.id) || (m.spares_source && by !== t.id)) &&
      m.mode &&
      m.rolls.includes("attack")
        ? [modeReason(m.mode, message("reason.lasting", { name: c.name, label }))]
        : [],
    );
  /** Whether `label`, cast by `by`, still holds or marks any creature. */
  const holdsSomeone = (by: string, label: string): boolean =>
    e.effects.some((x) => x.source === by && x.label === label) ||
    e.marks.some((m) => m.by === by && m.label === label) ||
    // In an Antimagic Field it is only suppressed (P27).
    e.combatants.some(
      ({ suppressed: x }) =>
        x?.effects.some((y) => y.source === by && y.label === label) ||
        x?.marks.some((y) => y.by === by && y.label === label),
    );
  const stopConcentrating = (
    c: EncounterCombatant,
    label: string,
    why = message("why.holds_nobody"),
  ): void => {
    if (concentrationOf(c) !== label) return;
    if (c.monster !== null) c.concentration = null;
    else play(c, { type: "set_concentration", spell: null });
    notes.push(message("concentration.ends_because", { spell: label, why }));
  };
  /** End an effect; its condition goes unless another effect still gives it. */
  const endEffect = (effect: EncounterEffect, why: Message): void => {
    e.effects = e.effects.filter((x) => x.id !== effect.id);
    const target = e.combatants.find((c) => c.id === effect.target);
    const still = e.effects.some(
      (x) => x.target === effect.target && x.condition === effect.condition,
    );
    const name = lookup(ctx.catalog.conditions, effect.condition)?.name ?? effect.condition;
    notes.push(
      message("effect.ends", {
        condition: name,
        target: target?.name ?? effect.target,
        label: effect.label,
        why,
      }),
    );
    if (target?.away?.by === effect.source && target?.away?.spell === effect.label) {
      comeBack(target, why.code === "why.duration_over");
    }
    if (target && !still) {
      if (target.monster !== null) {
        target.conditions = target.conditions.filter((x) => x !== effect.condition);
      } else if (characterRef(ctx, target).state.conditions.includes(effect.condition)) {
        play(target, { type: "remove_condition", condition: effect.condition });
      }
      // Unconscious: "When this condition ends, you remain Prone."
      if (effect.condition === "unconscious" && !outOfFight(ctx, target)) {
        applyTo(target, [{ type: "add_condition", condition: "prone" }]);
      }
    }
    special.ended(effect);
    // "On a success, the spell ends" (Ensnaring Strike): nothing is left to concentrate on.
    const source = e.combatants.find((c) => c.id === effect.source);
    if (effect.ends_when_free && source && !holdsSomeone(source.id, effect.label)) {
      stopConcentrating(source, effect.label);
    }
  };
  /**
   * Bound (Shield Guardian, SRD p. 323; our addition): "If the guardian is within 60 feet of the
   * amulet's wearer, half of any damage the wearer takes (round up) is transferred to the guardian".
   * What is left for the wearer has its defenses counted already.
   */
  const bound = (x: EncounterCombatant) => traitWith(defOf(ctx, x), "bound");
  /** Who wears the amulet of a Shield Guardian (Bound, and its Protection). */
  const wearerOf = (x: EncounterCombatant): string | null =>
    settings.amulet === "nobody"
      ? null
      : (e.combatants.find((y) => y.side === x.side && !y.summon && !bound(y))?.id ?? null);
  const sharedWithGuardian = (
    c: EncounterCombatant,
    a: Extract<PlayAction, { type: "damage" }>,
  ): Extract<PlayAction, { type: "damage" }> => {
    if (outOfFight(ctx, c)) return a;
    const guardian = e.combatants.find((x) => {
      const trait = bound(x);
      if (!trait || x.side !== c.side || outOfFight(ctx, x)) return false;
      return wearerOf(x) === c.id && (feetBetween(x, c) ?? 0) <= trait.bound;
    });
    if (!guardian) return a;
    const { defenses } = encounterCombatant(e, c.id, ctx);
    const instances = a.instances ?? [{ amount: a.amount ?? 0, type: a.damage_type ?? null }];
    const total = instances.reduce((sum, d) => sum + adjustDamage(d, defenses).amount, 0);
    const amount = Math.ceil(total / 2);
    if (!amount) return a;
    const trait = bound(guardian)?.name ?? "";
    notes.push(message("trait.bound", { trait, name: guardian.name, amount, target: c.name }));
    applyTo(guardian, [{ type: "damage", instances: [{ amount, type: null }] }]);
    const { amount: _, damage_type: __, ...rest } = a;
    return { ...rest, instances: [{ amount: total - amount, type: null }] };
  };
  /** "until the end of its next turn" */
  const nextTurnOf = (c: EncounterCombatant): EffectEnd => ({
    ...{ at: "end" as const, of: c.id, count: 1 },
    skip_current: current()?.id === c.id,
  });
  /** Cold damage or water puts out what it does with fire, until the end of its next turn (Doused; P38). */
  const douse = (c: EncounterCombatant): void => {
    const doused = traitWith(defOf(ctx, c), "doused_by");
    if (!doused || outOfFight(ctx, c)) return;
    const ends = nextTurnOf(c);
    const mark = e.marks.find((m) => m.modifier?.locks && m.on === c.id && m.label === doused.name);
    if (mark) mark.ends = ends;
    else {
      const modifier = ModifierSchema.parse({ locks: doused.doused_by.ability });
      addModifiers(c, c.id, doused.name, [{ modifier, ends }], false);
    }
  };
  /** What damage of a type leaves on a monster (Aversion to Fire, Freeze; our additions). */
  const hurtBy = (
    c: EncounterCombatant,
    before: Combatant,
    a: Extract<PlayAction, { type: "damage" }>,
  ): void => {
    const def = defOf(ctx, c);
    if (!def) return;
    const instances = a.instances ?? [{ amount: a.amount ?? 0, type: a.damage_type ?? null }];
    const took = (type: string) =>
      instances.some((d) => d.type === type && adjustDamage(d, before.defenses).amount > 0);
    const glass = traitWith(def, "shatters");
    if (glass && !c.shattered && glass.shatters.types.some(took)) {
      c.shattered = true;
      burst(c, glass);
    }
    if (outOfFight(ctx, c)) return;
    const ends = nextTurnOf(c);
    const averse = traitWith(def, "averse_to");
    if (averse && took(averse.averse_to)) {
      const modifier = ModifierSchema.parse({ rolls: ["attack", "check"], mode: "disadvantage" });
      addModifiers(c, c.id, averse.name, [{ modifier, ends }], false);
    }
    const slowed = traitWith(def, "slowed_by");
    if (slowed && took(slowed.slowed_by.type)) {
      const modifier = ModifierSchema.parse({ speed: -slowed.slowed_by.feet });
      addModifiers(c, c.id, slowed.name, [{ modifier, ends }], false);
    }
    const doused = traitWith(def, "doused_by");
    if (doused && took(doused.doused_by.type)) douse(c);
  };
  /** Damage from a monster's trait, rolled. */
  const traitDamage = (
    t: EncounterCombatant,
    trait: string,
    { dice, type }: { dice: string; type: DamageType },
  ): void => {
    if (outOfFight(ctx, t)) return;
    rng.note?.({ kind: "because", by: t.id, dice: [], why: trait });
    const rolled = rollDamage([{ dice, bonus: 0, type }], { rng });
    const instances = [{ amount: rolled.total, type }];
    notes.push(message("trait.aura_damage", { trait, name: t.name, dealt: dealtMsg(instances) }));
    applyTo(t, [{ type: "damage", instances }]);
  };
  /** Damage from a monster's trait that isn't rolled. */
  const setDamage = (t: EncounterCombatant, trait: string, amount: number, type: DamageType) => {
    if (!amount || outOfFight(ctx, t)) return;
    rng.note?.({ kind: "because", by: t.id, dice: [], why: trait });
    const instances = [{ amount, type }];
    notes.push(message("trait.aura_damage", { trait, name: t.name, dealt: dealtMsg(instances) }));
    applyTo(t, [{ type: "damage", instances }]);
  };
  /** Sunlight, Barbed Hide and Berserk, at the start of a monster's turn (our addition). */
  /** Desperate (P38): with half its band down it saves as its turn starts, or flees for good. */
  const losesHeart = (c: EncounterCombatant, def: MonsterDef): void => {
    const trait = def.traits.find((x) => x.breaks);
    if (!trait?.breaks || c.routed) return;
    const band = e.combatants.filter((x) => x.monster === c.monster && x.side === c.side);
    if (band.filter((x) => outOfFight(ctx, x)).length * 2 < band.length) return;
    const { ability, dc } = trait.breaks;
    const view = encounterCombatant(e, c.id, ctx);
    const save = rollSavingThrow(view, ability, dc, { rng, decide, why: trait.name });
    const told = { name: c.name, label: trait.name, save: saveText(save) };
    notes.push(message("monster.save", told));
    if (!save.success) c.routed = true;
  };
  const traitsAtTurnStart = (c: EncounterCombatant): void => {
    const def = defOf(ctx, c);
    if (!def || outOfFight(ctx, c)) return;
    losesHeart(c, def);
    const sun = sunDamage(def, groundUnder(ctx, c));
    // Mist has "Resistance to all damage, except the damage it takes from sunlight" (P32).
    setDamage(c, sun.name, sun.amount * (isMist(ctx, c) ? 2 : 1), "radiant");
    const barbed = traitWith(def, "barbed");
    if (barbed && !outOfFight(ctx, c)) {
      const holding = e.combatants.filter((x) =>
        e.effects.some(
          (h) =>
            h.condition === "grappled" &&
            ((h.source === c.id && h.target === x.id) || (h.source === x.id && h.target === c.id)),
        ),
      );
      for (const x of holding) traitDamage(x, barbed.name, barbed.barbed);
    }
    const wild = traitWith(def, "berserk");
    if (!wild || outOfFight(ctx, c)) return;
    const { hp, max_hp } = encounterCombatant(e, c.id, ctx);
    if (hp > Math.floor(max_hp / 2)) {
      if (c.berserk) notes.push(message("trait.calm", { name: c.name }));
      delete c.berserk;
    } else if (!c.berserk) {
      const d6 = rng.int(1, 6);
      rng.note?.({ kind: "recharge", by: c.id, dice: [d6], total: d6, why: wild.name });
      if (d6 === 6) c.berserk = true;
      const told = { name: c.name, roll: d6, trait: wild.name, goes: d6 === 6 };
      notes.push(message("trait.berserk", told));
    }
  };
  /** Running Water, and Force damage inside an object, at the end of its turn (our addition). */
  const traitsAtTurnEnd = (c: EncounterCombatant): void => {
    const def = defOf(ctx, c);
    if (!def || outOfFight(ctx, c)) return;
    const ground = groundUnder(ctx, c);
    const water = traitWith(def, "running_water");
    if (water && ground?.running) setDamage(c, water.name, water.running_water, "acid");
    const ghost = traitWith(def, "incorporeal");
    if (ghost && ground?.inside)
      traitDamage(c, ghost.name, { dice: ghost.incorporeal.dice, type: "force" });
  };
  /** Fire Form: whoever's space `c` has just come into, the first time this turn (our addition). */
  const entersSpaces = (c: EncounterCombatant, from: AirPoint): void => {
    const trait = traitWith(defOf(ctx, c), "entering");
    if (!trait) return;
    for (const x of [...e.combatants]) {
      if (x.id === c.id || x.defeated || !overlap(ctx, c, x) || overlap(ctx, c, x, from)) continue;
      if (c.entered?.includes(x.id)) continue;
      c.entered = [...(c.entered ?? []), x.id];
      traitDamage(x, trait.name, trait.entering);
    }
  };
  /** Stuck to `t` until it escapes (Adhesive; our addition). */
  const sticks = (c: EncounterCombatant, t: EncounterCombatant): void => {
    const trait = traitWith(defOf(ctx, t), "adhesive");
    // Object Form Only: in its own form it hasn't got this trait (P32).
    if (!trait || outOfFight(ctx, t) || outOfFight(ctx, c)) return;
    if (sizeOf(ctx, c) === "gargantuan") return;
    if (e.effects.some((x) => x.target === c.id && x.label === trait.name)) return;
    applyTo(c, [{ type: "add_condition", condition: "grappled" }]);
    addEffects(c, ["grappled"], {
      source: t.id,
      label: trait.name,
      concentration: false,
      ends: null,
      escape_dc: trait.adhesive,
      escape_hard: true,
      range: 5,
    });
    if (conditionsOf(ctx, c).has("grappled")) {
      const told = { name: c.name, target: t.name, trait: trait.name, dc: trait.adhesive };
      notes.push(message("trait.sticks", told));
    }
  };
  /** What touching a monster with an attack that hit does (our addition). */
  const afterTouching = (
    c: EncounterCombatant,
    t: EncounterCombatant,
    line: AttackLine,
    melee: boolean,
    hurt: readonly string[],
  ): void => {
    const def = defOf(ctx, t);
    if (!def) return;
    const names = Object.values(ctx.catalog.weapons).map((w) => w.name);
    const armed = usesWeapon(line, names);
    const acid = traitWith(def, "corrodes");
    if (acid) {
      // Ammunition is lost as well, but nobody picks any up during a fight.
      const thrown = line.properties.includes("thrown");
      const magical =
        line.magical ||
        e.marks.some((m) => m.on === c.id && m.modifier?.weapon?.attack === line.name);
      if (hurt.length && armed && !magical && (melee || thrown)) {
        const penalty = (c.corroded?.weapons[line.name] ?? 0) + 1;
        c.corroded = {
          armor: c.corroded?.armor ?? 0,
          weapons: { ...c.corroded?.weapons, [line.name]: penalty },
        };
        const told = { name: c.name, attack: line.name };
        if (penalty >= 5) notes.push(message("trait.destroyed", told));
        else notes.push(message("trait.corroded", { ...told, penalty }));
      }
      if (melee && acid.corrodes.damage) traitDamage(c, acid.name, acid.corrodes.damage);
    }
    const heat = traitWith(def, "scorches");
    if (heat && melee) traitDamage(c, heat.name, heat.scorches);
    const startles = traitWith(def, "startles");
    if (startles?.save && melee && !outOfFight(ctx, c))
      monsterSave(t, startles.name, startles.save, c);
    if (melee && !armed) sticks(c, t);
    const stake = traitWith(def, "stake");
    if (
      stake &&
      settings.stake !== "never" &&
      melee &&
      armed &&
      hurt.includes("piercing") &&
      conditionsOf(ctx, t).has("incapacitated") &&
      !t.defeated
    ) {
      t.hp = 0;
      t.defeated = true;
      const told = { name: t.name, attack: line.name, trait: stake.name };
      notes.push(message("trait.staked", told));
    }
  };
  /** Register timed or Concentration effects for the conditions a target now has. */
  const addEffects = (
    target: EncounterCombatant,
    conditions: readonly string[],
    opts: {
      source: string | null;
      label: string;
      concentration: boolean;
      ends: EffectEnd | null;
      escape_dc?: number | null;
      escape_skill?: "athletics" | "acrobatics" | null;
      ends_on?: EncounterEffect["ends_on"];
      repeat_save?: EncounterEffect["repeat_save"];
    } & Pick<
      EncounterEffect,
      | "worsens_to"
      | "repeat_on_damage"
      | "plain_on_damage"
      | "held"
      | "wakes"
      | "escape_by_others"
      | "escape_hard"
      | "turn_damage"
      | "ends_when_free"
      | "range"
      | "level"
      | "suspended"
      | "tally"
      | "dazes"
    > &
      Partial<EncounterEffect>,
  ): void => {
    const has = conditionsOf(ctx, target);
    for (const condition of conditions) {
      if (!has.has(condition)) continue; // immune
      e.effects.push({
        id: `effect-${e.next_effect++}`,
        target: target.id,
        condition,
        ...opts,
        escape_dc: opts.escape_dc ?? null,
        escape_skill: opts.escape_skill ?? null,
        ends_on: opts.ends_on ?? [],
        repeat_save: opts.repeat_save ?? null,
      });
    }
  };
  const endsFrom = (
    target: string,
    source: string | undefined,
    rounds: number | undefined,
    until: { at: "start" | "end"; of?: string } | undefined,
  ): EffectEnd | null => {
    if (rounds !== undefined) {
      return { at: "start", of: source ?? target, count: rounds, skip_current: false };
    }
    if (until) {
      const of = until.of ?? source ?? target;
      find(of);
      return {
        at: until.at,
        of,
        count: 1,
        skip_current: until.at === "end" && current()?.id === of,
      };
    }
    return null;
  };
  /**
   * Say which lasting changes ended (Bless); several from one spell are told once. What comes after
   * them starts now: Haste's lost turn, and floating down from a Levitate.
   */
  const modifiersEnd = (ended: readonly SpellMark[]): void => {
    const told = new Set<string>();
    for (const m of ended) {
      if (!m.modifier || told.has(`${m.label} ${m.on}`)) continue;
      told.add(`${m.label} ${m.on}`);
      const t = e.combatants.find((x) => x.id === m.on);
      notes.push(message("modifier.ends", { label: m.label, target: t?.name ?? m.on }));
      // "You return … when the spell ends if you are on the Ethereal Plane" (Blink; P24).
      if (t?.away && t.away.spell === m.label && (m.modifier.blinks || t.away.by === m.by))
        comeBack(t, false);
      if (t && m.modifier.lends_temp_hp)
        applyTo(t, [{ type: "set_temp_hp", amount: 0, replace: true }]);
      if (!t || outOfFight(ctx, t)) continue;
      const { after } = m.modifier;
      if (after) {
        const label = `After ${m.label}`;
        // The turn that is only starting now is its next one.
        const skip_current = current()?.id === t.id && starting !== t.id;
        const ends = { at: "end" as const, of: t.id, count: 1, skip_current };
        applyTo(t, [{ type: "add_condition", condition: after.condition }]);
        const mine = { source: null, label, concentration: false, ends };
        addEffects(t, [after.condition], mine);
        if (after.speed_zero) {
          const modifier = ModifierSchema.parse({ speed_zero: true });
          addModifiers(t, t.id, label, [{ modifier, ends }], false);
        }
      }
      if (m.modifier.aloft && t.altitude > 0 && !lastingSays(e, t.id, "aloft")) {
        if (speedOf(ctx, t, e, "fly") > 0) continue;
        comeDown(t);
        notes.push(message("move.floats_down", { name: t.name }));
      }
    }
  };
  /** The bearers of a working Aura of Protection, and what theirs does (Paladin, p. 56). */
  const paladinAuras = (): {
    by: EncounterCombatant;
    /** The bonus it gives, and the one that is on its bearer's own sheet already. */
    bonus: number;
    active: boolean;
    squares: Set<string> | null;
    modifier: Partial<Modifier>;
    nimbus: number | null;
  }[] =>
    e.combatants.flatMap((c) => {
      // A stat block's own (P38): its saves have the bonus, as a Paladin's sheet has.
      const lent = c.monster === null ? undefined : traitWith(defOf(ctx, c), "save_aura");
      if (lent?.save_aura && !outOfFight(ctx, c)) {
        const { feet: size, bonus } = lent.save_aura;
        const active = !!c.position && !conditionsOf(ctx, c).has("incapacitated");
        const aura = { area: { shape: "emanation", size, width: 5 }, point: null, by: c.id };
        const squares = active ? zoneArea(e, ctx, aura as unknown as Zone) : null;
        return [{ by: c, bonus, active, squares, modifier: {}, nimbus: null }];
      }
      if (c.character === null || outOfFight(ctx, c)) return [];
      const ref = characterRef(ctx, c);
      const sheet = computePlaySheet(ref.build, ref.state, ctx.catalog);
      if (!sheet.rules.includes("aura_of_protection")) return [];
      const has = (rule: string) => (sheet.rules as readonly string[]).includes(rule);
      const active = !!c.position && !conditionsOf(ctx, c).has("incapacitated");
      const size = has("aura_expansion") ? 30 : 10;
      const aura = { area: { shape: "emanation", size, width: 5 }, point: null, by: c.id };
      const immune = [
        ...(has("aura_of_courage") ? ["frightened"] : []),
        ...(has("aura_of_devotion") ? ["charmed"] : []),
      ];
      const covers = e.marks.some((m) => m.on === c.id && m.modifier?.aura_cover);
      const holy = sheet.toggles.some((t) => t.active && t.key.endsWith(":holy-nimbus"));
      return [
        {
          by: c,
          bonus: Math.max(1, sheet.modifiers.cha),
          active,
          squares: active ? zoneArea(e, ctx, aura as unknown as Zone) : null,
          modifier: {
            ...(immune.length ? { unaffected_by: immune } : {}),
            ...(covers ? { half_cover: true } : {}),
            // Aura of Warding (Oath of the Ancients; our addition).
            ...(has("aura_of_warding")
              ? { resistances: ["necrotic", "psychic", "radiant"] as const }
              : {}),
          } as Partial<Modifier>,
          nimbus: active && holy ? sheet.modifiers.cha + sheet.proficiency_bonus : null,
        },
      ];
    });
  /** Whether a creature stands in an area: any part of its space, or all of it. */
  const standsIn = (squares: ReadonlySet<string>, x: EncounterCombatant, entirely = false) => {
    if (!x.position) return false;
    const { position, size } = gridSpace(ctx, x);
    if (!entirely) return inArea(squares, { position, size });
    for (let dx = 0; dx < size; dx++)
      for (let dy = 0; dy < size; dy++)
        if (!squares.has(`${position.x + dx},${position.y + dy}`)) return false;
    return true;
  };
  /**
   * What an area or a Paladin's aura lends to whoever is in it (P22: Aura of Life, Silence, Aura of
   * Protection with what later levels add to it), worked out again from where everyone stands now.
   */
  const lendAuras = (): void => {
    const paladins = paladinAuras();
    const zones = e.zones.filter((z) => z.aura);
    const hushed = e.combatants.flatMap((c) => {
      const feet = c.monster === null || c.defeated ? 0 : traitWith(defOf(ctx, c), "hushed")?.hushed;
      return feet ? [{ c, feet }] : [];
    });
    if (!paladins.length && !zones.length && !hushed.length && !e.marks.some((m) => m.aura)) return;
    e.marks = e.marks.filter((m) => !m.aura);
    const lend = (on: string, by: string, label: string, modifier: Modifier): void => {
      const what = { kind: "modifier" as const, label, by, on, ends: null, damage: null };
      e.marks.push({ ...what, modifier, aura: true });
    };
    for (const z of zones) {
      const squares = zoneSquares(z);
      const { aura } = z;
      const by = e.combatants.find((x) => x.id === z.by);
      if (!squares || !aura) continue;
      for (const x of e.combatants) {
        if (outOfFight(ctx, x) || z.unaffected.includes(x.id)) continue;
        const friend = !!by && (x.id === by.id || alliesOf(e, x.id, by));
        if (aura.who !== "all" && (aura.who === "allies") !== friend) continue;
        // "You and your allies" are in the caster's own Emanation too.
        const inside = z.point === null && x.id === z.by;
        if (inside || standsIn(squares, x, aura.entirely)) lend(x.id, z.by, z.label, aura.modifier);
      }
    }
    // Hollow (P38): what Silence says of its Sphere, around the creature itself.
    for (const { c, feet } of hushed) {
      const modifier = ModifierSchema.parse({
        immune: ["thunder"],
        gives: ["deafened"],
        no_verbal: true,
      });
      for (const x of [c, ...(emanationAround(c, feet) ?? [])]) lend(x.id, c.id, "Hollow", modifier);
    }
    if (!paladins.length) return;
    for (const x of e.combatants) {
      if (outOfFight(ctx, x)) continue;
      // "a creature can benefit from only one Aura of Protection at a time": the highest bonus,
      // and of two alike the one that does more.
      const best = paladins
        .filter(
          ({ by, active, squares }) =>
            active && (by === x || (alliesOf(e, x.id, by) && !!squares && standsIn(squares, x))),
        )
        .sort(
          (a, b) =>
            b.bonus - a.bonus || Object.keys(b.modifier).length - Object.keys(a.modifier).length,
        )[0];
      // A Paladin's own bonus is on the sheet, whatever happens to the aura.
      const own = paladins.find(({ by }) => by === x)?.bonus ?? 0;
      const bonus = (best?.bonus ?? 0) - own;
      const more = {
        ...best?.modifier,
        // The sheet's bonus isn't in a Death Saving Throw: another Paladin's counts in full there.
        ...(own && best && best.by !== x ? { death_save_bonus: best.bonus } : {}),
      };
      if (bonus || Object.keys(more).length) {
        const rolls = bonus
          ? { rolls: ["save"], bonus: Math.abs(bonus), sign: bonus < 0 ? "subtract" : "add" }
          : {};
        const only = own ? { abilities: ["str", "dex", "con", "int", "wis", "cha"] } : {};
        const modifier = ModifierSchema.parse({ ...rolls, ...only, ...more });
        lend(x.id, (best?.by ?? x).id, "Aura of Protection", modifier);
      }
      // Holy Ward (Holy Nimbus, p. 57).
      if (paladins.some(({ by, nimbus }) => by === x && nimbus !== null)) {
        const modifier = ModifierSchema.parse({ save_from_types: ["Fiend", "Undead"] });
        lend(x.id, x.id, "Holy Nimbus", modifier);
      }
    }
  };
  /** Whose turn is starting. */
  let starting: string | null = null;
  /** Put lasting changes on a creature, in place of the same ones from the same source. */
  const addModifiers = (
    t: EncounterCombatant,
    by: string,
    label: string,
    list: readonly {
      modifier: Modifier;
      ends: EffectEnd | null;
      repeat_save?: SpellMark["repeat_save"];
      damage?: { dice: string; type: string };
      tied?: boolean;
    }[],
    concentration: boolean,
  ): void => {
    if (!list.length) return;
    touches(t);
    e.marks = e.marks.filter(
      (m) => !(m.modifier && m.on === t.id && m.by === by && m.label === label),
    );
    for (const { modifier, ends, repeat_save, damage, tied } of list) {
      const what = { kind: "modifier" as const, label, by, on: t.id, damage: null };
      e.marks.push({
        ...what,
        ends,
        modifier,
        ...(concentration || ends === null ? { concentration } : {}),
        ...(repeat_save ? { repeat_save } : {}),
        ...(damage ? { damage } : {}),
        ...(tied ? { tied } : {}),
      });
    }
    notes.push(message("modifier.starts", { label, target: t.name }));
  };
  /** What a spell left on a creature hurts it, later than the spell itself (Acid Arrow). */
  const markDamage = (m: SpellMark): void => {
    const t = e.combatants.find((x) => x.id === m.on);
    if (!t || !m.damage || outOfFight(ctx, t)) return;
    const by = damager;
    damager = e.combatants.find((x) => x.id === m.by) ?? null;
    rng.note?.({ kind: "because", by: t.id, dice: [], why: m.label });
    const rolled = rollDamage([{ ...m.damage, bonus: 0 }], { rng });
    const instances = rolled.parts.map((p) => ({ amount: p.total, type: p.type }));
    const told = { label: m.label, name: t.name, dealt: dealtMsg(instances) };
    notes.push(message("effect.turn_damage", told));
    applyTo(t, [{ type: "damage", instances }]);
    damager = by;
  };
  /** Count down effects, mastery effects, marks and zones that end at the start or end of `c`'s turn. */
  const tick = (c: EncounterCombatant, at: "start" | "end"): void => {
    // Time Stop (p. 169): "No time passes for other creatures".
    const [still, goesOn] = [<EncounterEffect[]>[], <EncounterEffect[]>[]];
    for (const x of e.effects) (c.time_stop && x.target !== c.id ? still : goesOn).push(x);
    const effects = countDown(goesOn, at, c.id);
    e.effects = [...effects.items, ...still];
    if (effects.expired.length) {
      const over = new Set(effects.expired.map((x) => x.id));
      e.effects = e.effects.filter((x) => !over.has(x.id) || x.tally_ends !== x.condition);
    }
    for (const effect of effects.expired) {
      // Flesh to Stone (p. 133): "If you maintain your Concentration on this spell for the entire
      // possible duration, the target is Petrified until the condition is ended".
      if (effect.tally_ends === effect.condition) {
        e.effects.push({ ...effect, ends: null, concentration: false });
        const by = e.combatants.find((x) => x.id === effect.source);
        if (by) stopConcentrating(by, effect.label, message("why.duration_over"));
      } else endEffect(effect, message("why.duration_over"));
    }
    const masteries = countDown(e.masteries, at, c.id);
    e.masteries = masteries.items.filter((m) => !masteries.expired.includes(m));
    const waits = e.marks.filter((m) => c.time_stop && m.on !== c.id);
    const marks = countDown(
      e.marks.filter((m) => !waits.includes(m)),
      at,
      c.id,
    );
    e.marks = [...marks.items.filter((m) => !marks.expired.includes(m)), ...waits];
    modifiersEnd(marks.expired);
    for (const m of marks.expired) {
      const by = e.combatants.find((x) => x.id === m.by);
      const frees = by && spellNamed(m.label)?.mechanics?.ends_when_free;
      if (frees && !holdsSomeone(by.id, m.label)) stopConcentrating(by, m.label);
    }
    highest.marksOver(marks.expired);
    // Acid Arrow: "2d4 Acid damage at the end of its next turn".
    for (const m of marks.expired) if (m.kind === "corroding") markDamage(m);
    const zones = countDown(e.zones, at, c.id);
    e.zones = zones.items;
    for (const zone of zones.expired) endZone(zone, message("why.duration_over"));
    for (const x of e.combatants) if (x.suppressed && !(c.time_stop && x !== c)) runOut(x, at, c);
  };
  /**
   * Antimagic Field (p. 109): "the time it spends suppressed counts against its duration". What has
   * run out meanwhile doesn't come back.
   */
  const runOut = (t: EncounterCombatant, at: "start" | "end", c: EncounterCombatant): void => {
    if (!t.suppressed) return;
    const effects = countDown(t.suppressed.effects, at, c.id);
    const marks = countDown(t.suppressed.marks, at, c.id);
    t.suppressed = {
      ...t.suppressed,
      effects: effects.items.filter((x) => !effects.expired.includes(x)),
      marks: marks.items.filter((x) => !marks.expired.includes(x)),
    };
    const over = [
      ...effects.expired.map((x) => ({ by: x.source, label: x.label })),
      ...marks.expired.map((x) => ({ by: x.by, label: x.label })),
    ];
    for (const { by, label } of over) {
      const source = e.combatants.find((x) => x.id === by);
      if (source && !holdsSomeone(source.id, label))
        stopConcentrating(source, label, message("why.duration_over"));
    }
  };
  /**
   * Whoever is away until the end of someone's next turn comes back when that turn would have been,
   * also if its owner has died since and is skipped (Hurl Through Hell, SRD p. 76; P26).
   */
  const bringBackFrom = (skipped: readonly string[]): void => {
    for (const id of skipped) {
      const held = e.effects.filter(
        (x) =>
          x.ends?.of === id &&
          x.source === id &&
          e.combatants.some(
            (t) => t.id === x.target && t.away?.by === id && t.away.spell === x.label,
          ),
      );
      for (const at of ["start", "end"] as const) {
        const { items, expired } = countDown(held, at, id);
        e.effects = e.effects.map((x) => items.find((y) => y.id === x.id) ?? x);
        for (const effect of expired) endEffect(effect, message("why.duration_over"));
      }
    }
  };
  /**
   * The squares' origin of a zone: its point, or for an Emanation its caster's space, or the
   * space at its point (`space` squares wide).
   */
  const zoneSquares = (z: Zone): Set<string> | null => zoneArea(e, ctx, z);
  /** Whether `x`, at its position now, is in the zone (an Emanation doesn't include its caster). */
  const inZoneNow = (z: Zone, squares: ReadonlySet<string> | null, x: EncounterCombatant) =>
    !!squares &&
    !!x.position &&
    !outOfFight(ctx, x) &&
    !(x.id !== z.by && enclosedBy(e, x.id)) &&
    !(!z.point && z.area.shape === "emanation" && enclosedBy(e, z.by)) &&
    !(z.area.shape === "emanation" && !z.point && x.id === z.by) &&
    !(z.save?.grounded && (x.altitude > 0 || (x.leap?.from && !x.leap.up))) &&
    inArea(squares, gridSpace(ctx, x));
  /** The positioned creatures in a zone. */
  const inZone = (z: Zone, squares = zoneSquares(z)): string[] => {
    return e.combatants.filter((x) => inZoneNow(z, squares, x)).map((x) => x.id);
  };
  /** Apply what a zone does to someone, as the doing of whoever made it. */
  const applyZone = (z: Zone, t: EncounterCombatant, actions: Parameters<typeof applyTo>[1]) => {
    zoneOwner = e.combatants.find((x) => x.id === z.by) ?? null;
    applyTo(t, actions);
    zoneOwner = null;
  };
  /**
   * Creatures save against a zone (`why`: "ends its turn in it"), each once per turn when the
   * spell says so; the damage is rolled once for all of them. When the save is the caster's to
   * force (Conjure Animals), the caster decides for each creature.
   */
  const zoneSave = (z: Zone, ids: readonly string[], why: Message): void =>
    becauseOf(rng, z.by, z.label, () => zoneSaves(z, ids, why));
  const zoneSaves = (z: Zone, ids: readonly string[], why: Message): void => {
    if (highest.strikesZone(z, ids, why)) return;
    const save = z.save;
    // A djinni's whirlwind: its own save and effects, once per turn, and never for the djinni (P31).
    if (z.ability) {
      const by = e.combatants.find((x) => x.id === z.by);
      const own = by?.monster
        ? monsterDef(ctx, by).actions.find((a) => a.name === z.ability)
        : null;
      for (const t of ids.map(find)) {
        if (!by || !own?.save || t.id === z.by || z.saved.includes(t.id) || outOfFight(ctx, t))
          continue;
        z.saved.push(t.id);
        // Whoever is caught in it already is Restrained and saves at the end of its turns.
        if (e.effects.some((x) => x.target === t.id && x.source === z.by && x.label === z.label))
          continue;
        notes.push(message("monster.uses", { name: by.name, label: z.label }));
        monsterSave(by, z.label, own.save, t);
      }
      return;
    }
    if (!save) {
      if (z.no_save && z.damage.length) zoneDamage(z, ids, why);
      return;
    }
    const caster = e.combatants.find((x) => x.id === z.by);
    // Guardian of Faith and a glyph wait for an enemy.
    const foe = (t: EncounterCombatant) =>
      !z.enemies_only || !caster || (t.id !== caster.id && !alliesOf(e, t.id, caster));
    if (z.bursts && z.point) {
      // Glyph of Warding (p. 136): "erupts with magical energy in a 20-foot-radius Sphere centered
      // on the glyph", for everyone in it, and "Once a glyph is triggered, this spell ends".
      const set = ids.map(find).find((t) => foe(t) && !z.unaffected.includes(t.id));
      if (!set) return;
      const { bursts, enemies_only: _foes, ...rest } = z;
      const whole = { ...rest, saved: [], area: { ...z.area, size: bursts } };
      notes.push(message("zone.bursts", { label: z.label, name: set.name }));
      e.zones = e.zones.filter((x) => x !== z);
      zoneSave(whole, inZone(whole), message("why.stands_in_burst"));
      return;
    }
    // Conjure Elemental (p. 118): "if the spirit has no creature Restrained".
    const seized = () =>
      !!z.seizes && e.effects.some((x) => x.source === z.by && x.label === z.label);
    if (seized()) return;
    if (z.seizes && ids.length > 1) {
      for (const id of ids) zoneSave(z, [id], why);
      return;
    }
    const who = ids.map(find).filter((t) => {
      if (z.unaffected.includes(t.id) || outOfFight(ctx, t) || !foe(t)) return false;
      if (shieldedFrom(z, t)) return false;
      if (z.seizes && caster && !canSee(e, ctx, caster, t)) return false;
      if (z.once_per_turn && z.saved.includes(t.id)) return false;
      if (!z.optional || !caster) return true;
      if (t.id === caster.id) return false; // the caster doesn't force itself
      const question = message("decision.zone_force", {
        name: caster.name,
        target: t.name,
        why,
        ability: abilityMsg(save.ability),
        label: z.label,
      });
      const view = encounterCombatant(e, caster.id, ctx);
      return decide(decision("zone_force", view, question, !alliesOf(e, t.id, caster)));
    });
    if (!who.length) return;
    const views = evading(
      who,
      who.map((t) => {
        const types = z.damage.map((x) => x.type);
        const view = guardedFromSpell(caster, t, encounterCombatant(e, t.id, ctx));
        return z.spell ? subclasses.dazzled(t, types, view) : view;
      }),
    );
    const r = against(spellSource(z.by, z.label), () =>
      saveAgainst({ ...save, conditions: z.conditions }, z.damage, views, {
        rng,
        decide,
        magic: true,
        ...(caster ? { dealer: encounterCombatant(e, caster.id, ctx) } : {}),
      }),
    );
    notes.push(
      message("zone.save", {
        label: z.label,
        names: who.map((t) => t.name),
        why,
        ability: abilityMsg(save.ability),
        dc: save.dc,
      }),
    );
    for (const hit of r.targets) {
      const t = who[hit.target] as EncounterCombatant;
      z.saved.push(t.id);
      spendLegendaryResistance(t, hit.save);
      notes.push(targetNote(t.name, hit));
      applyZone(z, t, hit.actions);
      hexed(caster, t, hit.actions);
      if (z.pool !== undefined) {
        const { defenses } = encounterCombatant(e, t.id, ctx);
        for (const a of hit.actions)
          if (a.type === "damage")
            for (const d of a.instances ?? []) z.pool -= adjustDamage(d, defenses).amount;
      }
      if (hit.save?.success) continue;
      if (z.spell === "moonbeam") reverts(t, z.id);
      if (z.pushes && caster && !outOfFight(ctx, t)) {
        const { toward: to } = z;
        const at = caster.position;
        const along = to && at ? aimFrom(caster, { x: at.x + to.x, y: at.y + to.y }) : undefined;
        displace(t, caster, z.pushes, "push", along);
      }
      if (hit.conditions.length && (z.concentration || z.until)) {
        addEffects(t, hit.conditions, {
          source: z.by,
          label: z.label,
          // "until the end of the current turn" (Stinking Cloud), else while the spell lasts.
          concentration: z.until ? false : z.concentration,
          ends: z.until ? { at: "end", of: t.id, count: 1, skip_current: false } : null,
          escape_dc: z.escape_dc,
          escape_skill: z.escape_skill,
          ...(z.seizes
            ? { repeat_save: { ability: save.ability, dc: save.dc, starts: z.seizes } }
            : {}),
          ...(z.level === undefined || z.until ? {} : { level: z.level }),
        });
      }
      // "While Poisoned in this way": nothing for whoever is immune to it.
      const has = conditionsOf(ctx, t);
      const idles = z.on_fail.includes("no_actions") && z.conditions.every((x) => has.has(x));
      if (idles && current()?.id === t.id) {
        t.used.action = true;
        t.used.bonus_action = true;
        notes.push(message("zone.no_actions", { name: t.name }));
      }
      const spell = z.on_fail.includes("lose_concentration") ? concentrationOf(t) : null;
      if (spell) {
        notes.push(message("zone.lose_concentration", { name: t.name, spell, label: z.label }));
        if (t.monster !== null) t.concentration = null;
        else play(t, { type: "set_concentration", spell: null });
      }
    }
    // "The guardian vanishes when it has dealt a total of 60 damage" (p. 137).
    if (z.pool !== undefined && z.pool <= 0) endZone(z, message("why.spent"));
  };
  /** In a Globe of Invulnerability or an Antimagic Field that keeps this area's magic off it. */
  const shieldedFrom = (z: Zone, t: EncounterCombatant): boolean =>
    z.level !== undefined &&
    !!highest.shielded(
      e.combatants.find((x) => x.id === z.by),
      t,
      z.level,
    );
  /** A zone's damage without a save (Wall of Fire), rolled once, each creature once per turn. */
  const zoneDamage = (z: Zone, ids: readonly string[], why: Message): void => {
    const who = ids
      .map(find)
      .filter(
        (t) =>
          !z.unaffected.includes(t.id) &&
          !outOfFight(ctx, t) &&
          !shieldedFrom(z, t) &&
          (!z.only_types || z.only_types.includes(creatureTypeOf(ctx, t).toLowerCase())) &&
          !(z.once_per_turn && z.saved.includes(t.id)),
      );
    if (!who.length) return;
    const rolled = rollDamage(z.damage, { rng });
    const instances = rolled.parts.map((p) => ({ amount: p.total, type: p.type }));
    for (const t of who) {
      z.saved.push(t.id);
      notes.push(
        message("zone.damage", { label: z.label, name: t.name, why, dealt: dealtMsg(instances) }),
      );
      applyZone(z, t, [{ type: "damage", instances }]);
    }
  };
  /** Damage for every 5 feet moved into or within zones that deal it (Spike Growth). */
  const zoneMoveDamage = (c: EncounterCombatant, steps: Map<string, number>): void => {
    for (const z of [...e.zones]) {
      const n = steps.get(z.id) ?? 0;
      if (!n || z.unaffected.includes(c.id) || outOfFight(ctx, c)) continue;
      const parts = z.damage.map((d) => {
        if (!d.dice) return { ...d, bonus: d.bonus * n };
        const { count, sides } = parseDiceExpression(d.dice);
        return { ...d, dice: `${count * n}d${sides}`, bonus: d.bonus * n };
      });
      becauseOf(rng, z.by, z.label, () => {
        const rolled = rollDamage(parts, { rng });
        const instances = rolled.parts.map((p) => ({ amount: p.total, type: p.type }));
        const told = { label: z.label, name: c.name, feet: n * 5, dealt: dealtMsg(instances) };
        notes.push(message("zone.move_damage", told));
        applyZone(z, c, [{ type: "damage", instances }]);
      });
    }
  };
  /** Who is in each zone now, to find who enters one after a move. */
  const zoneOccupants = (): Map<string, Set<string>> =>
    new Map(e.zones.map((z) => [z.id, new Set(inEntrance(z))]));
  /** Who is where entering the zone counts: in the wall itself, for a Wall of Fire. */
  const inEntrance = (z: Zone): string[] => inZone(z, zoneEntrance(e, ctx, z));
  /** Creatures now in a zone that weren't before (they entered it, or it moved onto them) save. */
  const zoneEntries = (before: Map<string, Set<string>>, mover?: string): void => {
    for (const z of [...e.zones]) {
      // Antilife Shell: "If you move so that an affected creature is forced to pass through the
      // barrier, the spell ends."
      if (z.by === mover && spellOf(ctx, z)?.zone?.bars_except) {
        const had = before.get(z.id) ?? new Set<string>();
        const has = new Set(inEntrance(z));
        const passed = e.combatants.find(
          (x) => had.has(x.id) !== has.has(x.id) && isBarred(ctx, z, x),
        );
        if (passed) {
          const why = message("why.forced_through", { name: passed.name });
          endZone(z, why);
          stopConcentrating(find(z.by), z.label, why);
          continue;
        }
      }
      if (!z.triggers.includes("enter")) continue;
      const was = before.get(z.id) ?? new Set<string>();
      const entered = inEntrance(z).filter((id) => !was.has(id));
      if (entered.length)
        zoneSave(z, entered, message("why.enters_zone", { count: entered.length }));
    }
  };
  /** Zones with this trigger that `c` is in make it save. */
  const zoneTurn = (c: EncounterCombatant, at: "start_turn" | "end_turn"): void => {
    // Hunger of Hadar (P35): "Any creature that starts its turn in the area takes 2d6 cold damage."
    for (const z of e.zones.filter((x) => at === "start_turn" && x.starts)) {
      if (!z.starts || z.unaffected.includes(c.id) || !inZone(z).includes(c.id)) continue;
      const by = e.combatants.find((x) => x.id === z.by);
      const { starts } = z;
      becauseOf(rng, z.by, z.label, () => {
        const rolled = rollDamage([{ ...starts, bonus: 0 }], { rng });
        const instances = rolled.parts.map((p) => ({ amount: p.total, type: p.type }));
        const told = { label: z.label, name: c.name, dealt: dealtMsg(instances) };
        notes.push(message("effect.turn_damage", told));
        applyZone(z, c, [{ type: "damage", instances }]);
        if (by) hexed(by, c, []);
      });
    }
    for (const z of [...e.zones]) {
      if (!z.triggers.includes(at) || !inZone(z).includes(c.id)) continue;
      zoneSave(z, [c.id], message(at === "start_turn" ? "why.starts_turn_in" : "why.ends_turn_in"));
    }
  };
  const endZone = (z: Zone, why: Message): void => {
    e.zones = e.zones.filter((x) => x.id !== z.id);
    notes.push(message("zone.ends", { label: z.label, why }));
    highest.zoneEnds(z);
  };
  /** The creatures in an Emanation of `size` feet around `c` (not `c`), by position. */
  const emanationAround = (c: EncounterCombatant, size: number): EncounterCombatant[] | null => {
    if (!c.position) return null;
    const squares = areaSquares(
      { shape: "emanation", size, width: 5 },
      { position: c.position, size: spaceOf(ctx, c) },
      {},
    );
    return e.combatants.filter(
      (x) =>
        x.id !== c.id &&
        x.position &&
        !outOfFight(ctx, x) &&
        isBuried(x) === isBuried(c) &&
        inArea(squares, { position: x.position, size: spaceOf(ctx, x) }),
    );
  };
  /** A monster's trait that saves when it dies (Death Burst, Death Throes), around its space. */
  const deathBurst = (c: EncounterCombatant): void => {
    burst(
      c,
      monsterDef(ctx, c).traits.find((t) => t.trigger === "death" && t.save?.area),
    );
    dim(c);
  };
  /** What its death takes from those who are attuned to it, on either side (`dims`; P38). */
  const dim = (c: EncounterCombatant): void => {
    const trait = traitWith(defOf(ctx, c), "dims");
    if (!trait) return;
    const { feet, ability, rounds } = trait.dims;
    for (const t of e.combatants) {
      if (t.id === c.id || outOfFight(ctx, t) || !traitWith(defOf(ctx, t), "attuned")) continue;
      if ((feetApart(ctx, c, t) ?? 0) > feet) continue;
      const list = [
        {
          modifier: ModifierSchema.parse({ locks: ability }),
          ends: { at: "start" as const, of: t.id, count: rounds, skip_current: false },
        },
        {
          modifier: ModifierSchema.parse({ rolls: ["attack"], mode: "disadvantage" }),
          ends: nextTurnOf(t),
        },
      ];
      addModifiers(t, c.id, trait.name, list, false);
      notes.push(message("trait.dims", { trait: trait.name, name: t.name, ability }));
    }
  };
  /** A trait's saving throw for everyone around it. */
  const burst = (c: EncounterCombatant, trait: MonsterAction | undefined): void => {
    const save = trait?.save;
    if (!trait || !save?.area) return;
    const around = emanationAround(c, save.area.size);
    if (!around) {
      notes.push(
        message("trait.burst_unplaced", {
          trait: trait.name,
          feet: save.area.size,
          name: c.name,
          ability: abilityMsg(save.ability),
          dc: save.dc,
        }),
      );
      return;
    }
    notes.push(
      message("trait.burst", {
        trait: trait.name,
        name: c.name,
        ability: abilityMsg(save.ability),
        dc: save.dc,
      }),
    );
    if (!around.length) return;
    const parts = save.damage.map((d) => ({ dice: d.dice, bonus: d.bonus, type: d.type }));
    const views = around.map((x) => encounterCombatant(e, x.id, ctx));
    const r = saveAgainst(
      {
        ability: save.ability,
        dc: save.dc,
        on_success: save.on_success,
        conditions: save.conditions,
      },
      parts,
      views,
      { rng, decide },
    );
    for (const hit of r.targets) {
      const t = around[hit.target] as EncounterCombatant;
      spendLegendaryResistance(t, hit.save);
      notes.push(targetNote(t.name, hit));
      applyTo(t, hit.actions);
    }
  };
  /** A monster's damage aura at the end of its turn (Fire Aura), to the creatures around it. */
  const auraDamage = (c: EncounterCombatant): void => {
    if (c.monster === null || c.defeated) return;
    for (const trait of monsterDef(ctx, c).traits) {
      const aura = trait.aura;
      if (!aura) continue;
      if (aura.not_incapacitated && conditionsOf(ctx, c).has("incapacitated")) continue;
      const around = emanationAround(c, aura.size);
      const dice = aura.damage.map((d) => ({ dice: d.dice, bonus: d.bonus, type: d.type }));
      if (!around) {
        notes.push(
          message("trait.aura_unplaced", {
            trait: trait.name,
            feet: aura.size,
            name: c.name,
            dice: formatDamage(dice),
            type: aura.damage[0]?.type ?? "",
          }),
        );
        continue;
      }
      // "each creature of the azer's choice": its enemies, unless the caller says otherwise.
      const who = aura.choice ? around.filter((x) => !alliesOf(e, x.id, c)) : around;
      if (!who.length) continue;
      const rolled = rollDamage(dice, { rng });
      const instances = rolled.parts.map((p) => ({ amount: p.total, type: p.type }));
      for (const t of who) {
        notes.push(
          message("trait.aura_damage", {
            trait: trait.name,
            name: t.name,
            dealt: dealtMsg(instances),
          }),
        );
        applyTo(t, [{ type: "damage", instances }]);
        if (aura.effects) special.apply(c, t, aura.effects, { label: trait.name });
      }
    }
  };
  /** Regeneration at the start of its turn: Hit Points back, or death at 0 if it can't. */
  const regenerate = (c: EncounterCombatant): void => {
    if (c.monster === null || c.defeated) return;
    const def = monsterDef(ctx, c);
    const regen = def.traits.find((t) => t.regeneration);
    if (!regen?.regeneration) return;
    const max = maxOf(ctx, c);
    const hp = c.hp ?? max;
    if (hp === 0 && regen.regeneration.needs_life) return;
    if (c.regeneration_blocked) {
      c.regeneration_blocked = false;
      if (hp === 0) {
        c.defeated = true;
        notes.push(message("regeneration.dies", { name: c.name }));
        deathBurst(c);
      } else notes.push(message("regeneration.blocked", { name: c.name, trait: regen.name }));
      return;
    }
    if (hp >= max) return;
    c.hp = Math.min(max, hp + regen.regeneration.amount);
    regrowLimbs(c);
    if (hp === 0) c.conditions = c.conditions.filter((x) => x !== "unconscious");
    notes.push(
      message("regeneration.heals", { name: c.name, amount: c.hp - hp, trait: regen.name }),
    );
  };
  /** The end of `c`'s turn: effects, and toggles that weren't extended (Rage). */
  /** Phantasms: "The spell ends early if the cloaker starts or ends its turn in Bright Light" (P32). */
  const shunsLight = (c: EncounterCombatant): void => {
    if (c.monster === null || lightOn(ctx, c) !== "bright") return;
    const def = monsterDef(ctx, c);
    for (const { casts } of [...def.actions, ...def.bonus_actions]) {
      if (!casts?.shuns_light) continue;
      for (const { spell: id } of casts.spells) {
        const spell = lookup(ctx.catalog.spells, id)?.name;
        const over = e.marks.filter((m) => m.on === c.id && m.by === c.id && m.label === spell);
        if (!spell || !over.length) continue;
        e.marks = e.marks.filter((m) => !over.includes(m));
        modifiersEnd(over);
        notes.push(message("monster.light_ends", { name: c.name, spell }));
      }
    }
  };
  const endTurn = (c: EncounterCombatant): void => {
    shunsLight(c);
    // Stealth Attack: "this attack doesn't end that condition on you if you end the turn behind
    // Three-Quarters Cover or Total Cover" (Supreme Sneak, SRD p. 64; our addition).
    if (c.sneaking) {
      const safe = e.combatants.every((x) => {
        if (alliesOf(e, x.id, c) || x.id === c.id || outOfFight(ctx, x)) return true;
        if (!x.position || !c.position) return false;
        return ["three_quarters", "total"].includes(coverBetween(e, ctx, x, c).degree);
      });
      if (!safe) unhide(c, message("why.attack_roll"));
    }
    auraDamage(c);
    ownTurnAuras(c, "end");
    special.harmTurn(c, "end");
    special.suffocate(c);
    traitsAtTurnEnd(c);
    zoneTurn(c, "end_turn");
    blinksOut(c);
    subclasses.turnEnds(c);
    // "At the end of each of its turns … repeats the save, ending the effect on itself on a success."
    repeatSaves(
      c,
      e.effects.filter(
        (x) =>
          x.target === c.id &&
          x.repeat_save &&
          (!x.repeat_save.too_soon || x.festers) &&
          !x.repeat_save.on_damage_only &&
          !x.repeat_save.starts &&
          !x.action_save &&
          !x.plain_on_damage,
      ),
    );
    // "or until it ends its turn with the nalfeshnee out of line of sight" (P31).
    for (const x of e.effects.filter(
      (y) => y.target === c.id && y.ends_on.includes("out_of_sight"),
    )) {
      const by = e.combatants.find((y) => y.id === x.source);
      if (by && !seesSpace(e, ctx, c, by)) endEffect(x, message("why.out_of_sight"));
    }
    repeatMarkSaves(c);
    // "a save at the end of its first turn under the curse can't end it": it isn't rolled.
    for (const x of e.effects) {
      if (x.target !== c.id || !x.repeat_save?.too_soon) continue;
      x.repeat_save = { ability: x.repeat_save.ability, dc: x.repeat_save.dc };
    }
    crownFades(c);
    highest.turnEnds(c);
    tick(c, "end");
    turnDamage(c);
    // "If you somehow end a turn in a space with another creature, you have the Prone condition …
    // unless you are Tiny or are of a larger size than the other creature."
    const under = c.position ? spaceTaken(c, { ...c.position, altitude: c.altitude }) : undefined;
    const rank = (x: EncounterCombatant) => SIZES.indexOf(sizeOf(ctx, x) ?? "medium");
    if (under && rank(c) > 0 && rank(c) <= rank(under) && !conditionsOf(ctx, c).has("prone")) {
      applyTo(c, [{ type: "add_condition", condition: "prone" }]);
      notes.push(message("move.shares_space", { name: c.name }));
    }
    if (c.character !== null) {
      const ref = characterRef(ctx, c);
      const sheet = computePlaySheet(ref.build, ref.state, ctx.catalog);
      for (const t of sheet.toggles) {
        if (t.active && t.extends_each_turn && !c.extended && !c.toggled_on.includes(t.key)) {
          notes.push(message("toggle.not_extended", { toggle: t.name }));
          play(c, { type: "deactivate", key: t.key });
        }
      }
    }
    c.toggled_on = [];
    c.extended = false;
    c.disengaged = false;
    c.light_attacks = [];
    c.nick_used = false;
    c.light_extra_used = false;
    c.surged = false;
    c.granted_attacks = null;
    c.hits = [];
    delete c.banded;
    c.last_hit = null;
    c.features_used = [];
    delete c.monk_hits;
    delete c.pact_hits;
    delete c.pact_extra;
    delete c.steady;
    delete c.long_jumps;
    delete c.carries;
    delete c.fleet;
    delete c.blinks;
    delete c.sneaking;
  };
  /** Blink (p. 113): "Roll 1d6 at the end of each of your turns … On a roll of 4–6, you vanish". */
  const blinksOut = (c: EncounterCombatant): void => {
    const mark = e.marks.find((m) => m.on === c.id && m.modifier?.blinks);
    if (!mark || c.away || outOfFight(ctx, c) || encounterCombatant(e, c.id, ctx).hp === 0) return;
    const d6 = rng.int(1, 6);
    rng.note?.({ kind: "chance", by: c.id, dice: [d6], total: d6, why: mark.label });
    notes.push(message("blink.roll", { name: c.name, label: mark.label, roll: d6 }));
    if (d6 >= 4) sendAway(c, c, mark.label);
  };
  /** Cloudkill (p. 116): "The Sphere moves 10 feet away from you at the start of each of your turns." */
  const drift = (c: EncounterCombatant): void => {
    for (const z of e.zones.filter((x) => x.by === c.id && x.drifts)) {
      const { point } = z;
      if (!point || !c.position) continue;
      const half = spaceOf(ctx, c) / 2;
      const away = { x: point.x - (c.position.x + half), y: point.y - (c.position.y + half) };
      const length = Math.hypot(away.x, away.y);
      const squares = (z.drifts ?? 0) / 5;
      const along = length ? { x: away.x / length, y: away.y / length } : { x: 1, y: 0 };
      const before = zoneOccupants();
      z.point = {
        x: point.x + Math.round(along.x * squares),
        y: point.y + Math.round(along.y * squares),
      };
      notes.push(message("zone.drifts", { label: z.label, feet: z.drifts ?? 0 }));
      zoneEntries(before);
    }
  };
  /** Confusion's table (p. 117): "at the start of each of its turns to determine its behavior". */
  const confuse = (c: EncounterCombatant): void => {
    e.marks = e.marks.filter((m) => !(m.kind === "confused" && m.on === c.id));
    const mark = e.marks.find((m) => m.on === c.id && m.modifier?.confused);
    if (!mark || outOfFight(ctx, c)) return;
    if (mark.modifier?.no_bonus_actions) c.used.bonus_action = true;
    const d10 = rng.int(1, 10);
    const d4 = d10 === 1 ? rng.int(1, 4) : 0;
    const word =
      d10 === 1
        ? (["north", "east", "south", "west"][d4 - 1] as string)
        : d10 <= 6
          ? "nothing"
          : d10 <= 8
            ? "strike"
            : "free";
    // "one melee attack against a random creature within reach"
    const view = encounterCombatant(e, c.id, ctx);
    const reach = Math.max(
      0,
      ...view.attacks.map((a) => (a.kind === "melee" ? (a.reach ?? 5) : 0)),
    );
    const near = e.combatants.filter(
      (x) => x !== c && x.position && !outOfFight(ctx, x) && (feetApart(ctx, c, x) ?? 99) <= reach,
    );
    const whom = word === "strike" && near.length > 1 ? rng.int(1, near.length) : 1;
    const target = word === "strike" ? near[whom - 1] : undefined;
    const dice = d4 ? [d10, d4] : near.length > 1 && word === "strike" ? [d10, whom] : [d10];
    rng.note?.({ kind: "chance", by: c.id, dice, total: d10, why: mark.label });
    notes.push(message("confusion.roll", { name: c.name, label: mark.label, roll: d10 }));
    const ends = { at: "end" as const, of: c.id, count: 1, skip_current: false };
    e.marks.push({
      kind: "confused",
      label: mark.label,
      by: mark.by,
      on: c.id,
      ends,
      damage: null,
      concentration: true,
      word,
      ...(target ? { target: target.id } : {}),
    });
  };
  /**
   * Crown of Madness (P35): "The charmed target must use its action before moving on each of its turns
   * to make a melee attack against a creature other than itself that you mentally choose. The target
   * can act normally on its turn if you choose no creature or if none are within its reach."
   */
  const crowned = (c: EncounterCombatant): void => {
    const hold = e.effects.find(
      (x) => x.target === c.id && spellNamed(x.label)?.mechanics?.crowns === true,
    );
    const by = e.combatants.find((x) => x.id === hold?.source);
    if (!hold || !by || outOfFight(ctx, c) || conditionsOf(ctx, c).has("incapacitated")) return;
    const lines = encounterCombatant(e, c.id, ctx).attacks.filter((a) => a.kind === "melee");
    const reach = Math.max(0, ...lines.map((a) => a.reach ?? 5));
    const near = e.combatants.filter(
      (x) =>
        x !== c &&
        x.position &&
        !outOfFight(ctx, x) &&
        (feetApart(ctx, c, x) ?? 99) <= reach &&
        coverBetween(e, ctx, c, x).degree !== "total",
    );
    if (!near.length) return;
    const left = (x: EncounterCombatant) => encounterCombatant(e, x.id, ctx).hp;
    const mine = (x: EncounterCombatant) => Number(alliesOf(e, x.id, by) || x === by);
    near.sort((a, b) => mine(a) - mine(b) || left(a) - left(b));
    const options = near.map((x) => ({ id: x.id, label: x.name }));
    const question = message("decision.crown", { name: by.name, target: c.name });
    const view = encounterCombatant(e, by.id, ctx);
    const wise = !mine(near[0] as EncounterCombatant);
    const about = { moment: "turn_starts", by: c.id, target: null, feature: hold.label } as const;
    const t = near.find(
      (x) => x.id === pick(decision("crown", view, question, wise, { options, about })),
    );
    const d = t && (feetApart(ctx, c, t) ?? 0);
    const line = lines.find((a) => (a.reach ?? 5) >= (d ?? 0));
    if (!t || !line) return;
    notes.push(message("crown.strikes", { name: c.name, target: t.name, by: by.name }));
    c.used.action = true;
    const was = damager;
    damager = c;
    attackOn(c, t, line.name, {});
    damager = was;
  };
  /** "you must use your action to maintain control over the target, or the spell ends" (the same). */
  const crownFades = (c: EncounterCombatant): void => {
    const kept = e.marks.find(
      (m) => m.kind === "kept" && m.by === c.id && spellNamed(m.label)?.mechanics?.crowns === true,
    );
    if (!kept?.kept || kept.kept.round === e.round) return;
    notes.push(message("crown.fades", { name: c.name, label: kept.label }));
    stopConcentrating(c, kept.label);
  };
  /** What P24's spells do as their caster's turn starts. */
  const lateStarts = (c: EncounterCombatant): void => {
    // Summon Dragon without Concentration lasts for 1 minute.
    for (const x of e.combatants.filter((y) => y.summon?.by === c.id)) {
      if (x.summon?.rounds_left === undefined) continue;
      x.summon.rounds_left -= 1;
      if (x.summon.rounds_left <= 0) dismiss(x, message("why.duration_over"));
    }
    for (const z of e.zones.filter((x) => x.by === c.id)) {
      // Faithful Hound (p. 129): "At the start of each of your turns, the hound attempts to bite one
      // enemy within 5 feet of it", the one with the fewest Hit Points left.
      if (!z.bites) continue;
      const near = inZone(z)
        .map(find)
        .filter((x) => !alliesOf(e, x.id, c));
      const left = (x: EncounterCombatant) => encounterCombatant(e, x.id, ctx).hp;
      near.sort((a, b) => left(a) - left(b));
      if (near[0]) zoneSave(z, [near[0].id], message("why.bitten"));
    }
  };
  /** What P22's spells and features do at the start of a creature's turn. */
  const turnStarts = (c: EncounterCombatant): void => {
    subclasses.turnStarts(c);
    // Holy Nimbus: "Whenever an enemy starts its turn in the aura, that creature takes Radiant
    // damage equal to your Charisma modifier plus your Proficiency Bonus."
    for (const { by, nimbus, squares } of paladinAuras()) {
      if (nimbus === null || !squares || outOfFight(ctx, c)) continue;
      if (by === c || alliesOf(e, c.id, by) || !standsIn(squares, c)) continue;
      const instances = [{ amount: Math.max(0, nimbus), type: "radiant" }];
      const told = { label: "Holy Nimbus", name: c.name, dealt: dealtMsg(instances) };
      notes.push(message("effect.turn_damage", told));
      rng.note?.({ kind: "because", by: c.id, dice: [], why: "Holy Nimbus" });
      const before = damager;
      damager = by;
      applyTo(c, [{ type: "damage", instances }]);
      damager = before;
    }
    // Searing Smite (p. 160): "At the start of each of its turns until the spell ends, the target
    // takes 1d6 Fire damage and then makes a Constitution saving throw. … On a successful save,
    // the spell ends."
    for (const m of e.marks.filter((x) => x.kind === "burning" && x.on === c.id)) {
      if (!m.damage || !m.repeat_save || outOfFight(ctx, c) || !e.marks.includes(m)) continue;
      rng.note?.({ kind: "because", by: c.id, dice: [], why: m.label });
      const rolled = rollDamage([{ ...m.damage, bonus: 0 }], { rng });
      const instances = rolled.parts.map((p) => ({ amount: p.total, type: p.type }));
      const told = { label: m.label, name: c.name, dealt: dealtMsg(instances) };
      notes.push(message("effect.turn_damage", told));
      applyTo(c, [{ type: "damage", instances }]);
      if (outOfFight(ctx, c)) continue;
      const { ability, dc } = m.repeat_save;
      const save = against(spellSource(m.by, m.label), () =>
        rollSavingThrow(
          basking(m.label, warded(m.by, c, encounterCombatant(e, c.id, ctx)), c),
          ability,
          dc,
          {
            rng,
            decide,
            why: m.label,
          },
        ),
      );
      spendLegendaryResistance(c, save);
      const saved = { name: c.name, label: m.label, save: saveText(save) };
      notes.push(message("effect.repeat_save", saved));
      if (save.success) e.marks = e.marks.filter((x) => x !== m);
    }
    for (const { label, by, modifier: m } of modifiersOn(e, c.id)) {
      if (outOfFight(ctx, c)) return;
      // Heroism (p. 140): "gains Temporary Hit Points … at the start of each of its turns".
      if (typeof m.temp_hp === "number" && m.temp_hp > encounterCombatant(e, c.id, ctx).temp_hp) {
        applyTo(c, [{ type: "set_temp_hp", amount: m.temp_hp }]);
        notes.push(message("modifier.temp_hp", { label, name: c.name, amount: m.temp_hp }));
      }
      // Bestow Curse (p. 112): a Wisdom save "at the start of each of its turns or be forced to
      // take the Dodge action on that turn".
      const { forced_dodge: dodges } = m;
      if (typeof dodges !== "number" || conditionsOf(ctx, c).has("incapacitated")) continue;
      const source = e.combatants.find((x) => x.id === by);
      const view = encounterCombatant(e, c.id, ctx);
      const save = against(spellSource(by, label), () =>
        rollSavingThrow(source ? guarded(source, c, view) : view, "wis", dodges, {
          rng,
          decide,
          why: label,
        }),
      );
      spendLegendaryResistance(c, save);
      notes.push(message("effect.repeat_save", { name: c.name, label, save: saveText(save) }));
      if (save.success) continue;
      c.used.action = true;
      c.dodging = true;
      notes.push(message("modifier.forced_dodge", { label, name: c.name }));
    }
  };
  /** The start of `c`'s turn: effects, recharges; once-per-turn riders reset for everyone. */
  const startTurn = (c: EncounterCombatant): void => {
    starting = c.id;
    if (c.wronged) c.wronged = { now: [], before: c.wronged.now };
    // Blink: "You return to the other plane at the start of your next turn".
    const jar = e.marks.some((m) => m.kind === "kept" && m.on === c.id && m.label === "Magic Jar");
    if (c.away && c.away.by === c.id && !jar) comeBack(c, false);
    // Fire Form: "The first time it enters a creature's space on a turn". Reactive: "one Reaction
    // on every turn of combat".
    for (const x of e.combatants) {
      delete x.entered;
      // What can be done "once per turn when you hit" is for a hit of this turn: one from an
      // Opportunity Attack on someone else's turn doesn't count for the next.
      x.hits = [];
      x.features_used = [];
      delete x.monk_hits;
      delete x.pact_hits;
      if (x.used.reaction && traitWith(defOf(ctx, x), "reactive")) x.used.reaction = false;
      // "Two Reactions a round, one a turn" (P38).
      if (x.id === c.id) delete x.more_reactions;
      const more = traitWith(defOf(ctx, x), "more_reactions")?.more_reactions ?? 0;
      if (x.used.reaction && (x.more_reactions ?? 0) < more) {
        x.more_reactions = (x.more_reactions ?? 0) + 1;
        x.used.reaction = false;
      }
    }
    delete c.seen_through;
    if (isUnderwater(ctx, c)) douse(c);
    shunsLight(c);
    itemToggles(c);
    regenerate(c);
    delete c.aimed;
    for (const m of e.marks) delete m.spent;
    lendAuras();
    const lasting = modifiersOn(e, c.id);
    // Aura of Life (p. 111): "If an ally with 0 Hit Points starts its turn in the aura, that ally
    // regains 1 Hit Point."
    const back = lasting.find(({ modifier: m }) => m.revives);
    if (back && !outOfFight(ctx, c) && encounterCombatant(e, c.id, ctx).hp === 0) {
      applyTo(c, [{ type: "heal", amount: back.modifier.revives as number }]);
      notes.push(message("aura.revives", { name: c.name, label: back.label }));
    }
    // A dying character makes a Death Saving Throw at the start of its turn (SRD).
    if (c.character !== null) {
      const ref = characterRef(ctx, c);
      const sheet = computePlaySheet(ref.build, ref.state, ctx.catalog);
      const play = sheet.play;
      // Heroic Rally (Survivor): "At the start of each of your turns, you regain Hit Points equal
      // to 5 plus your Constitution modifier if you are Bloodied and have at least 1 Hit Point."
      const hp = play.hp.current;
      // Heroic Warrior (Champion, SRD p. 49; our addition): "During combat, you can give yourself
      // Heroic Inspiration whenever you start your turn without it."
      if (sheet.rules.includes("heroic_warrior") && !play.heroic_inspiration) {
        applyTo(c, [{ type: "set_inspiration", value: true }]);
        notes.push(message("feature.heroic_warrior", { name: c.name }));
      }
      if (sheet.rules.includes("heroic_rally") && hp >= 1 && hp <= Math.floor(play.hp.max / 2)) {
        const amount = 5 + sheet.modifiers.con;
        applyTo(c, [{ type: "heal", amount }]);
        notes.push(message("feature.heroic_rally", { name: c.name, amount }));
      }
      // Searing Vengeance of the Celestial Patron comes before that save (our addition).
      if (play.dying && settings.auto_death_saves && subclasses.sears(c)) {
        // It is up again, and needs none.
      } else if (play.dying && settings.auto_death_saves) {
        // A Death Saving Throw is a saving throw, so Bless and Bane count (SRD "Death Saving Throws").
        const { rules, proficiency_bonus } = sheet;
        const own = deathSaveModifiers(rules, proficiency_bonus, ref.state.exhaustion);
        // Beacon of Hope (p. 112): Advantage on Death Saving Throws.
        const advantage = lasting.some(({ modifier: m }) => m.death_saves);
        const lent = lasting.map(({ modifier: m }) => m.death_save_bonus ?? 0);
        const how = { rng, decide, advantage, lent: lent.reduce((sum, x) => sum + x, 0) };
        const { d20, dice, bonus } = rollDeathSave(encounterCombatant(e, c.id, ctx), own, how);
        const added = bonus ? { bonus } : {};
        applyTo(c, [{ type: "death_save", roll: d20, dice, ...added }]);
      } else if (play.dying) notes.push(message("turn.death_save", { name: c.name }));
    }
    for (const x of e.combatants) {
      x.riders_used = [];
      // "You can make this extra attack only once per turn", and that is anyone's turn (Cleave, p. 90).
      x.cleave = null;
      x.cleave_used = false;
      // What the Hunter's features remember of one turn.
      delete x.horde;
      delete x.attacked_ids;
      delete x.prey;
      delete x.hit_by;
      delete x.braced;
      x.last_hit = null; // such as the hit of an Opportunity Attack
      x.cast_this_turn = { slot: false, leveled: false, quickened: false };
    }
    // "Only once per turn": every creature's turn is a new one.
    for (const z of e.zones) {
      z.saved = [];
      delete z.fresh;
    }
    // Toggles that last until the start of your next turn (Reckless Attack) end; those with a
    // duration (Rage's 10 minutes) count it down.
    if (c.character !== null) {
      const ref = characterRef(ctx, c);
      for (const t of computePlaySheet(ref.build, ref.state, ctx.catalog).toggles) {
        if (!t.active) {
          delete c.toggle_rounds[t.key];
          continue;
        }
        if (t.ends_at_turn_start) {
          notes.push(message("toggle.turn_start", { toggle: t.name, name: c.name }));
          play(c, { type: "deactivate", key: t.key });
          continue;
        }
        const left = c.toggle_rounds[t.key];
        if (left === undefined || c.toggled_on.includes(t.key)) continue;
        if (left <= 1) {
          delete c.toggle_rounds[t.key];
          notes.push(message("toggle.duration_over", { toggle: t.name }));
          play(c, { type: "deactivate", key: t.key });
        } else c.toggle_rounds[t.key] = left - 1;
      }
    }
    // A readied action lasts until the start of its next turn; a held spell is lost.
    if (c.readied) {
      const spell = c.readied.held ? c.readied.action : null;
      if (!c.readied.made) notes.push(message("readied.lost", { name: c.name }));
      c.readied = null;
      if (spell?.type === "cast") stopHolding(c, spell.spell);
    }
    // Dodge lasts, and Help can be used, until the start of the creature's next turn.
    c.dodging = false;
    e.helps = e.helps.filter((h) => h.by !== c.id);
    // Legendary action uses come back at the start of the monster's turn.
    c.legendary_used = 0;
    c.legendary_taken = [];
    delete c.free_metamagic;
    tick(c, "start");
    lendAuras();
    drift(c);
    // Conjure Elemental's save as a turn starts is for whoever it holds already, and whoever gets
    // free with it isn't seized again at the start of the same turn.
    const seized = e.effects.filter((x) => x.target === c.id && x.repeat_save?.starts);
    zoneTurn(c, "start_turn");
    delete c.head_reactions;
    special.harmTurn(c, "start");
    turnAuras(c);
    gazes(c);
    traitsAtTurnStart(c);
    ownTurnAuras(c, "start");
    repeatSaves(c, seized);
    lateStarts(c);
    highest.turnStarts(c);
    turnStarts(c);
    confuse(c);
    crowned(c);
    // Phantasmal Force: "On each of your turns, such a phantasm can deal 2d8 Psychic damage".
    for (const m of e.marks.filter((x) => x.kind === "phantasm" && x.by === c.id)) {
      if (concentrationOf(c) === m.label) markDamage(m);
    }
    sparks(c);
    // Ensnaring Strike: damage at the start of each of its turns while it's held.
    for (const effect of e.effects.filter((x) => x.target === c.id && x.turn_damage)) {
      if (!effect.turn_damage || outOfFight(ctx, c)) continue;
      rng.note?.({ kind: "because", by: c.id, dice: [], why: effect.label });
      const rolled = rollDamage([{ ...effect.turn_damage, bonus: 0 }], { rng });
      const instances = rolled.parts.map((p) => ({ amount: p.total, type: p.type }));
      const told = { label: effect.label, name: c.name, dealt: dealtMsg(instances) };
      notes.push(message("effect.turn_damage", told));
      applyTo(c, [{ type: "damage", instances }]);
    }
    const def = c.expended.length ? statBlockOf(ctx, c) : null;
    if (def) {
      const all = [
        ...def.actions,
        ...def.bonus_actions,
        ...def.reactions,
        ...def.legendary_actions,
      ];
      for (const name of [...c.expended]) {
        // Something of another form it had: it waits.
        if (!all.some((a) => a.name === name)) continue;
        const min = Number(
          /^(\d)/.exec(all.find((a) => a.name === name)?.recharge ?? "")?.[1] ?? 7,
        );
        const d6 = rng.int(1, 6);
        rng.note?.({ kind: "recharge", by: c.id, dice: [d6], total: d6, why: name });
        if (d6 >= min) {
          c.expended = c.expended.filter((x) => x !== name);
          notes.push(message("recharge.yes", { name: c.name, action: name, roll: d6 }));
        } else notes.push(message("recharge.no", { name: c.name, action: name, roll: d6 }));
      }
    }
    starting = null;
  };
  /** A monster's save turned into a success by Legendary Resistance: one use spent. */
  /** A Bardic Inspiration die added to a roll is gone. */
  const useInspiration = (c: EncounterCombatant, rolled: number | null | undefined): void => {
    if (rolled === null || rolled === undefined || !c.inspiration) return;
    notes.push(message("inspiration.used", { name: c.name, roll: rolled }));
    c.inspiration = null;
  };
  const spendLegendaryResistance = (c: EncounterCombatant, save: SaveResult | null): void => {
    // Staggering Blow's Disadvantage is on the next saving throw only.
    if (save) e.marks = e.marks.filter((m) => !(m.kind === "staggered" && m.on === c.id));
    if (save?.indomitable && c.character !== null) {
      const ref = characterRef(ctx, c);
      const use = computePlaySheet(ref.build, ref.state, ctx.catalog).play.uses.find((u) =>
        u.key.endsWith(":indomitable"),
      );
      if (use) play(c, { type: "use", key: use.key });
      notes.push(message("indomitable.used", { name: c.name }));
    }
    if (save?.rewritten) {
      c.used.reaction = true;
      notes.push(
        message("subclass.uses", { name: c.name, feature: "Living Legend", target: "none" }),
      );
    }
    if (save?.resisted) {
      const staff = reactPower(c, "resist_enchantment");
      if (staff) {
        payPower(c, staff.instance.id, staff.power.id, 0);
        tellItem(c, staff.item.name, "turns the failed save into a success");
      }
      notes.push(message("item.power", { name: c.name, power: "Resist Enchantment" }));
    }
    if (save?.refocused) {
      c.refocused = true;
      notes.push(
        message("subclass.uses", { name: c.name, feature: "Fanatical Focus", target: "none" }),
      );
    }
    if (save?.evaded) {
      const ring = carrierOf(ctx, c).inventory.find(
        (x) =>
          powerCharges(c, x.id) > 0 &&
          lookup(ctx.catalog.magic_items, x.item)?.grants.rules.includes("evasion_charges"),
      );
      if (ring) payPower(c, ring.id, undefined, 1);
      c.used.reaction = true;
      notes.push(message("item.power", { name: c.name, power: "Ring of Evasion" }));
    }
    useInspiration(c, save?.inspiration);
    if (!save?.legendary_resistance || c.monster === null) return;
    c.legendary_resistance_used += 1;
    const def = monsterDef(ctx, c);
    const max = def.legendary_resistance
      ? c.in_lair && def.legendary_resistance.in_lair !== null
        ? def.legendary_resistance.in_lair
        : def.legendary_resistance.uses
      : 0;
    const left = Math.max(0, max - c.legendary_resistance_used);
    notes.push(message("legendary_resistance.used", { name: c.name, left }));
    if (def.legendary_resistance?.hp) spendLife(c, "Legendary Resistance", def.legendary_resistance.hp);
  };
  /** Hit Points that a use of something costs it, which can kill it (Dying Elder Dragon; P38). */
  const spendLife = (c: EncounterCombatant, label: string, amount: number): void => {
    if (outOfFight(ctx, c)) return;
    notes.push(message("monster.spends_life", { name: c.name, label, amount }));
    const { hp } = encounterCombatant(e, c.id, ctx);
    rng.note?.({ kind: "because", by: c.id, dice: [], why: label });
    // It pays with its own Hit Points, which Temporary Hit Points don't do for it.
    if (hp <= amount) {
      c.temp_hp = 0;
      applyTo(c, [{ type: "damage", instances: [{ amount, type: null }] }]);
    } else if (c.hp !== null) c.hp -= amount;
    else c.hp = hp - amount;
  };
  /** Put `c` on a square; another creature's space can't be the end of a move. */
  const occupy = (c: EncounterCombatant, to: AirPoint): void => {
    const size = spaceOf(ctx, c);
    const blocked = new Set(e.map.blocked.map(squareKey));
    for (let dx = 0; dx < size; dx++) {
      for (let dy = 0; dy < size; dy++) {
        if (blocked.has(`${to.x + dx},${to.y + dy}`))
          fail(message("refusal.square_blocked", { x: to.x + dx, y: to.y + dy }));
      }
    }
    const why = ctx.grid?.standBlocked(to, size, { ...bodyOf(defOf(ctx, c)), flows: false });
    if (why) fail(message("refusal.cant_move", { name: c.name, x: to.x, y: to.y, why }));
    const taken = spaceTaken(c, to);
    if (taken) fail(message("refusal.space", { taken: taken.name }));
    putAt(c, to);
  };
  /** Who goes where `c` goes by the effect `x`: whom it swallowed, or what hangs on to it (P31). */
  const carriedBy = (c: EncounterCombatant, x: EncounterEffect): EncounterCombatant | undefined => {
    if (!x.place) return undefined;
    const id = hangsOn(x) ? x.target === c.id && x.source : x.source === c.id && x.target;
    return id ? e.combatants.find((y) => y.id === id) : undefined;
  };
  /**
   * Where `t`, which shares the space of `c`, is in it: over the same corner, or shifted as far as it
   * takes to keep out of a third creature's space. `kept` is the place it would like to keep. When
   * there is no such place, it stays right beside `c`.
   */
  const placeWith = (
    c: EncounterCombatant,
    t: EncounterCombatant,
    place: EncounterEffect["place"],
    kept?: GridPoint,
  ): GridPoint => {
    const at = c.position as GridPoint;
    // Nobody can be in its way there.
    if (place === "inside" || place === "possessing" || !t.position) return at;
    const [size, own] = [spaceOf(ctx, c), spaceOf(ctx, t)];
    const blocked = new Set(e.map.blocked.map(squareKey));
    const free = (p: GridPoint, besides: readonly string[]) =>
      !ctx.grid?.standBlocked({ ...p, altitude: c.altitude }, own) &&
      !spaceKeys(p, own).some((sq) => blocked.has(sq)) &&
      !spaceTakenBy(e, ctx, t, { ...p, altitude: c.altitude }, besides);
    const spots: GridPoint[] = [];
    for (let dx = 1 - own; dx < size; dx++)
      for (let dy = 1 - own; dy < size; dy++) spots.push({ x: at.x + dx, y: at.y + dy });
    const far = (p: GridPoint) => Math.hypot(p.x - at.x, p.y - at.y);
    spots.sort((a, b) => far(a) - far(b));
    if (kept && gridDistance(at, size, kept, own) === 0) spots.unshift(kept);
    // Its steed or rider is there too, and so are others that `c` carries, if need be.
    const pair = e.combatants.filter((x) => x.id === c.rides || x.rides === c.id).map((x) => x.id);
    const fellows = e.effects.flatMap((x) => carriedBy(c, x)?.id ?? []);
    const within =
      spots.find((p) => free(p, pair)) ?? spots.find((p) => free(p, [...pair, ...fellows]));
    if (within) return within;
    const beside = gridDistance(at, size, t.position, own) <= 5 && free(t.position, []);
    return (beside ? t.position : special.nearestSpace(t, c, 5)) ?? at;
  };
  /** Whom it swallowed, and what hangs on to it, come along from where `c` was (P31). */
  const carryAlong = (c: EncounterCombatant, from: GridPoint | null): void => {
    const at = c.position;
    if (!at) return;
    for (const x of e.effects) {
      const other = carriedBy(c, x);
      if (!other?.position) continue;
      const { x: ox, y: oy } = other.position;
      const kept = from ? { x: ox + at.x - from.x, y: oy + at.y - from.y } : undefined;
      const to = placeWith(c, other, x.place, kept);
      if (ox === to.x && oy === to.y && other.altitude === c.altitude) continue;
      putAt(other, { x: to.x, y: to.y, altitude: c.altitude });
    }
  };
  const putAt = (c: EncounterCombatant, to: AirPoint): void => {
    const from = c.position;
    c.position = { x: to.x, y: to.y };
    c.altitude = to.altitude ?? 0;
    carryAlong(c, from);
    // Find Steed: the two stay together (P22).
    const steed = c.rides ? e.combatants.find((x) => x.id === c.rides) : undefined;
    if (steed) {
      steed.position = { ...c.position };
      steed.altitude = c.altitude;
    }
    lendAuras();
    if (isUnderwater(ctx, c)) douse(c);
  };
  /**
   * Moves `t` up to `feet` feet straight away from `from` (or toward it), square by square, until
   * something is in the way. It isn't its own movement: no cost, and nothing is provoked. Ground
   * that rises stops it like a wall, unless the caller's grid says otherwise. Returns the feet.
   */
  const displace = (
    t: EncounterCombatant,
    from: EncounterCombatant,
    feet: number,
    way: "push" | "pull" = "push",
    /** The direction it's pushed in, if not straight away from `from` (Gust of Wind). */
    along?: { x: number; y: number },
  ): number | null => {
    if (!t.position || !from.position) return null;
    // Not to Be Moved (P38): against her will nothing moves her.
    if (t.side !== from.side && traitWith(defOf(ctx, t), "immovable")) return 0;
    if (t !== from && standsGuard(ctx, t)) return 0;
    const size = spaceOf(ctx, t);
    const start = { ...t.position };
    const middle = (c: EncounterCombatant) => {
      const half = spaceOf(ctx, c) / 2;
      const { x, y } = c.position as GridPoint;
      return { x: x + half, y: y + half };
    };
    const [a, b] = [middle(from), middle(t)];
    const sign = way === "push" ? 1 : -1;
    const [dx, dy] = along ? [along.x, along.y] : [(b.x - a.x) * sign, (b.y - a.y) * sign];
    const longest = Math.max(Math.abs(dx), Math.abs(dy));
    if (longest === 0) return 0;
    let moved = 0;
    let before = zoneOccupants();
    const zoneSteps = new Map<string, number>();
    for (let i = 1; i <= Math.floor(feet / 5); i++) {
      // The square on the straight line; a half rounds away from where it started.
      const off = (d: number) => Math.sign(d) * Math.floor((Math.abs(d) * i) / longest + 0.5);
      const at = t.position as GridPoint;
      const to: AirPoint = { x: start.x + off(dx), y: start.y + off(dy), altitude: t.altitude };
      // The bars of a Forcecage hold whoever is pushed against them.
      const caged = e.zones.some((z) => {
        const squares = z.unique === "forcecage" && !z.breached ? zoneSquares(z) : null;
        const within = (p: GridPoint) => spaceKeys(p, size).filter((sq) => squares?.has(sq)).length;
        return !!squares && within(at) !== within(to);
      });
      if (caged) break;
      const terrain = terrainOf(e, ctx, t, t.altitude);
      const here: AirPoint = { ...at, altitude: t.altitude };
      if (stepBlocked(terrain, here, to, size) || spaceTaken(t, to)) break;
      if (ctx.grid?.pushBlocked?.(here, to, size, way)) break;
      const drop = t.altitude ? 0 : (ctx.grid?.drop?.(at, to, size) ?? 0);
      putAt(t, to);
      moved += 5;
      for (const z of e.zones) {
        if (z.triggers.includes("move") && inZoneNow(z, zoneSquares(z), t)) {
          zoneSteps.set(z.id, (zoneSteps.get(z.id) ?? 0) + 1);
        }
      }
      zoneEntries(before);
      before = zoneOccupants();
      if (drop > 0) {
        fall(t, drop);
        if (drop >= 10) break;
      }
      if (outOfFight(ctx, t)) break;
    }
    zoneMoveDamage(t, zoneSteps);
    if (moved) {
      notes.push(message("move.pushed", { target: t.name, name: from.name, feet: moved, way }));
      notice(t);
    } else notes.push(message("move.not_pushed", { target: t.name }));
    return moved;
  };
  /**
   * SRD "Falling": 1d6 Bludgeoning damage for every 10 feet, 20d6 at most, and Prone unless it
   * takes no damage.
   */
  const fall = (c: EncounterCombatant, feet: number): void => {
    const dice = Math.min(20, Math.floor(feet / 10));
    if (!dice) return;
    // Ring of Feather Falling (our addition).
    if (rulesOf(ctx, c).includes("feather_fall") || featherFall(c, feet)) return;
    notes.push(message("move.falls", { name: c.name, feet }));
    // "A creature that falls into water … can use its Reaction to make a DC 15 Strength (Athletics)
    // or Dexterity (Acrobatics) check … any damage resulting from the fall is halved" (p. 182; ours).
    let dives = false;
    if (c.position && ctx.grid?.water?.(c.position, spaceOf(ctx, c)) && hasReaction(c)) {
      const faller = encounterCombatant(e, c.id, ctx);
      const question = message("decision.fall_into_water", { name: c.name, feet });
      if (decide(decision("fall_into_water", faller, question, true))) {
        c.used.reaction = true;
        const bonus = (skill: "athletics" | "acrobatics", ability: Ability) =>
          faller.skills[skill] ?? faller.ability_checks[ability];
        const skill =
          bonus("acrobatics", "dex") > bonus("athletics", "str") ? "acrobatics" : "athletics";
        dives = checkRoll(c, { skill }, 15).success === true;
      }
    }
    rng.note?.({ kind: "because", by: c.id, dice: [], why: "Falling" });
    // Nobody's damage roll, even when someone's push made it fall.
    const pushing = damager;
    damager = null;
    let { total } = rollDamage([{ dice: `${dice}d6`, bonus: 0, type: "bludgeoning" }], { rng });
    damager = pushing;
    if (dives) total = Math.floor(total / 2);
    const view = encounterCombatant(e, c.id, ctx);
    // Slow Fall (Monk, SRD p. 50; our addition): "take a Reaction when you fall to reduce any
    // damage you take from the fall by an amount equal to five times your Monk level".
    if (view.rules.includes("slow_fall") && hasReaction(c)) {
      const ref = characterRef(ctx, c);
      const { classes } = computePlaySheet(ref.build, ref.state, ctx.catalog);
      const less = 5 * (classes.find((x) => x.class_id === "monk")?.level ?? 0);
      const question = message("decision.slow_fall", { name: c.name, total, less });
      if (decide(decision("slow_fall", view, question, true))) {
        c.used.reaction = true;
        const amount = Math.min(total, less);
        notes.push(message("reaction.reduces", { name: c.name, reaction: "Slow Fall", amount }));
        total -= amount;
      }
    }
    const hurt = adjustDamage({ amount: total, type: "bludgeoning" }, view.defenses).amount > 0;
    tumbling = true;
    applyTo(c, [{ type: "damage", instances: [{ amount: total, type: "bludgeoning" }] }]);
    tumbling = false;
    if (hurt && !outOfFight(ctx, c)) applyTo(c, [{ type: "add_condition", condition: "prone" }]);
  };
  /** Who has cast Feather Fall in this action, on how many more falling creatures it works. */
  const falling = new Map<string, number>();
  /**
   * SRD "Feather Fall": a Reaction "when you or a creature you can see within 60 feet of
   * you falls … Choose up to five falling creatures within range … If a creature lands before the
   * spell ends, the creature takes no damage from the fall". Its allies are asked, in turn order.
   */
  const featherFall = (t: EncounterCombatant, feet: number): boolean => {
    if (e.round === 0) return false;
    const reaches = (x: EncounterCombatant, spell: SpellDef) =>
      (feetApart(ctx, x, t) ?? 0) <= (spellRangeFeet(spell) ?? 60) && canSee(e, ctx, x, t);
    for (const x of inTurnOrder()) {
      if (x.character === null || !alliesOf(e, x.id, t)) continue;
      const ref = characterRef(ctx, x);
      const sheet = computePlaySheet(ref.build, ref.state, ctx.catalog);
      const spell = sheet.spells
        .map((y) => lookup(ctx.catalog.spells, y.id))
        .find((y) => y?.mechanics?.catches);
      if (!spell || !reaches(x, spell)) continue;
      const more = falling.get(x.id);
      if (more === undefined) {
        const slot = sheet.play.spell_slots.find((y) => y.level >= 1 && y.spent < y.total);
        if (!slot || !hasReaction(x) || x.cast_this_turn.slot || slotting.has(x.id)) continue;
        const names = { name: x.name, feature: spell.name, target: t.name, feet };
        const about = { moment: "falls", by: null, target: t.id, feature: spell.name } as const;
        const view = encounterCombatant(e, x.id, ctx);
        const question = message("decision.feather_fall", names);
        if (!answer(decision("feather_fall", view, question, true, { about }))) continue;
        x.used.reaction = true;
        acted.add(x.id);
        slotting.add(x.id);
        const stopped = spellStopped(x, spell, spell.components);
        slotting.delete(x.id);
        x.cast_this_turn = afterCast(x.cast_this_turn, {
          level: spell.level,
          slotted: stopped !== "countered",
          quickened: false,
        });
        if (stopped !== "countered") play(x, { type: "spend_slot", level: slot.level });
        unhide(x, message("why.cast_spell", { spell: spell.name }));
        if (stopped) continue;
        notes.push(message("spell.cast", { name: x.name, spell: spell.name, level: 0 }));
        falling.set(x.id, spell.mechanics?.catches ?? 1);
      } else if (!more) continue;
      falling.set(x.id, (falling.get(x.id) ?? 1) - 1);
      rng.note?.({ kind: "catches", by: x.id, target: t.id, dice: [], why: spell.name });
      notes.push(message("spell.catches", { name: t.name, spell: spell.name }));
      return true;
    }
    return false;
  };
  /**
   * Down to the ground, straight below. The SRD doesn't say what happens when someone is there: it
   * lands in the same space, or with the setting `landing` in the nearest free one.
   */
  const comeDown = (c: EncounterCombatant): void => {
    const from = c.position;
    c.altitude = 0;
    if (!from) return;
    const below = { ...from, altitude: 0 };
    if (ctx.settings?.landing === "nearest" && !outOfFight(ctx, c) && spaceTaken(c, below)) {
      const size = spaceOf(ctx, c);
      const terrain = { ...terrainOf(e, ctx, c), creatures: new Map<string, Occupant>() };
      // Not on the other side of a wall, if there is room on this one.
      const near = nearestPlace(c, 60, (to) => {
        let at: AirPoint = below;
        for (const p of straightPath(from, to)) {
          const next = { x: p.x, y: p.y, altitude: 0 };
          if (stepBlocked(terrain, at, next, size)) return false;
          at = next;
        }
        return true;
      });
      const to = near ?? nearestPlace(c, 60, () => true);
      if (to) {
        c.position = to;
        notes.push(message("move.lands_beside", { name: c.name }));
        // A steed and its rider stay together.
        for (const x of e.combatants)
          if (x.id === c.rides || x.rides === c.id) x.position = { ...to };
      }
    }
    carryAlong(c, from);
    lendAuras();
  };
  /** SRD "Flying": it falls when Incapacitated, Prone or without a Fly Speed, unless it hovers. */
  const fallFromAir = (): boolean => {
    let fell = false;
    for (const c of e.combatants) {
      // On the ground, or under it.
      if (c.altitude <= 0) continue;
      const gone = outOfFight(ctx, c);
      const has = conditionsOf(ctx, c);
      const stopped =
        has.has("incapacitated") || has.has("prone") || speedOf(ctx, c, e, "fly") === 0;
      const clings =
        !has.has("incapacitated") &&
        !has.has("prone") &&
        !!traitWith(defOf(ctx, c), "clings") &&
        groundUnder(ctx, c)?.wall === true;
      const hovers =
        (c.monster !== null && monsterDef(ctx, c).hover) ||
        clings ||
        subclasses.hovers(c) ||
        lastingSays(e, c.id, "hover") ||
        lastingSays(e, c.id, "vapor");
      if (!gone && (!stopped || hovers)) continue;
      // Levitate and Telekinesis hold it up.
      const up = e.effects.some((x) => x.target === c.id && x.suspended);
      if (!gone && (up || lastingSays(e, c.id, "aloft") || lastingSays(e, c.id, "upended")))
        continue;
      // At the top of a High Jump, or held up by whoever has Grappled it.
      if (!gone && c.leap?.up && !has.has("incapacitated") && !has.has("prone")) continue;
      const held = e.effects.some(
        (x) =>
          x.target === c.id && x.condition === "grappled" && x.source && find(x.source).altitude,
      );
      if (held) continue;
      // It is in the air for as long as whoever it hangs on to, or is held in, is there.
      if (
        !gone &&
        e.combatants.some((x) => x.altitude > 0 && e.effects.some((y) => carriedBy(x, y) === c))
      )
        continue;
      const feet = c.altitude;
      comeDown(c);
      if (!gone) fall(c, feet);
      fell = true;
    }
    return fell;
  };
  /**
   * The end of a leap: down from a High Jump, or off a ledge. "If you land in Difficult Terrain, you
   * must succeed on a DC 10 Dexterity (Acrobatics) check or have the Prone condition" (p. 185).
   */
  const land = (c: EncounterCombatant): void => {
    const { from, up } = c.leap ?? GROUNDED;
    if (!from) return;
    c.leap = undefined;
    if (up) {
      comeDown(c);
      return;
    }
    if (!c.position) return;
    const size = spaceOf(ctx, c);
    const drop = ctx.grid?.drop?.(from, c.position, size) ?? 0;
    if (drop >= 10) fall(c, drop);
    if (outOfFight(ctx, c) || conditionsOf(ctx, c).has("prone")) return;
    const { difficult } = terrainOf(e, ctx, c);
    const { x, y } = c.position;
    let rough = ctx.grid?.difficult?.(c.position, size) ?? false;
    for (let dx = 0; dx < size; dx++)
      for (let dy = 0; dy < size; dy++) rough ||= difficult.has(`${x + dx},${y + dy}`);
    if (!rough || checkRoll(c, { skill: "acrobatics" }, 10).success) return;
    notes.push(message("move.lands_badly", { name: c.name }));
    applyTo(c, [{ type: "add_condition", condition: "prone" }]);
  };
  /** The end of a Long Jump, where it enters what covers the ground (Grease) only now. */
  const touchDown = (c: EncounterCombatant): void => {
    const before = zoneOccupants();
    land(c);
    zoneEntries(before);
  };
  /** How far apart the two can be before a grapple ends (SRD "Grappling", p. 182). */
  const grappleRange = (hold: EncounterEffect | undefined, by: EncounterCombatant): number =>
    hold?.range ?? Math.max(5, meleeReach(ctx, e, by) ?? 5);
  /**
   * SRD "Grappled" (p. 182): "The grappler can drag or carry you when it moves". `x` keeps its place
   * beside `c`, which has just stepped there from `left`; else it comes into the space `c` left, or
   * the nearest one within reach. It isn't its own movement, so nothing is provoked.
   */
  const follow = (x: EncounterCombatant, c: EncounterCombatant, left: AirPoint): boolean => {
    const [at, to] = [x.position, c.position];
    if (!at || !to) return false;
    const size = spaceOf(ctx, x);
    const { altitude } = c;
    const beside = { x: at.x + to.x - left.x, y: at.y + to.y - left.y };
    const around = [-1, 0, 1].flatMap((dx) =>
      [-1, 0, 1].map((dy) => ({ x: at.x + dx, y: at.y + dy })),
    );
    const ground = terrainOf(e, ctx, x, altitude);
    const start = { ...at, altitude };
    const hold = e.effects.find(
      (h) =>
        h.condition === "grappled" &&
        h.target === x.id &&
        h.source === c.id &&
        (h.range ?? 0) < 1000,
    );
    const reach = grappleRange(hold, c);
    const fits = (p: GridPoint) => {
      const next = { ...p, altitude };
      const stays = p.x === at.x && p.y === at.y;
      if (!stays && stepBlocked(ground, start, next, size)) return false;
      if (spaceTaken(x, next)) return false;
      return (feetApart(ctx, c, { ...x, position: p, altitude }) ?? 0) <= reach;
    };
    const adjacent = (p: GridPoint) => Math.max(Math.abs(p.x - at.x), Math.abs(p.y - at.y)) <= 1;
    const place = [beside, { x: left.x, y: left.y }, { x: at.x, y: at.y }, ...around]
      .filter(adjacent)
      .find(fits);
    if (!place) return false;
    putAt(x, { ...place, altitude });
    return place.x !== at.x || place.y !== at.y;
  };
  /**
   * The hidden points a character (not a monster) notices where it stands now, by its Passive
   * Perception; they're added to `noticed_by` (for the GM, who reveals them or not).
   */
  const notice = (c: EncounterCombatant): PointOfInterest[] => {
    if (c.character === null) return [];
    const passive = combatantPassivePerception(e, ctx, c.id);
    const found = pointsInSight(e, ctx, c).filter(
      (p) => !p.noticed_by.includes(c.id) && passive >= (p.dc as number),
    );
    for (const p of found) p.noticed_by.push(c.id);
    if (found.length) notes.push(message("explore.notices", { name: c.name }));
    return found;
  };
  const noticeAll = (): void => {
    for (const c of e.combatants) notice(c);
  };
  const point = (id: string): PointOfInterest =>
    e.points.find((p) => p.id === id) ?? fail(message("refusal.no_point_interest", { id }));
  /** The words for a move outside a fight: how far, and how many turns of Speed it takes. */
  const exploreNote = (c: EncounterCombatant, feet: number, speed: number): Message => {
    const turns = turnsFor(feet, speed);
    return message("explore.moves", { name: c.name, feet, turns, speed, seconds: turns * 6 });
  };
  /** Another creature whose space overlaps `c`'s at `to`. */
  const spaceTaken = (c: EncounterCombatant, to: AirPoint): EncounterCombatant | undefined =>
    spaceTakenBy(e, ctx, c, to);
  const feetBetween = (a: EncounterCombatant, b: EncounterCombatant): number | null =>
    feetApart(ctx, a, b);
  /**
   * The distance an action checks (reach, range): with the `positions: required` setting and the
   * map in use,
   * a creature off the map is refused instead of passing as unknown.
   */
  const checkedFeet = (a: EncounterCombatant, b: EncounterCombatant): number | null => {
    if (a.id === b.id) return 0;
    offMap(a, b);
    return feetBetween(a, b);
  };
  /** With `positions: required` and anyone on the map, a creature off it is refused. */
  const offMap = (...who: EncounterCombatant[]): void => {
    if (settings.positions !== "required" || !e.combatants.some((x) => x.position)) return;
    for (const x of who) if (!x.position) refuse(message("refusal.off_map", { name: x.name }));
  };
  const enemiesNear = (c: EncounterCombatant): EncounterCombatant[] => enemiesWithin5(e, ctx, c);
  /**
   * SRD "Unseen Attackers and Targets": Disadvantage against a target the attacker can't see,
   * Advantage from one the target can't see (only with the caller's `grid`).
   */
  const sightModes = (c: EncounterCombatant, t: EncounterCombatant): ModeReason[] => {
    if (c.id === t.id) return [];
    const unseen = (by: EncounterCombatant, who: EncounterCombatant) =>
      message("reason.cant_see", { name: by.name, target: who.name });
    const modes: ModeReason[] = [];
    if (!seesSpace(e, ctx, c, t)) modes.push(modeReason("disadvantage", unseen(c, t)));
    if (!seesSpace(e, ctx, t, c)) modes.push(modeReason("advantage", unseen(t, c)));
    return modes;
  };
  /**
   * Two views without what the Invisible condition gives against a creature that sees through it
   * (SRD p. 184: "If a creature can somehow see you, you don't gain this benefit against that
   * creature"), and Dodge against an attacker the target can't see (p. 181: "if you can see the
   * attacker"). The setting `blindsight` says whether the Blinded condition still counts for
   * someone who sees the other all the same.
   */
  const seenThrough = (
    c: EncounterCombatant,
    t: EncounterCombatant,
    attacker: Combatant,
    target: Combatant,
  ): [Combatant, Combatant] => {
    const plain = (view: Combatant, by: EncounterCombatant, who: EncounterCombatant) => {
      const gone: string[] = [];
      if (view.conditions.includes("invisible") && canSee(e, ctx, by, who)) gone.push("invisible");
      if (
        settings.blindsight === "ignores_blinded" &&
        view.conditions.includes("blinded") &&
        canSee(e, ctx, who, by)
      ) {
        gone.push("blinded");
      }
      if (who === t && who.dodging && !canSee(e, ctx, who, by)) gone.push("dodging");
      return gone.length
        ? { ...view, condition_rolls: gone.reduce(withoutCondition, view.condition_rolls) }
        : view;
    };
    return [plain(attacker, t, c), plain(target, c, t)];
  };
  /**
   * What positions say about an attack: a melee attack within reach, a ranged one within long
   * range (Disadvantage beyond normal range, and with an enemy within 5 feet), whether it's
   * within 5 feet, and whether an ally of the attacker is next to the target (Sneak Attack).
   */
  /** Wind Wall: "ordinary projectiles launched at targets behind the wall … miss automatically". */
  const blownAside = (c: EncounterCombatant, t: EncounterCombatant, line: AttackLine): void => {
    const [first] = line.damage_parts;
    const plain = ["piercing", "slashing", "bludgeoning"].includes(first?.type ?? "");
    // Storm of Vengeance, turns 5 to 10: "ranged attacks with weapons are impossible there".
    for (const z of e.zones) {
      if (z.unique !== "storm" || (z.count ?? 0) < 5) continue;
      const squares = zoneSquares(z);
      if (squares && (standsIn(squares, c) || standsIn(squares, t)))
        fail(message("refusal.blown_aside", { label: z.label, target: t.name }));
    }
    // "Boulders hurled by Giants or siege engines … are unaffected."
    if (!plain || /rock|boulder/i.test(line.name) || !c.position || !t.position) return;
    for (const z of e.zones) {
      if (!spellOf(ctx, z)?.wall?.windy || (c.altitude >= 15 && t.altitude >= 15)) continue;
      if (
        goesThrough(gridSpace(ctx, c), gridSpace(ctx, t), new Set(z.wall_squares.map(squareKey)))
      ) {
        fail(message("refusal.blown_aside", { label: z.label, target: t.name }));
      }
    }
  };
  /** Antilife Shell: nobody it keeps out reaches through, except with a longer reach. */
  const reachThrough = (c: EncounterCombatant, t: EncounterCombatant): void => {
    for (const z of e.zones) {
      if (!isBarred(ctx, z, c)) continue;
      const squares = zoneSquares(z);
      const inside = (x: EncounterCombatant) => x.id === z.by || inZoneNow(z, squares, x);
      if (c.position && t.position && inside(c) !== inside(t)) {
        fail(message("refusal.reach_through", { label: z.label, name: c.name }));
      }
    }
  };
  const attackGeometry = (
    c: EncounterCombatant,
    t: EncounterCombatant,
    line: AttackLine,
    options: {
      thrown?: boolean;
      within_5ft?: boolean;
      ally_adjacent?: boolean;
      opportunity?: boolean;
      bonus?: boolean;
    },
  ) => {
    const modes: ModeReason[] = [];
    if (options.thrown && !line.properties.includes("thrown")) {
      fail(message("refusal.cant_thrown", { attack: line.name }));
    }
    const ranged = line.kind === "ranged" || Boolean(options.thrown);
    const distance = checkedFeet(c, t);
    if (ranged) blownAside(c, t, line);
    else if ((line.reach ?? 5) <= 5) reachThrough(c, t);
    let within_5ft = options.within_5ft;
    let ally_adjacent = options.ally_adjacent;
    if (distance === null) {
      if (options.thrown) within_5ft ??= false;
      return { modes, within_5ft, ally_adjacent };
    }
    modes.push(...sightModes(c, t));
    if (isImpeded(ctx, e, c, line, ranged))
      modes.push(modeReason("disadvantage", message("reason.underwater", { name: c.name })));
    within_5ft ??= distance <= 5;
    if (!ranged) {
      // An Opportunity Attack happens just before the target leaves the reach.
      // Dancing Sword: it flies to its target (our addition).
      const flies = (options.bonus && line.bonus_attack) || 0;
      const reach = Math.max(line.reach ?? 5, flies);
      if (!options.opportunity && distance > reach) {
        refuse(
          message("refusal.feet_away_out_reach", {
            target: t.name,
            distance,
            attack: line.name,
            reach,
          }),
        );
      }
    } else {
      const range = line.range;
      if (range && distance > range.long) {
        refuse(
          message("refusal.feet_away_beyond_range", {
            target: t.name,
            distance,
            attack: line.name,
            long: range.long,
          }),
        );
      }
      if (range && distance > range.normal) {
        modes.push(
          modeReason(
            "disadvantage",
            message("reason.beyond_range", { name: t.name, feet: range.normal }),
          ),
        );
      }
      const near = enemiesNear(c)[0];
      if (near)
        modes.push(modeReason("disadvantage", message("reason.within_5ft", { name: near.name })));
    }
    ally_adjacent ??= e.combatants.some((x) => {
      if (x.id === c.id || x.id === t.id || outOfFight(ctx, x) || !alliesOf(e, x.id, c))
        return false;
      const d = feetBetween(x, t);
      return d !== null && d <= 5 && !conditionsOf(ctx, x).has("incapacitated");
    });
    return { modes, within_5ft, ally_adjacent };
  };
  /**
   * The positioned creatures in an area placed by `c` (rules/areas.ts), after checking that its
   * point is within `range` feet; a Cube "originating from" `c` (no range) must touch its space.
   */
  const areaTargets = (
    c: EncounterCombatant,
    area: SpellArea,
    placement: AreaPlacement,
    range: number | null,
    label: string,
  ): string[] => {
    const placed = placeArea(e, ctx, c, area, placement, range, label);
    areaCover.clear();
    for (const id of placed.total) {
      notes.push(message("cover.total_from_origin", { name: find(id).name, label }));
    }
    for (const [id, cover] of placed.cover) areaCover.set(id, cover);
    return placed.ids;
  };
  /** Cover worked out for the creatures of the last area placed, by id. */
  const areaCover = new Map<string, MapCover>();
  /**
   * `t`'s cover against `c`: the cover given, else (both positioned) worked out from the map,
   * from `c`'s space or from the last area's point of origin; noted when it changes the roll.
   */
  const coverFor = (
    c: EncounterCombatant,
    t: EncounterCombatant,
    given: Cover | undefined,
    { area = false, relevant = true }: { area?: boolean; relevant?: boolean } = {},
  ): Cover | undefined => {
    if (given) return given;
    let found: MapCover | undefined;
    if (area) found = areaCover.get(t.id);
    else if (c.position && t.position && c.id !== t.id) {
      found = coverBetween(e, ctx, c, t);
    }
    // Smite of Protection: Half Cover in the aura (P22).
    const half = modifiersOn(e, t.id).find(({ modifier: m }) => m.half_cover);
    if (half && c.id !== t.id && (!found || found.degree === "none")) {
      found = { degree: "half", by: half.label };
    }
    if ((!found || found.degree === "none") && shelterOf(ctx, e, t))
      found = { degree: "half", by: "Nature's Sanctuary" };
    if (!found || found.degree === "none") return undefined;
    const cover = found.degree;
    if (relevant && cover !== "total") {
      const by = found.by ?? null;
      rng.note?.({ kind: "cover", target: t.id, dice: [], degree: cover, by });
      notes.push(
        message("cover.has", { name: t.name, cover, by: found.by ?? message("cover.obstacle") }),
      );
    }
    return cover;
  };
  /**
   * Charmed (SRD p. 178): it can't "target the charmer with damaging abilities or magical effects".
   * Whoever an effect forces to make a save is its target (p. 190), so an area counts too.
   */
  const spareCharmer = (c: EncounterCombatant, ids: readonly string[]): void => {
    // False Face (P38), which isn't the Charmed condition.
    const face = e.effects.find(
      (x) =>
        x.target === c.id &&
        x.source &&
        ids.includes(x.source) &&
        lookup(ctx.catalog.conditions, x.condition)?.spares_source,
    );
    if (face?.source)
      refuse(message("refusal.fooled_by", { name: c.name, target: find(face.source).name }));
    // Aura of Devotion (p. 56): "that condition has no effect on that ally while there."
    if (shrugsOff(e, c.id, "charmed")) return;
    // Charm Person: "The Charmed creature is Friendly to you", so it spares your allies too.
    const friends = e.marks
      .filter((m) => m.on === c.id && m.modifier?.charmed && m.modifier.charmed !== "charmer")
      .map((m) => m.by);
    const friend = ids.find((id) => friends.some((by) => alliesOf(e, by, find(id))));
    if (friend) refuse(message("refusal.charmed_by", { name: c.name, target: find(friend).name }));
    const charm = e.effects.find(
      (x) => x.condition === "charmed" && x.target === c.id && x.source && ids.includes(x.source),
    );
    if (!charm?.source) return;
    refuse(message("refusal.charmed_by", { name: c.name, target: find(charm.source).name }));
  };
  /** Targets of a saving throw effect: from its area, or given (checked against its range). */
  const saveTargets = (
    c: EncounterCombatant,
    line: SaveActionLine,
    placement: AreaPlacement | undefined,
    given: readonly string[] | undefined,
  ): string[] => {
    if (placement) {
      if (!line.area) fail(message("refusal.no_area_give_targets", { attack: line.name }));
      if (given?.length) fail(message("refusal.give_targets_area_not"));
      const all = areaTargets(c, line.area, placement, line.range ?? null, line.name);
      // "each enemy", "that can see the ghost and isn't an Undead" (P31).
      const ids = all.filter((id) => !special.misfit(c, find(id), line.targets, line.name));
      notes.push(areaNote(line.name, line.area, ids));
      spareCharmer(c, ids);
      return ids;
    }
    const most = line.targets?.count;
    if (most && new Set(given).size !== (given?.length ?? 0)) fail(message("refusal.same_target_twice"));
    if (most && (given?.length ?? 0) > most)
      fail(message("refusal.too_many_targets", { attack: line.name, most }));
    for (const id of given ?? []) {
      const why = special.misfit(c, find(id), line.targets, line.name);
      if (why) fail(why);
      if (swallowedApart(e, c.id, id))
        fail(message("refusal.total_cover_cant_targeted", { view: find(id).name }));
      const d = checkedFeet(c, find(id));
      if (line.range !== null && line.range !== undefined && d !== null && d > line.range) {
        refuse(
          message("refusal.out_of_range_ft", {
            target: find(id).name,
            d,
            what: line.name,
            range: line.range,
          }),
        );
      }
    }
    return [...(given ?? [])];
  };
  /** "Fireball's Sphere covers Brakka and Lute." */
  const areaNote = (label: string, area: SpellArea, ids: readonly string[]): Message =>
    message("area.covers", {
      label,
      shape: area.shape,
      count: ids.length,
      names: ids.map((id) => find(id).name),
    });
  /** Whether it sees something bright all around it (Hypnotic Pattern). */
  const seesPattern = (t: EncounterCombatant): boolean =>
    !conditionsOf(ctx, t).has("blinded") && seesSpace(e, ctx, t, t);
  /** The creatures in a spell's area (its point within the spell's range), noted. */
  const spellArea = (
    c: EncounterCombatant,
    spell: SpellDef,
    placement: AreaPlacement & { points?: readonly GridPoint[] },
    unaffected: readonly string[] = [],
    slot?: number | null,
  ): string[] => {
    if (!spell.mechanics?.area) fail(message("refusal.no_area_place", { spell: spell.name }));
    const area = spellSize(spell, slot);
    const { areas } = spell.mechanics;
    const range = spellAreaFeet(ctx, c, spell);
    const ids = areas
      ? severalAreas(c, spell, area, placement.points ?? [], areas, range)
      : areaTargets(c, area, placement, range, spell.name);
    notes.push(areaNote(spell.name, area, ids));
    // Entangle spares its caster and creatures in the air; Sleep, those its caster doesn't choose.
    const { spares, grounded } = spell.mechanics?.save ?? {};
    const picks = spell.mechanics?.picks === true;
    // "Each Humanoid in a 20-foot-radius Sphere" (Calm Emotions).
    const kinds = spell.mechanics?.only_types?.map((x) => x.toLowerCase());
    if (spell.mechanics?.includes_self && !ids.includes(c.id)) ids.push(c.id);
    const reached = ids.filter(
      (id) =>
        (!kinds || kinds.includes(creatureTypeOf(ctx, find(id)).toLowerCase())) &&
        !(spares === "caster" && id === c.id) &&
        !((spares === "chosen" || picks) && unaffected.includes(id)) &&
        !(grounded && find(id).altitude > 0) &&
        !(spell.mechanics?.save?.sighted && !seesPattern(find(id))) &&
        !(spell.mechanics?.save?.seen && !canSee(e, ctx, c, find(id))),
    );
    if (spell.mechanics?.save || spell.mechanics?.damage.length) spareCharmer(c, reached);
    return reached;
  };
  /**
   * Meteor Swarm's four Spheres and Fire Storm's ten Cubes, "each Cube must be contiguous with at
   * least one other Cube": whoever is in any of them, once.
   */
  const severalAreas = (
    c: EncounterCombatant,
    spell: SpellDef,
    area: SpellArea,
    points: readonly GridPoint[],
    { count, joined }: { count: number; joined?: boolean },
    range: number | null,
  ): string[] => {
    if (!points.length || points.length > count)
      fail(message("refusal.area_points", { spell: spell.name, count }));
    const side = area.size / 5;
    const reached = new Set([0]);
    const touch = (a: GridPoint, b: GridPoint) => {
      const [dx, dy] = [Math.abs(a.x - b.x), Math.abs(a.y - b.y)];
      return (dx === side && dy < side) || (dy === side && dx < side);
    };
    for (const i of joined ? reached : []) {
      for (const [k, p] of points.entries()) if (touch(points[i] as GridPoint, p)) reached.add(k);
    }
    if (joined && reached.size < points.length)
      fail(message("refusal.area_points_apart", { spell: spell.name }));
    const cover = new Map<string, MapCover>();
    const ids = new Set<string>();
    for (const point of points) {
      for (const id of areaTargets(c, area, { point }, range, spell.name)) {
        const found = areaCover.get(id);
        if (found && !(ids.has(id) && cover.get(id)?.degree === "none")) cover.set(id, found);
        ids.add(id);
      }
    }
    areaCover.clear();
    for (const [id, found] of cover) areaCover.set(id, found);
    return [...ids];
  };
  /** A force attacks "a creature within 5 feet" of it (Spiritual Weapon). */
  const checkForce = (at: GridPoint, t: EncounterCombatant, size = 1, reach = 5): void => {
    if (outOfFight(ctx, t)) fail(message("refusal.already_defeated", { name: t.name }));
    if (!t.position || gridDistance(at, size, t.position, spaceOf(ctx, t)) > reach)
      fail(message("refusal.force_target", { target: t.name }));
  };
  /** A vine sprouts "in an unoccupied space you can see" (Grasping Vine; P35). */
  const checkSprout = (c: EncounterCombatant, spell: SpellDef, at: GridPoint): void => {
    const taken = e.combatants.find(
      (x) =>
        x.position &&
        !outOfFight(ctx, x) &&
        x.altitude < 5 &&
        gridDistance(at, 1, x.position, spaceOf(ctx, x)) === 0,
    );
    if (taken) fail(message("refusal.space", { taken: taken.name }));
    const stands = ctx.grid?.standBlocked(at, 1);
    if (stands) fail(message("refusal.cant_move", { name: spell.name, ...at, why: stands }));
    if (!c.position) return;
    if (!seesPlace(e, ctx, c, spaceAt(c, at)))
      refuse(message("refusal.cant_see_space", { name: c.name, spell: spell.name }));
  };
  /** The size of a spell's area, larger with a higher slot for some (Fog Cloud). */
  const spellSize = (spell: SpellDef, slot: number | null | undefined): SpellArea => {
    const area = spell.mechanics?.area as SpellArea;
    const more = (spell.mechanics?.upcast?.area ?? 0) * ((slot ?? spell.level) - spell.level);
    return more ? { ...area, size: area.size + more } : area;
  };
  /** A zone's point out of a positioned caster's spell range is refused. */
  const checkZonePoint = (c: EncounterCombatant, spell: SpellDef, point?: GridPoint) => {
    // Before a fight its caster had the time to walk there (Glyph of Warding).
    const reach =
      e.round === 0 && spell.mechanics?.before_fight ? null : spellAreaFeet(ctx, c, spell);
    const shape = spell.mechanics?.area?.shape;
    if (!point && c.position && (shape === "sphere" || shape === "cylinder" || shape === "cube")) {
      fail(
        shape === "cube"
          ? message("rule.cube_needs_point_top")
          : message("rule.needs_point", { shape }),
      );
    }
    if (point && reach !== null) offMap(c);
    if (!point || !c.position || reach === null) return;
    const at = { x: Math.floor(point.x), y: Math.floor(point.y) };
    const d = gridDistance(at, 1, c.position, spaceOf(ctx, c));
    if (d > reach)
      refuse(message("refusal.point_feet_away_out", { d, spell: spell.name, range: spell.range }));
  };
  /** A target out of a positioned caster's spell range is refused ("60 feet", "Touch"). */
  const checkSpellRange = (
    c: EncounterCombatant,
    spell: SpellDef,
    targets: EncounterCombatant[],
    /** Whose touch it is, when a familiar delivers it. */
    hands: EncounterCombatant = c,
  ) => {
    // "a creature that you can see within range" (Hold Person, Healing Word)
    if (
      /\b(creatures?|beast|humanoid|target)\b[^.,]{0,40}?you can see within range/i.test(
        spell.description,
      )
    ) {
      for (const t of targets) {
        if (canSee(e, ctx, c, t)) continue;
        refuse(
          message("refusal.cant_see_target", { name: c.name, target: t.name, what: spell.name }),
        );
      }
    }
    const view = encounterCombatant(e, c.id, ctx);
    const spear = spellRangeBonus(ctx, c, spell);
    const baseLimit = spellTargetRange(spell, view.level, reachesFar(view, spell));
    const limit =
      baseLimit !== null && spear > 0 && baseLimit >= 10 ? baseLimit + spear : baseLimit;
    if (limit === null) return;
    for (const t of targets) {
      const d = checkedFeet(hands, t);
      if (d !== null && d > limit) {
        refuse(
          message("refusal.feet_away_out_range", {
            target: t.name,
            d,
            spell: spell.name,
            range: spell.range,
          }),
        );
      }
    }
  };
  /** `t`'s feature that halves an attack's damage as its reaction (Uncanny Dodge), if usable. */
  // "When an attacker that you can see hits you with an attack roll" (SRD p. 62): our fix.
  const reactionThatHalves = (t: EncounterCombatant, by: EncounterCombatant): string | null => {
    if (t.character === null || !hasReaction(t) || !canSee(e, ctx, t, by)) return null;
    const ref = characterRef(ctx, t);
    const sheet = computePlaySheet(ref.build, ref.state, ctx.catalog);
    return sheet.actions.find((a) => a.halves_attack_damage)?.name ?? null;
  };
  /** `t`'s feature that reduces an attack's damage as its reaction (Deflect Attacks), if usable. */
  /**
   * Whether an attack is made with a weapon. A stat block's attack only has the weapon's name, such
   * as "Light Crossbow" (our addition).
   */
  const withWeapon = (line: AttackLine): boolean =>
    line.weapon || Object.values(ctx.catalog.weapons).some((w) => w.name === line.name);
  type Reducing = { name: string; dice: string; bonus: number; types: readonly string[] };
  const reactionThatReduces = (t: EncounterCombatant, weapon: boolean, melee: boolean) => {
    if (t.character === null || !hasReaction(t)) return null;
    const ref = characterRef(ctx, t);
    // Gloves of Missile Snaring only catch what is shot or thrown (our addition).
    const f = computePlaySheet(ref.build, ref.state, ctx.catalog).actions.find(
      (a) => a.reduces_attack_damage && (!a.key.startsWith("item:") || (weapon && !melee)),
    );
    return f?.reduces_attack_damage ? { name: f.name, ...f.reduces_attack_damage } : null;
  };
  /** One attack by `c` on `t`, applied: riders once per turn, notes, damage. */
  /** What subclasses do after a spell's attack rolls, once the spell has done all it does. */
  const spellStrikes: (() => void)[] = [];
  /** A spell's melee hit, whose damage a Battle Master parries if it wants to. */
  const parriedSpell = (
    c: EncounterCombatant,
    t: EncounterCombatant,
    spellName: string,
    hit: SpellTargetResult,
  ): SpellTargetResult => {
    const total = hit.instances.reduce((sum, d) => sum + d.amount, 0);
    const way = total > 0 ? subclasses.parries(t, true) : null;
    if (!way) return hit;
    const view = encounterCombatant(e, t.id, ctx);
    const rolled = { total: hit.attack?.total ?? 0, ac: view.armor_class, count: 0, reasons: [] };
    const ask = message("decision.reduce", {
      name: c.name,
      target: t.name,
      attack: spellName,
      roll: message("attack.roll", rolled),
      reaction: way.name,
    });
    if (!decide(decision("deflect_attacks", view, ask, true))) return hit;
    t.used.reaction = true;
    const reduce = [{ dice: `1d${way.pays()}`, bonus: way.bonus, type: "none" }];
    let cut = rollDamage(reduce, { rng }).total;
    const told = { name: t.name, reaction: way.name, amount: Math.min(cut, total) };
    notes.push(message("reaction.reduces", told));
    const instances = hit.instances.map((d) => {
      const off = Math.min(d.amount, cut);
      cut -= off;
      return { ...d, amount: d.amount - off };
    });
    const actions = hit.actions.map((a) => (a.type === "damage" ? { ...a, instances } : a));
    return { ...hit, instances, actions };
  };
  /** An ally of `c`, not Incapacitated, within 5 feet of `t` (Sneak Attack, Pack Tactics). */
  const allyNextTo = (c: EncounterCombatant, t: EncounterCombatant): boolean =>
    e.combatants.some((x) => {
      if (x.id === c.id || x.id === t.id || outOfFight(ctx, x) || !alliesOf(e, x.id, c))
        return false;
      const d = feetBetween(x, t);
      return d !== null && d <= 5 && !conditionsOf(ctx, x).has("incapacitated");
    });
  /**
   * A monster's traits that give its attack rolls Advantage: Pack Tactics ("if at least one of the
   * …'s allies is within 5 feet of the creature"), Bloodied Fury ("While Bloodied"), Blood Frenzy
   * ("against any creature that doesn't have all its Hit Points").
   */
  const traitModes = (
    c: EncounterCombatant,
    t: EncounterCombatant,
    allyAdjacent: boolean,
    melee: boolean,
  ): ModeReason[] => {
    const traits = statBlockOf(ctx, c)?.traits;
    if (!traits) return [];
    const out: ModeReason[] = [];
    const why = (name: string) =>
      modeReason("advantage", message("reason.trait", { name: c.name, trait: name }));
    if (allyAdjacent) {
      const pack = traits.find((x) => x.pack_tactics);
      if (pack) out.push(why(pack.name));
    }
    const self = encounterCombatant(e, c.id, ctx);
    const bloodied = self.hp <= Math.floor(self.max_hp / 2);
    for (const trait of traits) {
      const when = trait.attack_advantage;
      if (!when) continue;
      if (when === "bloodied" && bloodied) out.push(why(trait.name));
      if (when === "bloodied_melee" && bloodied && melee) out.push(why(trait.name));
      if (when === "target_damaged") {
        const target = encounterCombatant(e, t.id, ctx);
        if (target.hp < target.max_hp) out.push(why(trait.name));
      }
      // "since the start of its last turn": during its own turn, that was the turn before this one.
      if (when === "avenges") {
        const { now = [], before = [] } = c.wronged ?? {};
        const own = current()?.id === c.id;
        if (now.includes(t.id) || (own && before.includes(t.id))) out.push(why(trait.name));
      }
    }
    return out;
  };
  /** Whether leaving an enemy's reach provokes: not for Agile, nor for Flyby with a Fly Speed. */
  const provokes = (c: EncounterCombatant, flying = c.altitude > 0): boolean => {
    const def = statBlockOf(ctx, c);
    if (!def) return true;
    const trait = def.traits.find((x) => x.no_opportunity_attacks)?.no_opportunity_attacks;
    if (trait === "always") return false;
    return !(trait === "flying" && (c.position ? flying : (def.speed.fly ?? 0) > 0));
  };
  /** Sacred Weapon: "you cause it to deal its normal damage type or Radiant damage" (p. 57). */
  const withRadiance = (
    c: EncounterCombatant,
    attacker: Combatant,
    attackName: string,
  ): Combatant => {
    if (!modifiersOn(e, c.id).some(({ modifier: m }) => m.hallowed?.attack === attackName)) {
      fail(message("refusal.not_hallowed", { name: c.name, attack: attackName }));
    }
    const shines = <T extends AttackLine["damage_parts"] | null>(parts: T, own: string) =>
      (parts?.map((p) => (p.type === own ? { ...p, type: "radiant" } : p)) ?? null) as T;
    const attacks = attacker.attacks.map((a) => {
      if (a.name !== attackName) return a;
      const own = a.damage_type ?? "";
      return {
        ...a,
        damage_type: "radiant",
        damage_parts: shines(a.damage_parts, own),
        two_handed_damage_parts: shines(a.two_handed_damage_parts, own),
        light_extra_damage_parts: shines(a.light_extra_damage_parts, own),
        cleave_damage_parts: shines(a.cleave_damage_parts, own),
      };
    });
    return { ...attacker, attacks };
  };
  /**
   * Life Bond: "When you regain Hit Points from a level 1+ spell, the steed regains the same number
   * of Hit Points if you're within 5 feet of it."
   */
  const lifeBond = (t: EncounterCombatant, done: readonly PlayAction[]): void => {
    const steed = e.combatants.find((x) => x.id === t.rides);
    if (!steed || steed.defeated) return;
    for (const a of done) {
      if (a.type === "heal" && a.amount) applyTo(steed, [{ type: "heal", amount: a.amount }]);
    }
  };
  /** Bestow Curse: "If you deal damage to the target with an attack roll or a spell" (p. 112). */
  const hexed = (
    c: EncounterCombatant | undefined,
    t: EncounterCombatant,
    dealt: readonly PlayAction[],
  ): void => {
    if (!c || !dealt.some((a) => a.type === "damage")) return;
    for (const { dice, type } of suffered(c, t)) {
      if (outOfFight(ctx, t)) return;
      const rolled = rollDamage([{ dice, bonus: 0, type }], { rng });
      const instances = rolled.parts.map((p) => ({ amount: p.total, type: p.type }));
      const told = { label: "Bestow Curse", name: t.name, dealt: dealtMsg(instances) };
      notes.push(message("effect.turn_damage", told));
      applyTo(t, [{ type: "damage", instances }]);
    }
  };
  /** Calm Emotions: it harms none of its enemies while it is Indifferent about them. */
  const indifferent = (c: EncounterCombatant): boolean =>
    modifiersOn(e, c.id).some(({ modifier: m }) => m.indifferent);
  /** What `t` suffers more from a hit or a damaging spell of `c` (Bestow Curse, p. 112). */
  /**
   * Conjure Minor Elementals (p. 118): "any attack you make deals an extra 2d8 damage when you hit a
   * creature in the Emanation. This damage is Acid, Cold, Fire, or Lightning".
   */
  const boosted = (
    c: EncounterCombatant,
    t: EncounterCombatant,
    element: DamageType | undefined,
  ): { dice: string; type: DamageType }[] =>
    e.zones.flatMap((z) => {
      if (!z.boosts || z.by !== c.id || !inZone(z).includes(t.id)) return [];
      const { dice, types } = z.boosts;
      if (element && !types.includes(element))
        fail(message("rule.choose_damage_type", { spell: z.label, options: types.join(" or ") }));
      return [{ dice, type: element ?? (types[0] as DamageType) }];
    });
  const suffered = (
    c: EncounterCombatant,
    t: EncounterCombatant,
  ): { dice: string; type: string }[] =>
    modifiersOn(e, t.id).flatMap(({ by, modifier: m }) =>
      m.suffers && by === c.id ? [m.suffers] : [],
    );
  const attackOn = (
    c: EncounterCombatant,
    announced: EncounterCombatant,
    attackName: string,
    options: {
      mode?: "normal" | "advantage" | "disadvantage";
      two_handed?: boolean;
      riders?: readonly { rider: string; type?: string }[];
      ally_adjacent?: boolean;
      within_5ft?: boolean;
      light_extra?: boolean;
      cleave?: boolean;
      mastery?: boolean | "push" | "sap" | "slow";
      force_damage?: boolean;
      thrown?: boolean;
      cover?: Cover;
      opportunity?: boolean;
      cunning?: readonly CunningStrike[];
      brutal?: readonly ("forceful" | "hamstring" | "staggering" | "sundering")[];
      radiant?: boolean;
      element?: DamageType;
      /** Pact of the Blade / Chain Master (SRD pp. 73-74; P26): replace attack damage type. */
      damage_type?: "necrotic" | "psychic" | "radiant" | (typeof ELEMENTS)[number];
      /** One that a feature gave (Flurry of Blows). */
      granted?: boolean;
      /** The stat block's Reaction that it is (P38). */
      by_reaction?: string;
      /** More damage on a hit, from what the attack is part of (P50 to P53). */
      more?: readonly DamagePart[];
      /** What a spell makes of the attack (True Strike). */
      changed?: (line: AttackLine) => AttackLine;
    },
  ): AttackResult => {
    let t = announced;
    // What Were You Saying? (P38).
    if (conditionSays(ctx, c, "no_harm")) fail(message("refusal.no_harm", { name: c.name }));
    // At Their Word (P38).
    if (
      traitWith(defOf(ctx, c), "honors") &&
      ctx.settings?.sworn?.includes(t.id) &&
      !t.forsworn &&
      !alliesOf(e, c.id, t)
    )
      refuse(message("refusal.sworn", { name: c.name, target: t.name }));
    breaksWord(c, t);
    startsBoiling(c, attackName);
    let attacker = encounterCombatant(e, c.id, ctx);
    const { changed } = options;
    if (changed) {
      const attacks = attacker.attacks.map((a) => (a.name === attackName ? changed(a) : a));
      attacker = { ...attacker, attacks };
    }
    if (options.radiant) attacker = withRadiance(c, attacker, attackName);
    const strikes = strikeOptions(c, attacker, attackName, options);
    if (options.force_damage) attacker = withForce(attacker, attackName);
    else if (
      attackName === "Unarmed Strike" &&
      options.damage_type &&
      attacker.rules.includes("elemental_attunement") &&
      (ELEMENTS as readonly string[]).includes(options.damage_type)
    )
      attacker = withType(attacker, attackName, options.damage_type);
    // Improved Circle Forms (Circle of the Moon; our addition): Radiant instead of its own type.
    else if (
      options.damage_type === "radiant" &&
      attacker.rules.includes("improved_circle_forms") &&
      shapeOf(c)?.source === "wild-shape"
    )
      attacker = withType(attacker, attackName, "radiant");
    let line = attacker.attacks.find((a) => a.name === attackName);
    // Tactical Master (Fighter, SRD p. 48; our addition): "When you attack with a weapon whose
    // mastery property you can use, you can replace that property with the Push, Sap, or Slow
    // property for that attack."
    if (typeof options.mastery === "string") {
      if (!attacker.rules.includes("tactical_master") || !line?.mastery)
        fail(message("refusal.no_tactical_master", { name: c.name }));
      if (line) line = { ...line, mastery: options.mastery };
    }
    const melee = line?.kind === "melee" && !options.thrown;
    // Positions: reach, range, close combat, within 5 feet and an ally next to the target.
    const geometry = () =>
      line
        ? attackGeometry(c, t, line, options)
        : {
            modes: [] as ModeReason[],
            within_5ft: options.within_5ft,
            ally_adjacent: options.ally_adjacent,
          };
    let spatial = geometry();
    const riders = options.riders ?? [];
    const onceIds = riders.flatMap((r) => {
      const rider = line?.riders.find((x) => x.id === r.rider || x.name === r.rider);
      return rider?.once_per_turn ? [rider.id] : [];
    });
    const again = onceIds.find((id) => c.riders_used.includes(id));
    if (again) refuse(message("refusal.already_used_turn", { name: c.name, again }));
    for (const r of riders) {
      const rider = line?.riders.find((x) => x.id === r.rider || x.name === r.rider);
      if (rider?.own_turn && current()?.id !== c.id) {
        fail(message("refusal.used_own_turns", { rider: rider.name, name: c.name }));
      }
    }
    const targetView = () => {
      const view = withCover(encounterCombatant(e, t.id, ctx), coverFor(c, t, options.cover));
      // Arrow-Catching Shield: "+2 bonus to Armor Class against ranged attack rolls" (our addition).
      return !melee && view.ranged_ac
        ? { ...view, armor_class: view.armor_class + view.ranged_ac }
        : view;
    };
    if (line && !alliesOf(e, t.id, c) && indifferent(c)) {
      fail(message("refusal.indifferent", { name: c.name, target: t.name }));
    }
    const aim = pastSanctuary(c, t, attackName, () =>
      e.combatants.filter((x) => {
        if (x === c || x === t || !line || alliesOf(e, x.id, c) || outOfFight(ctx, x)) return false;
        const d = feetApart(ctx, c, x);
        const far = melee ? (line.reach ?? 5) : (line.range?.long ?? line.reach ?? 5);
        if (d !== null && d > far) return false;
        return d === null || coverBetween(e, ctx, c, x).degree !== "total";
      }),
    );
    if (!aim) {
      if (current()?.id === c.id) c.attacked = true;
      return {
        attacker: c.name,
        target: t.name,
        attack: attackName,
        attack_bonus: line?.attack_bonus ?? 0,
        target_ac: 0,
        roll: { rolls: [], d20: 0, mode: "normal" },
        total: 0,
        hit: false,
        critical_hit: false,
        critical_miss: false,
        reasons: [],
        reason_messages: [],
        inspiration: null,
        damage: null,
        riders: [],
        instances: [],
        outcome: null,
        lost: true,
      };
    }
    if (aim !== t) {
      t = aim;
      announced = aim;
      spatial = geometry();
    }
    let target = targetView();
    // Redirect Attack, before the roll. An attack that couldn't be made is refused first.
    if (line && t.monster !== null && monsterDef(ctx, t).reactions.some((a) => a.redirect)) {
      try {
        checkAttack(attacker, attackName, target, {
          mode: options.mode,
          two_handed: options.two_handed,
          riders,
          ally_adjacent: spatial.ally_adjacent,
          within_5ft: spatial.within_5ft,
          modes: spatial.modes,
          light_extra: options.light_extra,
          cleave: options.cleave,
        });
      } catch (error) {
        if (error instanceof RangeError) fail(ruleReason(error));
        throw error;
      }
      t = redirectAttack(c, t, attackName, null) ?? t;
      if (t !== announced) {
        spatial = geometry();
        target = targetView();
      }
    }
    [attacker, target] = seenThrough(c, t, attacker, target);
    // Help: Advantage on the next attack roll by one of the helper's allies against the target.
    const help = e.helps.find(
      (h) => h.on === t.id && h.skill === null && h.by !== c.id && alliesOf(e, h.by, c),
    );
    const modes: ModeReason[] = help ? [modeReason("advantage", helpReason(help.by, t))] : [];
    modes.push(...spatial.modes);
    // Vex: Advantage on c's next attack roll against t; Sap: Disadvantage on c's next attack roll.
    const vex = e.masteries.find((m) => m.mastery === "vex" && m.by === c.id && m.on === t.id);
    const sap = e.masteries.find((m) => m.mastery === "sap" && m.on === c.id);
    if (vex) modes.push(modeReason("advantage", vexReason(c, t)));
    // Studied Attacks: "Advantage on your next attack roll against that creature" (our addition).
    const studied = e.masteries.find(
      (m) => m.mastery === "studied" && m.by === c.id && m.on === t.id,
    );
    if (studied) modes.push(modeReason("advantage", studiedReason(c, t)));
    // Steady Aim: "Advantage on your next attack roll on the current turn" (our addition).
    const steady = c.steady?.advantage === true && current()?.id === c.id;
    if (steady) modes.push(modeReason("advantage", message("reason.steady_aim")));
    // The Assassin (our addition): Advantage on whoever hasn't started a turn yet in the first round.
    const ambushes = e.round === 1 && attacker.rules.includes("surprising_strikes");
    if (ambushes && e.order.indexOf(t.id) > e.turn)
      modes.push(modeReason("advantage", message("reason.surprising_strikes", { name: t.name })));
    if (sap) modes.push(modeReason("disadvantage", sapReason(sap.by)));
    // Guiding Bolt: Advantage on the next attack roll against t, whoever makes it.
    const mark = e.marks.find(
      (m) => m.on === t.id && m.kind === "advantage_against" && !(m.others && m.by === c.id),
    );
    if (mark) modes.push(modeReason("advantage", markReason(mark)));
    modes.push(...traitModes(c, t, !!spatial.ally_adjacent, line?.kind === "melee"));
    // Ill-Wishing: Advantage and more damage against a creature under one of its witch's curses.
    const cursed =
      !!line?.hunts_cursed && !!c.summon && cursesOf(e, ctx, t.id, c.summon.by).length > 0;
    if (cursed) {
      const why = message("reason.trait", { name: c.name, trait: attackName });
      modes.push(modeReason("advantage", why));
    }
    // What a stat block's attack looks at (P31): Advantage against whom it holds, a charge, blood.
    if (line && lineBusy(e, line, c, t, attacker.bloodied))
      fail(message("refusal.attack_busy", { name: c.name, attack: attackName, target: t.name }));
    if (line?.advantage && lineAdvantage(e, line, c, t, target)) {
      const why = message("reason.its_attack", {
        name: c.name,
        attack: attackName,
        target: t.name,
      });
      modes.push(modeReason("advantage", why));
    }
    if (attachedTo(e, c.id) === t.id && line?.brings?.some((x) => x.place === "attached")) {
      // "While attached to a target, the darkmantle … has Advantage on its attack rolls."
      const why = message("reason.its_attack", {
        name: c.name,
        attack: attackName,
        target: t.name,
      });
      if (clingsWell(c)) modes.push(modeReason("advantage", why));
    }
    const charged =
      c.run && t.position
        ? chargedFeet([...c.run], spaceOf(ctx, c), t.position, spaceOf(ctx, t))
        : 0;
    const holds = new Set<DamageWhen>();
    holds.add(heldBySomeone(c, t) ? "grappled" : "unless_grappled");
    // "If the target is a Large or smaller creature and the boar moved 20+ feet straight toward it":
    // the size counts for the extra damage as it does for falling Prone.
    const most = line?.brings?.find((x) => x.charge && x.max_size)?.max_size;
    const runs = !!line?.charge && charged >= line.charge;
    holds.add(runs && (!most || special.smallEnough(t, most)) ? "charge" : "unless_charge");
    if (creatureTypeOf(ctx, t).toLowerCase() === "undead") holds.add("undead");
    holds.add(attacker.bloodied ? "bloodied" : "unless_bloodied");
    holds.add(target.bloodied ? "target_bloodied" : "unless_target_bloodied");
    // Faerie Fire: Advantage on every attack roll against t, "if the attacker can see it".
    for (const m of outlinesSeen(c, t)) {
      modes.push(modeReason("advantage", outlinedReason(m)));
    }
    modes.push(...guardModes(c, t, melee));
    // Boots of Speed (our addition).
    if (options.opportunity && target.rules.includes("quick_heels")) {
      modes.push(modeReason("disadvantage", message("reason.quick_heels", { name: t.name })));
    }
    // Our additions, for the Ranger (SRD pp. 59 and 61).
    modes.push(...hunterModes(c, t, attacker, target));
    if (options.opportunity && target.rules.includes("escape_the_horde"))
      modes.push(modeReason("disadvantage", message("reason.escape_the_horde")));
    // Vicious Mockery: Disadvantage on c's next attack roll.
    const once = onceMarks(c, line?.item);
    modes.push(...once.map((m) => onceReason(c, m)));
    modes.push(...curseModes(c, t));
    // Charged (P38): "once per turn", and no longer once Glass Antlers have shattered.
    const force =
      !c.shattered && !c.riders_used.includes("charged")
        ? traitWith(defOf(ctx, c), "charged")
        : undefined;
    // Fight as One (P38), for a creature that another of the band has hit.
    const band =
      c.banded?.includes(t.id) && !c.riders_used.includes("together")
        ? traitWith(defOf(ctx, c), "together")
        : undefined;
    // Radiant Strikes (p. 56): "a Melee weapon or an Unarmed Strike"; Divine Favor: "Your attacks
    // with weapons deal an extra 1d4 Radiant damage on a hit."
    const more = [
      ...(attacker.rules.includes("radiant_strikes") &&
      line?.kind === "melee" &&
      (line.weapon || line.name === "Unarmed Strike")
        ? [{ dice: "1d8", type: "radiant" }]
        : []),
      // Crusader's Mantle (P35) adds to an Unarmed Strike as well.
      ...modifiersOn(e, c.id).flatMap(({ modifier: { weapon_damage: extra } }) =>
        extra && (line?.weapon || (extra.unarmed && line?.name === "Unarmed Strike"))
          ? [{ dice: extra.dice, type: extra.type }]
          : [],
      ),
      ...(melee
        ? modifiersOn(e, c.id).flatMap(({ modifier: m, mark }) =>
            m.melee_damage && (!m.once || (current()?.id === c.id && !mark.ends?.skip_current))
              ? [m.melee_damage]
              : [],
          )
        : []),
      ...modifiersOn(e, c.id).flatMap(({ modifier: m }) => (m.next_hit ? [m.next_hit] : [])),
      ...(force?.charged ? [force.charged] : []),
      ...(band?.together ? [band.together] : []),
      ...suffered(c, t),
      ...boosted(c, t, options.element),
    ];
    // Savage Attacker: "Once per turn when you hit a target with a weapon".
    const savage =
      attacker.rules.includes("savage_attacker") &&
      line?.weapon === true &&
      !c.riders_used.includes("savage-attacker");
    // Aura of Authority: Advantage on attack rolls.
    const authority = authorityOver(e, ctx, c);
    if (authority) {
      modes.push(modeReason("advantage", message("reason.aura_of_authority", { name: authority })));
    }
    // Hunter's Mark, Hex: extra damage when its caster hits the marked creature.
    const quarry = e.marks.filter(
      (m) =>
        m.kind === "quarry" &&
        m.by === c.id &&
        m.on === t.id &&
        m.damage &&
        (!m.item || m.item === line?.item),
    );
    // Oathbow (our addition): Advantage against its sworn enemy, and "While your sworn enemy lives,
    // you have Disadvantage on attack rolls with all other weapons."
    for (const m of e.marks) {
      if (m.kind !== "quarry" || m.by !== c.id || !m.item || outOfFight(ctx, find(m.on))) continue;
      if (m.item !== line?.item) {
        const why = message("reason.other_enemy", { name: c.name, item: m.label });
        if (line && withWeapon(line)) modes.push(modeReason("disadvantage", why));
      } else if (m.on === t.id) {
        modes.push(modeReason("advantage", message("reason.sworn_enemy", { name: c.name })));
      }
    }
    // Sundering Blow: +5 to the next attack roll against it by another creature.
    const sundered = e.marks.find((m) => m.on === t.id && m.kind === "sundered" && m.by !== c.id);
    if (sundered) notes.push(message("brutal.sundered_bonus", { name: c.name, target: t.name }));
    // What a magic weapon does only to some creatures (Dragon Slayer; our addition).
    const foe = creatureTypeOf(ctx, t).toLowerCase();
    const thrown = line?.kind === "melee" && (options.thrown ?? false);
    const versus = (line?.on_hit ?? [])
      .filter((h) => (!h.versus.length || h.versus.includes(foe)) && !h.not_versus.includes(foe))
      .filter((h) => (h.versus.length || h.not_versus.length || h.thrown) && (!h.thrown || thrown))
      .reduce((sum, h) => sum + h.attack, 0);
    if (thrown && line?.throw_charge && line.item) payPower(c, line.item, undefined, 1);
    // Enlarge: "The target's attacks with its enlarged weapons or Unarmed Strikes deal an extra 1d4".
    const larger = modifiersOn(e, c.id).flatMap(({ modifier: m }) =>
      m.weapon_dice?.sign === "add" ? [{ dice: m.weapon_dice.dice, type: "weapon" }] : [],
    );
    const own = subclasses.attack(c, () => t, line, {
      melee,
      thrown: !!options.thrown,
      opportunity: !!options.opportunity,
      flurry: !!options.granted && !!c.granted_attacks?.feature?.endsWith(":flurry-of-blows"),
      lunged:
        (c.run?.length ?? 0) >= 2 &&
        !options.opportunity &&
        !options.granted &&
        current()?.id === c.id,
      more: options.more ?? [],
    });
    striking = true;
    let hit: AttackResult;
    try {
      // The attacker's conditions caused by this target (Grappled by it), from the effects.
      const against_source_of = e.effects
        .filter((x) => x.target === c.id && x.source === t.id)
        .map((x) => x.condition);
      hit = makeAttack(attacker, attackName, target, {
        rng,
        decide,
        mode: options.mode,
        two_handed: options.two_handed,
        riders,
        ally_adjacent: spatial.ally_adjacent,
        within_5ft: spatial.within_5ft,
        against_source_of,
        modes,
        light_extra: options.light_extra,
        cleave: options.cleave,
        thrown: options.thrown,
        forgo: strikes.forgo,
        ...(ambushes ? { rider_bonus: { rider: "sneak-attack", bonus: rogueLevel(c) } } : {}),
        extra_damage: [
          ...strikes.extra_damage,
          ...quarry.map((m) => m.damage as { dice: string; type: string }),
          ...more,
          ...larger,
        ],
        decoy: () => duplicateHit(c, t),
        forgo_advantage: strikes.forgo_advantage,
        bonus: (sundered ? 5 : 0) + versus,
        foe,
        parry: [
          (melee ? parryOf(t) : null) ?? guardOf(t, c) ?? shieldOf(t) ?? [],
          subclasses.guard(t),
        ].flat(),
        boost: own.boost,
        certain: own.certain,
        on_hit: own.on_hit,
        holds,
        savage,
        cursed,
        ...(options.damage_type &&
        (line?.pact_weapon ||
          (c.summon?.chain_master &&
            (options.damage_type === "necrotic" || options.damage_type === "radiant")))
          ? { damage_type: options.damage_type }
          : {}),
        redirected: t !== announced,
        redirect: (total) => {
          const ally = redirectAttack(c, t, attackName, total);
          if (ally) {
            t = ally;
            target = targetView();
            return target;
          }
          const { armor_class } = target;
          const guard = takesHitFor(c, t);
          if (!guard) return null;
          // It "takes the hit instead", so its own AC makes no difference.
          t = guard;
          target = targetView();
          return { ...target, armor_class };
        },
      });
    } catch (error) {
      if (error instanceof RangeError) fail(ruleReason(error));
      throw error;
    } finally {
      striking = false;
    }
    extendRage(c, t); // "Make an attack roll against an enemy" (SRD p. 28)
    if (current()?.id === c.id) c.attacked = true;
    c.attacked_ids = [...(c.attacked_ids ?? []), t.id];
    if (attacker.rules.includes("horde_breaker") && line?.weapon && current()?.id === c.id) {
      const from = { attack: attackName, thrown: !!options.thrown, target: t.id, ...struckAt(ctx, t) };
      c.horde = [...(c.horde ?? []), from];
    }
    if (hit.hit) t.hit_by = [...(t.hit_by ?? []), c.id];
    if (hit.hit) e.marks = e.marks.filter((m) => !(m.on === c.id && m.modifier?.next_hit));
    // Absorb Elements (P38): "the first time you hit".
    if (hit.hit && melee && current()?.id === c.id)
      e.marks = e.marks.filter(
        (m) => !(m.on === c.id && m.modifier?.melee_damage && m.modifier.once),
      );
    if (steady) c.steady = { advantage: false };
    if (hit.peerless_aim) c.aimed = true;
    if (hit.peerless_skill) spendUse(c, "bardic-inspiration", "peerless_skill");
    if (options.brutal?.length) c.riders_used.push("brutal-strike");
    if (options.cunning?.includes("stealth_attack") && c.hidden !== null) c.sneaking = true;
    else unhide(c, message("why.attack_roll"));
    useInspiration(c, hit.inspiration);
    if (help) e.helps = e.helps.filter((h) => h !== help);
    e.masteries = e.masteries.filter((m) => m !== vex && m !== sap && m !== studied);
    if (!hit.hit) study(c, t);
    e.marks = e.marks.filter((m) => m !== mark && m !== sundered && !once.includes(m));
    if (hit.hit && savage) c.riders_used.push("savage-attacker");
    if (hit.hit && force) c.riders_used.push("charged");
    if (hit.hit && band) c.riders_used.push("together");
    if (hit.hit && traitWith(defOf(ctx, c), "together")) {
      for (const x of e.combatants) {
        if (x !== c && x.monster === c.monster && alliesOf(e, x.id, c))
          x.banded = [...new Set([...(x.banded ?? []), t.id])];
      }
    }
    const rollMsg = message("attack.roll", {
      total: hit.total,
      ac: hit.target_ac,
      count: hit.reasons.length,
      reasons: [...hit.reason_messages],
    });
    if (!hit.hit) {
      notes.push(
        message("attack.miss", { name: c.name, target: t.name, attack: hit.attack, roll: rollMsg }),
      );
    } else {
      if (hit.riders.length) c.riders_used.push(...onceIds);
      c.hits.push(t.id);
      const unarmed = hit.attack === "Unarmed Strike";
      if (unarmed || line?.monk_weapon) {
        c.monk_hits = [...(c.monk_hits ?? []), { on: t.id, unarmed }];
      }
      if (line?.pact_weapon) {
        c.pact_hits = [...(c.pact_hits ?? []), { on: t.id, critical: hit.critical_hit }];
      }
      c.last_hit = {
        target: t.id,
        melee,
        critical: hit.critical_hit,
        weapon: line?.weapon === true,
        ...(line?.pact_weapon ? { pact: true } : {}),
      };
      notes.push(
        message("attack.hit", {
          critical: hit.critical_hit,
          name: c.name,
          target: t.name,
          attack: hit.attack,
          roll: rollMsg,
          dealt: dealtMsg(hit.instances),
        }),
      );
      let instances = [...hit.instances];
      // Sacred Weapon (P38): it "can deal Radiant damage", so it does when that hurts more.
      const holy = modifiersOn(e, c.id).find(
        ({ modifier: m }) => m.hallows?.attack === attackName,
      )?.modifier.hallows;
      if (holy) {
        const gets = (d: DamageInstance) =>
          adjustDamage(d, encounterCombatant(e, t.id, ctx).defenses).amount;
        const [first, ...rest] = instances;
        const other = first && { ...first, type: holy.type };
        if (first && other && gets(other) > gets(first)) instances = [other, ...rest];
      }
      // Smother: it can hold its target "instead of dealing damage" (P31).
      const other = line?.brings?.find((x) => x.instead);
      const smothers =
        other &&
        (!other.max_size || special.smallEnough(t, other.max_size)) &&
        (!other.holds || heldBy(e, c.id, attackName).length < other.holds) &&
        decide(
          decision(
            "instead",
            attacker,
            message("decision.instead", { name: c.name, target: t.name, label: attackName }),
            true,
          ),
        );
      if (smothers) instances = [];
      // Death Strike (our addition): a Sneak Attack that hits in the first round.
      if (
        e.round === 1 &&
        attacker.rules.includes("death_strike") &&
        hit.riders.includes("Sneak Attack")
      ) {
        const dc = 8 + attacker.modifiers.dex + attacker.proficiency_bonus;
        const save = rollSavingThrow(warded(c.id, t, encounterCombatant(e, t.id, ctx)), "con", dc, {
          rng,
          decide,
        });
        const told = { name: t.name, success: save.success, save: saveText(save) };
        notes.push(message("assassin.death_strike", told));
        spendLegendaryResistance(t, save);
        if (!save.success) instances = instances.map((d) => ({ ...d, amount: 2 * d.amount }));
      }
      // Uncanny Dodge: the target's reaction once it knows it's hit.
      const dodge = reactionThatHalves(t, c);
      const hits = { name: c.name, target: t.name, attack: hit.attack, roll: rollMsg };
      if (
        dodge &&
        decide(
          decision(
            "uncanny_dodge",
            target,
            message("decision.halve", { ...hits, reaction: dodge }),
            true,
          ),
        )
      ) {
        t.used.reaction = true;
        instances = instances.map((d) => ({ ...d, amount: Math.floor(d.amount / 2) }));
        notes.push(message("reaction.halves", { name: t.name, reaction: dodge }));
      }
      // Beguiling Defenses (Archfey Patron; our addition).
      const beguiled = instances.some((d) => d.amount > 0) && subclasses.beguiles(t, c);
      if (beguiled) instances = instances.map((d) => ({ ...d, amount: Math.floor(d.amount / 2) }));
      // Deflect Attacks: the target's reaction takes 1d10 + modifiers off the attack's damage.
      const deflect: (Reducing & { pays?: () => number }) | null =
        reactionThatReduces(t, !!line && withWeapon(line), melee) ?? subclasses.parries(t, melee);
      if (
        deflect &&
        (!deflect.types.length || instances.some((d) => deflect.types.includes(d.type ?? "")))
      ) {
        const ask = message("decision.reduce", { ...hits, reaction: deflect.name });
        const view = encounterCombatant(e, t.id, ctx);
        if (decide(decision("deflect_attacks", view, ask, true))) {
          t.used.reaction = true;
          const sides = deflect.pays?.();
          const reduce = [
            { dice: sides ? `1d${sides}` : deflect.dice, bonus: deflect.bonus, type: "none" },
          ];
          let cut = rollDamage(reduce, { rng }).total;
          const total = instances.reduce((a, d) => a + d.amount, 0);
          notes.push(
            message("reaction.reduces", {
              name: t.name,
              reaction: deflect.name,
              amount: Math.min(cut, total),
            }),
          );
          instances = instances.map((d) => {
            const off = Math.min(d.amount, cut);
            cut -= off;
            return { ...d, amount: d.amount - off };
          });
          // "If you reduce the damage to 0, you can expend 1 Focus Point to redirect": until the
          // next action, with the attack's (first) damage type.
          if (!deflect.pays && instances.every((d) => d.amount === 0)) {
            t.deflected = {
              type: instances[0]?.type ?? null,
              melee,
              attacker: c.id,
            };
          }
        }
      }
      instances = deflected(t, c, instances, melee);
      // Rakshasa: "Vulnerabilities Piercing damage from weapons wielded by creatures under the
      // effect of a Bless spell" (our addition).
      const opened = traitWith(defOf(ctx, t), "opened_by")?.opened_by;
      const blessed = e.marks.some((m) => m.on === c.id && m.label === opened?.spell);
      const weapons = Object.values(ctx.catalog.weapons).map((w) => w.name);
      if (opened && blessed && line && usesWeapon(line, weapons)) t.exposed = [opened.type];
      const { defenses } = encounterCombatant(e, t.id, ctx);
      const hurt = instances.flatMap((d) =>
        adjustDamage(d, defenses).amount > 0 ? [d.type ?? ""] : [],
      );
      // Shield of Missile Attraction (our addition).
      const shot = line?.kind === "ranged" && withWeapon(line);
      const halved = shot && target.rules.includes("missile_resistance");
      const resistances = halved ? { resistances: ["all"] } : {};
      const { taken, dropped } = measured(t, () => {
        if (instances.length)
          applyTo(t, [{ type: "damage", instances, critical: hit.critical_hit, ...resistances }]);
      });
      delete t.exposed;
      if (beguiled)
        subclasses.beguiled(
          t,
          c,
          instances.reduce((sum, d) => sum + adjustDamage(d, defenses).amount, 0),
        );
      if (line) afterTouching(c, t, line, melee, hurt);
      if (melee) strikesBack(t, c);
      if (options.by_reaction) stopsShort(c, t, options.by_reaction);
      if (line?.on_hit) itemHits(c, t, line, hit, target.hp, thrown);
      // Superior Hunter's Prey: "when you deal damage to a creature marked by your Hunter's Mark".
      if (isPrey(c, t) && Object.keys(taken).length) c.prey = t.id;
      if (line?.brings?.length) {
        special.apply(
          c,
          t,
          line.brings.filter((x) => !!x.instead === !!smothers),
          {
            label: attackName,
            reach: line.reach ?? 5,
            advantage: hit.roll.mode === "advantage",
            charged,
            taken,
            dropped,
          },
        );
      }
      struck(t, c);
    }
    // Riposte: "On a miss, the pirate makes one Rapier attack against the triggering creature".
    if (!hit.hit && hit.parry) {
      const back = t.monster === null ? null : monsterDef(ctx, t).reactions;
      const rule = back?.find((x) => x.name === hit.parry?.feature)?.reacts;
      if (rule?.to === "hit" && rule.strikes) ripostes(t, c, rule.strikes);
    }
    // "Once it hits a target, the ammunition is no longer magical", and half of what misses is
    // lost: each shot takes one (our addition).
    if (line?.ammunition) useUp(c, line.ammunition);
    if (line?.mastery && options.mastery !== false && !hit.decoy) {
      applyMastery(c, t, attacker, line, hit, options.cleave ?? false);
    }
    const root = hit.hit && line && !hit.decoy ? subclasses.roots(c, t, line) : null;
    if (root && line) applyMastery(c, t, attacker, { ...line, mastery: root }, hit, true);
    if (hit.hit) applyStrikes(c, t, attacker, options);
    own.done(hit);
    return hit;
  };
  /** Whether `t` is marked by the Hunter's Mark of `c`. */
  const isPrey = (c: EncounterCombatant, t: EncounterCombatant): boolean =>
    e.marks.some(
      (m) => m.kind === "quarry" && m.by === c.id && m.on === t.id && m.label === "Hunter's Mark",
    );
  /**
   * For the Ranger, with attacks and spells alike: Precise Hunter (SRD p. 59), "Advantage on attack
   * rolls against the creature currently marked by your Hunter's Mark", and Multiattack Defense
   * (p. 61), "When a creature hits you with an attack roll, that creature has Disadvantage on all
   * other attack rolls against you this turn."
   */
  const hunterModes = (
    c: EncounterCombatant,
    t: EncounterCombatant,
    attacker: Combatant,
    target: Combatant,
  ): ModeReason[] => [
    ...(attacker.rules.includes("precise_hunter") && isPrey(c, t)
      ? [modeReason("advantage", message("reason.precise_hunter"))]
      : []),
    ...(t.hit_by?.includes(c.id) && target.rules.includes("multiattack_defense")
      ? [modeReason("disadvantage", message("reason.multiattack_defense"))]
      : []),
  ];
  /**
   * Superior Hunter's Prey (p. 61) comes "when you deal damage to a creature marked by your Hunter's
   * Mark", with a spell too. Remembers that when `what` does any.
   */
  const hunts = (c: EncounterCombatant, t: EncounterCombatant, what: () => void): void => {
    if (!isPrey(c, t)) return what();
    if (Object.keys(measured(t, what).taken).length) c.prey = t.id;
  };
  /** Whether `c` holds `t` in its grapple. */
  const heldBySomeone = (c: EncounterCombatant, t: EncounterCombatant): boolean =>
    e.effects.some((x) => x.condition === "grappled" && x.target === t.id && x.source === c.id);
  /** A darkmantle attached to its target has Advantage against it (P31). */
  const clingsWell = (c: EncounterCombatant): boolean =>
    c.monster !== null &&
    monsterDef(ctx, c).actions.some((x) => x.attack?.on_hit?.some((y) => y.clings));
  /** Deflect Missile (P31): less damage from a missile, and at 0 it goes on to someone else. */
  const deflected = (
    t: EncounterCombatant,
    by: EncounterCombatant,
    instances: DamageInstance[],
    melee: boolean,
  ): DamageInstance[] => {
    if (melee || t.monster === null) return instances;
    const found = monsterDef(ctx, t).reactions.find((x) => x.reacts?.to === "missile");
    if (found?.reacts?.to !== "missile") return instances;
    const { types, dice: die, bonus } = found.reacts;
    if (!instances.some((d) => d.amount > 0 && types.includes(d.type ?? ""))) return instances;
    if (!reactsWith(t, found.name, by)) return instances;
    let cut = rollDamage([{ dice: die, bonus, type: "none" }], { rng }).total;
    const total = instances.reduce((sum, d) => sum + d.amount, 0);
    const amount = Math.min(cut, total);
    notes.push(message("reaction.reduces", { name: t.name, reaction: found.name, amount }));
    const left = instances.map((d) => {
      const off = Math.min(d.amount, cut);
      cut -= off;
      return { ...d, amount: d.amount - off };
    });
    const { save } = found;
    if (save && left.every((d) => d.amount === 0)) {
      const inRange = (x: EncounterCombatant) =>
        !outOfFight(ctx, x) &&
        !alliesOf(e, x.id, t) &&
        (feetApart(ctx, t, x) ?? 0) <= (save.range ?? 60) &&
        canSee(e, ctx, t, x);
      const at = inRange(by)
        ? by
        : e.combatants
            .filter(inRange)
            .sort((a, b) => (feetApart(ctx, t, a) ?? 0) - (feetApart(ctx, t, b) ?? 0))[0];
      if (at) monsterSave(t, found.name, save, at);
    }
    return left;
  };
  /** No Farther (P38): "On a hit, that creature's Speed is 0 until the end of the turn." */
  const stopsShort = (c: EncounterCombatant, t: EncounterCombatant, name: string): void => {
    const found = monsterDef(ctx, c).reactions.find((x) => x.name === name);
    if (found?.reacts?.to !== "enters" || outOfFight(ctx, t)) return;
    const modifiers = [ModifierSchema.parse({ speed_zero: true })];
    special.apply(c, t, [{ ...EMPTY, until: "end_of_turn", modifiers }], { label: name });
  };
  /** Someone hit it: a reaction that uses another of its abilities (Reflexive Antennae; P31). */
  const struck = (t: EncounterCombatant, by: EncounterCombatant): void => {
    if (t.monster === null || outOfFight(ctx, t)) return;
    const def = monsterDef(ctx, t);
    const found = def.reactions.find((x) => x.reacts?.to === "struck");
    if (found?.reacts?.to !== "struck") return;
    const { uses, lashes } = found.reacts;
    if (lashes) return;
    const save = def.actions.find((x) => x.name === uses)?.save;
    if (!save) return;
    const near = (x: EncounterCombatant) =>
      !outOfFight(ctx, x) &&
      !alliesOf(e, x.id, t) &&
      (feetApart(ctx, t, x) ?? 0) <= (save.range ?? 5);
    const at = near(by) ? by : e.combatants.find(near);
    if (at && reactsWith(t, found.name, by)) monsterSave(t, uses, save, at);
  };
  /**
   * Berserk Lashing of a Construct Spirit (P53), once the action that did the damage is over: its
   * attack against that creature if it can make it, or else half its Speed nearer to it.
   */
  const lashOut = (): boolean => {
    const all = lashed.splice(0);
    for (const { t, by } of all) {
      const found = lashOf(t);
      if (!found || !hasReaction(t) || outOfFight(ctx, t) || outOfFight(ctx, by)) continue;
      if (alliesOf(e, by.id, t) || !t.position || !by.position) continue;
      const line = encounterCombatant(e, t.id, ctx).attacks.find((x) => x.name === found.uses);
      const half = Math.floor(speedOf(ctx, t, e) / 10) * 5;
      const close = !!line && (feetApart(ctx, t, by) ?? 0) <= (line.reach ?? 5);
      if (!close && half < 5) continue;
      if (!reactsWith(t, found.name, by)) continue;
      if (close) ripostes(t, by, found.uses);
      else displace(t, by, half, "pull");
    }
    return all.length > 0;
  };
  /** One attack against whoever has just missed it, when that is within its reach (P31). */
  const ripostes = (t: EncounterCombatant, by: EncounterCombatant, attack: string): void => {
    const line = encounterCombatant(e, t.id, ctx).attacks.find((x) => x.name === attack);
    if (!line || outOfFight(ctx, by)) return;
    if ((feetApart(ctx, t, by) ?? 0) > (line.reach ?? 5)) return;
    const was = damager;
    damager = t;
    attackOn(t, by, attack, {});
    damager = was;
  };
  /**
   * Cunning Strike and Brutal Strike on an attack: checked before it's rolled (the features, the
   * Sneak Attack dice to forgo, Reckless Attack), and what changes in the roll.
   */
  const strikeOptions = (
    c: EncounterCombatant,
    attacker: Combatant,
    attackName: string,
    options: {
      riders?: readonly { rider: string }[];
      cunning?: readonly string[];
      brutal?: readonly string[];
      opportunity?: boolean;
    },
  ) => {
    if (!options.cunning?.length && !options.brutal?.length) {
      return { forgo: [], extra_damage: [], forgo_advantage: false };
    }
    const ref = c.character !== null ? characterRef(ctx, c) : null;
    const character = ref
      ? { sheet: computePlaySheet(ref.build, ref.state, ctx.catalog), state: ref.state }
      : null;
    // "one Strength-based attack roll of your choice on your turn" (SRD p. 29; our fix).
    if (options.brutal?.length && c.riders_used.includes("brutal-strike"))
      refuse(message("refusal.already_used_turn", { name: c.name, again: "Brutal Strike" }));
    // "Brutal Strike": on your turn, not with an Opportunity Attack.
    const turn = options.opportunity || current()?.id !== c.id ? false : undefined;
    try {
      return strikeDice(attacker, attackName, options, character, { turn });
    } catch (error) {
      if (error instanceof RangeError) fail(ruleReason(error));
      throw error;
    }
  };
  /** The Cunning Strike and Brutal Strike effects of a hit (SRD "Cunning Strike", "Brutal Strike"). */
  const applyStrikes = (
    c: EncounterCombatant,
    t: EncounterCombatant,
    attacker: Combatant,
    options: { cunning?: readonly string[]; brutal?: readonly string[] },
  ): void => {
    if (outOfFight(ctx, t) || t.defeated) return;
    const until = { at: "start" as const, of: c.id, count: 1, skip_current: false };
    // "the DC equals 8 plus your Dexterity modifier and Proficiency Bonus"
    const dc = 8 + attacker.modifiers.dex + attacker.proficiency_bonus;
    for (const effect of options.cunning ?? []) {
      if (effect === "stealth_attack") continue; // `sneaking`: it is looked at as the turn ends
      // On a map the caller makes the move itself, right after the attack (our change).
      if (effect === "withdraw" && settings.positions === "required") {
        const feet = Math.floor(speedOf(ctx, c, e) / 2);
        notes.push(message("cunning.withdraw", { name: c.name, feet }));
        continue;
      }
      if (effect === "withdraw") {
        const half = Math.floor(speedOf(ctx, c, e) / 2);
        c.extra_movement += half;
        c.disengaged = true;
        notes.push(message("cunning.withdraw", { name: c.name, feet: half }));
        continue;
      }
      if (effect === "trip" && ["huge", "gargantuan"].includes(sizeOf(ctx, t) ?? "")) {
        notes.push(message("cunning.too_large", { name: t.name }));
        continue;
      }
      if (effect === "trip") subclasses.tripsToo(c, t, dc);
      // Poison, Daze and Knock Out: a Constitution save; Trip and Obscure: Dexterity.
      const ability = ["poison", "daze", "knock_out"].includes(effect) ? "con" : "dex";
      const save = rollSavingThrow(warded(c.id, t, encounterCombatant(e, t.id, ctx)), ability, dc, {
        rng,
        decide,
        against: { poison: ["poisoned"], trip: ["prone"], knock_out: ["unconscious"] }[effect as string] ?? [],
      });
      notes.push(
        message("cunning.save", {
          effect,
          name: t.name,
          success: save.success,
          save: saveText(save),
        }),
      );
      spendLegendaryResistance(t, save);
      if (save.success) continue;
      if (effect === "poison" && attacker.rules.includes("envenom_weapons")) {
        envenom(t, c, ENVENOM);
        if (outOfFight(ctx, t) || t.defeated) return;
      }
      // "until the end of its next turn": during its own turn, that turn doesn't count.
      const itsNext = {
        at: "end" as const,
        of: t.id,
        count: 1,
        skip_current: current()?.id === t.id,
      };
      if (effect === "trip") applyTo(t, [{ type: "add_condition", condition: "prone" }]);
      else if (effect === "daze") {
        // "on its next turn, it can do only one of the following: move or take an action or a
        // Bonus Action"
        e.marks = e.marks.filter((m) => !(m.on === t.id && m.kind === "dazed"));
        e.marks.push({
          kind: "dazed",
          label: "Cunning Strike",
          by: c.id,
          on: t.id,
          ends: itsNext,
          damage: null,
        });
        notes.push(message("cunning.dazed", { name: t.name }));
      } else if (effect === "knock_out") {
        // "the Unconscious condition for 1 minute or until it takes any damage. The Unconscious
        // target repeats the save at the end of each of its turns"
        applyTo(t, [{ type: "add_condition", condition: "unconscious" }]);
        addEffects(t, ["unconscious"], {
          source: c.id,
          label: "Cunning Strike",
          concentration: false,
          ends: { at: "start", of: c.id, count: 10, skip_current: false },
          ends_on: ["damage"],
          repeat_save: { ability: "con", dc },
        });
      } else if (effect === "obscure") {
        // "the Blinded condition until the end of its next turn"
        applyTo(t, [{ type: "add_condition", condition: "blinded" }]);
        addEffects(t, ["blinded"], {
          source: c.id,
          label: "Cunning Strike",
          concentration: false,
          ends: itsNext,
        });
      } else {
        applyTo(t, [{ type: "add_condition", condition: "poisoned" }]);
        // "for 1 minute. At the end of each of its turns, the Poisoned target repeats the save"
        const hurts = attacker.rules.includes("envenom_weapons") ? { hurts: ENVENOM } : {};
        addEffects(t, ["poisoned"], {
          source: c.id,
          label: "Cunning Strike",
          concentration: false,
          ends: { at: "start", of: c.id, count: 10, skip_current: false },
          repeat_save: { ability: "con", dc, ...hurts },
        });
      }
    }
    const mark = (kind: "hamstrung" | "staggered" | "sundered", text: Message) => {
      e.marks = e.marks.filter((m) => !(m.on === t.id && m.kind === kind));
      e.marks.push({
        kind,
        label: "Brutal Strike",
        by: c.id,
        on: t.id,
        ends: { ...until },
        damage: null,
      });
      notes.push(text);
    };
    for (const effect of options.brutal ?? []) {
      if (effect === "forceful") {
        notes.push(message("brutal.forceful", { target: t.name, name: c.name }));
        displace(t, c, 15);
      } else if (effect === "hamstring") {
        mark("hamstrung", message("brutal.hamstring", { target: t.name, name: c.name }));
      } else if (effect === "staggering") {
        mark("staggered", message("brutal.staggering", { target: t.name, name: c.name }));
      } else {
        mark("sundered", message("brutal.sundering", { target: t.name }));
      }
    }
  };
  /** Open Hand Technique's Addle, Push or Topple on the creature a Flurry of Blows attack hit. */
  const openHandTechnique = (
    c: EncounterCombatant,
    t: EncounterCombatant,
    attacker: Combatant,
    technique: "addle" | "push" | "topple",
  ): void => {
    if (outOfFight(ctx, t) || t.defeated) return;
    if (technique === "addle") {
      // "The target can't make Opportunity Attacks until the start of its next turn."
      e.marks = e.marks.filter((m) => !(m.on === t.id && m.label === "Open Hand Technique"));
      e.marks.push({
        kind: "no_opportunity_attacks",
        label: "Open Hand Technique",
        by: c.id,
        on: t.id,
        ends: { at: "start", of: t.id, count: 1, skip_current: false },
        damage: null,
      });
      notes.push(
        message("mark.no_opportunity_attacks", { label: "Open Hand Technique", target: t.name }),
      );
      return;
    }
    // The Monk's Focus save DC: 8 + Wisdom modifier + Proficiency Bonus.
    const dc = 8 + attacker.modifiers.wis + attacker.proficiency_bonus;
    const ability = technique === "push" ? "str" : "dex";
    const save = rollSavingThrow(warded(c.id, t, encounterCombatant(e, t.id, ctx)), ability, dc, {
      rng,
      decide,
      against: technique === "topple" ? ["prone"] : [],
    });
    notes.push(
      message("technique.save", {
        technique,
        name: t.name,
        success: save.success,
        save: saveText(save),
      }),
    );
    spendLegendaryResistance(t, save);
    if (save.success) return;
    // "pushed up to 15 feet away from you": the table moves it.
    if (technique === "push") {
      notes.push(message("technique.pushed", { target: t.name, name: c.name }));
      displace(t, c, 15);
    } else applyTo(t, [{ type: "add_condition", condition: "prone" }]);
  };
  /** The attack's weapon mastery property (SRD "Mastery Properties"), after the attack. */
  const applyMastery = (
    c: EncounterCombatant,
    t: EncounterCombatant,
    attacker: Combatant,
    line: AttackLine,
    hit: AttackResult,
    cleaving: boolean,
  ): void => {
    const mastery = line.mastery?.toLowerCase();
    const modifier = line.ability ? attacker.modifiers[line.ability] : 0;
    const dealt = (hit.outcome?.dealt ?? 0) > 0;
    const until = (at: "start" | "end") => ({
      at,
      of: c.id,
      count: 1,
      skip_current: at === "end" && current()?.id === c.id,
    });
    if (!hit.hit) {
      // Graze: damage equal to the ability modifier on a miss.
      if (mastery === "graze" && modifier > 0 && !outOfFight(ctx, t)) {
        notes.push(
          message("mastery.graze", { target: t.name, amount: modifier, type: line.damage_type }),
        );
        applyTo(t, [{ type: "damage", instances: [{ amount: modifier, type: line.damage_type }] }]);
      }
      return;
    }
    // "If you hit a creature" (SRD p. 90): Cleave is against a second one, so it also comes after a
    // hit that dropped the first (our change).
    if (mastery === "cleave" && line.kind === "melee" && !cleaving && !c.cleave_used) {
      c.cleave = { attack: line.name, target: t.id, ...struckAt(ctx, t) };
      notes.push(message("mastery.cleave", { name: c.name, target: t.name, attack: line.name }));
    }
    if (outOfFight(ctx, t) || t.defeated) return;
    if (mastery === "vex" && dealt) {
      e.masteries.push({ mastery: "vex", by: c.id, on: t.id, ends: until("end") });
      notes.push(message("mastery.vex", { name: c.name, target: t.name }));
    } else if (mastery === "sap") {
      e.masteries.push({ mastery: "sap", by: c.id, on: t.id, ends: until("start") });
      notes.push(message("mastery.sap", { target: t.name }));
    } else if (mastery === "slow" && dealt) {
      e.masteries.push({ mastery: "slow", by: c.id, on: t.id, ends: until("start") });
      notes.push(message("mastery.slow", { target: t.name, name: c.name }));
    } else if (mastery === "topple") {
      const dc = 8 + modifier + attacker.proficiency_bonus;
      const save = rollSavingThrow(warded(c.id, t, encounterCombatant(e, t.id, ctx)), "con", dc, {
        rng,
        decide,
        against: ["prone"],
      });
      notes.push(
        message("mastery.topple", { target: t.name, success: save.success, save: saveText(save) }),
      );
      spendLegendaryResistance(t, save);
      if (!save.success) applyTo(t, [{ type: "add_condition", condition: "prone" }]);
    } else if (mastery === "push") {
      const size = encounterCombatant(e, t.id, ctx).size;
      if (!["huge", "gargantuan"].includes(size ?? "")) {
        notes.push(message("mastery.push", { name: c.name, target: t.name }));
        displace(t, c, 10);
      }
    }
  };
  /** Leading Evasion covers whoever makes the same save beside a Bard (P53; our addition). */
  const evading = (
    targets: readonly EncounterCombatant[],
    views: readonly Combatant[],
  ): Combatant[] => {
    const led = subclasses.evades(targets);
    return views.map((view, i) =>
      led.has(targets[i]?.id ?? "") ? { ...view, rules: [...view.rules, "evasion"] } : view,
    );
  };
  /** A saving throw effect used by `user` against targets, applied. */
  const saveEffectOn = (
    c: EncounterCombatant,
    user: Combatant,
    name: string,
    targetIds: readonly string[],
    cover?: Readonly<Record<string, Cover>>,
    area = false,
  ): SaveActionResult => {
    const targets = targetIds.map(find);
    const line = user.save_actions.find((a) => a.name === name);
    const relevant = line?.ability === "dex";
    preys = preysWith(c, name);
    let r: SaveActionResult;
    try {
      const combatants = targets.map((t) =>
        guarded(
          c,
          t,
          eased(
            line?.eased_by,
            t,
            withCover(
              encounterCombatant(e, t.id, ctx),
              coverFor(c, t, cover?.[t.id], { area, relevant }),
            ),
          ),
        ),
      );
      r = useSaveAction(user, name, evading(targets, combatants), { rng, decide });
    } catch (error) {
      if (error instanceof RangeError) fail(ruleReason(error));
      throw error;
    }
    c.extended = true; // forcing a saving throw extends Rage
    for (const hit of r.targets) {
      const t = targets[hit.target] as EncounterCombatant;
      saved(c, t, name, line ?? { ability: r.ability, dc: r.dc }, hit);
    }
    return r;
  };
  /** Moves through creatures, each of which saves as it is entered (`save.sweeps`; P31). */
  const sweepThrough = (
    c: EncounterCombatant,
    user: Combatant,
    line: SaveActionLine,
    path: readonly { x: number; y: number; altitude?: number }[] | undefined,
  ): SaveActionResult => {
    const { sweeps } = line;
    const to = path?.[path.length - 1];
    if (!sweeps || !path || !to || !c.position)
      return fail(message("refusal.needs_path", { name: c.name, ability: line.name }));
    if (!canMove(ctx, c, e)) refuse(message("refusal.cant_move_speed", { name: c.name }));
    const own = speedOf(ctx, c, e);
    const size = spaceOf(ctx, c);
    // From Below (P38): under the snow to a free space, where it bursts out among whoever is there.
    if (sweeps.bursts !== undefined) {
      const there = spaceAt(c, { x: to.x, y: to.y, altitude: 0 });
      const taken = ctx.grid?.standBlocked(to, size) || spaceTaken(c, { ...to, altitude: 0 });
      const bare = groundUnder(ctx, c)?.bare || groundUnder(ctx, there)?.bare;
      if (taken || bare) fail(message("refusal.square_blocked", { x: to.x, y: to.y }));
      if (gridDistance(c.position, 1, to, 1) > own)
        refuse(message("refusal.move_more_feet_turn", { name: c.name, left: own }));
      if (!waysUnder(e, ctx, c).has(squareKey(to)))
        fail(message("refusal.square_blocked", { x: to.x, y: to.y }));
      const before = zoneOccupants();
      putAt(c, { x: to.x, y: to.y, altitude: 0 });
      zoneEntries(before);
      const feet = sweeps.bursts;
      const near = e.combatants.filter(
        (x) =>
          x.id !== c.id &&
          x.position &&
          !x.altitude &&
          !x.ethereal &&
          !placeOf(e, x.id, c.id) &&
          !insideOf(e, x.id) &&
          !outOfFight(ctx, x) &&
          !groundUnder(ctx, x)?.bare &&
          (feetApart(ctx, c, x) ?? Number.POSITIVE_INFINITY) <= feet,
      );
      return saveEffectOn(
        c,
        user,
        line.name,
        near.map((x) => x.id),
      );
    }
    const over = (feet: number, left: number) => {
      if (feet > left) refuse(message("refusal.move_more_feet_turn", { name: c.name, left }));
    };
    if (sweeps.leap) {
      over(sweeps.costs ?? 0, own + c.extra_movement - c.moved);
      over(feetApart(ctx, c, spaceAt(c, { ...to, altitude: to.altitude ?? 0 })) ?? 0, sweeps.leap);
      c.moved += sweeps.costs ?? 0;
    } else over(path.length * 5, own);
    const met = new Set<string>();
    const results: SaveActionResult[] = [];
    const steps = sweeps.leap ? [to] : path;
    for (const step of steps) {
      const at = { ...(c.position as GridPoint), altitude: c.altitude };
      const next = { x: step.x, y: step.y, altitude: step.altitude ?? c.altitude };
      const far = Math.max(Math.abs(next.x - at.x), Math.abs(next.y - at.y));
      const why = sweeps.leap
        ? ctx.grid?.standBlocked(next, size)
        : far !== 1 ||
          stepBlocked(
            { ...terrainOf(e, ctx, c, c.altitude), creatures: new Map() },
            at,
            next,
            size,
          );
      if (why) fail(message("refusal.square_blocked", { x: next.x, y: next.y }));
      const inside = e.combatants.filter(
        (x) =>
          x.id !== c.id &&
          x.position &&
          !x.defeated &&
          !placeOf(e, x.id, c.id) &&
          !insideOf(e, x.id) &&
          !x.ethereal &&
          gridDistance(next, size, x.position, spaceOf(ctx, x)) === 0,
      );
      const big = inside.find((x) => !special.smallEnough(x, sweeps.max_size));
      if (big) fail(message("refusal.space", { taken: big.name }));
      const last = step === steps[steps.length - 1];
      if (last && sweeps.stops && inside.length)
        fail(message("refusal.space", { taken: inside[0]?.name ?? "" }));
      const before = zoneOccupants();
      putAt(c, next);
      zoneEntries(before);
      const ids = inside.filter((x) => !met.has(x.id) && !outOfFight(ctx, x)).map((x) => x.id);
      for (const id of ids) met.add(id);
      if (ids.length) results.push(saveEffectOn(c, user, line.name, ids));
      if (outOfFight(ctx, c)) break;
    }
    const all = results.flatMap((r) => r.targets).map((t, target) => ({ ...t, target }));
    const first = results[0] ?? useSaveAction(user, line.name, [], { rng, decide });
    return { ...first, targets: all };
  };
  /**
   * A wall spell placed from `from` to `to` (SRD wall spells): within the spell's range and its
   * length. Between squares, a segment from corner to corner; otherwise the squares of the line
   * (and, for Wall of Fire, those within its reach on the chosen side), with the creatures in the
   * wall's squares as the targets of its first save.
   */
  const placeWall = (
    c: EncounterCombatant,
    spell: SpellDef,
    at: NonNullable<Extract<EncounterAction, { type: "cast" }>["wall"]>,
  ): PlacedWall => {
    const spec = spell.mechanics?.wall ?? fail(message("refusal.isnt_wall", { spell: spell.name }));
    if (!c.position) fail(message("refusal.no_position_wall_needs", { name: c.name }));
    const me = { position: c.position, size: spaceOf(ctx, c) };
    const range = spellRangeFeet(spell);
    const { center, side } = at;
    const sides = center ? ["in", "out"] : ["left", "right"];
    if (side && !sides.includes(side)) {
      fail(message("refusal.choose_damaging_side_side", { spell: spell.name }));
    }
    const long = (feet: number) => {
      if (feet <= spec.length) return;
      fail(message("refusal.wall_too_long", { spell: spell.name, max: spec.length, feet }));
    };
    /** Its first save falls on whoever is in its squares. */
    const caught = (squares: readonly GridPoint[]) => {
      const own = new Set(squares.map(squareKey));
      return spell.mechanics?.save
        ? e.combatants
            .filter((x) => x.position && !outOfFight(ctx, x))
            .filter((x) =>
              inArea(own, { position: x.position as GridPoint, size: spaceOf(ctx, x) }),
            )
            .map((x) => x.id)
        : [];
    };
    const plain = (list: readonly GridPoint[]) => list.map(({ x, y }) => ({ x, y }));
    const breaks = (sections: GridWall[][]): Pick<PlacedWall, "breaks"> => {
      if (!spec.breaks) return {};
      const { hp, ...rest } = spec.breaks;
      const copy = ({ from, to }: GridWall) => ({ from: { ...from }, to: { ...to } });
      return {
        breaks: {
          ...rest,
          sections: sections.map((x, i) => ({ id: `s${i + 1}`, hp, segments: x.map(copy) })),
        },
      };
    };
    if (center) {
      // A ring or a dome: its middle is a corner of the grid.
      const radius = at.radius ?? spec.round ?? 0;
      if (!spec.round || radius > spec.round) {
        fail(message("refusal.wall_not_round", { spell: spell.name, max: spec.round ?? 0 }));
      }
      const d = distanceToPoint(me, center);
      if (range !== null && d > range)
        refuse(message("refusal.point_feet_away_out_2", { d, spell: spell.name }));
      if (spec.between) {
        const inside = disc(center, radius);
        const edges = outlineOf(inside);
        // Other rings are made of the wall's own sections. A Prismatic Wall is "a globe up to 30 feet in
        // diameter" instead of its 90 feet (p. 155).
        if (spell.mechanics?.unique !== "prismatic_wall") long(edges.length * 5);
        // Round the ring, so that two edges next to each other make a section of 10 feet.
        const turn = ({ from, to }: GridWall) =>
          Math.atan2((from.y + to.y) / 2 - center.y, (from.x + to.x) / 2 - center.x);
        edges.sort((p, q) => turn(p) - turn(q));
        const sections = edges.flatMap((_, i) => (i % 2 ? [] : [edges.slice(i, i + 2)]));
        return {
          squares: [],
          zone: [],
          segments: edges.map(({ from, to }) => ({ from: { ...from }, to: { ...to } })),
          targets: [],
          inside,
          side: side ?? "out",
          ...breaks(sections),
        };
      }
      // Squares all the way round what is inside, so that nobody slips through at a corner.
      const inside = disc(center, radius - 5);
      const within = new Set(inside.map(squareKey));
      const near = (list: readonly GridPoint[], steps: number, not: ReadonlySet<string>) => {
        const found = new Map<string, GridPoint>();
        for (const p of list) {
          for (let dx = -steps; dx <= steps; dx++) {
            for (let dy = -steps; dy <= steps; dy++) {
              const q = { x: p.x + dx, y: p.y + dy };
              if (!not.has(squareKey(q))) found.set(squareKey(q), q);
            }
          }
        }
        return [...found.values()];
      };
      const ring = near(inside, 1, within);
      const own = new Set(ring.map(squareKey));
      if (spec.side && !side) {
        fail(message("refusal.choose_damaging_side_side", { spell: spell.name }));
      }
      const beyond = spec.side
        ? near(ring, spec.side / 5, own).filter((p) => within.has(squareKey(p)) === (side === "in"))
        : [];
      return {
        squares: plain(ring),
        zone: plain([...ring, ...beyond]),
        segments: [],
        targets: caught(ring),
      };
    }
    const from = at.from ?? null;
    const to = at.to ?? null;
    if (!from || !to) {
      return fail(
        message("refusal.place_wall", { spell: spell.name, example: "`wall: {from, to}`" }),
      );
    }
    const steps = Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y));
    if (spec.between) {
      long(steps * 5);
      for (const p of [from, to]) {
        const d = distanceToPoint(me, p);
        if (range !== null && d > range)
          refuse(message("refusal.point_feet_away_out_2", { d, spell: spell.name }));
      }
      // Sections of 10 feet, where that comes out on corners of the grid.
      const [dx, dy] = [to.x - from.x, to.y - from.y];
      const even = !dx || !dy || Math.abs(dx) === Math.abs(dy);
      const point = (i: number) => ({
        x: from.x + Math.sign(dx) * Math.min(i, Math.abs(dx)),
        y: from.y + Math.sign(dy) * Math.min(i, Math.abs(dy)),
      });
      const sections: GridWall[][] = [];
      if (even) {
        for (let i = 0; i < steps; i += 2) {
          sections.push([{ from: point(i), to: point(Math.min(steps, i + 2)) }]);
        }
      } else sections.push([{ from: { ...from }, to: { ...to } }]);
      return {
        squares: [],
        zone: [],
        segments: spec.breaks
          ? sections.flat().map((w) => ({ from: { ...w.from }, to: { ...w.to } }))
          : [{ from: { ...from }, to: { ...to } }],
        targets: [],
        ...(side ? { side } : {}),
        ...breaks(sections),
      };
    }
    const line = [from, ...straightPath(from, to)];
    long(line.length * 5);
    for (const p of [from, to]) {
      const d = gridDistance(p, 1, me.position, me.size);
      if (range !== null && d > range)
        refuse(message("refusal.feet_away_out_range_2", { x: p.x, y: p.y, d, spell: spell.name }));
    }
    const keys = new Set(line.map(squareKey));
    const zone = [...line];
    if (spec.side) {
      if (!side) fail(message("refusal.choose_damaging_side_side", { spell: spell.name }));
      const dx = Math.sign(to.x - from.x);
      const dy = Math.sign(to.y - from.y);
      if (!dx && !dy) fail(message("refusal.one_square_wall_no", { spell: spell.name }));
      // Left of the direction from `from` to `to` (y grows downward).
      const [nx, ny] = side === "left" ? [dy, -dx] : [-dy, dx];
      for (const p of line) {
        for (let k = 1; k <= spec.side / 5; k++) {
          const q = { x: p.x + nx * k, y: p.y + ny * k };
          if (!keys.has(squareKey(q))) {
            keys.add(squareKey(q));
            zone.push(q);
          }
        }
      }
    }
    return { squares: plain(line), zone: plain(zone), segments: [], targets: caught(line) };
  };
  /** The free place nearest to where a creature is, within some feet, that `fits`. */
  const nearestPlace = (
    t: EncounterCombatant,
    feet: number,
    fits: (at: GridPoint) => boolean,
  ): GridPoint | null => {
    const from = t.position;
    if (!from) return null;
    const size = spaceOf(ctx, t);
    const blocked = new Set(e.map.blocked.map(squareKey));
    const found: { at: GridPoint; far: number }[] = [];
    const reach = Math.floor(feet / 5);
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) {
        const at = { x: from.x + dx, y: from.y + dy };
        const to = { ...at, altitude: t.altitude };
        if (ctx.grid?.standBlocked(to, size) || spaceTaken(t, to) || !fits(at)) continue;
        if (blocked.has(squareKey(at))) continue;
        found.push({ at, far: Math.max(Math.abs(dx), Math.abs(dy)) + Math.hypot(dx, dy) / 100 });
      }
    }
    found.sort((a, b) => a.far - b.far);
    return found[0]?.at ?? null;
  };
  /**
   * What a wall does as it appears: "If the wall cuts through a creature's space when it appears,
   * the creature is pushed to one side of the wall (you choose which side)". And Wall of Stone (p.
   * 173): a creature shut in on all sides "can make a Dexterity saving throw. On a success, it can
   * use its Reaction to move up to its Speed so that it is no longer enclosed by the wall".
   */
  const wallRises = (
    c: EncounterCombatant,
    spell: SpellDef,
    wall: PlacedWall,
    dc: number,
  ): EncounterCombatant[] => {
    const pushed: EncounterCombatant[] = [];
    if (!wall.segments.length) return pushed;
    const closed = wall.inside ? new Set(wall.inside.map(squareKey)) : null;
    const middle = (p: GridPoint) => ({ x: p.x + 0.5, y: p.y + 0.5 });
    const squares = (at: GridPoint, size: number) => {
      const out: GridPoint[] = [];
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++) out.push({ x: at.x + x, y: at.y + y });
      return out;
    };
    const cut = (at: GridPoint, size: number) =>
      squares(at, size).some((p) =>
        [
          { x: p.x + 1, y: p.y },
          { x: p.x, y: p.y + 1 },
        ].some(
          (q) =>
            q.x < at.x + size &&
            q.y < at.y + size &&
            wall.segments.some((w) => segmentsMeet(middle(p), middle(q), w.from, w.to)),
        ),
      );
    // Prismatic Wall (p. 155): "If you position the wall in a space occupied by a creature, the
    // spell ends instantly without effect." It isn't cast there at all.
    const amid =
      spell.mechanics?.unique === "prismatic_wall" &&
      e.combatants.find((x) => x.position && cut(x.position, spaceOf(ctx, x)));
    if (amid) fail(message("refusal.wall_amid", { spell: spell.name, name: amid.name }));
    const first = wall.segments[0] as GridWall;
    const last = wall.segments.at(-1) as GridWall;
    /** Which side of the wall a place is on. */
    const sideOf = (at: GridPoint, size: number) => {
      if (closed) return closed.has(squareKey(at)) ? "in" : "out";
      const [vx, vy] = [last.to.x - first.from.x, last.to.y - first.from.y];
      const turn = vx * (at.y + size / 2 - first.from.y) - vy * (at.x + size / 2 - first.from.x);
      return turn < 0 ? "left" : "right";
    };
    for (const t of e.combatants) {
      if (!t.position || outOfFight(ctx, t)) continue;
      const size = spaceOf(ctx, t);
      if (!cut(t.position, size)) continue;
      const free = (at: GridPoint) => !cut(at, size);
      const to =
        nearestPlace(t, 30, (at) => free(at) && (!wall.side || sideOf(at, size) === wall.side)) ??
        nearestPlace(t, 30, free);
      if (!to) continue;
      putAt(t, { ...to, altitude: t.altitude });
      notes.push(message("wall.pushes", { spell: spell.name, name: t.name }));
      pushed.push(t);
    }
    const slips = spell.mechanics?.wall?.slips_out;
    if (!slips || !closed) return pushed;
    for (const t of e.combatants) {
      if (!t.position || outOfFight(ctx, t) || alliesOf(e, t.id, c)) continue;
      const size = spaceOf(ctx, t);
      if (sideOf(t.position, size) !== "in") continue;
      const save = rollSavingThrow(warded(c.id, t, encounterCombatant(e, t.id, ctx)), slips, dc, {
        rng,
        decide,
        why: spell.name,
      });
      spendLegendaryResistance(t, save);
      notes.push(
        message("wall.encloses", {
          spell: spell.name,
          name: t.name,
          success: save.success,
          save: saveText(save),
        }),
      );
      const speed = Math.max(speedOf(ctx, t, e), speedOf(ctx, t, e, "fly"));
      if (!save.success || !hasReaction(t) || speed < 5) continue;
      const out = (at: GridPoint) =>
        !cut(at, size) && squares(at, size).every((p) => !closed.has(squareKey(p)));
      const to = nearestPlace(t, speed, out);
      if (!to) continue;
      t.used.reaction = true;
      const before = zoneOccupants();
      putAt(t, { ...to, altitude: t.altitude });
      notes.push(message("wall.slips_out", { name: t.name }));
      zoneEntries(before);
    }
    return pushed;
  };
  /** The save DC a creature casts a spell with. */
  const spellDc = (c: EncounterCombatant, spell: SpellDef): number =>
    casterLine(c, spell)?.save_dc ?? 0;
  /** A spell's components as a stat block casts it: "requiring no Material components". */
  const lineComponents = (
    c: EncounterCombatant,
    line: ReturnType<typeof monsterSpells>[number],
    spell: SpellDef,
  ): string => {
    const text = monsterDef(ctx, c)[line.section].find((x) => x.name === line.action)?.text ?? "";
    if (/requiring no (spell )?components/i.test(text)) return "";
    if (/requiring no Material components/i.test(text))
      return spell.components.replace(/,? ?\bM\b.*$/, "");
    return spell.components;
  };
  /** An item in a character's inventory. */
  const carried = (c: EncounterCombatant, id: string) =>
    characterRef(ctx, c).state.inventory.find((x) => x.item === id);
  /** The space a creature would fill somewhere. */
  const spaceAt = (t: EncounterCombatant, to: AirPoint) => ({
    ...t,
    position: { x: to.x, y: to.y },
    altitude: to.altitude ?? 0,
  });
  /** Why it can't be somewhere: a wall, the edge of the map, or someone else. */
  const checkFree = (t: EncounterCombatant, to: AirPoint): void => {
    const size = spaceOf(ctx, t);
    const blocked = new Set(e.map.blocked.map(squareKey));
    const stands =
      ctx.grid?.standBlocked(to, size) ?? (blocked.has(squareKey(to)) ? "it is blocked" : null);
    if (stands) fail(message("refusal.cant_move", { name: t.name, x: to.x, y: to.y, why: stands }));
    const taken = spaceTaken(t, to);
    if (taken) fail(message("refusal.space", { taken: taken.name }));
  };
  /** Misty Step: "up to 30 feet to an unoccupied space you can see". */
  const checkTeleport = (
    c: EncounterCombatant,
    spell: SpellDef,
    to: AirPoint | undefined,
    /** `false`: something appears there, and `c` stays where it is. */
    goes = true,
  ): void => {
    const feet = spell.mechanics?.teleports ?? 0;
    if (!to || !c.position)
      fail(message("refusal.teleport_where", { spell: spell.name, example: "`to: {x, y}`" }));
    if (goes && conditionSays(ctx, c, "no_teleport"))
      refuse(message("refusal.no_teleport", { name: c.name }));
    // Dimension Door (p. 123) goes wherever its caster says, and fails if someone is there.
    const unseen = spell.mechanics?.brings !== undefined;
    if (!unseen) checkFree(c, to);
    // Off the map there is nowhere to arrive. In a wall the spell fails, as in someone's space.
    else if (ctx.grid?.offMap?.(to, spaceOf(ctx, c))) checkFree(c, to);
    const there = spaceAt(c, to);
    const d = feetApart(ctx, c, there) ?? 0;
    if (d > feet) refuse(message("refusal.point_feet_away_out_2", { d, spell: spell.name }));
    if (unseen) return;
    if (!seesPlace(e, ctx, c, there)) {
      refuse(message("refusal.cant_see_space", { name: c.name, spell: spell.name }));
    }
  };
  /** It is somewhere else at once: nothing on the way counts, and what held it where it was ends. */
  const teleport = (c: EncounterCombatant, to: AirPoint): void => {
    const before = zoneOccupants();
    const from = c.position as GridPoint;
    // Magic Circle: "If the creature tries to use teleportation … to do so, it must first succeed
    // on a Charisma saving throw."
    const type = creatureTypeOf(ctx, c).toLowerCase();
    for (const z of e.zones) {
      if (!z.keeps_out?.types.some((x) => x.toLowerCase() === type)) continue;
      const squares = zoneSquares(z);
      const { inside } = z.keeps_out;
      const there = { ...c, position: { x: to.x, y: to.y } };
      if (!squares || standsIn(squares, c) !== inside || standsIn(squares, there) === inside)
        continue;
      const dc = z.save?.dc ?? 10;
      const save = rollSavingThrow(encounterCombatant(e, c.id, ctx), "cha", dc, {
        rng,
        decide,
        why: z.label,
      });
      spendLegendaryResistance(c, save);
      notes.push(
        message("effect.repeat_save", { name: c.name, label: z.label, save: saveText(save) }),
      );
      if (!save.success) return;
    }
    if (!leavesCage(c, to, "Teleport")) return;
    c.leap = undefined;
    putAt(c, to);
    rng.note?.({ kind: "teleports", by: c.id, dice: [], from, to: { x: to.x, y: to.y } });
    notes.push(message("move.teleports", { name: c.name, x: to.x, y: to.y }));
    // A web or tentacles hold only who is in them.
    for (const x of e.effects.filter((y) => y.target === c.id && y.escape_dc !== null)) {
      const zone = e.zones.find((z) => z.by === x.source && z.label === x.label);
      if (zone && !inZone(zone).includes(c.id)) endEffect(x, message("why.left_area"));
    }
    // Out of a Resilient Sphere, which is empty now.
    const shut = e.marks.filter((m) => m.on === c.id && m.modifier?.enclosed);
    e.marks = e.marks.filter((m) => !shut.includes(m));
    modifiersEnd(shut);
    zoneEntries(before);
    notice(c);
  };
  /**
   * Dimension Door (p. 123): along with a creature that "teleports to a space within 5 feet of your
   * destination space". If either "would arrive in a space occupied by a creature or completely
   * filled by one or more objects, you and any creature traveling with you each take 4d6 Force
   * damage, and the teleportation fails": also when no space near it is free for the companion.
   */
  const doorway = (
    c: EncounterCombatant,
    spell: SpellDef,
    other: EncounterCombatant | undefined,
    to: AirPoint,
  ): void => {
    const place = { x: to.x, y: to.y };
    const altitude = to.altitude ?? 0;
    const blocked = e.map.blocked.some((p) => squareKey(p) === squareKey(place));
    const filled = ctx.grid?.standBlocked(to, spaceOf(ctx, c)) || blocked || spaceTaken(c, to);
    // Its companion gets the free place nearest to that. Where they are now is free by then.
    let beside: GridPoint | null = null;
    if (other && !filled) {
      const were = [c, other].map((x) => ({ x, position: x.position, altitude: x.altitude }));
      for (const x of [c, other]) Object.assign(x, { position: place, altitude });
      beside = nearestPlace(other, 5 * (spaceOf(ctx, c) + spaceOf(ctx, other)), (at) => {
        return (feetApart(ctx, c, { ...other, position: at }) ?? 99) <= 5;
      });
      for (const { x, ...was } of were) Object.assign(x, was);
    }
    if (filled || (other && !beside)) {
      notes.push(message("move.door_fails", { spell: spell.name, name: c.name }));
      for (const t of other ? [c, other] : [c]) {
        rng.note?.({ kind: "because", by: t.id, dice: [], why: spell.name });
        const rolled = rollDamage([{ dice: "4d6", bonus: 0, type: "force" }], { rng });
        const instances = rolled.parts.map((p) => ({ amount: p.total, type: p.type }));
        applyTo(t, [{ type: "damage", instances }]);
      }
      return;
    }
    teleport(c, to);
    if (other && beside) teleport(other, { ...beside, altitude });
  };
  /** Feet from a creature to the nearest part of a lasting area or wall. */
  const feetToZone = (c: EncounterCombatant, z: Zone): number | null => {
    if (!c.position) return null;
    const { position } = c;
    const size = spaceOf(ctx, c);
    const squares = [...(zoneSquares(z) ?? [])].map((k) => {
      const [x, y] = k.split(",").map(Number);
      return { x: x as number, y: y as number };
    });
    const all = [
      ...squares.map((p) => gridDistance(p, 1, position, size)),
      ...z.segments.map((w) => feetToWall(position, size, w)),
    ];
    return all.length ? Math.min(...all) : null;
  };
  /** Feet from a space to a wall between squares: 5 beside it. */
  const feetToWall = (position: GridPoint, size: number, w: GridWall): number => {
    const steps = Math.max(1, Math.abs(w.to.x - w.from.x), Math.abs(w.to.y - w.from.y));
    let best = Number.POSITIVE_INFINITY;
    for (let i = 0; i <= steps; i++) {
      const x = w.from.x + ((w.to.x - w.from.x) * i) / steps;
      const y = w.from.y + ((w.to.y - w.from.y) * i) / steps;
      const gap = (at: number, low: number) => Math.max(0, low - at, at - (low + size));
      // Its ends don't count for someone beyond them, only the feet along it.
      const [dx, dy] = [gap(x, position.x), gap(y, position.y)];
      best = Math.min(best, 5 * Math.max(1, Math.ceil(Math.max(dx, dy) + 0.0001)));
    }
    return best;
  };
  /** Whether the Dispel Magic being cast has ended something. */
  let dispelled = false;
  /**
   * SRD "Dispel Magic" (p. 124): a spell of the slot's level or lower ends. "For each ongoing spell
   * of [a higher level] on the target, make an ability check using your spellcasting ability (DC 10
   * plus that spell's level). On a successful check, the spell ends."
   */
  const dispels = (
    c: EncounterCombatant,
    label: string,
    level: number,
    slot: number,
    ability: Ability,
  ): boolean => {
    let ends = level <= slot;
    if (!ends) {
      // Spell Breaker (Abjurer; P53): "add your Proficiency Bonus to its ability check".
      const view = encounterCombatant(e, c.id, ctx);
      const more = view.rules.includes("spell_breaker") ? view.proficiency_bonus : 0;
      const dc = 10 + level - more;
      const check = rollAbilityCheck(encounterCombatant(e, c.id, ctx), { ability }, dc, {
        rng,
        decide,
      });
      useInspiration(c, check.inspiration);
      tacticalMind(c, check);
      ends = check.success === true;
      const told = { name: c.name, label, total: check.total + more, dc: dc + more };
      notes.push(message("dispel.check", told));
    }
    if (ends) dispelled = true;
    notes.push(message(ends ? "dispel.ends" : "dispel.holds", { label }));
    return ends;
  };
  /** A spell ends for good, or on one creature (`on`). */
  const endSpell = (by: string | null, label: string, on?: string): void => {
    const why = message("why.dispelled");
    const mine = (source: string | null, name: string, target: string) =>
      source === by && name === label && (on === undefined || target === on);
    for (const x of e.effects.filter((y) => mine(y.source, y.label, y.target))) endEffect(x, why);
    const over = e.marks.filter((m) => mine(m.by, m.label, m.on));
    e.marks = e.marks.filter((m) => !over.includes(m));
    modifiersEnd(over);
    if (on === undefined) {
      for (const z of e.zones.filter((x) => x.by === by && x.label === label)) endZone(z, why);
    }
    const caster = e.combatants.find((x) => x.id === by);
    if (!caster) return;
    const zoned = e.zones.some((z) => z.by === caster.id && z.label === label);
    const brought = e.combatants.some(
      (x) => x.summon?.by === caster.id && x.summon.label === label,
    );
    if (!zoned && !brought && !holdsSomeone(caster.id, label)) stopConcentrating(caster, label);
  };
  const dispelZone = (c: EncounterCombatant, z: Zone, slot: number, ability: Ability): void => {
    if (z.level === undefined) {
      notes.push(message("dispel.nothing", { target: z.label }));
      return;
    }
    if (dispels(c, z.label, z.level, slot, ability)) endSpell(z.by, z.label);
  };
  const dispel = (
    c: EncounterCombatant,
    t: EncounterCombatant,
    slot: number,
    ability: Ability,
  ): void => {
    const found = new Map<string, { by: string | null; label: string; level: number }>();
    const add = (by: string | null, label: string, level: number | undefined) => {
      if (level !== undefined) found.set(`${by} ${label}`, { by, label, level });
    };
    for (const x of e.effects) if (x.target === t.id) add(x.source, x.label, x.level);
    for (const m of e.marks) if (m.on === t.id) add(m.by, m.label, m.level);
    const whole = settings.dispel === "everywhere";
    for (const { by, label, level } of found.values()) {
      if (dispels(c, label, level, slot, ability)) endSpell(by, label, whole ? undefined : t.id);
    }
    const { lasting = [] } = t.character === null ? {} : characterRef(ctx, t).state;
    for (const x of lasting) {
      const label = lookup(ctx.catalog.spells, x.spell)?.name ?? x.spell;
      if (dispels(c, label, x.slot_level, slot, ability)) {
        play(t, { type: "remove_lasting", spell: x.spell });
        notes.push(message("modifier.ends", { label, target: t.name }));
      }
    }
    if (!found.size && !lasting.length) notes.push(message("dispel.nothing", { target: t.name }));
  };
  /** Revivify: "That creature revives with 1 Hit Point." */
  const revive = (t: EncounterCombatant, hp: number, spell: SpellDef): void => {
    if (t.monster !== null) {
      t.defeated = false;
      t.hp = hp;
      t.conditions = t.conditions.filter((x) => x !== "unconscious");
    } else play(t, { type: "revive", hp });
    rng.note?.({ kind: "healed", target: t.id, dice: [], from: 0, to: hp });
    notes.push(message("spell.revives", { spell: spell.name, name: t.name, hp }));
  };
  /** Levitate: up or down, straight. */
  const raise = (t: EncounterCombatant, altitude: number): void => {
    t.altitude = altitude;
    t.leap = undefined;
    notes.push(message("move.rises", { name: t.name, feet: altitude }));
  };
  /** The squares Telekinesis takes a creature through: up first, or down last. */
  const carryPath = (
    c: EncounterCombatant,
    t: EncounterCombatant,
    to: AirPoint,
    feet: number,
    spell: SpellDef,
  ): AirPoint[] => {
    const from = t.position;
    if (!from) return fail(message("refusal.no_position_place", { name: t.name }));
    const up = to.altitude ?? 0;
    const flat = gridDistance(from, 1, to, 1);
    if (Math.max(flat, Math.abs(up - t.altitude)) > feet) {
      fail(message("refusal.carries_too_far", { spell: spell.name, feet }));
    }
    const range = spellRangeFeet(spell);
    if (range !== null && (feetApart(ctx, c, spaceAt(t, to)) ?? 0) > range) {
      fail(message("refusal.carries_out_of_range", { spell: spell.name, range }));
    }
    checkFree(t, to);
    const high = Math.max(up, t.altitude);
    const terrain = { ...terrainOf(e, ctx, t, high), creatures: new Map<string, Occupant>() };
    const path = straightPath(from, to).map((p) => ({ x: p.x, y: p.y, altitude: high }));
    let at: AirPoint = { ...from, altitude: high };
    for (const next of path) {
      const why = stepBlocked(terrain, at, next, spaceOf(ctx, t));
      if (why) fail(message("refusal.cant_move", { name: t.name, x: next.x, y: next.y, why }));
      at = next;
    }
    return [...path, { x: to.x, y: to.y, altitude: up }];
  };
  const carry = (
    c: EncounterCombatant,
    t: EncounterCombatant,
    to: AirPoint,
    feet: number,
    spell: SpellDef,
  ): void => {
    const path = carryPath(c, t, to, feet, spell);
    let before = zoneOccupants();
    for (const at of path) {
      putAt(t, at);
      zoneEntries(before);
      before = zoneOccupants();
      if (outOfFight(ctx, t)) return;
    }
    t.leap = undefined;
    notes.push(
      message("move.carried", {
        name: t.name,
        label: spell.name,
        x: to.x,
        y: to.y,
        altitude: to.altitude ?? 0,
      }),
    );
    notice(t);
  };
  /**
   * `c` casts a spell at targets (`castSpell`) and the results are applied; a Concentration
   * spell's conditions become effects for its duration. Economy and limits are the caller's.
   */
  /**
   * A Metamagic option on a cast (SRD Sorcerer "Metamagic Options"): the caster knows it and has
   * the Sorcery Points; the spell qualifies. Returns the spell as the option changes it.
   */
  const checkMetamagic = (
    c: EncounterCombatant,
    spell: SpellDef,
    meta: { option: MetamagicOption; targets?: string[]; damage_type?: DamageType },
    chosenType: DamageType | undefined,
    /** What another option on the same spell takes already. */
    taken: { cost: number; free: boolean } = { cost: 0, free: false },
  ) => {
    if (c.character === null) fail(message("refusal.no_class_features", { name: c.name }));
    const ref = characterRef(ctx, c);
    const sheet = computePlaySheet(ref.build, ref.state, ctx.catalog);
    // The chosen feature options, by name (`careful-spell`: Careful Spell).
    const known = lookup(ctx.catalog.features, `${meta.option}-spell`)?.name;
    const pool = sheet.play.uses.find((u) => u.key.endsWith(":sorcery-points"));
    // Arcane Apotheosis (Sorcerer, SRD p. 67; our addition): "While your Innate Sorcery feature is
    // active, you can use one Metamagic option on each of your turns without spending Sorcery
    // Points on it."
    const free =
      !taken.free &&
      !c.free_metamagic &&
      current()?.id === c.id &&
      sheet.rules.includes("arcane_apotheosis") &&
      hasInnateSorcery(sheet);
    const left = pool ? pool.max - pool.spent - taken.cost : 0;
    const plan = planMetamagic(
      spell,
      meta,
      {
        caster: c.name,
        known: !!known && sheet.features.includes(known),
        points: pool ? { key: pool.key, name: pool.name, left: free ? 9 : left } : null,
        cha: sheet.modifiers.cha,
      },
      chosenType,
    );
    if (!plan.ok) return fail(plan.reason);
    if (plan.short) refuse(plan.short);
    return free ? { ...plan, cost: 0, free } : { ...plan, free };
  };
  const hasInnateSorcery = (sheet: ReturnType<typeof computePlaySheet>): boolean =>
    sheet.toggles.some((t) => t.active && t.key.endsWith(":innate-sorcery"));
  /**
   * Empowered Spell and Seeking Spell (Sorcerer, SRD p. 67; our addition): offered after a roll of
   * a spell, each once for the spell, "even if you've already used a different Metamagic option".
   * `reserved` is what the options chosen with the cast still have to pay.
   */
  const afterRolls = (
    c: EncounterCombatant,
    spell: SpellDef,
    reserved: { cost: number; free: boolean },
  ): Pick<CastOptions, "empower" | "seek"> => {
    if (c.character === null) return {};
    const sheetNow = () => {
      const ref = characterRef(ctx, c);
      return computePlaySheet(ref.build, ref.state, ctx.catalog);
    };
    const first = sheetNow();
    const knows = (option: string) => {
      const name = lookup(ctx.catalog.features, `${option}-spell`)?.name;
      return !!name && first.features.includes(name);
    };
    /** What one more option costs now: nothing, a point, or more than there is. */
    const price = (): 0 | 1 | null => {
      const sheet = sheetNow();
      const apotheosis = sheet.rules.includes("arcane_apotheosis") && hasInnateSorcery(sheet);
      if (apotheosis && !reserved.free && !c.free_metamagic && current()?.id === c.id) return 0;
      const pool = sheet.play.uses.find((u) => u.key.endsWith(":sorcery-points"));
      return pool && pool.max - pool.spent - reserved.cost >= 1 ? 1 : null;
    };
    const pay = (cost: 0 | 1, option: string) => {
      const pool = first.play.uses.find((u) => u.key.endsWith(":sorcery-points"));
      if (!cost) c.free_metamagic = true;
      else if (pool) play(c, { type: "use", key: pool.key, amount: 1 });
      notes.push(message("metamagic.used", { name: c.name, option, cost }));
    };
    const used = new Set<string>();
    const about = { by: c.id, target: null };
    return {
      ...(knows("empowered")
        ? {
            empower: (rolled) => {
              const cost = used.has("empowered") ? null : price();
              const most = Math.max(1, first.modifiers.cha);
              const { gain, again } = lowDice(rolled, most);
              if (cost === null || gain <= 0) return rolled;
              const names = { name: c.name, spell: spell.name, total: rolled.total, most };
              const wise = gain >= (cost ? 4 : 1);
              const d = decision(
                "empowered_spell",
                encounterCombatant(e, c.id, ctx),
                message("decision.empowered_spell", names),
                wise,
                {
                  about: {
                    ...about,
                    moment: "damage_rolled",
                    feature: "Empowered Spell",
                    total: rolled.total,
                    amount: Math.floor(gain),
                  },
                },
              );
              if (!answer(d)) return rolled;
              used.add("empowered");
              pay(cost, "Empowered Spell");
              return again(rng);
            },
          }
        : {}),
      ...(knows("seeking")
        ? {
            seek: (_, total) => {
              const cost = used.has("seeking") ? null : price();
              if (cost === null) return null;
              const names = { name: c.name, spell: spell.name, total };
              const d = decision(
                "seeking_spell",
                encounterCombatant(e, c.id, ctx),
                message("decision.seeking_spell", names),
                true,
                {
                  about: {
                    ...about,
                    moment: "attack_rolled",
                    feature: "Seeking Spell",
                    total,
                    level: spell.level,
                  },
                },
              );
              if (!answer(d)) return null;
              used.add("seeking");
              pay(cost, "Seeking Spell");
              return rng.int(1, 20);
            },
          }
        : {}),
    };
  };
  /**
   * Overchannel (Evoker, SRD p. 83; our addition): "When you cast a Wizard spell with a spell slot
   * of levels 1–5 that deals damage, you can deal maximum damage with that spell on the turn you
   * cast it".
   */
  const checkOverchannel = (c: EncounterCombatant, spell: SpellDef, level: number): string => {
    if (c.character === null) return fail(message("refusal.no_class_features", { name: c.name }));
    const ref = characterRef(ctx, c);
    const sheet = computePlaySheet(ref.build, ref.state, ctx.catalog);
    const pool = sheet.play.uses.find((u) => u.key.endsWith(":overchannel"));
    if (!pool || !sheet.rules.includes("overchannel"))
      return fail(message("refusal.no_overchannel", { name: c.name }));
    const m = spell.mechanics;
    const own = sheet.spells.some((x) => x.id === spell.id && x.source === "Wizard");
    if (!own || spell.level < 1 || level > 5 || !m?.damage?.length)
      return fail(message("refusal.overchannel_spell", { spell: spell.name }));
    return pool.key;
  };
  /**
   * Its price from the second time on: "you take 2d12 Necrotic damage for each level of the spell
   * slot immediately after you cast it. This damage ignores Resistance and Immunity. Each time you
   * use this feature again … the Necrotic damage per spell level increases by 1d12."
   */
  const overchannelHurts = (c: EncounterCombatant, key: string, level: number): void => {
    const { build, state } = characterRef(ctx, c);
    const spent = computePlaySheet(build, state, ctx.catalog).play.uses.find((u) => u.key === key);
    const before = spent?.spent ?? 0;
    if (spent && before < spent.max) play(c, { type: "use", key, amount: 1 });
    notes.push(message("overchannel.used", { name: c.name }));
    if (!before) return;
    rng.note?.({ kind: "because", by: c.id, dice: [], why: "Overchannel" });
    const dice = `${(1 + before) * level}d12`;
    const rolled = rollDamage([{ dice, bonus: 0, type: "necrotic" }], { rng });
    notes.push(message("overchannel.hurts", { name: c.name, amount: rolled.total }));
    const unstoppable = { type: "necrotic" as const, unstoppable: true };
    applyTo(c, [{ type: "damage", instances: [{ amount: rolled.total, ...unstoppable }] }]);
  };
  /**
   * Reflective Carapace (P31): "If the tarrasque is targeted by a Magic Missile spell or a spell that
   * requires a ranged attack roll, roll 1d6. On a 1–5, the tarrasque is unaffected. On a 6, the
   * tarrasque is unaffected and reflects the spell, turning the caster into the target."
   */
  const reflected = (
    c: EncounterCombatant,
    spell: SpellDef,
    targets: EncounterCombatant[],
  ): EncounterCombatant[] => {
    if (spell.mechanics?.attack !== "ranged" && spell.id !== "magic-missile") return targets;
    const shiny = (t: EncounterCombatant) =>
      t.monster !== null && monsterDef(ctx, t).traits.find((x) => x.reflects_spells);
    const back = new Map<string, boolean>();
    for (const t of new Set(targets)) {
      const trait = shiny(t);
      if (!trait) continue;
      const d6 = rng.int(1, 6);
      rng.note?.({ kind: "chance", by: t.id, dice: [d6], total: d6, why: trait.name });
      back.set(t.id, d6 === 6);
      const told = { name: t.name, spell: spell.name, caster: c.name };
      notes.push(message("monster.reflects", { ...told, reflected: d6 === 6 ? "yes" : "no" }));
    }
    return targets.flatMap((t) => (!back.has(t.id) ? [t] : back.get(t.id) ? [c] : []));
  };
  const castBy = (
    c: EncounterCombatant,
    spell: SpellDef,
    targetIds: readonly string[],
    options: {
      slot_level?: number;
      pact?: boolean;
      mode?: RollMode;
      spellcasting?: string;
      cover?: Readonly<Record<string, Cover>>;
      /** The targets come from an area: its point was checked against the range instead. */
      area?: boolean;
      /** A follow-up saving throw's other creatures (Ice Knife), when positions aren't used. */
      nearby?: readonly string[];
      damage_type?: DamageType;
      /** A zone's point (its area's), and the creatures it doesn't affect. */
      point?: GridPoint;
      unaffected?: readonly string[];
      /** A readied spell, its slot spent when it was readied. */
      held?: boolean;
      /** A wall's placement (`placeWall`). */
      wall?: PlacedWall;
      /** A smite riding a Critical Hit: its dice are doubled. */
      critical?: boolean;
      /** Empowered Spell, Seeking Spell and Overchannel (P24). */
      empower?: CastOptions["empower"];
      seek?: CastOptions["seek"];
      maximized?: boolean;
      radiance?: number;
      /** Cast through a feature that spends its own uses: no spell slot. */
      no_slot?: boolean;
      /** Metamagic: Careful Spell's and Heightened Spell's creatures; Twinned Spell's level. */
      careful?: readonly string[];
      /** The creatures that Sculpt Spells keeps safe. */
      sculpted?: readonly string[];
      heightened?: readonly string[];
      effective_levels?: number;
      condition?: string;
      /** The weapon Magic Weapon goes on, and the word of a Command. */
      weapon?: string;
      word?: string;
      /** The Beast that Polymorph turns its target into. */
      form?: string;
      /** Conjure Minor Elementals' damage type, and Passwall's squares (P24). */
      element?: DamageType;
      passage?: readonly GridPoint[];
      /** Spiritual Weapon: where its force attacks from, and the zone on its later attacks. */
      force?: { at: GridPoint; zone: Zone | null };
      /**
       * A magic item's own numbers: a thrown brew, or an item's power (our addition). `spell`: it is
       * a spell, cast with the item. `of_spell`: a spell gave it (Dragon's Breath). `nonmagical`: a
       * witch's brew.
       */
      brew?: {
        dc: number;
        attack_bonus?: number;
        modifier?: number;
        spell?: boolean;
        nonmagical?: boolean;
        of_spell?: boolean;
        own_level?: boolean;
      };
      /** The companion that shares a spell its caster casts on itself (Share Spells, P53). */
      shared?: string;
      /** The item in its inventory that casts it. */
      item?: string;
      /** Where the caster or the target goes (Misty Step, Telekinesis, Levitate). */
      to?: AirPoint;
      /** What Dispel Magic ends, when it isn't on a creature. */
      dispelled?: string;
      /** Squares its caster keeps out of its area (Plant Growth). */
      except?: readonly GridPoint[];
      /** Fiendish Vigor (SRD p. 73; P26): maximize temp_hp dice. */
      max_dice?: boolean;
      /** Repelling Blast (SRD p. 74; P26): `false` opts out of pushing the target. */
      push?: boolean;
      /** A spell it concentrates on already does this again (Telekinesis). */
      again?: boolean;
      /** No Material components, not even costly ones (Divine Intervention, P22). */
      no_materials?: boolean;
      /** The ability, the effect and the creature types picked (P22). */
      ability?: Ability;
      choice?: string;
      creature_types?: readonly string[];
      /** Where a Line or a Cone points. */
      toward?: GridPoint;
      /** The familiar that delivers a spell with a range of touch. */
      through?: string;
      two_handed?: boolean;
      /** Whom Conjure Celestial's light heals, found here from the area's creatures. */
      soothed?: readonly string[];
    },
  ): SpellCastResult => {
    const m = spell.mechanics;
    if (m?.zone?.heals && options.area && !options.soothed) {
      const friend = (id: string) => id === c.id || alliesOf(e, id, c);
      const soothed = targetIds.filter(friend);
      const rest = targetIds.filter((id) => !friend(id));
      return castBy(c, spell, rest, { ...options, soothed });
    }
    const ongoing = [
      new Set<unknown>(e.effects),
      new Set<unknown>(e.marks),
      new Set<unknown>(e.zones),
    ];
    const zone = options.force?.zone ? null : (spell.mechanics?.zone ?? null);
    const force = options.force ?? null;
    if (!options.again && !options.force?.zone) {
      // War God's Blessing (P35): it lasts "until you cast that spell again".
      for (const z of e.zones.filter((x) => x.blessed && x.by === c.id && x.label === spell.name))
        endZone(z, message("why.cast_again"));
      const old = e.marks.filter((x) => x.blessed && x.by === c.id && x.label === spell.name);
      if (old.length) {
        e.marks = e.marks.filter((x) => !old.includes(x));
        modifiersEnd(old);
      }
    }
    const chooses = spell.mechanics?.save?.spares || spell.mechanics?.picks;
    if (options.unaffected?.length && !zone?.designate && !chooses) {
      fail(message("refusal.doesnt_let_caster_designate", { spell: spell.name }));
    }
    if (zone && !zone.on_cast && targetIds.length && !options.area && !force) {
      fail(message("refusal.creatures_dont_save_when", { spell: spell.name }));
    }
    // Globe of Invulnerability (p. 136): "the area within the barrier is excluded from the areas of
    // effect of such spells"; and "Such a spell can target creatures … but the spell has no effect
    // on them".
    const reach = options.slot_level ?? spell.level;
    const magic = !options.brew || options.brew.spell === true;
    const kept = (t: EncounterCombatant) => magic && !!highest.shielded(c, t, reach);
    const aimed = targetIds.map(find).filter((t) => !options.area || !kept(t));
    const hands = options.through ? deliverer(c, spell, options.through) : c;
    const reached = aimed.filter((t) => t.id !== options.shared);
    if (!options.area && !force) checkSpellRange(c, spell, reached, hands);
    let targets = options.area || force ? aimed : reflected(c, spell, aimed);
    checkSpellNeeds(c, spell, targets, options);
    // Broken Mirror (P35): "It affects the caster instead".
    if (magic && !options.area && !force && !options.again && e.round > 0) {
      if (witch.mirrored(c, spell, targets, reach)) targets = targets.map(() => c);
    }
    // Positions: an enemy within 5 feet hinders ranged spell attacks; Prone targets within 5 ft.
    const near = enemiesNear(c)[0];
    const modes: ModeReason[] = near
      ? [modeReason("disadvantage", message("reason.within_5ft", { name: near.name }))]
      : [];
    const within_5ft = targets.map((t) => {
      const d = feetBetween(hands, t);
      return d === null ? undefined : d <= 5;
    });
    const nearby = followUpNearby(spell, targets, options.nearby);
    const {
      cover,
      area: _area,
      nearby: _nearby,
      point: _point,
      unaffected: _unaffected,
      held,
      wall: placedWall,
      careful: carefulIds,
      sculpted: sculptedIds,
      heightened: heightenedIds,
      weapon: _weapon,
      word: _word,
      form: _form,
      element: _element,
      passage: _passage,
      force: _force,
      brew,
      to: _to,
      dispelled: _dispelled,
      except: _except,
      toward: _toward,
      through: _through,
      two_handed: _two_handed,
      soothed: _soothed,
      again = false,
      ability: _ability,
      choice: _choice,
      creature_types: _types,
      no_materials: _free,
      ...cast
    } = options;
    const indices = (ids: readonly string[] | undefined) =>
      targets.flatMap((t, i) => (ids?.includes(t.id) ? [i] : []));
    // Sacred Flame: "no benefit from Half Cover or Three-Quarters Cover for this save".
    const ignored = spell.mechanics?.save?.ignores_cover === true;
    const relevant =
      !ignored && (!!spell.mechanics?.attack || spell.mechanics?.save?.ability === "dex");
    // A force's attack comes from where it is, not from its caster.
    const from = force ? { ...c, position: force.at } : hands;
    const views = targets.map((t) => {
      const found = coverFor(from, t, cover?.[t.id], { area: options.area, relevant });
      // Wand of the War Mage (p. 251): "you ignore Half Cover when making a spell attack roll".
      const past =
        found === "half" &&
        !!spell.mechanics?.attack &&
        magic &&
        encounterCombatant(e, c.id, ctx).rules.includes("spells_past_half_cover");
      const counts = (ignored && found !== "total") || past ? undefined : found;
      const view = withCover(encounterCombatant(e, t.id, ctx), counts);
      return guardedFromSpell(c, t, throughWords(t, notTwice(t, spell, view)));
    });
    views.splice(0, views.length, ...evading(targets, views));
    const casting = spell.mechanics?.save;
    const succeed = new Map<number, string>();
    if (casting?.sleepless_succeed) {
      for (const [i, view] of views.entries()) {
        if (view.rules.includes("sleepless")) succeed.set(i, "doesn't sleep");
        else if (view.condition_immunities.includes("exhaustion")) {
          succeed.set(i, "immune to Exhaustion");
        }
      }
    }
    for (const i of indices(sculptedIds)) succeed.set(i, "Sculpt Spells");
    for (const [i, t] of targets.entries()) {
      const type = creatureTypeOf(ctx, t);
      const view = views[i] as Combatant;
      if (casting && options.no_slot && subclasses.obeys(c, t, spell)) {
        const fail_saves = { ...view.condition_rolls.fail_saves, [casting.ability]: "Charmed" };
        views[i] = { ...view, condition_rolls: { ...view.condition_rolls, fail_saves } };
      }
      if (casting?.succeed_types?.includes(type.toLowerCase())) succeed.set(i, type);
      // Blight: "A Plant creature automatically fails the save."
      if (casting?.fail_types?.includes(type.toLowerCase())) {
        const fail_saves = { ...view.condition_rolls.fail_saves, [casting.ability]: type };
        views[i] = { ...view, condition_rolls: { ...view.condition_rolls, fail_saves } };
      }
    }
    const saveModesFor = (index: number): ModeReason[] => {
      const t = targets[index] as EncounterCombatant;
      const type = creatureTypeOf(ctx, t);
      return [
        // "It does so with Advantage if you or your allies are fighting it."
        ...(casting?.advantage_in_fight && e.round > 0 && !alliesOf(e, c.id, t)
          ? [modeReason("advantage", message("reason.fighting", { name: t.name }))]
          : []),
        ...(casting?.advantage_sizes?.includes(sizeOf(ctx, t) ?? "")
          ? [modeReason("advantage", message("reason.large", { name: t.name }))]
          : []),
        ...(casting?.disadvantage_types?.some((x) => x.toLowerCase() === type.toLowerCase())
          ? [modeReason("disadvantage", message("reason.type", { name: t.name, type }))]
          : []),
        ...(magic ? subclasses.saveModes(c, t, spell) : []),
      ];
    };
    const nearbyViews = nearby.map((t) =>
      withCover(encounterCombatant(e, t.id, ctx), cover?.[t.id]),
    );
    // Help, Vex, Sap and Guiding Bolt reach spell attack rolls too, each used by one roll.
    const used = { helps: [] as Help[], masteries: [] as MasteryMark[], marks: [] as SpellMark[] };
    // Evil Eye hinders only the first of several rays.
    let first = isFirstAttack(e, c);
    /**
     * Redirect Attack: the ally takes the target's place for this roll. It's added to the targets,
     * except that a spell with a save after the attack (Ice Knife) centers on the new target.
     */
    const redirect = (index: number, total: number | null): number | null => {
      const t = targets[index] as EncounterCombatant;
      const swapped = redirectAttack(c, t, spell.name, total);
      // Behind Me and the like (P38): a spell attack that hits is a hit as well.
      const guard = swapped || total === null ? null : takesHitFor(c, t);
      const ally = swapped ?? guard;
      if (!ally) return null;
      // It "takes the hit instead", so its own AC makes no difference.
      const { armor_class } = views[index] as Combatant;
      const at = spell.mechanics?.follow_up ? index : targets.length;
      const d = feetBetween(c, ally);
      targets[at] = ally;
      const view = withCover(encounterCombatant(e, ally.id, ctx), coverFor(c, ally, undefined));
      const seen = seenThrough(c, ally, view, view)[1];
      views[at] = guard ? { ...seen, armor_class } : seen;
      within_5ft[at] = d === null ? undefined : d <= 5;
      const inBurst = at === index ? nearby.indexOf(ally) : -1;
      if (inBurst >= 0) {
        nearby[inBurst] = t;
        nearbyViews[inBurst] = encounterCombatant(e, t.id, ctx);
      }
      return at;
    };
    const modesFor = (index: number): ModeReason[] => {
      const t = targets[index] as EncounterCombatant;
      const out: ModeReason[] = sightModes(c, t);
      if (first) {
        const { attack_rolls } = encounterCombatant(e, c.id, ctx).condition_rolls;
        for (const x of attack_rolls) {
          if (!lookup(ctx.catalog.conditions, x.id)?.first_attack_only) continue;
          const why = message("reason.is", { name: c.name, condition: x.condition });
          out.push(modeReason(x.mode, why));
        }
        first = false;
      }
      const unseen = encounterCombatant(e, c.id, ctx).condition_rolls.attack_rolls.find(
        (x) => x.id === "invisible",
      );
      if (unseen && !canSee(e, ctx, t, c)) {
        const why = message("reason.is", { name: c.name, condition: unseen.condition });
        out.push(modeReason(unseen.mode, why));
      }
      const help = e.helps.find(
        (h) =>
          h.on === t.id &&
          h.skill === null &&
          h.by !== c.id &&
          alliesOf(e, h.by, c) &&
          !used.helps.includes(h),
      );
      if (help) {
        used.helps.push(help);
        out.push(modeReason("advantage", helpReason(help.by, t)));
      }
      const fresh = (m: MasteryMark) => !used.masteries.includes(m);
      out.push(...guardModes(c, t), ...curseModes(c, t));
      // Spellguard Shield (our addition): "spell attack rolls have Disadvantage against you".
      if (encounterCombatant(e, t.id, ctx).rules.includes("spell_guard")) {
        out.push(modeReason("disadvantage", message("reason.spell_guard", { name: t.name })));
      }
      for (const m of onceMarks(c).filter((x) => !used.marks.includes(x))) {
        used.marks.push(m);
        out.push(onceReason(c, m));
      }
      const vex = e.masteries.find(
        (m) => m.mastery === "vex" && m.by === c.id && m.on === t.id && fresh(m),
      );
      if (vex) {
        used.masteries.push(vex);
        out.push(modeReason("advantage", vexReason(c, t)));
      }
      // Studied Attacks is for any attack roll too.
      const studied = e.masteries.find(
        (m) => m.mastery === "studied" && m.by === c.id && m.on === t.id && fresh(m),
      );
      if (studied) {
        used.masteries.push(studied);
        out.push(modeReason("advantage", studiedReason(c, t)));
      }
      const sap = e.masteries.find((m) => m.mastery === "sap" && m.on === c.id && fresh(m));
      if (sap) {
        used.masteries.push(sap);
        out.push(modeReason("disadvantage", sapReason(sap.by)));
      }
      const mark = e.marks.find(
        (m) =>
          m.on === t.id &&
          m.kind === "advantage_against" &&
          !(m.others && m.by === c.id) &&
          !used.marks.includes(m),
      );
      if (mark) {
        used.marks.push(mark);
        out.push(modeReason("advantage", markReason(mark)));
      }
      out.push(...traitModes(c, t, allyNextTo(c, t), spell.mechanics?.attack === "melee"));
      const [mine, its] = [encounterCombatant(e, c.id, ctx), encounterCombatant(e, t.id, ctx)];
      out.push(...hunterModes(c, t, mine, its));
      for (const m of outlinesSeen(c, t)) {
        out.push(modeReason("advantage", outlinedReason(m)));
      }
      return out;
    };
    /** Chromatic Orb: "the orb leaps to a different target of your choice within 30 feet". */
    const leapFrom = (index: number): number | null => {
      const last = targets[index] as EncounterCombatant;
      const near = e.combatants.filter((x) => {
        if (targets.includes(x) || x === c || outOfFight(ctx, x)) return false;
        return (feetApart(ctx, last, x) ?? Number.POSITIVE_INFINITY) <= (m?.leaps ?? 0);
      });
      if (!near.length) return null;
      const order = (x: EncounterCombatant) =>
        (alliesOf(e, c.id, x) ? 1000 : 0) + (feetApart(ctx, last, x) ?? 0);
      near.sort((a, b) => order(a) - order(b));
      const question = message("decision.leap", { name: c.name, spell: spell.name });
      const chosen = pick(
        decision(
          "leap",
          encounterCombatant(e, c.id, ctx),
          question,
          near.some((x) => !alliesOf(e, c.id, x)),
          {
            options: near.map((x) => ({ id: x.id, label: x.name })),
            about: { moment: "spell_leaps", by: c.id, target: last.id, feature: spell.name },
          },
        ),
      );
      const next = near.find((x) => x.id === chosen);
      if (!next) return null;
      const at = targets.length;
      targets.push(next);
      const view = withCover(encounterCombatant(e, next.id, ctx), undefined);
      views[at] = seenThrough(c, next, encounterCombatant(e, c.id, ctx), view)[1];
      const d = feetBetween(c, next);
      within_5ft[at] = d === null ? undefined : d <= 5;
      notes.push(message("spell.leaps", { spell: spell.name, target: next.name }));
      return at;
    };
    // "you are … targeted by the Magic Missile spell": Shield before the darts do their damage.
    if (m?.projectiles && !m.attack) {
      for (const t of new Set(targets)) {
        if (t === c || spares(t, spell.id)) continue;
        const shield = shieldOf(t);
        if (!shield) continue;
        const view = encounterCombatant(e, t.id, ctx);
        const names = { name: t.name, feature: shield.name, what: spell.name, caster: c.name };
        const about = { moment: "missiles", by: c.id, target: t.id, feature: shield.name } as const;
        const question = message("decision.missiles", names);
        if (answer(decision("parry", view, question, true, { about }))) shield.used();
      }
    }
    let r: SpellCastResult;
    try {
      const caster = encounterCombatant(e, c.id, ctx);
      // The Invisible condition doesn't count between creatures that see each other. The caster's
      // own is added per target, in `modesFor`.
      const mine = {
        ...caster,
        condition_rolls: withoutFirstOnly(
          ctx,
          withoutCondition(caster.condition_rolls, "invisible"),
        ),
        // A thrown brew has a DC of its own, and takes no spellcasting.
        ...(brew === undefined
          ? {}
          : {
              // "You can't cast spells" (Rage) says nothing about an item that isn't casting one.
              ...(brew.spell ? {} : { no_spells: false }),
              // "cast at the lowest possible spell and caster level" (Spell Scroll's cantrips, p. 206).
              ...(brew.own_level ? {} : { level: 1 }),
              spell_damage: [],
              spellcasting: [
                {
                  source: spell.name,
                  list: null,
                  ability: "wis" as const,
                  save_dc: brew.dc,
                  attack_bonus: brew.attack_bonus ?? 0,
                  modifier: brew.modifier ?? 0,
                },
              ],
            }),
      };
      const alone = !options.area && new Set(targets).size === 1 ? targets[0] : undefined;
      // Staff of Charming (p. 245): "an Enchantment spell that targets only you".
      const charms = magic && spell.school.toLowerCase() === "enchantment";
      for (const [i, t] of targets.entries()) {
        const seen = seenThrough(c, t, caster, views[i] as Combatant)[1];
        const resists = charms && t === alone && t !== c && !!reactPower(t, "resist_enchantment");
        views[i] = !resists
          ? seen
          : {
              ...seen,
              rules: [...seen.rules, "resist_enchantment"],
              enchanted: { by: c.id, spell: spell.id, level: options.slot_level ?? spell.level },
            };
      }
      r = castSpell(mine, spell, views, {
        ...cast,
        ...(m?.wielded || m?.weapon_attack ? { damage_type: undefined } : {}),
        careful: indices(carefulIds),
        heightened: indices(heightenedIds),
        rng,
        decide,
        modes,
        modesFor,
        within_5ft,
        nearby: nearbyViews,
        parryFor: (index) => {
          const t = targets[index] as EncounterCombatant;
          const melee = spell.mechanics?.attack === "melee";
          return [
            (melee ? parryOf(t) : null) ?? guardOf(t, c) ?? shieldOf(t) ?? [],
            subclasses.guard(t),
          ].flat();
        },
        strikeFor: (aim) => {
          const at = () => targets[aim()] as EncounterCombatant;
          const own = subclasses.attack(c, at, undefined, {
            melee: spell.mechanics?.attack === "melee",
            thrown: false,
            opportunity: false,
            flurry: false,
            lunged: false,
            more: [],
            spell: cast.damage_type ?? spell.mechanics?.damage[0]?.type ?? null,
          });
          return { ...own, rolled: (attack) => spellStrikes.push(() => own.done(attack)) };
        },
        redirect,
        missed: (index) => study(c, targets[index] as EncounterCombatant),
        landed: (index) => {
          const t = targets[index] as EncounterCombatant;
          t.hit_by = [...(t.hit_by ?? []), c.id];
        },
        decoyFor: (index) => duplicateHit(c, targets[index] as EncounterCombatant),
        leapFrom,
        saveModesFor,
        succeed,
        nonmagical: brew?.nonmagical,
        not_a_spell: !!brew && !brew.spell && !brew.of_spell,
        // Hunter's Mark, Hex: "whenever you hit it with an attack roll".
        extraOnHit: (index) => [
          ...e.marks.flatMap((x) =>
            x.kind === "quarry" && x.by === c.id && x.on === targets[index]?.id && x.damage
              ? [{ dice: x.damage.dice, bonus: 0, type: x.damage.type }]
              : [],
          ),
          // Fount of Moonlight: "your melee attacks", so those with a spell too.
          ...(spell.mechanics?.attack === "melee"
            ? modifiersOn(e, c.id).flatMap(({ modifier: { melee_damage: more } }) =>
                more ? [{ dice: more.dice, bonus: 0, type: more.type }] : [],
              )
            : []),
          ...boosted(c, targets[index] as EncounterCombatant, options.element).map((x) => ({
            ...x,
            bonus: 0,
          })),
        ],
        keeps_concentration: again || !!force?.zone,
        more_targets: options.shared ? 1 : 0,
        willing: new Set(
          casting?.unwilling_only
            ? targets.flatMap((t, i) => (alliesOf(e, c.id, t) ? [i] : []))
            : spell.mechanics?.unique === "reverse_gravity"
              ? // Only "to grab a fixed object it can reach" (p. 159): without one there is no save.
                targets.flatMap((t, i) => (t.altitude > 0 || !besideFixed(t) ? [i] : []))
              : [],
        ),
      });
    } catch (error) {
      if (error instanceof RangeError) fail(ruleReason(error));
      throw error;
    }
    // Parry (Battle Master; our addition): the damage of any melee attack roll.
    if (spell.mechanics?.attack === "melee") {
      const parried = r.targets.map((hit) =>
        hit.attack?.hit
          ? parriedSpell(c, targets[hit.target] as EncounterCombatant, spell.name, hit)
          : hit,
      );
      r = { ...r, targets: parried };
    }
    // Beguiling Defenses (Archfey Patron; our addition): any attack roll.
    if (spell.mechanics?.attack) {
      const halved = r.targets.map((hit) => {
        const t = targets[hit.target] as EncounterCombatant;
        const hurts = hit.attack?.hit && hit.instances.some((d) => d.amount > 0);
        if (!hurts || !subclasses.beguiles(t, c)) return hit;
        const instances = hit.instances.map((d) => ({ ...d, amount: Math.floor(d.amount / 2) }));
        const { defenses } = encounterCombatant(e, t.id, ctx);
        const dealt = instances.reduce((sum, d) => sum + adjustDamage(d, defenses).amount, 0);
        spellStrikes.push(() => subclasses.beguiled(t, c, dealt));
        const actions = hit.actions.map((a) => (a.type === "damage" ? { ...a, instances } : a));
        return { ...hit, instances, actions };
      });
      r = { ...r, targets: halved };
    }
    // Shield: "you take no damage from Magic Missile".
    r = {
      ...r,
      targets: r.targets.map((hit) =>
        spares(targets[hit.target] as EncounterCombatant, spell.id)
          ? { ...hit, instances: [], actions: hit.actions.filter((a) => a.type !== "damage") }
          : hit,
      ),
    };
    for (const hit of r.targets) {
      const t = targets[hit.target] as EncounterCombatant;
      touches(t);
      if (kept(t)) notes.push(message("spell.stopped", { spell: spell.name, name: t.name }));
    }
    r = { ...r, targets: r.targets.filter((x) => !kept(targets[x.target] as EncounterCombatant)) };
    e.helps = e.helps.filter((h) => !used.helps.includes(h));
    e.masteries = e.masteries.filter((x) => !used.masteries.includes(x));
    e.marks = e.marks.filter((x) => !used.marks.includes(x));
    c.extended = true;
    if (brew === undefined || brew.spell) {
      acted.add(c.id);
      if (!again) witch.cast(c);
    }
    if (spell.mechanics?.attack && current()?.id === c.id) c.attacked = true;
    if (r.targets.some((hit) => hit.attack?.peerless_aim)) c.aimed = true;
    for (const hit of r.targets) {
      if (hit.attack?.peerless_skill) spendUse(c, "bardic-inspiration", "peerless_skill");
    }
    const upcast = r.slot_level !== null && r.slot_level > spell.level ? r.slot_level : 0;
    notes.push(
      force?.zone || again
        ? message(again ? "spell.again" : "spell.strikes", {
            name: c.name,
            spell: spell.name,
            target: targets[0]?.name ?? "",
          })
        : spell.item_power
          ? message("item.power", { name: c.name, power: spell.name })
          : message("spell.cast", { name: c.name, spell: spell.name, level: upcast }),
      ...r.messages,
    );
    // "You lose Concentration on an effect the moment you start casting a spell that requires
    // Concentration" (p. 179), also when it is the same spell again.
    if (r.caster_actions.some((a) => a.type === "set_concentration") && !held) startAnew(c, spell);
    // A held spell's slot was spent when it was readied.
    applyTo(
      c,
      r.caster_actions.filter(
        (a) => !held || (a.type !== "spend_slot" && a.type !== "spend_pact_slot"),
      ),
    );
    if (!held) for (const a of r.caster_actions) recallSlot(c, a);
    // "you make … or you cast a spell with a Verbal component": no longer hidden.
    if (/\bV\b/.test(spell.components)) unhide(c, message("why.cast_spell", { spell: spell.name }));
    // "you make an attack roll" ends it too, without a word spoken (Ice Knife).
    else if (r.targets.some((hit) => hit.attack)) unhide(c, message("why.attack_roll"));
    const struck = new Set<string>();
    const needed = new Map(
      (m?.conditions ?? []).flatMap((x) => (x.needs ? [[x.condition, x.needs] as const] : [])),
    );
    // Modify Memory: "If it … is targeted by another spell, this spell ends".
    if (spell.level > 0 || m?.attack || m?.save) {
      for (const t of new Set(targets)) {
        for (const x of e.effects.filter(
          (y) => y.target === t.id && y.ends_on.includes("spell") && y.label !== spell.name,
        ))
          endEffect(x, message("why.targeted"));
      }
    }
    const pushRule =
      options.push !== false && c.character !== null
        ? characterRestSheet(c).spell_push?.find((sp) => sp.spell === spell.id)
        : undefined;
    const SIZES_ORDERED = ["tiny", "small", "medium", "large", "huge", "gargantuan"];
    for (const hit of r.targets) {
      const t = targets[hit.target] as EncounterCombatant;
      useInspiration(c, hit.attack?.inspiration);
      spendLegendaryResistance(t, hit.save);
      notes.push(targetNote(t.name, hit, views[hit.target]?.armor_class));
      // Darts and rays after the one that defeated it (Magic Missile, Scorching Ray) are lost. So are
      // those after the one that killed a character, who can still be hit at 0 Hit Points.
      if (struck.has(t.id) && outOfFight(ctx, t)) continue;
      struck.add(t.id);
      if (hit.attack?.hit) c.hits.push(t.id);
      const { rules } = encounterCombatant(e, t.id, ctx);
      // Ring of Spell Turning (our addition): "If you succeed on the save for a spell of level 7 or
      // lower, the spell has no effect on you."
      const turned =
        rules.includes("spell_turning") &&
        !spell.item_power &&
        hit.save?.success &&
        (r.slot_level ?? 0) <= 7;
      // Brooch of Shielding: "Immunity to damage from the Magic Missile spell".
      const proof = spell.id === "magic-missile" && rules.includes("missile_proof");
      if (!turned) {
        const actions = hit.actions.map((a) =>
          a.type === "damage" && proof
            ? { ...a, immunities: [...(a.immunities ?? []), "force"] }
            : a,
        );
        const drained = m?.drains ? drainedBy(t, actions) : 0;
        hunts(c, t, () =>
          applyTo(
            t,
            actions.filter((a) => !(a.type === "add_condition" && needed.has(a.condition))),
          ),
        );
        for (const a of actions) {
          // "While Charmed, the creature has the Incapacitated condition" (Hypnotic Pattern).
          const first = a.type === "add_condition" ? needed.get(a.condition) : undefined;
          if (first && conditionsOf(ctx, t).has(first)) applyTo(t, [a]);
        }
        if (drained > 0) {
          notes.push(message("spell.drains", { name: c.name, amount: drained }));
          applyTo(c, [{ type: "heal", amount: drained }]);
        }
        hexed(c, t, actions);
        if (t.rides && spell.level >= 1) lifeBond(t, actions);
        if (hit.attack?.hit && m?.attack === "melee") strikesBack(t, c);
        // Repelling Blast (Warlock invocation, SRD p. 74; P26): push Large or smaller target up to 10 ft.
        if (hit.attack?.hit && pushRule && !outOfFight(ctx, t)) {
          const tSize = SIZES_ORDERED.indexOf(sizeOf(ctx, t) ?? "medium");
          const maxSize = SIZES_ORDERED.indexOf(pushRule.max_size);
          if (tSize >= 0 && maxSize >= 0 && tSize <= maxSize) {
            const pushed = displace(t, c, pushRule.feet);
            if (pushed && pushed > 0) {
              notes.push(message("spell.repelling_blast", { target: t.name, feet: pushed }));
            }
          }
        }
      }
      if (hit.on_hit.length && !outOfFight(ctx, t)) {
        e.marks = e.marks.filter((m) => !(m.on === t.id && m.label === spell.name));
        for (const kind of hit.on_hit) {
          // When each ends: Guiding Bolt and Chill Touch at the end of the caster's next turn,
          // Ray of Frost at the start of it, Shocking Grasp at the start of the target's; a
          // failed save's (Faerie Fire) with the caster's Concentration.
          const ends = !hit.attack
            ? null
            : kind === "no_opportunity_attacks"
              ? { at: "start" as const, of: t.id, count: 1, skip_current: false }
              : kind === "slowed"
                ? { at: "start" as const, of: c.id, count: 1, skip_current: false }
                : until("end");
          e.marks.push({ kind, label: spell.name, by: c.id, on: t.id, ends, damage: null });
          notes.push(message(`mark.${kind}`, { label: spell.name, target: t.name }));
        }
      }
    }
    // Divine Smite's extra die against a Fiend or an Undead (doubled on a Critical Hit).
    const versus = spell.mechanics?.bonus_vs;
    if (versus) {
      for (const hit of r.targets) {
        const t = targets[hit.target] as EncounterCombatant;
        const type = creatureTypeOf(ctx, t).toLowerCase();
        if (!versus.creature_types.some((x) => x.toLowerCase() === type) || outOfFight(ctx, t)) {
          continue;
        }
        const kind = spell.mechanics?.damage[0]?.type ?? "radiant";
        const more = rollDamage([{ dice: versus.dice, bonus: 0, type: kind }], {
          rng,
          critical: options.critical,
        }).total;
        notes.push(
          message("spell.bonus_vs", {
            spell: spell.name,
            amount: more,
            type: kind,
            creature_type: creatureTypeOf(ctx, t),
          }),
        );
        applyTo(t, [{ type: "damage", instances: [{ amount: more, type: kind }] }]);
      }
    }
    // Heightened Spell: "Disadvantage on saves against the spell", on each of them.
    const harder = (t: EncounterCombatant) =>
      heightenedIds?.includes(t.id) ? { heightened: true } : {};
    // Bless, Shield of Faith: what changes on the targets while the spell lasts.
    const changes = [...(m?.modifiers ?? []), ...(m?.forms?.[options.word ?? ""] ?? [])];
    if (changes.some((x) => x.shares_damage)) {
      // Warding Bond "ends if the spell is cast again on either of the connected creatures".
      const both = [c.id, ...targets.map((t) => t.id)];
      const over = e.marks.filter(
        (m) => m.modifier?.shares_damage && (both.includes(m.on) || both.includes(m.by)),
      );
      e.marks = e.marks.filter((m) => !over.includes(m));
      modifiersEnd(over);
    }
    if (changes.length) {
      const lasts = durationRounds(spell);
      const whole: EffectEnd | null = lasts
        ? { at: "start", of: c.id, count: lasts, skip_current: false }
        : null;
      const seen = new Set<string>();
      for (const hit of r.targets) {
        const t = targets[hit.target] as EncounterCombatant;
        if (seen.has(t.id) || outOfFight(ctx, t)) continue;
        const list = changes
          .filter((x) => {
            // Who can't be Charmed isn't talked into anything either.
            if (x.charmed && !conditionsOf(ctx, t).has("charmed")) return false;
            // Nor does what only comes with a condition reach who can't have that (Fear).
            if (x.tied && !hit.conditions.some((y) => conditionsOf(ctx, t).has(y))) return false;
            if (x.with_condition && !hit.conditions.includes(x.with_condition)) return false;
            if (x.on === "target") return true;
            if (x.on === "hit") return hit.attack?.hit;
            if (x.on === "saved") return hit.save?.success;
            return hit.willing || (hit.save && !hit.save.success);
          })
          .filter((x) => x.choice === undefined || x.choice === options.choice)
          .filter((x) => !x.side || (x.side === "ally") === (t === c || alliesOf(e, t.id, c)))
          .map((x) => ({ ...x, ...pickedFor(c, spell, x, options) }))
          .map(
            ({
              on: _on,
              until: end,
              repeat_save: repeats,
              repeat_hurts,
              repeat_dice,
              with_condition: _with,
              tied,
              ...modifier
            }) => ({
              modifier: modifier.unarmed ? withCaster(c, spell, modifier) : modifier,
              ...(tied ? { tied } : {}),
              ...(repeats && spell.mechanics?.save && r.save_dc !== null
                ? {
                    repeat_save: {
                      ability: spell.mechanics.save.ability,
                      dc: r.save_dc,
                      ...harder(t),
                    },
                  }
                : {}),
              ...(repeat_hurts && r.damage_parts[0]?.dice
                ? {
                    damage: {
                      dice: repeat_dice ?? r.damage_parts[0].dice,
                      type: r.damage_parts[0].type,
                    },
                  }
                : {}),
              ends:
                end === "end_of_its_next_turn"
                  ? { at: "end" as const, of: t.id, count: 1, skip_current: current()?.id === t.id }
                  : end === "start_of_its_next_turn"
                    ? { at: "start" as const, of: t.id, count: 1, skip_current: false }
                    : end
                      ? until(end === "start_of_your_next_turn" ? "start" : "end")
                      : whole,
            }),
          );
        if (list.length) seen.add(t.id);
        addModifiers(t, c.id, spell.name, list, spell.concentration);
      }
    }
    ownEffects(c, spell, targets, r, options);
    highest.cast(c, spell, targets, r, options);
    // Hunter's Mark, Hex: the target is marked while the caster concentrates.
    const marking = spell.mechanics?.mark;
    if (marking) {
      e.marks = e.marks.filter(
        (m) => !(m.kind === "quarry" && m.by === c.id && m.label === spell.name),
      );
      for (const hit of r.targets) {
        const t = targets[hit.target] as EncounterCombatant;
        e.marks.push({
          kind: "quarry",
          label: spell.name,
          by: c.id,
          on: t.id,
          ends: null,
          ...(spell.concentration ? {} : { concentration: false }),
          ...(options.item ? { item: options.item } : {}),
          // Foe Slayer (Ranger, SRD p. 59; our addition): "a d10 rather than a d6".
          damage:
            spell.id === "hunters-mark" &&
            encounterCombatant(e, c.id, ctx).rules.includes("foe_slayer")
              ? { ...marking, dice: "1d10" }
              : { ...marking },
        });
        notes.push(
          message("spell.mark", {
            spell: spell.name,
            name: c.name,
            target: t.name,
            dice: marking.dice,
            type: marking.type,
          }),
        );
      }
    }
    if (r.follow_up) {
      const all = [...targets, ...nearby];
      notes.push(
        message("spell.follow_up", {
          spell: spell.name,
          ability: abilityMsg(r.follow_up.ability),
          dc: r.follow_up.dc,
          count: r.follow_up.targets.length,
        }),
      );
      for (const hit of r.follow_up.targets) {
        const t = all[hit.target] as EncounterCombatant;
        // The attack itself has defeated it already, so the burst does nothing more to it.
        if (outOfFight(ctx, t)) continue;
        spendLegendaryResistance(t, hit.save);
        notes.push(targetNote(t.name, hit));
        hunts(c, t, () => applyTo(t, hit.actions));
      }
    }
    // A hold that an action's check ends (Black Tentacles, Web).
    const how = spell.mechanics?.conditions.find((x) => x.escape)?.escape ?? null;
    const escapeDc = how ? r.save_dc : null;
    const hold = how === "either" ? null : how;
    // Conditions with a duration in the spell's text end at the start or end of the caster's
    // next turn; a Concentration spell's others last while it concentrates, up to its duration.
    const timed = new Map(
      (spell.mechanics?.conditions ?? []).flatMap((x) => (x.until ? [[x.condition, x.until]] : [])),
    );
    const rounds = durationRounds(spell);
    for (const hit of r.targets) {
      const t = targets[hit.target] as EncounterCombatant;
      for (const at of ["start", "end"] as const) {
        const conditions = hit.conditions.filter((x) => timed.get(x) === `${at}_of_your_next_turn`);
        if (conditions.length) {
          addEffects(t, conditions, {
            source: c.id,
            label: spell.name,
            concentration: false,
            ends: until(at),
          });
        }
      }
      const lasting = hit.conditions.filter((x) => !timed.has(x));
      // Conditions that end when the creature takes damage (Mass Suggestion).
      const fragile = new Set(
        (spell.mechanics?.conditions ?? []).filter((x) => x.ends_on_damage).map((x) => x.condition),
      );
      if (!spell.concentration && lasting.some((x) => fragile.has(x))) {
        addEffects(
          t,
          lasting.filter((x) => fragile.has(x)),
          {
            source: c.id,
            label: spell.name,
            concentration: false,
            ends: rounds ? { at: "start", of: c.id, count: rounds, skip_current: false } : null,
            ends_on: ["damage"],
            // Sleep Dust: someone can shake the sleeper awake.
            ...(spell.mechanics?.conditions.some((x) => x.wakes) ? { wakes: true } : {}),
          },
        );
      }
      // Saves repeated at the end of each of its turns (Hold Person), and conditions with their
      // own duration (Sunburst's "for 1 minute").
      const defs = new Map((spell.mechanics?.conditions ?? []).map((x) => [x.condition, x]));
      const save = spell.mechanics?.save;
      const repeat = (x: string) =>
        (defs.get(x)?.repeat_save || defs.get(x)?.plain_on_damage || defs.get(x)?.action_save) &&
        save &&
        r.save_dc !== null
          ? { ability: save.ability, dc: r.save_dc, ...harder(t) }
          : null;
      const span = (x: string) => defs.get(x)?.rounds ?? rounds;
      if (spell.concentration && lasting.length) {
        for (const x of lasting) {
          const count = span(x);
          addEffects(t, [x], {
            source: c.id,
            label: spell.name,
            concentration: true,
            ends: count ? { at: "start", of: c.id, count, skip_current: false } : null,
            escape_dc: defs.get(x)?.escape ? escapeDc : null,
            escape_skill: hold,
            // A hand of force holds it, and not its caster's own.
            ...(spell.mechanics?.force ? { range: 100000 } : {}),
            repeat_save: repeat(x),
            ends_on: [
              ...(defs.get(x)?.ends_on_damage ? (["damage"] as const) : []),
              ...(defs.get(x)?.ends_on_spell ? (["spell"] as const) : []),
            ],
            ...lastingRules(spell, defs.get(x), r.slot_level),
            ...tallyOf(spell, defs.get(x), r.save_dc),
          });
        }
      }
      // A spell without Concentration: a condition with its own duration or a repeated save lasts
      // that long (Sunburst, Blindness/Deafness); others (Grease's Prone) stay until removed.
      if (!spell.concentration) {
        for (const x of lasting.filter((y) => !fragile.has(y))) {
          if (!defs.get(x)?.rounds && !repeat(x)) continue;
          const count = defs.get(x)?.rounds ?? rounds;
          addEffects(t, [x], {
            source: c.id,
            label: spell.name,
            concentration: false,
            ends: count ? { at: "start", of: c.id, count, skip_current: false } : null,
            repeat_save: repeat(x),
            ...lastingRules(spell, defs.get(x), r.slot_level),
            ...tallyOf(spell, defs.get(x), r.save_dc),
          });
        }
      }
    }
    if (spell.mechanics?.ends_when_free && !holdsSomeone(c.id, spell.name)) {
      stopConcentrating(c, spell.name);
    }
    if ((zone && spell.mechanics?.area) || placedWall) {
      const m = spell.mechanics as NonNullable<SpellDef["mechanics"]>;
      const wallSpec = m.wall;
      const triggers = zone?.triggers ?? [];
      const id = `zone-${e.next_effect++}`;
      // Minor Illusion: "The illusion ends if you cast this spell again."
      for (const z of e.zones.filter((x) => x.image && x.by === c.id && x.label === spell.name)) {
        endZone(z, message("why.replaced"));
      }
      const followsCaster =
        m.area?.shape === "emanation" && zone?.anchor === "caster" && !zone.stays;
      const until_when = m.conditions.find((x) => x.until === "end_of_its_turn")
        ? "end_of_its_turn"
        : null;
      // Speak with Plants: an Emanation that stays where its caster was.
      const tends = m.tends_plants || zone?.stays ? c.position : null;
      const around = tends ? { ...tends } : (options.force?.at ?? options.point ?? null);
      const space = tends ? spaceOf(ctx, c) : (zone?.space ?? 1);
      if (zone?.moves_along || tends) {
        e.zones = e.zones.filter((x) => !(x.by === c.id && x.spell === spell.id));
      }
      const grown = zone?.plants
        ? plantSquares(spellSize(spell, r.slot_level), around, space, options.except)
        : null;
      if (grown && !grown.length) fail(message("refusal.no_plants", { spell: spell.name }));
      e.zones.push({
        id,
        spell: spell.id,
        label: spell.name,
        by: c.id,
        area: m.area
          ? spellSize(spell, r.slot_level)
          : { shape: "line", size: wallSpec?.length ?? 5, width: 5 },
        point: followsCaster ? null : around,
        ...(m.force ? { force: { slot_level: r.slot_level ?? spell.level, ...m.force } } : {}),
        save: m.save && wallSpec?.later !== "damage" ? { ...m.save, dc: r.save_dc ?? 0 } : null,
        damage: zone?.flat_damage
          ? [{ dice: null, bonus: zone.flat_damage.amount, type: zone.flat_damage.type }]
          : r.damage_parts.map((d) => ({ ...d, type: wallSpec?.later_type ?? d.type })),
        conditions: m.conditions.filter((x) => x.on === "failed_save").map((x) => x.condition),
        escape_dc: escapeDc,
        escape_skill: hold,
        until: until_when,
        triggers: [...triggers],
        once_per_turn: zone?.once_per_turn ?? true,
        optional: zone?.optional ?? false,
        space,
        ram: zone?.ram ?? false,
        ...(options.word === "clear" ? { clears: true } : {}),
        difficult:
          options.word === "thicken" ||
          (zone?.difficult ?? false) ||
          (wallSpec?.difficult ?? false),
        ...(zone?.obscures ? { obscures: zone.obscures } : {}),
        ...(zone?.light
          ? { light: typeof zone.light === "string" ? zone.light : { ...zone.light } }
          : {}),
        // Moonbeam moves on "later turns" (p. 151). A Flaming Sphere can roll at once (p. 132).
        ...(zone?.moves && !zone.ram ? { fresh: true } : {}),
        ...(wallSpec?.opaque || zone?.image ? { opaque: true } : {}),
        ...(zone?.image ? { image: { dc: spellDc(c, spell) } } : {}),
        ...(zone?.gas ? { gas: true } : {}),
        ...(zone?.clear_to_caster ? { clear_to_caster: true } : {}),
        ...(zone?.planted && options.item ? { planted: options.item } : {}),
        ...(zone?.wind ? { wind: true, since: { round: e.round, turn: e.turn } } : {}),
        ...(m.pushes && zone ? { pushes: m.pushes } : {}),
        ...(zone?.starts ? { starts: { dice: zone.starts.dice, type: zone.starts.type } } : {}),
        ...(zone &&
        options.toward &&
        c.position &&
        (m.area?.shape === "line" || m.area?.shape === "cone")
          ? {
              toward: { x: options.toward.x - c.position.x, y: options.toward.y - c.position.y },
            }
          : {}),
        ...(placedWall?.breaks ? { breaks: placedWall.breaks } : {}),
        squares: placedWall ? placedWall.zone : grown,
        segments: placedWall ? placedWall.segments : [],
        wall_squares: placedWall ? placedWall.squares : [],
        cover: wallSpec?.cover ?? null,
        cost: wallSpec?.cost ?? zone?.cost ?? 1,
        no_save: wallSpec?.later === "damage",
        speed_halved: zone?.speed_halved ?? false,
        on_fail: [...(zone?.on_fail ?? [])],
        unaffected: [
          ...(options.unaffected ?? []),
          ...(zone?.image && settings.images !== "caster_fooled" ? [c.id] : []),
        ].map((x) => find(x).id),
        concentration: spell.concentration,
        ends: rounds
          ? { at: "start", of: c.id, count: rounds, skip_current: false }
          : zone?.until
            ? until("end")
            : null,
        ...(zone?.drifts ? { drifts: zone.drifts } : {}),
        ...lateZone(spell, zone, r, options),
        // The save on casting counts as this turn's.
        saved: r.targets.map((x) => (targets[x.target] as EncounterCombatant).id),
        ...lastingArea(zone, options),
      });
      highest.zoneMade(c, spell, e.zones.at(-1) as Zone, r.slot_level ?? spell.level, options);
      const when = triggers
        .filter((t) => t !== "move")
        .map((t) => message(`zone.when.${t as "enter" | "start_turn" | "end_turn"}`));
      notes.push(
        message("zone.lasts", {
          spell: spell.name,
          id,
          count: when.length,
          damage: wallSpec?.later === "damage",
          when,
        }),
      );
      if (triggers.includes("move")) {
        notes.push(message("zone.lasts_move", { spell: spell.name, id }));
      }
    }
    // Daylight (p. 122): "If any of this spell's area overlaps with an area of Darkness created by a
    // spell of level 3 or lower, that other spell is dispelled."
    const lit = zone?.ends_darkness;
    const newest = lit === undefined ? undefined : e.zones.at(-1);
    const bright = newest ? zoneSquares(newest) : null;
    if (lit !== undefined && bright) {
      for (const z of [...e.zones]) {
        if (z.obscures !== "darkness" || (z.level ?? 0) > lit) continue;
        if ([...(zoneSquares(z) ?? [])].some((x) => bright.has(x))) endSpell(z.by, z.label);
      }
    }
    if (m?.clears_darkness && m.area && options.point) {
      // Sunburst (p. 167): "This spell dispels Darkness in its area that was created by any spell."
      const squares = areaSquares(m.area, gridSpace(ctx, c), { point: options.point });
      for (const z of e.zones.filter((x) => x.obscures === "darkness")) {
        if ([...(zoneSquares(z) ?? [])].some((x) => squares.has(x))) endSpell(z.by, z.label);
      }
    }
    if (placedWall) {
      const pushed = wallRises(c, spell, placedWall, r.save_dc ?? brew?.dc ?? spellDc(c, spell));
      // Wall of Ice (p. 172): whoever it cuts through "makes a Dexterity saving throw".
      const { save } = spell.mechanics ?? {};
      if (save && placedWall.segments.length)
        for (const t of pushed) highest.freezes(c, t, save, r);
    }
    // What Dispel Magic can end later: "Any ongoing spell".
    if (
      (brew === undefined || brew.spell) &&
      !spell.mechanics?.undispellable &&
      spell.duration !== "Instantaneous"
    ) {
      const level = r.slot_level ?? spell.level;
      for (const x of e.effects) {
        if (!ongoing[0]?.has(x) && x.source === c.id && x.label === spell.name) x.level = level;
      }
      for (const x of e.marks) {
        if (x.kind === "advantage_against") continue; // over with the next attack
        if (!ongoing[1]?.has(x) && x.by === c.id && x.label === spell.name) x.level = level;
      }
      for (const x of e.zones) if (!ongoing[2]?.has(x)) x.level = level;
    }
    return r;

    /** Until the start or end of `c`'s next turn. */
    function until(at: "start" | "end"): EffectEnd {
      return { at, of: c.id, count: 1, skip_current: at === "end" && current()?.id === c.id };
    }
  };
  /** Vampiric Touch (p. 171): "Hit Points equal to half the amount of Necrotic damage dealt". */
  const drainedBy = (t: EncounterCombatant, actions: readonly PlayAction[]): number => {
    const { defenses } = encounterCombatant(e, t.id, ctx);
    let dealt = 0;
    for (const a of actions) {
      if (a.type !== "damage") continue;
      for (const d of softened(t, a).instances ?? []) dealt += adjustDamage(d, defenses).amount;
    }
    return Math.floor(dealt / 2);
  };
  /** Fire Shield (p. 132): "whenever a creature within 5 feet of you hits you with a melee attack roll". */
  const strikesBack = (t: EncounterCombatant, by: EncounterCombatant): void => {
    if (t === by || outOfFight(ctx, by)) return;
    // Holy Aura: "when a Fiend or an Undead hits an affected creature with a melee attack roll, the
    // attacker must succeed on a Constitution saving throw or have the Blinded condition until the
    // end of its next turn".
    for (const m of modifiersOn(e, t.id)) {
      const dc = m.modifier.radiates;
      if (typeof dc !== "number") continue;
      if (!["fiend", "undead"].includes(creatureTypeOf(ctx, by).toLowerCase())) break;
      const source = e.combatants.find((x) => x.id === m.by) ?? t;
      highest.blinds(source, by, dc, m.label);
      break;
    }
    if ((feetApart(ctx, t, by) ?? 0) > 5) return;
    for (const { label, modifier } of modifiersOn(e, t.id)) {
      if (!modifier.strikes_back) continue;
      const before = damager;
      damager = t;
      rng.note?.({ kind: "because", by: by.id, dice: [], why: label });
      const rolled = rollDamage([{ ...modifier.strikes_back, bonus: 0 }], { rng });
      const instances = rolled.parts.map((p) => ({ amount: p.total, type: p.type }));
      notes.push(
        message("effect.turn_damage", { label, name: by.name, dealt: dealtMsg(instances) }),
      );
      applyTo(by, [{ type: "damage", instances }]);
      damager = before;
    }
  };
  /** What the lasting areas of P24's spells have besides, with the dice of the slot's level. */
  const lateZone = (
    spell: SpellDef,
    zone: NonNullable<SpellDef["mechanics"]>["zone"],
    r: SpellCastResult,
    options: { passage?: readonly GridPoint[] },
  ): Partial<Zone> => {
    if (!zone) return {};
    const above = Math.max(0, (r.slot_level ?? spell.level) - spell.level);
    const grown = ({ dice, upcast }: { dice: string; upcast?: string }): string => {
      const { count, sides } = parseDiceExpression(dice);
      return `${count + (upcast ? parseDiceExpression(upcast).count * above : 0)}d${sides}`;
    };
    const { boosts, again } = { boosts: zone.boosts, again: zone.seizes };
    return {
      ...(zone.hinders_foes ? { hinders_foes: true } : {}),
      ...(boosts
        ? {
            boosts: {
              dice: grown({ dice: boosts.dice, upcast: boosts.upcast }),
              types: [...boosts.types],
            },
          }
        : {}),
      ...(again
        ? {
            seizes: {
              dice: grown({ dice: again.again, upcast: again.upcast }),
              type: r.damage_parts[0]?.type ?? "force",
            },
          }
        : {}),
      ...(zone.bites ? { bites: true } : {}),
      ...(zone.leash ? { leash: zone.leash } : {}),
      ...(options.passage
        ? { passage: true, squares: options.passage.map(({ x, y }) => ({ x, y })) }
        : {}),
    };
  };
  /**
   * The squares of Passwall's way through (p. 151): "You choose the opening's dimensions: up to 5
   * feet wide, 8 feet tall, and 20 feet deep", between a free square on each side of the wall.
   */
  const passageOf = (
    c: EncounterCombatant,
    spell: SpellDef,
    given: { from: GridPoint; to: GridPoint } | undefined,
  ): GridPoint[] => {
    const deep = spell.mechanics?.zone?.passage ?? 0;
    if (!given || !c.position) fail(message("refusal.passage_where", { spell: spell.name }));
    const { from, to } = given;
    const [dx, dy] = [to.x - from.x, to.y - from.y];
    const steps = Math.max(Math.abs(dx), Math.abs(dy));
    if ((dx && dy) || !steps || (steps - 1) * 5 > deep)
      fail(message("refusal.passage_shape", { spell: spell.name, feet: deep }));
    const range = spellRangeFeet(spell);
    const d = gridDistance(from, 1, c.position, spaceOf(ctx, c));
    if (range !== null && d > range)
      refuse(message("refusal.point_feet_away_out_2", { d, spell: spell.name }));
    if (!seesPlace(e, ctx, c, { ...c, position: { x: from.x, y: from.y }, altitude: 0 }))
      refuse(message("refusal.cant_see_space", { name: c.name, spell: spell.name }));
    const line = Array.from({ length: steps + 1 }, (_, i) => ({
      x: from.x + Math.sign(dx) * i,
      y: from.y + Math.sign(dy) * i,
    }));
    const free = (p: GridPoint) => !ctx.grid?.standBlocked(p, 1);
    const inner = line.slice(1, -1);
    const wall = inner.length
      ? inner.every((p) => !free(p))
      : !!ctx.grid?.stepBlocked({ ...from, altitude: 0 }, { ...to, altitude: 0 }, 1);
    if (!free(from) || !free(to) || !wall)
      fail(message("refusal.passage_shape", { spell: spell.name, feet: deep }));
    return line;
  };
  /** What P22's lasting areas have besides their save and damage. */
  const lastingArea = (
    zone: NonNullable<SpellDef["mechanics"]>["zone"],
    picked: { choice?: string; creature_types?: readonly string[]; point?: GridPoint },
  ): Partial<Zone> => {
    if (!zone) return {};
    const { aura, flat_damage: flat, keeps_out: types, bursts } = zone;
    const kept = types?.filter((x) => picked.creature_types?.includes(x));
    // Control Water (p. 119): the whirlpool is "up to 50 feet wide at the top"; the flood only
    // raises the water, which the caller's map must know.
    const pool = zone.water && picked.choice === "whirlpool";
    const flood = zone.water && picked.choice === "flood";
    return {
      ...(pool && picked.point
        ? {
            area: { shape: "sphere" as const, size: 25, width: 5 },
            point: { x: picked.point.x + 10, y: picked.point.y + 10 },
          }
        : {}),
      ...(flood ? { triggers: [], save: null, damage: [] } : {}),
      ...(aura ? { aura: { ...aura, modifier: ModifierSchema.parse(aura.modifier) } } : {}),
      ...(zone.enemies_only ? { enemies_only: true } : {}),
      ...(flat ? { pool: flat.pool } : {}),
      ...(zone.solid ? { solid: true } : {}),
      ...(bursts ? { bursts } : {}),
      ...(kept ? { keeps_out: { types: kept, inside: picked.choice === "inside" } } : {}),
      ...(zone.water && (picked.choice === "flood" || picked.choice === "whirlpool")
        ? { water: picked.choice }
        : {}),
    };
  };
  /** A lasting change with what was picked as it was cast filled in (P22). */
  const pickedFor = (
    c: EncounterCombatant,
    spell: SpellDef,
    x: Modifier & {
      chosen_ability?: boolean;
      chosen_type?: boolean;
      choice?: string;
      side?: string;
    },
    picked: { ability?: Ability; damage_type?: string },
  ): Modifier => {
    const { chosen_ability, chosen_type, choice: _choice, side: _side, ...plain } = x;
    const type = picked.damage_type;
    const modifier = Math.max(0, casterLine(c, spell)?.modifier ?? 0);
    return {
      ...plain,
      ...(chosen_ability && picked.ability ? { abilities: [picked.ability] } : {}),
      // Eldritch Hex (Great Old One; P53): saves with that ability too.
      ...(spell.id === "hex" && encounterCombatant(e, c.id, ctx).rules.includes("eldritch_hex")
        ? { rolls: [...plain.rolls, "save" as const] }
        : {}),
      ...(chosen_type && type && plain.resists ? { resists: [type] } : {}),
      ...(chosen_type && type && plain.reduces ? { reduces: { ...plain.reduces, type } } : {}),
      ...(plain.temp_hp === "spellcasting" ? { temp_hp: modifier } : {}),
      ...(plain.sanctuary === "spell_dc" ? { sanctuary: spellDc(c, spell) } : {}),
      ...(plain.forced_dodge === "spell_dc" ? { forced_dodge: spellDc(c, spell) } : {}),
    };
  };
  /** A condition's own rules while a Concentration spell lasts, for its effect. */
  const lastingRules = (
    spell: SpellDef,
    def: NonNullable<SpellDef["mechanics"]>["conditions"][number] | undefined,
    slot: number | null,
  ): Partial<EncounterEffect> => {
    const { turn_damage: hurts } = def ?? {};
    const above = Math.max(0, (slot ?? spell.level) - spell.level);
    let damage: EncounterEffect["turn_damage"];
    if (hurts) {
      const { count, sides } = parseDiceExpression(hurts.dice);
      const more = hurts.upcast ? parseDiceExpression(hurts.upcast).count * above : 0;
      damage = { dice: `${count + more}d${sides}`, type: hurts.type };
    }
    return {
      ...(def?.worsens_to ? { worsens_to: def.worsens_to } : {}),
      ...(def?.repeat_on_damage || def?.plain_on_damage ? { repeat_on_damage: true } : {}),
      ...(def?.plain_on_damage ? { plain_on_damage: true } : {}),
      ...(def?.held ? { held: true } : {}),
      ...(def?.action_save ? { action_save: true } : {}),
      ...(def?.wakes ? { wakes: true } : {}),
      ...(def?.escape_by_others ? { escape_by_others: true } : {}),
      ...(damage ? { turn_damage: damage } : {}),
      ...(spell.mechanics?.ends_when_free ? { ends_when_free: true } : {}),
    };
  };
  /** The count of a condition's repeated saves (Contagion, P22). */
  const tallyOf = (
    spell: SpellDef,
    def: { tally?: number; tally_ends?: string } | undefined,
    dc: number | null,
  ): Partial<EncounterEffect> => {
    const save = spell.mechanics?.save;
    if (!def?.tally || !save || dc === null) return {};
    const { ability } = save;
    return {
      tally: { needs: def.tally, successes: 0, failures: 0, ability, dc },
      ...(def.tally_ends ? { tally_ends: def.tally_ends } : {}),
    };
  };
  /** The item in a character's inventory that an attack line comes from, if it isn't magical. */
  const plainWeapon = (t: EncounterCombatant, attack: string | undefined) => {
    if (t.character === null || !attack) return null;
    const { build, state } = characterRef(ctx, t);
    const line = encounterCombatant(e, t.id, ctx).attacks.find((a) => a.name === attack);
    if (!line?.weapon) return null;
    const items = computePlaySheet(build, state, ctx.catalog).play.inventory;
    const item = items.find((i) => i.name === attack && i.category === "weapon");
    return item && !lookup(ctx.catalog.magic_items, item.item) ? item : null;
  };
  /** Grasping Vine (P35) has a creature Grappled, and lets go of the first when it holds too many. */
  const grip = (
    c: EncounterCombatant,
    t: EncounterCombatant,
    spell: SpellDef,
    slot: number,
  ): void => {
    const holds = e.effects.filter((x) => x.source === c.id && x.label === spell.name);
    if (holds.some((x) => x.target === t.id)) return;
    const most = 1 + (spell.mechanics?.grips?.upcast ?? 0) * (slot - spell.level);
    applyTo(t, [{ type: "add_condition", condition: "grappled" }]);
    if (!conditionsOf(ctx, t).has("grappled")) return;
    for (const x of holds.slice(0, Math.max(0, holds.length + 1 - most)))
      endEffect(x, message("why.let_go"));
    const dc = spellDc(c, spell);
    addEffects(t, ["grappled"], {
      source: c.id,
      label: spell.name,
      concentration: true,
      ends: null,
      escape_dc: dc,
      range: 100000,
    });
    notes.push(message("unarmed.grappled", { target: t.name, name: spell.name, dc }));
  };
  /** Arcane Hand lets go of whoever it holds. */
  const letGo = (c: EncounterCombatant, spell: SpellDef): void => {
    for (const x of e.effects.filter((y) => y.source === c.id && y.label === spell.name))
      endEffect(x, message("why.let_go"));
  };
  /**
   * Hunger of Hadar (P35): a higher slot adds to the damage at the start of a turn or to the damage
   * at its end, whichever `type` the caster picks. Without a pick it is the one without a save.
   */
  const growing = (spell: SpellDef, slot: number | null, type?: string): SpellDef => {
    const m = spell.mechanics as NonNullable<SpellDef["mechanics"]>;
    const { starts, ...zone } = m.zone as NonNullable<typeof m.zone>;
    if (!starts?.upcast) return spell;
    const late = m.damage.map((x) => x.type as string);
    if (type && type !== starts.type && !late.includes(type)) {
      const options = [starts.type, ...late].join(" or ");
      fail(message("rule.choose_damage_type", { spell: spell.name, options }));
    }
    if (type && type !== starts.type) return spell;
    const { count, sides } = parseDiceExpression(starts.dice);
    const above = Math.max(0, (slot ?? spell.level) - spell.level);
    const more = parseDiceExpression(starts.upcast).count * above;
    const grown = { ...starts, dice: `${count + more}d${sides}` };
    return { ...spell, mechanics: { ...m, upcast: null, zone: { ...zone, starts: grown } } };
  };
  /** Arcane Hand (p. 110) with the mechanics of what it does this time, by `word`. */
  const acting = (
    c: EncounterCombatant,
    spell: SpellDef,
    word: string | undefined,
    target: string | undefined,
  ): SpellDef => {
    const { acts, ...mechanics } = spell.mechanics ?? {};
    if (!acts || !word) return spell;
    const act = acts[word];
    if (!act) {
      const words = Object.keys(acts);
      fail(message("refusal.choose_word", { spell: spell.name, words }));
    }
    const held = e.effects.some(
      (x) => x.target === target && x.source === c.id && x.label === spell.name,
    );
    if (act.needs_held && !held) fail(message("refusal.not_held", { spell: spell.name }));
    const modifier = Math.max(0, casterLine(c, spell)?.modifier ?? 0);
    const plain = { ...mechanics, attack: null, damage: [], upcast: null };
    return {
      ...spell,
      mechanics: SpellMechanicsSchema.parse({
        ...plain,
        ...act.mechanics,
        ...(act.shoves ? { pushes: act.shoves * (1 + modifier) } : {}),
      }),
    };
  };
  /** What a spell needs of its targets and its caster's choices, before anything is spent. */
  const checkSpellNeeds = (
    c: EncounterCombatant,
    spell: SpellDef,
    targets: readonly EncounterCombatant[],
    options: {
      condition?: string;
      weapon?: string;
      word?: string;
      form?: string;
      to?: AirPoint;
      dispelled?: string;
      again?: boolean;
      no_materials?: boolean;
      ability?: Ability;
      choice?: string;
      creature_types?: readonly string[];
      damage_type?: DamageType;
      point?: GridPoint;
    },
  ): void => {
    const m = spell.mechanics;
    if (!m) return;
    const needsAbility =
      !m.choices ||
      m.modifiers?.some((x) => x.chosen_ability && x.choice === options.choice) === true;
    if (
      m.choose_ability &&
      needsAbility &&
      !m.choose_ability.includes(options.ability as Ability)
    ) {
      const { choose_ability: abilities } = m;
      fail(message("refusal.choose_ability", { spell: spell.name, abilities }));
    }
    if (m.choices && !m.choices.includes(options.choice ?? "")) {
      fail(message("refusal.choose_effect", { spell: spell.name, choices: m.choices }));
    }
    const kinds = m.zone?.keeps_out ?? m.zone?.hurts_types;
    if (kinds && !options.creature_types?.some((x) => kinds.includes(x))) {
      fail(message("refusal.choose_types", { spell: spell.name, types: kinds }));
    }
    if (m.modifiers?.some((x) => x.shares_damage) && targets.includes(c)) {
      fail(message("refusal.used_another_creature", { feature: spell.name }));
    }
    for (const t of m.short_rest ? targets : []) {
      // "A creature can't be affected by this spell again until that creature finishes a Long Rest."
      if (t.character !== null && characterRef(ctx, t).state.prayed_for)
        fail(message("refusal.prayed_for", { spell: spell.name, name: t.name }));
    }
    for (const t of m.lifts_curses ? targets : []) {
      if (!curseLabels(t).length) fail(message("refusal.not_cursed", { name: t.name }));
    }
    if (m.consumes && c.character !== null && !options.no_materials && !carried(c, m.consumes)) {
      const item = lookup(ctx.catalog.gear, m.consumes)?.name ?? m.consumes;
      fail(message("refusal.needs_item", { spell: spell.name, item }));
    }
    // "M (a melee weapon worth 1+ SP)" (Steel Wind Strike; P35). Every melee weapon is worth that much.
    if (m.needs_melee_weapon && c.character !== null && !options.no_materials) {
      const { inventory } = characterRef(ctx, c).state;
      if (!inventory.some((x) => lookup(ctx.catalog.weapons, x.base ?? x.item)?.kind === "melee"))
        fail(message("refusal.needs_melee_weapon", { spell: spell.name, name: c.name }));
    }
    // "… that can hear and understand you" (Suggestion, p. 166; Mass Suggestion, p. 148).
    for (const t of m.heard ? targets : []) {
      if (!hears(t)) fail(message("refusal.cant_hear", { name: t.name, caster: c.name }));
      const knows = t.monster === null || !/^(none)?$/i.test(monsterDef(ctx, t).languages.trim());
      if (!knows) fail(message("refusal.cant_understand", { name: t.name, caster: c.name }));
    }
    if (m.teleports) checkTeleport(c, spell, options.to);
    if (m.arrives && options.to && c.position) {
      // Steel Wind Strike (P35): "an unoccupied space you can see within 5 feet of one of the
      // targets you hit or missed".
      const { to } = options;
      if (conditionSays(ctx, c, "no_teleport"))
        refuse(message("refusal.no_teleport", { name: c.name }));
      checkFree(c, to);
      const there = spaceAt(c, to);
      const gap = Math.min(...targets.map((t) => feetApart(ctx, there, t) ?? 0));
      if (gap > m.arrives)
        refuse(message("refusal.point_feet_away_out_2", { d: gap, spell: spell.name }));
      if (!seesPlace(e, ctx, c, there))
        refuse(message("refusal.cant_see_space", { name: c.name, spell: spell.name }));
    }
    for (const t of m.brings ? targets.filter((x) => x !== c) : []) {
      // "one willing creature … within 5 feet of you" (Dimension Door, p. 123).
      if (!alliesOf(e, t.id, c)) fail(message("refusal.not_willing", { name: t.name }));
      const d = feetApart(ctx, c, t) ?? 0;
      if (d > (m.brings as number))
        refuse(message("refusal.point_feet_away_out_2", { d, spell: spell.name }));
    }
    if (m.dispels) {
      const zone = e.zones.find((x) => x.id === options.dispelled);
      // The item that a wickmite is in (Nestle; P38).
      const mite = options.dispelled ? nestledIn(e, options.dispelled) : undefined;
      if (mite) {
        const range = spellRangeFeet(spell);
        const holder = find(mite.target);
        const d = feetApart(ctx, c, holder);
        if (range !== null && d !== null && d > range)
          refuse(message("refusal.feet_away_out_range", { target: holder.name, d, spell: spell.name, range }));
      } else if (!zone === !targets.length) {
        fail(message("refusal.dispel_what", { spell: spell.name }));
      }
      if (zone) {
        const range = spellRangeFeet(spell);
        const d = feetToZone(c, zone);
        if (range !== null && d !== null && d > range) {
          refuse(message("refusal.point_feet_away_out_2", { d, spell: spell.name }));
        }
      }
    }
    if (m.counters || m.catches) {
      fail(message("refusal.only_as_reaction", { spell: spell.name }));
    }
    if (m.forms && !m.forms[options.word ?? ""]) {
      fail(message("refusal.choose_word", { spell: spell.name, words: Object.keys(m.forms) }));
    }
    if (m.weapon_attack) trueStrike(c, spell, options.weapon, null);
    if (m.wielded && m.damage_types.length && !options.damage_type) {
      const types = m.damage_types.join(" or ");
      fail(message("rule.choose_damage_type", { spell: spell.name, options: types }));
    }
    for (const t of targets) {
      // "Choose a willing creature" (Haste): an enemy never is.
      if (m.willing && !alliesOf(e, c.id, t))
        fail(message("refusal.unwilling", { spell: spell.name, name: t.name }));
      const size = SIZES.indexOf(sizeOf(ctx, t) ?? "medium");
      if (m.max_size && size > SIZES.indexOf(m.max_size)) {
        fail(message("refusal.too_big", { spell: spell.name, name: t.name }));
      }
      if (m.carries && options.to) carryPath(c, t, options.to, m.carries, spell);
      if (m.revives) {
        if (!outOfFight(ctx, t)) fail(message("refusal.not_dead", { name: t.name }));
        // Disintegrate (p. 124): "only by a True Resurrection or a Wish spell".
        if (t.dusted) fail(message("refusal.no_body", { spell: spell.name, name: t.name }));
        // "a creature that has died within the last minute"
        if (t.died === undefined || e.round - t.died > m.revives.rounds) {
          fail(message("refusal.dead_too_long", { spell: spell.name, name: t.name }));
        }
      } else if (outOfFight(ctx, t) && (m.grants || m.modifiers || m.lasts || m.carries)) {
        fail(message("refusal.already_defeated", { name: t.name }));
      }
    }
    if (m.shapes) for (const t of targets) checkForm(t, spell, options.form);
    if (m.tends_plants && !["clear", "thicken"].includes(options.word ?? "")) {
      fail(message("refusal.choose_word", { spell: spell.name, words: ["clear", "thicken"] }));
    }
    if ((m.tends_plants || m.zone?.plants) && !ctx.grid?.plants?.size) {
      fail(message("refusal.no_plants", { spell: spell.name }));
    }
    if (m.heats_metal && !options.again) {
      for (const t of targets) {
        if (!metalOn(ctx, t))
          fail(message("refusal.no_metal", { spell: spell.name, name: t.name }));
      }
    }
    if (m.imbues) {
      const items = c.character === null ? [] : characterRef(ctx, c).state.inventory;
      const name = options.weapon;
      const right = items.some((i) => {
        const def = lookup(ctx.catalog.weapons, i.base ?? i.item);
        const called = lookup(ctx.catalog.magic_items, i.item)?.name ?? def?.name;
        return !!def && called === name && m.imbues?.weapons.includes(def.id);
      });
      if (!right || !encounterCombatant(e, c.id, ctx).attacks.some((a) => a.name === name)) {
        fail(message("refusal.choose_weapon", { spell: spell.name, name: c.name }));
      }
    }
    if (m.commands && !m.commands.includes(options.word ?? "")) {
      fail(message("refusal.choose_word", { spell: spell.name, words: m.commands }));
    }
    if (m.creates && c.character === null) {
      fail(message("refusal.cant_cast", { name: c.name, spell: spell.name }));
    }
    for (const t of targets) {
      if (m.lasts) {
        // It is kept with the character, so that it is still there in the next fight.
        if (t.character === null) {
          if (m.lasts.wards) continue;
          fail(message("refusal.only_characters", { spell: spell.name, name: t.name }));
        }
        const { state } = characterRef(ctx, t);
        const armored = state.inventory.some(
          (i) =>
            i.equipped &&
            (lookup(ctx.catalog.armor, i.base ?? i.item)?.category ?? "shield") !== "shield",
        );
        if (m.lasts.unarmored_ac && armored) {
          fail(message("refusal.wears_armor", { name: t.name }));
        }
      }
      const type = wordedBy(t) ? "humanoid" : creatureTypeOf(ctx, t).toLowerCase();
      if (m.only_types && !m.only_types.some((x) => x.toLowerCase() === type)) {
        fail(message("refusal.not_creature_type", { name: t.name, types: m.only_types }));
      }
      if (m.only_monsters && !m.only_monsters.includes(t.monster ?? "")) {
        const types = m.only_monsters.map((x) => lookup(ctx.catalog.monsters, x)?.name ?? x);
        fail(message("refusal.not_creature_type", { name: t.name, types }));
      }
      if (m.stabilizes && !dying(t)) fail(message("refusal.not_at_zero", { name: t.name }));
      if (m.weapon_bonus && !plainWeapon(t, options.weapon)) {
        fail(message("refusal.choose_weapon", { spell: spell.name, name: t.name }));
      }
      if (m.removes) {
        const { condition } = options;
        if (!condition || !m.removes.includes(condition)) {
          fail(message("refusal.choose_restored", { spell: spell.name, conditions: m.removes }));
        }
        if (condition === "curse") {
          if (!curseLabels(t).length) fail(message("refusal.not_cursed", { name: t.name }));
        } else if (condition === "max_hp" || condition === "ability_score") {
          if (!lessThanWhole(t, condition))
            fail(message("refusal.nothing_reduced", { name: t.name }));
        } else if (!conditionsOf(ctx, t).has(condition as string) && !exhausted(t, condition)) {
          const name = lookup(ctx.catalog.conditions, condition as string)?.name ?? "";
          fail(message("refusal.isnt", { other: t.name, name }));
        }
      }
    }
    const why = options.again ? null : highest.refusal(c, spell, targets, options);
    if (why) fail(why);
  };
  /**
   * What a monster has taken of its Hit Point maximum or of an ability score, which Greater
   * Restoration gives back: "any reduction to one of the target's ability scores" is the worst one.
   */
  const lessThanWhole = (t: EncounterCombatant, what: "max_hp" | "ability_score"): boolean => {
    const { max_hp_lost, ability_lost } = t.monster !== null ? t : characterRef(ctx, t).state;
    return what === "max_hp"
      ? (max_hp_lost ?? 0) > 0
      : Object.values(ability_lost ?? {}).some((lost) => lost > 0);
  };
  const makeWhole = (t: EncounterCombatant, what: "max_hp" | "ability_score"): void => {
    if (t.monster === null) return play(t, { type: "make_whole", what });
    if (what === "max_hp") delete t.max_hp_lost;
    else t.ability_lost = withoutWorst(t.ability_lost);
  };
  /** Banishment (p. 112): the target is "transported to a harmless demiplane for the duration". */
  const sendAway = (
    c: EncounterCombatant,
    t: EncounterCombatant,
    spell: string,
    within?: number,
  ): void => {
    if (!t.position) return;
    t.away = { ...t.position, altitude: t.altitude, spell, by: c.id };
    if (within) t.away.within = within;
    t.position = null;
    t.altitude = 0;
    rng.note?.({ kind: "away", by: t.id, dice: [], why: spell, to: null });
    notes.push(message("away.gone", { name: t.name, spell }));
  };
  /** Gone for good: it doesn't fight any more, and it isn't dead either. */
  const goneForGood = (t: EncounterCombatant, spell: string): void => {
    if (t.position) t.away = { ...t.position, altitude: t.altitude, spell, by: "" };
    t.position = null;
    t.altitude = 0;
    rng.note?.({ kind: "away", by: t.id, dice: [], why: spell, to: null, forever: true });
    notes.push(message("away.forever", { name: t.name, spell }));
    if (t.summon) leave(t);
    else if (t.monster === null) t.departed = true;
    else t.defeated = true;
  };
  /** Where someone who blinked away chooses to come back, if it can see a free space near there. */
  const returnsTo = (
    t: EncounterCombatant,
    away: AirPoint,
    { spell = "Blink", squares = 2 }: { spell?: string; squares?: number } = {},
  ): GridPoint | null => {
    const has = conditionsOf(ctx, t);
    if (has.has("incapacitated") || has.has("blinded") || outOfFight(ctx, t)) return null;
    const { altitude = 0 } = away;
    const there = { ...t, position: { x: away.x, y: away.y }, altitude };
    const size = spaceOf(ctx, t);
    const blocked = new Set(e.map.blocked.map(squareKey));
    const free: { at: GridPoint; far: number }[] = [];
    for (let dy = -squares; dy <= squares; dy++) {
      for (let dx = -squares; dx <= squares; dx++) {
        const at = { x: away.x + dx, y: away.y + dy };
        const to = { ...at, altitude };
        if (ctx.grid?.standBlocked(to, size) || blocked.has(squareKey(at))) continue;
        if (at.x < 0 || at.y < 0 || spaceTaken(t, to)) continue;
        if (!seesSpace(e, ctx, there, spaceAt(t, to))) continue;
        free.push({ at, far: Math.max(Math.abs(dx), Math.abs(dy)) + Math.hypot(dx, dy) / 100 });
      }
    }
    if (free.length < 2) return free[0]?.at ?? null;
    free.sort((a, b) => a.far - b.far);
    const options = free.map(({ at }) => ({ id: squareKey(at), label: squareKey(at) }));
    const question = message("decision.returns", { name: t.name, spell });
    const view = encounterCombatant(e, t.id, ctx);
    const picked = pick(decision("returns", view, question, true, { options }));
    return free.find(({ at }) => squareKey(at) === picked)?.at ?? (free[0]?.at as GridPoint);
  };
  /**
   * Banish (p. 292; P33): the target "reappears in an unoccupied space of the dragon's choice within
   * 120 feet of the dragon". The first place to choose is the nearest to the one it left. Of a
   * dragon that can't choose any more, or without a map, nothing: then it comes back where it was.
   */
  const putsBack = (t: EncounterCombatant, away: AirPoint, within: number): GridPoint | null => {
    const c = e.combatants.find((x) => x.id === t.away?.by);
    if (!c?.position || outOfFight(ctx, c)) return null;
    const size = spaceOf(ctx, t);
    const blocked = new Set(e.map.blocked.map(squareKey));
    const reach = Math.ceil(within / 5) + Math.max(size, spaceOf(ctx, c));
    const free: { at: GridPoint; far: number }[] = [];
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) {
        const at = { x: c.position.x + dx, y: c.position.y + dy };
        const to = { ...at, altitude: 0 };
        if (at.x < 0 || at.y < 0 || ctx.grid?.standBlocked(to, size) || blocked.has(squareKey(at)))
          continue;
        if (spaceTaken(t, to) || (feetApart(ctx, c, spaceAt(t, to)) ?? 0) > within) continue;
        const [x, y] = [at.x - away.x, at.y - away.y].map(Math.abs) as [number, number];
        free.push({ at, far: Math.max(x, y) + Math.hypot(x, y) / 100 });
      }
    }
    if (free.length < 2) return free[0]?.at ?? null;
    free.sort((a, b) => a.far - b.far);
    const options = free.map(({ at }) => ({ id: squareKey(at), label: squareKey(at) }));
    const question = message("decision.puts_back", { name: c.name, target: t.name });
    const view = encounterCombatant(e, c.id, ctx);
    const about = {
      moment: "comes_back" as const,
      by: c.id,
      target: t.id,
      feature: t.away?.spell ?? "",
    };
    const picked = pick(decision("puts_back", view, question, true, { options, about }));
    return free.find(({ at }) => squareKey(at) === picked)?.at ?? (free[0]?.at as GridPoint);
  };
  /**
   * "When the spell ends, the target reappears in the space it left or in the nearest unoccupied
   * space". One from another plane doesn't, "if the spell lasts for 1 minute".
   */
  const comeBack = (t: EncounterCombatant, whole: boolean): void => {
    const { away } = t;
    if (!away) return;
    const id = Object.values(ctx.catalog.spells).find((x) => x.name === away.spell);
    const types = id?.mechanics?.banishes?.forever_types ?? [];
    const type = creatureTypeOf(ctx, t).toLowerCase();
    if (whole && types.some((x) => x.toLowerCase() === type)) {
      goneForGood(t, away.spell);
      return;
    }
    // Blink (p. 114): "you return to an unoccupied space of your choice that you can see within 10
    // feet of the space you vanished from. If no unoccupied space is available within that range,
    // you appear in the nearest unoccupied space."
    const chosen = away.within
      ? putsBack(t, away, away.within)
      : id?.mechanics?.modifiers?.some((m) => m.blinks)
        ? returnsTo(t, away)
        : null;
    delete t.away;
    const left = chosen ?? { x: away.x, y: away.y };
    t.position = left;
    t.altitude = chosen && away.within ? 0 : away.altitude;
    if (spaceTaken(t, { ...left, altitude: t.altitude })) {
      const at = nearestPlace(t, 60, () => true);
      if (at) t.position = at;
    }
    putAt(t, { ...t.position, altitude: t.altitude });
    rng.note?.({ kind: "away", by: t.id, dice: [], why: away.spell, to: { ...t.position } });
    notes.push(message("away.back", { name: t.name, spell: away.spell }));
  };
  /** The attack line of a held Melee weapon, as the Attack action begins (Sacred Weapon). */
  const hallowable = (c: EncounterCombatant, attack: string | undefined): string => {
    const line = encounterCombatant(e, c.id, ctx).attacks.find((a) => a.name === attack);
    if (!line?.weapon || line.kind !== "melee")
      fail(message("refusal.choose_melee_weapon", { name: c.name }));
    // "When you take the Attack action": now, or with attacks of it left.
    if (e.round > 0 && !hasOwnAction(e, c) && c.attacks_left === 0) {
      refuse(message("refusal.economy_used_turn", { name: c.name, what: "action" }));
    }
    return line.name;
  };
  /** What the Cleric's and the Paladin's features add to a spell once it is cast (P22). */
  const afterCasting = (
    c: EncounterCombatant,
    spell: SpellDef,
    cast: SpellCastResult,
    vitality: string | undefined,
  ): void => {
    if (c.character === null) return;
    const ref = characterRef(ctx, c);
    const sheet = computePlaySheet(ref.build, ref.state, ctx.catalog);
    if (spell.id === "divine-smite") c.features_used.push(SMITTEN); // for Inspiring Smite
    // Smite of Protection (p. 57): "Whenever you cast Divine Smite, you and your allies have Half
    // Cover while in your Aura of Protection … until the start of your next turn."
    if (spell.id === "divine-smite" && sheet.rules.includes("smite_of_protection")) {
      const ends = { at: "start" as const, of: c.id, count: 1, skip_current: false };
      const modifier = ModifierSchema.parse({ aura_cover: true });
      addModifiers(c, c.id, "Smite of Protection", [{ modifier, ends }], false);
    }
    // Improved Blessed Strikes (p. 38): "When you cast a Cleric cantrip and deal damage to a
    // creature with it, you can give vitality to yourself or another creature within 60 feet".
    const hurt = cast.targets.some((hit) => (hit.outcome?.dealt ?? 0) > 0);
    if (
      spell.level === 0 &&
      hurt &&
      spell.lists.includes("cleric") &&
      sheet.rules.includes("sustaining_cantrips")
    ) {
      const t = vitality ? find(vitality) : c;
      const d = t === c ? null : checkedFeet(c, t);
      const feature = "Improved Blessed Strikes";
      if (d !== null && d > 60) {
        refuse(message("refusal.feet_away_out_range_3", { other: t.name, d, feature, range: 60 }));
      }
      const amount = 2 * sheet.modifiers.wis;
      if (amount > encounterCombatant(e, t.id, ctx).temp_hp) {
        applyTo(t, [{ type: "set_temp_hp", amount }]);
        notes.push(message("modifier.temp_hp", { label: feature, name: t.name, amount }));
      }
    } else if (vitality) fail(message("refusal.no_vitality", { name: c.name, spell: spell.name }));
  };
  /**
   * Its rider is on the steed as soon as it appears, in the nearest place with room for both (our
   * simplification of Find Steed, which Allen approved: the two stay together).
   */
  const mountUp = (c: EncounterCombatant, steed: EncounterCombatant): void => {
    if (!c.position) return;
    c.rides = steed.id;
    const at = nearestPlace(c, 60, () => true) ?? c.position;
    putAt(c, { ...at, altitude: c.altitude });
    notes.push(message("steed.mounted", { name: c.name, steed: steed.name }));
  };
  /** The standing steed under `c`, on whose turn it acts (mounted combat, SRD p. 16). */
  const steedOf = (c: EncounterCombatant): EncounterCombatant => {
    const steed = c.rides ? e.combatants.find((x) => x.id === c.rides) : undefined;
    if (!steed || steed.defeated) fail(message("refusal.no_steed", { name: c.name }));
    return steed;
  };
  /** Not Deafened, by a Silence either, nor Unconscious. */
  const hears = (t: EncounterCombatant): boolean =>
    !encounterCombatant(e, t.id, ctx).conditions.some((x) => UNHEARING.has(x));
  /** Whether `t` can hear what `c` says: "no sound can be created within" a Silence (p. 162). */
  const canHear = (c: EncounterCombatant, t: EncounterCombatant): boolean =>
    hears(t) && !modifiersOn(e, c.id).some(({ modifier: m }) => m.no_verbal);
  /** Whether this use casts everything with a Magic action, however long it usually takes. */
  const freeCastAs = (c: EncounterCombatant, key: string | undefined): boolean =>
    !!key &&
    characterRestSheet(c).limited_uses.find((x) => x.key === key)?.casts?.magic_action === true;
  /** The feature use that casts a spell instead of a slot, checked (P22). */
  const freeCast = (
    c: EncounterCombatant,
    spell: SpellDef,
    key: string,
    level?: number,
  ): {
    key: string;
    name: string;
    magic_action: boolean;
    at_will: boolean;
    self_only: boolean;
    max_dice: boolean;
    in_shadow: boolean;
    bonus_action: boolean;
    rests: number;
    uses: number;
    heard: boolean;
    ki: boolean;
    /** The other resource that a casting takes a use of (Weird Mastery). */
    limit: string | null;
    blessed: boolean;
    withers: number;
    /** The points it takes, from which pool (Psionic Sorcery; P53). */
    points: { key: string; amount: number } | null;
    silent: boolean;
  } => {
    const ref = c.character === null ? null : characterRef(ctx, c);
    const sheet = ref ? computePlaySheet(ref.build, ref.state, ctx.catalog) : null;
    const use = sheet?.limited_uses.find((x) => x.key === key);
    const casts = use?.casts;
    if (!use || !casts || !castableWith(casts, spell)) {
      fail(message("refusal.not_cast_with", { name: c.name, spell: spell.name, use: key }));
    }
    // "you can't use Divine Intervention again until you finish 2d4 Long Rests" (p. 38).
    let rests = 0;
    if (asWish(casts, spell) && casts.wish) {
      const rolled = roll(casts.wish.long_rests, rng);
      rests = rolled.total;
      const why = `${use.name}: Long Rests until it can be used again`;
      rng.note?.({ kind: "item", by: c.id, dice: rolled.rolls, total: rests, why });
    }
    // Withering (P35): "until she has finished three long rests", or one (The Old Magic Remembers).
    if (casts.withers) rests = sheet?.rules.includes("old_magic_remembers") ? 1 : 3;
    const levels = sheet?.classes.find((x) => key.startsWith(`${x.class_id}:`))?.level ?? 0;
    const cost = usesFor(casts, spell, level ?? spell.level, settings.raised);
    if (casts.costs && cost !== null) {
      const left = use.max - (sheet?.play.uses.find((x) => x.key === key)?.spent ?? 0);
      if (cost > left) fail(message("refusal.uses_left_count", { name: use.name, left }));
    }
    const limit = limitOf(casts, spell, sheet?.play.uses ?? []);
    if (limit && limit.spent >= limit.max)
      fail(message("refusal.uses_left_count", { name: limit.name, left: 0 }));
    // "you can cast them at their lowest level without expending a spell slot" (p. 79; P24)
    if (cost === null) {
      fail(message("refusal.fixed_level", { name: c.name, spell: spell.name, level: spell.level }));
    }
    let points: { key: string; amount: number } | null = null;
    if (casts.points) {
      const pool = sheet?.play.uses.find((x) => x.key.endsWith(`:${casts.points}`));
      if (!pool || pool.max - pool.spent < spell.level)
        fail(message("refusal.none_left", { name: c.name, feature: use.name }));
      points = { key: pool.key, amount: spell.level };
    }
    return {
      points,
      silent: !!casts.silent,
      key,
      name: use.name,
      magic_action: casts.magic_action === true,
      at_will: !!casts.at_will,
      self_only: !!casts.self_only,
      max_dice: !!casts.max_dice,
      in_shadow: !!casts.in_shadow,
      bonus_action: !!casts.bonus_action,
      rests,
      uses: cost ?? 1,
      heard: !!casts.heard && (settings.raised !== "first" || !costOf(casts, spell)?.later),
      ki: !!casts.ki,
      limit: limit?.key ?? null,
      blessed: !!casts.blessed,
      withers: casts.withers ? 2 * levels : 0,
    };
  };
  const characterRestSheet = (t: EncounterCombatant) => {
    const ref = characterRef(ctx, t);
    return computePlaySheet(ref.build, ref.state, ctx.catalog);
  };
  /** Whether it is Exhaustion that is to be taken off, and it has any. */
  const exhausted = (t: EncounterCombatant, condition: string | undefined): boolean =>
    condition === "exhaustion" && t.character !== null && characterRef(ctx, t).state.exhaustion > 0;
  /** The curses on a creature (Remove Curse, Greater Restoration): who laid them, and their names. */
  const curseLabels = (t: EncounterCombatant): Curse[] => {
    const found = new Map<string, Curse>();
    const add = (by: string | null, label: string) => found.set(`${by} ${label}`, { by, label });
    for (const x of e.effects) {
      if (x.target === t.id && lookup(ctx.catalog.conditions, x.condition)?.curse)
        add(x.source, x.label);
    }
    for (const m of e.marks) {
      if (m.on === t.id && (m.modifier?.curse || (m.kind === "quarry" && m.label === "Hex")))
        add(m.by, m.label);
    }
    // A cursed magic item, such as Armor of Vulnerability (p. 211), curses whoever is attuned to it.
    const items = carrierOf(ctx, t).inventory.flatMap((i) => {
      const magic = lookup(ctx.catalog.magic_items, i.item);
      return i.attuned && magic?.cursed ? [{ by: null, label: magic.name, item: i.id }] : [];
    });
    return [...found.values(), ...items];
  };
  /** Ends a curse. That of a magic item stays on it, "but the spell breaks its owner's Attunement". */
  const endCurse = (t: EncounterCombatant, { by, label, item }: Curse): void => {
    if (item === undefined) {
      endSpell(by, label, t.id);
      return;
    }
    if (t.character !== null) play(t, { type: "attune", id: item, attuned: false });
    else t.items = t.items?.map((i) => (i.id === item ? { ...i, attuned: false } : i));
    notes.push(message("item.unattuned", { name: t.name, item: label }));
  };
  /**
   * Whether something that ends a condition does so. Contagion (p. 119): "the target must succeed
   * on a Constitution saving throw, or the Poisoned condition doesn't end on it."
   */
  const cures = (t: EncounterCombatant, condition: string): boolean =>
    e.effects
      .filter((x) => x.target === t.id && x.condition === condition && x.tally)
      .every(({ tally, label, source }) => {
        if (!tally) return true;
        const view = warded(source, t, encounterCombatant(e, t.id, ctx));
        const save = against(spellSource(source, label), () =>
          rollSavingThrow(view, tally.ability, tally.dc, { rng, decide, why: label }),
        );
        spendLegendaryResistance(t, save);
        notes.push(message("effect.repeat_save", { name: t.name, label, save: saveText(save) }));
        return save.success;
      });
  /**
   * Takes a condition off a creature that has it itself. One that only comes with another condition,
   * as Prone does with Unconscious, stays for as long as that one. Returns whether it is gone.
   */
  const sheds = (t: EncounterCombatant, condition: string): boolean => {
    const own = t.monster !== null ? t.conditions : characterRef(ctx, t).state.conditions;
    if (!own.includes(condition)) return false;
    applyTo(t, [{ type: "remove_condition", condition }]);
    return true;
  };
  /**
   * "The target has the Blinded and Deafened conditions": ending the one that an effect is kept
   * under leaves the other, which takes over how long it lasts and how it ends.
   */
  const leaveRest = (effect: EncounterEffect): void => {
    if (!effect.apart) return;
    const [next, ...others] = e.effects.filter((x) => x.tied_to === effect.id);
    if (!next) return;
    const { id, condition } = next;
    for (const x of others) x.tied_to = id;
    delete next.tied_to;
    Object.assign(next, structuredClone(effect), { id, condition });
    delete effect.with_marks;
  };
  /** Ends a condition on a creature for good, whatever gave it. */
  const cure = (t: EncounterCombatant, condition: string, why: Message): void => {
    if (!cures(t, condition)) return;
    for (const x of e.effects.filter((y) => y.target === t.id && y.condition === condition)) {
      leaveRest(x);
      endEffect(x, why);
    }
    sheds(t, condition);
  };
  /** Polymorph: "any Beast you choose that has a Challenge Rating equal to or less than the target's". */
  const checkForm = (t: EncounterCombatant, spell: SpellDef, id: string | undefined): void => {
    const form = id === undefined ? undefined : lookup(ctx.catalog.monsters, id);
    if (!form) fail(message("refusal.choose_form", { spell: spell.name, name: t.name }));
    if (keepsShape(ctx, t)) fail(message("refusal.keeps_shape", { name: t.name }));
    const rules = spell.mechanics?.form_rules;
    if (!rules?.any && !isBeast(form)) fail(message("refusal.form_not_beast", { form: form.name }));
    if (rules?.without?.some((x) => form.creature_type.toLowerCase().includes(x)))
      fail(message("refusal.form_kind", { form: form.name, spell: spell.name }));
    const size = SIZES.indexOf(form.size.split(" ")[0]?.toLowerCase() as (typeof SIZES)[number]);
    if (rules?.max_size && size > SIZES.indexOf(rules.max_size))
      fail(message("refusal.form_size", { form: form.name, spell: spell.name }));
    if (rules?.most_cr !== undefined) {
      const told = { form: form.name, cr: form.cr, name: spell.name, most: String(rules.most_cr) };
      if (challenge(form.cr) > rules.most_cr) fail(message("refusal.form_challenge", told));
      return;
    }
    // "(or the target's level if it doesn't have a Challenge Rating)"
    if (challenge(form.cr) > formLimit(ctx, t)) {
      const cr = t.monster === null ? null : ownMonsterDef(ctx, t).cr;
      const most = cr === null || cr === "None" ? String(formLimit(ctx, t)) : cr;
      fail(message("refusal.form_challenge", { form: form.name, cr: form.cr, name: t.name, most }));
    }
  };
  /** The Beast whose form a creature has now, and from what, or `null`. */
  const shapeOf = (c: EncounterCombatant): { form: string; source: ShapeSource } | null => {
    if (c.monster === null) return characterRef(ctx, c).state.shape ?? null;
    return c.shape === undefined ? null : { form: c.shape, source: c.shape_source ?? "polymorph" };
  };
  /**
   * Runs `change`, which gives `c` another form, and finds room for its new size: over the space it
   * had if that can be, else the nearest free one. Returns false when it had to go elsewhere.
   */
  const resized = (c: EncounterCombatant, change: () => void): boolean => {
    const before = spaceOf(ctx, c);
    change();
    c.leap = undefined;
    return spaceOf(ctx, c) === before || makeRoom(c, before, c.altitude);
  };
  /** Puts `c`, whose space was `before` squares wide, in the nearest free place at this height. */
  const makeRoom = (c: EncounterCombatant, before: number, altitude: number): boolean => {
    const size = spaceOf(ctx, c);
    const at = c.position;
    if (!at) return true;
    const blocked = new Set(e.map.blocked.map(squareKey));
    const free = (to: AirPoint) => {
      for (let i = 0; i < size * size; i++) {
        const square = { x: to.x + (i % size), y: to.y + Math.floor(i / size) };
        if (blocked.has(squareKey(square))) return false;
      }
      return !ctx.grid?.standBlocked(to, size) && !spaceTaken(c, to);
    };
    /** How far a place is from holding its old space, or from lying within it. */
    const off = (d: number) =>
      Math.max(0, d > 0 ? d - Math.max(0, before - size) : -d - Math.max(0, size - before));
    const places: { to: AirPoint; away: number; moved: number }[] = [];
    const reach = Math.max(size, before) + 6;
    for (let dx = -reach; dx <= reach; dx++) {
      for (let dy = -reach; dy <= reach; dy++) {
        const to = { x: at.x + dx, y: at.y + dy, altitude };
        places.push({ to, away: Math.max(off(dx), off(dy)), moved: Math.abs(dx) + Math.abs(dy) });
      }
    }
    places.sort((a, b) => a.away - b.away || a.moved - b.moved);
    const place = places.find(({ to }) => free(to));
    if (!place) return false;
    putAt(c, place.to);
    return place.away === 0;
  };
  /** `c` takes the form of a Beast. Returns whether there was room for it where it is. */
  const takeForm = (
    c: EncounterCombatant,
    id: string,
    source: ShapeSource,
    why: string,
    /** Another form of the same spell: no new Temporary Hit Points (P27). */
    again = false,
  ): boolean => {
    const form = lookup(ctx.catalog.monsters, id) as MonsterDef;
    const fits = resized(c, () => {
      if (c.monster === null) play(c, { type: "take_shape", form: id, source, again });
      else {
        c.shape = id;
        c.shape_source = source === "polymorph" || source === "wild-shape" ? undefined : source;
        if (!again) c.temp_hp = form.hit_points;
      }
    });
    rng.note?.({ kind: "shape", who: c.id, dice: [], form: form.name, why });
    notes.push(message("shape.takes", { name: c.name, form: form.name }));
    return fits;
  };
  /** Which rules a spell's new form follows: what its target retains is different (P27). */
  const sourceOf = (spell: SpellDef): ShapeSource =>
    SPELL_SHAPES.options.find((x) => x === spell.id) ??
    (spell.mechanics?.form_rules?.casts ? "shapechange" : "polymorph");
  /** Its own form, without a word or anything that comes with it. */
  const dropForm = (c: EncounterCombatant): void => {
    if (c.monster === null) {
      play(c, { type: "leave_shape" });
      return;
    }
    delete c.shape;
    delete c.shape_source;
    c.temp_hp = 0;
  };
  /**
   * Whoever had burrowed in a form that is gone and can't do so itself comes up out of the ground
   * (our addition, P35: the rules don't say what happens to it).
   */
  const surfaces = (c: EncounterCombatant): void => {
    const digs = c.monster !== null && ownMonsterDef(ctx, c).speed.burrow;
    if (c.altitude < 0 && !digs) makeRoom(c, spaceOf(ctx, c), 0);
  };
  /** `c` has its true form again. */
  const leaveForm = (c: EncounterCombatant, source: ShapeSource, why: Message): void => {
    resized(c, () => dropForm(c));
    surfaces(c);
    const over = e.marks.filter((m) => m.kind === "shaped" && m.on === c.id);
    e.marks = e.marks.filter((m) => !over.includes(m));
    const what = over[0]?.label ?? (source === "wild-shape" ? "Wild Shape" : "Polymorph");
    rng.note?.({ kind: "shape", who: c.id, dice: [], form: null, why: what });
    notes.push(message("shape.leaves", { name: c.name, why }));
    for (const m of over) {
      const by = e.combatants.find((x) => x.id === m.by);
      if (by && !holdsSomeone(by.id, m.label)) stopConcentrating(by, m.label);
    }
  };
  /**
   * The forms that end now. Any when its creature dies (p. 187); Wild Shape when it is
   * Incapacitated (p. 42); Polymorph with the spell, or without Temporary Hit Points (p. 153).
   */
  const settleShapes = (): boolean => {
    let any = false;
    // Shapechange, True Polymorph and Animal Shapes go on without them (P27).
    const lasts = (c: EncounterCombatant) =>
      e.marks.some(
        (m) =>
          m.kind === "shaped" &&
          m.on === c.id &&
          spellNamed(m.label)?.mechanics?.form_rules?.lasting === true,
      );
    for (const c of e.combatants) {
      const shape = shapeOf(c);
      if (!shape) continue;
      const incapacitated = conditionsOf(ctx, c).has("incapacitated");
      const held = e.marks.some((m) => m.kind === "shaped" && m.on === c.id);
      const why = outOfFight(ctx, c)
        ? message("why.dead")
        : shape.source === "wild-shape"
          ? incapacitated && message("why.source_incapacitated", { name: c.name })
          : !held
            ? message("why.ended")
            : !lasts(c) &&
              encounterCombatant(e, c.id, ctx).temp_hp === 0 &&
              message("why.no_temp_hp");
      if (!why) continue;
      leaveForm(c, shape.source, why);
      any = true;
    }
    return any;
  };
  /** At 0 Hit Points, not dead and not Stable. */
  const dying = (t: EncounterCombatant): boolean => {
    if (t.character === null) return false;
    const { build, state } = characterRef(ctx, t);
    return computePlaySheet(build, state, ctx.catalog).play.dying;
  };
  const middleOf = (c: EncounterCombatant): GridPoint => {
    const { position, size } = gridSpace(ctx, c);
    return { x: position.x + size / 2, y: position.y + size / 2 };
  };
  /**
   * Heat Metal: whoever holds the metal drops it on a failed Constitution save. Otherwise, or when
   * it is armor, it has Disadvantage on attack rolls and ability checks until its caster's next turn.
   */
  const burnsHand = (c: EncounterCombatant, spell: SpellDef, t: EncounterCombatant): void => {
    const mark = e.marks.find((x) => x.kind === "kept" && x.by === c.id && x.label === spell.name);
    if (outOfFight(ctx, t)) return;
    if (mark?.kept?.metal !== "armor") {
      const view = encounterCombatant(e, t.id, ctx);
      const rules = { ability: "con" as const, on_success: "none" as const, conditions: [] };
      const saved = saveAgainst({ ...rules, dc: spellDc(c, spell) }, [], [view], {
        rng,
        decide,
        magic: true,
      }).targets[0]?.save;
      if (saved) spendLegendaryResistance(t, saved);
      if (!saved?.success) {
        rng.note?.({ kind: "drops", who: t.id, dice: [], why: spell.name });
        notes.push(message("spell.drops", { name: t.name, spell: spell.name }));
        return;
      }
    }
    const modifier = ModifierSchema.parse({ rolls: ["attack", "check"], mode: "disadvantage" });
    const ends = { at: "start" as const, of: c.id, count: 1, skip_current: false };
    addModifiers(t, c.id, spell.name, [{ modifier, ends }], false);
  };
  /** Call Lightning: the point has to be under the cloud, which is above where its caster stood. */
  const underCloud = (spell: SpellDef, middle: GridPoint | undefined, at?: GridPoint): void => {
    const feet = spell.mechanics?.again?.around;
    if (!feet || !at || !middle) return;
    if (Math.hypot(at.x - middle.x, at.y - middle.y) * 5 > feet) {
      refuse(message("refusal.not_under", { spell: spell.name, feet }));
    }
  };
  /** The squares of a spell's area where plants grow, without those its caster leaves out. */
  const plantSquares = (
    area: SpellArea,
    point: GridPoint | null,
    space: number,
    except: readonly GridPoint[] = [],
  ): GridPoint[] => {
    const plants = ctx.grid?.plants;
    if (!plants || !point) return [];
    const origin = { position: point, size: space };
    const squares = ctx.grid?.area(area, origin, { point }, []).squares ?? new Set<string>();
    const out = new Set(except.map(squareKey));
    return [...plants]
      .filter((k) => squares.has(k) && !out.has(k))
      .map((k) => {
        const [x, y] = k.split(",").map(Number);
        return { x: x as number, y: y as number };
      });
  };
  /**
   * What our own additions to a spell's mechanics do: Magic Weapon, Lesser Restoration, Spare the
   * Dying, Goodberry, Thorn Whip, Thunderwave and Command.
   */
  const ownEffects = (
    c: EncounterCombatant,
    spell: SpellDef,
    targets: readonly EncounterCombatant[],
    r: SpellCastResult,
    options: {
      condition?: string;
      weapon?: string;
      word?: string;
      form?: string;
      to?: AirPoint;
      dispelled?: string;
      max_dice?: boolean;
      no_materials?: boolean;
      point?: GridPoint;
      again?: boolean;
      toward?: GridPoint;
      damage_type?: DamageType;
      cover?: Readonly<Record<string, Cover>>;
      two_handed?: boolean;
      force?: { at: GridPoint; zone: Zone | null };
    },
  ): void => {
    const m = spell.mechanics;
    if (!m) return;
    const level = r.slot_level ?? spell.level;
    if (m.dashes) {
      c.extra_movement += speedOf(ctx, c, e);
      notes.push(message("spell.dashes", { name: c.name }));
    }
    if (m.consumes && c.character !== null) {
      const item = options.no_materials ? undefined : carried(c, m.consumes);
      if (item) play(c, { type: "remove_item", id: item.id, qty: 1 });
    }
    if (m.brings && options.to)
      doorway(
        c,
        spell,
        targets.find((t) => t !== c),
        options.to,
      );
    else if (m.teleports && options.to) {
      const from = c.position && { ...c.position, altitude: c.altitude };
      teleport(c, options.to);
      if (from && spell.id === "misty-step") {
        subclasses.steps(c, from);
        subclasses.wanders(c, from);
      }
    } else if (m.arrives && options.to) teleport(c, options.to);
    if (m.restores_slot && c.character !== null) {
      const { spell_slots_spent: spent } = characterRef(ctx, c).state;
      const best = [...spent.slice(0, m.restores_slot).keys()].reverse().find((i) => spent[i]);
      if (best === undefined)
        fail(message("refusal.no_spent_level_slot", { level: m.restores_slot }));
      play(c, { type: "restore_slot", level: (best as number) + 1 });
    }
    if (m.makes_slot && c.character !== null) {
      // Rod of Absorption (p. 241; P46): stored levels "in place of your slots".
      const level = r.slot_level ?? 1;
      if (!characterRef(ctx, c).state.spell_slots_spent[level - 1])
        fail(message("refusal.no_spent_level_slot", { level }));
      play(c, { type: "restore_slot", level });
    }
    const lasting = durationRounds(spell);
    const ends = lasting
      ? { at: "start" as const, of: c.id, count: lasting, skip_current: false }
      : null;
    if (m.imbues && options.weapon) {
      const view = encounterCombatant(e, c.id, ctx);
      const step = [5, 11, 17].filter((x) => view.level >= x).length;
      const casting =
        view.spellcasting.find((x) => x.source === r.spellcasting) ?? view.spellcasting[0];
      // "The spell ends early if you cast it again."
      e.marks = e.marks.filter((x) => !(x.modifier && x.by === c.id && x.label === spell.name));
      const line = view.attacks.find((a) => a.name === options.weapon);
      const old = view.modifiers[line?.ability ?? "str"];
      const imbued = {
        better: Math.max(0, (casting?.modifier ?? 0) - old),
        dice: m.imbues.dice[step] as string,
        type: m.imbues.type,
      };
      const modifier = ModifierSchema.parse({
        weapon: { attack: options.weapon, bonus: 0, imbued },
      });
      addModifiers(c, c.id, spell.name, [{ modifier, ends }], false);
    }
    if (m.conceals) {
      e.marks = e.marks.filter((x) => !(x.kind === "conceals" && x.by === c.id));
      const what = { label: spell.name, by: c.id, on: c.id, damage: null, concentration: true };
      e.marks.push({ kind: "conceals", ...what, ends });
      notes.push(message("modifier.starts", { label: spell.name, target: c.name }));
    }
    if ((m.again || m.strides) && !options.again) {
      const target = m.heats_metal ? targets[0] : undefined;
      const metal = target && metalOn(ctx, target);
      e.marks = e.marks.filter(
        (x) => !(x.kind === "kept" && x.by === c.id && x.label === spell.name),
      );
      e.marks.push({
        kind: "kept",
        label: spell.name,
        by: c.id,
        on: target?.id ?? c.id,
        ends,
        damage: null,
        concentration: spell.concentration,
        kept: {
          slot_level: level,
          round: e.round,
          ...(m.again?.around && c.position ? { point: middleOf(c) } : {}),
          ...(target ? { target: target.id } : {}),
          ...(metal ? { metal } : {}),
        },
      });
    }
    const reached = r.targets.map((x) => targets[x.target] as EncounterCombatant);
    if (m.heats_metal) for (const t of reached) burnsHand(c, spell, t);
    if (m.dispels) {
      const zone = e.zones.find((x) => x.id === options.dispelled);
      const ability =
        encounterCombatant(e, c.id, ctx).spellcasting.find((x) => x.source === r.spellcasting)
          ?.ability ?? "int";
      if (zone) dispelZone(c, zone, level, ability);
      const mite = options.dispelled ? nestledIn(e, options.dispelled) : undefined;
      if (mite) {
        dispelled = true;
        const x = find(options.dispelled as string);
        const nestle = monsterDef(ctx, x).bonus_actions.find((a) => a.deed?.do === "nestle")?.deed;
        endEffect(mite, message("why.dispelled"));
        const { dice } = nestle as { dice: string };
        const { total: amount } = rollDamage([{ dice, bonus: 0, type: "force" }], { rng });
        applyTo(x, [{ type: "damage", instances: [{ amount, type: "force" }] }]);
      }
      for (const t of reached) dispel(c, t, level, ability);
    }
    if (m.clears_fog && options.point && m.area) {
      // Create or Destroy Water (p. 121): "you destroy fog in a 30-foot Cube within range".
      const area = { ...m.area, size: m.area.size + (m.upcast?.area ?? 0) * (level - spell.level) };
      const squares = areaSquares(area, gridSpace(ctx, c), { point: options.point });
      for (const z of e.zones.filter((x) => x.gas)) {
        const gone = [...(zoneSquares(z) ?? [])].filter((x) => squares.has(x));
        if (!gone.length) continue;
        z.cleared = [...(z.cleared ?? []), ...gone];
        notes.push(message("zone.cleared", { label: z.label, spell: spell.name }));
        if (!zoneSquares(z)?.size) endZone(z, message("why.cleared", { spell: spell.name }));
      }
    }
    if (m.creates) {
      const { item, qty, expires } = m.creates;
      play(c, { type: "add_item", item, qty, ...(expires ? { expires } : {}) });
      const name = lookup(ctx.catalog.gear, item)?.name ?? item;
      notes.push(message("spell.creates", { name: c.name, qty, item: name }));
    }
    if (m.pushes) {
      const pushed = r.targets
        .filter((hit) => hit.save && !hit.save.success)
        .map((hit) => targets[hit.target] as EncounterCombatant)
        .filter((t) => !outOfFight(ctx, t));
      // The farthest first, so that nobody is in the way of someone pushed along with them.
      const feet = new Map(pushed.map((t) => [t.id, feetBetween(c, t) ?? 0]));
      pushed.sort((a, b) => (feet.get(b.id) ?? 0) - (feet.get(a.id) ?? 0));
      const along = m.zone?.wind ? aimFrom(c, options.toward) : undefined;
      // Arcane Hand pushes from where it is, and "moves with the target" (p. 110).
      const { force } = options;
      const from = options.force ? { ...c, position: options.force.at } : c;
      for (const t of pushed) {
        const was = t.position as GridPoint;
        displace(t, from, m.pushes, "push", along);
        if (!force || !t.position) continue;
        const { x, y } = force.at;
        force.at = { x: x + t.position.x - was.x, y: y + t.position.y - was.y };
        if (force.zone) force.zone.point = { ...force.at };
      }
    }
    // Animal Shapes gives several creatures their form at once.
    const together = new Set(m.form_rules ? reached.map((t) => t.id) : []);
    for (const hit of r.targets) {
      const t = targets[hit.target] as EncounterCombatant;
      const failed =
        hit.willing || (hit.save ? !hit.save.success : m.form_rules !== undefined && !m.save);
      const rounds = durationRounds(spell);
      const whole = rounds
        ? { at: "start" as const, of: c.id, count: rounds, skip_current: false }
        : null;
      for (const id of m.cures ?? []) {
        if (conditionsOf(ctx, t).has(id)) cure(t, id, message("why.cured", { label: spell.name }));
      }
      if (m.rests && t.character !== null) applyTo(t, [{ type: "set_exhaustion", level: 0 }]);
      if (m.rests) e.marks = e.marks.filter((x) => !(x.on === t.id && x.label === "Exhaustion"));
      if (m.slays && hit.save && !outOfFight(ctx, t)) {
        if (!hit.save.success) slay(t, spell.name);
        else if (m.slays.dice) {
          const { dice, type } = m.slays;
          const amount = rollDamage([{ dice, bonus: 0, type }], { rng }).total;
          applyTo(t, [{ type: "damage", instances: [{ amount, type }] }]);
        }
      }
      if (m.grants) {
        applyTo(t, [{ type: "add_condition", condition: m.grants.condition }]);
        addEffects(t, [m.grants.condition], {
          source: c.id,
          label: spell.name,
          concentration: spell.concentration,
          ends: whole,
          ...(m.grants.ends_on_acting ? { ends_on: ["acting"] } : {}),
        });
        notes.push(message("modifier.starts", { label: spell.name, target: t.name }));
      }
      if (m.revives) revive(t, m.revives.hp, spell);
      if (m.shapes && options.form && failed && !outOfFight(ctx, t)) {
        // Cast again on someone else, it no longer holds the first.
        e.marks = e.marks.filter(
          (x) =>
            !(
              x.kind === "shaped" &&
              (x.on === t.id || (x.by === c.id && x.label === spell.name && !together.has(x.on)))
            ),
        );
        e.marks.push({
          kind: "shaped",
          label: spell.name,
          by: c.id,
          on: t.id,
          ends: whole,
          damage: null,
          concentration: spell.concentration,
        });
        takeForm(t, options.form, sourceOf(spell), spell.name);
      }
      if (m.weapon_attack) {
        attackOn(c, t, options.weapon ?? "", {
          two_handed: options.two_handed,
          thrown: thrownAt(c, t, options.weapon ?? ""),
          cover: options.cover?.[t.id],
          changed: trueStrike(c, spell, options.weapon, options.damage_type ?? null),
        });
      }
      if (m.temp_hp && !outOfFight(ctx, t)) {
        const { count, sides } = m.temp_hp.dice
          ? parseDiceExpression(m.temp_hp.dice)
          : { count: 0, sides: 1 };
        // Fiendish Vigor (Warlock invocation, SRD p. 73; P26): highest number on each die without rolling.
        const dice = Array.from({ length: count }, () =>
          options.max_dice ? sides : rng.int(1, sides),
        );
        const amount =
          dice.reduce((sum, die) => sum + die, 0) +
          m.temp_hp.bonus +
          m.temp_hp.upcast * (level - spell.level);
        rng.note?.({ kind: "item", by: c.id, dice, total: amount, why: spell.name });
        notes.push(message("spell.temp_hp", { name: t.name, amount }));
        applyTo(t, [{ type: "set_temp_hp", amount, replace: false }]);
      }
      if (m.compels && failed && !outOfFight(ctx, t) && conditionsOf(ctx, t).has("charmed")) {
        // Compulsion (SRD p. 117; P26): Charmed target moves in Bonus Action's direction, then repeats WIS save.
        e.marks.push({
          kind: "modifier",
          label: spell.name,
          by: c.id,
          on: t.id,
          ends: whole,
          damage: null,
          concentration: true,
          dc: r.save_dc ?? spellDc(c, spell),
          modifier: ModifierSchema.parse({ compelled: true }),
          tied: true,
        });
      }
      if (m.later_damage && (hit.attack?.hit || (hit.save && failed)) && !outOfFight(ctx, t)) {
        const { count, sides } = parseDiceExpression(m.later_damage.dice);
        const more = m.later_damage.upcast ? parseDiceExpression(m.later_damage.upcast).count : 0;
        const dice = `${count + more * (level - spell.level)}d${sides}`;
        e.marks.push({
          kind: "corroding",
          label: spell.name,
          by: c.id,
          on: t.id,
          ends: { at: "end", of: t.id, count: 1, skip_current: current()?.id === t.id },
          damage: { dice, type: m.later_damage.type },
        });
      }
      if (m.disarms && failed && conditionsOf(ctx, t).has("frightened"))
        rng.note?.({ kind: "drops", who: t.id, dice: [], why: spell.name });
      if (m.phantasm && failed && !outOfFight(ctx, t)) {
        const mark: SpellMark = {
          kind: "phantasm",
          label: spell.name,
          by: c.id,
          on: t.id,
          ends: whole,
          damage: { ...m.phantasm },
          concentration: true,
          dc: r.save_dc ?? spellDc(c, spell),
        };
        e.marks.push(mark);
        notes.push(message("modifier.starts", { label: spell.name, target: t.name }));
        markDamage(mark);
      }
      if (m.wielded) {
        const damage_type = options.damage_type;
        const wields = {
          spell: spell.id,
          slot_level: level,
          dc: spellDc(c, spell),
          ...(damage_type ? { damage_type } : {}),
        };
        const modifier = ModifierSchema.parse({ wields });
        addModifiers(t, c.id, spell.name, [{ modifier, ends: whole }], spell.concentration);
      }
      if (m.levitates && failed) {
        // "rises vertically up to 20 feet": less far when someone is in the air above it.
        let up = options.to?.altitude ?? t.altitude + m.levitates;
        while (t.position && up > t.altitude && spaceTaken(t, { ...t.position, altitude: up }))
          up -= 5;
        raise(t, Math.max(up, t.altitude));
      }
      if (m.carries) {
        // "If you switch targets, the prior target is no longer affected by the spell."
        const others = e.effects.filter(
          (x) => x.source === c.id && x.label === spell.name && x.target !== t.id,
        );
        for (const x of others) endEffect(x, message("why.lets_go"));
        if (failed && !outOfFight(ctx, t)) {
          const old = e.effects.filter(
            (x) => x.source === c.id && x.label === spell.name && x.target === t.id,
          );
          e.effects = e.effects.filter((x) => !old.includes(x));
          applyTo(t, [{ type: "add_condition", condition: "restrained" }]);
          addEffects(t, ["restrained"], {
            source: c.id,
            label: spell.name,
            concentration: true,
            ends: { at: "end", of: c.id, count: 1, skip_current: current()?.id === c.id },
            suspended: true,
          });
          if (options.to) carry(c, t, options.to, m.carries, spell);
        }
      }
      if (m.lasts?.wards && t.character === null) {
        const modifier = ModifierSchema.parse({ wards: true });
        addModifiers(t, c.id, spell.name, [{ modifier, ends: whole }], false);
      } else if (m.lasts) {
        const why = spell.name;
        let rolled = 0;
        if (m.lasts.rolled) {
          const dice = roll(m.lasts.rolled, rng);
          rolled = dice.total;
          rng.note?.({ kind: "item", by: t.id, dice: dice.rolls, total: rolled, why });
        }
        const gift = { spell: spell.id, slot_level: level, ...(rolled ? { rolled } : {}) };
        applyTo(t, [{ type: "add_lasting", ...gift }]);
        notes.push(message("spell.lasts", { spell: spell.name, name: t.name }));
      }
      if (m.stabilizes) {
        applyTo(t, [{ type: "stabilize" }]);
        notes.push(message("spell.stabilizes", { name: t.name }));
      }
      if (m.weapon_bonus && options.weapon) {
        const bonus = m.weapon_bonus.filter((x) => x.level <= level).at(-1)?.bonus ?? 1;
        // "The spell ends early if you cast it again."
        const over = e.marks.filter((x) => x.modifier && x.by === c.id && x.label === spell.name);
        e.marks = e.marks.filter((x) => !over.includes(x));
        const modifier = ModifierSchema.parse({ weapon: { attack: options.weapon, bonus } });
        addModifiers(t, c.id, spell.name, [{ modifier, ends: whole }], false);
        notes.push(
          message("spell.weapon", {
            spell: spell.name,
            name: t.name,
            weapon: options.weapon,
            bonus,
          }),
        );
      }
      if (m.removes && options.condition) {
        const { condition } = options;
        const why = message("why.restored", { spell: spell.name });
        const [curse] = condition === "curse" ? curseLabels(t) : [];
        if (curse) endCurse(t, curse);
        else if (condition === "max_hp" || condition === "ability_score") {
          makeWhole(t, condition);
          notes.push(message("spell.makes_whole", { name: t.name, spell: spell.name }));
        } else if (exhausted(t, condition)) {
          const { exhaustion } = characterRef(ctx, t).state;
          applyTo(t, [{ type: "set_exhaustion", level: exhaustion - 1 }]);
          notes.push(message("spell.less_exhaustion", { name: t.name, level: exhaustion - 1 }));
        } else cure(t, condition, why);
      }
      if (m.short_rest && t.character !== null && !outOfFight(ctx, t)) {
        // Prayer of Healing (p. 154): "gain the benefits of a Short Rest". It spends the Hit Point
        // Dice that it has a use for.
        const { play: now, modifiers } = characterRestSheet(t);
        let missing = now.hp.max - now.hp.current;
        const hit_dice: { die: number }[] = [];
        for (const { die, total, spent } of now.hit_dice) {
          const most = Math.max(1, (die + 1) / 2 + modifiers.con);
          for (let i = spent; i < total && missing >= most; i++) {
            hit_dice.push({ die });
            missing -= most;
          }
        }
        applyTo(t, [{ type: "short_rest", hit_dice }, { type: "prayed_for" }]);
      }
      if (m.lifts_curses) for (const x of curseLabels(t)) endCurse(t, x);
      if (m.burns && !outOfFight(ctx, t)) {
        const { ability, type } = m.burns;
        const { count, sides } = parseDiceExpression(m.burns.dice);
        const extra = m.burns.upcast ? parseDiceExpression(m.burns.upcast).count : 0;
        const dice = `${count + extra * (level - spell.level)}d${sides}`;
        const dc = spellDc(c, spell);
        e.marks = e.marks.filter(
          (x) => !(x.kind === "burning" && x.on === t.id && x.label === spell.name),
        );
        const what = { kind: "burning" as const, label: spell.name, by: c.id, on: t.id };
        // `ends`: the spell's own minute. Several smites on one creature don't add up (p. 106).
        e.marks.push({
          ...what,
          damage: { dice, type },
          ends: whole,
          repeat_save: { ability, dc },
        });
        notes.push(message("mark.burning", { label: spell.name, target: t.name }));
      }
      if (m.banishes && failed && !outOfFight(ctx, t)) sendAway(c, t, spell.name);
      if (m.pulls && hit.attack?.hit && !outOfFight(ctx, t)) {
        if (m.pulls.sizes.includes(sizeOf(ctx, t) ?? "")) displace(t, c, m.pulls.feet, "pull");
      }
      // Grasping Vine (P35): the vine pulls its target to it and holds it there.
      if (m.drags && (hit.attack?.hit || failed) && options.force && !outOfFight(ctx, t)) {
        // It comes up to the vine, not onto it.
        const { at } = options.force;
        const gap = t.position ? gridDistance(at, 1, t.position, spaceOf(ctx, t)) - 5 : 0;
        const feet = Math.min(m.drags, gap);
        if (feet > 0) displace(t, { ...c, position: at, altitude: 0 }, feet, "pull");
        if (m.grips?.sizes.includes(sizeOf(ctx, t) ?? "")) grip(c, t, spell, level);
      }
      // "must immediately use its Reaction, if available, to move as far away from you as it can"
      // (Dissonant Whispers, p. 124; P37).
      if (m.bolts && failed && !outOfFight(ctx, t) && hasReaction(t)) {
        t.used.reaction = true;
        e.marks.push({
          kind: "bolting",
          label: spell.name,
          by: c.id,
          on: t.id,
          ends: { at: "end", of: current()?.id ?? t.id, count: 1, skip_current: false },
          damage: null,
        });
      }
      if (m.commands && options.word && failed && !outOfFight(ctx, t)) {
        const { word } = options;
        e.marks = e.marks.filter((x) => !(x.kind === "commanded" && x.on === t.id));
        e.marks.push({
          kind: "commanded",
          word,
          label: spell.name,
          by: c.id,
          on: t.id,
          ends: { at: "end", of: t.id, count: 1, skip_current: current()?.id === t.id },
          damage: null,
        });
        notes.push(message("spell.commanded", { target: t.name, word }));
      }
    }
  };
  /** A spell without what whoever has it can do with it later (Flame Blade, Dragon's Breath). */
  const giving = (spell: SpellDef): SpellDef => ({
    ...spell,
    mechanics: spell.mechanics && {
      ...spell.mechanics,
      attack: null,
      save: null,
      damage: [],
      damage_types: [],
      upcast: null,
      area: null,
    },
  });
  /** Whether a creature takes no damage from a spell (Shield: Magic Missile). */
  const spares = (t: EncounterCombatant, spell: string): boolean =>
    modifiersOn(e, t.id).some(({ modifier: m }) => m.spared_by?.includes(spell));
  /** The caster's line for a spell: its ability, modifier and bonuses. */
  const casterLine = (c: EncounterCombatant, spell: SpellDef) =>
    spellcastingFor(encounterCombatant(e, c.id, ctx).spellcasting, spell);
  /** Alter Self: "You use your spellcasting ability modifier for the attack and damage rolls". */
  const withCaster = (c: EncounterCombatant, spell: SpellDef, modifier: Modifier): Modifier => {
    const line = casterLine(c, spell);
    if (!modifier.unarmed || !line) return modifier;
    const { attack_bonus, modifier: own } = line;
    return { ...modifier, unarmed: { ...modifier.unarmed, attack_bonus, modifier: own } };
  };
  /**
   * SRD "True Strike": "you make one attack with the weapon used in the spell's casting. The attack
   * uses your spellcasting ability for the attack and damage rolls instead of using Strength or
   * Dexterity." Refuses a weapon it can't be cast with; `type` is Radiant, or nothing for the
   * weapon's own.
   */
  const trueStrike = (
    c: EncounterCombatant,
    spell: SpellDef,
    weapon: string | undefined,
    type: DamageType | null,
  ): ((line: AttackLine) => AttackLine) => {
    const view = encounterCombatant(e, c.id, ctx);
    const used = view.attacks.find((a) => a.name === weapon);
    const own = casterLine(c, spell);
    const from = used?.ability ? view.modifiers[used.ability] : null;
    // "a weapon with which you have proficiency"
    const proficient =
      from !== null && !!used && used.attack_bonus >= from + view.proficiency_bonus;
    if (!used?.weapon || !own || from === null || !proficient) {
      return fail(message("refusal.choose_weapon", { spell: spell.name, name: c.name }));
    }
    const rule = spell.mechanics?.weapon_attack;
    if (type && type !== rule?.type && type !== used.damage_type) {
      const types = `${rule?.type} or ${used.damage_type}`;
      const names = { spell: spell.name, options: types, damage_type: type };
      fail(message("rule.damage_not", names));
    }
    const { count, sides } = parseDiceExpression(rule?.extra ?? "1d6");
    const more = count * (cantripTier(view.level) - 1);
    const change = own.modifier - from;
    return (line) => {
      const swap = <T extends AttackLine["damage_parts"] | null>(parts: T) =>
        (parts
          ? [
              ...parts.map((p, i) =>
                i === 0 ? { ...p, bonus: p.bonus + change, type: type ?? p.type } : p,
              ),
              ...(more ? [{ dice: `${more}d${sides}`, bonus: 0, type: rule?.type ?? "" }] : []),
            ]
          : null) as T;
      return {
        ...line,
        ability: own.ability,
        attack_bonus: line.attack_bonus + change,
        damage_type: type ?? line.damage_type,
        damage_parts: swap(line.damage_parts),
        two_handed_damage_parts: swap(line.two_handed_damage_parts),
      };
    };
  };
  /** Whether a weapon has to be thrown to reach someone. */
  const thrownAt = (c: EncounterCombatant, t: EncounterCombatant, weapon: string): boolean => {
    const line = encounterCombatant(e, c.id, ctx).attacks.find((a) => a.name === weapon);
    const d = feetBetween(c, t);
    if (!line?.properties.includes("thrown") || line.kind !== "melee") return false;
    return d !== null && d > (line.reach ?? 5);
  };
  /** The direction from a creature to a square, for what blows along a Line. */
  const aimFrom = (c: EncounterCombatant, to: GridPoint | undefined): GridPoint | undefined => {
    if (!to || !c.position) return undefined;
    const half = (spaceOf(ctx, c) - 1) / 2;
    return { x: to.x - c.position.x - half, y: to.y - c.position.y - half };
  };
  /**
   * SRD "Find Familiar": "when you cast a spell with a range of touch, your familiar can deliver the
   * touch. Your familiar must be within 100 feet of you, and it must take a Reaction to deliver the
   * touch when you cast the spell."
   */
  const deliverer = (c: EncounterCombatant, spell: SpellDef, id: string): EncounterCombatant => {
    const x = find(id);
    const names = { name: x.name, spell: spell.name };
    const delivers = x.summon ? lookup(ctx.catalog.spells, x.summon.source) : undefined;
    if (
      x.summon?.by !== c.id ||
      !delivers?.mechanics?.summon?.delivers ||
      spell.range !== "Touch"
    ) {
      fail(message("refusal.cant_deliver", names));
    }
    const d = feetApart(ctx, c, x);
    if (d !== null && d > (delivers?.mechanics?.summon?.delivers ?? 0)) {
      fail(message("refusal.cant_deliver", names));
    }
    if (outOfFight(ctx, x) || conditionsOf(ctx, x).has("incapacitated")) {
      fail(message("refusal.cant_deliver", names));
    }
    checkReaction(ctx, e, x, refuse);
    x.used.reaction = true;
    notes.push(message("spell.delivered", names));
    return x;
  };
  /**
   * A follow-up saving throw's other creatures (Ice Knife): those given, else the positioned
   * creatures within its radius of the target.
   */
  const followUpNearby = (
    spell: SpellDef,
    targets: readonly EncounterCombatant[],
    ids: readonly string[] | undefined,
  ): EncounterCombatant[] => {
    const f = spell.mechanics?.follow_up;
    if (!f) {
      if (ids?.length) fail(message("refusal.no_saving_throw_creatures", { spell: spell.name }));
      return [];
    }
    if (ids) return ids.map(find);
    const target = targets[0];
    if (!target?.position) return [];
    return e.combatants.filter((x) => {
      if (targets.includes(x) || outOfFight(ctx, x) || !x.position) return false;
      const d = feetBetween(target, x);
      return d !== null && d <= f.radius;
    });
  };
  /** The Hit Points that something to drink gives back. */
  const heals = (c: EncounterCombatant, t: EncounterCombatant, dice: string, why: string): void => {
    const { total: amount, rolls } = roll(dice, rng);
    rng.note?.({ kind: "item", by: c.id, dice: rolls, total: amount, why });
    mends(t, amount);
    notes.push(message("feature.heals", { name: t.name, amount }));
  };
  /** What a support brew of `c` does to `t`, which it rids of the conditions `rids` (P35). */
  const takesBrew = (
    c: EncounterCombatant,
    t: EncounterCombatant,
    { name, variant }: { name: string; variant: string | null },
    brewed: ReturnType<typeof brewDose>,
    rids: readonly string[],
  ): void => {
    const ends = { at: "start" as const, of: t.id, count: brewed.rounds, skip_current: false };
    if (brewed.temp_hp !== undefined) {
      // They last as long as it says, when they are more than it had (Vigor Broth).
      const amount = brewed.temp_hp + brewed.witch;
      const more = amount > encounterCombatant(e, t.id, ctx).temp_hp;
      applyTo(t, [{ type: "set_temp_hp", amount, replace: false }]);
      const modifier = ModifierSchema.parse({ lends_temp_hp: true });
      if (more) addModifiers(t, c.id, name, [{ modifier, ends }], false);
    } else if (brewed.heal) heals(c, t, brewed.heal, name);
    else {
      for (const condition of rids) cure(t, condition, message("why.restored", { spell: name }));
      const list = brewed.modifiers.map((m) => ({
        modifier: m.resists?.includes("$variant") ? { ...m, resists: [variant ?? ""] } : m,
        ends: { ...ends },
      }));
      addModifiers(t, c.id, name, list, false);
    }
  };
  /**
   * What a Cauldron Witch does with a finished brew (P36). Boil Over: "expend one finished brew from
   * her inventory (any recipe)". Master of the Cauldron: "transmute one finished brew in her inventory
   * into a different brew recipe she knows". The Great Cauldron: "she empties one support brew into
   * steam, and she and each ally she chooses within 30 ft gain its effect".
   */
  const usesCauldron = (
    c: EncounterCombatant,
    f: FeatureActionLine,
    how: { item?: string; becomes?: string; variant?: string },
    allies: readonly EncounterCombatant[],
  ): void => {
    const { inventory } = carrierOf(ctx, c);
    const held =
      inventory.find((i) => i.id === how.item || i.item === how.item) ??
      fail(message("refusal.no_item_inventory", { id: how.item ?? "" }));
    const item = lookup(ctx.catalog.magic_items, held.item);
    if (!item?.brew) {
      fail(message("refusal.not_a_brew", { feature: f.name, item: item?.name ?? held.item }));
      return;
    }
    if (f.cauldron === "boil_over") {
      play(c, { type: "use_item", id: held.id, spend_only: true });
      notes.push(message("item.used", { name: c.name, item: item.name, on: "none" }));
    } else if (f.cauldron === "transmute") {
      const known = characterRestSheet(c).recipes ?? [];
      const wanted = how.becomes ? lookup(ctx.catalog.magic_items, how.becomes) : undefined;
      const other =
        wanted?.brew && known.includes(wanted.id)
          ? wanted
          : fail(
              message("refusal.unknown_recipe", {
                name: c.name,
                item: wanted?.name ?? how.becomes ?? "",
              }),
            );
      if (other.id === held.item) fail(message("refusal.same_recipe"));
      play(c, { type: "use_item", id: held.id, spend_only: true });
      play(c, {
        type: "add_item",
        item: other.id,
        ...(how.variant ? { variant: how.variant } : {}),
      });
      notes.push(message("brew.transmuted", { name: c.name, item: item.name, other: other.name }));
    } else {
      if (item.throws)
        fail(message("refusal.not_a_support_brew", { feature: f.name, item: item.name }));
      for (const x of allies) {
        if (x !== c && !alliesOf(e, c.id, x))
          fail(message("refusal.not_an_ally", { feature: f.name, name: x.name }));
      }
      const brewed = brewDose(e, ctx, c, item.brew);
      play(c, { type: "use_item", id: held.id, spend_only: true });
      notes.push(message("item.used", { name: c.name, item: item.name, on: "none" }));
      for (const x of new Set([c, ...allies])) {
        // Each is rid of what the brew ends: all of it, or one condition (Restoring Draught).
        const rids = brewed.removes.filter((y) => conditionsOf(ctx, x).has(y));
        const what = { name: item.name, variant: held.variant };
        takesBrew(c, x, what, brewed, brewed.all ? rids : rids.slice(0, 1));
      }
    }
  };
  /**
   * A curse needs a creature that hasn't resisted it before, and that isn't under another of the
   * same witch's curses.
   */
  const checkCurse = (c: EncounterCombatant, t: EncounterCombatant, label: string): void => {
    if (e.marks.some((m) => m.kind === "curse_resisted" && m.on === t.id && m.label === label)) {
      fail(message("refusal.curse_resisted", { name: t.name, label }));
    }
    const on = cursesOf(e, ctx, t.id, c.id);
    // Layered Hex (P36): she "can stack curses on one creature", each of them once.
    if (on.length && !rulesOf(ctx, c).includes("layered_hex")) {
      fail(message("refusal.already_cursed", { name: t.name, by: c.name }));
    }
    if (on.some((x) => x.label === label)) {
      fail(message("refusal.same_curse", { name: t.name, by: c.name, label }));
    }
  };
  /** A monster action's daily uses ("(2/Day)"): refused when spent, else counted. */
  /**
   * Preserve Life: "Choose Bloodied creatures within 30 feet of yourself (which can include you),
   * and divide those Hit Points among them. This feature can restore a creature to no more than
   * half its Hit Point maximum."
   */
  const divide = (
    c: EncounterCombatant,
    f: FeatureActionLine,
    given: Readonly<Record<string, number>>,
  ): [EncounterCombatant, number][] => {
    const list = Object.entries(given).map(([id, amount]): [EncounterCombatant, number] => [
      find(id),
      amount,
    ]);
    if (!list.length) fail(message("refusal.affects_several_creatures_give", { feature: f.name }));
    const most = f.shares ?? 0;
    if (list.reduce((sum, [, amount]) => sum + amount, 0) > most) {
      fail(message("refusal.shares_too_much", { feature: f.name, most }));
    }
    for (const [x, amount] of list) {
      const view = encounterCombatant(e, x.id, ctx);
      // Whoever is chosen "to receive the effects of" something is a target (p. 190), and Total
      // Cover "can't be targeted directly" (p. 179).
      withCover(view, coverFor(c, x, undefined, { relevant: false }));
      const { hp, max_hp } = view;
      if (hp + amount > Math.floor(max_hp / 2)) {
        fail(message("refusal.shares_past_half", { feature: f.name, name: x.name }));
      }
      const d = x === c || f.range === null ? null : checkedFeet(c, x);
      if (d !== null && d > (f.range as number)) {
        refuse(
          message("refusal.feet_away_out_range_3", {
            other: x.name,
            d,
            feature: f.name,
            range: f.range as number,
          }),
        );
      }
    }
    return list;
  };
  const spendDaily = (c: EncounterCombatant, key: string, perDay: number | null, what: string) => {
    if (perDay === null) return;
    const used = c.daily_used[key] ?? 0;
    if (used >= perDay) fail(message("refusal.used_today", { name: c.name, what, count: perDay }));
    c.daily_used[key] = used + 1;
  };
  /** A creature leaves the encounter (removed by the GM, or a summoned one that ends). */
  const leave = (c: EncounterCombatant): void => {
    e.combatants = e.combatants.filter((x) => x.id !== c.id);
    // More than one place, with Thief's Reflexes.
    for (let index = e.order.length - 1; index >= 0; index--) {
      if (e.order[index] !== c.id) continue;
      e.order.splice(index, 1);
      if (index < e.turn) e.turn -= 1;
      if (e.turn >= e.order.length) e.turn = 0;
    }
  };
  const dismiss = (c: EncounterCombatant, why: Message): void => {
    leave(c);
    notes.push(message("summon.disappears", { name: c.name, why }));
  };
  /**
   * A summoning spell's creatures (`mechanics.summon`, with a feature's `overrides` when a
   * feature casts it): their values come from the cast (the slot's level, the caster's spell
   * attack and DC).
   */
  const summonCreatures = (
    c: EncounterCombatant,
    spell: SpellDef,
    cast: SpellCastResult,
    request: SummonRequest | undefined,
    overrides: SummonOverrides | null = null,
  ): void => {
    const base = spell.mechanics?.summon;
    if (!base) return;
    let spec = { ...base, ...overrides };
    const slot = cast.slot_level ?? spell.level;
    const view = encounterCombatant(e, c.id, ctx);
    // Pact of the Chain (SRD p. 74; P26): adds 7 special familiar forms to Find Familiar.
    if (spell.id === "find-familiar" && view.rules.includes("pact_of_the_chain")) {
      const chainForms = [
        { id: "imp", name: "Imp" },
        { id: "pseudodragon", name: "Pseudodragon" },
        { id: "quasit", name: "Quasit" },
        { id: "skeleton", name: "Skeleton" },
        { id: "sphinx-of-wonder", name: "Sphinx of Wonder" },
        { id: "sprite", name: "Sprite" },
        { id: "venomous-snake", name: "Venomous Snake" },
      ].map(({ id, name }) => ({
        id,
        name,
        summon: null,
        monster: id,
        choices: {},
        weight: 1,
        min_level: null,
        count_by_level: null,
      }));
      spec = { ...spec, forms: [...spec.forms, ...chainForms] };
    }
    const casting =
      view.spellcasting.find((x) => x.source === cast.spellcasting) ?? view.spellcasting[0];
    const vars: SummonVars = {
      spell_level: slot,
      class_level: 0,
      pb: view.proficiency_bonus,
      spell_attack: cast.attack_bonus ?? casting?.attack_bonus ?? 0,
      spell_dc: cast.save_dc ?? casting?.save_dc ?? 0,
      ability_mod: casting?.modifier ?? 0,
    };
    // Within a fight, only what lasts a minute or so runs out by itself.
    const timed =
      !spell.concentration && spec.ends.includes("spell") ? durationRounds(spell) : null;
    const lasts = timed !== null && timed <= 100 ? timed : null;
    const chainMaster =
      spell.id === "find-familiar" && view.rules.includes("chain_master")
        ? { speed: request?.chain_speed ?? ("fly" as const) }
        : undefined;
    const origin = {
      source: spell.id,
      label: spell.name,
      concentration: spell.concentration && spec.ends.includes("spell"),
      level: spell.level,
      ...(lasts ? { rounds: lasts } : {}),
      ...(chainMaster ? { chain_master: chainMaster } : {}),
    };
    bringCreatures(c, spec, origin, vars, request);
    // Shared Resistances (Draconic Spirit, p. 166): "choose one of its Resistances. You have
    // Resistance to the chosen damage type until the spell ends."
    const shared = spec.shares && request?.choices?.[spec.shares];
    if (shared) {
      const modifier = ModifierSchema.parse({ resists: [shared] });
      const count = durationRounds(spell);
      const ends = count ? { at: "start" as const, of: c.id, count, skip_current: false } : null;
      addModifiers(c, c.id, spell.name, [{ modifier, ends }], spell.concentration);
    }
  };
  /**
   * Creatures a spell or a feature brings: the forms asked for (one each), within the count, with
   * the stat block's choices and the summoner's values; on the summoner's side, after it in the
   * order or rolling their own Initiative.
   */
  const bringCreatures = (
    c: EncounterCombatant,
    spec: SummonSpec,
    origin: {
      source: string;
      label: string;
      concentration: boolean;
      level: number;
      /** It lasts this many rounds, without Concentration. */
      rounds?: number;
      /** Investment of the Chain Master (SRD p. 73; P26). */
      chain_master?: { speed: "fly" | "swim" };
    },
    vars: SummonVars,
    request: SummonRequest | undefined,
  ): void => {
    const first = spec.forms[0]?.id as string;
    const rolled = () => {
      const die = rng.int(1, spec.forms.length);
      rng.note?.({ kind: "item", by: c.id, dice: [die], total: die, why: origin.label });
      return spec.forms[die - 1]?.id as string;
    };
    const every = spec.all
      ? summonLimit(spec, origin.level, vars.spell_level, vars.ability_mod, [])
      : 1;
    const formIds = spec.random
      ? [rolled()]
      : (request?.forms ?? Array.from({ length: every }, () => first));
    const forms = formIds.map(
      (id) =>
        spec.forms.find((f) => f.id === id) ??
        fail(
          message("refusal.unknown_summon_form", {
            spell: origin.label,
            form: id,
            forms: spec.forms.map((f) => f.id).join(", "),
          }),
        ),
    );
    for (const f of forms) {
      if (f.min_level !== null && vars.spell_level < f.min_level) {
        fail(message("refusal.summon_form_level", { form: f.name, level: f.min_level }));
      }
    }
    if (forms.some((f) => f.count_by_level) && new Set(formIds).size > 1) {
      fail(message("refusal.summon_one_form", { spell: origin.label }));
    }
    const limit = summonLimit(spec, origin.level, vars.spell_level, vars.ability_mod, forms);
    if (forms.reduce((n, f) => n + f.weight, 0) > limit) {
      refuse(message("refusal.summon_too_many", { spell: origin.label, count: limit }));
    }
    let creatureType: string | null = null;
    if (spec.creature_types.length) {
      // One possible type is chosen by itself (Wild Companion: Fey).
      const pick =
        request?.creature_type ??
        (spec.creature_types.length === 1 ? spec.creature_types[0] : undefined);
      if (!pick || !spec.creature_types.includes(pick)) {
        fail(
          message("refusal.summon_creature_type", {
            spell: origin.label,
            types: spec.creature_types.join(", "),
          }),
        );
      }
      creatureType = pick.charAt(0).toUpperCase() + pick.slice(1);
    } else if (request?.creature_type) {
      fail(message("refusal.summon_no_creature_type", { spell: origin.label }));
    }
    // One at a time (a familiar, a steed): a new one replaces the one there.
    if (spec.unique) {
      for (const old of e.combatants.filter(
        (x) => x.summon?.by === c.id && x.summon.source === origin.source,
      )) {
        dismiss(old, message("why.replaced"));
      }
    }
    if (spec.at_most) {
      const there = e.combatants.filter(
        (x) => x.summon?.by === c.id && x.summon.source === origin.source && !x.defeated,
      );
      for (const old of there.slice(0, Math.max(0, there.length + forms.length - spec.at_most)))
        dismiss(old, message("why.replaced"));
    }
    for (const form of forms) {
      const template = form.summon ? lookup(ctx.catalog.summons, form.summon) : undefined;
      // The stat block's choices: the form's, then the summoner's (`{ resistance: fire }`).
      const choices = Object.fromEntries(
        Object.keys(template?.choices ?? {}).flatMap((key) => {
          const value = form.choices[key] ?? request?.choices?.[key];
          return value === undefined ? [] : [[key, value]];
        }),
      );
      const summon = {
        by: c.id,
        source: origin.source,
        label: origin.label,
        form: form.id,
        template: form.summon,
        vars: form.summon
          ? { ...vars }
          : origin.chain_master
            ? { spell_dc: vars.spell_dc as number }
            : ({} as Record<string, number>),
        choices,
        creature_type: creatureType,
        turn: request?.turn ?? spec.turn,
        ends: spec.ends,
        concentration: origin.concentration,
        cannot_attack: spec.cannot_attack,
        ...(origin.rounds ? { rounds_left: origin.rounds } : {}),
        ...(spec.speed ? { speed: spec.speed } : {}),
        ...(origin.chain_master ? { chain_master: origin.chain_master } : {}),
      };
      let def: MonsterDef;
      try {
        def = monsterDef(
          ctx,
          combatant({ id: "new", name: form.name, monster: form.monster ?? form.summon, summon }),
        );
      } catch (error) {
        if (error instanceof TemplateError) {
          fail(message("refusal.summon_choice", { spell: origin.label, detail: error.message }));
        }
        throw error;
      }
      const id = freeId(e, def.id);
      const name = id === def.id ? def.name : `${def.name} ${id.slice(def.id.length + 1)}`;
      e.combatants.push(
        combatant({
          id,
          name,
          monster: form.monster ?? form.summon,
          side: c.side,
          hp: def.hit_points,
          summon,
        }),
      );
      notes.push(message("summon.appears", { name, by: c.name, spell: origin.label }));
    }
    reorder(e, ctx);
  };
  /** The Concentration that held a readied spell's energy ends. */
  const stopHolding = (c: EncounterCombatant, spell: string): void => {
    const name = lookup(ctx.catalog.spells, spell)?.name ?? spell;
    if (concentrationOf(c) !== name) return;
    if (c.monster !== null) c.concentration = null;
    else play(c, { type: "set_concentration", spell: null });
  };
  /**
   * Absorb Elements (P38): its Reaction to damage of one of its types gives Resistance to it until
   * the start of its next turn, and its first melee hit on that turn deals more of it.
   */
  const drawsIn = (
    c: EncounterCombatant,
    instances: readonly DamageInstance[],
    defenses: Combatant["defenses"],
  ): string | null => {
    if (c.monster === null || e.round === 0) return null;
    const found = monsterDef(ctx, c).reactions.find((a) => a.reacts?.to === "element");
    if (found?.reacts?.to !== "element") return null;
    const { types, dice } = found.reacts;
    const kept = (type: string | null | undefined) =>
      [...(defenses.resistances ?? []), ...(defenses.immunities ?? [])].some(
        (x) => x === type || x === "all",
      );
    const worst = instances
      .filter((d) => d.amount > 0 && types.includes(d.type as never) && !kept(d.type))
      .sort((a, b) => b.amount - a.amount)[0]?.type;
    if (!worst || !reactsWith(c, found.name, damager)) return null;
    const turn = { of: c.id, count: 1, skip_current: false };
    // Hurt on its own turn, it has the melee hit of its next turn, not of this one.
    const mine = { ...turn, skip_current: current()?.id === c.id };
    addModifiers(
      c,
      c.id,
      found.name,
      [
        { modifier: ModifierSchema.parse({ resists: [worst] }), ends: { at: "start", ...turn } },
        {
          modifier: ModifierSchema.parse({ melee_damage: { dice, type: worst }, once: true }),
          ends: { at: "end", ...mine },
        },
      ],
      false,
    );
    return worst;
  };
  /**
   * Can't Stop (P38): while it is upset, "DC 13 Wisdom save each time this could trigger, or it must
   * use it". Whether it has to.
   */
  const cantStop = (x: EncounterCombatant): boolean => {
    const trait = traitWith(defOf(ctx, x), "upsets");
    if (!trait?.upsets || !conditionsOf(ctx, x).has("upset")) return false;
    const view = encounterCombatant(e, x.id, ctx);
    const save = rollSavingThrow(view, "wis", trait.upsets.dc, { rng, decide, why: trait.name });
    notes.push(
      message("effect.repeat_save", { name: x.name, label: trait.name, save: saveText(save) }),
    );
    return !save.success;
  };
  /** It is Bloodied, or saw the other one hurt: upset, until someone calms it (P38). */
  const upsetBy = (c: EncounterCombatant): void => {
    if (!traitWith(defOf(ctx, c), "upsets")) return;
    const { bloodied } = encounterCombatant(e, c.id, ctx);
    for (const x of e.combatants) {
      const trait = traitWith(defOf(ctx, x), "upsets");
      if (!trait?.upsets || outOfFight(ctx, x) || conditionsOf(ctx, x).has("upset")) continue;
      if (x.id === c.id ? !bloodied : !canSee(e, ctx, x, c)) continue;
      const undo = { by: "others" as const, skill: "persuasion" as const, dc: trait.upsets.calm };
      special.apply(x, x, [{ ...EMPTY, conditions: ["upset"], undo }], { label: trait.name });
    }
  };
  let carrying = false;
  /** Take the Wound (P38): someone near `c` takes all of this damage instead. */
  const woundTaken = (
    c: EncounterCombatant,
    given: Extract<PlayAction, { type: "damage" }>,
  ): boolean => {
    if (carrying || toTake(c, given) <= 0) return false;
    for (const x of inTurnOrder()) {
      if (x.monster === null || x.id === c.id || x.worn_out || !hasReaction(x)) continue;
      const found = monsterDef(ctx, x).reactions.find((a) => a.reacts?.to === "wound");
      if (found?.reacts?.to !== "wound" || !canSee(e, ctx, x, c)) continue;
      if ((feetApart(ctx, x, c) ?? Number.POSITIVE_INFINITY) > found.reacts.within) continue;
      const has = { name: x.name, reaction: found.name, target: c.name };
      if (!cantStop(x)) {
        if (!alliesOf(e, x.id, c)) continue;
        const by = damager?.id ?? null;
        const about = { moment: "attack_hits", by, target: c.id, feature: found.name } as const;
        const question = message("decision.takes_wound", has);
        const view = encounterCombatant(e, x.id, ctx);
        if (!decide(decision("monster_reaction", view, question, true, { about }))) continue;
      }
      x.used.reaction = true;
      notes.push(message("reaction.takes_wound", has));
      rng.note?.({ kind: "takes_hit", by: x.id, for: c.id, dice: [], why: found.name });
      const { hp, temp_hp } = encounterCombatant(e, x.id, ctx);
      const room = hp + temp_hp - 1;
      const most = toTake(x, given);
      if (most >= room) x.worn_out = true;
      carrying = true;
      if (room > 0) applyTo(x, [most < room ? given : { type: "damage", amount: room }]);
      carrying = false;
      return true;
    }
    return false;
  };
  /** Feel It (P38): whoever hurt `c` feels as much of it, up to 20. */
  const feltBy = (c: EncounterCombatant, by: EncounterCombatant, dealt: number): void => {
    if (e.round === 0 || outOfFight(ctx, by)) return;
    for (const x of inTurnOrder()) {
      if (x.monster === null || x.id === c.id || x.id === by.id || !hasReaction(x)) continue;
      const found = monsterDef(ctx, x).reactions.find((a) => a.reacts?.to === "wounds");
      if (found?.reacts?.to !== "wounds" || !found.save || !canSee(e, ctx, x, by)) continue;
      const { within, most } = found.reacts;
      if ((feetApart(ctx, x, by) ?? Number.POSITIVE_INFINITY) > within) continue;
      if (cantStop(x)) {
        x.used.reaction = true;
        notes.push(message("reaction.uses", { name: x.name, reaction: found.name }));
      } else if (alliesOf(e, x.id, by) || !reactsWith(x, found.name, by)) continue;
      const average = Math.min(most, dealt);
      const damage = [{ average, dice: null, bonus: 0, type: "psychic" as const }];
      const was = damager;
      damager = x;
      monsterSave(x, found.name, { ...found.save, damage }, by);
      damager = was;
    }
  };
  /** A forced spark (P38): what the raw magic in `c` does as its turn starts. */
  const sparks = (c: EncounterCombatant): void => {
    for (const x of e.effects.filter((y) => y.target === c.id && y.condition === "sparked")) {
      const from = e.combatants.find((y) => y.id === x.source);
      if (!from || outOfFight(ctx, c)) return;
      const d6 = rng.int(1, 6);
      rng.note?.({ kind: "bonus_die", by: c.id, dice: [d6], total: d6, why: x.label });
      const was = damager;
      damager = from;
      if (d6 <= 2) {
        const far = (y: EncounterCombatant) => feetApart(ctx, c, y) ?? Number.POSITIVE_INFINITY;
        const [next] = e.combatants
          .filter((y) => y.id !== c.id && y.position && !outOfFight(ctx, y))
          .filter((y) => inReach(e, ctx, c, y))
          .sort((a, b) => far(a) - far(b));
        if (next) {
          rng.note?.({ kind: "because", by: c.id, dice: [], why: x.label });
          const { parts } = rollDamage([{ dice: "3d6", bonus: 0, type: "lightning" }], { rng });
          const instances = parts.map((p) => ({ amount: p.total, type: p.type }));
          const told = { label: x.label, name: next.name, dealt: dealtMsg(instances) };
          notes.push(message("effect.turn_damage", told));
          applyTo(next, [{ type: "damage", instances }]);
        }
      } else if (d6 <= 4) {
        const ways = [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j) => ({ x: i, y: j })));
        const around = ways.filter((way) => way.x || way.y);
        const at = rng.int(1, 8);
        rng.note?.({ kind: "bonus_die", by: c.id, dice: [at], total: at, why: x.label });
        displace(c, from, 15, "push", around[at - 1]);
        applyTo(c, [{ type: "add_condition", condition: "prone" }]);
      } else if (d6 === 6) {
        const modifier = ModifierSchema.parse({ next_hit: { dice: "4d6", type: "lightning" } });
        const ends = { at: "end" as const, of: c.id, count: 1, skip_current: false };
        addModifiers(c, from.id, x.label, [{ modifier, ends }], false);
      }
      damager = was;
    }
  };
  /** Damage it takes, kept for what a whole turn's damage leads to (P31). */
  const hurt = (
    c: EncounterCombatant,
    before: Combatant,
    instances: readonly DamageInstance[],
    defenses: Combatant["defenses"],
  ): void => {
    const taken = structuredClone(c.taken ?? { total: 0, types: {}, by: {} });
    for (const d of instances) {
      const { amount } = adjustDamage(d, defenses);
      if (amount <= 0) continue;
      taken.total += amount;
      const type = d.type ?? "none";
      taken.types[type] = (taken.types[type] ?? 0) + amount;
      if (damager) taken.by[damager.id] = (taken.by[damager.id] ?? 0) + amount;
    }
    const was = c.taken?.total ?? 0;
    c.taken = taken;
    // Answer in Kind (P38) remembers who hurt it or an ally.
    const by = damager?.id;
    if (by && taken.total > was) {
      for (const x of e.combatants) {
        if (
          x.monster === null ||
          !alliesOf(e, x.id, c) ||
          alliesOf(e, x.id, damager as EncounterCombatant)
        )
          continue;
        if (!statBlockOf(ctx, x)?.traits.some((y) => y.attack_advantage === "avenges")) continue;
        const { now, before: old } = x.wronged ?? { now: [], before: [] };
        if (!now.includes(by)) x.wronged = { now: [...now, by], before: old };
      }
    }
    if (damager && damager.id !== c.id && taken.total > was && before.bloodied)
      damager.bloodlust = true;
  };
  /** What damage does to a creature besides: a pudding splits, a Hydra loses a head (P31). */
  const afterDamage = (
    c: EncounterCombatant,
    before: Combatant,
    a: Extract<PlayAction, { type: "damage" }>,
  ): void => {
    const now = encounterCombatant(e, c.id, ctx);
    if (before.hp > 0 && now.hp === 0) turnInto(c);
    if (now.hp < before.hp) upsetBy(c);
    // Misty Escape: it "uses Shape-Shift to become mist", or is destroyed when it can't. Either way
    // it doesn't fight on (P32).
    const own = c.monster === null ? null : ownMonsterDef(ctx, c);
    if (
      own?.traits.some((x) => x.escapes) &&
      now.hp === 0 &&
      before.hp > 0 &&
      !wetOrSunlit(c) &&
      !beamOn(c)
    ) {
      notes.push(message("monster.escapes", { name: c.name }));
      rng.note?.({ kind: "changes", by: c.id, dice: [], what: "escapes" });
    }
    if (c.monster === null || c.defeated) return;
    const def = monsterDef(ctx, c);
    const heads = def.traits.find((x) => x.heads)?.heads;
    if (heads) {
      c.heads ??= { alive: heads.count, died: 0, stopped: false };
      const types = c.taken?.types ?? {};
      if (heads.stopped_by.some((type) => types[type])) c.heads.stopped = true;
      const lost = c.features_used.includes("head");
      if (!lost && (c.taken?.total ?? 0) >= heads.damage) {
        c.features_used.push("head");
        c.heads.alive -= 1;
        c.heads.died += 1;
        notes.push(message("monster.head_dies", { name: c.name, count: c.heads.alive }));
        rng.note?.({
          kind: "changes",
          by: c.id,
          dice: [],
          what: "head_dies",
          count: c.heads.alive,
        });
        if (c.heads.alive <= 0) {
          c.hp = 0;
          c.defeated = true;
          notes.push(message("monster.dies", { name: c.name }));
        }
      }
    }
    // The Heart Answers (P38): "when it becomes Bloodied".
    const answers = def.reactions.find((x) => x.reacts?.to === "bloodied");
    if (answers?.save?.area && now.bloodied && !before.bloodied && !outOfFight(ctx, c)) {
      const { save } = answers;
      const size = save.area?.size ?? 5;
      const near = e.combatants.filter(
        (x) =>
          x.id !== c.id &&
          !outOfFight(ctx, x) &&
          inReach(e, ctx, c, x, size) &&
          !special.misfit(c, x, save.targets, answers.name),
      );
      if (near.length && reactsWith(c, answers.name, null))
        for (const x of near) monsterSave(c, answers.name, save, x);
    }
    const split = def.reactions.find((x) => x.reacts?.to === "split");
    if (split?.reacts?.to === "split" && hasReaction(c)) {
      const { types, min_hp, sizes } = split.reacts;
      const size = sizeOf(ctx, c) ?? "medium";
      const all = a.instances ?? [{ amount: a.amount ?? 0, type: a.damage_type ?? null }];
      const cut = all.some((d) => d.amount > 0 && types.includes(d.type as never));
      const bloodied = now.bloodied && !before.bloodied;
      if ((cut || bloodied) && now.hp >= min_hp && sizes.includes(size)) {
        if (!reactsWith(c, split.name, null)) return;
        const hp = Math.floor(now.hp / 2);
        const max = ctx.settings?.split_maximum === "whole" ? def.hit_points : hp;
        // Two new puddings: neither has taken a Reaction yet.
        c.used.reaction = false;
        notes.push(message("monster.splits", { name: c.name, hp }));
        rng.note?.({ kind: "changes", by: c.id, dice: [], what: "splits" });
        c.size = SIZES[SIZES.indexOf(size) - 1] ?? size;
        c.hp = hp;
        c.max_hp = max;
        delete c.max_hp_lost;
        const other = joins(c, c.monster, { hp, side: c.side });
        other.size = c.size;
        other.max_hp = max;
        settle(other, c);
      }
    }
  };
  /** A creature that comes from another one, and acts right after it (P31). */
  const joins = (
    from: EncounterCombatant,
    monster: string,
    { hp, side }: { hp: number; side: string | null },
  ): EncounterCombatant => {
    const def =
      lookup(ctx.catalog.monsters, monster) ??
      fail(message("refusal.unknown_monster", { monster }));
    const id = freeId(e, def.id);
    const name = id === def.id ? def.name : `${def.name} ${id.slice(def.id.length + 1)}`;
    const x = combatant({
      id,
      name,
      monster: def.id,
      side: side ?? from.side,
      hp,
      initiative: from.initiative,
    });
    e.combatants.push(x);
    const at = e.order.indexOf(from.id);
    if (at >= 0) {
      e.order.splice(at + 1, 0, id);
      if (at < e.turn) e.turn += 1;
    }
    notes.push(message("combatant.joins_hp", { name, hp }));
    return find(id);
  };
  /** Puts a newcomer in the nearest space that is free. */
  const settle = (x: EncounterCombatant, around: EncounterCombatant): void => {
    if (!around.position) return;
    const to = special.nearestSpace(x, around, 60);
    if (to) putAt(x, to);
  };
  /**
   * "If the cursed target drops to 0 Hit Points, it instead becomes a Werewolf under the GM's
   * control and has 10 Hit Points" (P31): it is a creature of its curser's side from then on.
   */
  const turnInto = (c: EncounterCombatant): void => {
    const curse = e.effects.find((x) => x.target === c.id && x.becomes);
    if (!curse?.becomes || c.turned) return;
    const by = e.combatants.find((x) => x.id === curse.source);
    endEffect(curse, message("why.dropped_to_zero"));
    const x = joins(c, curse.becomes, { hp: 10, side: by?.side ?? c.side });
    const def = monsterDef(ctx, x);
    notes.push(message("monster.turns_into", { name: c.name, monster: def.name, hp: 10 }));
    rng.note?.({ kind: "changes", by: c.id, dice: [], what: "turns" });
    x.name = `${c.name} (${def.name})`;
    c.turned = true;
    if (c.position) putAt(x, { ...c.position, altitude: c.altitude });
  };
  /** The end of a turn: what the damage of that turn does, to anyone (P31). */
  const turnDamage = (c: EncounterCombatant): void => {
    special.turnOver();
    for (const x of [...e.combatants]) {
      if (x.monster !== null && !x.defeated && x.taken) {
        const limbs = monsterDef(ctx, x).traits.find((t) => t.limbs);
        const rule = limbs?.limbs;
        const lost = x.daily_used[limbs?.name ?? ""] ?? 0;
        if (
          rule &&
          limbs &&
          encounterCombatant(e, x.id, ctx).bloodied &&
          (x.taken.types[rule.type] ?? 0) >= rule.damage &&
          lost < rule.count
        ) {
          x.daily_used[limbs.name] = lost + 1;
          x.limbs_lost = (x.limbs_lost ?? 0) + 1;
          x.exhaustion = Math.min(6, (x.exhaustion ?? 0) + 1);
          notes.push(message("monster.limb", { name: x.name }));
          rng.note?.({ kind: "changes", by: x.id, dice: [], what: "loses_limb" });
          const def = lookup(ctx.catalog.monsters, rule.monster);
          settle(joins(x, rule.monster, { hp: def?.hit_points ?? 1, side: x.side }), x);
        }
      }
      delete x.taken;
      delete x.bloodlust;
      delete x.run;
      x.features_used = x.features_used.filter((y) => y !== "head");
    }
    // "At the end of each of its turns when it has at least one living head, the hydra grows two
    // heads for each of its heads that died since its last turn, unless it has taken Fire damage".
    const heads = c.monster !== null ? monsterDef(ctx, c).traits.find((x) => x.heads)?.heads : null;
    if (!heads || !c.heads || c.defeated) return;
    const grown = c.heads.stopped ? 0 : c.heads.died * heads.grows;
    c.heads = { alive: c.heads.alive + grown, died: 0, stopped: false };
    if (!grown) return;
    notes.push(message("monster.heads_grow", { name: c.name, grown, count: c.heads.alive }));
    rng.note?.({ kind: "changes", by: c.id, dice: [], what: "heads_grow", count: c.heads.alive });
    mends(c, heads.heals);
  };
  /** Auras that make whoever starts a turn in them save (Stench, Fear Aura; P31). */
  const turnAuras = (t: EncounterCombatant): void => {
    for (const x of [...e.combatants]) {
      if (x.monster === null || x.defeated || x.id === t.id || outOfFight(ctx, t)) continue;
      for (const trait of monsterDef(ctx, x).traits) {
        const save = trait.save;
        if (trait.trigger !== "turn_start" || !save?.area) continue;
        if (conditionsOf(ctx, x).has("incapacitated")) continue;
        if (trait.feigns && ctx.settings?.undeceived?.includes(t.id)) continue;
        const d = feetApart(ctx, x, t);
        if (d === null || d > save.area.size || swallowedApart(e, x.id, t.id)) continue;
        monsterSave(x, trait.name, save, t);
      }
    }
    // Heated Body of a Construct Spirit (P53): whoever starts a turn Grappled by it is burnt too.
    for (const { source } of e.effects.filter(
      (x) => x.condition === "grappled" && x.target === t.id,
    )) {
      const by = e.combatants.find((x) => x.id === source);
      if (!by || by.monster === null || outOfFight(ctx, by) || outOfFight(ctx, t)) continue;
      const heat = traitWith(monsterDef(ctx, by), "scorches");
      if (heat?.scorches_held) traitDamage(t, heat.name, heat.scorches);
    }
  };
  /** The squares of a Cube of so many squares with a creature's space in the middle (Ink Cloud). */
  const cubeAround = ({ x, y }: GridPoint, space: number, size: number) => {
    const aside = Math.floor((size - space) / 2);
    return Array.from({ length: size * size }, (_, i) => ({
      x: x - aside + (i % size),
      y: y - aside + Math.floor(i / size),
    }));
  };
  /** Spell-Flowers (P38): one enemy that it sees, the nearest, and damage of a type at random. */
  const bloom = (
    c: EncounterCombatant,
    name: string,
    save: NonNullable<MonsterAction["save"]>,
    types: readonly DamageType[],
  ): void => {
    const feet = (x: EncounterCombatant) => feetApart(ctx, c, x) ?? Number.POSITIVE_INFINITY;
    const [t] = e.combatants
      .filter((x) => !alliesOf(e, x.id, c) && x.id !== c.id && !outOfFight(ctx, x))
      .filter((x) => feet(x) <= (save.area?.size ?? 0) && canSee(e, ctx, c, x))
      .filter((x) => !swallowedApart(e, c.id, x.id) && encounterCombatant(e, x.id, ctx).hp > 0)
      .sort((a, b) => feet(a) - feet(b));
    if (!t) return;
    const n = rng.int(1, types.length);
    rng.note?.({ kind: "chance", by: c.id, dice: [n], total: n, why: name });
    const type = types[n - 1] as DamageType;
    monsterSave(c, name, { ...save, damage: save.damage.map((d) => ({ ...d, type })) }, t);
  };
  /** What surrounds a monster at the end of its own turns (Mucus Cloud, in the water; P31). */
  const ownTurnAuras = (c: EncounterCombatant, at: "start" | "end"): void => {
    if (c.monster === null || c.defeated) return;
    const starts = at === "start";
    if (starts && conditionsOf(ctx, c).has("incapacitated")) return;
    for (const trait of monsterDef(ctx, c).traits) {
      const { save, trigger, underwater } = trait;
      if (trigger !== `own_turn_${at}` || !save?.area || (underwater && !inWater(c))) continue;
      if (trait.flowers) {
        bloom(c, trait.name, save, trait.flowers);
        continue;
      }
      for (const t of [...e.combatants]) {
        if (t.id === c.id || outOfFight(ctx, t) || swallowedApart(e, c.id, t.id)) continue;
        if (starts && t.id === c.summon?.by) continue;
        const d = feetApart(ctx, c, t);
        if (d !== null && d <= save.area.size) monsterSave(c, trait.name, save, t);
      }
    }
  };
  /** Unnerving Gaze and its like (P31): its reaction to an enemy that starts a turn near it. */
  const gazes = (t: EncounterCombatant): void => {
    for (const x of inTurnOrder()) {
      if (x.monster === null || x.id === t.id || alliesOf(e, x.id, t) || outOfFight(ctx, t))
        continue;
      const found = monsterDef(ctx, x).reactions.find((a) => a.reacts?.to === "turn_start");
      if (found?.reacts?.to !== "turn_start" || !found.save || !hasReaction(x)) continue;
      if ((feetApart(ctx, x, t) ?? 0) > found.reacts.within || swallowedApart(e, x.id, t.id))
        continue;
      if (special.misfit(x, t, { seen: true, sees: true }, found.name)) continue;
      if (reactsWith(x, found.name, t)) monsterSave(x, found.name, found.save, t);
    }
  };
  /** One creature's save against what a stat block says outside its actions (P31). */
  const monsterSave = (
    c: EncounterCombatant,
    name: string,
    save: NonNullable<MonsterDef["traits"][number]["save"]>,
    t: EncounterCombatant,
  ): void => {
    if (special.misfit(c, t, save.targets, name)) return;
    const parts = save.damage.map((d) => ({
      dice: d.dice,
      bonus: d.dice === null ? d.average : d.bonus,
      type: d.type,
    }));
    const r = saveAgainst(
      {
        ability: save.ability,
        ...(save.or ? { or: save.or } : {}),
        dc: save.dc,
        on_success: save.on_success,
        conditions: save.effects?.length
          ? save.effects.flatMap((x) => x.conditions)
          : save.conditions,
      },
      parts,
      [guarded(c, t, encounterCombatant(e, t.id, ctx))],
      { rng, decide },
    );
    for (const hit of r.targets) saved(c, t, name, save, hit);
  };
  /** What a save against a monster's ability leads to: its damage, then its effects (P31). */
  const saved = (
    c: EncounterCombatant,
    t: EncounterCombatant,
    label: string,
    line: Pick<
      SaveActionLine,
      "ability" | "dc" | "effects" | "always" | "range" | "aside" | "pushes"
    >,
    hit: SpellTargetResult,
  ): void => {
    spendLegendaryResistance(t, hit.save); // notes Bardic Inspiration first: it changed the roll
    let failed = !hit.save?.success;
    const { hp } = encounterCombatant(e, t.id, ctx);
    const effects = line.effects ?? [];
    if (!failed && line.pushes) displace(t, c, line.pushes);
    if (!failed && line.aside) {
      // "moves to an unoccupied space within 5 feet of the cube. If there is no unoccupied space,
      // the target fails the save instead."
      const to = special.nearestSpace(t, c, 5);
      if (to) putAt(t, to);
      else failed = true;
    }
    // "If the target has 20 Hit Points or fewer, …. Otherwise, the target takes …".
    const instead = failed
      ? effects.filter((x) => x.hp_at_most !== undefined && hp <= x.hp_at_most)
      : [];
    const own = effects.length > 0;
    const actions = hit.actions.filter(
      (x) => !(own && x.type === "add_condition") && !(instead.length && x.type === "damage"),
    );
    const told = own ? { ...hit, conditions: [], actions } : hit;
    notes.push(targetNote(t.name, instead.length ? { ...told, instances: [] } : told));
    const known = {
      label,
      reach: line.range ?? 5,
      save: hit.save,
      against: { ability: line.ability, dc: line.dc },
    };
    // Cloud of Insects (p. 264): the same failure gives the damage and Disadvantage on saves to
    // maintain Concentration, so the save that this damage calls for has it already.
    const first = failed && !instead.length ? effects.filter(distracts) : [];
    if (first.length) special.apply(c, t, first, { ...known, taken: {}, dropped: false });
    const { taken, dropped } = measured(t, () => applyTo(t, actions));
    const cause = { ...known, taken, dropped };
    if (instead.length) special.apply(c, t, instead, cause);
    else if (failed) {
      special.apply(
        c,
        t,
        effects.filter((x) => x.hp_at_most === undefined && !first.includes(x)),
        cause,
      );
    } else if (effects.some((x) => x.immune && !x.save)) special.immune(c, t, label);
    if (line.always?.length) special.apply(c, t, line.always, cause);
  };
  /** An effect that does nothing but trouble Concentration. */
  const distracts = ({
    modifiers,
    conditions,
  }: NonNullable<SaveActionLine["effects"]>[number]): boolean =>
    !conditions.length && modifiers.length > 0 && modifiers.every((m) => m.concentration_saves);
  /** The damage a creature takes from something, by type, and whether that puts it at 0. */
  const measured = (t: EncounterCombatant, what: () => void) => {
    const was = { ...t.taken?.types };
    const { hp } = encounterCombatant(e, t.id, ctx);
    what();
    const taken = Object.fromEntries(
      Object.entries(t.taken?.types ?? {}).map(([type, n]) => [type, n - (was[type] ?? 0)]),
    );
    return { taken, dropped: hp > 0 && encounterCombatant(e, t.id, ctx).hp === 0 };
  };
  /** Its Vanish, when it has one (Will-o'-Wisp). */
  const vanishes = (c: EncounterCombatant) => {
    const deed = monsterDef(ctx, c).bonus_actions.find((a) => a.deed?.do === "vanish")?.deed;
    return deed?.do === "vanish" ? deed : null;
  };
  /** A creature of `c`'s appears at `at`. `more`: how it differs, and how far its space begins before `at`. */
  const bringOne = (
    c: EncounterCombatant,
    monster: string,
    at: GridPoint,
    label: string,
    more: Partial<NonNullable<EncounterCombatant["summon"]>> & { off?: number } = {},
  ): void => {
    const name = lookup(ctx.catalog.monsters, monster)?.name ?? monster;
    const spec = SummonSpecSchema.parse({
      forms: [{ id: monster, name, monster }],
      count: 1,
      turn: "own",
    });
    const had = new Set(e.combatants);
    const origin = { source: label, label, concentration: false, level: 0 };
    bringCreatures(c, spec, origin, { ability_mod: 0, spell_level: 0 } as SummonVars, undefined);
    const risen = e.combatants.find((x) => !had.has(x));
    if (!risen) return;
    const { off = 0, ...rest } = more;
    if (risen.summon) Object.assign(risen.summon, rest);
    if (rest.turn) reorder(e, ctx);
    risen.position = { x: at.x - off, y: at.y - off };
    if (off) {
      const free = special.nearestSpace(risen, risen, 60);
      if (free) putAt(risen, free);
    } else if (spaceTaken(risen, at)) {
      const free = nearestPlace(risen, 30, () => true);
      if (free) risen.position = free;
    }
  };
  /** To the Ethereal Plane, or `back` from it. */
  const crosses = (c: EncounterCombatant, back: boolean): void => {
    if (back) {
      delete c.ethereal;
      const at = { ...(c.position as GridPoint), altitude: c.altitude };
      const taken = c.position && spaceTaken(c, at);
      const to = taken ? special.nearestSpace(c, taken, 30) : null;
      if (to) putAt(c, to);
      notes.push(message("monster.back", { name: c.name }));
      return;
    }
    c.ethereal = true;
    for (const x of [...e.effects])
      if (x.condition === "grappled" && (x.source === c.id || x.target === c.id))
        endEffect(x, message("why.out_of_reach"));
    notes.push(message("monster.ethereal", { name: c.name }));
  };
  /** In sunlight or running water, where a vampire can't shape-shift (P32). */
  const wetOrSunlit = (c: EncounterCombatant): boolean => {
    const ground = groundUnder(ctx, c);
    return ground?.sunlit === true || ground?.running === true;
  };
  /** Moonbeam (p. 151): it "can't shape-shift until it leaves the Cylinder". */
  const beamOn = (c: EncounterCombatant): Encounter["zones"][number] | null => {
    const beam = c.beamed && e.zones.find((z) => z.id === c.beamed);
    const squares = beam && zoneSquares(beam);
    return beam && squares && standsIn(squares, c) ? beam : null;
  };
  const checkBeam = (c: EncounterCombatant): void => {
    const beam = beamOn(c);
    if (beam) fail(message("refusal.shape_held", { name: c.name, label: beam.label }));
    delete c.beamed;
  };
  /** `c` takes another form of its own (Shape-Shift; P32). */
  const shiftTo = (c: EncounterCombatant, to: MonsterForm, why: string): void => {
    const { forms } = shiftOf(ownMonsterDef(ctx, c)) as { forms: readonly MonsterForm[] };
    resized(c, () => {
      c.form = to.is;
    });
    const mist = e.marks.filter((m) => m.on === c.id && m.by === c.id && m.label === why);
    e.marks = e.marks.filter((m) => !mist.includes(m));
    if (to.mist) {
      const modifier = ModifierSchema.parse({ vapor: true, resists: [...DAMAGE_TYPES] });
      addModifiers(c, c.id, why, [{ modifier, ends: null }], false);
    }
    // What it held with an attack that this form doesn't have, it lets go of.
    const names = new Set(monsterDef(ctx, c).actions.map((x) => x.name));
    const gone = ownMonsterDef(ctx, c).actions.filter((x) => !names.has(x.name));
    for (const x of [...e.effects])
      if (x.source === c.id && gone.some(({ name }) => name === x.label))
        if (x.condition === "grappled") endEffect(x, message("why.out_of_reach"));
    const form = to === forms[0] ? null : to.name;
    rng.note?.({ kind: "shape", who: c.id, dice: [], form, why });
    notes.push(message("monster.shifts", { name: c.name, form: to.name }));
  };
  /**
   * Moonbeam (p. 151): on a failed save "if the creature is shape-shifted … it reverts to its true
   * form and can't shape-shift until it leaves the Cylinder" (P32).
   */
  const reverts = (c: EncounterCombatant, zone: string): void => {
    if (outOfFight(ctx, c)) return;
    const shape = shapeOf(c);
    const shift = !shape && c.monster !== null ? shiftOf(ownMonsterDef(ctx, c)) : null;
    const own = shift?.forms[0];
    // Only "if the creature is shape-shifted": in its true form nothing holds it.
    if (shape) leaveForm(c, shape.source, message("why.ended"));
    else if (own && shift && formNow(ctx, c, shift) !== own) shiftTo(c, own, "Moonbeam");
    else return;
    c.beamed = zone;
  };
  /**
   * What a legendary action does to everyone near it, or near the space it has left, without a save:
   * the same damage for all, and the end of their Concentration (`MonsterActionSchema.wave`; P33).
   */
  const shockWave = (
    c: EncounterCombatant,
    label: string,
    wave: NonNullable<MonsterDef["legendary_actions"][number]["wave"]>,
  ): void => {
    const left = c.legendary_owed?.left;
    if (!c.position || (wave.from === "left" && !left)) return;
    // "each creature within 10 feet of the space it left": the lich too, if it is still that near.
    const ids = left
      ? e.combatants
          .filter((t) => t.position && !outOfFight(ctx, t) && !swallowedApart(e, c.id, t.id))
          .filter((t) => (feetApart(ctx, spaceAt(c, left), t) ?? Infinity) <= wave.feet)
          .map(({ id }) => id)
      : areaTargets(c, { shape: "emanation", size: wave.feet, width: 5 }, {}, null, label);
    if (!ids.length) return;
    const instances = wave.damage.length
      ? rollDamage(
          wave.damage.map((d) => ({
            dice: d.dice,
            bonus: d.dice === null ? d.average : d.bonus,
            type: d.type,
          })),
          { rng },
        ).parts.map((p) => ({ amount: p.total, type: p.type }))
      : [];
    for (const id of ids) {
      const t = find(id);
      const spell = concentrationOf(t);
      if (wave.breaks_concentration && spell) {
        notes.push(message("zone.lose_concentration", { name: t.name, spell, label }));
        if (t.monster !== null) t.concentration = null;
        else play(t, { type: "set_concentration", spell: null });
      }
      if (instances.length) {
        const told = { label, name: t.name, dealt: dealtMsg(instances) };
        notes.push(message("effect.turn_damage", told));
        applyTo(t, [{ type: "damage", instances }]);
      }
      if (wave.effects.length) special.apply(c, t, wave.effects, { label });
    }
  };
  /** What a monster does without an attack roll or a save (`MonsterActionSchema.deed`; P31). */
  const doDeed = (
    c: EncounterCombatant,
    action: Extract<EncounterAction, { type: "deed" }>,
  ): void => {
    if (c.monster === null)
      return void fail(message("refusal.no_deed", { name: c.name, ability: action.ability }));
    const no = () => fail(message("refusal.no_deed", { name: c.name, ability: action.ability }));
    const def = monsterDef(ctx, c);
    const spot = action.to && { ...action.to, altitude: action.to.altitude ?? 0 };
    const jump = (who: EncounterCombatant, feet: number, label: string, unseen = false) => {
      if (!spot || !who.position) {
        no();
        return;
      }
      checkFree(who, spot);
      const there = spaceAt(who, spot);
      const d = feetApart(ctx, who, there) ?? 0;
      if (d > feet) refuse(message("refusal.point_feet_away_out_2", { d, spell: label }));
      if (!unseen && !seesPlace(e, ctx, c, there))
        refuse(message("refusal.cant_see_space", { name: c.name, spell: label }));
      teleport(who, spot);
    };
    const reaction = def.reactions.find((a) => a.name === action.ability)?.reacts;
    // Ink Cloud: the ink first. Its move comes right after, and is the caller's.
    if (reaction?.to === "inks") {
      if (!c.position || !inWater(c)) {
        no();
        return;
      }
      checkReaction(ctx, e, c, refuse);
      canAct(c);
      spendDaily(c, dailyKey(ctx, c, action.ability), dailyUses(ctx, c, action.ability), action.ability);
      c.used.reaction = true;
      const half = spaceOf(ctx, c) / 2;
      e.zones.push(
        ZoneSchema.parse({
          id: `zone-${e.next_effect++}`,
          spell: "fog-cloud",
          label: action.ability,
          by: c.id,
          area: { shape: "cube", size: reaction.size },
          point: { x: c.position.x + half, y: c.position.y + half },
          squares: cubeAround(c.position, spaceOf(ctx, c), reaction.size / 5),
          save: null,
          triggers: [],
          obscures: "heavy",
          ends: { at: "start", of: c.id, count: 10, skip_current: false },
        }),
      );
      notes.push(message("reaction.uses", { name: c.name, reaction: action.ability }));
      return;
    }
    // Whirlwind of Sand's second half: the Reaction is spent already.
    if (reaction?.to === "hit" && reaction.teleports) {
      if (c.owed !== action.ability) {
        no();
        return;
      }
      delete c.owed;
      if (!spot) return; // it stays where it is
      jump(c, reaction.teleports, action.ability);
      for (const t of e.combatants) {
        if (alliesOf(e, t.id, c) || outOfFight(ctx, t) || !reaction.blinds) continue;
        const d = feetApart(ctx, c, t);
        if (d === null || d > reaction.blinds || !canSee(e, ctx, c, t)) continue;
        const effect = MonsterEffectSchema.parse({
          conditions: ["blinded"],
          until: "end_of_mine",
        });
        special.apply(c, t, [effect], { label: action.ability });
      }
      return;
    }
    // Take Them! (P38): its Reaction, and that of the one it calls, who moves first. The caller
    // makes the move, and then this one's `owed` ability is used.
    if (reaction?.to === "miss") {
      const [x, t] = [find(action.ally ?? ""), find(action.target ?? "")];
      const far = (a: EncounterCombatant, b: EncounterCombatant) => feetApart(ctx, a, b) ?? 0;
      const able =
        x !== c &&
        alliesOf(e, x.id, c) &&
        !alliesOf(e, t.id, c) &&
        x.monster !== null &&
        monsterDef(ctx, x).actions.some((a) => a.name === reaction.uses && a.save) &&
        hasReaction(x) &&
        !conditionsOf(ctx, x).has("deafened") &&
        far(c, x) <= reaction.within &&
        far(c, t) <= reaction.within &&
        canSee(e, ctx, c, t) &&
        !special.misfit(
          x,
          t,
          monsterDef(ctx, x).actions.find((a) => a.name === reaction.uses)?.save?.targets,
          reaction.uses,
        );
      if (!able) {
        no();
        return;
      }
      checkReaction(ctx, e, c, refuse);
      canAct(c);
      c.used.reaction = true;
      x.used.reaction = true;
      x.owed = reaction.uses;
      notes.push(
        message("reaction.calls", { name: c.name, reaction: action.ability, ally: x.name }),
      );
      return;
    }
    const called = def.actions.find((a) => a.name === action.ability && a.name === c.owed)?.save;
    if (called) {
      delete c.owed;
      const t = find(action.target ?? "");
      if (outOfFight(ctx, c) || (feetApart(ctx, c, t) ?? 0) > (called.range ?? 5)) {
        no();
        return;
      }
      monsterSave(c, action.ability, called, t);
      return;
    }
    // Pursuit: its Reaction to use Teleport, next to the creature that has moved.
    if (reaction?.to === "moved") {
      const t = find(action.target ?? "");
      const deed = def.actions.find((a) => a.name === reaction.uses)?.deed;
      if (deed?.do !== "teleport" || !spot) {
        no();
        return;
      }
      checkReaction(ctx, e, c, refuse);
      canAct(c);
      const there = spaceAt(c, spot);
      if ((feetApart(ctx, there, t) ?? 0) > reaction.beside) {
        no();
        return;
      }
      jump(c, deed.feet, action.ability);
      c.used.reaction = true;
      return;
    }
    const legend = releasing?.legendary
      ? def.legendary_actions.find((a) => a.name === releasing?.legendary)
      : undefined;
    if (legend && legend.name !== action.ability) {
      no();
      return;
    }
    if (action.wave) {
      if (legend?.wave) shockWave(c, legend.name, legend.wave);
      else no();
      return;
    }
    const own = legend ? undefined : def.actions.find((a) => a.name === action.ability);
    const line =
      legend ??
      own ??
      def.bonus_actions.find((a) => a.name === action.ability) ??
      def.traits.find((a) => a.name === action.ability);
    const deed = line?.deed;
    if (!line || !deed) {
      no();
      return;
    }
    if (c.expended.includes(line.name))
      refuse(message("refusal.hasnt_recharged", { name: c.name, ability: line.name }));
    const mine = e.effects.filter((x) => x.source === c.id && !x.tied_to);
    const grappled = mine.filter((x) => x.condition === "grappled");
    if (deed.do === "mend") {
      const t = find(action.target ?? c.id);
      if (t.defeated || !alliesOf(e, t.id, c) || !inReach(e, ctx, c, t, 5)) {
        no();
        return;
      }
    }
    // Drink (P38): "willing", which its own people are.
    if (deed.do === "drink") {
      const t = find(action.target ?? "");
      const own = t.monster !== null && deed.monsters.includes(t.monster);
      const near = inReach(e, ctx, c, t, deed.feet);
      if (!own || outOfFight(ctx, t) || !alliesOf(e, t.id, c) || !near) {
        no();
        return;
      }
    }
    if (deed.do === "move") {
      if (deed.after_bloodied && !c.bloodlust) {
        no();
        return;
      }
      if ((deed.carrying && !grappled.length) || (deed.swims && !inWater(c))) {
        no();
        return;
      }
      if (deed.costs && c.moved + deed.costs > speedOf(ctx, c, e) + c.extra_movement)
        refuse(
          message("refusal.move_more_feet_turn", {
            name: c.name,
            left: speedOf(ctx, c, e) + c.extra_movement - c.moved,
          }),
        );
    }
    if (deed.do === "actions" && deed.dark && !inShadow(ctx, c)) {
      no();
      return;
    }
    if (deed.do === "ethereal") {
      if (deed.spell && lastingSays(e, c.id, "befuddled"))
        fail(message("refusal.befuddled", { name: c.name }));
      // No planar travel in an Antimagic Field (p. 109), nor into a Forbiddance (p. 133).
      const closed = e.zones.some((z) => {
        const squares = c.ethereal && z.only_types ? zoneSquares(z) : null;
        return !!squares && standsIn(squares, c);
      });
      if (closed || highest.deadened(c)) fail(message("refusal.antimagic", { name: c.name }));
    }
    if (deed.do === "bind") {
      const t = find(action.target ?? "");
      const has = conditionsOf(ctx, t);
      const fits =
        t !== c &&
        !outOfFight(ctx, t) &&
        (feetApart(ctx, c, t) ?? 0) <= 5 &&
        deed.sizes.includes(sizeOf(ctx, t) ?? "medium") &&
        deed.conditions.some((x) => has.has(x)) &&
        !deed.effect.conditions.some((x) => has.has(x));
      if (!fits) {
        no();
        return;
      }
    }
    // Command the Pack (P38): whom it can sense, through rock as well, and who can still react.
    if (deed.do === "command") {
      const x = find(action.ally ?? "");
      const able =
        x !== c &&
        alliesOf(e, x.id, c) &&
        (!deed.monsters || (x.monster !== null && deed.monsters.includes(x.monster))) &&
        (deed.feet === undefined ||
          ((feetApart(ctx, c, x) ?? 0) <= deed.feet && !conditionsOf(ctx, x).has("deafened"))) &&
        !outOfFight(ctx, x) &&
        !conditionsOf(ctx, x).has("incapacitated") &&
        hasReaction(x);
      if (!able) {
        no();
        return;
      }
    }
    // Drop from Above (P38): no action, but a fall that it chooses.
    if (deed.do === "drop") {
      const t = find(action.target ?? "");
      const level = t.position && { ...t, altitude: c.altitude };
      const under = !!level && (feetApart(ctx, c, level) ?? 99) <= 5 && t.altitude < c.altitude;
      const fits =
        current()?.id === c.id &&
        t !== c &&
        !outOfFight(ctx, t) &&
        c.altitude >= deed.from &&
        under &&
        canMove(ctx, c, e);
      if (!fits || !c.position) {
        no();
        return;
      }
      canAct(c);
      notes.push(message("monster.uses", { name: c.name, label: line.name }));
      const here = { x: c.position.x, y: c.position.y, altitude: 0 };
      if (spaceTaken(c, here) || ctx.grid?.standBlocked(here, spaceOf(ctx, c))) {
        const free = special.nearestSpace({ ...c, altitude: 0 }, t, 30);
        if (!free) {
          no();
          return;
        }
        putAt(c, { ...free, altitude: 0 });
      } else putAt(c, here);
      special.apply(c, t, [deed.effect], { label: line.name });
      return;
    }
    // "Up to two allies" (P38): the second comes with the same Bonus Action.
    const goesOn = c.orders?.ability === line.name ? c.orders : null;
    if (deed.do === "command" && goesOn) {
      const x = find(action.ally ?? "");
      if (goesOn.told.length >= (deed.count ?? 1) || goesOn.told.includes(x.id)) {
        no();
        return;
      }
      canAct(c);
      goesOn.told.push(x.id);
      if (!action.attack) x.used.reaction = true;
      notes.push(message("reaction.calls", { name: c.name, reaction: line.name, ally: x.name }));
      return;
    }
    // Part of its Multiattack, it costs nothing more (the Roper's Reel).
    const part = !!own && action.multiattack === true;
    // Sacred Weapon (P38): "part of an attack", so it costs nothing, but its action is still to come.
    if (deed.do === "hallow") {
      onTurn(c, "act");
      canAct(c);
      if (c.used.action) refuse(message("refusal.already_used_action_turn", { name: c.name }));
    } else if (!(part && c.used.action)) {
      takeAction(c, line.name, !own);
      if (part) c.attacks_left = encounterCombatant(e, c.id, ctx).attacks_per_action;
    }
    spendDaily(c, dailyKey(ctx, c, line.name), dailyUses(ctx, c, line.name), line.name);
    if (line.recharge) c.expended.push(line.name);
    notes.push(message("monster.uses", { name: c.name, label: line.name }));
    switch (deed.do) {
      case "teleport": {
        const other = action.target && action.target !== c.id ? find(action.target) : c;
        if (legend && c.legendary_owed && c.position)
          c.legendary_owed.left = { ...c.position, altitude: c.altitude };
        if (other !== c) {
          const type = creatureTypeOf(ctx, other).toLowerCase();
          const tags = other.monster !== null ? monsterDef(ctx, other).creature_type : "";
          const fits = !!deed.or_ally && `${type} ${tags}`.toLowerCase().includes(deed.or_ally);
          if (!fits || other.side !== c.side || (feetApart(ctx, c, other) ?? 0) > 10) {
            no();
            return;
          }
        }
        // From beside one tree to beside another within so many feet of it: up to 5 feet more on
        // either side, and the first tree's own space. The caller knows where the trees are.
        jump(other, deed.feet + (deed.trees ? 15 : 0), line.name, deed.trees);
        if (deed.then) subclasses.moods(c, deed.then);
        break;
      }
      case "move":
        // The caller makes the move itself, right after this.
        // A leap is one move, like the Jump spell's, and the 10 feet are paid with it.
        if (deed.feet) {
          c.leaps = deed.feet;
          delete c.bounded;
        }
        if (deed.followed_by === "Hide") c.owed = "Hide";
        else if (deed.followed_by && !deed.carrying)
          c.granted_attacks = { attack: deed.followed_by, count: 1 };
        delete c.bloodlust;
        break;
      case "actions":
        if (deed.actions.includes("dash")) c.extra_movement += speedOf(ctx, c, e);
        if (deed.actions.includes("disengage")) c.disengaged = true;
        if (deed.actions.includes("hide")) c.owed = "Hide";
        if (deed.attacks) {
          c.hastened = deed.attacks;
          // Taken after its first attack, it adds to the Multiattack that has begun.
          if (c.used.action && c.first_action === "attack") c.attacks_left += deed.attacks;
        }
        break;
      case "reel": {
        const held = mine.filter((x) => x.label === deed.label);
        const near = (x: EncounterEffect) =>
          deed.range === undefined || (feetApart(ctx, c, find(x.target)) ?? 0) <= deed.range;
        const who = deed.all ? held : held.filter((x) => x.target === action.target && near(x));
        if (!who.length) {
          no();
          return;
        }
        for (const x of who) displace(find(x.target), c, deed.feet, "pull");
        break;
      }
      case "command": {
        // The attack uses the Reaction itself, and the caller makes the move right after this.
        const x = find(action.ally ?? "");
        if (!action.attack && !deed.called) x.used.reaction = true;
        if (deed.count) c.orders = { ability: line.name, told: [x.id] };
        const told = { name: c.name, reaction: line.name, ally: x.name };
        notes.push(message("reaction.calls", told));
        break;
      }
      case "mend": {
        const t = find(action.target ?? c.id);
        let amount = deed.hp;
        let { ends } = deed;
        if (deed.pool) {
          // A pool for the day (Lay On Hands of a Paladin): what is missing, as far as it goes.
          const left = deed.hp - (c.daily_used[line.name] ?? 0);
          const { hp, max_hp: most, conditions } = encounterCombatant(e, t.id, ctx);
          // Ending Poisoned is a choice: not when it can't be paid for, and Hit Points come first for
          // someone who is down.
          const cures = left >= deed.pool.ends + (hp > 0 ? 0 : 1);
          ends = cures ? deed.ends.filter((x) => conditions.includes(x)) : [];
          const cost = ends.length ? deed.pool.ends : 0;
          amount = Math.min(left - cost, most - hp);
          if (amount < 0 || amount + cost <= 0) {
            no();
            return;
          }
          c.daily_used[line.name] = (c.daily_used[line.name] ?? 0) + cost + amount;
        }
        const told = { name: c.name, label: line.name, target: t.name, amount };
        notes.push(message("monster.mends", told));
        if (amount) mends(t, amount);
        for (const condition of ends)
          cure(t, condition, message("why.cured", { label: line.name }));
        break;
      }
      case "hallow": {
        const { attack, bonus, type } = deed;
        const modifier = ModifierSchema.parse({ hallows: { attack, bonus, type } });
        const ends = special.endOf(c, c, "ten_minutes");
        addModifiers(c, c.id, line.name, [{ modifier, ends }], false);
        notes.push(message("monster.hallows", { name: c.name, label: line.name, bonus, attack }));
        break;
      }
      case "drink": {
        const t = find(action.target ?? "");
        const { total: amount, rolls } = roll(deed.dice, rng);
        rng.note?.({ kind: "item", by: c.id, dice: rolls, total: amount, why: line.name });
        notes.push(message("monster.drinks", { name: c.name, target: t.name }));
        const was = damager;
        damager = c;
        const { taken } = measured(t, () =>
          applyTo(t, [{ type: "damage", instances: [{ amount, type: deed.type }] }]),
        );
        damager = was;
        const got = Object.values(taken).reduce((a, b) => a + b, 0);
        if (got) {
          mends(c, got);
          notes.push(message("monster.feeds", { name: c.name, amount: got }));
        }
        break;
      }
      case "refresh": {
        applyTo(c, [{ type: "set_temp_hp", amount: deed.temp_hp, replace: false }]);
        const told = { name: c.name, label: line.name, target: c.name, amount: deed.temp_hp };
        notes.push(message("monster.bolsters", told));
        if (action.regains !== undefined) {
          const spent = c.daily_used[action.regains] ?? 0;
          const spell = lookup(ctx.catalog.spells, action.regains.split("#").at(-1) ?? "");
          if (!spent || !spell) {
            no();
            return;
          }
          c.daily_used[action.regains] = spent - 1;
          notes.push(message("monster.refreshes", { name: c.name, spell: spell.name }));
        }
        break;
      }
      case "nestle": {
        const t = find(action.target ?? "");
        const item = magicOn(t).find((x) => x.id === action.item);
        if (!item || nestledIn(e, c.id) || t === c || !inReach(e, ctx, c, t, 5)) {
          no();
          return;
        }
        const nestles: typeof EMPTY = {
          ...EMPTY,
          conditions: ["nestled"],
          ends_on: ["target_down", "source_down"],
          place: "possessing",
        };
        special.apply(c, t, [nestles], { label: line.name });
        const now = nestledIn(e, c.id);
        if (now) now.item = item.id;
        notes.push(message("monster.nestles", { name: c.name, item: item.name, by: t.name }));
        break;
      }
      case "gnaw":
      case "prank": {
        const nest = nestledIn(e, c.id);
        const t = find(action.target ?? "");
        const item = magicOn(t).find((x) => x.id === action.item);
        const near = nest
          ? nest.target === t.id && nest.item === action.item
          : deed.do === "gnaw" && t !== c && inReach(e, ctx, c, t, 5);
        if (!item || !near) {
          no();
          return;
        }
        if (deed.do === "gnaw") {
          const gnaws = ModifierSchema.parse({ gnaws: item.id });
          const effect = { ...EMPTY, until: "start_of_mine" as const, modifiers: [gnaws] };
          if (item.charges_left) fillItem(t, item.id, -1);
          special.apply(c, t, [effect], { label: `${line.name}: ${item.name}` });
          notes.push(message("monster.gnaws", { name: c.name, item: item.name, by: t.name }));
          break;
        }
        const prank = { rolls: ["attack" as const], mode: "disadvantage" as const, once: true };
        const effect = {
          ...EMPTY,
          save: { ability: deed.ability, dc: deed.dc },
          modifiers: [ModifierSchema.parse({ ...prank, with_item: item.id })],
        };
        special.apply(c, t, [effect], { label: line.name });
        break;
      }
      case "summon": {
        const to = action.to;
        const spot = to && { ...c, position: { x: to.x, y: to.y }, altitude: 0, size: "medium" };
        if (!spot || (feetApart(ctx, c, spot) ?? 0) > deed.feet) {
          no();
          return;
        }
        const after = currentCombatant(e)?.id;
        bringOne(c, deed.monster, spot.position, line.name, { turn: "after_caster", after });
        break;
      }
      case "bind": {
        const t = find(action.target ?? "");
        const check = checkRoll(c, { skill: deed.skill }, deed.dc);
        result = check;
        if (check.success) special.apply(c, t, [deed.effect], { label: line.name });
        break;
      }
      case "vanish":
        tools.concentrate(c, line.name);
        applyTo(c, [{ type: "add_condition", condition: "invisible" }]);
        addEffects(c, ["invisible"], {
          source: c.id,
          label: line.name,
          concentration: true,
          ends: null,
          ends_on: ["acting"],
        });
        notes.push(message("monster.vanishes", { name: c.name, label: line.name }));
        break;
      case "ethereal": {
        const along = [...new Set(action.targets ?? [])].map(find).filter((x) => x !== c);
        const { count = 0, feet = 0 } = deed.brings ?? {};
        const goes = (x: EncounterCombatant) =>
          x.side === c.side &&
          !outOfFight(ctx, x) &&
          !x.ethereal === !c.ethereal &&
          (feetApart(ctx, c, x) ?? 0) <= feet;
        if (along.length > count || !along.every(goes)) {
          no();
          return;
        }
        const back = c.ethereal === true;
        // Out of a Forcecage only with a save, or "wastes the spell or effect" (p. 134).
        if (!back && !leavesCage(c, null, line.name)) break;
        crosses(c, back);
        for (const x of along) if (back || leavesCage(x, null, line.name)) crosses(x, back);
        break;
      }
      case "shift": {
        const to = deed.forms.find((x) => x.is === action.form);
        const was = formNow(ctx, c, deed);
        if (!to || to === was || (deed.stays && was === deed.forms[0])) {
          no();
          return;
        }
        if (deed.dry && wetOrSunlit(c)) fail(message("refusal.shape_dry", { name: c.name }));
        checkBeam(c);
        shiftTo(c, to, line.name);
        break;
      }
      case "raise": {
        const t = find(action.target ?? "");
        const label = line.name;
        const mine = e.combatants.filter(
          (x) => x.summon?.by === c.id && x.summon.label === label && !outOfFight(ctx, x),
        );
        const type =
          t.monster === null ? creatureTypeOf(ctx, t) : ownMonsterDef(ctx, t).creature_type;
        const fits =
          outOfFight(ctx, t) &&
          !!t.position &&
          !t.dusted &&
          !t.risen &&
          !t.turned &&
          !t.departed &&
          type.toLowerCase().includes(deed.type) &&
          e.round - (t.died ?? e.round) <= deed.rounds &&
          inReach(e, ctx, c, t, deed.feet) &&
          mine.length < deed.most;
        if (!fits || !t.position) fail(message("refusal.no_corpse", { target: t.name, label }));
        t.risen = true;
        bringOne(c, deed.monster, t.position, label, deed.follows ? { turn: "after_caster" } : {});
        break;
      }
      case "stabilize": {
        const t = find(action.target ?? "");
        const { hp } = encounterCombatant(e, t.id, ctx);
        const near = inReach(e, ctx, c, t, deed.feet);
        if (t.monster !== null || hp > 0 || !near || outOfFight(ctx, t)) {
          no();
          return;
        }
        notes.push(message("reaction.uses", { name: c.name, reaction: line.name }));
        applyTo(t, [{ type: "stabilize" }]);
        break;
      }
      case "animate": {
        const trees = action.trees ?? [];
        const near = trees.every((at) => {
          const spot = { ...c, position: at, altitude: 0, size: "medium" };
          return (feetApart(ctx, c, spot) ?? 0) <= deed.feet;
        });
        const apart = new Set(trees.map(squareKey)).size === trees.length;
        if (!trees.length || trees.length > deed.count || !near || !apart)
          fail(message("refusal.no_trees", { name: c.name, feet: deed.feet }));
        const id = c.monster as string;
        const off = Math.floor((spaceOf(ctx, c) - 1) / 2);
        for (const at of trees)
          bringOne(c, id, at, line.name, {
            turn: "after_caster",
            ends: ["zero_hp", "caster_dies"],
            lacks: line.name,
            abilities: deed.abilities,
            leash: deed.leash,
            off,
          });
        break;
      }
      case "bolster": {
        const t = action.target ? find(action.target) : c;
        // "one creature it can see within 60 feet of itself" (P33), or one that sees or hears it.
        const far =
          deed.feet !== undefined &&
          (!canSee(e, ctx, c, t) || (feetApart(ctx, c, t) ?? 0) > deed.feet);
        const unaware =
          deed.feet === undefined && !canSee(e, ctx, t, c) && conditionsOf(ctx, t).has("deafened");
        if (outOfFight(ctx, t) || (t !== c && (deed.feet === 0 || far || unaware))) {
          no();
          return;
        }
        const { dice, bonus } = deed.temp_hp;
        const rolled = dice ? roll(`${dice}${bonus ? `+${bonus}` : ""}`, rng) : null;
        const amount = rolled?.total ?? bonus;
        if (rolled)
          rng.note?.({ kind: "item", by: c.id, dice: rolled.rolls, total: amount, why: line.name });
        applyTo(t, [{ type: "set_temp_hp", amount, replace: false }]);
        const ends = special.endOf(c, t, deed.until ?? "start_of_mine");
        addModifiers(
          t,
          c.id,
          line.name,
          deed.modifiers.map((modifier) => ({ modifier, ends })),
          false,
        );
        const told = { name: c.name, label: line.name, target: t.name, amount };
        notes.push(message("monster.bolsters", told));
        break;
      }
      case "darkness": {
        tools.concentrate(c, line.name);
        const id = `zone-${e.next_effect++}`;
        e.zones.push(
          ZoneSchema.parse({
            id,
            spell: "darkness",
            label: line.name,
            by: c.id,
            area: { shape: "emanation", size: deed.size },
            save: null,
            triggers: [],
            obscures: "darkness",
            concentration: true,
            ends: { at: "start", of: c.id, count: 100, skip_current: false },
          }),
        );
        break;
      }
      case "swallow": {
        const t = find(action.target ?? "");
        const holds = grappled.some((x) => x.target === t.id);
        const full = mine.filter((x) => x.label === line.name && x.place).length >= deed.count;
        if (!holds || full || !special.smallEnough(t, deed.max_size)) {
          no();
          return;
        }
        special.apply(c, t, [deed.effect], { label: line.name });
        break;
      }
    }
  };
  /** What the sweep knows about a combatant, as it is now. */
  const sweepFacts = (c: EncounterCombatant): SweepCombatant => {
    const held = c.readied?.held && c.readied.action.type === "cast" ? c.readied.action : null;
    return {
      id: c.id,
      hidden: c.hidden !== null,
      hidden_effect: e.effects.some((x) => x.target === c.id && x.label === "Hidden"),
      holding:
        held?.type === "cast" ? (lookup(ctx.catalog.spells, held.spell)?.name ?? held.spell) : null,
      concentration: concentrationOf(c),
      conditions: conditionsOf(ctx, c),
      out: outOfFight(ctx, c),
    };
  };
  const sweepWhy = (reason: SweepReason): Message =>
    reason.why === "source_incapacitated" || reason.why === "source_down"
      ? message(`why.${reason.why}`, { name: find(reason.name).name })
      : message(`why.${reason.why}`);
  /**
   * Enlarge/Reduce: "The target's size increases by one category". It takes up the space it needs
   * where it stands, or beside that; with no room for it, it stays as it is until there is some.
   */
  const resize = (): void => {
    for (const c of e.combatants) {
      const by = modifiersOn(e, c.id).reduce((sum, { modifier: m }) => sum + (m.size ?? 0), 0);
      const now = Math.sign(by);
      if ((c.resized ?? 0) === now) continue;
      const before = { size: spaceOf(ctx, c), resized: c.resized, position: c.position };
      if (now) c.resized = now;
      else delete c.resized;
      const size = spaceOf(ctx, c);
      const { position: at } = c;
      if (!at || size <= before.size) continue;
      const blocked = new Set(e.map.blocked.map(squareKey));
      const fits = (to: AirPoint) => {
        for (let dx = 0; dx < size; dx++)
          for (let dy = 0; dy < size; dy++)
            if (blocked.has(`${to.x + dx},${to.y + dy}`)) return false;
        return !ctx.grid?.standBlocked(to, size) && !spaceTaken(c, to);
      };
      const shifts = Array.from({ length: size - before.size + 1 }, (_, i) => -i);
      const { altitude } = c;
      const spot = shifts
        .flatMap((dx) => shifts.map((dy) => ({ x: at.x + dx, y: at.y + dy, altitude })))
        .find(fits);
      if (spot) putAt(c, spot);
      else if (before.resized) c.resized = before.resized;
      // Growing back when a Reduce ends can't wait: it squeezes in where it is.
      else if (now) delete c.resized;
    }
  };
  /** "Physical interaction with the image reveals it": whoever is where the image is has touched it. */
  const touchImages = (c: EncounterCombatant): void => {
    if (!c.position || outOfFight(ctx, c)) return;
    for (const z of e.zones) {
      if (!z.image || z.unaffected.includes(c.id)) continue;
      const squares = new Set(imageSquares(z).map(squareKey));
      if (!inArea(squares, { position: c.position, size: spaceOf(ctx, c) })) continue;
      z.unaffected = [...z.unaffected, c.id];
      notes.push(message("image.seen_through", { name: c.name, label: z.label }));
    }
  };
  /** Gust of Wind: "The gust disperses gas or vapor". */
  const scatter = (): void => {
    for (const wind of e.zones.filter((z) => z.wind || z.gusts)) {
      const blown = zoneSquares(wind);
      for (const z of e.zones.filter((x) => x.gas)) {
        if (![...(zoneSquares(z) ?? [])].some((k) => blown?.has(k))) continue;
        notes.push(message("zone.scattered", { label: z.label, wind: wind.label }));
        endSpell(z.by, z.label);
      }
    }
  };
  /**
   * Darkness: "If any of this spell's area overlaps with an area of Bright Light or Dim Light
   * created by a spell of level 2 or lower, that other spell is dispelled."
   */
  const darken = (): void => {
    const dark = e.zones.filter((z) => z.obscures === "darkness");
    if (!dark.length) return;
    const covered = new Set(dark.flatMap((z) => [...(zoneSquares(z) ?? [])]));
    const lit = (origin: GridSpace, feet: number) => {
      const area = { shape: "emanation" as const, size: Math.max(5, feet), width: 5 };
      const squares = feet ? areaSquares(area, origin, {}) : new Set<string>();
      const { position: p, size } = origin;
      for (let x = p.x; x < p.x + size; x++)
        for (let y = p.y; y < p.y + size; y++) squares.add(`${x},${y}`);
      return [...squares].some((k) => covered.has(k));
    };
    const sheds = (name: string) => {
      const spell = Object.values(ctx.catalog.spells).find((x) => x.name === name);
      return spell?.mechanics?.sheds;
    };
    for (const z of [...e.zones]) {
      if ((z.level ?? 9) > 2) continue;
      const feet = sheds(z.label);
      if (feet === undefined || z.obscures === "darkness") continue;
      const own = [...(zoneSquares(z) ?? [])].some((k) => covered.has(k));
      const at = feet && z.point ? { position: z.point, size: z.space } : null;
      if (own || (at && lit(at, feet))) endSpell(z.by, z.label);
    }
    for (const m of [...e.marks, ...e.effects.map((x) => ({ ...x, on: x.target, by: x.source }))]) {
      if ((m.level ?? 9) > 2 || !m.by) continue;
      const feet = sheds(m.label);
      const on = e.combatants.find((x) => x.id === m.on);
      if (feet === undefined || !on?.position) continue;
      if (lit(gridSpace(ctx, on), feet)) endSpell(m.by, m.label);
    }
  };
  /**
   * Dominate Beast and Person (pp. 125 and 126): "you can use this link to issue commands to the
   * target … The target does its best to obey on its turn." Our reading: it is on its master's side
   * for as long as it is Charmed (P24).
   */
  const command = (): void => {
    for (const c of e.combatants) {
      const hold = e.effects.find(
        (x) =>
          x.target === c.id &&
          (x.condition === "charmed" || x.condition === "possessed") &&
          // An aboleth's Dominate Mind and a ghost's Possession do the same (P31).
          (x.controls ||
            Object.values(ctx.catalog.spells).some(
              (y) => y.name === x.label && y.mechanics?.dominates,
            )),
      );
      const by = hold && e.combatants.find((x) => x.id === hold.source);
      if (c.dominated && (!by || by.id !== c.dominated.by)) {
        c.side = c.dominated.side;
        delete c.dominated;
        notes.push(message("dominated.ends", { name: c.name }));
      }
      if (!by || c.dominated || by.side === c.side) continue;
      c.dominated = { by: by.id, label: (hold as EncounterEffect).label, side: c.side };
      c.side = by.side;
      notes.push(message("dominated.starts", { name: c.name, by: by.name }));
    }
  };
  /** After every action: what ended because something changed (`sweepOutcome`, `effectEnding`). */
  const sweep = (): void => {
    resize();
    for (const c of e.combatants) touchImages(c);
    scatter();
    darken();
    fallFromAir();
    // Summoned creatures that end disappear first: what targets them ends with them below.
    for (const x of [...e.combatants]) {
      if (!x.summon) continue;
      const caster = e.combatants.find((y) => y.id === x.summon?.by);
      const ending = summonEnding(
        {
          ends: x.summon.ends,
          concentration: x.summon.concentration,
          label: x.summon.label,
          down: x.defeated,
        },
        caster ? sweepFacts(caster) : undefined,
      );
      const apart = caster && x.summon.leash ? feetApart(ctx, x, caster) : null;
      if (ending) {
        dismiss(x, message(`why.${ending.why}` as const));
        // Staff of the Python (p. 247): the snake dies, and "the staff then shatters".
        const from = x.summon.source.split("--")[0];
        const staff = caster && carrierOf(ctx, caster).inventory.find((y) => y.item === from);
        const magic = lookup(ctx.catalog.magic_items, from);
        if (x.defeated && caster && staff && magic?.shatters) {
          useUp(caster, staff.id);
          tellItem(caster, magic.name, "shatters");
        } else if (caster && staff?.away) setAway(caster, staff.id, false);
      } else if (apart !== null && apart > (x.summon.leash ?? 0)) {
        // Animate Trees: "it is more than 120 feet from the treant. The tree then takes root" (P32).
        notes.push(message("monster.roots", { name: x.name }));
        rng.note?.({ kind: "changes", by: x.id, dice: [], what: "roots" });
        dismiss(x, message("why.out_of_reach"));
      }
      // Phantom Steed (p. 152): "The spell ends early if the steed takes any damage."
      else if (x.summon.ends.includes("damaged") && (x.hp ?? 0) < monsterDef(ctx, x).hit_points)
        dismiss(x, message("why.took_damage"));
    }
    // Without its steed a rider is on its own feet, or falling.
    for (const x of e.combatants) {
      const steed = x.rides ? e.combatants.find((y) => y.id === x.rides) : undefined;
      if (!x.rides || (steed && !steed.defeated)) continue;
      delete x.rides;
      fallFromAir();
    }
    const outcome = sweepOutcome({
      combatants: e.combatants.map(sweepFacts),
      masteries: e.masteries,
      marks: e.marks,
      zones: e.zones,
    });
    for (const x of outcome.combatants) {
      const c = find(x.id);
      // Its Invisible condition from hiding was removed some other way: not hidden any more.
      if (x.unhide) c.hidden = null;
      // "If your Concentration is broken, the spell dissipates without taking effect."
      if (x.dissipates) {
        c.readied = null;
        notes.push(message("readied.dissipates", { name: c.name, spell: x.dissipates }));
      }
    }
    e.masteries = outcome.masteries.map((i) => e.masteries[i] as MasteryMark);
    const stays = (m: SpellMark, i: number) => outcome.marks.includes(i) || m.aura === true;
    const over = e.marks.filter((m, i) => !stays(m, i));
    e.marks = e.marks.filter(stays);
    modifiersEnd(over);
    // Nature's Sanctuary lasts "until you have the Incapacitated condition or die".
    for (const z of e.zones.filter((x) => x.shelters)) {
      const by = e.combatants.find((x) => x.id === z.by);
      if (!by || outOfFight(ctx, by) || conditionsOf(ctx, by).has("incapacitated"))
        endZone(z, message("why.ended"));
    }
    for (const z of outcome.zones) {
      const zone = e.zones.find((x) => x.id === z.id);
      if (zone) endZone(zone, sweepWhy(z.reason));
    }
    // War God's Blessing (P35): until its caster is Incapacitated or dies.
    const unblessed = (by: string) => {
      const c = e.combatants.find((x) => x.id === by);
      return !c || outOfFight(ctx, c) || conditionsOf(ctx, c).has("incapacitated");
    };
    for (const z of e.zones.filter((x) => x.blessed && unblessed(x.by)))
      endZone(z, message("why.ended"));
    const lapsed = e.marks.filter((m) => m.blessed && unblessed(m.by));
    if (lapsed.length) {
      e.marks = e.marks.filter((m) => !lapsed.includes(m));
      modifiersEnd(lapsed);
    }
    // Warding Bond (p. 173): it ends "if you and the target become separated by more than 60 feet",
    // or if its caster drops to 0 Hit Points.
    const parted = e.marks.filter((m) => {
      const leash = m.modifier?.leash;
      if (leash === undefined) return false;
      const by = e.combatants.find((x) => x.id === m.by);
      const on = e.combatants.find((x) => x.id === m.on);
      if (!by || !on || outOfFight(ctx, by) || encounterCombatant(e, by.id, ctx).hp === 0)
        return true;
      return (feetApart(ctx, by, on) ?? 0) > leash;
    });
    if (parted.length) {
      e.marks = e.marks.filter((m) => !parted.includes(m));
      modifiersEnd(parted);
    }
    // Gaseous Form (p. 134): "The spell ends on the target if it drops to 0 Hit Points".
    const thinned = e.marks.filter((m) => {
      const on = m.modifier?.vapor && e.combatants.find((x) => x.id === m.on);
      return on && encounterCombatant(e, on.id, ctx).hp === 0;
    });
    if (thinned.length) {
      e.marks = e.marks.filter((m) => !thinned.includes(m));
      modifiersEnd(thinned);
    }
    // Contagion's Disadvantage lasts "While Poisoned" by it; a glow or a fire on someone out of the
    // fight goes out.
    const tied = e.marks.filter(
      (m) =>
        m.tied &&
        !e.effects.some((x) => x.target === m.on && x.source === m.by && x.label === m.label),
    );
    e.marks = e.marks.filter((m) => !tied.includes(m));
    modifiersEnd(tied);
    // "Ending the spell on itself on a success" (Irresistible Dance, Weird): nobody is left (P27).
    for (const m of tied) {
      const by = e.combatants.find((x) => x.id === m.by);
      if (by && spellNamed(m.label)?.mechanics?.ends_when_free && !holdsSomeone(by.id, m.label))
        stopConcentrating(by, m.label);
    }
    // Faithful Hound: "or until the two of you are more than 300 feet apart from each other" (P24).
    for (const z of e.zones.filter((x) => x.leash)) {
      const by = e.combatants.find((x) => x.id === z.by);
      const d = by && feetToZone(by, z);
      if (typeof d === "number" && d > (z.leash as number)) endZone(z, message("why.ended"));
    }
    // SRD "Grappling": it ends when the distance between the two exceeds the grapple's range.
    for (const hold of e.effects.filter((x) => x.condition === "grappled" && x.source)) {
      const by = e.combatants.find((x) => x.id === hold.source);
      const held = e.combatants.find((x) => x.id === hold.target);
      // Arcane Hand (p. 110) holds "a creature within 5 feet of it", wherever its caster is.
      const hand = e.zones.find((z) => z.by === hold.source && z.label === hold.label && z.force);
      if (hand?.point && held?.position) {
        const far = gridDistance(hand.point, hand.space, held.position, spaceOf(ctx, held));
        if (far > (hand.force?.reach ?? 5)) endEffect(hold, message("why.out_of_reach"));
        continue;
      }
      const apart = by && held ? feetApart(ctx, by, held) : null;
      if (
        by &&
        apart !== null &&
        (apart > grappleRange(hold, by) || (held && groundBetween(held, by, apart)))
      ) {
        endEffect(hold, message("why.out_of_reach"));
      }
    }
    // One at a time: ending one can remove a condition the next one depends on.
    for (const effect of [...e.effects]) {
      if (!e.effects.some((x) => x.id === effect.id)) continue; // it ended with another one
      const at = (id: string | null) => {
        const x = id ? e.combatants.find((c) => c.id === id) : undefined;
        return x ? sweepFacts(x) : undefined;
      };
      const ending = effectEnding(effect, at(effect.target), at(effect.source));
      if (!ending) continue;
      if (ending.why === "forget") {
        e.effects = e.effects.filter((x) => x.id !== effect.id);
        special.ended(effect);
      } else endEffect(effect, sweepWhy(ending));
    }
    command();
    // Whoever a spell that just ended held up falls now (Telekinesis), and a fall can end more.
    if (fallFromAir()) sweep();
  };
  /** Why an attack roll has Advantage from a spell's mark: `Guiding Bolt (Ilse's hit on Goblin)`. */
  const markReason = (mark: SpellMark): Message => {
    const by = e.combatants.find((x) => x.id === mark.by)?.name ?? mark.by;
    return message("reason.mark", { label: mark.label, name: by, target: find(mark.on).name });
  };
  const outlinesSeen = (c: EncounterCombatant, t: EncounterCombatant): SpellMark[] =>
    canSee(e, ctx, c, t) ? e.marks.filter((m) => m.on === t.id && m.kind === "outlined") : [];
  const outlinedReason = (mark: SpellMark): Message =>
    message("reason.outlined", { label: mark.label, target: find(mark.on).name });
  const helpReason = (by: string, t: EncounterCombatant): Message =>
    message("reason.help_against", { name: find(by).name, target: t.name });
  /**
   * After a miss: "If you make an attack roll against a creature and miss, you have Advantage on your
   * next attack roll against that creature before the end of your next turn" (Studied Attacks, SRD
   * p. 48; our addition).
   */
  const study = (c: EncounterCombatant, t: EncounterCombatant): void => {
    if (!encounterCombatant(e, c.id, ctx).rules.includes("studied_attacks") || outOfFight(ctx, t))
      return;
    const skip_current = current()?.id === c.id;
    const ends = { at: "end" as const, of: c.id, count: 1, skip_current };
    e.masteries.push({ mastery: "studied", by: c.id, on: t.id, ends });
    notes.push(message("feature.studied", { name: c.name, target: t.name }));
  };
  const studiedReason = (c: EncounterCombatant, t: EncounterCombatant): Message =>
    message("reason.studied", { name: c.name, target: t.name });
  const vexReason = (c: EncounterCombatant, t: EncounterCombatant): Message =>
    message("reason.vex", { name: c.name, target: t.name });
  const sapReason = (by: string): Message => message("reason.sap", { name: find(by).name });
  const find = (id: string) =>
    e.combatants.find((c) => c.id === id) ??
    fail(message("refusal.no_combatant_encounter", { id }));
  /** Whose turn it is. Between two turns, when legendary actions come, it is nobody's (P33). */
  const current = () => (e.turn_over ? null : currentCombatant(e));
  const onTurn = (c: EncounterCombatant, what: string) => {
    if (e.round === 0) fail(message("refusal.fight_hasnt_started"));
    if (releasing?.id === c.id) return; // a readied action, with the reaction
    if (current()?.id !== c.id)
      refuse(message("refusal.isnt_turn_reaction", { name: c.name, what }));
  };
  const canAct = (c: EncounterCombatant) => {
    if (c.defeated) fail(message("refusal.defeated", { name: c.name }));
    if (conditionsOf(ctx, c).has("incapacitated"))
      refuse(message("refusal.incapacitated", { name: c.name }));
    if (current()?.id === c.id && conditionSays(ctx, c, "no_actions"))
      refuse(message("refusal.babbling", { name: c.name }));
  };
  /** The legendary action that this action is a part of, if it is one (P33). */
  const legendaryLine = (user: Combatant) =>
    releasing?.legendary
      ? user.legendary_actions.find(({ name }) => name === releasing?.legendary)
      : undefined;
  /** One attack's place in the economy: the Attack action (and its extra attacks) or a reaction. */
  const spendAttack = (
    c: EncounterCombatant,
    reaction: boolean | undefined,
    pactWeapon = false,
  ): void => {
    if (releasing?.id === c.id) return; // the reaction, spent at the end
    if (reaction) {
      if (e.round === 0) fail(message("refusal.fight_hasnt_started"));
      checkReaction(ctx, e, c, refuse);
      c.used.reaction = true;
      return;
    }
    onTurn(c, "attack");
    if (c.attacks_left > 0) {
      // Thirsting Blade (SRD p. 74): Extra Attack "for your pact weapon only". Another attack uses up
      // the attacks that only a pact weapon gives, and can't be one of them.
      const only = pactWeapon ? 0 : (c.pact_extra ?? 0);
      if (only && c.attacks_left <= only)
        refuse(message("refusal.pact_weapon_only", { name: c.name }));
      c.attacks_left = Math.max(0, c.attacks_left - only - 1);
      if (!pactWeapon) delete c.pact_extra;
      delete c.first_action;
    } else if (c.used.action && extraAction(e, c).includes("attack")) {
      c.extra_used = true; // Haste: "the Attack action (one attack only)"
      newAttackAction(c);
      c.features_used.push(ATTACK_ACTION);
    } else if (c.used.action) refuse(message("refusal.no_attacks_left_turn", { name: c.name }));
    else {
      // The Attack action: Extra Attack, Multiattack, or Thirsting/Devouring Blade (SRD p. 74-75).
      c.used.action = true;
      c.first_action = "attack";
      newAttackAction(c);
      c.features_used.push(ATTACK_ACTION);
      const base = encounterCombatant(e, c.id, ctx).attacks_per_action;
      const pact =
        pactWeapon && c.character !== null
          ? (computePlaySheet(characterRef(ctx, c).build, characterRef(ctx, c).state, ctx.catalog)
              .pact_attacks ?? 0)
          : 0;
      const single = lastingSays(e, c.id, "one_attack");
      c.attacks_left = single ? 0 : Math.max(base, pact) - 1;
      if (!single && pact > base) c.pact_extra = pact - base;
      else delete c.pact_extra;
    }
  };
  /** War Magic and the cantrip of a College of Valor work once in each Attack action. */
  const newAttackAction = (c: EncounterCombatant): void => {
    c.features_used = c.features_used.filter((x) => x !== CANTRIP_ATTACK);
  };
  /** "When you take the Attack action": what comes with it starts it, with every attack still to make. */
  const startAttacking = (c: EncounterCombatant): void => {
    if (e.round === 0) return;
    if (c.used.action) {
      if (!c.features_used.includes(ATTACK_ACTION))
        refuse(message("refusal.no_attack_action", { name: c.name }));
      return;
    }
    c.used.action = true;
    c.first_action = "attack";
    newAttackAction(c);
    c.features_used.push(ATTACK_ACTION);
    c.attacks_left = lastingSays(e, c.id, "one_attack")
      ? 1
      : encounterCombatant(e, c.id, ctx).attacks_per_action;
  };
  /** Stoop (P38): one attack comes with its Dash or Disengage, after a run. */
  const stoops = (c: EncounterCombatant): void => {
    if (c.monster === null) return;
    const rule = monsterDef(ctx, c).bonus_actions.find((a) => a.stoops)?.stoops;
    if (!rule) return;
    c.granted_attacks = { attack: rule.attack, count: 1, run: rule.feet };
    // "Her jump distance is doubled until the end of the turn."
    c.long_jumps = true;
  };
  /** One attack a feature granted this turn (Flurry of Blows, War Priest). */
  const spendGranted = (c: EncounterCombatant, attack: string, t: EncounterCombatant): void => {
    onTurn(c, "attack");
    const granted = c.granted_attacks;
    if (!granted || granted.count === 0)
      refuse(message("refusal.no_granted_attacks_left", { name: c.name }));
    if (granted && !isGranted(granted.attack, attack))
      fail(message("refusal.granted_attacks_are", { attack: granted.attack }));
    if (granted?.run && t.position) {
      const run = chargedFeet([...(c.run ?? [])], spaceOf(ctx, c), t.position, spaceOf(ctx, t));
      if (run < granted.run)
        fail(message("refusal.needs_run", { name: c.name, feet: granted.run, target: t.name }));
    }
    if (granted && granted.count > 0) granted.count -= 1;
  };
  /** What an attack roll, or a saving throw it forces, does for `c`'s Rage: only against an enemy. */
  const extendRage = (c: EncounterCombatant, t: EncounterCombatant): void => {
    if (!alliesOf(e, c.id, t)) c.extended = true;
  };
  /** One use of a limited feature by the end of its key, spent by a yes to a decision. */
  const spendUse = (c: EncounterCombatant, id: string, kind: string): void => {
    const ref = characterRef(ctx, c);
    const { uses } = computePlaySheet(ref.build, ref.state, ctx.catalog).play;
    const use = uses.find((u) => u.key.endsWith(`:${id}`));
    if (use) play(c, { type: "use", key: use.key });
    notes.push(message("feature.used_on_roll", { name: c.name, feature: kind }));
  };
  /**
   * Empowered Strikes (Monk, SRD p. 51; our addition): "Whenever you deal damage with your Unarmed
   * Strike, it can deal your choice of Force damage or its normal damage type."
   */
  const withForce = (attacker: Combatant, attackName: string): Combatant => {
    if (attackName !== "Unarmed Strike" || !attacker.rules.includes("empowered_strikes"))
      fail(message("refusal.no_empowered_strikes", { name: attacker.name }));
    return withType(attacker, attackName, "force");
  };
  const withType = (attacker: Combatant, attackName: string, type: string): Combatant => {
    const attacks = attacker.attacks.map((a) =>
      a.name !== attackName
        ? a
        : {
            ...a,
            damage_type: type,
            damage_parts: a.damage_parts.map((p) =>
              p.type === a.damage_type ? { ...p, type } : p,
            ),
          },
    );
    return { ...attacker, attacks };
  };
  /** Tactical Mind / Peerless Skill on a check: expended only when the check succeeds (SRD p. 35). */
  const tacticalMind = (c: EncounterCombatant, check: CheckResult): void => {
    if (check.tactical_mind) spendUse(c, "second-wind", "tactical_mind");
    if (check.peerless_skill) spendUse(c, "bardic-inspiration", "peerless_skill");
    if (check.maneuver) subclasses.spendDie(c);
  };
  /**
   * Its own action is needed for something its additional one doesn't allow (Haste): what it did
   * with its own counts as the additional one, if that was enough for it.
   */
  const freeAction = (c: EncounterCombatant): void => {
    if (!c.used.action || !hasOwnAction(e, c)) return;
    c.extra_used = true;
    c.used.action = false;
    c.attacks_left = 0;
    delete c.first_action;
  };
  /** Who has just taken the Magic action, whichever way (SRD p. 185; our addition). */
  let magicBy: string | null = null;
  /** Brings back whoever casts from the space of its illusion (Invoke Duplicity; P53). */
  let comesHome: (() => void) | undefined;
  /** An action on its turn (or a Bonus Action, when a feature allows it: Cunning Action). */
  const takeAction = (c: EncounterCombatant, name: string, bonus?: boolean): void => {
    onTurn(c, name);
    canAct(c);
    if (name === "Magic" && lastingSays(e, c.id, "befuddled"))
      fail(message("refusal.befuddled", { name: c.name }));
    if (name === "Magic" && highest.deadened(c))
      fail(message("refusal.antimagic", { name: c.name }));
    if (name === "Magic" && !bonus) magicBy = c.id;
    if (releasing?.id === c.id) return; // the reaction, spent at the end
    const what = bonus ? "bonus_action" : "action";
    // Fleet Step (Open Hand, SRD p. 52): Step of the Wind's Dash, right after a Bonus Action.
    if (bonus && name === "Dash" && c.fleet) {
      delete c.fleet;
      return;
    }
    const does = name.toLowerCase();
    if (!bonus && c.used.action) {
      if (extraAction(e, c).includes(does)) {
        c.extra_used = true;
        return;
      }
      freeAction(c);
    }
    if (c.used[what]) refuse(message("refusal.economy_used_turn", { name: c.name, what }));
    c.used[what] = true;
    if (!bonus) c.first_action = does;
  };
  /** It stops being hidden (SRD "Hide"): its Invisible condition from hiding ends. */
  const unhide = (c: EncounterCombatant, why: Message): void => {
    if (c.hidden === null) return;
    c.hidden = null;
    const effect = e.effects.find((x) => x.target === c.id && x.label === "Hidden");
    if (effect) endEffect(effect, why);
    else notes.push(message("hide.ends", { name: c.name, why }));
  };
  const spellNamed = (name: string) =>
    Object.values(ctx.catalog.spells).find((x) => x.name === name);
  /** An ability check, noted: `check`, and the actions that are checks (Search, Study…). */
  const checkRoll = (
    c: EncounterCombatant,
    what: { skill: Skill } | { ability: Ability },
    dc: number | null,
    mode?: RollMode,
  ): CheckResult => {
    const skill = "skill" in what ? what.skill : null;
    const own = encounterCombatant(e, c.id, ctx);
    // Pass without Trace: +10 on Stealth checks for its caster's side within the aura.
    const hush =
      skill === "stealth"
        ? e.marks.find((m) => {
            const { conceals } =
              m.kind === "conceals"
                ? (spellNamed(m.label)?.mechanics ?? {})
                : ({} as { conceals?: undefined });
            const by = e.combatants.find((x) => x.id === m.by);
            if (!conceals || !by || by.side !== c.side) return false;
            return (by.id === c.id ? 0 : (feetBetween(by, c) ?? 0)) <= conceals.size;
          })
        : undefined;
    const bonus = hush ? (spellNamed(hush.label)?.mechanics?.conceals?.bonus ?? 0) : 0;
    const roller = hush
      ? {
          ...own,
          roll_dice: [
            ...(own.roll_dice ?? []),
            {
              label: hush.label,
              rolls: ["check" as const],
              abilities: [],
              dice: null,
              bonus,
              sign: 1 as const,
            },
          ],
        }
      : own;
    const check = rollAbilityCheck(roller, what, dc, {
      rng,
      decide,
      mode,
      modes: helpOnCheck(c, skill),
    });
    result = check;
    useInspiration(c, check.inspiration);
    tacticalMind(c, check);
    notes.push(
      message("check.result", {
        name: c.name,
        label: check.skill ? message(`skill.${check.skill as Skill}`) : abilityMsg(check.ability),
        total: check.total,
        dc: check.dc ?? "none",
        count: check.reasons.length,
        reasons: [...check.reason_messages],
        outcome: check.success === null ? "none" : check.success,
      }),
    );
    return check;
  };
  const bonusOf = (view: Combatant, skill: Skill): number =>
    view.skills[skill] ?? view.ability_checks[SKILL_ABILITY[skill]];
  /** Help on `c`'s next check with `skill`, used up by it. */
  const helpOnCheck = (c: EncounterCombatant, skill: string | null): ModeReason[] => {
    const help = skill ? e.helps.find((h) => h.on === c.id && h.skill === skill) : undefined;
    if (!help) return [];
    e.helps = e.helps.filter((h) => h !== help);
    return [modeReason("advantage", message("reason.help", { name: find(help.by).name }))];
  };

  /** The effects of the martial classes' own features (P21; our addition). */
  const martialFeature = (
    c: EncounterCombatant,
    t: EncounterCombatant,
    f: FeatureActionLine,
    to: GridPoint | undefined,
    level: number | undefined,
  ): void => {
    if (f.while_active) c.extended = true; // "Take a Bonus Action to extend your Rage" (SRD p. 28)
    if (f.restores) {
      const { key, up_to, for_slot, for_pact_slot, amount: fixed } = f.restores;
      const ref = characterRef(ctx, c);
      const use = computePlaySheet(ref.build, ref.state, ctx.catalog).play.uses.find(
        (u) => u.key === key,
      );
      const spent = use?.spent ?? 0;
      const amount =
        fixed != null
          ? Math.min(spent, fixed)
          : up_to === null
            ? spent
            : Math.min(spent, up_to - ((use?.max ?? 0) - spent));
      if (amount <= 0) fail(message("refusal.nothing_to_restore", { feature: f.name }));
      // Font of Inspiration (SRD p. 32), Wild Resurgence, Evergreen Wild Shape.
      if (for_slot && level === undefined)
        fail(message("refusal.slot_level_needed", { feature: f.name }));
      if (for_slot) play(c, { type: "spend_slot", level: level as number });
      if (for_pact_slot) play(c, { type: "spend_pact_slot" });
      play(c, { type: "restore_use", key, amount });
      notes.push(message("feature.restores", { name: c.name, amount, uses: use?.name ?? key }));
    }
    // Sorcery Points can bring back a use right as it is used (Sorcery Incarnate, Dragon Wings; P24).
    if (f.activates) applyTo(c, [{ type: "activate", key: f.activates }]);
    if (f.temp_hp) {
      const part = [{ dice: f.temp_hp.dice, bonus: f.temp_hp.bonus, type: "healing" }];
      const amount = Math.max(f.temp_hp.min, rollDamage(part, { rng }).total);
      applyTo(c, [{ type: "set_temp_hp", amount }]);
      notes.push(message("feature.temp_hp", { name: c.name, amount }));
    }
    if (f.doubles_jump) c.long_jumps = true;
    if (f.carries && t !== c) {
      const large = ["huge", "gargantuan"].includes(sizeOf(ctx, t) ?? "");
      if (large || !alliesOf(e, c.id, t))
        fail(message("refusal.cant_carry", { name: c.name, target: t.name }));
      c.carries = t.id;
    }
    if (f.steadies) c.steady = { advantage: true };
    if (f.vibrations) {
      // "You can have only one creature under the effect of this feature at a time."
      e.marks = e.marks.filter((m) => !(m.kind === "vibrations" && m.by === c.id));
      if (f.vibrations === "sets") {
        const mark = { kind: "vibrations" as const, label: f.name, by: c.id, on: t.id };
        e.marks.push({ ...mark, ends: null, damage: null });
        notes.push(message("mark.vibrations", { name: c.name, target: t.name }));
      }
    }
    if (f.teleports) {
      const at = to ?? fail(message("refusal.give_square_move_path"));
      const space = { ...c, position: { x: at.x, y: at.y } };
      const feet = feetApart(ctx, c, space) ?? 0;
      if (feet > f.teleports)
        refuse(message("refusal.move_more_feet_turn", { name: c.name, left: f.teleports }));
      occupy(c, { x: at.x, y: at.y });
      delete c.blinks;
      sweep();
    }
    if (f.vanishes) {
      applyTo(c, [{ type: "add_condition", condition: "invisible" }]);
      const label = MERGED;
      addEffects(c, ["invisible"], { source: c.id, label, concentration: false, ends: null });
    }
    // Nature's Veil (Ranger, SRD p. 59; our addition): "until the end of your next turn".
    if (f.veils) {
      applyTo(c, [{ type: "add_condition", condition: "invisible" }]);
      const ends = { at: "end" as const, of: c.id, count: 1, skip_current: current()?.id === c.id };
      addEffects(c, ["invisible"], { source: c.id, label: f.name, concentration: false, ends });
    }
    if (f.spreads_mark) spreadMark(c, t, f);
    if (f.shelters) shelter(c, f, to);
  };
  /**
   * Superior Hunter's Prey (SRD p. 61; our addition): "Once per turn when you deal damage to a
   * creature marked by your Hunter's Mark, you can also deal that spell's extra damage to a different
   * creature that you can see within 30 feet of the first creature."
   */
  const spreadMark = (c: EncounterCombatant, t: EncounterCombatant, f: FeatureActionLine): void => {
    const from = c.prey && e.combatants.find((x) => x.id === c.prey);
    const mark = e.marks.find(
      (m) => m.kind === "quarry" && m.by === c.id && m.label === "Hunter's Mark",
    );
    if (!from || !mark?.damage || c.riders_used.includes(f.key) || from.id === t.id) {
      fail(message("refusal.no_prey", { name: c.name }));
      return;
    }
    const d = feetApart(ctx, from, t);
    if (d !== null && d > 30) {
      const told = { other: t.name, d, feature: f.name, range: 30 };
      refuse(message("refusal.feet_away_out_range_3", told));
    }
    if (!canSee(e, ctx, c, t))
      refuse(message("refusal.cant_see_target", { name: c.name, target: t.name, what: f.name }));
    delete c.prey;
    c.riders_used.push(f.key);
    notes.push(
      message("feature.spreads_mark", { feature: f.name, target: t.name, label: mark.label }),
    );
    const damage = [{ dice: mark.damage.dice, bonus: 0, type: mark.damage.type }];
    const instances = rollDamage(damage, { rng }).parts.map((p) => ({
      amount: p.total,
      type: p.type,
    }));
    applyTo(t, [{ type: "damage", instances }]);
  };
  /** Nature's Sanctuary (Circle of the Land, SRD p. 46; our addition). */
  const shelter = (
    c: EncounterCombatant,
    f: FeatureActionLine,
    to: GridPoint | undefined,
  ): void => {
    const at = to ?? fail(message("refusal.give_square_move_path"));
    const { size, moves } = f.shelters as { size: number; moves: number };
    const range = f.range ?? 120;
    checkShelter(c, f.name, at, size, range);
    const ref = characterRef(ctx, c);
    const land = resolve(ref.build, ctx.catalog).sources.filter((x) => /#land=/.test(x.key));
    for (const old of e.zones.filter((z) => z.shelters && z.by === c.id))
      endZone(old, message("why.replaced"));
    e.zones.push({
      ...ZoneSchema.parse({
        id: `zone-${e.next_effect++}`,
        spell: "natures-sanctuary",
        label: f.name,
        by: c.id,
        area: { shape: "cube", size, width: 5 },
        point: { x: at.x, y: at.y },
        save: null,
        triggers: [],
        ends: { at: "start", of: c.id, count: 10, skip_current: false },
      }),
      shelters: { resistance: land.flatMap((x) => x.grants.resistances)[0] ?? null, moves, range },
    });
    notes.push(message("feature.shelters", { name: f.name, x: at.x, y: at.y }));
  };
  const checkShelter = (
    c: EncounterCombatant,
    name: string,
    at: GridPoint,
    size: number,
    range: number,
  ): void => {
    if (!c.position) return;
    const d = gridDistance(at, size / 5, c.position, spaceOf(ctx, c));
    if (d > range)
      refuse(message("refusal.feet_away_out_range_2", { x: at.x, y: at.y, d, spell: name }));
  };

  // Daze (Devious Strikes): moving, an action and a Bonus Action used on its turn, counted.
  const dazedNow = (x: EncounterCombatant) =>
    lastingSays(e, x.id, "move_or_action") ||
    e.marks.some((m) => m.kind === "dazed" && m.on === x.id && !m.ends?.skip_current) ||
    e.effects.some((y) => y.dazes && y.target === x.id && !shrugsOff(e, x.id, y.condition));
  /** Above 0 Hit Points, from the documents as they are (no sheet computed). */
  const standing = (x: EncounterCombatant): boolean => {
    if (x.defeated) return false;
    if (x.character === null) return (x.hp ?? 1) > 0;
    const state = ctx.characters?.[x.character]?.state;
    return !!state && !state.dead && state.hp.current !== 0;
  };
  const upBefore = new Set(e.combatants.filter(standing).map((x) => x.id));
  const turnOf = current()?.id ?? null;
  const windows = e.combatants.filter((x) => x.deflected !== null).map((x) => x.id);
  // The chance for Superior Hunter's Prey lasts until the next action, which can be the feature.
  if (action.type !== "feature") for (const x of e.combatants) delete x.prey;
  const usesBefore = turnOf ? turnUses(find(turnOf)) : 0;
  const spentBefore = new Map(
    e.combatants.map((x) => [x.id, { ...x.used, extra: x.extra_used === true }]),
  );
  const goesOn = turnOf ? (find(turnOf).granted_attacks?.count ?? 0) > 0 : false;
  /** Its action (or an additional one) and its Bonus Action, counted: Slow allows only one. */
  const actionsOf = (x: EncounterCombatant) =>
    Number(x.used.action || x.extra_used === true) + Number(x.used.bonus_action);
  const actionsBefore = turnOf ? actionsOf(find(turnOf)) : 0;
  // What limits it as the action begins counts, even if that action ends it (Dispel Magic on Slow).
  const limits = {
    dazed: !!turnOf && dazedNow(find(turnOf)),
    one: !!turnOf && lastingSays(e, turnOf, "action_or_bonus"),
    no_bonus: !!turnOf && lastingSays(e, turnOf, "no_bonus"),
  };
  const deadBefore = new Set(e.combatants.filter((x) => outOfFight(ctx, x)).map((x) => x.id));
  if (
    ["attack", "cast", "wield", "save_action", "strike", "feature", "legendary", "lift"].includes(
      action.type,
    )
  )
    damager = e.combatants.find((x) => "id" in action && x.id === action.id) ?? null;
  // A spell cast "immediately after hitting" comes before anything else its caster does.
  const doer = "id" in action ? e.combatants.find((x) => x.id === action.id) : undefined;
  // Gaseous Form: it "can't attack or cast spells", nor "manipulate objects" (P24).
  if (doer && lastingSays(e, doer.id, "vapor")) {
    const does = action.type === "ready" ? action.action : action;
    const idle = ACTIONS.has(action.type) && isMist(ctx, doer);
    if (idle || SOLID.has(does.type) || (does.type === "feature" && needsHands(doer, does.feature)))
      fail(message("refusal.vapor", { name: doer.name }));
  }
  // Who? (P38): someone forgotten can't be chosen by its allies, except to attack it.
  if (doer && HELPFUL.has(action.type) && !("area" in action && action.area)) {
    const { target, targets = [] } = action as { target?: string; targets?: readonly string[] };
    for (const id of new Set([...(target ? [target] : []), ...targets])) {
      const t = e.combatants.find((x) => x.id === id);
      if (t && t !== doer && alliesOf(e, t.id, doer) && lastingSays(e, t.id, "forgotten"))
        fail(message("refusal.forgotten", { name: doer.name, target: t.name }));
    }
  }
  if (doer?.last_hit && TOO_LATE.has(action.type)) {
    const rides =
      action.type === "cast" && lookup(ctx.catalog.spells, action.spell)?.mechanics?.after_hit;
    if (!rides) doer.last_hit = null;
  }
  switch (action.type) {
    case "add_monster": {
      const def =
        lookup(ctx.catalog.monsters, action.monster) ??
        fail(message("refusal.unknown_monster", { monster: action.monster }));
      const id = action.id ?? freeId(e, def.id);
      if (e.combatants.some((c) => c.id === id)) fail(message("refusal.already_encounter", { id }));
      let hp = action.hp ?? def.hit_points;
      if (action.roll_hp && action.hp === undefined && def.hit_dice) {
        hp = Math.max(1, roll(def.hit_dice, rng).total);
      }
      const numbered = id === def.id ? def.name : `${def.name} ${id.slice(def.id.length + 1)}`;
      const joining = combatant({
        id,
        name: action.name ?? numbered,
        monster: def.id,
        side: action.side,
        hp,
        // "The stalker has the Invisible condition" (our addition).
        conditions: def.traits.flatMap((t) => t.always_has ?? []),
        in_lair: action.in_lair ?? false,
        ...(traitWith(def, "under_snow") ? { snowed: true } : {}),
        ...(action.items?.length ? { items: action.items } : {}),
        auto_legendary_resistance: action.auto_legendary_resistance ?? true,
      });
      // Amulet of Health (our addition). Hit Points that were given are what it has.
      if (action.hp === undefined) hp += extraHitPoints(def, joining, ctx.catalog);
      joining.hp = hp;
      e.combatants.push(joining);
      notes.push(message("combatant.joins_hp", { name: action.name ?? numbered, hp }));
      break;
    }
    case "add_character": {
      const ref =
        ctx.characters?.[action.character] ??
        fail(message("refusal.no_character_given", { character: action.character }));
      const id = action.id ?? freeId(e, slugify(ref.build.name || action.character));
      if (e.combatants.some((c) => c.id === id)) fail(message("refusal.already_encounter", { id }));
      if (e.combatants.some((c) => c.character === action.character)) {
        fail(message("refusal.already_encounter_2", { character: action.character }));
      }
      const name = action.name ?? (ref.build.name || action.character);
      e.combatants.push(
        combatant({
          id,
          name,
          character: action.character,
          side: action.side ?? "party",
        }),
      );
      notes.push(message("combatant.joins", { name }));
      break;
    }
    case "store": {
      // Spell Storing (P32): cast on the guardian before the fight, so that it can cast it later.
      const c = find(action.id);
      const by = find(action.by);
      const spell = lookup(ctx.catalog.spells, action.spell);
      const most = defOf(ctx, c)?.traits.find((x) => x.stores !== undefined)?.stores;
      const lines = encounterCombatant(e, by.id, ctx).spellcasting;
      const own = spell && spellcastingFor(lines, spell);
      const knows =
        by.character !== null
          ? computePlaySheet(
              characterRef(ctx, by).build,
              characterRef(ctx, by).state,
              ctx.catalog,
            ).spells.some((x) => x.id === action.spell)
          : monsterSpells(monsterDef(ctx, by)).some((x) => x.spell === action.spell);
      if (!spell || !own || !knows || most === undefined || action.level > most || e.round > 0) {
        const told = { name: by.name, spell: spell?.name ?? action.spell, target: c.name };
        fail(message("refusal.cant_store", told));
      }
      const { ability, save_dc, attack_bonus, modifier } = own;
      const { level } = action;
      c.stored = { spell: spell.id, level, ability, save_dc, attack_bonus, modifier };
      rng.note?.({ kind: "changes", by: c.id, dice: [], what: "stores", label: spell.name });
      notes.push(message("monster.stores", { name: c.name, by: by.name, spell: spell.name }));
      break;
    }
    case "decide":
      return fail(message("refusal.there_no_decision_make"));
    case "remove": {
      const c = find(action.id);
      leave(c);
      notes.push(message("combatant.leaves", { name: c.name }));
      break;
    }
    case "roll_initiative": {
      // A creature that follows its caster shares the caster's Initiative: it doesn't roll.
      const ids =
        action.ids ??
        e.combatants.filter((c) => c.initiative === null && !followsCaster(e, c)).map((c) => c.id);
      const surprised = new Set(action.surprised ?? []);
      const groupRolls = new Map<string, number>();
      const tandem = subclasses.tandem(ids);
      for (const id of ids) {
        const c = find(id);
        const bonus = initiativeBonus(ctx, c) + subclasses.ambush(c) + (tandem.get(id) ?? 0);
        // SRD p. 13: "a group of identical creatures". Those on another side are another group.
        const key = action.group && c.monster ? `${c.side ?? ""}/${c.monster}` : null;
        let d20 = key !== null ? groupRolls.get(key) : undefined;
        if (d20 === undefined) {
          // Surprised: Disadvantage; conditions too (Invisible: Advantage, Incapacitated:
          // Disadvantage); features (Feral Instinct: Advantage).
          const view = encounterCombatant(e, c.id, ctx);
          const reasons: ModeReason[] = view.condition_rolls.initiative.map((x) =>
            modeReason(x.mode, message("reason.is", { name: c.name, condition: x.condition })),
          );
          if (view.advantages.includes("initiative")) {
            reasons.push(modeReason("advantage", message("reason.features", { name: c.name })));
          }
          reasons.push(...armorModes(view, "dex"));
          if (surprised.has(c.id)) {
            reasons.push(modeReason("disadvantage", message("reason.surprised")));
          }
          const before = reactBefore(
            { kind: "initiative", roller: view },
            message("roll.initiative"),
            decide,
          );
          const resolved = before.d20
            ? { mode: "normal" as const, reasons: [] }
            : resolveMode("normal", reasons);
          const rolled = d20Or(before.d20, resolved.mode, rng);
          d20 = rolled.d20;
          if (key !== null) groupRolls.set(key, d20);
          rng.note?.({
            kind: "initiative",
            by: c.id,
            dice: rolled.rolls,
            bonus,
            total: d20 + bonus,
            mode: resolved.mode,
            reasons: resolved.reasons,
            ...(rolled.replaced ? { replaced: rolled.replaced } : {}),
          });
        }
        c.initiative = d20 + bonus;
        notes.push(
          message("initiative.rolled", {
            name: c.name,
            total: c.initiative,
            d20,
            bonus: signedText(bonus),
          }),
        );
      }
      if (e.round > 0) reorder(e, ctx);
      break;
    }
    case "set_initiative": {
      find(action.id).initiative = action.value;
      if (e.round > 0) reorder(e, ctx);
      break;
    }
    case "set_order": {
      const everyone = e.combatants.map((c) => c.id);
      const same =
        action.ids.length === everyone.length && everyone.every((id) => action.ids.includes(id));
      if (!same) fail(message("refusal.set_order_needs_every_combatant"));
      const now = current()?.id;
      const byId = new Map(e.combatants.map((c) => [c.id, c]));
      // Only ties can be reordered: the Initiative counts must still go down.
      const counts = action.ids.map((id) => byId.get(id)?.initiative ?? null);
      for (let i = 1; i < counts.length; i++) {
        const [a, b] = [counts[i - 1], counts[i]];
        if (a != null && b != null && b > a)
          fail(message("refusal.set_order_reorder_tied_initiatives"));
      }
      e.order = [...action.ids];
      if (now) e.turn = e.order.indexOf(now);
      break;
    }
    case "start": {
      if (e.round > 0) fail(message("refusal.fight_already_started"));
      if (!e.combatants.length) fail(message("refusal.no_combatants"));
      const missing = e.combatants
        .filter((c) => c.initiative === null && !followsCaster(e, c))
        .map((c) => c.name);
      if (missing.length) fail(message("refusal.roll_initiative_first", { names: missing }));
      e.round = 1;
      e.order = [];
      reorder(e, ctx);
      for (const c of e.combatants) resetTurn(c);
      for (const c of e.combatants)
        if (c.position && traitWith(defOf(ctx, c), "stands_guard")) c.post = { ...c.position };
      // "two d20s rolled in advance" (Prescience; P38).
      for (const c of e.combatants) {
        const trait = traitWith(defOf(ctx, c), "foresees");
        if (!trait?.foresees) continue;
        c.foretold = Array.from({ length: trait.foresees }, () => rng.int(1, 20));
        rng.note?.({ kind: "foretold", by: c.id, dice: [...c.foretold], why: trait.name });
      }
      e.turn = 0;
      const first = skipToActive(e, ctx, notes, false);
      notes.push(message("turn.starts", { round: 1, name: first.name }));
      startTurn(first);
      break;
    }
    case "next_turn": {
      if (e.round === 0) fail(message("refusal.fight_hasnt_started"));
      const ending = currentCombatant(e);
      if (ending && !e.turn_over) endTurn(ending);
      if (action.phase === "end" && !e.turn_over && !(ending?.time_stop?.left ?? 0)) {
        e.turn_over = true;
        break;
      }
      delete e.turn_over;
      for (const x of e.combatants) delete x.legendary_owed;
      if (ending?.time_stop) {
        if (ending.time_stop.left > 0 && !outOfFight(ctx, ending)) {
          ending.time_stop.left -= 1;
          resetTurn(ending);
          notes.push(message("turn.starts", { round: e.round, name: ending.name }));
          rng.note?.({ kind: "turn", by: ending.id, dice: [] });
          startTurn(ending);
          break;
        }
        delete ending.time_stop;
        notes.push(message("spell.time_goes_on", { name: ending.name }));
      }
      const from = [...e.order.slice(e.turn + 1), ...e.order.slice(0, e.turn + 1)];
      const next = skipToActive(e, ctx, notes, true);
      bringBackFrom(from.slice(0, from.indexOf(next.id)));
      notes.push(message("turn.starts", { round: e.round, name: next.name }));
      rng.note?.({ kind: "turn", by: next.id, dice: [] });
      startTurn(next);
      break;
    }
    case "end": {
      if (e.round === 0) fail(message("refusal.fight_hasnt_started"));
      e.round = 0;
      e.turn = 0;
      e.order = [];
      delete e.turn_over;
      for (const c of e.combatants) resetTurn(c);
      notes.push(message("fight.ends"));
      break;
    }
    case "use": {
      const c = find(action.id);
      if (action.what === "reaction") {
        if (e.round === 0) fail(message("refusal.fight_hasnt_started"));
      } else onTurn(c, "act");
      canAct(c);
      if (action.what === "action") freeAction(c);
      if (c.used[action.what]) {
        fail(
          action.what === "reaction"
            ? message("refusal.reaction_used", { name: c.name })
            : message("refusal.economy_used_turn", { name: c.name, what: action.what }),
        );
      }
      c.used[action.what] = true;
      // A Bonus Action extends Rage.
      if (action.what === "bonus_action") c.extended = true;
      break;
    }
    case "move": {
      const c = find(action.id);
      if (e.round === 0) {
        // Exploring: no turns and no limit; the engine says how many turns of Speed it takes.
        if (c.defeated) fail(message("refusal.defeated", { name: c.name }));
        const speed = speedOf(ctx, c, e);
        if (speed === 0) refuse(message("refusal.cant_move_speed", { name: c.name }));
        if (!action.to && !action.path) {
          notes.push(
            exploreNote(c, action.feet ?? fail(message("refusal.give_feet_moved_square")), speed),
          );
          break;
        }
        const from = c.position ?? fail(message("refusal.no_position_place", { name: c.name }));
        const planned = planMove(e, ctx, c, action, { left: explorationBudget(from, action) });
        let walked = 0;
        for (const [i, square] of planned.path.entries()) {
          const last = i === planned.path.length - 1;
          if (last) occupy(c, square);
          else putAt(c, square);
          walked += planned.steps[i] ?? 5;
          const found = notice(c);
          // Noticing stops it here (when the square is free); `halt` holds everyone else.
          if (found.length && !last && !spaceTaken(c, square)) {
            notes.push(message("move.stops", { name: c.name, x: square.x, y: square.y }));
            break;
          }
        }
        notes.push(exploreNote(c, walked, speed));
        break;
      }
      const extra = action.extra ?? null;
      const apart = action.apart ?? null;
      if (extra === null && apart === null) onTurn(c, "move");
      if (c.defeated) fail(message("refusal.defeated", { name: c.name }));
      // Moving on from a High Jump starts on the ground again.
      if (c.leap?.up && !action.path?.[0]?.jump) land(c);
      const dragged = (action.drags ?? []).map((id) => {
        const x = find(id);
        const holds = (h: EncounterEffect) =>
          h.condition === "grappled" &&
          h.target === id &&
          h.source === c.id &&
          (h.range ?? 0) < 1000;
        if (!e.effects.some(holds))
          fail(message("refusal.not_grappling", { name: c.name, target: x.name }));
        return x;
      });
      // Heightened Focus's Step of the Wind: "You move the creature with you until the end of your
      // turn. The creature's movement doesn't provoke Opportunity Attacks" (SRD p. 51; ours).
      const carried = c.carries ? e.combatants.find((x) => x.id === c.carries) : undefined;
      if (carried?.position && !outOfFight(ctx, carried)) dragged.push(carried);
      // Its readied move is taken now. A legendary action's is another one (P33).
      if (apart !== null && !c.legendary_owed) c.readied = null;
      const from = c.position;
      if ((action.to || action.path) && !from)
        fail(message("refusal.no_position_place", { name: c.name }));
      if (action.to && action.path) fail(message("refusal.give_square_move_path"));
      // A readied move: up to its Speed, apart from its own turn's movement.
      const released = releasing?.id === c.id || extra !== null || apart !== null;
      const own = speedOf(ctx, c, e);
      const budget =
        extra !== null ? Math.min(extra, own) : released ? own : own + c.extra_movement;
      const spent = released ? (apart ?? 0) : c.moved;
      const left = Math.max(0, budget - spent);
      const planned =
        from && (action.to || action.path)
          ? planMove(e, ctx, c, action, released ? { left, fresh: true, spent } : {})
          : null;
      const path = planned?.path ?? null;
      const steps = planned?.steps ?? [];
      const feet =
        action.feet ??
        (path ? steps.reduce((a, b) => a + b, 0) : fail(message("refusal.give_feet_moved_square")));
      if (planned && extra === null ? planned.over : spent + feet > budget) {
        refuse(message("refusal.move_more_feet_turn", { name: c.name, left }));
      }
      if (!path) {
        if (!released) c.moved += feet;
        break;
      }
      // Square by square: zones entered on the way, and damage for moving in some (Spike Growth);
      // leaving an enemy's reach, at the step it happens.
      const reachOf = new Map(
        e.combatants
          .filter((x) => x.id !== c.id && !x.defeated && !alliesOf(e, x.id, c) && x.position)
          .map((x) => [x, meleeReach(ctx, e, x)] as const),
      );
      const inReach = (x: EncounterCombatant, reach: number | null) => {
        const d = feetBetween(c, x);
        return reach !== null && d !== null && d <= reach && !groundBetween(c, x, d);
      };
      const wasIn = new Map([...reachOf].map(([x, reach]) => [x, inReach(x, reach)]));
      const leftReach: EncounterCombatant[] = [];
      const crawls = conditionsOf(ctx, c).has("prone");
      let wet = 0;
      let zonesBefore = zoneOccupants();
      const leapt = path.some((square) => square.bound);
      const zoneSteps = new Map<string, number>();
      const dragSteps = new Map(dragged.map((x) => [x, new Map<string, number>()]));
      let walked = 0;
      for (const [i, square] of path.entries()) {
        const at = { ...(c.position as GridPoint), altitude: c.altitude };
        if (!square.jump && c.leap?.from) {
          touchDown(c);
          zonesBefore = zoneOccupants();
          if (outOfFight(ctx, c) || conditionsOf(ctx, c).has("prone")) {
            notes.push(message("move.stops", { name: c.name, x: at.x, y: at.y }));
            break;
          }
        }
        // Easily Stopped (P38): it "can't roll through Difficult Terrain", so its roll starts anew.
        const stopped = (steps[i] ?? 5) > 5 && !!traitWith(defOf(ctx, c), "easily_stopped");
        c.run = stopped
          ? [{ x: square.x, y: square.y }]
          : [...(c.run ?? [{ x: at.x, y: at.y }]), { x: square.x, y: square.y }];
        const last = i === path.length - 1 && !action.onward;
        // Those it drags make room before anyone looks whether it can stop there.
        if (last && !dragged.length) occupy(c, square);
        else putAt(c, square);
        c.leap = planned?.leaps[i];
        entersSpaces(c, at);
        if (!c.altitude && groundUnder(ctx, c)?.water) wet += 1;
        touchImages(c);
        for (const x of dragged) {
          if (!follow(x, c, at)) continue;
          const steps = dragSteps.get(x) as Map<string, number>;
          for (const z of e.zones) {
            if (z.triggers.includes("move") && inZoneNow(z, zoneSquares(z), x))
              steps.set(z.id, (steps.get(z.id) ?? 0) + 1);
          }
        }
        if (last && dragged.length) occupy(c, square);
        walked += steps[i] ?? 5;
        for (const [x, reach] of reachOf) {
          const now = inReach(x, reach);
          const flies = planned?.kinds[i] === "fly";
          if (
            extra === null &&
            wasIn.get(x) &&
            !now &&
            !leftReach.includes(x) &&
            provokes(c, flies)
          )
            leftReach.push(x);
          wasIn.set(x, now);
        }
        for (const z of e.zones) {
          if (z.triggers.includes("move") && inZoneNow(z, zoneSquares(z), c)) {
            zoneSteps.set(z.id, (zoneSteps.get(z.id) ?? 0) + 1);
          }
        }
        zoneEntries(zonesBefore, c.id);
        zonesBefore = zoneOccupants();
        subclasses.passes(c);
        // Held on the way (Web), out of the fight, or knocked Prone (Grease), so that it could only
        // crawl on or get up (p. 186): it stops there, with the movement it has left.
        const fell = !crawls && conditionsOf(ctx, c).has("prone");
        if (i < path.length - 1 && (fell || outOfFight(ctx, c) || !canMove(ctx, c, e))) {
          notes.push(message("move.stops", { name: c.name, x: square.x, y: square.y }));
          break;
        }
      }
      if (!released) c.moved += walked;
      if (walked && traitWith(defOf(ctx, c), "under_snow")) c.snowed = true;
      if (leapt) c.bounded = true;
      zoneMoveDamage(c, zoneSteps);
      for (const [x, steps] of dragSteps) zoneMoveDamage(x, steps);
      // Water Susceptibility: "for every 5 feet the elemental moves in water".
      const susceptible = traitWith(defOf(ctx, c), "harmed_by_water");
      if (susceptible && wet) {
        const { dice, type } = susceptible.harmed_by_water;
        const { count, sides } = parseDiceExpression(dice);
        traitDamage(c, susceptible.name, { dice: `${count * wet}d${sides}`, type });
      }
      for (const x of dragged) notes.push(message("move.drags", { name: c.name, target: x.name }));
      if (!action.onward && !c.leap?.up) touchDown(c);
      // Enemies whose reach it left can make an Opportunity Attack (not after Disengage).
      for (const x of reachOf.keys()) {
        if (leftReach.includes(x) && !c.disengaged && !x.used.reaction) {
          notes.push(message("move.leaves_reach", { name: c.name, enemy: x.name }));
        }
      }
      notice(c);
      break;
    }
    case "set_terrain": {
      const keys = new Set(action.squares.map(squareKey));
      const others = (list: readonly GridPoint[]) => list.filter((p) => !keys.has(squareKey(p)));
      e.map.difficult = others(e.map.difficult);
      e.map.blocked = others(e.map.blocked);
      if (action.kind !== "clear") {
        e.map[action.kind].push(...action.squares.map((p) => ({ x: p.x, y: p.y })));
      }
      notes.push(message("map.terrain", { count: action.squares.length, kind: action.kind }));
      break;
    }
    case "add_wall":
    case "remove_wall": {
      const { from, to } = action;
      if (from.x === to.x && from.y === to.y) fail(message("refusal.wall_goes_one_corner"));
      const same = (w: { from: GridPoint; to: GridPoint }) =>
        (squareKey(w.from) === squareKey(from) && squareKey(w.to) === squareKey(to)) ||
        (squareKey(w.from) === squareKey(to) && squareKey(w.to) === squareKey(from));
      if (action.type === "add_wall") {
        if (e.map.walls.some(same)) fail(message("refusal.wall_already_there"));
        e.map.walls.push({ from: { ...from }, to: { ...to } });
        notes.push(message("map.wall_added", { x1: from.x, y1: from.y, x2: to.x, y2: to.y }));
      } else {
        if (!e.map.walls.some(same))
          fail(message("refusal.no_wall", { x: from.x, y: from.y, x2: to.x, y2: to.y }));
        e.map.walls = e.map.walls.filter((w) => !same(w));
        notes.push(message("map.wall_removed", { x1: from.x, y1: from.y, x2: to.x, y2: to.y }));
      }
      break;
    }
    case "place": {
      const c = find(action.id);
      occupy(c, { x: action.x, y: action.y, altitude: action.altitude });
      notice(c);
      break;
    }
    case "add_point": {
      const p: PointOfInterest = {
        id: `poi${e.next_point++}`,
        at: { x: action.at.x, y: action.at.y },
        title: action.title,
        kind: action.kind ?? "detail",
        text: action.text ?? "",
        notes: action.notes ?? "",
        revealed: action.revealed ?? false,
        dc: action.dc ?? null,
        within: action.within ?? 30,
        noticed_by: [],
      };
      e.points.push(p);
      // A hidden point's title stays the GM's: the log is everyone's.
      notes.push(
        p.revealed ? message("poi.placed", { title: p.title }) : message("poi.placed_hidden"),
      );
      noticeAll();
      break;
    }
    case "update_point": {
      const p = point(action.id);
      const { type: _, id: __, ...changes } = action;
      const wasRevealed = p.revealed;
      Object.assign(p, structuredClone(changes));
      if (p.revealed && !wasRevealed) {
        notes.push(message("poi.revealed", { title: p.title }));
      } else if (!p.revealed && wasRevealed) {
        p.noticed_by = [];
        notes.push(message("poi.hidden"));
      }
      noticeAll();
      break;
    }
    case "remove_point": {
      point(action.id);
      e.points = e.points.filter((p) => p.id !== action.id);
      notes.push(message("poi.removed"));
      break;
    }
    case "set_exploration": {
      if (action.pace) {
        e.pace = action.pace;
        notes.push(message("explore.pace", { pace: action.pace }));
      }
      noticeAll();
      break;
    }
    case "dash": {
      const c = find(action.id);
      // A rider goes no faster on its own legs: the steed is what dashes.
      if (c.rides) fail(message("refusal.steed_moves", { name: c.name }));
      takeAction(c, "Dash", action.bonus_action);
      // "If you have a special speed … you can use that speed instead of your Speed".
      const speed = speedOf(ctx, c, e, action.speed);
      const kind = action.speed ?? "walk";
      if (settings.dash === "own" && kind !== "walk") {
        const plain = Math.min(speed, speedOf(ctx, c, e));
        c.extra_movement += plain;
        const more = (c.extra_special?.[kind] ?? 0) + speed - plain;
        c.extra_special = { ...c.extra_special, [kind]: more };
      } else c.extra_movement += speed;
      if (action.bonus_action) stoops(c);
      notes.push(
        message("action.dash", {
          name: c.name,
          feet: Math.max(0, speed + c.extra_movement - c.moved),
        }),
      );
      break;
    }
    case "steed": {
      const c = find(action.id);
      onTurn(c, "act");
      canAct(c);
      const steed = steedOf(c);
      const vars = steed.summon?.vars ?? {};
      const type = creatureTypeOf(ctx, steed).toLowerCase();
      const spend = (what: "action" | "bonus_action", kind?: string): void => {
        if (kind && type !== kind) fail(message("refusal.steed_cant", { name: steed.name }));
        if (steed.used[what])
          refuse(message("refusal.economy_used_turn", { name: steed.name, what }));
        // "Recharges after a Long Rest".
        if (kind) spendDaily(steed, action.does, 1, action.does);
        steed.used[what] = true;
      };
      // "it has only three action options during that turn: Dash, Disengage, and Dodge" (p. 16).
      if (action.does === "dash") {
        spend("action");
        const speed = speedOf(ctx, c, e);
        c.extra_movement += speed;
        const feet = Math.max(0, speed + c.extra_movement - c.moved);
        notes.push(message("action.dash", { name: steed.name, feet }));
      } else if (action.does === "disengage") {
        spend("action");
        c.disengaged = true;
        steed.disengaged = true;
        notes.push(message("action.disengage", { name: steed.name }));
      } else if (action.does === "dodge") {
        spend("action");
        steed.dodging = true;
        notes.push(message("action.dodge", { name: steed.name }));
      } else if (action.does === "healing_touch") {
        // "One creature within 5 feet of the steed regains … 2d8 plus the spell's level."
        const t = find(action.target ?? c.id);
        const d = t === c || t === steed ? 0 : checkedFeet(steed, t);
        if (d !== null && d > 5) {
          const told = { other: t.name, d, feature: "Healing Touch", range: 5 };
          refuse(message("refusal.feet_away_out_range_3", told));
        }
        spend("bonus_action", "celestial");
        const bonus = Number(vars.spell_level ?? 2);
        const amount = healing(t, [{ dice: "2d8", bonus, type: "healing" }]);
        mends(t, amount);
        notes.push(message("feature.heals", { name: t.name, amount }));
      } else if (action.does === "fey_step") {
        // "The steed teleports, along with its rider, to an unoccupied space … up to 60 feet away".
        const step = { name: "Fey Step", mechanics: { teleports: 60 } } as unknown as SpellDef;
        checkTeleport(c, step, action.to);
        spend("bonus_action", "fey");
        teleport(c, action.to as AirPoint);
      } else {
        const t = find(action.target ?? "");
        const d = checkedFeet(steed, t);
        if (d !== null && d > 60) {
          const told = { other: t.name, d, feature: "Fell Glare", range: 60 };
          refuse(message("refusal.feet_away_out_range_3", told));
        }
        if (!canSee(e, ctx, steed, t)) {
          const told = { name: steed.name, target: t.name, what: "Fell Glare" };
          refuse(message("refusal.cant_see_target", told));
        }
        spend("bonus_action", "fiend");
        const view = guarded(steed, t, encounterCombatant(e, t.id, ctx));
        const save = rollSavingThrow(view, "wis", Number(vars.spell_dc ?? 10), {
          rng,
          decide,
          why: "Fell Glare",
          against: ["frightened"],
        });
        result = save;
        spendLegendaryResistance(t, save);
        const told = { name: t.name, label: "Fell Glare", save: saveText(save) };
        notes.push(message("effect.repeat_save", told));
        if (!save.success && !view.condition_immunities.includes("frightened")) {
          applyTo(t, [{ type: "add_condition", condition: "frightened" }]);
          const ends = { at: "end" as const, of: c.id, count: 1, skip_current: true };
          const what = { source: steed.id, label: "Fell Glare", concentration: false, ends };
          addEffects(t, ["frightened"], what);
        }
      }
      break;
    }
    case "invoke": {
      // Dispel Evil and Good (p. 124): a Magic action that ends the spell early.
      const c = find(action.id);
      const t = find(action.target);
      const spell =
        lookup(ctx.catalog.spells, action.spell) ??
        fail(message("refusal.unknown_spell", { spell: action.spell }));
      const { invokes } = spell.mechanics ?? {};
      if (!invokes?.uses.includes(action.use) || concentrationOf(c) !== spell.name) {
        fail(message("refusal.nothing_to_invoke", { name: c.name, spell: spell.name }));
      }
      const kin = (x: EncounterCombatant | undefined) =>
        !!x && invokes.types.some((y) => y.toLowerCase() === creatureTypeOf(ctx, x).toLowerCase());
      const d = t === c ? 0 : checkedFeet(c, t);
      if (d !== null && d > 5) {
        const told = { other: t.name, d, feature: spell.name, range: 5 };
        refuse(message("refusal.feet_away_out_range_3", told));
      }
      const holds = e.effects.filter(
        (x) =>
          x.target === t.id &&
          ["charmed", "frightened"].includes(x.condition) &&
          kin(e.combatants.find((y) => y.id === x.source)),
      );
      if (action.use === "break_enchantment" ? !holds.length : !kin(t)) {
        fail(message("refusal.nothing_to_invoke", { name: c.name, spell: spell.name }));
      }
      if (action.use === "dismissal" && !canSee(e, ctx, c, t)) {
        const told = { name: c.name, target: t.name, what: spell.name };
        refuse(message("refusal.cant_see_target", told));
      }
      onTurn(c, "act");
      canAct(c);
      if (c.surged) fail(message("refusal.action_surge_additional_action"));
      takeAction(c, spell.name);
      magicBy = c.id;
      const dc = spellDc(c, spell);
      endSpell(c.id, spell.name);
      if (action.use === "break_enchantment") {
        for (const x of holds) endEffect(x, message("why.restored", { spell: spell.name }));
      } else {
        const view = guardedFromSpell(c, t, encounterCombatant(e, t.id, ctx));
        const save = rollSavingThrow(view, "cha", dc, { rng, decide, why: spell.name });
        result = save;
        spendLegendaryResistance(t, save);
        const told = { name: t.name, label: spell.name, save: saveText(save) };
        notes.push(message("effect.repeat_save", told));
        if (!save.success) goneForGood(t, spell.name);
      }
      break;
    }
    case "shift": {
      const c = find(action.id);
      if (action.form === null && shapeOf(c)?.source === "animal-shapes") {
        // Animal Shapes (p. 108): "or until the target ends it as a Bonus Action".
        canAct(c);
        takeAction(c, "Animal Shapes", true);
        leaveForm(c, "animal-shapes", message("why.leaves_form"));
        break;
      }
      if (c.character === null) fail(message("refusal.no_class_features", { name: c.name }));
      const ref = characterRef(ctx, c);
      const { wild_shape: wild } = computePlaySheet(ref.build, ref.state, ctx.catalog);
      if (!wild) return fail(message("refusal.no_wild_shape", { name: c.name }));
      // "You can also leave the form early as a Bonus Action."
      if (action.form === null && !ref.state.shape) {
        fail(message("refusal.in_own_form", { name: c.name }));
      }
      if (action.form !== null && !wild.forms.includes(action.form)) {
        fail(message("refusal.unknown_form", { name: c.name, form: action.form }));
      }
      takeAction(c, "Wild Shape", true);
      if (action.form === null) {
        leaveForm(c, "wild-shape", message("why.leaves_form"));
        break;
      }
      play(c, { type: "use", key: wild.uses });
      if (!takeForm(c, action.form, "wild-shape", "Wild Shape")) {
        const form = lookup(ctx.catalog.monsters, action.form)?.name ?? action.form;
        fail(message("refusal.no_room_for_form", { name: c.name, form }));
      }
      break;
    }
    case "land":
      land(find(action.id));
      break;
    case "disengage": {
      const c = find(action.id);
      takeAction(c, "Disengage", action.bonus_action);
      c.disengaged = true;
      if (action.bonus_action) stoops(c);
      notes.push(message("action.disengage", { name: c.name }));
      break;
    }
    case "dodge": {
      const c = find(action.id);
      takeAction(c, "Dodge", action.bonus_action);
      c.dodging = true;
      notes.push(message("action.dodge", { name: c.name }));
      break;
    }
    case "help": {
      const c = find(action.id);
      const t = find(action.target);
      if (t.id === c.id) fail(message("refusal.cant_help_itself", { name: c.name }));
      if (action.stabilize) {
        // SRD p. 18: "You can take the Help action to try to stabilize a creature with 0 Hit
        // Points, which requires a successful DC 10 Wisdom (Medicine) check."
        if (!dying(t)) fail(message("refusal.not_at_zero", { name: t.name }));
        takeAction(c, "Help");
        if (checkRoll(c, { skill: "medicine" }, 10).success) {
          applyTo(t, [{ type: "stabilize" }]);
          notes.push(message("spell.stabilizes", { name: t.name }));
        }
        break;
      }
      if (action.skill) {
        if (!alliesOf(e, c.id, t))
          fail(message("refusal.isnt_ally", { target: t.name, name: c.name }));
        if (!proficientIn(ctx, c, action.skill)) {
          fail(
            message("refusal.isnt_proficient_help_assists", { name: c.name, skill: action.skill }),
          );
        }
      } else {
        if (c.side && c.side === t.side)
          fail(message("refusal.side", { target: t.name, name: c.name }));
        // "You momentarily distract an enemy within 5 feet of you."
        const d = checkedFeet(c, t);
        if (d !== null && d > 5)
          refuse(message("refusal.feet_away_help_distracts", { target: t.name, d }));
      }
      takeAction(c, "Help", action.bonus_action);
      e.helps.push({ by: c.id, on: t.id, skill: action.skill ?? null });
      notes.push(
        action.skill
          ? message("action.help_check", {
              name: c.name,
              target: t.name,
              skill: message(`skill.${action.skill}`),
            })
          : message("action.help_attack", { name: c.name, target: t.name }),
      );
      break;
    }
    case "unarmed": {
      const c = find(action.id);
      canAct(c);
      const t = find(action.target);
      if (!alliesOf(e, t.id, c) && indifferent(c)) {
        fail(message("refusal.indifferent", { name: c.name, target: t.name }));
      }
      if (action.option === "shove" && !action.shove)
        fail(message("refusal.shove_pushes_knocks_prone"));
      const user = encounterCombatant(e, c.id, ctx);
      const target = warded(c.id, t, encounterCombatant(e, t.id, ctx));
      // "possible only if the target is no more than one size larger than you"
      const sizes = ["tiny", "small", "medium", "large", "huge", "gargantuan"];
      const [mine, theirs] = [sizes.indexOf(user.size ?? ""), sizes.indexOf(target.size ?? "")];
      if (mine >= 0 && theirs > mine + 1) {
        fail(message("refusal.too_large", { target: t.name, name: c.name, option: action.option }));
      }
      const d = checkedFeet(c, t);
      if (d !== null && d > 5)
        refuse(message("refusal.feet_away_unarmed_strike", { target: t.name, d }));
      reachThrough(c, t);
      if (action.granted) spendGranted(c, "Unarmed Strike", t);
      else spendAttack(c, action.reaction);
      extendRage(c, t); // "Force an enemy to make a saving throw"
      // Dexterous Attacks: "you can use your Dexterity modifier instead of your Strength modifier
      // to determine the save DC" of a Monk's Grapple or Shove (SRD p. 50; our addition).
      const own = user.attacks.find((a) => a.name === "Unarmed Strike")?.ability ?? "str";
      const strong = Math.max(user.modifiers.str, user.modifiers[own]);
      const dc = 8 + strong + user.proficiency_bonus;
      // The target chooses Strength or Dexterity: by default, its better bonus.
      const ability =
        action.save ?? likelierSave(target, "str", "dex");
      const avoids = action.option === "grapple" ? "grappled" : "prone";
      const against = action.shove === "push" ? ["moved"] : [avoids];
      const save = rollSavingThrow(target, ability, dc, { rng, decide, against });
      result = save;
      notes.push(
        message("unarmed.save", {
          name: c.name,
          option: action.option,
          target: t.name,
          success: save.success,
          ability: abilityMsg(ability),
          save: saveText(save),
        }),
      );
      spendLegendaryResistance(t, save);
      sticks(c, t); // it touched it, whether or not that worked
      if (save.success) break;
      if (action.option === "grapple") {
        applyTo(t, [{ type: "add_condition", condition: "grappled" }]);
        addEffects(t, ["grappled"], {
          source: c.id,
          label: "Grapple",
          concentration: false,
          ends: null,
          escape_dc: dc,
          range: 5, // "a target within 5 feet of you", whatever weapon it holds
        });
        if (conditionsOf(ctx, t).has("grappled")) {
          notes.push(message("unarmed.grappled", { target: t.name, name: c.name, dc }));
        }
      } else if (action.shove === "prone") {
        applyTo(t, [{ type: "add_condition", condition: "prone" }]);
      } else if (displace(t, c, 5) === null) {
        notes.push(message("unarmed.pushed", { target: t.name, name: c.name }));
      }
      break;
    }
    case "escape": {
      const c = find(action.id);
      if (action.slip) {
        // Freedom of Movement (p. 134): "The target can also spend 5 feet of movement to
        // automatically escape from nonmagical restraints, such as manacles or a creature that is
        // Grappling it."
        onTurn(c, "move");
        const free = modifiersOn(e, c.id).some(({ modifier: m }) => m.slips_free);
        const holds = e.effects.filter(
          (x) =>
            x.target === c.id &&
            x.escape_dc !== null &&
            ["grappled", "restrained"].includes(x.condition) &&
            !Object.values(ctx.catalog.spells).some((y) => y.name === x.label),
        );
        if (!free || !holds.length)
          fail(message("refusal.no_grapple_hold_escape", { name: c.name }));
        for (const x of holds) endEffect(x, message("why.escaped"));
        const own = speedOf(ctx, c, e) + c.extra_movement;
        if (own - c.moved < 5) {
          const left = Math.max(0, own - c.moved);
          refuse(message("refusal.move_more_feet_turn", { name: c.name, left }));
        }
        c.moved += 5;
        break;
      }
      const held = action.target ? find(action.target) : c;
      const holds = e.effects.filter(
        (x) =>
          x.target === held.id &&
          x.escape_dc !== null &&
          (held === c || x.escape_by_others === true),
      );
      // "a creature within reach of it can take an action" (Ensnaring Strike)
      const gap = held === c ? 0 : checkedFeet(c, held);
      const reach = held === c ? 0 : (meleeReach(ctx, e, c) ?? 5);
      if (gap !== null && gap > reach) {
        const how = { target: held.name, distance: gap, attack: "freeing it", reach };
        refuse(message("refusal.feet_away_out_reach", how));
      }
      const hold = action.effect
        ? (holds.find((x) => x.id === action.effect) ??
          fail(message("refusal.isnt_grapple_hold", { effect: action.effect, name: c.name })))
        : holds.length === 1
          ? (holds[0] as EncounterEffect)
          : holds.length
            ? fail(message("refusal.choose_escape", { ids: holds.map((x) => x.id) }))
            : fail(message("refusal.no_grapple_hold_escape", { name: c.name }));
      if (action.skill && hold.escape_skill && action.skill !== hold.escape_skill) {
        fail(
          message("refusal.escape_skill", {
            label: hold.label,
            skill: message(`skill.${hold.escape_skill}`),
          }),
        );
      }
      takeAction(c, "escape");
      const me = encounterCombatant(e, c.id, ctx);
      const bonus = (skill: "athletics" | "acrobatics") =>
        me.skills[skill] ?? me.ability_checks[skill === "athletics" ? "str" : "dex"];
      const skill =
        hold.escape_skill ??
        action.skill ??
        (bonus("acrobatics") > bonus("athletics") ? "acrobatics" : "athletics");
      const stuck = hold.escape_hard
        ? [
            modeReason(
              "disadvantage",
              message("reason.trait", { name: held.name, trait: hold.label }),
            ),
          ]
        : [];
      const check = rollAbilityCheck(me, { skill }, hold.escape_dc, {
        rng,
        decide,
        modes: [...helpOnCheck(c, skill), ...stuck],
      });
      result = check;
      useInspiration(c, check.inspiration);
      tacticalMind(c, check);
      const condition = lookup(ctx.catalog.conditions, hold.condition)?.name ?? hold.condition;
      notes.push(
        message("escape.result", {
          name: c.name,
          skill: message(`skill.${skill}`),
          total: check.total,
          dc: hold.escape_dc ?? "none",
          count: check.reasons.length,
          reasons: [...check.reason_messages],
          success: check.success === true,
          condition,
        }),
      );
      if (check.success) endEffect(hold, message(held === c ? "why.escaped" : "why.freed"));
      break;
    }
    case "wake": {
      const c = find(action.id);
      const t = find(action.target);
      const asleep = e.effects.filter((x) => x.target === t.id && x.wakes);
      if (t === c || !asleep.length) fail(message("refusal.nothing_to_wake", { name: t.name }));
      const d = checkedFeet(c, t);
      if (d !== null && d > 5) refuse(message("refusal.feet_away_touch", { target: t.name, d }));
      takeAction(c, "shake awake");
      const label = asleep[0]?.label ?? "";
      notes.push(message("effect.waked", { name: c.name, target: t.name, label }));
      for (const x of asleep) endEffect(x, message("why.shaken"));
      break;
    }
    case "undo": {
      const c = find(action.id);
      const t = action.target ? find(action.target) : c;
      const x = e.effects.find((y) => y.id === action.effect && y.target === t.id && y.undo);
      if (!x?.undo || (x.undo.by === "target" && t !== c) || (x.undo.by === "others" && t === c))
        return fail(message("refusal.no_such_effect", { effect: action.effect }));
      const d = t === c ? null : checkedFeet(c, t);
      if (d !== null && d > 5) refuse(message("refusal.feet_away_touch", { target: t.name, d }));
      takeAction(c, "undo");
      const { prone, or } = x.undo;
      let { skill, dc } = x.undo;
      const me = encounterCombatant(e, c.id, ctx);
      // Manacles (SRD p. 98; P38): the lock with Sleight of Hand, or bursting them.
      if (or && skill && dc && bonusOf(me, or.skill) - or.dc > bonusOf(me, skill) - dc)
        ({ skill, dc } = or);
      if (skill && dc) {
        const check = rollAbilityCheck(me, { skill }, dc, {
          rng,
          decide,
          modes: helpOnCheck(c, skill),
        });
        result = check;
        useInspiration(c, check.inspiration);
        tacticalMind(c, check);
        if (!check.success) {
          const told = { name: c.name, label: x.label, check: `${check.total} vs DC ${dc}` };
          notes.push(message("monster.not_undone", told));
          break;
        }
      }
      if (prone) applyTo(t, [{ type: "add_condition", condition: "prone" }]);
      notes.push(message("monster.undoes", { name: c.name, target: t.name, label: x.label }));
      endEffect(x, message("why.undone"));
      break;
    }
    case "weak_spot": {
      const c = find(action.id);
      const t = find(action.target);
      const trait = traitWith(defOf(ctx, t), "weak_spot");
      const rule = trait?.weak_spot;
      const key = trait?.name ?? "";
      const able =
        rule &&
        ctx.settings?.weak_spot === "known" &&
        !alliesOf(e, c.id, t) &&
        !outOfFight(ctx, t) &&
        !conditionsOf(ctx, t).has("deafened") &&
        (feetApart(ctx, c, t) ?? 0) <= rule.feet &&
        (t.daily_used[key] ?? 0) < rule.times;
      if (!rule || !able) return fail(message("refusal.no_weak_spot", { name: t.name }));
      takeAction(c, "weak spot");
      t.daily_used[key] = (t.daily_used[key] ?? 0) + 1;
      const view = { ...encounterCombatant(e, t.id, ctx), legendary_resistance: 0 };
      const save = rollSavingThrow(view, rule.ability, rule.dc, { rng, decide, why: key });
      notes.push(message("monster.weak_spot", { by: c.name, name: t.name, save: saveText(save) }));
      if (!save.success) {
        const modifier = ModifierSchema.parse({ no_spells: true, no_legendary: true });
        const ends = special.endOf(t, t, "end_of_mine");
        addModifiers(t, c.id, key, [{ modifier, ends }], false);
      }
      break;
    }
    case "sever": {
      const c = find(action.id);
      canAct(c);
      const x = e.effects.find((y) => y.id === action.effect && y.object);
      if (!x?.object) return fail(message("refusal.no_such_effect", { effect: action.effect }));
      const { object } = x;
      const t = find(x.target);
      const view = encounterCombatant(e, c.id, ctx);
      const line =
        view.attacks.find((y) => y.name === action.attack) ??
        fail(message("refusal.no_attack", { name: c.name, attack: action.attack }));
      // What holds a creature is where that creature is.
      const d = t === c ? 0 : checkedFeet(c, t);
      const reach = line.kind === "melee" ? (line.reach ?? 5) : (line.range?.long ?? 5);
      if (d !== null && d > reach) {
        const how = { target: t.name, distance: d, attack: line.name, reach };
        refuse(message("refusal.feet_away_out_reach", how));
      }
      spendAttack(c, false);
      acted.add(c.id);
      const near = line.kind === "melee" ? null : enemiesNear(c)[0];
      const effective = attackMode(view, null, {
        within_5ft: d === null || d <= 5,
        modes: near
          ? [modeReason("disadvantage", message("reason.within_5ft", { name: near.name }))]
          : [],
      });
      const rolled = rollD20({ mode: effective.mode, rng });
      const total = rolled.d20 + line.attack_bonus + lastingDice(view, "attack", null, [], rng);
      const critical = rolled.d20 === 20;
      const hit = critical || (rolled.d20 !== 1 && total >= object.ac);
      rng.note?.({
        kind: "severs",
        by: c.id,
        target: t.id,
        dice: rolled.rolls,
        why: x.label,
        d20: rolled.d20,
        mode: effective.mode,
        bonus: total - rolled.d20,
        total,
        hit,
        critical,
        ac: object.ac,
      });
      const damage = hit ? rollDamage(line.damage_parts, { critical, rng }) : null;
      const defenses = {
        resistances: [],
        vulnerabilities: object.vulnerable,
        immunities: object.immune,
      };
      const amount = (damage?.parts ?? []).reduce(
        (sum, p) => sum + adjustDamage({ amount: p.total, type: p.type }, defenses).amount,
        0,
      );
      notes.push(
        message("monster.severs", { name: c.name, target: t.name, total, ac: object.ac, amount }),
      );
      object.hp = Math.max(0, object.hp - amount);
      if (hit)
        rng.note?.({
          kind: "severed",
          by: c.id,
          target: t.id,
          dice: [],
          why: x.label,
          dealt: amount,
          left: object.hp,
        });
      if (object.hp > 0) break;
      const by = e.combatants.find((y) => y.id === x.source);
      // "a destroyed tentacle regrows at the start of the roper's next turn"
      if (by && object.regrows) {
        const ends = { at: "start" as const, of: by.id, count: 1, skip_current: false };
        e.marks.push({ kind: "severed", label: x.label, by: by.id, on: by.id, ends, damage: null });
      }
      endEffect(x, message("why.severed"));
      break;
    }
    case "let_go": {
      const c = find(action.id);
      onTurn(c, "act");
      canAct(c);
      const x = e.effects.find((y) => y.id === action.effect && y.source === c.id && !y.tied_to);
      if (!x || !(x.place || x.condition === "grappled" || x.object))
        return fail(message("refusal.no_such_effect", { effect: action.effect }));
      // "or the erinyes uses a Bonus Action to release the target"; "or the ghost leaves as a Bonus
      // Action".
      if (x.object || x.place === "possessing") takeAction(c, x.label, true);
      // "The cloaker can detach itself by spending 5 feet of movement."
      if (x.place === "attached") c.moved += 5;
      endEffect(x, message("why.released"));
      break;
    }
    case "deed": {
      doDeed(find(action.id), action);
      break;
    }
    case "use_item": {
      const c = find(action.id);
      const t = action.target ? find(action.target) : c;
      if (action.power !== undefined) {
        // Flame Tongue, Boots of Speed (our addition): one of the item's toggles, on or off.
        const found = powerFor(c, action.item, action.power);
        const { toggle, power, on, instance } = found;
        if (power.recalls) {
          // Staff of the Python (p. 247): "you can command the snake to revert to staff form".
          const from = `${instance.item}--${power.recalls}`;
          const brought = e.combatants.filter(
            (x) => x.summon?.by === c.id && x.summon.source === from,
          );
          const item = found.item.name;
          if (!brought.length) fail(message("refusal.nothing_brought", { item }));
          payEconomy(c, power, power.name, action.bonus_action);
          notes.push(message("item.recalled", { name: c.name, item }));
          for (const x of brought) dismiss(x, message("why.dismissed"));
          setAway(c, instance.id, false);
          tellItem(c, item, "is a staff again");
          break;
        }
        if (!toggle) return fail(message("refusal.cast_power", { power: power.name }));
        payEconomy(c, power, power.name, action.bonus_action);
        notes.push(message("item.switches", { name: c.name, power: power.name, on: !on }));
        switchToggle(c, toggle, !on);
        // "a button's effect lasts until you push a different button" (Rod of Lordly Might).
        const shifts = found.item.magic?.shifts;
        if (!on && shifts?.[power.toggles as string]) {
          const { active } = carrierOf(ctx, c);
          for (const other of Object.keys(shifts)) {
            const key = `item:${instance.id}:${other}`;
            if (key !== toggle && active.includes(key)) switchToggle(c, key, false);
          }
        }
        if (!on) payPower(c, instance.id, power.id, power.cost);
        break;
      }
      // A stat block's creature can drink a potion too (our addition).
      const carried = carriedItems({ inventory: carrierOf(ctx, c).inventory }, ctx.catalog);
      const held =
        carrierOf(ctx, c).inventory.find((i) => i.id === action.item || i.item === action.item) ??
        fail(message("refusal.no_item_inventory", { id: action.item }));
      const item = { ...held, name: carried.find((i) => i.id === held.id)?.name ?? held.item };
      const spend = () =>
        c.character === null
          ? useUp(c, item.id)
          : play(c, { type: "use_item", id: item.id, spend_only: true });
      const potion = lookup(ctx.catalog.magic_items, item.item);
      const gear = lookup(ctx.catalog.gear, item.item);
      // A witch's brew is as strong as the witch who made it (P35).
      const brewed = potion?.brew ? brewDose(e, ctx, c, potion.brew) : null;
      const throws = brewed?.throws ?? potion?.throws;
      if (throws) {
        // A brew that is thrown: "as an action, range 30 ft".
        const spell =
          lookup(ctx.catalog.spells, throws.spell) ??
          fail(message("refusal.unknown_spell", { spell: throws.spell }));
        const point = action.area?.point;
        if (!point) fail(message("refusal.no_point_force", { spell: item.name }));
        needsFastHands(c, action.bonus_action);
        takeAction(c, item.name, action.bonus_action);
        const placed = spell.mechanics?.zone && !spell.mechanics.zone.on_cast;
        if (placed) checkZonePoint(c, spell, point);
        const targets = placed ? [] : spellArea(c, spell, { point });
        notes.push(message("item.used", { name: c.name, item: item.name, on: "none" }));
        spend();
        const brew = throws.dc;
        result = castBy(c, spell, targets, {
          no_slot: true,
          area: true,
          point,
          brew: { dc: brew, nonmagical: true },
        });
        break;
      }
      const d = checkedFeet(c, t);
      if (d !== null && d > 5) refuse(message("refusal.feet_away_touch", { target: t.name, d }));
      const heal = brewed?.heal ?? potion?.heal;
      const drinks = potion?.category === "potion" && heal ? heal : null;
      const temporary =
        brewed?.temp_hp !== undefined ? brewed.temp_hp + brewed.witch : potion?.temp_hp;
      const rids = brewed?.removes.filter((x) => conditionsOf(ctx, t).has(x)) ?? [];
      if (brewed?.removes.length && !brewed.all) {
        // Restoring Draught: one of them, which has to be there.
        const one = action.condition ?? rids[0];
        if (!one || !rids.includes(one)) {
          const name = lookup(ctx.catalog.conditions, one ?? "")?.name ?? brewed.removes.join(", ");
          fail(message("refusal.isnt", { other: t.name, name }));
        }
        rids.splice(0, rids.length, one as string);
      }
      if (gear?.stabilizes) {
        if (!dying(t)) fail(message("refusal.not_at_zero", { name: t.name }));
        // Fast Hands: "Take the Utilize action" as a Bonus Action (Thief, SRD p. 64; ours).
        needsFastHands(c, action.bonus_action);
        takeAction(c, "Utilize", action.bonus_action);
      } else if (gear?.restores) {
        // "A creature can take a Bonus Action to eat one berry."
        if (t !== c) fail(message("refusal.used_yourself", { feature: item.name }));
        takeAction(c, item.name, true);
      } else if (drinks) {
        // "As a Bonus Action, you can drink it or administer it to another creature within 5 feet
        // of yourself" (Potion of Healing, SRD p. 99).
        takeAction(c, item.name, true);
      } else if (temporary || brewed) {
        // A support brew: "drunk, or given to an adjacent creature, as a bonus action".
        takeAction(c, item.name, true);
      } else fail(message("refusal.not_a_usable_item", { item: item.name }));
      const on = t === c ? "none" : t.name;
      notes.push(message("item.used", { name: c.name, item: item.name, on }));
      spend();
      if (gear?.stabilizes) {
        applyTo(t, [{ type: "stabilize" }]);
        notes.push(message("spell.stabilizes", { name: t.name }));
      } else if (brewed) {
        takesBrew(c, t, { name: item.name, variant: held.variant }, brewed, rids);
      } else if (temporary) {
        applyTo(t, [{ type: "set_temp_hp", amount: temporary, replace: false }]);
      } else if (drinks) heals(c, t, drinks, item.name);
      else {
        const amount = gear?.restores ?? 0;
        mends(t, amount);
        notes.push(message("feature.heals", { name: t.name, amount }));
      }
      break;
    }
    case "lift": {
      const c = find(action.id);
      const t = find(action.target);
      const spell =
        lookup(ctx.catalog.spells, action.spell) ??
        fail(message("refusal.unknown_spell", { spell: action.spell }));
      const m = spell.mechanics;
      if (concentrationOf(c) !== spell.name || !(m?.levitates || m?.carries)) {
        fail(message("refusal.not_concentrating", { name: c.name }));
      }
      if (m?.carries) {
        takeAction(c, "Magic");
        result = castBy(c, spell, [t.id], {
          no_slot: true,
          again: true,
          ...(action.to ? { to: action.to } : {}),
        });
        break;
      }
      // Levitate: "You can change the target's altitude by up to 20 feet in either direction".
      const most = m?.levitates ?? 0;
      if (!e.marks.some((x) => x.on === t.id && x.by === c.id && x.label === spell.name)) {
        fail(message("refusal.not_lifted", { spell: spell.name, name: t.name }));
      }
      const altitude = action.to?.altitude ?? 0;
      if (Math.abs(altitude - t.altitude) > most) {
        fail(message("refusal.carries_too_far", { spell: spell.name, feet: most }));
      }
      const there = spaceAt(t, { ...(t.position as GridPoint), altitude });
      const range = spellRangeFeet(spell);
      if (range !== null && (feetApart(ctx, c, there) ?? 0) > range) {
        fail(message("refusal.carries_out_of_range", { spell: spell.name, range }));
      }
      const key = `lift:${spell.id}`;
      onTurn(c, "act");
      canAct(c);
      if (c.features_used.includes(key)) {
        fail(message("refusal.already_used_turn_2", { name: c.name, feature: spell.name }));
      }
      if (t !== c) takeAction(c, "Magic");
      else {
        // "If you are the target, you can move up or down as part of your move": each foot of it is a
        // foot of movement, and there is none at Speed 0.
        const cost = Math.abs(altitude - t.altitude);
        const speed = speedOf(ctx, c, e);
        if (speed === 0) refuse(message("refusal.lift_at_speed_zero", { name: c.name }));
        if (c.moved + cost > speed + c.extra_movement)
          refuse(message("refusal.needs_feet_movement_lift", { name: c.name, cost }));
        c.moved += cost;
      }
      c.features_used.push(key);
      const taken = spaceTaken(t, { ...(t.position as GridPoint), altitude });
      if (taken) fail(message("refusal.space", { taken: taken.name }));
      raise(t, altitude);
      break;
    }
    case "again": {
      const c = find(action.id);
      const spell =
        lookup(ctx.catalog.spells, action.spell) ??
        fail(message("refusal.unknown_spell", { spell: action.spell }));
      const { again } = spell.mechanics ?? {};
      const kept = e.marks.find(
        (x) => x.kind === "kept" && x.by === c.id && x.label === spell.name,
      )?.kept;
      const on = !spell.concentration || concentrationOf(c) === spell.name;
      if (!again || !kept || !on) {
        return fail(message("refusal.not_concentrating", { name: c.name }));
      }
      canAct(c);
      const bonus = again.economy === "bonus_action";
      // Heat Metal: "a Bonus Action on each of your later turns". Compulsion (SRD p. 117) allows
      // using a Bonus Action on each of your turns (including the turn you cast it).
      if (!spell.mechanics?.compels && bonus && kept.round === e.round) {
        fail(message("refusal.again_later", { spell: spell.name }));
      }
      if (spell.mechanics?.crowns) {
        // Crown of Madness (P35): the action that keeps it up.
        takeAction(c, "Magic", bonus);
        kept.round = e.round;
        notes.push(message("crown.kept", { name: c.name, label: spell.name }));
        break;
      }
      if (spell.mechanics?.compels) {
        const dir = action.word?.toLowerCase();
        if (!dir || !/^(north|south)?(east|west)?$/.test(dir)) {
          fail(message("refusal.invalid_direction"));
        }
        takeAction(c, "Magic", bonus);
        for (const m of e.marks) {
          if (m.by === c.id && m.label === spell.name && m.modifier?.compelled) {
            m.word = dir;
          }
        }
        notes.push(message("spell.compulsion_direct", { name: c.name, direction: dir }));
        break;
      }
      if (spell.mechanics?.unique === "magic_jar") {
        const t = find(
          action.target ?? fail(message("refusal.no_target_again", { spell: spell.name })),
        );
        const at = kept.point && { x: Math.floor(kept.point.x), y: Math.floor(kept.point.y) };
        const jar = { ...c, position: at ?? null, altitude: 0 };
        if (kept.host) fail(message("refusal.not_concentrating", { name: c.name }));
        if (outOfFight(ctx, t)) fail(message("refusal.already_defeated", { name: t.name }));
        if (creatureTypeOf(ctx, t).toLowerCase() !== "humanoid")
          fail(message("refusal.not_creature_type", { name: t.name, types: ["Humanoid"] }));
        if (kept.saved?.includes(t.id))
          fail(message("refusal.saved_already", { name: t.name, spell: spell.name }));
        const d = feetApart(ctx, jar, t) ?? 0;
        if (d > 100) refuse(message("refusal.point_feet_away_out_2", { d, spell: spell.name }));
        takeAction(c, "Magic", bonus);
        highest.possess(c, spell, t, kept);
        break;
      }
      if (spell.mechanics?.shapes) {
        // Shapechange, Animal Shapes: "you can take a Magic action to transform the targets again".
        const shaped = e.marks.filter(
          (x) => x.kind === "shaped" && x.by === c.id && x.label === spell.name,
        );
        const whom = shaped.map((x) => find(x.on)).filter((t) => shapeOf(t));
        if (!whom.length) fail(message("refusal.not_concentrating", { name: c.name }));
        for (const t of whom) checkForm(t, spell, action.form);
        takeAction(c, "Magic", bonus);
        for (const t of whom) takeForm(t, action.form as string, sourceOf(spell), spell.name, true);
        break;
      }
      const aims = action.target === undefined ? undefined : find(action.target);
      if (again.another && aims && kept.saved?.includes(aims.id))
        fail(message("refusal.saved_already", { name: aims.name, spell: spell.name }));
      takeAction(c, "Magic", bonus);
      const how = { no_slot: true, slot_level: kept.slot_level, again: true };
      if (kept.target !== undefined) {
        const t = find(kept.target);
        if (outOfFight(ctx, t)) fail(message("refusal.already_defeated", { name: t.name }));
        result = castBy(c, spell, [t.id], how);
        break;
      }
      if (spell.mechanics?.attack || again.another) {
        // Vampiric Touch: "you can make the attack again … targeting the same creature or a
        // different one".
        const t = find(
          action.target ?? fail(message("refusal.no_target_again", { spell: spell.name })),
        );
        if (outOfFight(ctx, t)) fail(message("refusal.already_defeated", { name: t.name }));
        result = castBy(c, spell, [t.id], { ...how, condition: action.condition });
        break;
      }
      const line = spell.mechanics?.area;
      if (line?.shape === "line" && action.area?.toward) {
        // Sunbeam: "you can take a Magic action to create a new Line of radiance".
        const { toward } = action.area;
        const struck = areaTargets(c, line, { toward }, null, spell.name);
        notes.push(areaNote(spell.name, line, struck));
        spareCharmer(c, struck);
        result = castBy(c, spell, struck, { ...how, area: true, toward });
        break;
      }
      const point =
        action.area?.point ?? fail(message("refusal.no_point_force", { spell: spell.name }));
      const area = spell.mechanics?.area as SpellArea;
      underCloud(spell, kept.point, point);
      const ids = areaTargets(c, area, { point }, null, spell.name);
      notes.push(areaNote(spell.name, area, ids));
      spareCharmer(c, ids);
      result = castBy(c, spell, ids, { ...how, area: true, point });
      break;
    }
    case "recover": {
      const c = find(action.id);
      const maze = e.marks.find(
        (x) => x.on === c.id && spellNamed(x.label)?.mechanics?.unique === "maze",
      );
      const danced = e.effects.find((x) => x.target === c.id && x.action_save && x.repeat_save);
      if (maze) {
        // Maze (p. 148): "it makes a DC 20 Intelligence (Investigation) check. If it succeeds, it
        // escapes, and the spell ends."
        takeAction(c, "Study");
        if (checkRoll(c, { skill: "investigation" }, 20).success) {
          endMarks([maze]);
          const by = e.combatants.find((x) => x.id === maze.by);
          if (by) stopConcentrating(by, maze.label);
        }
        break;
      }
      if (!danced) return fail(message("refusal.nothing_to_recover", { name: c.name }));
      canAct(c);
      takeAction(c, "Recover");
      repeatSaves(c, [danced]);
      break;
    }
    case "take_shape": {
      const c = find(action.id);
      // Not the mist of its own Shape-Shift, which that ends (P32).
      const over = isMist(ctx, c) ? [] : e.marks.filter((x) => x.on === c.id && x.modifier?.vapor);
      if (!over.length) fail(message("refusal.no_vapor", { name: c.name }));
      canAct(c);
      takeAction(c, "Magic");
      e.marks = e.marks.filter((x) => !over.includes(x));
      modifiersEnd(over);
      for (const x of over) {
        const by = e.combatants.find((y) => y.id === x.by);
        if (by && !holdsSomeone(by.id, x.label)) stopConcentrating(by, x.label);
      }
      break;
    }
    case "stride": {
      const c = find(action.id);
      onTurn(c, "act");
      const mark = e.marks.find(
        (x) => x.kind === "kept" && x.by === c.id && spellNamed(x.label)?.mechanics?.strides,
      );
      const feet = mark && spellNamed(mark.label)?.mechanics?.strides;
      if (!mark || !feet) return fail(message("refusal.not_concentrating", { name: c.name }));
      const { tree, to } = action;
      const at = c.position ?? fail(message("refusal.no_position_place", { name: c.name }));
      if (
        gridDistance(tree, 1, at, spaceOf(ctx, c)) > 5 ||
        gridDistance(tree, 1, to, 1) > feet + 5
      ) {
        fail(message("refusal.tree_too_far", { name: c.name }));
      }
      if (c.features_used.includes("stride")) {
        fail(message("refusal.already_used_turn_2", { name: c.name, feature: mark.label }));
      }
      // 5 feet into the tree and 5 feet out of the other one.
      const left = speedOf(ctx, c, e) + c.extra_movement - c.moved;
      if (left < 10) refuse(message("refusal.move_more_feet_turn", { name: c.name, left }));
      checkFree(c, to);
      c.features_used.push("stride");
      c.moved += 10;
      teleport(c, to);
      break;
    }
    case "wield": {
      const c = find(action.id);
      const spell =
        lookup(ctx.catalog.spells, action.spell) ??
        fail(message("refusal.unknown_spell", { spell: action.spell }));
      const m = spell.mechanics;
      if (m?.reforms) {
        // Alter Self: "you can take a Magic action to replace the option you chose".
        const old = e.marks.find(
          (x) => x.on === c.id && x.by === c.id && x.label === spell.name && x.modifier,
        );
        const form = m.forms?.[action.word ?? ""];
        if (!old) fail(message("refusal.nothing_to_wield", { name: c.name, spell: spell.name }));
        if (!form) {
          const words = Object.keys(m.forms ?? {});
          fail(message("refusal.choose_word", { spell: spell.name, words }));
        }
        takeAction(c, "Magic");
        const list = (form ?? []).map(
          ({ on: _on, until: _until, repeat_save: _r, ...modifier }) => ({
            modifier: modifier.unarmed ? withCaster(c, spell, modifier) : modifier,
            ends: old?.ends ?? null,
          }),
        );
        addModifiers(c, c.id, spell.name, list, spell.concentration);
        const level = old?.level;
        for (const x of e.marks) {
          if (x.on === c.id && x.by === c.id && x.label === spell.name && level !== undefined) {
            x.level = level;
          }
        }
        break;
      }
      const mark = e.marks.find((x) => x.on === c.id && x.modifier?.wields?.spell === spell.id);
      const wields = mark?.modifier?.wields;
      if (!m || !mark || !wields) {
        return fail(message("refusal.nothing_to_wield", { name: c.name, spell: spell.name }));
      }
      takeAction(c, "Magic");
      // Whoever has it is willing; whom it is used on isn't asked.
      const { wielded: _wielded, targets: _targets, willing: _willing, ...does } = m;
      const { area } = m;
      const used: SpellDef = {
        ...spell,
        range: area ? "Self" : m.hurls ? `${m.hurls} feet` : "Touch",
        components: "",
        mechanics: { ...does, targets: area ? null : 1 },
      };
      const ids = area ? spellArea(c, used, action.area ?? {}) : (action.targets ?? []);
      result = castBy(c, used, ids, {
        no_slot: true,
        again: true,
        slot_level: spell.level ? wields.slot_level : undefined,
        damage_type: wields.damage_type,
        ...(area ? { area: true } : {}),
        // Dragon's Breath uses the caster's save DC, whoever breathes.
        ...(m.save ? { brew: { dc: wields.dc, of_spell: true } } : {}),
      });
      break;
    }
    case "batter": {
      const c = find(action.id);
      canAct(c);
      const zone = e.zones.find((x) => x.id === action.zone);
      const section = zone?.breaks?.sections.find((x) => x.id === action.section);
      if (!zone?.breaks || !section || !c.position) {
        return fail(message("refusal.no_wall_section", { section: action.section }));
      }
      const { breaks } = zone;
      const view = encounterCombatant(e, c.id, ctx);
      const line =
        view.attacks.find((x) => x.name === action.attack) ??
        fail(message("refusal.no_attack", { name: c.name, attack: action.attack }));
      const { position } = c;
      const size = spaceOf(ctx, c);
      const d = Math.min(...section.segments.map((w) => feetToWall(position, size, w)));
      const melee = line.kind === "melee";
      const reach = melee ? (line.reach ?? 5) : (line.range?.long ?? 5);
      if (d > reach) {
        const how = { target: zone.label, distance: d, attack: line.name, reach };
        refuse(message("refusal.feet_away_out_reach", how));
      }
      spendAttack(c, false);
      acted.add(c.id);
      const near = melee ? null : enemiesNear(c)[0];
      const far = !melee && d > (line.range?.normal ?? reach);
      const effective = attackMode(view, null, {
        within_5ft: d <= 5,
        modes: [
          ...(isImpeded(ctx, e, c, line, !melee)
            ? [modeReason("disadvantage", message("reason.underwater", { name: c.name }))]
            : []),
          ...(near
            ? [modeReason("disadvantage", message("reason.within_5ft", { name: near.name }))]
            : []),
          ...(far
            ? [
                modeReason(
                  "disadvantage",
                  message("reason.beyond_range", {
                    name: zone.label,
                    feet: line.range?.normal ?? reach,
                  }),
                ),
              ]
            : []),
        ],
      });
      const rolled = rollD20({ mode: effective.mode, rng });
      const total = rolled.d20 + line.attack_bonus + lastingDice(view, "attack", null, [], rng);
      const critical = rolled.d20 === 20;
      const hit = critical || (rolled.d20 !== 1 && total >= breaks.ac);
      rng.note?.({
        kind: "batters",
        by: c.id,
        dice: rolled.rolls,
        zone: zone.id,
        section: section.id,
        why: line.name,
        d20: rolled.d20,
        mode: effective.mode,
        bonus: total - rolled.d20,
        total,
        hit,
        critical,
        ac: breaks.ac,
      });
      const damage = hit ? rollDamage(line.damage_parts, { critical, rng }) : null;
      const defenses = {
        resistances: [],
        vulnerabilities: breaks.vulnerable,
        immunities: breaks.immune,
      };
      const dealt = (damage?.parts ?? []).reduce(
        (sum, p) => sum + adjustDamage({ amount: p.total, type: p.type }, defenses).amount,
        0,
      );
      const left = Math.max(0, section.hp - dealt);
      if (hit) {
        rng.note?.({
          kind: "wall_hurt",
          by: c.id,
          dice: [],
          zone: zone.id,
          section: section.id,
          dealt,
          left,
        });
      }
      notes.push(
        message("wall.battered", { name: c.name, label: zone.label, total, hit, dealt, left }),
      );
      if (left > 0) section.hp = left;
      else {
        breaks.sections = breaks.sections.filter((x) => x !== section);
        zone.segments = breaks.sections.flatMap((x) => x.segments);
        notes.push(message("wall.breaks", { label: zone.label }));
        if (!breaks.sections.length) {
          endZone(zone, message("why.broken"));
          const by = e.combatants.find((x) => x.id === zone.by);
          if (by) stopConcentrating(by, zone.label);
        }
      }
      break;
    }
    case "strike": {
      const c = find(action.id);
      const zone = e.zones.find((x) => x.id === action.zone && x.by === c.id && x.force);
      const at = zone?.point;
      if (!zone?.force || !at) fail(message("refusal.not_this_force", { name: c.name }));
      const { force, point } = zone as Zone & {
        force: NonNullable<Zone["force"]>;
        point: GridPoint;
      };
      const spell =
        lookup(ctx.catalog.spells, zone?.spell ?? "") ??
        fail(message("refusal.unknown_spell", { spell: zone?.spell ?? "" }));
      const to = action.point ?? point;
      const doing = acting(c, spell, action.word, action.target);
      // The hand lets go of whoever it holds to do anything else.
      const { acts } = spell.mechanics ?? {};
      if (acts && !acts[action.word ?? ""]?.needs_held) letGo(c, spell);
      if (gridDistance(point, 1, to, 1) > force.moves)
        fail(message("refusal.force_too_far", { feet: force.moves }));
      checkForce(to, find(action.target), force.space, force.reach);
      takeAction(c, spell.name, true);
      if (squareKey(to) !== squareKey(point)) {
        (zone as Zone).point = { ...to };
        notes.push(message("zone.moves", { label: spell.name, x: to.x, y: to.y }));
      }
      result = castBy(c, doing, [action.target], {
        no_slot: true,
        slot_level: force.slot_level,
        element: action.element,
        force: { at: to, zone: zone as Zone },
        ...(spell.item_power ? { brew: itemNumbers(c, powerOfSpell(spell.id), false) } : {}),
      });
      break;
    }
    case "stand": {
      const c = find(action.id);
      onTurn(c, "stand up");
      if (c.defeated) fail(message("refusal.defeated", { name: c.name }));
      const own = c.monster !== null ? c.conditions : characterRef(ctx, c).state.conditions;
      if (!own.includes("prone")) fail(message("refusal.isnt_prone", { name: c.name }));
      // Hideous Laughter: "it can't end the Prone condition on itself".
      const laid = e.effects.find((x) => x.target === c.id && x.condition === "prone" && x.held);
      if (laid) fail(message("refusal.cant_end_prone", { name: c.name, label: laid.label }));
      const speed = speedOf(ctx, c, e);
      if (speed === 0) refuse(message("refusal.cant_right_itself_speed", { name: c.name }));
      // Easily Stopped (P38): "it must take an action to right itself".
      if (traitWith(defOf(ctx, c), "easily_stopped")) {
        takeAction(c, "stand");
        applyTo(c, [{ type: "remove_condition", condition: "prone" }]);
        notes.push(message("action.stand_up", { name: c.name, feet: 0 }));
        break;
      }
      // "spend an amount of movement equal to half your Speed (round down)"
      const cost = Math.floor(speed / 2);
      const budget = speed + c.extra_movement;
      if (c.moved + cost > budget)
        refuse(message("refusal.needs_feet_movement_stand", { name: c.name, cost }));
      c.moved += cost;
      applyTo(c, [{ type: "remove_condition", condition: "prone" }]);
      notes.push(message("action.stand_up", { name: c.name, feet: cost }));
      break;
    }
    case "hide": {
      const c = find(action.id);
      if (c.hidden !== null) fail(message("refusal.already_hidden", { name: c.name }));
      // "behind Three-Quarters Cover or Total Cover … out of any enemy's line of sight"
      if (c.position && !action.obscured) {
        const enemies = e.combatants.filter(
          (x) => x.position && !x.defeated && !outOfFight(ctx, x) && !alliesOf(e, x.id, c),
        );
        // Whoever is Paralyzed or Stunned still sees. Someone Unconscious doesn't, but with nobody
        // else about it still takes cover from them, or Heavily Obscured ground, to hide (p. 183).
        const awake = enemies.filter((x) => !conditionsOf(ctx, x).has("unconscious"));
        for (const x of awake.length ? awake : enemies) {
          const cover = coverBetween(e, ctx, x, c).degree;
          if (cover !== "three_quarters" && cover !== "total" && seesSpace(e, ctx, x, c)) {
            fail(message("refusal.see_hiding_needs_three", { other: x.name, name: c.name }));
          }
        }
      }
      // Prowl: "At the end of this movement, the weretiger can take the Hide action" (P31).
      if (c.owed === "Hide") delete c.owed;
      else takeAction(c, "Hide", action.bonus_action);
      const check = checkRoll(c, { skill: "stealth" }, 15);
      if (!check.success) break;
      applyTo(c, [{ type: "add_condition", condition: "invisible" }]);
      addEffects(c, ["invisible"], {
        source: c.id,
        label: "Hidden",
        concentration: false,
        ends: null,
      });
      c.hidden = check.total;
      notes.push(message("hide.hidden", { name: c.name, dc: check.total }));
      break;
    }
    case "reveal": {
      const c = find(action.id);
      if (c.hidden === null) fail(message("refusal.isnt_hidden", { name: c.name }));
      unhide(c, message("why.revealed"));
      break;
    }
    case "search": {
      const c = find(action.id);
      if (e.round > 0) takeAction(c, "Search");
      else canAct(c);
      const skill = action.skill ?? "perception";
      const target = action.target ? find(action.target) : null;
      // An extra eye on its forehead (Wild Magic Surge; P53).
      const eye = subclasses.surging(c, "eye") ? "advantage" : undefined;
      const slow = paceModes(e)[0]?.mode;
      const pace = eye && slow && eye !== slow ? undefined : (eye ?? slow);
      const check = checkRoll(
        c,
        { skill },
        action.dc ?? target?.hidden ?? null,
        skill === "perception" ? pace : undefined,
      );
      if (skill !== "perception") break;
      // SRD "Finding Hidden Objects": only the hidden points near enough to be found, in sight.
      const found = pointsInSight(e, ctx, c).filter(
        (p) => check.total >= (p.dc as number) && !p.noticed_by.includes(c.id),
      );
      for (const p of found) p.noticed_by.push(c.id);
      if (found.length) notes.push(message("search.finds", { name: c.name }));
      const hidden = e.combatants.filter(
        (x) =>
          x.hidden !== null &&
          x.id !== c.id &&
          (target ? x.id === target.id : !alliesOf(e, x.id, c)),
      );
      for (const x of hidden) {
        if (check.total >= (x.hidden as number))
          unhide(x, message("why.found_by", { name: c.name }));
        else notes.push(message("search.misses", { name: c.name, target: x.name }));
      }
      break;
    }
    case "study":
    case "influence": {
      const c = find(action.id);
      takeAction(c, action.type === "study" ? "Study" : "Influence");
      let dc = action.dc ?? null;
      if (action.type === "study" && (action.zone || action.phantasm)) {
        // "… can determine that it is an illusion with a successful Intelligence (Investigation)
        // check against your spell save DC."
        const image = e.zones.find((z) => z.id === action.zone && z.image);
        const phantasm = e.marks.find(
          (m) => m.kind === "phantasm" && m.on === c.id && m.by === action.phantasm,
        );
        const against = image?.image?.dc ?? phantasm?.dc;
        const label = image?.label ?? phantasm?.label;
        if (against === undefined || label === undefined) {
          return fail(message("refusal.no_illusion", { name: c.name }));
        }
        if (!checkRoll(c, { skill: "investigation" }, against).success) break;
        notes.push(message("image.seen_through", { name: c.name, label }));
        if (image) image.unaffected = [...new Set([...image.unaffected, c.id])];
        else if (phantasm) endSpell(phantasm.by, phantasm.label, c.id);
        break;
      }
      if (action.type === "influence" && dc === null && action.target) {
        // "a default DC equal to 15 or the monster's Intelligence score, whichever is higher"
        const t = find(action.target);
        dc = Math.max(15, t.monster !== null ? monsterDef(ctx, t).abilities.int : 0);
      }
      checkRoll(c, action.skill ? { skill: action.skill } : { ability: "int" }, dc);
      break;
    }
    case "utilize": {
      const c = find(action.id);
      needsFastHands(c, action.bonus_action);
      takeAction(c, "Utilize", action.bonus_action);
      notes.push(
        message("action.utilize", {
          name: c.name,
          given: Boolean(action.what),
          what: action.what ?? "",
        }),
      );
      break;
    }
    case "ready": {
      const c = find(action.id);
      const then = action.action;
      if (then.id !== c.id) fail(message("refusal.readied_action_combatant_own"));
      if (then.type === "attack" && (then.reaction || then.opportunity || then.light_extra)) {
        fail(message("refusal.readied_attack_taken_reaction"));
      }
      if (c.readied) fail(message("refusal.already_readied_action", { name: c.name }));
      let held = false;
      if (then.type === "cast") {
        // "you cast it as normal (expending any resources used to cast it) but hold its energy
        // … To be readied, a spell must have a casting time of an action … Concentration".
        const spell =
          lookup(ctx.catalog.spells, then.spell) ??
          fail(message("refusal.unknown_spell", { spell: then.spell }));
        if (!/^Action/i.test(spell.casting_time)) {
          fail(
            message("refusal.takes_spell_cast_action", {
              spell: spell.name,
              casting_time: spell.casting_time,
            }),
          );
        }
        // "you cast it as normal": its slot is this turn's one spell slot (p. 105).
        const thisCast = {
          level: spell.level,
          slotted: c.character !== null && spell.level > 0,
          quickened: false,
        };
        for (const why of castTurnRefusals(c.name, c.cast_this_turn, thisCast)) refuse(why);
        takeAction(c, "Ready");
        if (c.character !== null) {
          const ref = characterRef(ctx, c);
          const known = computePlaySheet(ref.build, ref.state, ctx.catalog).spells;
          if (!known.some((x) => x.id === spell.id))
            fail(message("refusal.cant_cast", { name: c.name, spell: spell.name }));
          if (spell.level > 0) slotting.add(c.id);
          const stopped = spellStopped(c, spell, spell.components);
          slotting.delete(c.id);
          if (stopped) castInVain(c, spell, spell.components);
          const slotted = thisCast.slotted && stopped !== "countered";
          c.cast_this_turn = afterCast(c.cast_this_turn, { ...thisCast, slotted });
          if (stopped === "countered") break;
          if (spell.level > 0) {
            play(
              c,
              then.pact
                ? { type: "spend_pact_slot" }
                : { type: "spend_slot", level: then.slot_level ?? spell.level },
            );
            recallSlot(
              c,
              then.pact
                ? { type: "spend_pact_slot" }
                : { type: "spend_slot", level: then.slot_level ?? spell.level },
            );
          }
          if (stopped) break;
          startAnew(c, spell);
          play(c, { type: "set_concentration", spell: spell.name });
        } else {
          const line =
            monsterSpells(monsterDef(ctx, c)).find(
              (x) =>
                x.spell === spell.id &&
                x.section === "actions" &&
                (then.via === undefined || x.action === then.via),
            ) ?? fail(message("refusal.cant_cast_action", { name: c.name, spell: spell.name }));
          c.cast_this_turn = afterCast(c.cast_this_turn, thisCast);
          spendDaily(c, line.action_key, line.action_per_day, line.action);
          spendDaily(c, `${line.action}#${line.spell}`, line.per_day, spell.name);
          if (line.recharge) c.expended.push(line.action);
          const components = lineComponents(c, line, spell);
          if (spellStopped(c, spell, components)) {
            castInVain(c, spell, components);
            break;
          }
          startAnew(c, spell);
          c.concentration = spell.name;
        }
        held = true;
        notes.push(
          message("readied.spell", { name: c.name, spell: spell.name, trigger: action.trigger }),
        );
      } else {
        takeAction(c, "Ready");
        notes.push(
          message("readied.action", { name: c.name, kind: then.type, trigger: action.trigger }),
        );
      }
      c.readied = { trigger: action.trigger, action: then, held };
      break;
    }
    case "release":
      return fail(message("refusal.nothing_release"));
    case "effects": {
      const c = find(action.id);
      applyTo(c, action.actions);
      const source = action.source;
      if (source !== undefined) find(source);
      const ends = endsFrom(c.id, source, action.rounds, action.until);
      // Tracked when it has a duration, depends on Concentration, or has a known source (a
      // grapple: Grappled's Disadvantage doesn't apply against the grappler).
      if (ends || action.concentration || source !== undefined) {
        if (action.concentration && !source)
          fail(message("refusal.concentration_effect_needs_source"));
        const conditions = action.actions.flatMap((a) =>
          a.type === "add_condition" ? [a.condition] : [],
        );
        const label =
          action.label ??
          (action.concentration ? (concentrationOf(find(source as string)) ?? "") : "effect");
        if (action.concentration && !label)
          fail(message("refusal.not_concentrating", { name: find(source as string).name }));
        if (action.escape_dc !== undefined && !source)
          fail(message("refusal.grapple_needs_source"));
        addEffects(c, conditions, {
          source: source ?? null,
          label,
          concentration: action.concentration ?? false,
          ends,
          escape_dc: action.escape_dc,
        });
      }
      break;
    }
    case "modify": {
      const c = find(action.id);
      const by = find(action.source);
      const ends = endsFrom(c.id, by.id, action.rounds, action.until);
      const concentration = action.concentration ?? false;
      if (!ends && !concentration) fail(message("refusal.modifier_needs_end"));
      if (concentration && concentrationOf(by) !== action.label) {
        fail(message("refusal.not_concentrating", { name: by.name }));
      }
      const list = action.modifiers.map((m) => ({ modifier: ModifierSchema.parse(m), ends }));
      addModifiers(c, by.id, action.label, list, concentration);
      break;
    }
    case "zone_save": {
      const z =
        e.zones.find((x) => x.id === action.zone) ??
        fail(message("refusal.no_zone", { zone: action.zone }));
      for (const id of action.targets) {
        const t = find(id);
        if (z.once_per_turn && z.saved.includes(t.id)) {
          notes.push(message("zone.already_saved", { name: t.name, label: z.label }));
        }
      }
      zoneSave(z, action.targets, message("why.zone_save", { count: action.targets.length }));
      break;
    }
    case "move_zone": {
      const z =
        e.zones.find((x) => x.id === action.zone) ??
        fail(message("refusal.no_zone", { zone: action.zone }));
      if (!z.point && !z.toward) fail(message("refusal.moves_caster", { label: z.label }));
      let onto = action.onto;
      if (onto && !z.ram) fail(message("refusal.doesnt_make_creature_save", { label: z.label }));
      const source = lookup(ctx.catalog.spells, z.spell);
      const way = source?.mechanics?.zone;
      if (z.toward) {
        // Gust of Wind: "As a Bonus Action on your later turns, you can change the direction".
        const c = find(z.by);
        const at = c.position ?? fail(message("refusal.no_position_place", { name: c.name }));
        if (action.id !== undefined) {
          if (z.by !== action.id) fail(message("refusal.cant_move_zone", { label: z.label }));
          if (z.since?.round === e.round && z.since.turn === e.turn) {
            fail(message("refusal.later_turns", { label: z.label }));
          }
          takeAction(c, `turn ${z.label}`, true);
        }
        z.toward = {
          x: Math.floor(action.point.x) - at.x,
          y: Math.floor(action.point.y) - at.y,
        };
        notes.push(message("zone.turns", { label: z.label }));
        if (settings.wind === "at_once") zoneSave(z, inZone(z), message("why.in_its_way"));
        break;
      }
      if (action.id !== undefined && z.shelters) {
        const c = find(action.id);
        // Nature's Sanctuary: "As a Bonus Action, you can move the Cube up to 60 feet to ground
        // within 120 feet of yourself."
        if (z.by !== c.id) fail(message("refusal.cant_move_zone", { label: z.label }));
        const [a, b] = [z.point as GridPoint, action.point];
        const far = 5 * Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
        if (far > z.shelters.moves)
          refuse(message("refusal.zone_too_far", { label: z.label, feet: z.shelters.moves }));
        checkShelter(c, z.label, b, z.area.size, z.shelters.range);
        takeAction(c, `move ${z.label}`, true);
        z.point = { ...b };
        notes.push(message("zone.moves", { label: z.label, x: b.x, y: b.y }));
        break;
      }
      if (action.id !== undefined && way?.anywhere && source) {
        // Silent Image: "As a Magic action, you can cause the image to move to any spot within range".
        const c = find(action.id);
        if (z.by !== c.id) fail(message("refusal.cant_move_zone", { label: z.label }));
        placeArea(e, ctx, c, z.area, { point: action.point }, spellRangeFeet(source), z.label);
        takeAction(c, `move ${z.label}`);
        magicBy = c.id;
      } else if (action.id !== undefined) {
        const c = find(action.id);
        const along = way?.moves_along;
        const feet = along ?? way?.moves;
        if (!feet || z.by !== c.id) fail(message("refusal.cant_move_zone", { label: z.label }));
        // "you can take a Magic action on later turns to move the Cylinder" (p. 151).
        if (z.fresh) fail(message("refusal.zone_moves_later", { label: z.label }));
        const [from, to] = [z.point as GridPoint, action.point];
        const far = 5 * Math.ceil(Math.max(Math.abs(from.x - to.x), Math.abs(from.y - to.y)));
        if (far > (feet as number)) {
          refuse(message("refusal.zone_too_far", { label: z.label, feet: feet as number }));
        }
        if (along) {
          // Conjure Animals: "when you move on your turn, you can also move the pack".
          const key = `along:${z.id}`;
          onTurn(c, "act");
          if (!c.moved) fail(message("refusal.moves_when_you_do", { label: z.label }));
          if (c.features_used.includes(key)) {
            fail(message("refusal.already_used_turn_2", { name: c.name, feature: z.label }));
          }
          // The pack is there itself; Conjure Celestial's light shines on whoever it reaches (P27).
          const taken = e.combatants.find(
            (x) =>
              !z.heals &&
              x.position &&
              !outOfFight(ctx, x) &&
              !x.altitude &&
              gridDistance(to, z.space, x.position, spaceOf(ctx, x)) < 5,
          );
          if (taken) fail(message("refusal.space", { taken: taken.name }));
          c.features_used.push(key);
        }
        if (z.ram) {
          const lines = obstacles(mapWalls(e), new Set(e.map.blocked.map(squareKey)));
          const middle = (p: GridPoint) => ({ x: p.x + 0.5, y: p.y + 0.5 });
          if (!lineClear(middle(from), middle(to), lines)) {
            fail(message("refusal.zone_blocked", { label: z.label }));
          }
          // "If you move the sphere into a creature's space, that creature makes the save".
          onto ??= e.combatants.find(
            (x) =>
              x.position &&
              !outOfFight(ctx, x) &&
              !x.altitude &&
              inArea(new Set([squareKey(to)]), { position: x.position, size: spaceOf(ctx, x) }),
          )?.id;
        }
        if (!along) {
          takeAction(c, `move ${z.label}`, way?.quick);
          // "you can take a Magic action to move" it (Moonbeam).
          if (!way?.quick) magicBy = c.id;
        }
      }
      const before = zoneOccupants();
      z.point = { ...action.point };
      notes.push(message("zone.moves", { label: z.label, x: action.point.x, y: action.point.y }));
      zoneEntries(before);
      if (onto) zoneSave(z, [onto], message("why.in_its_way"));
      break;
    }
    case "move_mark": {
      const c = find(action.id);
      const t = find(action.target);
      const marks = e.marks.filter(
        (m) =>
          m.kind === "quarry" &&
          m.by === c.id &&
          (!action.spell ||
            m.label.toLowerCase() === action.spell.toLowerCase().replace(/-/g, " ")) &&
          // The sworn enemy of an Oathbow stays the same (our addition).
          !Object.values(ctx.catalog.spells).some((x) => x.item_power && x.name === m.label),
      );
      const mark = marks[0] ?? fail(message("refusal.no_hunter_mark_hex", { name: c.name }));
      const old = find(mark.on);
      // "If the target drops to 0 Hit Points before this spell ends, you can take a Bonus Action".
      if (!outOfFight(ctx, old) && encounterCombatant(e, old.id, ctx).hp > 0) {
        fail(message("refusal.moves_once_drops_hit", { label: mark.label, old: old.name }));
      }
      if (outOfFight(ctx, t)) fail(message("refusal.already_defeated", { name: t.name }));
      // "move the mark to a new creature you can see within range"
      const source = Object.values(ctx.catalog.spells).find((x) => x.name === mark.label);
      if (source) checkSpellRange(c, source, [t]);
      takeAction(c, `move ${mark.label}`, true);
      mark.on = t.id;
      // Hex (SRD p. 140; P26): its Disadvantage goes along, on the ability chosen when it was cast.
      for (const m of e.marks) {
        if (m.kind === "modifier" && m.by === c.id && m.label === mark.label && m.on === old.id) {
          m.on = t.id;
        }
      }
      notes.push(message("mark.moved", { name: c.name, label: mark.label, target: t.name }));
      break;
    }
    case "compulsion_save": {
      // Compulsion (SRD p. 117; P26): after moving in the designated direction, repeat WIS save.
      const c = find(action.id);
      const mark =
        e.marks.find((m) => m.on === c.id && m.modifier?.compelled) ??
        fail(message("refusal.not_compelled", { name: c.name }));
      delete mark.word;
      const by = e.combatants.find((x) => x.id === mark.by);
      const view = by
        ? guarded(by, c, encounterCombatant(e, c.id, ctx))
        : encounterCombatant(e, c.id, ctx);
      const save = rollSavingThrow(view, "wis", mark.dc ?? 10, {
        rng,
        decide,
        against: ["charmed"],
      });
      result = save;
      notes.push(
        message("spell.compulsion_save", {
          name: c.name,
          success: save.success,
          save: saveText(save),
        }),
      );
      spendLegendaryResistance(c, save);
      if (save.success) {
        e.marks = e.marks.filter((m) => m !== mark);
        for (const eff of [...e.effects]) {
          if (eff.target === c.id && eff.source === mark.by && eff.label === mark.label) {
            endEffect(eff, message("why.saved"));
          }
        }
        if (by && !holdsSomeone(by.id, mark.label)) stopConcentrating(by, mark.label);
      }
      break;
    }
    case "end_zone": {
      const z =
        e.zones.find((x) => x.id === action.zone) ??
        fail(message("refusal.no_zone", { zone: action.zone }));
      if (z.planted) fail(message("refusal.pull_it_up", { label: z.label }));
      endZone(z, message("why.ended"));
      // The bead of a Delayed Blast Fireball: letting go of it ends the spell (P27).
      const by = z.unique === "delayed_blast" && e.combatants.find((x) => x.id === z.by);
      if (by) stopConcentrating(by, z.label, message("why.ended"));
      break;
    }
    case "pull_up": {
      const c = find(action.id);
      const z =
        e.zones.find((x) => x.id === action.zone && x.planted) ??
        fail(message("refusal.no_zone", { zone: action.zone }));
      const near =
        !c.position || !z.point || gridDistance(c.position, spaceOf(ctx, c), z.point, 1) <= 5;
      if (!near) refuse(message("refusal.too_far_to_pull", { name: c.name, label: z.label }));
      takeAction(c, "Magic");
      endZone(z, message("why.pulled_up", { name: c.name }));
      // Whoever else pulls it up has it then: its owner is without it for the rest of the fight.
      if (z.by === c.id && z.planted) setAway(c, z.planted, false);
      break;
    }
    case "end_effect": {
      const effect =
        e.effects.find((x) => x.id === action.effect) ??
        fail(message("refusal.no_effect", { effect: action.effect }));
      endEffect(effect, message("why.ended"));
      break;
    }
    case "check": {
      const c = find(action.id);
      if (c.defeated) fail(message("refusal.defeated", { name: c.name }));
      if (action.save) {
        // A saving throw on demand: rolled with the combatant's conditions, nothing applied.
        const view = encounterCombatant(e, c.id, ctx);
        const save = rollD20Test(
          view,
          { save: action.save },
          { rng, mode: action.mode, dc: action.dc ?? null },
        );
        result = save;
        notes.push(
          message("save.result", {
            name: c.name,
            ability: abilityMsg(action.save),
            automatic: save.automatic_failure ?? "none",
            total: save.total,
            dc: save.dc ?? "none",
            count: save.reasons.length,
            reasons: [...save.reason_messages],
            outcome: save.success === null ? "none" : save.success,
          }),
        );
        break;
      }
      const what = action.skill
        ? { skill: action.skill }
        : { ability: action.ability ?? fail(message("refusal.check_needs_skill_ability")) };
      checkRoll(c, what, action.dc ?? null, action.mode);
      break;
    }
    case "extend": {
      find(action.id).extended = true;
      break;
    }
    case "attack": {
      const c = find(action.id);
      canAct(c);
      acted.add(c.id);
      delete c.snowed; // It breaks the surface to attack (Under the Snow; P38).
      const legend = legendaryLine(encounterCombatant(e, c.id, ctx));
      if (legend && ![...legend.attacks, legend.uses].includes(action.attack))
        fail(message("refusal.not_in_legendary", { name: c.name, action: legend.name }));
      // "A familiar can't attack."
      if (c.summon?.cannot_attack) fail(message("refusal.summon_cant_attack", { name: c.name }));
      const t = find(action.target);
      const attacker = encounterCombatant(e, c.id, ctx);
      const line = attacker.attacks.find((a) => a.name === action.attack);
      const light = line?.properties.includes("light") ?? false;
      if (line?.granted_only && !action.granted)
        fail(message("refusal.no_granted_attacks_left", { name: c.name }));
      if (action.granted) {
        // An attack a feature granted this turn (Flurry of Blows), without spending an action.
        spendGranted(c, action.attack, t);
      } else if (action.cleave) {
        // SRD "Cleave": after a melee hit with this weapon, an attack against a second creature
        // within 5 feet of the first, once per turn; it isn't one of the Attack action's attacks. A hit
        // with an Opportunity Attack allows it too, on someone else's turn (our change).
        if (c.cleave_used) refuse(message("refusal.already_made_cleave_attack", { name: c.name }));
        const from =
          c.cleave ?? fail(message("refusal.hasnt_hit_creature_cleave", { name: c.name }));
        if (from.attack !== action.attack)
          fail(message("refusal.cleave_attack_made", { attack: from.attack }));
        if (from.target === t.id) fail(message("refusal.cleave_attack_against_second"));
        // "a second creature within 5 feet of the first" (SRD p. 90; our addition).
        if (!besideStruck(ctx, e, from, t))
          fail(message("refusal.cleave_attack_beside_first"));
        c.cleave = null;
        c.cleave_used = true;
      } else if (action.horde) {
        // Horde Breaker (Hunter, SRD p. 61; our addition): "Once on each of your turns when you make
        // an attack with a weapon, you can make another attack with the same weapon against a
        // different creature that is within 5 feet of the original target, that is within the
        // weapon's range, and that you haven't attacked this turn."
        onTurn(c, "attack");
        const told = { name: c.name, attack: action.attack };
        if (!attacker.rules.includes("horde_breaker"))
          fail(message("refusal.no_horde_breaker", { name: c.name }));
        const same = (c.horde ?? []).filter(
          (x) => x.attack === action.attack && x.thrown === !!action.thrown,
        );
        if (!same.length || c.features_used.includes("horde-breaker"))
          fail(message("refusal.no_horde", told));
        const near = same.some((x) => x.target !== t.id && besideStruck(ctx, e, x, t));
        if (!near || c.attacked_ids?.includes(t.id)) fail(message("refusal.horde_target"));
        c.features_used.push("horde-breaker");
      } else if (action.light_extra) {
        // SRD "Light": after attacking with a Light weapon in the Attack action, one extra attack
        // as a Bonus Action with a different Light weapon.
        onTurn(c, "attack");
        if (!light) fail(message("refusal.isnt_light_weapon", { attack: action.attack }));
        if (!c.light_attacks.length) {
          fail(message("refusal.hasnt_attacked_light_weapon", { name: c.name }));
        }
        const same = attacker.attacks.filter((a) => a.name === action.attack).length;
        if (same < 2 && c.light_attacks.every((name) => name === action.attack)) {
          fail(message("refusal.extra_attack_must_made", { attack: action.attack }));
        }
        // Nick: "as part of the Attack action instead of as a Bonus Action".
        const nick = line?.mastery === "Nick" && (action.mastery ?? true) === true;
        if (!nick && c.used.bonus_action)
          refuse(message("refusal.already_used_bonus_action", { name: c.name }));
        // SRD p. 90: "You can make this extra attack only once per turn", with Nick or without.
        if (c.light_extra_used)
          refuse(message("refusal.already_made_light_extra_attack", { name: c.name }));
        c.light_extra_used = true;
        if (nick) {
          c.nick_used = true;
          notes.push(message("mastery.nick", { name: c.name }));
        } else {
          c.used.bonus_action = true;
        }
      } else if (action.bonus) {
        // Scimitar of Speed (our addition): "you can make one attack with it as a Bonus Action".
        const reach = line?.bonus_attack;
        if (!reach) fail(message("refusal.no_bonus_attack", { attack: action.attack }));
        takeAction(c, action.attack, true);
      } else {
        const reaction = action.reaction || action.opportunity;
        if (action.opportunity) {
          if (line && line.kind !== "melee")
            fail(message("refusal.opportunity_attack_melee_attack"));
          // "one melee attack with a weapon or an Unarmed Strike" (p. 185).
          if (line?.spell_attack) fail(message("refusal.opportunity_attack_no_spell"));
          if (
            e.marks.some(
              (m) =>
                (m.kind === "staggered" || m.kind === "no_opportunity_attacks") && m.on === c.id,
            )
          ) {
            fail(message("refusal.cant_make_opportunity_attacks", { name: c.name }));
          }
          if (t.disengaged)
            fail(message("refusal.disengaged_movement_doesnt_provoke", { target: t.name }));
          if (!provokes(t)) fail(message("refusal.doesnt_provoke", { target: t.name }));
        }
        // Reactive Heads (P31): "For each head the hydra has beyond one, it gets an extra Reaction
        // that can be used only for Opportunity Attacks."
        if (action.opportunity && spareHeads(ctx, c) > 0)
          c.head_reactions = (c.head_reactions ?? 0) + 1;
        else spendAttack(c, reaction, line?.pact_weapon === true);
        if (action.by_reaction) {
          const own = c.monster === null ? undefined : monsterDef(ctx, c).reactions;
          const found = own?.find((x) => x.name === action.by_reaction);
          const does = found?.reacts;
          const uses = does?.to === "enters" || does?.to === "ally_drops" ? does.uses : null;
          if (!action.reaction || uses !== action.attack)
            fail(message("refusal.no_deed", { name: c.name, ability: action.by_reaction }));
          notes.push(message("reaction.uses", { name: c.name, reaction: action.by_reaction }));
        }
        if (light && !reaction) c.light_attacks.push(action.attack);
      }
      // Open Hand Technique: "Whenever you hit a creature with an attack granted by your Flurry
      // of Blows, you can impose one of the following effects on that target."
      if (action.technique) {
        const by = c.granted_attacks?.feature;
        if (!action.granted || (by && !by.endsWith(":flurry-of-blows")))
          fail(message("refusal.technique_flurry"));
        const ref = c.character !== null ? characterRef(ctx, c) : null;
        const rules = ref ? computePlaySheet(ref.build, ref.state, ctx.catalog).rules : [];
        if (!rules.includes("open_hand_technique"))
          fail(message("refusal.no_open_hand_technique", { name: c.name }));
      }
      spendDaily(c, dailyKey(ctx, c, action.attack), dailyUses(ctx, c, action.attack), action.attack);
      const thrown = action.thrown ? plainWeapon(c, action.attack) : null;
      result = attackOn(c, t, action.attack, action);
      // A thrown weapon leaves the hand: one less to throw (our addition).
      if (thrown && !(result as AttackResult).lost) {
        play(c, { type: "remove_item", id: thrown.id, qty: 1 });
        // Magic Weapon is on one weapon. Of several alike it is the first to be thrown.
        const gone = e.marks.filter(
          (m) => m.on === c.id && m.modifier?.weapon?.attack === action.attack,
        );
        e.marks = e.marks.filter((m) => !gone.includes(m));
        modifiersEnd(gone);
      }
      if (action.technique && (result as AttackResult).hit) {
        openHandTechnique(c, t, attacker, action.technique);
      }
      break;
    }
    case "save_action": {
      const c = find(action.id);
      onTurn(c, "act");
      canAct(c);
      if (c.expended.includes(action.ability))
        refuse(message("refusal.hasnt_recharged", { name: c.name, ability: action.ability }));
      delete c.snowed;
      const own = encounterCombatant(e, c.id, ctx);
      const legend = legendaryLine(own);
      // A legendary action's own save, or the ability that it uses (P33).
      const user = legend?.save ? { ...own, save_actions: [legend.save] } : own;
      if (legend && action.ability !== (legend.save ? legend.name : legend.uses))
        fail(message("refusal.not_in_legendary", { name: c.name, action: legend.name }));
      const line = user.save_actions.find((a) => a.name === action.ability);
      // "Bonus Actions" of a stat block cost one (P31), and part of a Multiattack nothing more.
      const cost = line?.cost === "bonus_action" ? "bonus_action" : "action";
      const part = cost === "action" && action.multiattack === true && c.used.action;
      if (cost === "action" && !part) freeAction(c);
      const readied = releasing?.id === c.id; // the reaction, spent at the end
      if (c.used[cost] && !readied && !part)
        refuse(
          cost === "action"
            ? message("refusal.already_used_action_turn", { name: c.name })
            : message("refusal.economy_used_turn", { name: c.name, what: cost }),
        );
      const attacksGiven = !part && action.multiattack && cost === "action" && !readied;
      spendDaily(c, dailyKey(ctx, c, action.ability), dailyUses(ctx, c, action.ability), action.ability);
      // Failing Breath (P38): "Never two turns in a row."
      const dear = defOf(ctx, c)?.actions.find((a) => a.name === action.ability);
      if (dear?.rests) {
        if (c.rested?.[dear.name] === e.round - 1)
          refuse(message("refusal.hasnt_recharged", { name: c.name, ability: dear.name }));
        c.rested = { ...c.rested, [dear.name]: e.round };
      }
      if (line?.sweeps) result = sweepThrough(c, user, line, action.path);
      else {
        const targets = line
          ? saveTargets(c, line, action.area, action.targets)
          : (action.targets ?? []);
        // The whirlwind is there first, whoever it catches: the djinni concentrates on it.
        if (line?.stays && line.area && action.area?.point) {
          tools.concentrate(c, line.name);
          e.zones.push(
            ZoneSchema.parse({
              id: `zone-${e.next_effect++}`,
              spell: line.name,
              label: line.name,
              ability: line.name,
              by: c.id,
              area: line.area,
              point: action.area.point,
              save: { ability: line.ability, on_success: line.on_success, dc: line.dc },
              triggers: ["enter"],
              unaffected: [c.id],
              saved: [...targets],
              concentration: true,
            }),
          );
        }
        startsBoiling(c, action.ability);
        result = saveEffectOn(c, user, action.ability, targets, action.cover, !!action.area);
      }
      if (dear?.costs_hp) {
        const key = `uses:${dear.name}`;
        c.daily_used[key] = (c.daily_used[key] ?? 0) + 1;
        if (c.daily_used[key] > dear.costs_hp.free) spendLife(c, dear.name, dear.costs_hp.hp);
      }
      if (!readied) c.used[cost] = true;
      // It takes the place of so many attacks, or none, of the Multiattack it belongs to.
      if (attacksGiven) c.attacks_left = encounterCombatant(e, c.id, ctx).attacks_per_action;
      if (action.multiattack) c.attacks_left = Math.max(0, c.attacks_left - (action.replaces ?? 0));
      if (line?.recharge) c.expended.push(action.ability);
      const turns = c.monster !== null ? monsterDef(ctx, c).actions : [];
      const next = turns.find((a) => a.name === action.ability)?.sequence;
      if (next) c.daily_used[next.of] = (c.daily_used[next.of] ?? 0) + 1;
      if (c.monster !== null && vanishes(c)?.ends_with.includes(action.ability)) acted.add(c.id);
      // Psychic Drain: it "uses Consume Memories and regains 5 (1d10) Hit Points" (p. 258; P33).
      const regains =
        legend && monsterDef(ctx, c).legendary_actions.find((a) => a.name === legend.name)?.regains;
      if (regains && !outOfFight(ctx, c)) {
        const { total: amount, rolls } = roll(regains, rng);
        rng.note?.({ kind: "item", by: c.id, dice: rolls, total: amount, why: legend.name });
        mends(c, amount);
        notes.push(message("monster.feeds", { name: c.name, amount }));
      }
      break;
    }
    case "roll": {
      // A free roll: the actor's dice (`rollByHand`) and what they cost; nothing spent or checked.
      const c = find(action.id);
      const w = action.what;
      if (w.type === "legendary" && c.monster === null) {
        fail(message("refusal.no_legendary_actions", { name: c.name }));
      }
      if (w.type === "feature" && c.character === null) {
        fail(message("refusal.no_class_features", { name: c.name }));
      }
      const ref = c.character !== null ? characterRef(ctx, c) : null;
      const character = ref ? { build: ref.build, state: ref.state } : undefined;
      // Its full stat block: an ability waiting to recharge can still be rolled (its Recharge is
      // a cost that can't be paid now).
      const whole = {
        ...e,
        combatants: e.combatants.map((x) => (x === c ? { ...x, expended: [] } : x)),
      };
      let r: ByHandRoll;
      try {
        r = rollWith(encounterCombatant(whole, c.id, ctx), w, {
          catalog: ctx.catalog,
          rng,
          ...(c.monster !== null ? { monster: monsterDef(ctx, c) } : {}),
          ...(character ? { character } : {}),
        });
      } catch (error) {
        if (error instanceof RangeError) fail(ruleReason(error));
        throw error;
      }
      const costs = checkCosts(r.costs, {
        catalog: ctx.catalog,
        name: c.name,
        ...(character ? { character } : {}),
        daily_used: c.daily_used,
        expended: c.expended,
      });
      result = byHand(c, r.action, r.name, r.slot_level, r.rolls, costs);
      notes.push(...r.messages); // a spell or legendary action whose effects are text
      break;
    }
    case "spend": {
      // A roll's costs paid: a character's through its play state, a monster's on its counters.
      const c = find(action.id);
      for (const cost of action.costs) {
        if (cost.type === "play") applyTo(c, [cost.action]);
        else if (cost.type === "daily") {
          const used = c.daily_used[cost.key] ?? 0;
          if (used < cost.per_day) c.daily_used[cost.key] = used + 1;
          else {
            refuse(
              message("refusal.used_today", { name: c.name, what: cost.name, count: cost.per_day }),
            );
          }
        } else if (!c.expended.includes(cost.name)) c.expended.push(cost.name);
        else refuse(message("refusal.hasnt_recharged_2", { name: c.name, action: cost.name }));
      }
      break;
    }
    case "legendary": {
      const c = find(action.id);
      if (c.monster === null) fail(message("refusal.no_legendary_actions", { name: c.name }));
      if (e.round === 0) fail(message("refusal.fight_hasnt_started"));
      if (currentCombatant(e)?.id === c.id) {
        refuse(message("refusal.takes_legendary_actions_after", { name: c.name }));
      }
      canAct(c);
      // "or otherwise unable to take actions" (p. 257).
      if (conditionSays(ctx, c, "no_actions"))
        refuse(message("refusal.babbling", { name: c.name }));
      if (lastingSays(e, c.id, "no_legendary"))
        refuse(message("refusal.no_legendary_actions_now", { name: c.name }));
      const def = monsterDef(ctx, c);
      const perRound = def.legendary_uses
        ? c.in_lair && def.legendary_uses.in_lair !== null
          ? def.legendary_uses.in_lair
          : def.legendary_uses.uses
        : 0;
      if (c.legendary_used >= perRound) {
        refuse(message("refusal.no_legendary_action_uses", { name: c.name }));
      }
      const user = encounterCombatant(e, c.id, ctx);
      const line =
        user.legendary_actions.find((a) => a.name === action.action) ??
        fail(
          message("refusal.no_legendary_action", {
            name: c.name,
            action: action.action,
            known: user.legendary_actions.map((a) => a.name),
          }),
        );
      // "each creature in a 15-foot Emanation originating from the kraken while it is underwater"
      if (def.legendary_actions.find((a) => a.name === line.name)?.underwater && !inWater(c))
        refuse(message("refusal.needs_water", { name: c.name, ability: line.name }));
      if (line.once_per_round && c.legendary_taken.includes(line.name)) {
        refuse(message("refusal.cant_take_again_until", { name: c.name, attack: line.name }));
      }
      if (c.legendary_used < perRound) c.legendary_used += 1; // forced: nothing more to spend
      if (line.once_per_round) c.legendary_taken.push(line.name);
      notes.push(
        message("legendary.action", {
          name: c.name,
          action: line.name,
          left: perRound - c.legendary_used,
        }),
      );
      delete c.legendary_owed;
      // Coffin Nail (P35): "that action has no effect".
      if (witch.coffinNail(c)) break;
      // The rest follows, one part after the other (P33).
      if (action.begins) {
        c.legendary_owed = { action: line.name, done: [] };
        break;
      }
      const needTarget = () =>
        find(action.target ?? fail(message("refusal.needs_target", { attack: line.name })));
      const attackable = (name: string) => user.attacks.some((a) => a.name === name);
      const attackWith = (name: string) => attackOn(c, needTarget(), name, action);
      if (line.attacks.length) {
        const attack =
          action.attack ??
          (line.attacks.length === 1
            ? (line.attacks[0] as string)
            : fail(message("refusal.choose_attack", { action: line.name, attacks: line.attacks })));
        if (!line.attacks.includes(attack)) {
          fail(
            message("refusal.one_attack_of", {
              action: line.name,
              attacks: line.attacks,
              attack,
            }),
          );
        }
        if (!attackable(attack)) fail(message("refusal.no_attack_roll_resolve", { attack }));
        result = attackWith(attack);
      } else if (line.uses && attackable(line.uses)) {
        result = attackWith(line.uses);
      } else if (line.uses && user.save_actions.some((a) => a.name === line.uses)) {
        const used = user.save_actions.find((a) => a.name === line.uses) as SaveActionLine;
        result = saveEffectOn(
          c,
          user,
          line.uses,
          saveTargets(c, used, action.area, action.targets),
          undefined,
          !!action.area,
        );
      } else if (def.legendary_actions.find((a) => a.name === line.name)?.casts) {
        // "uses Spellcasting to cast Fear": the spell, at its listed level, through this action.
        const cast = monsterSpells(def).find(
          (x) => x.section === "legendary_actions" && x.action === line.name,
        ) as ReturnType<typeof monsterSpells>[number];
        const spell =
          lookup(ctx.catalog.spells, cast.spell) ??
          fail(message("refusal.unknown_spell", { spell: cast.spell }));
        const slot_level = spell.level === 0 ? undefined : (cast.level ?? spell.level);
        const area = action.area ? spellArea(c, spell, action.area, [], slot_level) : null;
        const targets = area ?? action.targets ?? (action.target ? [action.target] : []);
        result = castBy(c, spell, targets, {
          slot_level,
          mode: action.mode,
          spellcasting: line.name,
          area: area !== null,
        });
      } else if (line.save) {
        result = saveEffectOn(
          c,
          { ...user, save_actions: [line.save] },
          line.name,
          saveTargets(c, line.save, action.area, action.targets),
          undefined,
          !!action.area,
        );
      } else {
        notes.push(message("legendary.text_only", { action: line.name }));
      }
      break;
    }
    case "feature": {
      const c = find(action.id);
      if (c.character === null) fail(message("refusal.no_class_features", { name: c.name }));
      const ref = characterRef(ctx, c);
      const f =
        computePlaySheet(ref.build, ref.state, ctx.catalog).actions.find(
          (a) => a.key === action.feature || a.name === action.feature,
        ) ?? fail(message("refusal.no_feature", { name: c.name, feature: action.feature }));
      // A spell that a feature casts needs words like any other (Magic Initiate; P28).
      const words = f.cast && lookup(ctx.catalog.spells, f.cast.spell);
      if (words && isVoiceless(ctx, e, c, { ...action, feature: f.key }))
        refuse(message("refusal.no_verbal", { name: c.name, spell: words.name }));
      const hush = modifiersOn(e, c.id).find(({ modifier: m }) => m.no_verbal);
      if (words && hush && /\bV\b/.test(words.components))
        fail(message("refusal.silenced", { name: c.name, label: hush.label }));
      if (f.halves_attack_damage || f.reduces_attack_damage) {
        fail(message("refusal.offered_when_attack_hits", { feature: f.name, name: c.name }));
      }
      if (action.summon && !f.summon && !f.cast) {
        fail(message("refusal.summon_choice", { spell: f.name, detail: "it summons nothing" }));
      }
      // Our additions, for the martial classes: when they can be used.
      const whole = computePlaySheet(ref.build, ref.state, ctx.catalog);
      if (f.while_active && !whole.toggles.some((x) => x.active && x.key === f.while_active))
        fail(message("refusal.only_while_active", { name: c.name, feature: f.name }));
      if (f.first_attack && c.attacked)
        refuse(message("refusal.first_attack_only", { name: c.name, feature: f.name }));
      const begun = c.used.action || c.used.bonus_action || c.attacked || c.moved > 0 || c.surged;
      if (f.turn_start && begun)
        refuse(message("refusal.turn_start_only", { name: c.name, feature: f.name }));
      if (f.restores?.for_slot || (f.restores && f.uses === null && f.economy === "initiative")) {
        const left = whole.play.uses.find((u) => u.key === f.restores?.key);
        if (f.restores.up_to === 1 && left && left.spent < left.max)
          fail(message("refusal.none_left_to_need", { feature: f.name }));
      }
      if (f.steadies && c.moved > 0)
        refuse(message("refusal.steady_after_move", { name: c.name, feature: f.name }));
      if (f.teleports && !c.blinks)
        refuse(message("refusal.blink_after_action", { name: c.name, feature: f.name }));
      if (f.vanishes && !inShadow(ctx, c))
        refuse(message("refusal.needs_shadow", { name: c.name, feature: f.name }));
      const step = f.key.endsWith(":step-of-the-wind") && c.fleet === true;
      // Deflect Attacks' redirect: right after the reaction took an attack's damage to 0.
      const deflected = f.after_damage_reduced
        ? (c.deflected ??
          fail(message("refusal.redirect_after_zero", { feature: f.name, name: c.name })))
        : null;
      const damageType =
        f.save?.damage &&
        ((deflected?.type as DamageType | null | undefined) ??
          action.damage_type ??
          (f.save.damage.types.length === 1
            ? f.save.damage.types[0]
            : fail(
                message("refusal.choose_damage_type", {
                  feature: f.name,
                  types: f.save.damage.types,
                }),
              )));
      if (damageType && f.save?.damage && !f.save.damage.types.includes(damageType)) {
        fail(message("refusal.damage_types", { feature: f.name, types: f.save.damage.types }));
      }
      const t = action.target ? find(action.target) : c;
      if (f.target === "self" && t !== c)
        fail(message("refusal.used_yourself", { feature: f.name }));
      if (f.target === "other" && !f.many && t === c)
        fail(message("refusal.used_another_creature", { feature: f.name }));
      // A feature that affects several creatures (Turn Undead) takes `targets`.
      const sphere = f.area?.shape === "sphere";
      if (f.area && !sphere && !action.area?.toward) {
        fail(message("rule.needs_direction_square_toward", { shape: f.area.shape }));
      }
      const { point, toward } = action.area ?? {};
      const within =
        f.area && areaTargets(c, f.area, sphere ? { point } : { toward }, f.range, f.name);
      if (sphere && action.target && !within?.includes(t.id)) {
        fail(message("refusal.not_in_area", { name: t.name, feature: f.name }));
      }
      const shares = f.shares ? divide(c, f, action.shares ?? {}) : null;
      const targets = within
        ? within.filter((id) => !(sphere && action.unaffected?.includes(id))).map(find)
        : f.many
          ? (
              action.targets ??
              fail(message("refusal.affects_several_creatures_give", { feature: f.name }))
            ).map(find)
          : [t];
      if (f.save)
        spareCharmer(
          c,
          targets.map(({ id }) => id),
        );
      if (f.most !== undefined && new Set(targets).size > f.most) {
        fail(message("refusal.too_many_targets", { feature: f.name, most: f.most }));
      }
      if (f.protects) {
        const cap = Math.max(1, whole.modifiers.cha);
        if (new Set(targets).size > cap) {
          fail(message("refusal.too_many_targets", { feature: f.name, most: cap }));
        }
      }
      const touched = action.cures ?? [];
      if (touched.length) {
        // Restoring Touch (Paladin, p. 55): "one or more of the following conditions", 5 points
        // each. Lay On Hands itself does the same for Poisoned (p. 54), in the same Bonus Action.
        const rules = computePlaySheet(ref.build, ref.state, ctx.catalog).rules;
        const all = ["blinded", "charmed", "deafened", "frightened", "paralyzed", "stunned"];
        const wrong = touched.find(
          (x, i) =>
            !(x === "poisoned" || (rules.includes("restoring_touch") && all.includes(x))) ||
            touched.indexOf(x) !== i ||
            !conditionsOf(ctx, t).has(x),
        );
        if (!f.heal?.pooled || !f.uses || wrong) {
          fail(message("refusal.no_restoring_touch", { name: c.name, target: t.name }));
        }
      }
      if (f.slot_restores !== undefined) {
        const { uses } = computePlaySheet(ref.build, ref.state, ctx.catalog).play;
        const spent = uses.find((u) => u.key === f.uses)?.spent ?? 0;
        if (!spent) fail(message("refusal.nothing_spent", { feature: f.name }));
      }
      const blade = f.hallows ? hallowable(c, action.weapon) : null;
      for (const x of targets) {
        if (f.sees && !canSee(e, ctx, c, x)) {
          refuse(
            message("refusal.cant_see_target", { name: c.name, target: x.name, what: f.name }),
          );
        }
        if (f.many && !f.protects && x === c)
          fail(message("refusal.doesnt_affect", { feature: f.name, name: c.name }));
        // "in a 30-foot Emanation originating from you" (Intimidating Presence, SRD p. 30): Total
        // Cover keeps a creature out of an area (p. 177). A ranged redirect needs a creature "that
        // isn't behind Total Cover" (Deflect Attacks, p. 51).
        // A ghost in a body is only out of reach of what isn't meant for Undead (Turn Undead).
        const forUndead =
          f.creature_types.length === 1 && /undead/i.test(f.creature_types[0] ?? "");
        const hidden = e.effects.some((y) => y.source === x.id && y.place === "possessing");
        if (
          (f.emanates || deflected?.melee === false) &&
          !(forUndead && hidden) &&
          x.position &&
          c.position
        ) {
          if (coverBetween(e, ctx, c, x).degree === "total")
            fail(message("refusal.behind_total_cover", { name: x.name, feature: f.name }));
        }
        // A redirect: "within 5 feet of yourself if the attack was a melee attack or … within 60
        // feet of yourself … if the attack was a ranged attack".
        const range = deflected ? (deflected.melee ? 5 : 60) : f.area ? null : f.range;
        const own = range === null ? null : checkedFeet(c, x);
        // One Shadow (P35): "she can measure a curse's range from the familiar".
        const shadow = f.save?.curse && own !== null ? witch.shadowOf(c) : null;
        const d = shadow && own !== null ? Math.min(own, feetApart(ctx, shadow, x) ?? own) : own;
        if (range !== null && d !== null && d > range) {
          refuse(
            message("refusal.feet_away_out_range_3", {
              other: x.name,
              d,
              feature: f.name,
              range,
            }),
          );
        }
        if (f.creature_types.length) {
          const type = creatureTypeOf(ctx, x).toLowerCase();
          if (!f.creature_types.some((y) => y.toLowerCase() === type)) {
            fail(message("refusal.not_creature_type", { name: x.name, types: f.creature_types }));
          }
        }
        for (const condition of f.removes) {
          if (!conditionsOf(ctx, x).has(condition)) {
            const name = lookup(ctx.catalog.conditions, condition)?.name ?? condition;
            fail(message("refusal.isnt", { other: x.name, name }));
          }
        }
      }
      if (f.marks_fate || f.save?.curse || f.needs_sight) {
        if (!f.needs_sight && alliesOf(e, c.id, t))
          fail(message("refusal.not_an_enemy", { feature: f.name }));
        // One Shadow (P35): "either of them can be the one who sees the target".
        const shadow = f.save?.curse ? witch.shadowOf(c) : null;
        if (!canSee(e, ctx, c, t) && !(shadow && canSee(e, ctx, shadow, t))) {
          const told = { name: c.name, target: t.name, what: f.name };
          refuse(message("refusal.cant_see_target", told));
        }
      }
      if (f.save?.curse) checkCurse(c, t, f.name);
      // "one additional action, except the Magic action": every feature that takes an action is one.
      if (f.economy === "action" && c.surged) {
        fail(message("refusal.action_surge_additional_action"));
      }
      if (f.economy === "reaction") {
        if (e.round === 0) fail(message("refusal.fight_hasnt_started"));
        canAct(c);
        if (action.fate) {
          // The Seer's charms: against a creature she has marked, a use of her own instead.
          if (!f.fate || !fatedBy(c, t)) {
            const told = { name: c.name, target: t.name, feature: f.name };
            fail(message("refusal.not_fated", told));
          }
          play(c, { type: "use", key: f.fate as string });
        } else {
          checkReaction(ctx, e, c, refuse);
          c.used.reaction = true;
        }
      } else if (f.economy === "before_fight") {
        if (e.round !== 0) fail(message("refusal.before_fight", { feature: f.name }));
      } else if (e.round === 0 && (f.cast?.summon || f.binds_blade)) {
        // Wild Companion or Pact of the Blade, used before the fight (our addition): nobody has a turn yet.
      } else if (f.economy === "initiative") {
        if (e.round > 1) refuse(message("refusal.at_initiative", { feature: f.name }));
      } else if (step) {
        // Fleet Step: "immediately after that Bonus Action", without another one (SRD p. 52).
        onTurn(c, `use ${f.name}`);
        canAct(c);
      } else if (f.economy === "free") {
        // A redirect follows the reaction, on the attacker's turn; converting a spell slot needs
        // no action at all (Font of Magic, Font of Inspiration, Restore Hurl Through Hell).
        // Superior Hunter's Prey, Eldritch Smite, Lifedrinker, Hurl Through Hell work once per turn,
        // including after an Opportunity Attack.
        if (
          !f.after_damage_reduced &&
          !f.spreads_mark &&
          !f.eldritch_smite &&
          !f.lifedrinker &&
          !f.hurls_through_hell &&
          !f.restores?.for_pact_slot &&
          !(f.restores?.for_slot && f.restores?.amount) &&
          f.slot_exchange?.direction !== "to_uses"
        ) {
          onTurn(c, `use ${f.name}`);
        }
        canAct(c);
      } else if (f.economy === "attack") {
        // "When you take the Attack action on your turn, you can replace one of your attacks".
        onTurn(c, `use ${f.name}`);
        canAct(c);
        spendAttack(c, false, f.commands_familiar === "attack" && !!ref.state.pact_weapon);
      } else {
        takeAction(c, f.name, f.economy === "bonus_action");
        // "As a Magic action": every feature that takes an action (Divine Spark, Turn Undead…).
        if (f.economy === "action") magicBy = c.id;
      }
      if (f.once_per_turn && c.features_used.includes(f.key)) {
        refuse(message("refusal.already_used_turn_2", { name: c.name, feature: f.name }));
      }
      if (f.per_turn) {
        // Twice-Marked Fate (P35): "twice each round, on two different enemies".
        const times = c.features_used.filter((x) => x.startsWith(`${f.key} `));
        if (times.length >= f.per_turn || times.includes(`${f.key} ${t.id}`))
          refuse(message("refusal.already_used_turn_2", { name: c.name, feature: f.name }));
      }
      if (f.after_hit && !c.hits.includes(t.id))
        fail(message("refusal.hasnt_hit_turn", { name: c.name, target: t.name }));
      const pactHit = (c.pact_hits ?? []).findLast((x) => x.on === t.id);
      const struck =
        f.after_hit_with === "pact"
          ? !!pactHit
          : (c.monk_hits ?? []).some(
              (x) => x.on === t.id && (x.unarmed || f.after_hit_with === "monk"),
            );
      if (f.after_hit_with && !struck)
        fail(message("refusal.hasnt_hit_turn", { name: c.name, target: t.name }));
      const vibrating = e.marks.find(
        (m) => m.kind === "vibrations" && m.by === c.id && m.on === t.id,
      );
      if (f.vibrations === "ends" && !vibrating)
        fail(message("refusal.no_vibrations", { name: c.name, target: t.name }));
      if (f.after_damage_reduced) c.deflected = null;
      if (f.extra_action && !c.used.action) {
        fail(message("refusal.take_your_action_gives", { feature: f.name }));
      }
      const on = f.many || f.area ? targets.map((x) => x.name) : t === c ? [] : [t.name];
      notes.push(
        message("feature.used", { name: c.name, feature: f.name, count: on.length, targets: on }),
      );
      if (f.slot_restores !== undefined) {
        // Holy Nimbus: "You can also restore your use of it by expending a level 5 spell slot".
        const least = f.slot_restores;
        const higher = f.slot_or_higher ? whole.play.spell_slots : [];
        const lowest = higher.find((x) => x.level >= least && x.spent < x.total)?.level;
        play(c, { type: "spend_slot", level: lowest ?? least });
        if (f.uses) play(c, { type: "restore_use", key: f.uses });
        break;
      }
      const pactBefore = whole.play.pact_magic?.spent ?? 0;
      if (!(touched.length && action.amount === undefined)) {
        play(c, { type: "use_feature", key: f.key, amount: action.amount, level: action.level });
      }
      if (f.magical_cunning) {
        // Magical Cunning (Warlock, SRD p. 72; P26): regains half (round up) of Pact Magic slots (or all with Eldritch Master).
        const pactAfter =
          computePlaySheet(ref.build, ref.state, ctx.catalog).play.pact_magic?.spent ?? 0;
        const count = Math.max(0, pactBefore - pactAfter);
        notes.push(message("feature.magical_cunning", { name: c.name, count }));
        subclasses.cunning(c);
      }
      if (touched.length && f.uses) {
        play(c, { type: "use", key: f.uses, amount: 5 * touched.length });
        for (const condition of touched) {
          cure(t, condition, message("why.restored", { spell: f.name }));
        }
      }
      if (blade) {
        startAttacking(c);
        // Sacred Weapon: "For 10 minutes or until you use this feature again, you add your Charisma
        // modifier to attack rolls you make with that weapon (minimum bonus of +1)".
        const { modifiers } = encounterCombatant(e, c.id, ctx);
        const hallowed = { attack: blade, bonus: Math.max(1, modifiers.cha) };
        const ends = { at: "start" as const, of: c.id, count: 100, skip_current: false };
        const modifier = ModifierSchema.parse({ hallowed });
        addModifiers(c, c.id, f.name, [{ modifier, ends }], false);
      }
      if (f.once_per_turn) c.features_used.push(f.key);
      if (f.per_turn) c.features_used.push(`${f.key} ${t.id}`);
      if (f.charm === "iron_nail") witch.ironNail(c, t, f.name);
      if (f.cauldron) usesCauldron(c, f, action, f.many ? targets : []);
      if (f.recalls) {
        const why = witch.recall(c);
        if (why) fail(why);
      }
      martialFeature(c, t, f, action.area?.point, action.level);
      if (f.subclass) {
        const { to } = action;
        subclasses.feature(c, t, f, action.amount, {
          ...(to ? { to } : {}),
          targets: (action.targets ?? []).map(find),
        });
      }
      subclasses.strides(c, f);
      if (f.binds_blade) {
        // Pact of the Blade (Warlock invocation, SRD p. 74; P26): conjure a Simple or Martial
        // Melee weapon or bond with a carried magic melee weapon.
        if (action.item) {
          const line = whole.attacks.find((a) => a.item === action.item);
          const inst = ref.state.inventory.find((i) => i.id === action.item);
          const magic = inst ? lookup(ctx.catalog.magic_items, inst.item) : null;
          const baseId =
            line?.base ??
            inst?.base ??
            (magic?.base?.ids?.length === 1 ? magic.base.ids[0] : (inst?.item ?? ""));
          const plain = lookup(ctx.catalog.weapons, baseId);
          if (!inst || !plain || plain.kind !== "melee") {
            fail(message("refusal.not_melee_weapon", { weapon: action.item }));
          }
          play(c, { type: "set_pact_weapon", weapon: plain.id, item: inst.id });
          notes.push(
            message("feature.pact_weapon", { name: c.name, weapon: line?.name ?? plain.name }),
          );
        } else {
          const want = action.weapon ?? "longsword";
          const plain =
            lookup(ctx.catalog.weapons, want) ??
            Object.values(ctx.catalog.weapons).find(
              (w) => w.name.toLowerCase() === want.toLowerCase(),
            );
          if (!plain || plain.kind !== "melee") {
            fail(message("refusal.not_melee_weapon", { weapon: want }));
          }
          play(c, { type: "set_pact_weapon", weapon: plain.id, item: null });
          notes.push(message("feature.pact_weapon", { name: c.name, weapon: plain.name }));
        }
      }
      if (f.protects) {
        // Gift of the Protectors (Warlock invocation, SRD p. 73; P26): write up to CHA mod names.
        e.marks = e.marks.filter((m) => !(m.by === c.id && m.modifier?.protector === c.id));
        const modifier = ModifierSchema.parse({ protector: c.id });
        for (const x of targets) {
          e.marks.push({
            kind: "modifier",
            label: f.name,
            by: c.id,
            on: x.id,
            ends: null,
            damage: null,
            modifier,
          });
        }
        notes.push(
          message("feature.protects", {
            name: c.name,
            targets: targets.map((x) => x.name).join(", "),
          }),
        );
      }
      if (f.eldritch_smite) {
        // Eldritch Smite (Warlock invocation, SRD pp. 72-73; P26): expend a Pact Magic slot to deal
        // (1 + slot level)d8 Force damage and knock a Huge or smaller target Prone.
        const slotLevel = whole.play.pact_magic?.slot_level ?? 0;
        play(c, { type: "spend_pact_slot" });
        const dice = `${1 + slotLevel}d8`;
        const amount = rollDamage([{ dice, bonus: 0, type: "force" }], {
          rng,
          critical: pactHit?.critical,
        }).total;
        const canProne = action.prone !== false && sizeOf(ctx, t) !== "gargantuan";
        applyTo(t, [{ type: "damage", instances: [{ amount, type: "force" }] }]);
        const proned = canProne && !outOfFight(ctx, t);
        if (proned) applyTo(t, [{ type: "add_condition", condition: "prone" }]);
        notes.push(
          message("feature.eldritch_smite", {
            name: c.name,
            target: t.name,
            amount,
            prone: proned ? "true" : "false",
          }),
        );
      }
      if (f.lifedrinker) {
        // Lifedrinker (Warlock invocation, SRD p. 73; P26): 1d6 Necrotic/Psychic/Radiant damage
        // and optionally expend one Hit Point Die to regain rolled + CON mod HP (min 1).
        const allowed: DamageType[] = ["necrotic", "psychic", "radiant"];
        const dtype = (action.damage_type ?? "necrotic") as DamageType;
        if (!allowed.includes(dtype)) {
          fail(message("refusal.damage_types", { feature: f.name, types: allowed }));
        }
        const amount = rollDamage([{ dice: "1d6", bonus: 0, type: dtype }], {
          rng,
          critical: pactHit?.critical,
        }).total;
        applyTo(t, [{ type: "damage", instances: [{ amount, type: dtype }] }]);
        let healed = false;
        let hp = 0;
        const hasDice = whole.play.hit_dice.some((h) => h.spent < h.total);
        // Chill Touch and the like: it can't regain Hit Points, so no die is spent on it.
        const barred = noHealingOf(c);
        const wantsHeal =
          !barred &&
          (action.heal === true ||
            (action.heal === undefined && hasDice && whole.play.hp.current < whole.play.hp.max));
        if (barred && action.heal === true)
          notes.push(message("mark.no_healing_blocks", { name: c.name, label: barred.label }));
        if (wantsHeal) {
          const before = computePlaySheet(ref.build, ref.state, ctx.catalog).play.hp.current;
          play(c, { type: "spend_hit_die" });
          const after = computePlaySheet(ref.build, ref.state, ctx.catalog).play.hp.current;
          hp = Math.max(0, after - before);
          healed = true;
        }
        notes.push(
          message("feature.lifedrinker", {
            name: c.name,
            target: t.name,
            amount,
            type: dtype,
            healed: healed ? "true" : "false",
            hp,
          }),
        );
      }
      if (f.hurls_through_hell) {
        // Hurl Through Hell (Fiend Patron L14, SRD p. 76; P26): CHA save vs spell save DC; on fail,
        // 8d10 Psychic if non-Fiend, disappears and Incapacitated until the end of your next turn.
        const dc =
          encounterCombatant(e, c.id, ctx).spellcasting[0]?.save_dc ??
          8 + whole.proficiency_bonus + whole.modifiers.cha;
        const view = guarded(c, t, encounterCombatant(e, t.id, ctx));
        const save = rollSavingThrow(view, "cha", dc, { rng, decide });
        result = save;
        spendLegendaryResistance(t, save);
        if (save.success) {
          notes.push(
            message("feature.save", {
              name: t.name,
              success: true,
              save: saveText(save),
              damage: false,
              amount: 0,
              type: "",
            }),
          );
        } else {
          const isFiend = creatureTypeOf(ctx, t).toLowerCase() === "fiend";
          const amount = isFiend
            ? 0
            : rollDamage([{ dice: "8d10", bonus: 0, type: "psychic" }], { rng }).total;
          notes.push(
            message("feature.hurl_through_hell", {
              name: c.name,
              target: t.name,
              damaged: !isFiend ? "true" : "false",
              amount,
            }),
          );
          if (amount > 0) {
            applyTo(t, [{ type: "damage", instances: [{ amount, type: "psychic" }] }]);
          }
          if (!t.defeated) {
            sendAway(c, t, f.name);
            const ends = {
              at: "end" as const,
              of: c.id,
              count: 1,
              skip_current: current()?.id === c.id,
            };
            applyTo(t, [{ type: "add_condition", condition: "incapacitated" }]);
            addEffects(t, ["incapacitated"], {
              source: c.id,
              label: f.name,
              concentration: false,
              ends,
            });
          }
        }
      }
      if (f.commands_familiar) {
        // Pact of the Chain (SRD p. 74; P26): forgo 1 attack + familiar uses Reaction to attack;
        // Investment of the Chain Master: Bonus Action commands familiar to take the Attack action.
        const fam = action.familiar
          ? find(action.familiar)
          : e.combatants.find(
              (x) =>
                x.summon?.by === c.id && x.summon.source === "find-familiar" && !outOfFight(ctx, x),
            );
        if (
          !fam ||
          fam.summon?.by !== c.id ||
          fam.summon.source !== "find-familiar" ||
          outOfFight(ctx, fam)
        ) {
          fail(message("refusal.no_familiar", { name: c.name }));
        }
        canAct(fam);
        if (f.commands_familiar === "attack") {
          if (!canReact(e, ctx, fam.id)) {
            fail(message("refusal.familiar_no_reaction", { familiar: fam.name }));
          }
          fam.used.reaction = true;
        }
        const famView = encounterCombatant(e, fam.id, ctx);
        const attackName =
          action.attack ??
          famView.attacks[0]?.name ??
          fail(message("refusal.no_attack", { name: fam.name }));
        result = attackOn(fam, t, attackName, {
          damage_type: action.damage_type as "necrotic" | "psychic" | "radiant" | undefined,
        });
      }
      // A spell cast through the feature, its uses spent instead of a slot (Wild Companion).
      if (f.cast) {
        const spell =
          lookup(ctx.catalog.spells, f.cast.spell) ??
          fail(message("refusal.unknown_spell", { spell: f.cast.spell }));
        const aimed = action.targets ?? (action.target ? [action.target] : []);
        const cast = castBy(c, spell, aimed, { no_slot: true });
        result = cast;
        if (spell.mechanics?.summon) {
          summonCreatures(c, spell, cast, action.summon, f.cast.summon);
        }
      }
      // Creatures the feature brings itself (a companion).
      if (f.summon) {
        bringCreatures(
          c,
          f.summon.spec,
          {
            source: f.key,
            label: f.name,
            concentration: false,
            level: 0,
            ...(f.summon.spec.rounds ? { rounds: f.summon.spec.rounds } : {}),
          },
          f.summon.vars,
          action.summon,
        );
      }

      for (const [x, amount] of shares ?? []) {
        mends(x, amount);
        notes.push(message("feature.heals", { name: x.name, amount }));
      }
      const heals = !(touched.length && action.amount === undefined);
      if (f.heal && heals && f.target !== "self" && !(f.area && !action.target)) {
        const amount = f.heal.pooled
          ? (action.amount as number)
          : healing(t, [{ dice: f.heal.dice, bonus: f.heal.bonus, type: "healing" }]);
        mends(t, amount);
        notes.push(message("feature.heals", { name: t.name, amount }));
      }
      for (const condition of f.removes) {
        if (!cures(t, condition) || !sheds(t, condition)) continue;
        const name = lookup(ctx.catalog.conditions, condition)?.name ?? condition;
        notes.push(message("feature.removes", { name: t.name, condition: name }));
      }
      if (f.extra_action) {
        c.used.action = false;
        c.attacks_left = 0;
        c.surged = true;
      }
      for (const also of f.also) {
        if (also === "dash") c.extra_movement += speedOf(ctx, c, e);
        if (also === "disengage") c.disengaged = true;
        if (also === "dodge") c.dodging = true;
      }
      if (f.attacks) c.granted_attacks = { ...f.attacks, feature: f.key };
      subclasses.inspires(c, f);
      if (f.marks_fate) {
        const ends = { at: "end" as const, of: t.id, count: 1, skip_current: false };
        e.marks.push({ kind: "fated", label: f.name, by: c.id, on: t.id, ends, damage: null });
        notes.push(message("mark.fated", { name: c.name, target: t.name }));
      }
      if (f.save) {
        const fs = f.save;
        // Damage is rolled once for every creature (SRD "Damage against Multiple Targets").
        const rolled =
          fs.damage && damageType
            ? rollDamage([{ dice: fs.damage.dice, bonus: fs.damage.bonus, type: damageType }], {
                rng,
              }).total
            : null;
        const ends: EffectEnd = fs.until_its_turn
          ? { at: "start", of: t.id, count: 1, skip_current: false }
          : fs.until_its_turn_ends
            ? { at: "end", of: t.id, count: 1, skip_current: current()?.id === t.id }
            : fs.rounds
              ? { at: "start", of: c.id, count: fs.rounds, skip_current: false }
              : { at: "start", of: c.id, count: 1, skip_current: false };
        // Sear Undead (Cleric, p. 38): "you can roll a number of d8s equal to your Wisdom modifier
        // (minimum of 1d8) … Each Undead that fails its saving throw against that use of Turn
        // Undead takes Radiant damage equal to the roll's total. This damage doesn't end the turn
        // effect": it is dealt before the conditions start.
        const own = computePlaySheet(ref.build, ref.state, ctx.catalog);
        const sears = f.key.endsWith(":turn-undead") && own.rules.includes("sear_undead");
        const seared = sears
          ? rollDamage(
              [{ dice: `${Math.max(1, own.modifiers.wis)}d8`, bonus: 0, type: "radiant" }],
              { rng },
            ).total
          : 0;
        for (const x of targets) {
          const cover = f.area
            ? coverFor(c, x, undefined, { area: true, relevant: fs.ability === "dex" })
            : undefined;
          const view = guarded(c, x, withCover(encounterCombatant(e, x.id, ctx), cover));
          const save = against({ by: c, what: fs.curse ? "curse" : "effect" }, () =>
            rollSavingThrow(view, fs.ability, fs.dc, {
              rng,
              decide,
              against: fs.conditions,
              modes: [...(fs.curse ? witch.baleful(c) : []), ...subclasses.dazzles(c, x, f)],
            }),
          );
          result = save;
          extendRage(c, x); // "Force an enemy to make a saving throw"
          const conditions = fs.conditions.filter((y) => !view.condition_immunities.includes(y));
          const amount =
            rolled === null
              ? 0
              : save.success
                ? fs.damage?.half
                  ? Math.floor(rolled / 2)
                  : 0
                : rolled;
          notes.push(
            message("feature.save", {
              name: x.name,
              success: save.success,
              save: saveText(save),
              damage: rolled !== null,
              amount,
              type: damageType ?? "",
            }),
          );
          spendLegendaryResistance(x, save);
          if (amount > 0)
            applyTo(x, [{ type: "damage", instances: [{ amount, type: damageType }] }]);
          if (seared && !save.success) {
            const instances = [{ amount: seared, type: "radiant" }];
            const told = { label: "Sear Undead", name: x.name, dealt: dealtMsg(instances) };
            notes.push(message("effect.turn_damage", told));
            applyTo(x, [{ type: "damage", instances }]);
          }
          if (!save.success && conditions.length && !outOfFight(ctx, x)) {
            const had = cursesOf(e, ctx, x.id, c.id).length;
            applyTo(
              x,
              conditions.map((condition) => ({ type: "add_condition", condition }) as const),
            );
            addEffects(x, conditions, {
              source: c.id,
              label: f.name,
              concentration: false,
              ends: { ...ends },
              ends_on: [...fs.ends_on],
              ...(fs.dazes ? { dazes: true } : {}),
              ...(fs.curse && fs.rounds
                ? { repeat_save: { ability: fs.ability, dc: fs.dc, too_soon: true } }
                : fs.repeats
                  ? { repeat_save: { ability: fs.ability, dc: fs.dc } }
                  : {}),
            });
            if (fs.curse) witch.landed(c, x, f.name, had, true);
          }
          if (save.success && fs.curse) {
            // "If the creature succeeds by using Legendary Resistance, the Curse Point is spent" (P35).
            const spent = save.legendary_resistance;
            if (f.uses && !spent) play(c, { type: "restore_use", key: f.uses, amount: f.cost });
            const what = { kind: "curse_resisted" as const, label: f.name, by: c.id, on: x.id };
            e.marks.push({ ...what, ends: null, damage: null });
            const told = { name: x.name, label: f.name };
            notes.push(message(spent ? "curse.resisted_legendary" : "curse.resisted", told));
          }
          if (save.success) {
            const until = { at: "start" as const, of: c.id, count: 1, skip_current: false };
            if (fs.on_success.includes("speed_halved")) {
              e.marks.push({
                kind: "speed_halved",
                label: f.name,
                by: c.id,
                on: x.id,
                ends: { ...until },
                damage: null,
              });
              notes.push(
                message("feature.speed_halved", { feature: f.name, target: x.name, name: c.name }),
              );
            }
            if (fs.on_success.includes("advantage_against")) {
              e.marks.push({
                kind: "advantage_against",
                label: f.name,
                by: c.id,
                on: x.id,
                ends: { ...until },
                damage: null,
              });
              notes.push(message("mark.advantage_against", { label: f.name, target: x.name }));
            }
          }
        }
      }
      if (f.inspiration_die) {
        t.inspiration = { die: f.inspiration_die, by: c.id };
        notes.push(message("inspiration.given", { name: t.name, die: f.inspiration_die }));
      }
      break;
    }
    case "cast": {
      const c = find(action.id);
      canAct(c);
      const spell = asCastBy(
        ctx,
        c,
        lookup(ctx.catalog.spells, action.spell) ??
          fail(message("refusal.unknown_spell", { spell: action.spell })),
      );
      if (lastingSays(e, c.id, "befuddled")) fail(message("refusal.befuddled", { name: c.name }));
      if (highest.deadened(c)) fail(message("refusal.antimagic", { name: c.name }));
      // Weak Spot (P38).
      if (lastingSays(e, c.id, "no_spells"))
        refuse(message("refusal.no_spells_now", { name: c.name }));
      if (conditionSays(ctx, c, "no_harm") && hurts(spell))
        refuse(message("refusal.no_harm", { name: c.name }));
      if (subclasses.stolenFrom(c, action.spell))
        fail(message("refusal.stolen", { name: c.name, spell: spell.name }));
      if (action.from_double) comesHome = subclasses.standsIn(c, spell, action.targets ?? []);
      // Wish (p. 175): "duplicate any other spell of level 8 or lower. If you use it this way, you
      // don't need to meet any requirements to cast that spell, including costly components."
      const wish = action.wish ? (lookup(ctx.catalog.spells, "wish") as SpellDef) : null;
      if (wish && (spell === wish || spell.level > 8 || action.free || action.item))
        fail(message("refusal.wish", { spell: spell.name }));
      // Psychic Spells (Great Old One; P53) is for Warlock spells, not for an item's or a Wish.
      const ofPact =
        c.character !== null && !action.item && isWarlocks(characterRestSheet(c), spell.id);
      const { rules: unspoken } = encounterCombatant(e, c.id, ctx);
      if (isVoiceless(ctx, e, c, action))
        refuse(message("refusal.no_verbal", { name: c.name, spell: spell.name }));
      // Through a magic item (our addition): no slot, no components, and the item pays.
      const through = action.item ? powerFor(c, action.item, action.power) : null;
      if (through && through.spell !== spell) {
        fail(message("refusal.cant_cast", { name: c.name, spell: spell.name }));
      }
      if (!through && spell.item_power) {
        fail(message("refusal.cant_cast", { name: c.name, spell: spell.name }));
      }
      // Elder Champion (Oath of the Ancients; our addition): "you can cast it using a Bonus Action".
      const swift =
        action.bonus_action === true &&
        !through &&
        // Spell Breaker (Abjurer; our addition): "you can cast Dispel Magic as a Bonus Action".
        (encounterCombatant(e, c.id, ctx).rules.includes("swift_spells") ||
          (spell.id === "dispel-magic" &&
            encounterCombatant(e, c.id, ctx).rules.includes("spell_breaker")) ||
          // Improved Illusions (Illusionist; P53): Minor Illusion "as a Bonus Action".
          (spell.id === "minor-illusion" &&
            encounterCombatant(e, c.id, ctx).rules.includes("improved_illusions")) ||
          // "spells with a casting time of an action have one of a Bonus Action" (P53).
          subclasses.surging(c, "quick"));
      if (action.bonus_action && !through && !swift)
        fail(message("refusal.not_an_action", { power: spell.name }));
      const charges = through ? (action.charges ?? through.power.cost) : 0;
      if (through && !through.charges.includes(charges)) {
        fail(message("refusal.no_charges_left", { item: through.item.name }));
      }
      let what: "action" | "bonus_action" | "reaction" = "action";
      // Outside a fight there are no turns: any casting time, no action economy (a ritual, Find
      // Familiar's hour).
      const outside = e.round === 0;
      let slot_level = action.slot_level;
      let spellcasting: string | undefined;
      let line: ReturnType<typeof monsterSpells>[number] | undefined;
      // Hellfire Spellcasting (P32): the second of two spells comes with the same action.
      let twice: string | undefined;
      let sequel: EncounterCombatant["casts_on"] | null = null;
      const legend = releasing?.legendary;
      if (legend && (through || wish || action.via !== legend))
        fail(message("refusal.not_in_legendary", { name: c.name, action: legend }));
      if (through) {
        const { power } = through;
        const lowest = Math.max(spell.level, power.level ?? 0);
        slot_level = spell.level === 0 ? undefined : lowest + charges - power.cost;
        if (!outside) payEconomy(c, power, spell.name, action.bonus_action);
      } else if (c.character !== null) {
        const ref = characterRef(ctx, c);
        const known = computePlaySheet(ref.build, ref.state, ctx.catalog).spells;
        const own = wish ?? spell;
        const lent = subclasses.stolenBy(c, own.id);
        if (!action.free && !lent && !known.some((x) => x.id === own.id))
          fail(message("refusal.cant_cast", { name: c.name, spell: own.name }));
        // Divine Intervention casts any of them with a Magic action (P22).
        what = outside || freeCastAs(c, action.free) ? "action" : castingEconomy(own);
        if (wish) slot_level = spell.level || undefined;
      } else {
        // A monster casts it through an action that lists it (legendary ones: `legendary`).
        try {
          line = monsterCastLine(monsterDef(ctx, c), c.name, wish ?? spell, action.via, legend);
          // "Beast or Humanoid form only, no Temporary Hit Points gained" in a stat block: a
          // disguise, which does nothing in a fight (P27).
          if (isDisguise(line))
            fail(message("refusal.disguise", { spell: spell.name, name: c.name }));
        } catch (error) {
          if (error instanceof RangeError) fail(ruleReason(error));
          throw error;
        }
        what =
          line.section === "bonus_actions"
            ? "bonus_action"
            : line.section === "reactions"
              ? "reaction"
              : "action";
        // "always cast at its lowest possible level and can't be cast at a higher level"
        const fixed = spell.level === 0 ? undefined : ((wish ? null : line.level) ?? spell.level);
        if (action.slot_level !== undefined && action.slot_level !== fixed) {
          fail(
            message("refusal.fixed_level", { name: c.name, spell: spell.name, level: fixed ?? 0 }),
          );
        }
        slot_level = fixed;
        spellcasting = line.action;
        twice = monsterDef(ctx, c)[line.section].find((x) => x.name === line?.action)?.casts?.twice;
        sequel = c.casts_on?.via === line.action ? c.casts_on : null;
        if (sequel?.spell && sequel.spell !== spell.id) {
          const only = lookup(ctx.catalog.spells, sequel.spell)?.name ?? sequel.spell;
          fail(message("refusal.only_with", { name: c.name, spell: only }));
        }
        if (line.recharge && !sequel && c.expended.includes(line.action)) {
          refuse(message("refusal.hasnt_recharged_2", { name: c.name, action: line.action }));
        }
      }
      const released = releasing?.id === c.id;
      // Metamagic (SRD Sorcerer): one option, its Sorcery Points spent; `cast` is the spell as
      // the option changes it (range, components, damage type).
      const meta = action.metamagic ?? null;
      const first = meta ? checkMetamagic(c, spell, meta, action.damage_type) : null;
      // Sorcery Incarnate (Sorcerer, SRD p. 67; our addition): "while your Innate Sorcery feature is
      // active, you can use up to two of your Metamagic options on each spell you cast".
      const more = action.metamagic_more ?? null;
      if (more) {
        const ref = c.character === null ? null : characterRef(ctx, c);
        const sheet = ref && computePlaySheet(ref.build, ref.state, ctx.catalog);
        const both = sheet?.rules.includes("sorcery_incarnate") && hasInnateSorcery(sheet);
        if (!both || !meta || more.option === meta.option)
          fail(message("refusal.one_metamagic", { name: c.name }));
      }
      const second = more
        ? checkMetamagic(c, first?.spell ?? spell, more, first?.damage_type ?? action.damage_type, {
            cost: first?.cost ?? 0,
            free: first?.free ?? false,
          })
        : null;
      const metamagic = [first, second].filter((x) => x !== null);
      const metas = [meta, more].filter((x) => x !== null);
      const metaOf = (option: MetamagicOption) => metas.find((x) => x.option === option);
      const transmuted = second?.damage_type ?? first?.damage_type;
      const owed = {
        cost: metamagic.reduce((sum, x) => sum + (x.short ? 0 : x.cost), 0),
        free: metamagic.some((x) => x.free),
      };
      const payMetamagic = (): void => {
        for (const x of metamagic) {
          if (x.free) c.free_metamagic = true;
          // Forced past a lack of Sorcery Points (`force`): nothing to spend.
          else if (!x.short) play(c, { type: "use", key: x.pool, amount: x.cost });
        }
      };
      const quickened = !!metaOf("quickened");
      const changed: SpellDef = second?.spell ?? first?.spell ?? spell;
      // Psychic Spells (Great Old One; P53): "you can change its damage type to Psychic".
      const minds =
        ofPact &&
        !outside &&
        !through &&
        action.damage_type === "psychic" &&
        canTurnPsychic(spell) &&
        encounterCombatant(e, c.id, ctx).rules.includes("psychic_spells");
      const plainCast = minds ? psychicSpell(changed) : changed;
      // Divine Intervention and the like cast it with a use of their own, not with a slot (P22).
      const free = action.free ? freeCast(c, spell, action.free, slot_level) : null;
      spokenOnly =
        !!line &&
        !!monsterDef(ctx, c)[line.section].find((x) => x.name === line?.action)?.casts?.spoken;
      wordsCast = spokenOnly || free?.key.endsWith(":focus-points") === true;
      preys = preysWith(c, line?.action);
      if (free?.magic_action) what = "action";
      if (free?.bonus_action) what = "bonus_action";
      if (free?.key.endsWith(":mantle-command")) subclasses.majesty(c);
      if (free?.in_shadow && !inShadow(ctx, c)) {
        refuse(message("refusal.not_in_shadow", { name: c.name, feature: free.name }));
      }
      // "provided that you can speak, and the target can hear you" (P37)
      if (free?.heard || spokenOnly) {
        const deaf = (action.targets ?? []).map(find).find((t) => !hears(t));
        if (deaf) fail(message("refusal.cant_hear", { name: deaf.name, caster: c.name }));
      }
      // Shadow Arts (Warrior of Shadow; our addition): Darkness for 1 Focus Point.
      if (free?.key.endsWith(":shadow-arts")) {
        const ref = characterRef(ctx, c);
        const { uses } = computePlaySheet(ref.build, ref.state, ctx.catalog).play;
        const focus = uses.find((u) => u.key.endsWith(":focus-points"));
        if (!focus || focus.spent >= focus.max)
          fail(message("refusal.none_left", { name: c.name, feature: free.name }));
        else play(c, { type: "use", key: focus.key });
      }
      const longer = spell.mechanics?.longer
        ?.filter((x) => x.level <= (slot_level ?? spell.level))
        .at(-1);
      if (quickened) {
        if (what !== "action") fail(message("refusal.quickened_action", { spell: spell.name }));
        what = "bonus_action";
      } else if (swift) {
        if (what !== "action") fail(message("refusal.not_an_action", { power: spell.name }));
        what = "bonus_action";
      }
      // One spell slot per turn; Quickened Spell and level 1+ spells.
      // Dragon Companion (Draconic Sorcery, p. 70; P24): "you can modify it so that it doesn't
      // require Concentration. If you do so, the spell's duration becomes 1 minute".
      if (action.unbound) {
        const lets = UNBOUND[spell.id];
        const may = c.character !== null && lets && characterRestSheet(c).rules.includes(lets);
        if (!may) fail(message("refusal.needs_concentration", { name: c.name, spell: spell.name }));
      }
      const lasts =
        longer ??
        (action.unbound || free?.blessed ? { duration: "1 minute", concentration: false } : null);
      const lasting: SpellDef = lasts
        ? { ...plainCast, duration: lasts.duration, concentration: lasts.concentration }
        : spokenOnly
          ? { ...plainCast, components: "" }
          : plainCast;
      // Psionic Sorcery (Aberrant Sorcery; P53): no Verbal or Somatic components, and Material ones
      // only when the spell uses them up or they have a price.
      const costly = /\bM\b.*(\bGP\b|consume)/i.exec(lasting.components)?.[0] ?? "";
      const { rules: known } = encounterCombatant(e, c.id, ctx);
      const needed = through ? lasting.components : neededComponents(lasting, known, ofPact);
      const cast: SpellDef = { ...lasting, components: free?.silent ? costly : needed };
      // Extra Attack of the College of Valor: "you can cast one of your cantrips that has a casting
      // time of an action in place of one of those attacks" (our addition).
      const inAttack = action.in_attack === true;
      if (inAttack) {
        const { rules } = encounterCombatant(e, c.id, ctx);
        // War Magic and Improved War Magic of the Eldritch Knight: a level 1 or 2 Wizard spell takes
        // the place of two attacks.
        const plain = what === "action" && !quickened && !outside && !through;
        // Cast with a higher slot it is a spell of that level.
        const wizardly = spell.lists.includes("wizard");
        const larger = spell.level > 0 && (action.slot_level ?? spell.level) < 3 && wizardly;
        const may =
          spell.level === 0
            ? rules.includes("cantrip_attack") || (wizardly && rules.includes("war_magic"))
            : larger && rules.includes("spell_in_attacks");
        if (!plain || !may || releasing?.id === c.id)
          fail(message("refusal.cant_cast", { name: c.name, spell: spell.name }));
        // Once in each Attack action, so again after an Action Surge.
        if (c.attacks_left > 0 && c.features_used.includes(CANTRIP_ATTACK))
          refuse(message("refusal.already_used_turn", { name: c.name, again: "Extra Attack" }));
      }
      const recovery = action.recovery === true;
      if (recovery) {
        // Natural Recovery (Circle of the Land, SRD p. 46; our addition): "one of the level 1+ spells
        // that you have prepared from your Circle Spells feature without expending a spell slot".
        const ref = c.character !== null ? characterRef(ctx, c) : null;
        const sheet = ref && computePlaySheet(ref.build, ref.state, ctx.catalog);
        const fits = sheet?.recovery_spells.includes(spell.id) && spell.level > 0;
        const own = slot_level === undefined || slot_level === spell.level;
        if (!fits || !own || action.pact)
          fail(message("refusal.no_recovery", { name: c.name, spell: spell.name }));
        play(c, { type: "use", key: "druid:natural-recovery-spell" });
      }
      // In the place of attacks of its Multiattack, or with it, a spell takes no action of its own (P32).
      const inMultiattack = action.multiattack === true && line?.section === "actions";
      if (action.multiattack && !inMultiattack)
        fail(message("refusal.cant_cast", { name: c.name, spell: spell.name }));
      const part = !!sequel || (inMultiattack && c.used.action);
      /** What casting it takes of the turn, whether or not anything stopped the spell. */
      const spendTurn = (): void => {
        if (inMultiattack && !released) {
          if (!part) c.attacks_left = encounterCombatant(e, c.id, ctx).attacks_per_action;
          c.attacks_left = Math.max(0, c.attacks_left - (action.replaces ?? 0));
        }
        if (!released) c.used[what] = true;
        if (what === "action" && !inAttack) delete c.first_action;
        if (sequel) delete c.casts_on;
        else if (twice && line && !released)
          c.casts_on = { via: line.action, spell: spell.id === twice ? null : twice };
      };
      const slotted =
        !through &&
        c.character !== null &&
        (spell.level > 0 || !!wish) &&
        !free &&
        !recovery &&
        !(released && releasing?.held);
      const thisCast = { level: (wish ?? spell).level, slotted, quickened };
      // The slot it takes: Wish's own, whatever it duplicates.
      const paid = wish ? 9 : (slot_level ?? spell.level);
      if (!outside && !through) {
        for (const why of castTurnRefusals(c.name, c.cast_this_turn, thisCast)) refuse(why);
      }
      if (!outside && !through) {
        if (what !== "reaction") onTurn(c, "cast");
        if (what === "reaction" && !released) checkReaction(ctx, e, c, refuse);
        if (inAttack) {
          spendAttack(c, false);
          if (spell.level > 0) {
            if (!c.attacks_left) refuse(message("refusal.no_attacks_left_turn", { name: c.name }));
            else spendAttack(c, false);
          }
          c.features_used.push(CANTRIP_ATTACK);
        } else if (what === "action" && !part) freeAction(c);
        if (!released && !inAttack && !part && c.used[what]) {
          fail(message("refusal.economy_used", { name: c.name, what }));
        }
        if (what === "action" && !inAttack) magicBy = c.id;
        if (what === "action" && c.surged && !inAttack) {
          fail(message("refusal.action_surge_additional_action"));
        }
      }
      // Flame Blade, Dragon's Breath: casting it only gives someone what the spell does.
      const given = spell.mechanics?.wielded
        ? giving(cast)
        : cast.mechanics?.acts
          ? acting(c, cast, action.word, action.targets?.[0])
          : cast.mechanics?.zone?.starts?.upcast
            ? growing(cast, slot_level ?? null, action.damage_type)
            : cast;
      const passage = spell.mechanics?.zone?.passage
        ? passageOf(c, spell, action.passage)
        : undefined;
      const picked = transmuted ?? action.damage_type;
      const types = spell.mechanics?.damage_types ?? [];
      if (spell.mechanics?.wielded && types.length && !types.includes(picked as DamageType)) {
        const options = types.join(" or ");
        fail(message("rule.choose_damage_type", { spell: spell.name, options }));
      }
      if (action.area && action.targets?.length && !spell.mechanics?.force)
        fail(message("refusal.give_targets_area_not"));
      // A wall: placed from point to point; the creatures in its squares are its targets.
      const wallSpec = spell.mechanics?.wall ?? null;
      if (wallSpec && !action.wall)
        fail(message("refusal.place_wall", { spell: spell.name, example: "`wall: {from, to}`" }));
      if (!wallSpec && action.wall) fail(message("refusal.isnt_wall", { spell: spell.name }));
      const wall = wallSpec && action.wall ? placeWall(c, spell, action.wall) : null;
      // A smite (Divine Smite): "immediately after hitting a target with a Melee weapon or an
      // Unarmed Strike"; the target is the one hit, and a Critical Hit doubles its dice.
      const smite = spell.mechanics?.after_hit
        ? (c.last_hit ??
          fail(message("refusal.cast_right_after_hits", { spell: spell.name, name: c.name })))
        : null;
      const hitWith = spell.mechanics?.after_hit_with ?? "melee";
      if (smite && hitWith !== "melee" && smite.weapon === false)
        fail(message("refusal.follows_hit_weapon", { spell: spell.name }));
      if (smite && hitWith === "melee" && !smite.melee)
        fail(message("refusal.follows_hit_melee_attack", { spell: spell.name }));
      if (smite && hitWith === "ranged" && smite.melee)
        fail(message("refusal.follows_hit_ranged_attack", { spell: spell.name }));
      if (smite && action.targets?.length && action.targets[0] !== smite.target) {
        fail(
          message("refusal.smite_target", {
            spell: spell.name,
            name: c.name,
            target: find(smite.target).name,
          }),
        );
      }
      // A zone that makes no save when it appears (Spirit Guardians, Web) only takes its place.
      const placeOnly = action.area && spell.mechanics?.zone && !spell.mechanics.zone.on_cast;
      if (placeOnly) checkZonePoint(c, spell, action.area?.point);
      if (c.position) underCloud(spell, middleOf(c), action.area?.point);
      // A save around the target too (`around_target`): the positioned creatures within that
      // many feet of it, or `nearby` without positions.
      const around = (id: string): string[] => {
        const radius = spell.mechanics?.around_target;
        if (!radius) return [];
        const t = find(id);
        if (!t.position) return action.nearby ?? [];
        return e.combatants
          .filter((x) => x.id !== id && !outOfFight(ctx, x) && x.position)
          .filter((x) => (feetApart(ctx, x, t) ?? Number.POSITIVE_INFINITY) <= radius)
          .map((x) => x.id);
      };
      const force = spell.mechanics?.force
        ? {
            at:
              action.area?.point ?? fail(message("refusal.no_point_force", { spell: spell.name })),
            zone: null,
          }
        : null;
      if (force && spell.mechanics?.force?.unoccupied) checkSprout(c, spell, force.at);
      if (force)
        for (const id of action.targets ?? [])
          checkForce(
            force.at,
            find(id),
            spell.mechanics?.force?.space,
            spell.mechanics?.force?.reach,
          );
      const area = force
        ? null
        : smite
          ? [smite.target, ...around(smite.target)]
          : wall
            ? wall.targets
            : placeOnly
              ? []
              : action.area
                ? spellArea(c, spell, action.area, action.unaffected, slot_level)
                : null;
      const channel = action.overchannel
        ? checkOverchannel(c, spell, slot_level ?? spell.level)
        : null;
      // Sculpt Spells: "When you cast an Evocation spell that affects other creatures … choose a
      // number of them equal to 1 plus the spell's level".
      if (action.sculpt?.length) {
        const sheet =
          c.character !== null
            ? computePlaySheet(characterRef(ctx, c).build, characterRef(ctx, c).state, ctx.catalog)
            : null;
        if (!sheet?.rules.includes("sculpt_spells"))
          fail(message("refusal.no_sculpt_spells", { name: c.name }));
        if (spell.school.toLowerCase() !== "evocation")
          fail(message("refusal.sculpt_evocation", { spell: spell.name }));
        if (action.sculpt.length > 1 + spell.level)
          fail(message("refusal.sculpt_count", { spell: spell.name, most: 1 + spell.level }));
      }
      // A spell that lets its caster choose creatures in its area takes in only so many (Slow).
      const most =
        action.area && area && (cast.mechanics?.save?.spares || cast.mechanics?.picks)
          ? cast.mechanics.targets
          : null;
      // The ones it is meant for first: enemies, or friends for a healing spell.
      const heals = cast.mechanics?.picks === true;
      const enemy = (x: string) => Number(alliesOf(e, x, c) !== heals);
      const caught = most
        ? [...(area ?? [])].sort((a, b) => enemy(a) - enemy(b)).slice(0, most)
        : area;
      const payUses = (): void => {
        // A refused action throws, and the working copy of the encounter is dropped.
        if (sequel) return;
        if (!line || (released && releasing?.held)) return;
        spendDaily(c, line.action_key, line.action_per_day, line.action);
        spendDaily(c, `${line.action}#${line.spell}`, line.per_day, spell.name);
        if (line.recharge) c.expended.push(line.action);
      };
      // Shadow Arts: "without spell components".
      const bare = !!free?.key.endsWith(":shadow-arts");
      const said = wish ? "V" : line ? lineComponents(c, line, cast) : bare ? "" : cast.components;
      const silent = modifiersOn(e, c.id).find(({ modifier: m }) => m.no_verbal);
      if (silent && !through && /\bV\b/.test(said) && !(released && releasing?.held)) {
        fail(message("refusal.silenced", { name: c.name, label: silent.label }));
      }
      // A spell on its caster alone needs nobody named (Divine Favor, Ascendant Step, Otherworldly Leap, One with Shadows).
      const onSelf =
        /^Self$/i.test(cast.range) &&
        cast.mechanics?.targets === 1 &&
        !cast.mechanics.weapon_attack &&
        !smite;
      const selfOnly = free?.self_only === true;
      const harmful =
        cast.mechanics?.attack || cast.mechanics?.save || cast.mechanics?.damage.length;
      const named = action.targets?.length ? action.targets : null;
      const struckAt = caught ?? named ?? (onSelf || selfOnly ? [c.id] : []);
      if (selfOnly && (struckAt.length !== 1 || struckAt[0] !== c.id)) {
        fail(message("refusal.self_only", { feature: free.name, name: c.name }));
      }
      // "Plane Shift (self only)", in a stat block (P27).
      if (line?.note.startsWith("self only") && named?.some((id) => id !== c.id)) {
        fail(message("refusal.self_only", { feature: spell.name, name: c.name }));
      }
      // "touches another creature with its horn" (Unicorn's Blessing; P32).
      if (line?.note.startsWith("another creature") && struckAt.includes(c.id)) {
        fail(message("refusal.others_only", { name: c.name, spell: spell.name }));
      }
      // Words of Creation (Bard L20, SRD p. 33; P26): second target must be within 10 feet of the first.
      if (
        struckAt.length === 2 &&
        (spell.id === "power-word-heal" || spell.id === "power-word-kill")
      ) {
        const gap = feetApart(ctx, find(struckAt[0] as string), find(struckAt[1] as string));
        if (gap !== null && gap > 10) fail(message("refusal.words_of_creation_apart"));
      }
      const foes = struckAt.filter((x) => x !== c.id && !alliesOf(e, x, c));
      if (harmful && foes[0] && indifferent(c)) {
        const target = find(foes[0]).name;
        fail(message("refusal.indifferent", { name: c.name, target }));
      }
      if (free) {
        const { key, rests, points } = free;
        if (points) play(c, { type: "use", ...points });
        if (!free.at_will)
          play(c, { type: "use", key, amount: free.uses, ...(rests ? { long_rests: rests } : {}) });
        if (free.limit) play(c, { type: "use", key: free.limit });
        if (free.withers) {
          play(c, { type: "wither", amount: free.withers });
          notes.push(message("feature.withers", { name: c.name, amount: free.withers }));
        }
      }
      let aimed = struckAt;
      /** A Spell Scroll needs the spell's words and gestures, but no materials (SRD p. 245; P46). */
      const scroll = through?.item.magic?.category === "scroll" ? through : null;
      const spoken = said.replace(/,?\s*M\b.*$/, "");
      if (scroll) {
        if (silent && /\bV\b/.test(spoken))
          fail(message("refusal.silenced", { name: c.name, label: silent.label }));
        if (!readsScroll(c, spell)) {
          payPower(c, scroll.instance.id, scroll.power.id, 0);
          break;
        }
        // "If the casting is interrupted, the scroll isn't lost."
        if (spellStopped(c, cast, spoken)) {
          castInVain(c, spell, spoken);
          break;
        }
      }
      if (!(released && releasing?.held) && !through) {
        const components = said;
        if (slotted) slotting.add(c.id);
        const stopped = spellStopped(c, cast, components, free?.ki);
        slotting.delete(c.id);
        if (stopped) {
          castInVain(c, spell, components);
          if (stopped === "failed" && slotted) {
            const level = paid;
            play(c, action.pact ? { type: "spend_pact_slot" } : { type: "spend_slot", level });
          }
          payMetamagic();
          if (!outside) {
            const spent = { ...thisCast, slotted: slotted && stopped === "failed" };
            c.cast_this_turn = afterCast(c.cast_this_turn, spent);
            spendTurn();
          }
          payUses();
          break;
        }
      }
      // Sanctuary "doesn't protect the warded creature from areas of effect".
      if (area === null) {
        aimed = spellPastSanctuary(c, cast, struckAt);
        const level = slot_level ?? spell.level;
        const magic = !through || !!through.power.spell;
        if (magic && aimed.length && absorbed(c, spell, aimed, level)) aimed = [];
        if (struckAt.length && !aimed.length) {
          castInVain(c, spell, said);
          if (through) {
            payPower(c, through.instance.id, through.power.id, charges);
            break;
          }
          if (slotted) {
            const level = paid;
            play(c, action.pact ? { type: "spend_pact_slot" } : { type: "spend_slot", level });
          }
          if (!outside) {
            c.cast_this_turn = afterCast(c.cast_this_turn, thisCast);
            spendTurn();
          }
          payUses();
          break;
        }
      }
      if (!through) aimed = subclasses.steals(c, cast, aimed);
      // The same spell again: what the first casting did ends, as with any other spell that needs
      // Concentration (p. 179). The sweep can't tell the two apart by name afterwards.
      const again = spell.concentration && concentrationOf(c) === spell.name;
      // "ends early if the dryad casts the spell again" (p. 282; P32).
      if (line?.note.includes("casts the spell again")) endSpell(c.id, spell.name);
      if (again && !(released && releasing?.held)) {
        stopHolding(c, spell.id);
        sweep();
      }
      if (through?.power.wonders) {
        const point = action.area?.point;
        if (!point) fail(message("refusal.no_point_force", { spell: spell.name }));
        payPower(c, through.instance.id, through.power.id, charges);
        result = wonder(c, through, spell, point);
        break;
      }
      const had = new Set<unknown>([...e.marks, ...e.zones]);
      dispelled = false;
      const shared = area === null ? subclasses.shares(c, spell, aimed) : undefined;
      const exposed = aimed.map(find).filter((x) => wordedBy(x));
      for (const x of exposed) x.exposed = [wordedBy(x)?.worded as DamageType];
      result = castBy(c, given, shared ? [...aimed, shared] : aimed, {
        shared,
        toward: action.area?.toward,
        through: action.through,
        two_handed: action.two_handed,
        ability: action.ability,
        choice: action.choice,
        creature_types: action.creature_types,
        ...(free
          ? { no_slot: true, no_materials: free.magic_action, max_dice: free.max_dice }
          : {}),
        push: action.push,
        to: action.to,
        dispelled: action.zone,
        careful: metaOf("careful")?.targets,
        sculpted: action.sculpt,
        heightened: metaOf("heightened")?.targets,
        effective_levels: metaOf("twinned") ? 1 : 0,
        ...afterRolls(c, spell, owed),
        maximized: !!action.overchannel || subclasses.surging(c, "greatest"),
        radiance: subclasses.radiance(c),
        wall: wall ?? undefined,
        // A Critical Hit doubles a smite's extra damage, not a saving throw's.
        critical: spell.mechanics?.save ? undefined : smite?.critical,
        slot_level,
        ...(recovery ? { no_slot: true } : {}),
        ...(wish ? { no_slot: true, no_materials: true } : {}),
        pact: action.pact,
        mode: action.mode,
        spellcasting,
        cover: action.cover,
        area: area !== null,
        nearby: action.nearby,
        // `growing` has seen to what the caster of Hunger of Hadar picks.
        damage_type:
          minds && !spell.mechanics?.damage_types.length
            ? undefined
            : (transmuted ??
              (spell.mechanics?.zone?.starts?.upcast ? undefined : action.damage_type)),
        condition: action.condition,
        weapon: action.weapon,
        word: action.word,
        form: action.form,
        element: action.element,
        passage,
        ...(force ? { force } : {}),
        point: action.area?.point,
        except: action.except,
        unaffected: action.unaffected,
        held: released && releasing?.held,
        ...(through
          ? {
              no_slot: true,
              // "requires no components" (SRD p. 206).
              no_materials: true,
              brew: itemNumbers(
                c,
                through.power,
                !!through.power.spell,
                through.item.magic?.category === "scroll",
              ),
              item: through.instance.id,
            }
          : {}),
      });
      for (const x of exposed) delete x.exposed;
      if (free?.blessed)
        for (const x of [...e.marks, ...e.zones])
          if (!had.has(x) && x.by === c.id && x.label === spell.name) x.blessed = true;
      if (wish && slotted) play(c, { type: "spend_slot", level: 9 });
      if (!through?.power.breaks && area === null) {
        turnedBack(c, spell, result, aimed, slot_level ?? spell.level);
      }
      if (through?.power.breaks) breakStaff(c, through, result);
      else if (through) {
        payPower(c, through.instance.id, through.power.id, charges);
        const risk = through.power.backfires;
        const total = risk && !ctx.trial ? rng.int(1, 100) : 101;
        if (risk && !ctx.trial) {
          const why = `${through.item.name} (it explodes on ${risk.chance} or lower)`;
          rng.note?.({ kind: "chance", by: c.id, dice: [total], total, why });
        }
        if (risk && total <= risk.chance) {
          const amount = rollDamage([{ dice: risk.dice, bonus: 0, type: risk.type }], {
            rng,
          }).total;
          useUp(c, through.instance.id);
          applyTo(c, [{ type: "damage", instances: [{ amount, type: risk.type }] }]);
        }
      }
      // Careful, Heightened and Sculpted creatures must be the spell's targets.
      const chosen = [...metas.flatMap((x) => x.targets ?? []), ...(action.sculpt ?? [])];
      if (chosen.length) {
        const hit = (result as SpellCastResult).targets.map((t) => t.id);
        const stray = chosen.find((id) => !hit.includes(id));
        if (stray)
          fail(message("refusal.metamagic_target", { name: find(stray).name, spell: spell.name }));
      }
      payMetamagic();
      for (const x of metamagic)
        notes.push(message("metamagic.used", { name: c.name, option: x.name, cost: x.cost }));
      // A planted Rod of Alertness, and a Staff of the Python that is a snake, aren't held (P46).
      if (through && (spell.mechanics?.zone?.planted || through.item.magic?.shatters))
        setAway(c, through.instance.id, true);
      if (metaOf("extended") && spell.concentration) c.extended_spell = spell.name;
      else if (spell.concentration && c.extended_spell === spell.name) c.extended_spell = null;
      const { radiant, targets: lit } = result as SpellCastResult;
      if (radiant !== undefined) subclasses.radiated(c, lit[radiant]?.id ?? null);
      if (channel) overchannelHurts(c, channel, slot_level ?? spell.level);
      if (!outside && !through) c.cast_this_turn = afterCast(c.cast_this_turn, thisCast);
      afterCasting(c, spell, result as SpellCastResult, action.vitality);
      subclasses.spent(c, spell);
      if (slotted) subclasses.enchants(c, spell, slot_level ?? spell.level, what === "action");
      // "if … Dispel Magic … fails to stop a spell, that spell slot isn't expended" (Abjurer; P53)
      const spared = slotted && spell.mechanics?.dispels && !dispelled;
      if (spared && encounterCombatant(e, c.id, ctx).rules.includes("spell_breaker"))
        play(
          c,
          action.pact ? { type: "restore_pact_slot" } : { type: "restore_slot", level: paid },
        );
      if (spell.mechanics?.summon) {
        const there = new Set(e.combatants);
        summonCreatures(c, cast, result as SpellCastResult, action.summon);
        const them = e.combatants.filter((x) => !there.has(x));
        subclasses.called(c, spell, them, !!action.unbound, free?.key);
        const steed = e.combatants.find(
          (x) => x.summon?.by === c.id && x.summon.source === spell.id,
        );
        const mounts =
          steed?.summon?.template === "otherworldly-steed" || spell.mechanics.summon.mounts;
        if (steed && mounts) mountUp(c, steed);
      } else if (action.summon) {
        fail(message("refusal.summon_choice", { spell: spell.name, detail: "it summons nothing" }));
      }
      if (!released && !outside && !through) spendTurn();
      // Moonbeam's save as it appears (P32).
      if (spell.id === "moonbeam") {
        const beam = e.zones.findLast((z) => z.by === c.id && z.spell === spell.id);
        for (const { id, save } of (result as SpellCastResult).targets)
          if (id && beam && save && !save.success) reverts(find(id), beam.id);
      }
      if (what === "action" && !through) c.features_used.push(CAST_ACTION);
      payUses();
      break;
    }
    default:
      fail(message("refusal.unknown_action", { type: (action as { type: string }).type }));
  }
  if (releasing?.legendary) {
    const owed = find(releasing.id).legendary_owed;
    // One attack, one spell, one move: no part of it comes twice.
    owed?.done.push(partOf(action));
  } else if (releasing) {
    const c = find(releasing.id);
    c.used.reaction = true;
    c.readied =
      releasing.onward && c.readied ? { ...c.readied, made: (c.readied.made ?? 0) + 1 } : null;
    // Once released, only a spell that needs Concentration itself goes on needing it.
    if (releasing.held && action.type === "cast") {
      if (!lookup(ctx.catalog.spells, action.spell)?.concentration) stopHolding(c, action.spell);
    }
  }
  // A charge is a move "immediately before the hit": anything else in between ends it (P31).
  if ("id" in action && action.type !== "move") {
    const c = e.combatants.find((x) => x.id === action.id);
    // Stoop (P38) asks how far it moved "this turn", so for its creature the run lasts until the turn ends.
    const stooping = c?.monster && monsterDef(ctx, c).bonus_actions.some((a) => a.stoops);
    if (c?.run && !stooping && !(action.type === "deed" && !c.run.length)) delete c.run;
  }
  // A High Jump lasts until its jumper does something else, and only a move counts as a run-up.
  for (const c of e.combatants) {
    if (!c.leap) continue;
    const acts = "id" in action && action.id === c.id && action.type !== "move";
    if (c.leap.up && (acts || current()?.id !== c.id)) land(c);
    if (acts && c.leap && !c.leap.from) c.leap = undefined;
  }
  // Dark One's Blessing: "When you reduce an enemy to 0 Hit Points … You also gain this benefit
  // if someone else reduces an enemy within 10 feet of you to 0 Hit Points."
  const dropped = e.combatants.filter((x) => upBefore.has(x.id) && !standing(x));
  if (dropped.length) {
    const actor = "id" in action ? action.id : null;
    for (const w of e.combatants) {
      if (w.character === null || !standing(w)) continue;
      const ref = characterRef(ctx, w);
      const sheet = computePlaySheet(ref.build, ref.state, ctx.catalog);
      if (!sheet.rules.includes("dark_ones_blessing")) continue;
      const near = dropped.some(
        (x) =>
          !alliesOf(e, w.id, x) &&
          (actor === w.id || (feetApart(ctx, w, x) ?? Number.POSITIVE_INFINITY) <= 10),
      );
      if (!near) continue;
      const level = sheet.classes.find((x) => x.class_id === "warlock")?.level ?? 0;
      const amount = Math.max(1, sheet.modifiers.cha + level);
      applyTo(w, [{ type: "set_temp_hp", amount }]);
      notes.push(message("feature.dark_ones_blessing", { name: w.name, amount }));
    }
  }
  comesHome?.();
  // What had just been done, for the martial classes' own (P21; our addition).
  for (const c of e.combatants) {
    const was = spentBefore.get(c.id);
    if (!was) continue;
    // Haste's additional action counts too.
    const took = (what: "action" | "bonus_action" | "reaction") =>
      (!was[what] && c.used[what]) || (what === "action" && !was.extra && c.extra_used === true);
    // Merge with Shadows: "ends on you immediately after you take an action, a Bonus Action, or a
    // Reaction" (Boon of the Night Spirit, SRD p. 88).
    const merged = e.effects.find((x) => x.target === c.id && x.label === MERGED);
    // Not after the Bonus Action that merged it.
    const again =
      action.type === "feature" &&
      action.id === c.id &&
      action.feature.endsWith(":merge-with-shadows");
    if (merged && !again && (took("action") || took("bonus_action") || took("reaction")))
      endEffect(merged, message("why.took_action"));
    if (turnOf !== c.id || current()?.id !== c.id || !("id" in action) || action.id !== c.id)
      continue;
    if (c.character === null) continue;
    const own = characterRef(ctx, c);
    const { rules } = computePlaySheet(own.build, own.state, ctx.catalog);
    // Fleet Step: "When you take a Bonus Action other than Step of the Wind, you can also use Step
    // of the Wind immediately after that Bonus Action" (Open Hand, SRD p. 52).
    if (rules.includes("fleet_step")) {
      const stepped =
        action.type === "dash" ||
        (action.type === "feature" && action.feature.endsWith("step-of-the-wind"));
      if (took("bonus_action") && !stepped) c.fleet = true;
      else if (!goesOn) delete c.fleet;
    }
    // Blink Steps: "Immediately after you take the Attack action or the Magic action, you can
    // teleport" (Boon of Dimensional Travel, SRD p. 87).
    if (rules.includes("blink_steps")) {
      const attacks = action.type === "attack" || action.type === "unarmed";
      if ((attacks && took("action")) || magicBy === c.id) c.blinks = true;
      else if (!attacks) delete c.blinks;
    }
  }
  // A redirect's window (Deflect Attacks) lasts until the next action.
  for (const id of windows) {
    const x = e.combatants.find((y) => y.id === id);
    if (x) x.deflected = null;
  }
  if (action.type === "feature") for (const x of e.combatants) delete x.prey;
  // Daze: on its turn, only one of moving, an action and a Bonus Action.
  const turnNow = turnOf ? e.combatants.find((x) => x.id === turnOf) : undefined;
  if (turnNow && current()?.id === turnNow.id) {
    const why = dazeRefusal(turnNow.name, limits.dazed, usesBefore, turnUses(turnNow));
    if (why) refuse(why);
    // Slow: "On its turns, it can take either an action or a Bonus Action, not both".
    const uses = actionsOf(turnNow);
    if (uses > 1 && uses > actionsBefore && limits.one) {
      refuse(message("refusal.action_or_bonus", { name: turnNow.name }));
    }
    if (turnNow.used.bonus_action && uses > actionsBefore && limits.no_bonus)
      refuse(message("refusal.no_bonus", { name: turnNow.name }));
  }
  for (const r of reacted) {
    const x = find(r.by);
    if (!r.free) x.used.reaction = true;
    if (r.fate) play(x, { type: "use", key: r.fate });
    if (x.monster !== null) x.daily_used[r.key] = (x.daily_used[r.key] ?? 0) + 1;
    else play(x, { type: "use_feature", key: r.key });
    notes.push(
      r.reroll_plain
        ? message("reaction.reroll_plain", { name: x.name, feature: r.name })
        : r.reroll_advantage
        ? message("reaction.reroll_advantage", { name: x.name, feature: r.name })
        : r.reroll
          ? message("reaction.reroll", {
              name: x.name,
              feature: r.name,
              from: r.reroll.from,
              again: r.reroll.again,
            })
          : r.before
            ? message("reaction.before", { name: x.name, feature: r.name })
            : message("reaction.roll", {
                name: x.name,
                feature: r.name,
                amount: r.sign * r.amount,
              }),
    );
    if (r.before) subclasses.flares(x, r.key, r.at);
    // Shadowy Dodge (Gloom Stalker; our addition): "Whether the attack hits or misses, you can then
    // teleport up to 30 feet". The space it is in comes first, so it can stay.
    if (
      r.before &&
      x.position &&
      x.character !== null &&
      rulesOf(ctx, x).includes("shadowy_dodge")
    ) {
      const from = { ...x.position, altitude: x.altitude ?? 0 };
      const to = returnsTo(x, from, { spell: r.name, squares: 6 });
      if (to && squareKey(to) !== squareKey(from)) {
        putAt(x, { ...to, altitude: x.altitude });
        rng.note?.({ kind: "away", by: x.id, dice: [], why: r.name, to: { ...to } });
      }
    }
  }
  paidFor = reacted.length;
  // The witch's charms that answer what happened (P35).
  witch.settle();
  // Invisibility: "The spell ends early immediately after the target makes an attack roll, deals
  // damage, or casts a spell."
  for (const x of [...e.effects]) {
    if (!x.ends_on.includes("acting") || !acted.has(x.target) || !effectsBefore.has(x.id)) continue;
    endEffect(x, message("why.acted"));
    const by = e.combatants.find((y) => y.id === x.source);
    if (by && x.concentration && !holdsSomeone(by.id, x.label)) stopConcentrating(by, x.label);
  }
  // Sanctuary ends for the same reasons (p. 159).
  const broken = marksBefore.filter((m) => m.modifier?.sanctuary !== undefined && acted.has(m.on));
  if (broken.some((m) => e.marks.includes(m))) {
    const over = broken.filter((m) => e.marks.includes(m));
    e.marks = e.marks.filter((m) => !over.includes(m));
    modifiersEnd(over);
  }
  const lasted = e.effects.length;
  sweep();
  // What came after an effect that ended (Haste) can end more, such as Concentration.
  if (e.effects.length > lasted) sweep();
  if (settleShapes()) sweep();
  if (highest.settle()) sweep();
  for (const done of spellStrikes.splice(0)) done();
  if (subclasses.settle()) sweep();
  if (lashOut()) sweep();
  if (highest.suppress()) sweep();
  settleGnawed();
  const still = timeless();
  if (still && (disturbed || outOfFight(ctx, still))) {
    delete still.time_stop;
    notes.push(message("spell.time_goes_on", { name: still.name }));
  }
  lendAuras();
  for (const x of e.combatants) {
    if (!outOfFight(ctx, x)) delete x.died;
    else if (!deadBefore.has(x.id) && !x.departed) x.died = e.round;
  }
  return {
    // Nobody keeps the fight of a trial, so it isn't checked again.
    encounter: ctx.trial ? e : EncounterSchema.parse(e),
    states,
    notes: notes.map((m) => m.text),
    messages: notes,
    result,
  };
}

// --- helpers ------------------------------------------------------------------------------------

function fail(reason: Message): never {
  throw new EncounterError([reason]);
}

function combatant(fields: Partial<EncounterCombatant>): EncounterCombatant {
  return EncounterCombatantSchema.parse(fields);
}

function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "character"
  );
}

/** `goblin-warrior`, then `goblin-warrior-2`, `-3`… */
function freeId(e: Encounter, base: string): string {
  const taken = new Set(e.combatants.map((c) => c.id));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

function signedText(n: number): string {
  return n < 0 ? `- ${-n}` : `+ ${n}`;
}

/**
 * The stat block a creature goes by: a monster's, or that of the Beast whose form a character has
 * now (Wild Shape, Polymorph; our addition). `null` for a character in its own form.
 */
export function statBlockOf(ctx: EncounterContext, c: EncounterCombatant): MonsterDef | null {
  if (c.monster !== null) return monsterDef(ctx, c);
  const { build, state } = characterRef(ctx, c);
  return state.shape ? computePlaySheet(build, state, ctx.catalog).form : null;
}

/** A monster's stat block as it is now: the Beast's while Polymorph lasts on it. */
export function monsterDef(ctx: EncounterContext, c: EncounterCombatant): MonsterDef {
  const own = ownMonsterDef(ctx, c);
  const form = c.shape && lookup(ctx.catalog.monsters, c.shape);
  if (form) return shapedMonster(own, form, c.shape_source);
  const shift = shiftOf(own);
  const now = shift && formNow(ctx, c, shift);
  const def = now ? formedMonster(own, now) : own;
  return c.stored ? storing(def, c.stored, lookup(ctx.catalog.spells, c.stored.spell)) : def;
}

/** Which of its own forms a creature with Shape-Shift has now (`is`), or null without one (P32). */
export function formOf(ctx: EncounterContext, c: EncounterCombatant): string | null {
  const shift = c.monster === null ? null : shiftOf(ownMonsterDef(ctx, c));
  return shift ? formNow(ctx, c, shift).is : null;
}

/** The form a creature with Shape-Shift has now: the one it took, or the one it starts in (P32). */
function formNow(
  ctx: EncounterContext,
  c: EncounterCombatant,
  { forms }: NonNullable<ReturnType<typeof shiftOf>>,
): MonsterForm {
  const start = (what: MonsterForm["starts"]) => forms.find((x) => x.starts === what);
  return (
    (c.form && forms.find((x) => x.is === c.form)) ||
    (ctx.settings?.mimic !== "own_form" && start("hiding")) ||
    (ctx.settings?.shapes === "fighting" && start("fighting")) ||
    start("always") ||
    (forms[0] as MonsterForm)
  );
}

/** A guardian with a spell stored in it can cast that spell, once (Spell Storing; P32). */
const STORING = new WeakMap<MonsterDef, Map<string, MonsterDef>>();
function storing(
  def: MonsterDef,
  x: NonNullable<EncounterCombatant["stored"]>,
  stored: SpellDef | undefined,
): MonsterDef {
  const key = JSON.stringify(x);
  const known = STORING.get(def)?.get(key);
  if (known) return known;
  const { spell, level, ability, save_dc, attack_bonus, modifier } = x;
  const action = MonsterActionSchema.parse({
    name: "Spell Storing",
    text: "The guardian casts the spell stored in it, requiring no spell components.",
    casts: {
      ability,
      save_dc,
      attack_bonus,
      modifier,
      spells: [{ spell, level: level || null, per_day: 1 }],
    },
  });
  // It takes the spell's own casting time.
  const time = stored?.casting_time ?? "Action";
  const section = /^Bonus/i.test(time)
    ? "bonus_actions"
    : /^Reaction/i.test(time)
      ? "reactions"
      : "actions";
  const made = { ...def, [section]: [...def[section], action] };
  const all = STORING.get(def) ?? new Map<string, MonsterDef>();
  STORING.set(def, all.set(key, made));
  return made;
}

/** A monster's stat block in its true form. */
function ownMonsterDef(ctx: EncounterContext, c: EncounterCombatant): MonsterDef {
  const s = c.summon;
  const def = s?.template
    ? summonedDef(ctx, s.template, s.vars, s.choices)
    : withChoices(
        lookup(ctx.catalog.monsters, c.monster) ??
          fail(message("refusal.unknown_monster", { monster: c.monster ?? "" })),
        ctx.settings?.origin,
        ctx.settings?.insects,
        ctx.settings,
      );
  const more = extraHitPoints(def, c, ctx.catalog);
  if (s?.lacks || s?.abilities) return animated(def, s);
  return more || s?.creature_type
    ? {
        ...def,
        hit_points: def.hit_points + more,
        creature_type: s?.creature_type ?? def.creature_type,
      }
    : def;
}

/** An animated tree: the Treant's stat block without its Animate Trees, and hardly a mind (P32). */
const ANIMATED = new WeakMap<MonsterDef, MonsterDef>();
function animated(
  def: MonsterDef,
  { lacks, abilities: scores = {} }: NonNullable<EncounterCombatant["summon"]>,
): MonsterDef {
  const known = ANIMATED.get(def);
  if (known) return known;
  const abilities = { ...def.abilities, ...scores };
  const saving_throws = { ...def.saving_throws };
  for (const a of Object.keys(scores) as Ability[])
    saving_throws[a] += abilityModifier(abilities[a]) - abilityModifier(def.abilities[a]);
  const actions = def.actions.filter(({ name }) => name !== lacks);
  const made = { ...def, abilities, saving_throws, actions, languages: "" };
  ANIMATED.set(def, made);
  return made;
}

/** Summoned stat blocks, made once per template and values (the reducer asks for them often). */
const SUMMONED = new WeakMap<object, Map<string, MonsterDef>>();
function summonedDef(
  ctx: EncounterContext,
  template: string,
  vars: Readonly<Record<string, number | string>>,
  choices: Readonly<Record<string, string>>,
): MonsterDef {
  const summon =
    lookup(ctx.catalog.summons, template) ??
    fail(message("refusal.unknown_summon", { summon: template }));
  const made = SUMMONED.get(summon) ?? new Map<string, MonsterDef>();
  SUMMONED.set(summon, made);
  const key = JSON.stringify([vars, choices]);
  let def = made.get(key);
  if (!def) {
    def = summonMonster(summon, vars as unknown as SummonVars, choices);
    if (made.size > 500) made.clear();
    made.set(key, def);
  }
  return def;
}

export function characterRef(ctx: EncounterContext, c: EncounterCombatant): CharacterRef {
  return (
    ctx.characters?.[c.character ?? ""] ??
    fail(message("refusal.character_wasnt_given", { name: c.name, character: c.character ?? "" }))
  );
}

/** Whether a spell makes an attack roll or deals damage. */
const hurts = ({ id, mechanics: m }: SpellDef): boolean =>
  !!m?.attack || !!m?.damage.length || id === "power-word-kill";

/** Whether any of its conditions has this rule (Heavy Limbs: `no_reactions`). */
export const conditionSays = (
  ctx: EncounterContext,
  c: EncounterCombatant,
  rule:
    | "speed_zero"
    | "speed_halved"
    | "no_reactions"
    | "no_actions"
    | "no_verbal"
    | "no_teleport"
    | "no_harm"
    | "curse",
): boolean =>
  [...conditionsOf(ctx, c)].some((id) => lookup(ctx.catalog.conditions, id)?.[rule] === true);

/**
 * Whether a condition that takes its voice, such as Stolen Voice, keeps a creature from casting this
 * spell now, with a slot or through a feature such as Magic Initiate. Silence goes by where it
 * stands, and is checked with the spell itself.
 */
export function isVoiceless(
  ctx: EncounterContext,
  e: Encounter,
  c: EncounterCombatant,
  action: EncounterAction,
): boolean {
  if (action.type !== "cast" && action.type !== "feature") return false;
  if (!conditionSays(ctx, c, "no_verbal")) return false;
  const ref = c.character === null ? null : characterRef(ctx, c);
  const sheet = ref && computePlaySheet(ref.build, ref.state, ctx.catalog);
  if (action.type === "feature") {
    const cast = sheet?.actions.find((a) => a.key === action.feature)?.cast;
    return /\bV\b/.test((cast && lookup(ctx.catalog.spells, cast.spell)?.components) ?? "");
  }
  // Subtle Spell: "without any Verbal, Somatic, or Material components".
  if ([action.metamagic, action.metamagic_more].some((x) => x?.option === "subtle")) return false;
  // Some uses need no words, and nor has the Darkness of Shadow Arts any (Warrior of Shadow).
  const use = sheet?.limited_uses.find((x) => x.key === action.free);
  if (action.free && (use?.casts?.silent || action.free.endsWith(":shadow-arts"))) return false;
  const spell = lookup(ctx.catalog.spells, action.wish ? "wish" : action.spell);
  if (!spell) return false;
  // Psychic Spells (Great Old One; P53) is for Warlock spells, not for an item's or a Wish.
  const ofPact = !!sheet && !action.item && isWarlocks(sheet, spell.id);
  const { rules } = encounterCombatant(e, c.id, ctx);
  const needed =
    action.wish || action.item ? spell.components : neededComponents(spell, rules, ofPact);
  return /\bV\b/.test(needed);
}

/** Reactions its other heads still have for Opportunity Attacks (Reactive Heads; P31). */
export function spareHeads(ctx: EncounterContext, c: EncounterCombatant): number {
  if (c.monster === null) return 0;
  const { traits } = monsterDef(ctx, c);
  if (!traits.some((x) => x.head_reactions)) return 0;
  const heads = c.heads?.alive ?? traits.find((x) => x.heads)?.heads?.count ?? 1;
  return Math.max(0, heads - 1 - (c.head_reactions ?? 0));
}

/** Refuses a Reaction it has used already, or can't take. */
function checkReaction(
  ctx: EncounterContext,
  e: Encounter,
  c: EncounterCombatant,
  refuse: (reason: Message) => void,
): void {
  if (c.used.reaction) refuse(message("refusal.already_used_reaction", { name: c.name }));
  // Time Stop: nobody else does anything meanwhile.
  if (!c.time_stop && e.combatants.some((x) => x.time_stop))
    fail(message("refusal.no_reactions", { name: c.name }));
  if (conditionSays(ctx, c, "no_reactions") || lastingSays(e, c.id, "no_reactions")) {
    refuse(message("refusal.no_reactions", { name: c.name }));
  }
}

/** The curses `by` has on a creature (Evil Eye), as effects. */
const cursesOf = (e: Encounter, ctx: EncounterContext, on: string, by: string) =>
  e.effects.filter(
    (x) => x.target === on && x.source === by && lookup(ctx.catalog.conditions, x.condition)?.curse,
  );

function initiativeBonus(ctx: EncounterContext, c: EncounterCombatant): number {
  if (c.monster !== null) return monsterDef(ctx, c).initiative;
  const ref = characterRef(ctx, c);
  return computePlaySheet(ref.build, ref.state, ctx.catalog).initiative.total;
}

/** Active conditions, implied ones included. */
export function conditionsOf(ctx: EncounterContext, c: EncounterCombatant): Set<string> {
  if (c.monster === null) {
    const ref = characterRef(ctx, c);
    const sheet = computePlaySheet(ref.build, ref.state, ctx.catalog);
    return new Set(sheet.play.conditions.map((x) => x.id));
  }
  const out = new Set<string>();
  const add = (id: string) => {
    if (out.has(id)) return;
    out.add(id);
    for (const next of lookup(ctx.catalog.conditions, id)?.implies ?? []) add(next);
  };
  for (const id of c.conditions) add(id);
  return out;
}

/** Immutable Form: "The golem can't shape-shift", so Polymorph does nothing to it (pp. 153 and 274). */
export const keepsShape = (ctx: EncounterContext, c: EncounterCombatant): boolean =>
  c.monster !== null && ownMonsterDef(ctx, c).traits.some((x) => x.name === "Immutable Form");

/**
 * The highest Challenge Rating of a Beast that Polymorph can make of a creature (p. 153): its own,
 * "or the target's level if it doesn't have a Challenge Rating". What a spell calls has neither
 * ("CR None"), and the SRD doesn't say what counts then (setting `unrated`).
 */
export function formLimit(ctx: EncounterContext, c: EncounterCombatant): number {
  if (c.monster === null) {
    const { build, state } = characterRef(ctx, c);
    return computePlaySheet(build, state, ctx.catalog).level;
  }
  const { cr } = ownMonsterDef(ctx, c);
  if (cr !== "None") return challenge(cr);
  return ctx.settings?.unrated === "spell_level" ? Number(c.summon?.vars.spell_level ?? 0) : 0;
}

/** Rules in code that its features and items switch on. */
function rulesOf(ctx: EncounterContext, c: EncounterCombatant): readonly string[] {
  if (c.character === null) return grantsOf(c, ctx.catalog).flatMap(({ grants }) => grants.rules);
  const ref = characterRef(ctx, c);
  return computePlaySheet(ref.build, ref.state, ctx.catalog).rules;
}

/** One of a creature's speeds. */
export type SpeedKind = "walk" | "climb" | "fly" | "swim" | "burrow";

/**
 * A Speed now, walking unless told otherwise (0 while a condition sets it to 0: Grappled,
 * Restrained…). What changes its Speed changes the special ones by as much.
 */
export function speedOf(
  ctx: EncounterContext,
  c: EncounterCombatant,
  e: Encounter,
  kind: SpeedKind = "walk",
): number {
  // Find Steed: "It moves on your turn as you direct it" (p. 15), at its own Speed.
  const steed = c.rides ? e.combatants.find((x) => x.id === c.rides) : undefined;
  if (steed) return speedOf(ctx, steed, e, kind);
  // Possession: "it uses the possessed target's Speed" (P31).
  if (nestledIn(e, c.id)) return 0;
  const held = e.effects.find((x) => x.source === c.id && x.place === "possessing");
  const body = held && e.combatants.find((x) => x.id === held.target);
  if (body) return speedOf(ctx, body, e, kind);
  let own: (kind: SpeedKind) => number;
  if (c.monster === null) {
    const ref = characterRef(ctx, c);
    const sheet = computePlaySheet(ref.build, ref.state, ctx.catalog);
    own = (which) => (which === "walk" ? sheet.speed.total : (sheet.special_speeds[which] ?? 0));
  } else {
    const stopped = [...conditionsOf(ctx, c)].some(
      (id) => lookup(ctx.catalog.conditions, id)?.speed_zero,
    );
    const lent = (which: SpeedKind) => (which === "walk" ? c.summon?.speed : undefined);
    const chain = (which: SpeedKind) => (c.summon?.chain_master?.speed === which ? 40 : 0);
    const { speed: speeds, traits } = monsterDef(ctx, c);
    // Under the Snow (P38): its Burrow Speed is for snow, and it moves with it wherever there is any.
    const snowy = traits.some((t) => t.under_snow);
    const digs = snowy && !conditionsOf(ctx, c).has("prone") && !groundUnder(ctx, c)?.bare;
    const written = (which: SpeedKind) =>
      snowy && which === "burrow" ? 0 : speeds[which === "walk" && digs ? "burrow" : which];
    const plain = (which: SpeedKind) =>
      stopped ? 0 : Math.max(lent(which) ?? written(which) ?? 0, chain(which));
    own = c.items?.length
      ? (which) =>
          which === "burrow" ? plain(which) : speedWithItems(c, ctx.catalog, which, plain)
      : plain;
  }
  // Our additions, for magic items: doubled by Boots of Speed, and never slowed by magic with a Ring
  // of Free Action.
  const rules = rulesOf(ctx, c);
  const free = rules.includes("free_action");
  let speed = own(kind);
  if (kind !== "walk") {
    // A special speed for a while (Fly), if anything lets it move at all.
    const walk = own("walk");
    const lent = modifiersOn(e, c.id).map(({ modifier: m }) => m.speeds?.[kind] ?? 0);
    if (walk > 0) speed = Math.max(speed, ...lent.map((x) => (x === "speed" ? walk : x)));
  }
  if (lastingSays(e, c.id, "speed_zero")) return 0;
  // It goes where the creature it hangs on to goes (P31).
  if (attachedTo(e, c.id)) return 0;
  if (lastingSays(e, c.id, "speed_zero") || enclosedBy(e, c.id)) return 0;
  // Gaseous Form (p. 134): "the target's only method of movement is a Fly Speed of 10 feet".
  // A vampire's mist has Speeds of its own (P32).
  if (lastingSays(e, c.id, "vapor") && !isMist(ctx, c))
    return kind === "fly" && own("walk") > 0 ? 10 : 0;
  // Slow: −10 feet, however many times it was hit by Slow weapons; Ray of Frost: −10 feet too.
  const slowed = e.masteries.some((m) => m.mastery === "slow" && m.on === c.id);
  // Freedom of Movement (p. 134): "spells and other magical effects can neither reduce the
  // target's Speed …".
  const proof = modifiersOn(e, c.id).some(({ modifier: m }) => m.magic_proof);
  const frosted = !proof && e.marks.some((m) => m.kind === "slowed" && m.on === c.id);
  // A longer Speed for a while doesn't help someone who can't move at all (Grappled).
  const lasting = modifiersOn(e, c.id);
  // Dread Ambusher (Gloom Stalker; our addition): 10 feet more on the first turn of each combat.
  const ambushes =
    e.round === 1 && rules.includes("dread_ambusher") && currentCombatant(e)?.id === c.id;
  const flat = lasting.reduce(
    (sum, { modifier: m }) => sum + (proof || free ? Math.max(0, m.speed) : m.speed),
    ambushes ? 10 : 0,
  );
  // Haste: "Speed is doubled", and "any special speed you have increases … by an equal amount".
  const doubled =
    rules.includes("quick_heels") || lasting.some(({ modifier: m }) => (m.speed_times ?? 1) > 1);
  const changed = flat + (doubled ? Math.max(0, own("walk") + flat) : 0);
  const moved = speed > 0 ? speed + changed : 0;
  const after = Math.max(0, moved - (slowed ? 10 : 0) - (frosted && !free ? 10 : 0));
  // Halved (Stunning Strike's successful save), however many times.
  // Hamstring Blow: −15 feet (only the most recent counts).
  const hamstrung = e.marks.some((m) => m.kind === "hamstrung" && m.on === c.id);
  // A monster's Exhaustion (a character's Speed counts it already; our addition).
  const slower = Math.max(0, after - (hamstrung ? 15 : 0) - slowedByExhaustion(c));
  // Steady Aim: "your Speed is 0 until the end of the current turn" (SRD p. 63; our addition).
  // Not with Roving Aim (the Assassin).
  if (c.steady && !rules.includes("roving_aim")) return 0;
  const halved =
    e.marks.some((m) => m.kind === "speed_halved" && m.on === c.id) ||
    (!(proof || free) && lasting.some(({ modifier: m }) => (m.speed_times ?? 1) < 1)) ||
    conditionSays(ctx, c, "speed_halved") ||
    (!(proof || free) && inSlowingZone(e, ctx, c));
  return halved ? Math.floor(slower / 2) : slower;
}

/** In a zone that halves others' Speed (Spirit Guardians), not its caster or one it spares. */
function inSlowingZone(e: Encounter, ctx: EncounterContext, c: EncounterCombatant): boolean {
  if (!c.position) return false;
  return e.zones.some((z) => {
    if (!z.speed_halved || z.by === c.id || z.unaffected.includes(c.id)) return false;
    const squares = zoneArea(e, ctx, z);
    return !!squares && inArea(squares, gridSpace(ctx, c));
  });
}

/** Whether its own Shape-Shift has made it a cloud of mist (the vampire; P32). */
function isMist(ctx: EncounterContext, c: EncounterCombatant): boolean {
  if (c.monster === null || c.shape || !c.form) return false;
  const shift = shiftOf(ownMonsterDef(ctx, c));
  return !!shift && formNow(ctx, c, shift).mist === true;
}

/** Out of the fight: a defeated monster, or a dead character. */
export function outOfFight(ctx: EncounterContext, c: EncounterCombatant): boolean {
  if (c.turned || c.departed) return true; // its body is a lycanthrope's now (P31), or it is gone
  if (c.monster !== null) return c.defeated;
  return characterRef(ctx, c).state.dead;
}

/** Which part of a legendary action an action is (P33): its attack, spell or save, or its deed. */
const partOf = (action: EncounterAction): string =>
  action.type === "deed" ? (action.wave ? "wave" : "deed") : "strike";

/** What comes between a hit and a spell cast "immediately after" it. */
/** Who has one of these hears nothing: an Unconscious creature is "unaware of [its] surroundings" (p. 191). */
export const UNHEARING: ReadonlySet<string> = new Set(["deafened", "unconscious"]);

/** What a cloud of mist can't do (Gaseous Form; P24). */
const SOLID: ReadonlySet<string> = new Set([
  ...["attack", "unarmed", "cast", "save_action", "strike", "use_item", "wield", "again", "batter"],
  ...["utilize", "stabilize", "legendary", "invoke"],
]);

/** What mist from Shape-Shift can't do either: "the vampire can't take any actions" (P32). */
const ACTIONS: ReadonlySet<string> = new Set([
  ...["dash", "disengage", "dodge", "hide", "help", "search", "study", "influence", "ready"],
  ...["escape", "undo", "sever", "wake", "weak_spot", "take_shape", "move_zone", "lift", "recover"],
]);

const TOO_LATE: ReadonlySet<string> = new Set([
  ...["attack", "unarmed", "cast", "feature", "save_action", "use_item", "strike", "ready"],
  ...["move", "stand", "dash", "disengage", "dodge", "hide", "help", "search", "study"],
  ...[
    "influence",
    "utilize",
    "wield",
    "escape",
    "wake",
    "move_mark",
    "move_zone",
    "lift",
    "batter",
  ],
]);

/** The start of a creature's turn: action, Bonus Action, reaction and movement come back. */
function resetTurn(c: EncounterCombatant): void {
  c.used = { action: false, bonus_action: false, reaction: false };
  c.moved = 0;
  c.extra_movement = 0;
  delete c.extra_special;
  delete c.leap;
  delete c.attacked;
  delete c.extra_used;
  delete c.bounded;
  delete c.first_action;
  delete c.hastened;
  delete c.orders;
  delete c.leaps;
  delete c.run;
  delete c.owed;
  delete c.casts_on;
}

/**
 * Sort by Initiative, highest first. Ties: the higher Initiative bonus, then the order in the
 * current turn order or, for newcomers, the order they joined (the GM can change ties with
 * `set_order`). Keeps whose turn it is.
 */
function reorder(e: Encounter, ctx: EncounterContext): void {
  const now = currentCombatant(e)?.id;
  const second = now !== undefined && e.order.slice(0, e.turn).includes(now);
  const place = (id: string) => {
    const i = e.order.indexOf(id);
    return i >= 0 ? i : e.order.length + e.combatants.findIndex((c) => c.id === id);
  };
  // A creature that takes its turn right after its caster's shares the caster's Initiative.
  const followers = e.combatants.filter((c) => followsCaster(e, c));
  for (const f of followers) {
    f.initiative = e.combatants.find((c) => c.id === leaderOf(f))?.initiative ?? null;
  }
  const ready = e.combatants.filter((c) => c.initiative !== null && !followers.includes(c));
  const bonus = new Map(ready.map((c) => [c.id, initiativeBonus(ctx, c)]));
  e.order = ready
    .map((c) => c.id)
    .sort((a, b) => {
      const [ca, cb] = [e.combatants.find((c) => c.id === a), e.combatants.find((c) => c.id === b)];
      return (
        (cb?.initiative ?? 0) - (ca?.initiative ?? 0) ||
        (bonus.get(b) ?? 0) - (bonus.get(a) ?? 0) ||
        place(a) - place(b)
      );
    });
  for (const f of followers) {
    if (f.initiative === null) continue;
    // After the caster and the creatures already following it.
    let at = e.order.indexOf(leaderOf(f) as string);
    // "Acts at once" (P38): before whoever else follows that creature.
    while (!f.summon?.after && at + 1 < e.order.length && followers.some((x) => x.id === e.order[at + 1])) at++;
    e.order.splice(at + 1, 0, f.id);
  }
  // Thief's Reflexes (SRD p. 64; our addition): "You can take two turns during the first round of
  // any combat. You take your first turn at your normal Initiative and your second turn at your
  // Initiative minus 10." Its second place in the order is gone when round 2 starts.
  if (e.round === 1) {
    const thieves = ready.filter(
      (c) =>
        c.character !== null && encounterCombatant(e, c.id, ctx).rules.includes("thiefs_reflexes"),
    );
    for (const c of thieves) {
      const value = (c.initiative ?? 0) - 10;
      const own = bonus.get(c.id) ?? 0;
      const at = e.order.findIndex((id, i) => {
        const x = ready.find((y) => y.id === id);
        if (!x || i <= e.order.indexOf(c.id)) return false;
        const its = x.initiative ?? 0;
        return its < value || (its === value && (bonus.get(id) ?? 0) < own);
      });
      e.order.splice(at < 0 ? e.order.length : at, 0, c.id);
    }
  }
  if (now) e.turn = Math.max(0, second ? e.order.lastIndexOf(now) : e.order.indexOf(now));
}

/** A summoned creature whose turn comes right after its caster's (the caster still there). */
function followsCaster(e: Encounter, c: EncounterCombatant): boolean {
  const by = leaderOf(c);
  return by !== undefined && e.combatants.some((x) => x.id === by);
}
/** After whom it takes its turns. A simulacrum "acts on your turn in combat" (p. 162; P27). */
const leaderOf = (c: EncounterCombatant): string | undefined =>
  c.summon?.turn === "after_caster" ? (c.summon.after ?? c.summon.by) : c.simulacrum?.by;

/**
 * Move to the next combatant who can take a turn (from the current one if `advance` is false),
 * starting a new round after the last, and reset what it spent. Notes a character at 0 HP.
 */
function skipToActive(
  e: Encounter,
  ctx: EncounterContext,
  notes: Message[],
  advance: boolean,
): EncounterCombatant {
  const places = e.order.length;
  let index = e.turn;
  for (let step = advance ? 1 : 0; step <= places; step++) {
    if (step > 0) index += 1;
    if (index >= e.order.length) {
      index = 0;
      if (advance) e.round += 1;
      // Thief's Reflexes: the second turn was for the first round only.
      if (e.round > 1) e.order = e.order.filter((id, i) => e.order.indexOf(id) === i);
    }
    const c = e.combatants.find((x) => x.id === e.order[index]);
    if (!c || outOfFight(ctx, c)) {
      if (c) notes.push(message("turn.skipped", { name: c.name }));
      continue;
    }
    e.turn = index;
    resetTurn(c);
    c.turn_from = e.next_effect;
    return c;
  }
  return fail(message("refusal.no_one_left_take"));
}

/** A monster's Concentration ends when it's Incapacitated or dies (SRD p. 179), without a save. */
function stopConcentrating(c: EncounterCombatant, why: Message): Message[] {
  const spell = c.concentration;
  c.concentration = null;
  return spell ? [message("concentration.ends_because", { spell, why })] : [];
}

/** "it grows replacement limbs the next time it regains Hit Points" (Loathsome Limbs; P31). */
function regrowLimbs(c: EncounterCombatant): void {
  if (!c.limbs_lost) return;
  c.exhaustion = Math.max(0, (c.exhaustion ?? 0) - c.limbs_lost);
  c.limbs_lost = 0;
}

/** A play action applied to a monster in the encounter. */
function monsterEffect(
  ctx: EncounterContext,
  c: EncounterCombatant,
  a: PlayAction,
  /** Undead Fortitude's save succeeded: 1 Hit Point instead of 0. */
  survives = false,
): Message[] {
  const def = monsterDef(ctx, c);
  const max = maxOf(ctx, c);
  const hp = c.hp ?? max;
  switch (a.type) {
    case "damage": {
      if (c.defeated) fail(message("refusal.already_defeated", { name: c.name }));
      const petrified = conditionsOf(ctx, c).has("petrified");
      // Absorption (Lightning, Acid…): that damage heals it instead.
      const absorbs = def.traits.find((t) => t.absorbs)?.absorbs ?? null;
      const all = a.instances ?? [{ amount: a.amount ?? 0, type: a.damage_type ?? null }];
      const absorbed = absorbs
        ? all.filter((d) => d.type === absorbs).reduce((n, d) => n + d.amount, 0)
        : 0;
      const taken = absorbed ? all.filter((d) => d.type !== absorbs) : all;
      const result = takeDamage(
        { hp, temp: c.temp_hp, max },
        taken,
        {
          resistances: [
            ...def.resistances,
            ...(petrified ? ["all"] : []),
            ...(a.resistances ?? []),
          ],
          vulnerabilities: [...def.vulnerabilities, ...((c.exposed ?? []) as DamageType[])],
          immunities: [...def.immunities, ...(a.immunities ?? [])],
        },
        { critical: a.critical },
      );
      c.hp = survives ? 1 : result.hp;
      c.temp_hp = result.temp;
      // Massive Damage and Death Saving Throws are for characters: a monster just dies at 0 HP.
      const notes = result.messages.filter(
        (m) => !["damage.massive", "damage.at_zero", "damage.at_zero_dies"].includes(m.code),
      );
      const regen = def.traits.find((t) => t.regeneration)?.regeneration;
      const instances = a.instances ?? [{ amount: a.amount ?? 0, type: a.damage_type ?? null }];
      if (
        regen &&
        result.dealt > 0 &&
        instances.some((d) => d.amount > 0 && regen.stopped_by.includes(d.type as never))
      ) {
        c.regeneration_blocked = true;
      }
      if (survives) return notes;
      if (result.hp === 0 && regen && !regen.needs_life) {
        // Regeneration: "dies only if it starts its turn with 0 Hit Points and doesn't regenerate".
        if (!c.conditions.includes("unconscious")) c.conditions.push("unconscious");
        notes.push(message("monster.down_regenerating", { name: c.name }));
      } else if (result.hp === 0) {
        // SRD "Monster Death": a monster dies the instant it drops to 0 Hit Points.
        c.defeated = true;
        notes.push(message("monster.dies", { name: c.name }));
      }
      if (result.hp === 0) notes.push(...stopConcentrating(c, message("why.down_to_zero")));
      if (absorbed > 0 && !c.defeated) {
        const before = c.hp ?? max;
        c.hp = Math.min(max, before + absorbed);
        notes.push(
          message("monster.absorbs", { name: c.name, amount: c.hp - before, type: absorbs ?? "" }),
        );
      }
      return notes;
    }
    case "heal": {
      if (c.defeated) fail(message("refusal.dead_healing_cant_help", { name: c.name }));
      // Swarm: "can't regain Hit Points or gain Temporary Hit Points".
      if (def.traits.some((t) => t.no_healing)) {
        return [message("monster.no_healing", { name: c.name })];
      }
      c.hp = Math.min(max, hp + Math.max(0, a.amount));
      if (a.amount > 0) regrowLimbs(c);
      return [];
    }
    case "set_temp_hp": {
      if (def.traits.some((t) => t.no_healing)) {
        return [message("monster.no_healing", { name: c.name })];
      }
      c.temp_hp = a.replace === false ? Math.max(c.temp_hp, a.amount) : a.amount;
      return [];
    }
    case "add_condition": {
      const condition =
        lookup(ctx.catalog.conditions, a.condition) ??
        fail(message("refusal.unknown_condition", { condition: a.condition }));
      // Petrified: "You have Immunity to the Poisoned condition."
      const stone = condition.id === "poisoned" && c.conditions.includes("petrified");
      if (stone || def.condition_immunities.includes(condition.id)) {
        return [message("monster.immune", { name: c.name, condition: condition.name })];
      }
      if (!c.conditions.includes(condition.id)) c.conditions.push(condition.id);
      return conditionsOf(ctx, c).has("incapacitated")
        ? stopConcentrating(c, message("why.condition", { condition: condition.name }))
        : [];
    }
    case "remove_condition": {
      if (!c.conditions.includes(a.condition))
        fail(message("refusal.isnt_2", { name: c.name, condition: a.condition }));
      c.conditions = c.conditions.filter((x) => x !== a.condition);
      return [];
    }
    case "set_exhaustion": {
      // SRD "Exhaustion" (p. 181): "You die if your Exhaustion level is 6" (our addition).
      if (def.condition_immunities.includes("exhaustion")) {
        return [message("monster.immune", { name: c.name, condition: "Exhaustion" })];
      }
      c.exhaustion = Math.min(6, a.level);
      if (c.exhaustion < 6) return [];
      c.hp = 0;
      c.defeated = true;
      return [message("monster.dies", { name: c.name })];
    }
    case "set_concentration": {
      const previous = c.concentration;
      c.concentration = a.spell;
      return previous && a.spell ? [message("concentration.ends", { spell: previous })] : [];
    }
    case "spend_slot":
    case "spend_pact_slot":
      return []; // a monster's spell slots aren't tracked
    default:
      return fail(message("refusal.monster_cant_take_play", { type: a.type }));
  }
}

/** "14 vs DC 13", or "fails automatically: Paralyzed". */
/** One target's share of a spell or saving throw effect: "Brakka: fails (12 vs DC 14): 28 fire." */
function targetNote(name: string, hit: SpellTargetResult, ac?: number): Message {
  const parts: Message[] = [];
  if (hit.save) {
    parts.push(message("target.save", { success: hit.save.success, save: saveText(hit.save) }));
  }
  if (hit.attack) {
    parts.push(
      message("target.attack", {
        hit: hit.attack.hit,
        critical: hit.critical,
        total: hit.attack.total,
        ac: ac ?? "unknown",
      }),
    );
  }
  const effects: Message[] = [];
  if (hit.instances.length) {
    effects.push(message("target.damage", { dealt: dealtMsg(hit.instances) }));
  }
  if (hit.healing) effects.push(message("target.healing", { amount: hit.healing }));
  if (hit.conditions.length) {
    effects.push(message("target.conditions", { conditions: [...hit.conditions] }));
  }
  return message("target.result", {
    name,
    count: parts.length,
    parts,
    effect_count: effects.length,
    effects,
  });
}

function saveText(save: SaveResult): Message {
  if (save.automatic_failure) {
    return message("save.automatic_failure", { condition: save.automatic_failure });
  }
  if (save.automatic_success) {
    return message("save.automatic_success", { reason: save.automatic_success });
  }
  return message("save.total", { total: save.total, dc: save.dc, mode: save.roll.mode });
}

/** An ability's name, as a message (`ability.str`: Strength). */
function abilityMsg(ability: Ability): Message {
  return message(`ability.${ability}`);
}

/** Damage dealt, part by part (`8 fire + 3 piercing`): `{dealt, list, plus}`. */
/** A damage roll made for an action played by hand, part by part with its dice. */
function damageRolled(what: string, damage: RolledDamage): Message {
  const parts = damage.parts.map((p) =>
    message("manual.damage_part", { total: p.total, type: p.type, rolls: p.rolls.map(String) }),
  );
  return message("manual.damage", { what, parts, critical: damage.critical });
}

function dealtMsg(instances: readonly { amount: number; type?: string | null }[]): Message[] {
  return instances.map((d) =>
    d.type
      ? message("damage.amount", { amount: d.amount, type: d.type })
      : message("damage.untyped", { amount: d.amount }),
  );
}

/** A given path: each square next to the one before it (diagonals included). */
export function checkedPath(from: AirPoint, path: readonly AirPoint[]): AirPoint[] {
  let at = from;
  for (const square of path) {
    const across = Math.max(Math.abs(square.x - at.x), Math.abs(square.y - at.y));
    const rises = (square.altitude ?? 0) !== (at.altitude ?? 0);
    if (across > 1 || (across === 0 && !rises)) {
      fail(
        message("refusal.path_jumps_give_every", { x: at.x, y: at.y, x2: square.x, y2: square.y }),
      );
    }
    at = square;
  }
  return path.map((p) => ({ ...p }));
}

/** The action economy a spell's casting time uses. */
export function castingEconomy(spell: SpellDef): "action" | "bonus_action" | "reaction" {
  if (/^Action/i.test(spell.casting_time)) return "action";
  if (/^Bonus Action/i.test(spell.casting_time)) return "bonus_action";
  if (/^Reaction/i.test(spell.casting_time)) return "reaction";
  return fail(
    message("refusal.takes_cast_not_combat", {
      spell: spell.name,
      casting_time: spell.casting_time,
    }),
  );
}

/** A spell's range in feet ("60 feet"), or `null` (Self, Touch, Sight, Unlimited…). */
export function spellRangeFeet(spell: SpellDef): number | null {
  const feet = /^(\d+) feet$/.exec(spell.range)?.[1];
  return feet ? Number(feet) : null;
}

/**
 * Improved Elemental Fury (Druid, SRD p. 43; our addition): "When you cast a Druid cantrip with a
 * range of 10 feet or greater, the spell's range increases by 300 feet." Circle Spells "count as
 * Druid spells for you" (p. 42).
 */
export function reachesFar(view: Combatant, spell: SpellDef): boolean {
  if (spell.level > 0 || !view.rules.includes("far_cantrips")) return false;
  return spell.lists.includes("druid") || view.spell_damage.some((d) => d.also?.includes(spell.id));
}

/** How far a spell's target can be: its range in feet, 5 for Touch, else `null` (unchecked). */
export function spellTargetRange(spell: SpellDef, level: number, far = false): number | null {
  let range = spell.range === "Touch" ? 5 : spellRangeFeet(spell);
  // Vampiric Touch: a range of Self, and an attack "against one creature within reach".
  if (spell.range === "Self" && spell.mechanics?.attack === "melee") range = 5;
  if (far && range !== null && range >= 10) range += 300;
  // Spare the Dying: "The range doubles when you reach levels 5 …, 11 …, and 17".
  return range !== null && spell.mechanics?.range_doubles
    ? range * 2 ** (cantripTier(level) - 1)
    : range;
}

/**
 * Extra spell range in feet from character features such as Eldritch Spear (SRD p. 73; P26):
 * "When you cast that spell, its range increases by a number of feet equal to 30 times your Warlock level."
 */
export function spellRangeBonus(
  ctx: EncounterContext,
  c: EncounterCombatant,
  spell: SpellDef,
): number {
  if (c.character === null) return 0;
  const ref = characterRef(ctx, c);
  const sheet = computePlaySheet(ref.build, ref.state, ctx.catalog);
  const base = spellRangeFeet(spell);
  if (base === null) return 0;
  let bonus = 0;
  for (const r of sheet.spell_range ?? []) {
    if (r.spell === spell.id && base >= r.min_range) bonus += r.bonus;
  }
  // Improved Illusions (P53): "an Illusion spell … has a range of 10+ feet": 60 feet more.
  if (sheet.rules.includes("improved_illusions") && schoolOf(spell, sheet.rules) === "illusion")
    bonus += base >= 10 ? 60 : 0;
  return bonus;
}

/** How far from its caster a spell's area can be placed. `null` without a range in feet. */
export function spellAreaFeet(
  ctx: EncounterContext,
  c: EncounterCombatant,
  spell: SpellDef,
): number | null {
  const base = spellRangeFeet(spell);
  return base === null ? null : base + spellRangeBonus(ctx, c, spell);
}

/** Feet between two positioned combatants (nearest squares of their spaces), else `null`. */
export function feetApart(
  ctx: EncounterContext,
  a: EncounterCombatant,
  b: EncounterCombatant,
): number | null {
  if (!a.position || !b.position) return null;
  if (ctx.grid) return ctx.grid.distance(gridSpace(ctx, a), gridSpace(ctx, b));
  return gridDistance(a.position, spaceOf(ctx, a), b.position, spaceOf(ctx, b));
}

/** Where a creature is as it is hit, to remember with the hit. */
const struckAt = (ctx: EncounterContext, t: EncounterCombatant): { at?: GridSpace } =>
  t.position ? { at: { ...gridSpace(ctx, t), position: { ...t.position } } } : {};

/**
 * Whether a creature is within 5 feet of one that was hit before (Cleave, Horde Breaker). Someone who
 * has left the map is beside nobody on it. A summoned creature that disappeared when the hit dropped
 * it still counts where it was.
 */
export function besideStruck(
  ctx: EncounterContext,
  e: Encounter,
  from: { target: string; at?: GridSpace | undefined },
  b: EncounterCombatant,
): boolean {
  const first = e.combatants.find((x) => x.id === from.target);
  if (first) return !first.position === !b.position && (feetApart(ctx, first, b) ?? 0) <= 5;
  if (!from.at || !b.position) return false;
  const { at } = from;
  const feet = ctx.grid
    ? ctx.grid.distance(at, gridSpace(ctx, b))
    : gridDistance(at.position, at.size, b.position, spaceOf(ctx, b));
  return feet <= 5;
}

/** Whether `a` can touch or reach `b`: near enough, and not behind Total Cover (SRD p. 179; P38). */
const inReach = (
  e: Encounter,
  ctx: EncounterContext,
  a: EncounterCombatant,
  b: EncounterCombatant,
  feet = Number.POSITIVE_INFINITY,
): boolean => {
  if (a.id === b.id) return true;
  const d = feetApart(ctx, a, b);
  return d !== null && d <= feet && coverBetween(e, ctx, a, b).degree !== "total";
};

/** The space of a combatant that has a position. */
function gridSpace(ctx: EncounterContext, c: EncounterCombatant): GridSpace {
  const space = { position: c.position as GridPoint, size: spaceOf(ctx, c) };
  return c.altitude ? { ...space, altitude: c.altitude } : space;
}

/** The senses a stat block or a sheet gives, in feet, and what a spell gives (Darkvision). */
function sensesOf(e: Encounter, ctx: EncounterContext, c: EncounterCombatant): Senses {
  const own = ownSenses(ctx, c);
  // Shadow Arts (Warrior of Shadow; our addition): it sees through the Darkness it has made.
  const shaded = c.character !== null && rulesOf(ctx, c).includes("shadow_arts");
  const through = e.zones
    .filter((z) => z.by === c.id && (z.clear_to_caster || (shaded && z.spell === "darkness")))
    .map((z) => z.id);
  // Knows the Fog (P38).
  const fog_sight = traitWith(defOf(ctx, c), "fog_sight")?.fog_sight;
  if (fog_sight) return { ...lentSenses(e, ctx, c, own), sees_through: through, fog_sight };
  if (through.length) return { ...lentSenses(e, ctx, c, own), sees_through: through };
  return lentSenses(e, ctx, c, own);
}

function lentSenses(
  e: Encounter,
  ctx: EncounterContext,
  c: EncounterCombatant,
  own: Senses,
): Senses {
  const lent = modifiersOn(e, c.id);
  if (!lent.length) return own;
  return {
    ...own,
    darkvision: Math.max(own.darkvision, ...lent.map(({ modifier: m }) => m.darkvision ?? 0)),
    // True Seeing (p. 171)
    truesight: Math.max(own.truesight, ...lent.map(({ modifier: m }) => m.truesight ?? 0)),
  };
}

/**
 * Its senses for looking at `t`. Umbral Sight (Gloom Stalker; our addition): "While entirely in
 * Darkness, you have the Invisible condition to any creature that relies on Darkvision to see you".
 */
function sensesAgainst(
  e: Encounter,
  ctx: EncounterContext,
  c: EncounterCombatant,
  t: EncounterCombatant,
): Senses {
  const senses = sensesOf(e, ctx, c);
  const hides = t.id !== c.id && t.character !== null && rulesOf(ctx, t).includes("umbral_sight");
  return hides ? { ...senses, darkvision: 0 } : senses;
}

function ownSenses(ctx: EncounterContext, c: EncounterCombatant): Senses {
  const text = statBlockOf(ctx, c)?.senses ?? "";
  // A stat block's creature sees with its items too (Gem of Seeing).
  const lent = (sense: string) =>
    c.monster === null
      ? []
      : grantsOf(c, ctx.catalog).flatMap(({ grants }) =>
          grants.effects.filter((x) => x.target === sense.toLowerCase()),
        );
  const feet = (sense: string) => {
    const by = lent(sense).map(({ op, value }) => ({ op, feet: Number(value) }));
    const most = by.flatMap((x) => (x.op === "add" ? [] : [x.feet]));
    // Goggles of Night: "wearing the goggles increases its range by 60 feet".
    const more = by.reduce((sum, x) => sum + (x.op === "add" ? x.feet : 0), 0);
    return Math.max(senseFeet(text, sense), ...most) + more;
  };
  const senses = {
    blindsight: feet("Blindsight"),
    darkvision: feet("Darkvision"),
    truesight: feet("Truesight"),
  };
  if (c.monster !== null) return senses;
  const ref = characterRef(ctx, c);
  const sheet = computePlaySheet(ref.build, ref.state, ctx.catalog);
  const { darkvision, truesight } = sheet;
  const blindsight = Math.max(senses.blindsight, sheet.blindsight);
  const devils_sight = sheet.rules.includes("devils_sight") ? 120 : 0;
  return devils_sight
    ? { blindsight, darkvision, truesight, devils_sight }
    : { blindsight, darkvision, truesight };
}

/**
 * Whether `c` can tell where `t` is when a creature of Arbanis says so (P38): nobody sees what is
 * under the snow, what hunts there goes by footsteps, and Forget Me hides whoever used it.
 * `null`: nothing of the kind.
 */
function seesSnow(
  e: Encounter,
  ctx: EncounterContext,
  c: EncounterCombatant,
  t: EncounterCombatant,
): boolean | null {
  if (c.id === t.id) return null;
  if (e.marks.some((m) => m.on === c.id && m.by === t.id && m.modifier?.overlooks)) return false;
  if (isSnowed(ctx, t) || isUnnoticed(e, ctx, c, t)) return false;
  const feels = traitWith(defOf(ctx, c), "feels")?.feels;
  if (feels === undefined || !c.position || !t.position) return null;
  const feet = feetApart(ctx, c, t) ?? 0;
  const { blindsight } = sensesOf(e, ctx, c);
  return feet <= blindsight || (feet <= feels && isFelt(e, ctx, t));
}

/**
 * Whether nothing on the caller's `grid` (walls, smoke, darkness) keeps `c` from seeing `t`'s
 * space. Always true without a `grid`; the Blinded and Invisible conditions aren't looked at.
 */
export function seesSpace(
  e: Encounter,
  ctx: EncounterContext,
  c: EncounterCombatant,
  t: EncounterCombatant,
): boolean {
  if (groundBetween(c, t, feetApart(ctx, c, t) ?? 0)) return false;
  const snow = seesSnow(e, ctx, c, t);
  if (snow !== null) return snow;
  if (!ctx.grid || !c.position || !t.position) return true;
  const walls = sightWallsOf(e, ctx, c);
  return ctx.grid.look(gridSpace(ctx, c), sensesAgainst(e, ctx, c, t), gridSpace(ctx, t), walls)
    .sees;
}

/**
 * Whether `c` can see the space `there`, to teleport into it say. Blinded, it sees only what its
 * Blindsight reaches: "you can see anything that isn't behind Total Cover even if you have the
 * Blinded condition" (p. 177). Our addition.
 */
export function seesPlace(
  e: Encounter,
  ctx: EncounterContext,
  c: EncounterCombatant,
  there: EncounterCombatant,
): boolean {
  if (!conditionsOf(ctx, c).has("blinded")) return seesSpace(e, ctx, c, there);
  const feet = feetApart(ctx, c, there) ?? 0;
  if (groundBetween(c, there, feet)) return false;
  const snow = seesSnow(e, ctx, c, there);
  if (snow !== null) return snow;
  const senses = { ...sensesOf(e, ctx, c), blinded: true };
  if (!ctx.grid || !c.position || !there.position) return senses.blindsight >= feet && feet > 0;
  const walls = sightWallsOf(e, ctx, c);
  return ctx.grid.look(gridSpace(ctx, c), senses, gridSpace(ctx, there), walls).sees;
}

/**
 * Whether `c` can see `t`: nothing on the map is in the way (`seesSpace`), `c` isn't Blinded and
 * `t` isn't Invisible. Blindsight and Truesight see through what the SRD says they do (p. 177 and
 * p. 190).
 */
export function canSee(
  e: Encounter,
  ctx: EncounterContext,
  c: EncounterCombatant,
  t: EncounterCombatant,
): boolean {
  if (c.id === t.id) return true;
  if (groundBetween(c, t, feetApart(ctx, c, t) ?? 0)) return false;
  const snow = seesSnow(e, ctx, c, t);
  if (snow !== null) return snow;
  const blinded = conditionsOf(ctx, c).has("blinded");
  // Faerie Fire: "can't benefit from the Invisible condition".
  const invisible =
    conditionsOf(ctx, t).has("invisible") &&
    // See Invisibility: "you see creatures … that have the Invisible condition as if they were
    // visible". Mind Spike: "it gains no benefit from that condition against you".
    !e.marks.some(({ on, modifier }) => {
      const feet = on === c.id ? modifier?.sees_invisible : undefined;
      return feet === true || (typeof feet === "number" && (feetApart(ctx, c, t) ?? 0) <= feet);
    }) &&
    !e.marks.some(
      (m) => m.on === t.id && (m.kind === "revealed" || (m.kind === "tracked" && m.by === c.id)),
    );
  if (!blinded && !invisible) return seesSpace(e, ctx, c, t);
  const senses = { ...sensesAgainst(e, ctx, c, t), blinded, invisible };
  if (ctx.grid && c.position && t.position) {
    const walls = sightWallsOf(e, ctx, c);
    return ctx.grid.look(gridSpace(ctx, c), senses, gridSpace(ctx, t), walls).sees;
  }
  const feet = feetApart(ctx, c, t) ?? 0;
  const within = (range: number) => range > 0 && range >= feet;
  return within(senses.blindsight) || (!blinded && within(senses.truesight));
}

/** Whether `c` could take a Reaction now: conscious, not Incapacitated, and with one left. */
export function canReact(e: Encounter, ctx: EncounterContext, id: string): boolean {
  const c = e.combatants.find((x) => x.id === id);
  return (
    !!c &&
    !c.used.reaction &&
    !outOfFight(ctx, c) &&
    !conditionsOf(ctx, c).has("incapacitated") &&
    !conditionSays(ctx, c, "no_reactions") &&
    !lastingSays(e, c.id, "no_reactions")
  );
}

/** Truesight (p. 190): "Visual illusions appear transparent to you", within its range. */
function pierces(e: Encounter, ctx: EncounterContext, viewer: EncounterCombatant, z: Zone) {
  const { truesight } = sensesOf(e, ctx, viewer);
  const { position: at } = viewer;
  if (!truesight || !at) return false;
  const far = ({ x, y }: GridPoint) => 5 * Math.max(Math.abs(x - at.x), Math.abs(y - at.y));
  return imageSquares(z).some((square) => far(square) <= truesight);
}

/** Walls that spells have put up and that stop sight; an image stops who hasn't seen through it. */
const sightWallsOf = (e: Encounter, ctx: EncounterContext, viewer: EncounterCombatant) =>
  // SRD "Wall of Force": "An Invisible wall of force".
  e.zones.flatMap((z) =>
    z.spell === "wall-of-force" ||
    z.spell === "forcecage" ||
    (z.image && (z.unaffected.includes(viewer.id) || pierces(e, ctx, viewer, z)))
      ? []
      : [...z.segments, ...veilOf(z)],
  );

/** The outline of a wall that stops sight and nothing else (Wall of Fire). */
const veils = new WeakMap<Zone, { at: string; veil: (GridWall & { veil: true })[] }>();
function veilOf(z: Zone): (GridWall & { veil: true })[] {
  if (!z.opaque) return [];
  // An image can be moved; a wall stays where it is.
  const at = z.image && z.point ? squareKey(z.point) : "";
  let found = veils.get(z);
  if (found?.at !== at) {
    const outline = outlineOf(z.image ? imageSquares(z) : z.wall_squares);
    found = { at, veil: outline.map((w) => ({ ...w, veil: true as const })) };
    veils.set(z, found);
  }
  return found.veil;
}

/** The squares an image takes up: a Cube from its top left one. */
function imageSquares(z: Zone): GridPoint[] {
  const { point } = z;
  if (!point) return [];
  const side = Array.from({ length: Math.max(1, z.area.size / 5) }, (_, i) => i);
  return side.flatMap((x) => side.map((y) => ({ x: point.x + x, y: point.y + y })));
}

/** The edges around some squares, without those between two of them. */
function outlineOf(squares: readonly GridPoint[]): GridWall[] {
  const edges = new Map<string, GridWall>();
  for (const { x, y } of squares) {
    for (const [ax, ay, bx, by] of [
      [x, y, x + 1, y],
      [x, y + 1, x + 1, y + 1],
      [x, y, x, y + 1],
      [x + 1, y, x + 1, y + 1],
    ] as const) {
      const name = `${ax},${ay} ${bx},${by}`;
      if (!edges.delete(name)) edges.set(name, { from: { x: ax, y: ay }, to: { x: bx, y: by } });
    }
  }
  return [...edges.values()];
}

/** The squares whose middle lies within `feet` of a corner of the grid. */
function disc(center: GridPoint, feet: number): GridPoint[] {
  const r = feet / 5;
  const out: GridPoint[] = [];
  for (let y = Math.floor(center.y - r); y < center.y + r; y++) {
    for (let x = Math.floor(center.x - r); x < center.x + r; x++) {
      if (Math.hypot(x + 0.5 - center.x, y + 0.5 - center.y) <= r) out.push({ x, y });
    }
  }
  return out;
}

/** Positioned enemies of `c` within 5 feet that see it and aren't Incapacitated (close combat). */
export function enemiesWithin5(
  e: Encounter,
  ctx: EncounterContext,
  c: EncounterCombatant,
): EncounterCombatant[] {
  return e.combatants.filter((x) => {
    if (x.id === c.id || outOfFight(ctx, x) || alliesOf(e, x.id, c)) return false;
    const d = feetApart(ctx, c, x);
    if (d === null || d > 5 || conditionsOf(ctx, x).has("incapacitated")) return false;
    return canSee(e, ctx, x, c);
  });
}

/** "Concentration, up to 1 minute" → 10 rounds; `null` when it isn't counted in rounds. */
function durationRounds(spell: SpellDef): number | null {
  const m = /(?:up to )?(\d+) (round|minute|hour)s?/i.exec(spell.duration);
  if (!m) return null;
  const n = Number(m[1]);
  return m[2] === "round" ? n : m[2] === "minute" ? n * 10 : n * 600;
}

/** Whether `c` is an ally of combatant `id`: on its side (combatants without a side are all allies). */
/** Whether a feature's use can cast this spell (Divine Intervention: a Cleric spell; P22). */
export function castableWith(casts: NonNullable<ResourceDef["casts"]>, spell: SpellDef): boolean {
  return usually(casts, spell) || asWish(casts, spell);
}

/** What a spell takes instead of one use (P37). */
const costOf = (casts: NonNullable<ResourceDef["casts"]>, spell: SpellDef) =>
  casts.costs?.find((x) => x.spells.includes(spell.id));

/** The other resource that a casting of this spell takes a use of, or `undefined` (Weird Mastery). */
export function limitOf<T extends { key: string }>(
  casts: NonNullable<ResourceDef["casts"]>,
  spell: SpellDef,
  uses: readonly T[],
): T | undefined {
  const limit = costOf(casts, spell)?.limit;
  return limit === undefined ? undefined : uses.find((x) => x.key.endsWith(`:${limit}`));
}

/**
 * The uses it takes to cast a spell at this level, or `null` when it can't be cast at it. More uses
 * raise "a spell … provided that the spell has an enhanced effect at higher level" (P37).
 */
export function usesFor(
  casts: NonNullable<ResourceDef["casts"]>,
  spell: SpellDef,
  level: number,
  raised: "all" | "first" = "all",
): number | null {
  const cost = costOf(casts, spell);
  const uses = cost?.uses ?? 1;
  if (level === spell.level) return uses;
  const most = casts.raises?.at(-1)?.most ?? 0;
  const may = cost && !!spell.mechanics?.upcast && (raised === "all" || !cost.later);
  const all = uses + level - spell.level;
  return may && level > spell.level && level <= 9 && all <= most ? all : null;
}

/** Without a Wish. */
function usually(casts: NonNullable<ResourceDef["casts"]>, spell: SpellDef): boolean {
  if (spell.level > casts.max_level) return false;
  // "any Cleric spell of level 5 or lower": a cantrip too, though only with a Magic action.
  if (spell.level < 1 && !casts.magic_action) return false;
  if (casts.magic_action && /^Reaction/i.test(spell.casting_time)) return false;
  // Spell Mastery: chosen spells "that have a casting time of an action" (Wizard, p. 79; P24).
  if (casts.at_will && casts.chosen && !/^Action/i.test(spell.casting_time)) return false;
  if (casts.spells) return casts.spells.includes(spell.id);
  return !casts.list || spell.lists.includes(casts.list);
}

/** Only as a Wish: "The basic use of this spell is to duplicate any other spell of level 8 or lower." */
const asWish = (casts: NonNullable<ResourceDef["casts"]>, spell: SpellDef): boolean =>
  !!casts.wish &&
  !usually(casts, spell) &&
  spell.level >= 1 &&
  spell.level <= casts.wish.max_level &&
  !/^Reaction/i.test(spell.casting_time);

export function alliesOf(e: Encounter, id: string, c: EncounterCombatant): boolean {
  const other = e.combatants.find((x) => x.id === id);
  return !!other && other.side === c.side;
}

/** Proficient in a skill: a character's sheet, or a skill a monster's stat block lists. */
export function proficientIn(ctx: EncounterContext, c: EncounterCombatant, skill: string): boolean {
  if (c.monster !== null) return Object.hasOwn(monsterDef(ctx, c).skills, skill);
  const ref = characterRef(ctx, c);
  const sheet = computePlaySheet(ref.build, ref.state, ctx.catalog);
  return sheet.skills.some((line) => line.skill === skill && line.proficient_from !== null);
}

/** A monster action's uses per day ("(1/Day)" in its name), or `null`. */
export function dailyUses(
  ctx: EncounterContext,
  c: EncounterCombatant,
  name: string,
): number | null {
  const def = statBlockOf(ctx, c);
  if (!def) return null;
  const all = [
    ...def.actions,
    ...def.bonus_actions,
    ...def.reactions,
    ...def.legendary_actions,
    ...def.traits,
  ];
  return all.find((a) => a.name === name)?.per_day ?? null;
}

/** What those uses are counted by: its own name, or the pool that it shares with others (P38). */
export function dailyKey(ctx: EncounterContext, c: EncounterCombatant, name: string): string {
  const def = statBlockOf(ctx, c);
  const all = def ? [...def.actions, ...def.bonus_actions, ...def.reactions] : [];
  return all.find((a) => a.name === name)?.pool ?? name;
}

export type Cover = "half" | "three_quarters" | "total";

/** A wall spell's placement (`placeWall`). */
interface PlacedWall {
  /** The wall's squares; the zone's (with Wall of Fire's side); segments between squares. */
  squares: GridPoint[];
  zone: GridPoint[];
  segments: { from: GridPoint; to: GridPoint }[];
  /** Creatures in its squares when it appears. */
  targets: string[];
  /** The squares a ring or a dome closes in. */
  inside?: GridPoint[];
  /** The side that creatures in its way are pushed to. */
  side?: "left" | "right" | "in" | "out";
  /** The pieces it can be broken in. */
  breaks?: NonNullable<Zone["breaks"]>;
}

/** A target behind cover: +2 or +5 to AC and Dexterity saves; Total Cover can't be targeted. */
function withCover(view: Combatant, cover: Cover | undefined): Combatant {
  if (!cover) return view;
  if (cover === "total") fail(message("refusal.total_cover_cant_targeted", { view: view.name }));
  const bonus = cover === "half" ? 2 : 5;
  return {
    ...view,
    armor_class: view.armor_class + bonus,
    saving_throws: { ...view.saving_throws, dex: view.saving_throws.dex + bonus },
  };
}

/** Squares on a side of a creature's space (`spaceForSize`). */
export function spaceOf(ctx: EncounterContext, c: EncounterCombatant): number {
  // A rider is in its steed's space, and a steed from Find Steed is Large.
  if (c.rides) return spaceForSize("large");
  return spaceForSize(sizeOf(ctx, c));
}

/** Its size, lowercase (`medium`; a monster's first size when it lists two). */
function sizeOf(ctx: EncounterContext, c: EncounterCombatant): string | null | undefined {
  const own =
    c.monster !== null
      ? (c.size ?? monsterDef(ctx, c).size.split(" ")[0]?.toLowerCase())
      : playedSize(characterRef(ctx, c).build, characterRef(ctx, c).state, ctx.catalog);
  return c.resized && own ? resizedTo(own, c.resized) : own;
}

const SIZES = ["tiny", "small", "medium", "large", "huge", "gargantuan"];
/** Some categories larger or smaller, as far as there are any (Enlarge/Reduce). */
const resizedTo = (size: string, by: number): string =>
  SIZES[Math.min(SIZES.length - 1, Math.max(0, SIZES.indexOf(size) + by))] ?? size;
/**
 * Its creature type (`Undead`): a monster's stat block, a character's species. Without the tags a
 * stat block can add in parentheses: "Fey (Goblinoid)" is Fey.
 */
export function creatureTypeOf(ctx: EncounterContext, c: EncounterCombatant): string {
  if (c.simulacrum) return "Construct";
  if (c.monster !== null) return monsterDef(ctx, c).creature_type.replace(/ \(.*\)$/, "");
  const { build, state } = characterRef(ctx, c);
  // True Polymorph (p. 170) replaces its creature type too: of its own it retains "its Hit Points,
  // Hit Point Dice, alignment, and personality".
  const form =
    state.shape?.source === "true-polymorph" && lookup(ctx.catalog.monsters, state.shape.form);
  if (form) return form.creature_type.replace(/ \(.*\)$/, "");
  const species = build.species_id;
  return lookup(ctx.catalog.species, species)?.creature_type ?? "Humanoid";
}

/**
 * What `x`'s space is to `mover` (SRD "Moving around Other Creatures"): it can pass through an
 * ally, an Incapacitated creature, a Tiny one or one two sizes larger or smaller; another
 * creature's space is Difficult Terrain unless that creature is Tiny or an ally.
 */
function occupantFor(
  ctx: EncounterContext,
  e: Encounter,
  mover: EncounterCombatant,
  x: EncounterCombatant,
): Occupant {
  const size = sizeOf(ctx, x);
  if (size === "tiny" || alliesOf(e, x.id, mover)) return "pass";
  // What it swallowed, or hangs on to, goes with it; what someone else did isn't in the way (P31).
  if (placeOf(e, x.id, mover.id) || insideOf(e, x.id) || !x.ethereal !== !mover.ethereal)
    return "pass";
  // Gaseous Form: "The target can enter and occupy the space of another creature."
  if (lastingSays(e, mover.id, "vapor")) return "pass";
  // Cloak of Shadows (Warrior of Shadow; our addition).
  if (mover.character !== null && rulesOf(ctx, mover).includes("cloaked")) return "difficult";
  // Incorporeal Movement, Air Form, Swarm (our addition).
  const own = defOf(ctx, mover);
  if (traitWith(own, "incorporeal") || sharesSpace(own, defOf(ctx, x), false)) return "difficult";
  const gap = Math.abs(
    SIZES.indexOf(size ?? "medium") - SIZES.indexOf(sizeOf(ctx, mover) ?? "medium"),
  );
  if (gap >= 2 || conditionsOf(ctx, x).has("incapacitated")) return "difficult";
  return "block";
}

export { gridDistance };

/** Another creature whose space overlaps `c`'s if it stood at `to`, and that it can't share. */
export function spaceTakenBy(
  e: Encounter,
  ctx: EncounterContext,
  c: EncounterCombatant,
  to: AirPoint,
  /** Creatures that aren't in the way. */
  besides: readonly string[] = [],
): EncounterCombatant | undefined {
  if (lastingSays(e, c.id, "vapor")) return undefined;
  return e.combatants.find(
    (x) =>
      x.id !== c.id &&
      !besides.includes(x.id) &&
      !lastingSays(e, x.id, "vapor") &&
      x.id !== c.rides &&
      x.rides !== c.id &&
      !x.defeated &&
      !outOfFight(ctx, x) &&
      !placeOf(e, x.id, c.id) &&
      !insideOf(e, x.id) &&
      !x.ethereal === !c.ethereal &&
      overlap(ctx, c, x, to) &&
      !sharesSpace(defOf(ctx, c), defOf(ctx, x), alliesOf(e, x.id, c)),
  );
}

/** Whether two creatures over the same ground touch: each is as tall as its space is wide. */
const sameHeight = (a: number, sizeA: number, b: number, sizeB: number): boolean =>
  a < b + 5 * sizeB && b < a + 5 * sizeA;

/**
 * The grid as `c` moves on it: walls, blocked and difficult squares, and the other creatures it
 * meets `altitude` feet above the ground.
 */
export function terrainOf(
  e: Encounter,
  ctx: EncounterContext,
  c: EncounterCombatant,
  altitude = 0,
): Terrain {
  const difficult = new Set(e.map.difficult.map(squareKey));
  const costs = new Map<string, number>();
  const webs = !!traitWith(defOf(ctx, c), "web_walker");
  for (const z of e.zones) {
    if (webs && z.spell === "web") continue; // Web Walker
    // A wall's own squares, not the side its zone reaches (Wall of Fire).
    const own = z.wall_squares.length
      ? new Set(z.wall_squares.map(squareKey))
      : zoneArea(e, ctx, z);
    if (z.difficult || (z.hinders_foes && !alliesOf(e, z.by, c)))
      for (const sq of own ?? []) difficult.add(sq);
    if (z.cost > 1) for (const sq of own ?? []) costs.set(sq, Math.max(z.cost, costs.get(sq) ?? 1));
  }
  // Speak with Plants: undergrowth, grown by a spell or not, lets everyone through.
  const clear = new Set(e.zones.flatMap((z) => (z.clears ? [...(zoneArea(e, ctx, z) ?? [])] : [])));
  for (const sq of clear) {
    difficult.delete(sq);
    costs.delete(sq);
  }
  // Aberrant Ground: Difficult Terrain around it, for itself too.
  for (const x of e.combatants) {
    const feet = traitWith(defOf(ctx, x), "rough_ground")?.rough_ground;
    if (!feet || !x.position || outOfFight(ctx, x)) continue;
    const space = { position: x.position, size: spaceOf(ctx, x) };
    const around = areaSquares({ shape: "emanation", size: feet, width: 5 }, space, {});
    for (const sq of around) difficult.add(sq);
  }
  const creatures = new Map<string, Occupant>();
  for (const x of e.combatants) {
    if (x.id === c.id || !x.position || x.defeated || outOfFight(ctx, x)) continue;
    if (x.id === c.rides || x.rides === c.id) continue;
    const size = spaceOf(ctx, x);
    if (!sameHeight(altitude, spaceOf(ctx, c), x.altitude, size)) continue;
    const what = occupantFor(ctx, e, c, x);
    for (let dx = 0; dx < size; dx++) {
      for (let dy = 0; dy < size; dy++) {
        const k = `${x.position.x + dx},${x.position.y + dy}`;
        // Overlapping creatures: the strictest says.
        if (creatures.get(k) !== "block")
          creatures.set(k, what === "pass" ? (creatures.get(k) ?? what) : what);
      }
    }
  }
  // Guardian of Faith (p. 137): "The guardian occupies that space". Friends pass, as they do a
  // friend's space.
  for (const z of e.zones) {
    if (!z.solid || !z.point || alliesOf(e, z.by, c)) continue;
    for (let dx = 0; dx < z.space; dx++)
      for (let dy = 0; dy < z.space; dy++)
        creatures.set(`${z.point.x + dx},${z.point.y + dy}`, "block");
  }
  // Freedom of Movement: "the target's movement is unaffected by Difficult Terrain".
  const sure = modifiersOn(e, c.id).some(({ modifier: m }) => m.sure_footed);
  if (sure) {
    difficult.clear();
    costs.clear();
    for (const [at, what] of creatures) if (what === "difficult") creatures.set(at, "pass");
  }
  // Prismatic Wall (p. 155): its caster and those it names "can pass through … without harm".
  const passable = e.zones
    .filter((z) => z.unique === "prismatic_wall" && z.unaffected.includes(c.id))
    .flatMap((z) => z.segments);
  return {
    walls: passable.length ? mapWalls(e).filter((w) => !passable.includes(w)) : mapWalls(e),
    blocked: new Set(e.map.blocked.map(squareKey)),
    difficult,
    creatures,
    costs,
    grid: ctx.grid,
    ...(clear.size ? { clear } : {}),
    way: {
      crawls: conditionsOf(ctx, c).has("prone"),
      sure: sure || rulesOf(ctx, c).includes("sure_footed"),
    },
  };
}

/** Whether any of its speeds lets it move at all. */
export const canMove = (ctx: EncounterContext, c: EncounterCombatant, e: Encounter): boolean =>
  (["walk", "climb", "fly", "swim", "burrow"] as const).some(
    (kind) => speedOf(ctx, c, e, kind) > 0,
  );

type Leap = NonNullable<EncounterCombatant["leap"]>;
const GROUNDED: Leap = { run: 0, on_foot: 0, feet: 0, from: null, up: false };

/**
 * Feet it can jump. SRD "Long Jump" (p. 184): "up to your Strength score if you move at least 10
 * feet immediately before the jump". "High Jump" (p. 183): "3 plus your Strength modifier (minimum
 * of 0 feet) if you move at least 10 feet on foot immediately before". Half of it standing.
 */
export function jumpLimit(
  ctx: EncounterContext,
  c: EncounterCombatant,
  { run, up }: { run: number; up: boolean },
): number {
  let score: number;
  if (c.character !== null) {
    const ref = characterRef(ctx, c);
    const { scores, rules } = computePlaySheet(ref.build, ref.state, ctx.catalog);
    score = rules.includes("dexterity_jump") ? scores.dex : scores.str;
  } else {
    const own = leapOf(monsterDef(ctx, c), { run, up });
    if (own.feet !== null) return own.feet * (c.long_jumps ? 2 : 1);
    ({ score } = own);
  }
  const whole = up ? Math.max(0, 3 + Math.floor((score - 10) / 2)) : score;
  // Step of the Wind: "your jump distance is doubled for the turn" (SRD p. 50; our addition).
  return Math.floor((run >= 10 ? whole : whole / 2) * (c.long_jumps ? 2 : 1));
}

/** Feet it can leap once on its turn, with the Jump spell on it (0 without it). */
export const boundsOf = (e: Encounter, c: EncounterCombatant): number =>
  c.bounded ? 0 : boundsOn(e, c);

const boundsOn = (e: Encounter, c: EncounterCombatant): number =>
  currentCombatant(e)?.id === c.id
    ? Math.max(c.leaps ?? 0, ...modifiersOn(e, c.id).map(({ modifier: m }) => m.bounds ?? 0))
    : 0;

/** Its jump after a step, or why it can't make that step: too far, or too high to land on. */
function leapAfter(
  ctx: EncounterContext,
  c: EncounterCombatant,
  leap: Leap,
  from: AirPoint,
  to: AirPoint,
  kind: SpeedKind,
  /** Feet the Jump spell lets it leap. */
  bound: number,
): Leap {
  if (!to.jump) {
    if (kind === "fly" || to.altitude) return GROUNDED;
    const before = leap.from ? GROUNDED : leap;
    const swims = kind === "swim" || (ctx.grid?.water?.(to, spaceOf(ctx, c)) ?? false);
    const on_foot = kind === "walk" && !swims ? before.on_foot + 5 : 0;
    return { ...GROUNDED, run: before.run + 5, on_foot };
  }
  const { name } = c;
  if (conditionsOf(ctx, c).has("prone")) fail(message("refusal.jump_prone", { name }));
  const up = from.x === to.x && from.y === to.y;
  const height = (at: AirPoint) => at.altitude ?? 0;
  const goesOn = leap.from !== null && leap.up === up;
  if (up ? height(to) <= height(from) : height(to) > 0 || height(from) > 0) {
    fail(message("refusal.jump_ground", { name }));
  }
  if (!goesOn && (height(from) > 0 || leap.from)) fail(message("refusal.jump_ground", { name }));
  const start = goesOn && leap.from ? leap.from : { x: from.x, y: from.y };
  const feet = (goesOn ? leap.feet : 0) + Math.max(5, height(to) - height(from));
  if (to.bound) {
    // One leap of the Jump spell's, square by square, once on each of its turns.
    const next = to.bound === 1 ? !goesOn && !c.bounded : goesOn && feet === to.bound * 5;
    if (!next || !bound) fail(message("refusal.no_bound", { name }));
  } else if (goesOn && leap.bound) fail(message("refusal.no_bound", { name }));
  const limit = to.bound ? bound : jumpLimit(ctx, c, { run: up ? leap.on_foot : leap.run, up });
  if (feet > limit) fail(message("refusal.jump_far", { name, limit, up }));
  if (!up && ctx.grid?.jumpBends?.(start, to, feet)) fail(message("refusal.jump_bends", { name }));
  // Where it jumped from is as high as it gets in a Long Jump.
  if (!up && (ctx.grid?.drop?.(to, start, spaceOf(ctx, c)) ?? 0) > 0) {
    fail(message("refusal.jump_high", { name, x: to.x, y: to.y }));
  }
  return {
    run: leap.run,
    on_foot: leap.on_foot,
    feet,
    from: start,
    up,
    ...(to.bound ? { bound: true } : {}),
  };
}

/** The creatures it takes along whose weight costs it: "1 extra foot" for each foot (p. 182). */
function dragCost(ctx: EncounterContext, c: EncounterCombatant, dragged: EncounterCombatant[]) {
  if (traitWith(defOf(ctx, c), "light_drag")) return 0; // Abduct
  const rank = (x: EncounterCombatant) => SIZES.indexOf(sizeOf(ctx, x) ?? "medium");
  // "unless you are Tiny or two or more sizes smaller than it"
  return dragged.filter((x) => sizeOf(ctx, x) !== "tiny" && rank(c) - rank(x) < 2).length;
}

/** What one step takes: its cost and the speed it uses, or why it can't be made. */
export type Step = { cost: number; kind: SpeedKind; over: boolean } | { why: string };

/**
 * How `c` can move now, for whoever looks for a path: `step` says what going from one square to
 * the next takes after `spent` feet this turn. It uses the cheapest of its speeds that still has
 * movement left (SRD "Special Speeds": "subtract the distance already moved from the new speed"),
 * and `over` means that none has.
 */
export function moverOf(
  e: Encounter,
  ctx: EncounterContext,
  c: EncounterCombatant,
  {
    extra,
    drags = [],
  }: { extra?: number /** Ids of creatures it takes along. */; drags?: readonly string[] } = {},
): {
  size: number;
  spent: number;
  budgets: Readonly<Record<SpeedKind, number>>;
  step: (from: AirPoint, to: AirPoint, spent: number) => Step;
} {
  const size = spaceOf(ctx, c);
  const budget = (kind: SpeedKind) => {
    const speed = speedOf(ctx, c, e, kind);
    if (speed <= 0) return 0;
    if (extra !== undefined) return speed + extra;
    return speed + c.extra_movement + (kind === "walk" ? 0 : (c.extra_special?.[kind] ?? 0));
  };
  const prone = conditionsOf(ctx, c).has("prone");
  // "Your only movement options are to crawl" or to stand up.
  const budgets = {
    walk: budget("walk"),
    climb: prone ? 0 : budget("climb"),
    fly: prone ? 0 : budget("fly"),
    swim: prone ? 0 : budget("swim"),
    burrow: prone ? 0 : budget("burrow"),
  };
  const dragged = e.combatants.filter((x) => drags.includes(x.id));
  const weight = drags.length ? dragCost(ctx, c, dragged) : 0;
  // Flyby only helps while flying, so it flies when that costs the same.
  const flyby =
    statBlockOf(ctx, c)?.traits.some((x) => x.no_opportunity_attacks === "flying") ?? false;
  const def = defOf(ctx, c);
  const body = bodyOf(def);
  // Nothing gets through a Wall of Force, which isn't an object.
  const force = body.ghostly
    ? e.zones.flatMap((z) => (["wall-of-force", "forcecage"].includes(z.spell) ? z.segments : []))
    : [];
  const clings = !!traitWith(def, "clings");
  const snowy = !!traitWith(def, "under_snow");
  const bareAt = (at: AirPoint) => ctx.grid?.ground?.(at, size).bare === true;
  const onIce = traitWith(def, "ice_walk") ? { on_ice: true } : {};
  const levels = new Map<number, Terrain>();
  const terrain = (altitude: number): Terrain => {
    const known =
      levels.get(altitude) ??
      (() => {
        const made = terrainOf(e, ctx, c, altitude);
        return { ...made, body: { rock: body.rock ?? false }, way: { ...made.way, ...onIce } };
      })();
    levels.set(altitude, known);
    return known;
  };
  const fears =
    conditionsOf(ctx, c).has("frightened") &&
    !shrugsOff(e, c.id, "frightened") &&
    !traitWith(defOf(ctx, c), "undaunted")
      ? e.effects.flatMap((x) => {
          const source =
            x.target === c.id && x.condition === "frightened" && x.source
              ? e.combatants.find((y) => y.id === x.source)
              : undefined;
          // Conjure Fey (p. 118): "with both you and the spirit as the source of the fear".
          const spirit = e.zones.find((z) => z.force && z.by === x.source && z.label === x.label);
          const ghost =
            source && spirit?.point ? [{ ...source, position: spirit.point, altitude: 0 }] : [];
          return source?.position ? [source, ...ghost] : [];
        })
      : [];
  // Magic Circle (p. 145): a creature of the types picked "can't willingly enter the Cylinder by
  // nonmagical means", or can't leave it when it is turned around.
  const type = creatureTypeOf(ctx, c).toLowerCase();
  const circles = e.zones.flatMap((z) => {
    const kept = z.keeps_out?.types.some((x) => x.toLowerCase() === type);
    const squares = kept ? zoneArea(e, ctx, z) : null;
    return squares ? [{ squares, inside: z.keeps_out?.inside === true, label: z.label }] : [];
  });
  // Antilife Shell, and Wind Wall for Small creatures in the air.
  const barriers = e.zones.flatMap((z) => {
    if (z.by !== c.id && isBarred(ctx, z, c)) {
      const area = zoneArea(e, ctx, z);
      const within = (at: AirPoint) => !!area && inArea(area, { position: at, size });
      return [{ label: z.label, stops: (a: AirPoint, b: AirPoint) => within(a) !== within(b) }];
    }
    // Forcecage (p. 134): "a creature inside the spell's area can't leave it by nonmagical means".
    if (z.unique === "forcecage" && !z.segments.length && !z.breached) {
      const area = zoneArea(e, ctx, z);
      // No part of it can be on the other side of the bars.
      const within = (at: AirPoint) => spaceKeys(at, size).filter((sq) => area?.has(sq)).length;
      return [{ label: z.label, stops: (a: AirPoint, b: AirPoint) => within(a) !== within(b) }];
    }
    if (spellOf(ctx, z)?.wall?.windy && ["tiny", "small"].includes(sizeOf(ctx, c) ?? "")) {
      const wall = new Set(z.wall_squares.map(squareKey));
      const low = ({ altitude = 0 }: AirPoint) => altitude > 0 && altitude < 15;
      return [
        {
          label: z.label,
          stops: (_: AirPoint, b: AirPoint) => low(b) && inArea(wall, { position: b, size }),
        },
      ];
    }
    return [];
  });
  const winds = e.zones.flatMap((z) => {
    const source = z.wind && z.by !== c.id && e.combatants.find((x) => x.id === z.by);
    const squares = source ? zoneArea(e, ctx, z) : null;
    return source && squares ? [{ source, squares }] : [];
  });
  /** Gust of Wind: "2 feet of movement for every 1 foot it moves when moving closer to you". */
  const against = (from: AirPoint, to: AirPoint): number => {
    const { x, y, altitude = 0 } = from;
    const blows = winds.some(
      ({ source, squares }) =>
        inArea(squares, { position: { x, y }, size, altitude }) && nearer(from, to, source),
    );
    return blows ? 5 : 0;
  };
  /** Whether a step brings it closer to someone, measured from middle to middle. */
  const nearer = (from: AirPoint, to: AirPoint, who: EncounterCombatant): boolean => {
    const at = who.position as GridPoint;
    const half = (spaceOf(ctx, who) - size) / 2;
    const off = (p: AirPoint) => Math.hypot(p.x - at.x - half, p.y - at.y - half);
    return off(to) < off(from);
  };
  const aloft = lastingSays(e, c.id, "aloft");
  // Reverse Gravity: at the top it stays, "oscillating slightly", unless it can fly.
  const upended = lastingSays(e, c.id, "upended") && !budgets.fly;
  /** Something fixed within its reach to push or pull itself along: the ground, or a wall. */
  const holdsOn = (at: AirPoint) =>
    (at.altitude ?? 0) <= 5 ||
    [0, 1, 2, 3].some((i) => {
      const next = { ...at, x: at.x + ([1, -1, 0, 0][i] ?? 0), y: at.y + ([0, 0, 1, -1][i] ?? 0) };
      return !!stepBlocked({ ...terrain(at.altitude ?? 0), creatures: new Map() }, at, next, size);
    });
  /** Beside a wall it can cling to, or on the ground. */
  const shift = c.monster === null || c.shape ? null : shiftOf(ownMonsterDef(ctx, c));
  const mist = !!shift && formNow(ctx, c, shift).mist === true;
  const holdsWall = (at: AirPoint) => !at.altitude || ctx.grid?.ground?.(at, size).wall === true;
  const apart = (at: AirPoint, x: EncounterCombatant) =>
    feetApart(ctx, { ...c, position: { x: at.x, y: at.y }, altitude: at.altitude ?? 0 }, x) ?? 0;
  return {
    size,
    spent: c.moved,
    budgets,
    step(from, to, spent) {
      let ground = terrain(to.altitude ?? 0);
      let why = stepBlocked(ground, from, to, size);
      // Incorporeal Movement goes through whatever that was, as Difficult Terrain, and Amorphous
      // through the gap beside it.
      if (why && body.ghostly) {
        const open = { ...ground, body: { ghostly: true }, walls: force };
        why = stepBlocked(open, from, to, size);
        ground = { ...open, through: true };
      } else if (why && body.flows) {
        why = stepBlocked({ ...ground, body: { flows: true } }, from, to, size);
      }
      if (why) return { why };
      // As mist, "it can't pass through liquid" (p. 336): it has to stay above water.
      if (mist && !to.altitude && ctx.grid?.water?.({ x: to.x, y: to.y }, size))
        return { why: message("refusal.mist_water", { name: c.name }).text };
      // "Snow swimmers never come up onto" rock or ice (P38).
      if (snowy && !bareAt(from) && bareAt(to)) return { why: `${c.name} stays in the snow` };
      if (upended) return { why: `${c.name} hangs in the air` };
      const circle = circles.find(
        (x) => x.squares.has(squareKey(to)) !== x.squares.has(squareKey(from)),
      );
      if (circle && circle.squares.has(squareKey(to)) !== circle.inside) {
        return { why: message("refusal.magic_circle", { name: c.name, label: circle.label }).text };
      }
      const barrier = barriers.find((x) => x.stops(from, to));
      if (barrier) return { why: `${barrier.label} is in the way` };
      const feared = fears.find((x) => apart(to, x) < apart(from, x));
      if (feared) {
        return {
          why: message("refusal.frightened_closer", { name: c.name, source: feared.name }).text,
        };
      }
      const rise = Math.abs((to.altitude ?? 0) - (from.altitude ?? 0));
      if (isBuried(from) || isBuried(to)) {
        if (!budgets.burrow) return { why: `${c.name} can't burrow` };
        if (dragged.length) return { why: `${c.name} can't take anyone along under the ground` };
        if ([from, to].some((at) => at.altitude && at.altitude !== depthOf(size)))
          return { why: `${c.name} burrows ${-depthOf(size)} feet deep` };
        const burrows = traitWith(def, "burrows_rock")?.burrows_rock ?? "full";
        const cost = stepCost({ ...ground, way: { burrows } }, from, to, size);
        return { cost, kind: "burrow", over: spent + cost > budgets.burrow };
      }
      // Levitate: only "by pushing or pulling against a fixed object or surface within reach …
      // which allows it to move as if it were climbing".
      if (aloft) {
        if (rise) return { why: `${c.name} can't change its own height while it levitates` };
        if (!holdsOn(from)) return { why: `${c.name} levitates with nothing in reach to push on` };
        const kind = budgets.climb ? ("climb" as const) : ("walk" as const);
        const cost = budgets.climb ? 5 : 10;
        return { cost, kind, over: spent + cost > budgets[kind] };
      }
      // "each foot you jump costs a foot of movement", whatever is on the ground.
      if (to.bound) {
        // Jump: "that creature can jump up to 30 feet by spending 10 feet of movement".
        const cost = to.bound === 1 ? 10 + against(from, to) : 0;
        return { cost, kind: "walk", over: spent + cost > budgets.walk };
      }
      if (to.jump) {
        const cost = Math.max(5, rise) + against(from, to);
        return { cost, kind: "walk", over: spent + cost > budgets.walk };
      }
      const ways: { cost: number; kind: SpeedKind }[] = [];
      if (!from.altitude && !to.altitude) {
        const cost = stepCost(ground, from, to, size);
        ways.push({ cost, kind: "walk" });
        if (budgets.climb) {
          const climbed = stepCost({ ...ground, way: { climbs: true, ...onIce } }, from, to, size);
          if (climbed < cost) ways.push({ cost: climbed, kind: "climb" });
        }
        if (budgets.swim) {
          const swum = stepCost({ ...ground, way: { swims: true, ...onIce } }, from, to, size);
          if (swum < cost) ways.push({ cost: swum, kind: "swim" });
        }
      }
      if (budgets.fly) {
        ways.push({
          cost: stepCost({ ...ground, way: { flies: true, ...onIce } }, from, to, size),
          kind: "fly",
        });
      }
      // Spider Climb: up, down and along a wall.
      if (clings && !prone && !ways.length && holdsWall(from) && holdsWall(to)) {
        // "each foot of movement costs 1 extra foot" to climb without a Climb Speed (p. 178).
        const climbs = budgets.climb > 0;
        const cost = Math.max(5, rise) * (climbs ? 1 : 2);
        ways.push({ cost, kind: climbs ? "climb" : "walk" });
      }
      if (!ways.length) return { why: `${c.name} can't fly` };
      const wind = against(from, to);
      for (const way of ways) way.cost += weight * Math.max(5, rise) + wind;
      ways.sort(
        (a, b) =>
          a.cost - b.cost || (flyby ? Number(b.kind === "fly") - Number(a.kind === "fly") : 0),
      );
      const paid = ways.find(({ cost, kind }) => spent + cost <= budgets[kind]);
      return { ...(paid ?? (ways[0] as { cost: number; kind: SpeedKind })), over: !paid };
    },
  };
}

/** The map's walls and the walls spells put up between squares (Wall of Force, Stone, Ice). */
export function mapWalls(e: Encounter): GridWall[] {
  return [...e.map.walls, ...e.zones.flatMap((z) => z.segments)];
}

/**
 * Outside a fight, the travel pace's effect on Wisdom (Perception) checks (SRD "Travel Pace"):
 * Fast gives Disadvantage, Slow Advantage; in a fight, none.
 */
function paceModes(e: Encounter): ModeReason[] {
  if (e.round > 0) return [];
  if (e.pace === "fast") return [modeReason("disadvantage", message("reason.pace_fast"))];
  if (e.pace === "slow") return [modeReason("advantage", message("reason.pace_slow"))];
  return [];
}

/**
 * Passive Perception (SRD Rules Glossary): 10 + the Wisdom (Perception) check bonus, +5 with
 * Advantage on such checks, −5 with Disadvantage (features, conditions, the travel pace).
 */
export function combatantPassivePerception(
  e: Encounter,
  ctx: EncounterContext,
  id: string,
): number {
  const c = encounterCombatant(e, id, ctx);
  const bonus = c.skills.perception ?? c.ability_checks.wis;
  const reasons: ModeReason[] = [...paceModes(e)];
  if (c.advantages.includes("check.wis")) reasons.push({ mode: "advantage", reason: "features" });
  for (const r of c.condition_rolls.ability_checks) {
    reasons.push({ mode: r.mode, reason: r.condition });
  }
  const { mode } = resolveMode("normal", reasons);
  const observant = c.rules.includes("uncanny_observation") ? c.proficiency_bonus : 0; // P37
  return 10 + bonus + observant + (mode === "advantage" ? 5 : mode === "disadvantage" ? -5 : 0);
}

/**
 * The hidden points `c` could notice from where it is: a DC set, within the point's range, and a
 * clear line from a corner of its space to the point's square (walls and blocked squares stop
 * it, as for Total Cover).
 */
export function pointsInSight(
  e: Encounter,
  ctx: EncounterContext,
  c: EncounterCombatant,
): PointOfInterest[] {
  if (!c.position || c.defeated) return [];
  const size = spaceOf(ctx, c);
  const corners = spaceCorners({ position: c.position, size });
  const lines = obstacles(mapWalls(e), e.map.blocked.map(squareKey));
  return e.points.filter(
    (p) =>
      !p.revealed &&
      p.dc !== null &&
      gridDistance(c.position as GridPoint, size, p.at, 1) <= p.within &&
      coverDegree(corners, { position: p.at, size: 1 }, lines).degree !== "total",
  );
}

/** `feet` moved at `speed`: the turns of Speed it takes (SRD: a turn is about 6 seconds). */
export function turnsFor(feet: number, speed: number): number {
  return speed > 0 ? Math.ceil(feet / speed) : 0;
}

/** How far `planMove` may look for a path outside a fight, where movement has no limit. */
export function explorationBudget(from: GridPoint, move: { to?: GridPoint }): number {
  return move.to ? gridDistance(from, 1, move.to, 1) * 3 + 300 : Number.MAX_SAFE_INTEGER;
}

/**
 * The squares a positioned `c` moves through for a `move` with `to` or `path`, and each step's
 * cost; `EncounterError` when a step can't be taken or `to` can't be reached with the movement
 * left. `to` goes straight when nothing blocks it, else along the cheapest path.
 */
export function planMove(
  e: Encounter,
  ctx: EncounterContext,
  c: EncounterCombatant,
  move: { to?: GridPoint; path?: readonly AirPoint[]; drags?: readonly string[] },
  /** The movement it has (default: what's left this turn); `fresh`: none of it spent yet. */
  {
    left = Math.max(0, speedOf(ctx, c, e) + c.extra_movement - c.moved),
    fresh = false,
    spent: before = fresh ? 0 : c.moved,
  }: { left?: number; fresh?: boolean; spent?: number } = {},
): { path: AirPoint[]; steps: number[]; kinds: SpeedKind[]; leaps: Leap[]; over: boolean } {
  const from = c.position ?? fail(message("refusal.no_position_place", { name: c.name }));
  if (move.to && move.path) fail(message("refusal.give_square_move_path"));
  const size = spaceOf(ctx, c);
  const terrain = terrainOf(e, ctx, c);
  const { drags } = move;
  const mover = moverOf(e, ctx, c, { ...(fresh ? { extra: 0 } : {}), ...(drags ? { drags } : {}) });
  const bounds = boundsOn(e, c);
  const costs = (path: AirPoint[]) => {
    let at: AirPoint = { ...from, altitude: c.altitude };
    let spent = before;
    let over = false;
    const steps: number[] = [];
    const kinds: SpeedKind[] = [];
    const leaps: Leap[] = [];
    let leap = c.leap ?? GROUNDED;
    for (const square of path) {
      const step = mover.step(at, square, spent);
      if ("why" in step) {
        const { why } = step;
        fail(message("refusal.cant_move", { name: c.name, x: square.x, y: square.y, why }));
      }
      steps.push(step.cost);
      kinds.push(step.kind);
      if (square.jump && drags) fail(message("refusal.jump_drags", { name: c.name }));
      leap = leapAfter(ctx, c, leap, at, square, step.kind, bounds);
      leaps.push(leap);
      over ||= step.over;
      spent += step.cost;
      at = square;
    }
    return { path, steps, kinds, leaps, over };
  };
  if (move.path) return costs(checkedPath({ ...from, altitude: c.altitude }, move.path));
  const to = move.to ?? fail(message("refusal.give_square_move_path_2"));
  const taken = spaceTakenBy(e, ctx, c, to);
  if (taken) fail(message("refusal.space", { taken: taken.name }));
  const straight = straightPath(from, to);
  let at = from;
  const clear = straight.every((square) => {
    const ok = !stepBlocked(terrain, at, square, size);
    at = square;
    return ok;
  });
  const direct = clear ? costs(straight) : null;
  // Straight at it unless that costs too much because of a creature in the way that can be
  // crossed, such as a fallen one: then there may be a shorter way round.
  const crosses = straight.some(
    (square) => terrain.creatures?.get(squareKey(square)) === "difficult",
  );
  if (direct && (e.round === 0 || !direct.over || !crosses)) return direct;
  // Around the obstacle: the cheapest path (looking a little past the movement left, to say how
  // far it is).
  const found = findPath(terrain, from, to, { size, maxCost: left + 300 });
  // Every way round costs too much as well.
  if (direct && (!found || found.cost > left)) return direct;
  if (!found)
    fail(message("refusal.cant_reach_something_blocks", { name: c.name, x: to.x, y: to.y }));
  if (found.cost > left) {
    fail(
      message("refusal.cant_reach_needs_ft", {
        name: c.name,
        x: to.x,
        y: to.y,
        cost: found.cost,
        left,
      }),
    );
  }
  return costs(found.path);
}

/**
 * An area placed by `c` (rules/areas.ts), after checking that its point is within `range` feet
 * (a Cube "originating from" `c`, with no range, must touch its space): its squares (with a clear
 * line from its point of origin), the positioned creatures in it with their cover from that
 * point, and those it misses for Total Cover.
 */
export function placeArea(
  e: Encounter,
  ctx: EncounterContext,
  c: EncounterCombatant,
  area: SpellArea,
  placement: AreaPlacement,
  range: number | null,
  label: string,
): {
  squares: Set<string>;
  ids: string[];
  cover: Map<string, MapCover>;
  total: string[];
} {
  if (!c.position) fail(message("refusal.no_position_area_needs", { name: c.name }));
  const origin = gridSpace(ctx, c);
  const point = placement.point;
  if ((area.shape === "sphere" || area.shape === "cylinder") && point && range !== null) {
    const d = distanceToPoint(origin, point);
    if (d > range) fail(message("refusal.point_feet_away_out_3", { d, label, range }));
  }
  if (area.shape === "cube" && point) {
    const d = gridDistance(point, area.size / 5, origin.position, origin.size);
    if (range === null && d !== 5)
      fail(message("refusal.cube_must_start_next", { label, name: c.name }));
    if (range !== null && d > range) fail(message("refusal.cube_feet_away_out", { d, label }));
  }
  let squares: Set<string>;
  try {
    squares = areaSquares(area, origin, placement);
  } catch (error) {
    if (error instanceof RangeError)
      fail(message("refusal.message", { label, message: error.message }));
    throw error;
  }
  // Squares with no clear line from the point of origin aren't in it (SRD "Area of Effect").
  let from = areaOriginPoint(area, origin, placement);
  if (ctx.grid) ({ squares, from } = ctx.grid.area(area, origin, placement, mapWalls(e)));
  else squares = inLineOfEffect(e, squares, from);
  // A Sphere or Cylinder can include its creator; the other shapes start outside it.
  const includesOrigin = area.shape === "sphere" || area.shape === "cylinder";
  const inside = e.combatants
    .filter((x) => !outOfFight(ctx, x) && x.position && (includesOrigin || x.id !== c.id))
    .filter((x) => inArea(squares, gridSpace(ctx, x)));
  // Cover from the point of origin: Dexterity saves; Total Cover keeps a creature out.
  const cover = new Map<string, MapCover>();
  const ids: string[] = [];
  const total: string[] = [];
  for (const x of inside) {
    const found = mapCover(e, ctx, [from], x, [c.id], from);
    if (found.degree === "total") total.push(x.id);
    else {
      ids.push(x.id);
      cover.set(x.id, found);
    }
  }
  return { squares, ids, cover, total };
}

/**
 * A zone's squares (`"x,y"`), or `null` when positions don't place it. Its origin is its point,
 * or for an Emanation its caster's space, or the space at its point (`space` squares wide).
 * Squares the point of origin has no clear line to aren't in it.
 */
/**
 * The squares where entering a zone counts. Wall of Fire (p. 172) burns whoever ends its turn within
 * 10 feet of its hot side, but only "when it enters the wall" on the way (our addition).
 */
export function zoneEntrance(e: Encounter, ctx: EncounterContext, z: Zone): Set<string> | null {
  // Conjure Elemental (p. 118): whoever "enters the spirit's space".
  if (z.seizes && z.point) return new Set(spaceKeys(z.point, z.space));
  return z.wall_squares.length ? new Set(z.wall_squares.map(squareKey)) : zoneArea(e, ctx, z);
}

/**
 * The squares zone `zoneId` covers now (`null` when it has none on the grid: no point, or its
 * caster isn't placed): an Emanation follows its creature and that creature's space (its own
 * space isn't part of it, as for targeting: flagged); squares a
 * wall or blocked square keeps out of the area's line of effect are left out. Sorted by row,
 * then column.
 */
export function zoneSquares(
  encounter: Encounter,
  zoneId: string,
  ctx: EncounterContext,
): GridPoint[] | null {
  const z =
    encounter.zones.find((x) => x.id === zoneId) ??
    fail(message("refusal.no_zone_2", { zone_id: zoneId }));
  const area = zoneArea(encounter, ctx, z);
  if (!area) return null;
  return [...area]
    .map((k) => {
      const [x, y] = k.split(",").map(Number);
      return { x: x as number, y: y as number };
    })
    .sort((a, b) => a.y - b.y || a.x - b.x);
}

export function zoneArea(e: Encounter, ctx: EncounterContext, z: Zone): Set<string> | null {
  const squares = wholeZone(e, ctx, z);
  // Fog that Create or Destroy Water took out of it.
  for (const sq of z.cleared ?? []) squares?.delete(sq);
  // Antimagic Field (p. 109): "Areas of effect created by spells or other magic can't extend into
  // the aura", nor what lasts of them. Its caster's own space is in it.
  if (squares && z.level !== undefined && !z.antimagic) {
    for (const field of e.zones) {
      if (!field.antimagic) continue;
      for (const sq of wholeZone(e, ctx, field) ?? []) squares.delete(sq);
      const by = e.combatants.find((x) => x.id === field.by);
      if (by?.position)
        for (const sq of spaceKeys(by.position, spaceOf(ctx, by))) squares.delete(sq);
    }
  }
  return squares;
}

/** The squares something `size` squares wide stands on. */
const spaceKeys = ({ x, y }: GridPoint, size: number): string[] =>
  Array.from({ length: size * size }, (_, i) => `${x + (i % size)},${y + Math.floor(i / size)}`);

function wholeZone(e: Encounter, ctx: EncounterContext, z: Zone): Set<string> | null {
  // A wall spell's zone: its squares, given when it was placed.
  if (z.squares) return new Set(z.squares.map(squareKey));
  let origin: GridSpace | null;
  const by = e.combatants.find((x) => x.id === z.by);
  if ((z.area.shape === "emanation" && !z.point) || z.toward) {
    origin = by?.position ? gridSpace(ctx, by) : null;
  } else origin = z.point ? { position: z.point, size: z.space } : null;
  if (!origin) return null;
  const { x, y } = origin.position;
  const placement = {
    point: z.point ?? undefined,
    ...(z.toward ? { toward: { x: x + z.toward.x, y: y + z.toward.y } } : {}),
  };
  // An Emanation leaves out the space it comes from, but whoever a Flaming Sphere has rolled into
  // stands "within 5 feet of the sphere" all the same, as does whoever is in the Faithful Hound's.
  // The light of a Rod of Alertness shines on the space it is planted in too (P46).
  const planted = z.aura && z.area.shape === "emanation";
  const own =
    (z.ram || z.seizes || z.bites || z.shields_from || z.only_types || planted) && z.point
      ? spaceKeys(z.point, z.space)
      : [];
  if (ctx.grid) {
    return new Set([...ctx.grid.area(z.area, origin, placement, mapWalls(e)).squares, ...own]);
  }
  const squares = areaSquares(z.area, origin, placement);
  const reached = inLineOfEffect(e, squares, areaOriginPoint(z.area, origin, placement));
  return own.length ? new Set([...reached, ...own]) : reached;
}

/**
 * An area's point of origin, for lines of effect and cover (flagged): a Sphere's or Cylinder's
 * grid intersection, the center of a Cube, or the center of the space an Emanation, Cone or Line
 * comes from.
 */
export function areaOriginPoint(
  area: SpellArea,
  origin: GridSpace,
  placement: AreaPlacement,
): GridPoint {
  const center = (p: GridPoint, size: number) => ({ x: p.x + size / 2, y: p.y + size / 2 });
  if ((area.shape === "sphere" || area.shape === "cylinder") && placement.point) {
    return placement.point;
  }
  if (area.shape === "cube" && placement.point) return center(placement.point, area.size / 5);
  return center(origin.position, origin.size);
}

/** The squares of an area the point `from` has a clear line to (blocked squares left out). */
export function inLineOfEffect(
  e: Encounter,
  squares: ReadonlySet<string>,
  from: GridPoint,
): Set<string> {
  const { walls, blocked } = e.map;
  if (!walls.length && !blocked.length) return new Set(squares);
  const solid = new Set(blocked.map(squareKey));
  const lines = obstacles(walls, solid);
  return new Set(
    [...squares].filter((k) => {
      if (solid.has(k)) return false;
      const [x, y] = k.split(",").map(Number) as [number, number];
      return lineClear(from, { x: x + 0.5, y: y + 0.5 }, lines);
    }),
  );
}

export interface MapCover {
  readonly degree: CoverDegree;
  /** The creature giving Half Cover, when that's what decided it. */
  readonly by: string | null;
}

/** The spell whose barrier lets nothing in to a creature, nor out (Resilient Sphere; P24). */
const enclosedBy = (e: Encounter, id: string): string | null =>
  modifiersOn(e, id).find(({ modifier: m }) => m.enclosed)?.label ?? null;

/**
 * `t`'s cover from `origins` (an attacker's corners, an area's point of origin), worked out
 * from the map's walls and blocked squares and the creatures in between (not `t`, nor those in
 * `exclude`). `from` is where that is on the caller's `grid`: the attacker's space, or the point.
 */
export function mapCover(
  e: Encounter,
  ctx: EncounterContext,
  origins: readonly GridPoint[],
  t: EncounterCombatant,
  exclude: readonly string[] = [],
  from?: GridSpace | GridPoint,
): MapCover {
  if (!t.position) return { degree: "none", by: null };
  // "it has Total Cover against attacks and other effects outside" what swallowed it (P31).
  const [who] = exclude;
  const within = insideOf(e, t.id);
  if (who ? swallowedApart(e, who, t.id) : within !== null) return { degree: "total", by: null };
  // Resilient Sphere (p. 158): "Nothing … can pass through the barrier, in or out" (P24).
  const shut = enclosedBy(e, t.id);
  if (shut && !exclude.includes(t.id)) return { degree: "total", by: shut };
  const others = e.combatants.filter(
    (x) =>
      x.id !== t.id &&
      !exclude.includes(x.id) &&
      x.position &&
      !x.defeated &&
      !outOfFight(ctx, x) &&
      // Whoever is inside a monster is in nobody's way (P31).
      insideOf(e, x.id) === null &&
      !isBuried(x),
  );
  // Spell walls that give cover to lines through their squares (Blade Barrier).
  const screens = e.zones.flatMap((z) =>
    z.cover
      ? z.wall_squares.map((p) => ({ position: p, size: 1, degree: z.cover as CoverDegree }))
      : [],
  );
  const target = { position: t.position, size: spaceOf(ctx, t) };
  // The ground is in the way of whoever has burrowed (our addition).
  const {
    position: seat,
    size: wide = 1,
    altitude,
  } = (from && "position" in from ? from : { position: from ?? origins[0] }) as {
    position: GridPoint;
    size?: number;
    altitude?: number;
  };
  const away = gridDistance(seat, wide, t.position, spaceOf(ctx, t));
  if (groundBetween({ altitude }, t, away)) return { degree: "total", by: null };
  const creatures = others.map((x) => gridSpace(ctx, x));
  const r =
    ctx.grid && from
      ? ctx.grid.cover(from, target, creatures, { walls: mapWalls(e), screens })
      : coverDegree(
          origins,
          target,
          obstacles(mapWalls(e), e.map.blocked.map(squareKey)),
          creatures,
          screens,
        );
  // Under the Snow (P38): "it has Three-Quarters Cover".
  if (isSnowed(ctx, t) && !["three_quarters", "total"].includes(r.degree))
    return { degree: "three_quarters", by: null };
  return { degree: r.degree, by: r.by === null ? null : (others[r.by]?.name ?? null) };
}

/** `t`'s cover from an attack by `c`, both with a position. */
export function coverBetween(
  e: Encounter,
  ctx: EncounterContext,
  c: EncounterCombatant,
  t: EncounterCombatant,
): MapCover {
  const shut = c.id !== t.id && enclosedBy(e, c.id);
  if (shut) return { degree: "total", by: shut };
  const space = gridSpace(ctx, c);
  return mapCover(e, ctx, spaceCorners(space), t, [c.id], space);
}

/** The longest reach of a combatant's melee attacks, or `null` without one. */
export function meleeReach(
  ctx: EncounterContext,
  e: Encounter,
  c: EncounterCombatant,
): number | null {
  const reaches = encounterCombatant(e, c.id, ctx)
    .attacks.filter((a) => a.kind === "melee")
    .map((a) => a.reach ?? 5);
  return reaches.length ? Math.max(...reaches) : null;
}

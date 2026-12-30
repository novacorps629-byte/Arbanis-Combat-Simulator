/**
 * What a combatant can do now: every attack, spell, feature, monster ability and standard action
 * as an encounter action ready to send, with its cost, candidate targets and, when the engine
 * would refuse it, the reason. Legality comes from `checkAction`, a dry run of
 * `applyEncounterAction` with fixed dice, so the options and the engine never disagree.
 */

import { lookup } from "../content/catalog";
import type { SpellDef } from "../models/content";
import {
  CUNNING_STRIKE_DICE,
  type Encounter,
  type EncounterAction,
  EncounterActionSchema,
  type EncounterCombatant,
  RollWhatSchema,
} from "../models/encounter";
import type { RefusalCode } from "../models/events";
import type { Message } from "../models/messages";
import type {
  ActionCheck,
  CombatantOptions,
  OptionCost,
  OptionEntry,
  OptionReason,
  StrikeOption,
  TargetSpec,
} from "../models/options";
import { isDisguise, monsterSpells } from "../rules/combatant";
import { type DamagePart, formatDamage } from "../rules/damage";
import { message } from "../rules/messages";
import { attackOdds, averageDamage, failOdds } from "../rules/odds";
import type { Rng } from "../rules/rng";
import type { AttackLine } from "../rules/sheet";
import {
  alliesOf,
  applyEncounterAction,
  besideStruck,
  carrierOf,
  castableWith,
  castingEconomy,
  characterRef,
  conditionsOf,
  coverBetween,
  currentCombatant,
  type EncounterContext,
  EncounterError,
  type EncounterResult,
  encounterCombatant,
  extraAction,
  feetApart,
  hasOwnAction,
  isAway,
  limitOf,
  monsterDef,
  outOfFight,
  rangeApart,
  reachesFar,
  speedOf,
  spellAreaFeet,
  spellRangeBonus,
  spellRangeFeet,
  spellTargetRange,
  statBlockOf,
  usesFor,
} from "./encounter";
import { carriedPowers } from "./items";
import { computePlaySheet, spellSlots } from "./play";
import { optionReason, refusalCode } from "./refusals";
import { isGranted } from "./subclasses";
import { lendsSpell } from "./subclasses-ledger";

/** Dice that always land in the middle: a dry run checks legality, not outcomes. */
const middle: Rng = { int: (min, max) => Math.floor((min + max) / 2) };

/**
 * Whether the engine would take `action` now: a dry run of `applyEncounterAction` with fixed
 * dice, nothing returned or kept. An action that stops for a decision counts as taken. The dice
 * don't tell whether an attack would hit: only whether it's allowed.
 */
export function checkAction(
  encounter: Encounter,
  action: EncounterAction,
  ctx: EncounterContext,
): ActionCheck {
  return dryRun(encounter, action, ctx).check;
}

/** `checkAction`, and the result the dry run got (for the odds). */
function dryRun(
  encounter: Encounter,
  action: EncounterAction,
  ctx: EncounterContext,
): { check: ActionCheck; result: EncounterResult["result"] } {
  try {
    const r = applyEncounterAction(
      encounter,
      action,
      { ...ctx, rng: middle, trial: true },
      { events: false },
    );
    // `force`: what the GM overrides (each `override.applied` note carries its reason).
    const overrides = r.messages
      .filter((m) => m.code === "override.applied")
      .map((m) => m.params.reason as Message);
    const forced = "force" in action && action.force === true;
    const check: ActionCheck = { ok: true, reasons: [], codes: [], reason_messages: [] };
    if (forced) {
      check.overrides = overrides;
      check.override_codes = overrides.map((m) => refusalCode(m.text));
    }
    return { check, result: r.result };
  } catch (error) {
    if (error instanceof EncounterError) {
      return {
        check: {
          ok: false,
          reasons: [...error.messages],
          codes: [...error.codes],
          reason_messages: [...error.details],
          ...("force" in action && action.force === true
            ? {
                overrides: [...error.overridden],
                override_codes: error.overridden.map((m) => refusalCode(m.text)),
              }
            : {}),
        },
        result: null,
      };
    }
    throw error;
  }
}

/** Action types that take `force` (the GM's override). */
const FORCE_TYPES: ReadonlySet<string> = new Set(
  EncounterActionSchema.options
    .map((o) => o.shape as { type: { value: string }; force?: unknown })
    .filter((shape) => "force" in shape)
    .map((shape) => shape.type.value),
);

/**
 * Every reason the engine refuses `action`: a dry run with `force` lists each refusal the GM could
 * override, then the one that stops it; `first` (the plain dry run's) for an action without `force`.
 */
function everyReason(
  e: Encounter,
  action: EncounterAction,
  ctx: EncounterContext,
  first: readonly Message[],
): Message[] {
  if (!FORCE_TYPES.has(action.type)) return [...first];
  const run = dryRun(e, { ...action, force: true } as EncounterAction, ctx).check;
  const all = [...(run.overrides ?? []), ...run.reason_messages];
  return all.length ? all : [...first];
}

/** The `roll` action that rolls `action` by hand (`RollWhat`), or `null` when none does. */
function rollFor(action: EncounterAction): Extract<EncounterAction, { type: "roll" }> | null {
  if (action.type === "roll") return null;
  const what = RollWhatSchema.safeParse(action);
  const id = "id" in action ? action.id : undefined;
  return what.success && id ? { type: "roll", id, what: what.data } : null;
}

/**
 * Judge `roll`: rollable when the engine takes it; its reasons are the costs it couldn't pay now
 * (a roll by hand spends nothing, so they don't stop it).
 */
function judgeRoll(
  e: Encounter,
  roll: EncounterAction,
  ctx: EncounterContext,
): { rollable: boolean; reasons: Message[] } {
  const run = dryRun(e, roll, ctx);
  const costs = run.result && "costs" in run.result ? run.result.costs : [];
  const reasons = costs.flatMap((cost) => (cost.reason ? [cost.reason.message] : []));
  return { rollable: run.check.ok, reasons };
}

/** Reasons as `OptionReason`s, each text once (a `refusal.all` split into its parts). */
function optionReasons(messages: readonly Message[]): OptionReason[] {
  const seen = new Set<string>();
  const out: OptionReason[] = [];
  for (const m of messages.flatMap((x) =>
    x.code === "refusal.all" ? (x.params.reasons as Message[]) : [x],
  )) {
    if (seen.has(m.text)) continue;
    seen.add(m.text);
    out.push(optionReason(m));
  }
  return out;
}

/**
 * An option's `reasons` and `rollable`: every reason it's refused (`found` when it isn't
 * available), the by-hand roll's own merged in when it can be rolled.
 */
function reasonsAndRoll(
  e: Encounter,
  action: EncounterAction,
  ctx: EncounterContext,
  found: readonly Message[],
  check: boolean,
): { reasons: OptionReason[]; rollable: boolean } {
  const roll = rollFor(action);
  if (!check || !found.length) return { reasons: [], rollable: roll !== null };
  if (!roll) return { reasons: optionReasons(found), rollable: false };
  const judged = judgeRoll(e, roll, ctx);
  return {
    reasons: optionReasons(judged.rollable ? [...found, ...judged.reasons] : found),
    rollable: judged.rollable,
  };
}

/** SRD Rogue "Cunning Strike" (each costs 1d6 of Sneak Attack). */
const CUNNING = [
  { send: "cunning", id: "poison", name: "Poison", improved: false },
  { send: "cunning", id: "trip", name: "Trip", improved: false },
  { send: "cunning", id: "withdraw", name: "Withdraw", improved: false },
  // Devious Strikes (Rogue level 14).
  { send: "cunning", id: "daze", name: "Daze", improved: true },
  { send: "cunning", id: "knock_out", name: "Knock Out", improved: true },
  { send: "cunning", id: "obscure", name: "Obscure", improved: true },
] as const;
/** SRD Barbarian "Brutal Strike" (Staggering and Sundering Blow: Improved Brutal Strike). */
const BRUTAL = [
  { send: "brutal", id: "forceful", name: "Forceful Blow", improved: false },
  { send: "brutal", id: "hamstring", name: "Hamstring Blow", improved: false },
  { send: "brutal", id: "staggering", name: "Staggering Blow", improved: true },
  { send: "brutal", id: "sundering", name: "Sundering Blow", improved: true },
] as const;

export interface OptionsSettings {
  /** Dry-run every option for `available` and `reason` (default true); `false` lists them only. */
  readonly check?: boolean;
}

/** The spells that Wish is most often for in a fight, as options of their own (P27). */
const WISHES = [
  "heal",
  "sunburst",
  "maze",
  "dominate-monster",
  "power-word-stun",
  "fire-storm",
  "finger-of-death",
  "forcecage",
  "reverse-gravity",
  "holy-aura",
  "globe-of-invulnerability",
  "antimagic-field",
  "mind-blank",
  "greater-restoration",
] as const;

/** Everything combatant `id` can do now (see `CombatantOptions`). */
export function combatantOptions(
  encounter: Encounter,
  id: string,
  ctx: EncounterContext,
  { check = true }: OptionsSettings = {},
): CombatantOptions {
  const e = encounter;
  const c =
    e.combatants.find((x) => x.id === id) ??
    (() => {
      throw new EncounterError([message("refusal.no_combatant_encounter", { id })]);
    })();
  const view = encounterCombatant(e, id, ctx);
  const turn = e.round > 0 && currentCombatant(e)?.id === c.id;
  const movement = Math.max(0, speedOf(ctx, c, e) + c.extra_movement - c.moved);
  const legendaryMax = c.monster !== null ? legendaryUses(monsterDef(ctx, c), c.in_lair) : 0;

  /** An option, judged by a dry run unless `why` already says why not. */
  const entry = (
    action: EncounterAction,
    label: Message,
    cost: OptionCost,
    targets: TargetSpec | null,
    extra: Partial<OptionEntry> = {},
    why: Message | null = null,
  ): OptionEntry => {
    let reason = why;
    let odds: OptionEntry["odds"] = null;
    // Every reason, not only the first (`reasons`).
    const found: Message[] = why ? [why] : [];
    if (reason === null && check) {
      // No candidate: judge it against the nearest creature (or one behind Total Cover), for the
      // engine's reason ("out of reach", "has Total Cover").
      const fallback =
        candidates(null)[0] ??
        e.combatants.find((x) => x.id !== c.id && !x.defeated && !outOfFight(ctx, x))?.id;
      const probe =
        "target" in action && action.target === "" && fallback
          ? ({ ...action, target: fallback } as EncounterAction)
          : action;
      if ("target" in probe && probe.target === "") {
        reason = message("refusal.no_creature_target");
        found.push(reason);
      } else {
        const run = dryRun(e, probe, ctx);
        reason = run.check.ok ? null : joined(run.check.reason_messages);
        if (run.check.ok && probe === action) odds = oddsOf(e, ctx, c, action, run.result);
        if (!run.check.ok) found.push(...everyReason(e, probe, ctx, run.check.reason_messages));
      }
    }
    // Allowed, but there's no one in range to aim it at.
    if (reason === null && targets?.kind === "creature" && !targets.ids.length) {
      reason =
        targets.range === null
          ? message("refusal.no_creature_target")
          : message("refusal.no_creature_within", { feet: targets.range });
      found.push(reason);
    }
    return {
      action,
      label: label.text,
      label_message: label,
      cost,
      available: reason === null,
      reason: reason?.text ?? null,
      code: reason === null ? null : firstCode(reason),
      reason_message: reason,
      ...reasonsAndRoll(e, action, ctx, reason === null ? [] : found, check),
      targets,
      slot_levels: [],
      pact_slot: null,
      uses: null,
      charges: [],
      odds: reason === null ? odds : null,
      note: null,
      note_message: null,
      strikes: [],
      ...extra,
    };
  };

  /** Total Cover from `c` (worked out from the map): it can't be targeted. */
  const totalCover = new Map<string, boolean>();
  const behindTotalCover = (x: EncounterCombatant): boolean => {
    if (!c.position || !x.position) return false;
    let found = totalCover.get(x.id);
    if (found === undefined) {
      found = coverBetween(e, ctx, c, x).degree === "total";
      totalCover.set(x.id, found);
    }
    return found;
  };
  /**
   * Creatures it could aim at: enemies first, then nearest first; with positions, within `range`
   * and not behind Total Cover.
   */
  const candidates = (
    range: number | null,
    { self = false }: { self?: boolean } = {},
  ): string[] => {
    const rows = e.combatants
      .filter((x) => (self || x.id !== c.id) && !x.defeated && !outOfFight(ctx, x))
      .filter((x) => x.id === c.id || !(isAway(x) || isAway(c) || behindTotalCover(x)))
      .map((x, i) => ({ x, i, d: x.id === c.id ? 0 : feetApart(ctx, c, x) }))
      .filter(({ d }) => range === null || d === null || d <= range);
    const rank = (x: EncounterCombatant) => (x.id === c.id ? 2 : alliesOf(e, x.id, c) ? 1 : 0);
    rows.sort(
      (a, b) =>
        rank(a.x) - rank(b.x) ||
        (a.d ?? Number.POSITIVE_INFINITY) - (b.d ?? Number.POSITIVE_INFINITY) ||
        a.i - b.i,
    );
    return rows.map(({ x }) => x.id);
  };
  /** Whoever is within 5 feet of the one an attack hit, for Cleave and Horde Breaker. */
  const besideHit = (from: Parameters<typeof besideStruck>[2]): string[] =>
    candidates(null).filter((id) => {
      const x = e.combatants.find((y) => y.id === id);
      return id !== from.target && x !== undefined && besideStruck(ctx, e, from, x);
    });
  const creature = (range: number | null, ids: string[], count: number | null = 1): TargetSpec => ({
    kind: "creature",
    count,
    range,
    ids,
    area: null,
  });

  // --- attacks ---------------------------------------------------------------------------------
  const attacks: OptionEntry[] = [];
  const seen = new Set<string>();
  for (const line of view.attacks) {
    if (seen.has(line.name)) continue;
    if (line.granted_only && c.granted_attacks?.attack !== line.name) continue;
    seen.add(line.name);
    const base = { type: "attack", id: c.id, attack: line.name } as const;
    const label = attackLabel(line);
    const reach = line.kind === "melee" ? (line.reach ?? 5) : (line.range?.long ?? null);
    const ids = candidates(reach);
    const first = ids[0] ?? "";
    if (!line.granted_only)
      attacks.push(entry({ ...base, target: first }, label, "attack", creature(reach, ids)));
    if (line.kind === "melee" && line.properties.includes("thrown") && line.range) {
      const far = candidates(line.range.long);
      attacks.push(
        entry(
          { ...base, target: far[0] ?? "", thrown: true },
          message("label.attack_thrown", {
            attack: label,
            normal: line.range.normal,
            long: line.range.long,
          }),
          "attack",
          creature(line.range.long, far),
        ),
      );
    }
    if (line.kind === "melee" && !turn) {
      attacks.push(
        entry(
          { ...base, target: first, opportunity: true },
          message("label.attack_opportunity", { attack: label }),
          "reaction",
          creature(reach, ids),
        ),
      );
    }
    if (!turn) continue;
    // Scimitar of Speed and Dancing Sword (our addition).
    if (line.bonus_attack) {
      const far = Math.max(reach ?? 5, line.bonus_attack);
      const near = candidates(far);
      const again = message("label.attack_bonus", { attack: label });
      attacks.push(
        entry(
          { ...base, target: near[0] ?? "", bonus: true },
          again,
          "bonus_action",
          creature(far, near),
        ),
      );
    }
    if (line.properties.includes("light") && c.light_attacks.length && !c.light_extra_used) {
      const nick = line.mastery === "Nick";
      attacks.push(
        entry(
          { ...base, target: first, light_extra: true },
          message("label.attack_light", { attack: label }),
          nick ? "attack" : "bonus_action",
          creature(reach, ids),
        ),
      );
    }
    if (c.cleave?.attack === line.name) {
      const from = c.cleave;
      const cleaved = besideHit(from).filter((x) => ids.includes(x));
      attacks.push(
        entry(
          { ...base, target: cleaved[0] ?? "", cleave: true },
          message("label.attack_cleave", { attack: label }),
          "free",
          creature(reach, cleaved),
        ),
      );
    }
    // Horde Breaker (our addition): one more attack, at someone beside the first target.
    if (view.rules.includes("horde_breaker") && !c.features_used.includes("horde-breaker")) {
      for (const thrown of [false, true]) {
        const from = (c.horde ?? []).filter((x) => x.attack === line.name && x.thrown === thrown);
        const beside = new Set(from.flatMap(besideHit));
        const near = thrown ? candidates(line.range?.long ?? reach) : ids;
        const next = near.filter((x) => beside.has(x) && !c.attacked_ids?.includes(x));
        if (!next.length) continue;
        attacks.push(
          entry(
            { ...base, target: next[0] ?? "", horde: true, ...(thrown ? { thrown } : {}) },
            message("label.attack_horde", { attack: label }),
            "free",
            creature(reach, next),
          ),
        );
      }
    }
    if (
      c.granted_attacks &&
      isGranted(c.granted_attacks.attack, line) &&
      c.granted_attacks.count > 0
    ) {
      attacks.push(
        entry(
          { ...base, target: first, granted: true },
          message("label.attack_granted", { attack: label }),
          "free",
          creature(reach, ids),
          {
            uses: { left: c.granted_attacks.count, max: c.granted_attacks.count },
          },
        ),
      );
    }
  }

  // Cunning Strike and Brutal Strike effects on each attack (a character's).
  const has = (rule: string) => view.rules.some((r) => r === rule);
  const strikeDefs = [
    ...(has("cunning_strike") ? CUNNING.filter((d) => !d.improved || has("devious_strikes")) : []),
    ...(has("brutal_strike")
      ? BRUTAL.filter((b) => !b.improved || has("improved_brutal_strike"))
      : []),
  ];
  if (strikeDefs.length) {
    for (const option of attacks) {
      const a = option.action;
      if (a.type !== "attack") continue;
      const line = view.attacks.find((x) => x.name === a.attack);
      const sneak = line?.riders.some((r) => r.id === "sneak-attack") ?? false;
      option.strikes = strikeDefs
        .filter((d) => d.send === "brutal" || sneak)
        .map((d): StrikeOption => {
          const dice = d.send === "cunning" ? CUNNING_STRIKE_DICE[d.id] : 0;
          const strikeCost =
            d.send === "cunning"
              ? message("label.cost_sneak_die", { count: dice })
              : message("label.cost_reckless");
          const action: EncounterAction =
            d.send === "cunning"
              ? { ...a, riders: [...(a.riders ?? []), { rider: "sneak-attack" }], cunning: [d.id] }
              : { ...a, brutal: [d.id] };
          let reason: Message | null = null;
          const found: Message[] = [];
          if (check && a.target !== "") {
            const run = dryRun(e, action, ctx).check;
            reason = run.ok ? null : joined(run.reason_messages);
            if (!run.ok) found.push(...everyReason(e, action, ctx, run.reason_messages));
          } else if (check) {
            reason = option.reason_message ?? message("refusal.no_creature_target");
            found.push(
              ...(option.reasons.length ? option.reasons.map((r) => r.message) : [reason]),
            );
          }
          return {
            send: d.send,
            id: d.id,
            name: d.name,
            cost: strikeCost.text,
            cost_message: strikeCost,
            sneak_attack_dice: dice,
            action,
            available: reason === null,
            reason: reason?.text ?? null,
            code: reason === null ? null : firstCode(reason),
            reason_message: reason,
            ...reasonsAndRoll(e, action, ctx, reason === null ? [] : found, check),
          };
        });
    }
  }

  // --- spells ----------------------------------------------------------------------------------
  const spells: OptionEntry[] = [];
  /** What Wish is offered for: any other spell of level 8 or lower can take its place (P27). */
  const wishes = (levels: readonly number[], via: string | null): OptionEntry[] =>
    WISHES.flatMap((id) => {
      const spell = lookup(ctx.catalog.spells, id);
      if (!spell || (via === null && !levels.length)) return [];
      const targets = spellTargets(spell);
      return entry(
        {
          type: "cast",
          id: c.id,
          spell: spell.id,
          wish: true,
          ...(via === null ? {} : { via }),
          targets: spellAim(targets),
          slot_level: 9,
        },
        message("label.wish", { spell: spell.name }),
        "action",
        targets,
        { slot_levels: [9], ...noted(spellNote(spell)) },
      );
    });
  const concentrating =
    c.monster !== null ? c.concentration : characterRef(ctx, c).state.concentration;
  const spellNote = (spell: SpellDef) =>
    spell.concentration && concentrating
      ? message("label.ends_concentration", { spell: concentrating })
      : null;
  const spellTargets = (spell: SpellDef): TargetSpec => {
    const m = spell.mechanics;
    if (m?.area) {
      return {
        kind: "area",
        count: null,
        range: spellAreaFeet(ctx, c, spell),
        ids: [],
        area: m.area,
      };
    }
    // Eyebite: "One creature of your choice within 60 feet of you", with a range of Self (P27).
    if (m?.within && !m.leaves && spell.range.startsWith("Self"))
      return creature(m.within, candidates(m.within), m.targets);
    // Vampiric Touch attacks someone else, for all that its range is Self (P24).
    if (spell.range.startsWith("Self") && (m?.attack !== "melee" || m.wielded)) {
      return { kind: "self", count: null, range: null, ids: [c.id], area: null };
    }
    const baseRange = spellTargetRange(spell, view.level, reachesFar(view, spell));
    const range = baseRange !== null ? baseRange + spellRangeBonus(ctx, c, spell) : null;
    if (m?.counters) return { kind: "self", count: null, range: null, ids: [], area: null };
    if (m?.revives) {
      const dead = e.combatants
        .filter((x) => x.id !== c.id && (x.defeated || outOfFight(ctx, x)))
        .filter((x) => !behindTotalCover(x) && rangeApart(ctx, c, x) <= (range ?? 5));
      return creature(
        range,
        dead.map((x) => x.id),
        1,
      );
    }
    const wordsOfCreation =
      (spell.id === "power-word-heal" || spell.id === "power-word-kill") &&
      view.rules.includes("words_of_creation");
    const count = wordsOfCreation
      ? 2
      : (m?.targets ?? m?.projectiles?.count ?? (m?.attack || m?.save ? 1 : null));
    return creature(range, candidates(range, { self: true }), count);
  };
  /** The cast's targets for the template: the first candidate, or none (an area, the caster). */
  const spellAim = (t: TargetSpec): string[] =>
    t.kind === "creature" && t.ids[0] ? [t.ids[0]] : [];
  const spellCost = (spell: SpellDef): OptionCost => {
    try {
      return castingEconomy(spell);
    } catch {
      return "action";
    }
  };
  if (c.character !== null) {
    const ref = characterRef(ctx, c);
    const sheet = computePlaySheet(ref.build, ref.state, ctx.catalog);
    const play = sheet.play;
    // Spell Thief (Arcane Trickster; our addition): a stolen spell goes to the thief.
    const stolen = e.marks.filter((m) => m.kind === "stolen");
    const lent = stolen.flatMap((m) => (m.by === c.id && m.word ? [m.word] : []));
    const gone = stolen.flatMap((m) => (m.on === c.id && m.word ? [m.word] : []));
    const ids = sheet.spells.map((x) => x.id).filter((id) => !gone.includes(id));
    for (const id of new Set([...ids, ...lent])) {
      const spell = lookup(ctx.catalog.spells, id);
      if (!spell) continue;
      const cantrip = spell.level === 0;
      const { slot_levels, pact_slot } = spellSlots(spell.level, play);
      const targets = spellTargets(spell);
      // Without a slot, A Spell of the Ledger-Keeper (our addition).
      const borrowed = lendsSpell(e, c, sheet, ref.state.debt, spell);
      const slot = cantrip
        ? {}
        : slot_levels[0] !== undefined
          ? { slot_level: slot_levels[0] }
          : pact_slot !== null
            ? { slot_level: pact_slot, pact: true }
            : borrowed !== null
              ? { slot_level: borrowed, pact: true, loan: true }
              : { slot_level: spell.level };
      spells.push(
        entry(
          { type: "cast", id: c.id, spell: spell.id, targets: spellAim(targets), ...slot },
          spellLabel(spell),
          spellCost(spell),
          targets,
          { slot_levels: [...slot_levels], pact_slot, ...noted(spellNote(spell)) },
        ),
      );
      if (spell.id === "wish") spells.push(...wishes(slot_levels, null));
    }
    // What a feature's use casts instead of a spell slot: one spell (Paladin's Smite), or any of a
    // class's list (Divine Intervention). Our addition.
    for (const use of sheet.limited_uses) {
      const left = use.max - (play.uses.find((u) => u.key === use.key)?.spent ?? 0);
      const { casts } = use;
      if (!casts || left < 1) continue;
      // Points it takes, as many as the spell's level (Psionic Sorcery; P53).
      const pool = casts.points && play.uses.find((u) => u.key.endsWith(`:${casts.points}`));
      const points = pool ? pool.max - pool.spent : 0;
      for (const spell of Object.values(ctx.catalog.spells)) {
        const m = spell.mechanics;
        if (!m || m.no_combat_effect || m.counters) continue;
        if ((m.before_fight || m.short_rest) && !casts.magic_action) continue;
        if (!castableWith(casts, spell) || (casts.points && spell.level > points)) continue;
        // The levels its uses left can pay for (P37).
        const levels = casts.costs
          ? [...Array(10).keys()].filter((level) => {
              const uses = usesFor(casts, spell, level, ctx.settings?.raised);
              return uses !== null && uses <= left;
            })
          : null;
        if (levels && !levels.length) continue;
        const limit = limitOf(casts, spell, play.uses);
        if (limit && limit.spent >= limit.max) continue;
        const targets: TargetSpec = casts.self_only
          ? { kind: "self", count: null, range: null, ids: [c.id], area: null }
          : spellTargets(spell);
        spells.push(
          entry(
            {
              type: "cast",
              id: c.id,
              spell: spell.id,
              targets: spellAim(targets),
              ...(spell.level ? { slot_level: spell.level } : {}),
              free: use.key,
            },
            message("label.spell_via", { spell: spellLabel(spell), via: use.name }),
            casts.magic_action ? "action" : casts.bonus_action ? "bonus_action" : spellCost(spell),
            targets,
            {
              uses: { left, max: use.max },
              ...(levels ? { slot_levels: levels } : {}),
              ...noted(spellNote(spell)),
            },
          ),
        );
      }
    }
  } else {
    const def = monsterDef(ctx, c);
    for (const line of monsterSpells(def)) {
      if (line.section === "legendary_actions" || isDisguise(line)) continue;
      const spell = lookup(ctx.catalog.spells, line.spell);
      if (!spell) continue;
      if (e.marks.some((m) => m.kind === "stolen" && m.on === c.id && m.word === spell.id))
        continue;
      const fixed = spell.level === 0 ? null : (line.level ?? spell.level);
      const targets: TargetSpec = line.note.startsWith("self only")
        ? { kind: "self", count: null, range: null, ids: [c.id], area: null }
        : spellTargets(spell);
      const limits = [
        line.per_day === null
          ? null
          : {
              left: line.per_day - (c.daily_used[`${line.action}#${line.spell}`] ?? 0),
              max: line.per_day,
            },
        line.action_per_day === null
          ? null
          : {
              left: line.action_per_day - (c.daily_used[line.action_key] ?? 0),
              max: line.action_per_day,
            },
      ].filter((x) => x !== null);
      const uses = limits.sort((a, b) => a.left - b.left)[0] ?? null;
      const economy =
        line.section === "bonus_actions"
          ? "bonus_action"
          : line.section === "reactions"
            ? "reaction"
            : // The second of two spells with one action (P32).
              c.casts_on?.via === line.action
              ? "free"
              : "action";
      if (economy === "free" && c.casts_on?.spell && c.casts_on.spell !== spell.id) continue;
      if (line.recharge && economy !== "free" && c.expended.includes(line.action)) continue;
      spells.push(
        entry(
          {
            type: "cast",
            id: c.id,
            spell: spell.id,
            via: line.action,
            targets: spellAim(targets),
            ...(fixed === null ? {} : { slot_level: fixed }),
          },
          line.action === "Spellcasting"
            ? spellLabel(spell, fixed)
            : message("label.spell_via", { spell: spellLabel(spell, fixed), via: line.action }),
          economy,
          targets,
          { slot_levels: fixed === null ? [] : [fixed], uses, ...noted(spellNote(spell)) },
        ),
      );
      if (spell.id === "wish" && (!uses || uses.left > 0))
        spells.push(...wishes([9], line.action).map((x) => ({ ...x, uses })));
    }
  }

  // --- the powers of magic items (our addition, P45) -------------------------------------------
  const items: OptionEntry[] = [];
  for (const x of carriedPowers(carrierOf(ctx, c), ctx.catalog)) {
    if (x.blocked || x.power.reacts || x.power.hidden) continue;
    const { economy, recalls } = x.power;
    // Cut a Furrow drags the blade across the ground, so not from the air.
    if (x.spell?.mechanics?.zone?.halts && c.altitude > 0) continue;
    const from = recalls && `${x.instance.item}--${recalls}`;
    if (from && !e.combatants.some((y) => y.summon?.by === c.id && y.summon.source === from))
      continue;
    const cost: OptionCost = economy === "utilize" ? "action" : economy;
    const own = { id: c.id, item: x.instance.id, power: x.power.id };
    const label = message("label.item_power", { item: x.item.name, power: x.power.name, on: x.on });
    if (!x.spell) {
      items.push(entry({ type: "use_item", ...own }, label, cost, null, {}));
      continue;
    }
    const targets = spellTargets(x.spell);
    const charges = x.charges[0] as number;
    const cast = { type: "cast", ...own, spell: x.spell.id, targets: spellAim(targets) } as const;
    items.push(entry({ ...cast, charges }, label, cost, targets, { charges: [...x.charges] }));
  }

  // --- features --------------------------------------------------------------------------------
  const features: OptionEntry[] = [];
  if (c.character !== null) {
    const ref = characterRef(ctx, c);
    const sheet = computePlaySheet(ref.build, ref.state, ctx.catalog);
    for (const f of sheet.actions) {
      const use = sheet.play.uses.find((u) => u.key === f.uses);
      const uses = use ? { left: use.max - use.spent, max: use.max } : null;
      // Familiar Bond and the like come before a fight, so they are nothing to choose in one.
      if (f.economy === "before_fight" || f.economy === "initiative") continue;
      const cost: OptionCost = f.economy;
      let targets: TargetSpec | null = null;
      let target: string | undefined;
      if (f.after_hit) {
        const hit = candidates(null).filter((x) => c.hits.includes(x));
        targets = creature(null, hit);
        target = hit[0] ?? "";
      } else if (f.target === "other") {
        targets = creature(null, candidates(null));
        target = targets.ids[0] ?? "";
      } else if (f.target === "creature") {
        targets = creature(null, candidates(null, { self: true }));
      } else targets = { kind: "self", count: null, range: null, ids: [c.id], area: null };
      // Font of Magic: one entry per spell slot level it expends or creates.
      if (f.slot_exchange) {
        const levels =
          f.slot_exchange.direction === "to_uses"
            ? sheet.play.spell_slots.map((x) => x.level)
            : f.slot_exchange.costs.map((_, i) => i + 1);
        for (const level of levels) {
          const action: EncounterAction = { type: "feature", id: c.id, feature: f.key, level };
          const label = message("label.slot_exchange", { name: f.name, level });
          features.push(entry(action, label, cost, targets, { uses }));
        }
        continue;
      }
      const action: EncounterAction = {
        type: "feature",
        id: c.id,
        feature: f.key,
        ...(target !== undefined ? { target } : {}),
        ...(f.pool ? { amount: 1 } : {}),
      };
      const made = entry(action, named(f.name), cost, targets, { uses });
      // "hasn't hit X this turn" said of its placeholder target: no hit at all.
      if (f.after_hit && !c.hits.length && made.reason?.includes("hasn't hit")) {
        made.reason_message = message("refusal.hasnt_hit_creature", { name: c.name });
        made.reason = made.reason_message.text;
      }
      features.push(made);
    }
  }

  // --- a monster's saving throw effects and legendary actions ----------------------------------
  const save_actions: OptionEntry[] = [];
  const legendary: OptionEntry[] = [];
  const def = statBlockOf(ctx, c);
  if (def) {
    const daily = (name: string) => {
      const own = [...def.actions, ...def.bonus_actions, ...def.reactions].find(
        (a) => a.name === name,
      );
      const max = own?.per_day;
      return max ? { left: max - (c.daily_used[own.pool ?? name] ?? 0), max } : null;
    };
    for (const line of view.save_actions) {
      const targets: TargetSpec = line.area
        ? { kind: "area", count: null, range: line.range ?? null, ids: [], area: line.area }
        : creature(line.range ?? null, candidates(line.range ?? null), line.targets?.count ?? null);
      save_actions.push(
        entry(
          {
            type: "save_action",
            id: c.id,
            ability: line.name,
            targets: targets.kind === "creature" && targets.ids[0] ? [targets.ids[0]] : [],
          },
          message("label.save_action", {
            action: line.name,
            dc: line.dc,
            ability: line.ability.toUpperCase(),
          }),
          line.cost === "bonus_action" ? "bonus_action" : "action",
          targets,
          { uses: daily(line.name) },
        ),
      );
    }
    // Abilities waiting for their Recharge aren't in the view: listed, refused.
    const listed = new Set([...view.attacks, ...view.save_actions].map((a) => a.name));
    for (const name of c.expended) {
      if (listed.has(name) || monsterSpells(def).some((x) => x.action === name)) continue;
      save_actions.push(
        entry(
          { type: "save_action", id: c.id, ability: name, targets: [] },
          named(name),
          "action",
          null,
          {},
          message("refusal.hasnt_recharged_2", { name: c.name, action: name }),
        ),
      );
    }
    for (const line of view.legendary_actions) {
      const attackName =
        line.attacks[0] ??
        (line.uses && view.attacks.some((a) => a.name === line.uses) ? line.uses : null);
      const attack = attackName ? view.attacks.find((a) => a.name === attackName) : undefined;
      const save = line.save ?? view.save_actions.find((a) => a.name === line.uses) ?? null;
      const cast = monsterSpells(def).find(
        (x) => x.section === "legendary_actions" && x.action === line.name,
      );
      const spell = cast ? lookup(ctx.catalog.spells, cast.spell) : undefined;
      let targets: TargetSpec | null = null;
      let action: EncounterAction = { type: "legendary", id: c.id, action: line.name };
      if (attack) {
        const reach = attack.kind === "melee" ? (attack.reach ?? 5) : (attack.range?.long ?? null);
        targets = creature(reach, candidates(reach));
        action = {
          ...action,
          target: targets.ids[0] ?? "",
          ...(line.attacks.length > 1 ? { attack: attack.name } : {}),
        };
      } else if (save) {
        targets = save.area
          ? { kind: "area", count: null, range: save.range ?? null, ids: [], area: save.area }
          : creature(save.range ?? null, candidates(save.range ?? null), null);
        action = { ...action, targets: targets.ids[0] ? [targets.ids[0]] : [] };
      } else if (spell) {
        targets = spellTargets(spell);
        action = { ...action, targets: spellAim(targets) };
      }
      legendary.push(
        entry(action, named(line.name), "legendary", targets, {
          uses: { left: Math.max(0, legendaryMax - c.legendary_used), max: legendaryMax },
          ...noted(line.once_per_round ? message("label.once_per_round") : null),
        }),
      );
    }
  }

  // --- standard actions ------------------------------------------------------------------------
  const standard: OptionEntry[] = [];
  const near = candidates(5);
  const enemiesNear = near.filter(
    (x) => !(c.side && e.combatants.find((y) => y.id === x)?.side === c.side),
  );
  standard.push(
    entry({ type: "dash", id: c.id }, message("label.dash"), "action", null),
    entry({ type: "disengage", id: c.id }, message("label.disengage"), "action", null),
    entry({ type: "dodge", id: c.id }, message("label.dodge"), "action", null),
    entry(
      { type: "help", id: c.id, target: enemiesNear[0] ?? "" },
      message("label.help"),
      "action",
      creature(5, enemiesNear),
    ),
    entry(
      { type: "unarmed", id: c.id, target: near[0] ?? "", option: "grapple" },
      message("label.grapple"),
      "attack",
      creature(5, near),
    ),
    entry(
      { type: "unarmed", id: c.id, target: near[0] ?? "", option: "shove", shove: "prone" },
      message("label.shove_prone"),
      "attack",
      creature(5, near),
    ),
    entry(
      { type: "unarmed", id: c.id, target: near[0] ?? "", option: "shove", shove: "push" },
      message("label.shove_push"),
      "attack",
      creature(5, near),
    ),
  );
  for (const hold of e.effects.filter((x) => x.target === c.id && x.escape_dc !== null)) {
    standard.push(
      entry(
        { type: "escape", id: c.id, effect: hold.id },
        message("label.escape", { label: hold.label, dc: hold.escape_dc ?? 0 }),
        "action",
        null,
      ),
    );
  }
  standard.push(
    entry({ type: "hide", id: c.id }, message("label.hide"), "action", null),
    entry({ type: "search", id: c.id }, message("label.search"), "action", null),
    entry({ type: "study", id: c.id }, message("label.study"), "action", null),
    entry(
      { type: "influence", id: c.id, skill: "persuasion", target: enemiesNear[0] },
      message("label.influence"),
      "action",
      null,
    ),
    entry({ type: "utilize", id: c.id }, message("label.utilize"), "action", null),
  );
  // Ready: a template with its first attack (any action it lists can be readied instead).
  const readyAttack = attacks.find((x) => x.action.type === "attack" && x.cost === "attack");
  standard.push(
    entry(
      {
        type: "ready",
        id: c.id,
        trigger: "",
        action:
          readyAttack?.action.type === "attack"
            ? { ...readyAttack.action }
            : { type: "move", id: c.id, ...(c.position ? { to: { ...c.position } } : { feet: 0 }) },
      },
      message("label.ready"),
      "action",
      null,
    ),
  );
  if (c.readied) {
    standard.push(
      entry(
        { type: "release", id: c.id },
        message("label.release", { trigger: c.readied.trigger }),
        "reaction",
        null,
      ),
    );
  }
  if (c.hidden !== null) {
    standard.push(
      entry({ type: "reveal", id: c.id }, message("label.reveal", { dc: c.hidden }), "free", null),
    );
  }
  if (conditionsOf(ctx, c).has("prone")) {
    // Easily Stopped (P38): "it must take an action to right itself".
    const slow = statBlockOf(ctx, c)?.traits.some((x) => x.easily_stopped);
    const pays = slow ? "action" : "movement";
    standard.push(entry({ type: "stand", id: c.id }, message("label.stand"), pays, null));
  }
  const move: EncounterAction = c.position
    ? { type: "move", id: c.id, to: { ...c.position } }
    : { type: "move", id: c.id, feet: movement };
  standard.push(
    entry(
      move,
      message("label.move"),
      "movement",
      c.position ? { kind: "point", count: null, range: movement, ids: [], area: null } : null,
      {},
      turn && movement === 0 && !c.defeated
        ? message("refusal.no_movement_left", { name: c.name })
        : null,
    ),
  );

  // --- zones it created ------------------------------------------------------------------------
  const zones: OptionEntry[] = [];
  for (const z of e.zones.filter((x) => x.by === c.id)) {
    if (z.point) {
      zones.push(
        entry(
          { type: "move_zone", zone: z.id, point: { ...z.point } },
          message("label.move_zone", { label: z.label, id: z.id }),
          "free",
          { kind: "point", count: null, range: null, ids: [], area: z.area },
        ),
      );
    }
    zones.push(
      entry(
        { type: "end_zone", zone: z.id },
        message("label.end_zone", { label: z.label, id: z.id }),
        "free",
        null,
      ),
    );
  }

  return {
    id: c.id,
    name: c.name,
    turn,
    economy: {
      action: hasOwnAction(e, c),
      extra_action: c.used.action || !hasOwnAction(e, c) ? [...extraAction(e, c)] : [],
      bonus_action: !c.used.bonus_action,
      reaction: !c.used.reaction,
      movement,
      attacks_left: c.attacks_left,
      granted: c.granted_attacks ? { ...c.granted_attacks } : null,
      cleave: c.cleave ? { attack: c.cleave.attack, target: c.cleave.target } : null,
      legendary:
        legendaryMax > 0
          ? { left: Math.max(0, legendaryMax - c.legendary_used), max: legendaryMax }
          : null,
    },
    attacks,
    spells,
    items,
    features,
    save_actions,
    legendary,
    standard,
    zones,
  };
}

/** A monster's legendary action uses per round (its lair's when in it). */
function legendaryUses(
  def: { legendary_uses: { uses: number; in_lair: number | null } | null },
  inLair: boolean,
): number {
  const u = def.legendary_uses;
  if (!u) return 0;
  return inLair && u.in_lair !== null ? u.in_lair : u.uses;
}

/** `Longsword +5 · 1d8+3 slashing`. */
function attackLabel(line: AttackLine): Message {
  const bonus = line.attack_bonus >= 0 ? `+${line.attack_bonus}` : `${line.attack_bonus}`;
  const damage = line.damage_parts.map((p) =>
    message("label.damage", { dice: formatDamage([p]), type: p.type }),
  );
  return message("label.attack", { attack: line.name, bonus, damage });
}

/** `Fireball (level 3)`, `Fire Bolt (cantrip)`. */
function spellLabel(spell: SpellDef, level: number | null = spell.level): Message {
  return message("label.spell", {
    spell: spell.name,
    level: spell.level === 0 ? 0 : (level ?? spell.level),
  });
}

/** A name from the content as a label (a feature, a stat block's action). */
function named(name: string): Message {
  return message("label.name", { name });
}

/** An option's note, as text and as a message. */
function noted(note: Message | null): Pick<OptionEntry, "note" | "note_message"> {
  return { note: note?.text ?? null, note_message: note };
}

/** The odds of an allowed option against its target, from what its dry run computed. */
function oddsOf(
  e: Encounter,
  ctx: EncounterContext,
  c: EncounterCombatant,
  action: EncounterAction,
  result: EncounterResult["result"],
): OptionEntry["odds"] {
  if (!result || "manual" in result) return null; // rolled by hand: no target
  const target =
    "target" in action && action.target
      ? action.target
      : "targets" in action && action.targets?.[0]
        ? action.targets[0]
        : null;
  if (!target || !e.combatants.some((x) => x.id === target)) return null;
  const me = encounterCombatant(e, c.id, ctx);
  const them = encounterCombatant(e, target, ctx);
  const odds = { target, hit: null, critical: null, fail_save: null, average_damage: null };
  /** Expected damage of an attack roll with these parts. */
  const onHit = (
    parts: readonly DamagePart[],
    chances: { hit: number; critical: number },
  ): number =>
    (chances.hit - chances.critical) * averageDamage(parts, { defenses: them.defenses }) +
    chances.critical * averageDamage(parts, { critical: true, defenses: them.defenses });
  const onSave = (parts: readonly DamagePart[], fail: number, half: boolean): number => {
    const full = averageDamage(parts, { defenses: them.defenses });
    return fail * full + (half ? (1 - fail) * (full / 2) : 0);
  };
  if ("target_ac" in result) {
    // A weapon or monster attack: its total was d20 (10, the dry run's) + bonus.
    const bonus = result.total - result.roll.d20 - (result.inspiration ?? 0);
    const line = me.attacks.find((a) => a.name === result.attack);
    const chances = attackOdds({
      bonus,
      ac: result.target_ac,
      mode: result.roll.mode,
      critical_on: me.critical_hit_on,
      auto_critical: result.critical_hit && result.roll.d20 < me.critical_hit_on,
    });
    const a = action.type === "attack" ? action : null;
    const parts = !line
      ? []
      : a?.light_extra
        ? (line.light_extra_damage_parts ?? line.damage_parts)
        : a?.cleave
          ? (line.cleave_damage_parts ?? line.damage_parts)
          : a?.two_handed
            ? (line.two_handed_damage_parts ?? line.damage_parts)
            : line.damage_parts;
    // A Blow from Elsewhere (Mirage Walker) goes without a positive ability modifier.
    const less = a?.from_image && line?.ability ? Math.max(0, me.modifiers[line.ability]) : 0;
    const all = parts.map((p, i) => (less && !i && p.dice ? { ...p, bonus: p.bonus - less } : p));
    const dealt = all.filter((p) => p.when !== "advantage" || result.roll.mode === "advantage");
    return { ...odds, ...chances, average_damage: round(onHit(dealt, chances)) };
  }
  if ("automatic_failure" in result) {
    // A save forced by itself (grapple, shove): no damage. A save on demand (`check`) has none.
    if (result.dc === null || "kind" in result) return null;
    return { ...odds, fail_save: round(saveFail(result)) };
  }
  const hit = "targets" in result ? result.targets.find((t) => t.target === 0) : undefined;
  if (!hit) return null;
  if ("spell" in result) {
    const spell = ctx.catalog.spells[result.spell];
    if (hit.attack && result.attack_bonus !== null) {
      const ac = them.armor_class + coverBonus(e, ctx, c, target, action);
      const chances = attackOdds({
        bonus: result.attack_bonus,
        ac,
        mode: hit.attack.roll.mode,
        critical_on: 20,
        auto_critical: hit.attack.critical_hit && hit.attack.roll.d20 < 20,
      });
      return { ...odds, ...chances, average_damage: round(onHit(result.damage_parts, chances)) };
    }
    if (hit.save) {
      const fail = saveFail(hit.save);
      const half = spell?.mechanics?.save?.on_success === "half";
      return {
        ...odds,
        fail_save: round(fail),
        average_damage: round(onSave(result.damage_parts, fail, half)),
      };
    }
    return null;
  }
  if (hit.save && "action" in result) {
    const fail = saveFail(hit.save);
    const name = result.action;
    // A legendary action's own save effect isn't in `save_actions`.
    const line =
      me.save_actions.find((a) => a.name === name) ??
      me.legendary_actions.find((a) => a.name === name)?.save;
    return {
      ...odds,
      fail_save: round(fail),
      average_damage: round(onSave(line?.damage_parts ?? [], fail, line?.on_success === "half")),
    };
  }
  return null;
}

/** The chance a save like this one fails (its bonus and mode, its automatic failure). */
function saveFail(save: {
  bonus: number;
  dc: number;
  roll: { mode: "normal" | "advantage" | "disadvantage" };
  automatic_failure: string | null;
}): number {
  return failOdds({
    bonus: save.bonus,
    dc: save.dc,
    mode: save.roll.mode,
    automatic_failure: save.automatic_failure !== null,
  });
}

/** The AC bonus of `target`'s cover against `c`'s spell: given, or worked out from the map. */
function coverBonus(
  e: Encounter,
  ctx: EncounterContext,
  c: EncounterCombatant,
  target: string,
  action: EncounterAction,
): number {
  const given = action.type === "cast" ? action.cover?.[target] : undefined;
  const t = e.combatants.find((x) => x.id === target);
  let degree: string | undefined = given;
  if (!degree && c.position && t?.position) {
    degree = coverBetween(e, ctx, c, t).degree;
  }
  return degree === "half" ? 2 : degree === "three_quarters" ? 5 : 0;
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/** Several reasons as one message ("a; b"), one as itself. */
function joined(reasons: readonly Message[]): Message {
  return reasons.length === 1
    ? (reasons[0] as Message)
    : message("refusal.all", { reasons: [...reasons] });
}

/** A reason's code: its first part's, when it joins several. */
function firstCode(reason: Message): RefusalCode {
  const first = reason.code === "refusal.all" ? (reason.params.reasons as Message[])[0] : reason;
  return refusalCode((first ?? reason).text);
}

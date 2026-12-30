/**
 * The Wyrmguard, a Fighter subclass of Allen's own (our addition), from his draft of 29 December 2026
 * as revised that day: the wyrmhook and its chain, Read the Beast, Find the Gap, Ground It, Hold the
 * Line and Eyes on Me. None of it is magic. `subclasses.ts` calls these at the same moments as its own.
 */

import { type Modifier, ModifierSchema } from "../models/content";
import type { EncounterCombatant, EncounterEffect, SpellMark } from "../models/encounter";
import {
  type AttackResult,
  decision,
  likelierSave,
  type ModeReason,
  modeReason,
  rollSavingThrow,
} from "../rules/combatant";
import {
  adjustDamage,
  type DamageInstance,
  type DamagePart,
  type Defenses,
  rollDamage,
} from "../rules/damage";
import { message } from "../rules/messages";
import type { FeatureActionLine } from "../rules/sheet";
import type { SubclassTools } from "./subclasses";
import type { SubclassKit } from "./subclasses-second";

type C = EncounterCombatant;

export const HOOK = "Wyrmhook";
export const HOOKED = "hooked";
const READ = "Read the Beast";
const GAP = "Find the Gap";
const HOLD = "Hold the Line";
const EYES = "Eyes on Me";
const HOLDS = "hold-the-line";
/** It has thrown the hook with this Attack action. */
export const HOOK_THROWN = "wyrmhook-thrown";
/** It has found the gap this turn. */
const FOUND = "find-the-gap";
const NEAR = 10;

/** One attack or effect, for as long as its damage is being dealt. */
export interface Blow {
  /** Whoever makes the attack. What comes back at them isn't a part of it. */
  readonly by?: string | undefined;
  /** Everyone it hurts and how much, when that is known before anyone takes any of it. */
  readonly hurts?: (() => readonly { id: string; amount: number }[]) | undefined;
  /** Who has been asked about it. */
  readonly asked: Set<string>;
  /** What is still to come off for each creature behind someone who holds the line. */
  readonly held: Map<string, number>[];
}

export interface WyrmguardTools {
  /** Whether something gives `t` Total Cover against `c`. */
  walledOff(c: C, t: C): boolean;
  /** Pulls it closer in a straight line, down too when it is higher. */
  reelIn(t: C, c: C, feet: number): void;
  /** Pulls it straight down, as far as the chain and what is below it let it go. */
  dragDown(t: C, c: C, feet: number, chain: number): void;
  /** The form it has now, or an empty text for its own. */
  formNow(c: C): string;
}

export function wyrmguardSubclass(tools: SubclassTools & WyrmguardTools, kit: SubclassKit) {
  const { e, rng, notes } = tools;
  const { knows, apart, up, says, until } = kit;

  const find = (id: string | null): C | undefined => e.combatants.find((x) => x.id === id);
  const levelOf = (c: C): number =>
    tools.sheetOf(c)?.classes.find((x) => x.class_id === "fighter")?.level ?? 0;
  const chainOf = (c: C): number => (knows(c, "ground_it") ? 60 : 30);
  const hooksOf = (c: C): EncounterEffect[] =>
    e.effects.filter((x) => x.source === c.id && x.condition === HOOKED);
  const release = (c: C): void => {
    for (const x of hooksOf(c)) tools.endEffect(x, message("why.let_go"));
  };
  const poolOf = (c: C) => tools.sheetOf(c)?.play.uses.find((u) => u.key.endsWith(`:${HOLDS}`));

  // --- the wyrmhook ------------------------------------------------------------------------------
  const throws = (c: C, t: C): void => {
    // "Once per Attack action": `newAttackAction` starts it again.
    if (c.features_used.includes(HOOK_THROWN))
      tools.fail(message("refusal.already_used_turn_2", { name: c.name, feature: HOOK }));
    const far = apart(c, t);
    if (far > chainOf(c)) {
      const told = { other: t.name, d: far, feature: HOOK, range: chainOf(c) };
      tools.fail(message("refusal.feet_away_out_range_3", told));
    }
    if (tools.walledOff(c, t))
      tools.fail(message("refusal.behind_total_cover", { name: t.name, feature: HOOK }));
    c.features_used.push(HOOK_THROWN);
    // "It also gets free if you … throw the hook again".
    release(c);
    // "When you throw your wyrmhook at a creature, you read it, whether or not it succeeds on the
    // saving throw. You can have only one creature read at a time."
    e.marks = e.marks.filter((m) => !(m.kind === "read" && m.by === c.id));
    const mark = { label: READ, by: c.id, on: t.id, ends: null, damage: null };
    e.marks.push({ kind: "read", ...mark, word: tools.formNow(t) });
    says(c, READ, t);
    const { modifiers, proficiency_bonus: bonus } = tools.view(c.id);
    const modifier = Math.max(modifiers.str, modifiers.dex);
    const dc = 8 + bonus + modifier;
    const view = tools.guarded(c, t);
    const save = rollSavingThrow(view, likelierSave(view, "str", "dex"), dc, {
      rng,
      decide: tools.decide,
      why: HOOK,
      against: [HOOKED],
      deals: 4.5 + modifier,
    });
    const told = { feature: HOOK, name: t.name, success: save.success, save: tools.saveText(save) };
    notes.push(message("subclass.save", told));
    tools.spendLegendaryResistance(t, save);
    if (save.success) return;
    // No Harm Done (Mirage Walker). It has been read by then: that comes with the throw.
    const harm = { by: c, label: HOOK, amount: 4 + modifier, conditions: 1 };
    if (tools.spared(t, harm)) return;
    rng.note?.({ kind: "because", by: t.id, dice: [], why: HOOK });
    const rolled = rollDamage([{ dice: "1d8", bonus: modifier, type: "piercing" }], { rng });
    const damage = [{ amount: rolled.total, type: "piercing" }];
    tools.bySave(c, t, HOOK, () => tools.hurt(c, t, damage, HOOK));
    if (!up(t)) return;
    tools.applyTo(t, [{ type: "add_condition", condition: HOOKED }]);
    tools.addEffects(t, [HOOKED], {
      source: c.id,
      label: HOOK,
      concentration: false,
      ends: null,
      ends_on: ["source_incapacitated"],
      range: chainOf(c),
      repeat_save: { ability: "str", or: "dex", dc },
      action_save: true,
    });
  };

  /** Haul, with what Ground It adds. `down`: straight down instead of closer. */
  const hauls = (c: C, down: boolean): void => {
    const hook = hooksOf(c)[0];
    const t = find(hook?.target ?? null);
    if (!hook || !t) return tools.fail(message("refusal.nobody_hooked", { name: c.name }));
    const grounds = knows(c, "ground_it");
    const flying = t.altitude > 0;
    if (down && !(grounds && flying))
      tools.fail(message("refusal.not_in_the_air", { name: t.name }));
    if (down) tools.dragDown(t, c, 20, chainOf(c));
    else tools.reelIn(t, c, grounds ? 20 : 10);
    if (!grounds || !up(t) || (flying && !down)) return;
    const how: Partial<Modifier> = down ? { ceiling: t.altitude } : { speed_zero: true };
    const modifier = ModifierSchema.parse(how);
    // `tied`: "The effect ends early if the creature gets free."
    tools.addModifiers(t, c.id, HOOK, [{ modifier, ends: until(c, "start"), tied: true }], false);
  };

  const feature = (c: C, t: C, f: FeatureActionLine): boolean => {
    if (f.subclass === "throw_hook") throws(c, t);
    else if (f.subclass === "haul") hauls(c, false);
    else if (f.subclass === "haul_down") hauls(c, true);
    else if (f.subclass === "let_go") {
      if (!hooksOf(c).length) tools.fail(message("refusal.nobody_hooked", { name: c.name }));
      release(c);
    } else return false;
    return true;
  };

  // --- Find the Gap ------------------------------------------------------------------------------
  const dieOf = (c: C): string => {
    const level = levelOf(c);
    return level >= 18 ? "1d12" : level >= 10 ? "1d10" : "1d8";
  };
  const hasRead = (c: C, t: C): boolean =>
    e.marks.some((m) => m.kind === "read" && m.by === c.id && m.on === t.id);
  /** What an attack roll of `c` that hits `t` does more, from every gap that was found in it. */
  const opened = (c: C, t: C, type: string): DamagePart[] => {
    const parts: DamagePart[] = [];
    for (const m of [...e.marks]) {
      if (m.kind !== "gap" || m.on !== t.id || !m.word) continue;
      const by = find(m.by);
      if (!by || (by !== c && !tools.allied(c.id, by))) continue;
      const had = m.shared ?? [];
      if (had.includes(c.id)) continue;
      parts.push({ dice: m.word, bonus: 0, type, from: m.label });
      // "Everyone Kills It Together": as many creatures as its Proficiency Bonus, each once.
      const most = knows(by, "everyone_kills_it") ? tools.view(by.id).proficiency_bonus : 1;
      if (had.length + 1 >= most) e.marks = e.marks.filter((x) => x !== m);
      else m.shared = [...had, c.id];
      says(c, GAP, t);
    }
    return parts;
  };
  /** After a hit: "once on each of your turns", for the next one. */
  const strikes = (c: C, t: C, hit: Pick<AttackResult, "hit" | "decoy">): void => {
    if (!hit.hit || hit.decoy || e.round === 0 || tools.current()?.id !== c.id) return;
    if (!knows(c, "find_the_gap") || c.features_used.includes(FOUND)) return;
    if (!up(t) || !hasRead(c, t)) return;
    c.features_used.push(FOUND);
    e.marks = e.marks.filter((m) => !(m.kind === "gap" && m.by === c.id));
    const mark: SpellMark = {
      kind: "gap",
      label: GAP,
      by: c.id,
      on: t.id,
      ends: until(c, "start"),
      damage: null,
      word: dieOf(c),
    };
    e.marks.push(mark);
  };

  // --- Eyes on Me --------------------------------------------------------------------------------
  const modes = (c: C, t: C): ModeReason[] =>
    e.effects.flatMap((x) => {
      if (x.target !== c.id || x.condition !== HOOKED || x.source === t.id) return [];
      const by = find(x.source);
      return by && knows(by, "eyes_on_me")
        ? [modeReason("disadvantage", message("reason.lasting", { name: c.name, label: EYES }))]
        : [];
    });
  /** "When you roll Initiative and have no uses of Hold the Line left, you regain one." */
  const readies = (c: C): void => {
    const pool = knows(c, "eyes_on_me") ? poolOf(c) : undefined;
    if (pool && pool.spent >= pool.max)
      tools.play(c, { type: "restore_use", key: pool.key, amount: 1 });
  };

  // --- Hold the Line -----------------------------------------------------------------------------
  const behind = (x: C, t: C): boolean => x === t || (tools.allied(t.id, x) && apart(x, t) <= NEAR);
  /** Whether anyone here can do it, so that nothing is worked out for nothing. */
  const guarded = (): boolean =>
    e.round > 0 && e.combatants.some((x) => knows(x, "hold_the_line") && up(x));
  /**
   * The damage of a blow to `t` once those who hold the line have taken their share off: after it
   * was halved by a save, and before Resistance and Vulnerability.
   */
  const holds = (
    t: C,
    instances: readonly DamageInstance[],
    defenses: Defenses,
    blow: Blow,
    from: C | null,
  ): readonly DamageInstance[] => {
    let parts = instances;
    const gets = (d: DamageInstance): number => adjustDamage(d, defenses).amount;
    const due = (): number => parts.reduce((sum, d) => sum + (gets(d) > 0 ? d.amount : 0), 0);
    const shelter = (left: Map<string, number>): void => {
      let cut = left.get(t.id) ?? 0;
      parts = parts.map((d) => {
        const off = gets(d) > 0 ? Math.min(d.amount, cut) : 0;
        cut -= off;
        return off ? { ...d, amount: d.amount - off } : d;
      });
      left.set(t.id, cut);
    };
    for (const left of blow.held) shelter(left);
    for (const x of tools.inTurnOrder()) {
      const amount = due();
      if (!amount) break;
      if (!up(x) || !knows(x, "hold_the_line") || !behind(x, t) || blow.asked.has(x.id)) continue;
      const pool = poolOf(x);
      if (!pool || pool.spent >= pool.max || !tools.hasReaction(x)) continue;
      const all = (blow.hurts?.() ?? []).filter(({ id }) => {
        const y = find(id);
        return id !== t.id && y && up(y) && behind(x, y);
      });
      const hurts = [{ id: t.id, amount }, ...all];
      // With everyone known at once there is one answer for all of them.
      if (blow.hurts) blow.asked.add(x.id);
      const level = levelOf(x);
      const less = level + 5.5;
      const saved = hurts.reduce((sum, y) => sum + Math.min(less, y.amount), 0);
      const falls = hurts.some((y) => {
        const { hp, temp_hp: temp } = tools.view(y.id);
        return y.amount >= hp + temp && y.amount - less < hp + temp;
      });
      const target = hurts.map((y) => find(y.id)?.name).join(", ");
      const question = message("decision.feature", { name: x.name, feature: HOLD, target });
      const about = { by: from?.id ?? null, target: t.id, feature: HOLD, hurts };
      const picked = tools.pick(
        decision("feature_choice", tools.view(x.id), question, falls || saved >= less, {
          about: { ...about, moment: "damage" as const },
          options: [{ id: "yes", label: HOLD }],
        }),
      );
      if (!picked) continue;
      x.used.reaction = true;
      tools.play(x, { type: "use", key: pool.key });
      says(x, HOLD, t);
      const rolled = rng.int(1, 10);
      const total = rolled + level;
      rng.note?.({ kind: "bonus_die", by: x.id, dice: [rolled], total, why: HOLD });
      notes.push(message("reaction.reduces", { name: x.name, reaction: HOLD, amount: total }));
      const left = new Map(e.combatants.filter((y) => behind(x, y)).map((y) => [y.id, total]));
      blow.held.push(left);
      shelter(left);
    }
    return parts;
  };

  return { feature, guarded, holds, modes, opened, readies, strikes };
}

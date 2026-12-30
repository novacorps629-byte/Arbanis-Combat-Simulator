/**
 * The Warrior of the Blood Hawk, a Monk subclass of Allen's own (our addition), from his outline as
 * revised on 29 December 2026: Hold the Nest, Into the Wind, Answer in Kind, Stoop, Talon Strike,
 * Advanced Into the Wind and Master of the Nest. `subclasses.ts` passes these on to `encounter.ts`,
 * which has the rest of Hold the Nest (`steadiedAgainst`) and Into the Wind (`takesHitFor`).
 */

import { ModifierSchema } from "../models/content";
import type { EncounterCombatant } from "../models/encounter";
import { type ModeReason, modeReason } from "../rules/combatant";
import { adjustDamage, type DamageInstance } from "../rules/damage";
import { message } from "../rules/messages";
import { type AttackLine, type FeatureActionLine, isUnarmed } from "../rules/sheet";
import { chargedFeet } from "./monster-effects";
import type { AttackFacts, SubclassTools } from "./subclasses";
import type { SubclassKit } from "./subclasses-second";

type C = EncounterCombatant;

const WIND = "Into the Wind";
const ANSWER = "Answer in Kind";
const TALON = "Talon Strike";
/** The feet of a Stoop. */
const RUN = 20;
/** The Martial Arts die by Monk level (SRD 5.2.1, page 49). */
const martialDie = (level: number): number =>
  level >= 17 ? 12 : level >= 11 ? 10 : level >= 5 ? 8 : 6;

export function bloodHawkSubclass(tools: SubclassTools, kit: SubclassKit) {
  const { e, rng, notes } = tools;
  const { knows, up, ask, says, until, fails, apart } = kit;
  const levelOf = (c: C): number =>
    tools.sheetOf(c)?.classes.find((x) => x.class_id === "monk")?.level ?? 0;

  // --- Into the Wind ----------------------------------------------------------------------------
  /** How far it reaches, and which part of its Speed it can move. `null` for anyone else. */
  const wind = (x: C): { name: string; within: number; share: number } | null =>
    !knows(x, "into_the_wind")
      ? null
      : knows(x, "advanced_into_the_wind")
        ? { name: WIND, within: 30, share: 1 }
        : { name: WIND, within: 20, share: 0.5 };
  /**
   * Whether it has a Reaction for that. The extra one of Master of the Nest also does when the
   * usual one went on an earlier turn: never two on one turn.
   */
  const canFly = (x: C): boolean => {
    if (tools.hasReaction(x)) return true;
    if (!x.used.reaction || !x.reacted_before || x.nest_spent) return false;
    if (!knows(x, "master_of_the_nest")) return false;
    x.used.reaction = false;
    const free = tools.hasReaction(x);
    x.used.reaction = true;
    return free;
  };
  /** Pays for it: with the extra Reaction first, because the usual one is good for more. */
  const paysToFly = (x: C): void => {
    if (knows(x, "master_of_the_nest") && !x.nest_spent) {
      x.nest_spent = true;
      const does = "uses the extra Reaction of Master of the Nest";
      rng.note?.({ kind: "tells", by: x.id, dice: [], does });
      // Until this turn is over it can take no other.
      if (!x.used.reaction) x.nest_holds = true;
    }
    x.used.reaction = true;
    delete x.reacted_before;
  };
  /** A turn begins, `c`'s: whoever used the extra Reaction on the last one has the usual one again. */
  const turnBegins = (c: C): void => {
    for (const x of e.combatants) {
      if (x.nest_holds) {
        x.used.reaction = false;
        delete x.nest_holds;
      }
      if (x === c) {
        delete x.nest_spent;
        delete x.reacted_before;
      } else if (x.used.reaction && knows(x, "master_of_the_nest")) x.reacted_before = true;
    }
  };
  /** Whether it takes the hit of `c` on `t`. `aims` says whose hit it is, for those who judge that. */
  const fliesFor = (x: C, t: C, c: C, expects?: number): boolean => {
    const level = levelOf(x);
    const amount = Math.floor((martialDie(level) + 1) / 2) + tools.view(x.id).modifiers.wis + level;
    const known = {
      aims: [c.id],
      amount,
      ...(expects === undefined ? {} : { expects: Math.round(expects) }),
    };
    return !!ask(x, WIND, t, !tools.allied(x.id, c), undefined, "attack_hits", known);
  };
  /** It has taken a hit of `c`'s: Advantage against that one until the end of its next turn. */
  const tookHit = (x: C, c: C): void => {
    if (!knows(x, "answer_in_kind") || x === c) return;
    e.marks = e.marks.filter((m) => !(m.kind === "answers" && m.by === x.id && m.on === c.id));
    const ends = until(x, "end");
    e.marks.push({ kind: "answers", label: ANSWER, by: x.id, on: c.id, ends, damage: null });
  };
  /**
   * The damage of a hit it has taken, less a Martial Arts die, its Wisdom modifier and its Monk
   * level. It picks which damage that is: what hurts it the most for each point comes off first.
   */
  const softens = (x: C, instances: readonly DamageInstance[]): DamageInstance[] => {
    const total = instances.reduce((sum, d) => sum + d.amount, 0);
    if (total <= 0) return [...instances];
    const level = levelOf(x);
    const { modifiers, defenses } = tools.view(x.id);
    const rolled = rng.int(1, martialDie(level));
    let cut = Math.max(0, rolled + modifiers.wis + level);
    const parts = [
      { source: "Wisdom", value: modifiers.wis },
      { source: "Monk level", value: level },
    ];
    rng.note?.({ kind: "bonus_die", by: x.id, dice: [rolled], total: cut, why: WIND, parts });
    const amount = Math.min(cut, total);
    notes.push(message("reaction.reduces", { name: x.name, reaction: WIND, amount }));
    const weight = (d: DamageInstance) => adjustDamage({ ...d, amount: 100 }, defenses).amount;
    const out = [...instances];
    const order = out.map((_, i) => i);
    order.sort((a, b) => weight(out[b] as DamageInstance) - weight(out[a] as DamageInstance));
    for (const i of order) {
      const d = out[i] as DamageInstance;
      const off = Math.min(d.amount, cut);
      cut -= off;
      out[i] = { ...d, amount: d.amount - off };
    }
    return out;
  };

  // --- Answer in Kind ---------------------------------------------------------------------------
  /** Whether it remembers who hurts its side. */
  const remembers = (x: C): boolean => knows(x, "answer_in_kind");
  const modes = (c: C, t: C): ModeReason[] =>
    e.marks.some((m) => m.kind === "answers" && m.by === c.id && m.on === t.id)
      ? [modeReason("advantage", message("reason.lasting", { name: t.name, label: ANSWER }))]
      : [];
  /** Before an attack roll against somebody who has hurt its side: Advantage, once per turn. */
  const answers = (c: C, t: C, has: boolean, first: () => void): ModeReason[] => {
    if (e.round === 0 || c === t || !remembers(c) || c.features_used.includes(ANSWER)) return [];
    // "since the start of your last turn": during its own turn, that was the turn before this one.
    const { now = [], before = [] } = c.wronged ?? {};
    const own = tools.current()?.id === c.id;
    if (!now.includes(t.id) && !(own && before.includes(t.id))) return [];
    first();
    if (!ask(c, ANSWER, t, !has)) return [];
    c.features_used.push(ANSWER);
    says(c, ANSWER, t);
    return [modeReason("advantage", message("reason.lasting", { name: t.name, label: ANSWER }))];
  };

  // --- Stoop ------------------------------------------------------------------------------------
  const reachOf = (c: C): number =>
    tools.view(c.id).attacks.find((x) => isUnarmed(x) && x.name === "Unarmed Strike")?.reach ?? 5;
  /** The creatures within reach of its Unarmed Strike. */
  const inReach = (c: C, ids: readonly string[]): string[] =>
    e.combatants
      .filter((x) => ids.includes(x.id) && !tools.outOfFight(x) && apart(c, x) <= reachOf(c))
      .map(({ id }) => id);
  /** One square of a move on its own turn. */
  const steps = (c: C, from: { x: number; y: number }, to: { x: number; y: number }): void => {
    if (!knows(c, "stoop") || tools.current()?.id !== c.id) return;
    const { run = [], did = [] } = c.stoop ?? {};
    const last = run.at(-1);
    // Somewhere else than it had walked to: something other than its own movement took it there.
    const goesOn = last?.x === from.x && last.y === from.y;
    const path = goesOn ? run : [{ x: from.x, y: from.y }];
    c.stoop = { run: [...path, { x: to.x, y: to.y }], did, now: [] };
  };
  /** Its movement is over: whom it came straight at, and has within reach. */
  const lands = (c: C): void => {
    const { stoop } = c;
    if (!stoop || !c.position) return;
    const at = stoop.run.at(-1);
    if (at?.x !== c.position.x || at.y !== c.position.y) return;
    const straight = e.combatants.filter(
      (x) =>
        x !== c &&
        x.position &&
        chargedFeet(stoop.run, tools.spaceOf(c), x.position, tools.spaceOf(x)) >= RUN,
    );
    stoop.now = inReach(
      c,
      straight.map(({ id }) => id),
    );
    stoop.did = [...new Set([...stoop.did, ...stoop.now])];
  };
  /** Step of the Wind for a Focus Point: one Unarmed Strike comes with it. */
  const windStep = (c: C, f: Pick<FeatureActionLine, "key">): void => {
    if (!f.key.endsWith(":step-of-the-wind") || !knows(c, "stoop")) return;
    c.granted_attacks = { attack: "Unarmed Strike", count: 1, feature: f.key, run: RUN };
    const { run = [], did = [] } = c.stoop ?? {};
    c.stoop = { run, did, now: inReach(c, did) };
  };
  /** The strike comes "immediately" after: anything else that it does in between is too late. */
  const acts = (c: C, stepped: boolean): void => {
    if (c.stoop && !stepped) c.stoop.now = [];
  };

  // --- Talon Strike -----------------------------------------------------------------------------
  const strikes = (c: C, t: C, line: AttackLine | undefined, facts: AttackFacts): void => {
    if (!facts.flurry || !line || !isUnarmed(line) || !up(t) || !knows(c, "talon_strike")) return;
    if (c.features_used.includes(TALON)) return;
    // Whoever can do nothing anyway loses little by it.
    const wise = !tools.allied(t.id, c) && !tools.conditionsOf(t).has("incapacitated");
    if (!ask(c, TALON, t, wise)) return;
    c.features_used.push(TALON);
    says(c, TALON, t);
    const { modifiers, proficiency_bonus: bonus } = tools.view(c.id);
    if (!fails(c, t, "con", 8 + modifiers.wis + bonus, TALON)) return;
    const ends = until(c, "start");
    const list = [{ speed_zero: true }, { no_reactions: true }].map((x) => ({
      modifier: ModifierSchema.parse(x),
      ends,
    }));
    tools.addModifiers(t, c.id, TALON, list, false);
  };

  return {
    acts,
    answers,
    canFly,
    fliesFor,
    lands,
    modes,
    paysToFly,
    remembers,
    softens,
    steps,
    strikes,
    tookHit,
    turnBegins,
    wind,
    windStep,
  };
}

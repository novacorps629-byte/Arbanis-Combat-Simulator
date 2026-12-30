/**
 * The Wild Night Domain, a Cleric subclass of Allen's own (our addition), from the draft in his
 * outline as saved on 29 December 2026: The Fox's Mask, Nearly Had Me and First Snow.
 * `subclasses.ts` passes these on to `encounter.ts`, which says when somebody hits or misses.
 */

import type { EncounterCombatant } from "../models/encounter";
import {
  type Decide,
  type ModeReason,
  modeReason,
  resistsMagic,
  rollSavingThrow,
} from "../rules/combatant";
import type { DamageInstance } from "../rules/damage";
import { message } from "../rules/messages";
import type { FeatureActionLine } from "../rules/sheet";
import type { SubclassTools } from "./subclasses";
import type { SubclassKit } from "./subclasses-second";
import type { SaveSource } from "./witchcraft";

type C = EncounterCombatant;

const MASK = "The Fox's Mask";
const LEADS = "The Youngest Leads";
const NEARLY = "Nearly Had Me";
const SNOW = "First Snow";
/** It has made an attack roll on this turn. */
const ROLLED = "attack-rolled";
const NEAR = 30;
const SNOW_FEET = 60;
const SIZES = ["tiny", "small", "medium", "large", "huge", "gargantuan"];

export interface WildNightTools {
  /** The squares of an Emanation of this many feet around `c`, or `null` without a map. */
  emanation(c: C, feet: number): ReadonlySet<string> | null;
  /** Whether `t` has Total Cover from `c`. */
  covered(c: C, t: C): boolean;
  /** What the saving throw being made is against. */
  saving(): SaveSource | null;
}

/** An attack roll that missed. */
export interface Miss {
  readonly melee: boolean;
  /** Its reach, or the most that it can go, in feet. `null` when it doesn't come from the attacker. */
  readonly feet: number | null;
  /** The types of the damage that it would have dealt. */
  readonly types: readonly string[];
  /** The damage that it would have dealt, rolled when this is called. */
  damage(): readonly DamageInstance[];
  /** Whoever an earlier attack roll of the same spell has already taken out. */
  out?(c: C): boolean;
}

export function wildNightSubclass(tools: SubclassTools & WildNightTools, kit: SubclassKit) {
  const { e, rng, notes } = tools;
  const { knows, up, ask, says, until, apart, foes, friends, listed } = kit;

  const masked = (c: C): boolean =>
    knows(c, "foxs_mask") &&
    (tools.sheetOf(c)?.toggles.some((x) => x.active && x.key.endsWith(":the-foxs-mask")) ?? false);
  const poolOf = (c: C, id: string) => {
    const pool = tools.sheetOf(c)?.play.uses.find((u) => u.key.endsWith(`:${id}`));
    return pool && pool.spent < pool.max ? pool : null;
  };

  // --- First Snow -------------------------------------------------------------------------------
  const snowing = (c: C): boolean =>
    masked(c) && e.marks.some((m) => m.kind === "snowing" && m.by === c.id);
  const inSnow = (c: C, t: C): boolean => {
    if (!snowing(c)) return false;
    if (t === c) return true;
    const squares = tools.emanation(c, SNOW_FEET);
    return squares ? tools.standsIn(squares, t) : apart(c, t) <= SNOW_FEET;
  };
  /** Lost in the white: "The first attack roll each enemy in the snow makes on each of its turns". */
  const modes = (c: C): ModeReason[] => {
    if (tools.current()?.id !== c.id || c.features_used.includes(ROLLED)) return [];
    const by = e.combatants.find(
      (x) => x.character !== null && up(x) && !tools.allied(c.id, x) && inSnow(x, c),
    );
    if (!by) return [];
    return [modeReason("disadvantage", message("reason.lasting", { name: c.name, label: SNOW }))];
  };
  /** Told of every attack roll, once it is made. */
  const rolled = (id: string | undefined): void => {
    const c = tools.current();
    if (c && c.id === id && !c.features_used.includes(ROLLED)) c.features_used.push(ROLLED);
  };
  const snows = (c: C): void => {
    e.marks = e.marks.filter((m) => !(m.kind === "snowing" && m.by === c.id));
    if (!knows(c, "first_snow")) return;
    const pool = poolOf(c, "first-snow");
    const slots = (tools.sheetOf(c)?.play.spell_slots ?? []).filter(
      (x) => x.level >= 7 && x.spent < x.total,
    );
    const ways = pool
      ? [{ id: "snow", label: SNOW }]
      : slots.map(({ level }) => ({ id: `slot-${level}`, label: `a level ${level} spell slot` }));
    const picked = ways.length ? ask(c, SNOW, null, !!pool, ways) : null;
    if (!picked) return;
    if (pool) tools.play(c, { type: "use", key: pool.key });
    else tools.play(c, { type: "spend_slot", level: Number(picked.replace("slot-", "")) });
    says(c, SNOW);
    e.marks.push({ kind: "snowing", label: SNOW, by: c.id, on: c.id, ends: null, damage: null });
  };
  /** The snow stops with the mask. */
  const settle = (): void => {
    if (!e.marks.some((m) => m.kind === "snowing")) return;
    e.marks = e.marks.filter((m) => {
      if (m.kind !== "snowing") return true;
      const by = e.combatants.find((x) => x.id === m.by);
      return !!by && masked(by);
    });
  };

  // --- The Fox's Mask ---------------------------------------------------------------------------
  const leads = (c: C): void => {
    const idle = (x: C) => tools.conditionsOf(x).has("incapacitated");
    const able = friends(c).flatMap((x) => {
      if (apart(c, x) > NEAR || idle(x) || !tools.hasReaction(x)) return [];
      const speed = tools.walks(x);
      // Someone who is Prone crawls: every foot costs an extra one.
      const feet = tools.conditionsOf(x).has("prone") ? Math.floor(speed / 2) : speed;
      const ways = tools.waysOf(x, feet);
      return ways.length ? [{ x, ways, speed }] : [];
    });
    const picked = able.length ? ask(c, LEADS, null, false, listed(able.map(({ x }) => x))) : null;
    const one = able.find(({ x }) => x.id === picked);
    if (!one) return;
    const { x, ways, speed } = one;
    const idOf = ({ at }: (typeof ways)[number]) => `go:${at.x},${at.y}`;
    const places = ways.map((way) => ({
      id: idOf(way),
      label: `move to ${way.at.x},${way.at.y}`,
    }));
    const place = ask(x, LEADS, null, false, places);
    const to = ways.find((way) => idOf(way) === place);
    if (!to) return;
    x.used.reaction = true;
    says(x, LEADS);
    tools.walksTo(x, to.at, speed, { why: LEADS, path: to.path });
  };
  /** True when it was this one's. */
  const feature = (c: C, f: FeatureActionLine): boolean => {
    if (f.subclass !== "the_foxs_mask") return false;
    snows(c);
    leads(c);
    return true;
  };

  /** Whether the features of `by` cover an attack of `c` at `t`. */
  const covers = (by: C, c: C, t: C, whole: boolean): boolean =>
    by.character !== null &&
    up(by) &&
    !tools.allied(c.id, by) &&
    (t === by || (tools.allied(t.id, by) && (apart(by, t) <= NEAR || (whole && inSnow(by, t))))) &&
    tools.sees(by, c);
  const larger = (c: C, t: C): boolean => {
    const rank = (x: C) => SIZES.indexOf(tools.sizeOf(x));
    return rank(c) > rank(t);
  };
  /** An attack roll of `c` has missed `t`, and all that comes of the attack itself is over. */
  const missed = (c: C, t: C, miss: Miss): void => {
    if (e.round === 0) return;
    for (const by of tools.inTurnOrder()) {
      if (!up(c)) return;
      if (!covers(by, c, t, true) || !masked(by) || miss.out?.(by)) continue;
      // First Snow: "Two attacks can backfire before the start of your next turn, instead of one."
      const done = e.marks.filter((m) => m.kind === "backfired" && m.by === by.id).length;
      if (done >= (snowing(by) ? 2 : 1)) continue;
      const others = (): C[] =>
        miss.feet === null
          ? []
          : foes(by).filter(
              (x) =>
                x !== c &&
                !miss.out?.(x) &&
                apart(c, x) <= (miss.feet as number) &&
                tools.sees(by, x) &&
                !tools.covered(c, x),
            );
      const about = { aims: [t.id], types: [...miss.types], melee: miss.melee };
      if (!ask(by, MASK, c, true, undefined, "attack_hits", about)) continue;
      const dc = tools.sheetOf(by)?.spellcasting.find((x) => x.list === "cleric")?.save_dc ?? 10;
      const view = tools.guarded(by, c);
      const save = rollSavingThrow(view, "dex", dc, {
        rng,
        decide: tools.decide,
        why: MASK,
        modes: [
          ...(larger(c, t)
            ? [modeReason("disadvantage", message("reason.larger", { name: c.name, than: t.name }))]
            : []),
          // Channel Divinity fuels "magical effects" (SRD p. 36), so Magic Resistance helps (p. 185).
          ...(resistsMagic(view, false)
            ? [modeReason("advantage", message("reason.magic_resistance", { name: c.name }))]
            : []),
        ],
      });
      const told = { feature: MASK, name: c.name, success: save.success };
      notes.push(message("subclass.save", { ...told, save: tools.saveText(save) }));
      tools.spendLegendaryResistance(c, save);
      if (save.success || kit.spares(c, { by, label: MASK, conditions: 1 })) continue;
      const near = others();
      const ways = [
        { id: "ground", label: "Into the Ground" },
        ...near.map((x) => ({ id: `friend:${x.id}`, label: `Into a Friend, ${x.name}` })),
      ];
      const picked = ask(by, `${MASK}: Backfire`, c, true, ways, "attack_hits", about);
      const friend = near.find((x) => picked === `friend:${x.id}`);
      if (!picked || (!friend && picked !== "ground")) continue;
      e.marks.push({
        kind: "backfired",
        label: MASK,
        by: by.id,
        on: by.id,
        ends: until(by, "start"),
        damage: null,
      });
      const hit = friend ?? c;
      const label = friend ? "Into a Friend" : "Into the Ground";
      says(by, label, hit);
      rng.note?.({ kind: "because", by: hit.id, dice: [], why: `${MASK}: ${label}` });
      const instances = miss.damage().map((d) => ({ ...d, type: d.type ?? "none" }));
      if (instances.length) tools.hurt(c, hit, instances, label);
      // "If it was a melee attack, the attacker also has the Prone condition."
      if (
        !friend &&
        miss.melee &&
        up(c) &&
        !tools.conditionsOf(c).has("prone") &&
        !kit.immune(by, c, "prone")
      )
        tools.applyTo(c, [{ type: "add_condition", condition: "prone" }]);
      return;
    }
  };

  // --- Nearly Had Me ----------------------------------------------------------------------------
  /** Who makes an attack roll of `c` that hits `t` be made again, with one new d20. */
  const again = (c: C, t: C): { by: string; feature: string; alone: true } | null => {
    for (const by of tools.inTurnOrder()) {
      if (!covers(by, c, t, false) || !knows(by, "nearly_had_me")) continue;
      const pool = poolOf(by, "nearly-had-me");
      if (!pool || !tools.hasReaction(by)) continue;
      if (!ask(by, NEARLY, t, true, undefined, "attack_hits", { aims: [c.id] })) continue;
      by.used.reaction = true;
      tools.play(by, { type: "use", key: pool.key });
      says(by, NEARLY, c);
      return { by: by.id, feature: NEARLY, alone: true };
    }
    return null;
  };

  /** Who makes a save of `id` that fails against an enemy's spell be made again, with one new d20. */
  const retries = (
    id: string | undefined,
    failed: Parameters<NonNullable<Decide["retries"]>>[1],
  ): { by: string; feature: string } | null => {
    const source = tools.saving();
    const t = e.combatants.find((x) => x.id === id);
    if (!t || source?.what !== "spell" || e.round === 0) return null;
    const c = source.by;
    for (const by of tools.inTurnOrder()) {
      if (by.character === null || !up(by) || tools.allied(c.id, by)) continue;
      if (t !== by && !(tools.allied(t.id, by) && apart(by, t) <= NEAR && tools.sees(by, t)))
        continue;
      if (!knows(by, "nearly_had_me") || !tools.hasReaction(by)) continue;
      const pool = poolOf(by, "nearly-had-me");
      if (!pool) continue;
      const { total, rolled: d20, why, against, deals } = failed;
      const known = {
        aims: [c.id],
        total,
        rolled: d20,
        amount: pool.max - pool.spent,
        against,
        ...(why === undefined ? {} : { spell: why }),
        ...(deals === undefined ? {} : { deals }),
      };
      if (!ask(by, NEARLY, t, true, undefined, "save_rolled", known)) continue;
      by.used.reaction = true;
      tools.play(by, { type: "use", key: pool.key });
      says(by, NEARLY, t);
      return { by: by.id, feature: NEARLY };
    }
    return null;
  };

  return { again, feature, missed, modes, retries, rolled, settle };
}

/**
 * The witch's charms, curses and brews that no other feature works like (P35, our addition; the
 * rules are Allen's, from the build kit). Like `highestSpells`, `witchcraft` gets the encounter's
 * own tools from `applyEncounterAction`.
 *
 * A charm costs its witch a charge and her Reaction, or a use of Marked Fate against a creature she
 * has marked. Those that change a roll as it is made work at once. Those that answer a hit, a spell
 * or damage wait until what set them off is over (`owed`).
 */

import { lookup } from "../content/catalog";
import type { Ability, Brew, Charm, SpellDef } from "../models/content";
import { ModifierSchema } from "../models/content";
import type { EffectEnd, Encounter, EncounterCombatant, EncounterEffect } from "../models/encounter";
import type { Message } from "../models/messages";
import type { GridPoint } from "../rules/areas";
import {
  type BeforeReaction,
  type Combatant,
  type Decision,
  type DecisionAbout,
  decision,
  type ModeReason,
  modeReason,
  type RollToCome,
  rollSavingThrow,
  type SaveResult,
} from "../rules/combatant";
import { rollDamage } from "../rules/damage";
import { message } from "../rules/messages";
import { becauseOf } from "../rules/rng";
import type { FeatureActionLine } from "../rules/sheet";
import type { EncounterContext } from "./encounter";
import type { MonsterTools } from "./monster-effects";
import { computePlaySheet, type PlaySheet } from "./play";

type C = EncounterCombatant;

/** What a saving throw is against, when somebody caused it. */
export interface SaveSource {
  readonly by: C;
  readonly what: "spell" | "curse" | "brew" | "charm" | "effect";
}

export interface WitchTools extends MonsterTools {
  sheetOf(c: C): PlaySheet;
  allied(a: string, b: C): boolean;
  hasReaction(c: C): boolean;
  /** The features `c` has answered a roll with during this action, which are paid for once it is over. */
  unpaid(c: C): readonly { key: string; fate?: string | null }[];
  /** Whether `t` is marked by the Marked Fate of `c`. */
  fatedBy(c: C, t: C): boolean;
  inTurnOrder(): C[];
  pick(d: Decision): string | null;
  /** What the saving throw being made is against. */
  saving(): SaveSource | null;
  /** Rolls saves against `source`, or with `null` against nobody's doing. */
  against<T>(source: SaveSource | null, run: () => T): T;
  hurt(by: C, t: C, damage: readonly { amount: number; type: string }[], label: string): void;
  /** The free places within so many feet that it can see, nearest first. */
  places(c: C, feet: number, eyes?: boolean): GridPoint[];
  /** `c` did what counts as casting a spell for Invisibility and Sanctuary (Witch 2.0). */
  casts(c: C): void;
  /** The curses of `by` on `t`. */
  cursesOf(t: C, by: C): readonly { label: string }[];
  settings: { charms_hurt?: "before" | "after"; corn_dolly?: "turn" | "damage" };
}

/** One way to use a charm: its Reaction, or a use of Marked Fate instead. */
type Way = "reaction" | "fate";

/** The ids of the class: the witch of Version 4, and Witch 2.0 (Allen's draft of 31 December 2026). */
const WITCHES = ["witch", "witch-2"];
/** What tells Witch 2.0 from the witch of Version 4. */
const SECOND = "witch_2";
/** What a witch concentrates on whose curses need it (a test rule). */
const CURSES = "Curses";
/** The puppet thread of Witch 2.0 takes this off an attack roll that hits. */
const THREAD = 10;
/** The die of her Festering Hex, by witch level. */
const HEX_DICE = [
  [17, "1d12"],
  [11, "1d10"],
  [5, "1d8"],
  [1, "1d6"],
] as const;

const SLEEP_FEET = 20;
/** The dice of a Festering Hex, one after the other. */
const FESTERS = ["1d4", "1d6", "1d8", "1d10", "1d12"];

const witchLevel = (ctx: EncounterContext, c: C): number => {
  const ref = c.character === null ? undefined : ctx.characters?.[c.character];
  if (!ref) return 0;
  const { classes } = computePlaySheet(ref.build, ref.state, ctx.catalog);
  return classes.find((x) => WITCHES.includes(x.class_id))?.level ?? 0;
};
const rulesOf = (ctx: EncounterContext, c: C): readonly string[] => {
  const ref = c.character === null ? undefined : ctx.characters?.[c.character];
  return ref ? computePlaySheet(ref.build, ref.state, ctx.catalog).rules : [];
};
/** What her curses are saved against, as the content has it: Charisma. */
const curseSaveOf = (ctx: EncounterContext, c: C) => {
  const ref = c.character === null ? undefined : ctx.characters?.[c.character];
  const sheet = ref && computePlaySheet(ref.build, ref.state, ctx.catalog);
  return sheet?.actions.find((a) => a.save?.curse)?.save?.ability ?? ("cha" as const);
};
/**
 * Layered Hex (P36): "each extra curse gives -1 to Charisma saves (up to -4)": what the curses on
 * `c` take off. Each witch's count by themselves.
 */
export function hexedBy(e: Encounter, ctx: EncounterContext, c: C) {
  const counts = new Map<string, number>();
  for (const x of e.effects) {
    if (x.target !== c.id || !x.source || !lookup(ctx.catalog.conditions, x.condition)?.curse) continue;
    counts.set(x.source, (counts.get(x.source) ?? 0) + 1);
  }
  let less = 0;
  let ability = "cha" as ReturnType<typeof curseSaveOf>;
  for (const [id, count] of counts) {
    const by = count > 1 && e.combatants.find((x) => x.id === id);
    // In Witch 2.0 they take nothing off.
    const hexes = by ? rulesOf(ctx, by) : [];
    if (by && hexes.includes("layered_hex") && !hexes.includes(SECOND)) {
      less += Math.min(4, count - 1);
      ability = curseSaveOf(ctx, by);
    }
  }
  return { ability, less };
}
/** The level her brews count as: strong from 9, and from 6 with Potent Brewing (P36). */
const steepedAt = (ctx: EncounterContext, x: C): number =>
  rulesOf(ctx, x).includes("potent_brewing") ? Math.max(witchLevel(ctx, x), 9) : witchLevel(ctx, x);
/**
 * The witch who made a brew: a witch uses her own, and anyone else has it from the witch on their side
 * whose brews are the strongest.
 */
const brewerFor = (e: Encounter, ctx: EncounterContext, c: C): C | undefined => {
  if (c.character !== null && witchLevel(ctx, c) > 0) return c;
  return e.combatants
    .filter((x) => x.character !== null && x.side === c.side && witchLevel(ctx, x) > 0)
    .map((x) => ({ x, steeped: steepedAt(ctx, x), level: witchLevel(ctx, x) }))
    .sort((a, b) => b.steeped - a.steeped || b.level - a.level)[0]?.x;
};
/**
 * A brew as its witch made it: strong from level 9 (6 with Potent Brewing, P36), and deep-steeped from
 * 15. Without a witch on the side of `c`, it is a level 1 witch's.
 */
export function brewDose(
  e: Encounter,
  ctx: EncounterContext,
  c: C,
  brew: readonly Brew[],
): Brew & { readonly witch: number; readonly measure?: number; readonly second?: true } {
  const maker = brewerFor(e, ctx, c);
  const witch = maker ? witchLevel(ctx, maker) : 1;
  const steeped = maker ? steepedAt(ctx, maker) : 1;
  const dose = { ...(brew.findLast((b) => b.level <= steeped) ?? (brew[0] as Brew)), witch };
  const ref = maker?.character ? ctx.characters?.[maker.character] : undefined;
  const sheet = ref && computePlaySheet(ref.build, ref.state, ctx.catalog);
  if (!sheet?.rules.includes(SECOND)) return dose;
  // Witch 2.0: "Brew Save DC = 11 + your Proficiency Bonus", clouds and webs that last 1 minute, and
  // Good Measure: "add your Wisdom modifier to the amount".
  const { throws } = dose;
  const shorter = `${throws?.spell}-minute`;
  const measure = sheet.rules.includes("good_measure") ? Math.max(0, sheet.modifiers.wis) : 0;
  return {
    ...dose,
    ...(throws
      ? {
          throws: {
            spell: lookup(ctx.catalog.spells, shorter) ? shorter : throws.spell,
            dc: 11 + sheet.proficiency_bonus,
          },
        }
      : {}),
    ...(measure ? { measure } : {}),
    second: true,
  };
}

/** The familiar or mephits that a witch of 2.0 commands, and that only Dodge without it. */
export const commanded = (source: string | undefined): boolean =>
  /^witch-2:(familiar-bond|boil-over)$/.test(source ?? "");

/** Whether `c` can curse a creature that carries one of her curses, or has resisted it (Witch 2.0). */
export const layAgain = (ctx: EncounterContext, c: C): boolean => rulesOf(ctx, c).includes(SECOND);
/** How many of her curses one creature can carry (Layered Hex), or `null` for no limit. */
const mostCurses = (rules: readonly string[], level: number): number | null => {
  if (!rules.includes(SECOND)) return rules.includes("layered_hex") ? null : 1;
  return rules.includes("layered_hex") ? (level >= 10 ? 3 : 2) : 1;
};

export function witchcraft(tools: WitchTools) {
  const { e, ctx, rng, decide, notes } = tools;
  const byId = (id: string | null | undefined) => e.combatants.find((x) => x.id === id);
  /** What still has to happen, once what set it off is over. */
  const owed: (() => void)[] = [];
  /** Evil-Eye Beads used on the attack roll being made, and Witch Bottles on the save. */
  let beads: { by: C; attacker: string }[] = [];
  let bottles: { by: C; from: C }[] = [];

  const familiarOf = (witch: C): C | undefined =>
    e.combatants.find(
      (x) => x.summon?.by === witch.id && x.summon.source.endsWith(":familiar-bond"),
    );
  const has = (c: C, rule: string) => rulesOf(ctx, c).includes(rule);
  const isFamiliar = (witch: C, t: C) => familiarOf(witch) === t;
  const within = (a: C, b: C, feet: number) => tools.rangeApart(a, b) <= feet;
  const dcOf = (witch: C): number =>
    tools.sheetOf(witch).spellcasting.find((x) => x.list === "witch")?.save_dc ?? 10;

  // --- charms ---------------------------------------------------------------------------------

  /** Who can use this charm now, and how: against `at`, whose mark can stand for the Reaction. */
  const holders = (charm: Charm, at: C | null): { x: C; f: FeatureActionLine; ways: Way[] }[] => {
    if (e.round === 0) return [];
    return tools.inTurnOrder().flatMap((x) => {
      if (x.character === null || tools.outOfFight(x)) return [];
      if (tools.conditionsOf(x).has("incapacitated")) return [];
      const sheet = tools.sheetOf(x);
      const f = sheet.actions.find((a) => a.charm === charm);
      const left = (key: string | null) => {
        const use = sheet.play.uses.find((u) => u.key === key);
        if (!use) return 0;
        // A Hagstone on this attack has its charge, and its use of Marked Fate, still to be taken.
        const taken = tools.unpaid(x).reduce((sum, r) => {
          const a = sheet.actions.find((y) => y.key === r.key);
          return sum + (a?.uses === key ? a.cost : 0) + (r.fate === key ? 1 : 0);
        }, 0);
        return use.max - use.spent - taken;
      };
      if (!f || left(f.uses) < f.cost) return [];
      const ways: Way[] = [];
      if (tools.hasReaction(x)) ways.push("reaction");
      if (at && f.fate && tools.fatedBy(x, at) && left(f.fate) > 0) ways.push("fate");
      return ways.length ? [{ x, f, ways }] : [];
    });
  };
  const pay = (x: C, f: FeatureActionLine, way: Way): void => {
    if (way === "reaction") x.used.reaction = true;
    else tools.play(x, { type: "use", key: f.fate as string });
    tools.play(x, { type: "use_feature", key: f.key });
    notes.push(message(way === "fate" ? "charm.used_free" : "charm.used", told(x, f)));
  };
  const told = (x: C, f: FeatureActionLine) => ({ name: x.name, charm: f.name });
  /**
   * Asks a witch whether she uses a charm, and if there is a choice, what for. The options' ids are
   * `way:choice`. Returns the choice, with the charm paid for.
   */
  const ask = (
    { x, f, ways }: { x: C; f: FeatureActionLine; ways: Way[] },
    about: Omit<DecisionAbout, "feature">,
    wise: boolean,
    choices: readonly { id: string; label: string }[] = [{ id: "", label: "" }],
  ): string | null => {
    const options = ways.flatMap((way) =>
      choices.map(({ id, label }) => ({
        id: id ? `${way}:${id}` : way,
        label: [label, way === "fate" ? "Marked Fate" : "Reaction"].filter(Boolean).join(", "),
      })),
    );
    const question = message("decision.charm", told(x, f));
    const more = { options, about: { ...about, feature: f.name } };
    const picked = tools.pick(decision("charm", tools.view(x.id), question, wise, more));
    if (picked === null) return null;
    const [way, choice = ""] = picked.split(":") as [Way, string?];
    pay(x, f, way);
    return choice;
  };
  /** A save against a charm, not a magical effect (D85), and what comes of it. */
  const charmSave = (
    x: C,
    t: C,
    ability: Ability,
    label: string,
    against: readonly string[] = [],
  ): SaveResult => {
    const save = tools.against({ by: x, what: "charm" }, () =>
      rollSavingThrow(tools.guarded(x, t), ability, dcOf(x), { rng, decide, against, why: label }),
    );
    tools.spendLegendaryResistance(t, save);
    notes.push(message("charm.save", { name: t.name, label, save: tools.saveText(save) }));
    return save;
  };
  const damage = (x: C, t: C, dice: string, type: string, label: string, bonus = 0): void => {
    if (tools.outOfFight(t)) return;
    becauseOf(rng, t.id, label, () => {
      const rolled = rollDamage([{ dice, bonus, type }], { rng });
      const parts = rolled.parts.map((p) => ({ amount: p.total, type: p.type }));
      tools.hurt(x, t, parts, label);
    });
  };
  /** A condition on `t` from a charm, unless it can't have it. */
  const give = (
    x: C,
    t: C,
    condition: string,
    label: string,
    ends: EffectEnd,
    more: Partial<Parameters<WitchTools["addEffects"]>[2]> = {},
  ): void => {
    if (tools.outOfFight(t) || tools.guarded(x, t).condition_immunities.includes(condition)) return;
    tools.applyTo(t, [{ type: "add_condition", condition }]);
    tools.addEffects(t, [condition], { source: x.id, label, concentration: false, ends, ...more });
  };
  /** Until the start or the end of `c`'s next turn. */
  const next = (at: "start" | "end", c: C): EffectEnd => ({
    at,
    of: c.id,
    count: 1,
    skip_current: at === "end" && tools.current()?.id === c.id,
  });

  // --- curses ---------------------------------------------------------------------------------

  /** Whether `t` got rid of this curse, and can't have it again before a rest. */
  const resisted = (t: C, label: string) =>
    e.marks.some((m) => m.kind === "curse_resisted" && m.on === t.id && m.label === label);
  /** The ongoing curses that a witch can lay on `t` with a Blackthorn. */
  const layable = (x: C, t: C): { id: string; label: string; conditions: readonly string[] }[] => {
    const on = tools.cursesOf(t, x);
    if (on.length && !has(x, "layered_hex") && !has(x, SECOND)) return [];
    const known = tools
      .sheetOf(x)
      .actions.filter((a) => a.save?.curse && a.save.rounds)
      .map((a) => ({ id: a.save?.conditions[0] ?? "", label: a.name, conditions: a.save?.conditions ?? [] }))
      .sort((a, b) => Number(b.id === "evil-eye") - Number(a.id === "evil-eye"));
    const eye = { id: "evil-eye", label: "Evil Eye", conditions: ["evil-eye"] };
    return (known.length ? known : [eye]).filter(
      (a) => !resisted(t, a.label) && !on.some((c) => c.label === a.label),
    );
  };

  // --- the Malefic Witch (P36) ----------------------------------------------------------------

  /** Baleful: "Disadvantage on the first save against each of her curses", the one as it is laid. */
  const baleful = (x: C): ModeReason[] =>
    has(x, "baleful") ? [modeReason("disadvantage", message("reason.features", { name: x.name }))] : [];
  /** What `t` takes from a Festering Hex now: a bigger die each time. */
  const fester = (t: C, effect: EncounterEffect): void => {
    const by = byId(effect.source);
    if (!by) return;
    if (has(by, SECOND)) {
      // "1d6 Necrotic damage plus your Proficiency Bonus", and a bigger die from levels 5, 11 and 17.
      const [, dice] = HEX_DICE.find(([from]) => witchLevel(ctx, by) >= from) ?? [1, "1d6"];
      damage(by, t, dice, "necrotic", effect.label, tools.sheetOf(by).proficiency_bonus);
      return;
    }
    const step = effect.festers ?? 0;
    effect.festers = step + 1;
    const pb = by.character === null ? 2 : tools.sheetOf(by).proficiency_bonus;
    damage(by, t, FESTERS[Math.min(step, FESTERS.length - 1)] as string, "necrotic", effect.label, pb);
  };
  /**
   * A test rule (Allen, 1 January 2027: "a version of witch 2.0 where curses need concentration"). The
   * Concentration starts when an ongoing curse takes hold. One covers every curse that a creature
   * carries (Layered Hex), and those on anyone else end. Ill Omen has no save to repeat, and needs none.
   */
  const keepsUp = (x: C, t: C, label: string): void => {
    const own = e.effects.filter((y) => y.source === x.id && y.repeat_save);
    const laid = own.filter((y) => y.target === t.id && y.label === label);
    if (!laid.length) return;
    for (const y of laid) Object.assign(y, { concentration: true, held_by: CURSES });
    for (const y of own.filter((z) => z.held_by === CURSES && z.target !== t.id))
      tools.endEffect(y, message("why.concentration_ended"));
    tools.concentrate(x, CURSES);
  };
  /**
   * What comes with a curse that `x` has just laid on `t`, which had `had` of hers before: the first
   * damage of a Festering Hex, Malign Bite when it failed the save against the curse itself (`bites`),
   * and Ripening.
   */
  const landed = (x: C, t: C, label: string, had: number, bites: boolean): void => {
    if (has(x, "curses_concentrate")) keepsUp(x, t, label);
    const effect = e.effects.findLast(
      (y) => y.target === t.id && y.source === x.id && y.label === label,
    );
    if (has(x, SECOND)) {
      if (effect && lookup(ctx.catalog.conditions, effect.condition)?.festers) effect.festers = 1;
      replaces(x, t, label);
      // "it takes 2d8 Necrotic damage plus your Proficiency Bonus. This increases to 3d8 at level 14."
      if (bites && has(x, "malign_bite")) {
        const dice = witchLevel(ctx, x) >= 14 ? "3d8" : "2d8";
        damage(x, t, dice, "necrotic", "Malign Bite", tools.sheetOf(x).proficiency_bonus);
      }
      return;
    }
    if (effect && lookup(ctx.catalog.conditions, effect.condition)?.festers) fester(t, effect);
    if (bites && has(x, "malign_bite")) {
      const level = witchLevel(ctx, x);
      damage(x, t, level >= 14 ? "3d8" : level >= 6 ? "2d8" : "1d8", "necrotic", "Malign Bite");
    }
    if (had > 0 && has(x, "ripening"))
      damage(x, t, "1d8", "necrotic", "Ripening", tools.sheetOf(x).proficiency_bonus);
  };
  /**
   * Witch 2.0: "A creature can carry only one of your curses. If a new one takes hold, the old one
   * ends." With Layered Hex it carries two or three, and she chooses which old one ends.
   */
  const replaces = (x: C, t: C, label: string): void => {
    const most = mostCurses(rulesOf(ctx, x), witchLevel(ctx, x)) ?? Number.POSITIVE_INFINITY;
    const old = cursesNow(t).filter((y) => y.source === x.id && y.label !== label);
    const labels = [...new Set(old.map((y) => y.label))];
    while (labels.length + 1 > most) {
      // Without anyone to ask: the one she has had the longest, and a Festering Hex last.
      const usual = labels.find((y) => !old.some((z) => z.label === y && z.festers)) ?? labels[0];
      const options = [usual, ...labels.filter((y) => y !== usual)].map((y) => ({
        id: y as string,
        label: y as string,
      }));
      const question = message("decision.curse_ends", { name: t.name });
      const picked =
        options.length > 1
          ? tools.pick(decision("charm", tools.view(x.id), question, true, { options }))
          : null;
      const gone = labels.includes(picked ?? "") ? (picked as string) : (usual as string);
      labels.splice(labels.indexOf(gone), 1);
      for (const y of old.filter((z) => z.label === gone)) tools.endEffect(y, message("why.replaced"));
    }
  };
  /**
   * Witch 2.0: `c` commands its familiar or its mephit. With a curse, from level 5, it is at `at`. Returns
   * whether there was anyone to command.
   */
  const commands = (c: C, label: string, who: string | undefined, at: C | null): boolean => {
    const own = e.combatants.filter(
      (x) => x.summon?.by === c.id && commanded(x.summon.source) && !tools.outOfFight(x) && !x.away,
    );
    const pet = who === undefined ? own[0] : own.find((x) => x.id === who);
    if (!pet) return false;
    tools.casts(c);
    e.marks = e.marks.filter((m) => !(m.kind === "heeding" && m.on === pet.id));
    e.marks.push({
      kind: "heeding",
      label,
      by: c.id,
      on: pet.id,
      ends: { at: "end", of: pet.id, count: 1, skip_current: false },
      damage: null,
      word: "any",
      ...(at ? { target: at.id } : {}),
    });
    notes.push(message("familiar.commanded", { name: c.name, familiar: pet.name }));
    return true;
  };
  /** A curse laid as a Bonus Action commands as well from level 5, "whether or not the curse takes hold". */
  const laid = (c: C, t: C, label: string, who: string | undefined): void => {
    // "Laying a curse … counts as casting a spell for effects that end when you cast one."
    if (has(c, SECOND)) tools.casts(c);
    if (has(c, SECOND) && witchLevel(ctx, c) >= 5 && !tools.outOfFight(t)) commands(c, label, who, t);
  };
  const isDead = (c: C): boolean =>
    c.monster !== null
      ? c.defeated && !c.captured
      : c.character !== null && ctx.characters?.[c.character]?.state.dead === true;
  const cursesNow = (t: C) =>
    e.effects.filter((x) => x.target === t.id && lookup(ctx.catalog.conditions, x.condition)?.curse);
  /** The curses on everyone as this action began, and who was dead then or has been seen to die. */
  const atFirst = new Map(e.combatants.map((c) => [c.id, cursesNow(c)]));
  const reaped = new Set(e.combatants.filter(isDead).map((c) => c.id));
  /** `t` may have died: its curses burst, and one can be passed on. */
  const dies = (t: C, curses: readonly EncounterEffect[] = cursesNow(t)): void => {
    if (reaped.has(t.id) || !isDead(t)) return;
    reaped.add(t.id);
    const witches = e.combatants.filter((x) => curses.some((y) => y.source === x.id));
    for (const x of witches) {
      const own = curses.filter((y) => y.source === x.id);
      if (has(x, "curse_burst")) owed.push(() => burst(x, t, own));
      if (has(x, "passed_down")) owed.push(() => passDown(x, t, own));
    }
  };
  /**
   * Curse Burst: "when a creature dies with her curses on it, each curse bursts: enemies within 10 ft
   * take 1d6 + 4 necrotic per curse (CON save vs her spell save DC for half)". One save for each.
   */
  const burst = (x: C, t: C, curses: readonly EncounterEffect[]): void => {
    if (has(x, SECOND)) {
      // "each enemy within 10 feet of it makes one Constitution saving throw ... 1d6 + 4 Necrotic damage
      // for each of those curses".
      const near = nearby(x, t, 10);
      if (!near.length || !curses.length) return;
      notes.push(message("curse.bursts", { label: curses.map((y) => y.label).join(", "), name: t.name }));
      becauseOf(rng, t.id, "Curse Burst", () => burstOn(x, near, "Curse Burst", curses.length));
      return;
    }
    for (const { label } of curses) {
      const near = e.combatants.filter(
        (y) =>
          y !== t && y !== x && !tools.allied(x.id, y) && !tools.outOfFight(y) && !y.away &&
          (tools.feetApart(t, y) ?? Number.POSITIVE_INFINITY) <= 10,
      );
      if (!near.length) return;
      notes.push(message("curse.bursts", { label, name: t.name }));
      const why = `Curse Burst (${label})`;
      becauseOf(rng, t.id, why, () => burstOn(x, near, why));
    }
  };
  /** The enemies of `x` that are up and so near to `t`. */
  const nearby = (x: C, t: C, feet: number): C[] =>
    e.combatants.filter(
      (y) =>
        y !== t && y !== x && !tools.allied(x.id, y) && !tools.outOfFight(y) && !y.away &&
        (tools.feetApart(t, y) ?? Number.POSITIVE_INFINITY) <= feet,
    );
  /** What one burst does to those near it, for so many curses at once. */
  const burstOn = (x: C, near: readonly C[], why: string, times = 1): void => {
    const { total } = rollDamage([{ dice: `${times}d6`, bonus: 4 * times, type: "necrotic" }], { rng });
    tools.together(() => {
      for (const y of near) {
        if (tools.outOfFight(y)) continue;
        const save = tools.against({ by: x, what: "curse" }, () =>
          rollSavingThrow(tools.guarded(x, y), "con", dcOf(x), { rng, decide, why }),
        );
        tools.spendLegendaryResistance(y, save);
        const amount = save.success ? Math.floor(total / 2) : total;
        const told = { label: why, name: y.name, save: tools.saveText(save), amount };
        notes.push(message("curse.burst", told));
        tools.hurt(x, y, [{ amount, type: "necrotic" }], why);
      }
    });
  };
  /**
   * Passed Down: "when a creature dies with her curses on it, she can use her reaction to pass one to
   * another creature she can see within 60 ft of it." It takes no Curse Point, and the new target
   * makes the usual save.
   */
  const passDown = (x: C, t: C, curses: readonly EncounterEffect[]): void => {
    if (tools.outOfFight(x) || tools.conditionsOf(x).has("incapacitated") || !tools.hasReaction(x)) return;
    // One Shadow: "either of them can be the one who sees the target".
    const shadow = shadowOf(x);
    const near = e.combatants.filter(
      (y) =>
        y !== t && y !== x && !tools.allied(x.id, y) && !tools.outOfFight(y) && !y.away &&
        (tools.feetApart(t, y) ?? Number.POSITIVE_INFINITY) <= 60 &&
        (tools.canSee(x, y) || (shadow !== null && tools.canSee(shadow, y))),
    );
    const ways = curses.flatMap((curse) =>
      near
        .filter(
          (y) => !resisted(y, curse.label) && !tools.cursesOf(y, x).some((c) => c.label === curse.label),
        )
        .map((y) => ({ curse, y, id: `pass:${curse.condition}@${y.id}` })),
    );
    if (!ways.length) return;
    const options = ways.map(({ id, curse, y }) => ({ id, label: `${curse.label} to ${y.name}` }));
    const question = message("decision.passed_down", { name: t.name });
    const about = { moment: "creature_dies", by: t.id, target: null, feature: "Passed Down" } as const;
    const picked = tools.pick(decision("charm", tools.view(x.id), question, true, { options, about }));
    const way = ways.find(({ id }) => id === picked);
    if (!way) return;
    x.used.reaction = true;
    if (has(x, SECOND)) tools.casts(x);
    const { curse, y } = way;
    const dc = dcOf(x);
    const save = tools.against({ by: x, what: "curse" }, () =>
      rollSavingThrow(tools.guarded(x, y), curseSaveOf(ctx, x), dc, {
        rng, decide, against: [curse.condition], modes: baleful(x), why: curse.label,
      }),
    );
    tools.spendLegendaryResistance(y, save);
    const told = { by: x.name, label: curse.label, name: t.name, target: y.name };
    notes.push(message("curse.passed", { ...told, save: tools.saveText(save) }));
    if (save.success && has(x, SECOND)) return;
    if (save.success) {
      const mark = { kind: "curse_resisted" as const, label: curse.label, by: x.id, on: y.id };
      e.marks.push({ ...mark, ends: null, damage: null });
      return;
    }
    const had = tools.cursesOf(y, x).length;
    // Ill Omen has no save to repeat, and lasts until the end of its next turn.
    if (!curse.repeat_save) give(x, y, curse.condition, curse.label, next("end", y));
    else {
      const ends = { at: "start" as const, of: x.id, count: 10, skip_current: false };
      const repeat_save = { ability: curseSaveOf(ctx, x), dc, too_soon: true };
      give(x, y, curse.condition, curse.label, ends, { repeat_save });
    }
    landed(x, y, curse.label, had, true);
  };

  // --- what sets a charm off ------------------------------------------------------------------

  /** An attack was made against `target`: the charms that answer it once it is over. */
  const attacked = (
    attacker: Combatant,
    target: Combatant,
    how: { hit: boolean; melee: boolean },
  ): void => {
    const by = byId(attacker.id);
    const t = byId(target.id);
    if (!by || !t || e.round === 0) return;
    for (const { by: x, attacker: who } of beads) {
      // Evil-Eye Bead: "if the attack misses, the attacker takes 1d6 psychic damage".
      if (who === by.id && !how.hit) owed.push(() => damage(x, by, "1d6", "psychic", "Evil-Eye Bead"));
    }
    beads = [];
    const about = { moment: "attack_hits", by: by.id, target: t.id } as const;
    if (how.hit) {
      if (how.melee) owed.push(() => blackthorn(by, t, about));
      owed.push(() => poppet(by, t, about));
    }
    owed.push(() => handOfGlory(by, { ...about, moment: "attack_rolled" }));
  };
  /**
   * Blackthorn: "when a creature hits her or her familiar with a melee attack, it takes 2d8 piercing
   * damage and must make a Charisma saving throw or fall under one of her ongoing curses".
   */
  const blackthorn = (by: C, t: C, about: Omit<DecisionAbout, "feature">): void => {
    for (const h of holders("blackthorn", by)) {
      const { x, f } = h;
      if ((x !== t && !isFamiliar(x, t)) || tools.outOfFight(by) || tools.allied(x.id, by)) continue;
      const curses = layable(x, by);
      const picked = ask(h, about, true, curses.length ? curses : undefined);
      if (picked === null) continue;
      damage(x, by, "2d8", "piercing", f.name);
      const curse = curses.find((a) => a.id === picked);
      if (!curse || tools.outOfFight(by)) continue;
      const dc = dcOf(x);
      const save = charmSave(x, by, curseSaveOf(ctx, x), f.name, curse.conditions);
      if (save.success) continue;
      for (const condition of curse.conditions) {
        const ends = { at: "start" as const, of: x.id, count: 10, skip_current: false };
        const repeat_save = { ability: curseSaveOf(ctx, x), dc, too_soon: true };
        const had = tools.cursesOf(by, x).length;
        give(x, by, condition, curse.label, ends, { repeat_save });
        // The save was against the charm, so nothing bites (P36).
        landed(x, by, curse.label, had, false);
      }
    }
  };
  /**
   * Poppet: "when a creature under one of her curses hits her or an ally with an attack, it takes 4d8
   * psychic damage and must make a Wisdom saving throw or be Paralyzed until the end of its next
   * turn". Witch 2.0: "a creature you can see within 60 feet", and "until the end of the current turn".
   */
  const poppet = (by: C, t: C, about: Omit<DecisionAbout, "feature">): void => {
    for (const h of holders("poppet", by)) {
      const { x, f } = h;
      if (x !== t && !tools.allied(x.id, t)) continue;
      if (tools.outOfFight(by) || !tools.cursesOf(by, x).length || x === by) continue;
      const second = has(x, SECOND);
      if (second && (!within(x, by, 60) || !tools.canSee(x, by))) continue;
      if (ask(h, about, !tools.allied(x.id, by)) === null) continue;
      damage(x, by, "4d8", "psychic", f.name);
      if (tools.outOfFight(by)) continue;
      const save = charmSave(x, by, "wis", f.name, ["paralyzed"]);
      if (save.success) continue;
      const turn = second ? tools.current() : undefined;
      const ends = { at: "end" as const, of: (turn ?? by).id, count: 1, skip_current: false };
      give(x, by, "paralyzed", f.name, second ? ends : next("end", by));
    }
  };
  /**
   * Hand of Glory: "when an enemy within 30 ft casts a spell or makes an attack, each enemy within 20
   * ft of her must make a Wisdom saving throw or fall asleep (Unconscious) for 2 rounds, waking if
   * damaged or if another creature uses an action to wake it".
   */
  const handOfGlory = (by: C, about: Omit<DecisionAbout, "feature">): void => {
    for (const h of holders("hand_of_glory", by)) {
      const { x, f } = h;
      if (x === by || tools.allied(x.id, by) || !within(x, by, 30)) continue;
      const near = e.combatants.filter(
        (t) =>
          t !== x && !tools.allied(x.id, t) && !tools.outOfFight(t) && within(x, t, SLEEP_FEET) && !t.away,
      );
      const awake = near.filter((t) => !tools.conditionsOf(t).has("unconscious"));
      if (!awake.length) continue;
      if (ask(h, about, awake.length > 1) === null) continue;
      for (const t of near) {
        const view = tools.guarded(x, t);
        // Creatures that don't sleep succeed on the save, as against Sleep Dust (D21).
        if (view.rules.includes("sleepless") || view.condition_immunities.includes("exhaustion")) {
          notes.push(message("charm.sleepless", { name: t.name, label: f.name }));
          continue;
        }
        if (charmSave(x, t, "wis", f.name, ["unconscious"]).success) continue;
        const ends = { at: "start" as const, of: x.id, count: 2, skip_current: false };
        give(x, t, "unconscious", f.name, ends, { ends_on: ["damage"], wakes: true });
      }
    }
  };
  /**
   * Evil-Eye Bead: "when a creature attacks her or her familiar, the attack roll has Disadvantage".
   * Witch Bottle: "when she makes a saving throw against an enemy's spell or effect, she has
   * Advantage on the save".
   */
  const before = (roll: RollToCome): BeforeReaction[] => {
    const roller = byId(roll.roller.id);
    if (!roller) return [];
    if (roll.kind === "attack") {
      const at = byId(roll.at?.id);
      if (!at) return [];
      return holders("evil_eye_bead", roller)
        .filter(({ x }) => (x === at || isFamiliar(x, at)) && !tools.allied(x.id, roller))
        .flatMap((h) =>
          entries(h, "disadvantage", () => beads.push({ by: h.x, attacker: roller.id })),
        );
    }
    const from = roll.kind === "save" ? tools.saving()?.by : undefined;
    if (!from || from === roller || tools.allied(roller.id, from)) return [];
    return holders("witch_bottle", from)
      .filter(({ x }) => x === roller)
      .flatMap((h) => entries(h, "advantage", () => bottles.push({ by: h.x, from })));
  };
  /** The two ways to use a charm before a roll; once one is taken, the other isn't asked about. */
  const entries = (
    { x, f, ways }: { x: C; f: FeatureActionLine; ways: Way[] },
    mode: "advantage" | "disadvantage",
    then: () => void,
  ): BeforeReaction[] => {
    let done = false;
    return ways.map((way) => ({
      by: tools.view(x.id),
      name: way === "fate" ? `${f.name} (no Reaction)` : f.name,
      mode,
      sign: 0 as const,
      die: null,
      bonus: 0,
      d20: null,
      gone: () => done || (way === "reaction" && !tools.hasReaction(x)),
      used: () => {
        done = true;
        pay(x, f, way);
        then();
      },
    }));
  };
  /**
   * Puppet Thread: "when an enemy within 60 ft makes an attack roll against her or an ally, the
   * attack misses, and the attacker must make a Wisdom saving throw or take 3d10 psychic damage".
   * It is asked once the roll is known to hit, as for the Hagstone (D19).
   */
  const thwarts = (
    attacker: Combatant,
    target: Combatant,
    total: number,
    sure = false,
  ): boolean | number => {
    const by = byId(attacker.id);
    const t = byId(target.id);
    if (!by || !t) return false;
    for (const h of holders("puppet_thread", by)) {
      const { x, f } = h;
      if (x === by || tools.allied(x.id, by) || !within(x, by, 60)) continue;
      if (x !== t && !tools.allied(x.id, t)) continue;
      const second = has(x, SECOND);
      const misses = !second || (!sure && total - THREAD < target.armor_class);
      const about = { moment: "attack_hits", by: by.id, target: t.id, total } as const;
      if (ask(h, about, misses) === null) continue;
      owed.push(() => {
        if (tools.outOfFight(by)) return;
        if (!charmSave(x, by, "wis", f.name).success) damage(x, by, "3d10", "psychic", f.name);
      });
      // Witch 2.0: "Subtract 10 from the roll, which can turn the hit into a miss."
      return second ? THREAD : true;
    }
    return false;
  };
  /**
   * Death Knock: "once per round, the first attack that hits the creature while it is Bloodied is a
   * Critical Hit".
   */
  const dooms = (_: Combatant, target: Combatant): boolean => {
    const t = byId(target.id);
    if (!t || !target.bloodied || target.hp <= 0 || t.knocked === e.round) return false;
    if (![...tools.conditionsOf(t)].some((id) => lookup(ctx.catalog.conditions, id)?.dooms))
      return false;
    t.knocked = e.round;
    notes.push(message("curse.dooms", { name: t.name }));
    return true;
  };
  /**
   * Witch's Ladder: "when an enemy succeeds on a saving throw against one of her spells, curses, or
   * brews, she can force it to reroll or treat the save as a failed save instead". "The Ladder can't
   * undo a success from Legendary Resistance, and the creature can use Legendary Resistance after
   * the Ladder makes it fail."
   */
  const undoes = (roller: Combatant, total: number): "fail" | "reroll" | null => {
    const t = byId(roller.id);
    const source = tools.saving();
    if (!t || !source || !["spell", "curse", "brew"].includes(source.what)) return null;
    const mine = source.what === "brew" ? brewerFor(e, ctx, source.by) : source.by;
    if (!mine || mine === t || tools.allied(mine.id, t)) return null;
    for (const h of holders("witchs_ladder", t)) {
      if (h.x !== mine) continue;
      const about = { moment: "save_succeeds", by: t.id, target: null, total } as const;
      const choices = [
        { id: "fail", label: "The save fails" },
        { id: "reroll", label: "It rolls again" },
      ].filter(({ id }) => id === "reroll" || !has(h.x, SECOND));
      const picked = ask(h, about, true, choices);
      if (picked === "fail" || picked === "reroll") return picked;
    }
    return null;
  };
  /**
   * Wishbone: "when she or an ally she can see within 60 ft fails a saving throw, it succeeds
   * instead".
   */
  const rescues = (roller: Combatant, total: number): string | null => {
    const t = byId(roller.id);
    if (!t) return null;
    const from = tools.saving()?.by ?? null;
    for (const h of holders("wishbone", from && from !== t ? from : null)) {
      const { x } = h;
      if (x !== t && (!tools.allied(x.id, t) || !within(x, t, 60) || !tools.canSee(x, t))) continue;
      const about = { moment: "save_fails", by: t.id, target: t.id, total } as const;
      if (ask(h, about, true) !== null) return "Wishbone";
    }
    return null;
  };
  /** Witch Bottle: "if she succeeds, the source takes 2d8 psychic damage". */
  const saved = (roller: Combatant, success: boolean): void => {
    for (const { by, from } of bottles.filter((b) => b.by.id === roller.id)) {
      if (success) owed.push(() => damage(by, from, "2d8", "psychic", "Witch Bottle"));
    }
    bottles = bottles.filter((b) => b.by.id !== roller.id);
  };

  // --- damage ---------------------------------------------------------------------------------

  /**
   * Straw Double: "when she would take damage, a straw figure takes it for her. She takes none of
   * that damage, teleports up to 60 ft to an unoccupied space she can see, and is Invisible until the
   * start of her next turn." Whether it took the damage.
   */
  const strawDouble = (t: C, amount: number, by: C | null): boolean => {
    if (amount <= 0) return false;
    const h = holders("straw_double", by && by !== t ? by : null).find(({ x }) => x === t);
    if (!h) return false;
    const { hp, temp_hp, max_hp } = tools.view(t.id);
    const about = { moment: "damage", by: by?.id ?? null, target: t.id, total: amount } as const;
    if (ask(h, about, amount >= hp + temp_hp || amount * 3 >= max_hp) === null) return false;
    const free = tools.places(t, 60);
    if (free.length) {
      // Without anyone to ask: as far from the enemies as it gets.
      const foes = e.combatants.filter((y) => !tools.allied(t.id, y) && y !== t && !tools.outOfFight(y));
      const room = ({ x, y }: GridPoint) =>
        Math.min(
          99,
          ...foes.flatMap(({ position: p }) => (p ? [Math.max(Math.abs(p.x - x), Math.abs(p.y - y))] : [])),
        );
      const sorted = [...free].sort((a, b) => room(b) - room(a));
      const options = sorted.map(({ x, y }) => ({ id: `${x},${y}`, label: `${x},${y}` }));
      const question = message("decision.straw_double", { name: t.name });
      const picked = tools.pick(decision("returns", tools.view(t.id), question, true, { options }));
      const to = free.find(({ x, y }) => `${x},${y}` === picked) ?? sorted[0];
      const from = t.position && { ...t.position, altitude: t.altitude };
      if (to) tools.putAt(t, { ...to, altitude: t.altitude });
      if (to && from) {
        const at = { ...to, altitude: t.altitude };
        rng.note?.({ kind: "teleports", by: t.id, dice: [], from, to: at, why: h.f.name });
      }
    }
    give(t, t, "invisible", h.f.name, next("start", t));
    return true;
  };
  /**
   * Corn Dolly: "when she or an ally she can see within 60 ft takes damage while at or below half hit
   * points, the target drops to no lower than 1 hit point if that damage would reduce it to 0 hit
   * points before the start of her next turn, and the dolly is consumed". Returns what ends it
   * after this damage, when the setting says that it is only for that.
   */
  const cornDolly = (t: C, amount: number, by: C | null): (() => void) | null => {
    const { hp, temp_hp, max_hp, bloodied } = tools.view(t.id);
    const low = tools.settings.charms_hurt === "after" ? hp + temp_hp - amount <= max_hp / 2 : bloodied;
    if (amount <= 0 || hp <= 0 || !low) return null;
    if (e.marks.some((m) => m.on === t.id && m.modifier?.wards)) return null;
    for (const h of holders("corn_dolly", by && by !== t ? by : null)) {
      const { x, f } = h;
      // In Witch 2.0 it answers only what would take someone to 0 Hit Points (`dollyHolds`).
      if (has(x, SECOND)) continue;
      if (x !== t && (!tools.allied(x.id, t) || !within(x, t, 60) || !tools.canSee(x, t))) continue;
      const about = { moment: "damage", by: by?.id ?? null, target: t.id, total: amount } as const;
      if (ask(h, about, amount >= hp + temp_hp) === null) continue;
      const modifier = ModifierSchema.parse({ wards: true, keeps_warding: true });
      tools.addModifiers(t, x.id, f.name, [{ modifier, ends: next("start", x) }], false);
      if (tools.settings.corn_dolly !== "damage") return null;
      return () => {
        e.marks = e.marks.filter((m) => !(m.on === t.id && m.by === x.id && m.label === f.name));
      };
    }
    return null;
  };
  /**
   * The Corn Dolly of Witch 2.0: "When damage would reduce you or an ally you can see within 60 feet to 0
   * Hit Points. That creature drops to 1 Hit Point instead." Returns what ends it after this damage.
   */
  const dollyHolds = (t: C, amount: number, by: C | null): (() => void) | null => {
    for (const h of holders("corn_dolly", by && by !== t ? by : null)) {
      const { x, f } = h;
      if (!has(x, SECOND)) continue;
      if (x !== t && (!tools.allied(x.id, t) || !within(x, t, 60) || !tools.canSee(x, t))) continue;
      const total = Math.max(amount, tools.view(t.id).hp);
      const about = { moment: "damage", by: by?.id ?? null, target: t.id, total } as const;
      if (ask(h, about, true) === null) continue;
      const modifier = ModifierSchema.parse({ wards: true, keeps_warding: true });
      tools.addModifiers(t, x.id, f.name, [{ modifier, ends: next("start", x) }], false);
      return () => {
        e.marks = e.marks.filter((m) => !(m.on === t.id && m.by === x.id && m.label === f.name));
      };
    }
    return null;
  };
  /** Who has been asked about a Rekindling for this damage already. */
  const kindled = new Set<string>();
  /** She, and her familiar within 100 feet, regain all their Hit Points. */
  const rekindles = (x: C, label: string): void => {
    const pet = familiarOf(x);
    for (const y of [x, ...(pet && !tools.outOfFight(pet) && within(x, pet, 100) ? [pet] : [])]) {
      const view = tools.view(y.id);
      // Witch 2.0: "You regain Hit Points equal to four times your witch level".
      const most = has(x, SECOND) ? 4 * witchLevel(ctx, x) : view.max_hp;
      const amount = Math.min(most, view.max_hp - view.hp);
      if (amount <= 0) continue;
      becauseOf(rng, x.id, label, () => tools.mends(y, amount));
      notes.push(message("feature.heals", { name: y.name, amount }));
    }
  };
  /**
   * Rekindling: "when she or her familiar takes damage while below one-quarter of its hit point
   * maximum, she regains all her hit points, and her familiar within 100 ft also regains all its hit
   * points". Told of the damage as it is taken, and asked about once it is over.
   */
  const rekindling = (t: C, had: number, by: C | null): void => {
    if (kindled.delete(t.id)) return;
    const { hp, max_hp } = tools.view(t.id);
    const low = (tools.settings.charms_hurt === "after" ? hp : had) < max_hp / 4;
    if (!low || e.round === 0) return;
    owed.push(() => {
      for (const h of holders("rekindling", by && by !== t ? by : null)) {
        const { x } = h;
        if (x !== t && !isFamiliar(x, t)) continue;
        const own = tools.view(x.id);
        const about = { moment: "damage", by: by?.id ?? null, target: t.id } as const;
        if (ask(h, about, own.hp < own.max_hp / 2) === null) continue;
        rekindles(x, h.f.name);
      }
    });
  };
  /**
   * "This works even if the damage would reduce either of them to 0 hit points" (Allen, 27 December
   * 2026). Asked once it is known that the `amount` that gets through takes `t` to 0. The damage then
   * leaves it with 1 Hit Point until what this returns gives back the rest. Whoever would get nothing back isn't saved: a familiar too far away.
   */
  const lastEmber = (t: C, amount: number, by: C | null): (() => void) | null => {
    const { hp, max_hp } = tools.view(t.id);
    if (tools.settings.charms_hurt !== "after" && hp >= max_hp / 4) return null;
    for (const h of holders("rekindling", by && by !== t ? by : null)) {
      const { x, f } = h;
      if (x !== t && (!isFamiliar(x, t) || !within(x, t, 100))) continue;
      kindled.add(t.id);
      const about = { moment: "damage", by: by?.id ?? null, target: t.id, total: amount } as const;
      if (ask(h, about, true) === null) continue;
      const modifier = ModifierSchema.parse({ wards: true, keeps_warding: true });
      tools.addModifiers(t, x.id, f.name, [{ modifier, ends: next("start", x) }], false);
      return () => {
        e.marks = e.marks.filter((m) => !(m.on === t.id && m.by === x.id && m.label === f.name));
        rekindles(x, f.name);
      };
    }
    return null;
  };
  /**
   * Witch's Brand: "the first time on each turn the creature takes damage from anyone, it takes extra
   * necrotic damage equal to her proficiency bonus". Harsher Curses (P36): "twice PB the first time it
   * triggers each round, and PB each time after that".
   */
  const brand = (t: C): { amount: number; type: string } | null => {
    const now = `${e.round}:${e.turn}`;
    if (t.branded_on === now) return null;
    const second = (id: string | null | undefined) => {
      const x = byId(id);
      return x !== undefined && has(x, SECOND);
    };
    const by = e.effects.find(
      (x) => x.target === t.id && lookup(ctx.catalog.conditions, x.condition)?.branded,
    );
    const witch = byId(by?.source);
    if (!witch) return null;
    const first = !t.branded_on?.startsWith(`${e.round}:`);
    // Witch 2.0: "Once per round ... twice your Proficiency Bonus".
    if (!first && second(by?.source)) return null;
    t.branded_on = now;
    const pb = witch.character === null ? 2 : tools.sheetOf(witch).proficiency_bonus;
    const amount = (first && has(witch, "harsher_curses")) || second(by?.source) ? 2 * pb : pb;
    notes.push(message("curse.brands", { name: t.name, amount }));
    return { amount, type: "necrotic" };
  };

  // --- spells and Legendary Actions -----------------------------------------------------------

  /**
   * Broken Mirror: "when an enemy within 60 ft casts a spell of 7th level or lower that targets only
   * her or only one ally she can see, the spell doesn't affect that target. It affects the caster
   * instead, using the caster's own save DC and attack bonus."
   */
  const mirrored = (c: C, spell: SpellDef, targets: readonly C[], level: number): boolean => {
    const t = targets[0];
    if (!t || t === c || level > 7 || targets.some((x) => x !== t)) return false;
    for (const h of holders("broken_mirror", c)) {
      const { x } = h;
      if (x === c || tools.allied(x.id, c) || !within(x, c, 60)) continue;
      if (x !== t && (!tools.allied(x.id, t) || !tools.canSee(x, t))) continue;
      const about = { moment: "spell_cast", by: c.id, target: t.id } as const;
      if (ask(h, about, true) === null) continue;
      notes.push(message("charm.mirrored", { name: c.name, spell: spell.name }));
      return true;
    }
    return false;
  };
  /** An enemy cast a spell: the Hand of Glory. */
  const cast = (c: C): void => {
    if (e.round === 0) return;
    owed.push(() => handOfGlory(c, { moment: "spell_cast", by: c.id, target: null }));
  };
  /**
   * Coffin Nail: "when an enemy she can see within 60 ft takes a Legendary Action, that action has no
   * effect. The enemy makes a Charisma save, and on a failure it can't take Legendary Actions or
   * reactions until the end of its next turn." Whether it has no effect.
   */
  const coffinNail = (c: C): boolean => {
    for (const h of holders("coffin_nail", c)) {
      const { x, f } = h;
      if (x === c || tools.allied(x.id, c) || !within(x, c, 60) || !tools.canSee(x, c)) continue;
      if (ask(h, { moment: "legendary_action", by: c.id, target: null }, true) === null) continue;
      if (!charmSave(x, c, "cha", f.name).success) {
        const modifier = ModifierSchema.parse({ no_reactions: true, no_legendary: true });
        tools.addModifiers(c, x.id, f.name, [{ modifier, ends: next("end", c) }], false);
      }
      return true;
    }
    return false;
  };
  /**
   * Iron Nail: "when a fey, fiend, or undead moves into her reach (5 ft), it takes 3d8 piercing damage
   * and its speed becomes 0 until the start of its next turn". Used as a feature, like the Knotted
   * Cord, so it is paid for already.
   */
  const ironNail = (x: C, t: C, label: string): void => {
    damage(x, t, "3d8", "piercing", label);
    give(x, t, "knotted", label, next("start", t));
  };

  // --- the familiar ---------------------------------------------------------------------------

  /**
   * One Shadow: "While it is within 1 mile of her, she can measure a curse's range from the familiar,
   * and either of them can be the one who sees the target." The familiar, when it can stand in.
   */
  const shadowOf = (x: C): C | null => {
    if (x.character === null || !tools.sheetOf(x).rules.includes("one_shadow")) return null;
    const pet = familiarOf(x);
    return pet && !tools.outOfFight(pet) && !pet.away ? pet : null;
  };
  /**
   * "Once per long rest she can call it back as a bonus action, even in combat; it appears within 5 ft
   * of her with full hit points." Returns `null`, or why it can't come.
   */
  const recall = (x: C): Message | null => {
    const pet = familiarOf(x);
    if (!pet) return message("refusal.no_familiar", { name: x.name });
    const at = x.position && tools.places({ ...pet, position: x.position, altitude: x.altitude }, 5, false)[0];
    if (x.position && !at) return message("refusal.no_room", { name: pet.name });
    pet.defeated = false;
    delete pet.died;
    pet.conditions = [];
    e.effects = e.effects.filter((f) => f.target !== pet.id);
    delete pet.away;
    pet.hp = tools.view(pet.id).max_hp;
    if (at) {
      pet.altitude = 0;
      tools.putAt(pet, { ...at, altitude: 0 });
    }
    notes.push(message("familiar.recalled", { name: x.name, familiar: pet.name }));
    return null;
  };

  return {
    before,
    thwarts,
    dooms,
    attacked,
    undoes,
    rescues,
    saved,
    strawDouble,
    cornDolly,
    rekindling,
    lastEmber,
    dollyHolds,
    /** Witch 2.0: the first turn under a Festering Hex hurts without a save. Whether that is so here. */
    festersFirst: (t: C, effect: EncounterEffect): boolean => {
      const by = byId(effect.source);
      if (!by || !effect.festers || !effect.repeat_save?.too_soon || !has(by, SECOND)) return false;
      fester(t, effect);
      return true;
    },
    commands,
    laid,
    brand,
    baleful,
    fester,
    landed,
    dies,
    mirrored,
    cast,
    coffinNail,
    ironNail,
    shadowOf,
    recall,
    /** Does what is owed, and what that brings about in its turn. */
    settle: (): boolean => {
      let any = false;
      // Whoever died of something other than damage.
      for (const c of e.combatants) dies(c, atFirst.get(c.id));
      for (let next = owed.shift(); next; next = owed.shift()) {
        next();
        any = true;
      }
      // Nothing is left to concentrate on once whoever carried her curses is dead (the test rule).
      for (const y of [...e.effects]) {
        const t = y.held_by === CURSES ? byId(y.target) : null;
        if (!t || !isDead(t) || !e.effects.includes(y)) continue;
        tools.endEffect(y, message("why.target_down"));
        any = true;
      }
      return any;
    },
  };
}

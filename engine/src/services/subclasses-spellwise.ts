/**
 * The Spellwise, a Fighter subclass of Allen's own (our addition), from his approved text of 29
 * December 2026, as revised later that day: Study Opponent, the techniques that go with a hit, and the
 * Reactions to what an enemy does. None of it is magic. `subclasses.ts` calls these at the same moments as its own.
 */

import type { SpellDef } from "../models/content";
import { ModifierSchema } from "../models/content";
import type { EncounterCombatant, SpellMark } from "../models/encounter";
import { type DecisionOption, decision, type ModeReason, modeReason } from "../rules/combatant";
import { countsAgainst, type DamagePart } from "../rules/damage";
import type { AirPoint } from "../rules/grid";
import { message } from "../rules/messages";
import { becauseOf } from "../rules/rng";
import type { AttackLine, FeatureActionLine } from "../rules/sheet";
import { isArcane } from "./arcane";
import type { SubclassTools } from "./subclasses";
import type { SubclassKit } from "./subclasses-second";

type C = EncounterCombatant;

const STUDY = "Study Opponent";
const TECHNIQUES = "Spellwise Techniques";
const WARNING = "Forewarning";
const STRIKE = "Interrupting Strike";
const GUARD = "Guard";
const ANTICIPATE = "Anticipate";
/** It has used a technique this turn. */
const USED = "spellwise-technique";
const STRIKES = "interrupting-strike";
const EVADES = "evade";
/** The bonus to AC of Anticipate, and of Guard. */
const WARY = 2;
const PHYSICAL = ["bludgeoning", "piercing", "slashing"];

/** A spell as it is being cast, for whoever can react to that. */
export interface Casting {
  readonly spell: SpellDef;
  readonly level: number;
  readonly components: string;
  /** The stat block's action that it is part of. */
  readonly action?: string;
  /** Whom it is about to affect, once its targets and its area are declared. */
  readonly aims: readonly string[];
  /** Whether it would still affect `t` from where that stands now. */
  still(t: C): boolean;
  /** Refuses the action if the spell isn't allowed at all, before anyone is asked about it. */
  allowed(): void;
}

export interface SpellwiseTools {
  /** Where `t` could go on foot with this much movement, without a map nowhere. */
  within(t: C, feet: number): AirPoint[];
  /**
   * Moves it there, step by step. Nobody gets an Opportunity Attack. `along`: for something else than
   * Evade. `forced`: not by its own movement, action, Bonus Action or Reaction.
   */
  walksTo(
    t: C,
    to: AirPoint,
    feet: number,
    along?: { why: string; path?: readonly AirPoint[]; forced?: boolean },
  ): void;
}

export function spellwiseSubclass(tools: SubclassTools & SpellwiseTools, kit: SubclassKit) {
  const { e, rng } = tools;
  const { knows, apart, up, friends, listed, ask, says, until, fails } = kit;

  const find = (id: string): C | undefined => e.combatants.find((x) => x.id === id);
  const studiedBy = (c: C): SpellMark[] =>
    e.marks.filter((m) => m.kind === "studied" && m.by === c.id);
  const hasStudied = (c: C, t: C): boolean => studiedBy(c).some((m) => m.on === t.id);
  const cunning = (c: C): number => tools.view(c.id).modifiers.int;
  const drop = (gone: readonly SpellMark[]): void => {
    e.marks = e.marks.filter((m) => !gone.includes(m));
  };

  /** One opponent at a time, or two with Complete Mastery: a new one takes the place of another. */
  const study = (c: C, t: C): void => {
    drop(studiedBy(c).filter((m) => !e.combatants.some((x) => x.id === m.on && up(x))));
    const had = studiedBy(c);
    const most = knows(c, "complete_mastery") ? 2 : 1;
    if (had.length >= most) {
      const all = had.flatMap((m) => find(m.on) ?? []);
      const picked = most > 1 ? ask(c, "Stop studying", null, true, listed(all)) : null;
      drop([had.find((m) => m.on === picked) ?? (had[0] as SpellMark)]);
    }
    e.marks.push({ kind: "studied", label: STUDY, by: c.id, on: t.id, ends: null, damage: null });
  };

  const feature = (c: C, t: C, f: FeatureActionLine): boolean => {
    if (f.subclass !== "study_opponent") return false;
    if (hasStudied(c, t)) tools.fail(message("refusal.studied", { name: c.name, target: t.name }));
    study(c, t);
    return true;
  };

  /** "When you roll Initiative": one creature that it sees, or two with Complete Mastery. */
  const studiesAtOnce = (c: C): void => {
    if (!up(c) || !knows(c, "spellwise_techniques")) return;
    if (tools.conditionsOf(c).has("incapacitated")) return;
    const most = knows(c, "complete_mastery") ? 2 : 1;
    while (studiedBy(c).length < most) {
      const near = e.combatants.filter(
        (t) =>
          t !== c &&
          up(t) &&
          !tools.allied(t.id, c) &&
          !hasStudied(c, t) &&
          apart(c, t) <= 60 &&
          tools.sees(c, t),
      );
      near.sort((a, b) => apart(c, a) - apart(c, b));
      const picked = near.length
        ? ask(c, STUDY, null, true, listed(near), "initiative_declared")
        : null;
      const t = near.find(({ id }) => id === picked);
      if (!t) return;
      says(c, STUDY, t);
      study(c, t);
    }
  };

  /** "Until you … gain the Unconscious condition". */
  const settle = (): void => {
    drop(
      e.marks.filter((m) => {
        const by = m.kind === "studied" ? find(m.by) : undefined;
        return !!by && (tools.isDead(by) || tools.conditionsOf(by).has("unconscious"));
      }),
    );
  };

  // --- the techniques --------------------------------------------------------------------------
  /**
   * Unhindered Strikes: whether the attack ignores what spells add to the AC of `t`, a Shield in
   * response too, and its Resistance to the weapon's damage.
   */
  const unhindered = (c: C, t: C, line: AttackLine | undefined): boolean =>
    !!line?.weapon && knows(c, "unraveling_technique") && hasStudied(c, t);
  /** Exploit: "1d4 … 1d6 at Fighter level 10 and 1d8 at Fighter level 18". */
  const exploit = (c: C): string => {
    if (knows(c, "complete_mastery")) return "1d8";
    return knows(c, "interrupting_strike") ? "1d6" : "1d4";
  };

  /** What the attack `line` of `c` brings once it hits. */
  const attack = (c: C, aim: () => C, line: AttackLine | undefined) => {
    const able = e.round > 0 && !!line?.weapon && knows(c, "spellwise_techniques");
    const more = able && knows(c, "unraveling_technique");
    const most = able && knows(c, "complete_mastery") ? 2 : 1;
    const can = (): boolean => able && !c.features_used.includes(USED) && hasStudied(c, aim());

    const apply = (t: C, id: string): DamagePart[] => {
      const int = Math.max(1, cunning(c));
      if (id.startsWith("exploit")) {
        const type = id.split(":")[1] ?? line?.damage_type ?? "none";
        return [{ dice: exploit(c), bonus: int, type, from: "Exploit" }];
      }
      const ends = until(c, "start");
      if (id === "disrupt") {
        const how = { concentration_saves: "disadvantage", concentration_dc: int, once: true };
        tools.addModifiers(
          t,
          c.id,
          "Disrupt",
          [{ modifier: ModifierSchema.parse(how), ends }],
          false,
        );
      }
      if (id === "stagger") {
        const modifier = ModifierSchema.parse({ no_reactions: true });
        tools.addModifiers(t, c.id, "Stagger", [{ modifier, ends }], false);
      }
      if (id === "anticipate" || id === "expose") {
        const label = id === "expose" ? "Expose" : ANTICIPATE;
        drop(e.marks.filter((m) => m.by === c.id && m.on === t.id && m.label === label));
        const mark = { label, by: c.id, on: t.id, ends, damage: null };
        if (id === "anticipate") e.marks.push({ kind: "anticipated", ...mark });
        // "The next two attack rolls": each uses up one.
        else
          for (let i = 0; i < 2; i++)
            e.marks.push({ kind: "advantage_against", ...mark, others: true, allies: true });
      }
      return [];
    };

    const on_hit = (known: { expects?: number }): DamagePart[] => {
      if (!can()) return [];
      const t = aim();
      const parts: DamagePart[] = [];
      // "If the weapon deals more than one type, choose one of them."
      const kind = tools.typeOf(t) ?? "";
      const magic = (line?.damage_parts ?? []).filter((p) => p.extra && !p.when);
      const others = magic.filter((p) => countsAgainst(p, kind, false)).map(({ type }) => type);
      const types = [...new Set(others)].filter((type) => type !== line?.damage_type);
      const all: [string, string, boolean][] = [
        ["disrupt", "Disrupt", !!tools.concentrationOf(t)],
        ["exploit", types.length ? `Exploit (${line?.damage_type})` : "Exploit", true],
        ...types.map((type): [string, string, boolean] => [
          `exploit:${type}`,
          `Exploit (${type})`,
          true,
        ]),
        ["anticipate", ANTICIPATE, true],
      ];
      if (more) all.push(["expose", "Expose", friends(c).length > 0], ["stagger", "Stagger", true]);
      const order = [...all.filter(([, , fits]) => fits), ...all.filter(([, , fits]) => !fits)];
      const chosen: string[] = [];
      while (chosen.length < most) {
        const ways = order.filter(([id]) => !chosen.includes(id.split(":")[0] ?? id));
        const options = ways.map(([id, label]) => ({ id, label }));
        const picked = ask(c, TECHNIQUES, t, true, options, "attack_hits", known);
        const way = ways.find(([id]) => id === picked);
        if (!way) break;
        if (!chosen.length) c.features_used.push(USED);
        chosen.push(way[0].split(":")[0] ?? way[0]);
        says(c, way[1], t);
        parts.push(...apply(t, way[0]));
      }
      return parts;
    };
    /** Whether the weapon's own damage of this type ignores Resistance. */
    const penetrates = (type?: string | null): boolean =>
      PHYSICAL.includes(type ?? "") && unhindered(c, aim(), line);
    return { on_hit, penetrates };
  };

  /** Anticipate: what `t` adds to its AC against an attack by `c`. */
  const wary = (c: C, t: C): number =>
    e.marks.some((m) => m.kind === "anticipated" && m.by === t.id && m.on === c.id) ? WARY : 0;

  // --- while someone casts a spell --------------------------------------------------------------
  /** What is left of a limited use, and its key. */
  const poolOf = (c: C, use: string) => {
    const found = tools.sheetOf(c)?.play.uses.find((u) => u.key.endsWith(`:${use}`));
    return found && found.spent < found.max ? found : undefined;
  };
  /** Whether it can go on casting. */
  const casting = (c: C): boolean => up(c) && !tools.conditionsOf(c).has("incapacitated");
  /** The spells that someone braced for, until the first save against them. */
  const braced: { on: string; by: string; spell: string }[] = [];
  const saveModes = (c: C, t: C, spell: SpellDef): ModeReason[] => {
    const i = braced.findIndex((x) => x.on === t.id && x.by === c.id && x.spell === spell.id);
    if (i < 0) return [];
    braced.splice(i, 1);
    return [modeReason("advantage", message("reason.lasting", { name: t.name, label: WARNING }))];
  };

  /** Whoever `x` can warn: another creature within 30 feet that hears it. */
  const warnable = (x: C): C[] =>
    friends(x).filter(
      (t) => apart(x, t) <= 30 && tools.canHear(x, t) && !tools.conditionsOf(t).has("unconscious"),
    );
  /**
   * The ones who can warn somebody about `c`, which they have studied and "perceive": they see it, or
   * they hear it while it isn't hidden.
   */
  const watchers = (c: C): C[] =>
    tools
      .inTurnOrder()
      .filter(
        (x) =>
          x !== c &&
          up(x) &&
          !tools.allied(x.id, c) &&
          knows(x, "forewarning") &&
          hasStudied(x, c) &&
          tools.hasReaction(x) &&
          (tools.sees(x, c) || (c.hidden === null && tools.canHear(c, x))),
      );
  const reacts = (x: C, c: C, what: string): void => {
    x.used.reaction = true;
    rng.note?.({ kind: "reacts", by: x.id, target: c.id, dice: [], why: what });
    says(x, what, c);
  };
  /** Guard: what a warning adds to the AC of `t` against the attack roll that `c` is about to make. */
  const callsOut = (c: C, t: C, allowed: () => void): number => {
    if (e.round === 0) return 0;
    for (const x of watchers(c)) {
      if (!warnable(x).includes(t)) continue;
      allowed();
      const about = { moment: "attack_declared", by: c.id, target: t.id, feature: GUARD } as const;
      const names = { name: x.name, feature: GUARD, target: `${c.name}, ${t.name}` };
      const options = [{ id: "guard", label: GUARD }];
      const question = message("decision.feature", names);
      const how = { about, options };
      if (!tools.pick(decision("feature_choice", tools.view(x.id), question, true, how))) continue;
      reacts(x, c, GUARD);
      return WARY;
    }
    return 0;
  };
  /** Brace against an ability of `c` that isn't a spell: whom somebody warned of it. */
  const warnsOf = (c: C, name: string, targets: readonly C[], allowed: () => void): string[] => {
    const ready: string[] = [];
    for (const x of watchers(c)) {
      const near = warnable(x).filter((t) => targets.includes(t) && !ready.includes(t.id));
      if (!near.length) continue;
      allowed();
      const aims = targets.map(({ id }) => id);
      const about = { moment: "save_declared", by: c.id, target: null, feature: WARNING } as const;
      const names = { name: x.name, feature: WARNING, target: `${c.name}, ${name}` };
      const options = near.map((t) => ({ id: `warn:${t.id}`, label: `${WARNING}: ${t.name}` }));
      const how = { about: { ...about, aims }, options };
      const question = message("decision.feature", names);
      const picked = tools.pick(decision("feature_choice", tools.view(x.id), question, true, how));
      const t = near.find(({ id }) => `warn:${id}` === picked);
      if (!t) continue;
      reacts(x, c, WARNING);
      says(t, "Brace");
      ready.push(t.id);
    }
    return ready;
  };

  const asks = (
    x: C,
    c: C,
    what: string,
    how: Casting,
    options: readonly DecisionOption[],
    wise: boolean,
  ): string | null => {
    const { spell, level, aims } = how;
    // What it could react with, so that "use Reaction" says which.
    const kinds = [STRIKE, WARNING, STUDY].filter((kind) =>
      options.some(({ label }) => label.startsWith(kind)),
    );
    const feature = what === "Reaction" ? `${what}: ${kinds.join(" or ")}` : what;
    const names = { name: x.name, feature, target: `${c.name}, ${spell.name}` };
    const about = {
      moment: "spell_cast",
      by: c.id,
      target: null,
      feature: what,
      spell: spell.id,
      level,
      aims,
    } as const;
    const question = message("decision.feature", names);
    return tools.pick(
      decision("feature_choice", tools.view(x.id), question, wise, { about, options }),
    );
  };

  /** Forewarning: the one who was warned braces for the spell, or gets out of its way. */
  const warned = (x: C, t: C, c: C, how: Casting): void => {
    const feet = Math.floor(tools.walks(t) / 2);
    // "Your warnings can grant Evade a number of times equal to your Intelligence modifier".
    const pool = poolOf(x, EVADES);
    const free = pool && tools.hasReaction(t) && feet >= 5 ? tools.within(t, feet) : [];
    const was = { position: t.position, altitude: t.altitude };
    const places = free.map((at) => {
      t.position = { x: at.x, y: at.y };
      t.altitude = at.altitude ?? 0;
      return { at, out: !how.still(t) };
    });
    t.position = was.position;
    t.altitude = was.altitude;
    const hit = how.aims.includes(t.id);
    const idOf = ({ at, out }: { at: AirPoint; out: boolean }): string =>
      `${hit && out ? "out" : "to"}:${at.x},${at.y}`;
    // Those out of its way first, the nearest of them before the others.
    places.sort((a, b) => Number(b.out) - Number(a.out));
    const options = [
      { id: "brace", label: "Brace" },
      ...places.map((one) => ({ id: idOf(one), label: `Evade to ${one.at.x},${one.at.y}` })),
    ];
    const picked = asks(t, c, WARNING, how, options, hit);
    if (picked === "brace") {
      braced.push({ on: t.id, by: c.id, spell: how.spell.id });
      says(t, "Brace");
      return;
    }
    const place = places.find((one) => idOf(one) === picked);
    if (!place || !pool) return;
    tools.play(x, { type: "use", key: pool.key });
    t.used.reaction = true;
    says(t, "Evade");
    tools.walksTo(t, place.at, feet);
  };

  /** Interrupting Strike with this weapon: whether the spell comes to nothing. */
  const interrupts = (x: C, c: C, line: AttackLine, how: Casting): boolean => {
    const hit = becauseOf(rng, x.id, line.name, () => tools.strikes(x, c, line, []));
    // The attack alone has put an end to it: that takes no use.
    if (!casting(c)) return true;
    if (!hit) return false;
    // "If it isn't [arcane], your attack resolves normally, the spell isn't interrupted, and you
    // don't expend a use." Nobody is told why the spell goes on.
    if (!isArcane(tools, c, how)) return false;
    const { proficiency_bonus: bonus } = tools.view(x.id);
    if (!fails(x, c, "con", 8 + bonus + cunning(x), STRIKE)) return false;
    const pool = poolOf(x, STRIKES);
    if (pool) tools.play(x, { type: "use", key: pool.key });
    return true;
  };

  /** What the enemies of `c` do about a spell while it casts it. True when it has no effect. */
  const reactTo = (c: C, how: Casting): boolean => {
    for (const x of tools.inTurnOrder()) {
      if (x === c || !up(x) || tools.allied(x.id, c) || !knows(x, "spellwise_techniques")) continue;
      if (!tools.hasReaction(x)) continue;
      const sees = tools.sees(x, c);
      if (!sees && !(/\bV\b/.test(how.components) && tools.canHear(c, x))) continue;
      const known = hasStudied(x, c);
      const pool = known && knows(x, "interrupting_strike") ? poolOf(x, STRIKES) : undefined;
      const lines = pool ? kit.attacksAt(x, c, true).filter((line) => line.weapon) : [];
      const near = known && knows(x, "forewarning") ? warnable(x) : [];
      near.sort((a, b) => Number(how.aims.includes(b.id)) - Number(how.aims.includes(a.id)));
      const options = [
        ...lines.map(({ name }) => ({ id: `strike:${name}`, label: `${STRIKE}: ${name}` })),
        ...near.map((t) => ({ id: `warn:${t.id}`, label: `${WARNING}: ${t.name}` })),
        ...(!known && sees && apart(x, c) <= 60 ? [{ id: "study", label: STUDY }] : []),
      ];
      if (!options.length) continue;
      how.allowed();
      const wise =
        lines.length > 0 ||
        near.some((t) => how.aims.includes(t.id)) ||
        (!known && !studiedBy(x).length);
      const picked = asks(x, c, "Reaction", how, options, wise);
      if (!picked) continue;
      const does = picked === "study" ? STUDY : picked.startsWith("warn:") ? WARNING : STRIKE;
      reacts(x, c, does);
      if (does === STUDY) study(x, c);
      if (does === WARNING) {
        const t = near.find(({ id }) => `warn:${id}` === picked);
        if (t) warned(x, t, c, how);
      }
      const line = lines.find(({ name }) => `strike:${name}` === picked);
      if (line && interrupts(x, c, line, how)) return true;
    }
    return false;
  };

  return {
    attack,
    callsOut,
    feature,
    reactTo,
    saveModes,
    settle,
    studiesAtOnce,
    unhindered,
    warnsOf,
    wary,
    /** Arcane Education: it knows any spell that it sees or hears someone cast, and its level. */
    tellsSpells: (c: C): boolean => knows(c, "arcane_education"),
  };
}

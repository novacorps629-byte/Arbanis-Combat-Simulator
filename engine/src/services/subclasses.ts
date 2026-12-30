/**
 * What subclasses outside the SRD do in a fight (P50 to P53, our addition), from the sheets that
 * Allen checked against the 2024 Player's Handbook: Battle Master, Gloom Stalker, Oath of
 * Vengeance, Path of the Zealot and College of Valor, with the next eight in `subclasses-second.ts`. Like `monsterEffects`, `subclassFeatures`
 * gets the encounter's own tools from `applyEncounterAction`.
 */

import type { Ability, FeatureRule, SpellDef } from "../models/content";
import { ModifierSchema } from "../models/content";
import type { EffectEnd, EncounterCombatant, SongVerse, SpellMark } from "../models/encounter";
import type { Message } from "../models/messages";
import type { GridPoint } from "../rules/areas";
import {
  type AttackResult,
  type Decision,
  type DecisionAbout,
  decision,
  type ModeReason,
  modeReason,
  type ParryReaction,
  rollSavingThrow,
} from "../rules/combatant";
import { type DamageInstance, type DamagePart, type Defenses, rollDamage } from "../rules/damage";
import type { AirPoint } from "../rules/grid";
import { message } from "../rules/messages";
import { averageDamage } from "../rules/odds";
import { type AttackLine, type FeatureActionLine, isUnarmed } from "../rules/sheet";
import type { HighestTools } from "./highest-spells";
import type { computePlaySheet } from "./play";
import { bloodHawkSubclass } from "./subclasses-blood-hawk";
import { type CantTools, cantSubclass } from "./subclasses-cant";
import { duplicitySubclass } from "./subclasses-duplicity";
import { type FallenSpireTools, fallenSpireSubclass } from "./subclasses-fallen-spire";
import { fifthSubclasses } from "./subclasses-fifth";
import { type FirstSongTools, firstSongSubclass } from "./subclasses-first-song";
import { fourthSubclasses } from "./subclasses-fourth";
import { type InkedDebtTools, inkedDebtSubclass } from "./subclasses-inked-debt";
import { type InquisitorTools, inquisitorSubclass } from "./subclasses-inquisitor";
import { type LampTools, lampbearerSubclass } from "./subclasses-lampbearer";
import { type LedgerTools, ledgerSubclass } from "./subclasses-ledger";
import { type Harm, mirageSubclass } from "./subclasses-mirage";
import { secondSubclasses } from "./subclasses-second";
import { sorcererSubclasses } from "./subclasses-sorcerers";
import { type SpellwiseTools, spellwiseSubclass } from "./subclasses-spellwise";
import { type StillhandTools, stillhandSubclass } from "./subclasses-stillhand";
import { thirdSubclasses } from "./subclasses-third";
import { wardingSubclasses } from "./subclasses-wards";
import { type WildNightTools, wildNightSubclass } from "./subclasses-wild-night";
import { type WyrmguardTools, wyrmguardSubclass } from "./subclasses-wyrmguard";
import { wildMagic } from "./wild-magic";

type C = EncounterCombatant;
type Sheet = ReturnType<typeof computePlaySheet>;
type Option = { id: string; label: string };

/** What else is known when a feature is asked about. */
export type AskedAbout = Omit<DecisionAbout, "moment" | "by" | "target" | "feature">;

export interface SubclassTools
  extends HighestTools,
    SpellwiseTools,
    InquisitorTools,
    StillhandTools,
    InkedDebtTools,
    CantTools,
    FallenSpireTools,
    FirstSongTools,
    LampTools,
    LedgerTools,
    WildNightTools,
    WyrmguardTools {
  /** A Bardic Inspiration die that was added to a roll is gone. */
  usedInspiration(c: C, rolled: number | null | undefined): void;
  /** Everyone, from the creature whose turn it is. */
  inTurnOrder(): C[];
  /** Whose spells the settings call arcane, and whose not. */
  readonly arcane: readonly string[];
  readonly notArcane: readonly string[];
  /** The id of the option picked, or `null` for no. */
  pick(d: Decision): string | null;
  sheetOf(c: C): Sheet | null;
  /**
   * An attack that is part of something else, by `c`, with more dice on a hit. True when it hits.
   * `sneak`: with Sneak Attack, if it has that and can use it here.
   */
  strikes(
    c: C,
    t: C,
    line: AttackLine,
    more: readonly DamagePart[],
    thrown?: boolean,
    sneak?: boolean,
  ): boolean;
  /** Whether it could make this attack from where it stands. */
  canStrike(c: C, t: C, line: AttackLine, thrown?: boolean): boolean;
  /** "When you take the Attack action": it starts one, or has taken one this turn. */
  startAttacking(c: C): void;
  walks(c: C): number;
  /** The squares of its Aura of Protection, while that works. */
  auraOf(c: C): ReadonlySet<string> | null;
  fail(why: Message): never;
  /** Whether it can see a creature, and one that would stand somewhere else. */
  sees(c: C, t: C): boolean;
  /** Whether `c` can see the space where `t` stands, whoever is in it. */
  seesSpace(c: C, t: C): boolean;
  seesAt(c: C, t: C, at: GridPoint): boolean;
  inShadow(c: C): boolean;
  checkTeleport(c: C, label: string, feet: number, to: AirPoint | undefined): void;
  /** The same for something that appears there, while `c` itself stays where it is. */
  checkPlace(c: C, label: string, feet: number, to: AirPoint | undefined): void;
  teleport(c: C, to: AirPoint, why?: string): void;
  /**
   * Where it picks to go with a teleport outside its own Bonus Action, such as Misty Step as a
   * Reaction: a free space it can see within `feet`. `null` if it stays, or can't. `spoken`: it takes
   * a word.
   */
  goesTo(c: C, label: string, feet: number, spoken: boolean): AirPoint | null;
  /** Whoever was sent away is back where it was, or as near as can be. */
  comesBack(c: C): void;
  isDead(c: C): boolean;
  revives(c: C, hp: number, label: string): void;
  /** Someone new on `c`'s side appears near it, until then. */
  visits(c: C, monster: string, label: string, ends: EffectEnd): void;
  /**
   * A spell without a slot, a component or Concentration, for its full duration. Without `targets`
   * its area is placed where it catches the most enemies and the fewest friends.
   */
  castWildly(
    c: C,
    spell: string,
    targets: readonly string[] | null,
    slot: number,
    form?: string,
  ): void;
}

/** What an attack has to do with it, for `attack`. */
export interface AttackFacts {
  readonly melee: boolean;
  readonly thrown: boolean;
  readonly opportunity: boolean;
  /** An attack of a Flurry of Blows. */
  readonly flurry: boolean;
  /** It moved at least 5 feet just before, and this is an attack of its own Attack action. */
  readonly lunged: boolean;
  /** The damage type of a spell's attack roll. Such an attack has no `line`. */
  readonly spell?: string | null;
  readonly more: readonly DamagePart[];
}

const DIE = "superiority-dice";
const FREE_DIE = "relentless-maneuver";
const DREADFUL = "dreadful-strike";
export const BORROWED = "borrowed-life";
/** The d6s of Borrowed Life at a character level (the half-lamp, Arbanis Chapter 5). */
export const borrowedDice = (level: number): number =>
  level >= 17 ? 4 : level >= 11 ? 3 : level >= 5 ? 2 : 1;
export const CAST_ACTION = "cast-with-an-action";
/** A granted attack "with a weapon": no Unarmed Strike. */
const WEAPON_ATTACK = "weapon";
/** Whether an attack is one that a feature granted: `*` for any. */
export const isGranted = (granted: string, line: Pick<AttackLine, "name" | "unarmed">): boolean =>
  granted === "*" ||
  granted === line.name ||
  (granted === "Unarmed Strike" && isUnarmed(line)) ||
  (granted === WEAPON_ATTACK && !isUnarmed(line));
/** It has taken the Attack action this turn. */
export const ATTACK_ACTION = "attack-action";
export const CANTRIP_ATTACK = "cantrip-attack";
const ANGEL = "Avenging Angel";
/** Maneuvers for a hit "with a weapon or an Unarmed Strike"; the others go with any attack roll. */
const WEAPON_ONLY: readonly FeatureRule[] = [
  "maneuver_sweeping_attack",
  "maneuver_trip_attack",
  "maneuver_pushing_attack",
];

/**
 * The next Superiority Die: how many sides, and whether it is the free d8 of Relentless, which
 * comes first. `own`: the bigger die it could spend instead of that d8. `null` without one.
 */
export function superiorityOf(
  sheet: Pick<Sheet, "play" | "rules" | "classes">,
  used: readonly string[],
): { die: number; free: boolean; key: string; own: number | null } | null {
  const pool = sheet.play.uses.find((u) => u.key.endsWith(`:${DIE}`));
  if (!pool) return null;
  const { key } = pool;
  const level = sheet.classes.find((x) => x.class_id === "fighter")?.level ?? 0;
  const own = pool.spent >= pool.max ? null : level >= 18 ? 12 : level >= 10 ? 10 : 8;
  if (sheet.rules.includes("relentless_maneuvers") && !used.includes(FREE_DIE))
    return { die: 8, free: true, key, own };
  return own && { die: own, free: false, key, own };
}

/** The skills a Battle Master's maneuvers help with, once a check has failed. */
export function maneuverSkills(rules: readonly string[]): string[] {
  return [
    ...(rules.includes("maneuver_ambush") ? ["stealth"] : []),
    ...(rules.includes("maneuver_commanding_presence")
      ? ["intimidation", "performance", "persuasion"]
      : []),
    ...(rules.includes("maneuver_tactical_assessment")
      ? ["history", "investigation", "insight"]
      : []),
  ];
}

const averageOf = (dice: string): number => averageDamage([{ dice, bonus: 0, type: "none" }]);
const worthOf = (line: AttackLine): number => averageDamage(line.damage_parts);

export function subclassFeatures(tools: SubclassTools) {
  const { e, rng, notes } = tools;
  const knows = (c: C, rule: FeatureRule): boolean =>
    c.character !== null && (tools.sheetOf(c)?.rules.includes(rule) ?? false);
  const apart = (a: C, b: C): number => tools.rangeApart(a, b);
  const up = (c: C): boolean => !tools.outOfFight(c) && tools.view(c.id).hp > 0;
  const foes = (c: C): C[] =>
    e.combatants.filter((x) => x !== c && up(x) && !tools.allied(x.id, c));
  const friends = (c: C): C[] =>
    e.combatants.filter((x) => x !== c && up(x) && tools.allied(x.id, c));
  const listed = (list: readonly C[]): Option[] =>
    list.map(({ id, name }) => ({ id, label: name }));

  /** A yes or no, or one of `options`, about a feature. */
  const ask = (
    c: C,
    feature: string,
    on: C | null,
    wise: boolean,
    options?: readonly Option[],
    moment: "attack_hits" | "initiative_declared" | "save_rolled" = "attack_hits",
    /** What the rest of the attack should do, the sides of a die that would come on top, and for whom it is best. */
    known: AskedAbout = {},
  ): string | null =>
    tools.pick(
      decision(
        "feature_choice",
        tools.view(c.id),
        message("decision.feature", { name: c.name, feature, target: on?.name ?? "none" }),
        wise,
        {
          about: { moment, by: c.id, target: on?.id ?? null, feature, ...known },
          options: options ?? [{ id: "yes", label: feature }],
        },
      ),
    );
  const says = (c: C, feature: string, on: C | null = null): void => {
    notes.push(message("subclass.uses", { name: c.name, feature, target: on?.name ?? "none" }));
    rng.note?.({ kind: "uses", by: c.id, dice: [], feature, ...(on ? { target: on.id } : {}) });
  };

  // --- Superiority Dice ------------------------------------------------------------------------
  const superiority = (c: C) => {
    const sheet = c.character === null ? null : tools.sheetOf(c);
    return sheet && superiorityOf(sheet, c.features_used);
  };
  /**
   * Spends one, and says how many sides it has. Relentless: it "can" roll a d8 instead, so it is
   * asked when its own dice are bigger. `big`: the d8 is too small for this.
   */
  const spendDie = (c: C, big = false): number => {
    const next = superiority(c) ?? tools.fail(message("refusal.no_superiority", { name: c.name }));
    const free =
      next.free &&
      (!next.own ||
        next.own <= next.die ||
        !!ask(c, `Relentless (a free d8 instead of a d${next.own})`, null, !big));
    if (free) c.features_used.push(FREE_DIE);
    else tools.play(c, { type: "use", key: next.key });
    return free ? next.die : (next.own ?? next.die);
  };
  /** Spends one and rolls it at once, for what isn't damage. */
  const rollDie = (c: C, why: string, big = false): number => {
    const rolled = rng.int(1, spendDie(c, big));
    rng.note?.({ kind: "bonus_die", by: c.id, dice: [rolled], total: rolled, why });
    return rolled;
  };
  /** "8 plus your Strength or Dexterity modifier (your choice) and Proficiency Bonus". */
  const maneuverDc = (c: C): number => {
    const { modifiers, proficiency_bonus: bonus } = tools.view(c.id);
    return 8 + bonus + Math.max(modifiers.str, modifiers.dex);
  };
  const until = (c: C, at: "start" | "end"): EffectEnd => ({
    at,
    of: c.id,
    count: 1,
    skip_current: at === "end" && tools.current()?.id === c.id,
  });
  const thisTurn = (c: C): EffectEnd => ({
    at: "end",
    of: tools.current()?.id ?? c.id,
    count: 1,
    skip_current: false,
  });

  /** A save against one of these features. True when it fails. */
  const fails = (
    by: C,
    t: C,
    ability: Ability,
    dc: number,
    feature: string,
    against: readonly string[] = [],
  ): boolean => {
    const view = tools.guarded(by, t);
    const save = rollSavingThrow(view, ability, dc, {
      rng,
      decide: tools.decide,
      why: feature,
      against,
      ...(against.length ? { deals: 0 } : {}),
    });
    const told = { feature, name: t.name, success: save.success, save: tools.saveText(save) };
    notes.push(message("subclass.save", told));
    tools.spendLegendaryResistance(t, save);
    return !save.success && !mirage.spared(t, { by, label: feature, conditions: 1 });
  };
  /** "… who can see or hear you". */
  const heeds = (t: C, c: C): boolean => !tools.conditionsOf(t).has("deafened") || tools.sees(t, c);
  const willing = (c: C, t: C): void => {
    if (!tools.allied(t.id, c) || !heeds(t, c))
      tools.fail(message("refusal.cant_hear", { name: t.name, caster: c.name }));
  };
  const immune = (by: C, t: C, condition: string): boolean =>
    tools.guarded(by, t).condition_immunities.includes(condition);
  const frighten = (by: C, t: C, label: string, ends: EffectEnd, on: "damage"[] = []): void => {
    if (immune(by, t, "frightened")) return;
    tools.applyTo(t, [{ type: "add_condition", condition: "frightened" }]);
    if (!tools.conditionsOf(t).has("frightened")) return;
    const how = { source: by.id, label, concentration: false, ends, ends_on: on };
    tools.addEffects(t, ["frightened"], how);
  };
  const mark = (kind: SpellMark["kind"], label: string, by: C, on: C, ends: EffectEnd | null) => {
    e.marks = e.marks.filter((m) => !(m.kind === kind && m.by === by.id && m.on === on.id));
    e.marks.push({ kind, label, by: by.id, on: on.id, ends, damage: null });
  };

  // --- attacks that come with something else ---------------------------------------------------
  /** Its attacks against someone from where it stands, the hardest first. */
  const attacksAt = (c: C, t: C, melee: boolean): AttackLine[] =>
    tools
      .view(c.id)
      .attacks.filter(
        (x) => !x.granted_only && (!melee || x.kind === "melee") && tools.canStrike(c, t, x),
      )
      .sort((a, b) => worthOf(b) - worthOf(a));
  const kit = {
    spares: (t: C, harm: Harm): boolean => mirage.spared(t, harm),
    knows,
    apart,
    up,
    foes,
    friends,
    heeds,
    listed,
    ask,
    says,
    until,
    thisTurn,
    fails,
    immune,
    attacksAt,
  };
  const later = secondSubclasses(tools, kit);
  const third = thirdSubclasses(tools, kit);
  const fourth = fourthSubclasses(tools, kit);
  const wards = wardingSubclasses(tools, kit);
  const sorcerers = sorcererSubclasses(tools, kit);
  const wild = wildMagic(tools, kit);
  const fifth = fifthSubclasses(tools, kit);
  const duplicity = duplicitySubclass(tools, kit);
  const spellwise = spellwiseSubclass(tools, kit);
  const inquisitor = inquisitorSubclass(tools, kit);
  const hawk = bloodHawkSubclass(tools, kit);
  const ink = inkedDebtSubclass(tools, kit);
  const cant = cantSubclass(tools, kit);
  const wyrm = wyrmguardSubclass(tools, kit);
  const spire = fallenSpireSubclass(tools, kit);
  const stillhand = stillhandSubclass(tools, kit);
  const lamp = lampbearerSubclass(tools, kit);
  const ledger = ledgerSubclass(tools, kit);
  const night = wildNightSubclass(tools, kit);
  const song = firstSongSubclass(tools, kit);
  const mirage = mirageSubclass(tools, kit);
  const largeAtMost = (t: C): boolean => !["huge", "gargantuan"].includes(tools.sizeOf(t));
  const nameOf = ({ name }: AttackLine): Option => ({ id: name, label: name });
  /** A Reaction: one melee attack against `t`, if it wants to. `die`: it takes a Superiority Die. */
  const strikesBack = (c: C, t: C, feature: string, die: boolean): void => {
    if (e.round === 0 || !up(t) || !tools.hasReaction(c) || (die && !superiority(c))) return;
    const lines = attacksAt(c, t, true);
    if (!lines.length) return;
    const picked = ask(c, feature, t, true, lines.map(nameOf));
    const line = lines.find(({ name }) => name === picked);
    if (!line) return;
    c.used.reaction = true;
    says(c, feature, t);
    const more = die
      ? [{ dice: `1d${spendDie(c)}`, bonus: 0, type: line.damage_type, from: feature }]
      : [];
    tools.strikes(c, t, line, more);
  };

  /**
   * What an attack by `c` can bring: `boost` and `on_hit` go into the roll (`makeAttack`), and
   * `done` comes after its damage. `aim` is whom it is at, which a reaction can change.
   */
  const attack = (c: C, aim: () => C, line: AttackLine | undefined, facts: AttackFacts) => {
    const real = !!line && (line.weapon || isUnarmed(line) || c.monster !== null);
    // Most maneuvers and Combat Inspiration go with any attack roll, a spell's too.
    const rolls = real || facts.spell !== undefined;
    const own = line?.damage_type ?? facts.spell ?? "none";
    /** What a hit should do on average, for those who judge whether more is wasted. */
    const expects = (critical: boolean): { expects?: number } => {
      if (!line) return {};
      const dice = line.damage_parts.reduce((sum, p) => sum + (p.dice ? averageOf(p.dice) : 0), 0);
      return { expects: Math.floor(worthOf(line) + (critical ? dice : 0)) };
    };
    const feint = e.marks.find((m) => m.kind === "feinted" && m.by === c.id && m.on === aim().id);
    const lunge = e.marks.find((m) => m.kind === "lunging" && m.on === c.id);
    // "You can use only one maneuver per attack."
    let spent = facts.more.length > 0 || !!feint;
    let maneuver: string | null = null;
    let second: C | null = null;
    let dread: string | null = null;
    const also = later.attack(c, aim, line, facts);
    const technique = spellwise.attack(c, aim, line);
    const debt = ink.attack(c, aim, line);
    const shows = lamp.attack(c, aim);
    const haze = mirage.attack(c, aim, line?.damage_type ?? facts.spell ?? null);
    const lunar = () => third.lunar(c, line);

    const boost = (total: number, ac: number): number => {
      const next = !spent && rolls && knows(c, "maneuver_precision_attack") ? superiority(c) : null;
      if (!next) return 0;
      // The free d8 of Relentless when that will likely do, and else a bigger die of its own.
      const big = next.free && (next.own ?? 0) > next.die && ac - total > next.die / 2;
      const die = big ? (next.own as number) : next.die;
      const told = { name: c.name, what: line?.name ?? "spell", total, target: ac, die };
      const wise = ac - total <= Math.ceil(die / 2);
      const about = {
        moment: "attack_rolled",
        by: c.id,
        target: aim().id,
        feature: "Precision Attack",
        total,
        amount: die,
        die: true,
      } as const;
      const view = tools.view(c.id);
      const question = message("decision.precision", told);
      if (!tools.decide(decision("feature_choice", view, question, wise, { about }))) return 0;
      spent = true;
      return rollDie(c, "Precision Attack", big);
    };

    /**
     * The maneuvers that go with a hit, those that do the most first. One that would only add its
     * die to the damage comes last, and isn't recommended (`good`: how many are).
     */
    const onHit = (total: number): { ways: Option[]; good: number } => {
      const t = aim();
      const large = largeAtMost(t);
      const has = tools.conditionsOf(t);
      // Out of reach of its next attack, with no way to follow.
      const loses =
        facts.melee && c.attacks_left > 0 && tools.walks(c) + c.extra_movement - c.moved < 10;
      const all: [FeatureRule, string, boolean][] = [
        ["maneuver_sweeping_attack", "Sweeping Attack", swept(t, total).length > 0],
        ["maneuver_trip_attack", "Trip Attack", large && !has.has("prone")],
        [
          "maneuver_menacing_attack",
          "Menacing Attack",
          !has.has("frightened") && !immune(c, t, "frightened"),
        ],
        ["maneuver_goading_attack", "Goading Attack", friends(c).length > 0],
        ["maneuver_distracting_strike", "Distracting Strike", friends(c).length > 0],
        ["maneuver_pushing_attack", "Pushing Attack", large && !loses],
        ["maneuver_disarming_attack", "Disarming Attack", true],
        ["maneuver_maneuvering_attack", "Maneuvering Attack", movers(c).length > 0],
      ];
      const can = all.filter(
        ([rule, , fits]) =>
          knows(c, rule) &&
          (real || !WEAPON_ONLY.includes(rule)) &&
          (fits || rule !== "maneuver_sweeping_attack"),
      );
      const best = can.filter(([, , fits]) => fits);
      const ways = [...best, ...can.filter(([, , fits]) => !fits)].map(([rule, label]) => ({
        id: rule.replace("maneuver_", ""),
        label,
      }));
      return { ways, good: best.length };
    };
    /** Whom Sweeping Attack also hits: beside the first, within reach, and hit by the same roll. */
    const swept = (t: C, total: number): C[] =>
      line && facts.melee
        ? foes(c)
            .filter((x) => x !== t && apart(x, t) <= 5 && tools.canStrike(c, x, line))
            .filter((x) => total >= tools.view(x.id).armor_class)
        : [];

    const on_hit = (total: number, critical: boolean): DamagePart[] => {
      if (!line && !rolls) return [];
      const t = aim();
      const parts: DamagePart[] = [...facts.more, ...wyrm.opened(c, t, own)];
      if (feint?.word) parts.push({ dice: feint.word, bonus: 0, type: own, from: feint.label });
      if (lunge?.word && facts.melee && facts.lunged) {
        parts.push({ dice: lunge.word, bonus: 0, type: own, from: lunge.label });
        e.marks = e.marks.filter((m) => m !== lunge);
        spent = true;
      }
      const { ways, good } =
        !spent && rolls && superiority(c) ? onHit(total) : { ways: [], good: 0 };
      if (ways.length) {
        maneuver = ask(c, "Maneuver", t, good > 0, ways, "attack_hits", expects(critical));
        if (maneuver) {
          if (maneuver === "sweeping_attack") {
            const near = swept(t, total);
            const picked =
              near.length > 1 ? ask(c, "Sweeping Attack", null, true, listed(near)) : null;
            second = near.find(({ id }) => id === picked) ?? near[0] ?? null;
          }
          const dice = `1d${spendDie(c)}`;
          const from = ways.find(({ id }) => id === maneuver)?.label ?? maneuver;
          says(c, from, t);
          // The first target takes none of Sweeping Attack's die.
          if (second) sweeping = dice;
          else parts.push({ dice, bonus: 0, type: own, from });
        }
      }
      parts.push(...dreadful(t, critical), ...also.on_hit(expects(critical).expects), ...lunar());
      parts.push(...technique.on_hit(expects(critical)));
      parts.push(...fifth.on_hit(c, t, line), ...borrowed(t, critical));
      parts.push(...debt.on_hit(critical, expects(critical)));
      parts.push(...shows.on_hit(expects(critical)), ...haze.on_hit());
      // Combat Inspiration, Offense: the die goes on the damage.
      const bard = inspirer(c);
      if (bard && c.inspiration && rolls) {
        const { die } = c.inspiration;
        const known = { ...expects(critical), amount: die };
        if (ask(c, "Combat Inspiration", t, critical, undefined, "attack_hits", known)) {
          says(c, "Combat Inspiration", t);
          c.inspiration = null;
          parts.push({ dice: `1d${die}`, bonus: 0, type: own, from: "Combat Inspiration" });
        }
      }
      return parts;
    };
    let sweeping: string | null = null;

    /** Dreadful Strike, and what Stalker's Flurry adds to it. */
    const dreadful = (t: C, critical: boolean): DamagePart[] => {
      const sheet = tools.sheetOf(c);
      const use = sheet?.play.uses.find((u) => u.key.endsWith(`:${DREADFUL}`));
      if (!sheet?.rules.includes("dreadful_strike") || !line?.weapon || !use) return [];
      if (use.spent >= use.max || c.features_used.includes(DREADFUL)) return [];
      const flurry = sheet.rules.includes("stalkers_flurry");
      const crowd = around(t);
      const bad = crowd.filter((x) => tools.allied(x.id, c)).length;
      const fear = { id: "fear", label: "Mass Fear" };
      const sudden = { id: "sudden", label: "Sudden Strike" };
      const more = beside(t).length ? [sudden, fear] : [fear, sudden];
      const ways = !flurry ? undefined : bad && !beside(t).length ? more.reverse() : more;
      dread = ask(c, "Dreadful Strike", t, true, ways, "attack_hits", expects(critical));
      if (!dread) return [];
      c.features_used.push(DREADFUL);
      tools.play(c, { type: "use", key: use.key });
      says(c, "Dreadful Strike", t);
      return [{ dice: flurry ? "2d8" : "2d6", bonus: 0, type: "psychic", from: "Dreadful Strike" }];
    };
    /**
     * Borrowed Life (the half-lamp, Arbanis Chapter 5): once per turn, extra Necrotic damage with a
     * Bite, and as many Hit Points back from a Humanoid that isn't willing. Nobody willing is bitten
     * here: an attack on its own side is one that something forces it to make. It "has no effect on
     * Undead or Constructs".
     */
    const borrowed = (t: C, critical: boolean): DamagePart[] => {
      const sheet = line?.name === "Bite" && line.unarmed ? tools.sheetOf(c) : null;
      const use = sheet?.play.uses.find((u) => u.key.endsWith(`:${BORROWED}`));
      if (!sheet?.rules.includes("borrowed_life") || !use) return [];
      if (use.spent >= use.max || c.features_used.includes(BORROWED)) return [];
      const type = tools.typeOf(t);
      if (["Undead", "Construct"].includes(type)) return [];
      const wise = !tools.view(t.id).defenses.immunities?.includes("necrotic");
      if (!ask(c, "Borrowed Life", t, wise, undefined, "attack_hits", expects(critical))) return [];
      c.features_used.push(BORROWED);
      tools.play(c, { type: "use", key: use.key });
      says(c, "Borrowed Life", t);
      const dice = `${borrowedDice(sheet.classes.reduce((sum, x) => sum + x.level, 0))}d6`;
      const drains = type === "Humanoid" ? { drains: true as const } : {};
      return [{ dice, bonus: 0, type: "necrotic", from: "Borrowed Life", ...drains }];
    };
    const beside = (t: C): C[] =>
      foes(c).filter(
        (x) => x !== t && apart(x, t) <= 5 && !!line && tools.canStrike(c, x, line, facts.thrown),
      );
    const around = (t: C): C[] =>
      e.combatants.filter((x) => x !== c && x !== t && up(x) && apart(x, t) <= 10);

    const done = (hit: Pick<AttackResult, "hit" | "parry" | "decoy">): void => {
      const t = aim();
      if (feint) e.marks = e.marks.filter((m) => m !== feint);
      if (hit.hit) {
        if (maneuver && up(t) && !second) apply(c, t, maneuver);
        if (second && sweeping && line) {
          const parts = [{ dice: sweeping, bonus: 0, type: line.damage_type }];
          rng.note?.({ kind: "because", by: second.id, dice: [], why: "Sweeping Attack" });
          const rolled = rollDamage(parts, { rng }).parts;
          const instances = rolled.map((p) => ({ amount: p.total, type: p.type }));
          const told = { label: "Sweeping Attack", name: second.name };
          notes.push(message("effect.turn_damage", { ...told, dealt: tools.dealt(instances) }));
          tools.applyTo(second, [{ type: "damage", instances }]);
        }
        if (dread === "sudden" && line) {
          const near = beside(t);
          const picked = near.length ? ask(c, "Sudden Strike", null, true, listed(near)) : null;
          const other = near.find(({ id }) => id === picked);
          if (other) tools.strikes(c, other, line, [], facts.thrown);
        }
        if (dread === "fear") {
          const dc = tools.sheetOf(c)?.spellcasting.find((x) => x.list === "ranger")?.save_dc;
          for (const x of [t, ...around(t)]) {
            if (!up(x)) continue;
            const failed = fails(c, x, "wis", dc ?? 10, "Mass Fear", ["frightened"]);
            if (failed) frighten(c, x, "Mass Fear", until(c, "start"));
          }
        }
        if (facts.opportunity && knows(c, "relentless_avenger")) {
          says(c, "Relentless Avenger", t);
          if (up(t)) {
            const modifier = ModifierSchema.parse({ speed_zero: true });
            tools.addModifiers(
              t,
              c.id,
              "Relentless Avenger",
              [{ modifier, ends: thisTurn(c) }],
              false,
            );
          }
          c.free_move = "avenger";
        }
      } else if (facts.melee && knows(t, "maneuver_riposte")) strikesBack(t, c, "Riposte", true);
      if (hit.hit) hawk.strikes(c, aim(), line, facts);
      wyrm.strikes(c, aim(), hit);
      if (hit.hit) debt.done();
      if (hit.hit) shows.done();
      also.done(hit);
      third.landed(c, aim(), line, hit);
      avenges(c);
    };
    const { penetrates } = technique;
    return { boost, certain: also.certain, on_hit, done, penetrates };
  };

  /** Allies who could move with their Reaction (Maneuvering Attack). */
  const movers = (c: C): C[] =>
    friends(c).filter(
      (x) => x.position && tools.hasReaction(x) && tools.walks(x) >= 10 && heeds(x, c),
    );

  /** What a maneuver does to whoever it hit, besides the damage. */
  const apply = (c: C, t: C, maneuver: string): void => {
    const dc = maneuverDc(c);
    // "If the target is Large or smaller": anyone else takes the die's damage and no more.
    if (WEAPON_ONLY.includes(`maneuver_${maneuver}` as FeatureRule) && !largeAtMost(t)) return;
    if (maneuver === "menacing_attack" && immune(c, t, "frightened")) return;
    if (maneuver === "trip_attack") {
      if (fails(c, t, "str", dc, "Trip Attack", ["prone"]))
        tools.applyTo(t, [{ type: "add_condition", condition: "prone" }]);
    } else if (maneuver === "menacing_attack") {
      if (fails(c, t, "wis", dc, "Menacing Attack", ["frightened"]))
        frighten(c, t, "Menacing Attack", until(c, "end"));
    } else if (maneuver === "goading_attack") {
      if (!fails(c, t, "wis", dc, "Goading Attack")) return;
      const modifier = ModifierSchema.parse({
        rolls: ["attack"],
        mode: "disadvantage",
        spares_source: true,
      });
      const list = [{ modifier, ends: until(c, "end") }];
      tools.addModifiers(t, c.id, "Goading Attack", list, false);
    } else if (maneuver === "distracting_strike") {
      mark("advantage_against", "Distracting Strike", c, t, until(c, "start"));
      (e.marks.at(-1) as SpellMark).others = true;
    } else if (maneuver === "pushing_attack") {
      if (fails(c, t, "str", dc, "Pushing Attack")) tools.displace(t, c, 15, "push");
    } else if (maneuver === "disarming_attack") {
      if (fails(c, t, "str", dc, "Disarming Attack"))
        rng.note?.({ kind: "drops", who: t.id, dice: [], why: "Disarming Attack" });
    } else if (maneuver === "maneuvering_attack") {
      const able = movers(c);
      if (!able.length) return;
      const picked = ask(c, "Maneuvering Attack", null, true, listed(able));
      const ally = able.find(({ id }) => id === picked);
      if (!ally) return;
      ally.used.reaction = true;
      ally.free_move = `maneuver:${t.id}`;
    }
  };

  /** Soul of Vengeance: its paladin strikes back at whoever is under the vow. */
  const avenges = (c: C): void => {
    for (const m of e.marks.filter((x) => x.kind === "vowed" && x.on === c.id)) {
      const by = e.combatants.find((x) => x.id === m.by);
      if (by && up(by) && knows(by, "soul_of_vengeance"))
        strikesBack(by, c, "Soul of Vengeance", false);
    }
  };

  // --- what a target can do --------------------------------------------------------------------
  /** The Bard whose Combat Inspiration it has. */
  const inspirer = (c: C): C | undefined => {
    const by = c.inspiration && e.combatants.find((x) => x.id === c.inspiration?.by);
    return by && knows(by, "combat_inspiration") ? by : undefined;
  };
  /** Combat Inspiration, Defense: a Reaction that adds the die to its AC against one attack. */
  const guard = (t: C): ParryReaction[] => {
    const more = later.guard(t);
    if (e.round === 0 || !t.inspiration || !inspirer(t) || !tools.hasReaction(t)) return more;
    const { die } = t.inspiration;
    return [
      ...more,
      {
        name: "Combat Inspiration",
        bonus: die,
        likely: Math.ceil(die / 2),
        used: () => {
          t.used.reaction = true;
          const rolled = rng.int(1, die);
          const why = "Combat Inspiration";
          rng.note?.({ kind: "bonus_die", by: t.id, dice: [rolled], total: rolled, why });
          t.inspiration = null;
          notes.push(message("reaction.parry", { name: t.name, feature: why, bonus: rolled }));
          return rolled;
        },
      },
    ];
  };
  /** The Parry maneuver: a melee attack's damage less a die and the Strength or Dexterity modifier. */
  const parries = (t: C, melee: boolean) => {
    const die = melee && knows(t, "maneuver_parry") && tools.hasReaction(t) ? superiority(t) : null;
    if (!die) return null;
    const { modifiers } = tools.view(t.id);
    return {
      name: "Parry",
      dice: `1d${die.die}`,
      bonus: Math.max(modifiers.str, modifiers.dex),
      types: [] as string[],
      pays: () => spendDie(t),
    };
  };
  /**
   * Rage of the Gods and others like it: the Hit Points of someone who would drop to 0, or `null`.
   * `keeps`: what it has left, when something kills it outright without taking them.
   */
  const rescues = (t: C, died: boolean, keeps = 1): number | null => {
    if (e.round === 0) return null;
    const broken = wild.breaks(t);
    if (broken !== null) return broken;
    const own = later.undying(t, died);
    if (own !== null) return own;
    // The Zealot can save themselves too (Allen, 25 December 2026).
    for (const by of [t, ...friends(t)]) {
      if (!knows(by, "rage_of_the_gods") || !tools.hasReaction(by) || apart(by, t) > 30) continue;
      const sheet = tools.sheetOf(by);
      const divine = sheet?.toggles.some((x) => x.active && x.key.endsWith(":rage-of-the-gods"));
      const rage = sheet?.play.uses.find((u) => u.key.endsWith(":rage"));
      if (!divine || !rage || rage.spent >= rage.max) continue;
      if (!ask(by, "Rage of the Gods", t, true)) continue;
      by.used.reaction = true;
      tools.play(by, { type: "use", key: rage.key });
      const hp = sheet?.classes.find((x) => x.class_id === "barbarian")?.level ?? 1;
      notes.push(message("subclass.rescued", { name: by.name, target: t.name, hp }));
      return hp;
    }
    return lamp.darkens(t, keeps);
  };

  /** Advantage on attack rolls against someone: a feint, a vow, the fear of an Avenging Angel. */
  const modes = (c: C, t: C, melee: boolean): ModeReason[] => {
    const out: ModeReason[] = [
      ...later.modes(c, t, melee),
      ...fifth.modes(c, t),
      ...duplicity.modes(c, t),
      ...hawk.modes(c, t),
      ...wyrm.modes(c, t),
      ...night.modes(c),
    ];
    const add = (label: string) =>
      out.push(modeReason("advantage", message("reason.lasting", { name: t.name, label })));
    for (const m of e.marks) {
      if (m.on === t.id && m.by === c.id && (m.kind === "vowed" || m.kind === "feinted"))
        add(m.label);
    }
    if (e.effects.some((x) => x.target === t.id && x.label === ANGEL)) add(ANGEL);
    return out;
  };

  // --- the Avenging Angel's aura, and what is looked at after every action ---------------------
  const angels = (): { by: C; dc: number; inside: C[] }[] =>
    e.combatants.flatMap((by) => {
      if (by.character === null) return [];
      const sheet = tools.sheetOf(by);
      const on = sheet?.toggles.some((x) => x.active && x.key.endsWith(":avenging-angel"));
      const squares = on && up(by) ? tools.auraOf(by) : null;
      if (!sheet || !squares) return [];
      const dc = sheet.spellcasting.find((x) => x.list === "paladin")?.save_dc ?? 10;
      return [{ by, dc, inside: foes(by).filter((x) => tools.standsIn(squares, x)) }];
    });
  const awes = (by: C, t: C, dc: number): void => {
    if (e.effects.some((x) => x.target === t.id && x.source === by.id && x.label === ANGEL)) return;
    if (immune(by, t, "frightened")) return;
    if (!fails(by, t, "wis", dc, ANGEL, ["frightened"])) return;
    const minute = { at: "start" as const, of: by.id, count: 10, skip_current: false };
    frighten(by, t, ANGEL, minute, ["damage"]);
  };
  /** "Whenever an enemy starts its turn in your Aura of Protection": not when it walks in. */
  const turnStarts = (c: C): void => {
    for (const { by, dc, inside } of angels()) if (inside.includes(c) && up(c)) awes(by, c, dc);
    later.turnStarts(c);
    third.turnStarts(c);
    wild.turnStarts(c);
    lamp.turnStarts(c);
    song.turnStarts(c);
  };
  /** After each action. True when something may have ended with it. */
  const settle = (): boolean => {
    spire.settle();
    let changed = later.settle();
    if (ledger.settle()) changed = true;
    third.settle();
    fourth.settle();
    fifth.settle();
    duplicity.settle();
    spellwise.settle();
    cant.settle();
    stillhand.settle();
    night.settle();
    wild.settle();
    lamp.settle();
    song.settle();
    mirage.settle();
    // "If the target drops to 0 Hit Points before the vow ends, you can transfer the vow".
    for (const m of e.marks.filter((x) => x.kind === "vowed")) {
      const on = e.combatants.find((x) => x.id === m.on);
      if (on && up(on)) continue;
      const by = e.combatants.find((x) => x.id === m.by);
      const near = by && up(by) ? foes(by).filter((x) => apart(by, x) <= 30) : [];
      near.sort((a, b) => apart(by as C, a) - apart(by as C, b));
      const picked = by && near.length ? ask(by, m.label, null, true, listed(near)) : null;
      const next = near.find(({ id }) => id === picked);
      e.marks = e.marks.filter((x) => x !== m);
      if (!by || !next) continue;
      e.marks.push({ ...m, on: next.id });
      says(by, m.label, next);
    }
    return changed;
  };

  /**
   * Where two who switch places end up. Of different sizes, the bigger one stands over the square
   * the smaller one left, and the smaller one in the space the bigger one left.
   */
  const swapped = (c: C, t: C): { c: AirPoint; t: AirPoint } | null => {
    const [a, b] = [c.position, t.position];
    if (!a || !b) return null;
    const [mine, theirs] = [tools.spaceOf(c), tools.spaceOf(t)];
    const [atC, atT] = [
      { ...a, altitude: c.altitude },
      { ...b, altitude: t.altitude },
    ];
    if (mine === theirs) return { c: atT, t: atC };
    const [big, small, from, to] = mine > theirs ? [c, t, atC, atT] : [t, c, atT, atC];
    const [wide, narrow] = [Math.max(mine, theirs), Math.min(mine, theirs)];
    const steps = (from: number, until: number) =>
      Array.from({ length: until - from + 1 }, (_, i) => from + i);
    const [was, had] = [big.position, small.position];
    // Neither is in the other's way.
    small.position = null;
    const spots = steps(narrow - wide, 0).flatMap((dy) =>
      steps(narrow - wide, 0).map((dx) => ({ ...to, x: to.x + dx, y: to.y + dy })),
    );
    const over = spots.filter((at) => tools.isFree(big, at));
    small.position = had;
    big.position = null;
    const inside = steps(0, wide - narrow)
      .flatMap((dy) =>
        steps(0, wide - narrow).map((dx) => ({ ...from, x: from.x + dx, y: from.y + dy })),
      )
      .filter((at) => tools.isFree(small, at));
    big.position = was;
    for (const at of over) {
      const place = inside.find(
        ({ x, y }) =>
          x + narrow <= at.x || x >= at.x + wide || y + narrow <= at.y || y >= at.y + wide,
      );
      if (place) return big === c ? { c: at, t: place } : { c: place, t: at };
    }
    return null;
  };

  // --- features used in a turn -----------------------------------------------------------------
  const feature = (
    c: C,
    t: C,
    f: FeatureActionLine,
    amount: number | undefined,
    more: {
      to?: AirPoint;
      targets: readonly C[];
      line?: { from: GridPoint; to: GridPoint };
      point?: GridPoint;
      verse?: SongVerse;
      /** The one that was named, when somebody was. */
      target?: C;
    },
  ): void => {
    if (spire.feature(c, f, more)) return;
    if (ledger.feature(c, t, f, amount)) return;
    if (later.feature(c, t, f, amount, more) || third.feature(c, t, f, more)) return;
    if (fourth.feature(c, t, f, amount) || wards.feature(c, t, f, amount, more)) return;
    if (sorcerers.feature(c, f, amount, more) || fifth.feature(c, t, f)) return;
    if (duplicity.feature(c, t, f, more) || spellwise.feature(c, t, f)) return;
    if (ink.feature(c, f)) return;
    if (cant.feature(c, t, f)) return;
    if (stillhand.feature(c, f)) return;
    if (lamp.feature(c, f) || song.feature(c, f, more) || mirage.feature(c, f, more)) return;
    if (night.feature(c, f)) return;
    if (wyrm.feature(c, t, f)) return;
    const sheet = tools.sheetOf(c) as Sheet;
    const level = (id: string) => sheet.classes.find((x) => x.class_id === id)?.level ?? 0;
    const dodges = (x: C, ac: number) => {
      const list = [{ modifier: ModifierSchema.parse({ ac }), ends: until(c, "start") }];
      tools.addModifiers(x, c.id, f.name, list, false);
    };
    switch (f.subclass) {
      case "know_your_enemy":
        mark("known", f.name, c, t, null);
        break;
      case "evasive_footwork":
        c.disengaged = true;
        dodges(c, rollDie(c, f.name));
        break;
      case "feinting_attack":
        mark("feinted", f.name, c, t, thisTurn(c));
        (e.marks.at(-1) as SpellMark).word = `1d${spendDie(c)}`;
        break;
      case "lunging_attack":
        c.extra_movement += tools.walks(c);
        mark("lunging", f.name, c, c, thisTurn(c));
        (e.marks.at(-1) as SpellMark).word = `1d${spendDie(c)}`;
        break;
      case "rally": {
        willing(c, t);
        const temp = rollDie(c, f.name) + Math.floor(level("fighter") / 2);
        if (temp > tools.view(t.id).temp_hp)
          tools.applyTo(t, [{ type: "set_temp_hp", amount: temp }]);
        notes.push(message("feature.temp_hp", { name: t.name, amount: temp }));
        break;
      }
      case "bait_and_switch": {
        const left = tools.walks(c) + c.extra_movement - c.moved;
        const places =
          left < 5 || !tools.allied(c.id, t) || tools.conditionsOf(t).has("incapacitated")
            ? null
            : swapped(c, t);
        if (!places) tools.fail(message("refusal.cant_switch", { name: c.name, target: t.name }));
        else {
          c.moved += 5;
          tools.putAt(c, places.c);
          tools.putAt(t, places.t);
        }
        const low = tools.view(t.id).armor_class <= tools.view(c.id).armor_class;
        const both = listed(low ? [t, c] : [c, t]);
        const picked = ask(c, f.name, null, true, both) === c.id ? c : t;
        dodges(picked, rollDie(c, f.name));
        break;
      }
      case "commanders_strike": {
        willing(c, t);
        if (!tools.hasReaction(t))
          tools.fail(message("refusal.no_reaction_left", { name: t.name }));
        const ways = foes(t)
          .flatMap((foe) =>
            attacksAt(t, foe, false).map((line, i) => ({
              foe,
              line,
              // Its hardest attack goes by the foe alone.
              id: i ? `${foe.id}:${line.name}` : foe.id,
            })),
          )
          .sort((a, b) => tools.view(a.foe.id).hp - tools.view(b.foe.id).hp);
        const options = ways.map(({ id, foe, line }) => ({
          id,
          label: `${line.name} at ${foe.name}`,
        }));
        if (!ways.length) tools.fail(message("refusal.nobody_in_reach", { name: t.name }));
        const picked = ask(t, f.name, null, true, options);
        const way = ways.find(({ id }) => id === picked);
        if (!way) break;
        t.used.reaction = true;
        const dice = `1d${spendDie(c)}`;
        const more = [{ dice, bonus: 0, type: way.line.damage_type, from: f.name }];
        tools.strikes(t, way.foe, way.line, more);
        break;
      }
      case "vow_of_enmity": {
        tools.startAttacking(c);
        e.marks = e.marks.filter((m) => !(m.kind === "vowed" && m.by === c.id));
        mark("vowed", f.name, c, t, { at: "start", of: c.id, count: 10, skip_current: false });
        break;
      }
      case "warrior_of_the_gods": {
        const pool = sheet.play.uses.find((u) => u.key.endsWith(":warrior-of-the-gods"));
        const dice = amount ?? 1;
        if (!pool || pool.max - pool.spent < dice)
          tools.fail(message("refusal.none_left", { name: c.name, feature: f.name }));
        else tools.play(c, { type: "use", key: pool.key, amount: dice });
        const part = [{ dice: `${dice}d12`, bonus: 0, type: "healing" }];
        tools.mends(c, rollDamage(part, { rng }).total);
        break;
      }
      case "zealous_presence": {
        const near = friends(c).filter((x) => apart(c, x) <= 60);
        near.sort((a, b) => apart(c, a) - apart(c, b));
        const modifier = ModifierSchema.parse({ rolls: ["attack", "save"], mode: "advantage" });
        for (const x of near.slice(0, 10))
          tools.addModifiers(x, c.id, f.name, [{ modifier, ends: until(c, "start") }], false);
        break;
      }
      case "rage_of_the_gods":
        if (!c.toggled_on.some((key) => key.endsWith(":rage")))
          tools.fail(message("refusal.as_rage_starts", { name: c.name, feature: f.name }));
        break;
      case "battle_magic":
        if (!c.features_used.includes(CAST_ACTION))
          tools.fail(message("refusal.after_a_spell", { name: c.name, feature: f.name }));
        c.granted_attacks = { attack: WEAPON_ATTACK, count: 1 };
        break;
    }
  };

  /** The wings of an Avenging Angel and of a Rage of the Gods, or as a Dragon of the stars: it can hover. */
  const hovers = (c: C): boolean =>
    c.character !== null &&
    (tools
      .sheetOf(c)
      ?.toggles.some(
        (x) => x.active && /:(avenging-angel|rage-of-the-gods|starry-dragon)$/.test(x.key),
      ) ??
      false);

  /** Ambush on an Initiative roll: the die it adds. */
  const ambush = (c: C): number => {
    if (!knows(c, "maneuver_ambush") || !superiority(c)) return 0;
    if (tools.conditionsOf(c).has("incapacitated")) return 0;
    return ask(c, "Ambush", null, true, undefined, "initiative_declared")
      ? rollDie(c, "Ambush")
      : 0;
  };

  return {
    ...({
      defied: later.defied,
      evades: later.evades,
      inspires: later.inspires,
      passes: later.passes,
      roots: later.roots,
      strides: later.strides,
      surging: wild.has,
      spent: wild.spent,
      dazzles: third.dazzles,
      beguiled: fourth.beguiled,
      beguiles: fourth.beguiles,
      cunning: fourth.cunning,
      radiance: fourth.radiance,
      radiated: fourth.radiated,
      sears: fourth.sears,
      steps: fourth.steps,
      taken: fourth.taken,
      wards: wards.wards,
      flares: third.flares,
      majesty: third.majesty,
      obeys: third.obeys,
      dazzled: third.dazzled,
      stolenBy: third.stolenBy,
      stolenFrom: third.stolenFrom,
      steals: third.steals,
      foretold: third.foretold,
      wounded: third.wounded,
      tripsToo: third.tripsToo,
      called: fifth.called,
      reflects: fifth.reflects,
      moods: fifth.steps,
      wanders: fifth.wanders,
      withstood: fifth.withstood,
      shares: fifth.shares,
      standsIn: duplicity.standsIn,
      reactTo: spellwise.reactTo,
      tellsSpells: spellwise.tellsSpells,
      wary: spellwise.wary,
      unhindered: spellwise.unhindered,
      callsOut: spellwise.callsOut,
      warnsOf: spellwise.warnsOf,
      studiesAtOnce: spellwise.studiesAtOnce,
      begins: inquisitor.begins,
      bound: inquisitor.bound,
      caught: inquisitor.caught,
      eases: inquisitor.eases,
      keepsSlot: inquisitor.keepsSlot,
      learns: inquisitor.learns,
      spares: inquisitor.spares,
      unstable: inquisitor.unstable,
      guardsLine: wyrm.guarded,
      holds: wyrm.holds,
      readies: wyrm.readies,
    } as const),
    /** An attack roll of `c` that hits, and misses after all. */
    majestic: (c: C, t: C): boolean =>
      third.majestic(c, t) || fifth.duped(c, t) || mirage.wrongOne(c, t),
    /** Right after a spell cast with a slot. */
    enchants: (c: C, spell: SpellDef, level: number, action: boolean) => {
      third.enchants(c, spell);
      fourth.divines(c, spell, level);
      wards.wards(c, spell, level);
      wild.stirs(c, spell);
      if (action) fourth.bewitches(c, spell);
    },
    /** A Rage has just started. */
    rages: (c: C) => {
      later.rages(c);
      ink.rages(c);
    },
    turnEnds: (c: C) => {
      later.turnEnds(c);
      wild.turnEnds(c);
      ink.turnEnds(c);
      spire.turnEnds(c);
      lamp.turnEnds(c);
      song.turnEnds(c);
      mirage.turnEnds(c);
    },
    saveModes: (c: C, t: C, spell: SpellDef): ModeReason[] => [
      ...third.saveModes(c, t, spell),
      ...wild.saveModes(c, t),
      ...spellwise.saveModes(c, t, spell),
    ],
    /** The damage as it comes to `t`, where the table or a ward changes it; `null` if nothing does. */
    absorbs: (t: C, instances: readonly DamageInstance[], defenses: Defenses) => {
      const open = wild.exposed(t, instances, defenses);
      return wards.absorbs(t, open ?? instances, defenses) ?? open;
    },
    attack,
    avenges,
    ambush,
    tandem: (ids: readonly string[]) => {
      third.reads();
      return later.tandem(ids);
    },
    feature,
    guard,
    hawk,
    cant,
    hovers,
    ink,
    lamp,
    ledger,
    mirage,
    modes,
    night,
    parries,
    rescues,
    settle,
    spendDie,
    stillhand,
    spire,
    turnStarts,
  };
}

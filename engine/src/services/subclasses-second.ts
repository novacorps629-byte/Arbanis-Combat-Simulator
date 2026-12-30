/**
 * The second group of subclasses outside the SRD (P53, our addition), from the sheets that Allen
 * checked against the 2024 Player's Handbook: Path of the Wild Heart, Path of the World Tree, College
 * of Dance, Warrior of the Elements, Warrior of Mercy, Warrior of Shadow, Oath of Glory and Oath of
 * the Ancients. `subclasses.ts` calls these at the same moments as its own.
 */

import type { Ability, FeatureRule } from "../models/content";
import { ModifierSchema } from "../models/content";
import type { EffectEnd, EncounterCombatant } from "../models/encounter";
import {
  type AttackResult,
  type Combatant,
  type ModeReason,
  modeReason,
  type ParryReaction,
} from "../rules/combatant";
import { type DamagePart, rollDamage } from "../rules/damage";
import type { AirPoint } from "../rules/grid";
import { message } from "../rules/messages";
import { type AttackLine, DANCING, type FeatureActionLine, isUnarmed } from "../rules/sheet";
import type { AskedAbout, AttackFacts, SubclassTools } from "./subclasses";
import type { Harm } from "./subclasses-mirage";

type C = EncounterCombatant;
type Option = { id: string; label: string };

/** What `subclassFeatures` lends to this group. */
export interface SubclassKit {
  knows(c: C, rule: FeatureRule): boolean;
  apart(a: C, b: C): number;
  up(c: C): boolean;
  foes(c: C): C[];
  friends(c: C): C[];
  /** Whether `t` can see or hear `c`. */
  heeds(t: C, c: C): boolean;
  listed(list: readonly C[]): Option[];
  ask(
    c: C,
    feature: string,
    on: C | null,
    wise: boolean,
    options?: readonly Option[],
    moment?: "attack_hits" | "initiative_declared" | "save_rolled",
    known?: AskedAbout,
  ): string | null;
  says(c: C, feature: string, on?: C | null): void;
  until(c: C, at: "start" | "end"): EffectEnd;
  thisTurn(c: C): EffectEnd;
  fails(
    by: C,
    t: C,
    ability: Ability,
    dc: number,
    feature: string,
    against?: readonly string[],
  ): boolean;
  /** No Harm Done (Mirage Walker), after a save that has failed: none of it happens. */
  spares(t: C, harm: Harm): boolean;
  immune(by: C, t: C, condition: string): boolean;
  attacksAt(c: C, t: C, melee: boolean): AttackLine[];
}

/** The damage types of the Warrior of the Elements. */
export const ELEMENTS = ["acid", "cold", "fire", "lightning", "thunder"] as const;
export const SMITTEN = "cast:divine-smite";
const STRIDE = "destructive-stride";
const HARM = "hand-of-harm";
const MERCY = "flurry-of-healing-and-harm";
const HEALED = "hand-of-healing-in-flurry";
const UNERRING = "unerring-strike";
const CLOAK = "Cloak of Shadows";
const ALACRITY = "Aura of Alacrity";
const EPITOME = "Elemental Epitome";
const FIST = "Unarmed Strike";
const TOUCHED = ["paralyzed", "stunned", "blinded", "poisoned", "deafened"];

export function secondSubclasses(tools: SubclassTools, kit: SubclassKit) {
  const { e, rng, notes } = tools;
  const { knows, apart, up, foes, friends, listed, ask, says, until, thisTurn, fails } = kit;

  const active = (c: C, toggle: string): boolean =>
    c.character !== null &&
    (tools.sheetOf(c)?.toggles.some((x) => x.active && x.key.endsWith(`:${toggle}`)) ?? false);
  const poolOf = (c: C, id: string) =>
    c.character === null
      ? undefined
      : tools.sheetOf(c)?.play.uses.find((u) => u.key.endsWith(`:${id}`));
  const leftOf = (c: C, id: string): number => {
    const pool = poolOf(c, id);
    return pool ? pool.max - pool.spent : 0;
  };
  const spend = (c: C, id: string, amount = 1): void => {
    const pool = poolOf(c, id);
    if (!pool || pool.max - pool.spent < amount)
      tools.fail(message("refusal.none_left", { name: c.name, feature: pool?.name ?? id }));
    else tools.play(c, { type: "use", key: pool.key, amount });
  };
  const levelOf = (c: C, id: string): number =>
    tools.sheetOf(c)?.classes.find((x) => x.class_id === id)?.level ?? 0;
  /** A die that is no damage, rolled at once. */
  const rolls = (c: C, sides: number, why: string): number => {
    const rolled = rng.int(1, sides);
    rng.note?.({ kind: "bonus_die", by: c.id, dice: [rolled], total: rolled, why });
    return rolled;
  };
  const step = (level: number, sides: readonly [number, number, number, number]) =>
    sides[level >= 17 ? 3 : level >= 11 ? 2 : level >= 5 ? 1 : 0];
  const martialDie = (c: C): number => step(levelOf(c, "monk"), [6, 8, 10, 12]);
  const bardicDie = (c: C): number => {
    const level = levelOf(c, "bard");
    return level >= 15 ? 12 : level >= 10 ? 10 : level >= 5 ? 8 : 6;
  };
  /** Temporary Hit Points, if they are more than it has. */
  const shields = (t: C, amount: number): boolean => {
    if (amount <= tools.view(t.id).temp_hp) return false;
    tools.applyTo(t, [{ type: "set_temp_hp", amount }]);
    notes.push(message("feature.temp_hp", { name: t.name, amount }));
    return true;
  };
  const dcOf = (c: C, ability: Ability): number => {
    const { modifiers, proficiency_bonus: bonus } = tools.view(c.id);
    return 8 + bonus + modifiers[ability];
  };

  // --- Barbarian -------------------------------------------------------------------------------
  const WILDS = [
    { rule: "rage_of_the_wilds", feature: "Rage of the Wilds", forms: ["bear", "wolf", "eagle"] },
    { rule: "power_of_the_wilds", feature: "Power of the Wilds", forms: ["ram", "lion", "falcon"] },
  ] as const;
  const named = (id: string) => `${id[0]?.toUpperCase()}${id.slice(1)}`;
  /** A Rage has just started. */
  const rages = (c: C): void => {
    const sheet = tools.sheetOf(c);
    if (!sheet) return;
    for (const { rule, feature, forms } of WILDS) {
      if (!knows(c, rule)) continue;
      const picked = ask(
        c,
        feature,
        null,
        true,
        forms.map((id) => ({ id, label: named(id) })),
      );
      const key = sheet.toggles.find((x) => x.key.endsWith(`:wilds-${picked}`))?.key;
      if (!picked || !key) continue;
      tools.play(c, { type: "activate", key });
      says(c, `${feature}: ${named(picked)}`);
      if (picked === "eagle" && e.round > 0) {
        c.disengaged = true;
        c.extra_movement += tools.walks(c);
      }
    }
    // Its own Temporary Hit Points stay when the Rage ends. Only those it gives away vanish.
    if (knows(c, "vitality_of_the_tree") && shields(c, levelOf(c, "barbarian")))
      e.marks = e.marks.filter((m) => !(m.kind === "tree_life" && m.on === c.id));
    const far = poolOf(c, "travel-along-the-tree");
    if (far?.spent) tools.play(c, { type: "restore_use", key: far.key });
  };
  /** Temporary Hit Points that vanish with the Rage of `by`. */
  const sapped = (by: C, on: C, amount: number): void => {
    e.marks = e.marks.filter((m) => !(m.kind === "tree_life" && m.on === on.id));
    e.marks.push({
      kind: "tree_life",
      label: "Vitality of the Tree",
      by: by.id,
      on: on.id,
      ends: null,
      damage: null,
      word: String(amount),
    });
  };
  const rageDamage = (c: C): number => {
    const level = levelOf(c, "barbarian");
    return level >= 16 ? 4 : level >= 9 ? 3 : 2;
  };
  const vitality = (c: C): void => {
    if (!knows(c, "vitality_of_the_tree") || !active(c, "rage")) return;
    const near = friends(c).filter((x) => apart(c, x) <= 10);
    near.sort((a, b) => tools.view(a.id).temp_hp - tools.view(b.id).temp_hp);
    const dice = rageDamage(c);
    const wise = near.length > 0 && tools.view((near[0] as C).id).temp_hp < 3.5 * dice;
    const picked = near.length ? ask(c, "Vitality of the Tree", null, wise, listed(near)) : null;
    const t = near.find(({ id }) => id === picked);
    if (!t) return;
    says(c, "Vitality of the Tree", t);
    const amount = rollDamage([{ dice: `${dice}d6`, bonus: 0, type: "healing" }], { rng }).total;
    if (shields(t, amount)) sapped(c, t, amount);
  };
  /**
   * Branches of the Tree: whoever starts a turn near it, friend or foe, can be brought beside it,
   * and then have a Speed of 0. A friend lets it happen, and keeps its Speed.
   */
  const branches = (c: C): void => {
    for (const by of e.combatants) {
      if (by === c || by.character === null || !up(by) || !c.position) continue;
      if (apart(by, c) > 30) continue;
      if (!knows(by, "branches_of_the_tree") || !active(by, "rage")) continue;
      if (!tools.hasReaction(by) || !tools.sees(by, c)) continue;
      const seen = (at: { x: number; y: number }) => tools.seesAt(by, c, at);
      const beside = (at: { x: number; y: number }) =>
        apart(by, { ...c, position: at, altitude: by.altitude }) <= 5 && seen(at);
      // Within 5 feet of the Barbarian, or else the nearest place to it that is free.
      const at =
        tools.nearestPlace(c, 60, beside) ??
        tools.nearestPlace({ ...c, position: by.position }, 60, seen);
      const friend = tools.allied(c.id, by);
      const share = (x: C) => tools.view(x.id).hp / tools.view(x.id).max_hp;
      const beset = (x: C) => foes(x).some((y) => apart(x, y) <= 5);
      const wise =
        apart(by, c) > 5 &&
        (friend ? share(c) < 0.35 && beset(c) && !beset(by) : share(by) >= 0.35);
      const ways = friend
        ? [{ id: "pull", label: "Bring it here" }]
        : [
            { id: "hold", label: "Bring it here, and Speed 0" },
            { id: "pull", label: "Bring it here" },
          ];
      const picked = at && ask(by, "Branches of the Tree", c, wise, ways);
      if (!at || !picked) continue;
      by.used.reaction = true;
      says(by, "Branches of the Tree", c);
      if (!friend && !fails(by, c, "str", dcOf(by, "str"), "Branches of the Tree")) continue;
      tools.teleport(c, { ...at, altitude: by.altitude });
      if (picked !== "hold") return;
      const modifier = ModifierSchema.parse({ speed_zero: true });
      tools.addModifiers(
        c,
        by.id,
        "Branches of the Tree",
        [{ modifier, ends: thisTurn(c) }],
        false,
      );
      return;
    }
  };
  /** Battering Roots: Push or Topple besides the weapon's own mastery property, on its own turn. */
  const roots = (c: C, t: C, line: AttackLine): string | null => {
    if (!isRooted(line) || tools.current()?.id !== c.id || !up(t)) return null;
    if (!knows(c, "battering_roots")) return null;
    const ways = ["topple", "push"]
      .filter((id) => id !== line.mastery?.toLowerCase())
      .map((id) => ({ id, label: named(id) }));
    const fallen = tools.conditionsOf(t).has("prone");
    return ask(c, "Battering Roots", t, ways[0]?.id === "topple" && !fallen, ways);
  };

  // --- Bard ------------------------------------------------------------------------------------
  const danceLine = (c: C): AttackLine | undefined =>
    knows(c, "dazzling_footwork")
      ? tools.view(c.id).attacks.find((x) => x.name === FIST && x.notes.includes(DANCING))
      : undefined;
  /** A use of Bardic Inspiration comes with an Unarmed Strike. */
  const inspires = (c: C, f: FeatureActionLine): void => {
    if (f.inspiration_die && danceLine(c))
      c.granted_attacks = { attack: FIST, count: 1, feature: f.key };
  };
  /** Tandem Footwork: what goes on the Initiative of the Bard and of its friends. */
  const tandem = (ids: readonly string[]): Map<string, number> => {
    const out = new Map<string, number>();
    for (const by of e.combatants) {
      if (!ids.includes(by.id) || by.character === null || !up(by)) continue;
      if (!knows(by, "tandem_footwork") || leftOf(by, "bardic-inspiration") < 1) continue;
      if (tools.conditionsOf(by).has("incapacitated")) continue;
      const band = friends(by).filter((y) => apart(by, y) <= 30 && kit.heeds(y, by));
      // The last die is worth more later, unless several of them get ahead with it.
      const wise = leftOf(by, "bardic-inspiration") > 1 || band.length > 1;
      if (!ask(by, "Tandem Footwork", null, wise, undefined, "initiative_declared")) continue;
      spend(by, "bardic-inspiration");
      const rolled = rolls(by, bardicDie(by), "Tandem Footwork");
      says(by, "Tandem Footwork");
      for (const x of [by, ...band]) out.set(x.id, Math.max(rolled, out.get(x.id) ?? 0));
    }
    return out;
  };
  /** Inspiring Movement, as an enemy ends its turn beside the Bard. */
  const dancesAway = (c: C): void => {
    for (const by of foes(c)) {
      if (by.character === null || apart(by, c) > 5 || !tools.hasReaction(by)) continue;
      if (!knows(by, "inspiring_movement") || !leftOf(by, "bardic-inspiration")) continue;
      if (!tools.sees(by, c) || tools.walks(by) < 10) continue;
      const able = friends(by).filter(
        (x) => apart(by, x) <= 30 && tools.hasReaction(x) && tools.walks(x) >= 10,
      );
      const { hp, max_hp } = tools.view(by.id);
      const ways = [...listed(able.filter((x) => foes(x).some((y) => apart(x, y) <= 5)))];
      for (const x of listed(able)) if (!ways.some(({ id }) => id === x.id)) ways.push(x);
      ways.push({ id: "alone", label: "Alone" });
      const picked = ask(by, "Inspiring Movement", c, hp < 0.7 * max_hp, ways);
      if (!picked) continue;
      by.used.reaction = true;
      spend(by, "bardic-inspiration");
      says(by, "Inspiring Movement");
      const line = danceLine(by);
      if (line && tools.canStrike(by, c, line) && ask(by, "Dazzling Footwork", c, true))
        tools.strikes(by, c, line, []);
      by.free_move = "inspired";
      const ally = able.find(({ id }) => id === picked);
      if (ally) {
        ally.used.reaction = true;
        ally.free_move = "inspired";
      }
      return;
    }
  };
  /** Leading Evasion covers whoever makes the same save beside its Bard. */
  const evades = (targets: readonly C[]): Set<string> => {
    const out = new Set<string>();
    for (const by of targets) {
      if (by.character === null || !knows(by, "leading_evasion")) continue;
      if (tools.conditionsOf(by).has("incapacitated")) continue;
      for (const x of targets)
        if (x === by || (tools.allied(x.id, by) && apart(x, by) <= 5)) out.add(x.id);
    }
    return out;
  };

  // --- Monk ------------------------------------------------------------------------------------
  /** The element that hurts it most, as far as anyone can choose. */
  const elementFor = (t: C): string => {
    const { defenses } = tools.view(t.id);
    const rank = (type: string) =>
      defenses.immunities?.includes(type) ? 2 : defenses.resistances?.includes(type) ? 1 : 0;
    return [...ELEMENTS].sort((a, b) => rank(a) - rank(b))[0] as string;
  };
  /** Elemental Epitome: Resistance to one element, picked anew as each of its turns starts. */
  const attunes = (c: C): void => {
    if (!knows(c, "elemental_epitome") || !active(c, "elemental-attunement")) return;
    const seen = foes(c).flatMap((x) => {
      const { attacks, save_actions } = tools.view(x.id);
      return [
        ...attacks.flatMap((a) => a.damage_parts.map(({ type }) => type as string)),
        ...save_actions.flatMap((a) => a.damage_parts?.map(({ type }) => type as string) ?? []),
      ];
    });
    const count = (type: string) => seen.filter((x) => x === type).length;
    const types = [...ELEMENTS].sort((a, b) => count(b) - count(a));
    const ways = types.map((id) => ({ id, label: named(id) }));
    const picked = ask(c, EPITOME, null, true, ways) ?? types[0];
    const modifier = ModifierSchema.parse({ resistances: [picked] });
    tools.addModifiers(c, c.id, EPITOME, [{ modifier, ends: null }], false);
  };
  /** Destructive Stride: Step of the Wind takes it further, and burns whoever it passes. */
  const strides = (c: C, f: FeatureActionLine): void => {
    if (!f.key.endsWith(":step-of-the-wind") || !knows(c, "elemental_epitome")) return;
    if (!active(c, "elemental-attunement")) return;
    const modifier = ModifierSchema.parse({ speed: 20 });
    tools.addModifiers(c, c.id, "Destructive Stride", [{ modifier, ends: thisTurn(c) }], false);
    c.features_used.push(STRIDE);
  };
  const passes = (c: C): void => {
    if (!c.features_used.includes(STRIDE) || !up(c)) return;
    for (const x of foes(c)) {
      const told = `${STRIDE}:${x.id}`;
      if (apart(c, x) > 5 || c.features_used.includes(told)) continue;
      c.features_used.push(told);
      const part = [{ dice: `1d${martialDie(c)}`, bonus: 0, type: elementFor(x) }];
      rng.note?.({ kind: "because", by: x.id, dice: [], why: "Destructive Stride" });
      const dealt = rollDamage(part, { rng }).parts;
      tools.hurt(
        c,
        x,
        dealt.map((p) => ({ amount: p.total, type: p.type })),
        "Destructive Stride",
      );
    }
  };
  /** Whether an Unarmed Strike's Hand of Harm costs nothing, in a Flurry of Healing and Harm. */
  const freely = (c: C, flurry: boolean): boolean =>
    flurry && (c.features_used.includes(MERCY) || leftOf(c, MERCY) > 0);
  const merciful = (c: C): void => {
    if (c.features_used.includes(MERCY)) return;
    spend(c, MERCY);
    c.features_used.push(MERCY);
  };

  // --- Paladin ---------------------------------------------------------------------------------
  let glorious: C | null = null;
  /** Glorious Defense: the Charisma modifier on the AC of whoever is hit within 10 feet. */
  const guard = (t: C): ParryReaction[] => {
    if (e.round === 0) return [];
    return [t, ...friends(t)].flatMap((by) => {
      if (by.character === null || apart(by, t) > 10 || !tools.hasReaction(by)) return [];
      if (!knows(by, "glorious_defense") || !leftOf(by, "glorious-defense")) return [];
      // "another creature you can see", or itself.
      if (by !== t && !tools.sees(by, t)) return [];
      const bonus = Math.max(1, tools.view(by.id).modifiers.cha);
      const used = () => {
        by.used.reaction = true;
        spend(by, "glorious-defense");
        glorious = by;
        notes.push(
          message("reaction.parry", { name: by.name, feature: "Glorious Defense", bonus }),
        );
        return bonus;
      };
      return [{ name: "Glorious Defense", bonus, likely: bonus, used }];
    });
  };
  const alacrity = (now: C | null): void => {
    for (const by of e.combatants) {
      if (by.character === null || !up(by) || !knows(by, "aura_of_alacrity")) continue;
      const squares = tools.auraOf(by);
      if (!squares) continue;
      for (const x of friends(by)) {
        if (now && x !== now) continue;
        const has = e.marks.some((m) => m.on === x.id && m.label === ALACRITY);
        if ((has && !now) || !tools.standsIn(squares, x)) continue;
        const modifier = ModifierSchema.parse({ speed: 10 });
        const ends = now ? thisTurn(x) : until(x, "end");
        tools.addModifiers(x, by.id, ALACRITY, [{ modifier, ends }], false);
      }
    }
  };
  /** Undying Sentinel: the Hit Points it has instead of 0, unless it is killed outright. */
  const undying = (t: C, died: boolean): number | null => {
    if (died || !knows(t, "undying_sentinel") || !leftOf(t, "undying-sentinel")) return null;
    if (!ask(t, "Undying Sentinel", null, true)) return null;
    spend(t, "undying-sentinel");
    const hp = Math.min(1 + 3 * levelOf(t, "paladin"), tools.view(t.id).max_hp);
    notes.push(message("subclass.stands", { name: t.name, hp }));
    return hp;
  };
  /** Elder Champion: enemies in the aura save badly against its Paladin. */
  const defied = (by: C, t: C, view: Combatant): Combatant => {
    if (by.character === null || tools.allied(t.id, by) || !active(by, "elder-champion"))
      return view;
    const squares = tools.auraOf(by);
    if (!squares || !tools.standsIn(squares, t)) return view;
    const mode = { label: "Elder Champion", mode: "disadvantage" as const, against: false };
    const roll_modes = [
      ...(view.roll_modes ?? []),
      { ...mode, rolls: ["save" as const], abilities: [] },
    ];
    return { ...view, roll_modes };
  };

  // --- attacks ---------------------------------------------------------------------------------
  const attack = (c: C, aim: () => C, line: AttackLine | undefined, facts: AttackFacts) => {
    const fist = isUnarmed(line);
    const attuned = fist && active(c, "elemental-attunement");
    let harmed = false;
    /** Unerring Strike: a miss hits after all, a natural 1 too. */
    const certain = (): boolean => {
      if (!line?.weapon || !active(c, "living-legend")) return false;
      if (tools.current()?.id !== c.id || c.features_used.includes(UNERRING)) return false;
      if (!ask(c, "Living Legend: Unerring Strike", aim(), true)) return false;
      c.features_used.push(UNERRING);
      says(c, "Unerring Strike", aim());
      return true;
    };
    /** `expects`: what the hit should do without anything more. */
    const on_hit = (expects?: number): DamagePart[] => {
      const parts: DamagePart[] = [];
      if (!line || !fist) return parts;
      const t = aim();
      // Empowered Strikes: "once on each of your turns", of the same type as the strike.
      const own = tools.current()?.id === c.id;
      if (own && attuned && knows(c, "elemental_epitome") && !c.features_used.includes(EPITOME)) {
        c.features_used.push(EPITOME);
        const dice = `1d${martialDie(c)}`;
        parts.push({ dice, bonus: 0, type: line.damage_type, from: "Empowered Strikes" });
      }
      if (knows(c, "hand_of_harm") && !c.features_used.includes(HARM)) {
        const free = freely(c, facts.flurry);
        const { defenses } = tools.view(t.id);
        const shrugs =
          defenses.immunities?.includes("necrotic") || defenses.resistances?.includes("necrotic");
        const poisons = knows(c, "physicians_touch") && !kit.immune(c, t, "poisoned");
        const wise = !shrugs || (poisons && !tools.conditionsOf(t).has("poisoned"));
        const known = expects === undefined ? {} : { expects };
        const able = free || leftOf(c, "focus-points") > 0;
        if (able && ask(c, "Hand of Harm", t, wise, undefined, "attack_hits", known)) {
          c.features_used.push(HARM);
          if (free) merciful(c);
          else spend(c, "focus-points");
          says(c, "Hand of Harm", t);
          harmed = true;
          const bonus = tools.view(c.id).modifiers.wis;
          const dice = `1d${martialDie(c)}`;
          parts.push({ dice, bonus, type: "necrotic", from: "Hand of Harm" });
        }
      }
      return parts;
    };
    const done = (hit: Pick<AttackResult, "hit" | "parry">): void => {
      const t = aim();
      const by = hit.parry?.feature === "Glorious Defense" ? glorious : null;
      if (by) glorious = null;
      e.marks = e.marks.filter(
        (m) => !(m.kind === "stepped" && m.on === c.id && (facts.melee || m.word === "any")),
      );
      if (!hit.hit) {
        // "If the attack misses, you can make one weapon attack against the attacker".
        const lines = by && up(by) ? kit.attacksAt(by, c, false).filter((x) => x.weapon) : [];
        if (!by || !lines.length) return;
        const picked = ask(
          by,
          "Glorious Defense",
          c,
          true,
          lines.map(({ name }) => ({ id: name, label: name })),
        );
        const back = lines.find(({ name }) => name === picked);
        if (back) tools.strikes(by, c, back, []);
        return;
      }
      if (!line || !up(t)) return;
      if (harmed && knows(c, "physicians_touch") && !kit.immune(c, t, "poisoned")) {
        tools.applyTo(t, [{ type: "add_condition", condition: "poisoned" }]);
        const how = { source: c.id, label: "Physician's Touch", concentration: false };
        if (tools.conditionsOf(t).has("poisoned"))
          tools.addEffects(t, ["poisoned"], { ...how, ends: until(c, "end") });
      }
      if (attuned && isElement(line.damage_type)) {
        const near = apart(c, t) <= 5;
        const ways = [
          { id: "push", label: "Push" },
          { id: "pull", label: "Pull" },
        ];
        const way = ask(c, "Elemental Attunement", t, near, near ? ways : ways.reverse());
        if (way && fails(c, t, "str", dcOf(c, "wis"), "Elemental Attunement"))
          tools.displace(t, c, 10, way as "push" | "pull");
      }
      const large = !["huge", "gargantuan"].includes(tools.sizeOf(t));
      if (facts.melee && large && active(c, "wilds-ram") && !tools.conditionsOf(t).has("prone")) {
        says(c, "Power of the Wilds: Ram", t);
        tools.applyTo(t, [{ type: "add_condition", condition: "prone" }]);
      }
    };
    return { certain, on_hit, done };
  };
  /** Advantage and Disadvantage: the wolf and the lion of a Wild Heart, and a Shadow Step. */
  const modes = (c: C, t: C, melee: boolean): ModeReason[] => {
    const out: ModeReason[] = [];
    const add = (mode: "advantage" | "disadvantage", label: string) =>
      out.push(modeReason(mode, message("reason.lasting", { name: t.name, label })));
    for (const by of e.combatants) {
      if (by.character === null || by === c || by === t) continue;
      if (tools.allied(c.id, by)) {
        if (!tools.allied(t.id, by) && apart(by, t) <= 5 && active(by, "wilds-wolf") && up(by))
          add("advantage", "Rage of the Wilds: Wolf");
      } else if (apart(by, c) <= 5 && active(by, "wilds-lion") && up(by))
        if (!active(t, "wilds-lion")) add("disadvantage", "Power of the Wilds: Lion");
    }
    const stepped = e.marks.find((m) => m.kind === "stepped" && m.on === c.id);
    if (stepped && (melee || stepped.word === "any")) add("advantage", stepped.label);
    return out;
  };

  // --- turns, and what is looked at after every action -----------------------------------------
  const turnStarts = (c: C): void => {
    // Elder Champion: "At the start of each of your turns, you regain 10 Hit Points", at 0 too.
    if (active(c, "elder-champion") && !tools.sheetOf(c)?.play.dead) {
      tools.mends(c, 10);
      notes.push(message("feature.heals", { name: c.name, amount: 10 }));
    }
    branches(c);
    if (!up(c)) return;
    alacrity(c);
    if (c.character === null) return;
    vitality(c);
    attunes(c);
  };
  const turnEnds = (c: C): void => {
    if (up(c)) dancesAway(c);
    if (active(c, "cloak-of-shadows") && !tools.inShadow(c)) switchOff(c, "cloak-of-shadows");
  };
  const switchOff = (c: C, toggle: string): void => {
    const on = tools.sheetOf(c)?.toggles.find((x) => x.active && x.key.endsWith(`:${toggle}`));
    if (!on) return;
    notes.push(message("toggle.duration_over", { toggle: on.name }));
    tools.play(c, { type: "deactivate", key: on.key });
  };
  const settle = (): boolean => {
    let changed = false;
    for (const c of e.combatants) {
      if (c.character === null) continue;
      const on = tools.sheetOf(c)?.toggles.filter((x) => x.active) ?? [];
      const raging = on.some((x) => x.key.endsWith(":rage"));
      if (!raging)
        for (const { key } of on.filter((x) => /:wilds-\w+$/.test(x.key)))
          tools.play(c, { type: "deactivate", key });
      for (const m of e.marks.filter((x) => x.kind === "tree_life" && x.by === c.id)) {
        if (raging) continue;
        e.marks = e.marks.filter((x) => x !== m);
        const t = e.combatants.find((x) => x.id === m.on);
        const temp = t ? tools.view(t.id).temp_hp : 0;
        if (t && temp && temp <= Number(m.word))
          tools.applyTo(t, [{ type: "set_temp_hp", amount: 0, replace: true }]);
      }
      const attuned = on.some((x) => x.key.endsWith(":elemental-attunement"));
      const resists = e.marks.filter((m) => m.on === c.id && m.label === EPITOME);
      if (resists.length && !attuned) tools.endMarks(resists);
      if (!on.some((x) => x.key.endsWith(":cloak-of-shadows")))
        for (const x of e.effects.filter((y) => y.target === c.id && y.label === CLOAK)) {
          tools.endEffect(x, message("why.duration_over"));
          changed = true;
        }
    }
    if (e.round > 0) alacrity(null);
    return changed;
  };

  // --- features used in a turn -----------------------------------------------------------------
  const far = (c: C, feature: string, feet: number, to: AirPoint | undefined): AirPoint => {
    const at = to && { ...to, x: Math.floor(to.x), y: Math.floor(to.y) };
    tools.checkTeleport(c, feature, feet, at);
    return at as AirPoint;
  };
  /** True when it was one of this group's. */
  const feature = (
    c: C,
    t: C,
    f: FeatureActionLine,
    amount: number | undefined,
    more: { to?: AirPoint; targets: readonly C[] },
  ): boolean => {
    switch (f.subclass) {
      case "travel_along_the_tree": {
        if (f.economy === "free" && !c.toggled_on.some((key) => key.endsWith(":rage")))
          tools.fail(message("refusal.as_rage_starts", { name: c.name, feature: f.name }));
        if (!active(c, "rage"))
          tools.fail(message("refusal.only_while_active", { name: c.name, feature: f.name }));
        const along = more.targets.filter((x) => x !== c);
        const { to } = more;
        const feet = to ? apart(c, { ...c, position: to, altitude: to.altitude ?? 0 }) : 0;
        const long = along.length > 0 || feet > 60;
        const at = far(c, f.name, long ? 150 : 60, to);
        if (along.length > 6 || along.some((x) => apart(c, x) > 10 || !tools.allied(x.id, c)))
          tools.fail(message("refusal.too_many_targets", { feature: f.name, most: 6 }));
        if (long) spend(c, "travel-along-the-tree");
        tools.teleport(c, at);
        for (const x of along) {
          const there = { ...x, position: { x: at.x, y: at.y }, altitude: at.altitude ?? 0 };
          const free = tools.nearestPlace(
            there,
            10,
            (p) => apart(c, { ...there, position: p }) <= 10,
          );
          if (free) tools.teleport(x, { ...free, altitude: there.altitude });
        }
        return true;
      }
      case "shadow_step": {
        const at = more.to;
        const there = at && { ...c, position: { x: at.x, y: at.y }, altitude: at.altitude ?? 0 };
        const dark = tools.inShadow(c) && !!there && tools.inShadow(there);
        const to = far(c, f.name, 60, at);
        // Improved Shadow Step: with a Focus Point the light doesn't matter, and a strike follows.
        const paid = knows(c, "improved_shadow_step") && (!dark || amount !== undefined);
        if (!dark && !paid)
          tools.fail(message("refusal.needs_shadow", { name: c.name, feature: f.name }));
        if (paid) spend(c, "focus-points");
        tools.teleport(c, to);
        e.marks = e.marks.filter((m) => !(m.kind === "stepped" && m.on === c.id));
        const how = { label: "Shadow Step", by: c.id, on: c.id, damage: null };
        e.marks.push({ kind: "stepped", ...how, ends: thisTurn(c) });
        if (paid) c.granted_attacks = { attack: FIST, count: 1, feature: f.key };
        return true;
      }
      case "move_darkness": {
        const dark = e.zones.find((z) => z.by === c.id && z.spell === "darkness" && z.point);
        const { to } = more;
        if (!dark || !to) {
          tools.fail(message("refusal.no_darkness", { name: c.name }));
          return true;
        }
        if (c.features_used.includes(f.key))
          tools.fail(message("refusal.once_each_turn", { feature: f.name }));
        const feet = apart(c, { ...c, position: { x: Math.floor(to.x), y: Math.floor(to.y) } });
        if (feet > 60)
          tools.fail(message("refusal.move_more_feet_turn", { name: c.name, left: 60 }));
        dark.point = { x: to.x, y: to.y };
        c.features_used.push(f.key);
        return true;
      }
      case "cloak_of_shadows": {
        if (!tools.inShadow(c))
          tools.fail(message("refusal.needs_shadow", { name: c.name, feature: f.name }));
        tools.applyTo(c, [{ type: "add_condition", condition: "invisible" }]);
        const how = { source: c.id, label: CLOAK, concentration: false, ends: null };
        tools.addEffects(c, ["invisible"], how);
        return true;
      }
      case "elemental_attunement":
        attunes(c);
        return true;
      case "hand_of_healing":
      case "hand_of_healing_in_flurry": {
        if (f.subclass === "hand_of_healing_in_flurry") {
          const flurry = c.granted_attacks?.feature?.endsWith(":flurry-of-blows");
          if (!flurry || !c.granted_attacks?.count) tools.fail(message("refusal.technique_flurry"));
          else {
            // One strike of each Flurry of Blows, and from level 11 any of them, a few times a day.
            if (c.features_used.includes(HEALED)) merciful(c);
            c.features_used.push(HEALED);
            c.granted_attacks.count -= 1;
          }
        }
        if (!knows(c, "physicians_touch")) return true;
        const has = tools.conditionsOf(t);
        const ways = TOUCHED.filter((id) => has.has(id)).map((id) => ({ id, label: named(id) }));
        const ends = ways.length ? ask(c, "Physician's Touch", t, true, ways) : null;
        if (ends) tools.cure(t, ends, message("why.restored", { spell: "Physician's Touch" }));
        return true;
      }
      case "inspiring_smite": {
        if (!c.features_used.includes(SMITTEN))
          tools.fail(message("refusal.after_a_smite", { name: c.name, feature: f.name }));
        // Once for each Divine Smite.
        c.features_used.splice(c.features_used.indexOf(SMITTEN), 1);
        const near = [c, ...friends(c)].filter((x) => apart(c, x) <= 30);
        const wanted = more.targets.length ? more.targets : near;
        if (wanted.some((x) => !near.includes(x)))
          tools.fail(message("refusal.nobody_in_reach", { name: c.name }));
        const part = [{ dice: "2d8", bonus: levelOf(c, "paladin"), type: "healing" }];
        const total = rollDamage(part, { rng }).total;
        // Shared out evenly among those it does something for, the weakest first.
        const hp = (x: C) => tools.view(x.id).hp;
        let who = [...wanted].sort((a, b) => hp(a) - hp(b));
        const share = () => Math.floor(total / who.length);
        while (who.length > 1 && who.some((x) => tools.view(x.id).temp_hp >= share())) {
          const least = who.filter((x) => tools.view(x.id).temp_hp < share());
          if (!least.length) break;
          who = least;
        }
        let spare = total - share() * who.length;
        const each = share();
        for (const x of who) {
          shields(x, each + (spare > 0 ? 1 : 0));
          spare -= 1;
        }
        return true;
      }
    }
    return false;
  };

  return {
    attack,
    defied,
    evades,
    feature,
    guard,
    inspires,
    modes,
    passes,
    rages,
    roots,
    settle,
    strides,
    tandem,
    turnEnds,
    turnStarts,
    undying,
  };
}

const isElement = (type: string): boolean => (ELEMENTS as readonly string[]).includes(type);
/** A weapon that Battering Roots works with. */
export const isRooted = ({ kind, weapon, properties }: AttackLine): boolean =>
  weapon && kind === "melee" && properties.some((x) => x === "heavy" || x === "versatile");

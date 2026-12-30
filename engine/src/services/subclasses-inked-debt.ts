/**
 * The Path of the Inked Debt, a Barbarian subclass of Allen's own (our addition), from his outline as
 * revised on 29 December 2026: Inked Debts with its Blood, Name the Price, No Debt Outrun, Goats, Iron
 * and Service, The Reckoning and Unpaid Debts. `subclasses.ts` passes these on to `encounter.ts`,
 * which says when somebody is hit or hurt.
 *
 * Every enemy refuses the price: "For automated combat simulations, assume the enemy refuses". So
 * there are no truces here.
 */

import type { EncounterCombatant } from "../models/encounter";
import type { DamageInstance, DamagePart } from "../rules/damage";
import type { AirPoint } from "../rules/grid";
import { message } from "../rules/messages";
import type { AttackLine, FeatureActionLine } from "../rules/sheet";
import type { SubclassTools } from "./subclasses";
import type { SubclassKit } from "./subclasses-second";

type C = EncounterCombatant;

const DEBTS = "Inked Debts";
const PRICE = "Name the Price";
const OUTRUN = "No Debt Outrun";
const RECKONING = "The Reckoning";
const COLLECT = "Goats, Iron and Service";
const BLOOD = "Blood";
/** How far it sees the wounds of its allies, and how far its other features reach. */
const NEAR = 30;
const FAR = 60;

/** A place that somebody can go to, what that costs, and the squares on the way. */
export interface Way {
  readonly at: AirPoint;
  readonly cost: number;
  readonly path: readonly AirPoint[];
}

export interface InkedDebtTools {
  /**
   * Where `t` can go with this much movement, the nearest first, each by the cheapest way.
   * `harmless`: by no way through an area that hurts it.
   */
  waysOf(t: C, feet: number, harmless?: boolean): Way[];
  /** The Speed it can move with where it is now: a flyer in the air flies. */
  moves(t: C): number;
}

export function inkedDebtSubclass(tools: SubclassTools & InkedDebtTools, kit: SubclassKit) {
  const { e, rng } = tools;
  const { knows, up, ask, says, until, fails, apart, foes, friends } = kit;

  const levelOf = (c: C): number =>
    tools.sheetOf(c)?.classes.find((x) => x.class_id === "barbarian")?.level ?? 0;
  /** The Rage Damage bonus by Barbarian level (SRD 5.2.1, page 28). */
  const rageDamage = (c: C): number => {
    const level = levelOf(c);
    return level >= 16 ? 4 : level >= 9 ? 3 : 2;
  };
  const raging = (c: C): boolean =>
    tools.sheetOf(c)?.toggles.some((x) => x.active && x.key.endsWith(":rage")) ?? false;
  const inks = (c: C): boolean => knows(c, "inked_debts") && raging(c);
  const marksOf = (c: C): number => tools.sheetOf(c)?.play.inked ?? 0;
  const gains = (c: C, amount: number, why: string): void => {
    const [had, most] = [marksOf(c), tools.view(c.id).proficiency_bonus];
    const total = Math.min(most, had + amount);
    if (total <= had) return;
    tools.play(c, { type: "set_inked", amount: total });
    rng.note?.({ kind: "inked", by: c.id, dice: [], amount: total - had, total, most, why });
  };
  const spends = (c: C, amount: number, why: string): void => {
    const total = marksOf(c) - amount;
    tools.play(c, { type: "set_inked", amount: total });
    const { proficiency_bonus: most } = tools.view(c.id);
    rng.note?.({ kind: "inked", by: c.id, dice: [], amount: -amount, total, most, why });
  };
  const idle = (c: C): boolean => tools.conditionsOf(c).has("incapacitated");

  // --- Inked Debts ------------------------------------------------------------------------------
  /** Everyone whose marks go by what `by` does to `t`: "you, or an ally within 30 feet of you". */
  const owed = (by: C, t: C): C[] =>
    e.round === 0
      ? []
      : e.combatants.filter(
          (x) =>
            x.character !== null &&
            !tools.allied(by.id, x) &&
            (x === t || (tools.allied(t.id, x) && !tools.isDead(t) && apart(x, t) <= NEAR)) &&
            inks(x) &&
            tools.sees(x, by),
        );
  /** An attack roll of `by` hits `t`. */
  const hit = (by: string, t: string): void => {
    const [from, on] = [by, t].map((id) => e.combatants.find((x) => x.id === id));
    if (from && on) for (const x of owed(from, on)) gains(x, 1, DEBTS);
  };
  /**
   * Whom each effect has hurt already, for each of those who count it: "One instance of that damage
   * gives only 1 mark, no matter how many of you it damages." When it hurts the same one again, that
   * is a new instance.
   */
  const counted = new Map<string, Set<string>>();
  const turnBegins = (): void => counted.clear();
  /** `by` has damaged `t` with an effect that needs a saving throw. */
  const harmed = (by: C, t: C, label: string): void => {
    for (const x of owed(by, t)) {
      const key = JSON.stringify([x.id, by.id, label]);
      const had = counted.get(key);
      if (had && !had.has(t.id)) {
        had.add(t.id);
        continue;
      }
      counted.set(key, new Set([t.id]));
      gains(x, 1, DEBTS);
    }
  };

  // --- Name the Price ---------------------------------------------------------------------------
  /** A Rage has just started. The enemy it names refuses. */
  const rages = (c: C): void => {
    if (e.round === 0 || !knows(c, "name_the_price")) return;
    const seen = foes(c).filter((x) => apart(c, x) <= FAR && tools.sees(c, x));
    if (!seen.length) return;
    seen.sort((a, b) => apart(c, a) - apart(c, b));
    const picked = ask(c, PRICE, null, true, kit.listed(seen));
    const t = seen.find(({ id }) => id === picked);
    if (!t) return;
    says(c, PRICE, t);
    gains(c, rageDamage(c), `${t.name} refuses the price`);
  };

  // --- Blood, and Goats, Iron and Service -------------------------------------------------------
  const attack = (c: C, aim: () => C, line: AttackLine | undefined) => {
    /** "Once on each of your turns, when you hit an enemy with a Strength-based attack". */
    const may = (feature: string): boolean =>
      line?.ability === "str" &&
      c.character !== null &&
      e.round > 0 &&
      tools.current()?.id === c.id &&
      !tools.allied(aim().id, c) &&
      !c.features_used.includes(feature) &&
      inks(c) &&
      marksOf(c) > 0;
    const on_hit = (critical: boolean, known: { expects?: number }): DamagePart[] => {
      if (!line || !may(BLOOD)) return [];
      const most = Math.min(marksOf(c), rageDamage(c));
      const ways = Array.from({ length: most }, (_, i) => ({
        id: `marks-${most - i}`,
        label: `${most - i} ${most - i === 1 ? "mark" : "marks"}`,
      }));
      // How many d6s each mark is.
      const amount = critical ? 2 : 1;
      const said = ask(c, BLOOD, aim(), true, ways, "attack_hits", { ...known, amount });
      const picked = Number(said?.replace("marks-", "") ?? 0);
      if (!picked) return [];
      c.features_used.push(BLOOD);
      spends(c, picked, BLOOD);
      says(c, BLOOD, aim());
      return [{ dice: `${picked}d6`, bonus: 0, type: line.damage_type, from: BLOOD }];
    };
    const done = (): void => {
      if (!may(COLLECT) || !knows(c, "goats_iron_service")) return;
      const t = aim();
      const level = levelOf(c);
      const gets = (x: C) => tools.view(x.id).temp_hp < level;
      const near = [c, ...friends(c)].filter(
        (x) => x === c || (apart(c, x) <= NEAR && tools.sees(c, x)),
      );
      // Whoever has the least left first.
      const left = (x: C) => tools.view(x.id).hp / tools.view(x.id).max_hp;
      const goats = near
        .filter(gets)
        .sort((a, b) => left(a) - left(b))
        .map((x) => ({ id: `goats:${x.id}`, label: `Goats for ${x.name}` }));
      const here = up(t);
      const ways = [
        ...goats,
        ...(here ? [{ id: "iron", label: "Iron" }] : []),
        ...(here && canServe(t) ? [{ id: "service", label: "Service" }] : []),
      ];
      const picked = ways.length ? ask(c, COLLECT, t, true, ways) : null;
      const way = ways.find(({ id }) => id === picked);
      if (!way) return;
      c.features_used.push(COLLECT);
      const friend = near.find(({ id }) => way.id === `goats:${id}`);
      spends(c, 1, friend ? "Goats" : way.label);
      says(c, friend ? "Goats" : way.label, friend ?? t);
      if (friend) {
        tools.applyTo(friend, [{ type: "set_temp_hp", amount: level }]);
        tools.notes.push(message("feature.temp_hp", { name: friend.name, amount: level }));
      } else if (way.id === "iron") {
        e.marks = e.marks.filter((m) => !(m.kind === "ironed" && m.by === c.id && m.on === t.id));
        const ends = until(c, "start");
        e.marks.push({ kind: "ironed", label: "Iron", by: c.id, on: t.id, ends, damage: null });
      } else serves(c, t);
    };
    return { on_hit, done };
  };
  /** Whether half its Speed takes it anywhere. A shark on dry land hardly moves. */
  const canServe = (t: C): boolean => {
    const speed = tools.moves(t);
    if (speed < 10) return false;
    return tools.walks(t) >= 10 || tools.waysOf(t, Math.floor(speed / 2), true).length > 0;
  };
  /** Service: `t` moves along a path that `c` picks, "up to half its Speed". */
  const serves = (c: C, t: C): void => {
    const { modifiers, proficiency_bonus: bonus } = tools.view(c.id);
    if (!fails(c, t, "wis", 8 + modifiers.str + bonus, "Service")) return;
    const half = Math.floor(tools.moves(t) / 2);
    // On the ground every foot costs an extra one.
    const feet = tools.conditionsOf(t).has("prone") ? Math.floor(half / 2) : half;
    const others = friends(c);
    const off = (at: AirPoint) => {
      const there = { ...t, position: { x: at.x, y: at.y } };
      return others.length ? Math.min(...others.map((x) => apart(x, there))) : 0;
    };
    const ways = tools.waysOf(t, feet, true).map((way) => ({ ...way, off: off(way.at) }));
    // The furthest from its friends first.
    ways.sort((a, b) => b.off - a.off || a.cost - b.cost);
    const to = goes(c, "Service", t, ways, true);
    if (to) tools.walksTo(t, to.at, half, { why: "Service", path: to.path, forced: true });
  };
  /** Which of these places it picks. */
  const goes = (c: C, feature: string, on: C | null, ways: readonly Way[], wise: boolean) => {
    const idOf = ({ at }: Way) => `go:${at.x},${at.y}`;
    const options = ways.map((way) => ({
      id: idOf(way),
      label: `move to ${way.at.x},${way.at.y}`,
    }));
    const picked = ways.length ? ask(c, feature, on, wise, options) : null;
    return ways.find((way) => idOf(way) === picked);
  };
  /** Iron: "that hit deals half damage", and then it is over. */
  const halves = (c: C, instances: readonly DamageInstance[]): DamageInstance[] => {
    const irons = e.marks.filter((m) => m.kind === "ironed" && m.on === c.id);
    if (!irons.length) return [...instances];
    e.marks = e.marks.filter((m) => !irons.includes(m));
    const name = e.combatants.find((x) => x.id === irons[0]?.by)?.name ?? c.name;
    tools.notes.push(message("reaction.halves", { name, reaction: "Iron" }));
    const halved = instances.map((d) => ({ ...d, amount: Math.floor(d.amount / 2) }));
    const sum = (all: readonly DamageInstance[]) => all.reduce((n, d) => n + d.amount, 0);
    const does = `halves the hit with Iron, ${sum(instances)} damage to ${sum(halved)}`;
    rng.note?.({ kind: "tells", by: irons[0]?.by ?? c.id, dice: [], does });
    return halved;
  };

  // --- movement of its own ----------------------------------------------------------------------
  /** Its Speed, less what it takes to stand up first. */
  const feetOf = (c: C): number => {
    const speed = tools.walks(c);
    return tools.conditionsOf(c).has("prone") ? speed - Math.floor(speed / 2) : speed;
  };
  const stands = (c: C): void => {
    if (tools.conditionsOf(c).has("prone"))
      tools.applyTo(c, [{ type: "remove_condition", condition: "prone" }]);
  };
  const walks = (c: C, way: Way, feet: number, why: string): void => {
    stands(c);
    tools.walksTo(c, way.at, feet, { why, path: way.path });
  };
  const standing = (c: C, at: AirPoint): C => ({
    ...c,
    position: { x: at.x, y: at.y },
    altitude: at.altitude ?? 0,
  });

  // --- No Debt Outrun ---------------------------------------------------------------------------
  /** The turn of `t` ends. */
  const turnEnds = (t: C): void => {
    if (e.round === 0 || !up(t)) return;
    for (const c of tools.inTurnOrder()) {
      if (c.character === null || !up(c) || idle(c) || tools.allied(t.id, c)) continue;
      if (!knows(c, "no_debt_outrun") || !inks(c) || marksOf(c) < 1) continue;
      const now = apart(c, t);
      if (now <= 5 || now > FAR || !tools.hasReaction(c) || !tools.sees(c, t)) continue;
      const reach = Math.max(5, ...strong(c).map((x) => x.reach ?? 5));
      const ways = tools
        .waysOf(c, feetOf(c))
        .map((way) => ({ ...way, away: apart(standing(c, way.at), t) }))
        .filter(({ away }) => away < now);
      // Within reach of it by the shortest way, or else as near as can be.
      const gap = ({ away }: { away: number }) => Math.max(reach, away);
      ways.sort((a, b) => gap(a) - gap(b) || a.cost - b.cost);
      // Good when it couldn't get to anyone with its next move.
      const nearest = Math.min(...foes(c).map((x) => apart(c, x)));
      const wise = nearest > tools.walks(c) + reach;
      const to = goes(c, OUTRUN, t, ways, wise);
      if (!to) continue;
      c.used.reaction = true;
      spends(c, 1, OUTRUN);
      says(c, OUTRUN, t);
      walks(c, to, feetOf(c), OUTRUN);
      if (!up(t)) return;
    }
  };

  // --- The Reckoning ----------------------------------------------------------------------------
  /** Its Strength-based melee attacks, the hardest first. */
  const strong = (c: C): AttackLine[] => {
    const worth = (x: AttackLine) =>
      x.damage_parts.reduce((sum, p) => {
        const [count = 0, sides = 0] = (p.dice ?? "0d0").split("d").map(Number);
        return sum + (count * (sides + 1)) / 2 + p.bonus;
      }, 0);
    return tools
      .view(c.id)
      .attacks.filter((x) => !x.granted_only && x.kind === "melee" && x.ability === "str")
      .sort((a, b) => worth(b) - worth(a));
  };
  /** The nearest place from which it could make this attack. */
  const placeFor = (c: C, t: C, line: AttackLine, ways: readonly Way[]): Way | undefined => {
    const was = { position: c.position, altitude: c.altitude };
    const fits = ways.filter(({ at }) => apart(standing(c, at), t) <= (line.reach ?? 5));
    const found = fits.slice(0, 12).find(({ at }) => {
      c.position = { x: at.x, y: at.y };
      c.altitude = at.altitude ?? 0;
      return tools.canStrike(c, t, line);
    });
    c.position = was.position;
    c.altitude = was.altitude;
    return found;
  };
  const reckons = (c: C, f: FeatureActionLine): void => {
    if (!inks(c))
      tools.fail(message("refusal.only_while_active", { name: c.name, feature: f.name }));
    const owing = foes(c).filter((x) => apart(c, x) <= NEAR && tools.sees(c, x));
    if (!owing.length) tools.fail(message("refusal.nobody_in_reach", { name: c.name }));
    says(c, RECKONING);
    // "every enemy chooses, then your marks refill, then you move and attack".
    const { proficiency_bonus: most } = tools.view(c.id);
    gains(c, most, "they refuse to kneel");
    const done = new Set<string>();
    let feet = feetOf(c);
    // Its move begins with standing up, also when an enemy is within reach already. It can't at Speed 0.
    if (feet > 0) stands(c);
    const here = (): Way => ({
      at: { ...(c.position ?? { x: 0, y: 0 }), altitude: c.altitude },
      cost: 0,
      path: [],
    });
    const moves = (way: Way): void => {
      if (!way.path.length) return;
      walks(c, way, feet, RECKONING);
      feet -= way.cost;
    };
    for (let struck = 0; struck < most && up(c) && !idle(c); struck++) {
      const places = [here(), ...tools.waysOf(c, feet)];
      const able = owing
        .filter((t) => up(t) && !done.has(t.id))
        .flatMap((t) =>
          strong(c)
            .flatMap((line) => {
              const way = placeFor(c, t, line, places);
              return way ? [{ t, line, way }] : [];
            })
            // Its hardest attack goes by the enemy alone.
            .map((one, i) => ({ ...one, id: i ? `${one.t.id}:${one.line.name}` : one.t.id })),
        );
      if (!able.length) break;
      const hp = (x: C) => tools.view(x.id).hp;
      able.sort((a, b) => a.way.cost - b.way.cost || hp(a.t) - hp(b.t));
      const options = able.map(({ id, t, line, way: { cost } }) => ({
        id,
        label: `${line.name} at ${t.name}${cost ? `, ${cost} feet on` : ""}`,
      }));
      const picked = ask(c, RECKONING, null, true, options);
      const one = able.find(({ id }) => id === picked);
      if (!one) break;
      done.add(one.t.id);
      moves(one.way);
      if (!up(c) || !tools.canStrike(c, one.t, one.line)) continue;
      // An attack roll against an enemy keeps the Rage going.
      c.extended = true;
      tools.strikes(c, one.t, one.line, []);
    }
    // What is left of the move, wherever it wants to end.
    const rest = up(c) && !idle(c) ? tools.waysOf(c, feet) : [];
    const last = goes(c, RECKONING, null, rest, false);
    if (last) moves(last);
  };
  /** True when it was this one's. */
  const feature = (c: C, f: FeatureActionLine): boolean => {
    if (f.subclass !== "the_reckoning") return false;
    reckons(c, f);
    return true;
  };

  return { attack, feature, halves, harmed, hit, rages, turnBegins, turnEnds };
}

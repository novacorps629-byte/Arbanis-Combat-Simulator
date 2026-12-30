/**
 * The Lampbearer, a Ranger subclass of Allen's own (our addition), from his outline of 29 December
 * 2026: The Kept Lamp, Come to the Light, Light One from Another and The Lamp Goes Dark.
 * `subclasses.ts` passes these on to `encounter.ts`. The lamps themselves are `lamps` in the
 * encounter. Waylights are for finding the way and do nothing in a fight.
 */

import type { EncounterCombatant, Lamp } from "../models/encounter";
import type { GridPoint, GridSpace } from "../rules/areas";
import type { DamagePart } from "../rules/damage";
import { message } from "../rules/messages";
import type { FeatureActionLine } from "../rules/sheet";
import type { SubclassTools } from "./subclasses";
import type { Way } from "./subclasses-inked-debt";
import type { SubclassKit } from "./subclasses-second";

type C = EncounterCombatant;

export const LAMP = "The Kept Lamp";
const KINDLING = "Kindling";
export const SHOWS = "It Shows Them Up";
const GROUND = "Safe Ground";
const CALL = "The Call";
const SECOND = "Light One from Another";
const DARK = "The Lamp Goes Dark";
const SMOTHER = "Smother the lamp";
/** What is in `features_used` once a lamp has been set or picked up this turn. */
export const MOVED = "lamp-moved";
/** How far from the lamp its owner can end a turn. */
const LEASH = 120;

export const lampId = (by: string): string => `${by}:lamp`;
const flameId = (by: string): string => `${by}:flame`;
/** The lamp of someone who hasn't done anything with it yet: carried and open. */
export const newLamp = (by: string): Lamp => ({
  id: lampId(by),
  by,
  bearer: by,
  second: false,
  at: null,
  shut: false,
  kindled: null,
});

export interface LampTools {
  /** Where a lamp is, or `null` for one that is on no map, or on another plane. */
  lampSpace(lamp: Lamp): GridSpace | null;
  /** The same for a creature. */
  spaceIfHere(c: C): GridSpace | null;
  spacesApart(a: GridSpace, b: GridSpace): number;
  /** Whether a creature is in the light of a kindled lamp. */
  inLight(lamp: Lamp, x: C): boolean;
  /** Whether nothing solid is between a creature and a square. */
  clearTo(c: C, at: GridPoint): boolean;
  /** Whether something can be put down in a square, whoever stands there. */
  surfaceAt(at: GridPoint): boolean;
}

export function lampbearerSubclass(tools: SubclassTools & LampTools, kit: SubclassKit) {
  const { e, rng, notes } = tools;
  const { knows, up, ask, says, until, fails, foes, friends, listed } = kit;

  const find = (id: string): C | undefined => e.combatants.find((x) => x.id === id);
  const lamps = (): Lamp[] => e.lamps ?? [];
  const mainOf = (by: string): Lamp | undefined => lamps().find((l) => l.by === by && !l.second);
  const flameOf = (by: string): Lamp | undefined => lamps().find((l) => l.by === by && l.second);
  const kindledOf = (by: string) => mainOf(by)?.kindled ?? null;
  const levelOf = (c: C): number =>
    tools.sheetOf(c)?.classes.find((x) => x.class_id === "ranger")?.level ?? 0;
  const dcOf = (c: C): number =>
    tools.sheetOf(c)?.spellcasting.find((x) => x.list === "ranger")?.save_dc ?? 10;
  const idle = (c: C): boolean => tools.conditionsOf(c).has("incapacitated");
  const gone = (c: C | undefined): boolean => !c || tools.outOfFight(c);
  /** The kindled lights of one Lampbearer. */
  const lightsOf = (by: string): Lamp[] => {
    const [lamp, flame] = [mainOf(by), flameOf(by)];
    return lamp?.kindled ? [lamp, ...(flame ? [flame] : [])] : [];
  };
  const lit = (by: string, x: C): boolean => lightsOf(by).some((l) => tools.inLight(l, x));
  /** For the log. */
  const told = (
    by: string,
    does: "kindled" | "passed" | "set" | "drops" | "taken" | "shut" | "opened" | "out" | "clings",
    more: { on?: string; at?: GridPoint; from?: GridPoint; second?: boolean; why?: string } = {},
  ): void => rng.note?.({ kind: "lamp", by, dice: [], does, ...more });

  // --- kindling, and its end --------------------------------------------------------------------
  const usesOf = (c: C, id: string) =>
    tools.sheetOf(c)?.play.uses.find((u) => u.key.endsWith(`:${id}`));
  /** What pays for a kindling: a use of its own, and only without one a spell slot. */
  const payment = (c: C): (() => void) | null => {
    const sheet = tools.sheetOf(c);
    const dark = usesOf(c, "lamp-goes-dark");
    if (!sheet || !knows(c, "kept_lamp") || (dark && dark.spent >= dark.max)) return null;
    const own = usesOf(c, "kindling");
    if (own && own.spent < own.max) return () => tools.play(c, { type: "use", key: own.key });
    const slot = sheet.play.spell_slots.find((x) => x.spent < x.total);
    if (slot) return () => tools.play(c, { type: "spend_slot", level: slot.level });
    const pact = sheet.play.pact_magic;
    if (pact && pact.spent < pact.slots) return () => tools.play(c, { type: "spend_pact_slot" });
    return null;
  };
  /** The light that clings comes off with the kindling. */
  const unmark = (by: string): void => {
    e.marks = e.marks.filter((m) => !(m.label === SHOWS && m.word === by));
  };
  const flameOut = (by: string, why: string): void => {
    if (!flameOf(by)) return;
    e.lamps = lamps().filter((l) => !(l.by === by && l.second));
    told(by, "out", { second: true, why });
    notes.push(message("lamp.flame_out", { name: find(by)?.name ?? by }));
  };
  const goesOut = (by: string, why: string): void => {
    const lamp = mainOf(by);
    if (!lamp?.kindled) return;
    lamp.kindled = null;
    e.lamps = lamps().filter((l) => !(l.by === by && l.second));
    unmark(by);
    told(by, "out", { why });
    notes.push(message("lamp.out", { name: find(by)?.name ?? by }));
  };
  const kindles = (c: C): void => {
    const pays = payment(c);
    if (!pays) {
      tools.fail(message("refusal.none_left", { name: c.name, feature: KINDLING }));
      return;
    }
    pays();
    // "It ends early if you kindle the lamp again".
    if (kindledOf(c.id)) goesOut(c.id, KINDLING);
    if (!mainOf(c.id)) e.lamps = [...lamps(), newLamp(c.id)];
    const lamp = mainOf(c.id) as Lamp;
    lamp.shut = false;
    lamp.kindled = { left: 10, rested: [], called: false };
    told(c.id, "kindled");
    notes.push(message("lamp.kindled", { name: c.name }));
    if (!knows(c, "light_one_from_another")) return;
    const near = friends(c).filter((x) => kit.apart(c, x) <= 20 && tools.sees(c, x));
    near.sort((a, b) => kit.apart(c, a) - kit.apart(c, b));
    const picked = near.length ? ask(c, SECOND, null, true, listed(near)) : null;
    const x = near.find(({ id }) => id === picked);
    if (!x) return;
    e.lamps = [...lamps(), { ...newLamp(c.id), id: flameId(c.id), bearer: x.id, second: true }];
    told(c.id, "passed", { on: x.id });
    notes.push(message("lamp.passed", { name: c.name, target: x.name }));
  };
  /** "You can also kindle it as part of the Bonus Action you use to cast Hunter's Mark or transfer" it. */
  const along = (c: C): void => {
    if (e.round === 0 || !up(c) || !payment(c)) return;
    if (ask(c, KINDLING, null, !kindledOf(c.id))) kindles(c);
  };
  /** True when it was this one's. */
  const feature = (c: C, f: FeatureActionLine): boolean => {
    if (f.subclass !== "kindle_lamp") return false;
    kindles(c);
    return true;
  };

  // --- carrying, setting and smothering ---------------------------------------------------------
  const theLamp = (id: string): Lamp => {
    const had = lamps().find((l) => l.id === id);
    if (had) return had;
    const by = e.combatants.find((x) => lampId(x.id) === id);
    if (!by || !knows(by, "kept_lamp")) tools.fail(message("refusal.no_lamp", { lamp: id }));
    const fresh = newLamp(by.id);
    e.lamps = [...lamps(), fresh];
    return fresh;
  };
  const feetTo = (c: C, at: GridPoint): number => {
    const here = tools.spaceIfHere(c);
    return here ? tools.spacesApart(here, { position: at, size: 1 }) : Number.POSITIVE_INFINITY;
  };
  /** How far away it can set this lamp, or pick it up from. */
  const throwOf = (c: C, lamp: Lamp): number =>
    !lamp.second && knows(c, "come_to_the_light") ? 30 : 5;
  const once = (c: C): void => {
    if (c.features_used.includes(MOVED)) tools.fail(message("refusal.lamp_once", { name: c.name }));
    c.features_used.push(MOVED);
  };
  const holder = (c: C, lamp: Lamp): void => {
    if (lamp.bearer !== c.id) tools.fail(message("refusal.lamp_not_its", { name: c.name }));
  };
  const sets = (c: C, id: string, to: GridPoint | undefined): void => {
    const lamp = theLamp(id);
    holder(c, lamp);
    if (lamp.at || !to || !tools.surfaceAt(to))
      tools.fail(message("refusal.lamp_place", { name: c.name }));
    const feet = feetTo(c, to);
    const far = feet > 5;
    if (feet > throwOf(c, lamp) || !tools.clearTo(c, to) || (far && !tools.seesAt(c, c, to)))
      tools.fail(message("refusal.lamp_place", { name: c.name }));
    once(c);
    lamp.at = { x: to.x, y: to.y };
    const from = far && c.position ? { from: { x: c.position.x, y: c.position.y } } : {};
    told(c.id, "set", { at: lamp.at, second: lamp.second, ...from });
    if (!lamp.second) calls(c, lamp);
  };
  const takes = (c: C, id: string): void => {
    const lamp = theLamp(id);
    holder(c, lamp);
    if (!lamp.at || feetTo(c, lamp.at) > throwOf(c, lamp) || !tools.clearTo(c, lamp.at))
      tools.fail(message("refusal.lamp_too_far", { name: c.name }));
    once(c);
    lamp.at = null;
    told(c.id, "taken", { second: lamp.second });
  };
  const shutters = (c: C, id: string, shut: boolean): void => {
    const lamp = theLamp(id);
    holder(c, lamp);
    if (lamp.second || lamp.kindled || lamp.shut === shut)
      tools.fail(message("refusal.lamp_shutter", { name: c.name }));
    lamp.shut = shut;
    told(c.id, shut ? "shut" : "opened");
  };
  /** Whether `c` could smother this lamp from where it is. */
  const smothers = (c: C, id: string): void => {
    const lamp = lamps().find((l) => l.id === id);
    const by = lamp && find(lamp.by);
    if (!lamp?.at || !by || !lightsOf(lamp.by).includes(lamp) || tools.allied(c.id, by))
      tools.fail(message("refusal.no_lamp", { lamp: id }));
    if (feetTo(c, lamp.at) > 5) tools.fail(message("refusal.lamp_too_far", { name: c.name }));
    if (fails(by, c, "wis", dcOf(by), SMOTHER)) return;
    if (lamp.second) flameOut(lamp.by, SMOTHER);
    else goesOut(lamp.by, SMOTHER);
  };

  // --- The Call ---------------------------------------------------------------------------------
  /** Its Speed, less what it takes to stand up first. */
  const feetOf = (c: C): number => {
    const speed = tools.walks(c);
    return tools.conditionsOf(c).has("prone") ? speed - Math.floor(speed / 2) : speed;
  };
  const calls = (c: C, lamp: Lamp): void => {
    if (!lamp.kindled || lamp.kindled.called || !lamp.at || !knows(c, "come_to_the_light")) return;
    const spot: GridSpace = { position: lamp.at, size: 1 };
    const off = (x: C, at?: GridPoint): number => {
      const here = tools.spaceIfHere(x);
      return here
        ? tools.spacesApart(at ? { ...here, position: { x: at.x, y: at.y } } : here, spot)
        : Number.POSITIVE_INFINITY;
    };
    for (const x of tools.inTurnOrder()) {
      if (x === c || !up(x) || !tools.allied(x.id, c) || idle(x) || !tools.hasReaction(x)) continue;
      const now = off(x);
      if (now > 60 || now === 0 || !tools.seesAt(x, c, lamp.at)) continue;
      const ways: (Way & { away: number })[] = tools
        .waysOf(x, feetOf(x))
        .map((way) => ({ ...way, away: off(x, way.at) }))
        .filter(({ away }) => away < now);
      ways.sort((a, b) => a.away - b.away || a.cost - b.cost);
      if (!ways.length) continue;
      const idOf = ({ at }: Way) => `go:${at.x},${at.y}`;
      const options = ways.map((way) => ({
        id: idOf(way),
        label: `move to ${way.at.x},${way.at.y}`,
      }));
      const { hp, max_hp } = tools.view(x.id);
      // Good for somebody hurt who isn't in the light yet, and can still rest in it.
      const wise = now > 20 && hp < max_hp && diceOf(x) > 0 && !lamp.kindled.rested.includes(x.id);
      const picked = ask(x, CALL, c, wise, options);
      const to = ways.find((way) => idOf(way) === picked);
      if (!to) continue;
      lamp.kindled.called = true;
      x.used.reaction = true;
      says(x, CALL);
      const feet = feetOf(x);
      if (tools.conditionsOf(x).has("prone"))
        tools.applyTo(x, [{ type: "remove_condition", condition: "prone" }]);
      tools.walksTo(x, to.at, feet, { why: CALL, path: to.path });
      if (!lamp.kindled) return;
    }
  };

  // --- Hit Point Dice ---------------------------------------------------------------------------
  /** How many it has left. A stat block has none to spend. */
  const diceOf = (c: C): number =>
    c.character === null
      ? 0
      : (tools.sheetOf(c)?.play.hit_dice.reduce((sum, x) => sum + x.total - x.spent, 0) ?? 0);
  /** Spends and rolls that many, the biggest first, and says how much it regains. */
  const rolls = (c: C, count: number, why: string): number => {
    let sum = 0;
    for (let i = 0; i < count; i++) {
      const sheet = tools.sheetOf(c);
      const die = Math.max(
        0,
        ...(sheet?.play.hit_dice ?? []).filter((x) => x.spent < x.total).map((x) => x.die),
      );
      if (!sheet || !die) break;
      const { heals_most, modifiers } = tools.view(c.id);
      const rolled = heals_most ? die : rng.int(1, die);
      const twice = sheet.rules.includes("wound_closure") ? 2 : 1;
      const total = twice * Math.max(1, rolled + modifiers.con);
      rng.note?.({ kind: "hit_die", by: c.id, dice: [rolled], total, why });
      tools.play(c, { type: "spend_hit_die", die, rolled: true });
      sum += total;
    }
    return sum;
  };
  /** How many dice it wants to spend, of at most `most`. */
  const dice = (c: C, why: string, most: number, missing: number): number => {
    const can = Math.min(most, diceOf(c));
    if (can < 1 || missing < 1 || !tools.canHeal(c)) return 0;
    const { die = 8 } = tools.sheetOf(c)?.play.hit_dice.find((x) => x.spent < x.total) ?? {};
    const each = Math.max(1, (die + 1) / 2 + tools.view(c.id).modifiers.con);
    // As many as it takes to be whole again comes first.
    const best = Math.min(can, Math.max(1, Math.round(missing / each)));
    const counts = Array.from({ length: can }, (_, i) => i + 1);
    counts.sort((a, b) => Math.abs(a - best) - Math.abs(b - best) || a - b);
    const options = counts.map((n) => ({
      id: `dice-${n}`,
      label: `${n} Hit Point ${n === 1 ? "Die" : "Dice"}`,
    }));
    const picked = ask(c, why, null, missing >= each / 2, options);
    return Number(picked?.replace("dice-", "") ?? 0);
  };
  /** Safe Ground: "in the light of the set lamp", or of the flame when that is set. */
  const rests = (c: C): void => {
    for (const lamp of lamps().filter((l) => l.kindled)) {
      const by = find(lamp.by);
      const { hp, max_hp } = tools.view(c.id);
      if (hp < 1 || hp >= max_hp || !by || !lamp.kindled) continue;
      if (lamp.kindled.rested.includes(c.id) || (by !== c && !tools.allied(c.id, by))) continue;
      if (!lightsOf(by.id).some((l) => l.at && tools.inLight(l, c))) continue;
      const count = dice(c, GROUND, levelOf(by) >= 11 ? 2 : 1, max_hp - hp);
      if (!count) continue;
      lamp.kindled.rested.push(c.id);
      says(c, GROUND);
      tools.mends(c, rolls(c, count, GROUND));
    }
  };

  // --- turns, and what is looked at after every action ------------------------------------------
  const turnStarts = (c: C): void => {
    if (e.round === 0) return;
    const lamp = mainOf(c.id);
    if (lamp?.kindled) {
      if (lamp.kindled.left <= 1) goesOut(c.id, "the minute is over");
      else lamp.kindled.left -= 1;
    }
    if (up(c)) rests(c);
  };
  const beyond = (a: GridSpace | null, b: GridSpace | null): boolean =>
    !a || !b || tools.spacesApart(a, b) > LEASH;
  const turnEnds = (c: C): void => {
    const far = "it is too far away";
    for (const lamp of [...lamps()]) {
      if (lamp.second || !lamp.kindled) continue;
      const there = tools.lampSpace(lamp);
      if (lamp.by === c.id && beyond(tools.spaceIfHere(c), there)) goesOut(c.id, far);
      const flame = flameOf(lamp.by);
      if (!flame || (c.id !== flame.by && c.id !== flame.bearer)) continue;
      const at = tools.lampSpace(flame);
      const left = c.id === flame.bearer && beyond(tools.spaceIfHere(c), at);
      if (left || beyond(at, there)) flameOut(lamp.by, far);
    }
  };
  const settle = (): void => {
    for (const lamp of [...lamps()]) {
      if (!lamps().includes(lamp) || !lightsOf(lamp.by).includes(lamp)) continue;
      if (gone(find(lamp.by))) {
        goesOut(lamp.by, "its bearer is dead");
        continue;
      }
      const bearer = find(lamp.bearer);
      if (!bearer || gone(bearer)) {
        flameOut(lamp.by, "its bearer is dead");
        continue;
      }
      if (lamp.at || !bearer.position || !idle(bearer)) continue;
      lamp.at = { x: bearer.position.x, y: bearer.position.y };
      told(bearer.id, "drops", { at: lamp.at, second: lamp.second });
    }
  };

  // --- It Shows Them Up -------------------------------------------------------------------------
  const attack = (c: C, aim: () => C) => {
    let shown: string | null = null;
    const on_hit = (expects: { expects?: number }): DamagePart[] => {
      const t = aim();
      if (e.round === 0 || tools.current()?.id !== c.id || c.features_used.includes(SHOWS))
        return [];
      const by = lamps().find(
        (l) => l.bearer === c.id && lightsOf(l.by).includes(l) && lit(l.by, t),
      );
      if (!by || !ask(c, SHOWS, t, true, undefined, "attack_hits", expects)) return [];
      c.features_used.push(SHOWS);
      shown = by.by;
      says(c, SHOWS, t);
      return [{ dice: "1d6", bonus: 0, type: "radiant", from: SHOWS }];
    };
    const done = (): void => {
      const t = aim();
      if (!shown || !up(t) || !kindledOf(shown)) return;
      e.marks = e.marks.filter((m) => !(m.label === SHOWS && m.by === c.id && m.on === t.id));
      const what = { label: SHOWS, by: c.id, on: t.id, damage: null, word: shown };
      for (const kind of ["revealed", "no_opportunity_attacks"] as const)
        e.marks.push({ ...what, kind, ends: until(c, "start") });
      told(c.id, "clings", { on: t.id });
    };
    return { on_hit, done };
  };

  // --- The Lamp Goes Dark -----------------------------------------------------------------------
  /** Whose last light is still to blind somebody. */
  const flaring: { by: C; inside: C[] }[] = [];
  /**
   * `t` would drop to 0 Hit Points or die: the Hit Points it has instead, or `null`. `keeps`: what
   * it has left when it would have died without losing them.
   */
  const darkens = (t: C, keeps = 1): number | null => {
    if (e.round === 0) return null;
    for (const lamp of lamps().filter((l) => l.kindled)) {
      const by = find(lamp.by);
      if (!by || gone(by) || !knows(by, "lamp_goes_dark")) continue;
      if ((by !== t && !tools.allied(t.id, by)) || !lit(by.id, t)) continue;
      const use = usesOf(by, "lamp-goes-dark");
      if (!use || use.spent >= use.max || !ask(by, DARK, t, true)) continue;
      tools.play(by, { type: "use", key: use.key });
      says(by, DARK, t);
      const { max_hp } = tools.view(t.id);
      const hp = Math.max(1, keeps);
      const most = tools.view(by.id).proficiency_bonus;
      const count = dice(t, `${DARK}: Hit Point Dice`, most, max_hp - hp);
      const total = Math.min(max_hp, hp + rolls(t, count, DARK));
      flaring.push({ by, inside: foes(by).filter((x) => lit(by.id, x)) });
      goesOut(by.id, DARK);
      return total;
    }
    return null;
  };
  /** "Third, the last of the light flares", once the creature has its Hit Points. */
  const flares = (): void => {
    for (const { by, inside } of flaring.splice(0)) {
      for (const x of inside) {
        if (!up(x) || kit.immune(by, x, "blinded")) continue;
        if (!fails(by, x, "con", dcOf(by), DARK, ["blinded"])) continue;
        tools.applyTo(x, [{ type: "add_condition", condition: "blinded" }]);
        if (!tools.conditionsOf(x).has("blinded")) continue;
        const how = { source: by.id, label: DARK, concentration: false, ends: until(x, "end") };
        tools.addEffects(x, ["blinded"], how);
      }
    }
  };

  return {
    along,
    attack,
    darkens,
    feature,
    flares,
    sets,
    settle,
    shutters,
    smothers,
    takes,
    turnEnds,
    turnStarts,
  };
}

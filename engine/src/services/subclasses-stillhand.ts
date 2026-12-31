/**
 * The Stillhand, a Rogue subclass of Allen's own (our addition), from his approved text of 29
 * December 2026: silent signals that let the allies around it move, hide and strike, and a sense for
 * who walks on the same ground. None of it is magic. `subclasses.ts` calls these at the same moments as its own.
 *
 * Its "file" is everyone on its side, except creatures that somebody has called or summoned: those
 * haven't had the hour it takes to learn the signs.
 */

import type { DamageType, SpellDef } from "../models/content";
import type { EncounterCombatant } from "../models/encounter";
import type { AirPoint } from "../rules/grid";
import { message } from "../rules/messages";
import { type AttackLine, type FeatureActionLine, isUnarmed } from "../rules/sheet";
import type { SubclassTools } from "./subclasses";
import type { SubclassKit } from "./subclasses-second";

type C = EncounterCombatant;
type Way = { id: string; label: string };

const SIGNAL = "Hand Signal";
/** The two are asked about apart, because they are worth different things to different allies. */
const GOES = `${SIGNAL}: Move`;
const VANISHES = `${SIGNAL}: Vanish`;
const POINT = "Point";
const FIRST = "First Sign";
const CLOSED = "The Closed Hand";
const CLOSED_USE = "closed-hand";
/** How far it feels steps on level 3, and with Felt Through the Floor. */
const GROUND = 30;
const FLOOR = 60;
/** What ends a plain Read the Ground: "until you move or take another action". */
const ENDS_IT = new Set([
  "attack",
  "batter",
  "cast",
  "dash",
  "deed",
  "disengage",
  "dodge",
  "escape",
  "feature",
  "help",
  "hide",
  "influence",
  "move",
  "ready",
  "search",
  "stand",
  "study",
  "unarmed",
  "use_item",
  "utilize",
]);

export interface StillhandTools {
  /** Only trying out whether something is allowed: nobody is asked. */
  readonly trial: boolean;
  /** Whether it meets the requirements of the Hide action where it stands. */
  canHide(c: C): boolean;
  /** One Stealth check of `c` for itself and these others: its total, or `null` when it fails. */
  sharedStealth(c: C, others: readonly C[]): number | null;
  /** It is hidden, with this total. */
  hides(c: C, total: number): void;
  /** Whether it stands on solid ground: not in the air, and not in water. */
  grounded(c: C): boolean;
  /** Its cantrips with a casting time of an action that harm one creature, and can be cast at `t` now. */
  cantripsAt(c: C, t: C): SpellDef[];
  /** Casts one of them at `t`, as part of something else. */
  castsAt(c: C, t: C, spell: SpellDef, type?: DamageType): void;
}

export function stillhandSubclass(tools: SubclassTools & StillhandTools, kit: SubclassKit) {
  const { e } = tools;
  const { knows, apart, up, friends, listed, ask, says, until } = kit;

  const find = (id: string | undefined): C | undefined => e.combatants.find((x) => x.id === id);
  const able = (x: C): boolean => up(x) && !tools.conditionsOf(x).has("incapacitated");
  /** Whether `x` sees the signs of `c`. Hiding is from enemies: an ally with a clear view still does. */
  const watches = (x: C, c: C): boolean =>
    tools.sees(x, c) ||
    (c.hidden !== null && !tools.conditionsOf(x).has("blinded") && tools.seesSpace(x, c));
  /** The members of its file that it can signal, the first in Initiative order first. */
  const file = (c: C, feet: number): C[] =>
    friends(c)
      .filter((x) => !x.summon && able(x) && apart(c, x) <= feet && watches(x, c))
      .sort((a, b) => (b.initiative ?? 0) - (a.initiative ?? 0));
  const inOrder = (list: readonly C[]): C[] => {
    const at = (x: C) => {
      const i = e.order.indexOf(x.id);
      return i < 0 ? e.order.length : i;
    };
    return [...list].sort((a, b) => at(a) - at(b) || (b.initiative ?? 0) - (a.initiative ?? 0));
  };

  // --- what someone does on a sign --------------------------------------------------------------
  const half = (x: C): number => Math.floor(tools.walks(x) / 2);
  const placesFor = (x: C, feet: number): { way: Way; at: AirPoint }[] =>
    feet < 5
      ? []
      : tools.within(x, feet).map((at) => ({
          at,
          way: { id: `go:${at.x},${at.y}`, label: `Move to ${at.x},${at.y}` },
        }));
  const hiding: Way = { id: "hide", label: "Hide" };
  const mayHide = (x: C): boolean => x.hidden === null && tools.canHide(x);
  /** One Stealth check for all who hide, and each of them must still meet the requirements. */
  const vanish = (c: C, all: readonly C[]): void => {
    const ready = all.filter((x) => up(x) && mayHide(x));
    if (!ready.length) return;
    const others = ready.filter((x) => x !== c);
    const total = tools.sharedStealth(c, others);
    if (total !== null) for (const x of ready) tools.hides(x, total);
  };

  /** Hand Signal, Move: "when you use Cunning Action" to Dash or to Disengage. */
  const signals = (c: C): void => {
    if (tools.trial || e.round === 0 || !knows(c, "hand_signal")) return;
    const ready = file(c, 30).filter((x) => tools.hasReaction(x) && placesFor(x, half(x)).length);
    if (!ready.length) return;
    const picked = ask(c, GOES, null, false, listed(ready));
    const x = ready.find(({ id }) => id === picked);
    if (!x) return;
    says(c, SIGNAL, x);
    const places = placesFor(x, half(x));
    const to = ask(
      x,
      GOES,
      null,
      false,
      places.map(({ way }) => way),
    );
    const place = places.find(({ way }) => way.id === to);
    if (!place) return;
    x.used.reaction = true;
    tools.walksTo(x, place.at, half(x), { why: SIGNAL });
  };
  /** Hand Signal, Vanish: who hides along with `c`, settled before its Stealth check is rolled. */
  const vanishes = (c: C): C | null => {
    if (tools.trial || e.round === 0 || !knows(c, "hand_signal")) return null;
    const ready = file(c, 30).filter((x) => tools.hasReaction(x) && mayHide(x));
    if (!ready.length) return null;
    const picked = ask(c, VANISHES, null, true, listed(ready));
    const x = ready.find(({ id }) => id === picked);
    if (!x) return null;
    says(c, SIGNAL, x);
    if (!ask(x, VANISHES, null, true, [hiding])) return null;
    x.used.reaction = true;
    return x;
  };

  // --- attacks on a sign ------------------------------------------------------------------------
  /** Its weapon attacks against `t` from where it stands, thrown ones too, the hardest first. */
  const weaponsAt = (x: C, t: C): { way: Way; line: AttackLine; thrown: boolean }[] => {
    const real = (line: AttackLine) => !isUnarmed(line) && (line.weapon || x.character === null);
    const now = kit.attacksAt(x, t, false).filter(real);
    const thrown = tools
      .view(x.id)
      .attacks.filter(
        (line) =>
          !line.granted_only &&
          line.kind === "melee" &&
          !!line.range &&
          real(line) &&
          !now.includes(line) &&
          tools.canStrike(x, t, line, true),
      );
    return [...now, ...thrown].map((line) => ({
      way: { id: `attack:${line.name}`, label: line.name },
      line,
      thrown: thrown.includes(line),
    }));
  };

  /** Point: "one member of your file … can take a Reaction to make one weapon attack against the target".
   * "That attack can't deal Sneak Attack damage" (D273), so `strikes` isn't told to add it. */
  const points = (c: C, t: C, dealt: number): void => {
    const known = { expects: dealt };
    if (tools.trial || e.round === 0 || !up(t)) return;
    const ready = friends(c).filter(
      (x) =>
        !x.summon && able(x) && tools.hasReaction(x) && watches(x, c) && weaponsAt(x, t).length > 0,
    );
    if (!ready.length) return;
    const picked = ask(c, POINT, t, true, listed(inOrder(ready)), "attack_hits", known);
    const x = ready.find(({ id }) => id === picked);
    if (!x) return;
    says(c, POINT, x);
    const all = weaponsAt(x, t);
    const use = ask(
      x,
      POINT,
      t,
      true,
      all.map(({ way }) => way),
      "attack_hits",
      known,
    );
    const one = all.find(({ way }) => way.id === use);
    if (!one) return;
    x.used.reaction = true;
    tools.strikes(x, t, one.line, [], one.thrown);
  };

  /** The cantrips that `x` could cast at `t`: one way for each damage type to pick (Sorcerous Burst). */
  const cantripsAt = (x: C, t: C): { way: Way; spell: SpellDef; type?: DamageType }[] =>
    tools.cantripsAt(x, t).flatMap((spell) => {
      const { id, name } = spell;
      const types = spell.mechanics?.damage_types ?? [];
      return types.length
        ? types.map((type) => ({
            way: { id: `cast:${id}:${type}`, label: `${name} (${type})` },
            spell,
            type,
          }))
        : [{ way: { id: `cast:${id}`, label: name }, spell }];
    });

  /** The Closed Hand, once `c` has dealt Sneak Attack damage to `t`. */
  const closes = (c: C, t: C, pointed: boolean, dealt: number): void => {
    if (tools.trial || e.round === 0 || pointed || !up(c) || !knows(c, "the_closed_hand")) return;
    const pool = tools.sheetOf(c)?.play.uses.find((u) => u.key.endsWith(`:${CLOSED_USE}`));
    if (!pool || pool.spent >= pool.max) return;
    /** The damage it has taken since the attack began: those who are asked have seen that. */
    const was = tools.view(t.id).hp;
    const sofar = () => ({ expects: dealt + Math.max(0, was - tools.view(t.id).hp) });
    const harms = (x: C): Way[] =>
      up(t)
        ? [...weaponsAt(x, t).map(({ way }) => way), ...cantripsAt(x, t).map(({ way }) => way)]
        : [];
    const ready = file(c, 60).filter((x) => tools.hasReaction(x));
    if (!ready.length) return;
    const strikers = ready.filter((x) => harms(x).length);
    const wise = strikers.length >= Math.min(2, ready.length);
    const aims = strikers.map(({ id }) => id);
    if (!ask(c, CLOSED, t, wise, undefined, "attack_hits", { aims, ...sofar() })) return;
    tools.play(c, { type: "use", key: pool.key });
    says(c, CLOSED, t);
    let called = ready;
    if (ready.length > 4) {
      const rest = [...strikers, ...ready.filter((x) => !strikers.includes(x))];
      called = [];
      while (called.length < 4) {
        const left = rest.filter((x) => !called.includes(x));
        const picked = ask(c, `${CLOSED}, who`, t, true, listed(left), "attack_hits", sofar());
        const x = left.find(({ id }) => id === picked);
        if (!x) break;
        called.push(x);
      }
    }
    const hidden: C[] = [];
    for (const x of inOrder(called)) {
      // What the one before it did can have changed what it can do.
      if (!able(x) || !tools.hasReaction(x)) continue;
      const weapons = up(t) ? weaponsAt(x, t) : [];
      const does = harms(x);
      const places = placesFor(x, tools.walks(x));
      const ways = [...does, ...(mayHide(x) ? [hiding] : []), ...places.map(({ way }) => way)];
      if (!ways.length) continue;
      const use = ask(x, CLOSED, t, does.length > 0, ways, "attack_hits", sofar());
      if (!use) continue;
      x.used.reaction = true;
      const one = weapons.find(({ way }) => way.id === use);
      const place = places.find(({ way }) => way.id === use);
      const cast = cantripsAt(x, t).find(({ way }) => way.id === use);
      // Unlike Point, this can deal the Sneak Attack damage of another Rogue.
      if (one) tools.strikes(x, t, one.line, [], one.thrown, true);
      else if (place) tools.walksTo(x, place.at, tools.walks(x), { why: CLOSED });
      else if (cast) tools.castsAt(x, t, cast.spell, cast.type);
      else hidden.push(x);
    }
    vanish(c, hidden);
  };

  /** First Sign, once everyone has rolled Initiative: a move or the Hide action before the first turn. */
  const signsFirst = (c: C): void => {
    if (tools.trial || !able(c) || !knows(c, "first_sign")) return;
    const ready = file(c, 60);
    const most = tools.view(c.id).proficiency_bonus;
    let called = ready;
    if (ready.length > most) {
      called = [];
      while (called.length < most) {
        const left = ready.filter((x) => !called.includes(x));
        const picked = ask(c, `${FIRST}, who`, null, true, listed(left), "initiative_declared");
        const x = left.find(({ id }) => id === picked);
        if (!x) break;
        called.push(x);
      }
    }
    const hidden: C[] = [];
    for (const x of inOrder([c, ...called])) {
      if (!able(x)) continue;
      const places = placesFor(x, half(x));
      const canHide = mayHide(x);
      const ways = [...(canHide ? [hiding] : []), ...places.map(({ way }) => way)];
      if (!ways.length) continue;
      const use = ask(x, FIRST, null, canHide, ways, "initiative_declared");
      const place = places.find(({ way }) => way.id === use);
      if (place) tools.walksTo(x, place.at, half(x), { why: FIRST });
      else if (use) hidden.push(x);
    }
    vanish(c, hidden);
  };

  // --- Read the Ground --------------------------------------------------------------------------
  const senses = (c: C) => e.marks.find((m) => m.kind === "grounded" && m.by === c.id);
  const stops = (id: string): void => {
    e.marks = e.marks.filter((m) => !(["grounded", "felt"].includes(m.kind) && m.by === id));
  };
  const feature = (c: C, f: FeatureActionLine): boolean => {
    if (f.subclass !== "read_the_ground") return false;
    if (!tools.grounded(c)) tools.fail(message("refusal.not_on_ground", { name: c.name }));
    // With Felt Through the Floor it lasts, whichever way it is used.
    const lasts = knows(c, "felt_through_the_floor");
    if (senses(c) && !lasts) tools.fail(message("refusal.reads_ground", { name: c.name }));
    e.marks = e.marks.filter((m) => !(m.kind === "grounded" && m.by === c.id));
    const ends = lasts ? until(c, "end") : null;
    e.marks.push({ kind: "grounded", label: f.name, by: c.id, on: c.id, ends, damage: null });
    return true;
  };
  /** `c` has moved on its own feet: whoever reads the ground there feels it, until it stands still. */
  const treads = (c: C): void => {
    if (!tools.grounded(c)) return;
    for (const m of [...e.marks]) {
      const x = m.kind === "grounded" ? find(m.by) : undefined;
      if (!x || x === c || apart(x, c) > (m.ends ? FLOOR : GROUND)) continue;
      e.marks = e.marks.filter((y) => !(y.kind === "felt" && y.by === x.id && y.on === c.id));
      const ends = until(c, "end");
      e.marks.push({ kind: "felt", label: m.label, by: x.id, on: c.id, ends, damage: null });
    }
  };
  /** After an action of `c`: moving or another action ends the plain one. */
  const acts = (c: C, type: string, reads: boolean): void => {
    const now = senses(c);
    if (now && !now.ends && !reads && ENDS_IT.has(type)) stops(c.id);
  };
  const settle = (): void => {
    for (const { by, kind } of [...e.marks]) {
      if (kind !== "grounded" && kind !== "felt") continue;
      const c = find(by);
      if (!c || !senses(c) || !able(c) || !tools.grounded(c)) stops(by);
    }
  };

  return { acts, closes, feature, points, settle, signals, signsFirst, treads, vanishes };
}

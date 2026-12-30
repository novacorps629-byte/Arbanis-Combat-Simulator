/**
 * The Oath of the Fallen Spire, a Paladin subclass of Allen's own (our addition), from the outline as
 * saved on 29 December 2026: Hold the Threshold with the Guard's Blow, Stand Between, Close the Ring
 * and Last of the Guard. A Threshold is a zone without squares: the lines it lies on are in its
 * `threshold`. `encounter.ts` asks `faces` before each step of a creature's own movement, `seals`
 * before it leaves by teleportation, and `intercepts` when a save has failed.
 */

import type { Ability } from "../models/content";
import {
  type EffectEnd,
  type Encounter,
  type EncounterCombatant,
  type Zone,
  ZoneSchema,
} from "../models/encounter";
import type { GridPoint } from "../rules/areas";
import { type AirPoint, segmentsMeet } from "../rules/grid";
import { message } from "../rules/messages";
import type { FeatureActionLine } from "../rules/sheet";
import type { SubclassTools } from "./subclasses";
import type { SubclassKit } from "./subclasses-second";

type C = EncounterCombatant;
type Line = { from: GridPoint; to: GridPoint };

const HOLD = "Hold the Threshold";
const MOVES = "Moving the Line";
const RING = "Close the Ring";
const BLOW = "The Guard's Blow";
const BETWEEN = "Stand Between";
const LAST = "last-of-the-guard";
/** How long the line can be, and how high its power reaches. */
const LONGEST = 40;
const HEIGHT = 10;
/** Squares from the middle of a ring to its edge. */
const RADIUS = 2;

export interface FallenSpireTools {
  /** Whether a creature could stand on this square, whoever is there. */
  standable(at: GridPoint): boolean;
  /** Whether nothing on the map stands between two squares side by side. */
  open(a: GridPoint, b: GridPoint): boolean;
  cantTeleport(c: C): boolean;
}

/** What somebody has to save against, for Stand Between. */
export interface Aimed {
  readonly by: C;
  readonly label: string;
  /** What a failure brings: conditions, types of damage, and whether there is anything else. */
  readonly conditions: readonly string[];
  readonly damage: readonly string[];
  readonly more: boolean;
  readonly ability: Ability;
  readonly dc: number;
  /** Whoever of them has failed, once all of them have saved. */
  readonly failed: readonly C[];
  /** Whether it could target someone like that. */
  readonly fits?: (x: C) => boolean;
}

const spaceCells = ({ x, y }: GridPoint, size: number): GridPoint[] =>
  Array.from({ length: size * size }, (_, i) => ({
    x: x + (i % size),
    y: y + Math.floor(i / size),
  }));

/** Whether any part of a creature `size` squares wide goes over these lines on its way. */
function goesOver(lines: readonly Line[], size: number, from: AirPoint, to: AirPoint): boolean {
  const [a, b] = [from.altitude ?? 0, to.altitude ?? 0];
  if (Math.min(a, b) >= HEIGHT || Math.max(a, b) < 0) return false;
  if (from.x === to.x && from.y === to.y) return false;
  return spaceCells(from, size).some((sq) => {
    const start = { x: sq.x + 0.5, y: sq.y + 0.5 };
    const end = { x: start.x + to.x - from.x, y: start.y + to.y - from.y };
    return lines.some((w) => segmentsMeet(start, end, w.from, w.to));
  });
}

/** The Thresholds that stand against `c` between two places, and whether it is stopped by each now. */
export function thresholdsAhead(
  e: Encounter,
  c: C,
  size: number,
  from: AirPoint,
  to: AirPoint,
): { zone: Zone; held: boolean }[] {
  return e.zones.flatMap((zone) => {
    const { threshold } = zone;
    const by = threshold && e.combatants.find((x) => x.id === zone.by);
    if (!threshold || !by || by.side === c.side || c.ethereal) return [];
    if (threshold.passed.includes(c.id) || !goesOver(threshold.lines, size, from, to)) return [];
    return [{ zone, held: threshold.held.includes(c.id) }];
  });
}

/** The squares on both sides of a grid line one square long. */
function sidesOf({ from, to }: Line): [GridPoint, GridPoint] {
  const [x, y] = [Math.min(from.x, to.x), Math.min(from.y, to.y)];
  return from.x === to.x
    ? [
        { x: x - 1, y },
        { x, y },
      ]
    : [
        { x, y: y - 1 },
        { x, y },
      ];
}

/** Feet from a space to a grid line: none when it runs along its edge. */
export function feetToLine(position: GridPoint, size: number, { from, to }: Line): number {
  const gap = (one: number, two: number, low: number) =>
    Math.max(0, low - Math.max(one, two), Math.min(one, two) - (low + size));
  return 5 * Math.max(gap(from.x, to.x, position.x), gap(from.y, to.y, position.y));
}

/** The same from the air, or from under the ground. */
const feetTo = (altitude: number, position: GridPoint, size: number, line: Line): number =>
  Math.max(Math.abs(altitude), feetToLine(position, size, line));

/** A straight line as grid lines of one square each, or `null` when it isn't along the grid. */
export function gridLines({ from, to }: Line): Line[] | null {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const count = Math.abs(dx) + Math.abs(dy);
  if (!count || (dx && dy)) return null;
  const [sx, sy] = [Math.sign(dx), Math.sign(dy)];
  return Array.from({ length: count }, (_, i) => ({
    from: { x: from.x + i * sx, y: from.y + i * sy },
    to: { x: from.x + (i + 1) * sx, y: from.y + (i + 1) * sy },
  }));
}

/** The edge of the square that a ring is on the grid, around a corner between squares. */
export function ringLines({ x, y }: GridPoint): Line[] {
  const [left, top, right, bottom] = [x - RADIUS, y - RADIUS, x + RADIUS, y + RADIUS];
  const side = (a: GridPoint, b: GridPoint) => gridLines({ from: a, to: b }) as Line[];
  return [
    ...side({ x: left, y: top }, { x: right, y: top }),
    ...side({ x: right, y: top }, { x: right, y: bottom }),
    ...side({ x: right, y: bottom }, { x: left, y: bottom }),
    ...side({ x: left, y: bottom }, { x: left, y: top }),
  ];
}

export function fallenSpireSubclass(tools: SubclassTools & FallenSpireTools, kit: SubclassKit) {
  const { e } = tools;
  const { knows, up, foes, friends, ask, says, attacksAt, apart } = kit;
  const incapacitated = (c: C): boolean => tools.conditionsOf(c).has("incapacitated");
  const zoneOf = (c: C): Zone | undefined => e.zones.find((z) => z.threshold && z.by === c.id);
  const isLast = (c: C): boolean =>
    c.character !== null &&
    (tools.sheetOf(c)?.toggles.some((x) => x.active && x.key.endsWith(`:${LAST}`)) ?? false);

  // --- Never Relieved ---------------------------------------------------------------------------
  const extraReaction = (c: C): boolean => {
    if (c.guard_spent || !isLast(c)) return false;
    const { used } = c;
    c.used = { ...used, reaction: false };
    const free = tools.hasReaction(c);
    c.used = used;
    return free;
  };
  const canGuard = (c: C): boolean => e.round > 0 && (extraReaction(c) || tools.hasReaction(c));
  /** The additional Reaction goes first, because the usual one is good for more. */
  const pays = (c: C): void => {
    if (extraReaction(c)) c.guard_spent = true;
    else c.used.reaction = true;
  };

  // --- drawing it -------------------------------------------------------------------------------
  /** Whether a grid line runs through somebody's space. */
  const cuts = (x: C, { from, to }: Line): boolean => {
    if (!x.position || x.altitude >= HEIGHT || x.altitude < 0) return false;
    const { position: at } = x;
    const size = tools.spaceOf(x);
    const [mx, my] = [(from.x + to.x) / 2, (from.y + to.y) / 2];
    return mx > at.x && mx < at.x + size && my > at.y && my < at.y + size;
  };
  const inTheWay = (lines: readonly Line[]): C[] =>
    e.combatants.filter((x) => !tools.outOfFight(x) && lines.some((w) => cuts(x, w)));
  const draw = (c: C, label: string, lines: readonly Line[], center: GridPoint | null): void => {
    const old = zoneOf(c);
    if (old) tools.endZone(old, message("why.replaced"));
    const dc = tools.sheetOf(c)?.spellcasting.find((x) => x.list === "paladin")?.save_dc ?? 10;
    e.zones.push(
      ZoneSchema.parse({
        id: `zone-${e.next_effect++}`,
        spell: "hold-the-threshold",
        label,
        by: c.id,
        point: center,
        area: { shape: "cube", size: 5 },
        save: null,
        triggers: [],
        squares: [],
        threshold: { ring: center !== null, lines, dc },
        ends: { at: "start", of: c.id, count: 10, skip_current: false } satisfies EffectEnd,
      }),
    );
  };
  const no = (label: string): never =>
    tools.fail(message("refusal.no_threshold", { feature: label }));
  /** `moves`: the line that is there already goes to the new place. */
  const drawLine = (c: C, line: Line | undefined, moves?: Zone) => {
    const label = moves ? MOVES : HOLD;
    const lines = line && gridLines(line);
    if (!lines || !c.position || 5 * lines.length > LONGEST) return no(label);
    const { position } = c;
    const size = tools.spaceOf(c);
    // From the air too: "some part of the line must be within 5 feet of you".
    if (c.altitude < 0 || !lines.some((w) => feetTo(c.altitude, position, size, w) <= 5))
      return no(label);
    if (!lines.every((w) => sidesOf(w).some(tools.standable))) return no(label);
    // It doesn't go on behind a wall.
    for (const [i, w] of lines.slice(1).entries()) {
      const [a, b] = [sidesOf(lines[i] as Line), sidesOf(w)];
      if (!tools.open(a[0], b[0]) && !tools.open(a[1], b[1])) return no(label);
    }
    const [taken] = inTheWay(lines);
    if (taken) return tools.fail(message("refusal.space", { taken: taken.name }));
    // "It is still the same Threshold": who has saved against it, and how long it lasts, stay.
    if (moves?.threshold) moves.threshold.lines = lines;
    else draw(c, HOLD, lines, null);
  };
  /** Moving the Line: once on each of its turns, for nothing. "You can't move a ring." */
  const moveLine = (c: C, line: Line | undefined) => {
    const z = zoneOf(c);
    if (!z?.threshold || z.threshold.ring || c.line_moved) return no(MOVES);
    drawLine(c, line, z);
    c.line_moved = true;
  };
  const within = (center: GridPoint, at: GridPoint): boolean =>
    at.x >= center.x - RADIUS &&
    at.x < center.x + RADIUS &&
    at.y >= center.y - RADIUS &&
    at.y < center.y + RADIUS;
  const drawRing = (c: C, center: GridPoint | undefined) => {
    if (!center || !Number.isInteger(center.x) || !Number.isInteger(center.y)) return no(RING);
    // The point is a corner: one of the squares around it is in sight, and near enough.
    const corners = [-1, 0].flatMap((dx) =>
      [-1, 0].map((dy) => ({ x: center.x + dx, y: center.y + dy })),
    );
    if (!corners.some(tools.standable) || !c.position) return no(RING);
    const middle = { from: center, to: center };
    if (feetTo(c.altitude, c.position, tools.spaceOf(c), middle) > 30) return no(RING);
    if (!corners.some((at) => tools.seesAt(c, c, at))) return no(RING);
    const lines = ringLines(center).filter((w) => sidesOf(w).some(tools.standable));
    const across = inTheWay(lines);
    const friend = across.find((x) => tools.allied(x.id, c));
    if (friend) return tools.fail(message("refusal.space", { taken: friend.name }));
    // "You move it to the nearest unoccupied space either inside or outside, your choice."
    for (const t of across) {
      const size = tools.spaceOf(t);
      const place = (inside: boolean) =>
        tools.nearestPlace(t, 30, (at) => {
          const cells = spaceCells(at, size);
          return inside
            ? cells.every((x) => within(center, x))
            : !cells.some((x) => within(center, x));
        });
      const [inside, outside] = [place(true), place(false)];
      if (!inside && !outside) return tools.fail(message("refusal.space", { taken: t.name }));
      // In with the enemies, or away from the friends whom the ring protects: the first is recommended.
      const has = (list: readonly C[]) =>
        list.filter(({ position }) => position && within(center, position)).length;
      const cage = has(foes(c)) > has([c, ...friends(c)]);
      const ways = [
        ...(inside ? [{ id: "inside", label: "Inside" }] : []),
        ...(outside ? [{ id: "outside", label: "Outside" }] : []),
      ].sort((a, b) => (cage ? 1 : -1) * a.id.localeCompare(b.id));
      const picked = ways.length > 1 ? ask(c, RING, t, true, ways) : ways[0]?.id;
      const to = picked === "outside" ? outside : (inside ?? outside);
      if (to) tools.putAt(t, { ...to, altitude: t.altitude });
    }
    draw(c, RING, lines, { x: center.x, y: center.y });
  };

  const feature = (
    c: C,
    f: FeatureActionLine,
    more: { line?: Line; point?: GridPoint },
  ): boolean => {
    switch (f.subclass) {
      case "hold_the_threshold":
        drawLine(c, more.line);
        return true;
      case "move_the_line":
        moveLine(c, more.line);
        return true;
      case "close_the_ring":
        drawRing(c, more.point);
        return true;
      case "last_of_the_guard":
        // Every Door Is Yours: "as part of the same Bonus Action".
        if (more.line) drawLine(c, more.line);
        return true;
      case "every_door_is_yours":
        if (!isLast(c))
          tools.fail(message("refusal.only_while_active", { name: c.name, feature: f.name }));
        drawLine(c, more.line);
        return true;
      default:
        return false;
    }
  };

  // --- crossing it ------------------------------------------------------------------------------
  /** The places beside `t` that The Guard Is There can take it to: those with the fewest enemies first. */
  const placesBeside = (c: C, t: C): AirPoint[] => {
    const { position } = t;
    if (!position || tools.cantTeleport(c)) return [];
    const [mine, its] = [tools.spaceOf(c), tools.spaceOf(t)];
    const out: { at: AirPoint; near: number; far: number }[] = [];
    for (let y = position.y - mine; y <= position.y + its; y++) {
      for (let x = position.x - mine; x <= position.x + its; x++) {
        const at = { x, y, altitude: 0 };
        if (!spaceCells(at, mine).every(tools.standable) || !tools.isFree(c, at)) continue;
        if (!tools.seesAt(c, c, at)) continue;
        const there = { ...c, position: { x, y }, altitude: 0 };
        if (apart(there, t) > 5) continue;
        const near = foes(c).filter((z) => apart(there, z) <= 5).length;
        out.push({ at, near, far: apart(c, there) });
      }
    }
    return out.sort((a, b) => a.near - b.near || a.far - b.far).map(({ at }) => at);
  };
  /** The Guard's Blow: a Reaction right after a save against its Threshold, whatever came of it. */
  const strikes = (c: C, t: C): void => {
    if (!knows(c, "guards_blow") || !up(c) || !up(t) || incapacitated(c) || !canGuard(c)) return;
    let lines = attacksAt(c, t, true);
    let to: AirPoint | undefined;
    if (!lines.length) {
      if (!isLast(c) || apart(c, t) > 60 || !tools.sees(c, t)) return;
      const { position, altitude } = c;
      for (const at of placesBeside(c, t)) {
        c.position = { x: at.x, y: at.y };
        c.altitude = at.altitude ?? 0;
        lines = attacksAt(c, t, true);
        c.position = position;
        c.altitude = altitude;
        to = at;
        if (lines.length) break;
      }
      if (!lines.length || !to) return;
    }
    const options = lines.map(({ name }) => ({ id: name, label: name }));
    const picked = ask(c, BLOW, t, true, options);
    const line = lines.find(({ name }) => name === picked);
    if (!line) return;
    pays(c);
    says(c, BLOW, t);
    if (to) tools.teleport(c, to);
    if (attacksAt(c, t, true).some(({ name }) => name === line.name)) tools.strikes(c, t, line, []);
  };
  /** A save against a Threshold. True when it can go on. */
  const saves = (t: C, z: Zone): boolean => {
    const c = e.combatants.find((x) => x.id === z.by);
    if (!c || !z.threshold) return true;
    const failed = kit.fails(c, t, "wis", z.threshold.dc, z.label);
    z.threshold[failed ? "held" : "passed"].push(t.id);
    strikes(c, t);
    return !failed;
  };
  /** Before a step of its own movement: whether nothing stops it there. */
  const faces = (t: C, from: AirPoint, to: AirPoint): boolean => {
    for (const { zone, held } of thresholdsAhead(e, t, tools.spaceOf(t), from, to)) {
      if (held || !saves(t, zone) || !up(t)) return false;
    }
    return true;
  };
  /** Seal the Passage: whether it can leave a ring by teleportation, or for another plane (`null`). */
  const seals = (t: C, to: AirPoint | null): boolean => {
    if (!t.position) return false;
    const { position } = t;
    const size = tools.spaceOf(t);
    for (const z of [...e.zones]) {
      const by = e.combatants.find((x) => x.id === z.by);
      if (!z.threshold?.ring || !z.point || !by || by.side === t.side) continue;
      const { point: center, threshold } = z;
      // Above its power, a creature is out of the ring.
      const low = (altitude: number) => altitude >= 0 && altitude < HEIGHT;
      const inside = spaceCells(position, size).map((x) => within(center, x));
      if (threshold.passed.includes(t.id) || !low(t.altitude) || !inside.includes(true)) continue;
      // "When any part of its space would pass through": none of what is inside may end up outside.
      const there = to && low(to.altitude ?? 0) ? spaceCells(to, size) : null;
      if (there && inside.every((was, i) => !was || within(center, there[i] as GridPoint)))
        continue;
      if (threshold.held.includes(t.id) || !saves(t, z)) return true;
    }
    return false;
  };

  // --- Stand Between ----------------------------------------------------------------------------
  const under = (x: C, label: string): boolean =>
    e.effects.some((y) => y.target === x.id && y.label === label) ||
    e.marks.some((m) => m.on === x.id && m.label === label);
  /**
   * `t` has failed a save against something aimed at single creatures: who takes its place. The
   * caller then has that one save, and suffer what comes of it.
   */
  const intercepts = (t: C, aimed: Aimed): C | null => {
    if (e.round === 0 || !["int", "wis", "cha"].includes(aimed.ability) || !t.position) return null;
    const cells = spaceCells(t.position, tools.spaceOf(t)).map(({ x, y }) => `${x},${y}`);
    for (const x of tools.inTurnOrder()) {
      if (x === t || x === aimed.by || !tools.allied(x.id, t) || !knows(x, "stand_between"))
        continue;
      if (!up(x) || incapacitated(x) || !canGuard(x)) continue;
      const aura = tools.auraOf(x);
      if (!aura || !cells.some((sq) => aura.has(sq))) continue;
      // "If the effect also targets you, make your own saving throw first. If you fail, you can't".
      if (aimed.failed.includes(x) || under(x, aimed.label)) continue;
      if (aimed.fits && !aimed.fits(x)) continue;
      // "If you are immune to the effect".
      const { conditions, damage, more, ability, dc, by } = aimed;
      const view = tools.guarded(by, x);
      const proof =
        conditions.every((y) => view.condition_immunities.includes(y)) &&
        damage.every((y) => view.defenses.immunities?.includes(y));
      if (proof && !more && conditions.length + damage.length) continue;
      // Worth it when it is as likely as not to come to nothing.
      const wise = dc - view.saving_throws[ability] <= 11;
      if (!ask(x, BETWEEN, t, wise, undefined, "attack_hits", { aims: [by.id] })) continue;
      pays(x);
      says(x, BETWEEN, t);
      return x;
    }
    return null;
  };

  // --- as time goes by --------------------------------------------------------------------------
  const turnBegins = (c: C): void => {
    delete c.guard_spent;
    delete c.line_moved;
    for (const { threshold } of e.zones) {
      if (threshold) threshold.held = threshold.held.filter((id) => id !== c.id);
    }
  };
  /** "It ends early if you end your turn more than 30 feet from it", or 60 from a ring's middle. */
  const turnEnds = (c: C): void => {
    const z = zoneOf(c);
    if (!z?.threshold || !c.position) return;
    const { position } = c;
    const size = tools.spaceOf(c);
    const far = z.point
      ? feetTo(c.altitude, position, size, { from: z.point, to: z.point }) > 60
      : z.threshold.lines.every((w) => feetTo(c.altitude, position, size, w) > 30);
    if (far) tools.endZone(z, message("why.out_of_reach"));
  };
  const settle = (): void => {
    for (const z of e.zones.filter((x) => x.threshold)) {
      const c = e.combatants.find((x) => x.id === z.by);
      if (!c) e.zones = e.zones.filter((x) => x !== z);
      else if (!up(c) || incapacitated(c))
        tools.endZone(z, message("why.source_incapacitated", { name: c.name }));
    }
  };

  return { faces, feature, intercepts, seals, settle, turnBegins, turnEnds };
}

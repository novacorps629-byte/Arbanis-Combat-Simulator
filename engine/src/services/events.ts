/**
 * Encounter events: what changed between the encounter (and its characters' states) before and
 * after an action, as data. Comparing documents rather than instrumenting each rule keeps every
 * change covered, whichever rule made it.
 */

import { type Catalog, lookup } from "../content/catalog";
import type { CharacterBuild } from "../models/build";
import type { Encounter, EncounterCombatant } from "../models/encounter";
import type { EncounterEvent } from "../models/events";
import type { CharacterState } from "../models/state";
import { computePlaySheet } from "./play";

interface Characters {
  readonly [key: string]: { readonly build: CharacterBuild; readonly state: CharacterState };
}

/** HP, temp HP, conditions and status of a combatant, from its document or its state. */
function vitals(
  c: EncounterCombatant,
  catalog: Catalog,
  build: CharacterBuild | undefined,
  state: CharacterState | undefined,
) {
  if (c.monster !== null) {
    const max = lookup(catalog.monsters, c.monster)?.hit_points ?? 0;
    return {
      hp: c.hp ?? max,
      temp: c.temp_hp,
      conditions: c.conditions,
      concentration: c.concentration,
      status: c.defeated ? (c.captured ? "captured" : "defeated") : "up",
      resources: {} as Record<string, number>,
    };
  }
  if (!build || !state) return null;
  const play = computePlaySheet(build, state, catalog).play;
  const resources: Record<string, number> = {};
  state.spell_slots_spent.forEach((n, i) => {
    resources[`spell_slot:${i + 1}`] = n;
  });
  (state.spell_slots_created ?? []).forEach((n, i) => {
    resources[`spell_slot_created:${i + 1}`] = n;
  });
  resources.pact_slot = state.pact_slots_spent;
  for (const [k, n] of Object.entries(state.uses_spent)) resources[`uses:${k}`] = n;
  return {
    hp: play.hp.current,
    temp: play.hp.temp,
    conditions: state.conditions,
    concentration: state.concentration,
    status: state.dead
      ? "dead"
      : state.stable && play.hp.current === 0
        ? "stable"
        : play.hp.current === 0
          ? "down"
          : "up",
    resources,
  };
}

/**
 * The events between `before` and `after`: turns, who joined or left, Initiative, moves, HP,
 * conditions, status, Concentration, the economy spent, resources, effects, zones, the map.
 */
export function encounterEvents(
  before: Encounter,
  after: Encounter,
  catalog: Catalog,
  charactersBefore: Characters = {},
  statesAfter: Readonly<Record<string, CharacterState>> = {},
  /** The action, when known: a `move` by feet (no positions) is still a move. */
  action?: { readonly type: string; readonly id?: string },
): EncounterEvent[] {
  const events: EncounterEvent[] = [];
  const turnOf = (e: Encounter) => (e.round === 0 ? null : (e.order[e.turn] ?? null));
  if (before.round > 0 && after.round === 0) events.push({ type: "fight_ended" });
  const now = turnOf(after);
  // The same creature again, one place on: Thief's Reflexes when nobody is between (our addition).
  const again =
    now === turnOf(before) &&
    (after.turn === before.turn + 1 ||
      // Past those who are out of the fight.
      (action?.type === "next_turn" && after.turn > before.turn)) &&
    after.order.indexOf(now ?? "") !== after.order.lastIndexOf(now ?? "");
  if (now && (after.round !== before.round || now !== turnOf(before) || again)) {
    events.push({ type: "turn", round: after.round, id: now });
  }
  const was = new Map(before.combatants.map((c) => [c.id, c]));
  const is = new Map(after.combatants.map((c) => [c.id, c]));
  for (const c of after.combatants) if (!was.has(c.id)) events.push({ type: "joined", id: c.id });
  for (const c of before.combatants) if (!is.has(c.id)) events.push({ type: "left", id: c.id });
  for (const c of after.combatants) {
    const b = was.get(c.id);
    if (!b) continue;
    if (b.initiative !== c.initiative) {
      events.push({ type: "initiative", id: c.id, value: c.initiative });
    }
    const place = (x: typeof c) =>
      x.position && { ...x.position, ...(x.altitude ? { altitude: x.altitude } : {}) };
    const [from, to] = [place(b), place(c)];
    const moved = from?.x !== to?.x || from?.y !== to?.y || b.altitude !== c.altitude;
    const byFeet = action?.type === "move" && action.id === c.id && c.moved > b.moved;
    if (moved || byFeet) {
      events.push({
        type: "moved",
        id: c.id,
        from,
        to,
        feet:
          after.round === before.round && after.turn === before.turn
            ? Math.max(0, c.moved - b.moved)
            : 0,
      });
    }
    if (after.round === before.round && after.turn === before.turn) {
      for (const what of ["action", "bonus_action", "reaction"] as const) {
        if (!b.used[what] && c.used[what]) events.push({ type: "used", id: c.id, what });
      }
    }
    const key = c.character ?? "";
    const ref = charactersBefore[key];
    const v0 = vitals(b, catalog, ref?.build, ref?.state);
    const v1 = vitals(c, catalog, ref?.build, statesAfter[key] ?? ref?.state);
    if (!v0 || !v1) continue;
    if (v0.hp !== v1.hp || v0.temp !== v1.temp) {
      events.push({
        type: "hp",
        id: c.id,
        from: v0.hp,
        to: v1.hp,
        temp_from: v0.temp,
        temp_to: v1.temp,
      });
    }
    for (const x of v1.conditions) {
      if (!v0.conditions.includes(x))
        events.push({ type: "condition_added", id: c.id, condition: x });
    }
    for (const x of v0.conditions) {
      if (!v1.conditions.includes(x))
        events.push({ type: "condition_removed", id: c.id, condition: x });
    }
    if (v0.status !== v1.status) {
      events.push({ type: "status", id: c.id, status: v1.status as "up" });
    }
    if (v0.concentration !== v1.concentration) {
      events.push({
        type: "concentration",
        id: c.id,
        spell: v1.concentration,
        previous: v0.concentration,
      });
    }
    for (const r of new Set([...Object.keys(v0.resources), ...Object.keys(v1.resources)])) {
      const [from, to] = [v0.resources[r] ?? 0, v1.resources[r] ?? 0];
      if (from !== to)
        events.push({ type: "resource", id: c.id, resource: r, spent_from: from, spent_to: to });
    }
  }
  const effects0 = new Set(before.effects.map((x) => x.id));
  const effects1 = new Set(after.effects.map((x) => x.id));
  for (const x of after.effects) {
    if (!effects0.has(x.id)) {
      events.push({
        type: "effect_added",
        effect: x.id,
        target: x.target,
        condition: x.condition,
        label: x.label,
      });
    }
  }
  for (const x of before.effects) {
    if (!effects1.has(x.id)) events.push({ type: "effect_ended", effect: x.id, target: x.target });
  }
  const modified = (e: Encounter) =>
    new Map(
      e.marks
        .filter((m) => m.kind === "modifier" && !m.aura)
        .map((m) => [JSON.stringify([m.on, m.label]), { target: m.on, label: m.label }]),
    );
  const [mods0, mods1] = [modified(before), modified(after)];
  for (const [k, m] of mods1) if (!mods0.has(k)) events.push({ type: "modifier_added", ...m });
  for (const [k, m] of mods0) if (!mods1.has(k)) events.push({ type: "modifier_ended", ...m });
  // Spells that last for hours are kept with the character (Mage Armor, Aid).
  for (const c of after.combatants) {
    const state = c.character === null ? undefined : statesAfter[c.character];
    if (!state) continue;
    const labels = (list: CharacterState["lasting"] | undefined) =>
      (list ?? []).map((x) => lookup(catalog.spells, x.spell)?.name ?? x.spell);
    const old = labels(charactersBefore[c.character as string]?.state.lasting);
    const now = labels(state.lasting);
    for (const label of now)
      if (!old.includes(label)) events.push({ type: "modifier_added", target: c.id, label });
    for (const label of old)
      if (!now.includes(label)) events.push({ type: "modifier_ended", target: c.id, label });
  }
  const zones0 = new Map(before.zones.map((z) => [z.id, z]));
  const zones1 = new Set(after.zones.map((z) => z.id));
  for (const z of after.zones) {
    const old = zones0.get(z.id);
    if (!old) events.push({ type: "zone_added", zone: z.id, label: z.label });
    else if (
      old.point?.x !== z.point?.x ||
      old.point?.y !== z.point?.y ||
      // Moving the Line (Fallen Spire; our addition).
      JSON.stringify(old.threshold?.lines) !== JSON.stringify(z.threshold?.lines) ||
      // A Grove grows where it is (First Song).
      (z.grove && old.area.size !== z.area.size)
    ) {
      events.push({ type: "zone_moved", zone: z.id, to: z.point ? { ...z.point } : null });
    }
  }
  for (const z of before.zones)
    if (!zones1.has(z.id)) events.push({ type: "zone_ended", zone: z.id });
  if (JSON.stringify(before.map) !== JSON.stringify(after.map)) events.push({ type: "map" });
  const noticedBefore = new Map(before.points.map((p) => [p.id, new Set(p.noticed_by)]));
  for (const p of after.points) {
    for (const id of p.noticed_by) {
      if (!noticedBefore.get(p.id)?.has(id)) events.push({ type: "noticed", id, point: p.id });
    }
  }
  if (after.pending && !before.pending) {
    events.push({
      type: "pending",
      combatant: after.pending.combatant,
      kind: after.pending.kind,
      question: after.pending.question,
      ...(after.pending.question_message
        ? { question_message: after.pending.question_message }
        : {}),
    });
  }
  return events;
}

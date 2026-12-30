/**
 * The Mirage Walker, a Ranger subclass of Allen's own (our addition), from his outline of 29 December
 * 2026: Afterimage, Nobody There, Two Places at Once and Never There at All. `subclasses.ts` passes
 * these on to `encounter.ts`. Each image is a zone of one space, with `after`, that stops nobody and
 * hides nothing.
 */

import type { EncounterCombatant, Zone } from "../models/encounter";
import { ZoneSchema } from "../models/encounter";
import type { Message } from "../models/messages";
import type { GridPoint, GridSpace } from "../rules/areas";
import type { DamagePart } from "../rules/damage";
import type { AirPoint } from "../rules/grid";
import { message } from "../rules/messages";
import type { AttackLine, FeatureActionLine } from "../rules/sheet";
import type { SubclassTools } from "./subclasses";
import type { SubclassKit } from "./subclasses-second";

type C = EncounterCombatant;

export const IMAGE = "Afterimage";
const LEAVES = "Leave an Image";
const STEP = "Step";
export const HAZE = "Strike from the Haze";
const TRICK = "The Wrong One";
const UNHARMED = "No Harm Done";
const VANISH = "Vanish";
const MORE = "One More Trick";
const BLOW = "A Blow from Elsewhere";
/** What is in `features_used` once it has changed places with an image this turn. */
export const STEPPED = "mirage-step";
/** And once it has struck from an image's space in this Attack action. */
export const ELSEWHERE = "blow-from-elsewhere";
/** And once Step has failed this turn, for the tactics: it can still try again. */
const BLOCKED = "mirage-blocked";
/** How far from an image its ranger can end a turn. */
const LEASH = 60;

/** What the save was against, for `spared`. */
export interface Harm {
  readonly by: C | undefined;
  readonly label: string;
  /** Whether an area covers this space; without it, the effect has no area. */
  readonly covers?: ((space: GridSpace) => boolean) | null;
  /** What it does on the failed save, for whoever judges whether the trick is worth it. */
  readonly amount?: number;
  readonly conditions?: number;
  /** An effect that stays, and can call for another save later: an area, or a stat block's own. */
  readonly stays?: "zone" | "aura";
}

export function mirageSubclass(tools: SubclassTools, kit: SubclassKit) {
  const { e, notes, rng } = tools;
  const { knows, up, ask, says, until, foes } = kit;

  const imagesOf = (c: C): Zone[] => e.zones.filter((z) => z.after && z.by === c.id);
  const spaceOf = (z: Zone): GridSpace => ({
    position: z.point as GridPoint,
    size: Math.max(1, z.area.size / 5),
    altitude: z.after?.altitude ?? 0,
  });
  const placeOf = (z: Zone): AirPoint => ({
    x: z.point?.x ?? 0,
    y: z.point?.y ?? 0,
    altitude: z.after?.altitude ?? 0,
  });
  const feetTo = (c: C, z: Zone): number => {
    const here = tools.spaceIfHere(c);
    return here ? tools.spacesApart(here, spaceOf(z)) : Number.POSITIVE_INFINITY;
  };
  const reachOf = (c: C): number => (knows(c, "nobody_there") ? 60 : 30);
  const usesOf = (c: C) =>
    tools.sheetOf(c)?.play.uses.find((u) => u.key.endsWith(":the-wrong-one"));
  const dcOf = (c: C): number =>
    tools.sheetOf(c)?.spellcasting.find((x) => x.list === "ranger")?.save_dc ?? 10;
  const mirageOf = (c: C) => {
    c.mirage ??= { seen: [], reached: [] };
    return c.mirage;
  };
  /** Those of its enemies who watch it now have seen the trick. */
  const watched = (c: C): string[] =>
    foes(c)
      .filter((x) => tools.sees(x, c))
      .map(({ id }) => id);
  const suspects = (c: C, ids: readonly string[]): void => {
    const own = mirageOf(c);
    own.seen = [...new Set([...own.seen, ...ids])];
  };

  // --- leaving an image, and its end ------------------------------------------------------------
  const free = (c: C, at: AirPoint): boolean => tools.isFree(c, at);
  /** Farther Images: every free space it can see within 30 feet, the best ones first. */
  const spots = (c: C): AirPoint[] => {
    const here = c.position;
    if (!here || !knows(c, "nobody_there")) return [];
    const own = tools.spaceIfHere(c) as GridSpace;
    const { altitude } = c;
    const found: { at: AirPoint; worth: number }[] = [];
    const them = foes(c).flatMap((x) => tools.spaceIfHere(x) ?? []);
    for (let dx = -6; dx <= 6; dx++) {
      for (let dy = -6; dy <= 6; dy++) {
        const at = { x: here.x + dx, y: here.y + dy, altitude };
        if ((!dx && !dy) || tools.offMap(at)) continue;
        const space = { ...own, position: { x: at.x, y: at.y } };
        if (tools.spacesApart(own, space) > 30) continue;
        const taken = e.zones.some(
          (z) => z.after && z.by === c.id && z.point?.x === at.x && z.point.y === at.y,
        );
        if (taken || !free(c, at) || !tools.seesAt(c, c, at)) continue;
        // Beside one enemy is where it helps; beside several is no place to end up in.
        const beside = them.filter((x) => tools.spacesApart(space, x) <= 5).length;
        const worth = (beside ? 4 - beside : 0) + Math.min(30, tools.spacesApart(own, space)) / 100;
        found.push({ at, worth });
      }
    }
    return found.sort((a, b) => b.worth - a.worth).map(({ at }) => at);
  };
  const vanishes = (z: Zone, why: Message): void => {
    if (e.zones.includes(z)) tools.endZone(z, why);
  };
  /** With as many images as it can have, one of the others goes. */
  const makesRoom = (c: C): void => {
    const all = imagesOf(c);
    if (all.length < (knows(c, "two_places_at_once") ? 2 : 1)) return;
    const far = [...all].sort((a, b) => feetTo(c, b) - feetTo(c, a));
    const picked = all.length > 1 ? ask(c, "Which image vanishes", null, true, listed(far)) : null;
    vanishes(far.find(({ id }) => id === picked) ?? (far[0] as Zone), message("why.another_image"));
  };
  const leaves = (c: C, to?: AirPoint): void => {
    if (!c.position) tools.fail(message("refusal.no_image", { name: c.name }));
    const here: AirPoint = { ...(c.position as GridPoint), altitude: c.altitude };
    const at = to ? { x: to.x, y: to.y, altitude: to.altitude ?? c.altitude } : here;
    const elsewhere = at.x !== here.x || at.y !== here.y || at.altitude !== here.altitude;
    if (elsewhere) {
      if (!knows(c, "nobody_there")) tools.fail(message("refusal.image_there", { name: c.name }));
      tools.checkPlace(c, LEAVES, 30, at);
    }
    makesRoom(c);
    const friends = e.combatants.filter((x) => x === c || tools.allied(x.id, c));
    e.zones.push(
      ZoneSchema.parse({
        id: `zone-${e.next_effect++}`,
        spell: "minor-illusion",
        label: IMAGE,
        by: c.id,
        point: { x: at.x, y: at.y },
        area: { shape: "cube", size: 5 * tools.spaceOf(c) },
        save: null,
        triggers: [],
        concentration: false,
        after: { altitude: at.altitude ?? 0 },
        image: { dc: dcOf(c) },
        unaffected: friends.map(({ id }) => id),
        ends: { at: "start", of: c.id, count: 10, skip_current: false },
      }),
    );
    notes.push(message("image.left", { name: c.name }));
  };
  /** "You can also do this as part of the Bonus Action you use to cast Hunter's Mark or move its mark." */
  const along = (c: C): void => {
    if (e.round === 0 || !up(c) || !c.position || !knows(c, "afterimage")) return;
    const own = { id: "image:here", label: "in its own space" };
    const there = spots(c).map(({ x, y }) => ({ id: `image:${x},${y}`, label: `at ${x},${y}` }));
    // With room for it, or when no image is where it can still be used.
    const near = imagesOf(c).filter((z) => feetTo(c, z) <= reachOf(c)).length;
    const wise = near < (knows(c, "two_places_at_once") ? 2 : 1);
    const picked = ask(c, LEAVES, null, wise, [...there, own]);
    if (!picked) return;
    const [, x, y] = /^image:(\d+),(\d+)$/.exec(picked) ?? [];
    leaves(c, x ? { x: Number(x), y: Number(y), altitude: c.altitude } : undefined);
  };

  // --- changing places ---------------------------------------------------------------------------
  const listed = (images: readonly Zone[]) =>
    images.map(({ id, point }) => ({ id, label: `the image at ${point?.x},${point?.y}` }));
  /** Somebody is in the way who isn't there as far as this ranger knows. */
  const unseen = (c: C, z: Zone): boolean =>
    e.combatants.some((x) => {
      const there = x !== c && !tools.outOfFight(x) ? tools.spaceIfHere(x) : null;
      return !!there && tools.spacesApart(there, spaceOf(z)) === 0 && !tools.sees(c, x);
    });
  /** The images it could go to, as far as it knows, the safest first. */
  const within = (c: C): Zone[] => {
    if (!c.position || tools.cantTeleport(c)) return [];
    const danger = (z: Zone) =>
      foes(c).filter((x) => {
        const there = tools.spaceIfHere(x);
        return !!there && tools.sees(c, x) && tools.spacesApart(there, spaceOf(z)) <= 5;
      }).length;
    return imagesOf(c)
      .filter((z) => feetTo(c, z) <= reachOf(c) && (free(c, placeOf(z)) || unseen(c, z)))
      .sort((a, b) => danger(a) - danger(b));
  };
  const stands = (c: C, { x, y, altitude = 0 }: AirPoint): boolean =>
    c.position?.x === x && c.position.y === y && c.altitude === altitude;
  /** Teleports it to an image. False when someone is there after all, or magic keeps it here. */
  const goes = (c: C, z: Zone, why: string): boolean => {
    const at = placeOf(z);
    if (stands(c, at)) return true;
    if (!free(c, at)) return false;
    tools.teleport(c, at, why);
    return stands(c, at);
  };
  const steps = (c: C, to?: AirPoint): void => {
    if (!knows(c, "afterimage") || c.features_used.includes(STEPPED))
      tools.fail(message("refusal.no_step", { name: c.name }));
    const near = imagesOf(c).filter((z) => feetTo(c, z) <= reachOf(c));
    const z = to
      ? near.find(({ point }) => point?.x === to.x && point.y === to.y)
      : near.length === 1
        ? near[0]
        : undefined;
    if (!z || !c.position || stands(c, placeOf(z)) || tools.cantTeleport(c)) {
      tools.fail(message("refusal.no_image", { name: c.name }));
      return;
    }
    const cost = knows(c, "nobody_there") ? 0 : 15;
    if (cost > tools.walks(c) + c.extra_movement - c.moved)
      tools.fail(message("refusal.no_step", { name: c.name }));
    const from: AirPoint = { ...c.position, altitude: c.altitude };
    const seen = watched(c);
    if (!goes(c, z, STEP)) {
      // "you stay where you are, spend no movement, and can still use Step later that turn".
      notes.push(message("image.fails", { name: c.name, feature: STEP }));
      rng.note?.({ kind: "image", by: c.id, dice: [], why: STEP });
      if (!c.features_used.includes(BLOCKED)) c.features_used.push(BLOCKED);
      return;
    }
    c.moved += cost;
    c.features_used.push(STEPPED);
    z.point = { x: from.x, y: from.y };
    z.after = { altitude: from.altitude ?? 0 };
    z.area = { ...z.area, size: 5 * tools.spaceOf(c) };
    suspects(c, seen);
    says(c, STEP);
  };
  /** True when it was this one's. */
  const feature = (c: C, f: FeatureActionLine, more: { to?: AirPoint }): boolean => {
    const at = more.to && { ...more.to, x: Math.floor(more.to.x), y: Math.floor(more.to.y) };
    if (f.subclass === "leave_image") leaves(c, at);
    else if (f.subclass === "image_step") steps(c, at);
    else return false;
    return true;
  };

  /** The Wrong One, for whichever moment: true when it was never there. */
  const tricks = (
    c: C,
    images: readonly Zone[],
    why: string,
    by: C | null,
    wise: boolean,
    known: { expects?: number } = {},
  ): boolean => {
    const uses = usesOf(c);
    if (!images.length || !uses || uses.spent >= uses.max || !tools.hasReaction(c)) return false;
    const picked = ask(c, why, by, wise, listed(images), "attack_hits", known);
    const z = images.find(({ id }) => id === picked);
    if (!z) return false;
    c.used.reaction = true;
    const seen = watched(c);
    if (!goes(c, z, why)) {
      // "you don't expend a use, but the Reaction is spent".
      notes.push(message("image.fails", { name: c.name, feature: why }));
      rng.note?.({ kind: "image", by: c.id, dice: [], why });
      return false;
    }
    tools.play(c, { type: "use", key: uses.key });
    says(c, why, by);
    vanishes(z, message("why.wrong_one"));
    suspects(c, seen);
    if (knows(c, "nobody_there")) {
      tools.applyTo(c, [{ type: "add_condition", condition: "invisible" }]);
      if (tools.conditionsOf(c).has("invisible"))
        tools.addEffects(c, ["invisible"], {
          source: c.id,
          label: VANISH,
          concentration: false,
          ends: until(c, "end"),
          ends_on: ["acting"],
        });
    }
    return true;
  };
  /** An attack roll of `by` hits `t`: true when it misses instead, "even if it was a Critical Hit". */
  const wrongOne = (by: C, t: C): boolean =>
    e.round > 0 && knows(t, "afterimage") && tricks(t, within(t), TRICK, by, true);

  const nameOf = (by: C | undefined, label: string, stays: "zone" | "aura"): string =>
    `${stays === "aura" ? "aura " : ""}${by?.id ?? ""}:${label}`;
  /** No Harm Done, once `t` has failed a save: true when it suffers none of the effect. */
  const spared = (t: C, harm: Harm): boolean => {
    if (e.round === 0 || !knows(t, "never_there")) return false;
    const { by, label, covers, amount = 0, conditions = 0, stays } = harm;
    if (by === t) return false;
    if (stays) {
      // "only at the moment the effect first reaches you"
      const own = mirageOf(t);
      const what = nameOf(by, label, stays);
      if (own.reached.includes(what)) return false;
      own.reached.push(what);
    }
    const outside = within(t).filter((z) => !covers?.(spaceOf(z)));
    const { hp } = tools.view(t.id);
    return tricks(t, outside, UNHARMED, by ?? null, conditions > 0 || amount >= hp / 5, {
      expects: amount,
    });
  };
  /** An effect that stays has reached somebody, who made the save against it. */
  const reaches = (t: C, { by, label, stays }: Harm): void => {
    if (!stays || !knows(t, "never_there")) return;
    const what = nameOf(by, label, stays);
    const own = mirageOf(t);
    if (!own.reached.includes(what)) own.reached.push(what);
  };
  const rolls = (c: C): void => {
    if (!knows(c, "never_there")) return;
    const uses = usesOf(c);
    if (!uses || uses.spent < uses.max) return;
    tools.play(c, { type: "restore_use", key: uses.key, amount: 1 });
    says(c, MORE);
  };

  // --- attacks -----------------------------------------------------------------------------------
  const attack = (c: C, aim: () => C, type: string | null) => {
    const on_hit = (): DamagePart[] => {
      if (e.round === 0 || tools.current()?.id !== c.id || c.features_used.includes(HAZE))
        return [];
      if (!knows(c, "afterimage")) return [];
      const t = aim();
      const there = tools.spaceIfHere(t);
      const beside = !!there && imagesOf(c).some((z) => tools.spacesApart(there, spaceOf(z)) <= 5);
      if (!beside && !c.features_used.includes(STEPPED)) return [];
      c.features_used.push(HAZE);
      says(c, HAZE, t);
      return [{ dice: "1d6", bonus: 0, type: type ?? "none", from: HAZE }];
    };
    return { on_hit };
  };
  /**
   * A Blow from Elsewhere: the ranger as if it stood where this image is, for reach, range, cover and
   * the way to the target. It has to see the target from its own space.
   */
  const strikesFrom = (c: C, t: C, line: AttackLine | undefined, id: string): C => {
    const z = imagesOf(c).find((x) => x.id === id);
    if (
      !z ||
      !knows(c, "two_places_at_once") ||
      !line?.weapon ||
      tools.current()?.id !== c.id ||
      c.features_used.includes(ELSEWHERE) ||
      feetTo(c, z) > 60
    )
      return tools.fail(message("refusal.no_blow", { name: c.name }));
    if (!tools.sees(c, t))
      tools.fail(message("refusal.cant_see_target", { name: c.name, target: t.name, what: BLOW }));
    tools.startAttacking(c);
    c.features_used.push(ELSEWHERE);
    says(c, BLOW, t);
    return { ...c, position: { ...(z.point as GridPoint) }, altitude: z.after?.altitude ?? 0 };
  };
  /** The weapon as it strikes then: "Don't add your ability modifier … unless the modifier is negative." */
  const plainer = (c: C, line: AttackLine): AttackLine => {
    const more = line.ability ? Math.max(0, tools.view(c.id).modifiers[line.ability]) : 0;
    // A fixed amount (Blowgun) never had it.
    const less = <T extends readonly DamagePart[] | null>(parts: T): T =>
      (parts?.map((p, i) => (i || p.dice === null ? p : { ...p, bonus: p.bonus - more })) ??
        null) as T;
    return {
      ...line,
      damage_parts: less(line.damage_parts),
      two_handed_damage_parts: less(line.two_handed_damage_parts),
    };
  };
  /** "Right after the attack is resolved, that image vanishes, whether the attack hits or misses." */
  const struckFrom = (id: string): void => {
    const z = e.zones.find((x) => x.id === id);
    if (z) vanishes(z, message("why.blow"));
  };
  /** An attack roll has hit the image, and whoever made it has seen what it was. */
  const popped = (z: Zone, by: C): void => {
    const c = e.combatants.find((x) => x.id === z.by);
    if (c) suspects(c, [by.id]);
    vanishes(z, message("why.image_hit"));
  };

  // --- turns, and what is looked at after every action ------------------------------------------
  const turnEnds = (c: C): void => {
    for (const z of imagesOf(c)) if (feetTo(c, z) > LEASH) vanishes(z, message("why.image_far"));
  };
  const settle = (): void => {
    for (const z of e.zones.filter((x) => x.after)) {
      const c = e.combatants.find((x) => x.id === z.by);
      if (!c || !up(c) || tools.conditionsOf(c).has("incapacitated"))
        vanishes(z, message("why.image_owner"));
    }
    for (const c of e.combatants) {
      if (!c.mirage?.reached.length) continue;
      const left = new Set(e.zones.map((z) => `${z.by}:${z.label}`));
      const { reached } = c.mirage;
      c.mirage.reached = reached.filter((what) => what.startsWith("aura ") || left.has(what));
    }
  };

  return {
    along,
    attack,
    feature,
    plainer,
    popped,
    reaches,
    rolls,
    settle,
    spared,
    strikesFrom,
    struckFrom,
    turnEnds,
    wrongOne,
  };
}

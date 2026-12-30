import type { AttackResult, CheckResult, RollMode, SaveResult } from "./combatant";
import type { DefenseKind, RolledDamage } from "./damage";

/**
 * Random number sources. Every function that rolls dice takes an optional `Rng`, so tests,
 * replays and multiplayer sessions can be deterministic.
 */

export interface Rng {
  /** A uniformly random integer in `[min, max]`, both inclusive. */
  int(min: number, max: number): number;
  /** Told what each roll was for and what came of it, in order, for a log that explains them all. */
  note?(note: RollNote): void;
  /**
   * Asked about every damage roll before it's noted: the damage after others' Reactions to it
   * (Cutting Words), as `lessDamage` gives it. Our addition.
   */
  damage?(rolled: RolledDamage): RolledDamage;
}

/** `dice`: every die it rolled. Ids are combatant ids (`undefined` outside an encounter). */
export type RollNote =
  | {
      readonly kind: "attack";
      readonly by: string | undefined;
      readonly target: string | undefined;
      readonly dice: readonly number[];
      readonly result: Omit<AttackResult, "damage" | "riders" | "instances" | "outcome">;
    }
  | { readonly kind: "damage"; readonly dice: readonly number[]; readonly rolled: RolledDamage }
  /** Dice of the damage roll before it, rolled again: `rolled` is all of it now (Empowered Spell). */
  | { readonly kind: "empowered"; readonly dice: readonly number[]; readonly rolled: RolledDamage }
  | {
      readonly kind: "save";
      readonly by: string | undefined;
      readonly dice: readonly number[];
      readonly result: SaveResult;
      /** What it was for, when it isn't the action's own save (`Concentration`). */
      readonly why: string | undefined;
    }
  | {
      readonly kind: "check";
      readonly by: string | undefined;
      readonly dice: readonly number[];
      readonly result: CheckResult;
    }
  | {
      readonly kind: "initiative";
      readonly by: string;
      readonly dice: readonly number[];
      readonly bonus: number;
      readonly total: number;
      readonly mode: RollMode;
      readonly reasons: readonly string[];
      /** What put a number in the place of the d20 (Prescience). */
      readonly replaced?: string;
    }
  /** A single die or two with their own meaning: a Death Saving Throw, a Recharge, a bonus die. */
  | {
      readonly kind: "death_save" | "recharge" | "bonus_die" | "hit_die" | "item";
      readonly by: string | undefined;
      readonly dice: readonly number[];
      readonly total: number;
      /** The feature, item or ability it was for. */
      readonly why: string;
      /** What Exhaustion takes off a Death Saving Throw, when it does; `total` is without it. */
      readonly exhaustion?: number;
      /** What Disciplined Survivor adds to it, likewise. */
      readonly trained?: number;
      /** What `total` has in it besides the dice, for a log that explains it (Into the Wind). */
      readonly parts?: readonly { readonly source: string; readonly value: number }[];
    }
  /** Not a roll: `by` uses a subclass's feature, on `target` if it is for one creature (our addition). */
  | {
      readonly kind: "uses";
      readonly by: string;
      readonly dice: readonly [];
      readonly feature: string;
      readonly target?: string;
    }
  /** Not a roll: `by` swapped places with `with`, with the feature `why` (Redirect Attack). */
  | {
      readonly kind: "swap";
      readonly by: string;
      readonly with: string;
      readonly dice: readonly [];
      readonly why: string;
    }
  /** Not a roll: `by` came to stand beside `for`, and takes the hit instead (Into the Wind; P38). */
  | {
      readonly kind: "takes_hit";
      readonly by: string;
      readonly for: string;
      readonly dice: readonly [];
      readonly why: string;
    }
  /** Not a roll: what the Ledger-Keeper lends or is paid, in words after the name (our addition). */
  | {
      readonly kind: "ledger";
      readonly by: string;
      readonly dice: readonly [];
      readonly does: string;
      /** The Hit Points that were paid for it. */
      readonly paid: readonly { readonly id: string; readonly from: number; readonly to: number }[];
    }
  /** Not a roll: what one of Allen's own spells does, in words after its caster's name (our addition). */
  | {
      readonly kind: "tells";
      readonly by: string;
      readonly dice: readonly [];
      readonly does: string;
    }
  /** Not a roll: a target's cover against the roll that comes next. */
  | {
      readonly kind: "cover";
      readonly target: string;
      readonly dice: readonly [];
      readonly degree: "half" | "three_quarters";
      readonly by: string | null;
    }
  /** Not a roll: Hit Points lost, with what the target's defenses did to each instance. */
  | {
      readonly kind: "taken";
      readonly target: string;
      readonly dice: readonly [];
      readonly critical: boolean;
      readonly parts: readonly {
        type: string | null;
        amount: number;
        taken: number;
        /** Which of the target's defenses changed it. */
        defenses: readonly DefenseKind[];
      }[];
      readonly absorbed: number;
      readonly from: number;
      readonly to: number;
    }
  /** Not a roll: what comes next happens because of `why` (`Falling`), not the action itself. */
  | {
      readonly kind: "because";
      readonly by: string;
      readonly dice: readonly [];
      readonly why: string;
      /** Only until the `because_over` that goes with it (our addition). */
      readonly scoped?: boolean;
    }
  /** Not a roll: what the last scoped `because` said is over (our addition). */
  | { readonly kind: "because_over"; readonly by: string; readonly dice: readonly [] }
  /** Not a roll: the turn of `by` starts; what was noted before it belongs to the last turn. */
  | { readonly kind: "turn"; readonly by: string; readonly dice: readonly [] }
  | {
      readonly kind: "healed";
      readonly target: string;
      readonly dice: readonly [];
      readonly from: number;
      readonly to: number;
    }
  // Our additions, for the effects that many spells share.
  /** `by` casts Counterspell at `target`. */
  | {
      readonly kind: "reacts";
      readonly by: string;
      readonly target: string;
      readonly dice: readonly [];
      readonly why: string;
    }
  /** The d6s for the duplicates of `by`, before the attack that hit it is told (Mirror Image). */
  | {
      readonly kind: "duplicates";
      readonly by: string;
      readonly dice: readonly number[];
      readonly why: string;
    }
  /** `by` takes no damage from its fall, because of a spell (Feather Fall). */
  | {
      readonly kind: "catches";
      readonly by: string;
      readonly target: string;
      readonly dice: readonly [];
      readonly why: string;
    }
  /** Two d20s kept for later rolls (P37). */
  | {
      readonly kind: "foretold";
      readonly by?: string;
      readonly dice: readonly number[];
      readonly why: string;
    }
  /** A roll of a d100 that can make a spell fail (Slow). */
  | {
      readonly kind: "chance";
      readonly by: string;
      readonly dice: readonly number[];
      readonly total: number;
      readonly why: string;
    }
  /** `who` has the form of a Beast now, or its own again (`form: null`), because of `why`. */
  | {
      readonly kind: "shape";
      readonly who: string;
      readonly dice: readonly [];
      readonly form: string | null;
      readonly why: string;
    }
  /** `who` drops what it holds, because of `why` (Heat Metal); the caller keeps track of hands. */
  | {
      readonly kind: "drops";
      readonly who: string;
      readonly dice: readonly [];
      readonly why: string;
    }
  /**
   * `by` gains marks, `amount` of them, or spends them when that is below 0, and has `total` of at
   * most `most` now (Inked Debt).
   */
  | {
      readonly kind: "inked";
      readonly by: string;
      readonly dice: readonly [];
      readonly amount: number;
      readonly total: number;
      readonly most: number;
      readonly why: string;
    }
  /** What `by` does with the lamp of a Lampbearer, or what becomes of it. `second`: the flame lit from it. */
  | {
      readonly kind: "lamp";
      readonly by: string;
      readonly dice: readonly [];
      readonly does:
        | "kindled"
        | "passed"
        | "set"
        | "drops"
        | "taken"
        | "shut"
        | "opened"
        | "out"
        | "clings";
      readonly on?: string;
      readonly at?: { readonly x: number; readonly y: number };
      /** Where it was thrown from, when that is more than 5 feet away. */
      readonly from?: { readonly x: number; readonly y: number };
      readonly second?: boolean;
      readonly why?: string;
    }
  /** A Mirage Walker can't get to its image after all, and `why` it tried. */
  | {
      readonly kind: "image";
      readonly by: string;
      readonly dice: readonly [];
      readonly why: string;
    }
  /** `by` is somewhere else at once (Misty Step). */
  | {
      readonly kind: "teleports";
      readonly by: string;
      readonly dice: readonly [];
      readonly from: { readonly x: number; readonly y: number };
      readonly to: { readonly x: number; readonly y: number };
      /** What did it, when that isn't the action itself (Straw Double). */
      readonly why?: string;
    }
  /** Not a roll: a verse of a First Song, sung by `by` or repeated by the land. */
  | {
      readonly kind: "song";
      readonly by: string;
      readonly dice: readonly [];
      readonly zone: string;
      readonly verse: string;
      /** The radius that the Grove has grown to. */
      readonly feet: number;
      readonly repeat: boolean;
      readonly target?: string;
    }
  /** Not a roll: `by` sings along with `target` as a Reaction (Voices Join In). */
  | {
      readonly kind: "joins";
      readonly by: string;
      readonly target: string;
      readonly dice: readonly [];
      readonly why: string;
    }
  /** Not a roll: something that a magic item of `by` does by itself ("is destroyed"; P46). */
  | {
      readonly kind: "item_does";
      readonly by: string | undefined;
      readonly dice: readonly [];
      readonly item: string;
      readonly does: string;
    }
  /** The spell that `by` is casting comes to nothing. */
  | {
      readonly kind: "fizzles";
      readonly by: string;
      readonly dice: readonly [];
      readonly why: string;
    }
  /** Not a roll: `by` aims at someone else after all, because of `why` (Sanctuary; P22). */
  | {
      readonly kind: "aims_at";
      readonly by: string;
      readonly target: string;
      readonly dice: readonly [];
      readonly why: string;
    }
  /** Not a roll: `by` is gone from the map, or back on it (Banishment; P22). */
  | {
      readonly kind: "away";
      readonly by: string;
      readonly dice: readonly [];
      readonly why: string;
      /** Where it is again, or `null` while it is gone. */
      readonly to: { readonly x: number; readonly y: number } | null;
      /** It won't come back. */
      readonly forever?: boolean;
    }
  /** What an attack did to a section of a wall. */
  | {
      readonly kind: "wall_hurt";
      readonly by: string;
      readonly dice: readonly [];
      readonly zone: string;
      readonly section: string;
      readonly dealt: number;
      readonly left: number;
    }
  /** An attack on a section of a wall. */
  /** An attack on what holds a creature, such as a web (P31). */
  | {
      readonly kind: "severs";
      readonly by: string;
      readonly target: string;
      readonly dice: readonly number[];
      readonly why: string;
      readonly d20: number;
      readonly mode: RollMode;
      readonly bonus: number;
      readonly total: number;
      readonly hit: boolean;
      readonly critical: boolean;
      readonly ac: number;
    }
  | {
      readonly kind: "severed";
      readonly by: string;
      readonly target: string;
      readonly dice: readonly [];
      readonly why: string;
      readonly dealt: number;
      readonly left: number;
    }
  /** What damage did to a body: a pudding splits, a Hydra loses or grows heads (P31). */
  | {
      readonly kind: "changes";
      readonly by: string;
      readonly dice: readonly [];
      readonly what:
        | "splits"
        | "head_dies"
        | "heads_grow"
        | "wound"
        | "loses_limb"
        | "turns"
        | "suffocates"
        | "escapes"
        | "roots"
        | "stores"
        | "carries";
      readonly count?: number;
      /** The spell that was stored (Spell Storing; P32). */
      readonly label?: string;
    }
  | {
      readonly kind: "batters";
      readonly by: string;
      readonly dice: readonly number[];
      readonly zone: string;
      readonly section?: string;
      readonly why: string;
      readonly d20: number;
      readonly mode: RollMode;
      readonly bonus: number;
      readonly total: number;
      readonly hit: boolean;
      readonly critical: boolean;
      readonly ac: number;
    };

/** A wrapped `Rng`'s `note`: passed on to the one it wraps. */
export const passNotes = (base: Rng): Pick<Rng, "note"> =>
  base.note ? { note: (note) => base.note?.(note) } : {};

/** Backed by `Math.random()`. Not seedable; the default when no `Rng` is given. */
export const mathRng: Rng = {
  int: (min, max) => min + Math.floor(Math.random() * (max - min + 1)),
};

/**
 * A seeded generator (mulberry32). The same seed always yields the same sequence, on every
 * platform. Not suitable for cryptography.
 */
export function seededRng(seed: number): Rng {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { int: (min, max) => min + Math.floor(next() * (max - min + 1)) };
}

/** An `Rng` that returns the given values in order: handy for tests ("force a natural 20"). */
export function scriptedRng(values: Iterable<number>): Rng {
  const it = values[Symbol.iterator]();
  return {
    int: () => {
      const { value, done } = it.next();
      if (done) throw new Error("scriptedRng ran out of values");
      return value;
    },
  };
}

/** An `Rng` that always returns `value`. */
export function fixedRng(value: number): Rng {
  return { int: () => value };
}

/**
 * Runs something that happens because of `why`, such as an area or a charm in the middle of a spell.
 * What comes after it is the action's own again. Our addition.
 */
export function becauseOf<T>(rng: Rng, by: string, why: string, run: () => T): T {
  rng.note?.({ kind: "because", by, dice: [], why, scoped: true });
  const result = run();
  rng.note?.({ kind: "because_over", by, dice: [] });
  return result;
}

/**
 * The Wand of Wonder Effects table (SRD p. 251 and 252; our addition, P46): what a d100 says happens.
 * `services/encounter.ts` carries it out. What changes nothing in a fight only has `tells`.
 */
export interface Wonder {
  /** What the log says the wand does. */
  readonly tells: string;
  /** A spell it casts, or another power of the wand with an effect of its own. */
  readonly spell?: string;
  readonly power?: string;
  /** Whom it is cast on, when it isn't an area at the point: its holder, or whoever is nearest. */
  readonly on?: "self" | "nearest";
  readonly word?: string;
  readonly form?: string;
  /** Its holder is Stunned until the start of their next turn, or takes this damage. */
  readonly stuns?: boolean;
  readonly hurts?: readonly [dice: string, type: "psychic"];
  /** Its line of gems: 1d4 times 10 damage, divided among everyone in it. */
  readonly gems?: boolean;
}

const cast = (spell: string, name: string, more: Partial<Wonder> = {}): Wonder => ({
  tells: `casts ${name}`,
  spell,
  ...more,
});

/** @param more rolls another die, of so many sides */
export function wonderOf(d100: number, more: (sides: number) => number): Wonder {
  if (d100 <= 20) {
    const which = Math.ceil(more(10) / 2) - 1;
    const spells = [
      ["darkness", "Darkness"],
      ["faerie-fire", "Faerie Fire"],
      ["fireball", "Fireball"],
      ["slow", "Slow"],
      ["stinking-cloud", "Stinking Cloud"],
    ] as const;
    const [id, name] = spells[which] ?? spells[0];
    return cast(id, name);
  }
  if (d100 <= 25) return { tells: "leaves its holder Stunned with awe", stuns: true };
  if (d100 <= 30) return cast("gust-of-wind", "Gust of Wind");
  if (d100 <= 35) return { tells: "hurts its holder's mind", hurts: ["1d6", "psychic"] };
  if (d100 <= 40) return { tells: "makes heavy rain fall", power: "rain" };
  if (d100 <= 45) return { tells: "brings 600 butterflies", power: "butterflies" };
  if (d100 <= 50) return cast("lightning-bolt", "Lightning Bolt");
  if (d100 <= 55)
    return cast("enlarge-reduce", "Enlarge/Reduce", { on: "nearest", word: "enlarge" });
  if (d100 <= 60) {
    const d4 = more(4);
    const beast = d4 === 1 ? "Rhinoceros" : d4 === 2 ? "Elephant" : "Rat";
    return { tells: `brings a ${beast}, which wanders off` };
  }
  if (d100 <= 64) return { tells: "covers the ground with grass" };
  if (d100 <= 68) return { tells: "sends an object nobody holds to the Ethereal Plane" };
  if (d100 <= 72)
    return cast("enlarge-reduce", "Enlarge/Reduce", { on: "self", word: "reduce" });
  if (d100 <= 77) return { tells: "makes leaves grow from the nearest creature" };
  if (d100 <= 82) return { tells: "bursts with colorful light", power: "light" };
  if (d100 <= 87) return cast("invisibility", "Invisibility", { on: "self" });
  if (d100 <= 92) return { tells: "shoots a stream of gems", power: "gems", gems: true };
  if (d100 <= 97) {
    const d4 = more(4);
    const form = d4 === 1 ? "black-bear" : d4 === 2 ? "giant-wasp" : "frog";
    return cast("polymorph", "Polymorph", { on: "nearest", form });
  }
  return { tells: "turns the nearest creature to stone", power: "stone", on: "nearest" };
}

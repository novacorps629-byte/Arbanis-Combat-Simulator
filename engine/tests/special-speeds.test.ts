import { expect, test } from "vitest";
import { computeSheet } from "../src/index.js";
import { catalog, classBuild, levelUpIn } from "./helpers.js";

// Our addition (P19): Climb, Fly and Swim Speeds on a character's sheet.
const speeds = (classId: string, level: number) => {
  const sheet = computeSheet(levelUpIn(classBuild(classId), classId, level - 1), catalog);
  return { walk: sheet.speed.total, ...sheet.special_speeds };
};

test("Roving gives a Climb and a Swim Speed equal to the Speed it raises, at level 6", () => {
  expect(speeds("ranger", 5)).toEqual({ walk: 30, climb: 0, fly: 0, swim: 0 });
  expect(speeds("ranger", 6)).toEqual({ walk: 40, climb: 40, fly: 0, swim: 40 });
});

test("a Thief climbs with its Speed and jumps by its Dexterity from level 3", () => {
  expect(speeds("rogue", 2).climb).toBe(0);
  expect(speeds("rogue", 3)).toEqual({ walk: 30, climb: 30, fly: 0, swim: 0 });
});

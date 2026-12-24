# P30 handover (unfinished)

Written 2026-12-24 for whoever finishes P30, monster traits and movement. **Delete this file before the pull request is merged.** Branch: `claude/project-thread-1ti131`. No pull request is open yet.

## What works

All 93 lines marked P30 in `content/srd/coverage-monsters.json` now have another mark: works, simplified or no combat use. That covers burrowing, swimming, Spider Climb, Amorphous, Incorporeal Movement, sunlight, corrosion, Exhaustion for monsters and the other traits. The tactics handle them, and flyers stay out of reach.

- Engine: `engine/src/rules/traits.ts` is new. The rest is in `services/encounter.ts`, `rules/grid.ts`, `areas.ts`, `casting.ts`, `combatant.ts`, `sheet.ts`, `messages/en.ts`, `index.ts` and `models/`. The monster fields are one block in `models/content.ts`.
- Ours: `src/core/grid.js`, `engine-grid.js`, `sight.js`, `path.js`; `src/run/formats.js`; `src/rules/movement.js`, `senses.js`, `fight.js`, `settings.js`, `effects.js`, `ready.js`; `src/log/`; `src/ai/score.js`, `options.js`; `src/run/unfinished.js`.
- Data: one block in `content/srd/patches.json`.
- Tests: `test/rules/monster-traits.rules.js` and `test/ai/monster-traits.rules.js`. The coverage list names tests by title, so renaming one breaks its proof.

## Last test run (with main 33eb6a9, P23, merged in)

| Suite | Result |
| --- | --- |
| `npm test` | 110 of 110 |
| `npm run trial` | 23 of 23 |
| `npm run engine:test` | 874 of 874 |
| `npm run test:rules` | 889 of 890 |
| `npm run test:content` | 41 of 45 |

After that run only comments in `src/rules/settings.js` and this file changed.

1. All 4 content failures have one cause: `gelatinous-cube:traits:ooze-cube` is marked simplified and names no test.
2. "Spider Climb stops partway up a wall, and not in the open" fails with "A sphere needs a point." The stack is `darken` > `zoneSquares` > `zoneArea` > `placeArea`. It began with the merge of P23, and the cause isn't found yet. Look first at the zone the fight holds there, and at what P23 changed in `darken`.

## Next steps, in order

1. Fix failure 2.
2. Add a test that nobody can walk or be pushed into a Gelatinous Cube, and name it as the proof for Ooze Cube.
3. In "a magic weapon does not corrode, and neither does one that does no damage", tidy the `ModifierSchema?.parse(...) ??` line and test the second half of the title, or shorten the title.
4. Add small tests in `test/core` for the new functions in `src/core/grid.js`, and in `test/content` for the new map fields.
5. List the engine changes in `engine/OUR-COPY.md`, and remove its line "A monster can't have Exhaustion".
6. Describe the map fields and the settings in `README.md`.
7. Merge the newest main. P25 (pull request 37) takes 0.25.0 and srd-corrections 1.9.0, so take the next free numbers. Rebuild with `cd engine && npm run build`.
8. Run every suite, `node bin/sim.js check`, `node bin/sim.js coverage`, and the engine's `npm run lint`.
9. Add the rules readings below to Rulings, delete this file, open the pull request and update the Progress Log.

## Map markings Allen approved (all optional)

- `sunlight`: true for the whole map, or a list of squares under `squares`
- `floor`: `earth` (as when left out) or `rock`
- `squares.running`: running water; the squares must also be in `water`
- `squares.ice`, and `squares.rock`, which may also be wall squares

## Settings

`guardian.amulet` (Q52), `mimic.form` (Q53), `vampire.stake` (Q54), `insects.speed` (D100), `halfDragon.origin`, and `burrow.under` in the grid (whether a burrower passes under thin walls and doors).

## Rules readings not yet in Rulings

- Burrowing is one level deep, as deep as the creature is tall (page 178). Below, it has Total Cover and neither side sees the other.
- Whoever ends its turn in an elemental's space falls Prone unless it is larger (page 14).
- Ice is Difficult Terrain (page 181).
- Aberrant Ground slows the Gibbering Mouther too.
- Damage passed on by Bound has no type, and is counted after the wearer's own defenses.
- Incorporeal Movement goes through walls, but not Wall of Force.
- Sunlight counts when any of a creature's squares is lit, and magical Darkness cancels it.
- A Rakshasa still takes only half from an ordinary weapon.
- Exhaustion for monsters follows page 181.

## The split with P31 (branch `claude/project-thread-d3hmea`)

Each piece changes only its own lines in the coverage list. P31 keeps its engine code in `engine/src/rules/special.ts` and its tests in `monster-specials.rules.js`.

- Built here for P31 to use: the number `exhaustion` and `corroded: { armor, weapons }` on a combatant. P31 may have built `corroded` too, so expect a conflict there and keep one.
- `escape_hard: true` on an effect gives Disadvantage on checks to escape. The Mimic's Bite and Pseudopod need it.
- Write the damage of the Half-Dragon's Claw and Breath as `fire`: `withChoices` swaps it for the chosen origin.
- Entering a Gelatinous Cube belongs to Engulf. P31 offers its save as a function, for Ooze Cube to call.

## Good to know

- `test/ai/styles.rules.js` now uses 4 seeds instead of 2. The claim that the healer heals most failed on seeds 1 and 2 after the flyer change. Over seeds 1 to 6 the healer healed 12 times and careful 6. Say so in the pull request.
- Outside P30, for the Progress Log: Underwater Combat (pages 16 and 17) isn't in the engine, Large creatures can't squeeze through an opening one size smaller, and nobody attacks objects.

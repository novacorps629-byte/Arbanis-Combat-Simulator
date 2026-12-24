# P31 handover: unfinished work

Stopped on 2026-12-24 because Allen ran short of usage. **P31 is not finished and has no pull request.**
Branch: `claude/project-thread-d3hmea` (main merged in up to pull request 33, P23).
Delete the whole `handover/` folder before opening the pull request.

## State in one line

The engine rules and the monster data are written. The simulator's own layer can't offer most of the
new abilities yet, the tactics don't know them, and none has a test of its own or a coverage mark.

## Tests on this code (2026-12-24)

- Engine: 874 of 874 passed. These are the old tests; the new rules have none of their own yet.
- `npm test`: 110 of 110 passed. Engine type check clean.
- `node bin/sim.js check`: all content is fine (331 creatures, 343 spells, 5 maps).
- `npm run test:content`: 44 of 45 passed. **One fails because of P31's data:** "damage that differs from
  the text is a problem, for every attack, save and aura" (`test/content/monsters.content.js:164`),
  at the blood hawk's Beak. Taking away the last damage part is no longer noticed. Look at the damage check
  in `src/run/creatures.js` and the blood hawk's patch. Mend those, not the test.
- `npm run test:rules`: stopped after 100 seconds, so not a full result. The first 256 tests passed and
  the rest weren't reached.
- `npm run trial`: not run on this code.
- After any engine change, or a fresh clone: `npm run build` in `engine/`.

## Finished

- `engine/src/models/content.ts`: the shapes of effects, targets, deeds, Reactions, heads, limbs, auras.
- `engine/src/services/monster-effects.ts` and `encounter.ts`: how they work (`doDeed`, `sweepThrough`,
  `ingenuity`, `spareHeads`, `reflected`, `inTurn`, `lessened`).
- Both faults left by P29 are handled in the engine: conditions from monsters' saves end (repeated
  saves, durations, other endings), and saves that are a Bonus Action cost one. Neither has a new test.
- `content/srd/conditions/`: 11 new ones (swallowed, engulfed, attached, possessed and so on).
- `content/srd/patches.json`: 294 patches for P31, in one block after the older ones. `gen.mjs` made
  them. To make them again, from the repository root: copy `handover/p31/patches0.json` over
  `content/srd/patches.json`, then run `node handover/p31/gen.mjs`. `patches0.json` is the file as it
  was before P31, so if main has changed `patches.json` since, take main's version as the new
  `patches0.json` first, or edit `patches.json` by hand from now on.
- `p31.txt`: the text of all 331 abilities. `cov0.json`: their coverage entries.

## Exact next step

First mend the failing content test above. Then:

In `src/rules/fight.js`, add the new actions to the `ALLOWED` table, then list them in `legalOptions`:
- `save_action` also needs `multiattack`, `replaces`, `path`
- `undo: [effect, target]`, `sever: [effect, attack]`, `let_go: [effect]`
- `deed: [ability, to, target, multiattack]`
- pass `split_maximum` from `src/rules/settings.js` (new setting, "half" for now) in `context`

## Then, in order

1. **Abilities inside a Multiattack** (`src/rules/multiattack.js`, and `multiattackOf`,
   `multiattackRefusal`, `goesWith`, `attackMade` in `fight.js`). Treat a use as one more slot. Read "uses X",
   "uses either A or B", "can use X", "uses X twice", "can replace one attack with a use of X".
   "Roar" means the abilities whose `sequence.of` is Roar. Skip Spellcasting: that is P32.
   `replaces` is the attacks left before, minus the most attack slots still open after.
   When the action is unspent and the ability is in the Multiattack, set `multiattack: true`.
2. **Deeds**, in a new `src/handlers/monster-deeds.js` imported by `fight.js`: free moves (leaps, charges and
   Rampage provoke; Prowl and Swoop don't), teleports (`squaresToAppear` in `spell-options.js` is the
   pattern), Pursuit, Whirlwind of Sand, paths for abilities with `sweeps`. Dragging must skip
   creatures with a `place` (swallowed and so on).
3. **Forced walk** of `lures` (Luring Song): follow `src/handlers/command.js`.
4. **Engine:** Clay Golem's third Slam, attacks per action +1 when `hastened`.
5. **Reading effects:** `damageOf` and `effectOf` in `src/rules/effects.js` (`unless_*` parts count, charge,
   bloodied and grappled parts are conditional); describe the "severs" note in `src/log/events.js`.
6. **Tactics:** `src/ai/score.js` (`HOLDS`, `worthOn`), `options.js`, `decide.js`, `react.js`, `ahead.js`.
7. **Tests:** `test/rules/monster-specials.rules.js`, `test/ai/monster-specials.rules.js`, and a content test
   that the data agrees with the text. `test/rules/monsters.rules.js` is the pattern for proofs.
8. **Marks** in `content/srd/coverage-monsters.json`, only P31's 331 entries, each with its proof. The
   piece is done when `node bin/sim.js coverage` shows none missing for P31.
9. `engine/OUR-COPY.md`, version numbers (check main; P22 planned 0.25.0 and corrections 1.9.0), Rulings,
   the full tests, then the pull request. Allen decides on merging.

## Choices made so far

- No combat use: aboleth Mucus Cloud, dryad Tree Stride, giant octopus and octopus Ink Cloud, giant
  seahorse and seahorse Bubble Dash, sahuagin warrior Aquatic Charge, shrieker fungus Shriek.
- To be marked "simplified": Create Whirlwind (doesn't move), Fling (straight away, up to 60 feet,
  nobody else hit), Possession (the ghost rides along), Gibbering 5 to 6 (stays put), Half-Dragon
  (always Fire), no suffocation, no cost to leave a corpse, long-rest parts of Otyugh and death dog.
- Lycanthrope curse: at 0 Hit Points the victim becomes the monster with 10 Hit Points, on the side of
  whoever cursed it. The wearer of a Shield Guardian's amulet is named in the setup (`guards`).

## Split with P30 (traits and movement)

- Each changes only its own coverage lines: P30 has 93, P31 has 331.
- P30: sharing the Gelatinous Cube's space, Total Cover and Disadvantage inside it, Mimic's Adhesive,
  Marilith's Reactive, swarms not healing, Regeneration, Exhaustion for monsters, burrowing,
  sunlight, Q48, Draconic Origin.
- P31: Engulf, being carried and pulled out, Mimic's Bite and Pseudopod, conditions ending, curses
  that block healing, swallowing, Split.
- Shared fields on a combatant: `exhaustion` (a number) and `corroded: { armor, weapons: { "<attack>": n } }`.
- Whoever merges second takes the next version numbers.
- P30 is paused as well, on `claude/project-thread-1ti131` with its own P30-HANDOVER.md.
- P30 hasn't been told yet: `place` is inside, engulfed, attached or possessing (helpers in
  `monster-effects.ts`); Half-Dragon uses Fire, so Draconic Origin's Resistance should match;
  abilities "in its space" use `range: 0` and need P30's sharing of spaces.

## For Allen

Nothing is needed now. One question is likely, not yet in Rulings: what the Hit Point maximum of the
two halves is after a Black Pudding's or Ochre Jelly's Split. Their text says only that the original's
Hit Points are divided evenly, rounded down. Check the SRD PDF first.

# Our copy of srd-rules-engine

- **Source:** https://github.com/luigibrb/srd-rules-engine, by Luigi Barba and contributors
- **Commit:** 4c9f4e2695633628a8696394d23c6399ad2b98bd (3 November 2026)
- **Copied:** 2026-12-24, for piece P02
- **License:** the code is under the MIT License (LICENSE). The rules content is from the SRD 5.2.1, under CC BY 4.0 (DATA-SOURCES.md). Both files are unchanged.
- **Left out:** `.git`, `.github` and `CLAUDE.md`

This is a plain copy, not a fork. Never fork the original on GitHub, because a fork of a public repository is public too. Take newer versions only when Allen asks.

Install with `npm ci --ignore-scripts`.

## Our changes

Every change to a file in this folder is listed here with its reason.

### Hagstone: a reaction that makes a hit be rolled again (P02, 2026-12-24)

The engine's reactions to a roll could only add or subtract. `modifies_roll` now also takes `sign: reroll`: once an enemy's attack roll is known to hit the reactor or an ally, the attacker rolls the d20 again and the lower one counts, so a Critical Hit can be lost. The range is measured to the creature that was hit. It costs what the action costs (a use and the Reaction).

- `src/models/content.ts`, `src/rules/sheet.ts`: the new value.
- `src/rules/combatant.ts`: `rerollHit`, used by weapon attacks.
- `src/rules/casting.ts`: the same for spell attacks.
- `src/services/encounter.ts`: who may use it (side, range, Reaction, uses left).
- `src/messages/en.ts`: the line in the log.
- `schemas/`: regenerated with `npm run content`.

Not covered yet: the reactor being able to see the creature that was hit, and a second reactor rerolling the same hit after the first.

### Speed: each character sheet is worked out once (P02, 2026-12-24)

The engine worked out every character's whole sheet again each time it needed any number from it, many times an action. `src/services/play.ts` now keeps the sheet for each build and for the parts of the state it depends on (choices, inventory, conditions, exhaustion, active features). HP and spent resources are still read fresh each time. The same seeds give the same logs, byte for byte, with and without this change, and fights run about eight times faster.

### One engine test corrected for Windows (P02, 2026-12-24)

`tests/api.test.ts` compared file names written with `/` against Windows names written with `\`, so it failed on Windows whatever the engine did (839 of 840 passed there). The names are now turned into the `/` form first. What the test checks is the same, and on Windows it now really checks it.

## Problems found in the engine, not fixed

- Told to move to a square, a creature walks straight at it and is refused when crossing a fallen creature costs too much movement, even if a way round is short enough. `previewMove` and `reachableSquares` then disagree. Until it is fixed, give the move a `path` from `findPath`.
- Leaving the reach of someone at 0 HP still produces the note that they can make an Opportunity Attack. The attack itself must be left out by whoever runs the fight.

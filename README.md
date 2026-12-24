# Arbanis Combat Simulator

Runs Dungeons & Dragons fights on a grid under the 2024 rules (SRD 5.2.1). It is being built in pieces and can't run your fights yet. So far it has the project layout, the seeded dice, the rules engine it is built on, the creatures and maps for the first fights with a command that checks them, and the grid: walls, doors, height, light and smoke.

## Install

1. Install [Node.js](https://nodejs.org) 22 or later.
2. Download or clone this repository.
3. In the repository's folder, get the rules engine ready:

```
npm run engine:install
npm run engine:build
```

## Run

In the repository's folder:

```
node bin/sim.js --help
node bin/sim.js check
npm test
npm run test:content
```

`node bin/sim.js check` checks every content file and says what is wrong in plain words. `npm test` runs the tests that don't need the rules engine, and `npm run test:content` runs the ones for the content, which do. All of them run on Windows and Linux for each pull request.

## Content

- `content/srd` holds corrections to the engine's SRD data, as a list of changes in `patches.json`. The SRD creatures and spells themselves are in the engine.
- `content/arbanis` is Allen's material, in the engine's formats ([engine/docs/CONTENT.md](engine/docs/CONTENT.md)), written as JSON with one file per entry: `monsters/goblin.json`, `spells/...`, `characters/...`. The file has the same name as the `id` inside it.
- `content/maps`, `setups` and `profiles` hold maps, saved fights and tactics profiles, in the Build Plan's formats. `src/run/formats.js` has the exact rules.
- The version in each `pack.json` is the rules version of everything in that folder. Raise it whenever a number or a wording changes.

## The engine trial

The `engine` folder is our own copy of a public rules engine. [engine/OUR-COPY.md](engine/OUR-COPY.md) says where it came from and what we changed. To run the trial:

```
npm run engine:install
npm run engine:test
npm run engine:build
npm run trial
npm run trial:speed
npm run trial:options
```

`npm run trial` checks Hagstone, the known hit and save chances, that a seed always gives the same fight, and that the engine plays on our own grid. `npm run trial:speed` plays Fight 1 1,000 times and saves the logs in `results/engine-trial`. `npm run trial:options` times lists of legal options.

## Working on it

Read [AGENTS.md](AGENTS.md) first. The plan, the progress log and the rulings are in the Google Drive folder it links to.

The engine folders (`src/core`, `src/rules`, `src/handlers`, `src/ai`, `src/log`) never read files, print, or use the clock, so the same code also runs in a browser. A test checks this.

## Credits

- Uses [srd-rules-engine](https://github.com/luigibrb/srd-rules-engine) by Luigi Barba and contributors, MIT License.
- This work includes material from the [System Reference Document 5.2.1](https://www.dndbeyond.com/srd) by Wizards of the Coast LLC, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/legalcode).

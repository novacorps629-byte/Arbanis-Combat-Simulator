# Arbanis Combat Simulator

Runs Dungeons & Dragons fights on a grid under the 2024 rules (SRD 5.2.1). It is being built in pieces and can't run your fights yet. So far it has the project layout, the seeded dice, the rules engine it is built on, and the grid: maps with walls, doors, height, light and smoke.

## Install

1. Install [Node.js](https://nodejs.org) 22 or later.
2. Download or clone this repository.

There is nothing else to install, unless you want to run the engine trial below.

## Run

In the repository's folder:

```
node bin/sim.js --help
npm test
```

`npm test` runs every test. The same tests run on Windows and Linux for each pull request.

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

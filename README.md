# Arbanis Combat Simulator

Runs Dungeons & Dragons fights on a grid under the 2024 rules (SRD 5.2.1). It is being built in pieces and can't run fights yet. So far it has the project layout and the seeded dice.

## Install

1. Install [Node.js](https://nodejs.org) 22 or later.
2. Download or clone this repository.

There is nothing else to install.

## Run

In the repository's folder:

```
node bin/sim.js --help
npm test
```

`npm test` runs every test. The same tests run on Windows and Linux for each pull request.

## Working on it

Read [AGENTS.md](AGENTS.md) first. The plan, the progress log and the rulings are in the Google Drive folder it links to.

The engine folders (`src/core`, `src/rules`, `src/handlers`, `src/ai`, `src/log`) never read files, print, or use the clock, so the same code also runs in a browser. A test checks this.

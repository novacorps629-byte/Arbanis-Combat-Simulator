// The runs of the official comparison (P14): that each one plays what its name says.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadContent } from '../../src/run/content.js';
import { playPlan } from '../../src/run/day.js';
import { contentFor } from '../../src/run/fight.js';
import { planOf, RUNS, SEATS, TESTS } from '../../src/run/official.js';

const content = await loadContent();
const plans = new Map(RUNS.map((run) => [run.name, planOf(run, content)]));
const ruleOf = (plan, id, rule = 'ally-hp-at-or-below-half') => {
  const { profile } = plan.parts[0].setup.sides[0].members.find(({ use }) => use === id);
  return plan.profiles[profile].rules.some((x) => x.if === rule && x.do === 'heal' && x.on);
};
const play = (name, seed) => {
  const plan = plans.get(name);
  return playPlan(plan, contentFor(content, plan), seed, 'fast')[0];
};

test('every seat plays every test with the healing rule on and off, with nothing twice', () => {
  assert.equal(new Set(RUNS.map(({ name }) => name)).size, Object.keys(SEATS).length * TESTS.length * 2 + 6);
  const said = [...plans.values()].map(({ id, changes }) => JSON.stringify([id, changes]));
  assert.equal(new Set(said).size, said.length);
});

test('the healing rule is on or off for whoever has the seat and for the party', () => {
  for (const { name, who, heal } of RUNS.filter((run) => run.who)) {
    const plan = plans.get(name);
    const [seat] = plan.parts[0].setup.sides[0].members.map(({ use }) => use).filter((use) => !['halvard', 'karzith', 'thalion'].includes(use));
    assert.equal(ruleOf(plan, 'karzith'), heal === 'on', name);
    const rules = ['ally-hp-at-or-below-half', 'ally-hp-at-or-below-three-quarters'].some((rule) => ruleOf(plan, seat, rule));
    // The comparison Wizard was approved without the rule: it has no healing of its own.
    assert.equal(rules, heal === 'on' && who !== 'wizard', name);
  }
});

test('without the Knotted Cord she still has her Hagstone, and nothing else changes', () => {
  const plan = plans.get('cord-without');
  const { choices } = contentFor(content, plan).characters.get('ailsa-kit');
  assert.deepEqual(choices['class:witch:2#charms'], ['hagstone']);
  assert.deepEqual({ ...choices, 'class:witch:2#charms': null }, { ...content.characters.get('ailsa-kit').choices, 'class:witch:2#charms': null });
});

test('the Smoke Pot is thrown in the first round, at the Captain or over the party', () => {
  for (const name of ['smoke-captain', 'smoke-party']) {
    for (const seed of ['smoke-1', 'smoke-2', 'smoke-3']) {
      const events = play(name, seed);
      const thrown = events.filter(({ type, label }) => type === 'zone-added' && label === 'Smoke Pot');
      assert.equal(thrown.length, 1, `${name} ${seed}`);
      assert.equal(thrown[0].round, 1);
      // Where everyone is at that moment.
      const at = new Map(events.find(({ type }) => type === 'fight').creatures.map(({ id, at: square }) => [id, square]));
      for (const e of events.slice(0, events.indexOf(thrown[0]))) if (e.type === 'move' && e.to) at.set(e.who, e.to);
      const caught = (id) => thrown[0].squares.includes(at.get(id));
      if (name === 'smoke-captain') assert.ok(caught('bandit-captain-hand-crossbow'), `${name} ${seed}`);
      else assert.ok(['halvard', 'karzith', 'ailsa-kit', 'thalion'].filter(caught).length >= 3, `${name} ${seed}`);
    }
  }
});

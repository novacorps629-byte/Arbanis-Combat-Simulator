// P13: the replay page and its marks. The map on the page is worked out from the log alone, so it is
// compared here with the real fight after every step. Needs the engine.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { applyEvent, framesOf, stepsOf } from '../../web/frames.js';
import { doorsOf } from '../../web/ground.js';
import { applyOption, legalOptions, observe, restoreFight, viewOf, whoDecides } from '../../src/rules/fight.js';
import { decide } from '../../src/ai/decide.js';
import { spaceForSize, squareName } from '../../src/core/grid.js';
import { runCommand } from '../../src/run/commands.js';
import { loadContent } from '../../src/run/content.js';
import { playPlan } from '../../src/run/day.js';
import { contentFor, preparePlan, seedOf } from '../../src/run/fight.js';
import { checkExpect, meets, readMarks, saveMarks, START } from '../../src/run/marks.js';
import { chooseFights, fingerprint, makePage, referenceOf } from '../../src/run/page.js';
import { findResult } from '../../src/run/results.js';
import { makeHero } from '../../src/run/heroes.js';
import { scene } from '../ai/tactics.js';
import { content as trial } from '../rules/arena.js';
import { newFolder } from './made-up.js';

const marks = JSON.parse(readFileSync(new URL('../../content/srd/coverage.json', import.meta.url), 'utf8'));

const root = newFolder();
after(() => rmSync(root, { recursive: true, force: true }));
const content = await loadContent();
const dataIn = (page) => JSON.parse(/<script type="application\/json" id="data">(.*?)<\/script>/s.exec(page)[1]);

/** What comes with a condition (pages 184 to 191). The log names only the condition itself. */
const BRINGS = { Paralyzed: ['Incapacitated'], Stunned: ['Incapacitated'], Petrified: ['Incapacitated'], Unconscious: ['Incapacitated', 'Prone'] };
const withAll = (conditions) => [...new Set(conditions.flatMap((name) => [name, ...(BRINGS[name] ?? [])]))].sort();
/** What the page shows of a creature, and the same from the real fight. */
const shown = (c) => ({ at: c.at, up: c.up, hp: c.hp, temporary: c.temporary, dead: c.dead, concentration: c.concentration, conditions: withAll(c.conditions) });
function real(state, c) {
  const view = viewOf(state, c.id);
  const seen = observe(state, c.side).creatures.find(({ id }) => id === c.id);
  const names = view.conditions.map((id) => content.catalog.conditions[id]?.name ?? id);
  const spell = seen.concentrating?.spell ?? seen.concentrating;
  return {
    at: squareName(c.position), up: c.altitude ?? 0, hp: view.hp, temporary: view.temp_hp, dead: seen.dead,
    concentration: spell ? content.catalog.spells[spell]?.name ?? spell : null, conditions: withAll(names),
  };
}

for (const [id, seeds] of [['the-crowd', [1, 2]], ['the-forest-road', [2, 3]], ['two-blades', [1]], ['empty-armor', [1]], ['they-want-the-witch', [1]]]) {
  test(`the map worked out from the log is the real one after every choice: ${id}`, () => {
    for (const seed of seeds) {
      const plan = preparePlan(content, id);
      const states = [];
      const [events] = playPlan(plan, contentFor(content, plan), seed, 'fast', (state) => states.push(state));
      let frame = framesOf(events.slice(0, 1))[0].frame;
      let at = 1;
      for (const state of states) {
        while (at < events.length && events[at].n <= state.events) frame = applyEvent(frame, events[at++]);
        const where = `${id}, seed ${seed}, event ${state.events}`;
        for (const c of state.encounter.combatants) assert.deepEqual(shown(frame.creatures[c.id]), real(state, c), `${c.id}, ${where}`);
        const areas = observe(state, 'party').zones.map(({ id: zone, squares }) => [zone, squares.map((s) => squareName({ x: Number(s.split(',')[0]), y: Number(s.split(',')[1]) })).sort()]);
        assert.deepEqual(Object.entries(frame.zones).map(([zone, { squares }]) => [zone, [...squares].sort()]), areas, where);
      }
    }
  });
}

test('the steps take in every event once, and each choice has its reasons', () => {
  const plan = preparePlan(content, 'two-blades');
  const [events] = playPlan(plan, contentFor(content, plan), 1, 'fast');
  const steps = stepsOf(events);
  assert.equal(steps[0].from, 0);
  assert.equal(steps.at(-1).to, events.length);
  steps.slice(1).forEach((step, i) => assert.equal(step.from, steps[i].to));
  assert.equal(steps.filter(({ decision }) => decision).length, events.filter(({ type }) => type === 'decision').length);
  assert.equal(steps.filter(({ starts }) => starts).length, events.filter(({ type }) => type === 'turn').length);
  assert.equal(framesOf(events).length, steps.length);
  for (const { decision } of steps) if (decision) assert.ok(decision.why && decision.chosen);
});

test('the choice about Hagstone says what it weighed', () => {
  const plan = preparePlan(content, 'the-crowd');
  const [events] = playPlan(plan, contentFor(content, plan), 1, 'fast');
  const asked = events.flatMap((event, i) => (event.type === 'answer' && events[i - 1]?.type === 'decision' ? [[events[i - 1], event]] : []))
    .filter(([{ who, why }]) => who === 'ailsa-kit' && why.startsWith('stopping it'));
  assert.ok(asked.length > 0);
  for (const [{ chosen, why }, { use }] of asked) {
    assert.equal(chosen.startsWith('React'), Boolean(use));
    const [gain, cost] = why.match(/\d+\.\d/g).map(Number);
    assert.ok(use ? gain >= cost : gain <= cost, why);
  }
});

test('sim page puts the kinds of fight on one page that needs nothing else, and names a kind it has none of', async () => {
  await runCommand('run', ['two-blades', '--fights', '6', '--tactics', 'fast', '--results', root, '--name', 'some']);
  const out = join(root, 'page.html');
  const { sentence, data } = await runCommand('page', ['some', '--out', out, '--results', root]);
  assert.match(sentence, /^The replay page has \d fights?\. /);
  assert.deepEqual(data.missing, [{ kind: 'loss', result: 'some' }]);
  assert.ok(data.fights.some(({ title }) => /Ailsa mattered most/.test(title)));
  const page = readFileSync(out, 'utf8');
  // Links may go elsewhere, but nothing is loaded from there.
  assert.doesNotMatch(page, /(src|@import|url\()\s*=?\s*["']?https?:|<link|FRAMES|"DATA"/);
  const { fights, maps } = dataIn(page);
  assert.equal(fights.length, data.fights.length);
  assert.ok(maps['stone-yard-16x12']);
  assert.match(page, /srd-rules-engine.*Luigi Barba.*MIT License/s);
  assert.match(page, /System Reference Document 5\.2\.1.*CC BY 4\.0/s);

  const one = await runCommand('page', ['some:2,5', '--out', out, '--results', root]);
  assert.deepEqual(one.data.fights.map(({ fight }) => fight), [2, 5]);
  await assert.rejects(runCommand('page', ['some:9', '--out', out, '--results', root]), /no number 9/);
  await assert.rejects(runCommand('page', ['some', '--kind', 'funny', '--out', out, '--results', root]), /has to be typical/);
  await assert.rejects(runCommand('page', ['some', '--who', 'gandalf', '--out', out, '--results', root]), /isn't in the party/);
});

test('a map with a picture has it inside the page, and words in the data cannot end the script', () => {
  mkdirSync(join(root, 'content/maps'), { recursive: true });
  writeFileSync(join(root, 'content/maps/barn.png'), Buffer.from([1, 2, 3]));
  const map = { ...content.maps.get('stone-yard-16x12'), picture: { file: 'barn.png', pixelsPerSquare: 102.4, offset: [0, 0] } };
  const plan = preparePlan(content, 'two-blades');
  const parts = playPlan(plan, contentFor(content, plan), seedOf(1, 1), 'fast');
  const result = { summary: { plan, kind: 'fight', seed: 1, tactics: { used: 'fast' }, simulator: 'x', rules: {}, side: 'party' } };
  const page = (maps, title = 'x') => makePage([{ result, fight: 1, title, about: '', parts }], maps, root);
  const nasty = '</script><b>$& </b>';
  const data = dataIn(page(new Map([['stone-yard-16x12', map]]), nasty));
  assert.equal(data.maps['stone-yard-16x12'].picture.data, 'data:image/png;base64,AQID');
  assert.equal(data.fights[0].title, nasty);
  assert.throws(() => page(new Map([['stone-yard-16x12', { ...map, picture: { ...map.picture, file: 'gone.png' } }]])), /isn't in content\/maps/);
  assert.throws(() => page(new Map()), /isn't in content\/maps any more/);
});

// --- marks ------------------------------------------------------------------------------------------------

/** A fight with changes, and marks as the page would write them. */
function marked(marks, change = {}) {
  const plan = preparePlan(content, 'two-blades', { set: ['halvard.aggression=0.9'], without: ['karzith'], add: ['enemies:tough@N9'] });
  const parts = playPlan(plan, contentFor(content, plan), seedOf(3, 2), 'fast');
  const result = { summary: { plan, kind: 'fight', seed: 3, tactics: { used: 'fast' }, simulator: 'x', rules: {} } };
  const line = { fights: [{ ...referenceOf(result, 2, parts), ...change }], marks: marks(parts[0]).map((m) => ({ fight: 0, part: 1, ...m })) };
  return { events: parts[0], text: `Marks from the replay page\n1. words\n\n${START}${JSON.stringify(line)}\n` };
}
const wholeTurn = (events) => {
  const { n, who, round } = events.find(({ type, who: id }) => type === 'turn' && id === 'halvard');
  return { turn: n, who, round, says: 'should have gone for the Berserker' };
};

test('a mark keeps the fight as it stood, so that the same choice can be asked for again', () => {
  const folder = join(root, 'marks');
  const { events, text } = marked((all) => {
    const turn = wholeTurn(all);
    const choice = all.find(({ type, n, who }) => type === 'decision' && n > turn.turn && who !== 'halvard');
    return [turn, { turn: turn.turn, event: choice.n, who: choice.who, round: choice.round, says: 'no' }];
  });
  const saved = saveMarks(text, content, folder);
  assert.deepEqual(saved.map(({ isNew }) => isNew), [true, true]);
  assert.deepEqual(saveMarks(text, content, folder).map(({ isNew }) => isNew), [false, false], 'pasting it twice changes nothing');

  const [turn, choice] = saved.map(({ file }) => JSON.parse(readFileSync(file, 'utf8')));
  assert.equal(turn.says, 'should have gone for the Berserker');
  assert.equal(turn.expect, null);
  assert.deepEqual([turn.whole, choice.whole], [true, false]);
  for (const mark of [turn, choice]) {
    const own = { ...content, profiles: new Map(Object.entries(mark.profiles)) };
    const state = restoreFight(mark.state, own);
    assert.equal(whoDecides(state), mark.who);
    const made = applyOption(state, decide(state, own.profiles, mark.tactics)).events;
    // Played on from the file, it is the very same fight.
    assert.deepEqual(JSON.parse(JSON.stringify(made)), JSON.parse(JSON.stringify(events.filter(({ n }) => n >= made[0].n && n <= made.at(-1).n))));
  }
});

test('marks that cannot be trusted are refused in plain words', () => {
  const folder = join(root, 'none');
  assert.throws(() => saveMarks(marked((all) => [wholeTurn(all)], { events: 'another' }).text, content, folder), /doesn't go the way it did/);
  assert.throws(() => saveMarks(marked((all) => [{ ...wholeTurn(all), turn: 99_999 }]).text, content, folder), /no choice to make/);
  assert.throws(() => readMarks('hello'), /There are no marks/);
  assert.throws(() => readMarks(`${START}{"fights":[`), /cut off/);
  assert.throws(() => readMarks(`${START}{"fights":[],"marks":[{"fight":0}]}`), /isn't one that the replay page made/);
});

test('a mark in a later fight of a day is found in that fight', async () => {
  const plan = preparePlan(content, 'the-long-day');
  const parts = playPlan(plan, contentFor(content, plan), seedOf(1, 1), 'fast');
  assert.ok(parts.length > 2);
  const { n, who, round } = parts[2].find(({ type }) => type === 'turn');
  const result = { summary: { plan, kind: 'day', seed: 1, tactics: { used: 'fast' }, simulator: 'x', rules: {} } };
  const text = START + JSON.stringify({ fights: [referenceOf(result, 1, parts)], marks: [{ fight: 0, part: 3, turn: n, who, round, says: 'x' }] });
  const [{ file }] = saveMarks(text, content, join(root, 'days'));
  assert.match(file, /part-3/);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).state.setup, plan.parts[2].setup.id);
  assert.equal(fingerprint(parts), fingerprint(structuredClone(parts)));
});

test('what a mark expects is checked, and holds only when every part of it does', () => {
  const turn = { ids: ['move:C4', 'spell:hold-person:tough', 'end-turn'], at: 'C4' };
  assert.ok(meets(turn, { does: ['spell:hold-person'], never: ['attack:'], first: 'spell:', endsIn: ['C4', 'C5'], endsOutOf: ['D4'] }));
  assert.ok(!meets(turn, { does: ['spell:hold-person', 'attack:'] }));
  assert.ok(meets(turn, { doesOneOf: ['spell:hold-person', 'attack:'] }));
  assert.ok(!meets(turn, { does: ['spell:'], endsIn: ['A1'] }));
  assert.match(checkExpect(null), /no "expect" yet/);
  assert.match(checkExpect({ dances: ['x'] }), /can't have dances/);
  assert.match(checkExpect({ does: [] }), /should be a list/);
  assert.equal(checkExpect({ does: ['spell:'] }), null);
});

test('the map worked out from the log follows new forms and creatures that come in the middle of a fight', () => {
  const made = (id, level) => {
    trial.characters.set(id, makeHero({ class: id, level, wants: [] }, trial.catalog, marks, id).build);
    return id;
  };
  const from = scene([`${made('druid', 5)} C5`, 'fighter D6'], ['ogre N5'], { seed: 3 });
  const states = [];
  const events = [...from.state.opening];
  let { state } = from;
  const step = (option) => {
    const next = applyOption(state, option);
    state = next.state;
    events.push(...next.events);
    states.push([events.length, state]);
  };
  const wanted = ['feature:druid:wild-companion:', 'shape:'];
  while (!state.over && states.length < 400) {
    const start = whoDecides(state) === 'druid' ? wanted[0] : null;
    const option = start && legalOptions(state).find(({ id }) => id.startsWith(start) && id !== 'shape:own');
    if (option) wanted.shift();
    step(option || decide(state, from.profiles, 'fast'));
  }
  assert.deepEqual(wanted, [], 'the Druid called a familiar and changed shape');
  assert.ok(events.some(({ type }) => type === 'arrives') && events.some(({ type, size }) => type === 'shape' && size));
  let frame = framesOf(events.slice(0, 1))[0].frame;
  let at = 1;
  for (const [until, now] of states) {
    while (at < until) frame = applyEvent(frame, events[at++]);
    for (const c of now.encounter.combatants) {
      const view = viewOf(now, c.id);
      assert.deepEqual({ ...shown(frame.creatures[c.id]), size: frame.creatures[c.id].size, ac: frame.creatures[c.id].ac }, { ...real(now, c), size: spaceForSize(view.size ?? 'medium'), ac: view.armor_class }, `${c.id}, event ${until}`);
    }
    const here = Object.values(frame.creatures).filter(({ gone }) => !gone).map(({ id }) => id).sort();
    assert.deepEqual(here, now.encounter.combatants.map(({ id }) => id).sort(), `event ${until}`);
  }
  assert.equal(framesOf(events).length, stepsOf(events).length);
});

test('the page shows a door that somebody opens, from then on', () => {
  const map = { size: [4, 2], doors: [{ from: [2, 0], to: [2, 1], state: 'closed' }, { from: [2, 1], to: [2, 2], state: 'locked' }] };
  const creature = { id: 'a', name: 'A', side: 'party', at: 'B1', hp: 5, max: 5, ac: 10 };
  const events = [
    { type: 'fight', creatures: [creature] }, { type: 'turn', who: 'a', round: 1, turn: 'a' },
    { type: 'decision', who: 'a', round: 1, turn: 'a' }, { type: 'door', who: 'a', door: 0, state: 'open', where: 'between B1 and C1', round: 1, turn: 'a' },
  ];
  const [start, , after] = framesOf(events).map(({ frame }) => doorsOf(map, frame.doors));
  assert.equal(start, doorsOf(map));
  assert.doesNotMatch(start, /dasharray/);
  assert.equal(after.match(/dasharray/g).length, 1);
  assert.equal(after, doorsOf({ ...map, doors: [{ ...map.doors[0], state: 'open' }, map.doors[1]] }));
});

test('a draw is called a draw, and only when no fight was lost', async () => {
  const lines = (fight, winner) => [
    { type: 'fight', creatures: [{ id: 'a', name: 'A', side: 'party', at: 'A1', hp: 10, max: 10, ac: 10 }, { id: 'b', name: 'B', side: 'enemies', at: 'C1', hp: 10, max: 10, ac: 10 }] },
    { type: 'end', winner, rounds: 3, reason: winner ? 'won' : 'rounds' },
  ].map((event) => JSON.stringify({ fight, ...event })).join('\n');
  const titles = async (...winners) => {
    const folder = join(root, `ends-${winners.map((x) => (x ?? 'nobody')[0]).join('')}`);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'events.jsonl.gz'), gzipSync(`${winners.map((x, i) => lines(i + 1, x)).join('\n')}\n`));
    const result = { name: 'ends', folder, summary: { side: 'party', fights: winners.length, plan: { name: 'Ends' }, totals: { creatures: {} } } };
    return (await chooseFights(result, { kinds: ['loss'] })).found.map(({ fight, title }) => [fight, title]);
  };
  assert.deepEqual(await titles('party', null, 'party'), [[2, 'A draw']]);
  assert.deepEqual(await titles('party', null, 'enemies'), [[3, 'A loss']]);
  assert.deepEqual(await titles('party', 'party'), []);
});

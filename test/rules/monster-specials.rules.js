// The special attacks and Reactions of monsters that are more than a condition on a hit or a failed
// save (Build Plan, P31), for the coverage list. monster-hits.rules.js has the others. The tests with
// each() try every ability that names them as its proof; the rest are about one creature. What should
// happen comes from the text of the SRD, read in the test or written in it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, viewOf, whyNot } from '../../src/rules/fight.js';
import { feetBetween, spaceOf } from '../../src/rules/movement.js';
import { withDiceIn } from './arena.js';
import { attackWith, away, change, conditionsOf, each, fight, find, from, hold, standing, taking, turnOf, untilTurnOf, uses, width } from './dummies.js';

const FILE = 'test/rules/monster-specials.rules.js';
const yes = (answers) => answers[0];
const dice = (state, ...faces) => withDiceIn(from, state, ...faces);
const roll = (events, type, who) => events.find((e) => e.type === type && (!who || e.who === who));
/** Hits for certain: a 15 on the d20, twice when there are two, against AC 5. */
const hitting = (state, id, name, who = 'weak', more) => taking(dice(state, [20, 15], [20, 15]), attackWith(id, name, who, more), yes);
const beside = (id, who = 'weak', more) => standing(fight([`${id} A1`], [`${who} ${away(id, 5)}`]), id, more);
const hurtBy = (events, who = 'weak') => events.filter((e) => e.type === 'hp' && e.who === who && e.to < e.from).reduce((sum, e) => sum + e.from - e.to, 0);
const feet = (state, a, b) => feetBetween(state, spaceOf(state, a), spaceOf(state, b));
const effectsOn = (state, who, label) => state.encounter.effects.filter((x) => x.target === who && x.label === label);
/** Its action and Bonus Action are there again, and what it can do only now and then. */
const rested = (state, id) => change(state, (_, get) => {
  Object.assign(get(id).used, { action: false, bonus_action: false, reaction: false });
  Object.assign(get(id), { attacks_left: 0, expended: [], moved: 1000 });
});

// --- attacks --------------------------------------------------------------------------------------

/** Puts one of the situations that attacks depend on in place. */
const SITUATIONS = [
  [/if the target is Bloodied/, (_, get) => { get('weak').hp = 400; }],
  [/if the swarm is Bloodied/, (_, get, id) => { get(id).hp = 1; }],
  [/if the target is Grappled by|target is Grappled by/, (copy, _, id) => hold(copy, id, 'weak')],
  [/had Advantage on the attack roll/, (copy) => hold(copy, 'weak', 'weak', { conditions: ['restrained'] })],
  [/moved \d+\+ feet straight toward/, (_, get, id) => { get(id).run = [0, 1, 2, 3, 4].map((x) => ({ x, y: 0 })); }],
  [/doesn(?:'|’)t have all its Hit Points/, (_, get) => { get('weak').hp = 999; }],
];
const situation = (words) => SITUATIONS.find(([pattern]) => pattern.test(words))?.[1];
/** An attack from the fifth square, so that there is room behind it for a charge. */
const struck = (id, name, change_) => {
  const start = standing(fight([`${id} E1`], [`weak ${String.fromCharCode(68 + width(id) + 1)}1`]), id, (copy, get) => { delete get(id).run; copy.encounter.round = 2; change_?.(copy, get, id); });
  return hitting(start, id, name).events;
};

test('damage "if" something is so comes then, and the other damage otherwise', (t) => {
  each(t, FILE, ({ id, ability: { name, text } }) => {
    const [, plain, other, when] = /_Hit:_ (?:\d+ \()?(\d+d\d+|\d+)[^,—]*?[,—] ?or \d+ \((\d+d\d+)[^)]*\) \w+ damage (if [^.—]*)/.exec(text);
    const first = (events) => { const [part] = roll(events, 'damage').parts; return part.formula ?? String(part.total); };
    assert.equal(first(struck(id, name)).split(' ')[0], plain, 'as usual');
    assert.equal(first(struck(id, name, situation(when))).split(' ')[0], other, when);
  });
});

test('an attack "with Advantage if" something is so has it then and not otherwise', (t) => {
  each(t, FILE, ({ id, ability: { name, text } }) => {
    const [, when] = /\(with Advantage ((?:if|during) [^)]*)\)/.exec(text);
    const mode = (events) => roll(events, 'attack').mode ?? 'normal';
    const first = (copy) => { copy.encounter.round = 1; };
    assert.equal(mode(struck(id, name)), 'normal', 'as usual');
    assert.equal(mode(struck(id, name, /first round/.test(when) ? first : situation(when))), 'advantage', when);
  });
});

test('an attack does all the damage of its text', (t) => {
  each(t, FILE, ({ id, ability: { name, text } }) => {
    const { parts } = roll(struck(id, name), 'damage');
    const wanted = [...text.matchAll(/\((\d+d\d+)[^)]*\) (?:(\w+) )?damage/g)].map(([, formula, type]) => `${formula} ${(type ?? 'fire').toLowerCase()}`);
    assert.deepEqual(parts.map(({ formula, type }) => `${formula} ${type}`), wanted);
  });
});

// --- Multiattack ----------------------------------------------------------------------------------

test('a Multiattack that uses another ability gives it beside the attacks, or for as many as it replaces', (t) => {
  each(t, FILE, ({ id, monster, ability: { text } }) => {
    const names = monster.actions.filter(({ attack }) => !attack).map(({ name, sequence }) => sequence?.of ?? name).map((name) => name.replace(/ \(.*\)$/, ''));
    const usesAll = [...new Set(names)].filter((name) => new RegExp(`(?:uses?|or|with a use of)(?: either)? (?:[A-Z][\\w ]+(?:, | or |, or ))*${name}`).test(text) && !/^Multiattack/.test(name))
      // Charm casts a spell, which is built with P32.
      .filter((name) => id !== 'succubus' || name !== 'Charm');
    assert.ok(usesAll.length, 'names an ability');
    const count = { a: 1, one: 1, two: 2, any: 1, the: 1 };
    const swap = /replace (\w+)(?: \w+)? attacks? with a use of/.exec(text);
    for (const name of usesAll) {
      const start = beside(id, 'weak', (copy, get) => {
        // Whatever these need: a hold, or a charm.
        hold(copy, id, 'weak', { conditions: ['grappled', 'charmed'], label: 'Tentacle' });
        if (name === 'Vortex') get('weak').position = { ...get(id).position };
      });
      const found = (state) => legalOptions(state, { moves: false }).filter(({ action }) => (action.ability?.startsWith(name) || (name === 'Roar' && / Roar$/.test(action.ability))) && action.multiattack);
      const [option] = found(start);
      assert.ok(option, `${name} as part of it`);
      const all = viewOf(start, id).attacks_per_action;
      // It can come first, and leaves the attacks that the text leaves.
      const { state } = taking(start, option);
      const left = /or uses Holy Burst twice/.test(text) ? 0 : all - (swap ? count[swap[1]] : 0);
      assert.equal(find(state, id).attacks_left, left, `attacks after ${name}`);
      // Twice where the text says so, or where any attack can be replaced.
      const twice = /twice|replace any attack/.test(text);
      const again = change(state, (_, get) => { get(id).expended = []; });
      assert.equal(found(again).length > 0, twice, `${name} a second time`);
      // Or after an attack.
      const attack = legalOptions(start, { moves: false }).find(({ kind, target }) => kind === 'attack' && target === 'weak' && !/Holy/.test(name));
      if (!/Holy/.test(name)) assert.ok(found(taking(start, attack).state).length || /or Channel|Tentacle attacks, uses/.test(text), `${name} after an attack`);
    }
  });
});

test('after Hasten the clay golem makes three Slam attacks, moves twice as far and provokes nobody', () => {
  const start = turnOf(fight(['clay-golem D4'], ['weak F4']), 'clay-golem');
  assert.equal(viewOf(start, 'clay-golem').attacks_per_action, 2);
  const { state } = taking(start, uses(start, 'Hasten')[0]);
  assert.equal(viewOf(state, 'clay-golem').attacks_per_action, 3);
  assert.ok(!find(state, 'clay-golem').used.action, 'a Bonus Action');
  assert.ok(legalOptions(state).filter(({ kind }) => kind === 'move').every(({ provokes }) => !provokes?.length));
  let now = state;
  for (let i = 0; i < 3; i++) now = taking(now, attackWith('clay-golem', 'Slam', 'weak')).state;
  assert.ok(whyNot(now, attackWith('clay-golem', 'Slam', 'weak')).length, 'no fourth');
  assert.equal(uses(rested(untilTurnOf(state, 'weak').state, 'clay-golem'), 'Hasten').length, 0);
});

// --- moves ----------------------------------------------------------------------------------------

const placesOf = (option) => option.choose.to.ways;
const going = (option, to) => ({ ...option, action: { ...option.action, to: to.at } });

test('a teleport goes as far as the text says, to a place it can see, and provokes nobody', (t) => {
  each(t, FILE, ({ id, ability: { name, text } }) => {
    const [, far] = /up to (\d+) feet/.exec(text);
    const start = turnOf(fight([`${id} A1`], [`weak ${away(id, 5)}`], { map: 'long-field' }), id);
    const [option] = uses(start, name);
    const longest = placesOf(option).reduce((a, b) => (b.feet > a.feet ? b : a));
    assert.equal(longest.feet, Number(far));
    const { state, events } = taking(start, going(option, longest));
    assert.deepEqual({ x: find(state, id).position.x, y: find(state, id).position.y }, { x: longest.at.x, y: longest.at.y });
    assert.ok(!events.some(({ type }) => type === 'attack' || type === 'reaction'));
    assert.equal(find(state, id).moved, find(start, id).moved, 'costs no movement');
    assert.ok(whyNot(start, { ...option, action: { ...option.action, to: { x: 134, y: 0 } } }).length, 'no farther');
  });
});

test('the balor can send a willing demon within 10 feet instead of itself', () => {
  const start = turnOf(fight(['balor A1', 'vrock E1', 'bandit E4', 'dretch J1'], ['weak N1']), 'balor');
  const targets = uses(start, 'Teleport').map(({ action }) => action.target ?? 'balor');
  assert.deepEqual(targets, ['balor', 'vrock']);
  const option = uses(start, 'Teleport')[1];
  const place = placesOf(option).find((x) => x.feet === 40);
  const { state } = taking(start, going(option, place));
  assert.equal(find(state, 'vrock').position.x, place.at.x);
  assert.deepEqual(find(state, 'balor').position, find(start, 'balor').position);
});

test('a leap of 30 feet costs 10 feet of movement, and a Bonus Action', (t) => {
  each(t, FILE, ({ id, ability: { name } }) => {
    const start = turnOf(fight([`${id} A1`], ['weak T12']), id);
    const [option] = uses(start, name);
    const longest = placesOf(option).reduce((a, b) => (b.feet > a.feet ? b : a));
    assert.equal(longest.feet, 30);
    const { state } = taking(start, going(option, longest));
    assert.equal(find(state, id).position.x, longest.at.x);
    assert.equal(find(state, id).moved, 10);
    assert.ok(find(state, id).used.bonus_action && !find(state, id).used.action);
    assert.equal(uses(change(start, (_, get) => { get(id).moved = 1000; }), name).length, 0, 'not without 10 feet left');
  });
});

test('a charge goes straight toward an enemy, as far as the text says', (t) => {
  each(t, FILE, ({ id, ability: { name, text } }) => {
    const start = turnOf(fight([`${id} A6`], ['weak T6']), id);
    const [option] = uses(start, name);
    const walk = from.catalog.monsters[id].speeds?.walk ?? from.catalog.monsters[id].speed.walk;
    const longest = Math.max(...placesOf(option).map((x) => x.feet));
    assert.equal(longest, /half/.test(text) ? Math.floor(walk / 10) * 5 : walk);
    for (const { at } of placesOf(option)) assert.ok(Math.abs(at.y - 5) <= 1 && at.x > 0, JSON.stringify(at));
    const { state } = taking(start, going(option, placesOf(option).find((x) => x.feet === longest)));
    assert.equal(find(state, id).moved, 0, 'beside its movement');
    assert.ok(find(state, id).used.bonus_action);
  });
});

test('Rampage comes after damage to someone Bloodied: half the Speed and an attack more', (t) => {
  each(t, FILE, ({ id, monster, ability: { name, text } }) => {
    const [, attack] = /makes one (\w+) attack/.exec(text);
    const start = turnOf(fight([`${id} A1`], [`weak ${away(id, 5)}`, 'strong H1']), id);
    const after = (state) => hitting(state, id, attack).state;
    assert.equal(uses(start, name).length, 0, 'not before');
    assert.equal(uses(after(start), name).length, 0, 'not after hurting someone who was well');
    const now = after(change(start, (_, get) => { get('weak').hp = 400; }));
    const options = uses(now, name);
    assert.ok(options.length);
    const moving = options.find(({ choose }) => choose);
    const half = Math.floor(monster.speed.walk / 10) * 5;
    assert.equal(Math.max(...placesOf(moving).map((x) => x.feet)), half);
    const { state } = taking(now, options.find(({ choose }) => !choose));
    const again = hitting(state, id, attack, 'weak', { granted: true });
    assert.ok(roll(again.events, 'attack'));
    assert.ok(whyNot(again.state, attackWith(id, attack, 'weak', { granted: true })).length, 'only one');
    assert.equal(uses(again.state, name).length, 0, 'once a day');
  });
});

test('Prowl: its Speed without Opportunity Attacks, and then it can Hide', () => {
  const start = turnOf(fight(['weretiger A1'], ['weak B1']), 'weretiger');
  const [option] = uses(start, 'Prowl (Tiger or Hybrid Form Only)').filter(({ choose }) => choose);
  const longest = placesOf(option).reduce((a, b) => (b.feet > a.feet ? b : a));
  assert.equal(longest.feet, Math.max(...Object.values(from.catalog.monsters.weretiger.speed).filter(Number.isFinite)));
  const { state, events } = taking(start, going(option, longest), yes);
  assert.ok(!roll(events, 'attack'));
  assert.equal(find(state, 'weretiger').owed, 'Hide');
  assert.equal(find(state, 'weretiger').moved, 0);
});

test('Swoop: the roc flies half its Fly Speed with whoever it holds and drops them', () => {
  const start = turnOf(fight(['roc E5'], ['weak D5', 'strong T12']), 'roc', (copy) => hold(copy, 'roc', 'weak'));
  const [option] = uses(start, 'Swoop');
  const places = placesOf(option);
  const half = from.catalog.monsters.roc.speed.fly / 2;
  assert.ok(places.every((x) => x.feet <= half));
  const high = places.filter((x) => (x.altitude ?? 0) > 0).reduce((a, b) => (b.altitude > a.altitude ? b : a));
  const { state, events } = taking(start, going(option, high));
  assert.ok(!conditionsOf(state, 'weak').includes('grappled'), 'let go');
  assert.ok(hurtBy(events) > 0, 'it falls');
  assert.ok(conditionsOf(state, 'weak').includes('prone'));
  assert.equal(uses(turnOf(fight(['roc E5'], ['weak D5']), 'roc'), 'Swoop').length, 0, 'only with someone held');
});

test('Engulf, Trampling Charge and Deadly Leap: a save for everyone on the way, once, and none for others', (t) => {
  each(t, FILE, ({ id, ability }) => {
    const spot = (n) => `${String.fromCharCode(64 + width(id) + n)}1`;
    const start = turnOf(fight([`${id} A1`], [`weak ${spot(1)}`, `huge ${spot(4)}`]), id);
    const options = uses(start, ability.name).filter(({ action }) => action.path);
    assert.ok(options.length, 'can be used');
    assert.ok(options.every(({ id: name }) => !name.includes('huge')), 'not through someone too big');
    const { state, events } = taking(start, options[0]);
    const saves = events.filter((e) => e.type === 'save');
    assert.deepEqual(saves.map(({ who }) => who), ['weak']);
    const [{ dice: formula }] = ability.save.damage;
    assert.equal(roll(events, 'damage').parts[0].formula, formula);
    if (/pushed 5 feet/.test(ability.text)) {
      const made = turnOf(fight([`${id} C5`], [`strong ${spot(3).replace('1', '5')}`]), id);
      const done = taking(made, uses(made, ability.name)[0]);
      assert.equal(feet(done.state, id, 'strong'), 5, 'beside it after a success');
    }
    if (/Prone/.test(ability.text)) assert.ok(conditionsOf(state, 'weak').includes('prone'));
    assert.ok(!events.some(({ type }) => type === 'attack'), 'no Opportunity Attack');
  });
});

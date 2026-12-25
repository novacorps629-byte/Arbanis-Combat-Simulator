// The event log and the readable log made from it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readableLog } from '../../src/log/readable.js';
import { applyOption, isOver, legalOptions, whoDecides } from '../../src/rules/fight.js';
import { changed, endTurn, fight, onTurnOf, play, simple, strike, withDice } from '../rules/arena.js';
import { hero } from '../rules/heroes.js';

const column = (letter) => [2, 4, 6, 8].map((row) => `bandit ${letter}${row}`);
const bandits = (seed) => fight(column('C'), column('M'), { seed });
/** The same fight with two Bandits Poisoned and one Prone, for Advantage, Disadvantage and both at once. */
const troubled = (seed) =>
  changed(bandits(seed), (_, get) => {
    for (const id of ['bandit-1', 'bandit-2']) get(id).conditions = ['poisoned'];
    get('bandit-5').conditions = ['prone'];
  });

// A Bandit's stat block (p. 261), so that the numbers in the log aren't only compared with the events.
const BANDIT = { ac: 12, hp: 11, toHit: 3, damage: 1, dice: { Scimitar: ['1d6', '2d6', 'slashing'], 'Light Crossbow': ['1d8', '2d8', 'piercing'] } };
const COVER = { half: ['Half Cover', 2], three_quarters: ['Three-Quarters Cover', 5] };
const called = (id) => id.replace('bandit-', 'Bandit ');

/** What the log must say about an attack roll, every part of it. */
function attackSentence({ who, target, with: weapon, dice, why = [], cover }) {
  const has = (word) => why.some((reason) => reason.startsWith(`${word}: `));
  const [up, down] = [has('Advantage'), has('Disadvantage')];
  assert.equal(dice.length, up === down ? 1 : 2, `${called(who)}'s dice: ${why}`);
  const d20 = up && !down ? Math.max(...dice) : Math.min(...dice);
  let rolls = '';
  if (dice.length === 2) rolls = `rolls ${dice[0]} and ${dice[1]} with ${up ? 'Advantage' : 'Disadvantage'} (${why.join('; ')}), `;
  else if (up) rolls = `rolls one die, because Advantage and Disadvantage cancel out (${why.join('; ')}), `;
  const [name, more] = cover ? COVER[cover.degree] : ['', 0];
  const [total, ac] = [d20 + BANDIT.toHit, BANDIT.ac + more];
  const result = d20 === 20 ? 'Critical Hit' : d20 === 1 ? 'natural 1, misses' : total >= ac ? 'hits' : 'misses';
  const from = cover ? ` with ${name}${cover.by ? ` from ${cover.by}` : ''}` : '';
  return {
    text: `${weapon} at ${called(target)}, ${rolls}${d20} + ${BANDIT.toHit} = ${total} against AC ${ac}${from}, ${result}`,
    critical: d20 === 20,
    hits: result === 'hits' || result === 'Critical Hit',
  };
}

/** Holds the log of a fight between Bandits against its events. Says which kinds of roll it met. */
function checkLog(events, log) {
  const lines = log.split('\n');
  const hp = new Map();
  const met = new Set();
  let line = lines.findIndex((text) => text.startsWith('- Initiative: '));
  let at = 0;
  // Each sentence comes after the one before it, on the line of the turn it belongs to, and is used up.
  const says = (sentence) => {
    const found = lines[line].indexOf(sentence, at);
    assert.ok(found >= 0, `"${sentence}" isn't in: ${lines[line].slice(at)}`);
    at = found + sentence.length;
  };
  let last = null;
  let dealt = 0;
  for (const event of events) {
    const { type, dice } = event;
    if (type === 'turn') {
      assert.ok(!last?.hits, 'a hit without damage');
      const start = `- ${called(event.who)} (`;
      line = lines.findIndex((text, i) => i > line && text.startsWith(start) && /^\([A-Z]\d+\): /.test(text.slice(start.length - 1)));
      assert.ok(line >= 0, `no line for ${event.who} in round ${event.round}`);
      at = 0;
    } else if (type === 'initiative') {
      assert.equal(dice.length, 1);
      says(`${called(event.who)} ${dice[0]} + 1 = ${dice[0] + 1}`);
    } else if (type === 'attack') {
      last = { ...event, ...attackSentence(event) };
      says(last.text);
      met.add(event.why ? (event.mode ?? 'both') : 'plain');
      if (event.cover) met.add('cover');
      if (last.critical) met.add('critical');
      if (['bandit-1', 'bandit-2'].includes(event.who) && event.why) met.add('poisoned');
    } else if (type === 'damage') {
      assert.ok(last.hits, 'damage without a hit');
      const [once, twice, kind] = BANDIT.dice[last.with];
      const rolled = event.parts.flatMap((part) => part.dice);
      assert.equal(rolled.length, last.critical ? 2 : 1);
      dealt = rolled.reduce((sum, die) => sum + die, BANDIT.damage);
      says(`${last.critical ? twice : once} (${rolled.join(', ')}) + ${BANDIT.damage} = ${dealt} ${kind} damage`);
    } else if (type === 'hp') {
      const left = Math.max(0, (hp.get(event.who) ?? BANDIT.hp) - dealt);
      hp.set(event.who, left);
      assert.equal(event.who, last.target);
      says(` (${called(event.who)} ${left}/${BANDIT.hp})`);
      last = null;
    } else assert.equal(dice, undefined, `a ${type} event has dice, and this test doesn't know what the log says about it`);
  }
  return met;
}

test('two sides of Bandits fight to the end, and the readable log explains every roll', () => {
  const met = new Set();
  for (const start of [bandits, troubled]) {
    for (const seed of [1, 2, 3]) {
      const { state, events } = play(start(seed), simple);
      assert.equal(isOver(state).over, true);
      assert.ok(isOver(state).winner);
      assert.deepEqual(events.map(({ n }) => n), events.map((_, i) => i + 1));
      const log = readableLog(events);
      for (const kind of checkLog(events, log)) met.add(kind);
      assert.match(log, /## Result\n\n(left|right) wins after \d+ rounds\.\n/);
    }
  }
  assert.deepEqual([...met].sort(), ['advantage', 'both', 'cover', 'critical', 'disadvantage', 'plain', 'poisoned']);
});

test('that check notices when any part of an explanation is missing from the log', () => {
  const { events } = play(troubled(1), simple);
  const log = readableLog(events);
  checkLog(events, log);
  const spoiled = {
    'a modifier': [/ \+ 3 = /, ' = '],
    'a total': [/ = \d+ against/, ' against'],
    'the AC': [/ against AC \d+/, ''],
    'the cover': [/ with Half Cover from Bandit \d/, ''],
    'the reason for Disadvantage': [/ \(Disadvantage: [^)]*Poisoned\)/, ''],
    'one of two d20s': [/rolls (\d+) and \d+ with/, 'rolls $1 with'],
    'one die of a Critical Hit': [/2d6 \((\d), \d\)/, '2d6 ($1)'],
    'a damage modifier': [/(1d\d \(\d\)) \+ 1/, '$1'],
    'the Hit Points left': [/ \(Bandit \d \d+\/11\)/, ''],
    'an Initiative roll': [/Bandit 4 \d+ \+ 1 = \d+; /, ''],
  };
  for (const [what, [part, instead]] of Object.entries(spoiled)) {
    const without = log.replace(part, instead);
    assert.notEqual(without, log, `the log has ${what}`);
    assert.throws(() => checkLog(events, without), { name: 'AssertionError' }, what);
  }
});

test('events have a number, the round, whose turn it is, a type and the details', () => {
  const start = onTurnOf(fight(['bandit C3'], ['berserker D3']), 'bandit');
  const { events } = strike(withDice(start, [20, 14], [6, 3]), 'Scimitar', 'berserker');
  const n = start.events;
  assert.deepEqual(events, [
    {
      n: n + 1, round: 1, turn: 'bandit', type: 'attack', who: 'bandit', target: 'berserker', with: 'Scimitar',
      dice: [14], d20: 14, mods: [{ source: 'Scimitar', value: 3 }], total: 17, ac: 13, hit: true,
    },
    {
      n: n + 2, round: 1, turn: 'bandit', type: 'damage', who: 'bandit', cause: 'Scimitar',
      parts: [{ type: 'slashing', formula: '1d6', dice: [3], mods: [{ source: 'Scimitar', value: 1 }], total: 4 }], total: 4,
    },
    {
      n: n + 3, round: 1, turn: 'bandit', type: 'hp', who: 'berserker', change: 'damage',
      parts: [{ type: 'slashing', amount: 4, taken: 4 }], from: 67, to: 63, max: 67, cause: 'Scimitar',
    },
  ]);
  const text = readableLog([...start.opening.slice(0, 1), { n, round: 1, turn: 'bandit', type: 'turn', who: 'bandit' }, ...events]);
  assert.match(text, /- Bandit \(C3\): Scimitar at Berserker, 14 \+ 3 = 17 against AC 13, hits; 1d6 \(3\) \+ 1 = 4 slashing damage \(Berserker 63\/67\)\./);
});

test("a character's bonus is taken apart, and what ends a turn is told before the next turn", () => {
  const start = onTurnOf(fight(['fighter C3'], ['berserker D3']), 'fighter');
  const roll = strike(start, 'Greatsword', 'berserker').events.find(({ type }) => type === 'attack');
  assert.deepEqual(roll.mods.map(({ source }) => source), ['str', 'proficiency']);
  const { events } = endTurn(start);
  assert.deepEqual(events.map(({ type, turn }) => [type, turn]), [['turn', 'berserker']]);
});

test('the log tells a move that was stopped, an Opportunity Attack, a push and a fall', () => {
  const told = (start, ids) => {
    let state = start;
    const events = [...start.opening, { type: 'turn', round: 1, who: whoDecides(start) }];
    for (const id of ids) {
      const done = applyOption(state, legalOptions(state).find((o) => o.id === id));
      events.push(...done.events);
      ({ state } = done);
    }
    return readableLog(events).trim().split('\n').at(-1);
  };
  const near = withDice(onTurnOf(fight(['bandit C3'], ['berserker D3']), 'bandit'), [20, 1]);
  assert.match(told(near, ['move:A3', 'opportunity:grapple']), /Berserker reacts: Opportunity Attack: Grapple Bandit; .*Bandit is now Grappled; Bandit stops at C3 on the way to A3\.$/);
  assert.match(told(near, ['attack:push:berserker']), /Shove \(push\) moves Berserker D3 to E3\.$/);
  const bird = onTurnOf(fight(['hippogriff C3'], ['berserker K9']), 'hippogriff');
  assert.match(told(bird, ['move:D3:10-up', 'move:lie']),
    /moves C3 on the ground to D3, 10 feet up \(10 feet\); Drop Prone; Hippogriff falls from D3, 10 feet up, to D3 on the ground; 1d6 \(\d\) = \d bludgeoning damage \(Hippogriff \d+\/26\); Hippogriff is now Prone\.$/);
});

test("a feature is named as its own character has it, and not as someone else's", () => {
  const initiate = (name, spell) => hero('fighter', 1, { name, wanted: ['magic-initiate', 'wizard', spell] });
  const [one, two] = [initiate('a-detective', 'detect-magic'), initiate('b-shooter', 'magic-missile')];
  const start = onTurnOf(fight([`${one} C3`, `${two} C5`], ['ogre H5']), two);
  const free = legalOptions(start).find(({ kind, label }) => kind === 'feature' && label.startsWith('Magic Missile'));
  const [{ does }] = applyOption(start, free).events.filter(({ type }) => type === 'action');
  assert.match(does, /^Magic Missile/);
});

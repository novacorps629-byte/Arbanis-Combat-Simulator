// The College of Dance (P53), from the sheet Allen checked against the 2024 Player's Handbook on 25
// December 2026. It isn't in the SRD. Each feature is also tested where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, createFight, legalOptions, viewOf } from '../../src/rules/fight.js';
import { content } from './arena.js';
import { duel, get, left, lost, only, take } from './duel.js';
import { hero } from './heroes.js';

const dancer = (level) => hero('bard', level, { wanted: ['college-of-dance', 'vicious-mockery'], name: `dancer-${level}` });
const plain = (level) => hero('bard', level, { wanted: ['college-of-lore', 'vicious-mockery'], name: `dance-lore-${level}` });
const bare = (copy, me) => { for (const item of copy.characters[me].state.inventory) item.equipped = false; };
const fist = (state, id) => viewOf(state, id).attacks.find(({ name }) => name === 'Unarmed Strike');

test('Dazzling Footwork: AC and Unarmed Strikes without armor', () => {
  const me = dancer(5);
  const state = duel([`${me} C3`], ['ogre D3'], { change: (copy) => bare(copy, me) });
  const { modifiers: { dex, cha }, armor_class: ac } = viewOf(state, me);
  assert.equal(ac, 10 + dex + cha);
  const { damage_parts: [part], damage_type: type } = fist(state, me);
  assert.deepEqual([part.dice, part.bonus, type], ['1d8', dex, 'bludgeoning']);
  const other = duel([`${plain(5)} C3`], ['ogre D3'], { change: (copy) => bare(copy, plain(5)) });
  assert.notEqual(fist(other, plain(5)).damage_parts[0].dice, '1d8');
  assert.equal(viewOf(other, plain(5)).armor_class, 10 + dex);
});

test('Dazzling Footwork: an Unarmed Strike comes with Bardic Inspiration', () => {
  const me = dancer(5);
  const go = (who) => take(duel([`${who} C3`, 'guard C2'], ['ogre D3'], { change: (copy) => bare(copy, who) }), 'feature:bard:bardic-inspiration:guard').state;
  const strikes = (state) => legalOptions(state).filter(({ id }) => id.startsWith('attack:Unarmed Strike:granted'));
  const state = go(me);
  assert.equal(strikes(state).length, 1);
  const done = take(state, strikes(state)[0], { dice: [[20, 18], [8, 5]] });
  assert.equal(lost(state, done, 'ogre'), 5 + viewOf(state, me).modifiers.dex);
  assert.equal(strikes(done.state).length, 0);
  assert.equal(get(done.state, me).used.action, false);
  assert.equal(strikes(go(plain(5))).length, 0);
});

test('Tandem Footwork: one roll of its die on the Initiative of everyone near', () => {
  const me = dancer(6);
  const roll = (answer) => {
    let state = createFight({
      id: 'tandem', map: 'open-field-20x12',
      sides: [{ name: 'left', members: [{ use: me, at: 'C3' }, { use: 'guard', at: 'D3' }, { use: 'bandit', at: 'S3' }] }, { name: 'right', members: [{ use: 'ogre', at: 'K3' }] }],
    }, content, 5);
    const events = [...state.opening];
    let asked = 0;
    while (state.encounter.pending) {
      const done = applyOption(state, legalOptions(state).find(({ id }) => id.startsWith(answer)));
      events.push(...done.events);
      state = done.state;
      asked += 1;
    }
    assert.equal(asked, 1);
    // What each has besides the d20.
    const more = Object.fromEntries(only(events, 'initiative').map(({ who, d20, total }) => [who, total - d20]));
    return { left: left(state, me, 'bardic-inspiration'), more };
  };
  const [without, danced] = [roll('decline'), roll('use')];
  const more = danced.more[me] - without.more[me];
  assert.ok(more >= 1 && more <= 8, String(more));
  assert.equal(danced.more.guard - without.more.guard, more);
  assert.equal(danced.more.bandit, without.more.bandit, 'too far away');
  assert.equal(danced.more.ogre, without.more.ogre);
  assert.equal(without.left - danced.left, 1);
});

test('Inspiring Movement: away from an enemy that ends its turn beside it, with a friend', () => {
  const me = dancer(6);
  const before = duel([`${me} C3`, 'guard D2'], ['ogre D3'], { turn: 'ogre', change: (copy) => bare(copy, me) });
  const uses = left(before, me, 'bardic-inspiration');
  const done = take(before, 'end-turn', { answers: { 'Inspiring Movement': 'guard', 'to G3': 'G3', 'to A3': 'A3' } });
  assert.equal(left(done.state, me, 'bardic-inspiration'), uses - 1);
  assert.equal(get(done.state, me).position.x, 0);
  assert.equal(get(done.state, 'guard').position.x, 6);
  // Their turns have started since, or not: the Reaction is back only for whoever's turn it is.
  assert.equal(get(done.state, 'guard').used.reaction, true);
  assert.equal(done.asked.some((text) => text.includes('opportunity')), false);
  const away = take(duel([`${me} C3`], ['ogre E3'], { turn: 'ogre' }), 'end-turn');
  assert.equal(away.asked.length, 0, 'not beside it');
});

test('Leading Evasion: no damage on a success and half on a failure, for a friend beside it too', () => {
  const breathe = (level, change = () => {}) => {
    const me = dancer(level);
    const start = duel([`${me} C3`, 'guard C4', 'knight C7'], ['adult-red-dragon H3'], { turn: 'adult-red-dragon', change: (copy, find) => {
      for (const id of ['guard', 'knight']) { find(id).hp = 500; find(id).max_hp = 500; }
      copy.characters[me].state.hp.current = 80;
      change(copy, find);
    } });
    const option = legalOptions(start).find(({ id }) => id.includes('Breath'));
    const done = take(start, option, { change: { area: { toward: { x: 2, y: 3 } } } });
    return Object.fromEntries([['me', me], ['guard', 'guard'], ['knight', 'knight']].map(([name, id]) => [name, lost(start, done, id)]));
  };
  // The same dice for both, so that only the feature makes a difference.
  const [without, evades] = [breathe(13), breathe(14)];
  assert.ok(without.guard > 0 && without.knight > 0, JSON.stringify(without));
  assert.ok(evades.guard <= Math.ceil(without.guard / 2), JSON.stringify([without, evades]));
  assert.ok(evades.me <= without.me / 2 + 1);
  assert.equal(evades.knight, without.knight, 'more than 5 feet away');
  const stunned = breathe(14, (copy, find) => { copy.characters[dancer(14)].state.conditions.push('incapacitated'); });
  assert.equal(stunned.guard, without.guard, 'not while it is Incapacitated');
});

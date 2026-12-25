// The tactics of Allen's own characters at higher levels (P35): when the witch uses a charm, what the
// spells outside the SRD are used for, and whole fights at several levels.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions } from '../../src/rules/fight.js';
import { decide } from '../../src/ai/decide.js';
import { onTurnOf, withDice } from '../rules/arena.js';
import { hero } from '../rules/heroes.js';
import { playOut, scene } from './tactics.js';

const steady = { aggression: 0.6, cunning: 0.6, spending: 0.6 };
const keeper = (charm) => hero('witch', 17, { wanted: [charm, 'evil-eye'], name: `ai-${charm}` });
const placed = (left, right, on, change = () => {}, profiles = [steady, steady]) => {
  const made = scene(left, right, { profiles });
  made.state = onTurnOf(made.state, on, (copy, get) => {
    for (const { state } of Object.values(copy.characters)) Object.assign(state, { heroic_inspiration: false, foretold: [] });
    if (get('crann')) get('crann').position = { x: 0, y: 11 };
    change(copy, get);
  }, made.from);
  return made;
};
/** What she answers when she is asked about this charm, once the attack is made. */
const answers = (made, name, target, face, charm) => {
  let { state } = applyOption(withDice(made.state, [20, face]), legalOptions(made.state).find((o) => o.kind === 'attack' && o.action.attack === name && o.target === target));
  while (state.encounter.pending) {
    const option = decide(state, made.profiles, 'fast');
    if (state.encounter.pending.about?.feature?.startsWith(charm)) return option.id;
    // No to everything else, so that this charm's own moment comes.
    ({ state } = applyOption(state, legalOptions(state).at(-1)));
  }
  return 'not asked';
};

test("she stops a giant's blow with a Puppet Thread", () => {
  const me = keeper('puppet-thread');
  assert.match(answers(placed([`${me} C5`], ['fire-giant D5'], 'fire-giant'), 'Flame Sword', me, 19, 'Puppet Thread'), /^use:/);
});

test('a Straw Double is for a blow that would hurt her badly', () => {
  const me = keeper('straw-double');
  const low = (copy) => { copy.characters[me].state.hp.current = 20; };
  assert.match(answers(placed([`${me} C5`], ['fire-giant D5'], 'fire-giant', low), 'Flame Sword', me, 19, 'Straw Double'), /^use:/);
  assert.equal(answers(placed([`${me} C5`], ['bandit D5'], 'bandit'), 'Scimitar', me, 19, 'Straw Double'), 'decline');
});

test('a Corn Dolly is for damage that would take a friend down', () => {
  const me = keeper('corn-dolly');
  const hurt = (hp) => (copy) => { copy.characters.fighter.state.hp.current = hp; };
  const made = (hp) => placed([`${me} C5`, 'fighter E5'], ['ogre F5'], 'ogre', hurt(hp));
  assert.match(answers(made(5), 'Greatclub', 'fighter', 19, 'Corn Dolly'), /^use:/);
});

test('in the form of a Shapechange she keeps up her Concentration on it', () => {
  for (const level of [17, 20]) {
    const me = hero('witch', level, { name: `ai-witch-${level}` });
    const made = placed([`${me} C5`], ['fire-giant I5', 'ogre I9'], me);
    const { state } = applyOption(made.state, (() => {
      const option = structuredClone(legalOptions(made.state).find(({ action }) => action.spell === 'shapechange'));
      option.action.form = 'purple-worm';
      return option;
    })());
    let now = state;
    const taken = [];
    while (now.encounter.turn === state.encounter.turn && !now.over && taken.length < 20) {
      const option = decide(now, made.profiles, 'fast');
      taken.push(option.id);
      ({ state: now } = applyOption(now, option));
    }
    assert.equal(now.characters[me].state.concentration, 'Shapechange', taken.join(', '));
  }
});

/** Whole fights: they end, every die is explained, and what was used of the lists. */
const plays = (left, right, seed) => {
  const { events, state } = playOut(scene(left, right, { profiles: [steady, steady], seed }), undefined, 'fast');
  assert.ok(state.over);
  assert.deepEqual(events.filter(({ type }) => type === 'unexplained-dice'), []);
  return events;
};
const used = (events, name) => events.some((event) => JSON.stringify(event).includes(name));

test('a witch fights at every tier, with her curses and charms', () => {
  let charms = 0;
  let curses = 0;
  for (const [level, foes] of [[5, ['ogre H5', 'bandit H7']], [9, ['ogre H5', 'ogre H8']], [13, ['ettin H5', 'ogre H8']], [17, ['fire-giant I5']], [20, ['fire-giant I5', 'ogre I9']]]) {
    const me = hero('witch', level, { name: `ai-witch-${level}` });
    const events = plays([`${me} C5`, 'fighter D5'], foes, level);
    curses += Number(events.some(({ type, resource }) => type === 'resource' && resource === 'uses:witch:curse-points'));
    charms += Number(events.some(({ type, resource }) => type === 'resource' && resource === 'uses:witch:charm-charges'));
  }
  // In the form of a Shapechange she has no curses.
  assert.ok(curses >= 3, `curses in ${curses} fights of 5`);
  assert.ok(charms >= 3, `charms in ${charms} fights of 5`);
});

test("a War Domain cleric fights with War God's Blessing", () => {
  let blessed = 0;
  for (const level of [6, 9, 17]) {
    const me = hero('cleric', level, { name: `ai-war-${level}`, wanted: ['war-domain'] });
    const events = plays([`${me} C5`, 'fighter D5'], level > 9 ? ['fire-giant H5'] : ['ogre H5', 'ogre H8'], level);
    blessed += Number(used(events, 'uses:cleric:channel-divinity'));
  }
  assert.ok(blessed > 0);
});

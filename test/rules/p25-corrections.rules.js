// Corrections from Antigravity's review of changing shape, the Druid and the Ranger (P25). Each test
// names the SRD 5.2.1 page that settles it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moverOf } from '../../engine/dist/index.js';
import { applyOption, context, legalOptions, resourcesOf, viewOf, whyNot } from '../../src/rules/fight.js';
import { calmly, changed, content, endTurn, fight, onTurnOf, strike, withDice } from './arena.js';
import { hero, mage } from './heroes.js';

const only = (events, type) => events.filter((event) => event.type === type);
const at = (state, id) => state.encounter.combatants.find((c) => c.id === id);
const ids = (state) => legalOptions(state).map(({ id }) => id);
const find = (state, id) => {
  const found = legalOptions(state).find((o) => o.id === id);
  assert.ok(found, `${id} isn't an option. These are: ${ids(state).filter((x) => !x.startsWith('move:')).join(', ')}`);
  return found;
};
/** Takes an option. Whoever is asked something says yes, or no with `answer` 'no'. */
const take = (state, id, change = {}, answer = 'yes') => {
  const option = find(state, id);
  let done = applyOption(state, { ...option, action: { ...option.action, ...change } });
  while (done.state.asking.length || done.state.encounter.pending) {
    const next = applyOption(done.state, legalOptions(done.state).at(answer === 'yes' ? 0 : -1));
    done = { state: next.state, events: [...done.events, ...next.events] };
  }
  return done;
};
const FRESH = { used: { action: false, bonus_action: false, reaction: false }, moved: 0, attacks_left: 0, attacked_ids: [], riders_used: [], cast_this_turn: { slot: false, quickened: false, leveled: false } };
/** The next round, on this creature's turn, with nothing used yet. */
const later = (state, who, change = () => {}) => onTurnOf(state, who, (copy, get) => {
  copy.encounter.round += 1;
  Object.assign(get(who), structuredClone(FRESH));
  change(copy, get);
});
const start = (left, right, who, setup) => onTurnOf(fight(left, right, setup), who);
const burrow = (state, who) => moverOf(state.encounter, context(state), at(state, who), { extra: 0 }).budgets.burrow ?? 0;
const modeOf = (events) => { const [{ mode, how }] = only(events, 'attack'); return mode ?? how; };

/** A Druid who knows these forms. */
function druid(level, forms, options = {}) {
  const id = hero('druid', level, options);
  content.characters.set(id, { ...content.characters.get(id), forms });
  return id;
}
const hunter = (level, ...wanted) =>
  hero('ranger', level, { wanted: ['hunter', 'druidic-warrior', 'starry-wisp', 'longbow', 'shortsword', ...wanted], name: `wisp-${level}-${wanted.join('-')}` });
const MARK = 'feature:ranger:hunters-mark';

// --- changing shape: pp. 42, 153 and 187 ---------------------------------------------------------------

test('a form that burrows does so in Wild Shape and through Polymorph', () => {
  const who = druid(5, ['wolf', 'badger', 'rat', 'spider']);
  const state = start([`${who} C3`], ['zombie K9'], who);
  assert.equal(burrow(state, who), 0);
  assert.equal(burrow(take(state, 'shape:badger').state, who), 5);
  assert.equal(burrow(take(state, 'shape:wolf').state, who), 0);
  mage(9, 'polymorph');
  const cast = start(['mage C3', 'cleric D5'], ['ogre K3'], 'mage');
  assert.equal(burrow(take(cast, 'spell:polymorph:cleric', { form: 'badger' }).state, 'cleric'), 5);
});

test('a Druid can take the form it has again, for new Temporary Hit Points (page 42)', () => {
  const who = druid(5, ['wolf', 'rat', 'spider', 'riding-horse']);
  const { state: wolf } = take(start([`${who} C3`], ['zombie K9'], who), 'shape:wolf');
  const worn = later(wolf, who, (copy) => { copy.characters[who].state.hp.temp = 1; });
  const uses = (state) => resourcesOf(state, who)['uses:druid:wild-shape'].left;
  assert.equal(viewOf(worn, who).temp_hp, 1);
  const { state: again } = take(worn, 'shape:wolf');
  assert.equal(viewOf(again, who).temp_hp, 5);
  assert.equal(uses(again), uses(worn) - 1);
});

test("Polymorph replaces the target's own senses and features (page 153)", () => {
  mage(9, 'polymorph');
  const ranger = hunter(18);
  const state = start(['mage C3', `${ranger} D5`], ['ogre E5'], 'mage');
  const against = (from, name) => modeOf(strike(later(from, ranger, (copy, get) => { get('ogre').conditions.push('invisible'); }), name, 'ogre').events);
  // Feral Senses gives Blindsight, which a Wolf doesn't have.
  assert.notEqual(against(state, 'Shortsword'), 'disadvantage');
  assert.equal(against(take(state, `spell:polymorph:${ranger}`, { form: 'wolf' }).state, 'Bite'), 'disadvantage');
});

test('what a spell called has no Challenge Rating, so Polymorph makes only a Beast of 0 of it', () => {
  mage(9, 'giant-insect', 'polymorph');
  const refused = (form, changes) => {
    const { state: cast, events } = take(start(['mage C5'], ['zombie H5'], 'mage', { changes }), 'spell:giant-insect:wasp', { slot_level: 5 });
    const [{ who }] = only(events, 'arrives');
    const from = later(cast, 'mage');
    return whyNot(from, { action: { ...find(from, `spell:polymorph:${who}`).action, form } }).join();
  };
  assert.match(refused('tyrannosaurus-rex'), /Challenge Rating 8, more than/);
  assert.match(refused('wolf'), /more than/);
  assert.equal(refused('rat'), '');
  const byLevel = { 'polymorph.unrated': 'spell_level' };
  assert.equal(refused('wolf', byLevel), '');
  assert.match(refused('tyrannosaurus-rex', byLevel), /more than/);
});

test("a golem can't shape-shift, so Polymorph doesn't work on it (page 274)", () => {
  mage(9, 'polymorph');
  const state = start(['mage C3'], ['stone-golem H3', 'ogre H7'], 'mage');
  const { action } = find(state, 'spell:polymorph:ogre');
  assert.ok(!ids(state).some((id) => id.startsWith('spell:polymorph:stone-golem')));
  assert.match(whyNot(state, { action: { ...action, targets: ['stone-golem'], form: 'rat' } }).join(), /can't shape-shift/);
});

// --- the Druid: pp. 43, 46 and 135 -------------------------------------------------------------------------

test("Primal Strike is for the Druid's own turns, not for an Opportunity Attack (page 43)", () => {
  const who = druid(7, ['wolf', 'rat', 'spider', 'riding-horse'], { wanted: ['primal-strike'], name: 'primal-7' });
  const { state: wolf } = take(start([`${who} C5`], ['ogre D5'], who), 'shape:wolf');
  const primal = [{ rider: 'primal-strike', type: 'fire' }];
  const own = later(wolf, who);
  const bite = find(own, 'attack:Bite:ogre');
  assert.deepEqual(whyNot(own, { action: { ...bite.action, riders: primal } }), []);
  const leaves = withDice(later(wolf, 'ogre'), [20, 15]);
  const { state } = applyOption(leaves, find(leaves, 'move:H5'));
  const { events } = applyOption(state, find(state, 'opportunity:Bite'));
  const [{ parts }] = only(events, 'damage');
  assert.deepEqual(parts.map(({ type }) => type), ['piercing']);
});

test('Natural Recovery casts a Circle Spell when no spell slot is left (page 46)', () => {
  const who = hero('druid', 6, { wanted: ['circle-of-the-land', 'arid'], name: 'land-6' });
  const state = later(fight([`${who} C5`], ['ogre H5']), who, (copy) => { copy.characters[who].state.spell_slots_spent = [4, 3, 3, 0, 0, 0, 0, 0, 0]; });
  assert.ok(!ids(state).some((id) => id === 'spell:burning-hands'));
  const { events } = take(state, 'spell:burning-hands:recovery');
  assert.ok(events.length);
});

test("Giant Insect: Venomous Spew ends with the insect's next turn, Web Bolt stops, and a spider clings (page 136)", () => {
  mage(9, 'giant-insect');
  const called = (form, foes) => {
    const { state, events } = take(start(['mage C5'], foes, 'mage'), `spell:giant-insect:${form}`, { slot_level: 5 });
    return { state, who: only(events, 'arrives')[0].who };
  };
  const spider = called('spider', ['ogre K5']);
  const bolt = legalOptions(later(spider.state, spider.who)).find(({ kind, action, target }) => kind === 'attack' && /Web Bolt/.test(action.attack) && target === 'ogre');
  const { state: webbed } = calmly(withDice(later(spider.state, spider.who), [20, 19]), bolt);
  const walks = (state) => ids(later(state, 'ogre')).some((id) => id.startsWith('move:'));
  assert.ok(walks(spider.state));
  assert.ok(!walks(webbed));
  const centipede = called('centipede', ['ogre H5']);
  const near = later(centipede.state, centipede.who, (copy, get) => { get('ogre').position = { x: get(centipede.who).position.x + 2, y: get(centipede.who).position.y }; });
  const spew = legalOptions(near).find(({ id, target }) => /venomous-spew|Venomous Spew/i.test(id) && target === 'ogre');
  assert.ok(spew, ids(near).filter((id) => !id.startsWith('move:')).join());
  let { state } = calmly(withDice(near, [20, 1]), spew);
  const poisoned = () => viewOf(state, 'ogre').conditions.some((c) => (c.id ?? c) === 'poisoned');
  assert.ok(poisoned());
  // Around the table once, to the start of the insect's next turn.
  for (let i = 0; i < state.encounter.order.length; i++) {
    assert.ok(poisoned());
    state = endTurn(state).state;
  }
  assert.equal(state.encounter.order[state.encounter.turn], centipede.who);
  assert.ok(!poisoned());
});

// --- the Ranger: pp. 59 and 61 -----------------------------------------------------------------------------

test('Precise Hunter: Advantage with the attack roll of a spell too (page 59)', () => {
  const who = hunter(17);
  const { state } = take(start([`${who} C5`], ['ogre G5', 'ogre G8'], who), `${MARK}:ogre-1`);
  assert.equal(modeOf(take(later(state, who), 'spell:starry-wisp:ogre-1').events), 'advantage');
  assert.notEqual(modeOf(take(later(state, who), 'spell:starry-wisp:ogre-2').events), 'advantage');
});

test('Multiattack Defense counts the attack rolls of spells (page 61)', () => {
  mage(5, 'scorching-ray');
  const who = hunter(7, 'multiattack-defense');
  const rays = (...dice) => {
    const calm = later(fight([`${who} C5`], ['mage H5']), 'mage', (copy) => { for (const id in copy.characters) copy.characters[id].state.heroic_inspiration = false; });
    const state = withDice(calm, ...dice);
    const [option] = legalOptions(state).filter(({ id }) => id.startsWith('spell:scorching-ray'));
    return only(calmly(state, { ...option, action: { ...option.action, targets: [who, who, who] } }).events, 'attack').map(({ mode, how }) => mode ?? how);
  };
  const [first, ...others] = rays([20, 19]);
  assert.notEqual(first, 'disadvantage');
  assert.deepEqual(others, ['disadvantage', 'disadvantage']);
});

test("Superior Hunter's Prey: after the damage of a spell as well, and only after damage (page 61)", () => {
  const who = hunter(11);
  const { state: marked } = take(start([`${who} C5`], ['ogre G5', 'ogre G8'], who), `${MARK}:ogre-1`);
  const preyAfter = (state) => {
    const option = find(state, 'spell:starry-wisp:ogre-1');
    const { state: after } = applyOption(state, option);
    return ids(after).some((id) => id.startsWith('hunters-prey:'));
  };
  assert.ok(preyAfter(withDice(later(marked, who), [20, 18])));
  assert.ok(!preyAfter(withDice(later(marked, who), [20, 1])), 'a miss does no damage');
});

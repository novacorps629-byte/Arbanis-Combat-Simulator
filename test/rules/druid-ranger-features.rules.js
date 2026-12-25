// The later features of the Druid (SRD 5.2.1 page 43), the Circle of the Land (page 46), the Ranger
// (page 59) and the Hunter (page 61) do what the PDF says.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, createFight, legalOptions, observe, resourcesOf, viewOf } from '../../src/rules/fight.js';
import { afterFight, shortRest } from '../../src/rules/rest.js';
import { calmly, changed, content, endTurn, fight, onTurnOf, strike, withDice } from './arena.js';
import { hero } from './heroes.js';

const only = (events, type) => events.filter((event) => event.type === type);
const at = (state, id) => state.encounter.combatants.find((c) => c.id === id);
const ids = (state) => legalOptions(state).map(({ id }) => id);
const find = (state, id) => {
  const found = legalOptions(state).find((o) => o.id === id);
  assert.ok(found, `${id} isn't an option. These are: ${ids(state).filter((x) => !x.startsWith('move:')).join(', ')}`);
  return found;
};
const take = (state, id, change = {}) => {
  const option = find(state, id);
  return calmly(state, { ...option, action: { ...option.action, ...change } });
};
const FRESH = { used: { action: false, bonus_action: false, reaction: false }, moved: 0, attacks_left: 0, attacked_ids: [], riders_used: [], cast_this_turn: { slot: false, quickened: false, leveled: false } };
/** The next round, on this creature's turn, with nothing used yet. */
const later = (state, who, change = () => {}) => onTurnOf(state, who, (copy, get) => {
  copy.encounter.round += 1;
  Object.assign(get(who), structuredClone(FRESH));
  change(copy, get);
});
const start = (left, right, who) => onTurnOf(fight(left, right), who);
const left = (state, who, key) => resourcesOf(state, who)[key].left;
/** The state with some of what a character has already used. */
const spent = (state, who, { uses = {}, slots = {} }) => changed(state, (copy) => {
  const now = copy.characters[who].state;
  Object.assign(now.uses_spent, uses);
  now.spell_slots_spent = Array.from({ length: 9 }, (_, i) => slots[i + 1] ?? now.spell_slots_spent[i] ?? 0);
});

const LAND = { wanted: ['circle-of-the-land', 'arid', 'potent-spellcasting'] };
const land = (level) => hero('druid', level, LAND);
const hunter = (level, prey, tactic = 'escape-the-horde') =>
  hero('ranger', level, { wanted: ['hunter', prey, tactic, 'archery', 'longbow', 'shortsword'], name: `hunter-${level}-${prey}-${tactic}` });
const MARK = 'feature:ranger:hunters-mark';
const WILD = 'uses:druid:wild-shape';

test('Wild Resurgence: a spell slot for Wild Shape when none is left, once a turn, and a use for a level 1 slot', () => {
  const who = land(5);
  const state = start([`${who} C5`], ['ogre H5'], who);
  assert.ok(!ids(state).some((id) => id.startsWith('feature:druid:wild-resurgence:')), 'only "if you have no uses of Wild Shape left"');
  const { max } = resourcesOf(state, who)[WILD];
  const { state: slot } = take(spent(state, who, { slots: { 1: 4 } }), 'feature:druid:wild-resurgence-slot:1');
  assert.equal(left(slot, who, 'spell_slot:1'), 1);
  assert.equal(left(slot, who, WILD), max - 1);
  assert.ok(!ids(slot).includes('feature:druid:wild-resurgence-slot:1'), 'until a Long Rest');
  const empty = spent(state, who, { uses: { 'druid:wild-shape': max } });
  assert.equal(left(empty, who, WILD), 0);
  const { state: back } = take(empty, 'feature:druid:wild-resurgence:2');
  assert.equal(left(back, who, WILD), 1);
  assert.equal(left(back, who, 'spell_slot:2'), left(empty, who, 'spell_slot:2') - 1);
  assert.equal(at(back, who).used.action, false);
  assert.ok(!ids(spent(back, who, { uses: { 'druid:wild-shape': max } })).some((id) => id.startsWith('feature:druid:wild-resurgence:')), 'once on each turn');
});

test('Potent Spellcasting: from level 15 a Druid cantrip of 10 feet or more reaches 300 feet farther', () => {
  const range = (level) => observe(start([`${land(level)} A1`], ['ogre S11'], land(level)), 'left').can.find(({ id }) => id === 'spell:fire-bolt')?.does.range;
  assert.equal(range(15) - range(14), 300);
  // Fire Bolt isn't on the Druid's list, but Circle Spells "count as Druid spells for you" (page 42).
  const who = land(14);
  const state = start([`${who} A1`], ['ogre S11'], who);
  const [{ parts }] = only(take(withDice(state, [20, 19]), 'spell:fire-bolt:ogre').events, 'damage');
  const dice = parts[0].dice.flat().reduce((sum, die) => sum + (die.value ?? die), 0);
  assert.equal(parts[0].total ?? parts[0].amount, dice + viewOf(state, who).modifiers.wis);
});

test('Archdruid: a use of Wild Shape with Initiative, and uses traded for one slot', () => {
  const who = land(20);
  const state = start([`${who} C5`], ['ogre H5'], who);
  const { max } = resourcesOf(state, who)[WILD];
  assert.ok(!ids(state).includes('feature:druid:nature-magician:3'), 'each use adds two levels');
  const { state: traded } = take(spent(state, who, { slots: { 4: 1 } }), 'feature:druid:nature-magician:4');
  assert.equal(left(traded, who, WILD), max - 2);
  assert.equal(left(traded, who, 'spell_slot:4'), left(state, who, 'spell_slot:4'));
  assert.ok(!ids(traded).some((id) => id.startsWith('feature:druid:nature-magician')), 'until a Long Rest');
  // "Whenever you roll Initiative and have no uses of Wild Shape left, you regain one expended use of it."
  const setup = { id: 'test', map: 'open-field-20x12', sides: [{ name: 'left', members: [{ use: who, at: 'C3' }] }, { name: 'right', members: [{ use: 'ogre', at: 'M9' }] }] };
  const begin = (used) => createFight(setup, content, 1, {}, { [who]: { ...state.characters[who].state, uses_spent: { 'druid:wild-shape': used } } });
  assert.equal(left(begin(max), who, WILD), 1);
  assert.equal(left(begin(max - 1), who, WILD), 1, 'only when none is left');
});

test('Natural Recovery: a Circle Spell without a slot, and slots back in a Short Rest', () => {
  const who = land(6);
  const state = start([`${who} C5`], ['ogre H5'], who);
  const { state: cast } = take(state, 'spell:burning-hands:recovery');
  assert.equal(left(cast, who, 'spell_slot:1'), left(state, who, 'spell_slot:1'));
  assert.ok(!ids(later(cast, who)).some((id) => id.includes(':recovery')), 'once until a Long Rest');
  assert.ok(!ids(state).includes('spell:cure-wounds:recovery'), 'only Circle Spells');
  const tired = afterFight(spent(state, who, { slots: { 3: 1 } }), 'left');
  const { party, events } = shortRest(tired, content.catalog, 1);
  assert.equal(party[who].state.spell_slots_spent[2] ?? 0, 0, 'half of 6 is 3 levels');
  assert.ok(events.some(({ does }) => does === 'Natural Recovery'));
});

test("Nature's Ward: Immunity to the Poisoned condition and Resistance by the land", () => {
  const { defenses, condition_immunities: immune } = viewOf(start([`${land(10)} C5`], ['ogre H5'], land(10)), land(10));
  assert.ok(immune.includes('poisoned'));
  assert.ok(defenses.resistances.includes('fire'));
});

test("Nature's Sanctuary: Half Cover and the land's Resistance in the Cube, which can be moved", () => {
  const who = land(14);
  const state = start([`${who} C5`, 'fighter D5'], ['ogre E5', 'bandit P5'], who);
  const { state: safe } = take(state, 'feature:druid:natures-sanctuary');
  assert.equal(left(safe, who, WILD), left(state, who, WILD) - 1);
  const hit = strike(withDice(later(safe, 'ogre'), [20, 15]), 'Greatclub', 'fighter').events;
  const plain = strike(withDice(later(state, 'ogre'), [20, 15]), 'Greatclub', 'fighter').events;
  assert.equal(only(hit, 'attack')[0].ac, only(plain, 'attack')[0].ac + 2);
  assert.ok(viewOf(safe, 'fighter').defenses.resistances.includes('fire'));
  const apart = changed(safe, (copy, get) => { get(who).position = { x: 14, y: 8 }; get('fighter').position = { x: 15, y: 8 }; });
  assert.ok(!viewOf(apart, 'fighter').defenses.resistances.includes('fire'));
  const option = legalOptions(later(apart, who)).find(({ action }) => action.type === 'move_zone');
  assert.equal(option.cost, 'bonus_action');
  const { state: moved } = calmly(later(apart, who), option);
  assert.ok(viewOf(moved, 'fighter').defenses.resistances.includes('fire'));
});

test('Tireless: Temporary Hit Points of 1d8 plus Wisdom, and one level of Exhaustion less after a Short Rest', () => {
  const who = hunter(10, 'horde-breaker');
  const state = start([`${who} C5`], ['ogre H5'], who);
  const { state: tough } = take(withDice(state, [8, 5]), 'feature:ranger:tireless');
  assert.equal(viewOf(tough, who).temp_hp, 5 + viewOf(state, who).modifiers.wis);
  assert.equal(at(tough, who).used.action, true);
  const tired = afterFight(changed(state, (copy) => { copy.characters[who].state.exhaustion = 2; }), 'left');
  assert.equal(shortRest(tired, content.catalog, 1).party[who].state.exhaustion, 1);
});

test("Relentless Hunter: damage can't break Concentration on Hunter's Mark", () => {
  const broken = (level) => {
    const who = hunter(level, 'horde-breaker');
    const { state } = take(start([`${who} C5`], ['ogre D5'], who), `${MARK}:ogre`);
    const uninspired = later(state, 'ogre', (copy) => { copy.characters[who].state.heroic_inspiration = false; });
    return only(strike(withDice(uninspired, [20, 19], [8, 8], [8, 8], [20, 1]), 'Greatclub', who).events, 'save').length;
  };
  assert.equal(broken(12), 1);
  assert.equal(broken(13), 0);
});

test("Nature's Veil: Invisible as a Bonus Action until the end of the next turn", () => {
  const who = hunter(14, 'horde-breaker');
  const state = start([`${who} C5`], ['ogre D5'], who);
  let { state: veiled } = take(state, 'feature:ranger:natures-veil');
  assert.ok(viewOf(veiled, who).conditions.includes('invisible'));
  assert.equal(at(veiled, who).used.bonus_action, true);
  const back = () => { do ({ state: veiled } = calmly(veiled, find(veiled, 'end-turn'))); while (veiled.encounter.combatants[veiled.encounter.turn]?.id !== who); };
  back();
  assert.ok(viewOf(veiled, who).conditions.includes('invisible'));
  ({ state: veiled } = calmly(veiled, find(veiled, 'end-turn')));
  assert.ok(!viewOf(veiled, who).conditions.includes('invisible'));
});

test('Precise Hunter and Foe Slayer: Advantage against the marked creature, and a d10', () => {
  const who = hunter(20, 'horde-breaker');
  const state = start([`${who} C5`], ['ogre D5', 'ogre B6'], who);
  const { state: marked } = take(state, `${MARK}:ogre-1`);
  const { events } = strike(withDice(later(marked, who), [20, 15], [20, 14]), 'Shortsword', 'ogre-1');
  const [on] = only(events, 'attack');
  assert.equal(on.mode ?? on.how, 'advantage');
  const other = only(strike(later(marked, who), 'Shortsword', 'ogre-2').events, 'attack')[0];
  assert.notEqual(other.mode ?? other.how, 'advantage');
  assert.ok(JSON.stringify(only(events, 'damage')).includes('d10') || JSON.stringify(events).includes('"sides":10'), 'the die of the mark');
});

test('Feral Senses: Blindsight finds who is Invisible within 30 feet', () => {
  const mode = (level) => {
    const who = hunter(level, 'horde-breaker');
    const state = changed(start([`${who} C5`], ['ogre D5'], who), (copy, get) => { get('ogre').conditions.push('invisible'); });
    const [e] = only(strike(state, 'Shortsword', 'ogre').events, 'attack');
    return e.mode ?? e.how;
  };
  assert.equal(mode(17), 'disadvantage');
  assert.notEqual(mode(18), 'disadvantage');
});

test("Hunter's Lore: the Immunities, Resistances and Vulnerabilities of the marked creature are known", () => {
  const who = hunter(3, 'horde-breaker');
  const state = start([`${who} C5`], ['skeleton F5'], who);
  const seen = (from, side = 'left') => observe(from, side).creatures.find(({ id }) => id === 'skeleton');
  assert.ok(!seen(state).weakTo?.length);
  const { state: marked } = take(state, `${MARK}:skeleton`);
  assert.deepEqual(seen(marked).weakTo, ['bludgeoning']);
  assert.ok(seen(marked).shrugs.includes('poison'));
  assert.ok(seen(marked).immuneTo.includes('poisoned'));
});

test('Horde Breaker: once a turn, another attack with the same weapon on someone beside the first target', () => {
  const who = hunter(3, 'horde-breaker');
  const state = start([`${who} C5`], ['ogre D5', 'ogre D7', 'ogre H5'], who);
  assert.ok(!ids(state).some((id) => id.includes(':horde')));
  const { state: after } = calmly(state, legalOptions(state).find(({ id }) => id === 'attack:Longbow:ogre-1'));
  const extra = legalOptions(after).filter(({ id }) => id.includes(':horde'));
  assert.deepEqual(extra.map(({ target, cost }) => [target, cost]), [['ogre-2', 'free']], 'not the same one, nor one farther from it');
  const { state: done, events } = calmly(after, extra[0]);
  assert.equal(only(events, 'attack').length, 1);
  assert.ok(!ids(done).some((id) => id.includes(':horde')));
});

test('Defensive Tactics: Escape the Horde and Multiattack Defense', () => {
  const nimble = hunter(7, 'horde-breaker');
  const { state, asked } = (() => {
    const from = start([`${nimble} C5`], ['ogre D5'], nimble);
    const done = applyOption(from, find(from, 'move:C8'));
    return { state: done.state, asked: legalOptions(done.state) };
  })();
  const [blow] = only(applyOption(state, asked[0]).events, 'attack');
  assert.equal(blow.mode ?? blow.how, 'disadvantage');
  const steady = hunter(7, 'horde-breaker', 'multiattack-defense');
  const from = start([`${steady} C5`], ['brown-bear D5'], 'brown-bear');
  const name = viewOf(from, 'brown-bear').attacks[0].name;
  const first = strike(withDice(from, [20, 19]), name, steady);
  assert.equal(only(first.events, 'attack')[0].hit, true);
  const calm = calmly(from, { ...find(from, `attack:${name}:${steady}`) });
  assert.ok(calm.state);
  let { state: next } = first;
  while (next.asking.length) next = applyOption(next, legalOptions(next).at(-1)).state;
  const second = legalOptions(next).find(({ kind, target }) => kind === 'attack' && target === steady);
  const [again] = only(calmly(next, second).events, 'attack');
  assert.equal(again.mode ?? again.how, 'disadvantage');
});

test("Superior Hunter's Prey: the mark's extra damage once a turn to another creature within 30 feet", () => {
  const who = hunter(11, 'colossus-slayer');
  const state = start([`${who} C5`], ['ogre D5', 'ogre F6', 'ogre P5'], who);
  const { state: marked } = take(state, `${MARK}:ogre-1`);
  let done = strike(withDice(later(marked, who), [20, 15]), 'Shortsword', 'ogre-1');
  const events = [...done.events];
  const asked = legalOptions(done.state);
  assert.deepEqual(asked.filter(({ target }) => target).map(({ target }) => target), ['ogre-2'], 'the third is too far away');
  done = applyOption(done.state, asked.find(({ target }) => target === 'ogre-2'));
  assert.ok(only(done.events, 'damage').length || only(events, 'damage').length);
  assert.ok(at(done.state, 'ogre-2').hp < at(state, 'ogre-2').hp);
});

test("Superior Hunter's Defense: a Reaction halves the damage, and more of that type this turn", () => {
  const who = hunter(15, 'horde-breaker');
  const state = start([`${who} C5`], ['ogre D5'], 'ogre');
  const hurt = (answer) => {
    let done = strike(withDice(state, [20, 19], [8, 6], [8, 6]), 'Greatclub', who);
    while (done.state.asking.length || done.state.encounter.pending) {
      const options = legalOptions(done.state);
      done = applyOption(done.state, answer ? options.find(({ id }) => /yes|defen[sc]e|accept/i.test(id)) ?? options[0] : options.at(-1));
    }
    return { lost: viewOf(state, who).hp - viewOf(done.state, who).hp, state: done.state };
  };
  const full = hurt(false);
  const half = hurt(true);
  assert.equal(half.lost, Math.floor(full.lost / 2));
  assert.equal(at(half.state, who).used.reaction, true);
});

test("Druidic Warrior: a Ranger's Druid cantrips use Wisdom", () => {
  const who = hero('ranger', 5, { wanted: ['druidic-warrior', 'starry-wisp', 'hunter'], name: 'druidic-ranger' });
  const state = start([`${who} C5`], ['ogre H5'], who);
  const [line] = viewOf(state, who).spellcasting;
  const { events } = take(withDice(state, [20, 12]), 'spell:starry-wisp:ogre');
  assert.equal(only(events, 'attack')[0].total, 12 + line.attack_bonus);
  assert.equal(line.ability, 'wis');
});

test('Wild Companion: a familiar for a use of Wild Shape, which can Help but not attack', () => {
  const who = land(3);
  const state = start([`${who} C5`, 'fighter D5'], ['ogre H5'], who);
  const { state: with_, events } = take(state, 'feature:druid:wild-companion:owl');
  const owl = with_.encounter.combatants.find(({ summon }) => summon);
  assert.equal(only(events, 'arrives')[0].who, owl.id);
  assert.ok(owl.position && owl.side === 'left');
  assert.equal(left(with_, who, WILD), left(state, who, WILD) - 1);
  assert.equal(at(with_, who).used.action, true);
  assert.equal(observe(with_, 'left').creatures.find(({ id }) => id === owl.id).kind, 'fey');
  const options = legalOptions(later(with_, owl.id, (_, get) => { get(owl.id).position = { x: 6, y: 4 }; }));
  assert.ok(options.some(({ action }) => action.type === 'help'));
  assert.ok(!options.some(({ kind }) => kind === 'attack'));
  assert.ok(!ids(later(with_, who)).some((id) => id.startsWith('feature:druid:wild-companion')), 'only one familiar');
  // It can also have come before the fight.
  const sides = [{ name: 'left', members: [{ use: who, at: 'C5', familiar: { form: 'owl', at: 'D4' } }] }, { name: 'right', members: [{ use: 'ogre', at: 'H5' }] }];
  const early = fight([], [], { sides });
  assert.equal(early.encounter.combatants.find(({ summon }) => summon).name.includes('Owl'), true);
  assert.equal(left(early, who, WILD), resourcesOf(early, who)[WILD].max);
});

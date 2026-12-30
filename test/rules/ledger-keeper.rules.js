// The Ledger-Keeper Patron, Allen's own Warlock subclass, from the outline as saved on 29 December
// 2026. Every feature is tested, also where it must not work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closeBooks, isOver, legalOptions, viewOf } from '../../src/rules/fight.js';
import { afterFight, shortRest } from '../../src/rules/rest.js';
import { readableLog } from '../../src/log/readable.js';
import { changed, content } from './arena.js';
import { caster } from './casters.js';
import { duel, get, has, hp, left, lost, only, sheet, take } from './duel.js';
import { hero } from './heroes.js';

const keeper = (level) => hero('warlock', level, {
  wanted: ['ledger-keeper-patron', 'eldritch-blast', 'poison-spray', 'hex', 'hellish-rebuke', 'hold-person', 'counterspell', 'fly', 'armor-of-agathys'], name: `ledger-${level}`,
});
const friend = hero('fighter', 5, { name: 'ledger-friend', wanted: ['defense', 'champion'] });
content.characters.set('ledger-foe', caster('Ledger Foe', 'wizard', 9, ['fire-bolt', 'fireball', 'hold-person', 'counterspell']));

const BLOW = 'use A Blow';
const WORD = 'use A Word';
const REPRIEVE = 'use A Reprieve';
const SETTLE = 'feature:warlock:settle-up';
const WITH_SLOT = 'feature:warlock:settle-up-with-slot';
const SELL = 'feature:warlock:sell-the-debt:ogre';
const OPEN = 'feature:warlock:open-account';
const CLOSE = 'feature:warlock:close-account';
const BLAST = 'spell:eldritch-blast:ogre';

const stateOf = (state, level) => state.characters[keeper(level)].state;
const loanOf = (state, level) => stateOf(state, level).debt?.loan;
const balanceOf = (state, level) => stateOf(state, level).debt?.balance;
const accountOf = (state, level) => get(state, keeper(level)).ledger?.account;
const slots = (state, level) => { const { slots: all, spent } = sheet(state, keeper(level)).play.pact_magic; return all - spent; };
const bonus = (state, level) => sheet(state, keeper(level)).proficiency_bonus;
const offers = (state, start) => legalOptions(state).some(({ id }) => id === start || id.startsWith(`${start}:`));
const asks = (done, text) => done.asked.filter((x) => x.includes(text));
const told = (done, text) => only(done.events, 'ledger').some(({ does }) => does.includes(text));

/** A fight where the warlock may owe something already. */
const field = (level, { debt, at = 'C5', foes = ['ogre G5'], friends = [], mine = {}, ledger, turn, change = () => {}, ...more } = {}) =>
  duel([`${keeper(level)} ${at}`, ...friends], foes, { turn, change: (copy, find) => {
    const { state } = copy.characters[keeper(level)];
    Object.assign(state, mine);
    if (debt) state.debt = debt;
    // The fight opened on its turn, so the Keeper has been there already.
    delete find(keeper(level)).ledger;
    if (ledger) find(keeper(level)).ledger = ledger;
    change(copy, find);
  }, ...more });
const owing = (kind, die, more = {}) => ({ loan: { kind, die, ...more } });
const called = (kind = 'blow', more = {}) => owing(kind, 6, { called: true, ...more });
/** On to the warlock's next turn: everyone else passes. */
const nextTurn = (state, level, how = {}) => {
  let now = take(state, 'end-turn', how);
  const events = [...now.events];
  const asked = [...now.asked];
  for (let i = 0; i < 10 && legalOptions(now.state)[0].who !== keeper(level); i++) {
    now = take(now.state, 'end-turn', how);
    events.push(...now.events);
    asked.push(...now.asked);
  }
  return { state: now.state, events, asked };
};
const withHp = (current) => ({ mine: { hp: { current, temp: 0 } } });

test('its spells and features come at their levels', () => {
  const always = (level) => sheet(field(level), keeper(level)).spells.filter((x) => x.always_prepared).map(({ id }) => id);
  const wanted = { 3: ['augury', 'command', 'locate-object', 'sanctuary'], 5: ['bestow-curse', 'speak-with-dead'], 7: ['death-ward', 'locate-creature'], 9: ['geas', 'legend-lore'] };
  for (const level of [3, 5, 7, 9]) {
    const has = always(level);
    for (const [from, spells] of Object.entries(wanted)) for (const id of spells) assert.equal(has.includes(id), level >= from, `${id} at ${level}`);
  }
  const keys = (level) => sheet(field(level), keeper(level)).actions.map(({ key }) => key.split(':')[1]);
  assert.ok(keys(3).includes('settle-up') && !keys(9).includes('sell-the-debt') && keys(10).includes('sell-the-debt'));
  assert.ok(!keys(13).includes('open-account') && keys(14).includes('open-account'));
  const rules = (level) => sheet(field(level), keeper(level)).rules;
  assert.ok(rules(3).includes('on_credit') && !rules(5).includes('stand_surety') && rules(6).includes('stand_surety'));
});

// --- A Blow --------------------------------------------------------------------------------------

test('A Blow: a miss hits, isn\'t a Critical Hit, and is owed at 1', () => {
  const start = field(3);
  const done = take(start, BLAST, { dice: [[20, 2], [10, 6]], answers: { [BLOW]: 'use' } });
  const [attack] = only(done.events, 'attack');
  assert.equal(attack.hit, true);
  assert.equal(attack.critical, undefined);
  assert.ok(lost(start, done, 'ogre') >= 6);
  assert.deepEqual(loanOf(done.state, 3), { kind: 'blow', die: 1 });
  assert.match(readableLog([...start.opening, ...done.events]), /borrows A Blow from the Ledger-Keeper: the die shows 1/);
  const no = take(start, BLAST, { dice: [[20, 2]] });
  assert.equal(asks(no, BLOW).length, 1);
  assert.equal(lost(start, no, 'ogre'), 0);
  assert.equal(loanOf(no.state, 3), undefined);
});

test('A Blow: with a weapon too, and never on a 1, on a hit, or with a loan open', () => {
  const near = field(3, { foes: ['ogre D5'] });
  const stab = take(near, 'attack:Dagger:ogre', { dice: [[20, 2], [4, 3]], answers: { [BLOW]: 'use' } });
  assert.ok(lost(near, stab, 'ogre') >= 3);
  assert.equal(loanOf(stab.state, 3).kind, 'blow');
  assert.equal(asks(take(field(3), BLAST, { dice: [[20, 1]] }), BLOW).length, 0, 'a 1');
  assert.equal(asks(take(field(3), BLAST, { dice: [[20, 19], [10, 6]] }), BLOW).length, 0, 'a hit');
  assert.equal(asks(take(field(3, { debt: owing('word', 2) }), BLAST, { dice: [[20, 2]] }), BLOW).length, 0, 'an open loan');
  assert.equal(asks(take(field(14, { debt: { balance: 3 } }), BLAST, { dice: [[20, 2], [20, 2], [20, 2]] }), BLOW).length, 0, 'a balance');
  // Two rays miss, and only one loan can be open.
  const both = take(field(5), BLAST, { dice: [[20, 2], [10, 6], [20, 2]], answers: { [BLOW]: 'use' } });
  assert.equal(asks(both, BLOW).length, 1);
  // The 1 of a roll with Advantage doesn't count when the other die does.
  const paralyzed = field(3, { foes: ['ogre D5'], change: (_, find) => { find('ogre').conditions = ['paralyzed']; } });
  const crit = take(paralyzed, 'attack:Dagger:ogre', { dice: [[20, 1], [20, 2], [4, 3]], answers: { [BLOW]: 'use' } });
  const [attack] = only(crit.events, 'attack');
  assert.equal(asks(crit, BLOW).length, 1);
  assert.deepEqual([attack.hit, attack.critical], [true, undefined], 'never a Critical Hit');
});

// --- A Word --------------------------------------------------------------------------------------

test('A Word: 1d10 on an ability check that fails, and owed even when it still fails', () => {
  const held = (level) => field(level, { foes: ['ogre D5'], change: (copy) => {
    copy.characters[keeper(level)].state.conditions = ['grappled'];
    copy.encounter.effects.push({ id: 'g1', target: keeper(level), condition: 'grappled', source: 'ogre', label: 'Grapple', concentration: false, ends: null, repeat_save: null, escape_dc: 14, ends_on: [] });
  } });
  const start = held(3);
  const good = take(start, 'action:escape', { dice: [[20, 9], [10, 9]], answers: { [WORD]: 'use' } });
  const [check] = only(good.events, 'check');
  assert.equal(check.success, true);
  assert.ok(check.mods.some(({ source, value }) => source === 'A Word' && value === 9));
  assert.deepEqual(loanOf(good.state, 3), { kind: 'word', die: 1 });
  assert.equal(has(good.state, keeper(3), 'grappled'), false);
  const bad = take(start, 'action:escape', { dice: [[20, 2], [10, 1]], answers: { [WORD]: 'use' } });
  assert.equal(only(bad.events, 'check')[0].success, false);
  assert.equal(loanOf(bad.state, 3).kind, 'word');
  assert.equal(asks(take(start, 'action:escape', { dice: [[20, 20]] }), WORD).length, 0, 'a success');
});

// --- A Spell -------------------------------------------------------------------------------------

const EMPTY = { pact_slots_spent: 2 };
const spent = (level, more = {}) => field(level, { ...more, mine: { ...EMPTY, ...more.mine } });

test('A Spell: without a slot left, at the level of the Pact slots, once in each Long Rest', () => {
  const start = spent(5);
  const option = legalOptions(start).find(({ id }) => id.startsWith('spell:hex:str:ogre'));
  assert.equal(option.action.loan, true);
  assert.equal(option.action.slot_level, 3);
  const done = take(start, option);
  assert.equal(slots(done.state, 5), 0);
  assert.deepEqual(loanOf(done.state, 5), { kind: 'spell', die: 3 });
  assert.equal(left(done.state, keeper(5), 'a-spell'), 0);
  assert.equal(get(done.state, keeper(5)).cast_this_turn.slot, true, 'it counts as expending a slot');
  assert.ok(!offers(done.state, 'spell:hold-person'), 'so no other spell with a slot this turn');
  const again = spent(5, { mine: { uses_spent: { 'warlock:a-spell': 1 } } });
  assert.ok(!offers(again, 'spell:hex'), 'once in each Long Rest');
});

test('A Spell: also with slots left, and then none is expended', () => {
  const start = field(5);
  const option = legalOptions(start).find(({ id }) => id.startsWith('spell:hex:str:ogre'));
  assert.equal(option.action.loan, undefined);
  assert.deepEqual(option.choose.loan, [false, true]);
  const lent = take(start, option, { change: { loan: true } });
  assert.equal(slots(lent.state, 5), 2);
  assert.equal(loanOf(lent.state, 5).kind, 'spell');
  const paid = take(start, option);
  assert.equal(slots(paid.state, 5), 1);
  assert.equal(loanOf(paid.state, 5), undefined);
  assert.throws(() => take(start, BLAST, { change: { loan: true } }), 'not for a cantrip');
  assert.throws(() => take(start, option, { change: { loan: true, slot_level: 1 } }), 'at no other level');
});

test('A Spell: not without the features of the patron, and owed when the spell is countered', () => {
  const other = hero('warlock', 5, { wanted: ['fiend-patron', 'hex'], name: 'no-ledger' });
  const plain = duel([`${other} C5`], ['ogre G5'], { change: (copy) => { copy.characters[other].state.pact_slots_spent = 2; } });
  assert.ok(!offers(plain, 'spell:hex'));
  const start = spent(5, { foes: ['ledger-foe G5'] });
  const done = take(start, 'spell:hold-person:ledger-foe', { dice: [[20, 1]], answers: { Counterspell: 'use' } });
  assert.ok(only(done.events, 'spell-stopped').length, 'it was countered');
  assert.equal(loanOf(done.state, 5).kind, 'spell');
  assert.equal(left(done.state, keeper(5), 'a-spell'), 0);
  assert.equal(slots(done.state, 5), 0);
});

test('A Spell: for a Reaction, and for a spell that is readied', () => {
  const hurt = spent(5, { foes: ['ogre D5'], turn: 'ogre' });
  const back = take(hurt, `attack:Greatclub:${keeper(5)}`, { dice: [[20, 18], [8, 1], [8, 1]], answers: { 'Hellish Rebuke': 'hellish-rebuke' } });
  assert.equal(loanOf(back.state, 5).kind, 'spell');
  assert.equal(slots(back.state, 5), 0);
  assert.ok(lost(hurt, back, 'ogre') > 0);
  const casts = spent(5, { foes: ['ledger-foe G5'], turn: 'ledger-foe' });
  const stops = take(casts, `spell:hold-person:${keeper(5)}`, { answers: { Counterspell: 'use' } });
  assert.equal(loanOf(stops.state, 5)?.kind, 'spell', 'Counterspell');
  const start = spent(5, { at: 'A5', foes: ['ogre K5'] });
  const held = legalOptions(start).find(({ id }) => id.startsWith('ready') && id.includes('hold-person'));
  const done = take(start, held);
  assert.equal(loanOf(done.state, 5).kind, 'spell');
  assert.equal(slots(done.state, 5), 0);
});

// --- interest and paying -------------------------------------------------------------------------

test('Interest: 1 more at the start of each of its turns, to 6', () => {
  let state = field(3, { debt: owing('blow', 3) });
  for (const die of [4, 5, 6, 6]) {
    ({ state } = nextTurn(state, 3));
    assert.equal(loanOf(state, 3).die, die);
  }
});

test('Settle Up: a Bonus Action, the die times the Proficiency Bonus, and not as damage', () => {
  const start = field(5, { debt: owing('blow', 4), mine: { hp: { current: 30, temp: 9 }, concentration: 'Hex' } });
  const done = take(start, SETTLE);
  assert.equal(hp(done.state, keeper(5)), 30 - 4 * bonus(start, 5));
  assert.equal(viewOf(done.state, keeper(5)).temp_hp, 9, 'Temporary Hit Points pay nothing');
  assert.equal(stateOf(done.state, 5).concentration, 'Hex');
  assert.equal(only(done.events, 'save').length, 0);
  assert.equal(loanOf(done.state, 5), undefined);
  assert.equal(get(done.state, keeper(5)).used.bonus_action, true);
  const slot = take(start, WITH_SLOT);
  assert.equal(hp(slot.state, keeper(5)), 30 - bonus(start, 5));
  assert.equal(slots(slot.state, 5), 1);
  assert.equal(only(done.events, 'hp').length, 1);
});

test('Settle Up: at least 1 Hit Point has to be left, counted after the slot', () => {
  assert.ok(!offers(field(5, { debt: owing('blow', 4), ...withHp(12) }), SETTLE), '12 for 12');
  assert.ok(offers(field(5, { debt: owing('blow', 4), ...withHp(13) }), SETTLE), '13 for 12');
  const low = field(5, { debt: owing('blow', 4), ...withHp(4) });
  assert.ok(offers(low, WITH_SLOT) && !offers(low, SETTLE));
  assert.equal(hp(take(low, WITH_SLOT).state, keeper(5)), 1);
  assert.ok(!offers(field(5, { debt: owing('blow', 4), mine: { hp: { current: 4, temp: 0 }, pact_slots_spent: 2 } }), WITH_SLOT));
  assert.ok(!offers(field(5), SETTLE), 'nothing owed');
  const free = take(field(5, { debt: owing('blow', 2) }), WITH_SLOT);
  assert.equal(loanOf(free.state, 5), undefined);
  assert.equal(hp(free.state, keeper(5)), hp(field(5), keeper(5)));
});

test('Settle Up: not on the turn it borrowed', () => {
  const start = field(3);
  const done = take(start, BLAST, { dice: [[20, 2], [10, 6]], answers: { [BLOW]: 'use' } });
  assert.ok(!offers(done.state, SETTLE));
  assert.ok(offers(nextTurn(done.state, 3).state, SETTLE));
});

// --- called in -----------------------------------------------------------------------------------

test('Called in: a loan that is open when the fight ends goes to 6, and is collected in the next', () => {
  const start = field(5, { debt: owing('blow', 2), foes: ['ogre D5'], change: (_, find) => { find('ogre').hp = 1; } });
  const done = take(start, 'attack:Dagger:ogre', { dice: [[20, 19], [4, 4]] });
  assert.ok(isOver(done.state).over);
  assert.deepEqual(loanOf(done.state, 5), { kind: 'blow', die: 6, called: true });
  assert.equal(done.events.at(-1).type, 'end');
  assert.deepEqual(afterFight(done.state, 'left')[keeper(5)].state.debt, { loan: { kind: 'blow', die: 6, called: true } });

  const next = nextTurn(field(5, { debt: called() }), 5);
  assert.equal(loanOf(next.state, 5), undefined);
  assert.equal(hp(next.state, keeper(5)), hp(field(5), keeper(5)) - 6 * bonus(next.state, 5));
  assert.equal(get(next.state, keeper(5)).used.bonus_action, false, 'without an action');
  const slot = nextTurn(field(5, { debt: called() }), 5, { answers: { 'Pact slot toward the price': 'use' } });
  assert.equal(hp(slot.state, keeper(5)), hp(field(5), keeper(5)) - 3 * bonus(slot.state, 5));
  assert.equal(slots(slot.state, 5), 1);
});

test('Called in: once in each fight, nothing when it can\'t be paid, and still to be settled', () => {
  const start = field(5, { debt: called(), mine: { hp: { current: 18, temp: 0 }, pact_slots_spent: 2 } });
  const first = nextTurn(start, 5);
  assert.ok(told(first, 'takes nothing'));
  assert.equal(hp(first.state, keeper(5)), 18);
  assert.equal(loanOf(first.state, 5).die, 6);
  const rich = changed(first.state, (copy) => { copy.characters[keeper(5)].state.hp.current = 30; });
  const second = nextTurn(rich, 5);
  assert.equal(hp(second.state, keeper(5)), 30, 'not a second time');
  assert.equal(hp(take(second.state, SETTLE).state, keeper(5)), 30 - 18);
  // A slot that it doesn't want to spend stays, and then nothing is taken.
  const refuses = nextTurn(field(5, { debt: called(), ...withHp(18) }), 5);
  assert.equal(hp(refuses.state, keeper(5)), 18);
  assert.equal(slots(refuses.state, 5), 2);
});

test('Between fights it is paid before the Short Rest, if it can be', () => {
  const party = afterFight(closed(field(5, { debt: owing('word', 1), mine: { hp: { current: 25, temp: 0 } } })), 'left');
  const { party: rested, events } = shortRest(party, content.catalog, 1);
  assert.equal(rested[keeper(5)].state.debt, undefined);
  const [paid] = only(events, 'hp').filter(({ change }) => change === 'paid');
  assert.deepEqual([paid.from, paid.to], [25, 16], 'with a slot, which comes back');
  assert.equal(rested[keeper(5)].state.pact_slots_spent, 0);
  const poor = afterFight(closed(field(5, { debt: owing('word', 1), ...withHp(5) })), 'left');
  assert.equal(shortRest(poor, content.catalog, 1).party[keeper(5)].state.debt.loan.die, 6, 'resting changes nothing');
});
function closed(state) {
  const now = changed(state, () => {});
  closeBooks(now);
  return now;
}

test('Death: the loan waits, and is called in when the borrower lives again', () => {
  const dead = field(5, { debt: owing('blow', 2), foes: ['ogre D5'], friends: [`${friend} H8`], turn: 'ogre', change: (copy) => { copy.characters[keeper(5)].state.hp.current = 1; } });
  const max = viewOf(dead, keeper(5)).max_hp;
  const killed = changed(take(dead, 'end-turn').state, (copy) => { Object.assign(copy.characters[keeper(5)].state, { dead: true, hp: { current: 0, temp: 0 } }); });
  assert.ok(max > 0);
  const waits = take(killed, 'end-turn');
  assert.equal(loanOf(waits.state, 5).waits, true);
  assert.equal(loanOf(waits.state, 5).die <= 3, true, 'no interest for the dead');
  const back = changed(waits.state, (copy) => { Object.assign(copy.characters[keeper(5)].state, { dead: false, hp: { current: 1, temp: 0 } }); });
  const lives = take(back, 'end-turn');
  assert.deepEqual(loanOf(lives.state, 5), { kind: 'blow', die: 6, called: true });
});

// --- Stand Surety --------------------------------------------------------------------------------

test('A Reprieve: a failed save of its own or a friend\'s within 60 feet becomes a success', () => {
  const caught = (level, more = {}) => field(level, { foes: ['ledger-foe H5'], friends: [`${friend} D5`], turn: 'ledger-foe', ...more });
  const start = caught(6);
  const done = take(start, `spell:hold-person:${friend}`, { dice: [[20, 1]], answers: { [REPRIEVE]: 'use' } });
  assert.equal(has(done.state, friend, 'paralyzed'), false);
  assert.deepEqual(loanOf(done.state, 6), { kind: 'reprieve', die: 4, saved: friend });
  assert.equal(get(done.state, keeper(6)).used.reaction, true);
  assert.equal(only(done.events, 'save')[0].turned, 'A Reprieve');
  const self = take(start, `spell:hold-person:${keeper(6)}`, { dice: [[20, 1]], answers: { [REPRIEVE]: 'use' } });
  assert.deepEqual(loanOf(self.state, 6), { kind: 'reprieve', die: 4 });
  assert.equal(has(self.state, keeper(6), 'paralyzed'), false);

  const asked = (state) => asks(take(state, `spell:hold-person:${friend}`, { dice: [[20, 1]] }), REPRIEVE).length;
  assert.equal(asked(start), 1);
  assert.equal(asked(caught(5)), 0, 'from level 6');
  assert.equal(asked(caught(6, { debt: owing('blow', 1) })), 0, 'one loan at a time');
  assert.equal(asked(caught(6, { change: (_, find) => { find(keeper(6)).used.reaction = true; } })), 0, 'a Reaction');
  assert.equal(asked(caught(6, { change: (copy) => { copy.characters[keeper(6)].state.conditions = ['blinded']; } })), 0, 'it has to see them');
  assert.equal(asked(caught(6, { map: 'open-field-20x12', at: 'A5', friends: [`${friend} N5`], foes: ['ledger-foe R5'] })), 0, '65 feet');
  assert.equal(asks(take(start, `spell:hold-person:${friend}`, { dice: [[20, 20]] }), REPRIEVE).length, 0, 'a success');
});

test('A Reprieve: once in each Short Rest, also with an open account', () => {
  const HOLD = `spell:hold-person:${friend}`;
  const caught = (level, more = {}) => field(level, { foes: ['ledger-foe H5'], friends: [`${friend} D5`], turn: 'ledger-foe', ...more });
  const asked = (state) => asks(take(state, HOLD, { dice: [[20, 1]] }), REPRIEVE).length;
  const once = take(caught(6), HOLD, { dice: [[20, 1]], answers: { [REPRIEVE]: 'use' } }).state;
  assert.equal(left(once, keeper(6), 'a-reprieve'), 0);
  const spentUse = { mine: { uses_spent: { 'warlock:a-reprieve': 1 } } };
  assert.equal(asked(caught(6, spentUse)), 0, 'the loan is paid, and it still can\'t');
  const on = caught(14, { ledger: account(0) });
  const open = take(on, HOLD, { dice: [[20, 1]], answers: { [REPRIEVE]: 'use' } }).state;
  assert.equal(accountOf(open, 14).total, 4);
  assert.equal(left(open, keeper(14), 'a-reprieve'), 0);
  assert.equal(asked(caught(14, { ledger: account(4), ...spentUse })), 0, 'with an account');
  // The other loans don't depend on it, and a Short Rest brings it back.
  assert.equal(asks(take(field(6, spentUse), BLAST, { dice: [[20, 2], [20, 2]] }), BLOW).length > 0, true);
  const party = afterFight(closed(field(6, spentUse)), 'left');
  const { party: rested } = shortRest(party, content.catalog, 1);
  assert.ok(!rested[keeper(6)].state.uses_spent['warlock:a-reprieve']);
});

test('A Reprieve: a Death Saving Throw is a saving throw too', () => {
  const start = field(6, { friends: [`${friend} D5`], change: (copy) => { Object.assign(copy.characters[friend].state, { hp: { current: 0, temp: 0 }, conditions: ['unconscious'] }); } });
  const done = take(start, 'end-turn', { dice: [[20, 4]], answers: { [REPRIEVE]: 'use' } });
  assert.equal(loanOf(done.state, 6).kind, 'reprieve');
  assert.equal(done.state.characters[friend].state.death_saves.successes, 1);
  assert.equal(done.state.characters[friend].state.death_saves.failures, 0);
});

test('Sharing the price: whoever was saved can pay a part, within 60 feet, and neither below 1', () => {
  const owed = (more = {}) => field(6, { friends: [`${friend} D5`], debt: owing('reprieve', 5, { saved: friend }), ...more });
  const start = owed();
  const alone = take(start, SETTLE);
  assert.equal(asks(alone, 'Sharing the price').length, 1);
  assert.deepEqual([lost(start, alone, keeper(6)), lost(start, alone, friend)], [15, 0]);
  const half = take(start, SETTLE, { answers: { 'Sharing the price': 'use:7' } });
  assert.deepEqual([lost(start, half, keeper(6)), lost(start, half, friend)], [8, 7]);
  const whole = take(start, SETTLE, { answers: { 'Sharing the price': 'use:15' } });
  assert.deepEqual([lost(start, whole, keeper(6)), lost(start, whole, friend)], [0, 15]);
  const poor = owed(withHp(10));
  assert.ok(offers(poor, SETTLE), 'together they can');
  const helped = take(poor, SETTLE, { answers: { 'Sharing the price': 'use:7' } });
  assert.deepEqual([hp(helped.state, keeper(6)), lost(poor, helped, friend)], [2, 7]);
  const refused = take(poor, SETTLE);
  assert.equal(hp(refused.state, keeper(6)), 10);
  assert.equal(loanOf(refused.state, 6).die, 5, 'nothing is paid and the loan stays');
  const far = owed({ ...withHp(10), map: 'open-field-20x12', at: 'A5', friends: [`${friend} N5`], foes: ['ogre R5'] });
  assert.ok(!offers(far, SETTLE), '65 feet away');
  const slot = take(start, WITH_SLOT, { answers: { 'Sharing the price': 'use:3' } });
  assert.deepEqual([lost(start, slot, keeper(6)), lost(start, slot, friend)], [3, 3], 'the slot counts first');
  const collected = nextTurn(owed({ debt: called('reprieve', { saved: friend }) }), 6, { answers: { 'Sharing the price': 'use:9' } });
  assert.equal(lost(start, collected, friend), 9, 'when the Keeper collects, too');
});

// --- Sell the Debt -------------------------------------------------------------------------------

test('Sell the Debt: Force damage for the full price on a failed save, and the loan closes', () => {
  const start = field(10, { debt: owing('blow', 5) });
  const done = take(start, SELL, { dice: [[20, 1]] });
  assert.equal(lost(start, done, 'ogre'), 5 * bonus(start, 10));
  assert.match(JSON.stringify(done.events), /"force"/);
  assert.equal(only(done.events, 'save')[0].ability, 'cha');
  assert.equal(only(done.events, 'save')[0].dc, sheet(start, keeper(10)).spellcasting[0].save_dc);
  assert.equal(loanOf(done.state, 10), undefined);
  assert.equal(hp(done.state, keeper(10)), hp(start, keeper(10)));
  assert.equal(left(done.state, keeper(10), 'sell-the-debt'), 0);
  assert.equal(get(done.state, keeper(10)).used.bonus_action, true);
  const saved = take(start, SELL, { dice: [[20, 20]] });
  assert.equal(lost(start, saved, 'ogre'), 0);
  assert.equal(loanOf(saved.state, 10).die, 6);
  assert.equal(left(saved.state, keeper(10), 'sell-the-debt'), 0);
});

test('Sell the Debt: also when it can\'t pay itself, and not at once, for a balance, to a friend or too far', () => {
  assert.ok(offers(field(10, { debt: called(), ...withHp(1) }), SELL));
  assert.ok(!offers(field(10), SELL), 'nothing owed');
  assert.ok(!offers(field(14, { debt: { balance: 10 } }), SELL), 'a balance');
  assert.ok(!offers(field(10, { debt: owing('blow', 1), ledger: { borrowed: `2:${keeper(10)}` } }), SELL), 'the turn it borrowed');
  assert.ok(!offers(field(10, { debt: owing('blow', 5), friends: [`${friend} D5`] }), `feature:warlock:sell-the-debt:${friend}`), 'a friend');
  const far = { debt: owing('blow', 5), map: 'open-field-20x12', at: 'A5' };
  assert.ok(offers(field(10, { ...far, foes: ['ogre M5'] }), SELL) && !offers(field(10, { ...far, foes: ['ogre N5'] }), SELL), '60 feet');
  assert.ok(!offers(field(10, { debt: owing('blow', 5), mine: { uses_spent: { 'warlock:sell-the-debt': 1 } } }), SELL), 'once');
});

// --- Open Account --------------------------------------------------------------------------------

const account = (total, turns = 5) => ({ collected: true, account: { total, left: turns } });

test('Open Account: a Bonus Action without a debt, once in each Long Rest', () => {
  const start = field(14);
  const done = take(start, OPEN);
  assert.deepEqual(accountOf(done.state, 14), { total: 0, left: 10 });
  assert.equal(get(done.state, keeper(14)).used.bonus_action, true);
  assert.equal(left(done.state, keeper(14), 'open-account'), 0);
  assert.ok(!offers(field(14, { debt: owing('blow', 2) }), OPEN), 'an open loan');
  assert.ok(!offers(field(14, { debt: { balance: 2 } }), OPEN), 'a balance');
  assert.ok(!offers(field(14, { mine: { uses_spent: { 'warlock:open-account': 1 } } }), OPEN));
});

test('Open Account: one loan on any turn, on one total that grows from the first loan on', () => {
  const open = take(field(14), OPEN);
  const still = nextTurn(open.state, 14);
  assert.deepEqual(accountOf(still.state, 14), { total: 0, left: 9 }, 'nothing owed, no interest');
  const blast = take(still.state, BLAST, { dice: [[20, 2], [10, 5], [20, 2], [20, 2]], answers: { [BLOW]: 'use' } });
  assert.equal(asks(blast, BLOW).length, 1, 'one on a turn');
  assert.equal(accountOf(blast.state, 14).total, 1);
  assert.equal(loanOf(blast.state, 14), undefined);
  const next = nextTurn(blast.state, 14);
  assert.equal(accountOf(next.state, 14).total, 2);
  assert.equal(accountOf(take(next.state, BLAST, { dice: [[20, 2], [10, 5]], answers: { [BLOW]: 'use' } }).state, 14).total, 3);
  assert.ok(!offers(next.state, SETTLE) && !offers(next.state, SELL), 'no early payment');
});

test('Open Account: A Spell again, without its normal use, and the credit limit', () => {
  const used = field(14, { ledger: account(0), mine: { pact_slots_spent: 3, uses_spent: { 'warlock:a-spell': 1 } } });
  const cast = take(used, 'spell:hex:str:ogre');
  assert.equal(accountOf(cast.state, 14).total, 3);
  const fresh = take(field(14, { ledger: account(0), mine: { pact_slots_spent: 3 } }), 'spell:hex:str:ogre');
  assert.equal(left(fresh.state, keeper(14), 'a-spell'), 1);
  const start = field(14);
  const most = Math.floor(viewOf(start, keeper(14)).max_hp / 2 / bonus(start, 14));
  const asked = (total) => asks(take(field(14, { ledger: account(total) }), BLAST, { dice: [[20, 2], [20, 2], [20, 2]] }), BLOW).length;
  assert.ok(asked(most - 1) > 0);
  assert.equal(asked(most), 0);
  // With 101 Hit Points and a Proficiency Bonus of 5, two of A Spell in a fight and not a third (D271).
  const spells = (total) => { const state = field(14, { ledger: account(total), mine: { pact_slots_spent: 3 } }); return [viewOf(state, keeper(14)).max_hp, offers(state, 'spell:hex:str:ogre')]; };
  assert.deepEqual([0, 4, 8].map(spells), [[101, true], [101, true], [101, false]]);
});

test('Closing the account: the price, with any number of slots, and it can take the last Hit Point', () => {
  const start = field(14, { ledger: account(7) });
  const each = bonus(start, 14);
  const plain = take(start, CLOSE);
  assert.equal(lost(start, plain, keeper(14)), 7 * each);
  assert.equal(get(plain.state, keeper(14)).used.bonus_action, false);
  assert.equal(accountOf(plain.state, 14), undefined);
  const two = take(start, CLOSE, { answers: { 'Pact slots toward the account': 'use:2' } });
  assert.equal(lost(start, two, keeper(14)), each);
  assert.equal(slots(two.state, 14), 1);

  const poor = field(14, { ledger: account(7), friends: [`${friend} D5`], mine: { hp: { current: 20, temp: 8 }, pact_slots_spent: 3 } });
  const down = take(poor, CLOSE);
  assert.equal(hp(down.state, keeper(14)), 0);
  assert.equal(balanceOf(down.state, 14), 7 * each - 20);
  const { dead, death_saves: saves } = stateOf(down.state, 14);
  assert.deepEqual([dead, saves.failures], [false, 0]);
  assert.ok(has(down.state, keeper(14), 'unconscious'));
  const exact = take(field(14, { ledger: account(4), friends: [`${friend} D5`], mine: { hp: { current: 4 * each, temp: 0 }, pact_slots_spent: 3 } }), CLOSE);
  assert.equal(hp(exact.state, keeper(14)), 0);
  assert.equal(balanceOf(exact.state, 14), undefined, 'all of it is paid');
});

test('The account closes after a minute, when it is Incapacitated and when the fight ends', () => {
  const minute = nextTurn(field(14, { ledger: account(3, 1) }), 14);
  assert.equal(accountOf(minute.state, 14), undefined);
  assert.ok(told(minute, 'the minute is over'));
  assert.equal(lost(field(14), minute, keeper(14)), 3 * bonus(minute.state, 14), 'before more interest');

  const stunned = field(14, { ledger: account(3), foes: ['ledger-foe G5'], turn: 'ledger-foe' });
  const held = take(stunned, `spell:hold-person:${keeper(14)}`, { dice: [[20, 1]] });
  assert.ok(has(held.state, keeper(14), 'paralyzed'));
  assert.equal(lost(stunned, held, keeper(14)), 3 * bonus(stunned, 14));

  const falls = field(14, { ledger: account(5), foes: ['ogre D5'], friends: [`${friend} H8`], turn: 'ogre', ...withHp(3) });
  const down = take(falls, `attack:Greatclub:${keeper(14)}`, { dice: [[20, 18], [8, 2], [8, 2]], answers: { 'Pact slots toward the account': 'use:1' } });
  assert.equal(hp(down.state, keeper(14)), 0);
  assert.equal(balanceOf(down.state, 14), 2 * bonus(falls, 14), 'at 0 Hit Points all of the rest is a balance');
  assert.equal(stateOf(down.state, 14).death_saves.failures, 0);

  const over = field(14, { ledger: account(2), foes: ['ogre D5'], change: (_, find) => { find('ogre').hp = 1; } });
  const won = take(over, 'attack:Dagger:ogre', { dice: [[20, 19], [4, 4]] });
  assert.ok(isOver(won.state).over);
  assert.equal(accountOf(won.state, 14), undefined);
  assert.ok(told(won, 'the fight is over'));
});

test('A balance: collected in full or not at all, paid in parts, and no loans meanwhile', () => {
  const start = field(14, { debt: { balance: 20 } });
  const next = nextTurn(start, 14);
  assert.equal(lost(start, next, keeper(14)), 20);
  assert.equal(balanceOf(next.state, 14), undefined);
  const none = { pact_slots_spent: 3 };
  const poor = nextTurn(field(14, { debt: { balance: 20 }, mine: { ...none, hp: { current: 20, temp: 0 } } }), 14);
  assert.equal(hp(poor.state, keeper(14)), 20);
  assert.equal(balanceOf(poor.state, 14), 20, 'no interest');
  const option = legalOptions(poor.state).find(({ id }) => id === SETTLE);
  assert.equal(option.action.amount, 19);
  const part = take(poor.state, option, { change: { amount: 5 } });
  assert.deepEqual([hp(part.state, keeper(14)), balanceOf(part.state, 14)], [15, 15]);
  assert.throws(() => take(poor.state, option, { change: { amount: 20 } }), 'never the last Hit Point');
  const slot = take(field(14, { debt: { balance: 20 } }), WITH_SLOT, { change: { amount: 1 } });
  assert.equal(balanceOf(slot.state, 14), 20 - 3 * bonus(start, 14) - 1);
});

test('Death Ward: closing an account that would take the last Hit Point leaves 1', () => {
  const start = field(14, { ledger: account(6), mine: { hp: { current: 10, temp: 0 }, pact_slots_spent: 3, lasting: [{ spell: 'death-ward', slot_level: 4 }] } });
  const done = take(start, CLOSE);
  assert.equal(hp(done.state, keeper(14)), 1);
  assert.equal(balanceOf(done.state, 14), 6 * bonus(start, 14) - 9);
  assert.equal(stateOf(done.state, 14).lasting.length, 0);
});

test('a Short Rest tells of no payment toward a balance when there is nothing to pay with', () => {
  const party = afterFight(closed(field(14, { debt: { balance: 15 }, mine: { hp: { current: 1, temp: 0 }, pact_slots_spent: 3 } })), 'left');
  const { party: rested, events } = shortRest(party, content.catalog, 1);
  assert.deepEqual(only(events, 'ledger'), []);
  assert.equal(rested[keeper(14)].state.debt.balance, 15);
});

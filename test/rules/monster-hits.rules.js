// What the hits and the saving throw effects of monsters bring besides damage (Build Plan, P31), for
// the coverage list. What should happen is read from the words of the SRD (said() in dummies.js) and
// not from our data. As in monsters.rules.js, every test tries each ability that names it as its proof.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { feetBetween, spaceOf, speedsOf } from '../../src/rules/movement.js';
import { withDiceIn } from './arena.js';
import { attackWith, away, change, conditionsOf, each, fight, find, from, hold, said, standing, taking, turnOf, untilTurnOf, uses, width } from './dummies.js';

const FILE = 'test/rules/monster-hits.rules.js';
const BIGGER = { medium: 'huge', large: 'huge', huge: 'vast', small: 'weak' };
const has = (state, id, names) => names.filter((name) => conditionsOf(state, id).includes(name));

/** The state on its turn, at the right distance and after the right charge for this attack. */
function ready({ id, ability }, who, { charged = true } = {}) {
  const { charge } = said(ability.text);
  const { reach, range } = ability.attack;
  const feet = reach ? 5 : Math.min(30, Number(range.split('/')[0]));
  const far = charge && charged ? charge : 0;
  const start = `${String.fromCharCode(65 + far / 5)}1`;
  const at = away(id, feet + far);
  return turnOf(fight([`${id} ${start}`], [`${who} ${at}`], { map: 'long-field' }), id, (_, get) => {
    const me = get(id);
    me.moved = 1000;
    if (far) me.run = Array.from({ length: far / 5 + 1 }, (__, x) => ({ x, y: 0 }));
  });
}
/** A 15 on the d20 always hits AC 5. `answer` is what everyone says who is asked something: yes. */
const hit = (made, who, options) => {
  const before = withDiceIn(from, ready(made, who, options), [20, 15], [20, 15]);
  const thrown = made.ability.attack.kind === 'melee_or_ranged' && !made.ability.attack.reach ? { thrown: true } : {};
  return { before, ...taking(before, attackWith(made.id, made.ability.name, who, thrown), (answers) => answers[0]) };
};
/** Uses an ability on someone beside it, whom it holds already when its text asks for that. */
const use = ({ key, id, ability }, who, more = () => {}) => {
  const { conditions = [] } = ability.save.targets ?? {};
  const before = standing(fight([`${id} A1`], [`${who} ${away(id, 5)}`]), id, (copy, get) => {
    if (ability.save.range === 0) get(who).position = { ...get(id).position };
    if (conditions.length) hold(copy, id, who, { conditions: [conditions[0]] });
    if (ability.sequence) get(id).daily_used = { ...get(id).daily_used, [ability.sequence.of]: ability.sequence.n - 1 };
    more(copy, get);
  });
  const option = uses(before, ability.name).at(-1);
  assert.ok(option, `${key} can't be used`);
  return { before, option, ...taking(before, option) };
};
const failed = (made) => (made.ability.attack ? hit(made, 'weak') : use(made, 'weak'));

test('a hit gives the conditions of the text to a creature that fits, and to none that is bigger or was not charged at', (t) => {
  each(t, FILE, (made) => {
    const { key, id, ability } = made;
    const { conditions, most, charge, escape } = said(ability.text);
    assert.ok(conditions.length, key);
    const { state } = hit(made, 'weak');
    assert.deepEqual(has(state, 'weak', conditions), conditions, key);
    if (escape) assert.equal(state.encounter.effects.find((x) => x.target === 'weak' && x.source === id && x.escape_dc)?.escape_dc, escape, key);
    if (most) assert.deepEqual(has(hit(made, BIGGER[most]).state, BIGGER[most], conditions), [], `${key} on someone too big`);
    if (charge) assert.deepEqual(has(hit(made, 'weak', { charged: false }).state, 'weak', conditions), [], `${key} without a charge`);
  });
});

test('a failed save gives the conditions of the text, and a success gives none of them', (t) => {
  each(t, FILE, (made) => {
    const { conditions, escape, most } = said(made.ability.text);
    assert.ok(conditions.length, made.key);
    const { state, before } = use(made, 'weak');
    assert.deepEqual(has(state, 'weak', conditions), conditions, made.key);
    if (escape) assert.equal(state.encounter.effects.find((x) => x.target === 'weak' && x.source === made.id && x.escape_dc)?.escape_dc, escape, made.key);
    const fresh = conditions.filter((name) => !conditionsOf(before, 'weak').includes(name));
    assert.deepEqual(has(use(made, 'strong').state, 'strong', fresh), [], `${made.key} on a success`);
    if (most && made.ability.save.damage.length) assert.deepEqual(has(use(made, BIGGER[most]).state, BIGGER[most], fresh), [], `${made.key} on someone too big`);
  });
});

test('what lasts until the start or the end of a turn ends exactly then', (t) => {
  each(t, FILE, (made) => {
    const { conditions, until, second } = said(made.ability.text);
    assert.ok(until && !second.length, made.key);
    const names = conditions.length ? conditions : ['speed'];
    const isOn = (state) => (conditions.length ? has(state, 'weak', names).length === names.length : speedsOf(state, find(state, 'weak')).walk < 30);
    const isOff = (state) => (conditions.length ? !has(state, 'weak', names).length : speedsOf(state, find(state, 'weak')).walk === 30);
    let { state } = failed(made);
    assert.ok(isOn(state), `${made.key} at first`);
    ({ state } = untilTurnOf(state, 'weak'));
    assert.ok(isOn(state), `${made.key} on the turn of the target`);
    ({ state } = untilTurnOf(state, made.id));
    if (until.of === 'target' || until.at === 'start') assert.ok(isOff(state), `${made.key} on the next turn of the monster`);
    else {
      assert.ok(isOn(state), `${made.key} on the next turn of the monster`);
      assert.ok(isOff(untilTurnOf(state, 'weak').state), `${made.key} after the next turn of the monster`);
    }
  });
});

test('a save that is repeated at the end of each turn ends it, or it goes on for a minute', (t) => {
  each(t, FILE, (made) => {
    const { conditions } = said(made.ability.text);
    assert.match(made.ability.text, /repeats the save(,| at the end of each)/, made.key);
    const names = conditions.length ? conditions : ['weakened'];
    const { state } = failed(made);
    assert.deepEqual(has(state, 'weak', names), names, made.key);
    // Someone else in its place, who makes every save.
    const better = change(state, (_, get) => { get('weak').monster = 'strong'; });
    assert.deepEqual(has(untilTurnOf(untilTurnOf(better, 'weak').state, made.id).state, 'weak', names), [], `${made.key} after a success`);
    // Vrock spores have no such end.
    if (!/After 1 minute/.test(made.ability.text)) return;
    let now = state;
    for (let round = 0; round < 9; round++) now = untilTurnOf(still(now), 'weak').state;
    assert.deepEqual(has(now, 'weak', names), names, `${made.key} in the tenth round`);
    assert.deepEqual(has(untilTurnOf(untilTurnOf(still(now), 'weak').state, made.id).state, 'weak', names), [], `${made.key} after a minute`);
  });
});
/** With as many Hit Points as before, so that nobody falls. */
const still = (state) => change(state, ({ encounter }) => { for (const c of encounter.combatants) c.hp = Math.max(c.hp, 500); });

test('a second failure gives what the text says instead of the first condition', (t) => {
  each(t, FILE, (made) => {
    const { conditions, second } = said(made.ability.text);
    assert.ok(second.length, made.key);
    const { state } = failed(made);
    assert.deepEqual(has(state, 'weak', conditions), conditions, made.key);
    const after = untilTurnOf(untilTurnOf(state, 'weak').state, made.id).state;
    assert.deepEqual(has(after, 'weak', second), second, `${made.key} after a second failure`);
    assert.ok(!after.encounter.effects.some((x) => x.target === 'weak' && conditions.includes(x.condition)), `${made.key}: the first condition ends`);
    const better = change(state, (_, get) => { get('weak').monster = 'strong'; });
    assert.deepEqual(has(untilTurnOf(untilTurnOf(better, 'weak').state, made.id).state, 'weak', [...conditions, ...second]), [], `${made.key} after a success`);
  });
});

test('whoever makes the save is immune to that ability for 24 hours', (t) => {
  each(t, FILE, (made) => {
    assert.ok(said(made.ability.text).immune, made.key);
    const { state } = use(made, 'strong');
    const again = change(untilTurnOf(state, made.id).state, (_, get) => {
      get(made.id).expended = [];
      get(made.id).moved = 1000;
    });
    const tries = uses(again, made.ability.name).flatMap((option) => taking(again, option).events);
    assert.ok(!tries.some(({ type }) => type === 'save'), `${made.key}: no second save`);
  });
});

test('a push or a pull moves the target as far as the text says', (t) => {
  each(t, FILE, (made) => {
    const { pushed, pulled } = said(made.ability.text);
    assert.ok(pushed || pulled, made.key);
    const gap = (state) => feetBetween(state, spaceOf(state, made.id), spaceOf(state, 'weak'));
    const { ability, id } = made;
    const far = pulled ? Math.min(ability.attack?.reach ?? ability.attack?.range?.split('/')[0] ?? ability.save.range, pulled + 5) : ability.save?.range === 0 ? 0 : 5;
    const start = standing(fight([`${id} A1`], [`weak ${away(id, 60)}`], { map: 'long-field' }), id, (_, get) => {
      // Away from the edges of the map, and beside the middle of whoever pushes.
      get(id).position = { x: 20, y: 5 };
      get('weak').position = { x: far ? 20 + width(id) - 1 + far / 5 : 20 + width(id) - 1, y: 5 + Math.floor(width(id) / 2) };
    });
    const option = ability.attack ? attackWith(id, ability.name, 'weak') : uses(start, ability.name).at(-1);
    const { state } = taking(withDiceIn(from, start, [20, 15], [20, 15]), option, (answers) => answers[0]);
    // A pull stops beside the one who pulls.
    assert.equal(gap(state), pushed ? far + pushed : Math.max(5, far - pulled), made.key);
  });
});

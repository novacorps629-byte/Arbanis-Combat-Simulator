// What monsters leave on a creature (Build Plan, P31): damage on later turns, wounds, curses, lower
// maximums and scores, holds from inside and outside, and the ways out of each. For the coverage list;
// tests with each() try every ability that names them as its proof.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import './casters.js';
import {
  attackWith, away, beside, change, conditionsOf, dice, each, effectsOn, feetApart, fight, find, from, hitting, hold, hurtBy, rested,
  roll, standing, taking, turnOf, untilTurnOf, uses, yes,
} from './dummies.js';

const FILE = 'test/rules/monster-marks.rules.js';
/** A friend of the target far away, so that the fight goes on when it falls asleep, who can heal. */
const ALSO = ['priest9 T12'];
const healed = (state) => {
  const start = turnOf(state, 'priest9', (_, get) => { get('priest9').position = { x: get('weak').position.x, y: get('weak').position.y + 1 }; get('weak').hp = 100; });
  const option = legalOptions(start, { moves: false }).find(({ action, target }) => action.spell === 'cure-wounds' && target === 'weak');
  return option ? taking(start, option).state : start;
};
/** Its ability on `weak`, who stands beside it or in its space and is held by it when it has to be. */
function using(id, name, who = 'weak', more = () => {}) {
  const { save } = Object.values(from.catalog.monsters[id]).flat().find((x) => x?.name === name);
  const start = standing(fight([`${id} C3`], [`${who} ${away(id, 5).replace(/^(\w)1/, (_, c) => `${String.fromCharCode(c.charCodeAt(0) + 2)}3`)}`, ...ALSO]), id, (copy, get) => {
    if (save?.range === 0 && save.area === null) get(who).position = { ...get(id).position };
    const held = save ? save.targets?.conditions?.[0] : 'grappled';
    if (held) hold(copy, id, who, { conditions: [held] });
    more(copy, get);
  });
  const [option] = uses(start, name).filter(({ target, action }) => !target || target === who || action.targets?.includes(who) || action.path);
  assert.ok(option, `${name} can be used`);
  return { start, ...taking(start, option) };
}
const doing = (id, ability) => (ability.attack ? hitting(standing(fight([`${id} A1`], [`weak ${away(id, 5)}`, ...ALSO]), id), id, ability.name) : using(id, ability.name));
const undoing = (state, who, target = 'weak') => legalOptions(state, { moves: false }).filter(({ action }) => action.type === 'undo' && action.id === who && action.target === target);
const formulas = (event) => event.parts.map(({ formula, type }) => `${formula ?? 'none'} ${type}`);

test('whoever it holds, poisons or sets on fire takes the damage of the text on each turn that the text names', (t) => {
  each(t, FILE, ({ id, ability }) => {
    const [, bits, when, whose] = /(?:takes|loses) ((?:\d+ \(\d+d\d+[^)]*\)(?: \w+)?(?: damage)?(?: plus )?)+)(?: Hit Points)? at the (start|end) of each of (its|the [\w' ]*?(?:'s|’s)?) turns/.exec(ability.text.replaceAll('’', "'"))
      ?? (/burning/.test(ability.text) ? [null, '2 (1d4) Fire', 'start', 'its'] : []);
    assert.ok(bits, 'names damage on each turn');
    const wanted = [...bits.matchAll(/\((\d+d\d+)[^)]*\)/g)].map(([, formula]) => formula);
    const { state } = doing(id, ability);
    const target = untilTurnOf(state, 'weak');
    const monster = untilTurnOf(target.state, id);
    // Between its own turn and the monster's come the end of its turn and the start of the monster's.
    const [now, not] = whose === 'its' ? [target, null] : when === 'start' ? [monster, target] : [target, null];
    const cause = (events) => events.filter((e) => e.type === 'damage' && e.cause !== undefined);
    const found = cause(now.events).flatMap(({ parts }) => parts.map(({ formula }) => formula));
    for (const formula of wanted) assert.ok(found.some((x) => x?.startsWith(formula)) || /Hit Points/.test(ability.text) && hurtBy(now.events) > 0, `${formula} at the ${when} of the turn of ${whose}: ${found}`);
    assert.ok(hurtBy(now.events) > 0);
    if (not) assert.equal(hurtBy(not.events), 0, 'and not at other times');
    // It goes on.
    assert.ok(hurtBy(untilTurnOf(untilTurnOf(monster.state, 'weak').state, id).events) + hurtBy(untilTurnOf(monster.state, 'weak').events) > 0, 'a round later');
  });
});

test('a creature with an extra "moved 20+ feet" takes the extra dice after a charge only', (t) => {
  each(t, FILE, ({ id, ability }) => {
    const [, extra] = /takes an extra \d+ \((\d+d\d+)\)/.exec(ability.text);
    const parts = (run) => {
      const start = turnOf(fight([`${id} E1`], [`weak ${away(id, 25)}`]), id, (_, get) => {
        get(id).moved = 1000;
        if (run) get(id).run = [0, 1, 2, 3, 4].map((x) => ({ x, y: 0 }));
      });
      return formulas(roll(hitting(start, id, ability.name).events, 'damage')).length + formulas(roll(hitting(start, id, ability.name).events, 'damage')).filter((x) => x.startsWith(extra)).length;
    };
    assert.ok(parts(true) > parts(false));
  });
});

test('the target can\'t regain Hit Points while the text says so', (t) => {
  each(t, FILE, ({ id, ability }) => {
    const { state } = doing(id, ability);
    assert.equal(find(healed(state), 'weak').hp, 100);
    assert.ok(find(healed(standing(fight([`${id} A1`], [`weak ${away(id, 5)}`, ...ALSO]), id)), 'weak').hp > 100);
  });
});

// --- lower maximums, scores and armor -------------------------------------------------------------

test('the Hit Point maximum goes down by the damage taken, and the vampire gets what it drinks', (t) => {
  each(t, FILE, ({ id, ability }) => {
    const hurt = (_, get) => { get(id).hp = 5; };
    const done = ability.attack ? hitting(beside(id, 'weak', hurt), id, ability.name) : using(id, ability.name, 'weak', hurt);
    const { parts } = done.events.find((e) => e.type === 'hp' && e.who === 'weak' && e.to < e.from);
    const [, only] = /equal to the (Acid|Necrotic) damage taken/.exec(ability.text) ?? [];
    const lost = parts.filter(({ type }) => !only || type === only.toLowerCase()).reduce((sum, { taken }) => sum + taken, 0);
    assert.ok(lost > 0);
    assert.equal(viewOf(done.state, 'weak').max_hp, 1000 - lost);
    const back = find(done.state, id).hp - 5;
    assert.equal(back, /the vampire regains/.test(ability.text) ? lost : 0);
  });
});

test('a drain that does half its damage on a success lowers the maximum by that half', () => {
  const { state, events } = using('succubus', 'Draining Kiss', 'strong');
  const lost = hurtBy(events, 'strong');
  assert.ok(lost > 0);
  assert.equal(viewOf(state, 'strong').max_hp, 1000 - lost);
});

test('Draining Swipe lowers Strength by 1d4, and at 0 the target dies', () => {
  const { state } = hitting(beside('shadow'), 'shadow', 'Draining Swipe');
  const lost = find(state, 'weak').ability_lost.str;
  assert.ok(lost >= 1 && lost <= 4);
  const last = change(beside('shadow'), (_, get) => { get('weak').ability_lost = { str: from.catalog.monsters.weak.abilities.str - 1 }; });
  assert.ok(find(hitting(last, 'shadow', 'Draining Swipe').state, 'weak').defeated);
});

test('acid and rust take 1 from the AC of armor each time, and at 10 it is gone', (t) => {
  each(t, FILE, ({ id, ability }) => {
    const use = (state) => (ability.attack ? taking(dice(state, [20, 20]), attackWith(id, ability.name, 'guard'), yes) : taking(state, uses(state, ability.name).find(({ action }) => action.targets?.includes('guard'))));
    const start = standing(fight([`${id} A1`], [`guard ${away(id, 5)}`]), id, (_, get) => { get('guard').hp = 1000; });
    const ac = (state) => viewOf(state, 'guard').armor_class;
    const before = ac(start);
    let state = start;
    for (let i = 0; i < 40 && ac(state) === before; i++) state = use(rested(change(state, (_, get) => { get('guard').hp = 1000; }), id)).state;
    assert.equal(ac(state), before - 1);
  });
});

test('Antennae can rust the weapon instead: −1 to its attack rolls', () => {
  const start = standing(fight(['rust-monster A1'], ['fighter B1']), 'rust-monster');
  const named = uses(start, 'Antennae');
  assert.ok(named.length);
  let state = start;
  const total = (s) => viewOf(s, 'fighter').attacks[0].attack_bonus + viewOf(s, 'fighter').armor_class;
  for (let i = 0; i < 30 && total(state) === total(start); i++) state = taking(rested(state, 'rust-monster'), uses(rested(state, 'rust-monster'), 'Antennae')[0]).state;
  assert.equal(total(state), total(start) - 1);
});

// --- wounds, fire, poison and curses --------------------------------------------------------------

test('an infernal wound is there once, and closes by healing, after a minute, or with a Medicine check', (t) => {
  each(t, FILE, ({ id, ability }) => {
    const { state } = doing(id, ability);
    assert.equal(effectsOn(state, 'weak', ability.name).length, 1);
    const again = ability.attack
      ? hitting(rested(untilTurnOf(state, id).state, id), id, ability.name).state
      : (() => { const now = rested(untilTurnOf(state, id).state, id); return taking(now, uses(now, ability.name)[0]).state; })();
    assert.equal(effectsOn(again, 'weak', ability.name).length, 1, 'not twice');
    // The target or somebody beside it, with an action and a check.
    const { state: turn } = untilTurnOf(change(state, (_, get) => { get('weak').monster = 'strong'; }), 'weak');
    const [option] = undoing(turn, 'weak');
    assert.ok(option);
    const done = taking(turn, option);
    const [, dc] = /DC (\d+) Wisdom \(Medicine\)/.exec(ability.text);
    assert.equal(roll(done.events, 'check').dc, Number(dc));
    assert.equal(effectsOn(done.state, 'weak', ability.name).length, 0);
    assert.ok(find(done.state, 'weak').used.action);
    assert.equal(effectsOn(healed(state), 'weak', ability.name).length, 0, 'a spell that heals closes it');
    const [{ ends }] = effectsOn(state, 'weak', ability.name);
    assert.ok(ends, 'after a minute');
  });
});

test('someone who burns puts it out with an action, and lies Prone then', (t) => {
  each(t, FILE, ({ id, ability }) => {
    const { state } = ability.aura ? { state: untilTurnOf(beside(id), 'weak').state } : doing(id, ability);
    assert.ok(conditionsOf(state, 'weak').includes('burning'));
    const { state: turn } = ability.aura ? { state } : untilTurnOf(state, 'weak');
    const [option] = undoing(turn, 'weak');
    const { state: after } = taking(turn, option);
    assert.ok(!conditionsOf(after, 'weak').includes('burning'));
    assert.ok(conditionsOf(after, 'weak').includes('prone') && find(after, 'weak').used.action);
  });
});

test('a curse of a mummy, an incubus or a rakshasa stays, and a mummy\'s keeps healing away', (t) => {
  each(t, FILE, ({ id, ability }) => {
    const { state } = doing(id, ability);
    assert.ok(conditionsOf(state, 'weak').includes('cursed'));
    assert.ok(conditionsOf(untilTurnOf(untilTurnOf(state, 'weak').state, id).state, 'weak').includes('cursed'));
    if (/dies and turns to dust/.test(ability.text)) {
      const low = change(beside(id), (_, get) => { get('weak').hp = 3; });
      assert.ok(find(hitting(low, id, ability.name).state, 'weak').defeated);
    }
    if (/until the incubus dies/.test(ability.text)) {
      const { state: strong } = untilTurnOf(change(state, (_, get) => { get(id).hp = 1; }), 'weak');
      assert.ok(!conditionsOf(hitting(strong, 'weak', 'acid', id).state, 'weak').includes('cursed'));
    }
  });
});

test('a lycanthrope\'s curse: at 0 Hit Points a Humanoid becomes one with 10 Hit Points on its side', (t) => {
  each(t, FILE, ({ id, ability }) => {
    const start = standing(fight([`${id} A1`], [`weak ${away(id, 5)}`, 'strong T12']), id);
    const { state } = hitting(start, id, ability.name);
    assert.ok(conditionsOf(state, 'weak').includes('cursed'));
    const again = change(rested(untilTurnOf(state, id).state, id), (_, get) => { get('weak').hp = 1; });
    const { state: turned } = hitting(again, id, ability.name);
    const now = turned.encounter.combatants.filter(({ monster }) => monster === id);
    assert.equal(now.length, 2);
    assert.deepEqual([now[1].hp, now[1].side], [10, 'left']);
    assert.deepEqual(now[1].position, find(turned, 'weak').position ?? now[1].position);
    // Beasts can't get it, and whoever makes the save is immune.
    assert.ok(!conditionsOf(hitting(standing(fight([`${id} A1`], [`beast ${away(id, 5)}`]), id), id, ability.name, 'beast').state, 'beast').includes('cursed'));
    const made = hitting(beside(id, 'strong'), id, ability.name, 'strong');
    assert.ok(roll(made.events, 'save', 'strong').success);
    const next = hitting(rested(untilTurnOf(made.state, id).state, id), id, ability.name, 'strong');
    assert.ok(!roll(next.events, 'save', 'strong'), 'no second save');
  });
});

test('the homunculus poisons until the end of its next turn, or puts to sleep for a minute when the save fails by 5', () => {
  const { state } = hitting(standing(fight(['homunculus A1', 'strong B2'], ['weak B1', ...ALSO]), 'homunculus'), 'homunculus', 'Bite');
  assert.deepEqual(['poisoned', 'unconscious'].filter((x) => conditionsOf(state, 'weak').includes(x)), ['poisoned', 'unconscious']);
  const { state: hurt } = hitting(turnOf(state, 'strong'), 'strong', 'acid');
  assert.ok(!conditionsOf(hurt, 'weak').includes('unconscious'), 'damage wakes it');
  // Failed by less than 5: a DC 12 save with a bonus of 0 and a 10 on the die.
  const near = change(beside('homunculus', 'bandit'), (_, get) => { get('bandit').hp = 50; });
  let seen = 0;
  for (let face = 1; face <= 12; face++) {
    const done = taking(dice(near, [20, 19], [20, face]), attackWith('homunculus', 'Bite', 'bandit'), yes);
    const save = roll(done.events, 'save', 'bandit');
    if (!save || save.success) continue;
    seen++;
    assert.equal(conditionsOf(done.state, 'bandit').includes('unconscious'), save.dc - save.total >= 5, `a total of ${save.total}`);
    assert.ok(conditionsOf(done.state, 'bandit').includes('poisoned'));
  }
  assert.ok(seen > 1);
});

test('dropped by it, the target is Stable, and Poisoned and Paralyzed for an hour', (t) => {
  each(t, FILE, ({ id, ability }) => {
    const start = change(standing(fight([`${id} A1`], [`fighter ${away(id, 5)}`, 'strong T12']), id), ({ characters }) => { characters.fighter.state.hp.current = 1; });
    const { state } = taking(dice(start, [20, 19]), attackWith(id, ability.name, 'fighter'), yes);
    for (const name of ['poisoned', 'paralyzed']) assert.ok(conditionsOf(state, 'fighter').includes(name), name);
    assert.ok(state.characters.fighter.state.stable ?? viewOf(state, 'fighter').stable, 'stable');
    // Above 0 Hit Points there is only the damage.
    assert.ok(!conditionsOf(hitting(beside(id), id, ability.name).state, 'weak').includes('paralyzed'));
  });
});

test('20 or 100 Hit Points or fewer: something worse than the damage', (t) => {
  each(t, FILE, ({ id, ability }) => {
    const [, limit] = /has (\d+) Hit Points or fewer/.exec(ability.text);
    const at = (hp) => using(id, ability.name, 'weak', (_, get) => { get('weak').hp = hp; });
    const low = at(Number(limit));
    if (/Unconscious/.test(ability.text)) {
      assert.ok(conditionsOf(low.state, 'weak').includes('unconscious'));
      assert.equal(find(low.state, 'weak').hp, Number(limit), 'no damage');
      const woken = hitting(rested(untilTurnOf(low.state, id).state, id), id, 'Restless Touch');
      assert.ok(!conditionsOf(woken.state, 'weak').includes('unconscious'), 'damage wakes it');
    } else assert.equal(find(low.state, 'weak').hp, 0);
    const high = at(Number(limit) + 1);
    const wanted = [...ability.text.matchAll(/\((\d+d\d+)[^)]*\) (\w+) damage/g)].map(([, formula, type]) => `${formula} ${type.toLowerCase()}`);
    assert.deepEqual(formulas(roll(high.events, 'damage')), wanted);
  });
});

test('Consume Life kills a living creature at 0 Hit Points and heals the wisp by 3d6', () => {
  const down = standing(fight(['will-o-wisp A1'], ['fighter B1', 'strong T12']), 'will-o-wisp', (copy, get) => {
    const { characters } = copy;
    copy.ruthless = ['will-o-wisp'];
    get('will-o-wisp').hp = 1;
    characters.fighter.state.hp.current = 0;
    characters.fighter.state.conditions = ['unconscious', 'prone'];
  });
  let done;
  for (let face = 1; face < 10; face++) {
    done = taking(dice(down, [20, face]), uses(down, 'Consume Life')[0]);
    if (!roll(done.events, 'save').success) break;
  }
  const healed = find(done.state, 'will-o-wisp').hp - 1;
  assert.ok(healed >= 3 && healed <= 18);
  assert.ok(viewOf(done.state, 'fighter').dead ?? find(done.state, 'fighter').defeated);
  assert.ok(find(done.state, 'will-o-wisp').used.bonus_action);
  assert.equal(uses(standing(fight(['will-o-wisp A1'], ['weak B1']), 'will-o-wisp'), 'Consume Life').length, 0, 'not on someone standing');
});

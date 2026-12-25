// What monsters' bodies do (Build Plan, P31): swallowing, clinging, splitting, growing heads and
// losing limbs, entering others and leaving this plane, and their Reactions and auras. For the
// coverage list; tests with each() try every ability that names them as its proof.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, viewOf, whyNot } from '../../src/rules/fight.js';
import './casters.js';
import {
  attackWith, away, beside, change, conditionsOf, dice, each, effectsOn, feetApart, fight, find, from, hitting, hold, hurtBy, rested,
  roll, standing, taking, turnOf, untilTurnOf, uses, width, yes,
} from './dummies.js';

const FILE = 'test/rules/monster-bodies.rules.js';
const no = () => undefined;
const sum = (values) => values.reduce((a, b) => a + b, 0);
const all = (state, monster) => state.encounter.combatants.filter((x) => x.monster === monster);
const targetsOf = (state, name) => uses(state, name).map(({ target, action }) => target ?? action.targets?.[0]);

// --- inside a monster -----------------------------------------------------------------------------

/** `who` inside it, with someone who makes every save beside it, on the turn of who is inside. */
function swallowed(id, ability, who = 'small', more = () => {}) {
  const start = standing(fight([`${id} C3`, 'beast T11'], [`${who} ${away(id, 20).replace('1', '3')}`, 'strong T12']), id, (copy, get) => {
    get(who).position = { x: get(id).position.x + width(id), y: get(id).position.y };
    get('strong').position = { x: get(id).position.x - 1, y: get(id).position.y };
    hold(copy, id, who);
    more(copy, get);
  });
  const option = uses(start, ability.name).find(({ target, action }) => (target ?? action.targets?.[0]) === who);
  assert.ok(option, 'can swallow');
  return taking(start, option);
}

test('swallowed: Restrained, out of everyone\'s reach, and hurt by what is inside', (t) => {
  each(t, FILE, ({ id, ability }) => {
    const { state } = swallowed(id, ability);
    const names = conditionsOf(state, 'small');
    assert.ok(names.includes('swallowed') && names.includes('restrained') && !names.includes('grappled'), names.join());
    assert.equal(names.includes('blinded'), /Blinded/.test(ability.text));
    // Total Cover against attacks and other effects from outside, and the other way round.
    const outside = turnOf(state, id);
    assert.ok(legalOptions(outside, { moves: false }).every(({ kind, target }) => kind !== 'attack' || target !== 'small'));
    const inside = turnOf(state, 'small');
    const aims = legalOptions(inside, { moves: false }).filter(({ kind, target }) => kind === 'attack' && target);
    assert.ok(aims.length && aims.every(({ target }) => target === id));
    // It lets nobody walk out.
    assert.equal(legalOptions(inside).filter(({ kind }) => kind === 'move').length, 0);
    // When the monster dies, whoever is inside comes out, Prone and not Restrained.
    const last = turnOf(state, 'strong', (_, get) => { get(id).hp = 1; });
    const free = hitting(last, 'strong', 'force', id).state;
    assert.ok(!conditionsOf(free, 'small').includes('restrained'));
    assert.ok(conditionsOf(free, 'small').includes('prone'));
  });
});

test('swallowing takes someone small enough that it holds, and no more than it has room for', (t) => {
  each(t, FILE, ({ id, ability }) => {
    const [, most] = /(?:one|a) (Small|Medium|Large) or smaller/i.exec(ability.text) ?? [null, 'Large'];
    const small = most.toLowerCase();
    const start = standing(fight([`${id} C3`], ['weak T1', 'huge R5']), id, (copy, get) => {
      get('huge').position = { x: get(id).position.x + width(id), y: 2 };
      get('weak').position = { x: get(id).position.x - 1, y: 2 };
    });
    assert.equal(uses(start, ability.name).length, 0, 'only someone it has Grappled');
    const held = change(start, (copy) => { hold(copy, id, 'huge'); hold(copy, id, 'weak'); });
    const able = targetsOf(held, ability.name);
    assert.equal(able.includes('weak'), small !== 'small');
    if (id === 'kraken') {
      // "If the target is Large or smaller, it is swallowed": a bigger one is only bitten.
      const done = taking(held, uses(held, ability.name).find(({ action }) => action.targets?.includes('huge')));
      assert.ok(hurtBy(done.events, 'huge') > 0 && !conditionsOf(done.state, 'huge').includes('swallowed'));
    } else assert.ok(!able.includes('huge'));
    const [, count] = /(?:up to (\w+)|only one) (?:creature|target)s? swallowed/.exec(ability.text) ?? [null, null];
    if (!/swallowed at a time/.test(ability.text)) return;
    const room = { two: 2, three: 3, four: 4, six: 6 }[count] ?? 1;
    const full = (n) => change(rested(swallowed(id, ability, 'small').state, id), (copy, get) => {
      hold(copy, id, 'strong');
      get('strong').monster = 'weak';
      for (let i = 1; i < n; i++) hold(copy, id, 'small', { conditions: ['swallowed'], label: ability.name, place: 'inside', target: `x${i}` });
    });
    const next = (n) => { const state = full(n); return uses(state, ability.name).filter(({ target, action }) => (target ?? action.targets?.[0]) === 'strong').some((option) => conditionsOf(taking(state, option).state, 'strong').includes('swallowed')); };
    if (room === 1) assert.ok(!next(1), 'no second');
    else assert.ok(next(1), 'a second one too');
  });
});

test('enough damage from inside on one turn, and a failed save, and it spits everyone out', (t) => {
  each(t, FILE, ({ id, ability }) => {
    const [, damage] = /takes (\d+) damage or more on a single turn from/.exec(ability.text);
    const [, dc] = /DC (\d+) Constitution saving throw at the end of that turn/.exec(ability.text);
    const [, within] = /space within (\d+) feet/.exec(ability.text);
    const { state } = swallowed(id, ability);
    const cut = (total) => {
      const start = turnOf(state, 'small', (_, get) => { get(id).hp = 400; get(id).taken = { total: total - 10, types: {}, by: { small: total - 10 } }; });
      const type = from.catalog.monsters[id].immunities.includes('force') ? 'radiant' : 'force';
      const struck = taking(dice(start, [20, 15], [20, 15], [20, 15]), attackWith('small', type, id), yes).state;
      // A 1 or a 2 fails.
      for (let face = 1; face < 3; face++) {
        const done = taking(dice(struck, [20, face], [20, face]), legalOptions(struck, { moves: false }).at(-1), no);
        const save = done.events.find((e) => e.type === 'save' && e.who === id);
        if (total < Number(damage)) assert.ok(!save, 'no save');
        else {
          assert.equal(save?.dc, Number(dc));
          if (save.success) continue;
        }
        return done.state;
      }
      return null;
    };
    const out = cut(Number(damage));
    if (out) {
      assert.ok(!conditionsOf(out, 'small').includes('swallowed') && conditionsOf(out, 'small').includes('prone'));
      assert.ok(feetApart(out, id, 'small') <= Number(within));
    } else assert.ok(from.catalog.monsters[id].saving_throws.con + 2 >= Number(dc), 'it can fail');
    assert.ok(conditionsOf(cut(Number(damage) - 1), 'small').includes('swallowed'), 'one less is not enough');
  });
});

test('the giant frog hurts its meal once, at the end of its next turn, and lets it out; meanwhile it can\'t Bite', () => {
  const ability = from.catalog.monsters['giant-frog'].actions.find(({ name }) => name === 'Swallow');
  const { state } = swallowed('giant-frog', ability);
  assert.ok(whyNot(rested(state, 'giant-frog'), attackWith('giant-frog', 'Bite', 'strong')).length);
  const first = untilTurnOf(state, 'small');
  assert.equal(hurtBy(first.events, 'small'), 0, 'not at the end of this turn');
  const next = untilTurnOf(untilTurnOf(first.state, 'giant-frog').state, 'small');
  const lost = hurtBy(next.events, 'small');
  assert.ok(lost >= 2 && lost <= 8);
  assert.ok(!conditionsOf(next.state, 'small').includes('swallowed') && conditionsOf(next.state, 'small').includes('prone'));
});

test('a giant toad with someone inside can\'t Bite', () => {
  const ability = from.catalog.monsters['giant-toad'].actions.find(({ name }) => name === 'Swallow');
  assert.ok(whyNot(rested(swallowed('giant-toad', ability).state, 'giant-toad'), attackWith('giant-toad', 'Bite', 'strong')).length);
});

// --- holding on and getting loose -----------------------------------------------------------------

test('a stirge drinks while it is attached, can\'t bite then, and anybody beside it takes it off', () => {
  const start = standing(fight(['stirge A1'], ['weak B1', 'strong B2']), 'stirge');
  const { state } = hitting(start, 'stirge', 'Proboscis');
  assert.ok(conditionsOf(state, 'weak').includes('attached'));
  assert.ok(whyNot(rested(state, 'stirge'), attackWith('stirge', 'Proboscis', 'weak')).length);
  for (const who of ['weak', 'strong']) {
    const now = turnOf(state, who);
    const option = legalOptions(now, { moves: false }).find(({ action }) => action.type === 'undo');
    const { state: off, events } = taking(now, option);
    assert.ok(!conditionsOf(off, 'weak').includes('attached'), who);
    assert.ok(!roll(events, 'check'), 'without a check');
  }
  const [letGo] = legalOptions(turnOf(state, 'stirge'), { moves: false }).filter(({ action }) => action.type === 'let_go');
  const before = turnOf(state, 'stirge', (_, get) => { get('stirge').moved = 0; });
  const { state: gone } = taking(before, letGo);
  assert.equal(find(gone, 'stirge').moved, 5);
});

test('the darkmantle blinds a creature that it hits with Advantage, moves with it, and hits it better', () => {
  const plain = hitting(beside('darkmantle'), 'darkmantle', 'Crush').state;
  assert.ok(conditionsOf(plain, 'weak').includes('attached') && !conditionsOf(plain, 'weak').includes('blinded'));
  const surprised = standing(fight(['darkmantle A1'], ['weak B1', 'strong B2']), 'darkmantle', (copy) => hold(copy, 'weak', 'weak', { conditions: ['restrained'] }));
  const { state } = hitting(surprised, 'darkmantle', 'Crush');
  assert.ok(conditionsOf(state, 'weak').includes('blinded'));
  const now = rested(state, 'darkmantle');
  assert.ok(whyNot(now, attackWith('darkmantle', 'Crush', 'strong')).length, 'only the one it is on');
  assert.equal(roll(hitting(now, 'darkmantle', 'Crush').events, 'attack').mode, 'advantage');
  assert.equal(legalOptions(turnOf(state, 'darkmantle')).filter(({ kind }) => kind === 'move').length, 0);
  const off = turnOf(change(state, (_, get) => { get('weak').monster = 'strong'; }), 'weak');
  const { state: free, events } = taking(off, legalOptions(off, { moves: false }).find(({ action }) => action.type === 'undo'));
  assert.equal(roll(events, 'check').dc, 13);
  assert.ok(!conditionsOf(free, 'weak').includes('blinded'));
});

test('the cloaker and the rug share the damage they take with whoever is under them', (t) => {
  each(t, FILE, ({ id, ability }) => {
    const start = standing(fight([`${id} C3`], ['weak T1', 'strong B3']), id, (_, get) => { get('weak').position = { x: 2 + width(id), y: 2 }; });
    const { state } = hitting(start, id, ability.name);
    assert.ok(conditionsOf(state, 'weak').includes('blinded'));
    // The monster is in the target's space now, or the target in the monster's.
    const now = turnOf(state, 'strong', (_, get) => { get('strong').position = { x: 1, y: 2 }; get(id).position = { x: 2, y: 2 }; get('weak').position = { x: 2, y: 2 }; });
    const done = hitting(now, 'strong', 'force', id);
    assert.equal(hurtBy(done.events, id), 5);
    assert.equal(hurtBy(done.events, 'weak'), 5);
  });
});

test('a web, a rope and a strand can be cut or burst, with the AC and Hit Points of the text', (t) => {
  each(t, FILE, ({ id, ability }) => {
    const [, ac] = /AC (\d+)/.exec(/Magic Rope/.test(ability.name) || id === 'erinyes' ? from.catalog.monsters.erinyes.traits.find(({ name }) => name === 'Magic Rope').text : ability.text);
    const [, hp] = /HP (\d+)/.exec(id === 'erinyes' ? from.catalog.monsters.erinyes.traits.find(({ name }) => name === 'Magic Rope').text : ability.text);
    const name = id === 'erinyes' ? from.catalog.monsters.erinyes.actions.find((x) => /^Entangling Rope/.test(x.name)).name : ability.name;
    const start = standing(fight([`${id} A1`], [`weak ${away(id, 10)}`, `strong ${away(id, 10).replace('1', '2')}`]), id);
    const { state } = taking(start, uses(start, name).find(({ action, target }) => (target ?? action.targets?.[0]) === 'weak'));
    assert.ok(conditionsOf(state, 'weak').includes('restrained'));
    const [effect] = state.encounter.effects.filter((x) => x.object);
    assert.deepEqual([effect.object.ac, effect.object.hp], [Number(ac), Number(hp)]);
    for (const who of ['strong', 'weak']) {
      const now = turnOf(state, who, ({ encounter }) => { encounter.effects.find((x) => x.object).object.hp = 5; });
      const cut = legalOptions(now, { moves: false }).find(({ action }) => action.type === 'sever' && action.attack === 'slashing');
      assert.ok(cut, who);
      assert.ok(!conditionsOf(taking(dice(now, [20, 15], [20, 15]), cut).state, 'weak').includes('restrained'), who);
    }
    // Poison and Psychic damage do nothing to it.
    const now = turnOf(state, 'strong', ({ encounter }) => { encounter.effects.find((x) => x.object).object.hp = 5; });
    const poison = legalOptions(now, { moves: false }).find(({ action }) => action.type === 'sever' && action.attack === 'poison');
    if (poison) assert.ok(conditionsOf(taking(dice(now, [20, 15], [20, 15]), poison).state, 'weak').includes('restrained'));
  });
});

test('Reel pulls those it holds toward it, as far as the text says', (t) => {
  each(t, FILE, ({ id, ability }) => {
    const [, far] = /up to (\d+) feet straight toward/.exec(ability.text);
    const label = id === 'roper' ? 'Tentacle' : 'Web Strand';
    const at = (feet) => standing(fight([`${id} A1`], [`weak ${away(id, feet)}`]), id, (copy) => hold(copy, id, 'weak', { label, conditions: [id === 'roper' ? 'grappled' : 'restrained'], range: 60 }));
    const start = at(30);
    const [option] = uses(start, ability.name);
    const { state } = taking(start, option);
    assert.equal(feetApart(state, id, 'weak'), Math.max(5, 30 - Number(far)));
    const free = standing(fight([`${id} A1`], [`weak ${away(id, 30)}`]), id);
    assert.equal(uses(free, ability.name).length, 0, 'only those it holds');
  });
});

test('whoever is engulfed, whelmed or clung to is free when the monster dies', (t) => {
  each(t, FILE, ({ id, ability }) => {
    const start = standing(fight([`${id} C3`, 'beast T11'], ['weak T1', 'strong B3']), id, (_, get) => {
      get('weak').position = ability.save?.range === 0 ? { ...get(id).position } : { x: 2 + width(id), y: 2 };
    });
    const { state } = ability.attack
      ? hitting(start, id, ability.name)
      : taking(start, uses(start, ability.name).find((option) => (option.action.path ? option.label.includes('weak') : (option.target ?? option.action.targets?.[0]) === 'weak')));
    const mine = (now) => now.encounter.effects.filter(({ target, source }) => target === 'weak' && source === id);
    assert.ok(mine(state).length);
    const last = turnOf(state, 'strong', (_, get) => {
      get(id).hp = 1;
      get('strong').position = { x: get(id).position.x - 1, y: get(id).position.y };
    });
    assert.deepEqual(mine(hitting(last, 'strong', 'force', id).state), []);
  });
});

test('whoever is suffocating gains an Exhaustion level at the end of each of its turns, and loses them when it can breathe', (t) => {
  each(t, FILE, ({ id, ability }) => {
    const caught = (changes) => {
      const start = standing(fight([`${id} C3`, 'beast T11'], ['weak T1', 'strong B3']), id, (copy, get) => {
        Object.assign(copy.settings, changes);
        get('weak').position = ability.save?.range === 0 ? { ...get(id).position } : { x: 2 + width(id), y: 2 };
        get(id).hp = 200;
        // A darkmantle covers whoever it had Advantage against.
        if (ability.attack) get('weak').conditions.push('prone');
      });
      return (ability.attack
        ? hitting(start, id, ability.name)
        : taking(start, uses(start, ability.name).find((option) => (option.action.path ? option.label.includes('weak') : (option.target ?? option.action.targets?.[0]) === 'weak')))).state;
    };
    const turns = (state, count) => {
      for (let i = 0; i < count; i++) state = taking(turnOf(state, 'weak'), legalOptions(turnOf(state, 'weak'), { moves: false }).at(-1)).state;
      return state;
    };
    const held = caught({});
    const once = turns(held, 1);
    assert.equal(find(once, 'weak').exhaustion, 1);
    const twice = turns(once, 1);
    assert.equal(find(twice, 'weak').exhaustion, 2);
    const last = turnOf(twice, 'strong', (_, get) => {
      get(id).hp = 1;
      get('strong').position = { x: get(id).position.x - 1, y: get(id).position.y };
    });
    assert.equal(find(hitting(last, 'strong', 'force', id).state, 'weak').exhaustion, 0, 'it breathes again');
    assert.ok(!find(turns(caught({ 'suffocating.starts': 'holds_breath' }), 1), 'weak').exhaustion);
  });
});

// --- splitting, heads and limbs -------------------------------------------------------------------

test('a pudding or jelly splits when it is cut, struck by lightning or Bloodied', (t) => {
  each(t, FILE, ({ id, monster }) => {
    const hit = (type, change_ = () => {}) => {
      const start = turnOf(fight(['strong A1'], [`${id} D4`]), 'strong', (_, get) => { get('strong').position = { x: 2, y: 3 }; change_(get(id), get); });
      return hitting(start, 'strong', type, id);
    };
    const max = monster.hit_points;
    // "is subjected to Lightning or Slashing damage": what it is immune to splits it all the same.
    for (const type of ['slashing', 'lightning']) {
      const { state } = hit(type);
      const immune = monster.immunities.includes(type);
      const halves = all(state, id);
      assert.equal(halves.length, 2, type);
      for (const half of halves) assert.deepEqual([half.hp, half.size], [Math.floor((max - (immune ? 0 : 10)) / 2), 'medium']);
      const [a, b] = halves.map(({ id: name }) => state.encounter.order.indexOf(name));
      assert.equal(b, a + 1, 'right after it');
      assert.equal(halves[1].side, 'right');
    }
    assert.equal(all(hit('force').state, id).length, 1, 'not for other damage');
    assert.equal(all(hit('force', (c) => { c.hp = Math.floor(max / 2) + 5; }).state, id).length, 2, 'Bloodied by it');
    assert.equal(all(hit('force', (c) => { c.hp = 15; }).state, id).length, 1, 'Bloodied already, 5 left');
    assert.equal(all(hit('slashing', (c) => { c.hp = monster.immunities.includes('slashing') ? 9 : 19; }).state, id).length, 1, 'fewer than 10 left');
    assert.equal(all(hit('slashing', (c) => { c.size = 'small'; }).state, id).length, 1, 'Small');
    assert.equal(all(hit('slashing', (c) => { c.used.reaction = true; }).state, id).length, 1, 'no Reaction left');
  });
});

test('a hydra loses a head for 25 damage on a turn, grows two for it unless fire burned it, and regains 20', () => {
  const headsOf = (state) => find(state, 'hydra').heads?.alive ?? 5;
  const hurt = (type, before) => {
    const start = turnOf(fight(['strong A1'], ['hydra B1']), 'strong', (_, get) => {
      get('hydra').hp = 100;
      if (before) get('hydra').taken = { total: before, types: { force: before }, by: { strong: before } };
    });
    return hitting(start, 'strong', type, 'hydra').state;
  };
  assert.equal(headsOf(hurt('force', 14)), 5, '24 damage');
  const lost = hurt('force', 15);
  assert.equal(headsOf(lost), 4);
  assert.equal(viewOf(lost, 'hydra').attacks_per_action, 4, 'as many attacks as heads');
  const grown = untilTurnOf(untilTurnOf(lost, 'hydra').state, 'strong').state;
  assert.equal(headsOf(grown), 6);
  assert.equal(find(grown, 'hydra').hp, 90 + 20);
  const burned = untilTurnOf(untilTurnOf(hurt('fire', 15), 'hydra').state, 'strong').state;
  assert.equal(headsOf(burned), 4);
  assert.equal(find(burned, 'hydra').hp, 90);
  const last = turnOf(fight(['strong A1'], ['hydra B1']), 'strong', (_, get) => {
    get('hydra').heads = { alive: 1, died: 0, stopped: false };
    get('hydra').taken = { total: 20, types: {}, by: {} };
  });
  assert.ok(find(hitting(last, 'strong', 'force', 'hydra').state, 'hydra').defeated, 'dead without heads');
});

test('a hydra has a Reaction for each head beyond one more, for Opportunity Attacks only', () => {
  const start = fight(['weak D1', 'strong D2', 'small D3', 'frail D4', 'beast D5', 'undead D6', 'huge E8'], ['hydra A3']);
  let now = start;
  let attacks = 0;
  for (const who of ['weak', 'strong', 'small', 'beast', 'undead']) {
    now = turnOf(now, who, (_, get) => { get('hydra').position = { x: 0, y: 1 }; });
    const flee = legalOptions(now).filter(({ kind, provokes }) => kind === 'move' && provokes?.includes('hydra'))[0];
    if (!flee) continue;
    const done = taking(now, flee, yes);
    attacks += done.events.filter((e) => e.type === 'attack' && e.who === 'hydra').length;
    now = done.state;
  }
  assert.ok(attacks >= 3, `${attacks} Opportunity Attacks in one round`);
});

test('a troll that is Bloodied and cut for 15 loses a limb, which fights on after its turn', () => {
  const cut = (hp, before, type = 'slashing') => {
    const start = turnOf(fight(['strong A1'], ['troll B1']), 'strong', (_, get) => {
      get('troll').hp = hp;
      get('troll').taken = { total: before, types: { slashing: before }, by: {} };
    });
    return untilTurnOf(hitting(start, 'strong', type, 'troll').state, 'troll').state;
  };
  const state = cut(40, 5);
  const [limb] = all(state, 'troll-limb');
  assert.ok(limb);
  assert.equal(limb.side, 'right');
  assert.equal(state.encounter.order.indexOf(limb.id), state.encounter.order.indexOf('troll') + 1);
  assert.equal(all(cut(40, 4), 'troll-limb').length, 0, '14 damage');
  assert.equal(all(cut(90, 5), 'troll-limb').length, 0, 'not Bloodied');
  assert.equal(all(cut(40, 5, 'force'), 'troll-limb').length, 0, 'other damage');
  // It regains Hit Points at the start of its turn, and the limb is there again.
  assert.equal(find(state, 'troll').limbs_lost ?? 0, 0);
  assert.equal(find(state, 'troll').exhaustion ?? 0, 0);
});

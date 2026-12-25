// Monsters that cast, change their shape and bring others into the fight (Build Plan, P32), for the
// coverage list. The tests with each() try every ability that names them as its proof, and what should
// happen comes from the text of the SRD. The others are about one creature.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions, viewOf, whyNot } from '../../src/rules/fight.js';
import { speedsOf } from '../../src/rules/movement.js';
import { readableLog as readable } from '../../src/log/readable.js';
import { attackWith, beside, change, conditionsOf, dice, each, feetApart, fight, find, from, hitting, hurtBy, rested, roll, standing, taking, turnOf, untilTurnOf, uses, yes } from './dummies.js';

const FILE = 'test/rules/casters-shapes.rules.js';
const { spells, monsters } = from.catalog;
const OWN = { changes: { 'shapes.start': 'own' } };

/** What it can cast through a line of its stat block now, or everything it can cast. */
const casts = (state, via, spell) => legalOptions(state, { moves: false })
  .filter(({ action }) => action.type === 'cast' && action.via && (!via || action.via === via) && (!spell || action.spell === spell));
const cast = (state, via, spell, answer) => {
  const [option] = casts(state, via, spell);
  assert.ok(option, `${spell} can't be cast`);
  return { option, ...taking(state, option, answer) };
};
const attacksOf = (state, who = 'weak') => legalOptions(state, { moves: false }).filter(({ kind, action, target }) => kind === 'attack' && action.type === 'attack' && target === who);
/** A log has to start with who is there. */
const BEGINS = fight(['wraith A1', 'vampire C1'], ['weak H1']).opening;
const saves = (events, who = 'weak') => roll(events, 'save', who);

// --- casting --------------------------------------------------------------------------------------

test('a Multiattack casts the spell of its text, in the place of one attack or beside them', (t) => {
  each(t, FILE, ({ id, monster, ability: { text } }) => {
    // "with a use of (A) Sleep Breath or (B) Spellcasting to cast _Scorching Ray_ (level 3 version)".
    const [, named, level] = /Spellcasting to cast _([\w' ]+)_(?: \(level (\d) version\))?/.exec(text) ?? [];
    const via = /\bCharm\b/.test(text) ? 'Charm' : 'Spellcasting';
    const wanted = named ? Object.values(spells).filter(({ name }) => name === named).map((x) => x.id)
      : monster.actions.find(({ name }) => name === via).casts.spells.map(({ spell }) => spell);
    const replaced = /can replace one attack with/.test(text) ? 1 : 0;
    const start = beside(id);
    const all = viewOf(start, id).attacks_per_action;
    const parts = casts(start, via).filter(({ action }) => action.multiattack);
    assert.ok(parts.length, 'nothing to cast');
    for (const { action } of casts(start, via)) assert.equal(Boolean(action.multiattack), wanted.includes(action.spell), action.spell);
    for (const option of parts) {
      const { spell, slot_level: at } = option.action;
      if (named) assert.equal(at, Number(level ?? spells[spell].level), spell);
      const first = taking(start, option);
      assert.equal(find(first.state, id).attacks_left, all - replaced, `attacks after ${spell}`);
      assert.ok(!casts(first.state).some(({ cost }) => cost !== 'bonus_action'), `one use of it: ${spell}`);
    }
    // After all the attacks but the one it takes the place of, there is still the spell, and then nothing.
    let state = start;
    for (let i = 0; i < all - replaced; i++) state = taking(state, attacksOf(state)[0]).state;
    const last = casts(state, via, parts[0].action.spell)[0];
    assert.equal(last?.cost, 'free', 'the spell last');
    const { state: done } = taking(state, last);
    assert.equal(attacksOf(done).length + casts(done).filter(({ cost }) => cost !== 'bonus_action').length, 0, 'and then no more');
  });
});

test('a line that casts one spell casts it with its own DC, for the right part of the turn', (t) => {
  each(t, FILE, ({ id, monster, bonus, ability }) => {
    const start = beside(id);
    const [{ spell, level }] = ability.casts.spells;
    const { option, events, state } = cast(start, ability.name, spell);
    assert.equal(option.cost, bonus ? 'bonus_action' : 'action');
    assert.equal(option.action.slot_level, level ?? spells[spell].level);
    const dc = Number(/spell save DC (\d+)/.exec(ability.text)?.[1] ?? monster.actions.find(({ name }) => name === 'Spellcasting')?.casts.save_dc);
    if (spells[spell].mechanics.save) assert.equal(saves(events).dc, dc);
    const per = /\((\d)\/Day/.exec(ability.name)?.[1];
    if (per) assert.equal(casts(rested(untilTurnOf(state, id).state, id), ability.name).length, 0, 'only so often');
  });
});

test('Shield in a stat block is a Reaction to a hit, as often as Counterspell and it may be used', (t) => {
  each(t, FILE, ({ id, ability }) => {
    const { armor_class: ac } = monsters[id];
    // The dummy's bonus of 50 always hits, so someone with a small one strikes.
    const start = turnOf(fight([`${id} A1`], ['guard B1', 'strong T12']), 'guard');
    const [{ attack_bonus: bonus }] = viewOf(start, 'guard').attacks;
    const strike = (state, die) => taking(dice(state, [20, die]), attackWith('guard', viewOf(start, 'guard').attacks[0].name, id), yes);
    const { state, events } = strike(start, ac - bonus + 2);
    assert.equal(roll(events, 'attack').hit, false, 'it misses then');
    assert.equal(viewOf(state, id).armor_class, ac + 5);
    assert.equal(find(state, id).used.reaction, true);
    assert.equal(viewOf(untilTurnOf(state, id).state, id).armor_class, ac, 'until the start of its turn');
    // Not against a hit that it can't turn into a miss.
    assert.equal(find(strike(start, 20).state, id).used.reaction, false);
    const most = Number(/\((\d)\/Day/.exec(ability.name)?.[1] ?? Infinity);
    const used = (times) => change(start, (_, get) => { get(id).daily_used = { [ability.name]: times }; });
    assert.equal(find(strike(used(2), ac - bonus + 2).state, id).used.reaction, true);
    assert.equal(find(strike(used(3), ac - bonus + 2).state, id).used.reaction, most === Infinity);
  });
});

test('the pit fiend casts two spells with one action, and at least one is Fireball', () => {
  const via = 'Hellfire Spellcasting';
  const start = beside('pit-fiend', 'vast');
  const names = (state) => [...new Set(casts(state, via).map(({ action }) => action.spell))].sort();
  const after = (...list) => list.reduce((state, spell) => cast(state, via, spell).state, start);
  assert.deepEqual(names(start), ['fireball', 'hold-monster', 'wall-of-fire']);
  assert.deepEqual(names(after('hold-monster')), ['fireball']);
  assert.deepEqual(names(after('wall-of-fire')), ['fireball']);
  assert.deepEqual(names(after('fireball')), ['fireball', 'hold-monster', 'wall-of-fire']);
  for (const last of ['fireball', 'hold-monster', 'wall-of-fire']) assert.deepEqual(names(after('fireball', last)), []);
  assert.ok(!attacksOf(after('fireball'), 'vast').length, 'and no Multiattack');
  const { option, events } = cast(start, via, 'fireball');
  assert.equal(option.action.slot_level, 5);
  assert.equal(roll(events, 'damage').parts[0].formula, '10d6');
  assert.equal(saves(events, 'vast').dc, 21);
  // A second one not taken is gone with the turn, and the action has to recharge.
  const later = untilTurnOf(dice(after('fireball'), [6, 1]), 'pit-fiend').state;
  assert.equal(find(later, 'pit-fiend').casts_on, undefined);
});

test('the unicorn blesses another creature that it touches, three times a day, and never itself', () => {
  const name = "Unicorn's Blessing (3/Day)";
  const start = standing(fight(['unicorn A1', 'small C1', 'strong F1'], ['weak T12']), 'unicorn', (_, get) => {
    for (const id of ['unicorn', 'small', 'strong']) get(id).hp = 20;
  });
  assert.deepEqual([...new Set(casts(start, name).map(({ target }) => target))], ['small']);
  const { state, option } = cast(start, name, 'cure-wounds');
  assert.equal(option.cost, 'bonus_action');
  assert.ok(find(state, 'small').hp > 20);
  assert.ok(whyNot(start, { ...option, action: { ...option.action, targets: ['unicorn'] } }).length);
  const ill = change(start, (copy, get) => { get('small').conditions.push('poisoned'); });
  assert.ok(!conditionsOf(cast(ill, name, 'lesser-restoration').state, 'small').includes('poisoned'));
  const spent = change(start, (_, get) => { get('unicorn').daily_used = { [name]: 3 }; });
  assert.equal(casts(spent, name).length, 0);
});

test('the cloaker\'s Phantasms last until it starts or ends a turn in Bright Light', () => {
  const name = 'Phantasms (Recharge after a Short or Long Rest)';
  const images = (state) => state.encounter.marks.filter(({ on, label }) => on === 'cloaker' && label === 'Mirror Image').length;
  const dark = cast(standing(fight(['cloaker A1'], ['weak C1'], { map: 'dark-field' }), 'cloaker'), name, 'mirror-image').state;
  assert.equal(images(dark), 1);
  const next = untilTurnOf(dark, 'cloaker').state;
  assert.equal(images(next), 1);
  assert.equal(casts(rested(next, 'cloaker'), name).length, 0, 'once a fight');
  const bright = cast(beside('cloaker'), name, 'mirror-image').state;
  assert.equal(images(bright), 1);
  assert.equal(images(untilTurnOf(bright, 'weak').state), 0);
});

test('whoever the vampire charms lets it Bite, and the Bite doesn\'t end the charm', () => {
  const start = beside('vampire', 'weak');
  assert.equal(uses(start, 'Bite (Bat or Vampire Form Only)').length, 0, 'not without the charm');
  const { state, option, events } = cast(start, 'Charm', 'charm-person');
  assert.equal(option.cost, 'bonus_action');
  assert.equal(saves(events).dc, 17);
  assert.ok(conditionsOf(state, 'weak').includes('charmed'));
  const [bite] = uses(state, 'Bite (Bat or Vampire Form Only)');
  const bitten = taking(state, bite);
  assert.ok(hurtBy(bitten.events) > 0);
  assert.ok(conditionsOf(bitten.state, 'weak').includes('charmed'));
  // Its claws do end it.
  const struck = taking(state, attacksOf(state)[0]);
  assert.ok(!conditionsOf(struck.state, 'weak').includes('charmed'));
});

// --- Shape-Shift ----------------------------------------------------------------------------------

test('the dryad\'s Charm Monster ends when it casts the spell again', () => {
  const start = standing(fight(['dryad A1'], ['weak D1', 'beast D3']), 'dryad');
  const charm = (state, who) => taking(dice(state, [20, 1], [20, 1]), { ...casts(state, undefined, 'charm-monster')[0], action: { ...casts(state, undefined, 'charm-monster')[0].action, targets: [who] } }).state;
  const charmed = (state) => state.encounter.effects.filter(({ condition }) => condition === 'charmed').map(({ target }) => target);
  const once = charm(start, 'weak');
  assert.deepEqual(charmed(once), ['weak']);
  assert.deepEqual(charmed(charm(rested(once, 'dryad'), 'beast')), ['beast']);
});

test('Shape-Shift gives the sizes, Speeds and abilities of the text, and nothing else changes', (t) => {
  each(t, FILE, ({ id, monster, bonus, ability: { name, text, deed } }) => {
    const [own, ...others] = deed.forms;
    const forms = (state) => uses(state, name).map(({ action }) => action.form);
    const start = change(standing(fight([`${id} E5`], ['weak J5'], OWN), id), (_, get) => { get(id).form = own.is; });
    assert.deepEqual(forms(start), others.map(({ is }) => is));
    const numbers = (state) => { const { armor_class: ac, hp, max_hp: max, modifiers, saving_throws: saved } = viewOf(state, id); return { ac, hp, max, modifiers, saved }; };
    const lines = (state) => { const { attacks, save_actions: more } = viewOf(state, id); return [...attacks, ...more].map((x) => x.name).filter((x) => x !== 'Unarmed Strike'); };
    for (const option of uses(start, name)) {
      assert.equal(option.cost, bonus ? 'bonus_action' : 'action');
      const form = deed.forms.find(({ is }) => is === option.action.form);
      const { state, events } = taking(start, option);
      const label = `${id} as ${form.is}`;
      assert.equal(roll(events, 'shape').form ?? null, form === own ? null : form.name, label);
      assert.deepEqual(numbers(state), numbers(start), label);
      // The size of the text stands right before what it becomes: "a Large bear", "a Medium wolf".
      const { size } = viewOf(state, id);
      if (form.size) assert.ok(new RegExp(`${form.size}(?: or (?:Small|Medium))? (?:[a-z-]+ ?)*`).test(text) && size === form.size.toLowerCase(), `${label} is ${size}`);
      else assert.equal(size, viewOf(start, id).size, label);
      // "a rat (Speed 20 ft.)", "a raven (20 ft., Fly 60 ft.)".
      const said = new RegExp(`${form.name.split(' ').at(-1)} \\((?:Speed )?(\\d+) ft\\.(?:, (\\w+)(?: Speed)? (\\d+) ft\\.)?`).exec(text);
      if (said) {
        const { walk, ...rest } = speedsOf(state, find(state, id));
        assert.equal(walk, Number(said[1]), label);
        if (said[2]) assert.equal(rest[said[2].toLowerCase()], Number(said[3]), label);
      }
      // "Bite (Wolf or Hybrid Form Only)".
      const has = (line) => { const only = / \((.*) Form Only\)/.exec(line)?.[1].toLowerCase().split(/, | or /); return !only || only.some((x) => form.is.endsWith(x)); };
      const known = [...monster.actions, ...monster.bonus_actions].filter((x) => x.attack || x.save).map((x) => x.name);
      assert.deepEqual(lines(state).sort(), known.filter((x) => lines(change(state, (_, get) => { delete get(id).form; })).includes(x) || has(x)).filter(has).sort(), label);
      // And back again.
      const back = rested(untilTurnOf(state, id).state, id);
      const home = uses(back, name).find(({ action }) => action.form === own.is);
      const { state: again, events: told } = taking(back, home);
      assert.equal(roll(told, 'shape').form, undefined, label);
      assert.deepEqual([numbers(again), viewOf(again, id).size], [numbers(start), viewOf(start, id).size], label);
    }
  });
});

test('a bigger form takes the room it needs, and pushes nobody', () => {
  const start = standing(fight(['werebear B1'], ['weak C1', 'strong A2'], OWN), 'werebear');
  const { state } = taking(start, uses(start, 'Shape-Shift').find(({ action }) => action.form === 'bear'));
  for (const id of ['weak', 'strong']) {
    assert.ok(feetApart(state, 'werebear', id) > 0, id);
    assert.deepEqual(find(state, id).position, find(start, id).position);
  }
});

test('a lycanthrope starts as a Humanoid, or ready to fight when the setting says so', () => {
  const formIn = (changes) => viewOf(fight(['werewolf A1'], ['weak H1'], { changes }), 'werewolf').size;
  assert.equal(formIn({ 'shapes.start': 'own' }), 'medium');
  assert.equal(formIn({ 'shapes.start': 'fighting' }), 'large');
  const wolf = standing(fight(['werewolf A1'], ['weak B1'], OWN), 'werewolf', (_, get) => { get('werewolf').form = 'wolf'; });
  assert.ok(!attacksOf(wolf).some(({ action }) => action.attack.startsWith('Longbow')));
  // Its Multiattack goes on in each form: a Bite in the place of one Scratch.
  const { state } = taking(wolf, attacksOf(wolf).find(({ action }) => action.attack.startsWith('Bite')));
  assert.deepEqual(attacksOf(state).map(({ action }) => action.attack), ['Scratch']);
});

test('the vampire as mist does nothing, resists everything, and stops in an enemy\'s space', () => {
  const start = standing(fight(['vampire A1'], ['weak B1']), 'vampire');
  const to = (state, form) => uses(state, 'Shape-Shift').find(({ action }) => action.form === form);
  const { state } = taking(start, to(start, 'mist'));
  const kinds = legalOptions(state, { moves: false }).map(({ id }) => id);
  assert.deepEqual(kinds.filter((id) => !/^(end-turn|move:|ready:move)/.test(id)), []);
  assert.equal(speedsOf(state, find(state, 'vampire')).fly, 20);
  const wounded = hurtBy(hitting(turnOf(state, 'weak'), 'weak', 'fire', 'vampire').events, 'vampire');
  assert.equal(wounded, 5);
  const walking = change(state, (_, get) => { get('vampire').moved = 0; });
  assert.ok(legalOptions(walking).some(({ kind, to: at }) => kind === 'move' && at === 'B1'));
  // Back in its own form it can act again.
  const back = rested(untilTurnOf(state, 'vampire').state, 'vampire');
  const { state: own } = taking(back, to(back, 'vampire'));
  assert.ok(attacksOf(own).length > 0);
  assert.equal(hurtBy(hitting(turnOf(own, 'weak'), 'weak', 'fire', 'vampire').events, 'vampire'), 10);
});

test('the vampire can\'t shape-shift in sunlight or running water, and is destroyed there at 0 Hit Points', () => {
  const blow = (map) => {
    const start = turnOf(fight(['vampire A1'], ['weak B1'], { map }), 'weak', (_, get) => { get('vampire').hp = 1; });
    return hitting(start, 'weak', 'fire', 'vampire');
  };
  const shifts = (map) => uses(standing(fight(['vampire A1'], ['weak B1'], { map }), 'vampire'), 'Shape-Shift').length;
  const escaped = blow();
  assert.equal(roll(escaped.events, 'body', 'vampire').what, 'escapes');
  assert.ok(readable([...BEGINS, ...escaped.events]).includes('turns to mist and gets away; Vampire is out of the fight'));
  // Either way it is out of the fight (page 335).
  assert.equal(escaped.state.over.winner, 'right');
  assert.equal(shifts(), 2);
  for (const map of ['sunny-field', 'river']) {
    assert.equal(shifts(map), 0, map);
    const { events, state } = blow(map);
    assert.equal(roll(events, 'body', 'vampire'), undefined, map);
    assert.equal(state.over.winner, 'right', map);
  }
  // Still water doesn't stop it.
  assert.equal(shifts('lake'), 2);
});

test('Moonbeam gives a creature its true form back, until it has left the light', () => {
  const start = standing(fight(['werewolf A1'], ['druid H1']), 'druid', (copy, get) => { get('werewolf').form = 'wolf'; get('werewolf').hp = 500; });
  const [beam] = casts(turnOf(start, 'druid'), undefined, 'moonbeam');
  assert.ok(beam);
  const failing = taking(dice(start, [20, 1]), beam);
  assert.equal(saves(failing.events, 'werewolf').success, false);
  assert.equal(find(failing.state, 'werewolf').form, 'humanoid');
  assert.equal(roll(failing.events, 'shape').cause, 'Moonbeam');
  const held = turnOf(failing.state, 'werewolf');
  assert.equal(uses(held, 'Shape-Shift').length, 0);
  const out = change(held, (_, get) => { get('werewolf').position = { x: 10, y: 8 }; });
  assert.equal(uses(out, 'Shape-Shift').length, 2);
  const made = taking(dice(start, [20, 20]), beam);
  assert.equal(find(made.state, 'werewolf').form, 'wolf');
  // Whoever a spell has given another shape as well.
  const sheep = change(start, (_, get) => { Object.assign(get('werewolf'), { form: undefined, shape: 'ape' }); });
  const { state: man } = taking(dice(sheep, [20, 1]), beam);
  assert.ok(!find(man, 'werewolf').shape);
});

test('Moonbeam holds only whoever was shape-shifted, and a vampire that it holds can\'t escape as mist', () => {
  const start = (form) => standing(fight(['vampire A1'], ['druid H1']), 'druid', (_, get) => { get('vampire').form = form; get('vampire').hp = 100; });
  const under = (form) => taking(dice(start(form), [20, 1]), casts(start(form), undefined, 'moonbeam')[0]).state;
  const [own, bat] = [under('vampire'), under('bat')];
  assert.deepEqual([own, bat].map((state) => Boolean(find(state, 'vampire').beamed)), [false, true]);
  const escapes = (state) => {
    const low = change(rested(state, 'druid'), (_, get) => { get('vampire').hp = 1; get('druid').position = { x: 1, y: 0 }; });
    return hitting(low, 'druid', attacksOf(low, 'vampire')[0].action.attack, 'vampire').events.some(({ what }) => what === 'escapes');
  };
  assert.deepEqual([escapes(own), escapes(bat)], [true, false]);
});

test('a cloud of mist stays above water', () => {
  const start = (form) => turnOf(fight(['vampire A1'], ['weak T12'], { map: 'river' }), 'vampire', (_, get) => { get('vampire').form = form; });
  // The river ends at column O.
  const beside = (form) => change(start(form), (_, get) => { get('vampire').position = { x: 15, y: 0 }; });
  const into = (state) => legalOptions(state).filter(({ to }) => to === 'O1').map(({ altitude = 0 }) => altitude);
  assert.ok(into(beside('vampire')).includes(0));
  const heights = into(beside('mist'));
  assert.ok(!heights.includes(0) && heights.some((feet) => feet > 0), heights.join());
});

// --- the Ethereal Plane, and those who are brought into the fight ---------------------------------

test('the ghost and the nightmare go to the Ethereal Plane and come back, the nightmare with others', (t) => {
  each(t, FILE, ({ id, ability: { name, deed } }) => {
    const start = standing(fight([`${id} C3`, `strong ${id === 'ghost' ? 'D3' : 'E3'}`, 'huge J3'], [`weak C2`]), id);
    const options = uses(start, name);
    assert.equal(options.length, deed.brings ? 2 : 1);
    const { state } = taking(start, options.at(-1));
    assert.deepEqual(state.encounter.combatants.map((c) => Boolean(c.ethereal)), [true, Boolean(deed.brings), false, false]);
    assert.ok(whyNot(turnOf(state, 'weak'), attackWith('weak', 'fire', id)).length, 'nobody reaches it');
    assert.equal(attacksOf(rested(state, id)).length, 0, 'nor it anyone');
    const back = rested(untilTurnOf(state, id).state, id);
    const { state: here } = taking(back, uses(back, name).at(-1));
    assert.ok(here.encounter.combatants.every((c) => !c.ethereal));
    assert.ok(attacksOf(rested(here, id)).length > 0);
  });
});

test('the wraith makes a Specter of a Humanoid that died within a minute, 10 feet away at most, and has seven at most', () => {
  const name = 'Create Specter';
  const dead = (who, round = 1) => (_, get) => Object.assign(get(who), { hp: 0, defeated: true, died: round });
  const field = (body, at, { round = 2, more = () => {} } = {}) => standing(fight(['wraith A1'], [`${body} ${at}`, 'strong T12']), 'wraith', (copy, get) => {
    copy.encounter.round = round;
    dead(body)(copy, get);
    more(copy, get);
  });
  const start = field('weak', 'C1');
  const [option] = uses(start, name);
  const { state, events } = taking(start, option);
  const specter = state.encounter.combatants.at(-1);
  assert.deepEqual([specter.monster, specter.side, specter.position], ['specter', 'left', { x: 2, y: 0 }]);
  assert.ok(readable([...BEGINS, ...events]).includes('Specter appears at C1'));
  assert.equal(uses(rested(state, 'wraith'), name).length, 0, 'one from each corpse');
  assert.ok(state.encounter.order.includes(specter.id));
  // It fights for the wraith, on its own turn.
  assert.ok(attacksOf(turnOf(change(state, (_, get) => { get(specter.id).position = { x: 18, y: 11 }; }), specter.id), 'strong').length > 0);
  assert.equal(uses(field('weak', 'D1'), name).length, 0, 'too far');
  assert.equal(uses(field('beast', 'C1'), name).length, 0, 'no Humanoid');
  assert.equal(uses(field('weak', 'C1', { round: 11 }), name).length, 1, 'ten rounds');
  assert.equal(uses(field('weak', 'C1', { round: 12 }), name).length, 0, 'longer than a minute');
  const many = (count) => change(state, (copy, get) => {
    Object.assign(get('wraith').used, { action: false });
    delete get('weak').risen;
    const made = copy.encounter.combatants.at(-1);
    for (let i = 1; i < count; i++) copy.encounter.combatants.push({ ...structuredClone(made), id: `specter-${i + 1}`, position: { x: i, y: 8 } });
  });
  assert.equal(uses(many(6), name).length, 1);
  assert.equal(uses(many(7), name).length, 0);
});

test('the treant wakes two trees that it sees, once a day, and they take root again far from it or without it', () => {
  const name = 'Animate Trees (1/Day)';
  const start = standing(fight(['treant C4'], ['weak T1'], { map: 'grove' }), 'treant');
  const [option] = uses(start, name);
  assert.deepEqual(option.choose, { trees: ['L2', 'B2'], count: 2 });
  assert.ok(whyNot(start, { ...option, action: { ...option.action, trees: [{ x: 5, y: 5 }] } }).length, 'no tree there');
  const { state } = taking(start, option);
  const trees = state.encounter.combatants.filter(({ summon }) => summon);
  assert.equal(trees.length, 2);
  const { order } = state.encounter;
  assert.deepEqual(order.slice(order.indexOf('treant'), order.indexOf('treant') + 3).sort(), ['treant', ...trees.map(({ id }) => id)].sort());
  for (const { id } of trees) {
    const view = viewOf(state, id);
    assert.deepEqual([view.hp, view.modifiers.int, view.modifiers.cha, view.modifiers.str], [monsters.treant.hit_points, -5, -5, viewOf(state, 'treant').modifiers.str]);
    assert.equal(uses(turnOf(state, id), name).length, 0);
    assert.ok(viewOf(state, id).attacks.some((x) => x.name === 'Slam'));
  }
  assert.equal(uses(rested(state, 'treant'), name).length, 0);
  // Too far away: the maps are smaller than 120 feet, so with a shorter reach.
  assert.deepEqual(trees.map(({ summon }) => summon.leash), [120, 120]);
  const near = change(state, (copy) => { for (const { summon } of copy.encounter.combatants) if (summon) summon.leash = 20; });
  const left = untilTurnOf(near, 'weak');
  assert.deepEqual(left.state.encounter.combatants.filter(({ summon }) => summon).map(({ position }) => position), [{ x: 0, y: 0 }]);
  assert.ok(left.events.some(({ type, what }) => type === 'body' && what === 'roots'));
  // And when the treant dies.
  const long = change(state, (_, get) => { get('treant').hp = 1; });
  const fallen = hitting(change(turnOf(long, 'weak'), (_, get) => { get('weak').position = { x: 5, y: 3 }; }), 'weak', 'fire', 'treant');
  assert.equal(fallen.state.encounter.combatants.filter(({ summon }) => summon).length, 0);
});

// --- Spell Storing --------------------------------------------------------------------------------

test('a Shield Guardian starts with the strongest spell of level 4 or lower that its wearer has, and casts it once', () => {
  const made = (left, changes) => fight(left, ['weak H1', 'strong T12'], { changes });
  const state = made(['mage A1', 'shield-guardian C1']);
  const guardian = find(state, 'shield-guardian');
  assert.deepEqual([guardian.stored.spell, guardian.stored.level, guardian.stored.save_dc], ['fireball', 4, monsters.mage.actions.find(({ casts: x }) => x).casts.save_dc]);
  assert.ok(readable(state.opening).includes('has Fireball stored in it'));
  const { state: after, events, option } = cast(standing(state, 'shield-guardian'), 'Spell Storing', 'fireball');
  assert.equal(option.cost, 'action');
  assert.equal(roll(events, 'damage').parts[0].formula, '9d6');
  assert.equal(casts(rested(after, 'shield-guardian')).length, 0);
  // The mage has all of its own spells left.
  assert.deepEqual(find(after, 'mage').daily_used ?? {}, {});
  assert.equal(find(made(['mage A1', 'shield-guardian C1'], { 'guardian.stores': 'nothing' }), 'shield-guardian').stored, undefined);
  assert.equal(find(made(['mage A1', 'shield-guardian C1'], { 'guardian.amulet': 'nobody' }), 'shield-guardian').stored, undefined);
  assert.equal(find(made(['guard A1', 'shield-guardian C1']), 'shield-guardian').stored, undefined);
  // "using the caster's spellcasting ability": the mage's Intelligence, not its own.
  const line = viewOf(state, 'shield-guardian').spellcasting.find(({ source }) => source === 'Spell Storing');
  assert.equal(line.modifier, viewOf(state, 'mage').modifiers.int);
  // A Bonus Action stays one.
  const quick = change(standing(state, 'shield-guardian'), (_, get) => { Object.assign(get('shield-guardian').stored, { spell: 'healing-word', level: 1 }); });
  assert.deepEqual(casts(quick, 'Spell Storing', 'healing-word').map(({ cost }) => cost), ['bonus_action', 'bonus_action']); // for each of the two
  // A character's spell, in a slot of level 4 at most.
  const own = find(made(['comparison-wizard A1', 'shield-guardian C1']), 'shield-guardian').stored;
  assert.ok(own && own.level <= 4);
});

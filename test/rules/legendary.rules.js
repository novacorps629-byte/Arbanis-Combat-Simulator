// Legendary Actions, and the extra uses that some creatures have in their lairs (Build Plan, P33). The
// tests with each() try every ability that names them as its proof in the coverage list, and what should
// happen is read from the text of the SRD; the rest are about one creature.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, RefusedOption, viewOf } from '../../src/rules/fight.js';
import { speedsOf } from '../../src/rules/movement.js';
import { attackWith, change, conditionsOf, dice, each, effectsOn, feetApart, fight, find, from, hold, hurtBy, roll, said, taking, turnOf, untilTurnOf, yes } from './dummies.js';
import { averageOf } from '../../src/rules/spell-options.js';

const FILE = 'test/rules/legendary.rules.js';

const endOf = (state) => legalOptions(state, { moves: false, tried: false }).at(-1);
/** What happens when this creature ends its turn, up to the first question. */
const ending = (state, id = 'weak') => applyOption(turnOf(state, id), endOf(turnOf(state, id)));
const isAsked = (state, id) => { const [first] = legalOptions(state); return first?.moment?.kind === 'turn_over' && first.who === id; };
/** The ways to take a Legendary Action of this name now. */
const waysOf = (state, name) => legalOptions(state).filter(({ line }) => line === name);
/** Takes one, and yes to the first of everything that belongs to it. Everybody else does nothing. */
const goesOn = (answers) => (answers[0].moment?.kind === 'legendary_goes_on' ? answers[0] : undefined);
const takes = (state, option, answer = goesOn) => taking(state, option, answer);
const used = (state, id) => find(state, id).legendary_used;

/** The monster near the middle of the map, with someone who always fails and someone who always saves. */
const LAKE = { map: 'lake' };
const SCENE = { kraken: ['F5', LAKE] };
const scene = (id, weak, strong = 'O11', more = () => {}, friends = []) => {
  const [at, options] = SCENE[id] ?? ['F5', {}];
  return change(fight([`${id} ${at}`, ...friends], [`weak ${weak}`, `strong ${strong}`], options), (copy, get) => {
    // Its own turn comes last, so that its uses don't come back at once.
    copy.encounter.order = ['weak', 'strong', ...friends.map((one) => one.split(' ')[0]), id];
    more(copy, get, get(id));
  });
};

test('a Legendary Action that is one attack', (t) => {
  each(t, FILE, ({ id, ability: { name, text } }) => {
    const [, named] = /makes one ([^.]*?) attack\./.exec(text);
    // From beside it, whatever its size.
    const start = change(scene(id, 'O1'), (_, get) => {
      const { position } = get(id);
      get('weak').position = { x: position.x - 1, y: position.y };
    });
    const { state } = ending(start);
    const ways = waysOf(state, name).filter(({ target }) => target === 'weak');
    assert.equal(ways.length, named.split(' or ').length);
    ways.forEach((way, i) => {
      const { state: after, events } = takes(dice(state, [20, 15]), way);
      const attacks = events.filter(({ type }) => type === 'attack');
      assert.equal(attacks.length, 1);
      assert.ok(attacks[0].with.startsWith(named.split(' or ')[i]), attacks[0].with);
      assert.ok(hurtBy(events) > 0, 'it hurts');
      assert.equal(used(after, id), 1);
      // It is no attack of its next turn, nor a Reaction.
      assert.deepEqual(find(after, id).used, find(state, id).used);
    });
  });
});

test('a Legendary Action that moves or teleports first, and then attacks', (t) => {
  each(t, FILE, ({ id, ability: { name, text } }) => {
    const [, half, feet] = /(?:moves up to (half )?its Speed|teleport up to (\d+) feet)/.exec(text);
    const [, named] = /makes one ([^.]*?) attack\./.exec(text);
    const start = scene(id, 'K5');
    const { state } = ending(start);
    const ways = waysOf(state, name);
    const most = feet ? Number(feet) : Math.max(...Object.values(speedsOf(state, find(state, id)))) * (half ? 0.5 : 1);
    const far = Math.max(...ways.map((way) => way.feet));
    assert.ok(far <= most && far > most - 5, `${far} feet, and ${most} is the most`);
    assert.ok(ways.some((way) => way.feet === 0), 'it can stay where it is');
    // To the nearest place from which it can attack.
    const reach = Math.max(...from.catalog.monsters[id].actions.filter(({ attack }) => attack && named.includes(attack.name ?? '')).map(({ attack }) => attack.reach ?? 5), 5);
    const near = ways.filter((way) => !way.altitude && way.feet).map((way) => ({ way, gap: gapAt(state, id, way.to) })).filter(({ gap }) => gap <= reach);
    assert.ok(near.length, 'it gets there');
    const { state: after, events } = takes(dice(state, [20, 15]), near[0].way);
    assert.ok(feetApart(after, id, 'weak') <= reach);
    const [attack, ...others] = events.filter(({ type }) => type === 'attack');
    assert.deepEqual([attack.who, attack.target, others.length], [id, 'weak', 0]);
    assert.ok(named.split(' or ').some((one) => attack.with.startsWith(one)), attack.with);
    assert.equal(used(after, id), 1);
    // None of it is taken off the movement of its own turn.
    assert.equal(find(after, id).moved, find(state, id).moved);
  });
});
/** How many feet there would be between a monster at this square and the weak one. */
function gapAt(state, id, to) {
  const [, letter, row] = /^([A-Z])(\d+)$/.exec(to);
  return feetApart(change(state, (_, get) => { get(id).position = { x: letter.charCodeAt(0) - 65, y: Number(row) - 1 }; }), id, 'weak');
}

test('a Legendary Action that casts a spell', (t) => {
  each(t, FILE, ({ id, ability: { name, text } }) => {
    const [, spell] = /cast(?:s)? _([^_]+)_/.exec(text);
    const level = Number(/\(level (\d) version\)/.exec(text)?.[1] ?? Object.values(from.catalog.spells).find((x) => x.name === spell).level);
    const { state } = ending(scene(id, 'L6'));
    const [way] = waysOf(state, name);
    assert.ok(way, 'it can be taken');
    const { state: after, events } = takes(dice(state, [20, 15], [20, 15], [20, 15]), way);
    const cast = events.find((e) => e.type === 'action' && e.does === spell);
    assert.equal(cast?.level, level, `${spell} at level ${level}`);
    assert.equal(used(after, id), 1);
    assert.deepEqual(find(after, id).daily_used, find(state, id).daily_used, 'it takes no use of its spells');
    const isAgain = waysOf(ending(after, 'strong').state, name).length > 0;
    assert.equal(isAgain, !/can't take this action again/.test(text), 'once a round, or more often');
  });
});

test('a Legendary Action with a saving throw does the damage and the conditions of its text', (t) => {
  each(t, FILE, ({ id, ability: { name, text } }) => {
    const uses = /uses ([A-Z][\w ]+?)(?:\.| and )/.exec(text)?.[1];
    const words = (uses ? from.catalog.monsters[id].actions.find((x) => x.name.startsWith(uses)).text : text).replaceAll('\n', ' ');
    const start = scene(id, 'J6', 'J7', (copy) => { if (name === 'Psychic Drain') hold(copy, id, 'weak'); });
    const { state } = ending(start);
    const ways = waysOf(state, name);
    assert.ok(ways.length, 'it can be taken');
    const formulas = [...words.matchAll(/\((\d+d\d+)[^)]*\) (\w+) damage/g)].map(([, formula, type]) => `${formula} ${type.toLowerCase()}`);
    const isHalf = /_Success:_ Half damage/.test(words);
    const isArea = Boolean(ways[0].choose?.area) || ways[0].feet !== undefined;
    for (const who of isArea ? ['weak'] : ['weak', 'strong']) {
      const way = isArea ? ways.find(({ to }) => !to || gapAt(state, id, to) <= 5) : ways.find(({ target }) => target === who);
      if (!way) { assert.equal(name, 'Psychic Drain'); continue; } // Only someone it holds.
      const { state: after, events } = takes(state, way);
      const saves = events.filter((e) => e.type === 'save' && e.cause !== 'Concentration' && ['weak', 'strong'].includes(e.who));
      assert.ok(saves.length, 'someone saves');
      for (const save of saves) {
        assert.equal(save.dc, Number(/DC (\d+)/.exec(words)[1]));
        assert.equal(save.success, save.who === 'strong');
        assert.equal(hurtBy(events, save.who) > 0, formulas.length > 0 && (!save.success || isHalf), `${save.who} and the damage`);
        const lasting = said(words).conditions.filter((x) => conditionsOf(after, save.who).includes(x));
        assert.deepEqual(lasting, save.success ? [] : said(words).conditions, `${save.who} and the conditions`);
      }
      const parts = events.find(({ type }) => type === 'damage')?.parts.map((p) => `${p.formula} ${p.type}`) ?? [];
      if (saves.some(({ success }) => !success)) assert.deepEqual(parts, formulas);
      assert.equal(used(after, id), 1);
      const isAgain = waysOf(ending(change(after, (_, get) => { get(id).position = { ...find(state, id).position }; }), 'strong').state, name).length > 0;
      assert.equal(isAgain, !/can't take this action again/.test(text), 'once a round, or more often');
    }
  });
});

// --- one by one -----------------------------------------------------------------------------------

/** Takes a Legendary Action after the weak one's turn. */
const legendary = (id, name, { weak = 'J6', strong = 'J7', more, pick = () => true, friends, answer = goesOn, faces = [] } = {}) => {
  const { state } = ending(scene(id, weak, strong, more, friends));
  const way = waysOf(state, name).find(pick);
  assert.ok(way, `${name} can be taken`);
  return { before: state, ...takes(faces.length ? dice(state, ...faces) : state, way, answer) };
};
/** The end of its own next turn, or of the monster's. */
const later = (state, who) => {
  const { state: there } = untilTurnOf(state, who);
  return { there, after: taking(turnOf(there, who), endOf(turnOf(there, who))).state };
};

test('Cloud of Insects: Disadvantage on saves to keep Concentration, until the end of its next turn', (t) => {
  each(t, FILE, ({ id, ability: { name } }) => {
    const { state } = legendary(id, name, { friends: ['small A12'] });
    const holds = (now) => {
      const start = turnOf(change(now, (_, get) => { get('weak').concentration = 'bless'; get('small').position = { x: 10, y: 5 }; }), 'small');
      return taking(dice(start, [20, 15]), attackWith('small', 'slashing', 'weak')).events.find((e) => e.type === 'save' && e.cause === 'Concentration').mode ?? 'normal';
    };
    assert.equal(holds(state), 'disadvantage');
    assert.equal(holds(later(state, 'weak').after), 'normal');
    // The save that its own damage calls for has it already: both come from the same failure.
    const { events } = legendary(id, name, { more: (_, get) => { get('weak').concentration = 'bless'; } });
    assert.equal(events.find((e) => e.type === 'save' && e.cause === 'Concentration').mode, 'disadvantage');
  });
});

test('Scorching Sands halves the Speed, and Freezing Burst makes it 0', (t) => {
  each(t, FILE, ({ id, ability: { name } }) => {
    const { before, state } = legendary(id, name);
    const walk = (now, who = 'weak') => speedsOf(now, find(now, who)).walk;
    assert.equal(walk(state), name === 'Freezing Burst' ? 0 : walk(before) / 2);
    assert.equal(walk(state, 'strong'), walk(before, 'strong'));
    const { there, after } = later(state, 'weak');
    assert.equal(walk(there), walk(state), 'on its next turn too');
    assert.equal(walk(after), walk(before));
  });
});

test('Giggling Magic takes a die off attack rolls and ability checks, and no saves', (t) => {
  each(t, FILE, ({ id, ability: { name, text } }) => {
    const [, formula] = /rolls (1d\d+) whenever/.exec(text);
    const { state } = legendary(id, name);
    const { there, after } = later(state, 'weak');
    const attack = (now) => {
      const start = turnOf(change(now, (_, get) => { get('weak').position = { x: 0, y: 11 }; get(id).position = { x: 1, y: 8 }; get(id).altitude = 0; }), 'weak');
      return taking(dice(start, [20, 15]), attackWith('weak', 'slashing', id)).events.find((e) => e.type === 'attack');
    };
    const less = attack(there).mods.find(({ dice: rolled }) => rolled);
    assert.ok(less.value < 0 && less.value >= -Number(formula.slice(2)), JSON.stringify(less));
    assert.ok(attack(after).mods.every(({ dice: rolled }) => !rolled));
  });
});

test('Noxious Miasma takes 2 from the AC until the end of its next turn', (t) => {
  each(t, FILE, ({ id, ability: { name } }) => {
    const { before, state } = legendary(id, name);
    const ac = (now, who) => viewOf(now, who).armor_class;
    assert.equal(ac(state, 'weak'), ac(before, 'weak') - 2);
    assert.equal(ac(state, 'strong'), ac(before, 'strong'));
    assert.equal(ac(later(state, 'weak').after, 'weak'), ac(before, 'weak'));
  });
});

test('Cold Gale pushes whoever fails 30 feet straight away', (t) => {
  each(t, FILE, ({ id, ability: { name } }) => {
    const { before, state } = legendary(id, name, { weak: 'K6', strong: 'J6' });
    assert.ok(feetApart(state, id, 'weak') - feetApart(before, id, 'weak') >= 25, `${feetApart(state, id, 'weak')} feet`);
    assert.deepEqual(find(state, 'strong').position, find(before, 'strong').position);
  });
});

test('Banish sends its target away until the start of the dragon\'s next turn, and the dragon chooses where it comes back', (t) => {
  each(t, FILE, ({ id, ability: { name } }) => {
    const { state } = legendary(id, name, { pick: ({ target }) => target === 'weak' });
    assert.equal(find(state, 'weak').position, null);
    assert.ok(conditionsOf(state, 'weak').includes('incapacitated'));
    let asked;
    const { state: back } = untilTurnOf(state, id, (answers, now) => {
      if (now.encounter.pending?.kind !== 'puts_back') return undefined;
      asked = answers;
      assert.equal(answers[0].who, id);
      return answers.find(({ to }) => to === 'T12');
    });
    assert.ok(asked.length > 100 && asked.every(({ to }) => to));
    assert.deepEqual(find(back, 'weak').position, { x: 19, y: 11 });
    assert.ok(!conditionsOf(back, 'weak').includes('incapacitated'));
    // Whoever saves stays, and is not hurt.
    const saved = legendary(id, name, { pick: ({ target }) => target === 'strong' });
    assert.ok(find(saved.state, 'strong').position);
  });
});

test('Weight of Years gives 1 Exhaustion level', (t) => {
  each(t, FILE, ({ id, ability: { name } }) => {
    const { before, state } = legendary(id, name);
    assert.equal(speedsOf(state, find(state, 'weak')).walk, speedsOf(before, find(before, 'weak')).walk - 5);
    const start = turnOf(change(state, (_, get) => { get('weak').position = { x: 0, y: 11 }; get(id).position = { x: 1, y: 10 }; get(id).altitude = 0; }), 'weak');
    const { mods } = taking(dice(start, [20, 15]), attackWith('weak', 'slashing', id)).events.find((e) => e.type === 'attack');
    assert.ok(mods.some(({ value }) => value === -2), JSON.stringify(mods));
  });
});

test('Psychic Drain takes a creature it has Charmed or Grappled, and gives it 1d10 Hit Points', (t) => {
  each(t, FILE, ({ id, ability: { name } }) => {
    const { state: free } = ending(scene(id, 'J6'));
    assert.equal(waysOf(free, name).length, 0, 'with nobody held');
    const { state, events } = legendary(id, name, { more: (copy, get, me) => { hold(copy, id, 'weak'); me.hp = 50; } });
    const gained = find(state, id).hp - 50;
    assert.ok(gained >= 1 && gained <= 10, `${gained} Hit Points`);
    assert.equal(roll(events, 'roll', id).total, gained, 'the log has the roll');
    assert.equal(roll(events, 'unexplained-dice'), undefined);
    assert.ok(hurtBy(events) > 0);
  });
});

test('Cloaked Flight: Invisible, and then up to half its Fly Speed, which is part of the same use', (t) => {
  each(t, FILE, ({ id, ability: { name } }) => {
    let flights;
    const { before, state } = legendary(id, name, { answer: (answers) => {
      if (answers[0].moment?.kind !== 'legendary_goes_on') return undefined;
      flights = answers.filter(({ to }) => to);
      return flights.find(({ to }) => to === 'A1') ?? flights[0];
    } });
    assert.ok(conditionsOf(state, id).includes('invisible'));
    const { fly } = speedsOf(before, find(before, id));
    assert.ok(Math.max(...flights.map(({ feet }) => feet)) <= fly / 2);
    assert.notDeepEqual(find(state, id).position, find(before, id).position);
    assert.equal(used(state, id), 1);
  });
});

test('Toxic Ink works in the water only, blinds and poisons, and then the kraken swims on', (t) => {
  each(t, FILE, ({ id, ability: { name } }) => {
    const { before, state } = legendary(id, name, { answer: (answers) => (answers[0].moment?.kind === 'legendary_goes_on' ? answers.find(({ feet }) => feet > 20) : undefined) });
    assert.deepEqual(['blinded', 'poisoned'].filter((x) => conditionsOf(state, 'weak').includes(x)), ['blinded', 'poisoned']);
    assert.ok(!conditionsOf(state, 'strong').includes('blinded'));
    assert.notDeepEqual(find(state, id).position, find(before, id).position);
    // "until the end of the kraken's next turn"
    const { there, after } = later(state, id);
    assert.ok(conditionsOf(there, 'weak').includes('blinded'));
    assert.ok(!conditionsOf(after, 'weak').includes('blinded'));
    const dry = ending(fight([`${id} F5`], ['weak J6'])).state;
    assert.equal(waysOf(dry, name).length, 0);
  });
});

test('Deathly Teleport hurts everyone near the place that the lich has left, without a save', (t) => {
  each(t, FILE, ({ id, ability: { name } }) => {
    const { state } = ending(scene(id, 'H5', 'J5'));
    const ways = waysOf(state, name);
    assert.equal(Math.max(...ways.map(({ feet }) => feet)), 60);
    assert.ok(ways.every(({ feet }) => feet > 0), 'it has to go somewhere');
    const { state: after, events } = takes(state, ways.find(({ to }) => to === 'O5'));
    assert.deepEqual(find(after, id).position, { x: 14, y: 4 });
    assert.equal(roll(events, 'damage').parts[0].formula, '2d10');
    assert.equal(roll(events, 'damage').parts[0].type, 'necrotic');
    // H5 is 10 feet from F5, and J5 is 20.
    assert.ok(hurtBy(events) > 0);
    assert.equal(hurtBy(events, 'strong'), 0);
    assert.equal(roll(events, 'save'), undefined);
  });
});

test('a Blinded creature sees no space to teleport to', () => {
  const { state } = ending(scene('lich', 'H5', 'J5', (copy, get) => { get('lich').conditions.push('blinded'); }));
  assert.deepEqual(waysOf(state, 'Deathly Teleport'), []);
  assert.ok(legalOptions(state).some(({ line }) => line), 'its other Legendary Actions are still there');
});

test('Disrupt Life spares the Undead', (t) => {
  each(t, FILE, ({ id, ability: { name } }) => {
    const { state } = ending(fight([`${id} F5`], ['weak H5', 'undead H6']));
    const { events } = takes(state, waysOf(state, name)[0]);
    assert.ok(hurtBy(events) > 0);
    assert.equal(hurtBy(events, 'undead'), 0);
  });
});

test('Radiant Teleport burns those around the place where the solar arrives, not where it was', (t) => {
  each(t, FILE, ({ id, ability: { name } }) => {
    const { state } = ending(fight([`${id} F5`], ['weak O6', 'frail E5']));
    const { events } = takes(state, waysOf(state, name).find(({ to }) => to === 'N7'));
    assert.ok(hurtBy(events) > 0);
    assert.equal(hurtBy(events, 'frail'), 0);
    assert.equal(waysOf(state, name).every(({ feet }) => feet > 0 && feet <= 60), true);
  });
});

test('World-Shaking Movement ends Concentration within 60 feet, and those who are Medium or smaller fall Prone', (t) => {
  each(t, FILE, ({ id, ability: { name } }) => {
    const start = change(fight([`${id} A1`], ['weak F6', 'huge I9', 'strong T1']), (_, get) => {
      for (const who of ['weak', 'huge', 'strong']) get(who).concentration = 'bless';
    });
    const { state } = ending(start);
    const ways = waysOf(state, name);
    assert.equal(Math.max(...ways.map(({ feet }) => feet)), 60, 'up to its Speed');
    const { state: after } = takes(state, ways.find(({ feet }) => feet === 0));
    assert.deepEqual(['weak', 'huge', 'strong'].map((who) => find(after, who).concentration), [null, null, 'bless']);
    assert.deepEqual(['weak', 'huge', 'strong'].map((who) => conditionsOf(after, who).includes('prone')), [true, false, false]);
  });
});

test('Shimmering Shield gives 3d6 Temporary Hit Points and 2 AC until the end of the unicorn\'s next turn', (t) => {
  each(t, FILE, ({ id, ability: { name } }) => {
    const { state } = ending(change(fight([`${id} A1`, 'small C3', 'huge P9'], ['weak J6']), ({ encounter }) => { encounter.order = ['weak', 'small', 'huge', id]; }));
    const ways = waysOf(state, name);
    // P9 is more than 60 feet away.
    assert.deepEqual(ways.map(({ target }) => target).sort(), ['small', id].sort());
    const { state: after, events } = takes(dice(state, [6, 4], [6, 5], [6, 1]), ways.find(({ target }) => target === 'small'));
    assert.equal(viewOf(after, 'small').temp_hp, 10);
    assert.equal(events.filter(({ type }) => type === 'temporary-hp').length, 1);
    const ac = (now) => viewOf(now, 'small').armor_class;
    assert.equal(ac(after), ac(state) + 2);
    const { there, after: gone } = later(after, id);
    assert.equal(ac(there), ac(state) + 2);
    assert.equal(ac(gone), ac(state));
  });
});

// --- when -----------------------------------------------------------------------------------------

test('a Legendary Action comes after another creature\'s turn, one at a time, and never after its own', () => {
  const start = scene('adult-red-dragon', 'J6');
  const { state } = ending(start);
  assert.ok(isAsked(state, 'adult-red-dragon'));
  const { state: after } = takes(state, waysOf(state, 'Pounce').find(({ feet }) => !feet));
  assert.ok(!isAsked(after, 'adult-red-dragon'), 'only one after one turn');
  assert.notEqual(after.encounter.order[after.encounter.turn], 'weak');
  assert.ok(isAsked(ending(after, 'strong').state, 'adult-red-dragon'), 'and one after the next');
  assert.ok(!isAsked(ending(start, 'adult-red-dragon').state, 'adult-red-dragon'));
});

test('someone who falls or stands still takes none, and the uses come back at the start of its turn', () => {
  const start = scene('adult-red-dragon', 'J6');
  const able = (more) => isAsked(ending(change(start, (copy, get) => more(copy, get('adult-red-dragon')))).state, 'adult-red-dragon');
  assert.ok(able(() => {}));
  assert.ok(!able((copy) => hold(copy, 'weak', 'adult-red-dragon', { conditions: ['incapacitated'] })), 'Incapacitated');
  assert.ok(!able((_, me) => { me.legendary_used = 3; }), 'nothing left');
  const { state } = untilTurnOf(change(start, (_, get) => { get('adult-red-dragon').legendary_used = 3; }), 'adult-red-dragon');
  assert.equal(used(state, 'adult-red-dragon'), 0);
});

test('Pounce provokes Opportunity Attacks, and Charging Horn doesn\'t', () => {
  for (const [id, name, provokes] of [['adult-red-dragon', 'Pounce', true], ['unicorn', 'Charging Horn', false]]) {
    const { state } = ending(scene(id, 'O1', 'E5'));
    const way = waysOf(state, name).find(({ to, altitude }) => !altitude && gapFrom(state, id, to) > 5);
    let asked = false;
    takes(state, way, (answers) => { asked ||= answers[0].id.startsWith('opportunity'); return goesOn(answers); });
    assert.equal(asked, provokes, id);
  }
});
/** The feet between a square and the strong one, for a monster as big as this one. */
function gapFrom(state, id, to) {
  const [, letter, row] = /^([A-Z])(\d+)$/.exec(to);
  return feetApart(change(state, (_, get) => { get(id).position = { x: letter.charCodeAt(0) - 65, y: Number(row) - 1 }; }), id, 'strong');
}

test('Command from a red dragon can go to two at once, and an area can be put somewhere else, but not just anything', () => {
  const { state } = ending(scene('adult-red-dragon', 'J6'));
  const [command] = waysOf(state, 'Commanding Presence');
  assert.deepEqual([command.choose.count, [...command.choose.targets].sort()], [2, ['strong', 'weak']]);
  const { events } = takes(state, { ...command, action: { ...command.action, targets: ['weak', 'strong'] } });
  assert.deepEqual(events.filter(({ type }) => type === 'save').map(({ who }) => who).sort(), ['strong', 'weak']);
  for (const more of [{ targets: ['weak', 'nobody'] }, { area: { point: { x: 1, y: 1 } } }, { to: 'A1' }]) {
    assert.throws(() => applyOption(state, { ...command, action: { ...command.action, ...more } }), RefusedOption);
  }
  const { state: green } = ending(scene('adult-green-dragon', 'J6'));
  const [miasma] = waysOf(green, 'Noxious Miasma');
  const far = { ...miasma, action: { ...miasma.action, area: { point: { x: 17, y: 1 } } } };
  assert.equal(takes(green, far).events.some(({ type }) => type === 'save'), false);
  assert.throws(() => applyOption(green, { ...miasma, action: { ...miasma.action, area: { point: { x: 500, y: 1 } } } }), RefusedOption);
});

// --- lairs ----------------------------------------------------------------------------------------

test('in its lair, a creature has one more Legendary Action and one more Legendary Resistance', () => {
  const lairs = Object.values(from.catalog.monsters).filter(({ legendary_uses: uses }) => uses?.in_lair);
  assert.equal(lairs.filter(({ source }) => source.startsWith('srd')).length, 27);
  for (const { id, legendary_uses: uses, legendary_resistance: resistance } of lairs) {
    assert.deepEqual([uses.in_lair, resistance.in_lair], [uses.uses + 1, resistance.uses + 1], id);
  }
  const at = (lair) => {
    const sides = [{ name: 'left', members: [{ use: 'adult-red-dragon', at: 'A1', ...(lair ? { lair } : {}) }] }, { name: 'right', members: [{ use: 'weak', at: 'J6' }] }];
    return fight([], [], { sides });
  };
  for (const [lair, most] of [[false, 3], [true, 4]]) {
    const spent = (n) => change(at(lair), (_, get) => { get('adult-red-dragon').legendary_used = n; });
    assert.ok(isAsked(ending(spent(most - 1)).state, 'adult-red-dragon'), `${lair}: the last one`);
    assert.ok(!isAsked(ending(spent(most)).state, 'adult-red-dragon'), `${lair}: no more`);
  }
});

test('the averages in the texts are those of the dice', () => {
  for (const { id, legendary_actions: lines } of Object.values(from.catalog.monsters)) {
    for (const { name, save, wave } of lines ?? []) {
      for (const { average, dice: formula, bonus } of [...(save?.damage ?? []), ...(wave?.damage ?? [])]) assert.equal(average, Math.floor(averageOf(formula) + bonus), `${id}: ${name}`);
    }
  }
});

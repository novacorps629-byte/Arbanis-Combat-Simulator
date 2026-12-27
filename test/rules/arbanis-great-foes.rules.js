// The great foes of Arbanis from the sheets Allen approved on 25 December 2026 (D178; Build Plan, P38), the
// fourth batch: what each of their abilities does that no creature before them had.
// arbanis-creatures.rules.js has a test fight for each of them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOption, legalOptions, viewOf } from '../../src/rules/fight.js';
import { fightSettings } from '../../src/rules/settings.js';
import { attackWith, change, conditionsOf, dice, feetApart, fight, find, from, hold, hurtBy, roll, standing, taking, turnOf, untilTurnOf, uses, yes } from './dummies.js';

const endOf = (state) => legalOptions(state, { moves: false }).find(({ id }) => id === 'end-turn');
const spellAt = (state, spell, target) => legalOptions(state, { moves: false }).find(({ action, target: at }) => action.type === 'cast' && action.spell === spell && (!target || at === target));
const attacksOn = (state, who, target) => legalOptions(standing(state, who), { moves: false }).filter(({ action, target: at }) => action.type === 'attack' && at === target);
/** What it can do with a Legendary Action right after someone's turn. */
const after = (state, who = 'weak') => applyOption(turnOf(state, who), endOf(turnOf(state, who))).state;
const calls = (state, name) => legalOptions(state).filter(({ line, id, label }) => line === name || id?.includes(name) || label?.startsWith(name));
const saveOf = (events, who = 'weak') => roll(events, 'save', who);
const hpOf = (state, id) => viewOf(state, id).hp;
const lower = (state, id, hp) => change(state, (_, get) => { get(id).hp = hp; });

// --- the Old Vampire ------------------------------------------------------------------------------

test('Payment Due: he regains half of the Necrotic damage', () => {
  const start = after(lower(fight(['old-vampire A1'], ['weak H1', 'strong H3']), 'old-vampire', 100));
  const { state, events } = taking(start, calls(start, 'Payment Due').find(({ target }) => target === 'weak'));
  assert.equal(saveOf(events).dc, 18);
  assert.ok(hurtBy(events) >= 4);
  assert.equal(hpOf(state, 'old-vampire'), 100 + Math.floor(hurtBy(events) / 2));
  assert.equal(calls(applyOption(state, endOf(state)).state, 'Payment Due').length, 0, 'once a round');
});

test('A creature marked before the fight has Disadvantage against Payment Due and his Charm, and nothing else', () => {
  const rolled = (marked) => {
    const begun = fight(['old-vampire A1'], ['bandit E1', 'weak H3'], { changes: { 'vampire.marked': marked } });
    const start = after(begun);
    const paid = taking(start, calls(start, 'Payment Due').find(({ target }) => target === 'bandit'));
    const mine = standing(begun, 'old-vampire');
    const charmed = taking(mine, spellAt(mine, 'charm-person', 'bandit'));
    const blighted = taking(mine, spellAt(mine, 'blight', 'bandit'));
    return [paid, charmed, blighted].map(({ events }) => saveOf(events, 'bandit').dice.length);
  };
  // Charm Person gives Advantage in a fight, which Disadvantage cancels.
  assert.deepEqual(rolled('bandit'), [2, 1, 1]);
  assert.deepEqual(rolled('weak'), [1, 2, 1]);
});

// --- the Undead Champion --------------------------------------------------------------------------

test('Away from home, all his Radiant damage is Necrotic, his spells\' too', () => {
  const types = (home) => {
    const start = standing(fight(['undead-champion A1'], ['weak B1'], { changes: { 'champion.home': home } }), 'undead-champion');
    const sword = taking(dice(start, [20, 15]), attackWith('undead-champion', 'Radiant Sword', 'weak')).events;
    const burst = taking(start, uses(start, 'Radiant Burst')[0]).events;
    const flames = taking(start, spellAt(start, 'flame-strike')).events;
    const seen = [...sword, ...burst, ...flames].filter(({ type }) => type === 'damage').flatMap(({ parts }) => parts.map(({ type }) => type));
    return [seen.includes('radiant'), seen.includes('necrotic')];
  };
  assert.deepEqual(types('home'), [true, false]);
  assert.deepEqual(types('away'), [false, true]);
});

test('Radiant Burst: only those he chooses, Blinded until the end of their next turn', () => {
  const start = standing(fight(['undead-champion A1', 'ogre A3'], ['weak B1', 'strong C1']), 'undead-champion');
  const { state, events } = taking(start, uses(start, 'Radiant Burst')[0]);
  assert.equal(hurtBy(events, 'ogre'), 0);
  assert.ok(conditionsOf(state, 'weak').includes('blinded') && !conditionsOf(state, 'strong').includes('blinded'));
  assert.ok(hurtBy(events, 'strong') > 0);
  assert.ok(conditionsOf(turnOf(state, 'weak'), 'weak').includes('blinded'));
});

test('"Behind Me": he takes the hit meant for someone beside him, without moving', () => {
  const blow = (at) => {
    const start = turnOf(fight(['undead-champion A3', `ogre ${at}`], ['weak C1']), 'weak');
    return taking(dice(start, [20, 15]), attackWith('weak', 'fire', 'ogre'), yes);
  };
  const near = blow('A1');
  assert.equal(hurtBy(near.events, 'ogre'), 0);
  assert.equal(hurtBy(near.events, 'undead-champion'), 10);
});

test('Mercy: a dying creature within 60 feet becomes Stable', () => {
  const dying = change(fight(['undead-champion A1'], ['halvard H1', 'weak H3']), (copy) => {
    Object.values(copy.characters)[0].state.hp.current = 0;
  });
  const start = after(dying);
  const { state } = taking(start, calls(start, 'Mercy')[0]);
  assert.ok(Object.values(state.characters)[0].state.stable);
  assert.equal(calls(after(fight(['undead-champion A1'], ['halvard H1', 'weak H3'])), 'Mercy').length, 0, 'nobody needs it');
});

test('Hold the Gate: he moves without Opportunity Attacks', () => {
  const start = after(fight(['undead-champion A1'], ['weak B1', 'strong E1']));
  const way = calls(start, 'Hold the Gate').find(({ to }) => to === 'D1' || to === 'D2');
  let asked = false;
  taking(start, way, (answers) => { asked ||= answers.some(({ label }) => label.includes('Opportunity Attack')); return undefined; });
  assert.ok(!asked);
});

// --- the Elder Green Dragon -----------------------------------------------------------------------

const sure = (more = () => {}) => turnOf(fight(['elder-green-dragon A1'], ['weak E1', 'strong E3']), 'weak', more);
const says = (answers) => answers.find(({ label }) => label.includes('Are You Sure?') && label.startsWith('Yes'));

test('"Are You Sure?": a hit is rolled again, and the new roll counts, after a failed Wisdom save', () => {
  const start = sure();
  const { state, events } = taking(dice(start, [20, 15], [20, 1], [20, 1]), attackWith('weak', 'fire', 'elder-green-dragon'), says);
  assert.equal(saveOf(events).dc, 22);
  assert.equal(hurtBy(events, 'elder-green-dragon'), 0);
  assert.ok(find(state, 'elder-green-dragon').used.reaction);
  const wise = taking(dice(turnOf(start, 'strong'), [20, 15], [20, 15]), attackWith('strong', 'fire', 'elder-green-dragon'), says);
  assert.equal(hurtBy(wise.events, 'elder-green-dragon'), 10, 'whoever makes the save keeps the hit');
  const deaf = change(start, (_, get) => get('weak').conditions.push('deafened'));
  assert.equal(hurtBy(taking(dice(deaf, [20, 15]), attackWith('weak', 'fire', 'elder-green-dragon'), says).events, 'elder-green-dragon'), 10, 'whoever is Deafened too');
});

test('"Are You Sure?": a save that succeeded is rolled again too', () => {
  const saved = (more) => {
    const start = standing(change(fight(['elder-green-dragon A1'], ['ogre H1', 'weak T12']), more), 'elder-green-dragon');
    // The save against the breath, the Wisdom save, and the breath's save again.
    return taking(dice(start, [20, 20], [20, 1], [20, 2]), uses(start, 'Poison Breath (Dragon Form Only)')[0], says);
  };
  const { state, events } = saved(() => {});
  const breath = events.filter(({ type, who, ability }) => type === 'save' && who === 'ogre' && ability === 'con').at(-1);
  assert.ok(find(state, 'elder-green-dragon').used.reaction);
  assert.deepEqual([breath.dice.at(-1), breath.success], [2, false]);
});

test('In her other form she is Medium, and has no Rend, Poison Breath or Pounce', () => {
  const start = standing(fight(['elder-green-dragon A1'], ['weak E1']), 'elder-green-dragon');
  const { state } = taking(start, uses(start, 'Other Form')[0]);
  assert.equal(viewOf(state, 'elder-green-dragon').size.toLowerCase(), 'medium');
  const left = standing(state, 'elder-green-dragon');
  assert.equal(uses(left, 'Poison Breath (Dragon Form Only)').length, 0);
  assert.equal(attacksOn(state, 'elder-green-dragon', 'weak').filter(({ action }) => action.attack?.includes('Rend')).length, 0);
  assert.equal(calls(after(state), 'Pounce').length, 0);
  assert.ok(spellAt(left, 'suggestion'));
});

test('Green Air: no Reactions until the end of its next turn', () => {
  const start = after(fight(['elder-green-dragon A1'], ['weak H1', 'strong H12']), 'strong');
  const { state, events } = taking(start, calls(start, 'Green Air')[0]);
  assert.equal(saveOf(events).dc, 23);
  assert.ok(hurtBy(events) >= 5);
  assert.ok(viewOf(state, 'weak') && state.encounter.marks.some(({ on, modifier }) => on === 'weak' && modifier?.no_reactions));
});

// --- the Elder Dragons ----------------------------------------------------------------------------

test('Failing Breath: never two turns in a row, and 25 Hit Points for each use after the first', () => {
  const dragon = 'dying-elder-dragon';
  const start = standing(fight([`${dragon} A1`], ['weak F1']), dragon);
  const breathe = (state) => taking(state, uses(state, 'Failing Breath')[0]).state;
  const once = breathe(start);
  assert.equal(hpOf(once, dragon), 217, 'the first is free');
  const again = (state) => standing(change(untilTurnOf(state, dragon).state, (_, get) => { get(dragon).hp = 217; }), dragon);
  const next = again(once);
  assert.equal(uses(next, 'Failing Breath').length, 0);
  const third = again(next);
  assert.equal(hpOf(breathe(third), dragon), 192);
  assert.ok(find(breathe(lower(third, dragon, 25)), dragon).defeated, 'it can die of it');
});

test('Its Legendary Resistance costs 20 Hit Points, and it can\'t regain any', () => {
  const dragon = 'dying-elder-dragon';
  const failed = (hp) => {
    const start = standing(fight(['weird-sister A1'], [`${dragon} E1`]), 'weird-sister');
    const low = lower(start, dragon, hp);
    return taking(dice(low, [20, 1]), spellAt(low, 'command', dragon), yes);
  };
  assert.equal(hpOf(failed(200).state, dragon), 180);
  assert.equal(hpOf(failed(20).state, dragon), 20, 'not with its last Hit Points');
  const mended = (id) => {
    const start = lower(standing(fight([`${id} A5`, 'priest A3'], ['weak T1']), 'priest'), id, 100);
    return hpOf(taking(start, spellAt(start, 'healing-word', id)).state, id);
  };
  assert.equal(mended(dragon), 100);
  assert.ok(mended('waking-elder-dragon-red') > 100);
});

test('At Their Word: it leaves whoever has sworn alone, until they break their word', () => {
  const dragon = 'dying-elder-dragon';
  const start = fight([`${dragon} A1`], ['weak E1', 'strong E3'], { changes: { 'dragon.sworn': 'weak' } });
  assert.equal(attacksOn(start, dragon, 'weak').length, 0);
  assert.ok(attacksOn(start, dragon, 'strong').length > 0);
  const broken = taking(dice(turnOf(start, 'weak'), [20, 15]), attackWith('weak', 'fire', dragon)).state;
  assert.ok(attacksOn(broken, dragon, 'weak').length > 0);
  const { events } = taking(standing(broken, dragon), attackWith(dragon, 'Rend', 'weak'));
  assert.equal(roll(events, 'attack', dragon).dice.length, 2, 'with Advantage');
  assert.equal(roll(taking(standing(broken, dragon), attackWith(dragon, 'Rend', 'strong')).events, 'attack', dragon).dice.length, 1);
});

test('When It Dies: 10d8 Force within 120 feet', () => {
  const start = lower(turnOf(fight(['dying-elder-dragon A1'], ['weak E1', 'strong T1']), 'weak'), 'dying-elder-dragon', 5);
  const { events } = taking(dice(start, [20, 15]), attackWith('weak', 'fire', 'dying-elder-dragon'));
  assert.equal(saveOf(events).dc, 18);
  assert.equal(Math.floor(hurtBy(events) / 2), hurtBy(events, 'strong'));
});

test('"Go Back": pushed 30 feet, and nobody on its own side', () => {
  const start = after(fight(['waking-elder-dragon-red A5', 'ogre A3'], ['weak E6', 'strong E8']));
  const { state, events } = taking(start, calls(start, '"Go Back"')[0]);
  assert.equal(saveOf(events).dc, 21);
  assert.equal(feetApart(state, 'waking-elder-dragon-red', 'weak'), 35);
  assert.equal(hurtBy(events, 'ogre'), 0);
});

test('The silver one near the spot it guards: not moved, not Prone, and an Opportunity Attack for coming nearer', () => {
  const dragon = 'waking-elder-dragon-silver';
  const start = fight([`${dragon} H5`], ['weak M6', 'strong T12']);
  const strikes = (from_) => {
    const mine = turnOf(from_, 'weak');
    let asked = false;
    const way = legalOptions(mine).find(({ kind, to }) => kind === 'move' && to === 'L6');
    taking(mine, way, (answers) => { asked ||= answers.some(({ label }) => label.includes('Opportunity Attack')); return undefined; });
    return [asked, way.provokes ?? []];
  };
  assert.deepEqual(strikes(start), [true, [dragon]]);
  const red = fight(['waking-elder-dragon-red H5'], ['weak M6', 'strong T12']);
  assert.deepEqual(strikes(red), [false, []]);
  // 35 feet from its spot it guards nothing.
  const away = change(start, (_, get) => { get(dragon).post = { x: get(dragon).position.x - 7, y: get(dragon).position.y }; });
  assert.deepEqual(strikes(away), [false, []]);
  const fall = (state, id) => conditionsOf(change(state, (copy) => hold(copy, 'weak', id, { conditions: ['prone'] })), id);
  assert.ok(viewOf(start, dragon).condition_immunities.includes('prone'));
  assert.ok(!viewOf(away, dragon).condition_immunities.includes('prone'));
  assert.ok(fall(away, dragon).includes('prone'));
  const pulled = (state) => {
    const roper = change(standing(state, 'roper'), (copy) => hold(copy, 'roper', dragon, { label: 'Tentacle' }));
    return feetApart(taking(roper, uses(roper, 'Reel')[0]).state, 'roper', dragon);
  };
  const reeling = fight([`${dragon} H5`], ['roper P5']);
  assert.equal(pulled(reeling), feetApart(reeling, 'roper', dragon));
});

test('The red one: fear never stops it, and it has Advantage on attacks while Bloodied', () => {
  const dragon = 'waking-elder-dragon-red';
  const nearer = (id) => {
    const start = turnOf(change(fight([`${id} A5`], ['weak P5']), (copy) => hold(copy, 'weak', id, { conditions: ['frightened'] })), id);
    return legalOptions(start).some(({ kind, to }) => kind === 'move' && to === 'C5');
  };
  assert.ok(nearer(dragon));
  assert.ok(!nearer('waking-elder-dragon-brass'));
  const rolls = (hp) => roll(taking(lower(standing(fight([`${dragon} A1`], ['weak E1']), dragon), dragon, hp), attackWith(dragon, 'Rend', 'weak')).events, 'attack', dragon).dice.length;
  assert.deepEqual([rolls(263), rolls(131)], [1, 2]);
});

test('The brass one has whoever hits it roll again, only when it is hit itself', () => {
  const dragon = 'waking-elder-dragon-brass';
  const start = turnOf(fight([`${dragon} A1`, 'ogre A5'], ['weak E1', 'strong E3']), 'weak');
  const again = taking(dice(start, [20, 15], [20, 1]), attackWith('weak', 'fire', dragon), yes);
  assert.equal(hurtBy(again.events, dragon), 0);
  assert.ok(find(again.state, dragon).used.reaction);
  const other = taking(dice(start, [20, 15], [20, 1]), attackWith('weak', 'arrow', 'ogre'), yes);
  assert.ok(!find(other.state, dragon).used.reaction);
});

// --- the Whispering Shadow and the Whisperer --------------------------------------------------------

test('False Face: whoever fails can\'t attack it or aim magic at it, until it damages them', () => {
  const shadow = 'whispering-shadow';
  const start = fight([`${shadow} A1`, 'ogre A5'], ['weak C1', 'strong D3']);
  const met = untilTurnOf(after(start, 'ogre'), 'weak');
  const fooled = conditionsOf(met.state, 'weak').includes('false-face') ? met.state : untilTurnOf(met.state, 'weak').state;
  assert.ok(conditionsOf(fooled, 'weak').includes('false-face'));
  assert.equal(attacksOn(fooled, 'weak', shadow).length, 0);
  assert.ok(attacksOn(fooled, 'weak', 'ogre').length > 0);
  const struck = taking(dice(standing(fooled, shadow), [20, 15]), attackWith(shadow, 'Cold Hand', 'weak')).state;
  assert.ok(!conditionsOf(struck, 'weak').includes('false-face'));
  assert.ok(attacksOn(struck, 'weak', shadow).length > 0);
});

test('False Face: creatures marked as immune before the fight, and its own side, aren\'t fooled', () => {
  const round = (immune) => {
    const start = fight(['whispering-shadow A1', 'ogre A5'], ['weak D1', 'strong D3'], { changes: { 'falseFace.immune': immune } });
    return untilTurnOf(untilTurnOf(start, 'weak').state, 'weak');
  };
  const known = round(['weak']);
  assert.ok(!conditionsOf(known.state, 'weak').includes('false-face'));
  assert.equal(roll(known.events, 'save', 'ogre'), undefined);
});

test('The Offer: up to three creatures that hear it', () => {
  const start = standing(fight(['whispering-shadow A1'], ['weak D1', 'strong D3', 'small D5', 'huge F7']), 'whispering-shadow');
  const [offer] = uses(start, 'The Offer');
  assert.equal(offer.choose.count, 3);
  const { events } = taking(start, { ...offer, action: { ...offer.action, targets: ['weak', 'strong', 'small'] } });
  assert.equal(events.filter(({ type }) => type === 'save').length, 3);
  assert.equal(Math.floor(hurtBy(events) / 2), hurtBy(events, 'strong'));
  assert.throws(() => taking(start, { ...offer, action: { ...offer.action, targets: ['weak', 'strong', 'small', 'huge'] } }));
  const deaf = change(start, (_, get) => get('weak').conditions.push('deafened'));
  assert.ok(!uses(deaf, 'The Offer').some(({ target }) => target === 'weak'));
});

test('The Dead Listen: a Humanoid corpse rises as a Wight that acts right after the shadow', () => {
  const start = change(fight(['whispering-shadow A1'], ['bandit E1', 'beast E3', 'weak H1']), (_, get) => {
    for (const id of ['bandit', 'beast']) Object.assign(get(id), { hp: 0, defeated: true, died: 1 });
  });
  const asked = after(start);
  assert.equal(calls(asked, 'The Dead Listen').length, 1, 'a Beast is no Humanoid');
  const { state } = taking(asked, calls(asked, 'The Dead Listen')[0]);
  const wight = state.encounter.combatants.find(({ monster }) => monster === 'wight');
  assert.equal(wight.side, find(state, 'whispering-shadow').side);
  const { order } = state.encounter;
  assert.equal(order.indexOf(wight.id), order.indexOf('whispering-shadow') + 1);
});

test('The Whisperer: 50 Hit Points a turn, and what was done before the fight', () => {
  const who = 'the-whisperer';
  const at = (changes) => fight([`${who} A1`], ['weak D1'], { changes });
  const regained = (changes) => hpOf(untilTurnOf(lower(turnOf(at(changes), 'weak'), who, 300), who).state, who) - 300;
  assert.equal(regained({}), 50);
  assert.equal(regained({ 'whisperer.fed': false }), 0);
  const hand = (changes) => viewOf(at(changes), who).attacks.find(({ name }) => name === 'Cold Hand').damage_parts[0].dice;
  assert.deepEqual([hand({}), hand({ 'whisperer.fed': false })], ['10d6', '6d6']);
  const resists = (changes) => viewOf(at(changes), who).legendary_resistance;
  assert.deepEqual([resists({}), resists({ 'whisperer.fewer': 2 }), resists({ 'whisperer.fewer': 6 })], [6, 4, 0]);
  const plain = untilTurnOf(untilTurnOf(at({ 'whisperer.face': false }), 'weak').state, 'weak');
  assert.equal(roll(plain.events, 'save', 'weak'), undefined);
  assert.throws(() => fightSettings({ 'whisperer.fewer': 7 }));
});

// --- walls (SRD p. 179: Total Cover can't be targeted directly) ------------------------------------

/** The open field with a stone wall between two columns, from its top to its bottom. */
const walled = (column) => {
  const field = from.maps.get('open-field-20x12');
  const id = `wall-at-${column}`;
  from.maps.set(id, { ...field, id, walls: [{ from: [column, 0], to: [column, 12], blocks: ['move', 'sight'] }] });
  return { map: id };
};

test('Mercy and the calls on one creature don\'t reach through a wall', () => {
  const mercy = (more) => {
    const dying = change(fight(['undead-champion A1'], ['halvard H1', 'weak H3'], more), (copy) => {
      Object.values(copy.characters)[0].state.hp.current = 0;
    });
    return calls(after(dying), 'Mercy').length;
  };
  assert.deepEqual([mercy(), mercy(walled(3))], [1, 0]);
  for (const [who, name] of [
    ['old-vampire', 'Payment Due'],
    ['whispering-shadow', "You Know I'm Right"],
    ['waking-elder-dragon-red', 'Why Did You Come?'],
  ]) {
    const aims = (more) => calls(after(fight([`${who} A1`], ['weak H3'], more)), name).filter(({ target }) => target === 'weak').length;
    assert.ok(aims() > 0 && aims(walled(5)) === 0, name);
  }
});

test('"Go Back", Radiant Burst and The Offer stop at a wall', () => {
  const back = (more) => {
    const start = after(fight(['waking-elder-dragon-red A5'], ['weak E6', 'strong E8'], more));
    const way = calls(start, '"Go Back"')[0];
    return way ? hurtBy(taking(start, way).events) : 0;
  };
  assert.ok(back() > 0 && back(walled(4)) === 0);
  for (const [who, name] of [['undead-champion', 'Radiant Burst'], ['whispering-shadow', 'The Offer']]) {
    const hurt = (more) => {
      const start = standing(fight([`${who} A1`], ['weak F1'], more), who);
      const way = uses(start, name)[0];
      return way ? hurtBy(taking(start, way).events) : 0;
    };
    assert.ok(hurt() > 0 && hurt(walled(4)) === 0, name);
  }
});

// --- after Antigravity's review of the fourth batch -----------------------------------------------

/** One of the test creatures with something more: a Silence around it, or a spell with an attack roll. */
const special = (id, more) => {
  from.catalog.monsters[id] = { ...structuredClone(from.catalog.monsters.weak), id, name: id, ...more };
};
special('hushed', { traits: [{ name: 'Hollow', text: 'As Silence, within 5 feet of it.', hushed: 5 }] });
special('bolter', { actions: [{ name: 'Spellcasting', text: '', casts: { ability: 'int', save_dc: 15, attack_bonus: 10, spells: [{ spell: 'fire-bolt', note: '' }] } }] });

test('"Are You Sure?" has to be heard, and doesn\'t reach through a wall', () => {
  const asked = (hushed, more) => {
    const start = turnOf(fight(['elder-green-dragon A1', 'ogre H2', `hushed ${hushed}`], ['weak G1'], more), 'weak');
    const { state } = taking(dice(start, [20, 15], [20, 1], [20, 1]), attackWith('weak', 'fire', 'ogre'), says);
    return find(state, 'elder-green-dragon').used.reaction;
  };
  assert.equal(asked('T12'), true);
  assert.equal(asked('F1'), false, 'whoever stands in a Silence hears nothing');
  assert.equal(asked('A5'), false, 'and nobody hears her out of one');
  assert.equal(asked('T12', walled(5)), false, 'Total Cover');
});

test('Whoever is Unconscious doesn\'t hear what is said to them, so the dying don\'t either', () => {
  const aims = (who, by) => calls(after(change(fight(['whispering-shadow A1'], [`${who} H1`, 'strong H3']), by), 'strong'), "You Know I'm Right").filter(({ target }) => target === who).length;
  assert.ok(aims('weak', () => {}) > 0 && aims('halvard', () => {}) > 0);
  assert.equal(aims('weak', (_, get) => get('weak').conditions.push('unconscious')), 0);
  assert.equal(aims('halvard', (copy) => { copy.characters.halvard.state.hp.current = 0; }), 0);
});

test('"Behind Me" takes the hit of a spell attack too, whatever his own AC', () => {
  const bolt = (at) => {
    const start = standing(fight(['undead-champion A3', `ogre ${at}`], ['bolter F1']), 'bolter');
    // 18 hits the ogre's AC 11, and wouldn't hit his 20.
    return taking(dice(start, [20, 8]), spellAt(start, 'fire-bolt', 'ogre'), yes);
  };
  const near = bolt('A1');
  assert.equal(hurtBy(near.events, 'ogre'), 0);
  assert.ok(hurtBy(near.events, 'undead-champion') > 0);
  assert.ok(hurtBy(bolt('A9').events, 'ogre') > 0, 'only for someone beside him');
});

test('As a bat the Old Vampire can Bite, but not speak or strike', () => {
  const start = standing(fight(['old-vampire B1'], ['weak C1']), 'old-vampire', (copy) => hold(copy, 'old-vampire', 'weak'));
  const as = (form) => (form ? taking(start, uses(start, 'Shape-Shift').find(({ label }) => label.includes(form))).state : start);
  const can = (form) => {
    const now = standing(as(form), 'old-vampire', (copy) => hold(copy, 'old-vampire', 'weak'));
    return [uses(now, 'Bite (Bat or Vampire Form Only)').length > 0, ...['"Sit Down"', 'Deathless Strike', 'Payment Due'].map((name) => calls(after(now), name).length > 0)];
  };
  assert.deepEqual(can(), [true, true, true, true]);
  assert.deepEqual(can('bat'), [true, false, false, true]);
  assert.deepEqual(can('mist'), [false, false, false, false]);
});

test('Payment Due needs to see its target, and the words of the others to be heard', () => {
  const aims = (who, name, by) => calls(after(change(fight([`${who} A1`], ['weak H1', 'strong H3']), by)), name).filter(({ target }) => target === 'weak').length;
  const has = (id, condition) => (_, get) => get(id).conditions.push(condition);
  assert.ok(aims('old-vampire', 'Payment Due', () => {}) > 0);
  assert.equal(aims('old-vampire', 'Payment Due', has('weak', 'invisible')), 0);
  assert.equal(aims('old-vampire', 'Payment Due', has('old-vampire', 'blinded')), 0);
  for (const [who, name] of [
    ['whispering-shadow', "You Know I'm Right"], ['the-whisperer', "You Know I'm Right"],
    ...['dying-elder-dragon', ...['silver', 'red', 'brass'].map((x) => `waking-elder-dragon-${x}`)].map((x) => [x, 'Why Did You Come?']),
  ]) {
    assert.ok(aims(who, name, () => {}) > 0, who);
    assert.equal(aims(who, name, has('weak', 'deafened')), 0, who);
  }
});

test('The Dead Listen doesn\'t reach a corpse behind a wall', () => {
  const corpses = (more) => calls(after(change(fight(['whispering-shadow A1'], ['bandit G1', 'weak G3'], more), (_, get) => {
    Object.assign(get('bandit'), { hp: 0, defeated: true, died: 1 });
  })), 'The Dead Listen').length;
  assert.deepEqual([corpses(), corpses(walled(4))], [1, 0]);
});

test('Temporary Hit Points don\'t pay for Failing Breath', () => {
  const dragon = 'dying-elder-dragon';
  const start = standing(fight([`${dragon} A1`], ['weak F1']), dragon, (_, get) => {
    Object.assign(get(dragon), { hp: 20, temp_hp: 10, daily_used: { 'uses:Failing Breath': 1 } });
  });
  const { state } = taking(start, uses(start, 'Failing Breath')[0]);
  assert.ok(find(state, dragon).defeated);
});

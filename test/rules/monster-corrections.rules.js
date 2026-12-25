// What Antigravity's review of the monsters' special attacks found (Build Plan, P31): each test failed
// before its correction. The pages are of the SRD 5.2.1.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalOptions, viewOf } from '../../src/rules/fight.js';
import { SpellMarkSchema } from '../../engine/dist/index.js';
import './casters.js';
import {
  attackWith, change, conditionsOf, dice, effectsOn, fight, find, from, hitting, hold, hurtBy, rested, roll, standing, taking, turnOf, uses, yes,
} from './dummies.js';

/** A spell that a spellcaster aims at someone, with this d20. */
const cast = (state, who, spell, target, face) => {
  const start = turnOf(state, who);
  const option = legalOptions(start, { moves: false }).find(({ action, target: at }) => action.spell === spell && at === target);
  assert.ok(option, `${spell} at ${target}`);
  return taking(dice(start, [20, face], [20, face]), option, yes);
};
/** Something that helps `weak` for as long as the test goes on. */
const helped = (modifier) => (copy) => { copy.encounter.marks.push(SpellMarkSchema.parse({ kind: 'modifier', label: 'Ward', by: 'weak', on: 'weak', ends: null, damage: null, modifier })); };
const { monsters } = from.catalog;

test('Possession: the ghost has the Speed of the body, and Turn Undead still finds it (page 288)', () => {
  const start = standing(fight(['ghost A1'], ['weak B1', 'strong D2']), 'ghost');
  const { state } = taking(start, uses(start, 'Possession')[0]);
  const far = (s) => Math.max(0, ...legalOptions(turnOf(s, 'ghost', (_, get) => { get('ghost').moved = 0; })).filter(({ kind, action }) => kind === 'move' && action.path).map(({ feet }) => feet));
  assert.equal(far(state), monsters.weak.speed.walk);
  const saved = fight(['ghost A1'], ['weak B1', 'priest9 D2']);
  const both = standing(saved, 'ghost');
  const inside = taking(both, uses(both, 'Possession').find(({ target, action }) => (target ?? action.targets[0]) === 'weak')).state;
  const cleric = inside.encounter.combatants.find(({ character }) => character).id;
  const turn = turnOf(inside, cleric);
  const option = legalOptions(turn, { moves: false }).find(({ label }) => /Turn Undead/.test(label));
  assert.ok(option);
  assert.ok(roll(taking(turn, option, yes).events, 'save', 'ghost'));
});

test('Deflect Missile has to recharge (page 330)', () => {
  const start = fight(['weak A1'], ['stone-giant H1']);
  const shoot = (state) => taking(dice(turnOf(state, 'weak'), [20, 15], [20, 15]), attackWith('weak', 'arrow', 'stone-giant'), yes).state;
  const once = shoot(start);
  assert.deepEqual(find(once, 'stone-giant').expended, ['Deflect Missile']);
  const again = change(once, (_, get) => { get('stone-giant').used.reaction = false; get('weak').used.action = false; get('weak').attacks_left = 0; });
  assert.ok(!find(shoot(again), 'stone-giant').used.reaction, 'not again before it recharges');
});

test('Whirlwind of Sand and Protection answer the attack roll of a spell too (pages 310 and 323)', () => {
  for (const [team, target, guard] of [[['mummy-lord H1'], 'mummy-lord', 'mummy-lord'], [['tough H1', 'shield-guardian I2'], 'tough', 'shield-guardian']]) {
    const start = fight(['mage9 A1', 'strong A12'], team);
    const wizard = start.encounter.combatants.find(({ character }) => character).id;
    const bonus = viewOf(start, wizard).spellcasting[0].attack_bonus;
    const done = cast(start, wizard, 'fire-bolt', target, viewOf(start, target).armor_class - bonus);
    assert.ok(find(done.state, guard).used.reaction, guard);
    assert.equal(done.events.find(({ type }) => type === 'attack').hit, false);
  }
});

test('Antennae rusts nonmagical metal only (page 321)', () => {
  const offered = (gear, weapon) => {
    const { bandit } = monsters;
    monsters.armed = { ...bandit, id: 'armed', gear, actions: bandit.actions.filter(({ attack }) => attack).slice(0, 1).map((x) => ({ ...x, name: weapon })) };
    const now = standing(fight(['rust-monster A1'], ['armed B1']), 'rust-monster');
    const [option] = uses(now, 'Antennae');
    return option ? find(taking(dice(now, [20, 1]), option).state, 'armed').corroded ?? null : false;
  };
  assert.equal(offered('Leather Armor, Quarterstaff', 'Quarterstaff'), false, 'leather and wood');
  assert.deepEqual(offered('Leather Armor, Scimitar', 'Scimitar')?.weapons, { Scimitar: 1 });
  assert.equal(offered('Chain Shirt, Quarterstaff', 'Quarterstaff')?.armor, 1);
});

test('Luring Song: damage by the harpy itself gives no new save (page 297)', () => {
  const start = standing(fight(['harpy A1', 'strong T12'], ['weak B1']), 'harpy');
  const { state } = taking(start, uses(start, 'Luring Song')[0]);
  assert.ok(conditionsOf(state, 'weak').includes('charmed'));
  const claw = hitting(rested(state, 'harpy'), 'harpy', 'Claw');
  assert.ok(hurtBy(claw.events) > 0 && !roll(claw.events, 'save', 'weak'));
  const other = turnOf(change(state, (_, get) => { get('strong').position = { x: 2, y: 0 }; }), 'strong');
  assert.ok(roll(hitting(other, 'strong', 'force', 'weak').events, 'save', 'weak'), 'by anyone else it does');
});

test('Reel: only a creature within 30 feet of the ettercap (page 284)', () => {
  const at = (square) => standing(fight(['ettercap A1'], [`weak ${square}`]), 'ettercap', (copy) => hold(copy, 'ettercap', 'weak', { label: 'Web Strand', conditions: ['restrained'], range: 60 }));
  assert.equal(uses(at('G1'), 'Reel').length, 1);
  assert.equal(uses(at('K1'), 'Reel').length, 0);
});

test('War Cry reaches whoever sees or hears the giant (page 286)', () => {
  const offered = (...conditions) => uses(standing(fight(['frost-giant A1', 'strong E1'], ['weak T12']), 'frost-giant', (_, get) => { get('strong').conditions.push(...conditions); }), 'War Cry').some(({ target }) => target === 'strong');
  assert.ok(offered('blinded') && offered('deafened'));
  assert.ok(!offered('blinded', 'deafened'));
});

test('Whelm holds one Large creature, or two that are smaller (page 337)', () => {
  const held = (...who) => {
    const start = standing(fight(['water-elemental C3'], who.map((x, i) => `${x} C${8 + 2 * i}`)), 'water-elemental', (_, get) => { who.forEach((x, i) => { get(x).position = { x: 2, y: 2 + (monsters[x].size === 'Large' ? 0 : i) }; }); });
    const { state } = taking(start, { ...uses(start, 'Whelm')[0], action: { type: 'save_action', id: 'water-elemental', ability: 'Whelm', targets: who } });
    return who.filter((x) => effectsOn(state, x, 'Whelm').length);
  };
  for (const id of ['large1', 'large2']) monsters[id] = { ...monsters.weak, id, name: id, size: 'Large' };
  assert.equal(held('large1', 'large2').length, 1);
  assert.equal(held('weak', 'small').length, 2);
});

test('Holy Ward gives Advantage on the save of an attack\'s hit too, and protection keeps its conditions away (pages 57 and 155)', () => {
  const guarded = (modifier) => hitting(standing(fight(['bearded-devil A1'], ['weak B1']), 'bearded-devil', helped(modifier)), 'bearded-devil', 'Infernal Glaive');
  const save = roll(guarded({ save_from_types: ['Fiend', 'Undead'] }).events, 'save', 'weak');
  assert.equal(save.mode, 'advantage');
  assert.notEqual(roll(guarded({ dice: '1d4', rolls: ['attack'] }).events, 'save', 'weak').mode, 'advantage');
});

test('Protection from Evil and Good keeps a ghost out (page 155)', () => {
  const start = standing(fight(['ghost A1'], ['weak B1', 'strong T12']), 'ghost', helped({ from_types: ['Undead'], prevents: ['possessed'] }));
  assert.ok(!conditionsOf(taking(start, uses(start, 'Possession')[0]).state, 'weak').includes('possessed'));
  const { mechanics } = from.catalog.spells['protection-from-evil-and-good'];
  assert.ok(mechanics.modifiers[0].prevents.includes('possessed'));
});

test('the whirlwind stays: whoever walks into it saves, once a turn, and never the djinni (page 280)', () => {
  const start = standing(fight(['djinni A1'], ['strong K6', 'weak T6']), 'djinni');
  const { state } = taking(start, uses(start, 'Create Whirlwind').find(({ choose, action }) => choose || action.area) ?? uses(start, 'Create Whirlwind')[0]);
  const [zone] = state.encounter.zones;
  assert.ok(zone?.concentration);
  assert.equal(find(state, 'djinni').concentration, 'Create Whirlwind');
  const turn = turnOf(change(state, (_, get) => { get('weak').position = { x: Math.round(zone.point.x) + 4, y: Math.floor(zone.point.y) }; }), 'weak');
  const step = legalOptions(turn).filter(({ kind, action }) => kind === 'move' && action.path).find(({ action: { path } }) => path.length === 1 && path[0].x === find(turn, 'weak').position.x - 1 && path[0].y === find(turn, 'weak').position.y);
  assert.ok(step);
  const done = taking(turn, step);
  assert.equal(done.events.filter((e) => e.type === 'save' && e.who === 'weak').length, 1);
  assert.ok(conditionsOf(done.state, 'weak').includes('restrained'));
  const gone = hitting(turnOf(change(done.state, (_, get) => { get('strong').position = { x: 2, y: 0 }; get('djinni').hp = 1; }), 'strong'), 'strong', 'force', 'djinni').state;
  assert.equal(gone.encounter.zones.length, 0);
});

test('a full monster does not try to swallow another (pages 263, 317, 319 and 332)', () => {
  for (const [id, room] of [['behir', 1], ['remorhaz', 2], ['purple-worm', 3], ['tarrasque', 6]]) {
    const with_ = (n) => standing(fight([`${id} C3`], ['weak T1', 'small T3']), id, (copy, get) => {
      get('weak').position = { x: 1, y: 2 };
      hold(copy, id, 'weak');
      for (let i = 0; i < n; i++) hold(copy, id, 'small', { conditions: ['swallowed'], label: 'Swallow', place: 'inside' });
    });
    const offers = (n) => uses(with_(n), 'Swallow').some(({ target, action }) => (target ?? action.targets?.[0]) === 'weak');
    assert.ok(!offers(room), id);
    assert.ok(offers(room - 1), id);
  }
});

test('only a spell closes an infernal wound by healing (pages 263 and 300)', () => {
  const start = fight(['bearded-devil A1'], ['fighter B1', 'priest9 B2']);
  const [fighter, cleric] = start.encounter.combatants.filter(({ character }) => character).map(({ id }) => id);
  const wounded = turnOf(start, fighter, (copy, get) => {
    hold(copy, 'bearded-devil', fighter, { label: 'Infernal Glaive', conditions: ['infernal-wound'], ends_on: ['healing'], escape_dc: null });
    copy.characters[fighter].state.conditions.push('infernal-wound');
    copy.characters[fighter].state.hp.current = 5;
    copy.characters[fighter].state.inventory.push({ id: 'p1', item: 'potion-of-healing', quantity: 1 });
    assert.ok(get(fighter));
  });
  const potion = legalOptions(wounded, { moves: false }).find(({ label, target }) => /Potion of Healing/.test(label) && (!target || target === fighter));
  assert.ok(potion);
  const drunk = taking(wounded, potion, yes);
  assert.ok(viewOf(drunk.state, fighter).hp > 5);
  assert.equal(effectsOn(drunk.state, fighter, 'Infernal Glaive').length, 1, 'a potion is no spell');
  const turn = turnOf(wounded, cleric);
  const cure = legalOptions(turn, { moves: false }).find(({ action, target }) => action.spell === 'cure-wounds' && target === fighter);
  assert.equal(effectsOn(taking(turn, cure, yes).state, fighter, 'Infernal Glaive').length, 0);
});

test('Tree Stride counts its 60 feet between the trees (page 282)', () => {
  from.maps.set('far-trees', { ...from.maps.get('grove'), id: 'far-trees', squares: { trees: ['B2', 'N2'] } });
  const start = standing(fight(['dryad A2'], ['weak T12'], { map: 'far-trees' }), 'dryad');
  const [option] = uses(start, 'Tree Stride');
  assert.ok(option?.choose.to.squares.includes('O2'), '70 feet away, beside the second tree');
  const { state } = taking(start, { ...option, action: { ...option.action, to: { x: 14, y: 1 } } });
  assert.ok(find(state, 'dryad').position.x >= 12);
});

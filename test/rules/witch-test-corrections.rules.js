// What the witch ability test of 27 December 2026 found, one test or more for each problem.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../../engine/dist/index.js';
import { createFight, legalOptions, viewOf, whyNot } from '../../src/rules/fight.js';
import { readableLog } from '../../src/log/readable.js';
import { content } from './arena.js';
import { hero, mage } from './heroes.js';
import { at, FAIL, find, has, ids, later, lost, MAKE, only, scene, take, tough, until } from './spell-scenes.js';

const { catalog } = content;
const HIT = [20, 19];
/** Says yes to one charm once, and no to everything else. */
const using = (name, id = 'use:reaction') => {
  let done = false;
  return (option, { encounter: { pending } }) => {
    if (done || !pending?.about?.feature?.startsWith(name) || option.id !== id) return false;
    done = true;
    return true;
  };
};
const asks = (state, id, name, options = {}) => {
  let asked = false;
  take(state, id, { ...options, yes: (_, { encounter: { pending } }) => { asked ||= !!pending?.about?.feature?.startsWith(name); return false; } });
  return asked;
};
const away = (_, get) => { get('crann').position = { x: 0, y: 11 }; };
const all = (...changes) => (copy, get) => { for (const change of changes) change(copy, get); };

// --- 1. the spellcasting ability ------------------------------------------------------------------

/** A Sage witch, whose Magic Initiate (Wizard) uses Intelligence. */
const sage = (level, tradition) => hero('witch', level, { wanted: [tradition, 'int'], background: 'sage', bonus: { con: 1, int: 1, wis: 1 }, name: `sage-${tradition}-${level}` });

test('a tradition\'s spells and Withering use Wisdom, also with a Magic Initiate whose list has them', () => {
  const who = sage(18, 'malefic-witch');
  const start = scene([`${who} C3`], ['ogre H3'], who, all(away, tough('ogre')));
  const lines = viewOf(start, who).spellcasting;
  const [own, feat] = [lines.find(({ list }) => list === 'witch'), lines.find(({ source }) => source === 'Magic Initiate')];
  assert.deepEqual([own.ability, feat.ability, feat.list], ['wis', 'int', 'wizard']);
  assert.ok(own.save_dc > feat.save_dc);
  const cast = (id) => take(start, legalOptions(start).find((o) => o.id.startsWith(`spell:${id}`) && (o.target ?? 'ogre') === 'ogre'), { dice: [HIT] }).events;
  for (const id of ['ray-of-sickness', 'scorching-ray']) {
    const [hit] = only(cast(id), 'attack');
    assert.equal(hit.total - hit.d20, own.attack_bonus, id);
  }
  // Of her tradition, and with Withering.
  for (const id of ['blight', 'finger-of-death', 'dominate-monster', 'befuddlement']) {
    const option = legalOptions(start).find((o) => o.id.startsWith(`spell:${id}`) && (o.target ?? 'ogre') === 'ogre');
    assert.equal(only(take(start, option, { dice: [FAIL] }).events, 'save')[0].dc, own.save_dc, id);
  }
});

test('the spells chosen for Magic Initiate itself keep the ability of the feat', () => {
  const who = sage(5, 'seer');
  const start = scene([`${who} C3`], ['ogre H3'], who, away);
  const lines = viewOf(start, who).spellcasting;
  const feat = lines.find(({ source }) => source === 'Magic Initiate');
  assert.ok(feat.spells.length >= 3);
  for (const id of feat.spells) {
    const line = engine.spellcastingFor(lines, catalog.spells[id]);
    if (!lines.some((x) => x !== feat && x.spells.includes(id))) assert.equal(line.source, 'Magic Initiate', id);
  }
  // A scroll of a spell that nothing gives her goes by the lists, as before.
  assert.equal(engine.spellcastingFor(lines, { id: 'none', lists: ['wizard'] }).source, 'Magic Initiate');
});

// --- 2. Slow --------------------------------------------------------------------------------------

test('Slow, page 163: "either an action or a Bonus Action, not both", also when that would end Slow', () => {
  mage(5, 'slow');
  const slowed = take(scene(['mage C3'], ['priest F3'], 'mage'), legalOptions(scene(['mage C3'], ['priest F3'], 'mage')).find(({ id }) => id.startsWith('spell:slow')), { dice: [FAIL] }).state;
  assert.ok(slowed.encounter.marks.some(({ on, modifier }) => on === 'priest' && modifier?.action_or_bonus));
  const dispels = (state) => legalOptions(state).filter(({ action }) => action.spell === 'dispel-magic' && action.targets?.includes('priest'));
  const fresh = later(slowed, 'priest');
  const [option] = dispels(fresh);
  assert.ok(option, 'it can use its Bonus Action first');
  const acted = later(slowed, 'priest', (_, get) => { get('priest').used.action = true; });
  assert.deepEqual(dispels(acted), []);
  assert.match(String(whyNot(acted, option)), /not both/);
});

// --- 3. names in the log ---------------------------------------------------------------------------

test('Witch Bottle: the rest of the enemy\'s spell keeps its own name', () => {
  const who = hero('witch', 17, { wanted: ['witch-bottle'], name: 'bottler' });
  mage(9, 'fireball');
  const start = scene([`${who} H3`], ['mage C3'], 'mage', away);
  const id = ids(start).find((x) => x.startsWith('spell:fireball'));
  const { events } = take(start, id, { dice: [MAKE], yes: (option, state) => state.encounter.pending?.about?.feature?.startsWith('Witch Bottle') && option.id.startsWith('use') });
  const causes = only(events, 'damage').map(({ cause, parts }) => `${cause} ${parts[0].type}`);
  assert.deepEqual(causes.toSorted(), ['Fireball fire', 'Witch Bottle psychic']);
  assert.deepEqual(only(events, 'hp').map(({ who: x, cause }) => `${x} ${cause}`).toSorted(), [`${who} Fireball`, 'mage Witch Bottle'].toSorted());
});

// --- 4. curses of monsters ---------------------------------------------------------------------------

/** Someone with a Mummy's Rotting Fist on them, and whoever `who` is beside them. */
const rotten = (who, monster = 'mummy') => {
  const start = scene([`${who} E5`, 'fighter E6'], [`${monster} E7`], monster, (copy) => { for (const x in copy.characters) copy.characters[x].state.hp.current = 200; });
  const fist = legalOptions(start).find(({ action, target }) => action.attack === 'Rotting Fist' && target === 'fighter');
  const { state } = take(start, fist, { dice: [HIT] });
  assert.ok(has(state, 'fighter', 'cursed'));
  assert.ok(state.encounter.marks.some(({ kind, on }) => kind === 'no_healing' && on === 'fighter'));
  return later(state, who, (copy) => {
    copy.characters[who].state.inventory.push({ id: 'dust', item: 'diamond-dust', qty: 1, equipped: false, attuned: false, base: null });
  });
};
const healed = (state) => !has(state, 'fighter', 'cursed') && !state.encounter.marks.some(({ kind, on }) => kind === 'no_healing' && on === 'fighter');

test('Remove Curse, page 158, ends a Mummy\'s curse, and what came with it', () => {
  mage(5, 'remove-curse');
  for (const monster of ['mummy', 'mummy-lord']) assert.ok(healed(take(rotten('mage', monster), 'spell:remove-curse:fighter').state), monster);
});

test('Greater Restoration ends a Mummy\'s curse, also the witch\'s with Withering, and so does Crann\'s Remove Curse', () => {
  mage(9, 'greater-restoration');
  assert.ok(healed(take(rotten('mage'), 'spell:greater-restoration:curse:fighter').state));
  const who = hero('witch', 9);
  const start = rotten(who);
  assert.ok(healed(take(start, ids(start).find((id) => id.startsWith('spell:greater-restoration:curse') && id.includes('fighter'))).state));
  const beside = later(start, 'crann', (_, get) => { get('crann').position = { x: 5, y: 5 }; });
  assert.ok(healed(take(beside, ids(beside).find((id) => id.startsWith('spell:remove-curse') && id.endsWith('fighter'))).state));
});

// --- 5. one condition at a time ------------------------------------------------------------------------

test('Restoring Draught ends one condition, and the other of the same hit lasts as long as it would have', () => {
  const who = hero('witch', 5);
  const start = scene([`${who} C3`, 'fighter D3'], ['storm-giant H3'], 'storm-giant', (copy) => { for (const x in copy.characters) copy.characters[x].state.hp.current = 200; });
  const bolt = legalOptions(start).find(({ action, target }) => action.attack === 'Thunderbolt' && target === 'fighter');
  const struck = later(take(start, bolt, { dice: [HIT] }).state, who, (copy) => {
    copy.characters[who].state.inventory.push({ id: 'draught', item: 'restoring-draught', qty: 1, equipped: false, attuned: false, base: null });
  });
  const pair = ['blinded', 'deafened'];
  for (const cured of pair) {
    const [other] = pair.filter((x) => x !== cured);
    const drink = legalOptions(struck).find(({ action, target }) => action.item === 'restoring-draught' && (target ?? action.target) === 'fighter' && JSON.stringify(action).includes(cured));
    assert.ok(drink, cured);
    const { state } = take(struck, drink);
    assert.deepEqual([has(state, 'fighter', cured), has(state, 'fighter', other)], [false, true], `without ${cured}`);
    assert.ok(!has(until(state, 'storm-giant').state, 'fighter', other), `${other} ends with the giant's next turn`);
  }
});

test('A cure for Poisoned still ends what lasts "while Poisoned"', () => {
  mage(5, 'lesser-restoration');
  const start = scene(['mage C3', 'fighter D3'], ['chuul E3'], 'chuul', (copy, get) => {
    copy.characters.fighter.state.hp.current = 200;
    get('chuul').monster && copy.encounter.effects.push({ id: 'g', target: 'fighter', condition: 'grappled', source: 'chuul', label: 'Pincer', concentration: false, ends: null, escape_dc: 14, escape_skill: null, ends_on: [], repeat_save: null });
    copy.characters.fighter.state.conditions.push('grappled');
  });
  const grab = legalOptions(start).find(({ action }) => action.ability === 'Paralyzing Tentacles');
  assert.ok(grab);
  const { state } = take(start, grab, { dice: [FAIL] });
  assert.ok(has(state, 'fighter', 'poisoned') && has(state, 'fighter', 'paralyzed'));
  const after = take(later(state, 'mage'), 'spell:lesser-restoration:poisoned:fighter').state;
  assert.ok(!has(after, 'fighter', 'poisoned') && !has(after, 'fighter', 'paralyzed'));
});

// --- 6. Heroes' Feast --------------------------------------------------------------------------------

test('Withering casts Heroes\' Feast before a fight, with a jeweled bowl', () => {
  const who = hero('witch', 11);
  const profiles = new Map(content.profiles).set('ready', { rules: [{ if: 'before-fight', do: 'heroes-feast', strength: 'always', on: true }] });
  const made = (carry) => createFight({
    id: 'test', map: 'open-field-20x12',
    sides: [{ name: 'left', members: [{ use: who, at: 'E5', profile: 'ready', ...(carry ? { carry } : {}) }, { use: 'fighter', at: 'F6' }] }, { name: 'right', members: [{ use: 'ogre', at: 'K5' }] }],
  }, { ...content, profiles }, 1);
  const state = made({ 'jeweled-bowl': 1 });
  const fed = (x) => state.characters[x].state.lasting.some(({ spell }) => spell === 'heroes-feast');
  assert.deepEqual([fed(who), fed('fighter')], [true, true]);
  const { state: now } = state.characters[who];
  assert.equal(now.uses_spent['witch:withering'], 1);
  assert.deepEqual(now.spell_slots_spent.filter(Boolean), []);
  assert.ok(!now.inventory.some(({ item, qty }) => item === 'jeweled-bowl' && qty > 0));
  assert.ok(!made().characters[who].state.uses_spent['witch:withering'], 'not without the bowl');
});

// --- 7. areas -----------------------------------------------------------------------------------------

test('a save against an area names it, when entering and when starting a turn there', () => {
  const who = hero('witch', 5);
  const start = scene([`${who} C3`], ['ogre H3'], who, all(away, tough('ogre'), (copy) => {
    copy.characters[who].state.inventory.push({ id: 'draught', item: 'retching-draught', qty: 1, equipped: false, attuned: false, base: null });
  }));
  const thrown = take(start, legalOptions(start).find(({ action }) => action.item === 'retching-draught'), { dice: [FAIL] });
  const { events } = until(thrown.state, 'ogre');
  const saves = only(events, 'save').filter((x) => x.who === 'ogre');
  assert.ok(saves.length > 0);
  for (const { cause } of saves) assert.equal(cause, 'Retching Draught');
});

// --- 8. leaving with a spell ----------------------------------------------------------------------------

test('Etherealness: the log says from where she left', () => {
  const who = hero('witch', 18, { wanted: ['etherealness'], name: 'ethereal' });
  const start = scene([`${who} C3`, 'fighter D8'], ['ogre H3'], who, away);
  const { events } = take(start, legalOptions(start).find(({ action }) => action.spell === 'etherealness'));
  assert.ok(only(events, 'left').some(({ who: x, from }) => x === who && from === 'C3'));
  assert.ok(!readableLog([...start.opening, ...events]).includes('undefined'));
});

// --- R1. Rekindling at 0 Hit Points ----------------------------------------------------------------------

const ember = (change, foes = ['tough D3']) => {
  const who = hero('witch', 17, { wanted: ['rekindling', 'evil-eye'], name: 'ember' });
  return [who, scene([`${who} C3`], foes, 'tough', all(away, (copy, get) => { get('tough').hp = 300; }, change))];
};
const whole = (state, id) => { const { hp, max_hp: max } = viewOf(state, id); assert.equal(hp, max, id); };
const mace = (who) => `attack:Mace:${who}`;

test('Rekindling "works even if the damage would reduce either of them to 0 hit points": Crann', () => {
  const [, start] = ember((_, get) => { Object.assign(get('crann'), { position: { x: 4, y: 2 }, hp: 2 }); });
  const { state, events } = take(start, mace('crann'), { dice: [HIT, [6, 6]], yes: using('Rekindling') });
  whole(state, 'crann');
  assert.equal(at(state, 'crann').defeated, false);
  assert.ok(!only(events, 'status').some(({ who }) => who === 'crann'));
  assert.ok(!state.encounter.marks.some(({ label }) => label === 'Rekindling'));
  // Asked once, and without it Crann is gone.
  const lostTo = take(start, mace('crann'), { dice: [HIT, [6, 6]] }).state;
  assert.equal(at(lostTo, 'crann').defeated, true);
});

test('Rekindling at 0 Hit Points: the witch, who heals Crann too, and stays Conscious', () => {
  const [who, start] = ember((copy, get) => { copy.characters.ember.state.hp.current = 3; get('crann').hp = 5; });
  const { state } = take(start, mace(who), { dice: [HIT, [6, 6]], yes: using('Rekindling') });
  whole(state, who);
  whole(state, 'crann');
  assert.ok(!has(state, who, 'unconscious') && !has(state, who, 'prone'));
  // More than her whole maximum doesn't kill her outright either.
  const [, worse] = ember((copy) => { copy.characters.ember.state.hp.current = 1; copy.characters.ember.state.max_hp_lost = viewOf(start, who).max_hp - 8; });
  const after = take(worse, mace(who), { dice: [HIT, [6, 6]], yes: using('Rekindling') }).state;
  assert.equal(after.characters[who].state.dead, false);
  whole(after, who);
});

test('Rekindling at 0 Hit Points still needs less than a quarter before the damage, and Crann within 100 feet', () => {
  const [who, start] = ember(() => {});
  const quarter = Math.ceil(viewOf(start, who).max_hp / 4);
  const [, well] = ember((copy, get) => { copy.characters.ember.state.hp.current = quarter; get('tough').conditions = []; });
  assert.ok(!asks(well, mace(who), 'Rekindling', { dice: [[20, 20], [6, 6], [6, 6]] }));
  const { max_hp: pet } = viewOf(start, 'crann');
  const [, sturdy] = ember((_, get) => { Object.assign(get('crann'), { position: { x: 4, y: 2 }, hp: Math.ceil(pet / 4) }); });
  assert.ok(!asks(sturdy, mace('crann'), 'Rekindling', { dice: [[20, 20], [6, 6], [6, 6]] }));
});

// --- R3. what Crann is ---------------------------------------------------------------------------------

test('Crann is Fey "instead of a Beast", as a familiar is, so spells for Beasts do nothing to it', () => {
  const who = hero('witch', 9);
  mage(9, 'dominate-beast');
  const start = scene([`${who} C5`], ['mage H5', 'wolf H8'], 'mage');
  assert.equal(content.catalog.summons.crann.stat_block.creature_type, 'Fey');
  assert.ok(!ids(start).includes('spell:dominate-beast:crann'));
  // The same spell on a Beast of the other side.
  const other = scene(['mage H5'], ['wolf H8'], 'mage');
  assert.ok(ids(other).includes('spell:dominate-beast:wolf'));
});

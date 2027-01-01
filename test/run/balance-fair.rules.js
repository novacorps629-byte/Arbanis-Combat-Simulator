// The fairer subclass tests (Allen, 30 December 2026): the same spells for a whole class, characters without a
// subclass, enemies by chance, and parties with two of Allen's characters and two standard ones.

import assert from 'node:assert/strict';
import test from 'node:test';
import { planOf } from '../../src/run/balance.js';
import { actionsWithout, brewsGone, cursesAgainst, cursesHeld, dayOf, familiarsWithout, groups, jobsOf, listsWith, milder, newGroups, mephitsWithout, shareOf, vigils, witchesWithout, witheringWithout } from '../../src/run/balance-fair.js';
import { loadContent } from '../../src/run/content.js';
import { playPlan } from '../../src/run/day.js';
import { candidate, enemiesOf, fit, KINDS, LEVELS, PER_KIND, pool } from '../../src/run/fair-enemies.js';
import { ARBANIS, mixed, plain, SEATS, singles, SRD, withPlain } from '../../src/run/fair-parties.js';
import { SPELL_LISTS } from '../../src/run/fair-spells.js';
import { contentFor } from '../../src/run/fight.js';

const content = withPlain(await loadContent());
const { catalog } = content;
const classOf = (words) => words.split('/')[0];
const heroOf = (words, level, lists = SPELL_LISTS) => {
  const plan = planOf({ name: 'one', party: [words], level, enemies: { ogre: 1 }, lists }, content);
  return Object.values(plan.parts[0].setup.characters)[0];
};
const own = ({ build }, id) => Object.entries(build.choices).filter(([key]) => new RegExp(`^class:${id}.*#(prepared|spellbook|cantrips)`).test(key)).flatMap(([, picked]) => picked).sort();

test('every spell on a list is one that the class can have', () => {
  for (const [id, list] of Object.entries(SPELL_LISTS)) {
    assert.equal(new Set(list).size, list.length, `${id} has a spell twice`);
    // Witch 2.0 picks from the spell list of the witch.
    const from = id === 'witch-2' ? 'witch' : id;
    for (const spell of list) assert.ok(catalog.spells[spell]?.lists.includes(from), `${id}: ${spell}`);
  }
});

test('a subclass that has no spells of its own changes nothing about the spells of its class', () => {
  for (const [id, other] of [['bard', 'college-of-lore'], ['witch', 'seer']]) {
    assert.deepEqual(own(heroOf(plain(id), 3), id), own(heroOf(`${id}/${other}`, 3), id), id);
  }
});

test('Witch 2.0 is tested with the spells of the witch, and Witch\'s Vigil can be given to one or taken from the other', () => {
  const spells = (words, level) => own(heroOf(words, level), words.split('/')[0]);
  for (const level of LEVELS) for (const [old, next] of [['witch/seer', 'witch-2/seer-2'], [plain('witch'), plain('witch-2')]]) {
    assert.deepEqual(spells(next, level), spells(old, level), `${next} ${level}`);
  }
  const has = (given, id) => (given.catalog.subclasses[id].features[2].spells ?? []).includes('witchs-vigil');
  const both = (names) => ['cauldron-witch', 'cauldron-witch-2'].map((id) => has(vigils(content, names), id));
  assert.deepEqual([both([]), both(['witchs-vigil']), both(['no-vigil-2'])], [[true, false], [false, false], [true, true]]);
});

test('without a list the ready-made characters stay as they were', () => {
  assert.equal(heroOf('wizard/inquisitor', 5, {}).prefers, undefined);
});

test('a character without a subclass has only what its class gives', () => {
  for (const id of [...Object.keys(SRD), 'witch']) {
    const hero = heroOf(plain(id), 17);
    assert.equal(hero.subclass, `plain-${id}`);
    assert.ok(!Object.keys(hero.build.choices).some((key) => key.startsWith('subclass:')), id);
  }
});

test('each character is tested in two parties, and only its own seat changes', () => {
  const parties = singles();
  const tests = parties.flatMap(({ tests: own }) => own);
  for (const words of [...ARBANIS, ...Object.keys(SRD).flatMap((id) => [plain(id), `${id}/${SRD[id]}`])]) {
    const seat = SEATS.findIndex((classes) => classes.includes(classOf(words))) + 1;
    for (const team of ['a', 'b']) assert.ok(tests.includes(`${team}${seat}:${words}`), `${team} ${words}`);
  }
  for (const { party } of parties) assert.equal(new Set(party.map(classOf)).size, 4, party.join());
});

test('every mixed party has two of Allen\'s characters and two standard ones, and a standard twin', () => {
  const parties = mixed();
  assert.equal(parties.length, 60);
  const count = {};
  const partners = new Set();
  for (let i = 0; i < parties.length; i += 2) {
    const [{ party }, { party: twin }] = parties.slice(i, i + 2);
    const his = party.filter((words) => ARBANIS.includes(words));
    assert.equal(his.length, 2);
    for (const words of his) count[words] = (count[words] ?? 0) + 1;
    partners.add(his.toSorted().join());
    party.forEach((words, seat) => assert.ok(SEATS[seat].includes(classOf(words))));
    assert.deepEqual(twin.map(classOf), party.map((words) => classOf(words).replace('witch', 'sorcerer')));
    assert.ok(twin.every((words) => words.split('/')[1] === SRD[classOf(words)]));
  }
  assert.deepEqual(count, Object.fromEntries(ARBANIS.map((words) => [words, 4])));
  assert.equal(partners.size, 30);
  assert.deepEqual(mixed(), parties);
});

test('the enemies are SRD monsters without trolls, and no two places start with the same one', () => {
  assert.ok(pool(content).every(({ id, source }) => source !== 'arbanis' && !id.includes('troll')));
  for (const level of LEVELS) for (const kind of KINDS) {
    const firsts = Array.from({ length: PER_KIND }, (_, place) => candidate(content, level, kind, place, 0)).map(({ fixed, many }) => Object.keys(fixed)[0] ?? many);
    assert.equal(new Set(firsts).size, PER_KIND, `${level} ${kind}`);
  }
});

test('the number of enemies is fitted until standard parties win about half', () => {
  const { many } = candidate(content, 5, 'crowd', 0, 0);
  // Ten of them make an even fight, and each one more or less counts for a good deal.
  const play = (enemies, map, from, to) => Math.round((to - from + 1) * Math.min(1, Math.max(0, 0.5 + (10 - enemies[many]) * 0.2)));
  const found = fit(content, 5, 'crowd', 0, play);
  assert.deepEqual(found.enemies, enemiesOf({ fixed: {}, many }, 10));
  assert.equal(found.won, 20);
});

test('a day has the same smaller fights for everyone, without bosses', () => {
  const all = KINDS.flatMap((kind) => Array.from({ length: PER_KIND }, (_, i) => ({ id: `5-${kind}-${i + 1}`, level: 5, kind, map: 'open-field-20x12', enemies: { knight: 1, wolf: 9 } })));
  const day = dayOf(all, 5, 1, 0.5);
  assert.deepEqual(day, dayOf(all, 5, 1, 0.5));
  assert.equal(day.fights.length, 8);
  assert.ok(day.fights.every(({ id, enemies }) => !id.includes('boss') && enemies.knight === 1 && enemies.wolf === 4));
  assert.deepEqual(day.restAfter, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(dayOf(all, 5, 2, 0.5).restAfter, [2, 4]);
});

test('the shares hold every job once', () => {
  const jobs = jobsOf({ set: 'enemies' });
  assert.deepEqual(jobsOf({ set: 'enemies', only: '11-boss-4,5-crowd-6' }).map(({ level, kind, place }) => [level, kind, place]), [[5, 'crowd', 5], [11, 'boss', 3]]);
  assert.equal(jobs.length, 160);
  assert.equal(new Set([1, 2, 3].flatMap((which) => shareOf(jobs, `${which}/3`))).size, 160);
  assert.throws(() => jobsOf({ set: 'nothing' }), /no set called/);
});

test('without: only a witch\'s familiar loses the action or the spell that is named', () => {
  const actions = (from, id) => from.catalog.summons[id].stat_block.actions;
  const spells = (from) => actions(from, 'crann').flatMap(({ casts }) => casts?.spells.map(({ spell }) => spell) ?? []);
  const attack = familiarsWithout(content, ['familiar:Ill-Wishing', 'witchfire']);
  assert.ok(actions(content, 'crann').some(({ name }) => name === 'Ill-Wishing'));
  assert.ok(!actions(attack, 'crann').some(({ name }) => name === 'Ill-Wishing'));
  assert.deepEqual(spells(attack), spells(content));
  const spell = familiarsWithout(content, ['familiar:inflict-wounds']);
  assert.ok(spells(content).includes('inflict-wounds') && !spells(spell).includes('inflict-wounds'));
  assert.equal(actions(spell, 'crann').length, actions(content, 'crann').length);
  assert.equal(attack.catalog.summons['fey-spirit'], content.catalog.summons['fey-spirit']);
  assert.equal(familiarsWithout(content, ['witchfire']), content);
});

test('without: one spell of Withering is gone, and the rest stay', () => {
  const lists = (from) => JSON.stringify(from.catalog.classes.witch).match(/"spells":\[[^\]]*\],"max_level":\d,"withers":true/g);
  const less = witheringWithout(content, ['withering:weird']);
  assert.ok(lists(content).some((text) => text.includes('"weird"')));
  assert.deepEqual(lists(less), lists(content).map((text) => text.replace(',"weird"', '')));
  assert.equal(witheringWithout(content, ['weird']), content);
});

test('without: an action of a subclass is gone at every level, and nothing else is', () => {
  const [before, after] = [content, actionsWithout(content, ['action:boil-over'])].map((from) => from.catalog.subclasses['cauldron-witch'].features);
  const actions = (features) => Object.values(features).flatMap((given) => given.actions ?? []).map(({ id }) => id);
  assert.ok(actions(before).includes('boil-over'));
  assert.deepEqual(actions(after), actions(before).filter((id) => id !== 'boil-over'));
  assert.deepEqual(Object.keys(after), Object.keys(before));
  assert.throws(() => actionsWithout(content, ['action:nothing']), /No subclass gives/);
});

test('curses: every curse of a witch is saved against with Wisdom instead, and nothing else of hers is', () => {
  const saves = (from) => {
    const found = [];
    const look = (x) => {
      if (!x || typeof x !== 'object') return;
      if (x.save) found.push([Boolean(x.save.curse), x.save.ability]);
      Object.values(x).forEach(look);
    };
    look([from.catalog.classes.witch, from.catalog.subclasses['malefic-witch']]);
    return found;
  };
  const [before, after] = [saves(content), saves(cursesAgainst(content, 'wis'))];
  assert.ok(before.some(([curse]) => curse) && before.every(([curse, ability]) => !curse || ability === 'cha'));
  assert.deepEqual(after, before.map(([curse, ability]) => [curse, curse ? 'wis' : ability]));
  assert.equal(cursesAgainst(content, undefined), content);
  assert.throws(() => cursesAgainst(content, 'luck'), /isn't an ability/);
});

test('curses: in a fight, the first save against a curse and the later ones are Wisdom saves', () => {
  const group = groups().find(({ id }) => id === '3-mixed-1');
  const { party } = singles().find(({ id }) => id === 's73');
  const played = (ability) => {
    const turned = cursesAgainst(content, ability);
    const plan = planOf({ name: 'curses', party, level: 3, enemies: group.enemies, map: group.map, lists: SPELL_LISTS }, turned);
    const [events] = playPlan(plan, contentFor(turned, plan), 'curses-1', 'fast');
    return new Set(events.filter(({ type, cause }) => type === 'save' && /^(Evil Eye|Festering Hex|Witch's Brand)/.test(cause ?? '')).map((x) => x.ability));
  };
  assert.deepEqual([...played(undefined)], ['cha']);
  assert.deepEqual([...played('wis')], ['wis']);
});

test('without: a witch without curses, charms or brews uses none of those, and the others as before; and mephits without damage are played with but hurt nobody', () => {
  const group = groups().find(({ id }) => id === '3-boss-1');
  const played = (id, changed, less = []) => {
    const { party } = singles().find((x) => x.id === id);
    const plan = brewsGone(planOf({ name: 'less', party, level: 3, enemies: group.enemies, map: group.map, lists: SPELL_LISTS }, changed), changed, less);
    return playPlan(plan, contentFor(changed, plan), 'less-1', 'fast')[0];
  };
  const curses = (events) => events.filter(({ type, cause }) => type === 'save' && /^(Evil Eye|Heavy Limbs|Festering Hex|Witch's Brand|Stolen Voice|Ill Omen)/.test(cause ?? '')).length;
  const charms = (events) => events.filter(({ type, resource }) => type === 'resource' && /charm-charges/.test(resource)).length;
  const brews = (events) => events.filter(({ type, does }) => type === 'action' && /^(Healing Draught|Smoke Pot|Witchfire Flask|Boil Over)/.test(does ?? '')).length;
  const uses = (events) => [curses, charms, brews].map((count) => count(events) > 0);
  assert.deepEqual(uses(played('s72', content)), [true, true, true]);
  assert.deepEqual(uses(played('s72', witchesWithout(content, ['curses']))), [false, true, true]);
  assert.deepEqual(uses(played('s72', witchesWithout(content, ['charms']))), [true, false, true]);
  assert.deepEqual(uses(played('s72', content, ['brews'])), [true, true, false]);
  const hurts = (events) => events.filter(({ type, who, total }) => type === 'damage' && /mephit/.test(who ?? '') && total).length;
  const boils = (events) => events.filter(({ type, does }) => type === 'action' && does === 'Boil Over').length;
  const [normal, harmless] = [played('s72', content), played('s72', mephitsWithout(content, ['mephits:damage']))];
  assert.ok(boils(normal) && hurts(normal));
  assert.ok(boils(harmless));
  assert.equal(hurts(harmless), 0);
});

test('other witches: the one from before the two rules for low levels, and milder ones where the mephit and the Seer have less', () => {
  const group = groups().find(({ id }) => id === '3-group-2');
  const played = (id, less) => {
    const changed = milder(content, less);
    const { party } = singles().find((x) => x.id === id);
    const plan = planOf({ name: 'x', party, level: 3, enemies: group.enemies, map: group.map, lists: SPELL_LISTS }, changed);
    return playPlan(plan, contentFor(changed, plan), 't-1', 'full')[0];
  };
  const does = (events, who, what) => events.filter((x) => x.who === who && (x.type === 'action' ? what.test(x.does) : x.type === 'attack' && what.test(x.with)));
  const acts = /^(Ill-Wishing|Inflict Wounds|Beak|Spare the Dying)/;
  const free = played('s72', ['familiar-command']);
  assert.ok(does(free, 'crann', acts).length);
  assert.equal(does(free, 'witch', /^Command the Familiar/).length, 0);
  // Every attack and spell of the familiar comes right after a command, in the same round.
  const tame = played('s72', []);
  const told = does(tame, 'witch', /^Command the Familiar/).map(({ round }) => round);
  assert.ok(told.length);
  const own = does(tame, 'crann', acts).filter(({ turn }) => turn === 'crann');
  assert.ok(own.length);
  for (const { round } of own) assert.ok(told.includes(round), `round ${round}`);
  const breath = ['cauldron-ice-mephit', 'cauldron-magma-mephit', 'cauldron-steam-mephit'].map((id) => milder(content, ['mephits:breath']).catalog.summons[id].stat_block.actions.map(({ name }) => name));
  for (const names of breath) assert.ok(names.includes('Claw') && !names.some((name) => /Breath/.test(name)), names.join());
  const charges = (less, level) => {
    const changed = milder(content, less);
    const plan = planOf({ name: 'one', party: ['witch/seer'], level, enemies: { ogre: 1 }, lists: SPELL_LISTS }, changed);
    const [events] = playPlan(plan, contentFor(changed, plan), 'charges', 'fast');
    return events.find(({ type }) => type === 'fight').creatures.find(({ id }) => id === 'witch').has['uses:witch:charm-charges'].max;
  };
  assert.deepEqual([charges([], 3), charges(['third-charge'], 3), charges([], 5), charges(['third-charge'], 5)], [3, 2, 4, 4]);
  const bites = (less) => played('s74', less).filter(({ type, cause }) => type === 'damage' && cause === 'Malign Bite').length;
  assert.ok(bites(['late-bite']));
  assert.equal(bites([]), 0);
  // No Inflict Wounds from the familiar below level 5, and from then on as before.
  const casts = (less, level) => {
    const changed = milder(content, less);
    const { party } = singles().find((x) => x.id === 's74');
    const { enemies, map } = groups().find(({ id }) => id === `${level}-group-2`);
    const plan = planOf({ name: 'x', party, level, enemies, map, lists: SPELL_LISTS }, changed);
    return playPlan(plan, contentFor(changed, plan), 't-2', 'full')[0];
  };
  const wounds = (events) => does(events, 'crann', /^Inflict Wounds/).length;
  const wished = (events) => does(events, 'crann', /^Ill-Wishing/).length;
  assert.ok(wounds(casts([], 3)));
  const late = casts(['early-wounds'], 3);
  assert.equal(wounds(late), 0);
  assert.ok(wished(late));
  for (const less of ['early-wounds', 'familiar-command', 'late-bite']) assert.deepEqual(casts([less], 5), casts([], 5), less);
  assert.equal(milder(content, ['curses']), content);
});

test('without: a witch below level 5 has one brew less, the one she makes last, and nothing else changes', () => {
  const carried = (id, level, less) => {
    const { party } = singles().find((x) => x.id === id);
    const plan = brewsGone(planOf({ name: 'x', party, level, enemies: { ogre: 1 }, lists: SPELL_LISTS }, content), content, less, level);
    return plan.parts[0].setup.sides[0].members.map(({ carry }) => carry);
  };
  const bottles = ({ carry }) => Object.keys(carry).filter((id) => content.catalog.magic_items[id]?.brew);
  for (const [id, now, then] of [['s69', 3, 2], ['s71', 4, 3], ['s73', 3, 2]]) {
    const [before, after] = [carried(id, 3, []), carried(id, 3, ['third-brew'])];
    assert.deepEqual(after.slice(0, 3), before.slice(0, 3));
    assert.equal(bottles({ carry: before[3] }).length, now);
    assert.deepEqual(bottles({ carry: after[3] }), bottles({ carry: before[3] }).slice(0, then));
    assert.deepEqual(carried(id, 5, ['third-brew']), carried(id, 5, []));
  }
});

test('without free-curses: the curses of both witches need Concentration, and nothing else is different', () => {
  const held = cursesHeld(content, ['free-curses']).catalog.classes;
  for (const id of ['witch', 'witch-2']) {
    const { 1: first, ...later } = held[id].features;
    const { 1: before, ...rest } = content.catalog.classes[id].features;
    assert.deepEqual(first, { ...before, rules: [...(before.rules ?? []), 'curses_concentrate'] });
    assert.deepEqual(later, rest);
  }
  assert.equal(held.wizard, content.catalog.classes.wizard);
  assert.equal(cursesHeld(content, ['late-bite']), content);
  // The rule is for this test alone.
  assert.ok(!JSON.stringify(content.catalog.classes).includes('curses_concentrate') && !JSON.stringify(content.catalog.subclasses).includes('curses_concentrate'));
});

test('without: several variants are played one after another, in single fights and over days', () => {
  for (const set of ['singles', 'days']) {
    const jobs = jobsOf({ set, level: 3, only: 's69', fights: 1, without: 'familiar-command;third-charge,late-bite' });
    assert.deepEqual([...new Set(jobs.map(({ without }) => without))], ['familiar-command', 'third-charge,late-bite'], set);
  }
});

test('give: a spell that a list leaves out is taken first, by that class alone', () => {
  const lists = listsWith('wizard:mass-suggestion,sorcerer:mass-suggestion', ['web']);
  assert.equal(lists.wizard[0], 'mass-suggestion');
  assert.deepEqual(lists.sorcerer.slice(1), SPELL_LISTS.sorcerer.filter((spell) => spell !== 'web'));
  assert.deepEqual(lists.cleric, SPELL_LISTS.cleric);
  assert.throws(() => listsWith('mage:mass-suggestion'), /wizard:mass-suggestion/);
  const party = singles().find(({ id }) => id === 's16').party;
  const knows = (give) => {
    const plan = planOf({ name: 'give', party, level: 17, enemies: { ogre: 1 }, lists: listsWith(give) }, content);
    return JSON.stringify([...contentFor(content, plan).characters.values()]).includes('"mass-suggestion"');
  };
  assert.deepEqual([knows(undefined), knows('sorcerer:mass-suggestion')], [false, true]);
});

test('again: the later groups are others than the first ones, with names and so dice of their own', () => {
  const [first, later] = [groups(), newGroups()];
  const shape = ({ map, enemies }) => JSON.stringify([map, Object.entries(enemies).sort()]);
  assert.ok(later.length >= 60);
  assert.equal(new Set([...first, ...later].map(({ id }) => id)).size, first.length + later.length);
  assert.equal(later.filter((group) => first.some((old) => shape(old) === shape(group))).length, 0);
  assert.deepEqual(new Set(jobsOf({ set: 'singles', only: 's1', again: true }).map(({ group }) => group.id)), new Set(later.map(({ id }) => id)));
});

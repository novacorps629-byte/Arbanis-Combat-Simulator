// What in a fight doesn't work yet, by name, so that no result is called accurate when it isn't.
//
// This comes from the coverage lists (content/srd/coverage.json, and coverage-monsters.json for
// creatures), and is as good as those. A creature that isn't in the SRD isn't on the list, so its
// stat block is read instead: an ability that is only text does nothing in a fight.

import * as engine from '../../engine/dist/index.js';
import { namedAbilities } from '../rules/monster-options.js';
import { readMultiattack } from '../rules/multiattack.js';
import { isChoice, tooSlow, unreadLegendary, unreadPart } from '../rules/stat-block.js';
import { abilityId } from './coverage.js';
import { listing } from './names.js';

/** Parts of an ability's entry that fights act on. */
const WORKING = ['attack', 'save', 'casts', 'aura', 'save_advantage', 'attack_advantage', 'no_opportunity_attacks', 'absorbs', 'no_healing',
  'advantage_aura', 'regeneration', 'fortitude', 'parry', 'redirect', 'uses', 'pack_tactics', 'once_per_round',
  // Moving, light, water and touch.
  'light_weakness', 'running_water', 'stake', 'shares_space', 'flows', 'incorporeal', 'burrows_rock', 'web_walker', 'ice_walk', 'clings', 'light_drag', 'leap',
  'entering', 'harmed_by_water', 'corrodes', 'barbed', 'berserk', 'averse_to', 'slowed_by', 'rough_ground', 'blurred', 'always_has', 'reactive', 'magic_proof', 'bound',
  'adhesive', 'origin',
  // What monsters do besides, and their Reactions and bodies.
  'deed', 'reacts', 'heads', 'head_reactions', 'limbs', 'reflects_spells', 'stores', 'escapes',
  // The end of a Legendary Action.
  'wave', 'regains',
  // The creatures of Arbanis (P38).
  'save_against', 'breaks', 'easily_stopped', 'doused_by', 'hive', 'shatters', 'under_snow', 'feels', 'wary', 'worded', 'immovable', 'charged', 'flowers', 'startles', 'hushed', 'one_mind', 'senses_moving', 'saves_from', 'sleepless', 'more_reactions', 'foresees', 'attuned', 'bloodied_open', 'upsets', 'last_stand', 'fog_sight', 'save_aura', 'weak_spot', 'stoops', 'lucky', 'focused', 'together', 'honors', 'stands_guard', 'undaunted', 'feigns', 'estranged', 'weakening', 'dims', 'tempted'];
/** Text that changes nothing in a fight on these maps, or that is handled without data. */
const NOTHING_LOST = /^(?:Amphibious|Limited Amphibiousness|Hold Breath|Water Breathing|Illumination|Mimicry|Legendary Resistance|Evasion|Beast of Burden|Compression|Treasure Sense|Sense Magic|Iron Scent|Ethereal Sight|Telepathic Bond|Probing Telepathy|Shark Telepathy|Shielded Mind|Divine Awareness|Speak with Beasts and Plants|Siege Monster|Soul Bag|Spirit Jar|Wishes|Troll Spawn|Training|Vampiric Connection|Forbiddance|Bonded Weapon|Gray Wound|Hive Node|Nothing Else to Eat|Stone Eater|Trained Nose|Ricochet|Borrowed Voice|Shared Dream|Secrets|Heart Sight|Truth Sense|Uncanny Observation|Inscrutable|.* Restoration)(?: \(.*)?$/;
/** What was left out of a creature that Allen approved (P38, D236), and is told instead of missed. */
const LEFT_OUT = {
  'loose-shadow:Shies from Light': 'Nobody carries a light in the simulator, so nobody can drive it away with one.',
  'fog-wight:Fog Walker': 'Fog gives it no Advantage on Stealth checks.',
  'fog-wight:Shies from Flame': 'Open flames are left out, so its attacks have no Disadvantage near one.',
  'ember-drake:Brand': 'The ground that it sets alight is left out.',
  'deep-chewer:Hive Mind': 'It decides by itself when to retreat.',
  'pain-giver:Never Dies': 'At 0 Hit Points they are out of the fight like any monster, so healing does not bring them back.',
  'pain-taker:Never Dies': 'At 0 Hit Points they are out of the fight like any monster, so healing does not bring them back.',
};
/** "The goblin takes the Disengage or Hide action.", which movement.js reads. */
const QUICK_ACTION = /^The [\w -]+ takes the [\w, ]+ action\.$/;
/** What an attack's text says after its damage. The goblins' extra damage is in the data. */
const DAMAGE = /^.*?_?Hit(?: or Miss)?:_?\s*/s;
const DEALT = /^(?:,? ?(?:plus|or)? ?\d+(?: \([^)]*\))? \w+ damage(?: (?:if|when) the attack roll had Advantage)?)+/i;

/**
 * Everything in a setup that doesn't work, or not fully.
 * @param {object} setup
 * @param {object} content from loadContent, with the setup's own characters
 * @returns {{ missing: { who: string, what: string, note?: string }[], simplified: { who, what, note }[],
 *   unlisted: { who, what }[], unchecked: string[] }} `unlisted` is what the coverage list doesn't
 *   judge (the Arbanis classes and subclasses, which are tested by themselves, aren't in it), and `unchecked` the creatures that aren't in the SRD, so their numbers aren't compared with it
 */
export function unfinishedIn(setup, content) {
  const found = { missing: [], simplified: [], unlisted: [], unchecked: [] };
  const uses = [...new Set(setup.sides.flatMap(({ members }) => members.map(({ use }) => use)))];
  const same = new Map();
  for (const use of uses) {
    const build = content.characters.get(use);
    if (build) {
      // Three Fighters who are the same are spoken of once.
      const kind = JSON.stringify({ ...build, name: '' });
      if (same.has(kind)) continue;
      same.set(kind, use);
    }
    const monster = content.catalog.monsters[use];
    const carry = [...new Set(setup.sides.flatMap(({ members }) => members).filter((m) => m.use === use).flatMap((m) => Object.keys(m.carry ?? {})).map((written) => written.split(':')[0]))];
    if (build) {
      ofCharacter(build, setup.characters?.[use] ? calledIn(setup, use, content) : build.name, carry, content, found);
    } else if (monster) {
      ofCreature(monster, content, found);
      ofItems(carry, `the ${monster.name}`, content, found);
    }
  }
  return found;
}

/** "the Fighter", or "Fighter 1" when there is another who isn't the same. */
function calledIn({ characters }, use, { catalog }) {
  const { class: id, build } = characters[use];
  const kind = (x) => JSON.stringify({ ...x, name: '' });
  const others = Object.values(characters).filter((x) => x.class === id && kind(x.build) !== kind(build));
  return others.length ? build.name : `the ${catalog.classes[id].name}`;
}

/** Everything on a single character build + carried gear that doesn't fully work yet. */
export function unfinishedOfCharacter(build, carry, content) {
  const found = { missing: [], simplified: [], unlisted: [], unchecked: [] };
  if (!build?.class_id) return found;
  const items = [...new Set(Object.keys(carry ?? {}).map((written) => written.split(':')[0]))];
  ofCharacter(build, build.name || 'this character', items, content, found);
  return found;
}

function ofCharacter(build, who, carry, { catalog, coverage }, found) {
  const sheet = engine.computeSheet(build, catalog);
  const chosen = new Set(Object.values(build.choices).flat());
  const holds = [...carry, ...engine.createState(build, catalog).inventory.map(({ item }) => item)];
  const judge = judgeFor(who, found);
  const classLevels = new Map();
  for (const id of [build.class_id, ...build.levels.map((l) => l.class_id)].filter(Boolean)) {
    classLevels.set(id, (classLevels.get(id) ?? 0) + 1);
  }
  const own = [...classLevels.keys(), ...Object.keys(catalog.subclasses).filter((id) => chosen.has(id))];
  for (const id of own) {
    const cls = catalog.subclasses[id]?.class ?? id;
    const clsLevel = classLevels.get(cls) ?? build.levels.length + 1;
    const features = Object.entries(coverage.features).filter(([key]) => key.startsWith(`${id}:`));
    if (!features.length) {
      const about = catalog.classes[id] ?? catalog.subclasses[id];
      // Arbanis classes and subclasses aren't in the SRD, so its list has no place for them. Each was
      // built and tested by itself, and what the simulator leaves out of one is in its own text.
      if (about.source === 'arbanis') found.simplified.push(...leftOutOf(about, clsLevel).map((x) => ({ who, ...x })));
      else found.unlisted.push({ who, what: `the ${about.name}` });
    }
    for (const [key, entry] of features) {
      const [, from, feature] = key.split(':');
      if (Number(from) > clsLevel || !matters(feature, { sheet, chosen, catalog, holds })) continue;
      judge(entry, entry.name, entry.name);
    }
  }
  for (const [id, entry] of Object.entries(coverage.options)) if (chosen.has(id)) judge(entry, catalog.features[id].name);
  for (const { id } of sheet.spells) {
    // Like the Arbanis subclasses, an Arbanis spell isn't on the SRD's list. One that is only text does nothing.
    const { source, mechanics } = catalog.spells[id];
    if (!coverage.spells[id] && source === 'arbanis' && mechanics) continue;
    judge(coverage.spells[id], `the spell ${catalog.spells[id].name}`, `the spell ${catalog.spells[id].name}`);
  }
  const species = catalog.species[build.species_id];
  // A human's traits are feats and a skill, and the half-lamp's are all built and tested.
  if (species && !['human', 'half-lamp'].includes(species.id)) found.unlisted.push({ who, what: `the ${species.name}'s traits` });
  ofItems(carry, who, { catalog, coverage }, found);
}

/** What the texts of a class or subclass say that the simulator does in another way, or not at all. */
function leftOutOf({ features }, level) {
  return Object.entries(features ?? {}).filter(([from]) => Number(from) <= level).flatMap(([, { traits = [] }]) => traits)
    .flatMap(({ name, text }) => {
      const said = text.split(/(?<=\.)\s+/).filter((sentence) => /\bsimulator\b/.test(sentence));
      return said.length ? [{ what: name, note: said.join(' ') }] : [];
    });
}

/** Puts something in the right list by its mark. What the list doesn't have is `unlisted`. */
const judgeFor = (who, found) => (entry, what, name = what) => {
  if (!entry) found.unlisted.push({ who, what: name });
  else if (entry.mark === 'missing') found.missing.push({ who, what, ...(entry.note ? { note: entry.note } : {}) });
  else if (entry.mark === 'simplified') found.simplified.push({ who, what, ...(entry.simple ? { note: entry.simple } : {}) });
};

/** The magic items in someone's `carry`. A witch's brews aren't in the SRD, and work. */
function ofItems(carry, who, { catalog, coverage }, found) {
  for (const id of carry) {
    const item = catalog.magic_items[id];
    if (!item || (!coverage.items[id] && item.category === 'potion')) continue;
    judgeFor(who, found)(coverage.items[id], item.name);
  }
}

/** Some features are only unfinished for those who made a certain choice. Their notes on the list say which. */
function matters(feature, { sheet, chosen, catalog, holds }) {
  if (/fighting-style$/.test(feature)) return [...chosen].some((id) => ['blessed-warrior', 'druidic-warrior'].includes(id));
  if (feature === 'weapon-mastery') return sheet.weapon_masteries.some((id) => holds.includes(id) && catalog.weapons[id]?.mastery === 'nick');
  // These are judged by the options that were chosen.
  return !['eldritch-invocations', 'metamagic'].includes(feature);
}

function ofCreature(monster, { coverage, catalog }, found) {
  const who = `the ${monster.name}`;
  const add = (what, note) => found.missing.push({ who, what, ...(note ? { note } : {}) });
  const clean = (name) => name.replace(/ \(.*\)$/, '');
  const base = monster.source === 'srd-5.2.1' ? monster : catalog.monsters[monster.made_from];
  const attacks = monster.actions.filter(({ attack }) => attack).map(({ name }) => clean(name));
  for (const section of ['traits', 'actions', 'bonus_actions', 'reactions', 'legendary_actions']) {
    for (const [i, entry] of monster[section].entries()) {
      // A template (P38) leaves what the SRD's creature had as it was.
      const isListed = base === monster || Boolean(base?.[section].some((x) => x.name === entry.name));
      if (!isListed && (isChoice(entry, monster[section][i + 1]) || (!entry.save && tooSlow(entry)))) continue;
      const name = clean(entry.name);
      const leftOut = LEFT_OUT[`${monster.id}:${name}`];
      if (leftOut) found.simplified.push({ who, what: name, note: leftOut });
      if (isListed) {
        const { mark, note, simple } = coverage.monsters[abilityId(base, section, entry.name)] ?? {};
        if (mark === 'simplified') found.simplified.push({ who, what: name, note: simple });
        if (!mark) found.unlisted.push({ who, what: name });
        if (mark !== 'missing' || NOTHING_LOST.test(entry.name)) continue;
        if (!entry.attack?.damage.length) {
          add(name, note);
          continue;
        }
      }
      // What the data of a creature that isn't in the SRD leaves out, by its own words.
      const readBy = section === 'legendary_actions' ? unreadLegendary : unreadPart;
      const works = section !== 'legendary_actions' || WORKING.some((key) => key !== 'once_per_round' && entry[key]) || entry.attacks?.length;
      const unread = isListed ? '' : works ? readBy(entry, monster.traits.find(({ origin }) => origin)?.origin) : '';
      if (!isListed && section === 'reactions' && !entry.parry && !entry.redirect && !entry.reacts && !entry.casts) {
        add(name);
        continue;
      }
      if (!isListed && entry.casts && section === 'reactions') {
        const others = entry.casts.spells.filter(({ spell }) => !['counterspell', 'shield'].includes(spell)).map(({ spell }) => catalog.spells[spell].name);
        if (others.length) add(name, `As a Reaction, only Counterspell and Shield work, not ${listing(others)}.`);
        continue;
      }
      if (unread) {
        add(`part of ${name}`, unread);
        continue;
      }
      if (entry.attack && isListed) {
        const rest = entry.text.replace(DAMAGE, '').replace(DEALT, '').replace(/^[\s.,]+/, '');
        // What a hit does besides damage is in the data then, or when more damage comes.
        const isRead = entry.attack.on_hit?.length || entry.attack.damage.some(({ when }) => when);
        if (rest && !isRead) add(`what ${name} does besides damage`, rest);
        continue;
      }
      if (works && (WORKING.some((key) => (Array.isArray(entry[key]) ? entry[key].length : entry[key])) || entry.attacks?.length)) continue;
      if (NOTHING_LOST.test(entry.name) || QUICK_ACTION.test(entry.text)) continue;
      if (name === 'Multiattack') {
        if (!readMultiattack(entry.text, attacks, 'same', monster.multiattack, namedAbilities(monster, catalog.spells))) add('Multiattack', entry.text);
        continue;
      }
      if (!leftOut) add(name);
    }
  }
  for (const spell of new Set(engine.monsterSpells(monster).map((line) => line.spell))) {
    const entry = coverage.spells[spell];
    if (entry?.mark === 'missing') add(`the spell ${catalog.spells[spell].name}`, entry.note);
  }
  if (monster.source !== 'srd-5.2.1') found.unchecked.push(monster.name);
}

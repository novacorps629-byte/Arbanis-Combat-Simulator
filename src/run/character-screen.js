// The character screen's side of the work (web/character.html): builds and edits a character step
// by step through the engine's own character builder, checks carried weapons, armor and magic items
// against the rules, names anything that doesn't fully work yet, and saves it to
// content/arbanis/characters/ so both the encounter screen and quick fights can use it.
//
// Like builder.js, the page holds the draft build and carried gear and sends them with each change,
// so nothing is kept in memory on the server between requests.

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as engine from '../../engine/dist/index.js';
import { itemOf, itemTitle, unattuned, withGear } from '../rules/gear.js';
import { fillHero } from './heroes.js';
import { classesOf, listing, slug } from './names.js';
import { HOME } from './quick.js';
import { asSaved } from './request.js';
import { unfinishedOfCharacter } from './unfinished.js';

const { builder } = engine;

/** The source mark of characters saved from this screen, so built-in playtest characters are never overwritten. */
export const MADE_ON_CHARACTER_SCREEN = 'the character screen';
const LONGEST_NAME = 80;
/** Names that Windows keeps for itself, whatever comes after the dot. */
const NOT_ON_WINDOWS = /^(?:con|prn|aux|nul|com\d|lpt\d)$/;

const refuse = (words) => { throw new Error(words); };
const byName = (a, b) => a.name.localeCompare(b.name, 'en');

/** Plain-English reason why a Druid of `druidLevel` cannot take a Beast form (SRD p. 42). */
function formReason(problem, monster, druidLevel) {
  if (!problem) return null;
  if (problem === 'no_beast') return `${monster?.name ?? 'That creature'} is not a Beast.`;
  if (problem === 'flies') return 'Cannot take a form with a Fly speed until Druid level 8 (SRD p. 42).';
  if (problem === 'challenge') {
    const cap = druidLevel >= 8 ? '1' : druidLevel >= 4 ? '1/2' : druidLevel >= 2 ? '1/4' : 'none';
    return druidLevel < 2
      ? 'Wild Shape starts at Druid level 2.'
      : `Challenge Rating ${monster?.cr ?? '?'} is above the level ${druidLevel} limit (max CR ${cap}, SRD p. 42).`;
  }
  return 'That creature is not in the catalog.';
}

/** Whether a character is a user-made one that can be updated in place. */
export const isOwnCharacter = (raw) => raw?.source === MADE_ON_CHARACTER_SCREEN;

/** Everything the character screen needs to list classes, subclasses, species, backgrounds, gear, magic items, beasts and saved characters. */
export function partsOfCharacter(content) {
  const { catalog, characters, coverage } = content;
  const subclassesByClass = new Map();
  for (const sub of Object.values(catalog.subclasses)) {
    const list = subclassesByClass.get(sub.class) ?? [];
    list.push({
      id: sub.id,
      name: sub.name,
      description: sub.description ?? '',
      source: sub.source,
      isArbanis: sub.source !== 'srd-5.2.1',
    });
    subclassesByClass.set(sub.class, list);
  }
  for (const list of subclassesByClass.values()) list.sort(byName);

  const classes = Object.values(catalog.classes).map((cls) => ({
    id: cls.id,
    name: cls.name,
    description: cls.description ?? '',
    source: cls.source,
    isArbanis: cls.source !== 'srd-5.2.1',
    hitDie: cls.hit_die,
    primaryAbilities: [...cls.primary_abilities],
    subclassLevel: cls.subclass_level,
    standardArray: { ...cls.standard_array },
    armorTraining: [...cls.grants.armor_training],
    weaponProficiencies: [...cls.grants.weapon_proficiencies],
    savingThrows: [...cls.grants.saving_throws],
    subclasses: subclassesByClass.get(cls.id) ?? [],
  })).sort(byName);

  const species = Object.values(catalog.species).map((sp) => {
    const speed = (sp.grants?.effects ?? []).find((e) => e.target === 'speed' && e.op === 'set')?.value ?? 30;
    return {
      id: sp.id,
      name: sp.name,
      description: sp.description ?? '',
      speed,
      size: sp.grants?.size ?? null,
      source: sp.source,
      traits: (sp.grants?.traits ?? []).map(({ name, text }) => ({ name, text })),
    };
  }).sort(byName);

  const backgrounds = Object.values(catalog.backgrounds).map((bg) => ({
    id: bg.id,
    name: bg.name,
    description: bg.description ?? '',
    abilityScores: [...bg.ability_scores],
    skills: [...(bg.grants?.skills ?? [])],
    tools: [...(bg.grants?.tools ?? [])],
    feats: (bg.grants?.feats ?? []).map(({ feat }) => catalog.feats[feat]?.name ?? feat),
    source: bg.source,
  })).sort(byName);

  const weapons = Object.values(catalog.weapons).map((w) => ({
    id: w.id,
    name: w.name,
    category: w.category,
    kind: w.kind,
    damage: w.damage,
    damageType: w.damage_type,
    properties: [...(w.properties ?? [])],
    mastery: w.mastery ?? null,
    cost: w.cost ?? '',
  })).sort(byName);

  const armor = Object.values(catalog.armor).map((a) => ({
    id: a.id,
    name: a.name,
    category: a.category,
    baseAc: a.base_ac,
    dexCap: a.dex_cap ?? null,
    strength: a.strength ?? null,
    stealthDisadvantage: Boolean(a.stealth_disadvantage),
    cost: a.cost ?? '',
  })).sort((a, b) => a.category.localeCompare(b.category) || a.baseAc - b.baseAc || byName(a, b));

  const gear = [
    ...Object.values(catalog.gear).map((g) => ({ id: g.id, name: g.name, cost: g.cost ?? '', table: 'gear' })),
    ...Object.values(catalog.tools).map((t) => ({ id: t.id, name: t.name, cost: t.cost ?? '', table: 'tools' })),
  ].sort(byName);

  const baseName = (id) => catalog.weapons[id]?.name ?? catalog.armor[id]?.name ?? catalog.gear[id]?.name ?? id;
  const magicItems = Object.values(catalog.magic_items).map((m) => {
    const cov = coverage.items?.[m.id];
    const bases = m.base ? engine.magicItemBases(catalog, m.id).map((id) => ({ id, name: baseName(id) })) : [];
    return {
      id: m.id,
      name: m.name,
      category: m.category,
      rarity: m.rarity,
      attunement: Boolean(m.attunement),
      attunementClasses: [...(m.attunement_classes ?? [])],
      attunementSpellcaster: Boolean(m.attunement_spellcaster),
      variants: (m.variants ?? []).map(({ id, name }) => ({ id, name })),
      bases,
      coverage: cov?.mark ?? (m.category === 'potion' ? 'works' : 'unlisted'),
      note: cov?.note ?? cov?.simple ?? null,
      description: m.description ?? '',
    };
  }).sort(byName);

  const beasts = Object.values(catalog.monsters)
    .filter((m) => engine.isBeast(m))
    .map((m) => ({
      id: m.id,
      name: m.name,
      cr: m.cr,
      size: m.size,
      ac: m.ac,
      hp: m.hp,
      fly: (m.speed?.fly ?? 0) > 0,
      swim: (m.speed?.swim ?? 0) > 0,
    }))
    .sort((a, b) => engine.challenge(a.cr) - engine.challenge(b.cr) || byName(a, b));

  const savedCharacters = [...characters].map(([id, raw]) => {
    const chosen = new Set(Object.values(raw.choices ?? {}).flat());
    const cls = catalog.classes[raw.class_id];
    const sub = Object.values(catalog.subclasses).find((s) => chosen.has(s.id));
    const sp = catalog.species[raw.species_id];
    return {
      id,
      name: raw.name,
      level: (raw.levels?.length ?? 0) + 1,
      classId: raw.class_id,
      classNames: classesOf(raw, catalog),
      speciesName: sp?.name ?? null,
      isOwn: isOwnCharacter(raw),
      isArbanis: Boolean((cls && cls.source !== 'srd-5.2.1') || (sub && sub.source !== 'srd-5.2.1')),
    };
  }).sort((a, b) => Number(b.isOwn) - Number(a.isOwn) || byName(a, b));

  return {
    classes,
    species,
    backgrounds,
    abilities: engine.ABILITIES.map((id) => ({ id, name: engine.ABILITY_NAMES[id], short: id.toUpperCase() })),
    alignments: engine.ALIGNMENTS.map((id) => ({ id, name: engine.ALIGNMENT_NAMES[id] })),
    creation: {
      standardArray: [...catalog.creation.standard_array],
      pointBuy: { ...catalog.creation.point_buy },
      maxScoreAtCreation: catalog.creation.max_score_at_creation,
      maxLevel: catalog.creation.max_level,
      multiclassMinScore: catalog.creation.multiclass_min_score,
    },
    items: { weapons, armor, gear, magicItems },
    beasts,
    characters: savedCharacters,
  };
}

/** A blank draft character ready for the character screen. */
export function newCharacter() {
  return engine.createBuild({ version: engine.DOCUMENT_VERSION, packs: ['srd-corrections', 'arbanis'] });
}

/** Opens a saved character (built-in or user-made) for viewing, editing or copying. */
export function openCharacter(id, content) {
  const raw = content.characters.get(id) ?? refuse('That saved character is not there any more.');
  const build = parseDraft(raw);
  // What a built-in character carries is written in the playtest fights, not on its sheet.
  const carry = normalizeCarry(asSaved(id, content).carry, content.catalog);
  return { ...viewCharacter(build, carry, content), id, isOwn: isOwnCharacter(raw) };
}

/** Applies one step to a draft build + carry using the engine's character builder and returns the updated view. */
export function changeCharacter(rawBuild, rawCarry, step, content) {
  const { catalog, coverage } = content;
  let build = parseDraft(rawBuild);
  let carry = normalizeCarry(rawCarry, catalog);
  const notes = [];

  if (step) {
    if (!step || typeof step !== 'object' || !Object.hasOwn(STEPS, step.do)) {
      refuse('There is no such change.');
    }
    const done = STEPS[step.do](build, carry, step, { catalog, coverage });
    build = done.build;
    carry = done.carry ?? carry;
    if (done.notes?.length) notes.push(...done.notes);
  }

  return viewCharacter(build, carry, content, notes);
}

function parseDraft(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) refuse("That character can't be read.");
  try {
    return engine.parseBuild(raw);
  } catch (error) {
    refuse(`That character build is not valid: ${error.message}`);
  }
}

function normalizeCarry(raw, catalog) {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) refuse('Carried gear must be an object of items and counts.');
  const out = {};
  for (const [written, qty] of Object.entries(raw)) {
    const count = Number(qty);
    if (!Number.isInteger(count) || count < 0 || count > 99) {
      refuse(`The count for "${written}" must be a whole number from 0 to 99.`);
    }
    if (count === 0) continue;
    const { problem } = itemOf(written, catalog);
    if (problem) refuse(problem);
    out[written] = count;
  }
  return out;
}

const druidLevelOf = (build) =>
  [build.class_id, ...build.levels.map((l) => l.class_id)].filter((id) => id === 'druid').length;

/** Keeps only Wild Shape forms legal for `targetDruidLevel`. */
function trimFormsFor(build, targetDruidLevel, catalog, notes) {
  if (!build.forms?.length) return build;
  const max = engine.formsKnown(targetDruidLevel);
  const kept = build.forms.filter((id) => engine.formProblem(catalog, id, targetDruidLevel) === null).slice(0, max);
  if (kept.length === build.forms.length) return build;
  notes.push(targetDruidLevel < 2 ? 'Wild Shape forms cleared because the character is no longer a level 2+ Druid.' : `Wild Shape forms trimmed to fit Druid level ${targetDruidLevel}.`);
  return engine.updateBuild(build, { forms: kept.length ? kept : undefined });
}

const STEPS = {
  name(build, carry, { value }, { catalog }) {
    const text = String(value ?? '').trim();
    if (!text) return { build: engine.updateBuild(build, { name: '' }), carry, notes: [] };
    if (text.length > LONGEST_NAME) refuse(`A character name can be at most ${LONGEST_NAME} letters long.`);
    const res = builder.setName(build, catalog, text);
    return { build: res.build, carry, notes: [...res.notes] };
  },
  alignment(build, carry, { value }, { catalog }) {
    if (!value) return { build: engine.updateBuild(build, { alignment: null }), carry, notes: [] };
    if (!engine.ALIGNMENTS.includes(value)) refuse('That is not a valid alignment.');
    const res = builder.setAlignment(build, catalog, value);
    return { build: res.build, carry, notes: [...res.notes] };
  },
  class(build, carry, { value }, { catalog }) {
    const classId = String(value ?? '');
    if (!classId || !Object.hasOwn(catalog.classes, classId)) refuse(`There is no class called "${classId}".`);
    if (build.class_id === classId) return { build, carry, notes: [] };
    const notes = [];
    const singleClass = !build.class_id || build.levels.every((l) => l.class_id === build.class_id);
    if (!singleClass) {
      const nextDruid = druidLevelOf(build) - (build.class_id === 'druid' ? 1 : 0) + (classId === 'druid' ? 1 : 0);
      const prepared = trimFormsFor(build, nextDruid, catalog, notes);
      const res = builder.setClass(prepared, catalog, classId);
      notes.push(...res.notes);
      return { build: res.build, carry, notes };
    }
    // Single-class character: change the starting class and carry the same total level across cleanly.
    const targetLevel = engine.characterLevel(build);
    let next = trimFormsFor(build, classId === 'druid' ? targetLevel : 0, catalog, notes);
    while (next.levels.length) next = builder.removeLastLevel(next, catalog).build;
    const setRes = builder.setClass(next, catalog, classId);
    next = setRes.build;
    notes.push(...setRes.notes);
    for (let lv = 2; lv <= targetLevel; lv++) {
      const up = builder.levelUp(next, catalog, classId, null);
      next = up.build;
      notes.push(...up.notes);
    }
    if (build.class_id && targetLevel > 1) {
      notes.unshift(`Switched all ${targetLevel} levels to ${catalog.classes[classId].name}.`);
    }
    return { build: next, carry, notes };
  },
  level(build, carry, { value }, { catalog }) {
    const target = Number(value);
    if (!Number.isInteger(target) || target < 1 || target > catalog.creation.max_level) {
      refuse(`A character's level must be a whole number from 1 to ${catalog.creation.max_level}.`);
    }
    if (!build.class_id) refuse('Choose a class before setting the level.');
    let next = build;
    const notes = [];
    const cur = engine.characterLevel(next);
    if (target > cur) {
      const cls = next.levels.at(-1)?.class_id ?? next.class_id;
      for (let lv = cur + 1; lv <= target; lv++) {
        const up = builder.levelUp(next, catalog, cls, null);
        next = up.build;
        notes.push(...up.notes);
      }
    } else if (target < cur) {
      const keptLevels = next.levels.slice(0, target - 1);
      const nextDruid = [next.class_id, ...keptLevels.map((l) => l.class_id)].filter((id) => id === 'druid').length;
      next = trimFormsFor(next, nextDruid, catalog, notes);
      for (let lv = cur; lv > target; lv--) {
        const down = builder.removeLastLevel(next, catalog);
        next = down.build;
        notes.push(...down.notes);
      }
    }
    return { build: next, carry, notes };
  },
  levelUp(build, carry, { classId, hp = null }, { catalog }) {
    const id = classId ?? build.class_id;
    if (!id) refuse('Choose a starting class first.');
    const res = builder.levelUp(build, catalog, id, hp === '' || hp === undefined ? null : hp);
    return { build: res.build, carry, notes: [...res.notes] };
  },
  removeLastLevel(build, carry, _step, { catalog }) {
    const notes = [];
    const removed = build.levels.at(-1)?.class_id;
    const prepared = removed === 'druid' ? trimFormsFor(build, druidLevelOf(build) - 1, catalog, notes) : build;
    const res = builder.removeLastLevel(prepared, catalog);
    notes.push(...res.notes);
    return { build: res.build, carry, notes };
  },
  levelClass(build, carry, { level, classId }, { catalog }) {
    const notes = [];
    const lv = Number(level);
    const id = String(classId ?? '');
    const old = lv === 1 ? build.class_id : build.levels[lv - 2]?.class_id;
    const nextDruid = druidLevelOf(build) - (old === 'druid' ? 1 : 0) + (id === 'druid' ? 1 : 0);
    const prepared = nextDruid < druidLevelOf(build) ? trimFormsFor(build, nextDruid, catalog, notes) : build;
    const res = builder.setLevelClass(prepared, catalog, lv, id);
    notes.push(...res.notes);
    return { build: res.build, carry, notes };
  },
  levelHp(build, carry, { level, hp = null }, { catalog }) {
    const parsed = hp === null || hp === '' || hp === undefined ? null : Number(hp);
    const res = builder.setLevelHp(build, catalog, Number(level), parsed);
    return { build: res.build, carry, notes: [...res.notes] };
  },
  species(build, carry, { value }, { catalog }) {
    const res = builder.setSpecies(build, catalog, String(value ?? ''));
    return { build: res.build, carry, notes: [...res.notes] };
  },
  background(build, carry, { value }, { catalog }) {
    const res = builder.setBackground(build, catalog, String(value ?? ''));
    return { build: res.build, carry, notes: [...res.notes] };
  },
  abilityMethod(build, carry, { method, rolledPool }, { catalog }) {
    if (!engine.ABILITY_METHODS.includes(method)) refuse('Choose Standard Array, Point Buy, or Rolled scores.');
    let pool = [];
    const notes = [];
    if (method === 'roll') {
      if (Array.isArray(rolledPool) && rolledPool.length) {
        pool = rolledPool.map(Number);
        if (pool.length !== 6 || pool.some((n) => !Number.isInteger(n) || n < 3 || n > 18)) {
          refuse('Rolled ability scores must be 6 whole numbers from 3 to 18.');
        }
      } else {
        const rolls = engine.rollAbilityScores();
        pool = rolls.map((r) => r.total);
        notes.push(`Rolled 4d6 drop lowest: ${pool.join(', ')}.`);
      }
    }
    let res = builder.setAbilityMethod(build, catalog, method, pool);
    notes.push(...res.notes);
    if (method === 'point_buy') {
      const start = Object.fromEntries(engine.ABILITIES.map((a) => [a, catalog.creation.point_buy.min_score]));
      res = builder.setBaseScores(res.build, catalog, start);
      notes.push(...res.notes);
    }
    return { build: res.build, carry, notes };
  },
  baseScores(build, carry, { scores }, { catalog }) {
    if (!scores || typeof scores !== 'object') refuse('Ability scores must be provided.');
    const clean = {};
    for (const a of engine.ABILITIES) {
      if (scores[a] !== undefined && scores[a] !== null && scores[a] !== '') {
        const n = Number(scores[a]);
        if (!Number.isInteger(n)) refuse(`${engine.ABILITY_NAMES[a]} must be a whole number.`);
        clean[a] = n;
      }
    }
    const res = builder.setBaseScores(build, catalog, clean);
    return { build: res.build, carry, notes: [...res.notes] };
  },
  useRecommendedScores(build, carry, _step, { catalog }) {
    if (!build.class_id) refuse('Choose a class first so recommended scores can be applied.');
    const cls = catalog.classes[build.class_id];
    const notes = [];
    let next = build;
    if (next.ability_method !== 'standard_array' && next.ability_method !== 'point_buy') {
      const m = builder.setAbilityMethod(next, catalog, 'standard_array');
      next = m.build;
      notes.push(...m.notes);
    }
    const res = builder.setBaseScores(next, catalog, cls.standard_array);
    notes.push(...res.notes, `Applied ${cls.name} recommended scores.`);
    return { build: res.build, carry, notes };
  },
  backgroundBonus(build, carry, { bonus }, { catalog }) {
    if (!bonus || typeof bonus !== 'object') refuse('Background bonuses must be provided.');
    const clean = {};
    for (const a of engine.ABILITIES) {
      const n = Number(bonus[a] ?? 0);
      if (n !== 0) {
        if (!Number.isInteger(n) || n < 0) refuse(`Bonus for ${engine.ABILITY_NAMES[a]} must be a whole number.`);
        clean[a] = n;
      }
    }
    const res = builder.setBackgroundBonus(build, catalog, clean);
    return { build: res.build, carry, notes: [...res.notes] };
  },
  choice(build, carry, { key, values }, { catalog }) {
    if (typeof key !== 'string' || !Array.isArray(values)) refuse('A choice key and list of values are required.');
    const res = builder.setChoice(build, catalog, key, values.map(String));
    return { build: res.build, carry, notes: [...res.notes] };
  },
  forms(build, carry, { forms }, { catalog }) {
    if (!Array.isArray(forms)) refuse('Wild Shape forms must be a list.');
    const dLevel = druidLevelOf(build);
    const max = engine.formsKnown(dLevel);
    if (dLevel < 2 && forms.length) refuse('Wild Shape is available starting at Druid level 2 (SRD p. 42).');
    const unique = [...new Set(forms.map(String))];
    for (const id of unique) {
      const problem = engine.formProblem(catalog, id, dLevel);
      if (problem) refuse(formReason(problem, catalog.monsters[id], dLevel));
    }
    if (unique.length > max) {
      refuse(`A level ${dLevel} Druid can know at most ${max} Beast forms (SRD p. 42).`);
    }
    return { build: engine.updateBuild(build, { forms: unique.length ? unique : undefined }), carry, notes: [] };
  },
  gear(build, carry, { item, qty }, { catalog }) {
    const written = String(item ?? '').trim();
    if (!written) refuse('Choose an item first.');
    const { problem } = itemOf(written, catalog);
    if (problem) refuse(problem);
    const count = Number(qty);
    if (!Number.isInteger(count) || count < 0 || count > 99) refuse('Item count must be a whole number from 0 to 99.');
    const next = { ...carry };
    if (count === 0) delete next[written];
    else next[written] = count;
    return { build, carry: next, notes: [] };
  },
  fillRest(build, carry, _step, { catalog, coverage }) {
    const done = fillHero(build, carry, catalog, coverage);
    const notes = done.filled.length
      ? [`Filled in: ${listing(done.filled)}.`]
      : ['Everything is already filled in.'];
    return { build: done.build, carry: done.carry, notes };
  },
};

/** Computes the complete UI view of a draft character: choices with unavailable reasons, sheet, gear warnings and unfinished abilities. */
export function viewCharacter(build, carry, content, notes = []) {
  const { catalog, coverage } = content;
  const ev = engine.evaluate(build, catalog);
  const { resolution: res, report } = ev;
  const level = engine.characterLevel(build);

  const spellInfo = (id) => {
    const sp = catalog.spells[id];
    if (!sp) return null;
    const cov = coverage.spells?.[id];
    return {
      spellLevel: sp.level,
      school: sp.school,
      castingTime: sp.casting_time,
      range: sp.range,
      concentration: Boolean(sp.concentration),
      ritual: Boolean(sp.ritual),
      coverage: cov?.mark ?? 'unlisted',
      note: cov?.note ?? cov?.simple ?? null,
    };
  };

  const optionMeta = (choice, opt) => {
    const out = { id: opt.id, name: opt.name, unavailable: opt.unavailable ?? null };
    const { kind } = choice.definition;
    if (kind === 'spell') {
      Object.assign(out, spellInfo(opt.id) ?? {});
    } else if (kind === 'feat') {
      const feat = catalog.feats[opt.id];
      if (feat) out.description = feat.description ?? '';
      if (feat?.unsupported) out.note = feat.unsupported;
    } else if (kind === 'feature') {
      const feat = catalog.features[opt.id];
      const cov = coverage.options?.[opt.id];
      if (feat) out.description = feat.description ?? '';
      if (cov) {
        out.coverage = cov.mark;
        out.note = cov.note ?? cov.simple ?? null;
      }
    } else if (kind === 'subclass') {
      const sub = catalog.subclasses[opt.id];
      if (sub) {
        out.description = sub.description ?? '';
        out.isArbanis = sub.source !== 'srd-5.2.1';
      }
    } else if (kind === 'option') {
      const def = (choice.definition.options ?? []).find((o) => o.id === opt.id);
      if (def?.description) out.description = def.description;
      const cov = coverage.options?.[opt.id];
      if (cov) {
        out.coverage = cov.mark;
        out.note = cov.note ?? cov.simple ?? null;
      }
    }
    return out;
  };

  const choices = res.choices
    .filter((c) => c.fixed === null)
    .map((c) => {
      const selected = [...res.selected(c)];
      const base = {
        key: c.key,
        step: c.step,
        level: c.level,
        label: c.label,
        sourceName: c.source.name,
        kind: c.definition.kind,
        count: res.countOf(c),
        required: res.required(c),
        selected,
        maxScore: c.definition.max_score ?? null,
        isReplace: Boolean(c.replaces),
      };
      if (c.replaces) {
        const oldOptions = res.replaceOld(c).map((o) => ({ id: o.id, name: o.name, unavailable: o.unavailable ?? null }));
        const newByOld = {};
        for (const old of oldOptions) {
          if (!old.unavailable) {
            newByOld[old.id] = res.replaceNew(c, old.id).map((o) => optionMeta(c, o));
          }
        }
        return { ...base, replaceLabel: c.replaces.label, oldOptions, newByOld };
      }
      return { ...base, options: res.options(c).map((o) => optionMeta(c, o)) };
    });

  const dLevel = druidLevelOf(build);
  const wildShape = dLevel >= 2 ? {
    druidLevel: dLevel,
    maxForms: engine.formsKnown(dLevel),
    selected: [...(build.forms ?? [])],
    problems: Object.fromEntries(
      Object.values(catalog.monsters)
        .filter((m) => engine.isBeast(m))
        .map((m) => [m.id, formReason(engine.formProblem(catalog, m.id, dLevel), m, dLevel)])
        .filter(([, why]) => why),
    ),
  } : null;

  const abilityStatus = {
    method: build.ability_method,
    rolledPool: [...build.rolled_pool],
    unassigned: build.ability_method === 'standard_array' || build.ability_method === 'roll'
      ? [...engine.unassignedValues(build.ability_method, build.base_scores, catalog.creation, build.rolled_pool)]
      : [],
    pointBuy: build.ability_method === 'point_buy'
      ? engine.pointBuyStatus(build.base_scores, catalog.creation.point_buy)
      : null,
    backgroundAllowed: build.background_id ? [...catalog.backgrounds[build.background_id].ability_scores] : [],
  };

  const errors = report.issues.filter((i) => i.severity === 'error').map((i) => ({ step: i.step, level: i.level, message: i.message, choiceKey: i.choice_key }));
  // Alignment is optional for combat (playtest and ready-made characters leave it null).
  const pending = report.issues
    .filter((i) => i.severity === 'pending' && i.detail.code !== 'issue.choose_alignment')
    .map((i) => ({ step: i.step, level: i.level, message: i.message, choiceKey: i.choice_key }));
  const ruleNotes = report.issues
    .filter((i) => i.severity === 'note')
    .map((i) => ({ step: i.step, level: i.level, message: i.message }));

  const sheet = summarizeSheet(build, carry, catalog, ev.sheet);
  const unfinished = unfinishedOfCharacter(build, carry, content);
  const levelUpOptions = build.class_id
    ? builder.levelUpOptions(build, catalog).map((o) => ({
        classId: o.class_id,
        name: o.name,
        classLevel: o.class_level,
        hitDie: o.hit_die,
        fixedHp: o.fixed_hp,
        unavailable: o.unavailable,
      }))
    : [];

  return {
    build: JSON.parse(JSON.stringify(build)),
    carry,
    notes,
    level,
    classNames: classesOf(build, catalog),
    levels: build.levels.map((l, i) => ({
      level: i + 2,
      classId: l.class_id,
      className: catalog.classes[l.class_id]?.name ?? l.class_id,
      hitDie: catalog.classes[l.class_id]?.hit_die ?? 8,
      fixedHp: builder.fixedHitPoints(catalog.classes[l.class_id]?.hit_die ?? 8),
      hp: l.hp,
    })),
    levelUpOptions,
    abilityStatus,
    choices,
    wildShape,
    issues: { errors, pending, notes: ruleNotes },
    canSave: errors.length === 0 && pending.filter((i) => i.step !== 'details').length === 0,
    sheet,
    unfinished,
  };
}

const titled = (id) => String(id).split('-').map((x) => x[0].toUpperCase() + x.slice(1)).join(' ');
/** Class features that are only a choice, which the sheet shows by what was chosen. */
const ONLY_CHOICES = /^(?:Ability Score Improvement|Epic Boon|.* Subclass)$/;
const ECONOMY = { action: 'Action', bonus_action: 'Bonus Action', reaction: 'Reaction' };

/**
 * What the character can do, in groups: its subclass first, because that is what others know least,
 * then its class, its species and its feats. Each has its rules text, and what it costs to use.
 */
function featuresOf(build, sheet, catalog) {
  const named = (table) => new Set(Object.values(table).map(({ name }) => name));
  const [subclasses, classes] = [named(catalog.subclasses), named(catalog.classes)];
  const kindOf = (source) => (subclasses.has(source) ? 'subclass' : classes.has(source) ? 'class' : source === catalog.species[build.species_id]?.name ? 'species' : 'other');
  const groups = new Map();
  for (const { name, text, source, level } of sheet.traits) {
    if (ONLY_CHOICES.test(name)) continue;
    const kind = kindOf(source);
    if (!groups.has(source)) groups.set(source, { source, kind, features: [] });
    const uses = sheet.actions.filter((x) => x.name === name || x.name.replace(/ \(.*\)$/, '') === name);
    const costs = [...new Set(uses.map(({ economy }) => ECONOMY[economy]).filter(Boolean))];
    groups.get(source).features.push({ name, text, level, ...(costs.length ? { costs } : {}), ...(diceOf(name, sheet) ? { dice: diceOf(name, sheet) } : {}) });
  }
  const order = ['subclass', 'class', 'species', 'other'];
  return [...groups.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
}

/** What a feature adds at this level: "9d6" for Sneak Attack, "+4" for Rage. */
function diceOf(name, sheet) {
  const value = (wanted) => sheet.resources.find((x) => x.name.toLowerCase().replaceAll('_', ' ') === wanted)?.value;
  if (name === 'Sneak Attack') return value('sneak attack');
  const more = name === 'Rage' && value('rage damage');
  return more ? `+${String(more).replace('+', '')} damage` : undefined;
}

/** Builds a clean combat sheet preview including carried weapons, armor and magic items. */
function summarizeSheet(build, carry, catalog, derived) {
  let play = null;
  let state = null;
  if (build.class_id) {
    try {
      state = withGear(build, engine.createState(build, catalog), catalog, carry);
      play = engine.computePlaySheet(build, state, catalog);
    } catch {
      play = null;
    }
  }
  const s = play ?? derived;
  const gearWarnings = [];
  if (play && state) {
    const dropped = unattuned(state, catalog);
    if (dropped.length) {
      gearWarnings.push(`Cannot attune to ${listing(dropped)} (max 3 attuned items, or class/spellcaster requirement not met; SRD p. 206).`);
    }
    if (play.untrained_armor) {
      gearWarnings.push(`Not trained with ${play.untrained_armor}: cannot cast spells and has Disadvantage on Strength and Dexterity rolls (SRD p. 92).`);
    }
    for (const written of Object.keys(carry)) {
      const { item, base } = itemOf(written, catalog);
      const armorId = base ?? (catalog.armor[item] ? item : null);
      const armorDef = armorId ? catalog.armor[armorId] : null;
      if (armorDef?.category === 'shield' && !s.armor_training.includes('shield')) {
        gearWarnings.push(`Not trained with Shields: ${itemTitle(written, catalog)} stays put away and adds no AC.`);
      }
      if (armorDef?.strength && s.scores.str < armorDef.strength) {
        gearWarnings.push(`${armorDef.name} requires Strength ${armorDef.strength} (current Strength ${s.scores.str}): Speed is reduced by 10 feet (SRD p. 92).`);
      }
    }
  }

  const carried = Object.entries(carry).map(([written, qty]) => {
    const { item, variant, base } = itemOf(written, catalog);
    const magic = catalog.magic_items[item];
    const match = play?.play.inventory.find((x) => x.item === item && (x.equipped || !magic)) ?? null;
    return {
      written,
      item,
      variant: variant ?? null,
      base: base ?? null,
      title: itemTitle(written, catalog),
      qty,
      isMagic: Boolean(magic),
      requiresAttunement: Boolean(magic?.attunement),
      equipped: Boolean(match?.equipped),
      attuned: Boolean(match?.attuned),
      active: Boolean(match?.active),
    };
  });

  const starting = build.class_id ? engine.startingEquipment(build, catalog) : { items: [], gp: 0 };

  return {
    scoresComplete: Boolean(s.scores_complete),
    scores: { ...s.scores },
    modifiers: { ...s.modifiers },
    proficiencyBonus: s.proficiency_bonus,
    ac: s.armor_class.total,
    acParts: s.armor_class.parts,
    maxHp: s.max_hp?.total ?? null,
    hpParts: s.max_hp?.parts ?? [],
    speed: s.speed.total,
    initiative: s.initiative.total,
    passivePerception: s.passive_perception,
    armorTraining: [...s.armor_training],
    weaponProficiencies: [...s.weapon_proficiencies],
    savingThrows: s.saving_throws,
    skills: s.skills,
    attacks: s.attacks.map((a) => ({
      name: a.name,
      kind: a.kind,
      attackBonus: a.attack_bonus,
      damage: a.damage,
      damageType: a.damage_type,
      mastery: a.mastery ?? null,
      reach: a.reach,
      range: a.range,
    })),
    spellcasting: s.spellcasting.map((sc) => ({
      source: sc.source,
      ability: sc.ability,
      saveDc: sc.save_dc,
      attackBonus: sc.attack_bonus,
    })),
    spellSlots: (play?.play.spell_slots ?? []).map(({ level, total }) => ({ level, total })),
    pactMagic: play?.play.pact_magic ? { slots: play.play.pact_magic.slots, slotLevel: play.play.pact_magic.slot_level } : null,
    spells: s.spells.map((sp) => ({
      id: sp.id,
      name: catalog.spells[sp.id]?.name ?? sp.name,
      level: catalog.spells[sp.id]?.level ?? sp.level ?? 0,
    })),
    // Some only count how often something was used, such as Relentless Rage, whose DC goes by it.
    resources: (play?.play.uses ?? []).filter(({ name }) => !/\(uses since /.test(name)).map(({ key, name, max, recharge }) => {
      const back = s.limited_uses.find((x) => x.key === key)?.short_rest_regain;
      return { name, max, recharge, ...(back ? { shortRest: back } : {}) };
    }),
    features: featuresOf(build, s, catalog),
    languages: Object.keys(s.languages ?? {}).map((id) => catalog.languages?.[id]?.name ?? titled(id)).sort(),
    tools: Object.keys(s.tools ?? {}).map((id) => catalog.tools?.[id]?.name ?? catalog.gear[id]?.name ?? titled(id)).sort(),
    resistances: (s.resistances ?? []).map((x) => titled(typeof x === 'string' ? x : x.type ?? x.name)),
    startingEquipment: starting.items.map(({ name, qty }) => ({ name, qty })),
    startingGp: starting.gp,
    carried,
    attunedCount: play?.play.attuned ?? 0,
    attunementMax: s.attunement_max ?? 3,
    gearWarnings,
  };
}

/** Validates and saves a character under content/arbanis/characters/<id>.json. Never overwrites playtest/built-in characters or ready-made class names. */
export function saveCharacter({ build: rawBuild, carry: rawCarry, name: given, from, copy = false }, content, root = HOME) {
  const { catalog } = content;
  let build = parseDraft(rawBuild);
  const carry = normalizeCarry(rawCarry, catalog);
  const cleanName = String(given ?? build.name ?? '').trim().replace(/\s+/g, ' ');
  if (!cleanName) refuse('Give the character a name before saving.');
  if (cleanName.length > LONGEST_NAME) refuse(`A character name can be at most ${LONGEST_NAME} letters long.`);
  const id = slug(cleanName);
  if (!id) refuse('Give the character a name with at least one letter or number.');
  if (NOT_ON_WINDOWS.test(id)) refuse(`"${cleanName}" is a name that Windows keeps for itself, so no file can have it.`);
  if (Object.hasOwn(catalog.monsters, id)) {
    refuse(`A creature in the rules is also called "${catalog.monsters[id].name}", so fights couldn't tell them apart. Choose another name.`);
  }
  if (Object.hasOwn(catalog.classes, id)) {
    refuse(`"${catalog.classes[id].name}" is the name of a ready-made class. Choose a name of your own.`);
  }
  if (content.characters.has(id)) {
    const existing = content.characters.get(id);
    if (!isOwnCharacter(existing)) {
      refuse(`"${existing.name}" came with the simulator and can't be overwritten. Save your character under another name.`);
    }
    if (copy || id !== from) {
      refuse(`There is already a saved character called "${existing.name}". Give this one another name, or open "${existing.name}" to change it.`);
    }
  }

  // One that came with the simulator can have a file of another name: Ailsa's is "ailsa-kit".
  const namesake = id === from ? undefined : [...content.characters.values()].find((x) => !isOwnCharacter(x) && slug(x.name) === id);
  if (namesake) refuse(`"${namesake.name}" came with the simulator. Save your character under another name, so that you can tell them apart.`);

  build = builder.setName(build, catalog, cleanName).build;
  const ev = engine.evaluate(build, catalog);
  const blockers = ev.report.issues.filter((i) => i.severity === 'error' || (i.severity === 'pending' && i.detail.code !== 'issue.choose_alignment'));
  if (blockers.length) {
    const first = blockers.slice(0, 3).map((i) => i.message).join(' ');
    const more = blockers.length > 3 ? ` (${blockers.length - 3} more)` : '';
    refuse(`This character isn't ready to save yet: ${first}${more}`);
  }

  const out = {
    ...JSON.parse(JSON.stringify(build)),
    packs: ['srd-corrections', 'arbanis'],
    source: MADE_ON_CHARACTER_SCREEN,
    ...(Object.keys(carry).length ? { carry } : {}),
  };

  const folder = join(root, 'content/arbanis/characters');
  if (!existsSync(folder)) mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, `${id}.json`), `${JSON.stringify(out, null, 2)}\n`);

  const unfinished = unfinishedOfCharacter(build, carry, content);
  return { id, name: cleanName, unfinished };
}

// Characters of any class and level for the tests behind the coverage list, and spellcasters who
// have every spell prepared.

import { builder, createBuild, resolve } from '../../engine/dist/node.js';
import { content } from './arena.js';

const { catalog } = content;

/** Feats that change nothing in a fight that a test could mistake for a class feature. */
const PLAIN = ['ability-score-improvement', 'skilled'];

/** Answers every open choice: a wanted option first, else the first legal one. A witch is a Seer unless told otherwise. */
function complete(build, wanted) {
  for (let i = 0; i < 1000; i++) {
    const found = resolve(build, catalog);
    const open = found.choices.find((c) => c.fixed === null && found.selected(c).length < found.required(c));
    if (!open) return build;
    const picked = found.selected(open);
    const free = found.options(open).filter((o) => !o.unavailable && !picked.includes(o.id));
    const next = free.find((o) => wanted.includes(o.id)) ?? PLAIN.map((id) => free.find((o) => o.id === id)).find(Boolean) ?? free.find((o) => o.id === 'seer') ?? free[0];
    build = builder.setChoice(build, catalog, open.key, [...picked, next.id]).build;
  }
  throw new Error('The character has more choices than expected.');
}

const known = new Map();
/**
 * A Human, unless told otherwise, of one class, from level 1 to 20, with the class's standard scores or these `scores`. The character's id
 * in a fight is the class and level, such as "monk-6", or the name given.
 */
export function hero(classId, level, { wanted = [], name = `${classId}-${level}`, species = 'human', background = 'criminal', bonus = { dex: 1, con: 1, int: 1 }, scores = catalog.classes[classId].standard_array } = {}) {
  if (!known.has(name)) {
    let build = builder.setClass(createBuild(), catalog, classId).build;
    build = builder.setSpecies(build, catalog, species).build;
    build = builder.setBackground(build, catalog, background).build;
    build = builder.setAbilityMethod(build, catalog, 'standard_array').build;
    build = builder.setBaseScores(build, catalog, { ...scores }).build;
    build = builder.setBackgroundBonus(build, catalog, bonus).build;
    build = complete(builder.setName(build, catalog, name).build, wanted);
    for (let i = 2; i <= level; i++) build = complete(builder.levelUp(build, catalog, classId).build, wanted);
    known.set(name, build);
    content.characters.set(name, build);
  }
  return name;
}

/**
 * "mage": a Bard of this level with exactly these spells, whatever lists they are on. They are
 * written in by hand. A Bard has nothing that changes how its spells work. Each call replaces the
 * mage of the one before, for fights that start after it.
 */
export function mage(level, ...spells) {
  const build = structuredClone(content.characters.get(hero('bard', level)));
  for (const key in build.choices) if (key.startsWith('class') && key.endsWith('#prepared')) build.choices[key] = spells;
  content.characters.set('mage', build);
  return 'mage';
}

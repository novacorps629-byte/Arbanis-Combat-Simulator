// Casters of a higher level for the tests of spells: an SRD class, with the spells a test asks for.

import { builder, createBuild, resolve } from '../../engine/dist/index.js';
import { content } from './arena.js';

const { catalog } = content;

/** Answers every open choice: a wanted option first, else the first legal one. */
function complete(build, wanted) {
  for (let i = 0; i < 900; i++) {
    const found = resolve(build, catalog);
    const open = found.choices.find((c) => c.fixed === null && found.selected(c).length < found.required(c));
    if (!open) return build;
    const picked = found.selected(open);
    const free = found.options(open).filter((o) => !o.unavailable && !picked.includes(o.id));
    const next = free.find((o) => wanted.includes(o.id)) ?? free[0];
    build = builder.setChoice(build, catalog, open.key, [...picked, next.id]).build;
  }
  throw new Error('The character has more choices than expected.');
}

/** A Human of an SRD class and level who has these spells, and puts them first. */
export function caster(name, classId, level, wanted) {
  let b = builder.setClass(createBuild(), catalog, classId).build;
  b = builder.setSpecies(b, catalog, 'human').build;
  b = builder.setBackground(b, catalog, 'sage').build;
  b = builder.setAbilityMethod(b, catalog, 'standard_array').build;
  b = builder.setBaseScores(b, catalog, { ...catalog.classes[classId].standard_array }).build;
  b = builder.setBackgroundBonus(b, catalog, { con: 2, int: 1 }).build;
  b = complete(builder.setName(b, catalog, name).build, wanted);
  for (let next = 2; next <= level; next++) b = complete(builder.levelUp(b, catalog, classId).build, wanted);
  const prepared = wanted.filter((id) => catalog.spells[id].level > 0);
  b = structuredClone(b);
  b.choices[`class:${classId}#prepared`].splice(0, prepared.length, ...prepared);
  return b;
}

content.characters.set('mage9', caster('Mage', 'wizard', 9, [
  'haste', 'slow', 'misty-step', 'invisibility', 'counterspell', 'dispel-magic', 'levitate', 'telekinesis', 'wall-of-fire', 'wall-of-force', 'wall-of-stone', 'magic-missile', 'shield', 'web', 'fire-bolt',
]));
content.characters.set('mage9b', { ...structuredClone(content.characters.get('mage9')), name: 'Rival' });
content.characters.set('priest9', caster('Priest', 'cleric', 9, ['revivify', 'death-ward', 'dispel-magic', 'cure-wounds', 'bless', 'sacred-flame']));
content.characters.set('druid9', caster('Druid', 'druid', 9, ['goodberry', 'wall-of-stone', 'wall-of-fire', 'dispel-magic']));

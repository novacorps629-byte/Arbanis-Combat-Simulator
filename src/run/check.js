// "sim check": reads every content file and says what is wrong with it, in plain words.

import { loadContent } from './content.js';

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Checks the content in a folder. The first sentence is short enough to be read aloud. */
export async function check(root) {
  const { catalog, maps, setups, days, profiles, characters, problems } = await loadContent(root);
  if (problems.length) {
    const files = new Set(problems.map(({ file }) => file)).size;
    const sentence = `The check found ${count(problems.length, 'problem')} in ${count(files, 'file')}.`;
    return { ok: false, sentence, problems };
  }
  const counts = {
    creatures: Object.keys(catalog.monsters).length,
    spells: Object.values(catalog.spells).filter((x) => !x.item_power && !x.item_version).length,
    maps: maps.size,
    characters: characters.size,
    setups: setups.size,
    days: days.size,
    profiles: profiles.size,
  };
  const { creatures, spells } = counts;
  const sentence = `All content is fine: ${count(creatures, 'creature')}, ${count(spells, 'spell')} and ${count(maps.size, 'map')}.`;
  return { ok: true, sentence, counts, packs: catalog.packs.map(({ id, version }) => ({ id, version })), problems };
}

/** The result as text for a person: the sentence, then the details. */
export function describe({ ok, sentence, counts, packs, problems }) {
  if (!ok) {
    return [sentence, '', ...problems.map(({ file, message }) => `${file}\n  ${message}`)].join('\n');
  }
  const others = ['character', 'setup', 'day', 'profile'].map((name) => count(counts[`${name}s`], name)).join(', ');
  return [sentence, '', `Also checked: ${others}.`, `Rules versions: ${packs.map(({ id, version }) => `${id} ${version}`).join(', ')}.`].join('\n');
}

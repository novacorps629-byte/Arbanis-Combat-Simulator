// Reading and saving a pasted monster stat block from a text file.
// Dry-run by default: shows what was read, what looks doubtful, and every ability that couldn't
// be made to work. Saves to content/arbanis/monsters/<id>.json only when told to, and never
// overwrites an SRD creature.

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readStatBlock, slugify } from '../rules/stat-block.js';
import { checkCreature } from './creatures.js';
import { loadEngine } from './content.js';
import { HOME } from './quick.js';

/**
 * Inspects a stat block text against the loaded catalog, and optionally saves it.
 *
 * @param {string} rawText
 * @param {object} content from loadContent
 * @param {{ save?: boolean, replace?: boolean, name?: string, id?: string, contentRoot?: string, fileLabel?: string, made?: object }} [options] `made`: a creature that a template made, instead of a text
 * @returns {Promise<{
 *   saved: boolean,
 *   file: string | null,
 *   ok: boolean,
 *   format: string,
 *   monster: object | null,
 *   missing: string[],
 *   notes: string[],
 *   read: string[],
 *   doubtful: string[],
 *   unfinished: { name: string, section: string, reason: string }[],
 *   problems: string[],
 *   faults: string[],
 *   conflict: null | 'srd' | 'character' | 'pasted' | 'other',
 *   sentence: string,
 *   lines: string[],
 * }>} `problems` are the `faults` of the creature itself and, in words for the command line, the
 *   `conflict`: what else has its name. Only a creature that was pasted before can be replaced
 */
export async function importMonsterText(rawText, content, options = {}) {
  const {
    save = false,
    replace = false,
    name: customName,
    id: customId,
    contentRoot = HOME,
    fileLabel = '<file>',
    made = null,
  } = options;

  // What a template made (templates.js) is no text to read: its numbers are right already.
  const result = made
    ? { ok: true, format: 'made', monster: made, missing: [], notes: [], read: [], doubtful: [], unfinished: [] }
    : readStatBlock(rawText, content.catalog);
  const monster = result.monster ? structuredClone(result.monster) : null;

  if (monster) {
    if (customName) {
      monster.name = customName.trim();
      monster.id = slugify(customId ?? customName);
    } else if (customId) {
      monster.id = slugify(customId);
    }
  }

  const problems = [];
  let validated = null;

  if (!result.ok || !monster) {
    problems.push('Core stat block fields are missing, so this creature cannot be saved yet.');
  } else {
    if (!monster.id || !/^[a-z0-9][a-z0-9-]*$/.test(monster.id)) {
      problems.push(`"${monster.name}" does not produce a valid file id. Pass "--id" with small letters, digits, and hyphens.`);
    }
    const engine = await loadEngine();
    const parsed = engine.TABLE_SCHEMAS.monsters.safeParse(monster);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        problems.push(`${issue.path.join('.') || 'monster'}: ${issue.message}`);
      }
    } else {
      validated = parsed.data;
      const checkIssues = checkCreature(validated, (id) => Boolean(engine.lookup(content.catalog.spells, id)));
      problems.push(...checkIssues);
    }
  }

  // Collision checks: NEVER overwrite an SRD creature or a character.
  let isSrdConflict = false;
  let isCharacterConflict = false;
  let existsCustom = false;
  let isOther = false;
  const faults = [...problems];
  const relativePath = monster?.id ? `content/arbanis/monsters/${monster.id}.json` : null;
  const fullPath = relativePath ? join(contentRoot, relativePath) : null;

  if (monster?.id) {
    const existing = content.catalog.monsters[monster.id];
    if (existing && existing.source === 'srd-5.2.1') {
      isSrdConflict = true;
      problems.push(`"${monster.id}" is an SRD creature and cannot be overwritten. Use "--name" to save this under a new name.`);
    } else if (content.characters.has(monster.id)) {
      isCharacterConflict = true;
      problems.push(`There is already a saved character called "${monster.id}". Use "--name" to save this creature under a different name.`);
    } else if (existing && existing.source !== 'pasted') {
      isOther = true;
      problems.push(`"${monster.id}" came with the simulator and cannot be overwritten. Use "--name" to save this under a new name.`);
    } else if (fullPath && existsSync(fullPath)) {
      existsCustom = true;
      if (!replace) {
        problems.push(`There is already a custom creature saved at ${relativePath}. Use "--name" for a new name, or "--replace" to replace it.`);
      }
    }
  }

  let saved = false;
  if (save) {
    if (isSrdConflict) {
      throw new Error(`Refused to overwrite SRD creature "${monster.id}". Pass "--name" with a different name to save a copy.`);
    }
    if (isCharacterConflict) {
      throw new Error(`Refused to save "${monster.id}" because a character already has that name. Pass "--name" with a different name.`);
    }
    if (isOther) {
      throw new Error(`Refused to overwrite "${monster.id}", which came with the simulator. Pass "--name" with a different name to save a copy.`);
    }
    if (existsCustom && !replace) {
      throw new Error(`There is already a custom creature at ${relativePath}. Pass "--name" for a new name or "--replace" to overwrite it.`);
    }
    if (problems.length > 0 || !monster) {
      throw new Error(`Could not save this creature because it has ${problems.length} problem${problems.length === 1 ? '' : 's'}:\n  ${problems.join('\n  ')}`);
    }
    mkdirSync(join(contentRoot, 'content/arbanis/monsters'), { recursive: true });
    writeFileSync(fullPath, `${JSON.stringify(monster, null, 2)}\n`, 'utf8');
    saved = true;
  }

  const lines = [];
  if (result.read.length) {
    lines.push('What was read:', ...result.read.map((item) => `  ${item}`));
  }
  if (result.doubtful.length) {
    lines.push('Doubtful or needs checking:', ...result.doubtful.map((item) => `  ${item}`));
  }
  if (result.unfinished.length) {
    lines.push(
      'Unfinished abilities (kept as text, not run in combat):',
      ...result.unfinished.map(({ name, section, reason }) => `  ${name} (${section.replace(/_/g, ' ')}): ${reason}`),
    );
  }
  if (problems.length) {
    lines.push('Must be fixed before saving:', ...problems.map((p) => `  ${p}`));
  }

  if (saved) {
    lines.push(`Saved to ${relativePath}.`);
    lines.push(`Use it in a fight with: sim fight "four level 5 characters against one ${monster.name.toLowerCase()}"`);
  } else if (monster && problems.length === 0) {
    lines.push(`Not saved yet. Save it with: sim import-monster ${fileLabel} --save${customName ? ` --name "${monster.name}"` : ''}`);
  } else if (monster && isSrdConflict) {
    lines.push(`Not saved yet. Save under a new name with: sim import-monster ${fileLabel} --save --name "${monster.name} Custom"`);
  }

  let sentence;
  if (!monster) {
    sentence = `Could not read a complete stat block from ${fileLabel} (${result.doubtful.length} issue${result.doubtful.length === 1 ? '' : 's'} found).`;
  } else {
    const unfinCount = result.unfinished.length;
    const unfinNote = unfinCount
      ? `, with ${unfinCount} unfinished ${unfinCount === 1 ? 'ability' : 'abilities'}`
      : ', with all abilities ready';
    const doubtNote = result.doubtful.length
      ? ` and ${result.doubtful.length} item${result.doubtful.length === 1 ? '' : 's'} to check`
      : '';
    if (saved) {
      sentence = `Saved ${monster.name} (CR ${monster.cr}, AC ${monster.armor_class}, ${monster.hit_points} HP) to ${relativePath}${unfinNote}${doubtNote}.`;
    } else {
      sentence = `Read ${monster.name} (CR ${monster.cr}, AC ${monster.armor_class}, ${monster.hit_points} HP, ${result.format} layout)${unfinNote}${doubtNote}. Not saved yet.`;
    }
  }

  return {
    saved,
    file: saved ? relativePath : null,
    ok: result.ok && problems.length === 0,
    format: result.format,
    monster,
    missing: result.missing ?? [],
    notes: result.notes ?? [],
    read: result.read,
    doubtful: result.doubtful,
    unfinished: result.unfinished,
    problems,
    faults,
    conflict: isSrdConflict ? 'srd' : isCharacterConflict ? 'character' : isOther ? 'other' : existsCustom ? 'pasted' : null,
    sentence,
    lines,
  };
}

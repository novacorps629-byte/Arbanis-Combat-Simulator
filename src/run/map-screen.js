// The map page's side of the work when it is open inside the simulator (web/mark.html at /mark): the
// maps that can be opened there, and saving one straight into content/maps. A map saved there can be
// changed again, and so can one that was marked on the page and brought in with sim import-map.
// The others came with the simulator or from a virtual tabletop, and are only copied.

import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as engine from '../../engine/dist/index.js';
import { NOT_ON_WINDOWS } from './builder.js';
import { problemsIn } from './fight.js';
import { fromMarked } from './import-map.js';
import { slug } from './names.js';
import { HOME, saveFile, withCharacters } from './quick.js';

/** The source of a map that was saved on the page, and of one that it gave as a file. */
export const MADE_ON_MAP_PAGE = 'the map page';
const OWN = [MADE_ON_MAP_PAGE, 'Marked by hand'];
const LONGEST_NAME = 60;
const FOLDER = 'content/maps';

export const isOwnMap = ({ source }) => OWN.includes(source);

const refuse = (words, status = 400) => { throw Object.assign(new Error(words), { status }); };

/** Every map that can be opened, those of the page first. */
export const mapsToOpen = ({ maps }) => ({
  maps: [...maps.values()].map((map) => ({ id: map.id, name: map.name, isOwn: isOwnMap(map) }))
    .sort((a, b) => Number(b.isOwn) - Number(a.isOwn) || a.name.localeCompare(b.name, 'en')),
});

/** One map. Its picture has an address of its own, /map-picture/<id>. */
export const openMap = (id, { maps }) => maps.get(id) ?? refuse('That map is not there any more.', 404);

/**
 * Saves a map with its picture for any fight.
 * @param {{ map: object, replace?: boolean }} sent the map as the page makes it, with its picture
 *   inside it. `replace` writes over one that was saved before
 * @returns {{ id: string, name: string }}
 */
export function saveMap({ map: sent, replace = false }, content, root = HOME) {
  const { map: marked, image } = fromMarked(sent);
  const map = { ...marked, source: MADE_ON_MAP_PAGE };
  const { id, name } = map;
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) refuse('The name of the map needs at least one letter or digit.');
  if (NOT_ON_WINDOWS.test(id)) refuse(`"${name}" is a name that Windows keeps for itself, so no file can have it.`);
  if (name.length > LONGEST_NAME) refuse(`That name is too long. ${LONGEST_NAME} letters is the most.`);

  const old = content.maps.get(id);
  // The page makes the id from the name, but a map can have a file of another name: Forest Road's is "forest-road-12x8".
  const namesake = [...content.maps.values()].find((x) => x.id !== id && slug(x.name) === id);
  if (namesake) refuse(`There is already a map called "${namesake.name}", which stays as it is. Save yours under another name.`);
  if (old) {
    if (!isOwnMap(old)) refuse(`"${old.name}" wasn't made on this page, so it stays as it is. Save yours under another name.`);
    if (!replace) refuse(`There is already a saved map called ${old.name}. Press "Save map" again to replace it, or change the name.`, 409);
    // A new wall can stand where someone starts in a fight that is saved already.
    const changed = { ...content, maps: new Map(content.maps).set(id, map) };
    for (const setup of content.setups.values()) {
      if (setup.map !== id) continue;
      const [problem] = problemsIn(setup, withCharacters(changed, [setup]), engine.parseBuild);
      if (problem) refuse(`The saved fight "${setup.name ?? setup.id}" wouldn't work any more: ${problem} Save this map under another name, or change that fight first.`);
    }
  }

  const folder = join(root, FOLDER);
  if (image) {
    const file = join(folder, map.picture.file);
    if (old?.picture?.file !== map.picture.file && existsSync(file)) refuse(`There is already a picture called "${map.picture.file}". Save the map under another name.`);
    writeFileSync(file, image);
  }
  saveFile(root, FOLDER, map, { isChange: Boolean(old) });
  // A picture of another kind has another name, and then the old one is no use to anyone.
  const before = old?.picture?.file;
  if (before && before !== map.picture?.file && ![...content.maps.values()].some((x) => x.id !== id && x.picture?.file === before)) rmSync(join(folder, before), { force: true });
  return { id, name };
}

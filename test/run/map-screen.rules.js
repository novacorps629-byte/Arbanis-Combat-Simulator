// The map page inside the simulator (P42): opening maps and saving them straight into content/maps,
// through the server that web/mark.html uses there. Needs the engine.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check } from '../../src/run/check.js';
import { slug } from '../../src/run/names.js';
import { serve } from '../../src/run/serve.js';
import { newFolder } from './made-up.js';

const home = fileURLToPath(new URL('../../', import.meta.url));
/** A copy of the content, so that nothing is written into the repository. */
const contentRoot = newFolder();
for (const folder of ['content', 'setups', 'profiles']) cpSync(join(home, folder), join(contentRoot, folder), { recursive: true });
const { url, server } = await serve({ results: join(contentRoot, 'results'), contentRoot, port: 47280 });
// The full check of the content keeps this thread busy for longer than the 5 seconds after which the
// server closes a connection that nothing uses. fetch would then ask again on one that is being closed.
server.keepAliveTimeout = 60_000;
after(() => {
  server.close();
  server.closeAllConnections();
  rmSync(contentRoot, { recursive: true, force: true });
});

const get = async (path) => (await fetch(new URL(path, url))).json();
async function post(path, body, status = 200) {
  const response = await fetch(new URL(path, url), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const answer = await response.json();
  assert.equal(response.status, status, answer.problem);
  return answer;
}
const inMaps = (file) => join(contentRoot, 'content/maps', file);

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const barn = (more = {}) => ({
  id: 'old-barn', name: 'Old Barn', type: 'map', source: 'Marked by hand', rulesVersion: '1.0', size: [12, 8], light: 'bright',
  walls: [{ from: [4, 0], to: [4, 3], blocks: ['move', 'sight'] }], doors: [], ...more,
});
const picture = (type = 'png') => ({ file: `old-barn.${type === 'jpeg' ? 'jpg' : type}`, pixelsPerSquare: 50, offset: [0, 0], data: PNG.replace('png', type) });

test('the start page leads to the map page, which knows that it is inside the simulator', async () => {
  assert.match(await (await fetch(url)).text(), /id="mark"/);
  const page = await (await fetch(new URL('mark', url))).text();
  assert.equal(page, readFileSync(join(home, 'web/mark.html'), 'utf8'));
  assert.match(page, /location\.pathname === '\/mark'/);
});

test('a page without an icon of its own causes no error', async () => {
  assert.equal((await fetch(new URL('favicon.ico', url))).status, 200);
});

test('a map is saved with its picture, opens again and can be fought on', async () => {
  assert.deepEqual(await post('api/map/save', { map: barn({ picture: picture() }) }), { id: 'old-barn', name: 'Old Barn' });
  assert.ok(existsSync(inMaps('old-barn.png')));
  const opened = await get('api/map/old-barn');
  assert.deepEqual([opened.name, opened.size, opened.picture], ['Old Barn', [12, 8], { file: 'old-barn.png', pixelsPerSquare: 50, offset: [0, 0] }]);
  const shown = await fetch(new URL('map-picture/old-barn', url));
  assert.equal(`data:${shown.headers.get('content-type')};base64,${Buffer.from(await shown.arrayBuffer()).toString('base64')}`, PNG);

  const { maps } = await get('api/maps');
  assert.deepEqual(maps[0], { id: 'old-barn', name: 'Old Barn', isOwn: true });
  assert.ok(maps.some(({ id, isOwn }) => id === 'forest-road-12x8' && !isOwn));
  assert.ok((await get('api/parts')).maps.some(({ id }) => id === 'old-barn'));
  const { problems } = await check(contentRoot);
  assert.deepEqual(problems, []);
});

test('a second map of that name replaces the first only when that is said, picture and all', async () => {
  const { problem } = await post('api/map/save', { map: barn({ picture: picture('jpeg') }) }, 409);
  assert.match(problem, /already a saved map called Old Barn/);
  assert.ok(existsSync(inMaps('old-barn.png')));
  await post('api/map/save', { map: barn({ picture: picture('jpeg'), size: [14, 8] }), replace: true });
  assert.deepEqual([existsSync(inMaps('old-barn.png')), existsSync(inMaps('old-barn.jpg'))], [false, true]);
  assert.deepEqual((await get('api/map/old-barn')).size, [14, 8]);
  // One that has no picture any more leaves none behind.
  await post('api/map/save', { map: barn(), replace: true });
  assert.equal(existsSync(inMaps('old-barn.jpg')), false);
});

test('maps that came with the simulator stay as they are, and so does a fight that is saved on a map', async () => {
  const before = readFileSync(inMaps('forest-road-12x8.json'), 'utf8');
  const own = { ...barn(), id: 'forest-road-12x8' };
  assert.match((await post('api/map/save', { map: own, replace: true }, 400)).problem, /stays as it is/);
  assert.equal(readFileSync(inMaps('forest-road-12x8.json'), 'utf8'), before);
  // The page makes the id from the name, without the size that is in the file's name.
  for (const { id, name } of (await get('api/maps')).maps.filter((x) => !x.isOwn)) {
    const sent = { ...await get(`api/map/${id}`), id: slug(name) };
    assert.match((await post('api/map/save', { map: sent, replace: true }, 400)).problem, new RegExp(`already a map called "${name}"`));
    assert.equal(existsSync(inMaps(`${slug(name)}.json`)), false);
  }

  const { setup } = await get('api/fight');
  const step = async (now, change) => (await post('api/fight', { setup: now, step: change })).setup;
  let now = await step(setup, { do: 'map', map: 'old-barn' });
  now = await step(now, { do: 'add', side: 0, who: { use: 'halvard' } });
  now = await step(now, { do: 'add', side: 1, who: { use: 'ogre' } });
  await post('api/fight/save', { setup: now, name: 'Barn fight' });
  const { problem } = await post('api/map/save', { map: barn({ size: [3, 3], walls: [] }), replace: true }, 400);
  assert.match(problem, /The saved fight "Barn fight" wouldn't work any more/);
  assert.deepEqual((await get('api/map/old-barn')).size, [12, 8]);
});

test('names that make no file, and maps that make no sense, are refused in plain words', async () => {
  const refused = async (map, words) => assert.match((await post('api/map/save', { map }, 400)).problem, words);
  await refused({ ...barn(), id: 'con', name: 'Con' }, /Windows/);
  await refused({ ...barn(), id: '../../setups/x' }, /./);
  await refused({ ...barn(), id: 'far', name: 'x'.repeat(61) }, /too long/);
  await refused(barn({ id: 'bent', walls: [{ from: [0, 0], to: [99, 0], blocks: ['move'] }] }), /not valid/);
  await refused(barn({ id: 'no-picture', picture: { file: 'x.png', pixelsPerSquare: 50, offset: [0, 0] } }), /no picture inside it/);
  await refused(undefined, /isn't a map/);
  assert.equal((await fetch(new URL('api/map/nowhere', url))).status, 404);
});

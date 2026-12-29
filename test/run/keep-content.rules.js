// The content that the server keeps between two page requests (keepContent). Needs the engine.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { keepContent, loadContent } from '../../src/run/content.js';
import { createStartServer } from '../../src/run/serve.js';
import { newFolder } from './made-up.js';

const home = fileURLToPath(new URL('../../', import.meta.url));
const root = newFolder();
for (const folder of ['content', 'setups', 'profiles']) cpSync(join(home, folder), join(root, folder), { recursive: true });
after(() => rmSync(root, { recursive: true, force: true }));

const file = join(root, 'setups/two-blades.json');
const text = readFileSync(file, 'utf8');
const copy = join(root, 'setups/two-blades-again.json');
const copyOf = (name) => JSON.stringify({ ...JSON.parse(text), id: 'two-blades-again', name, sayAs: undefined });

test('nothing is read again while no file changes, and it is what loadContent gives', async () => {
  const load = keepContent(root);
  const [first, second] = await Promise.all([load(), load()]);
  assert.equal(first.catalog, second.catalog);
  assert.equal((await load()).catalog, first.catalog);
  assert.deepEqual(first, await loadContent(root));
});

test('a list that someone adds to stays as it was for the next one', async () => {
  const load = keepContent(root);
  const { setups, profiles } = await load();
  setups.set('made-up', {});
  profiles.clear();
  const next = await load();
  assert.ok(!next.setups.has('made-up'));
  assert.ok(next.profiles.size > 0);
});

test('a file that is added, changed or removed is seen the next time', async () => {
  const load = keepContent(root);
  assert.ok(!(await load()).setups.has('two-blades-again'));
  writeFileSync(copy, copyOf('Name A'));
  assert.equal((await load()).setups.get('two-blades-again').name, 'Name A');
  writeFileSync(copy, copyOf('Name B')); // As long as before.
  assert.equal((await load()).setups.get('two-blades-again').name, 'Name B');
  // Also when the file says that it is as old as before.
  const { atime, mtime } = statSync(copy);
  writeFileSync(copy, copyOf('Name C'));
  utimesSync(copy, atime, mtime);
  assert.equal((await load()).setups.get('two-blades-again').name, 'Name C');
  rmSync(copy);
  assert.ok(!(await load()).setups.has('two-blades-again'));
});

test('a page tells of a mistake in a file, and works again once it is put right', async () => {
  const server = createStartServer({ results: join(root, 'results'), contentRoot: root });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  try {
    const ask = async () => {
      const response = await fetch(new URL('api/parts', url));
      return { status: response.status, ...await response.json() };
    };
    assert.equal((await ask()).status, 200);
    writeFileSync(file, text.slice(0, -5));
    const { status, problem } = await ask();
    assert.equal(status, 500);
    assert.match(problem, /two-blades\.json/);
    writeFileSync(file, text);
    assert.equal((await ask()).status, 200);
  } finally {
    writeFileSync(file, text);
    server.close();
    server.closeAllConnections();
  }
});

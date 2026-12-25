// P40: the start page and the Windows folder. Needs the engine.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { folderFiles, START } from '../../bin/pack-windows.js';
import { serve } from '../../src/run/serve.js';
import { newFolder } from './made-up.js';

const root = newFolder();
const results = join(root, 'results');
const { url, server } = await serve({ results, port: 47200 });
after(() => {
  server.close();
  server.closeAllConnections();
  rmSync(root, { recursive: true, force: true });
});

const read = async (at, path) => (await fetch(new URL(path, at))).json();
const post = (at, path, body, headers = {}) => fetch(new URL(path, at), { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
async function finished(at) {
  for (;;) {
    const job = await read(at, 'api/run');
    if (job.state !== 'running') return job;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
const dataIn = (page) => JSON.parse(/<script type="application\/json" id="data">(.*?)<\/script>/s.exec(page)[1]);

test('the page lists the saved fights, plays one and shows its replay', async () => {
  assert.match(await (await fetch(url)).text(), /<h1>Arbanis Combat Simulator<\/h1>/);
  const before = await read(url, 'api/start');
  assert.ok(before.setups.some(({ id, name }) => id === 'two-blades' && name === 'Two blades'));
  assert.deepEqual(before.results, []);

  assert.equal((await post(url, 'api/run', { setup: 'two-blades', fights: 1, seed: '3' })).status, 200);
  const job = await finished(url);
  assert.equal(job.state, 'done');
  assert.match(job.sentence, /Two blades after \d+ rounds?\.$/);
  assert.ok(job.lines.length > 3 && job.lines.every((line) => !/\bsim (?:ask|replay)\b/.test(line)));

  const { fights } = dataIn(await (await fetch(new URL(`replay/${job.result}`, url))).text());
  assert.equal(fights[0].reference.id, 'two-blades');
  assert.equal(fights[0].reference.seed, 3);
  assert.ok(existsSync(join(results, job.result, 'replay.html')));
  assert.deepEqual((await read(url, 'api/start')).results.map(({ name }) => name), [job.result]);
});

test('only one run at a time, and it can be stopped', async () => {
  assert.equal((await post(url, 'api/run', { setup: 'the-crowd', fights: 1000 })).status, 200);
  const second = await post(url, 'api/run', { setup: 'two-blades', fights: 1 });
  assert.equal(second.status, 409);
  assert.match((await second.json()).problem, /^The crowd is still being played/);
  await post(url, 'api/stop', {});
  assert.equal((await finished(url)).state, 'stopped');
  assert.ok(!(await read(url, 'api/start')).results.some(({ name }) => name.startsWith('the-crowd')));
});

test('what cannot be played is refused in plain words', async () => {
  for (const [body, status, words] of [
    [{ setup: 'nobody' }, 404, /no such saved fight/],
    [{ setup: 'two-blades', fights: 0 }, 400, /whole number from 1/],
    [{ setup: 'two-blades', fights: 1, seed: '--cores' }, 400, /seed has to be a whole number/],
  ]) {
    const answer = await post(url, 'api/run', body);
    assert.equal(answer.status, status);
    assert.match((await answer.json()).problem, words);
  }
  assert.equal((await fetch(new URL('replay/nothing', url))).status, 404);
  assert.equal((await fetch(new URL('replay/..%2f..%2fpackage', url))).status, 404);
});

test('other websites cannot use it', async () => {
  const run = { setup: 'two-blades', fights: 1 };
  assert.equal((await post(url, 'api/run', run, { origin: 'http://example.com' })).status, 403);
  assert.equal((await post(url, 'api/run', run, { 'content-type': 'text/plain' })).status, 415);
  // A name that someone else made point to this computer.
  const status = await new Promise((resolve, reject) => {
    request(new URL('api/start', url), { headers: { host: 'example.com' } }, (response) => { response.resume(); resolve(response.statusCode); }).on('error', reject).end();
  });
  assert.equal(status, 403);
  assert.equal(server.address().address, '127.0.0.1');
});

test('started twice, the second one uses the first, and a port that something else has is passed over', async () => {
  const { port } = server.address();
  assert.deepEqual(await serve({ results, port }), { url, server: null });

  const other = createServer((socket) => socket.destroy());
  await new Promise((resolve) => other.listen(0, '127.0.0.1', resolve));
  const next = await serve({ results, port: other.address().port });
  try {
    assert.ok(next.server);
    assert.notEqual(next.server.address().port, other.address().port);
  } finally {
    next.server?.close();
    other.close();
  }
});

test('the Windows folder has everything it needs, wherever it stands', async () => {
  const folder = join(root, "Allen's games & more", 'Arbanis Combat Simulator');
  for (const [name, data] of folderFiles()) {
    mkdirSync(dirname(join(folder, name)), { recursive: true });
    writeFileSync(join(folder, name), data);
  }
  const start = readFileSync(join(folder, START), 'latin1');
  assert.ok(start.split('\n').slice(0, -1).every((line) => line.endsWith('\r')), 'Windows needs its own line ends');
  assert.match(start, /"%~dp0app\\node\.exe" "%~dp0app\\bin\\start\.js" --results "%~dp0results"/);

  const child = spawn(process.execPath, [join(folder, 'app/bin/start.js'), '--results', join(folder, 'results'), '--no-open'], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    let said = '';
    for await (const part of child.stdout.setEncoding('utf8')) {
      said += part;
      if (said.includes('Close it to stop')) break;
    }
    const [at] = /http:\/\/127\.0\.0\.1:\d+\//.exec(said);
    assert.equal((await post(at, 'api/run', { setup: 'the-crowd', fights: 1 })).status, 200);
    const job = await finished(at);
    assert.equal(job.state, 'done', job.problem);
    assert.equal(dataIn(await (await fetch(new URL(`replay/${job.result}`, at))).text()).fights.length, 1);
    assert.ok(existsSync(join(folder, 'results', job.result, 'summary.json')));
  } finally {
    // Windows can't delete the folder that a running program works in.
    const ended = child.exitCode === null && child.signalCode === null ? once(child, 'exit') : null;
    child.kill();
    await ended;
  }
});

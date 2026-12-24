// The connection for AI tools, used the way Claude desktop and Antigravity use it: as a program that
// is started and spoken to over standard input and output. Needs the engine and the MCP library.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { crc32, inflateRawSync } from 'node:zlib';
import { installerFiles } from '../../mcp/pack.js';
import { createTools } from '../../mcp/tools.js';
import { zip } from '../../mcp/zip.js';

const HERE = fileURLToPath(new URL('../../mcp/server.js', import.meta.url));
// A space in the path, as in "C:\Users\Allen\Arbanis Simulator".
const folder = mkdtempSync(join(tmpdir(), 'arbanis mcp '));
const open = [];
after(async () => {
  for (const { child } of open) if (child.exitCode === null) await Promise.all([once(child, 'exit'), child.kill()]);
  rmSync(folder, { recursive: true, force: true });
});

/** Starts the server and shakes hands, as the AI tools do. */
async function connect(server, env) {
  const child = spawn(process.execPath, [server], { env: { ...process.env, ARBANIS_FOLDER: '', ...env }, stdio: ['pipe', 'pipe', 'inherit'], cwd: tmpdir() });
  const waiting = new Map();
  let last = 0;
  createInterface({ input: child.stdout }).on('line', (line) => {
    const message = JSON.parse(line); // Anything printed that isn't a message breaks the connection.
    waiting.get(message.id)?.(message);
  });
  const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  const ask = (method, params) => new Promise((resolve) => {
    waiting.set(++last, resolve);
    send({ id: last, method, params });
  });
  const connection = {
    child,
    ask,
    hello: (await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })).result,
    async use(name, args = {}) {
      const { result } = await ask('tools/call', { name, arguments: args });
      return { text: result.content[0].text, isError: result.isError === true };
    },
  };
  send({ method: 'notifications/initialized' });
  open.push(connection);
  return connection;
}

/** Unpacks a zip by its list at the end, as every program does. */
function unzip(packed) {
  const files = new Map();
  const end = packed.length - 22;
  let at = packed.readUInt32LE(end + 16);
  for (let i = 0; i < packed.readUInt16LE(end + 10); i++) {
    const [crc, size, , length] = [16, 20, 24, 28].map((x) => packed.readUInt32LE(at + x));
    const name = packed.toString('utf8', at + 46, at + 46 + (length & 0xffff));
    const start = packed.readUInt32LE(at + 42);
    const from = start + 30 + packed.readUInt16LE(start + 26) + packed.readUInt16LE(start + 28);
    const data = inflateRawSync(packed.subarray(from, from + size));
    assert.equal(crc32(data), crc, name);
    files.set(name, data);
    at += 46 + (length & 0xffff);
  }
  assert.equal(at, end, 'the list ends where the end begins');
  return files;
}
function install(files, name) {
  const to = join(folder, name);
  for (const [path, data] of files) {
    mkdirSync(dirname(join(to, path)), { recursive: true });
    writeFileSync(join(to, path), data);
  }
  return join(to, JSON.parse(files.get('manifest.json')).server.entry_point);
}

test('a saved fight is listed, run, asked about, read and compared', async () => {
  const results = join(folder, 'results');
  const { hello, ask, use } = await connect(HERE, { ARBANIS_RESULTS: results });
  assert.equal(hello.serverInfo.name, 'arbanis-combat-simulator');
  assert.match(hello.instructions, /read aloud/);
  const { tools } = (await ask('tools/list', {})).result;
  assert.deepEqual(tools.map(({ name }) => name), ['list_saved', 'run_fight', 'check_run', 'ask_result', 'read_fight', 'compare_results']);

  assert.match((await use('list_saved')).text, /the-crowd +The crowd/);
  const short = ['limits.maxRounds=2'];
  const first = await use('run_fight', { fight: 'fight one', fights: 5, tactics: 'fast', changes: short });
  assert.match(first.text, /^The party won .* of 5 fights of The crowd/);
  assert.match(first.text, /limits\.maxRounds/);
  await use('run_fight', { fight: 'fight one', fights: 5, tactics: 'fast', changes: short, seed: 2, without: ['P3'] });
  assert.deepEqual(readdirSync(results).sort(), ['the-crowd-5-seed-1', 'the-crowd-5-seed-2']);

  assert.match((await use('ask_result', { result: 'the-crowd-5-seed-1', about: 'damage', who: 'halvard' })).text, /^Halvard dealt /);
  assert.match((await use('ask_result', { count: 'attack', where: ['round=1'] })).text, /^There were \d+ events of the kind "attack" that fit/);
  assert.match((await use('read_fight', { fight: 2 })).text, /^This is fight 2 of 5 of The crowd[^]*## Round 1/);
  const compared = await use('compare_results', { first: 'the-crowd-5-seed-1', second: 'the-crowd-5-seed-2' });
  assert.ok(!compared.isError, compared.text);
  // What to type next on the command line is of no use here.
  for (const text of [first.text, (await use('ask_result')).text]) assert.doesNotMatch(text, /\bsim (?:ask|replay)\b|--about/);
});

test('a mistake comes back in plain words, and nothing can be slipped in as an option', async () => {
  const { use } = await connect(HERE, { ARBANIS_RESULTS: join(folder, 'mistakes') });
  const cases = [
    ['run_fight', { fight: 'the crowded' }, /There is no saved fight called "the crowded"/],
    ['run_fight', { fight: '--results=elsewhere' }, /There is no saved fight called "--results=elsewhere"/],
    ['run_fight', { fight: 'the-crowd', changes: ['halvard'] }, /needs a name and a value/],
    ['run_fight', { fight: 'the-crowd', fights: 0 }, /fights/],
    ['run_fight', { fight: 'the-crowd', fight_count: 5 }, /fight_count/],
    ['ask_result', { about: 'damage' }, /There are no results yet/],
    ['ask_result', { about: 'damage', count: 'attack' }, /not both/],
  ];
  for (const [name, args, message] of cases) {
    const { text, isError } = await use(name, args);
    assert.ok(isError, `${name} ${JSON.stringify(args)}: ${text}`);
    assert.match(text, message);
  }
  assert.ok(!existsSync(join(folder, 'mistakes')), 'nothing was run');
});

test('a long run answers before the AI tool gives up, and can be checked and stopped', async () => {
  const root = join(folder, 'long');
  const { tools, close } = createTools({ root, patience: 50 });
  const use = (name, args) => tools[name].act(args);
  const run = { fight: 'the-crowd', seed: 1, tactics: 'fast', changes: ['limits.maxRounds=1'], add: [], without: [] };
  assert.match(await use('check_run', { stop: false }), /^Nothing was run/);

  assert.match(await use('run_fight', { ...run, fights: 5 }), /^The run of the-crowd is still going on: 0 of 5/);
  assert.throws(() => use('run_fight', { ...run, fights: 5 }), /Only one run/);
  let answer;
  do answer = await use('check_run', { stop: false }); while (/still going on/.test(answer));
  assert.match(answer, /5 fights of The crowd/);
  assert.equal(await use('check_run', { stop: false }), answer, 'the result can be asked for again');

  await use('run_fight', { ...run, fights: 100_000 });
  assert.match(await use('ask_result', { result: 'latest', where: [] }), /5 fights of The crowd[^]*This is about an earlier result/);
  assert.match(await use('check_run', { stop: true }), /was stopped, and nothing of it was saved/);
  assert.deepEqual(readdirSync(root), ['the-crowd-5-seed-1']);

  await use('run_fight', { ...run, fights: 100_000 });
  await close();
  assert.deepEqual(readdirSync(root), ['the-crowd-5-seed-1'], 'a closed connection leaves nothing half done');
});

test('a run ends when the AI tool is closed', async () => {
  const root = join(folder, 'closed');
  const { child, ask } = await connect(HERE, { ARBANIS_RESULTS: root });
  ask('tools/call', { name: 'run_fight', arguments: { fight: 'the-crowd', fights: 100_000 } });
  while (!existsSync(root)) await new Promise((resolve) => setTimeout(resolve, 20));
  child.stdin.end();
  const [code] = await once(child, 'exit');
  assert.equal(code, 0);
  assert.deepEqual(readdirSync(root), []);
});

test('a long log comes in pages that hold all of it', async () => {
  const { tools } = createTools({ root: join(folder, 'pages') });
  await tools.run_fight.act({ fight: 'the-long-day', fights: 1, seed: 1, tactics: 'fast', changes: [], add: [], without: [] });
  const pages = [];
  for (let page = 1; page === 1 || /Ask for page/.test(pages.at(-1)); page++) pages.push(await tools.read_fight.act({ result: 'latest', fight: 1, page }));
  assert.ok(pages.length > 1);
  assert.match(pages[0], /^This is day 1 of 1/);
  for (const page of pages) assert.ok(page.length < 25_000);
  await assert.rejects(tools.read_fight.act({ result: 'latest', fight: 1, page: pages.length + 1 }), /there is no page/);
});

test('the installer for Claude desktop holds everything it needs', async () => {
  const files = await installerFiles();
  const packed = zip(files);
  assert.ok(packed.equals(zip(new Map([...files].reverse()))), 'the same files give the same installer');
  const unpacked = unzip(packed);
  assert.equal(unpacked.size, files.size);
  const about = JSON.parse(unpacked.get('manifest.json'));
  assert.deepEqual(about.tools.map(({ name }) => name), Object.keys(createTools().tools));

  // An empty setting arrives as its own name.
  const { use } = await connect(install(unpacked, 'Claude Extensions'), { ARBANIS_FOLDER: '${user_config.folder}', ARBANIS_RESULTS: join(folder, 'installed') });
  assert.match((await use('run_fight', { fight: 'fight one', fights: 1, changes: ['limits.maxRounds=1'] })).text, /The crowd/);
  assert.deepEqual(readdirSync(join(folder, 'installed')), ['the-crowd-1-seed-1']);
});

test("the installer without Allen's material has none of it, and still has a fight to play", async () => {
  const files = await installerFiles({ srdOnly: true });
  assert.ok(![...files.keys()].some((name) => name.startsWith('content/arbanis')));
  const data = [...files].filter(([name]) => /^(?:setups|profiles|content\/maps)\//.test(name)).map(([, text]) => text.toString()).join('\n');
  assert.doesNotMatch(data, /halvard|karzith|thalion|ailsa|crann/i);
  const about = JSON.parse(files.get('manifest.json'));
  assert.equal(about.user_config, undefined, "it can't be pointed at a folder that has it");
  assert.notEqual(about.server.mcp_config.env.ARBANIS_RESULTS, JSON.parse((await installerFiles()).get('manifest.json')).server.mcp_config.env.ARBANIS_RESULTS);

  const { ask, use } = await connect(install(files, 'SRD only'), { ARBANIS_RESULTS: join(folder, 'srd') });
  assert.doesNotMatch(JSON.stringify((await ask('tools/list', {})).result), /halvard|hagstone|ailsa/i);
  assert.match((await use('list_saved')).text, /four-heroes-against-two-trolls/);
  assert.doesNotMatch((await use('list_saved', { what: 'creatures' })).text, /halvard|hand-crossbow/i);
  assert.match((await use('run_fight', { fight: 'four-heroes-against-two-trolls', fights: 1, tactics: 'fast' })).text, /two trolls/);
});

test('--config prints the entry for Antigravity with the paths of this computer', () => {
  const { stdout } = spawnSync(process.execPath, [HERE, '--config'], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(stdout), { mcpServers: { 'arbanis-combat-simulator': { command: process.execPath, args: [HERE] } } });
});

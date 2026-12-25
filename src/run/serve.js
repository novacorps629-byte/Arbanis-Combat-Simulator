// The start page: a small server that only this computer can reach. The page (web/start.html) asks it
// for the saved fights, has one played, and shows the replay. It runs the same commands as bin/sim.js.

import { mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCommand } from './commands.js';
import { headline } from './report.js';
import { listResults, RESULTS } from './results.js';

const HOME = realpathSync(fileURLToPath(new URL('../../', import.meta.url)));
const { version } = JSON.parse(readFileSync(join(HOME, 'package.json'), 'utf8'));
/** The first port to try, and how many after it. It stays the same, because a browser keeps the marks of a replay by address. */
const PORT = 47120;
const PORTS = 10;
const ADDRESS = '127.0.0.1';
const MOST_FIGHTS = 10000;
const RESULTS_SHOWN = 8;

/** The numbers of a run, without the hints for the command line. */
const withoutCommands = (lines) => lines.filter((line) => !/^Read a \w+ with: /.test(line)).map((line) => line.replace(/ Ask more with: sim .*$/, ''));

class Refused extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * @param {{ results?: string }} [how] the folder for results
 * @returns {import('node:http').Server} not listening yet
 */
export function createStartServer({ results = RESULTS } = {}) {
  let job = null; // The run that is going on, or the last one.

  async function startRun({ setup, fights = 20, seed = '1' }) {
    if (job?.state === 'running') throw new Refused(409, `${job.name} is still being played. Stop it first, or wait until it is done.`);
    if (!Number.isInteger(fights) || fights < 1 || fights > MOST_FIGHTS) throw new Refused(400, `The number of fights has to be a whole number from 1 to ${MOST_FIGHTS}.`);
    if (!/^\d{1,15}$/.test(seed)) throw new Refused(400, 'The seed has to be a whole number.');
    const own = { state: 'running', name: setup, done: 0, all: fights };
    const stopping = new AbortController();
    Object.defineProperty(own, 'stop', { value: () => stopping.abort(new Error('Stopped.')) }); // Kept out of the JSON.
    job = own;
    try {
      const found = (await savedFights()).find(({ id }) => id === setup);
      if (!found) throw new Refused(404, 'There is no such saved fight.');
      own.name = found.name;
    } catch (error) {
      job = null;
      throw error;
    }
    runCommand('run', [setup, '--fights', String(fights), '--seed', seed], { root: results, signal: stopping.signal, onProgress: (done) => { own.done = done; } })
      .then(({ sentence, lines, data }) => Object.assign(own, {
        state: 'done', sentence, result: data.result, lines: withoutCommands(lines),
      }))
      .catch((error) => Object.assign(own, stopping.signal.aborted ? { state: 'stopped' } : { state: 'failed', problem: error.message }));
    return own;
  }

  const savedFights = async () => (await runCommand('list', ['setups'])).data.entries;

  async function replayOf(name) {
    const result = listResults(results).find((x) => x.name === name);
    if (!result) throw new Refused(404, 'That result is not in the results folder any more.');
    // The page is one file that needs nothing else, so it is kept beside the result.
    const file = join(result.folder, 'replay.html');
    await runCommand('page', [name, '--out', file], { root: results });
    return readFileSync(file);
  }

  const answers = {
    'GET /': () => ({ html: readFileSync(join(HOME, 'web/start.html')) }),
    'GET /api/about': () => ({ program: 'arbanis-combat-simulator', home: HOME }),
    'GET /api/start': async () => ({
      version,
      setups: await savedFights(),
      results: listResults(results).slice(0, RESULTS_SHOWN).map(({ name, summary }) => ({ name, sentence: headline(summary) })),
      job,
    }),
    'GET /api/run': () => job ?? { state: 'none' },
    'POST /api/run': startRun,
    'POST /api/stop': () => {
      if (job?.state === 'running') job.stop();
      return {};
    },
  };

  return createServer(async (request, response) => {
    const send = (status, type, body) => {
      response.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      response.end(body);
    };
    try {
      refuseOthers(request);
      const { pathname } = new URL(request.url, `http://${ADDRESS}`);
      const replay = /^\/replay\/([a-z0-9-]+)$/.exec(pathname);
      const act = request.method === 'GET' && replay ? async () => ({ html: await replayOf(replay[1]) }) : answers[`${request.method} ${pathname}`];
      if (!act) throw new Refused(404, 'There is no such page.');
      const answer = await act(request.method === 'POST' ? await readBody(request) : undefined);
      if (answer.html) send(200, 'text/html', answer.html);
      else send(200, 'application/json', JSON.stringify(answer));
    } catch (error) {
      send(error.status ?? 500, 'application/json', JSON.stringify({ problem: error.message }));
    }
  });
}

/** Other websites that are open in the same browser can't use this server. */
function refuseOthers({ method, headers, socket }) {
  const own = [ADDRESS, 'localhost'].map((name) => `${name}:${socket.localPort}`);
  if (!own.includes(headers.host)) throw new Refused(403, 'This page is only for this computer.');
  if (method === 'GET') return;
  if (headers.origin && !own.some((name) => headers.origin === `http://${name}`)) throw new Refused(403, 'Another website asked for this.');
  if (headers['content-type'] !== 'application/json') throw new Refused(415, 'This has to be JSON.');
}

async function readBody(request) {
  let text = '';
  for await (const part of request.setEncoding('utf8')) {
    text += part;
    if (text.length > 10000) throw new Refused(413, 'That is too long.');
  }
  try {
    return Object(JSON.parse(text));
  } catch {
    throw new Refused(400, 'This has to be JSON.');
  }
}

/**
 * Starts the server, unless the same copy of the simulator is running already.
 * @param {{ results?: string, port?: number }} [how]
 * @returns {Promise<{ url: string, server: import('node:http').Server | null }>} no server when it was running already
 */
export async function serve({ results = RESULTS, port = PORT } = {}) {
  mkdirSync(results, { recursive: true });
  const server = createStartServer({ results });
  for (const next of [...Array.from({ length: PORTS }, (_, i) => port + i), 0]) {
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(next, ADDRESS, () => {
          server.off('error', reject);
          resolve();
        });
      });
      return { url: `http://${ADDRESS}:${server.address().port}/`, server };
    } catch (error) {
      // Windows keeps some ports for itself, and says EACCES then.
      if (!['EADDRINUSE', 'EACCES'].includes(error.code)) throw error;
      const url = `http://${ADDRESS}:${next}/`;
      if (await isSameCopy(url)) return { url, server: null };
    }
  }
  throw new Error('No free port was found.');
}

async function isSameCopy(url) {
  try {
    const about = await (await fetch(`${url}api/about`, { signal: AbortSignal.timeout(2000) })).json();
    return about.program === 'arbanis-combat-simulator' && about.home === HOME;
  } catch {
    return false;
  }
}

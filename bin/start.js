#!/usr/bin/env node
// Opens the start page in the browser. On Windows "Start Arbanis.cmd" runs this.
//
//   node bin/start.js
//   node bin/start.js --results <folder> --no-open

import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { serve } from '../src/run/serve.js';

/** Opens an address in the browser that this computer normally uses. */
function openBrowser(url) {
  const [program, ...words] = { win32: ['rundll32.exe', 'url.dll,FileProtocolHandler'], darwin: ['open'] }[process.platform] ?? ['xdg-open'];
  const child = spawn(program, [...words, url], { stdio: 'ignore', detached: true });
  child.on('error', () => {}); // The address is on the screen as well.
  child.unref();
}

try {
  const { values } = parseArgs({ options: { results: { type: 'string' }, 'no-open': { type: 'boolean' } } });
  const { url, server } = await serve(values.results ? { results: resolve(values.results) } : {});
  if (!values['no-open']) openBrowser(url);
  console.log(server
    ? `The Arbanis Combat Simulator is running.\n\nThe page opens in your browser. If it doesn't, go to ${url}\n\nKeep this window open while you use the page. Close it to stop the simulator.`
    : `The simulator was running already, at ${url}`);
} catch (error) {
  console.error(`The simulator couldn't start: ${error.message}`);
  process.exitCode = 1;
}

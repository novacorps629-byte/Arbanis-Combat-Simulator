import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const simPath = fileURLToPath(new URL('../../bin/sim.js', import.meta.url));
const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
const sim = (...args) => spawnSync(process.execPath, [simPath, ...args], { encoding: 'utf8' });

test('sim --version prints the version from package.json', () => {
  const { status, stdout } = sim('--version');
  assert.equal(status, 0);
  assert.equal(stdout.trim(), version);
});

test('sim with no command prints the help', () => {
  const { status, stdout } = sim();
  assert.equal(status, 0);
  assert.match(stdout, /--help/);
});

test('an unknown command fails and says so', () => {
  const { status, stderr } = sim('juggle');
  assert.equal(status, 1);
  assert.match(stderr, /no "juggle" command/);
});

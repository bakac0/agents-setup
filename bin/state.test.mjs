import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';

const mk = () => fs.mkdtempSync(path.join(os.tmpdir(), 'agent-state-'));
const defaults = () => ({schemaVersion: 1, managedAgents: [], plugins: {}});

test('readState returns defaults for missing and invalid state', async () => {
  const {readState, statePath} = await import('./lib/state.mjs');
  const dir = mk();
  try {
    assert.deepEqual(readState(dir), defaults());
    const file = statePath(dir);
    for (const source of ['{broken', 'null', '{"schemaVersion":2}', '{"schemaVersion":1,"managedAgents":["../bad.md"],"plugins":{}}']) {
      fs.writeFileSync(file, source);
      assert.deepEqual(readState(dir), defaults());
    }
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('writeState rejects unsafe managed agent names before creating files', async () => {
  const {writeState, statePath} = await import('./lib/state.mjs');
  const dir = mk();
  try {
    for (const managedAgents of [['../escape.md'], ['Upper.md'], ['.hidden.md'], ['under_score.md'], ['agent.txt'], [null]]) {
      assert.throws(() => writeState(dir, {schemaVersion: 1, managedAgents, plugins: {}}), /managedAgents/);
    }
    assert.equal(fs.existsSync(statePath(dir)), false);
    writeState(dir, {schemaVersion: 1, managedAgents: ['valid-agent-2.md'], plugins: {}});
    assert.deepEqual(JSON.parse(fs.readFileSync(statePath(dir), 'utf8')).managedAgents, ['valid-agent-2.md']);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('writeState replaces state atomically with mode 0600 and cleans temporary files', async t => {
  const {readState, writeState, statePath} = await import('./lib/state.mjs');
  const dir = mk();
  try {
    const initial = {schemaVersion: 1, managedAgents: ['agent.md'], plugins: {one: '1.0.0'}};
    writeState(dir, initial);
    const file = statePath(dir);
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(readState(dir), initial);
    assert.deepEqual(fs.readdirSync(dir), ['stack-state.json']);

    t.mock.method(fs, 'renameSync', () => { throw Error('simulated rename failure'); });
    assert.throws(() => writeState(dir, {...initial, managedAgents: ['other.md']}), /simulated rename failure/);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), initial);
    assert.deepEqual(fs.readdirSync(dir), ['stack-state.json']);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('mergePlugins adds resolved versions without discarding existing state', async () => {
  const {mergePlugins} = await import('./lib/state.mjs');
  const state = {schemaVersion: 1, managedAgents: ['agent.md'], plugins: {one: '1.0.0', two: '1.0.0'}};
  assert.deepEqual(mergePlugins(state, {two: '2.0.0', three: '3.0.0'}), {
    schemaVersion: 1,
    managedAgents: ['agent.md'],
    plugins: {one: '1.0.0', two: '2.0.0', three: '3.0.0'},
  });
});

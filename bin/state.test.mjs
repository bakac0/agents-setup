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

test('reproducibility observation upgrades old state and tolerates unavailable tools', async () => {
  const {readState, recordReproducibility, writeState} = await import('./lib/state.mjs');
  const dir = mk();
  try {
    const setupRoot = path.join(dir, 'setup');
    const configDir = path.join(dir, 'config');
    fs.mkdirSync(setupRoot, {recursive: true});
    fs.writeFileSync(path.join(setupRoot, 'package.json'), JSON.stringify({name: 'fixture', version: '3.4.5'}));
    const oldState = {schemaVersion: 1, managedAgents: ['agent.md'], plugins: {personal: '1.0.0'}};
    const observed = recordReproducibility(oldState, {
      setupRoot, configDir, env: {...process.env, PATH: '', Path: ''},
    });
    assert.deepEqual(observed, {
      ...oldState,
      setupRevision: '3.4.5',
      observedVersions: {
        node: process.versions.node,
        opencode: null,
        backlog: null,
        orca: null,
        plugins: {personal: '1.0.0'},
      },
    });
    writeState(configDir, observed);
    assert.deepEqual(readState(configDir), observed);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('reproducibility observation records actual Git and local tool versions without network', {skip: process.platform === 'win32'}, async () => {
  const {recordReproducibility} = await import('./lib/state.mjs');
  const dir = mk();
  try {
    const setupRoot = path.resolve(import.meta.dirname, '..');
    const configDir = path.join(dir, 'config');
    const fakeBin = path.join(dir, 'bin');
    fs.mkdirSync(configDir);
    fs.mkdirSync(fakeBin);
    for (const [name, version] of [['opencode', '2.3.4'], ['orca', '1.4.259']]) {
      fs.writeFileSync(path.join(fakeBin, name), `#!/bin/sh\nprintf '%s\\n' '${version}'\n`, {mode: 0o755});
    }
    const backlogCli = path.join(dir, 'backlog.mjs');
    fs.writeFileSync(backlogCli, "process.stdout.write('1.57.4\\n');\n");
    fs.writeFileSync(path.join(configDir, 'work-inbox.json'), JSON.stringify({backlogCli}));
    const env = {...process.env, PATH: `${fakeBin}${path.delimiter}${process.env.PATH}`};
    const state = recordReproducibility({schemaVersion: 1, managedAgents: [], plugins: {ponytail: '5.3.3'}}, {
      setupRoot, configDir, env,
    });
    const revision = await import('node:child_process').then(({spawnSync}) =>
      spawnSync('git', ['-C', setupRoot, 'describe', '--always', '--dirty'], {encoding: 'utf8'}).stdout.trim());
    assert.equal(state.setupRevision, revision);
    assert.deepEqual(state.observedVersions, {
      node: process.versions.node,
      opencode: '2.3.4',
      backlog: '1.57.4',
      orca: '1.4.259',
      plugins: {ponytail: '5.3.3'},
    });
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

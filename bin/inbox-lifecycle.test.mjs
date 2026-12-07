import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {deployConfig, restoreBackup} from './deploy-config.mjs';
import {loadInboxContext, setInboxEnabled, validateInboxConfig} from './lib/inbox-config.mjs';
import {withControlLock} from './lib/inbox-lock.mjs';
import {captureCandidate} from './lib/inbox-store.mjs';
import {runListener} from './lib/slack-socket.mjs';
import {capture, initInbox, makeWorld, receipts, runInbox, runInboxAsync, taskFiles} from '../test/fixtures/inbox/helpers.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tokens = {
  AGENT_STACK_SLACK_BOT_TOKEN: 'xoxb-lifecycle-fixture',
  AGENT_STACK_SLACK_APP_TOKEN: 'xapp-lifecycle-fixture',
};

function snapshot(directory) {
  if (!fs.existsSync(directory)) return null;
  return Object.fromEntries(fs.readdirSync(directory, {recursive: true}).sort().map(name => {
    const file = path.join(directory, name);
    return [name, fs.statSync(file).isDirectory() ? 'directory' : fs.readFileSync(file).toString('base64')];
  }));
}

function fakeClock() {
  const intervals = [];
  return {
    intervals,
    now: () => Date.parse('2026-12-07T12:00:00.000Z'),
    setTimeout(callback) {
      const timer = {callback, cleared: false};
      queueMicrotask(() => { if (!timer.cleared) callback(); });
      return timer;
    },
    clearTimeout(timer) { timer.cleared = true; },
    setInterval(callback, milliseconds) {
      const timer = {callback, milliseconds, cleared: false};
      intervals.push(timer);
      return timer;
    },
    clearInterval(timer) { timer.cleared = true; },
  };
}

function fakeSockets() {
  const sockets = [];
  class Socket {
    constructor() {
      this.readyState = 0;
      this.listeners = new Map();
      sockets.push(this);
      queueMicrotask(() => this.open());
    }
    addEventListener(name, callback) { this.listeners.set(name, callback); }
    emit(name, value = {}) { this.listeners.get(name)?.(value); }
    open() {
      if (this.readyState === 3) return;
      this.readyState = 1;
      this.emit('open');
    }
    close() {
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.emit('close');
    }
    send() { assert.fail('no envelope should be acknowledged'); }
  }
  return {sockets, factory: () => new Socket()};
}

async function eventually(condition, message) {
  for (let index = 0; index < 100; index++) {
    if (condition()) return;
    await Promise.resolve();
  }
  assert.fail(`Timed out waiting for ${message}`);
}

function readConfig(world) {
  return JSON.parse(fs.readFileSync(path.join(world.configDir, 'work-inbox.json'), 'utf8'));
}

test('revocation is a no-op without config and does not rewrite an already disabled config', async t => {
  const {revokeInboxGeneration} = await import('./lib/inbox-config.mjs');
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-inbox-revoke-empty-'));
  t.after(() => fs.rmSync(empty, {recursive: true, force: true}));
  revokeInboxGeneration(empty);
  assert.deepEqual(fs.readdirSync(empty), []);

  const world = makeWorld(t, {enabled: false});
  const before = snapshot(world.configDir);
  revokeInboxGeneration(world.configDir);
  assert.deepEqual(snapshot(world.configDir), before);
});

test('stale work environment cannot listen or capture against a home deployment', t => {
  const world = makeWorld(t, {profile: 'home', deployedProfile: 'home', enabled: true});
  const listening = runInbox(world, ['listen'], {profile: 'work', env: tokens});
  assert.equal(listening.status, 1);
  assert.match(listening.stderr, /work profile/);
  const captured = capture(world, 'Must not capture', {profile: 'work'});
  assert.equal(captured.status, 1);
  assert.match(captured.stderr, /work profile/);
  assert.equal(fs.existsSync(world.inboxDir), false);
  assert.deepEqual(receipts(world), []);
});

test('work-to-home switch revokes generation, stops listener and requires explicit re-enable', async t => {
  const world = makeWorld(t);
  initInbox(world);
  const original = readConfig(world);
  const context = loadInboxContext({configDir: world.configDir, profile: 'work'});
  const clock = fakeClock();
  const {sockets, factory} = fakeSockets();
  const done = runListener(context, {
    env: tokens,
    clock,
    logger: () => {},
    webSocketFactory: factory,
    fetch: async url => {
      assert.ok(url.endsWith('/apps.connections.open'));
      return {ok: true, status: 200, headers: {get: () => null}, json: async () => ({ok: true, url: 'wss://fixture.invalid/socket'})};
    },
  });
  await eventually(() => sockets.length === 1 && sockets[0].readyState === 1, 'listener connection');

  deployConfig({configDir: world.configDir, profile: 'home'});
  const revoked = readConfig(world);
  assert.equal(revoked.enabled, false);
  assert.notEqual(revoked.generation, original.generation);
  assert.match(revoked.generation, /^[0-9a-f-]{36}$/i);
  clock.intervals[0].callback();
  await done;
  assert.equal(sockets[0].readyState, 3);
  assert.equal(capture(world, 'Blocked after home switch').status, 1);
  assert.deepEqual(taskFiles(world), []);
  assert.deepEqual(receipts(world), []);

  deployConfig({configDir: world.configDir, profile: 'work'});
  assert.equal(capture(world, 'Still blocked before explicit enable').status, 1);
  assert.equal(runInbox(world, ['enable']).status, 0);
  assert.equal(capture(world, 'Explicitly re-enabled').status, 0);
  assert.equal(taskFiles(world).length, 1);
});

test('rapid disable and enable stops the old listener before it can capture', async t => {
  const world = makeWorld(t);
  initInbox(world);
  const context = loadInboxContext({configDir: world.configDir, profile: 'work'});
  const clock = fakeClock();
  const {sockets, factory} = fakeSockets();
  const abort = new AbortController();
  const done = runListener(context, {
    env: tokens, clock, signal: abort.signal, logger: () => {}, webSocketFactory: factory,
    fetch: async () => ({ok: true, status: 200, headers: {get: () => null}, json: async () => ({ok: true, url: 'wss://fixture.invalid/socket'})}),
  });
  try {
    await eventually(() => sockets[0]?.readyState === 1, 'listener connection');
    assert.equal(runInbox(world, ['disable']).status, 0);
    const disabledGeneration = readConfig(world).generation;
    assert.equal(runInbox(world, ['enable']).status, 0);
    assert.notEqual(readConfig(world).generation, disabledGeneration);
    clock.intervals[0].callback();
    assert.equal(sockets[0].readyState, 3, 'old generation must fail the next listener gate');
    await done;
    assert.deepEqual(taskFiles(world), []);
    assert.deepEqual(receipts(world), []);
  } finally {
    abort.abort();
    await done;
  }
});

test('disable rotates generation without changing backlog data or receipts and rejects a stale capture', async t => {
  const world = makeWorld(t);
  initInbox(world);
  assert.equal(capture(world).status, 0);
  const before = snapshot(world.inboxDir);
  const context = loadInboxContext({configDir: world.configDir, profile: 'work'});
  const generation = context.config.generation;
  assert.equal(runInbox(world, ['disable']).status, 0);
  assert.equal(readConfig(world).enabled, false);
  assert.notEqual(readConfig(world).generation, generation);
  await assert.rejects(captureCandidate(context, {
    title: 'Stale capture',
    source: {workspaceId: 'T123', channel: 'C123', ts: '1765123456.789013', permalink: 'https://company.slack.com/archives/C123/p1765123456789013'},
  }), /disabled/);
  assert.deepEqual(snapshot(world.inboxDir), before);
});

test('enable and disable serialize and revalidate current config under the control lock', async t => {
  const world = makeWorld(t);
  const context = loadInboxContext({configDir: world.configDir, profile: 'work'});
  const configPath = path.join(world.configDir, 'work-inbox.json');
  const outcomes = [];
  let whileLocked;
  await withControlLock(context, {}, async () => {
    for (const enabled of [true, false]) {
      const child = spawn(process.execPath, ['--input-type=module', '-e', `
        import fs from 'node:fs';
        import {loadInboxContext, setInboxEnabled} from ${JSON.stringify(new URL('./lib/inbox-config.mjs', import.meta.url).href)};
        const context = loadInboxContext({configDir: process.argv[1], profile: 'work'});
        fs.writeFileSync(process.argv[2], '');
        setInboxEnabled(context, ${enabled});
      `, world.configDir, path.join(world.root, `ready-${enabled}`)], {stdio: ['ignore', 'pipe', 'pipe']});
      outcomes.push(childResult(child));
    }
    await Promise.all([true, false].map(enabled => waitForFile(path.join(world.root, `ready-${enabled}`))));
    await delay(100);
    whileLocked = readConfig(world);
    fs.writeFileSync(configPath, JSON.stringify({...world.config, emoji: 'bookmark'}));
  });
  for (const outcome of await Promise.all(outcomes)) assert.equal(outcome.status, 0, outcome.stderr);
  assert.deepEqual(whileLocked, world.config, 'neither toggle may write while the control lock is held');
  const final = validateInboxConfig(readConfig(world));
  assert.equal(final.emoji, 'bookmark', 'waiting toggles must preserve newer config');
  assert.notEqual(final.generation, world.config.generation);
  assert.equal(typeof final.enabled, 'boolean');

  const stale = loadInboxContext({configDir: world.configDir, profile: 'work'});
  const invalid = {...final, channels: null};
  fs.writeFileSync(configPath, JSON.stringify(invalid));
  assert.throws(() => setInboxEnabled(stale, true), /channels/);
  assert.deepEqual(readConfig(world), invalid);
});

test('dry-run home switch writes nothing and a clean home deployment creates no inbox tooling', t => {
  const world = makeWorld(t);
  const before = snapshot(world.root);
  const dry = spawnSync(process.execPath, [path.join(root, 'bin/deploy-config.mjs'), '--config-dir', world.configDir, '--profile', 'home', '--dry-run'], {
    encoding: 'utf8',
    env: {...process.env, AGENT_STACK_PROFILE: 'work'},
  });
  assert.equal(dry.status, 0, dry.stderr);
  assert.deepEqual(snapshot(world.root), before);

  const homeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-home-install-'));
  t.after(() => fs.rmSync(homeRoot, {recursive: true, force: true}));
  const configDir = path.join(homeRoot, 'config');
  deployConfig({configDir, profile: 'home'});
  assert.equal(fs.readFileSync(path.join(configDir, 'stack-profile'), 'utf8').trim(), 'home');
  assert.equal(fs.existsSync(path.join(configDir, 'work-inbox.json')), false);
  assert.equal(fs.existsSync(path.join(homeRoot, 'WorkInbox')), false);
  assert.equal(fs.existsSync(path.join(configDir, 'backlog')), false);
});

test('restoring a home profile revokes enabled intake and retains backlog data and receipts', t => {
  const world = makeWorld(t);
  initInbox(world);
  assert.equal(capture(world).status, 0);
  deployConfig({configDir: world.configDir, profile: 'home'});
  const workDeployment = deployConfig({configDir: world.configDir, profile: 'work'});
  assert.equal(runInbox(world, ['enable']).status, 0);
  const enabled = readConfig(world);
  const inboxBefore = snapshot(world.inboxDir);
  const stamp = path.basename(workDeployment.backup);

  restoreBackup({configDir: world.configDir, stamp});
  assert.equal(fs.readFileSync(path.join(world.configDir, 'stack-profile'), 'utf8').trim(), 'home');
  const revoked = readConfig(world);
  assert.equal(revoked.enabled, false);
  assert.notEqual(revoked.generation, enabled.generation);
  assert.deepEqual(snapshot(world.inboxDir), inboxBefore);
  assert.equal(taskFiles(world).length, 1);
  assert.equal(receipts(world).length, 1);
});

function childResult(child) {
  let stdout = '', stderr = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', status => resolve({status, stdout, stderr}));
  });
}

async function waitForFile(file) {
  for (let index = 0; index < 200; index++) {
    if (fs.existsSync(file)) return;
    await delay(25);
  }
  assert.fail(`Timed out waiting for ${file}`);
}

test('profile switch waits for an in-flight capture and leaves no partial receipt', async t => {
  const world = makeWorld(t);
  initInbox(world);
  const gate = path.join(world.root, 'create-gate');
  const capturing = runInboxAsync(world, ['capture', '--url', 'https://company.slack.com/archives/C123/p1765123456789012', '--title', 'Race profile revocation'], {env: {FAKE_BACKLOG_CREATE_GATE: gate}});
  let switching;
  let switchDone;
  let switchExited = false;
  try {
    await waitForFile(path.join(gate, 'started'));
    switching = spawn(process.execPath, [path.join(root, 'bin/deploy-config.mjs'), '--config-dir', world.configDir, '--profile', 'home'], {stdio: ['ignore', 'pipe', 'pipe']});
    switching.once('close', () => { switchExited = true; });
    switchDone = childResult(switching);
    let revokedBeforeRelease = false;
    for (let index = 0; index < 40; index++) {
      if (!readConfig(world).enabled) {
        revokedBeforeRelease = true;
        break;
      }
      await delay(25);
    }
    assert.equal(revokedBeforeRelease, false, 'revocation must wait for the capture control lock');
    assert.equal(switchExited, false);
  } finally {
    fs.writeFileSync(path.join(gate, 'release'), '');
    await capturing;
    if (switchDone) await switchDone;
  }
  const captureResult = await capturing;
  const switchResult = await switchDone;
  assert.equal(captureResult.status, 0, captureResult.stderr);
  assert.equal(switchResult.status, 0, switchResult.stderr);
  assert.equal(readConfig(world).enabled, false);
  assert.equal(taskFiles(world).length, 1);
  assert.equal(receipts(world).length, 1);
  assert.equal(receipts(world)[0].state, 'committed');
  assert.equal(receipts(world)[0].taskId, 'TASK-1');
});

test('disable waits for an in-flight creation and no task or receipt changes after it returns', async t => {
  const world = makeWorld(t);
  initInbox(world);
  const gate = path.join(world.root, 'create-gate');
  const capturing = runInboxAsync(world, ['capture', '--url', 'https://company.slack.com/archives/C123/p1765123456789012', '--title', 'Race disable'], {env: {FAKE_BACKLOG_CREATE_GATE: gate}});
  let disabling;
  try {
    await waitForFile(path.join(gate, 'started'));
    disabling = runInboxAsync(world, ['disable']);
    await delay(250);
    assert.equal(readConfig(world).enabled, true, 'disable must wait until the creation releases the control lock');
  } finally {
    fs.writeFileSync(path.join(gate, 'release'), '');
    await capturing;
    if (disabling) await disabling;
  }
  assert.equal((await capturing).status, 0);
  const disableResult = await disabling;
  assert.equal(disableResult.status, 0, disableResult.stderr);
  assert.equal(readConfig(world).enabled, false);
  assert.equal(taskFiles(world).length, 1);
  assert.equal(receipts(world)[0].state, 'committed');
  const afterDisable = snapshot(world.inboxDir);
  assert.equal(capture(world, 'Blocked after disable').status, 1);
  assert.deepEqual(snapshot(world.inboxDir), afterDisable);
});

test('disable waits for a paused blocked receipt write', async t => {
  const world = makeWorld(t);
  initInbox(world);
  const gate = path.join(world.root, 'blocked-gate');
  fs.mkdirSync(gate);
  const blocked = spawn(process.execPath, ['--input-type=module', '-e', `
    import fs from 'node:fs';
    import path from 'node:path';
    import {loadInboxContext} from ${JSON.stringify(new URL('./lib/inbox-config.mjs', import.meta.url).href)};
    import {recordBlockedCandidate} from ${JSON.stringify(new URL('./lib/slack-intake.mjs', import.meta.url).href)};
    const [configDir, gate] = process.argv.slice(1);
    const context = loadInboxContext({configDir, profile: 'work'});
    let paused = false;
    await recordBlockedCandidate(context, {
      source: {workspaceId: 'T123', channel: 'C123', ts: '1765123456.<PRC>'},
      origin: 'reaction',
      errorCode: 'missing_scope',
      capturedAt: '2026-12-07T12:00:00.000Z',
    }, {validate() {
      if (paused) return;
      paused = true;
      fs.writeFileSync(path.join(gate, 'started'), '');
      const wait = new Int32Array(new SharedArrayBuffer(4));
      while (!fs.existsSync(path.join(gate, 'release'))) Atomics.wait(wait, 0, 0, 25);
    }});
  `, world.configDir, gate], {stdio: ['ignore', 'pipe', 'pipe']});
  const blockedDone = childResult(blocked);
  let disabling;
  let disableDone;
  let disableExited = false;
  let disableExitedBeforeRelease;
  try {
    await waitForFile(path.join(gate, 'started'));
    disabling = spawn(process.execPath, [path.join(root, 'bin/inbox.mjs'), 'disable', '--profile', 'work'], {
      cwd: world.root,
      env: {...process.env, OPENCODE_CONFIG_DIR: world.configDir, AGENT_STACK_PROFILE: 'work'},
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    disabling.once('close', () => { disableExited = true; });
    disableDone = childResult(disabling);
    for (let index = 0; index < 40 && !disableExited; index++) await delay(25);
    disableExitedBeforeRelease = disableExited;
  } finally {
    fs.writeFileSync(path.join(gate, 'release'), '');
  }
  const [blockedResult, disableResult] = await Promise.all([blockedDone, disableDone]);
  assert.equal(disableExitedBeforeRelease, false, 'disable must not finish while the blocked write holds the transaction');
  assert.equal(blockedResult.status, 0, blockedResult.stderr);
  assert.equal(disableResult.status, 0, disableResult.stderr);
  assert.equal(readConfig(world).enabled, false);
  assert.equal(receipts(world).length, 1);
  assert.equal(receipts(world)[0].state, 'blocked');
});

test('home deployment publishes its profile under the same lock as revocation', async t => {
  const world = makeWorld(t);
  initInbox(world);
  const original = readConfig(world);
  const profilePath = path.join(world.configDir, 'stack-profile');
  const deployedProfilePath = path.join(fs.realpathSync(world.configDir), 'stack-profile');
  const started = path.join(world.root, 'enable-started');
  let enabling;
  let enableDone;
  const originalRename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (path.resolve(to) === deployedProfilePath && !enabling) {
      enabling = spawn(process.execPath, ['--input-type=module', '-e', `
        import fs from 'node:fs';
        import {loadInboxContext, setInboxEnabled} from ${JSON.stringify(new URL('./lib/inbox-config.mjs', import.meta.url).href)};
        const context = loadInboxContext({configDir: process.argv[1], profile: 'work'});
        fs.writeFileSync(process.argv[2], '');
        setInboxEnabled(context, true);
      `, world.configDir, started], {stdio: ['ignore', 'pipe', 'pipe']});
      enableDone = childResult(enabling);
      const wait = new Int32Array(new SharedArrayBuffer(4));
      for (let index = 0; index < 400 && !fs.existsSync(started); index++) Atomics.wait(wait, 0, 0, 25);
      if (!fs.existsSync(started)) throw Error('concurrent enable did not start');
    }
    return originalRename(from, to);
  });
  deployConfig({configDir: world.configDir, profile: 'home'});
  const enableResult = await enableDone;
  const revoked = readConfig(world);
  assert.equal(enableResult.status, 1, enableResult.stderr);
  assert.match(enableResult.stderr, /work profile/);
  assert.equal(fs.readFileSync(profilePath, 'utf8').trim(), 'home');
  assert.equal(revoked.enabled, false);
  assert.notEqual(revoked.generation, original.generation);
});

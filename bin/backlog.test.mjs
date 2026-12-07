import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  calls,
  capture,
  fakeBacklog,
  initInbox,
  makeWorld,
  runInbox,
} from '../test/fixtures/inbox/helpers.mjs';

test('init uses the exact pinned Backlog arguments and verifies layout and statuses', t => {
  const world = makeWorld(t, {enabled: false});
  initInbox(world);
  const invocations = calls(world);
  assert.deepEqual(invocations[0].args, ['--version']);
  assert.deepEqual(invocations[1].args, [
    'init', 'Work Inbox', '--no-git', '--defaults', '--integration-mode', 'none',
    '--backlog-dir', 'backlog', '--config-location', 'folder',
  ]);
  assert.ok(fs.existsSync(path.join(world.inboxDir, 'backlog', 'config.yml')));
  const config = fs.readFileSync(path.join(world.inboxDir, 'backlog', 'config.yml'), 'utf8');
  assert.match(config, /^statuses: \["New", "Accepted", "Done", "Dismissed"\]$/m);
  assert.match(config, /^default_status: "New"$/m);
  assert.ok(fs.existsSync(path.join(world.inboxDir, '.agents-setup', 'receipts')));
  assert.ok(fs.existsSync(path.join(world.inboxDir, '.agents-setup', 'status.json')));
});

test('a Backlog version mismatch refuses initialization before creating the inbox', t => {
  const world = makeWorld(t);
  const result = runInbox(world, ['init', '--inbox-dir', world.inboxDir, '--confirm-work-owned'], {env: {FAKE_BACKLOG_VERSION: '1.57.3'}});
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Backlog\.md 1\.57\.4 is required; found 1\.57\.3/);
  assert.equal(fs.existsSync(world.inboxDir), false);
});

test('capture refuses Backlog version drift after initialization', t => {
  const world = makeWorld(t);
  initInbox(world);
  const result = capture(world, 'Must not reach creation', {env: {FAKE_BACKLOG_VERSION: '1.57.3'}});
  assert.equal(result.status, 1);
  assert.match(result.stderr, /1\.57\.4 is required/);
  assert.equal(calls(world).filter(call => call.args[1] === 'create').length, 0);
});

test('initialization refuses an upstream status layout drift', t => {
  const world = makeWorld(t);
  const result = runInbox(world, ['init', '--inbox-dir', world.inboxDir, '--confirm-work-owned'], {env: {FAKE_BACKLOG_STATUSES: 'New,Done'}});
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Cannot configure inbox statuses.*expected.*exactly once/i);
  assert.equal(fs.existsSync(path.join(world.inboxDir, '.agents-setup')), false);
});

test('upstream-default fixture cannot create New tasks without the adapter rewrite', t => {
  const world = makeWorld(t);
  fs.mkdirSync(world.inboxDir);
  const run = args => spawnSync(process.execPath, [fakeBacklog, ...args], {cwd: world.inboxDir, encoding: 'utf8'});
  assert.equal(run(['init']).status, 0);
  const config = fs.readFileSync(path.join(world.inboxDir, 'backlog', 'config.yml'), 'utf8');
  assert.match(config, /default_status: "To Do"/);
  assert.equal(run(['task', 'create', 'Default task']).status, 0);
  assert.equal(JSON.parse(run(['task', 'list', '--json']).stdout).tasks[0].status, 'To Do');
  const invalid = run(['task', 'edit', 'TASK-1', '--status', 'New']);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /Invalid status: New.*To Do, In Progress, Done/);
});

test('init rewrites inline and block statuses byte-preservingly and idempotently', t => {
  for (const statuses of ['statuses: ["To Do", "In Progress", "Done"]', 'statuses:\n  - To Do\n  - In Progress\n  - Done']) {
    const world = makeWorld(t);
    const before = `# user comment\nlabels: ["keep: this"]\n${statuses}\ndefault_status: "To Do"\ndate_format: yyyy-mm-dd\ncreated: 2026-12-07\n`;
    const expected = before.replace(statuses, 'statuses: ["New", "Accepted", "Done", "Dismissed"]').replace('default_status: "To Do"', 'default_status: "New"');
    for (const source of [before, expected, before.replaceAll('\n', '\r\n')]) {
      initInbox(world, {env: {FAKE_BACKLOG_CONFIG: source}});
      assert.equal(fs.readFileSync(path.join(world.inboxDir, 'backlog', 'config.yml'), 'utf8'), source.includes('\r\n') ? expected.replaceAll('\n', '\r\n') : expected);
    }
  }
});

test('init fails closed on missing, duplicate or malformed status configuration without changing it', t => {
  const valid = 'statuses: ["To Do", "In Progress", "Done"]\ndefault_status: "To Do"\n';
  for (const source of [
    'default_status: "To Do"\n',
    'statuses: ["To Do", "In Progress", "Done"]\n',
    valid + 'statuses: ["To Do", "In Progress", "Done"]\n',
    valid + 'default_status: "To Do"\n',
    valid.replace('["To Do", "In Progress", "Done"]', '[broken'),
    valid.replace('default_status: "To Do"', 'default_status: "Unexpected"'),
  ]) {
    const world = makeWorld(t);
    const result = runInbox(world, ['init', '--inbox-dir', world.inboxDir, '--confirm-work-owned'], {env: {FAKE_BACKLOG_CONFIG: source}});
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Cannot configure inbox statuses.*expected.*exactly once/i);
    assert.equal(fs.readFileSync(path.join(world.inboxDir, 'backlog', 'config.yml'), 'utf8'), source);
    assert.equal(fs.existsSync(path.join(world.inboxDir, '.agents-setup')), false);
  }
});

test('structured task listing rejects an incompatible JSON envelope', t => {
  const world = makeWorld(t);
  initInbox(world);
  const result = runInbox(world, ['list'], {env: {FAKE_BACKLOG_BAD_LIST: '1'}});
  assert.equal(result.status, 1);
  assert.match(result.stderr, /schemaVersion 1, kind task-list/);
});

test('board uses a plain task list when no interactive TTY is available', t => {
  const world = makeWorld(t);
  initInbox(world);
  assert.equal(capture(world, 'Offline board item').status, 0);
  const result = runInbox(world, ['board']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Offline board item/);
  assert.doesNotMatch(result.stdout, /FAKE BOARD/);
  assert.deepEqual(calls(world).at(-1).args, ['task', 'list', '--plain']);
});

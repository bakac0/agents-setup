import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {validateInboxConfig} from './lib/inbox-config.mjs';
import {
  calls,
  canonicalUrl,
  capture,
  fakeBacklog,
  initInbox,
  makeWorld,
  receipts,
  runInbox,
  taskFiles,
} from '../test/fixtures/inbox/helpers.mjs';

test('manual canonical thread capture works without tokens and preserves exact source identifiers', t => {
  const world = makeWorld(t);
  initInbox(world);
  const result = capture(world, 'Review the exact thread reply');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /TASK-1/);
  const [receipt] = receipts(world);
  assert.equal(receipt.state, 'committed');
  assert.equal(receipt.taskId, 'TASK-1');
  assert.equal(receipt.origin, 'manual');
  assert.equal(receipt.source.workspaceId, 'T123');
  assert.equal(receipt.source.channel, 'C123');
  assert.equal(receipt.source.ts, '1765123456.789012');
  assert.equal(receipt.source.thread_ts, '1765123000.000100');
  assert.equal(receipt.source.permalink, canonicalUrl);
  const key = createHash('sha256').update(JSON.stringify(['T123', 'C123', '1765123456.789012', 'U123'])).digest('hex');
  assert.equal(receipt.key, key);
  assert.equal(path.basename(receipt.file), `${key}.json`);
  const task = fs.readFileSync(taskFiles(world)[0], 'utf8');
  assert.match(task, /^status: "New"$/m);
  assert.ok(task.includes(`<!-- agents-setup-source:${key} -->`));
  assert.ok(task.includes(canonicalUrl));
  assert.equal(Object.hasOwn(receipt, 'token'), false);
});

test('triage accepts each inbox status and rejects statuses outside the configured list', t => {
  const world = makeWorld(t);
  initInbox(world);
  assert.equal(capture(world).status, 0);
  const file = taskFiles(world)[0];
  for (const status of ['Accepted', 'Done', 'Dismissed']) {
    const result = runInbox(world, ['triage', '--task', 'TASK-1', '--status', status]);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(fs.readFileSync(file, 'utf8').includes(`status: "${status}"`));
  }
  const before = fs.readFileSync(file, 'utf8');
  const result = runInbox(world, ['triage', '--task', 'TASK-1', '--status', 'In Progress']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Invalid status|status must be/i);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('hostile titles and Windows-style spaced CLI paths remain literal argument values', t => {
  const world = makeWorld(t);
  const spacedDirectory = path.join(world.root, 'Windows style ; `tick`');
  const spacedCli = path.join(spacedDirectory, 'fake backlog.mjs');
  fs.mkdirSync(spacedDirectory, {recursive: true});
  fs.copyFileSync(fakeBacklog, spacedCli);
  world.config.backlogCli = spacedCli;
  fs.writeFileSync(path.join(world.configDir, 'work-inbox.json'), JSON.stringify(world.config));
  initInbox(world);
  const title = "Fix \"quoted\"; `echo pwnd` C:\\Work Files";
  const result = capture(world, title);
  assert.equal(result.status, 0, result.stderr);
  const create = calls(world).find(call => call.args[1] === 'create');
  assert.equal(create.args[2], title);
  assert.equal(create.args.filter(value => value === title).length, 1);
  assert.equal(taskFiles(world).length, 1);
  assert.equal(fs.existsSync(path.join(world.root, 'pwnd')), false);
});

test('foreign, shortened and non-allowlisted Slack links are rejected without receipts', t => {
  const world = makeWorld(t);
  initInbox(world);
  for (const url of [
    'https://evil.slack.com/archives/C123/p1765123456789012',
    'https://company.slack.com/archives/C123',
    'https://company.slack.com/archives/C999/p1765123456789012',
    'https://company.slack.com/archives/C123/p1765123456789012/extra',
  ]) {
    const result = runInbox(world, ['capture', '--url', url, '--title', 'Do not capture']);
    assert.equal(result.status, 1, url);
    assert.match(result.stderr, /canonical|configured|allowlisted/);
  }
  assert.deepEqual(receipts(world), []);
  assert.deepEqual(taskFiles(world), []);
});

test('disable retains private data, blocks capture and still permits offline list and board', t => {
  const world = makeWorld(t);
  initInbox(world);
  assert.equal(capture(world).status, 0);
  const disabled = runInbox(world, ['disable']);
  assert.equal(disabled.status, 0, disabled.stderr);
  assert.equal(capture(world, 'Blocked while disabled').status, 1);
  assert.match(capture(world, 'Blocked while disabled').stderr, /disabled|work profile/);
  assert.equal(taskFiles(world).length, 1);
  assert.equal(receipts(world).length, 1);
  assert.equal(runInbox(world, ['list']).status, 0);
  assert.equal(runInbox(world, ['board']).status, 0);
  assert.equal(runInbox(world, ['enable']).status, 0);
  assert.equal(capture(world).status, 0);
  assert.equal(taskFiles(world).length, 1);
});

test('home gating refuses initialization and capture without creating inbox files', t => {
  const world = makeWorld(t, {profile: 'home'});
  assert.equal(runInbox(world, ['status']).status, 0);
  const initialized = runInbox(world, ['init']);
  assert.equal(initialized.status, 1);
  assert.match(initialized.stderr, /work profile/);
  assert.equal(capture(world).status, 1);
  assert.equal(fs.existsSync(world.inboxDir), false);
});

test('configuration rejects repository overlap, cloud sync and secret-looking fields before writes', t => {
  const setupRoot = fileURLToPath(new URL('..', import.meta.url));
  const setupWorld = makeWorld(t, {config: {inboxDir: path.join(setupRoot, 'must-not-create-inbox')}});
  const projectWorld = makeWorld(t);
  projectWorld.config.inboxDir = path.join(projectWorld.projectDir, 'nested-inbox');
  const cloudWorld = makeWorld(t);
  cloudWorld.config.inboxDir = path.join(cloudWorld.root, 'Dropbox', 'WorkInbox');
  const secretWorld = makeWorld(t, {config: {credentials: {appToken: 'fixture-not-a-secret'}}});
  const cmdWorld = makeWorld(t);
  cmdWorld.config.backlogCli = path.join(cmdWorld.root, 'backlog.cmd');
  const npxWorld = makeWorld(t);
  npxWorld.config.backlogCli = path.join(npxWorld.root, 'npx');
  for (const [world, message] of [
    [setupWorld, /setup checkout|Git checkout/],
    [projectWorld, /project/],
    [cloudWorld, /cloud/i],
    [secretWorld, /secret/i],
    [cmdWorld, /\.cmd.*refused/i],
    [npxWorld, /npx.*refused/i],
  ]) {
    fs.writeFileSync(path.join(world.configDir, 'work-inbox.json'), JSON.stringify(world.config));
    const result = runInbox(world, ['init']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
    assert.equal(fs.existsSync(world.inboxDir), false);
  }
});

test('triage preserves unrelated edits and brief prints an editable untrusted-source handoff without launching', t => {
  const world = makeWorld(t);
  initInbox(world);
  assert.equal(capture(world, 'Original unclear title').status, 0);
  const file = taskFiles(world)[0];
  let source = fs.readFileSync(file, 'utf8');
  source = source.replace(/(<!-- agents-setup-source:[a-f0-9]{64} -->)/, '$1\nUser-owned notes');
  source += '\n## Acceptance Criteria\n- [ ] Preserve this criterion\n';
  fs.writeFileSync(file, source);
  const triage = runInbox(world, [
    'triage', '--task', 'TASK-1', '--title', 'User accepted title', '--status', 'Accepted',
    '--project', 'app', '--issue', 'ABC-123',
  ]);
  assert.equal(triage.status, 0, triage.stderr);
  const edited = fs.readFileSync(file, 'utf8');
  assert.ok(edited.includes('User-owned notes'));
  assert.ok(edited.includes('Preserve this criterion'));
  assert.ok(edited.includes('<!-- agents-setup-metadata\n{"project":"app","issue":"ABC-123"}\n-->'));
  const brief = runInbox(world, ['brief', '--task', 'TASK-1', '--project', 'app']);
  assert.equal(brief.status, 0, brief.stderr);
  assert.match(brief.stdout, /## Goal\nUser accepted title/);
  assert.ok(brief.stdout.includes(world.projectDir));
  assert.match(brief.stdout, /Preserve this criterion/);
  assert.ok(brief.stdout.includes(canonicalUrl));
  assert.match(brief.stdout, /UNTRUSTED Slack/);
  assert.equal(calls(world).at(-1).args[1], 'view');
  assert.equal(fs.existsSync(path.join(world.root, 'orca-launched')), false);
});

test('configuration resolves symlinked inbox and project ancestors before safety checks', t => {
  const world = makeWorld(t);
  const alias = path.join(world.root, 'alias');
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  fs.symlinkSync(world.projectDir, alias, linkType);
  assert.throws(() => validateInboxConfig({...world.config, inboxDir: path.join(alias, 'new', 'inbox')}), /project/);
  assert.throws(() => validateInboxConfig({...world.config, inboxDir: path.join(world.projectDir, 'inbox'), projects: {app: alias}}), /project/);
  fs.unlinkSync(alias);
  const cloud = path.join(world.root, 'Dropbox');
  fs.mkdirSync(cloud);
  fs.symlinkSync(cloud, alias, linkType);
  assert.throws(() => validateInboxConfig({...world.config, inboxDir: path.join(alias, 'new', 'inbox')}), /cloud/i);
  fs.unlinkSync(alias);
  const repo = path.join(world.root, 'Other Repository');
  fs.mkdirSync(path.join(repo, '.git'), {recursive: true});
  fs.symlinkSync(repo, alias, linkType);
  assert.throws(() => validateInboxConfig({...world.config, inboxDir: path.join(alias, 'new', 'inbox')}), /Git checkout/);
  fs.unlinkSync(alias);
  const safe = path.join(world.root, 'safe');
  fs.mkdirSync(safe);
  fs.symlinkSync(safe, alias, linkType);
  assert.doesNotThrow(() => validateInboxConfig({...world.config, inboxDir: path.join(alias, 'new', 'inbox')}));
});

test('first init requires explicit work-owned confirmation and re-init accepts the configured directory', t => {
  const missing = makeWorld(t);
  const refused = runInbox(missing, ['init']);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /--inbox-dir.*--confirm-work-owned/s);
  assert.equal(fs.existsSync(missing.inboxDir), false);

  const relative = makeWorld(t);
  const relativeResult = runInbox(relative, ['init', '--inbox-dir', 'WorkInbox', '--confirm-work-owned']);
  assert.equal(relativeResult.status, 1);
  assert.match(relativeResult.stderr, /absolute/);
  assert.equal(fs.existsSync(relative.inboxDir), false);

  const mismatch = makeWorld(t);
  const mismatchResult = runInbox(mismatch, ['init', '--inbox-dir', path.join(mismatch.root, 'Other Inbox'), '--confirm-work-owned']);
  assert.equal(mismatchResult.status, 1);
  assert.match(mismatchResult.stderr, /configured inboxDir/);
  assert.equal(fs.existsSync(mismatch.inboxDir), false);

  const confirmed = runInbox(mismatch, ['init', '--inbox-dir', mismatch.inboxDir, '--confirm-work-owned']);
  assert.equal(confirmed.status, 0, confirmed.stderr);
  const repeated = runInbox(mismatch, ['init']);
  assert.equal(repeated.status, 0, repeated.stderr);
});

test('status merges sanitized listener health and receipt state counts', t => {
  const world = makeWorld(t);
  const absent = runInbox(world, ['status']);
  assert.equal(absent.status, 0, absent.stderr);
  assert.equal(JSON.parse(absent.stdout).listener, null);
  assert.deepEqual(JSON.parse(absent.stdout).receipts, {total: 0, committed: 0, pending: 0, blocked: 0});
  initInbox(world);
  assert.equal(capture(world).status, 0);
  const [{file, ...committed}] = receipts(world);
  for (const [state, key] of [['pending', 'a'.repeat(64)], ['blocked', 'b'.repeat(64)]]) {
    fs.writeFileSync(path.join(path.dirname(file), `${key}.json`), JSON.stringify({...committed, key, state}));
  }
  fs.writeFileSync(path.join(world.inboxDir, '.agents-setup', 'status.json'), JSON.stringify({
    pid: 4242,
    heartbeat: '2026-12-07T12:00:00.000Z',
    connection: 'connected',
    generation: world.config.generation,
    pending: 1,
    lastCapture: '2026-12-07T11:59:00.000Z',
    lastErrorCode: 'CREATE_FAILED',
    content: 'private status content',
    token: 'xoxb-status-fixture-secret',
  }));
  const result = runInbox(world, ['status']);
  assert.equal(result.status, 0, result.stderr);
  const value = JSON.parse(result.stdout);
  assert.deepEqual(value.listener, {
    pid: 4242,
    heartbeat: '2026-12-07T12:00:00.000Z',
    connection: 'connected',
    generation: world.config.generation,
    pending: 1,
    lastCapture: '2026-12-07T11:59:00.000Z',
    lastErrorCode: 'CREATE_FAILED',
  });
  assert.deepEqual(value.receipts, {total: 3, committed: 1, pending: 1, blocked: 1});
  assert.equal(value.enabled, true);
  assert.equal(result.stdout.includes('private status content'), false);
  assert.equal(result.stdout.includes('xoxb-status-fixture-secret'), false);
});

test('every subcommand help flag exits zero without loading configuration', t => {
  const world = makeWorld(t);
  fs.writeFileSync(path.join(world.configDir, 'work-inbox.json'), '{invalid json');
  for (const command of ['init', 'enable', 'disable', 'status', 'list', 'board', 'listen', 'capture', 'recover', 'triage', 'brief']) {
    for (const flag of ['--help', '-h']) {
      const result = runInbox(world, [command, flag]);
      assert.equal(result.status, 0, `${command} ${flag}: ${result.stderr}`);
      assert.match(result.stdout, new RegExp(`Usage:.*${command}`));
      assert.equal(result.stderr, '');
    }
  }
});

test('capture --resolve refuses without the bot token before creating a receipt', t => {
  const world = makeWorld(t);
  initInbox(world);
  const result = runInbox(world, ['capture', '--url', canonicalUrl, '--title', 'Resolve explicitly', '--resolve']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /AGENT_STACK_SLACK_BOT_TOKEN/);
  assert.deepEqual(receipts(world), []);
  assert.deepEqual(taskFiles(world), []);
});

test('manual capture reports a pending retry without claiming a task was created', t => {
  const world = makeWorld(t);
  initInbox(world);
  const result = capture(world, 'Retry output', {env: {FAKE_BACKLOG_FAIL_BEFORE_CREATE: '1'}});
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /pending/);
  assert.doesNotMatch(result.stdout, /undefined|Captured TASK/);
  assert.equal(receipts(world)[0].state, 'pending');
  assert.deepEqual(taskFiles(world), []);
});

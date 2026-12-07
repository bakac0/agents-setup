import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {loadInboxContext} from './lib/inbox-config.mjs';
import {captureCandidate, parseManualPermalink, reconcileReceipts, triageTask, withWriterLock} from './lib/inbox-store.mjs';
import {
  calls,
  canonicalUrl,
  capture,
  initInbox,
  makeWorld,
  receipts,
  runInbox,
  runInboxAsync,
} from '../test/fixtures/inbox/helpers.mjs';

function onlyTask(world) {
  const backlog = path.join(world.inboxDir, 'backlog');
  function walk(directory) {
    return fs.readdirSync(directory, {withFileTypes: true}).flatMap(entry => {
      const file = path.join(directory, entry.name);
      return entry.isDirectory() ? walk(file) : entry.isFile() && entry.name.endsWith('.md') ? [file] : [];
    });
  }
  const files = walk(backlog);
  assert.equal(files.length, 1);
  return files[0];
}

test('duplicate concurrent captures serialize and create exactly one task', async t => {
  const world = makeWorld(t);
  initInbox(world);
  const results = await Promise.all([
    runInboxAsync(world, ['capture', '--url', 'https://company.slack.com/archives/C123/p1765123456789012', '--title', 'Same event']),
    runInboxAsync(world, ['capture', '--url', 'https://company.slack.com/archives/C123/p1765123456789012', '--title', 'Same event']),
  ]);
  for (const result of results) assert.equal(result.status, 0, result.stderr);
  assert.equal(receipts(world).length, 1);
  assert.equal(calls(world).filter(call => call.args[1] === 'create').length, 1);
  assert.equal(onlyTask(world) !== '', true);
});

test('a crash immediately after task creation reconciles on replay without a second task', t => {
  const world = makeWorld(t);
  initInbox(world);
  capture(world, 'Crash boundary', {env: {FAKE_BACKLOG_FAIL_AFTER_CREATE: '1'}});
  assert.equal(receipts(world)[0].state, 'committed');
  const recovered = runInbox(world, ['recover']);
  assert.equal(recovered.status, 0, recovered.stderr);
  assert.equal(calls(world).filter(call => call.args[1] === 'create').length, 1);
  assert.equal(receipts(world)[0].taskId, 'TASK-1');
  assert.equal(onlyTask(world) !== '', true);
});

test('reconcile uses an anchored frontmatter id after a user renames the task file and title', t => {
  const world = makeWorld(t);
  initInbox(world);
  assert.equal(capture(world).status, 0);
  const original = onlyTask(world);
  const renamed = path.join(path.dirname(original), 'TASK-99-user-chosen-name.md');
  fs.renameSync(original, renamed);
  fs.writeFileSync(renamed, fs.readFileSync(renamed, 'utf8').replace(/title: .*/, 'title: "User renamed title"'));
  const receiptFile = receipts(world)[0].file;
  const receipt = receipts(world)[0];
  receipt.state = 'pending';
  delete receipt.taskId;
  fs.writeFileSync(receiptFile, JSON.stringify(receipt));
  assert.equal(runInbox(world, ['recover']).status, 0);
  assert.equal(receipts(world)[0].taskId, 'TASK-1');
  assert.ok(fs.readFileSync(renamed, 'utf8').includes('User renamed title'));
  assert.equal(capture(world).status, 0);
  assert.equal(calls(world).filter(call => call.args[1] === 'create').length, 1);
});

test('reconcile never overwrites a user-edited task status', t => {
  const world = makeWorld(t);
  initInbox(world);
  assert.equal(capture(world).status, 0);
  const file = onlyTask(world);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/status: .*/, 'status: "Accepted"'));
  assert.equal(runInbox(world, ['recover']).status, 0);
  assert.equal(capture(world).status, 0);
  assert.ok(fs.readFileSync(file, 'utf8').includes('status: "Accepted"'));
  assert.equal(calls(world).filter(call => call.args[1] === 'create').length, 1);
});

test('an archived task remains deduplicated by its retained receipt and marker', t => {
  const world = makeWorld(t);
  initInbox(world);
  assert.equal(capture(world).status, 0);
  const file = onlyTask(world);
  const archived = path.join(world.inboxDir, 'backlog', 'archive', 'archived-card.md');
  fs.renameSync(file, archived);
  assert.equal(capture(world).status, 0);
  assert.equal(calls(world).filter(call => call.args[1] === 'create').length, 1);
  assert.equal(receipts(world)[0].state, 'committed');
  assert.ok(fs.existsSync(archived));
});

test('a deleted task leaves a committed tombstone and never recreates the candidate', t => {
  const world = makeWorld(t);
  initInbox(world);
  assert.equal(capture(world).status, 0);
  fs.unlinkSync(onlyTask(world));
  assert.equal(capture(world).status, 0);
  assert.equal(calls(world).filter(call => call.args[1] === 'create').length, 1);
  const [receipt] = receipts(world);
  assert.equal(receipt.state, 'committed');
  assert.equal(receipt.taskId, 'TASK-1');
  assert.ok(fs.existsSync(receipt.file));
  assert.equal(fs.readdirSync(path.join(world.inboxDir, 'backlog', 'tasks')).filter(name => name.endsWith('.md')).length, 0);
});

test('a missing source marker blocks an unresolved receipt instead of silently recreating it', t => {
  const world = makeWorld(t);
  initInbox(world);
  assert.equal(capture(world).status, 0);
  const file = onlyTask(world);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/<!-- agents-setup-source:[a-f0-9]{64} -->/, 'marker removed'));
  const [receipt] = receipts(world);
  receipt.state = 'pending';
  delete receipt.taskId;
  fs.writeFileSync(receipt.file, JSON.stringify(receipt));
  assert.equal(runInbox(world, ['recover']).status, 0);
  const [blocked] = receipts(world);
  assert.equal(blocked.state, 'blocked');
  assert.equal(blocked.errorCode, 'SOURCE_MARKER_MISSING');
  assert.equal(capture(world).status, 1);
  assert.equal(calls(world).filter(call => call.args[1] === 'create').length, 1);
});

test('live lock contention fails and stale lock recovery requires force plus a dead PID', async t => {
  const world = makeWorld(t);
  initInbox(world);
  const context = loadInboxContext({configDir: world.configDir, profile: 'work'});
  const lock = path.join(world.inboxDir, '.agents-setup', 'writer.lock');
  fs.writeFileSync(lock, JSON.stringify({pid: process.pid}));
  await assert.rejects(
    withWriterLock(context, {timeoutMs: 0}, () => {}),
    /Writer lock is held/,
  );
  await assert.rejects(
    withWriterLock(context, {force: true, timeoutMs: 0}, () => {}),
    /still running/,
  );
  fs.writeFileSync(lock, JSON.stringify({pid: 999999}));
  const refused = runInbox(world, ['recover']);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /--force/);
  assert.ok(fs.existsSync(lock));
  const recovered = runInbox(world, ['recover', '--force']);
  assert.equal(recovered.status, 0, recovered.stderr);
  assert.equal(fs.existsSync(lock), false);
});

test('two interleaved forced recoverers never unlink the live replacement lock', async t => {
  const world = makeWorld(t);
  initInbox(world);
  const context = loadInboxContext({configDir: world.configDir, profile: 'work'});
  const lock = path.join(context.metadataDir, 'writer.lock');
  const deadPid = 2147483647;
  fs.writeFileSync(lock, JSON.stringify({pid: deadPid}));
  let release;
  const held = new Promise(resolve => { release = resolve; });
  let entered = 0;
  const operation = async () => { entered++; await held; };
  const kill = process.kill;
  let second;
  t.mock.method(process, 'kill', (pid, signal) => {
    if (pid === deadPid && !second) {
      // Schedule the competitor after this recoverer observed the stale PID.
      second = true;
      second = withWriterLock(context, {force: true}, operation).then(() => 'ok', error => error.message);
      const error = Error('dead');
      error.code = 'ESRCH';
      throw error;
    }
    return kill(pid, signal);
  });
  const first = withWriterLock(context, {force: true}, operation).then(() => 'ok', error => error.message);
  await new Promise(resolve => setImmediate(resolve));
  const active = entered;
  const replacementSurvived = fs.existsSync(lock) && JSON.parse(fs.readFileSync(lock, 'utf8')).pid === process.pid;
  release();
  const results = await Promise.all([first, second]);
  assert.equal(active, 1);
  assert.equal(replacementSurvived, true);
  assert.equal(results.filter(result => result === 'ok').length, 1);
});

for (const location of ['README.md', 'notes/copied.md', 'tasks/notes.md']) {
  test(`reconcile ignores copied markers in non-task document ${location}`, t => {
    const world = makeWorld(t);
    initInbox(world);
    assert.equal(capture(world).status, 0);
    const task = onlyTask(world);
    const copied = path.join(world.inboxDir, 'backlog', location);
    fs.mkdirSync(path.dirname(copied), {recursive: true});
    fs.writeFileSync(copied, fs.readFileSync(task, 'utf8').replace(/^title:.*\n/m, '').replace(/^status:.*\n/m, ''));
    fs.unlinkSync(task);
    const [receipt] = receipts(world);
    receipt.state = 'pending';
    delete receipt.taskId;
    fs.writeFileSync(receipt.file, JSON.stringify(receipt));
    assert.equal(runInbox(world, ['recover']).status, 0);
    assert.equal(receipts(world)[0].state, 'blocked');
    assert.equal(receipts(world)[0].errorCode, 'SOURCE_MARKER_MISSING');
  });
}

test('reconcile blocks a matching marker whose task references a different source', t => {
  const world = makeWorld(t);
  initInbox(world);
  assert.equal(capture(world).status, 0);
  const task = onlyTask(world);
  fs.writeFileSync(task, fs.readFileSync(task, 'utf8').replace(/https:\/\/company\.slack\.com[^"\n]+/, 'https://company.slack.com/archives/C123/p9999999999999999'));
  const [receipt] = receipts(world);
  receipt.state = 'pending';
  delete receipt.taskId;
  fs.writeFileSync(receipt.file, JSON.stringify(receipt));
  assert.equal(runInbox(world, ['recover']).status, 0);
  assert.equal(receipts(world)[0].state, 'blocked');
  assert.equal(receipts(world)[0].errorCode, 'SOURCE_REFERENCE_MISMATCH');
});

test('reconcile finds a renamed unresolved task under archive/tasks', t => {
  const world = makeWorld(t);
  initInbox(world);
  assert.equal(capture(world).status, 0);
  const task = onlyTask(world);
  const archived = path.join(world.inboxDir, 'backlog', 'archive', 'tasks', 'user-renamed.md');
  fs.mkdirSync(path.dirname(archived), {recursive: true});
  fs.renameSync(task, archived);
  const [receipt] = receipts(world);
  receipt.state = 'pending';
  delete receipt.taskId;
  fs.writeFileSync(receipt.file, JSON.stringify(receipt));
  assert.equal(runInbox(world, ['recover']).status, 0);
  assert.equal(receipts(world)[0].state, 'committed');
  assert.equal(receipts(world)[0].taskId, 'TASK-1');
});

test('reconcile blocks ambiguous task markers even when one reference matches', t => {
  const world = makeWorld(t);
  initInbox(world);
  assert.equal(capture(world).status, 0);
  const task = onlyTask(world);
  fs.copyFileSync(task, path.join(path.dirname(task), 'duplicate.md'));
  const [receipt] = receipts(world);
  receipt.state = 'pending';
  delete receipt.taskId;
  fs.writeFileSync(receipt.file, JSON.stringify(receipt));
  assert.equal(runInbox(world, ['recover']).status, 0);
  assert.equal(receipts(world)[0].state, 'blocked');
  assert.equal(receipts(world)[0].errorCode, 'DUPLICATE_SOURCE_MARKER');
});

test('reconcile accepts the exact canonical source link retained in the description', t => {
  const world = makeWorld(t);
  initInbox(world);
  assert.equal(capture(world).status, 0);
  const task = onlyTask(world);
  const [receipt] = receipts(world);
  fs.writeFileSync(task, fs.readFileSync(task, 'utf8').replace(/^references:\n  - .*\n/m, '') + `\nSource: ${receipt.source.permalink}\n`);
  receipt.state = 'pending';
  delete receipt.taskId;
  fs.writeFileSync(receipt.file, JSON.stringify(receipt));
  assert.equal(runInbox(world, ['recover']).status, 0);
  assert.equal(receipts(world)[0].state, 'committed');
  assert.equal(receipts(world)[0].taskId, 'TASK-1');
});

function transientBacklog(t, world) {
  const names = ['FAKE_BACKLOG_FAIL_BEFORE_CREATE', 'FAKE_BACKLOG_LOG'];
  const previous = Object.fromEntries(names.map(name => [name, process.env[name]]));
  t.after(() => {
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  });
  process.env.FAKE_BACKLOG_FAIL_BEFORE_CREATE = '1';
  process.env.FAKE_BACKLOG_LOG = path.join(world.root, 'backlog-calls.jsonl');
}

function manualCandidate(world, title = 'Retry transient creation') {
  return {title, origin: 'manual', source: parseManualPermalink(world.config, canonicalUrl)};
}

test('triage rechecks the enabled state before editing with a stale context', async t => {
  const world = makeWorld(t);
  initInbox(world);
  const captured = capture(world);
  assert.equal(captured.status, 0, captured.stderr);
  const context = loadInboxContext({configDir: world.configDir, profile: 'work'});
  const disabled = runInbox(world, ['disable']);
  assert.equal(disabled.status, 0, disabled.stderr);

  await assert.rejects(triageTask(context, {taskId: 'TASK-1', status: 'Accepted'}), /disabled/);
  assert.doesNotMatch(fs.readFileSync(onlyTask(world), 'utf8'), /Accepted/);
});

test('recover rejects an unsupported Backlog version before retrying a create', t => {
  const world = makeWorld(t);
  initInbox(world);
  const failed = capture(world, 'Retry later', {env: {FAKE_BACKLOG_FAIL_BEFORE_CREATE: '1'}});
  assert.equal(failed.status, 0, failed.stderr);
  const [{file, ...receipt}] = receipts(world);
  receipt.nextAttemptAt = '2000-01-01T00:00:00.000Z';
  fs.writeFileSync(file, JSON.stringify(receipt));

  const recovered = runInbox(world, ['recover'], {env: {FAKE_BACKLOG_VERSION: '9.0.0'}});
  assert.equal(recovered.status, 1, recovered.stdout);
  assert.match(recovered.stderr, /1\.57\.4 is required/);
  assert.deepEqual(receipts(world), [{file, ...receipt}]);
  assert.equal(calls(world).filter(call => call.args[1] === 'create').length, 1);
});

test('a transient creation failure stays pending and recover retries only when due', async t => {
  const world = makeWorld(t);
  initInbox(world);
  transientBacklog(t, world);
  const context = loadInboxContext({configDir: world.configDir, profile: 'work'});
  const now = Date.parse('2026-12-07T12:00:00.000Z');
  const pending = await captureCandidate(context, {...manualCandidate(world), capturedAt: new Date(now).toISOString()}, {now: () => now});
  assert.equal(pending.state, 'pending');
  assert.equal(pending.attempts, 1);
  assert.equal(pending.errorCode, 'CREATE_FAILED');
  assert.equal(pending.nextAttemptAt, '2026-12-07T12:00:30.000Z');
  assert.equal(calls(world).filter(call => call.args[1] === 'create').length, 1);

  process.env.FAKE_BACKLOG_FAIL_BEFORE_CREATE = '';
  await reconcileReceipts(context, {now: () => now + 29999});
  assert.equal(receipts(world)[0].state, 'pending');
  assert.equal(calls(world).filter(call => call.args[1] === 'create').length, 1);
  await reconcileReceipts(context, {now: () => now + 30000});
  assert.equal(receipts(world)[0].state, 'committed');
  assert.equal(receipts(world)[0].taskId, 'TASK-1');
  assert.equal(calls(world).filter(call => call.args[1] === 'create').length, 2);
  assert.equal(onlyTask(world) !== '', true);
});

test('creation retries use bounded backoff and block after the fifth failed attempt', async t => {
  const world = makeWorld(t);
  initInbox(world);
  transientBacklog(t, world);
  const context = loadInboxContext({configDir: world.configDir, profile: 'work'});
  const now = Date.parse('2026-12-07T12:00:00.000Z');
  await captureCandidate(context, manualCandidate(world), {now: () => now});
  const delays = [30000, 60000, 120000, 240000];
  let attemptAt = now;
  for (let attempt = 1; attempt <= 5; attempt++) {
    const [receipt] = receipts(world);
    assert.equal(receipt.attempts, attempt);
    if (attempt < 5) {
      assert.equal(receipt.state, 'pending');
      assert.equal(receipt.errorCode, 'CREATE_FAILED');
      assert.equal(Date.parse(receipt.nextAttemptAt) - attemptAt, delays[attempt - 1]);
      attemptAt = Date.parse(receipt.nextAttemptAt);
      await reconcileReceipts(context, {now: () => attemptAt});
    }
  }
  const [blocked] = receipts(world);
  assert.equal(blocked.state, 'blocked');
  assert.equal(blocked.errorCode, 'LAST_ATTEMPT_FAILED');
  assert.equal(Object.hasOwn(blocked, 'nextAttemptAt'), false);
  assert.equal(calls(world).filter(call => call.args[1] === 'create').length, 5);
  await reconcileReceipts(context, {now: () => attemptAt + 900000});
  assert.equal(calls(world).filter(call => call.args[1] === 'create').length, 5);
});

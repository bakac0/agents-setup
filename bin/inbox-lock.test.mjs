import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {loadInboxContext} from './lib/inbox-config.mjs';
import {withControlLock, withControlLockSync} from './lib/inbox-lock.mjs';
import {initInbox, makeWorld} from '../test/fixtures/inbox/helpers.mjs';

test('control lock excludes concurrent operations and releases after completion', async t => {
  const world = makeWorld(t);
  initInbox(world);
  const context = loadInboxContext({configDir: world.configDir, profile: 'work'});
  let release;
  let firstEntered = false;
  const gate = new Promise(resolve => { release = resolve; });
  const first = withControlLock(context, {}, async () => {
    firstEntered = true;
    await gate;
  });
  while (!firstEntered) await Promise.resolve();
  let secondEntered = false;
  const second = withControlLock(context, {}, () => { secondEntered = true; });
  await delay(20);
  assert.equal(secondEntered, false);
  release();
  await Promise.all([first, second]);
  assert.equal(secondEntered, true);
  assert.equal(fs.existsSync(path.join(context.metadataDir, 'control.lock')), false);
});

test('control lock requires explicit recovery of a dead PID and never removes a live lock', async t => {
  const world = makeWorld(t);
  initInbox(world);
  const context = loadInboxContext({configDir: world.configDir, profile: 'work'});
  const lock = path.join(context.metadataDir, 'control.lock');
  fs.writeFileSync(lock, JSON.stringify({pid: process.pid}));
  await assert.rejects(withControlLock(context, {timeoutMs: 0}, () => {}), /Control lock is held/);
  await assert.rejects(withControlLock(context, {force: true, timeoutMs: 0}, () => {}), /still running/);
  fs.writeFileSync(lock, JSON.stringify({pid: 2147483647}));
  await assert.rejects(withControlLock(context, {timeoutMs: 0}, () => {}), /--force/);
  await withControlLock(context, {force: true}, () => {});
  assert.equal(fs.existsSync(lock), false);
  fs.writeFileSync(lock, '{');
  await assert.rejects(withControlLock(context, {}, () => {}), /unreadable/);
  assert.throws(() => withControlLockSync(context, {}, () => {}), /unreadable/);
  assert.equal(fs.readFileSync(lock, 'utf8'), '{');
});

for (const [name, acquire] of [['async', withControlLock], ['sync', withControlLockSync]]) {
  test(`${name} control lock retries when the owner releases between collision and PID read`, async t => {
    const world = makeWorld(t);
    const context = loadInboxContext({configDir: world.configDir, profile: 'work'});
    fs.mkdirSync(context.metadataDir, {recursive: true});
    const lock = path.join(context.metadataDir, 'control.lock');
    fs.writeFileSync(lock, JSON.stringify({pid: process.pid}));
    const link = fs.linkSync;
    t.mock.method(fs, 'linkSync', (from, to) => {
      try { return link(from, to); }
      catch (error) {
        if (to === lock && error.code === 'EEXIST') fs.unlinkSync(lock);
        throw error;
      }
    });
    const result = await acquire(context, {retryMs: 0}, () => {
      assert.equal(JSON.parse(fs.readFileSync(lock, 'utf8')).pid, process.pid);
      return 'completed';
    });
    assert.equal(result, 'completed');
    assert.equal(fs.existsSync(lock), false);
  });
}

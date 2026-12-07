import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {loadInboxContext} from './lib/inbox-config.mjs';
import {captureCandidate, parseManualPermalink, withWriterLock} from './lib/inbox-store.mjs';
import {recordBlockedCandidate} from './lib/slack-intake.mjs';
import {runListener} from './lib/slack-socket.mjs';
import {initInbox, makeWorld, receipts, runInbox, taskFiles} from '../test/fixtures/inbox/helpers.mjs';
import {permalink, reactionEnvelope, threadPermalink, threadTimestamp, timestamp} from '../test/fixtures/slack/helpers.mjs';

const botToken = 'xoxb-fixture-only';
const appToken = 'xapp-fixture-only';

function response(body, {status = 200, headers = {}} = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {get: name => headers[name.toLowerCase()] ?? null},
    json: async () => body,
  };
}

function fakeClock() {
  const delays = [];
  const intervals = [];
  return {
    delays,
    intervals,
    now: () => Date.parse('2026-12-07T12:00:00.000Z'),
    setTimeout(callback, milliseconds) {
      delays.push(milliseconds);
      const timer = {callback};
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

function fakeSockets(controller, {onOpen} = {}) {
  const sockets = [];
  class Socket {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.sent = [];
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
      onOpen?.(this, controller);
    }
    message(envelope) { this.emit('message', {data: JSON.stringify(envelope)}); }
    send(value) { this.sent.push(value); }
    close() {
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.emit('close');
    }
  }
  return {sockets, factory: url => new Socket(url)};
}

async function eventually(condition, message = 'condition') {
  for (let index = 0; index < 100; index++) {
    if (condition()) return;
    await Promise.resolve();
  }
  assert.fail(`Timed out waiting for ${message}`);
}

function contextFor(world) {
  return loadInboxContext({configDir: world.configDir, profile: 'work'});
}

function listener(context, dependencies) {
  return runListener(context, {
    env: {AGENT_STACK_SLACK_BOT_TOKEN: botToken, AGENT_STACK_SLACK_APP_TOKEN: appToken},
    clock: fakeClock(),
    logger: () => {},
    ...dependencies,
  });
}

function status(world) {
  return JSON.parse(fs.readFileSync(path.join(world.inboxDir, '.agents-setup', 'status.json'), 'utf8'));
}

test('listen CLI refuses missing tokens and home before inbox writes or network', t => {
  const work = makeWorld(t);
  const missing = runInbox(work, ['listen']);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /AGENT_STACK_SLACK_BOT_TOKEN/);
  assert.match(missing.stderr, /AGENT_STACK_SLACK_APP_TOKEN/);
  assert.equal(fs.existsSync(work.inboxDir), false);
  const home = makeWorld(t, {profile: 'home'});
  const refused = runInbox(home, ['listen'], {env: {
    AGENT_STACK_SLACK_BOT_TOKEN: botToken,
    AGENT_STACK_SLACK_APP_TOKEN: appToken,
  }});
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /work profile/);
  assert.equal(fs.existsSync(home.inboxDir), false);
});

test('Socket Mode uses injected transports and persists before acknowledging', async t => {
  const world = makeWorld(t);
  const context = contextFor(world);
  const controller = new AbortController();
  const clock = fakeClock();
  const {sockets, factory} = fakeSockets(controller);
  const fetchCalls = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let captureStarted = false;
  const done = listener(context, {
    signal: controller.signal,
    clock,
    webSocketFactory: factory,
    fetch: async (url, options) => {
      fetchCalls.push({url, options});
      if (url.endsWith('/apps.connections.open')) return response({ok: true, url: 'wss://fixture.invalid/socket'});
      if (url.endsWith('/reactions.get')) return response({ok: true, type: 'message', channel: 'C123', message: {type: 'message', ts: timestamp, text: 'Socket request'}});
      if (url.endsWith('/chat.getPermalink')) return response({ok: true, channel: 'C123', permalink});
      throw Error('unexpected URL');
    },
    capture: async (active, candidate) => {
      captureStarted = true;
      assert.equal(candidate.title, 'Socket request');
      await gate;
      return {state: 'committed', capturedAt: '2026-12-07T12:00:00.000Z'};
    },
  });
  await eventually(() => sockets.length === 1, 'socket');
  sockets[0].message(reactionEnvelope());
  await eventually(() => captureStarted, 'capture');
  assert.deepEqual(sockets[0].sent, []);
  release();
  await eventually(() => sockets[0].sent.length === 1, 'acknowledgement');
  assert.equal(sockets[0].sent[0], JSON.stringify({envelope_id: 'envelope-reaction-1'}));
  assert.equal(fetchCalls.length, 3);
  assert.equal(fetchCalls[0].options.headers.Authorization, `Bearer ${appToken}`);
  assert.equal(fetchCalls[1].options.headers.Authorization, `Bearer ${botToken}`);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(fetchCalls[1].options.body)), {channel: 'C123', timestamp, full: 'true'});
  assert.deepEqual(Object.fromEntries(new URLSearchParams(fetchCalls[2].options.body)), {channel: 'C123', message_ts: timestamp});
  assert.equal(clock.intervals[0].milliseconds, 1000);
  controller.abort();
  await done;
  const value = status(world);
  assert.equal(value.pid, process.pid);
  assert.equal(value.connection, 'stopped');
  assert.equal(value.generation, context.config.generation);
  assert.equal(value.pending, 0);
  assert.equal(value.lastCapture, '2026-12-07T12:00:00.000Z');
  assert.equal(value.lastErrorCode, null);
  assert.ok(value.heartbeat);
});

test('an irrelevant envelope is acknowledged without capture or bot-token API reads', async t => {
  const world = makeWorld(t);
  const controller = new AbortController();
  const {sockets, factory} = fakeSockets(controller);
  let botReads = 0;
  const done = listener(contextFor(world), {
    signal: controller.signal,
    webSocketFactory: factory,
    fetch: async url => {
      if (url.endsWith('/apps.connections.open')) return response({ok: true, url: 'wss://fixture.invalid/socket'});
      botReads++;
      throw Error('must not read');
    },
    capture: async () => assert.fail('must not capture'),
  });
  await eventually(() => sockets.length === 1, 'socket');
  const envelope = reactionEnvelope();
  envelope.payload.event.user = 'U999';
  sockets[0].message(envelope);
  await eventually(() => sockets[0].sent.length === 1, 'irrelevant acknowledgement');
  assert.equal(sockets[0].sent[0], JSON.stringify({envelope_id: envelope.envelope_id}));
  assert.equal(botReads, 0);
  controller.abort();
  await done;
});

for (const outcome of ['capture', 'blocked']) {
  for (const change of ['disabled', 'profile', 'deployedProfile', 'generation']) {
    test(`${outcome} waiting for a writer lock aborts after ${change} revocation`, async t => {
      const world = makeWorld(t);
      initInbox(world);
      const original = contextFor(world);
      let current = original;
      const controller = new AbortController();
      const clock = fakeClock();
      const {sockets, factory} = fakeSockets(controller);
      let release;
      const held = withWriterLock(original, {}, () => new Promise(resolve => { release = resolve; }));
      let waiting = false;
      const mutation = real => (context, candidate, options) => {
        waiting = true;
        return real(context, candidate, options);
      };
      const done = listener(original, {
        signal: controller.signal,
        clock,
        loadContext: () => current,
        webSocketFactory: factory,
        capture: mutation(captureCandidate),
        block: mutation(recordBlockedCandidate),
        fetch: async url => {
          if (url.endsWith('/apps.connections.open')) return response({ok: true, url: 'wss://fixture.invalid/socket'});
          if (outcome === 'blocked') return response({ok: false, error: 'missing_scope'});
          if (url.endsWith('/reactions.get')) return response({ok: true, message: {ts: timestamp, text: 'Revoked request'}});
          return response({ok: true, permalink});
        },
      });
      await eventually(() => sockets.length === 1, 'socket');
      sockets[0].message(reactionEnvelope());
      await eventually(() => waiting, 'contended mutation');
      if (change === 'disabled') current = {...original, config: {...original.config, enabled: false}};
      if (change === 'profile') current = {...original, profile: 'home'};
      if (change === 'deployedProfile') current = {...original, deployedProfile: 'home'};
      if (change === 'generation') current = {...original, config: {...original.config, generation: '8f4b1ee4-2b35-4f1f-a5f8-6e8cdcb32127'}};
      clock.intervals[0].callback();
      release();
      await held;
      await done;
      assert.deepEqual(receipts(world), []);
      assert.deepEqual(taskFiles(world), []);
      assert.deepEqual(sockets[0].sent, []);
      controller.abort();
    });
  }
}

test('an irrelevant envelope bypasses an accepted event awaiting a network read', async t => {
  const world = makeWorld(t);
  const controller = new AbortController();
  const {sockets, factory} = fakeSockets(controller);
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  let reading = false;
  const done = listener(contextFor(world), {
    signal: controller.signal,
    webSocketFactory: factory,
    fetch: async url => {
      if (url.endsWith('/apps.connections.open')) return response({ok: true, url: 'wss://fixture.invalid/socket'});
      if (url.endsWith('/reactions.get')) {
        reading = true;
        await pending;
        return response({ok: true, message: {ts: timestamp, text: 'Pending request'}});
      }
      return response({ok: true, permalink});
    },
    capture: async () => ({state: 'committed'}),
  });
  t.after(async () => { controller.abort(); release(); await done; });
  await eventually(() => sockets.length === 1, 'socket');
  sockets[0].message(reactionEnvelope());
  await eventually(() => reading, 'unresolved accepted read');
  const irrelevant = reactionEnvelope();
  irrelevant.envelope_id = 'irrelevant-behind-accepted';
  irrelevant.payload.event.user = 'U999';
  sockets[0].message(irrelevant);
  await eventually(() => sockets[0].sent.length === 1, 'irrelevant acknowledgement during pending read');
  assert.deepEqual(sockets[0].sent, [JSON.stringify({envelope_id: 'irrelevant-behind-accepted'})]);
});

test('reconnect uses bounded exponential backoff', async t => {
  const world = makeWorld(t);
  const controller = new AbortController();
  const clock = fakeClock();
  let attempts = 0;
  const {factory} = fakeSockets(controller, {onOpen: () => controller.abort()});
  const done = listener(contextFor(world), {
    signal: controller.signal,
    clock,
    webSocketFactory: factory,
    fetch: async () => {
      attempts++;
      if (attempts === 1) return response({}, {status: 500});
      if (attempts === 2) throw Error('offline fixture');
      return response({ok: true, url: 'wss://fixture.invalid/socket'});
    },
  });
  await done;
  assert.deepEqual(clock.delays, [1000, 2000]);
});

test('apps.connections.open respects Retry-After before reconnecting', async t => {
  const world = makeWorld(t);
  const controller = new AbortController();
  const clock = fakeClock();
  let attempts = 0;
  const {factory} = fakeSockets(controller, {onOpen: () => controller.abort()});
  const done = listener(contextFor(world), {
    signal: controller.signal,
    clock,
    webSocketFactory: factory,
    fetch: async () => {
      attempts++;
      if (attempts === 1) return response({}, {status: 429, headers: {'retry-after': '7'}});
      return response({ok: true, url: 'wss://fixture.invalid/socket'});
    },
  });
  await done;
  assert.deepEqual(clock.delays, [7000]);
});

for (const change of ['disabled', 'home', 'generation']) {
  test(`heartbeat ${change} change closes the socket and stops capture`, async t => {
    const world = makeWorld(t);
    const original = contextFor(world);
    let current = original;
    const controller = new AbortController();
    const clock = fakeClock();
    const {sockets, factory} = fakeSockets(controller);
    let captures = 0;
    const done = listener(original, {
      signal: controller.signal,
      clock,
      loadContext: () => current,
      webSocketFactory: factory,
      fetch: async () => response({ok: true, url: 'wss://fixture.invalid/socket'}),
      capture: async () => { captures++; return {state: 'committed'}; },
    });
    await eventually(() => sockets.length === 1, 'socket');
    if (change === 'disabled') current = {...original, config: {...original.config, enabled: false}};
    if (change === 'home') current = {...original, deployedProfile: 'home'};
    if (change === 'generation') current = {...original, config: {...original.config, generation: '8f4b1ee4-2b35-4f1f-a5f8-6e8cdcb32127'}};
    clock.intervals[0].callback();
    await done;
    assert.equal(sockets[0].readyState, 3);
    sockets[0].message(reactionEnvelope());
    await Promise.resolve();
    assert.equal(captures, 0);
    assert.equal(status(world).connection, 'stopped');
    controller.abort();
  });
}

test('status and logs redact message text, tokens and upstream diagnostics', async t => {
  const world = makeWorld(t);
  const controller = new AbortController();
  const {sockets, factory} = fakeSockets(controller);
  const logs = [];
  const secretText = 'private request title';
  const done = listener(contextFor(world), {
    signal: controller.signal,
    webSocketFactory: factory,
    logger: line => logs.push(line),
    fetch: async url => {
      if (url.endsWith('/apps.connections.open')) return response({ok: true, url: 'wss://fixture.invalid/socket'});
      if (url.endsWith('/reactions.get')) return response({ok: true, type: 'message', channel: 'C123', message: {type: 'message', ts: timestamp, text: secretText}});
      return response({ok: true, channel: 'C123', permalink});
    },
    capture: async () => { throw Error(`upstream leaked ${secretText} ${botToken} ${appToken}`); },
  });
  await eventually(() => sockets.length === 1, 'socket');
  sockets[0].message(reactionEnvelope());
  await eventually(() => fs.existsSync(path.join(world.inboxDir, '.agents-setup', 'status.json')) && status(world).lastErrorCode === 'PERSISTENCE_FAILED', 'sanitized failure');
  assert.deepEqual(sockets[0].sent, []);
  controller.abort();
  await done;
  const exposed = `${logs.join('\n')}\n${fs.readFileSync(path.join(world.inboxDir, '.agents-setup', 'status.json'), 'utf8')}`;
  assert.equal(exposed.includes(secretText), false);
  assert.equal(exposed.includes(botToken), false);
  assert.equal(exposed.includes(appToken), false);
  assert.equal(exposed.includes('upstream leaked'), false);
});

test('manual resolve verifies the exact accessible message and returns its canonical permalink', async t => {
  const {resolveManualSource} = await import('./lib/slack-socket.mjs');
  const world = makeWorld(t);
  const context = contextFor(world);
  const calls = [];
  const resolved = await resolveManualSource(context, parseManualPermalink(context.config, permalink), {
    env: {AGENT_STACK_SLACK_BOT_TOKEN: botToken},
    fetch: async (url, options) => {
      calls.push({url, options});
      if (url.endsWith('/reactions.get')) return response({ok: true, type: 'message', channel: 'C123', message: {type: 'message', ts: timestamp, text: 'Accessible selected message'}});
      if (url.endsWith('/chat.getPermalink')) return response({ok: true, channel: 'C123', permalink: threadPermalink});
      throw Error('unexpected URL');
    },
  });
  assert.equal(resolved.permalink, threadPermalink);
  assert.equal(resolved.ts, timestamp);
  assert.equal(resolved.thread_ts, threadTimestamp);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(calls[0].options.body)), {channel: 'C123', timestamp, full: 'true'});
  assert.deepEqual(Object.fromEntries(new URLSearchParams(calls[1].options.body)), {channel: 'C123', message_ts: timestamp});
  assert.equal(calls[0].options.headers.Authorization, `Bearer ${botToken}`);
});

test('listener drains due receipts on start, reconnect and a periodic clock tick', async t => {
  const world = makeWorld(t);
  initInbox(world);
  const context = contextFor(world);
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
  const now = Date.parse('2026-12-07T12:00:00.000Z');
  for (let index = 0; index < 3; index++) {
    const url = `https://company.slack.com/archives/C123/p${1765123456789012 + index}`;
    await captureCandidate(context, {title: `Pending ${index}`, source: parseManualPermalink(context.config, url)}, {now: () => now});
  }
  for (const receipt of receipts(world)) {
    const index = Number(receipt.source.ts.slice(-6)) - 789012;
    const offset = index * 60000;
    receipt.nextAttemptAt = new Date(now + offset).toISOString();
    fs.writeFileSync(receipt.file, JSON.stringify(receipt));
  }
  process.env.FAKE_BACKLOG_FAIL_BEFORE_CREATE = '';

  let nowValue = now;
  const clock = fakeClock();
  clock.now = () => nowValue;
  const controller = new AbortController();
  const {sockets, factory} = fakeSockets(controller);
  const done = listener(context, {signal: controller.signal, clock, webSocketFactory: factory, fetch: async () => response({ok: true, url: 'wss://fixture.invalid/socket'})});
  t.after(async () => { controller.abort(); await done; });
  await eventually(() => sockets.length === 1 && taskFiles(world).length === 1, 'start recovery');
  assert.equal(receipts(world).filter(receipt => receipt.state === 'committed').length, 1);

  nowValue = now + 60000;
  sockets[0].close();
  await eventually(() => sockets.length === 2 && taskFiles(world).length === 2, 'reconnect recovery');
  assert.equal(receipts(world).filter(receipt => receipt.state === 'committed').length, 2);

  nowValue = now + 120000;
  const recoveryTick = clock.intervals.find(timer => timer.milliseconds === 30000);
  assert.ok(recoveryTick, '30-second recovery tick');
  recoveryTick.callback();
  await eventually(() => taskFiles(world).length === 3, 'periodic recovery');
  assert.equal(receipts(world).filter(receipt => receipt.state === 'committed').length, 3);
  controller.abort();
  await done;
});

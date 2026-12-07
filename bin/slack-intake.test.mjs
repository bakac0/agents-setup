import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import {loadInboxContext} from './lib/inbox-config.mjs';
import {processSlackEnvelope} from './lib/slack-intake.mjs';
import {calls, initInbox, makeWorld, receipts, runInbox, taskFiles} from '../test/fixtures/inbox/helpers.mjs';
import {
  botEnvelope,
  botSource,
  permalink,
  reactionEnvelope,
  successfulBotApi,
  successfulReactionApi,
  threadPermalink,
  threadTimestamp,
  timestamp,
} from '../test/fixtures/slack/helpers.mjs';

function contextFor(world) {
  return loadInboxContext({configDir: world.configDir, profile: 'work'});
}

function committed(capturedAt = '2026-12-07T12:00:00.000Z') {
  return {state: 'committed', capturedAt};
}

test('root-only workspace IDs never authorize capture', async t => {
  const envelope = reactionEnvelope();
  envelope.team_id = 'T123';
  delete envelope.payload.team_id;
  const outcome = await processSlackEnvelope(contextFor(makeWorld(t)), envelope, {
    api: {call: successfulReactionApi([])},
    capture: async () => assert.fail('root-only workspace must not capture'),
  });
  assert.deepEqual(outcome, {ack: true, kind: 'irrelevant'});
});

test('owner reaction captures the exact selected message after durable persistence', async t => {
  const world = makeWorld(t);
  const apiCalls = [];
  const candidates = [];
  const outcome = await processSlackEnvelope(contextFor(world), reactionEnvelope(), {
    api: {call: successfulReactionApi(apiCalls)},
    capture: async (context, candidate) => { candidates.push(candidate); return committed(); },
    now: () => new Date('2026-12-07T12:00:00.000Z'),
  });
  assert.equal(outcome.ack, true);
  assert.equal(outcome.kind, 'captured');
  assert.deepEqual(apiCalls, [
    {method: 'reactions.get', params: {channel: 'C123', timestamp, full: true}},
    {method: 'chat.getPermalink', params: {channel: 'C123', message_ts: timestamp}},
  ]);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].title, 'Review the export request');
  assert.equal(candidates[0].origin, 'reaction');
  assert.equal(candidates[0].capturedAt, '2026-12-07T12:00:00.000Z');
  assert.deepEqual(candidates[0].source, {workspaceId: 'T123', channel: 'C123', ts: timestamp, permalink});
});

test('another user reaction is acknowledged as irrelevant without Slack reads', async t => {
  const envelope = reactionEnvelope();
  envelope.payload.event.user = 'U999';
  let reads = 0;
  const outcome = await processSlackEnvelope(contextFor(makeWorld(t)), envelope, {
    api: {call: async () => { reads++; throw Error('must not read'); }},
  });
  assert.deepEqual(outcome, {ack: true, kind: 'irrelevant'});
  assert.equal(reads, 0);
});

test('a thread reply retains its exact reply timestamp and canonical thread permalink', async t => {
  const candidates = [];
  const apiCalls = [];
  await processSlackEnvelope(contextFor(makeWorld(t)), reactionEnvelope(), {
    api: {call: successfulReactionApi(apiCalls, {url: threadPermalink})},
    capture: async (context, candidate) => { candidates.push(candidate); return committed(); },
  });
  assert.deepEqual(candidates[0].source, {
    workspaceId: 'T123',
    channel: 'C123',
    ts: timestamp,
    thread_ts: threadTimestamp,
    permalink: threadPermalink,
  });
});

test('a missing item_user does not reject an owner reaction', async t => {
  const envelope = reactionEnvelope();
  delete envelope.payload.event.item_user;
  let captured = false;
  const outcome = await processSlackEnvelope(contextFor(makeWorld(t)), envelope, {
    api: {call: successfulReactionApi([])},
    capture: async () => { captured = true; return committed(); },
  });
  assert.equal(captured, true);
  assert.equal(outcome.kind, 'captured');
});

test('an approved bot assignment captures structured fields without retaining raw event text', async t => {
  const world = makeWorld(t, {config: {botSources: [botSource]}});
  const candidates = [];
  const outcome = await processSlackEnvelope(contextFor(world), botEnvelope(), {
    api: {call: successfulBotApi([])},
    capture: async (context, candidate) => { candidates.push(candidate); return committed(); },
  });
  assert.equal(outcome.kind, 'captured');
  assert.deepEqual(candidates, [{
    title: 'Fix export',
    issue: 'ABC-123',
    origin: 'bot:assignment-v1',
    capturedAt: candidates[0].capturedAt,
    source: {workspaceId: 'T123', channel: 'C123', ts: timestamp, permalink},
  }]);
  assert.equal(Object.hasOwn(candidates[0], 'event'), false);
  assert.equal(Object.hasOwn(candidates[0], 'text'), false);
});

test('an approved bot assigning another employee is ignored', async t => {
  const world = makeWorld(t, {config: {botSources: [botSource]}});
  const envelope = botEnvelope();
  envelope.payload.event.text = 'ASSIGNMENT v1 | assignee=employee-99 | issue=ABC-123 | title=Fix export';
  let reads = 0;
  const outcome = await processSlackEnvelope(contextFor(world), envelope, {
    api: {call: async () => { reads++; }},
  });
  assert.equal(outcome.kind, 'irrelevant');
  assert.equal(reads, 0);
});

test('self and unapproved-channel events are ignored even when their text matches', async t => {
  const world = makeWorld(t, {config: {botSources: [{...botSource, channel: 'C999'}]}});
  const self = botEnvelope();
  self.payload.event.user = 'U123';
  const wrongChannel = botEnvelope();
  wrongChannel.payload.event.channel = 'C999';
  const wrongReactionChannel = reactionEnvelope();
  wrongReactionChannel.payload.event.item.channel = 'C999';
  for (const envelope of [self, wrongChannel, wrongReactionChannel]) {
    const outcome = await processSlackEnvelope(contextFor(world), envelope, {
      api: {call: async () => { throw Error('must not read'); }},
    });
    assert.equal(outcome.kind, 'irrelevant');
  }
});

test('irrelevant events are acknowledged immediately and persistence failure prevents acknowledgement', async t => {
  const context = contextFor(makeWorld(t));
  const removed = reactionEnvelope();
  removed.payload.event.type = 'reaction_removed';
  assert.deepEqual(await processSlackEnvelope(context, removed), {ack: true, kind: 'irrelevant'});
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let settled = false;
  const pending = processSlackEnvelope(context, reactionEnvelope(), {
    api: {call: successfulReactionApi([])},
    capture: async () => { await gate; return committed(); },
  }).then(value => { settled = true; return value; });
  for (let index = 0; index < 10; index++) await Promise.resolve();
  assert.equal(settled, false);
  release();
  assert.equal((await pending).ack, true);
  await assert.rejects(processSlackEnvelope(context, reactionEnvelope(), {
    api: {call: successfulReactionApi([])},
    capture: async () => { throw Error('durable write failed'); },
  }), /durable write failed/);
});

test('bot-then-reaction, remove/re-add and replay create at most one candidate', async t => {
  const world = makeWorld(t, {config: {botSources: [botSource]}});
  initInbox(world);
  const previousLog = process.env.FAKE_BACKLOG_LOG;
  process.env.FAKE_BACKLOG_LOG = path.join(world.root, 'backlog-calls.jsonl');
  t.after(() => {
    if (previousLog === undefined) delete process.env.FAKE_BACKLOG_LOG;
    else process.env.FAKE_BACKLOG_LOG = previousLog;
  });
  const context = contextFor(world);
  const bot = botEnvelope();
  await processSlackEnvelope(context, bot, {api: {call: successfulBotApi([])}});
  const removed = reactionEnvelope();
  removed.payload.event.type = 'reaction_removed';
  await processSlackEnvelope(context, removed);
  const reaction = reactionEnvelope();
  await processSlackEnvelope(context, reaction, {api: {call: successfulReactionApi([], {text: 'Must not replace bot title'})}});
  await processSlackEnvelope(context, reaction, {api: {call: successfulReactionApi([])}});
  assert.equal(receipts(world).length, 1);
  assert.equal(taskFiles(world).length, 1);
  assert.equal(calls(world).filter(call => call.args[1] === 'create').length, 1);
  assert.equal(receipts(world)[0].title, 'Fix export');
  assert.equal(receipts(world)[0].issue, 'ABC-123');
  assert.equal(receipts(world)[0].origin, 'bot:assignment-v1');
});

test('a denied Slack replay preserves a pending create and its retry schedule', async t => {
  const world = makeWorld(t);
  initInbox(world);
  const seeded = runInbox(world, ['capture', '--url', permalink, '--title', 'Retry later'], {
    env: {FAKE_BACKLOG_FAIL_BEFORE_CREATE: '1'},
  });
  assert.equal(seeded.status, 0, seeded.stderr);
  const before = receipts(world);
  assert.equal(before[0].state, 'pending');
  assert.ok(before[0].nextAttemptAt);

  const outcome = await processSlackEnvelope(contextFor(world), reactionEnvelope(), {
    api: {call: async () => ({ok: false, error: 'message_not_found'})},
  });
  assert.equal(outcome.ack, true);
  assert.deepEqual(receipts(world), before);
});

test('a denied API read creates a sanitized blocked receipt and no fabricated task', async t => {
  const world = makeWorld(t);
  initInbox(world);
  const outcome = await processSlackEnvelope(contextFor(world), reactionEnvelope(), {
    api: {call: async method => method === 'reactions.get' ? {ok: false, error: 'missing_scope'} : assert.fail('no permalink read')},
  });
  assert.equal(outcome.ack, true);
  assert.equal(outcome.kind, 'blocked');
  const [receipt] = receipts(world);
  assert.equal(receipt.state, 'blocked');
  assert.equal(receipt.errorCode, 'MISSING_SCOPE');
  assert.equal(receipt.title, null);
  assert.equal(receipt.source.ts, timestamp);
  assert.equal(Object.hasOwn(receipt.source, 'permalink'), false);
  assert.equal(taskFiles(world).length, 0);
  assert.equal(calls(world).filter(call => call.args[1] === 'create').length, 0);
  const duplicate = runInbox(world, ['capture', '--url', permalink, '--title', 'Must not replace blocked receipt']);
  assert.equal(duplicate.status, 1);
  assert.equal(taskFiles(world).length, 0);
});

test('a changed permalink is blocked instead of linking the wrong reply', async t => {
  const blocked = [];
  const outcome = await processSlackEnvelope(contextFor(makeWorld(t)), reactionEnvelope(), {
    api: {call: successfulReactionApi([], {url: 'https://company.slack.com/archives/C123/p1765123000000100?thread_ts=1765123000.000100&cid=C123'})},
    block: async (context, value) => { blocked.push(value); return {state: 'blocked', ...value}; },
  });
  assert.equal(outcome.kind, 'blocked');
  assert.equal(blocked[0].errorCode, 'MESSAGE_CHANGED');
});

import assert from 'node:assert/strict';
import {test} from 'node:test';
import {activity} from './lib/activity.mjs';

const lead = {id: 'bot-1', name: 'TechLead'};
const item = (number, status, extra) => ({number, status, title: 'Задача ' + number, lastActivityAt: number, ...extra});
const pr = extra => ({kind: 'pr', pr: {shown: true, number: 12, state: 'open', ...extra}});
const load = items => activity(args => args[1] === 'list' ? {bots: [lead]} : {items});

test('activity reads local Items only and returns the owner question with its choices as plain text', async () => {
  const {signal} = new AbortController();
  const calls = [];
  const text = 'Какой формат?\n   - CSV (recommended)\n   - JSON';
  const result = await activity((args, passed) => {
    assert.equal(passed, signal);
    calls.push(args);
    if (args[1] === 'list') return {bots: [lead, {id: 'remote', server: {name: 'server'}}]};
    return {botId: lead.id, items: [item(7, 'needs_you', {
      question: {text, images: [{path: 'private'}]}, links: [pr({checks: 'failure'})],
    })]};
  }, signal);
  assert.deepEqual(calls, [['bot', 'list'], ['bot', 'item', 'list', '--bot', lead.id, '--all', '--limit', '100']]);
  assert.deepEqual(result, {items: [{
    id: 7, title: 'Задача 7', owner: 'TechLead', lastActivityAt: 7,
    status: 'needs-you', rawStatus: 'needs_you', detail: text, workers: [],
  }], warning: null});
});

test('activity separates confirmed PR signals from normal waits, closed work, drafts and unavailable state', async () => {
  const review = pr({review: 'REVIEW_REQUIRED'});
  const {items, warning} = await load([
    item(1, 'in_progress', {title: 'Blocked? Review?', links: [pr({shown: false, checks: 'failure'})]}),
    item(2, 'waiting', {wait: {text: 'Сборка'}}),
    item(3, 'in_progress', {links: [review]}),
    item(4, 'waiting', {links: [review, pr({checks: 'failure'})]}),
    item(5, 'in_progress', {links: [pr({review: 'CHANGES_REQUESTED'})]}),
    item(6, 'done', {links: [review]}),
    item(7, 'canceled', {links: [review]}),
    item(8, 'planned'),
    item(9, 'needs_you', {snoozedUntil: Date.now() + 60_000}),
    item(10, 'in_progress', {links: [pr({review: 'REVIEW_REQUIRED', state: 'draft'}), pr({state: 'merged', checks: 'failure'})]}),
    item(11, 'unrecognized'),
  ]);
  assert.equal(warning, null);
  assert.deepEqual(items.map(i => i.id), [11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
  assert.deepEqual(items.map(i => i.status), [
    'other', 'running', 'other', 'other', 'other', 'completed', 'blocked', 'blocked', 'review', 'waiting', 'running',
  ]);
  assert.equal(items.find(i => i.id === 2).detail, 'Сборка');
  assert.match(items.find(i => i.id === 4).detail, /#12.*провер/i);
});

test('worker follow-ups count once and worker results never mark an Item complete', async () => {
  const worker = {kind: 'dispatch', ref: 'a', latest: 'b', agent: 'codex', state: 'completed',
    title: 'API', report: {subject: 'Tests passed', body: 'private'}};
  const {items: [row]} = await load([item(8, 'in_progress', {
    links: [worker, {...worker, ref: 'b', latest: null}, {kind: 'file', ref: 'private'}],
  })]);
  assert.deepEqual(row.workers, [{id: 'b', title: 'API', agent: 'codex', state: 'completed'}]);
  assert.equal(row.status, 'running');
  assert.doesNotMatch(JSON.stringify(row), /private/);
  const {items: [done]} = await load([item(8, 'done', {links: [worker]})]);
  assert.match(done.detail, /Tests passed/);
  assert.doesNotMatch(JSON.stringify(done), /private/);
});

test('when history overflows, open Items are read separately without duplicates or silent gaps', async () => {
  const first = item(8, 'in_progress');
  const result = await activity(args => {
    if (args[1] === 'list') return {bots: [lead]};
    if (args.includes('--all')) return {items: [item(9, 'done'), first], nextCursor: 'older'};
    return {items: [first, item(1, 'needs_you')]};
  });
  assert.deepEqual(result.items.map(i => i.id), [9, 8, 1]);
  assert.ok(result.warning);
});

test('activity distinguishes empty, unavailable and partial data and rejects CLI flags as ids', async () => {
  assert.deepEqual(await activity(() => ({bots: []})), {items: [], warning: null});
  await assert.rejects(activity(() => ({})), /бот/);
  const calls = [];
  const result = await activity(args => {
    if (args[1] === 'list') return {bots: [lead, {id: '--help'}, {id: 'bot-2', name: 'Ops'}]};
    calls.push(args[4]);
    if (args[4] === 'bot-2') throw Error('private');
    return {items: [item(2, 'done'), null]};
  });
  assert.deepEqual(calls, ['bot-1', 'bot-2']);
  assert.equal(result.items.length, 1);
  assert.match(result.warning, /Ops/);
  assert.doesNotMatch(result.warning, /private/);
});

test('aborting a read does not become an empty activity response', async () => {
  const controller = new AbortController();
  await assert.rejects(activity(args => {
    if (args[1] === 'list') return {bots: [lead]};
    controller.abort();
    throw Error('CLI closed');
  }, controller.signal), {name: 'AbortError'});
});

test('activity fits Orca panel limits, retaining user questions before history', async () => {
  const links = Array.from({length: 150}, (_, i) => ({kind: 'dispatch', ref: String(i), title: 'Проверка', state: 'completed'}));
  const result = await load([item(1, 'needs_you'), ...Array.from({length: 99}, (_, i) => item(i + 2, 'done', {links}))]);
  assert.equal(result.items.at(-1).id, 1);
  assert.ok(result.items.length > 1 && result.items.length < 100);
  assert.ok(Buffer.byteLength(JSON.stringify(result)) < 1024 * 1024);
  assert.ok(result.warning);
});

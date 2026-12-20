import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {resolveRoutes} from './lib/orca.mjs';
import {launch, prepare} from './swarm.mjs';

const home = resolveRoutes('home');
const work = resolveRoutes('work');
const example = fileURLToPath(new URL('../docs/swarm.example.json', import.meta.url));
const plan = () => JSON.parse(fs.readFileSync(example, 'utf8'));
const temp = t => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'wave test '));
  t.after(() => fs.rmSync(parent, {recursive: true, force: true}));
  return path.join(parent, 'plan.json.receipts');
};

test('preview is offline, leaves no receipts, and pins each fresh worktree to one Item and SHA', t => {
  const file = path.join(path.dirname(temp(t)), 'plan.json');
  fs.copyFileSync(example, file);
  const cli = fileURLToPath(new URL('./swarm.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [cli, '--profile', 'work', '--plan', file],
    {encoding: 'utf8', env: {...process.env, ORCA_CLI_COMMAND: 'missing-orca'}});
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.existsSync(file + '.receipts'), false);
  const start = spawnSync(process.execPath, [cli, '--profile', 'work', '--plan', file, '--start'],
    {encoding: 'utf8', env: {...process.env, ORCA_CLI_COMMAND: 'missing-orca'}});
  assert.equal(start.status, 1);
  assert.match(start.stderr, /verified local commit/);
  assert.equal(fs.existsSync(file + '.receipts'), false);
  const jobs = JSON.parse(result.stdout);
  assert.deepEqual(jobs, prepare(work, plan()));
  assert.equal(jobs.length, 3);
  for (const {args, spec} of jobs) {
    for (const [key, val] of Object.entries({item: '17', repo: 'id:demo', environment: 'local',
      worktree: 'new-child', 'base-branch': plan().base, agent: 'pi', model: 'litellm/deepseek-v4.1-flash'})) {
      assert.equal(args[args.indexOf('--' + key) + 1], val);
    }
    assert.ok(!args.includes('--on'));
    assert.match(spec, /Never delegate/);
  }
  assert.match(jobs[2].spec, /Read-only/);
});

test('reject invalid, unbounded and overlapping scopes before launching anything', () => {
  const p = plan();
  const [a, b, c] = p.lanes;
  for (const patch of [
    {mode: 'swamp'}, {base: 'main'}, {item: 0}, {repo: '--on'}, {command: 'echo'}, {checks: ' '},
    {run: '--foo'}, {lanes: [a]}, {lanes: [a, b, c, c]}, {lanes: [a, a]}, {lanes: [a, {...b, role: 'Ops'}]},
    {lanes: [a, b, {...c, role: 'builder-hard', paths: ['other']}]}, {lanes: [a, {...c, paths: ['x']}]},
    ...['server', 'SERVER/EXPORT/a.ts', '../x', 'src/*', '/tmp', 'a\\b', './x', 'x/', 'web/../a'].map(
      p => ({lanes: [a, {...b, paths: [p]}]})),
  ]) assert.throws(() => prepare(home, {...p, ...patch}), JSON.stringify(patch));
  const unsupported = resolveRoutes('work', {profile: 'work', default: {agent: 'opencode2', model: 'p/m'}});
  assert.throws(() => prepare(unsupported, p), /existing worktree/);
  assert.throws(() => prepare(resolveRoutes('work', {profile: 'work', default: {agent: 'omp'}}), p), /explicit/);
});

test('a race requires two equal tasks, isolated candidates, predeclared rubric and explicit routes', () => {
  const [a, b] = plan().lanes;
  const race = {...plan(), mode: 'race', lanes: [a, {...a, name: b.name, role: 'builder-hard'}]};
  assert.throws(() => prepare(home, race), /rubric/);
  race.rubric = 'Pass the regression suite then minimize peak memory over 3 runs';
  const jobs = prepare(home, race);
  assert.ok(jobs.every(j => j.spec.includes(race.rubric)));
  assert.ok(jobs[0].args.includes('gpt-6.2-sol'));
  assert.ok(jobs[1].args.includes('gpt-6.3-astra'));
  assert.ok(jobs.every(j => j.args.includes('new-child')));
  assert.throws(() => prepare(home, {...race, lanes: [a, b]}), /identical/);
  assert.throws(() => prepare(home, {...race, lanes: [a, {...a, name: 'b', role: 'research', paths: []}]}));
});

test('starts overlap, incomplete launches retain individual receipts, duplicate attempts stop', async t => {
  const folder = temp(t);
  const jobs = prepare(home, {...plan(), run: 'run_42', goal: 'literal $(echo hi) "text"'});
  const started = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const exec = async (cli, args) => {
    const file = args.at(-1);
    assert.ok(!args.join(' ').includes('echo hi'));
    assert.ok(args.includes('run_42'));
    assert.equal(args.at(-2), '--spec-file');
    assert.match(fs.readFileSync(file, 'utf8'), /literal \x24\(echo hi\)/);
    const i = started.push(file);
    await gate;
    if (i === 2) throw Object.assign(Error('failed'), {code: 1, stderr: 'Check receipt', stdout: '{"ok":false}'});
    if (i === 3) return {stdout: '{"ok":', stderr: ''};
    return {stdout: '{"ok":true,"result":{"dispatchId":"d1","taskId":"t1","state":"ready"}}', stderr: ''};
  };
  const pending = launch(jobs, folder, exec);
  assert.equal(started.length, 3);
  assert.equal(new Set(started).size, 3);
  release();
  const out = await pending;
  assert.deepEqual(out.map(r => r.check), ['inspect-receipt', 'reconcile', 'reconcile']);
  assert.equal(out[0].receipt.result.dispatchId, 'd1');
  assert.equal(fs.readFileSync(path.join(folder, 'ui.err'), 'utf8'), 'Check receipt');
  assert.equal(fs.readFileSync(path.join(folder, 'ui.status'), 'utf8'), '1');
  assert.equal(fs.readFileSync(path.join(folder, 'baseline.out'), 'utf8'), '{"ok":');
  await assert.rejects(launch(jobs, folder, exec), /EEXIST/);
  assert.equal(started.length, 3);
});

test('exit code zero can mean a worker may already be live or a receipt is incomplete', async t => {
  const cases = [
    {dispatchId: 'd1', taskId: 't1', state: 'starting'},
    {dispatchId: 'd2', taskId: 't2', state: 'outcome_unknown', stage: 'turn_start_unobserved', next: 'wait'},
    {taskId: 't3', state: 'ready'},
  ];
  const out = await launch(prepare(work, plan()), temp(t), async () => ({
    stdout: JSON.stringify({ok: true, result: cases.shift()}), stderr: '',
  }));
  assert.deepEqual(out.map(r => r.check), ['wait-no-resend', 'wait-no-resend', 'reconcile']);
  assert.equal(out[1].receipt.result.next, 'wait');
});

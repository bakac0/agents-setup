import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {cliName, inbox, main} from './orca.mjs';
import {botNames, renderSoul, resolveRoutes, reviewerFor} from './lib/orca.mjs';

const cli = fileURLToPath(new URL('./orca.mjs', import.meta.url));
const temp = t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orca-case-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  return dir;
};
const local = {name: 'Lead', agent: 'codex', id: 'lead-1'};
const remote = {...local, server: {name: 'other'}};
const read = file => fs.readFileSync(file, 'utf8');

test('home separates native Codex ID and effort, keeps a single planner and no paid fallback', () => {
  const stack = resolveRoutes('home');
  assert.deepEqual(stack.launches.Lead, {agent: 'codex', model: 'gpt-6.3-astra', effort: 'high'});
  assert.deepEqual(stack.launches.Lead, stack.routes.planner);
  assert.deepEqual(stack.launches.Research, stack.routes.research);
  assert.deepEqual(stack.launches.Ops, stack.routes.workflow);
  assert.equal(Object.keys(stack.routes).length, 13);
  assert.equal(reviewerFor(stack.routes, 'builder-medium'), 'reviewer-independent');
  assert.equal(reviewerFor(stack.routes, 'builder-hard'), 'reviewer');
  for (const route of Object.values(stack.routes)) {
    assert.equal(route.agent, 'codex');
    assert.match(route.model, /^gpt-[\w.-]+$/);
    assert.match(route.effort, /^(low|medium|high)$/);
  }
});

test('work uses Pi and DeepSeek for the day-to-day loop and reserves alternate routes', () => {
  const stack = resolveRoutes('work');
  for (const route of [...Object.values(stack.launches), stack.routes['builder-medium'], stack.routes.reviewer]) {
    assert.deepEqual(route, {agent: 'pi', model: 'litellm/deepseek-v4.1-flash'});
  }
  assert.equal(stack.routes.planner.model, 'litellm/qwen4-max');
  assert.equal(reviewerFor(stack.routes, 'builder-medium'), 'reviewer-independent');
  assert.doesNotMatch(JSON.stringify(stack), /opus|astra|openai|opencode/i);
});

test('policies cover each worker, keep personal actions visible and do not depend on host files', () => {
  for (const profile of ['home', 'work']) {
    const stack = resolveRoutes(profile);
    for (const name of botNames) {
      const soul = renderSoul(stack, name);
      assert.match(soul, /bot item add --title/);
      assert.match(soul, /--status needs-you/);
      assert.match(soul, /worker-start --item/);
      assert.match(soul, /--to dispatch:/);
      assert.match(soul, /--terminal <handle>/);
      assert.match(soul, /never delegate/);
      assert.doesNotMatch(soul, /opencode|undefined|\$\{|AGENT_STACK_PROFILE/i);
      if (name === 'Lead') {
        for (const role of Object.keys(stack.routes).filter(r => r !== 'orchestrator')) {
          assert.ok(soul.includes('- ' + role + ' → '));
        }
      } else assert.doesNotMatch(soul, /- builder-medium →/);
      if (profile === 'home') assert.doesNotMatch(soul, /litellm\//);
    }
  }
});

test('harness replacements discard old model and effort, and only Lead binds the saved project chat', () => {
  const stack = resolveRoutes('work', {profile: 'work', bots: {Lead: {agent: 'claude'}},
    default: {agent: 'omp'}, roles: {reviewer: {agent: 'pi', model: 'litellm/kimi-k3.1-pro'}},
    targets: {app: 'orca_session_id:xyz-4'}});
  assert.deepEqual(stack.launches.Lead, {agent: 'claude'});
  assert.deepEqual(stack.routes['builder-medium'], {agent: 'omp'});
  assert.equal(reviewerFor(stack.routes, 'builder-medium'), null);
  assert.match(renderSoul(stack, 'Lead'), /app → .orca_session_id:xyz-4/);
  assert.doesNotMatch(renderSoul(stack, 'Ops'), /xyz-4/);
  assert.match(renderSoul(stack, 'Lead'), /--agent pi --model litellm\/kimi-k3.1-pro/);
});

test('rejects profile leakage, invalid agent flags, unknown roles and broad targets', () => {
  assert.throws(() => resolveRoutes('../work'));
  for (const overlay of [
    {profile: 'home'}, {roles: {typo: {agent: 'codex'}}}, {bots: {Lead: null}},
    {roles: {planner: {agent: 'pi', model: 'm'}}}, {default: {agent: 'codex', model: 'litellm/a'}},
    {default: {agent: 'pi', effort: 'medium'}}, {default: {agent: 'pi', model: 'p/m;echo'}},
    {default: {agent: 'claude', key: 'x'}}, {targets: {app: '@all'}}, {targets: {app: 'run:foo bar'}},
  ]) assert.throws(() => resolveRoutes('work', {profile: 'work', ...overlay}));
  assert.throws(() => main(['sync', '--profile', 'work', '--bot', '../bad']));
  assert.throws(() => main(['build', '--profile', 'home', '--profile', 'work']));
  assert.throws(() => main(['inbox', '--apply']));
});

test('export both profiles with an empty PATH, no runtime required and no overwrite', t => {
  const cwd = temp(t);
  const env = {...process.env, PATH: '', OPENCODE_CONFIG_DIR: path.join(cwd, 'unexpected')};
  for (const profile of ['home', 'work']) {
    const args = [cli, 'build', '--profile', profile, '--out', profile];
    const run = spawnSync(process.execPath, args, {cwd, env, encoding: 'utf8'});
    assert.equal(run.status, 0, run.stderr);
    const dir = path.join(cwd, profile);
    assert.equal(fs.existsSync(path.join(dir, 'pi-models.example.json')), profile === 'work');
    assert.equal(read(path.join(dir, 'Lead/SOUL.md')), renderSoul(resolveRoutes(profile), 'Lead'));
    assert.equal(read(path.join(dir, 'launch.txt')).trim().split('\n').length, 3);
    assert.notEqual(spawnSync(process.execPath, args, {cwd, env}).status, 0);
  }
  assert.deepEqual(fs.readdirSync(cwd).sort(), ['home', 'work']);
});

test('inbox selects local bots only, follows pages and preserves the actual owner questions', () => {
  const calls = [];
  const row = number => ({number, status: 'needs_you', title: 'Grant access',
    question: {text: 'No access', decisions: [{question: 'Done?'}]}});
  const call = args => {
    calls.push(args);
    if (args[1] === 'list') return {bots: [remote, local, {name: 'Ops', id: 'ops'}]};
    assert.deepEqual(args.slice(0, 4), ['bot', 'item', 'list', '--bot']);
    assert.deepEqual(args.slice(5, 9), ['--status', 'needs-you', '--limit', '100']);
    if (args[4] === 'ops') return {items: [row(11)]};
    return args.includes('--cursor') ? {items: [row(7)]} : {items: [row(9)], nextCursor: 'abc'};
  };
  const rows = inbox(call);
  assert.deepEqual(rows.map(r => r.number), [11, 9, 7]);
  assert.equal(calls.length, 4);
  assert.deepEqual(rows[0], {bot: 'Ops', number: 11, title: 'Grant access', context: 'No access', questions: ['Done?']});
  assert.throws(() => inbox(() => ({bots: [remote]}), 'Lead'));
  assert.throws(() => inbox(() => ({bots: [local], items: [], nextCursor: 'stuck'})), /cursor/);
  assert.throws(() => inbox(() => ({bots: [local], items: [{}]})), /Unexpected/);
});

test('CLI sync validates the local roster before writing and never changes launch settings', t => {
  const root = temp(t);
  const dir = path.join(root, 'bots', 'lead-4');
  fs.mkdirSync(dir, {recursive: true});
  fs.writeFileSync(path.join(dir, 'bot.json'), JSON.stringify(local));
  const file = path.join(dir, 'SOUL.md');
  fs.writeFileSync(file, '# Lead\n');
  const roster = args => {
    assert.deepEqual(args, ['bot', 'list']);
    return {bots: [remote, local]};
  };
  const args = ['sync', '--bots-root', path.dirname(dir), '--bot', 'Lead', '--profile', 'home'];
  const sink = () => {};
  main(args, roster, sink);
  assert.equal(read(file), '# Lead\n');
  assert.throws(() => main([...args.slice(0, -1), 'work', '--apply'], roster, sink), /agent differs/);
  assert.throws(() => main([...args, '--apply'], () => ({bots: [local, local]}), sink), /exactly one/);
  main([...args, '--apply'], roster, sink);
  assert.equal(read(file), renderSoul(resolveRoutes('home'), 'Lead'));
});

test('Linux avoids GNOME Orca and Windows uses the native CLI', () => {
  assert.equal(cliName('linux'), 'orca-ide');
  assert.equal(cliName('darwin'), 'orca');
  assert.equal(cliName('win32'), 'orca.exe');
});

test('optional read-only child is limited to home Codex engineering work', () => {
  const home = resolveRoutes('home');
  assert.match(renderSoul(home, 'Lead'), /one native Codex subagent, model gpt-6.2-sol, effort medium/);
  for (const name of ['Ops', 'Research']) assert.match(renderSoul(home, name), /Do not allow nested/);
  for (const name of botNames) assert.match(renderSoul(resolveRoutes('work'), name), /Do not allow nested/);
  const changed = resolveRoutes('home', {profile: 'home', roles: {research: {agent: 'omp'}}});
  assert.match(renderSoul(changed, 'Lead'), /Do not allow nested/);
});

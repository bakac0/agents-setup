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
const local = {name: 'TechLead', agent: 'codex', id: 'lead-1'};
const remote = {...local, server: {name: 'other'}};
const read = file => fs.readFileSync(file, 'utf8');

const homeTeam = ['TechLead', 'Product', 'Research', 'Reviewer', 'Architect'];
const workTeam = [...homeTeam, 'Ops'];
const routesByBot = {
  TechLead: ['builder-simple', 'builder-medium', 'builder-hard', 'tester', 'research', 'vision'],
  Product: [], Research: ['research', 'vision'],
  Reviewer: ['reviewer', 'reviewer-independent', 'tester'],
  Architect: ['research'], Ops: [],
};

test('home uses five Codex bots and eight worker routes with separate effort', () => {
  const {launches, routes} = resolveRoutes('home');
  const astra = {agent: 'codex', model: 'gpt-6.3-astra', effort: 'high'};
  const sol = {agent: 'codex', model: 'gpt-6.2-sol', effort: 'medium'};
  const terra = {agent: 'codex', model: 'gpt-6.1-terra', effort: 'medium'};
  assert.deepEqual(botNames('home'), homeTeam);
  assert.deepEqual(launches, {TechLead: astra, Product: astra, Research: sol,
    Reviewer: {...sol, effort: 'high'}, Architect: astra});
  assert.deepEqual(routes, {
    'builder-simple': {...terra, effort: 'low'}, 'builder-medium': sol, 'builder-hard': astra,
    tester: terra, research: terra, vision: sol, reviewer: launches.Reviewer, 'reviewer-independent': astra,
  });
  assert.equal(reviewerFor(routes, 'builder-medium'), 'reviewer-independent');
  assert.equal(reviewerFor(routes, 'builder-hard'), 'reviewer');
});

test('work uses Pi with DeepSeek for routine tasks and no automatic frontier fallback', () => {
  const {launches, routes} = resolveRoutes('work');
  const pi = id => ({agent: 'pi', model: 'litellm/' + id});
  const flash = pi('deepseek-v4.1-flash'), qwen = pi('qwen4-max'), kimi = pi('kimi-k3.1-pro');
  assert.deepEqual(botNames('work'), workTeam);
  assert.deepEqual(launches, {TechLead: flash, Product: qwen, Research: flash, Reviewer: kimi,
    Architect: qwen, Ops: flash});
  assert.deepEqual(routes, {
    'builder-simple': flash, 'builder-medium': flash, 'builder-hard': qwen,
    tester: flash, research: flash, vision: pi('gpt-6-luna'), reviewer: kimi, 'reviewer-independent': qwen,
  });
  assert.equal(reviewerFor(routes, 'builder-medium'), 'reviewer');
});

test('policies use one Item, personal questions, direct workers only and scoped role tables', () => {
  for (const profile of ['home', 'work']) {
    const stack = resolveRoutes(profile);
    for (const name of botNames(profile)) {
      const soul = renderSoul(stack, name);
      assert.match(soul, /bot item add --title/);
      assert.match(soul, /--status needs-you/);
      assert.match(soul, /bot item reassign .*--expected-version/);
      assert.match(soul, /--chat new --type question/);
      assert.match(soul, /No native subagents or nested workers/i);
      assert.doesNotMatch(soul, /one native Codex subagent|opencode|undefined|\$\{|AGENT_STACK_PROFILE/i);
      const roles = [...soul.matchAll(/^- ([\w-]+) → `--agent /gm)].map(m => m[1]);
      assert.deepEqual(roles, routesByBot[name], name);
      if (roles.length) {
        assert.match(soul, /worker-start --environment local --item/);
        assert.match(soul, /--to dispatch:/);
        assert.match(soul, /Never delegate/i);
      } else assert.doesNotMatch(soul, /worker-start/);
      if (profile === 'home') assert.doesNotMatch(soul, /litellm\/|\bOps\b/);
    }
  }
});

test('overrides drop inherited model and effort and only TechLead binds project chats', () => {
  const stack = resolveRoutes('work', {profile: 'work', bots: {TechLead: {agent: 'claude'}},
    default: {agent: 'omp'}, roles: {reviewer: {agent: 'pi', model: 'litellm/kimi-k3.1-pro'}},
    targets: {app: 'orca_session_id:xyz-4'}});
  assert.deepEqual(stack.launches.TechLead, {agent: 'claude'});
  assert.deepEqual(stack.launches.Reviewer, {agent: 'omp'});
  assert.deepEqual(stack.routes['builder-medium'], {agent: 'omp'});
  assert.equal(reviewerFor(stack.routes, 'builder-medium'), null);
  assert.match(renderSoul(stack, 'TechLead'), /app → `orca_session_id:xyz-4/);
  for (const name of workTeam.slice(1)) assert.doesNotMatch(renderSoul(stack, name), /xyz-4/);
  assert.match(renderSoul(stack, 'Reviewer'), /--agent pi --model litellm\/kimi-k3.1-pro/);
  const home = resolveRoutes('home', {profile: 'home', roles: {research: {agent: 'omp'}}});
  assert.deepEqual(home.routes.research, {agent: 'omp'});
  assert.equal(home.launches.Research.agent, 'codex');
});

test('rejects profile leakage, invalid agent flags, unknown roles and broad targets', () => {
  assert.throws(() => resolveRoutes('../work'));
  assert.throws(() => resolveRoutes('home', {profile: 'home', bots: {Ops: {agent: 'pi'}}}));
  assert.throws(() => renderSoul(resolveRoutes('home'), 'Ops'));
  assert.throws(() => main(['sync', '--profile', 'home', '--bot', 'Ops']), /Select/);
  for (const overlay of [
    {profile: 'home'}, {roles: {typo: {agent: 'codex'}}}, {bots: {TechLead: null}},
    {bots: {Lead: {agent: 'codex'}}}, {roles: {planner: {agent: 'codex'}}},
    {roles: {research: {agent: 'pi', model: 'm'}}}, {default: {agent: 'codex', model: 'litellm/a'}},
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
    const names = botNames(profile);
    const stack = resolveRoutes(profile);
    assert.deepEqual(JSON.parse(read(path.join(dir, 'routes.json'))), stack);
    for (const name of names) {
      const soul = read(path.join(dir, name, 'SOUL.md'));
      assert.equal(soul, renderSoul(stack, name));
      assert.ok(!soul.includes(path.dirname(cli)));
    }
    const team = read(path.join(dir, 'TEAM.md'));
    for (const group of ['Management — Product, TechLead', 'Architecture — TechLead, Architect, Research',
      'Engineering — TechLead, Reviewer', 'Discovery — Product, Research']) assert.ok(team.includes(group));
    assert.match(team, /Nested worker depth/);
    assert.equal(team.includes('Release — TechLead, Reviewer, Ops'), profile === 'work');
    assert.equal(fs.existsSync(path.join(dir, 'Ops')), profile === 'work');
    for (const [file, command] of [['launch.txt', cliName()], ['launch-linux.txt', 'orca-ide'],
      ['launch-windows.txt', 'orca.exe'], ['launch-macos.txt', 'orca']]) {
      const lines = read(path.join(dir, file)).trim().split('\n');
      assert.equal(lines.length, names.length);
      for (const [index, name] of names.entries()) {
        const {agent, model, effort} = stack.launches[name];
        assert.equal(lines[index], command + ' bot set --environment local --bot ' + name +
          ' --agent ' + agent + ' --model ' + model + ' --effort ' + (effort ?? 'default'));
      }
    }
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
  assert.throws(() => inbox(() => ({bots: [remote]}), 'TechLead'));
  assert.throws(() => inbox(() => ({bots: [local], items: [], nextCursor: 'stuck'})), /cursor/);
  assert.throws(() => inbox(() => ({bots: [local], items: [{}]})), /Unexpected/);
});

const sink = () => {};
function mockBots(t, profile) {
  const root = path.join(temp(t), 'bots');
  const bots = botNames(profile).map((name, i) => ({
    name, agent: profile === 'work' ? 'pi' : 'codex', id: 'id-' + i,
  }));
  const file = bot => path.join(root, 'folder-' + bot.id, 'SOUL.md');
  for (const bot of bots) {
    const dir = path.dirname(file(bot));
    fs.mkdirSync(dir, {recursive: true});
    fs.writeFileSync(path.join(dir, 'bot.json'), JSON.stringify(bot));
    fs.writeFileSync(file(bot), '# ' + bot.name + '\n');
  }
  const roster = args => {
    assert.deepEqual(args, ['bot', 'list']);
    return {bots: [remote, ...bots]};
  };
  return {root, bots, file, roster, args: ['sync', '--bots-root', root, '--profile', profile]};
}

test('sync of one bot previews first, checks the local agent and leaves peers untouched', t => {
  const {bots, file, roster, args} = mockBots(t, 'home');
  const [lead, product] = bots;
  const target = ['--bot', 'TechLead'];
  main([...args, ...target], roster, sink);
  assert.equal(read(file(lead)), '# TechLead\n');
  assert.throws(() => main([...args.slice(0, -1), 'work', ...target, '--apply'], roster, sink), /agent differs/);
  main([...args, ...target, '--apply'], roster, sink);
  assert.match(read(file(lead)), /swarm\.mjs/);
  assert.equal(read(file(product)), '# Product\n');
});

test('sync --all rejects missing or ambiguous bots and manual edits before any write', t => {
  const {root, bots, file, roster, args} = mockBots(t, 'home');
  const apply = [...args, '--all', '--apply'];
  for (const flags of [['--adopt'], ['--bot', 'TechLead']]) {
    assert.throws(() => main([...apply, ...flags], roster, sink), /Select/);
  }
  for (const invalid of [bots.slice(0, -1), [...bots, bots.at(-1)]]) {
    assert.throws(() => main(apply, () => ({bots: invalid}), sink), /exactly one/);
  }
  fs.writeFileSync(file(bots.at(-1)), 'custom');
  assert.throws(() => main(apply, roster, sink), /edited/);
  assert.equal(read(file(bots.at(-1))), 'custom');
  for (const bot of bots.slice(0, -1)) assert.equal(read(file(bot)), '# ' + bot.name + '\n');
  assert.deepEqual(fs.readdirSync(path.dirname(root)), ['bots']);
});

test('sync --all previews and applies the same overrides idempotently and keeps local paths private', t => {
  const {bots, file, roster, args} = mockBots(t, 'work');
  const routes = path.join(temp(t), 'custom routes.local.json');
  const overlay = {profile: 'work', roles: {tester: {agent: 'omp'}}, targets: {app: 'run:abc'}};
  const stack = resolveRoutes('work', overlay);
  fs.writeFileSync(routes, JSON.stringify(overlay));
  const run = (...flags) => {
    const results = [];
    main([...args, '--all', '--routes', routes, ...flags], roster, line => {
      if (line.startsWith('{')) results.push(JSON.parse(line).status);
    });
    return results;
  };
  assert.deepEqual(run(), bots.map(() => 'would-update'));
  for (const bot of bots) assert.equal(read(file(bot)), '# ' + bot.name + '\n');
  assert.deepEqual(run('--apply'), bots.map(() => 'updated'));
  const [lead, ...others] = bots;
  const soul = read(file(lead));
  assert.ok(soul.includes(JSON.stringify(routes)));
  assert.match(soul, /run:abc/);
  assert.match(soul, /tester → `--agent omp/);
  for (const bot of others) assert.equal(read(file(bot)), renderSoul(stack, bot.name));
  assert.deepEqual(run('--apply'), bots.map(() => 'unchanged'));
});

test('Linux avoids GNOME Orca and Windows uses the native CLI', () => {
  assert.equal(cliName('linux'), 'orca-ide');
  assert.equal(cliName('darwin'), 'orca');
  assert.equal(cliName('win32'), 'orca.exe');
});

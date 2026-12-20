import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {test} from 'node:test';
import {main} from './setup.mjs';
import {profile, team} from './lib/team.mjs';
import {prepare, launch} from './lib/swarm.mjs';

const home = profile('home', {});
const work = profile('work', {});
const temp = t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orca test '));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  return dir;
};
const read = file => fs.readFileSync(file, 'utf8');
const field = (args, key) => args[args.indexOf('--' + key) + 1];

test('profiles isolate teams and expose only the assigned worker routes', () => {
  for (const config of [home, work]) {
    const bots = team(config);
    assert.deepEqual(bots.map(b => b.name), ['TechLead', 'Product', 'Research', 'Reviewer', 'Architect',
      ...(config === work ? ['Ops'] : [])]);
    for (const {name, purpose, route, soul} of bots) {
      assert.equal(route.agent, config === work ? 'pi' : 'codex');
      assert.ok(purpose.length < 200 && soul.startsWith('# ' + name + '\n\n' + purpose));
      assert.match(soul, /--status needs-you/);
      assert.match(soul, /No native subagents/);
      assert.equal(soul.includes('swarm.mjs'), name === 'TechLead');
      assert.equal(soul.includes('builder-medium'), name === 'TechLead');
      if (config === home) assert.doesNotMatch(soul, /litellm|Ops\b/);
    }
  }
  assert.equal(home.bots.TechLead.effort, 'high');
  assert.match(work.bots.TechLead.model, /deepseek/);
  assert.match(work.bots.Reviewer.model, /kimi/);
});

test('local overrides cannot leak project chats or silently inherit another model', () => {
  const changes = {profile: 'work', roles: {research: {agent: 'omp', model: 'p/m'}}, targets: {demo: 'run:abc'}};
  const config = profile('work', changes);
  assert.deepEqual(config.roles.research, changes.roles.research);
  for (const b of team(config)) assert.equal(b.soul.includes('run:abc'), b.name === 'TechLead');
  for (const extra of [{profile: 'home'}, {roles: {typo: {}}}, {targets: {app: '@all'}},
    {bots: {TechLead: {agent: 'pi', model: 'missing-provider'}}}, {roles: {research: {agent: 'omp'}}},
    {roles: {research: {agent: 'pi', model: 'p/m;echo'}}}]) {
    assert.throws(() => profile('work', {...changes, ...extra}));
  }
});

function fixture(t, config = home) {
  const root = temp(t);
  const calls = [], lines = [], bots = [];
  const files = {};
  const add = (name, initial = '# ' + name) => {
    const record = {name, id: 'bot-' + name, agent: config.bots[name].agent};
    bots.push(record);
    const dir = path.join(root, '.orca', 'bots', name + '-2');
    fs.mkdirSync(dir, {recursive: true});
    fs.writeFileSync(path.join(dir, 'bot.json'), JSON.stringify(record));
    fs.writeFileSync(path.join(dir, 'MEMORY.md'), 'private');
    files[name] = path.join(dir, 'SOUL.md');
    fs.writeFileSync(files[name], initial);
  };
  return {home: root, files, add, calls, lines, bots, log: line => lines.push(line),
    exec: () => assert.fail('Unexpected tool installation'),
    call(args) {
      calls.push(args);
      if (args[1] === 'list') return {bots};
      if (args[1] === 'create') return {offered: true};
      if (args[1] === 'set') return {bot: bots.find(b => b.id === field(args, 'bot'))};
      assert.fail('Unexpected CLI call');
    }};
}

test('preview and invalid combinations make no calls or writes', t => {
  const f = fixture(t);
  main(['home'], f);
  assert.deepEqual(JSON.parse(f.lines.at(-1)).slice(-2), ['home', '--offer']);
  for (const flags of [['--offer', '--apply'], ['--adopt', 'x'], ['--apply', '--apply'],
    ['--offer', '--skill'], ['--serena', '--adopt', 'TechLead']]) assert.throws(() => main(['home', ...flags], f));
  assert.deepEqual(f.calls, []);
  assert.deepEqual(fs.readdirSync(f.home), []);
});

test('offer only missing local teammates with selected model, then apply to accepted cards', t => {
  const f = fixture(t, work);
  f.add('TechLead');
  f.bots.push({server: 'other', name: 'Research'});
  main(['work', '--offer'], f);
  const offers = f.calls.slice(1);
  assert.equal(offers.length, 5);
  for (const args of offers) {
    const name = field(args, 'name');
    assert.deepEqual(args.slice(0, 3), ['bot', 'create', '--offer']);
    assert.equal(field(args, 'model'), work.bots[name].model);
    f.add(name, '# ' + name + '\n\n' + field(args, 'purpose') + '\n\n## Never\n\n' +
      '- Change anything (comments, labels, pull requests, posts anywhere but here) until my owner says I can. I start by reading and reporting only.\n');
  }
  f.calls.length = 0;
  main(['work', '--offer'], f);
  assert.equal(f.calls.length, 1);
  main(['work', '--apply'], f);
  assert.equal(f.calls.filter(args => args[1] === 'set').length, 6);
  for (const {name, soul} of team(work)) {
    assert.equal(read(f.files[name]), soul);
    assert.equal(read(path.join(path.dirname(f.files[name]), 'MEMORY.md')), 'private');
  }
  const backups = path.join(f.home, '.orca', 'agents-setup-orca');
  const originals = fs.readdirSync(backups);
  assert.equal(originals.filter(p => p.endsWith('.bak')).length, 6);
  main(['work', '--apply'], f);
  assert.deepEqual(fs.readdirSync(backups), originals);
});

test('preflight rejects edited files, duplicate names and the wrong profile before writes', t => {
  const f = fixture(t);
  f.add('TechLead');
  f.add('Product', 'custom');
  const apply = () => main(['home', '--apply'], f);
  assert.throws(apply, /--adopt Product/);
  assert.throws(() => main(['work', '--apply'], f), /agent/);
  f.bots.push({...f.bots[0], name: 'techlead'});
  assert.throws(apply, /Ambiguous/);
  assert.ok(f.calls.every(args => args[1] === 'list'));
  f.bots.pop();
  main(['home', '--apply', '--adopt', 'Product'], f);
  assert.equal(read(f.files.TechLead), '# TechLead');
  const backups = path.join(f.home, '.orca', 'agents-setup-orca');
  assert.equal(read(path.join(backups, fs.readdirSync(backups).find(p => p.endsWith('.bak')))), 'custom');
  fs.appendFileSync(f.files.Product, 'manual edit');
  assert.throws(apply, /--adopt Product/);
});

test('an incorrect local identity or linked SOUL cannot be overwritten', t => {
  const f = fixture(t);
  f.add('TechLead');
  f.bots[0].id = 'wrong';
  assert.throws(() => main(['home', '--apply'], f), /exactly one/);
  f.bots[0].id = 'bot-TechLead';
  fs.linkSync(f.files.TechLead, path.join(f.home, 'second'));
  assert.throws(() => main(['home', '--apply', '--adopt', 'TechLead'], f), /regular file/);
});

test('tool flags skip bots, preserve configured servers and never overwrite skills', t => {
  const f = fixture(t);
  const args = ['home', '--skill', '--serena', '--context7'];
  main(args, f);
  assert.deepEqual(fs.readdirSync(f.home), []);
  const commands = [];
  f.exec = argv => {
    commands.push(argv);
    if (argv[2] === 'list') return '[{"name":"context7","enabled":false}]';
  };
  main([...args, '--apply'], f);
  assert.equal(commands.length, 3);
  assert.deepEqual(commands.at(-1).slice(0, 4), ['codex', 'mcp', 'add', 'serena']);
  const parent = path.join(f.home, '.agents', 'skills');
  assert.deepEqual(fs.readdirSync(parent), ['structural-search']);
  const file = path.join(parent, 'structural-search', 'SKILL.md');
  assert.match(read(file), /name: structural-search/);
  fs.writeFileSync(file, 'edited');
  main(['work', '--skill', '--apply'], f);
  assert.equal(read(file), 'edited');
  assert.deepEqual(f.calls, []);
});

test('work tools preserve user MCP settings without starting every server', t => {
  const f = fixture(t);
  const old = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = f.home;
  t.after(() => {
    if (old === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = old;
  });
  const file = path.join(f.home, 'mcp.json');
  fs.writeFileSync(file, '{"mcpServers":{"serena":{"command":"private-value"}}}');
  const calls = [];
  f.exec = argv => { calls.push(argv); return '--no-mcp'; };
  const args = ['work', '--serena', '--context7', '--apply'];
  main(args, f);
  assert.deepEqual(calls, [['pi', '--help'], ['pi', 'mcp', 'add', 'context7', '--url', 'https://mcp.context7.com/mcp/oauth']]);
  assert.doesNotMatch(f.lines.join('\n'), /private-value/);
  fs.writeFileSync(file, '{}');
  assert.throws(() => main(args, f), /mcpServers/);
});

const plan = () => ({
  item: 17, repo: 'id:demo', base: 'a'.repeat(40), mode: 'split', goal: 'Export CSV', checks: 'Run tests',
  lanes: [
    {name: 'api', role: 'builder-medium', task: 'Endpoint', paths: ['server/export']},
    {name: 'ui', role: 'builder-medium', task: 'Button', paths: ['web/export']},
    {name: 'baseline', role: 'tester', task: 'Reproduce', paths: []},
  ],
});

test('parallel starts use the same local Item and base in separate worktrees', () => {
  const jobs = prepare(work, plan());
  assert.equal(jobs.length, 3);
  for (const {args, spec} of jobs) {
    assert.equal(field(args, 'item'), '17');
    assert.equal(field(args, 'environment'), 'local');
    assert.equal(field(args, 'base-branch'), plan().base);
    assert.equal(field(args, 'worktree'), 'new-child');
    assert.equal(field(args, 'model'), work.roles['builder-medium'].model);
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
  const unsupported = profile('work', {profile: 'work', roles: {'builder-medium': {agent: 'opencode2', model: 'p/m'}}});
  assert.throws(() => prepare(unsupported, p), /existing worktree/);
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
  const folder = path.join(temp(t), 'receipts');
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
  const out = await launch(prepare(work, plan()), path.join(temp(t), 'receipts'), async () => ({
    stdout: JSON.stringify({ok: true, result: cases.shift()}), stderr: '',
  }));
  assert.deepEqual(out.map(r => r.check), ['wait-no-resend', 'wait-no-resend', 'reconcile']);
  assert.equal(out[1].receipt.result.next, 'wait');
});

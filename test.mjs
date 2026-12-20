import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {main} from './setup.mjs';
import {profile, team} from './lib/team.mjs';
import {prepare, launch, resolveCli} from './bots/TechLead/skills/swarm/scripts/swarm.mjs';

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
      assert.match(soul, /current_project\(project=<absolute root>\)/);
      assert.match(soul, /Context7/);
      assert.match(soul, /structural-search/);
      assert.equal(soul.includes('skills/grill-me/SKILL.md'), name === 'Product');
      assert.equal(soul.includes('skills/swarm/SKILL.md'), name === 'TechLead');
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
  if (config === work) {
    const old = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = root;
    t.after(() => {
      if (old === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = old;
    });
  }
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
    ['--offer', '--skill'], ['--offer', '--globals'], ['--offer', '--bots'], ['--offer', '--projectmem'],
    ['--serena', '--adopt', 'TechLead'], ['--globals', '--adopt', 'TechLead'], ['--bots', '--adopt', 'TechLead'],
    ['--globals', '--bots'], ['--globals', '--globals'], ['--bots', '--bots'], ['--projectmem', '--projectmem']]) {
    assert.throws(() => main(['home', ...flags], f));
  }
  for (const mode of ['--bots', '--globals']) {
    for (const flag of ['--skill', '--serena', '--context7', '--projectmem']) {
      assert.throws(() => main(['home', mode, flag], f));
    }
  }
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
  main(['work', '--bots', '--apply'], f);
  assert.equal(f.calls.filter(args => args[1] === 'set').length, 6);
  for (const {name, soul} of team(work)) {
    assert.equal(read(f.files[name]), soul);
    assert.equal(read(path.join(path.dirname(f.files[name]), 'MEMORY.md')), 'private');
  }
  const backups = path.join(f.home, '.orca', 'agents-setup-orca');
  const originals = fs.readdirSync(backups);
  assert.equal(originals.filter(p => p.endsWith('.bak')).length, 6);
  main(['work', '--bots', '--apply'], f);
  assert.deepEqual(fs.readdirSync(backups), originals);
  assert.ok(!fs.existsSync(path.join(f.home, '.agents')));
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
  assert.equal(read(f.files.TechLead), '# TechLead');
  assert.equal(read(f.files.Product), 'custom');
  assert.ok(!fs.existsSync(path.join(f.home, '.agents')));
  assert.ok(!fs.existsSync(path.join(f.home, '.orca', 'agents-setup-orca')));
  f.bots.pop();
  main(['home', '--apply', '--adopt', 'Product'], f);
  assert.equal(read(f.files.TechLead), '# TechLead');
  assert.ok(!fs.existsSync(path.join(f.home, '.agents')));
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

for (const [config, client] of [[home, 'codex'], [work, 'pi']]) {
  const probe = client === 'codex' ? ['codex', 'mcp', 'list', '--json'] : ['pi', '--help'];
  const projectmem = [client, 'mcp', 'add', 'projectmem', '--', 'uvx', '--from', 'projectmem==0.3.7', 'pjm-mcp'];
  const context7 = [client, 'mcp', 'add', 'context7', '--url', 'https://mcp.context7.com/mcp/oauth'];
  const uvx = ['uvx', '--version'];

  for (const globalsOnly of [false, true]) {
    const args = globalsOnly ? [config.name, '--globals'] : [config.name];
    test(args.join(' ') + ' previews offline and applies only the expected bots and globals', t => {
      const f = fixture(t, config);
      main(args, f);
      const preview = f.lines.join('\n');
      assert.equal(preview.includes('TechLead'), !globalsOnly);
      for (const cmd of [projectmem, context7]) assert.ok(preview.includes(cmd.join(' ')));
      assert.match(preview, /structural-search/);
      assert.doesNotMatch(preview, /mcp add serena/);
      assert.deepEqual(f.calls, []);
      assert.deepEqual(fs.readdirSync(f.home), []);

      const commands = [];
      f.exec = argv => {
        commands.push(argv);
        return client === 'codex' ? '[]' : '--no-mcp';
      };
      if (!globalsOnly) f.add('TechLead');
      main([...args, '--apply'], f);
      assert.deepEqual(commands.slice(0, 2), [probe, uvx]);
      assert.deepEqual(new Set(commands.slice(2)), new Set([projectmem, context7]));
      const parent = path.join(f.home, '.agents', 'skills');
      assert.deepEqual(fs.readdirSync(parent), ['structural-search']);
      assert.equal(read(path.join(parent, 'structural-search', 'SKILL.md')),
        read(new URL('./skills/structural-search/SKILL.md', import.meta.url)));
      assert.ok(!fs.existsSync(path.join(f.home, '.projectmem')));
      if (globalsOnly) {
        assert.deepEqual(f.calls, []);
        assert.ok(!fs.existsSync(path.join(f.home, '.orca')));
      } else {
        assert.deepEqual(f.calls.map(cmd => cmd[1]), ['list', 'set']);
        assert.equal(field(f.calls[1], 'model'), config.bots.TechLead.model);
        assert.equal(read(f.files.TechLead), team(config)[0].soul);
        assert.ok(fs.existsSync(localFile(f, 'TechLead', 'skills/swarm/SKILL.md')));
      }
    });
  }

  test(client + ' preserves active and disabled ProjectMem registrations without probing uvx', t => {
    const f = fixture(t, config);
    const file = path.join(f.home, 'mcp.json');
    for (const enabled of [false, true]) {
      const commands = [];
      const servers = {projectmem: {enabled, command: 'private-value'}};
      if (enabled) servers.context7 = {url: 'https://example.org'};
      const settings = JSON.stringify({mcpServers: servers});
      if (client === 'pi') fs.writeFileSync(file, settings);
      f.exec = argv => {
        commands.push(argv);
        return client === 'codex' ? JSON.stringify(Object.keys(servers).map(name => ({name, ...servers[name]}))) : '--no-mcp';
      };
      main([config.name, '--globals', '--apply'], f);
      assert.deepEqual(commands, enabled ? [probe] : [probe, context7]);
      if (client === 'pi') assert.equal(read(file), settings);
    }
    assert.deepEqual(f.calls, []);
    assert.doesNotMatch(f.lines.join('\n'), /private-value/);
  });
}

test('missing uvx aborts a full apply before registering servers or changing bots or skills', t => {
  const f = fixture(t);
  f.add('TechLead');
  const commands = [];
  f.exec = argv => {
    commands.push(argv);
    if (argv[0] === 'uvx') throw Error('uvx unavailable');
    return '[]';
  };
  assert.throws(() => main(['home', '--apply'], f), /uvx/);
  assert.deepEqual(commands, [['codex', 'mcp', 'list', '--json'], ['uvx', '--version']]);
  assert.deepEqual(f.calls, [['bot', 'list']]);
  assert.equal(read(f.files.TechLead), '# TechLead');
  assert.ok(!fs.existsSync(localFile(f, 'TechLead', 'skills')));
  assert.ok(!fs.existsSync(path.join(f.home, '.agents')));
  assert.ok(!fs.existsSync(path.join(f.home, '.orca', 'agents-setup-orca')));
});

test('--projectmem requires uvx only on apply and registers no other tools', t => {
  const f = fixture(t);
  const args = ['home', '--projectmem'];
  main(args, f);
  assert.match(f.lines.join('\n'), /mcp add projectmem/);
  assert.doesNotMatch(f.lines.join('\n'), /TechLead|context7|serena|structural-search/);
  const commands = [];
  f.exec = argv => { commands.push(argv); return '[]'; };
  main([...args, '--apply'], f);
  assert.deepEqual(commands, [['codex', 'mcp', 'list', '--json'], ['uvx', '--version'],
    ['codex', 'mcp', 'add', 'projectmem', '--', 'uvx', '--from', 'projectmem==0.3.7', 'pjm-mcp']]);
  assert.deepEqual(f.calls, []);
  assert.deepEqual(fs.readdirSync(f.home), []);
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
  const f = fixture(t, work);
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
    assert.match(spec, /Never initialize or change project memory/);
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
  const pending = launch(jobs, folder, 'mock-orca', exec);
  assert.equal(started.length, 3);
  assert.equal(new Set(started).size, 3);
  release();
  const out = await pending;
  assert.deepEqual(out.map(r => r.check), ['inspect-receipt', 'reconcile', 'reconcile']);
  assert.equal(out[0].receipt.result.dispatchId, 'd1');
  assert.equal(fs.readFileSync(path.join(folder, 'ui.err'), 'utf8'), 'Check receipt');
  assert.equal(fs.readFileSync(path.join(folder, 'ui.status'), 'utf8'), '1');
  assert.equal(fs.readFileSync(path.join(folder, 'baseline.out'), 'utf8'), '{"ok":');
  await assert.rejects(launch(jobs, folder, 'mock-orca', exec), /EEXIST/);
  assert.equal(started.length, 3);
});

test('exit code zero can mean a worker may already be live or a receipt is incomplete', async t => {
  const cases = [
    {dispatchId: 'd1', taskId: 't1', state: 'starting'},
    {dispatchId: 'd2', taskId: 't2', state: 'outcome_unknown', stage: 'turn_start_unobserved', next: 'wait'},
    {taskId: 't3', state: 'ready'},
  ];
  const out = await launch(prepare(work, plan()), path.join(temp(t), 'receipts'), 'mock-orca', async () => ({
    stdout: JSON.stringify({ok: true, result: cases.shift()}), stderr: '',
  }));
  assert.deepEqual(out.map(r => r.check), ['wait-no-resend', 'wait-no-resend', 'reconcile']);
  assert.equal(out[1].receipt.result.next, 'wait');
});

const packs = {
  TechLead: ['onboard', 'decompose', 'swarm', 'chase', 'digest', 'correct', 'reflect'],
  Product: ['grill-me', 'write-a-prd', 'prd-to-issues'],
  Research: ['deep-research'],
  Reviewer: ['review-diff', 'code-review', 'blast-radius', 'interrogate', 'verify-this'],
  Architect: ['architecture-review', 'write-adr', 'blast-radius'],
  Ops: ['ci-investigation', 'release-management'],
};
const localFile = (f, name, file) => path.join(path.dirname(f.files[name]), file);

test('every bot receives only its own referenced procedures and the preview shows the same set', t => {
  for (const config of [home, work]) {
    const f = fixture(t, config);
    const bots = team(config);
    for (const {name} of bots) f.add(name);
    main([config.name, '--bots'], f);
    assert.doesNotMatch(f.lines.join('\n'), /mcp add|structural-search/);
    main([config.name, '--bots', '--apply'], f);
    assert.equal(fs.existsSync(path.join(f.home, '.agents')), false);
    const names = bots.flatMap(b => b.skills);
    assert.equal(new Set(names).size, config === home ? 18 : 20);
    assert.deepEqual(names.filter((s, i) => names.indexOf(s) !== i), ['blast-radius']);
    for (const {name, files, skills, soul} of bots) {
      assert.deepEqual(skills, packs[name]);
      assert.ok(f.lines.some(line => line.startsWith(name + ' ') && line.endsWith(skills.join(', '))));
      const expected = [...skills].sort();
      assert.deepEqual(fs.readdirSync(new URL('./bots/' + name + '/skills/', import.meta.url)).sort(),
        expected.filter(skill => skill !== 'blast-radius'));
      assert.deepEqual(fs.readdirSync(localFile(f, name, 'skills')).sort(), expected);
      for (const [file, text] of Object.entries({...files, 'SOUL.md': soul})) {
        assert.equal(read(localFile(f, name, file)), text);
        assert.ok(!text.includes(fileURLToPath(new URL('.', import.meta.url))));
        for (const [ref] of text.matchAll(/skills\/[\w-]+\/SKILL\.md/g)) assert.ok(files[ref], name + ' missing ' + ref);
      }
    }
  }
});

test('impact analysis is installed as independent copies for Architect and Reviewer only', t => {
  const f = fixture(t);
  for (const {name} of team(home)) f.add(name);
  main(['home', '--bots', '--apply'], f);
  const source = read(new URL('./bots/shared/skills/blast-radius/SKILL.md', import.meta.url)).replaceAll('\r\n', '\n');
  const target = name => localFile(f, name, 'skills/blast-radius/SKILL.md');
  for (const name of Object.keys(f.files)) {
    if (['Architect', 'Reviewer'].includes(name)) assert.equal(read(target(name)), source);
    else assert.ok(!fs.existsSync(target(name)));
  }
  fs.appendFileSync(target('Architect'), 'local note');
  assert.equal(read(target('Reviewer')), source);
  f.calls.length = 0;
  assert.throws(() => main(['home', '--apply'], f), /Preserving local skill file/);
  assert.ok(f.calls.every(args => args[1] === 'list'));
  assert.ok(read(target('Architect')).endsWith('local note'));
});

test('only review owners see the independent route, never Swarm or a duplicate primary model', () => {
  for (const config of [home, work]) {
    const key = 'reviewer-independent';
    const role = config.roles[key];
    const expected = '- ' + key + ' → --agent ' + role.agent + ' --model ' + role.model;
    for (const bot of team(config)) {
      assert.equal(bot.soul.includes(expected), ['TechLead', 'Reviewer'].includes(bot.name));
      if (bot.name === 'TechLead') {
        const routes = JSON.parse(bot.files['skills/swarm/scripts/routes.json']);
        assert.ok(!(key in routes.roles));
      }
    }
    const duplicate = profile(config.name, {profile: config.name, roles: {[key]: config.bots.Reviewer}});
    for (const {soul} of team(duplicate)) assert.ok(!soul.includes('- ' + key + ' →'));
    const oneOff = profile(config.name, {profile: config.name, roles: {
      [key]: {agent: 'pi', model: 'local/alternate'},
    }});
    for (const {name, soul} of team(oneOff)) {
      assert.equal(soul.includes('local/alternate'), ['TechLead', 'Reviewer'].includes(name));
    }
  }
});

test('upgrades a managed pre-pack SOUL using its old receipt and keeps unrelated skills', t => {
  const f = fixture(t);
  const old = 'Earlier managed instructions';
  f.add('TechLead', old);
  const hash = data => createHash('sha256').update(data).digest('hex');
  const key = hash(JSON.stringify(['bot-TechLead', 'TechLead', f.files.TechLead]));
  const state = path.join(f.home, '.orca', 'agents-setup-orca');
  fs.mkdirSync(state);
  const receipt = path.join(state, key + '.sha256');
  fs.writeFileSync(receipt, hash(old));
  const custom = localFile(f, 'TechLead', 'skills/private/SKILL.md');
  fs.mkdirSync(path.dirname(custom), {recursive: true});
  fs.writeFileSync(custom, 'private');
  main(['home', '--bots', '--apply'], f);
  assert.equal(read(custom), 'private');
  assert.equal(read(receipt), hash(team(home)[0].soul));
  assert.equal(read(path.join(state, fs.readdirSync(state).find(p => p.endsWith('.bak')))), old);
  assert.ok(fs.existsSync(localFile(f, 'TechLead', 'skills/swarm/scripts/routes.json')));
});

test('preserve both a pre-existing skill and later local edits even with --adopt', t => {
  const f = fixture(t);
  f.add('TechLead');
  f.add('Reviewer');
  const review = localFile(f, 'Reviewer', 'skills/review-diff/SKILL.md');
  fs.mkdirSync(path.dirname(review), {recursive: true});
  fs.writeFileSync(review, 'mine');
  const apply = (...args) => main(['home', '--apply', ...args], f);
  assert.throws(() => apply(), /Preserving local skill file/);
  assert.equal(read(review), 'mine');
  assert.ok(!fs.existsSync(localFile(f, 'TechLead', 'skills')));
  assert.ok(!fs.existsSync(path.join(f.home, '.agents')));
  assert.ok(f.calls.every(args => args[1] === 'list'));
  fs.unlinkSync(review);
  apply('--bots');
  f.calls.length = 0;
  fs.appendFileSync(review, 'manual edit');
  assert.throws(() => apply('--adopt', 'Reviewer'), /Preserving local skill file/);
  assert.ok(read(review).endsWith('manual edit'));
  assert.ok(f.calls.every(args => args[1] === 'list'));
});

test('reject a linked skills directory before modifying models or writing files', t => {
  const f = fixture(t);
  f.add('Product');
  const outside = temp(t);
  fs.symlinkSync(outside, localFile(f, 'Product', 'skills'), 'junction');
  assert.throws(() => main(['home', '--apply'], f), /real directory/);
  assert.ok(f.calls.every(args => args[1] === 'list'));
  assert.deepEqual(fs.readdirSync(outside), []);
});

test('installed Swarm previews the documented example using only the local profile routes', t => {
  for (const config of [home, work]) {
    const f = fixture(t, config);
    f.add('TechLead');
    main([config.name, '--bots', '--apply'], f);
    const dir = localFile(f, 'TechLead', 'skills/swarm');
    const stack = JSON.parse(read(path.join(dir, 'scripts', 'routes.json')));
    assert.equal(stack.profile, config.name);
    assert.deepEqual(Object.keys(stack.roles).sort(), ['builder-hard', 'builder-medium', 'builder-simple', 'research', 'tester']);
    const example = JSON.parse(read(path.join(dir, 'SKILL.md')).match(/^\{"item":17.+$/m)[0]);
    example.base = plan().base;
    const file = path.join(f.home, 'example plan.json');
    fs.writeFileSync(file, JSON.stringify(example));
    const result = spawnSync(process.execPath, ['skills/swarm/scripts/swarm.mjs', '--plan', file], {
      cwd: path.dirname(f.files.TechLead), encoding: 'utf8', env: {...process.env, ORCA_CLI_COMMAND: 'missing-orca'},
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), prepare(config, example));
    assert.ok(!fs.existsSync(file + '.receipts'));
  }
});

test('Windows finds the native launcher by override, PATH or install folder, in that order', () => {
  const local = 'C:\\Users\\Test User\\AppData\\Local';
  const base = local + '\\Programs\\Orca';
  const installed = base + '\\resources\\bin\\orca.exe';
  const custom = 'D:\\Agent Tools\\bin\\orca.exe';
  const path = 'D:\\Orca RC\\resources\\bin';
  const files = [installed, custom, path + '\\orca.exe', base + '\\orca.exe'];
  const resolve = env => resolveCli('win32', {LOCALAPPDATA: local, ...env}, file => files.includes(file));
  assert.equal(resolve({}), installed);
  assert.equal(resolve({Path: base}), installed);
  assert.equal(resolve({PATH: ';"' + path + '";'}), path + '\\orca.exe');
  assert.equal(resolve({PATH: path, ORCA_CLI_COMMAND: custom}), custom);
  assert.equal(resolve({ORCA_CLI_COMMAND: 'orca'}), installed);
  assert.equal(resolve({ORCA_CLI_COMMAND: custom.replace('.exe', '.cmd')}), custom);
  assert.throws(() => resolve({ORCA_CLI_COMMAND: 'D:\\missing\\orca.exe'}), /ORCA_CLI_COMMAND/);
  const system = 'C:\\Program Files';
  const bundled = system + '\\Orca\\resources\\bin\\orca.exe';
  assert.equal(resolveCli('win32', {ProgramFiles: system}, file => file === bundled), bundled);
});

test('missing Windows CLI gives recovery instructions and never uses an implicit working directory', () => {
  const checked = [];
  assert.throws(() => resolveCli('win32', {PATH: ';.;relative;C:\\empty'}, file => {
    checked.push(file);
    return false;
  }), error => /Settings/.test(error.message) && /ORCA_CLI_COMMAND/.test(error.message));
  assert.ok(checked.every(file => path.win32.isAbsolute(file)));
  assert.equal(resolveCli('linux', {}), 'orca-ide');
  assert.equal(resolveCli('darwin', {}), 'orca');
  assert.equal(resolveCli('linux', {ORCA_CLI_COMMAND: '/a b/cli'}), '/a b/cli');
});

test('setup and installed Swarm use a launcher in a path with spaces outside PATH', t => {
  const f = fixture(t);
  f.add('TechLead');
  main(['home', '--bots', '--apply'], f);
  const bin = path.join(f.home, 'Programs', 'Orca', 'resources', 'bin');
  fs.mkdirSync(bin, {recursive: true});
  const exe = path.join(bin, 'orca.exe');
  const env = {HOME: f.home, USERPROFILE: f.home, LOCALAPPDATA: f.home, PATH: ''};
  if (process.platform === 'win32') {
    // Let Windows exercise the default location without an override.
    env.SystemRoot = process.env.SystemRoot;
    fs.copyFileSync(process.execPath, exe);
  } else {
    env.ORCA_CLI_COMMAND = exe;
    fs.symlinkSync(process.execPath, exe);
  }

  // Node stands in for Orca. It reads the first CLI argument as a script file.
  fs.writeFileSync(path.join(f.home, 'bot'), [
    "if (process.argv[2] !== 'list') process.exit(2);",
    "console.log(JSON.stringify({ok:true,result:{bots:[]}}));",
  ].join('\n'));
  const setup = fileURLToPath(new URL('./setup.mjs', import.meta.url));
  const run = args => spawnSync(process.execPath, args, {cwd: f.home, env, encoding: 'utf8', timeout: 30000});
  const first = run([setup, 'home', '--bots', '--apply']);
  assert.match(first.stderr, /Create the selected bots/);

  fs.writeFileSync(path.join(f.home, 'orchestration'), [
    "if (process.argv[2] !== 'worker-start') process.exit(2);",
    "const spec = process.argv.at(-1);",
    "if (!require('node:fs').existsSync(spec)) process.exit(3);",
    "console.log(JSON.stringify({ok:true,result:{state:'ready',dispatchId:spec,taskId:spec}}));",
  ].join('\n'));
  const file = path.join(f.home, 'plan with spaces.json');
  fs.writeFileSync(file, JSON.stringify(plan()));
  // macOS temporary folders are commonly reached through a symlink.
  const link = path.join(f.home, 'linked bot');
  fs.symlinkSync(path.dirname(f.files.TechLead), link, 'junction');
  const args = [path.join(link, 'skills/swarm/scripts/swarm.mjs'), '--plan', file, '--start'];
  if (process.platform === 'win32') {
    const missing = path.join(f.home, 'missing.exe');
    env.ORCA_CLI_COMMAND = missing;
    const failure = run(args);
    assert.match(failure.stderr, /ORCA_CLI_COMMAND/);
    assert.ok(!fs.existsSync(file + '.receipts'));
    delete env.ORCA_CLI_COMMAND;
  }
  const swarm = run(args);
  assert.equal(swarm.status, 0, swarm.stderr + swarm.stdout);
  assert.deepEqual(JSON.parse(swarm.stdout).results.map(r => r.check), plan().lanes.map(() => 'inspect-receipt'));
});

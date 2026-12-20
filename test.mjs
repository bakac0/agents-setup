import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import activate, {handlers, stateRoot} from './main.mjs';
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
      assert.match(soul, /^## How I work$/m);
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
  const calls = [], bots = [], files = {};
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
  const host = {home: root, root: path.join(root, '.orca'), call(args) {
    calls.push(args);
    assert.equal(args[0], 'bot');
    if (args[1] === 'list') return {bots};
    assert.equal(args[1], 'set');
    const bot = bots.find(b => b.id === field(args, 'bot'));
    const {agent, model, effort} = config.bots[bot.name];
    assert.equal(field(args, 'agent'), agent);
    assert.equal(field(args, 'model'), model);
    assert.equal(field(args, 'effort'), effort || 'default');
    return {bot: {...bot, launch: {model, options: {effort}}}};
  }};
  const status = (profile = config.name) => handlers(host)['team.status']({profile});
  const apply = (overrides = {}) => handlers(host)['team.apply']({
    profile: config.name, manual: false, models: true,
    bots: bots.filter(b => !b.server).map(({name, id}) => ({name, id})), ...overrides,
  });
  return {home:root, files, add, calls, bots, host, status, apply};
}

test('manifest entries run without a build, MCP declarations belong to the plugin', () => {
  const manifest = JSON.parse(read(new URL('./orca-plugin.json', import.meta.url)));
  assert.equal(manifest.main, 'main.mjs');
  assert.equal(manifest.execution, 'trusted-worker');
  assert.deepEqual(manifest.contributes.mcpServers, [
    {name:'projectmem', command:'uvx', args:['--from', 'projectmem==0.3.7', 'pjm-mcp']},
    {name:'context7', url:'https://mcp.context7.com/mcp/oauth'},
  ]);
  const handlers = {};
  activate({panels: {handle(key, fn) { handlers[key] = fn; }}});
  const panel = read(new URL(manifest.contributes.panels[0].entry, import.meta.url));
  const names = [...panel.matchAll(/request\('([a-z.]+)'/g)].map(m => m[1]);
  assert.deepEqual(Object.keys(handlers).sort(), names.sort());
  assert.doesNotThrow(() => new Function(panel.split('<script>')[1].split('</script>')[0]));
});

test('clean profiles only read the roster, and all panel responses are JSON values', async t => {
  const f = fixture(t);
  for (const profile of ['home','work']) {
    const view = await f.status(profile);
    assert.deepEqual(JSON.parse(JSON.stringify(view)), view);
    assert.ok(view.bots.every(b => b.status === 'missing'));
    assert.equal(view.hasLocalBot, false);
    assert.equal(view.skill, 'missing');
  }
  await assert.rejects(() => f.status('../work'), /Select/);
  assert.ok(f.calls.every(args => args[1] === 'list'));
  assert.deepEqual(fs.readdirSync(f.home), []);
});

test('offers only missing local teammates, preserves memory and safely re-applies', async t => {
  const f = fixture(t, work);
  f.add('TechLead', '# TechLead\n\nDescribe TechLead here: what it is for, how it talks, and what it must never do.\n');
  f.bots.push({server:'other', name:'Research'});
  const view = await f.status();
  assert.equal(view.bots[0].status, 'ready');
  assert.deepEqual(JSON.parse(JSON.stringify(view)), view);
  assert.ok(!view.prompt.includes('--name TechLead'));
  assert.equal(view.prompt.match(/create --offer/g).length, 5);
  for (const {name, purpose, route} of team(work).slice(1)) {
    assert.ok(view.prompt.includes('--name ' + name + ' --purpose "' + purpose + '" --agent pi --model ' + route.model));
    f.add(name, '# ' + name + '\n\n' + purpose + '\n\n## Never\n\n' +
      '- Change anything (comments, labels, pull requests, posts anywhere but here) until my owner says I can. I start by reading and reporting only.\n');
  }
  assert.equal((await f.status()).prompt, '');
  assert.ok((await f.apply()).every(r => r.ok));
  assert.equal(f.calls.filter(args => args[1] === 'set').length, 6);
  for (const {name, soul} of team(work)) {
    assert.equal(read(f.files[name]), soul);
    assert.equal(read(localFile(f, name, 'MEMORY.md')), 'private');
  }
  const backups = path.join(f.home, '.orca', 'agents-setup-orca');
  const originals = fs.readdirSync(backups);
  assert.equal(originals.filter(p => p.endsWith('.bak')).length, 6);
  assert.ok((await f.status()).bots.every(b => b.status === 'installed'));
  await f.apply({models:false});
  assert.deepEqual(fs.readdirSync(backups), originals);
  assert.equal(f.calls.filter(args => args[1] === 'set').length, 6);
  assert.ok(!fs.existsSync(path.join(f.home, '.agents')));
});

test('roster, selection, identity, client and local file changes are checked before writes', async t => {
  const f = fixture(t);
  f.add('TechLead');
  f.add('Product', 'custom');
  const blocked = async () => assert.rejects(() => f.apply(), /изменился/);
  await blocked();
  assert.ok((await f.status('work')).bots.slice(0,2).every(b => b.status === 'blocked'));
  fs.writeFileSync(f.files.Product, '# Product');
  f.bots.push({...f.bots[0], name:'techlead'});
  await blocked();
  f.bots.pop();
  await assert.rejects(() => f.apply({bots:[{id:'wrong',name:'TechLead'}]}), /изменился/);
  f.bots[0].id = 'wrong';
  await blocked();
  f.bots[0].id = 'bot-TechLead';
  fs.linkSync(f.files.TechLead, path.join(f.home, 'second'));
  await blocked();
  assert.ok(f.calls.every(args => args[1] === 'list'));
  assert.equal(read(f.files.TechLead), '# TechLead');
  assert.ok(!fs.existsSync(path.join(f.home, '.orca', 'agents-setup-orca')));
});

test('replacing a custom SOUL requires an explicit selection of its current version and keeps a backup', async t => {
  const f = fixture(t);
  f.add('TechLead','first draft');
  const readChoice = async () => {
    const {name,id,status,review} = (await f.status()).bots[0];
    assert.equal(status,'edited');
    return {name,id,replace:review};
  };
  const stale = await readChoice();
  fs.writeFileSync(f.files.TechLead,'owner edit');
  await assert.rejects(() => f.apply({bots:[stale]}),/изменился/);
  assert.equal(read(f.files.TechLead),'owner edit');
  const bots = [await readChoice()];
  assert.ok((await f.apply({bots}))[0].ok);
  const state = path.join(f.home,'.orca','agents-setup-orca');
  assert.equal(read(path.join(state,fs.readdirSync(state).find(p => p.endsWith('.bak')))), 'owner edit');
  assert.equal(read(f.files.TechLead),team(home)[0].soul);
});

test('an orphan is ignored, a CLI outage requires manual selection and never sets models', async t => {
  const f = fixture(t);
  f.add('TechLead');
  const [record] = f.bots.splice(0);
  assert.equal((await f.status()).bots[0].status, 'missing');
  const bots = [{name:record.name, id:record.id}];
  await assert.rejects(() => f.apply({bots}), /изменился/);
  f.host.call = args => { assert.equal(args[1], 'list'); throw Error('ENOENT'); };
  const view = await f.status();
  assert.ok(view.warning);
  assert.ok(view.bots[0].folder.endsWith('TechLead-2'));
  assert.deepEqual(JSON.parse(JSON.stringify(view)), view);
  for (const flag of [{manual:false, models:false}, {manual:true,models:true}]) {
    await assert.rejects(() => f.apply({bots, ...flag}), /изменился/);
  }
  assert.equal(read(f.files.TechLead), '# TechLead');
  assert.deepEqual(await f.apply({bots, manual:true, models:false}), [{name:'TechLead', ok:true}]);
});

test('model failures are visible per bot, do not change its files or prevent an explicit files-only retry', async t => {
  const f = fixture(t);
  f.add('TechLead');
  f.add('Product');
  const call = f.host.call;
  f.host.call = args => args[1] === 'set' && args.includes('bot-TechLead') ? {bot:{id:'wrong'}} : call(args);
  const results = await f.apply();
  assert.deepEqual(results.map(r => r.ok), [false,true]);
  assert.equal(read(f.files.TechLead), '# TechLead');
  assert.equal(read(f.files.Product), team(home)[1].soul);
  await f.apply({models:false, bots:[{id:'bot-TechLead',name:'TechLead'}]});
  assert.equal(read(f.files.TechLead), team(home)[0].soul);
});

test('global installation needs no CLI, touches only ~/.agents/skills and preserves edits and links', t => {
  const f = fixture(t);
  const install = handlers(f.host)['skill.install'];
  const file = path.join(f.home, '.agents','skills','structural-search','SKILL.md');
  assert.equal(install(), 'installed');
  assert.equal(install(), 'installed');
  assert.deepEqual(fs.readdirSync(f.home), ['.agents']);
  assert.deepEqual(fs.readdirSync(path.dirname(path.dirname(file))), ['structural-search']);
  assert.equal(read(file), read(new URL('./skills/structural-search/SKILL.md',import.meta.url)));
  fs.writeFileSync(file, 'mine');
  assert.equal(install(), 'custom');
  assert.equal(read(file), 'mine');
  assert.deepEqual(f.calls, []);
  const outside = temp(t);
  fs.rmSync(path.join(f.home,'.agents'),{recursive:true});
  fs.symlinkSync(outside, path.join(f.home,'.agents'), 'junction');
  assert.throws(install, /real directory/);
  assert.deepEqual(fs.readdirSync(outside), []);
});

test('Windows, Linux and macOS standard profiles and isolated profiles never cross', () => {
  const user = 'C:\\Users\\Me';
  assert.equal(stateRoot(user,{ORCA_USER_DATA_PATH:user+'\\AppData\\Roaming\\Orca'},'win32'),user+'\\.orca');
  assert.equal(stateRoot('/home/a',{ORCA_USER_DATA_PATH:'/home/a/.config/orca-dev'},'linux'),'/home/a/.orca');
  assert.equal(stateRoot('/Users/a',{ORCA_USER_DATA_PATH:'/Users/a/Library/Application Support/Orca'},'darwin'),'/Users/a/.orca');
  assert.equal(stateRoot('/home/a',{ORCA_USER_DATA_PATH:'/test/orca'},'linux'),'/test/orca');
});

test('bundled CLI takes priority over PATH when launched as a plugin', () => {
  for (const [platform, root, exe] of [['win32','D:\\My Tools\\resources','\\bin\\orca.exe'],
    ['linux','/opt/Orca/resources','/bin/orca-ide'],['darwin','/Applications/Orca.app/Contents/Resources','/bin/orca']]) {
    assert.equal(resolveCli(platform,{ORCA_APP_RESOURCES_PATH:root},file => file === root + exe), root + exe);
  }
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

test('every bot receives only its own referenced procedures and the preview shows the same set', async t => {
  for (const config of [home, work]) {
    const f = fixture(t, config);
    const bots = team(config);
    for (const {name} of bots) f.add(name);
    const view = await f.status();
    assert.ok((await f.apply()).every(r => r.ok));
    assert.equal(fs.existsSync(path.join(f.home, '.agents')), false);
    const names = bots.flatMap(b => b.skills);
    assert.equal(new Set(names).size, config === home ? 18 : 20);
    assert.deepEqual(names.filter((s, i) => names.indexOf(s) !== i), ['blast-radius']);
    for (const {name, files, skills, soul} of bots) {
      assert.deepEqual(skills, packs[name]);
      assert.deepEqual(view.bots.find(b => b.name === name).skills, skills);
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

test('impact analysis is installed as independent copies for Architect and Reviewer only', async t => {
  const f = fixture(t);
  for (const {name} of team(home)) f.add(name);
  await f.apply();
  const source = read(new URL('./bots/shared/skills/blast-radius/SKILL.md', import.meta.url)).replaceAll('\r\n', '\n');
  const target = name => localFile(f, name, 'skills/blast-radius/SKILL.md');
  for (const name of Object.keys(f.files)) {
    if (['Architect', 'Reviewer'].includes(name)) assert.equal(read(target(name)), source);
    else assert.ok(!fs.existsSync(target(name)));
  }
  fs.appendFileSync(target('Architect'), 'local note');
  assert.equal(read(target('Reviewer')), source);
  f.calls.length = 0;
  await assert.rejects(() => f.apply(), /изменился/);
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

test('upgrades a managed pre-pack SOUL using its old receipt and keeps unrelated skills', async t => {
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
  await f.apply();
  assert.equal(read(custom), 'private');
  assert.equal(read(receipt), hash(team(home)[0].soul));
  assert.equal(read(path.join(state, fs.readdirSync(state).find(p => p.endsWith('.bak')))), old);
  assert.ok(fs.existsSync(localFile(f, 'TechLead', 'skills/swarm/scripts/routes.json')));
});

test('preserve both a pre-existing skill and later local edits', async t => {
  const f = fixture(t);
  f.add('TechLead');
  f.add('Reviewer');
  const review = localFile(f, 'Reviewer', 'skills/review-diff/SKILL.md');
  fs.mkdirSync(path.dirname(review), {recursive: true});
  fs.writeFileSync(review, 'mine');
  await assert.rejects(() => f.apply(), /изменился/);
  assert.equal(read(review), 'mine');
  assert.ok(!fs.existsSync(localFile(f, 'TechLead', 'skills')));
  assert.ok(f.calls.every(args => args[1] === 'list'));
  fs.unlinkSync(review);
  await f.apply();
  f.calls.length = 0;
  fs.appendFileSync(review, 'manual edit');
  await assert.rejects(() => f.apply(), /изменился/);
  assert.ok(read(review).endsWith('manual edit'));
  assert.ok(f.calls.every(args => args[1] === 'list'));
});

test('reject a linked skills directory before modifying models or writing files', async t => {
  const f = fixture(t);
  f.add('Product');
  const outside = temp(t);
  fs.symlinkSync(outside, localFile(f, 'Product', 'skills'), 'junction');
  await assert.rejects(() => f.apply(), /изменился/);
  assert.ok(f.calls.every(args => args[1] === 'list'));
  assert.deepEqual(fs.readdirSync(outside), []);
});

test('installed Swarm previews the documented example using only the local profile routes', async t => {
  for (const config of [home, work]) {
    const f = fixture(t, config);
    f.add('TechLead');
    await f.apply();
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

test('installed Swarm uses a launcher in a path with spaces outside PATH', async t => {
  const f = fixture(t);
  f.add('TechLead');
  await f.apply();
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
  const run = args => spawnSync(process.execPath, args, {cwd: f.home, env, encoding: 'utf8', timeout: 30000});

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

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {runDoctor, runCli} from './doctor.mjs';

const plugins = ['@dietrichgebert/ponytail@5.3.3', 'superpowers@git+https://github.com/obra/superpowers.git',
  'opencode-plugin-litellm@latest', '@plannotator/opencode@latest', 'opencode-subagent-intervene@latest'];
const pluginTable = [
  'ID                         VERSION  SOURCE',
  '-                          local    /Users/test/cli-packages/node_modules/@rashidrazak/opencode-status-line',
  'opencode-litellm           1.11.0   opencode-plugin-litellm',
  'plannotator                0.29.8   @plannotator/opencode@latest',
  'ponytail                   5.3.3    @dietrichgebert/ponytail@5.3.3',
  'rtk                        local    /Users/test/plugins/rtk.ts',
  'subagent-intervene         1.0.1    opencode-subagent-intervene',
  'superpowers                22f0b46  superpowers@git+https://github.com/obra/superpowers.git',
  'translate-to-english       local    /Users/test/plugins/translate-to-english',
];
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-doctor-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const configDir = path.join(root, 'config'), repoRoot = path.join(root, 'repo'), home = path.join(root, 'home');
  const write = (file, value) => {
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
  };
  const roles = {roles: [{name: 'orchestrator', permissions: 'orchestrator'}, {name: 'planner', permissions: 'planner'},
    {name: 'reviewer', permissions: 'reviewer'}], permissionSets: {
    orchestrator: [{action: 'edit', resource: '*', effect: 'deny'}, {action: 'subagent', resource: 'planner', effect: 'allow'}],
    planner: [{action: 'edit', resource: '*', effect: 'deny'}], reviewer: [{action: 'edit', resource: '*', effect: 'deny'}],
  }};
  write(path.join(repoRoot, 'myagents/roles.json'), roles);
  for (const profile of ['work', 'home']) write(path.join(repoRoot, `profiles/${profile}.json`), {
    profile, agents: Object.fromEntries(roles.roles.map(role => [role.name, {model: 'test/model'}])),
    translator: {model: profile === 'work' ? 'test/model' : 'other/model'},
  });
  for (const role of roles.roles) write(path.join(configDir, `agents/${role.name}.md`), '---\nmodel: "test/model"\n---\nagent');
  write(path.join(configDir, 'stack-profile'), 'work\n');
  write(path.join(configDir, 'stack-state.json'), {schemaVersion: 1, managedAgents: roles.roles.map(r => `${r.name}.md`), plugins: {}});
  write(path.join(repoRoot, 'AGENTS.md'), 'agents-setup local policy\n');
  write(path.join(repoRoot, 'myagents/global.md'), 'policy\n');
  write(path.join(configDir, 'AGENTS.md'), '<!-- agent-stack:begin -->\npolicy\n<!-- agent-stack:end -->\n');
  write(path.join(repoRoot, 'skills.json'), {skills: [{name: 'local', source: './myskills', skill: 'local'}]});
  write(path.join(repoRoot, 'myskills/local/SKILL.md'), 'skill');
  write(path.join(home, '.agents/.vercel-skillstack.json'), {schemaVersion: 1, names: ['local']});
  write(path.join(home, '.config/ponytail/config.json'), {defaultMode: 'manual'});
  write(path.join(configDir, 'opencode.jsonc'), {plugins, experimental: {location_idle_timeout: '5 minutes'},
    mcp: {servers: {context7: {}, serena: {}}}});
  for (const name of ['index.ts', 'lib.mjs']) write(path.join(configDir, `plugins/translate-to-english/${name}`), '// plugin');
  write(path.join(configDir, 'plugins/translate-to-english/config.json'), {model: 'test/model'});
  const calls = [];
  const runner = (cmd, args) => {
    calls.push([cmd, args]);
    const key = [cmd, ...args].join(' ');
    const stdout = {'node --version': 'v22.20.0', 'git --version': 'git version 2.50.0', 'opencode --version': '2.2.5',
      'uv --version': 'uv 0.9.0', 'playwright --version': 'Version 1.56.0', 'ast-grep --version': 'ast-grep 0.40.0',
      'opencode plugin list': plugins.join('\n'), 'opencode mcp list': 'context7 connected\nserena connected',
      'opencode models': 'test/model\nother/model'}[key];
    return {status: stdout === undefined ? 1 : 0, stdout: stdout || '', stderr: ''};
  };
  const options = {configDir, repoRoot, home, profile: 'work', runner};
  return {root, configDir, repoRoot, home, roles, options, calls, write,
    run: overrides => runDoctor({...options, ...overrides})};
}
const check = (results, id) => {
  const result = results.find(item => item.id === id);
  assert.ok(result, `Missing check ${id}`);
  return result;
};

test('healthy installation passes; default execution never requests models or changes files', t => {
  const f = fixture(t);
  const snapshot = dir => fs.readdirSync(dir, {recursive: true}).filter(p => fs.statSync(path.join(dir, p)).isFile())
    .map(p => [p, fs.readFileSync(path.join(dir, p), 'utf8')]);
  const before = snapshot(f.root);
  const results = f.run();
  assert.deepEqual(results.filter(r => ['FAIL', 'WARN'].includes(r.status)), []);
  assert.equal(check(results, 'models').status, 'SKIP');
  assert.equal(f.calls.some(([cmd, args]) => cmd === 'opencode' && args[0] === 'models'), false);
  assert.deepEqual(snapshot(f.root), before);
});

test('symlinked config directory warns about unverified junction semantics', t => {
  const f = fixture(t);
  assert.equal(check(f.run(), 'config.symlink').status, 'PASS');
  const link = path.join(f.root, 'config-link');
  try {fs.symlinkSync(f.configDir, link, 'dir');}
  catch (error) {
    if (['EPERM', 'EACCES', 'ENOSYS'].includes(error.code)) return t.skip(`symlink unsupported: ${error.code}`);
    throw error;
  }
  const result = check(f.run({configDir: link}), 'config.symlink');
  assert.equal(result.status, 'WARN');
  assert.match(result.detail, /symlink/);
  assert.match(result.remediation, /Windows/);
});

test('missing managed agent warns and names a backup restore hint', t => {
  const f = fixture(t);
  fs.unlinkSync(path.join(f.configDir, 'agents/planner.md'));
  const results = f.run();
  assert.equal(check(results, 'agents.deployed').status, 'WARN');
  assert.equal(check(results, 'state.agents').status, 'WARN');
  assert.match(check(results, 'state.agents').remediation, /stack-backups/);
});

for (const [name, extra, id, status] of [
  ['retired registration', 'opencode-beads@1.0.0', 'plugins.retired', 'WARN'],
  ['duplicate registration', '@dietrichgebert/ponytail@5.3.3', 'plugins.duplicates', 'FAIL'],
]) test(`${name} is diagnosed from configuration even with a healthy runtime list`, t => {
  const f = fixture(t);
  f.write(path.join(f.configDir, 'opencode.jsonc'), {plugins: [...plugins, extra]});
  assert.equal(check(f.run(), id).status, status);
});

test('missing translator library fails independently of other checks', t => {
  const f = fixture(t);
  fs.unlinkSync(path.join(f.configDir, 'plugins/translate-to-english/lib.mjs'));
  const results = f.run();
  assert.equal(check(results, 'translator.lib').status, 'FAIL');
  assert.equal(check(results, 'node').status, 'PASS');
});

test('orchestrator self-dispatch fails, including a wildcard allow', t => {
  const f = fixture(t);
  for (const resource of ['orchestrator', '*']) {
    const roles = structuredClone(f.roles);
    roles.permissionSets.orchestrator.push({action: 'subagent', resource, effect: 'allow'});
    f.write(path.join(f.repoRoot, 'myagents/roles.json'), roles);
    assert.equal(check(f.run(), 'permissions').status, 'FAIL');
  }
});

test('offline skips every runtime probe even when model checking is requested', t => {
  const f = fixture(t);
  const results = f.run({offline: true, withModel: true});
  assert.deepEqual(f.calls, []);
  for (const id of ['git', 'opencode', 'uv', 'playwright', 'ast-grep', 'mcp.context7', 'mcp.serena', 'rtk', 'models']) {
    assert.equal(check(results, id).status, 'SKIP', id);
  }
  assert.equal(check(results, 'plugins.required').status, 'PASS');
});

test('model checking performs one listing, normalizes variants, and warns about unavailable models', t => {
  const f = fixture(t);
  const profile = JSON.parse(fs.readFileSync(path.join(f.repoRoot, 'profiles/home.json')));
  profile.agents.planner.model = 'test/model#high';
  profile.agents.reviewer.model = 'missing/model';
  f.write(path.join(f.repoRoot, 'profiles/home.json'), profile);
  const result = check(f.run({withModel: true, profile: 'home'}), 'models');
  assert.equal(result.status, 'WARN');
  assert.match(result.detail, /missing\/model/);
  assert.doesNotMatch(result.detail, /test\/model#high/);
  assert.equal(f.calls.filter(([cmd, args]) => cmd === 'opencode' && args[0] === 'models').length, 1);
});

test('home-only-catalog validates only the selected profile without inference', t => {
  const f = fixture(t);
  const homeProfile = JSON.parse(fs.readFileSync(path.join(f.repoRoot, 'profiles/home.json')));
  for (const agent of Object.values(homeProfile.agents)) agent.model = 'other/model';
  f.write(path.join(f.repoRoot, 'profiles/home.json'), homeProfile);
  const runner = (cmd, args) => cmd === 'opencode' && args[0] === 'models' ?
    {status: 0, stdout: 'other/model', stderr: ''} : f.options.runner(cmd, args);
  const work = check(f.run({withModel: true, profile: 'work', runner}), 'models');
  assert.equal(work.status, 'WARN');
  assert.match(work.detail, /test\/model/);
  assert.doesNotMatch(work.detail, /other\/model/);
  const home = check(f.run({withModel: true, profile: 'home', runner}), 'models');
  assert.equal(home.status, 'PASS');
  assert.match(home.detail, /selected home profile/);
  assert.match(home.detail, /catalog only.*inference not tested/i);
  assert.equal(f.calls.filter(([cmd, args]) => cmd === 'opencode' && args[0] === 'models').length, 0);
});

test('wrong-home-translator fails with selected expected and actual IDs', t => {
  const f = fixture(t);
  f.write(path.join(f.configDir, 'plugins/translate-to-english/config.json'), {model: 'litellm/gpt-6-luna'});
  const result = check(f.run({profile: 'home'}), 'translator.config');
  assert.equal(result.status, 'FAIL');
  assert.match(result.detail, /expected other\/model/i);
  assert.match(result.detail, /actual litellm\/gpt-6-luna/i);
});

test('installed-model-drift reports configured and installed variants', t => {
  const f = fixture(t);
  const profile = JSON.parse(fs.readFileSync(path.join(f.repoRoot, 'profiles/work.json')));
  profile.agents.planner.model = 'test/model#high';
  f.write(path.join(f.repoRoot, 'profiles/work.json'), profile);
  const result = check(f.run(), 'agents.models');
  assert.equal(result.status, 'WARN');
  assert.match(result.detail, /planner/);
  assert.match(result.detail, /configured test\/model#high/);
  assert.match(result.detail, /installed test\/model/);
});

test('CLI JSON is valid with matching ids and failures alone map to exit one', t => {
  const f = fixture(t);
  const invoke = argv => {
    let stdout = '', stderr = '';
    const code = runCli(argv, {...f.options, stdout: text => {stdout += text;}, stderr: text => {stderr += text;}});
    return {code, stdout, stderr};
  };
  const json = invoke(['--json', '--offline']);
  assert.equal(json.code, 0);
  assert.deepEqual(JSON.parse(json.stdout).map(r => r.id), f.run({offline: true}).map(r => r.id));
  assert.match(json.stderr, /\d+ passed, \d+ warned, 0 failed, \d+ skipped/);
  fs.unlinkSync(path.join(f.configDir, 'agents/planner.md'));
  assert.equal(invoke(['--offline']).code, 0);
  fs.unlinkSync(path.join(f.configDir, 'plugins/translate-to-english/lib.mjs'));
  assert.equal(invoke(['--offline']).code, 1);
  assert.equal(invoke(['--unknown']).code, 1);
  assert.equal(invoke(['--help']).code, 0);
});

test('malformed files and throwing runners do not abort subsequent checks', t => {
  const f = fixture(t);
  f.write(path.join(f.configDir, 'opencode.jsonc'), '{ broken');
  f.write(path.join(f.repoRoot, 'myagents/roles.json'), '{ broken');
  const results = f.run({runner: () => {throw Error('unavailable');}});
  assert.equal(check(results, 'config').status, 'FAIL');
  assert.equal(check(results, 'roles').status, 'FAIL');
  assert.equal(check(results, 'translator.lib').status, 'PASS');
});

test('missing deployment directory and skill state are recoverable warnings', t => {
  const f = fixture(t);
  fs.rmSync(path.join(f.configDir, 'agents'), {recursive: true});
  fs.unlinkSync(path.join(f.home, '.agents/.vercel-skillstack.json'));
  const results = f.run();
  assert.equal(check(results, 'agents.deployed').status, 'WARN');
  assert.equal(check(results, 'skills.state').status, 'WARN');
});

test('missing local skill fails while unavailable optional tools warn with install commands', t => {
  const f = fixture(t);
  fs.unlinkSync(path.join(f.repoRoot, 'myskills/local/SKILL.md'));
  const runner = (cmd, args) => ['uv', 'playwright', 'playwright-cli', 'ast-grep', 'sg'].includes(cmd) ?
    {status: 1, stdout: ''} : f.options.runner(cmd, args);
  const results = f.run({runner});
  assert.equal(check(results, 'skills.local').status, 'FAIL');
  for (const [id, command] of [['uv', 'brew install uv'], ['playwright', 'npm install -g @playwright/cli'], ['ast-grep', 'npm install -g @ast-grep/cli']]) {
    assert.equal(check(results, id).status, 'WARN');
    assert.equal(check(results, id).remediation, command);
  }
});

for (const [version, expected] of [['2.2.4', 'FAIL'], ['2.2.5', 'PASS'], ['2.9.9', 'PASS'], ['3.0.0', 'FAIL'], ['2.2.5-beta', 'FAIL']]) {
  test(`OpenCode version ${version}: ${expected}`, t => {
    const f = fixture(t);
    const runner = (cmd, args) => cmd === 'opencode' && args[0] === '--version' ? {status: 0, stdout: version} : f.options.runner(cmd, args);
    assert.equal(check(f.run({runner}), 'opencode').status, expected);
  });
}

test('runtime plugin and MCP lists are parsed with tree decorations and config fallback', t => {
  const f = fixture(t);
  const runner = (cmd, args) => {
    if (cmd === 'opencode' && args[0] === 'plugin') return {status: 0, stdout: pluginTable.map(line => `├ ${line}`).join('\n')};
    if (cmd === 'opencode' && args[0] === 'mcp') return {status: 0, stdout: '├ context7 connected\n└ serena connected'};
    return f.options.runner(cmd, args);
  };
  const results = f.run({runner});
  assert.equal(check(results, 'plugins.required').status, 'PASS');
  assert.equal(check(results, 'mcp.serena').status, 'PASS');
  const unavailable = f.run({runner: (cmd, args) => args[0] === 'plugin' ? {status: 1} : f.options.runner(cmd, args)});
  assert.equal(check(unavailable, 'plugins.required').status, 'PASS');
});

const pluginOutput = (f, stdout) => f.run({runner: (cmd, args) =>
  cmd === 'opencode' && args[0] === 'plugin' ? {status: 0, stdout} : f.options.runner(cmd, args)});

test('plugin table source column satisfies every required identity and not the display id', t => {
  const f = fixture(t);
  const empty = path.join(f.configDir, 'opencode.jsonc');
  f.write(empty, {plugins: []});
  const results = pluginOutput(f, pluginTable.join('\n'));
  assert.equal(check(results, 'plugins.required').status, 'PASS');
  assert.equal(check(results, 'plugins.required').detail, 'Every required plugin is registered.');
  assert.equal(check(results, 'ponytail.registered').status, 'PASS');
  assert.equal(check(results, 'plugins.retired').status, 'PASS');
  assert.equal(check(results, 'plugins.duplicates').status, 'PASS');
  const displayOnly = pluginOutput(f, ['ID  VERSION  SOURCE', 'ponytail  5.3.3  ponytail'].join('\n'));
  assert.equal(check(displayOnly, 'plugins.required').status, 'FAIL');
  assert.match(check(displayOnly, 'plugins.required').detail, /@dietrichgebert\/ponytail/);
});

test('local-path rows parse without crashing', t => {
  const f = fixture(t);
  const [header, thirdParty, translator] = [pluginTable[0], pluginTable[5], pluginTable[8]];
  const results = pluginOutput(f, [header, thirdParty, translator].join('\n'));
  assert.equal(check(results, 'plugins.runtime').status, 'PASS');
  assert.match(check(results, 'plugins.runtime').detail, /^2 runtime plugin registrations parsed\.$/);
  assert.doesNotMatch(check(results, 'plugins.required').detail, /could not read/);
});

test('duplicate package rows still fail', t => {
  const f = fixture(t);
  const row = 'ponytail  5.3.3  @dietrichgebert/ponytail@5.3.3';
  const results = pluginOutput(f, [pluginTable[0], row, row].join('\n'));
  assert.equal(check(results, 'plugins.duplicates').status, 'FAIL');
});

test('empty or garbage plugin output skips required instead of failing', t => {
  const f = fixture(t);
  fs.unlinkSync(path.join(f.configDir, 'opencode.jsonc'));
  for (const stdout of ['', '<garbage> %%% ###']) {
    const results = pluginOutput(f, stdout);
    assert.equal(check(results, 'plugins.runtime').status, 'SKIP');
    assert.equal(check(results, 'plugins.required').status, 'SKIP');
  }
});

test('source-policy-not-runtime labels permission validation without claiming enforcement', t => {
  const f = fixture(t);
  const result = check(f.run(), 'permissions');
  assert.equal(result.status, 'PASS');
  assert.match(result.detail, /source policy/i);
  assert.match(result.detail, /runtime enforcement (?:is )?not verified/i);
  assert.doesNotMatch(result.detail, /runtime enforcement (?:is )?(?:verified|enabled)/i);
});

test('permission safety checks reject edit allow, missing reviewer deny, and execute deny', t => {
  const f = fixture(t);
  for (const mutate of [
    roles => roles.permissionSets.orchestrator.push({action: 'edit', resource: '*', effect: 'allow'}),
    roles => {roles.permissionSets.reviewer = [];},
    roles => roles.permissionSets.planner.push({action: 'execute', resource: '*', effect: 'deny'}),
  ]) {
    const roles = structuredClone(f.roles);
    mutate(roles);
    f.write(path.join(f.repoRoot, 'myagents/roles.json'), roles);
    assert.equal(check(f.run(), 'permissions').status, 'FAIL');
  }
});

test('repository AGENTS.md is a marker-free source and passes', t => {
  const f = fixture(t);
  const results = f.run();
  assert.equal(check(results, 'instructions.repo').status, 'PASS');
  assert.equal(check(results, 'instructions.deployed').status, 'PASS');
});

test('repository AGENTS.md containing managed markers fails', t => {
  const f = fixture(t);
  f.write(path.join(f.repoRoot, 'AGENTS.md'), '<!-- agent-stack:begin -->\npolicy\n<!-- agent-stack:end -->\n');
  assert.equal(check(f.run(), 'instructions.repo').status, 'FAIL');
});

for (const [name, content] of [
  ['duplicated begin marker', '<!-- agent-stack:begin -->\npolicy\n<!-- agent-stack:begin -->\n<!-- agent-stack:end -->\n'],
  ['zero markers', 'policy\n'],
]) test(`deployed AGENTS.md with ${name} fails`, t => {
  const f = fixture(t);
  f.write(path.join(f.configDir, 'AGENTS.md'), content);
  assert.equal(check(f.run(), 'instructions.deployed').status, 'FAIL');
});

test('deployed AGENTS.md drift from global source warns while unmanaged text is preserved', t => {
  const f = fixture(t);
  f.write(path.join(f.configDir, 'AGENTS.md'), 'Personal before\n<!-- agent-stack:begin -->\nolder policy\n<!-- agent-stack:end -->\nPersonal after\n');
  assert.equal(check(f.run(), 'instructions.deployed').status, 'WARN');
  f.write(path.join(f.configDir, 'AGENTS.md'), 'Personal before\n<!-- agent-stack:begin -->\npolicy\n<!-- agent-stack:end -->\nPersonal after\n');
  assert.equal(check(f.run(), 'instructions.deployed').status, 'PASS');
});

test('absent deployed AGENTS.md warns with the installer command', t => {
  const f = fixture(t);
  fs.unlinkSync(path.join(f.configDir, 'AGENTS.md'));
  const result = check(f.run(), 'instructions.deployed');
  assert.equal(result.status, 'WARN');
  assert.equal(result.remediation, 'run node bin/install.mjs --profile work');
});

test('profile drift, instruction budget, and unmanaged agents are reported by name', t => {
  const f = fixture(t);
  const profile = JSON.parse(fs.readFileSync(path.join(f.repoRoot, 'profiles/work.json')));
  delete profile.agents.planner;
  profile.agents.unknown = {model: 'test/model'};
  f.write(path.join(f.repoRoot, 'profiles/work.json'), profile);
  f.write(path.join(f.configDir, 'agents/custom.md'), 'unmanaged');
  f.write(path.join(f.configDir, 'AGENTS.md'), `<!-- agent-stack:begin -->\n${'policy\n'.repeat(151)}<!-- agent-stack:end -->\n`);
  const results = f.run();
  assert.equal(check(results, 'profile.work.models').status, 'FAIL');
  assert.match(check(results, 'profile.work.models').detail, /planner.*unknown/);
  assert.equal(check(results, 'instructions.deployed').status, 'WARN');
  assert.match(check(results, 'agents.deployed').detail, /custom.md/);
});

test('offline review pairs use the selected profile and compare both reviewer roles', t => {
  const f = fixture(t);
  const review = profile => check(runDoctor({profile, configDir: f.configDir, home: f.home, offline: true}), 'profile.review');
  const home = review('home');
  assert.equal(home.status, 'PASS', home.detail);
  assert.match(home.detail, /builder-medium -> reviewer-independent\b/);
  assert.match(home.detail, /builder-worker -> reviewer-independent\b/);
  assert.match(home.detail, /builder-hard -> reviewer,/);
  const work = review('work');
  assert.equal(work.status, 'PASS', work.detail);
  assert.match(work.detail, /builder-medium -> reviewer,/);
});

test('same-base variants and opaque routes cannot establish cross-model review', t => {
  const f = fixture(t);
  f.roles.roles.push({name: 'builder-hard', permissions: 'builder'});
  const file = path.join(f.repoRoot, 'profiles/home.json');
  const profile = JSON.parse(fs.readFileSync(file, 'utf8'));
  profile.agents['builder-hard'] = {model: 'openai/gpt-6.3-astra#high'};
  profile.agents.reviewer.model = 'openai/gpt-6.3-astra#medium';
  profile.agents['reviewer-independent'] = {model: 'litellm/auto'};
  f.roles.roles.push({name: 'reviewer-independent', permissions: 'reviewer'});
  f.write(path.join(f.repoRoot, 'myagents/roles.json'), f.roles);
  f.write(file, profile);
  const result = check(f.run({profile: 'home', offline: true}), 'profile.review');
  assert.equal(result.status, 'WARN');
  assert.match(result.detail, /independence unverified for builder-hard/i);
  assert.deepEqual(f.calls, []);
});

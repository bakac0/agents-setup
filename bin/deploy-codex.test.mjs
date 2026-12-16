import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {deployCodex} from './deploy-codex.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('Codex deployment preserves local settings, adopts matching roles and is idempotent', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-codex-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const rules = path.join(dir, 'AGENTS.md');
  const config = path.join(dir, 'config.toml');
  fs.writeFileSync(rules, '# My local instructions\n');
  fs.writeFileSync(config, 'model = "local-model"\n');
  const options = {codexHome: dir, profile: 'home', uv: 'uv', existingMcp: ['context7']};
  deployCodex({...options, dryRun: true});
  assert.deepEqual(fs.readdirSync(dir).sort(), ['AGENTS.md', 'config.toml']);
  deployCodex(options);
  const instructions = fs.readFileSync(rules, 'utf8');
  assert.ok(instructions.startsWith('# My local instructions\n'));
  assert.match(instructions, /^# (?:Engineering Lead|Orchestrator)\b/m);
  const global = fs.readFileSync(path.join(root, 'myagents/global.md'), 'utf8').trim();
  assert.equal(instructions.split(global).length - 1, 1);
  assert.doesNotMatch(instructions, /Do not create `\.projectmem\/`/);
  assert.equal(fs.readdirSync(path.join(dir, 'agents')).length, 13);
  const configText = fs.readFileSync(config, 'utf8');
  assert.match(configText, /^model = "local-model"/);
  assert.match(configText, /\[mcp_servers.serena\]/);
  assert.doesNotMatch(configText, /\[mcp_servers.context7\]/);
  const entries = fs.readdirSync(dir);
  deployCodex({...options, existingMcp: ['context7', 'serena']});
  assert.deepEqual(fs.readdirSync(dir), entries);
  assert.equal(fs.readFileSync(rules, 'utf8'), instructions);
  assert.equal(fs.readFileSync(config, 'utf8'), configText);
});

test('install-all does nothing when neither client is installed', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'no-agents-clients-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const result = spawnSync(process.execPath, ['bin/install.mjs'], {
    encoding: 'utf8',
    env: {...process.env, PATH: dir, CODEX_HOME: path.join(dir, 'codex'), OPENCODE_CONFIG_DIR: path.join(dir, 'opencode')},
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Neither Codex nor OpenCode/);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('Codex-only dry run can preview a fresh CODEX_HOME without invoking Codex', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-only-preview-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const windows = process.platform === 'win32';
  const commands = windows ? ['codex.cmd', 'npm.cmd', 'git.exe', 'node.exe', 'uv.exe'] : ['codex', 'npm', 'git', 'node', 'uv'];
  for (const command of commands) {
    fs.writeFileSync(path.join(dir, command), windows ? '@exit /b 19\r\n' : '#!/bin/sh\nexit 19\n', {mode: 0o755});
  }
  const codexHome = path.join(dir, 'codex-home');
  const opencodeHome = path.join(dir, 'opencode-home');
  const result = spawnSync(process.execPath, ['bin/install.mjs', '--profile', 'home', '--dry-run'], {
    encoding: 'utf8',
    env: {...process.env, PATH: dir, CODEX_HOME: codexHome, OPENCODE_CONFIG_DIR: opencodeHome},
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /OpenCode not found/);
  assert.match(result.stdout, /scope: global \| agents: codex/);
  assert.match(result.stdout, /Codex profile home: 13 specialists/);
  assert.equal(fs.existsSync(codexHome), false);
  assert.equal(fs.existsSync(opencodeHome), false);
});

test('worker-primary-codex-excluded keeps every Builder subagent but generates no worker specialist', t => {
  const roles = JSON.parse(fs.readFileSync(path.join(root, 'myagents/roles.json'), 'utf8')).roles;
  assert.equal(roles.find(role => role.name === 'builder-worker')?.mode, 'primary');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-codex-worker-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  deployCodex({codexHome: dir, profile: 'home', uv: 'uv', existingMcp: ['context7', 'serena']});
  const agents = fs.readdirSync(path.join(dir, 'agents'));
  assert.equal(agents.includes('builder-worker.toml'), false);
  for (const name of ['builder-simple.toml', 'builder-medium.toml', 'builder-hard.toml']) {
    assert.equal(agents.includes(name), true, name);
  }
});

test('codex-work-inherits leaves model and reasoning effort to the session', t => {
  const profile = JSON.parse(fs.readFileSync(path.join(root, 'profiles/work.json'), 'utf8'));
  assert.equal(profile.agents['builder-worker']?.model, profile.agents['builder-medium'].model);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-codex-work-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  deployCodex({codexHome: dir, profile: 'work', uv: 'uv', existingMcp: ['context7', 'serena']});
  for (const name of ['builder-medium.toml', 'builder-hard.toml', 'reviewer.toml']) {
    const text = fs.readFileSync(path.join(dir, 'agents', name), 'utf8');
    assert.doesNotMatch(text, /^model\s*=/m, name);
    assert.doesNotMatch(text, /^model_reasoning_effort\s*=/m, name);
  }
});

test('upgrading retires only owned Codex roles', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-profile-switch-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const options = {codexHome: dir, uv: 'uv', existingMcp: ['context7', 'serena']};
  const agents = path.join(dir, 'agents');
  fs.mkdirSync(agents);
  const retired = path.join(agents, 'old-specialist.toml');
  fs.writeFileSync(retired, '# Managed by agents-setup\nname = "old-specialist"\n');
  const userAgent = path.join(agents, 'custom.toml');
  fs.writeFileSync(userAgent, 'name = "custom"\n');
  deployCodex({...options, profile: 'home'});
  assert.equal(fs.existsSync(retired), false);
  assert.equal(fs.readFileSync(userAgent, 'utf8'), 'name = "custom"\n');
  assert.ok(fs.readdirSync(path.join(dir, 'stack-backups'), {recursive: true}).some(file => file.endsWith('old-specialist.toml')));
});

test('home specialists split each OpenCode selector into Codex model and effort', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-home-models-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const {agents} = JSON.parse(fs.readFileSync(path.join(root, 'profiles/home.json'), 'utf8'));
  const {roles} = JSON.parse(fs.readFileSync(path.join(root, 'myagents/roles.json'), 'utf8'));
  deployCodex({codexHome: dir, profile: 'home', uv: 'uv', existingMcp: ['context7', 'serena']});
  for (const {name, mode} of roles) {
    if (mode !== 'subagent') continue;
    const toml = fs.readFileSync(path.join(dir, 'agents', name + '.toml'), 'utf8');
    const model = /^model = "([^"]+)"$/m.exec(toml)?.[1];
    const effort = /^model_reasoning_effort = "([^"]+)"$/m.exec(toml)?.[1];
    assert.ok(model && effort, name);
    assert.equal('openai/' + model + '#' + effort, agents[name].model, name);
  }
  assert.equal(fs.existsSync(path.join(dir, 'config.toml')), false);
});

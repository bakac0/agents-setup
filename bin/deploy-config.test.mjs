import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mk = () => fs.mkdtempSync(path.join(os.tmpdir(), 'agent-deploy-'));
const run = (config, args = [], env = {}) => {
  const clean = {...process.env};
  delete clean.AGENT_STACK_PROFILE;
  return spawnSync(process.execPath, [path.join(root, 'bin/deploy-config.mjs'), '--config-dir', config, ...args], {
    encoding: 'utf8',
    env: {...clean, ...env},
  });
};
const snapshot = dir => Object.fromEntries(
  fs.readdirSync(dir, {recursive: true})
    .filter(name => fs.statSync(path.join(dir, name)).isFile())
    .map(name => [name, fs.readFileSync(path.join(dir, name), 'utf8')]),
);
const managedAgents = config => JSON.parse(fs.readFileSync(path.join(config, 'stack-state.json'), 'utf8')).managedAgents;

for (const [profile, prefix] of [['work', 'litellm/'], ['home', 'openai/']]) {
  test(`${profile} injects every model, persists profile and is idempotent`, () => {
    const config = mk();
    try {
      const first = run(config, ['--profile', profile]);
      assert.equal(first.status, 0, first.stderr);
      assert.equal(fs.readFileSync(path.join(config, 'stack-profile'), 'utf8').trim(), profile);
      const translator = path.join(config, 'plugins', 'translate-to-english');
      const profileConfig = JSON.parse(fs.readFileSync(path.join(root, 'profiles', `${profile}.json`), 'utf8'));
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(translator, 'config.json'), 'utf8')), {
        enabled: true, model: profileConfig.translator.model, timeoutMs: 45000, translateAll: false, cachePerSession: true,
      });
      assert.equal(fs.readFileSync(path.join(translator, 'lib.mjs'), 'utf8'), fs.readFileSync(path.join(root, 'plugins/translate-to-english/lib.mjs'), 'utf8'));
      const agentsDir = path.join(config, 'agents');
      const names = fs.readdirSync(agentsDir).filter(name => name.endsWith('.md'));
      assert.equal(names.length, 15);
      assert.deepEqual(managedAgents(config), [...names].sort());
      for (const name of names) {
        const text = fs.readFileSync(path.join(agentsDir, name), 'utf8');
        assert.match(text, new RegExp(`^---\\n[\\s\\S]*?^model: ["']?${prefix}`, 'm'));
        assert.equal(/^permissions?:/m.test(text.split('---\n')[1]), false, `${name} must inherit OpenCode permissions`);
      }
      assert.match(first.stdout, /backup directory created before any write/i);
      const before = snapshot(config);
      const second = run(config);
      assert.equal(second.status, 0, second.stderr);
      assert.deepEqual(snapshot(config), before);
    } finally {
      fs.rmSync(config, {recursive: true, force: true});
    }
  });
}

test('home deployment preserves local inbox configuration byte-identically', () => {
  const config = mk();
  try {
    const inboxConfig = path.join(config, 'work-inbox.json');
    const original = JSON.stringify({schemaVersion: 1, inboxDir: '/work/inbox', backlogCli: '/work/backlog', projects: {}}, null, 2) + '\n';
    fs.writeFileSync(inboxConfig, original);
    const result = run(config, ['--profile', 'home']);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.readFileSync(inboxConfig, 'utf8'), original);
  } finally {
    fs.rmSync(config, {recursive: true, force: true});
  }
});

test('global-md-deployment preserves unmanaged text and allows consuming-project memory', () => {
  const config = mk();
  try {
    fs.writeFileSync(path.join(config, 'AGENTS.md'), 'Personal before\n');
    const result = run(config, ['--profile', 'work']);
    assert.equal(result.status, 0, result.stderr);
    const deployed = fs.readFileSync(path.join(config, 'AGENTS.md'), 'utf8');
    const global = fs.readFileSync(path.join(root, 'myagents/global.md'), 'utf8').trim();
    const local = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
    assert.ok(deployed.startsWith('Personal before\n\n<!-- agent-stack:begin -->\n'));
    assert.equal(deployed.split(global).length - 1, 1);
    assert.equal(deployed.split('<!-- agent-stack:begin -->').length - 1, 1);
    assert.equal(deployed.split('<!-- agent-stack:end -->').length - 1, 1);
    assert.match(global, /\.projectmem\/plans/);
    assert.match(global, /first relevant use/);
    assert.match(global, /never overwrite existing project policy/i);
    assert.doesNotMatch(global, /Do not create `\.projectmem\/`/);
    assert.match(local, /Do not create `\.projectmem\/`/);
  } finally {
    fs.rmSync(config, {recursive: true, force: true});
  }
});

test('missing, empty and unknown profiles fail without writes; legacy skills exits 2', () => {
  const config = mk();
  try {
    for (const args of [[], ['--profile', ''], ['--profile', 'other'], ['--profile']]) {
      const result = run(config, args);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /work.*home/);
      assert.deepEqual(fs.readdirSync(config), []);
    }
    assert.equal(run(config, ['--skills']).status, 2);
  } finally {
    fs.rmSync(config, {recursive: true, force: true});
  }
});

test('flag overrides environment which overrides persisted profile', () => {
  const config = mk();
  try {
    fs.writeFileSync(path.join(config, 'stack-profile'), 'home\n');
    assert.equal(run(config, [], {AGENT_STACK_PROFILE: 'work'}).status, 0);
    assert.equal(fs.readFileSync(path.join(config, 'stack-profile'), 'utf8').trim(), 'work');
    assert.equal(run(config, ['--profile', 'home'], {AGENT_STACK_PROFILE: 'work'}).status, 0);
    assert.equal(fs.readFileSync(path.join(config, 'stack-profile'), 'utf8').trim(), 'home');
    const translatorConfig = path.join('plugins', 'translate-to-english', 'config.json');
    assert.equal(JSON.parse(fs.readFileSync(path.join(config, translatorConfig), 'utf8')).model, 'openai/gpt-6-luna');
    const backups = path.join(config, 'stack-backups');
    assert.ok(fs.readdirSync(backups).some(stamp => {
      const file = path.join(backups, stamp, translatorConfig);
      return fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8')).model === 'litellm/gpt-6-luna';
    }));
  } finally {
    fs.rmSync(config, {recursive: true, force: true});
  }
});

test('preserves unmanaged Markdown agents byte-identically without backing them up', () => {
  const config = mk();
  try {
    const agentsDir = path.join(config, 'agents');
    fs.mkdirSync(agentsDir);
    fs.writeFileSync(path.join(agentsDir, 'personal.md'), 'user');
    fs.writeFileSync(path.join(agentsDir, 'notes.txt'), 'keep');
    fs.writeFileSync(path.join(config, 'AGENTS.md'), 'Personal instructions\n');
    const plugin = path.join(config, 'plugins', 'translate-to-english');
    fs.mkdirSync(plugin, {recursive: true});
    fs.writeFileSync(path.join(plugin, 'config.json'), '{}');

    const result = run(config, ['--profile', 'work']);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /preserved unmanaged agent personal\.md/);
    assert.equal(fs.readFileSync(path.join(agentsDir, 'personal.md'), 'utf8'), 'user');
    assert.equal(fs.readFileSync(path.join(agentsDir, 'notes.txt'), 'utf8'), 'keep');
    assert.match(fs.readFileSync(path.join(config, 'AGENTS.md'), 'utf8'), /^Personal instructions/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(plugin, 'config.json'), 'utf8')).model, 'litellm/gpt-6-luna');
    assert.equal(managedAgents(config).includes('personal.md'), false);
    const backupFiles = fs.readdirSync(path.join(config, 'stack-backups'), {recursive: true});
    const configBackup = backupFiles.find(name => name.endsWith(path.join('plugins', 'translate-to-english', 'config.json')));
    assert.ok(configBackup);
    assert.equal(fs.readFileSync(path.join(config, 'stack-backups', configBackup), 'utf8'), '{}');
    assert.equal(backupFiles.some(name => name.endsWith(`${path.sep}personal.md`) || name === 'personal.md'), false);

    const before = snapshot(config);
    const second = run(config);
    assert.equal(second.status, 0, second.stderr);
    assert.match(second.stdout, /preserved unmanaged agent personal\.md/);
    assert.deepEqual(snapshot(config), before);
  } finally {
    fs.rmSync(config, {recursive: true, force: true});
  }
});

const legacy = ['builder-expert.md', 'reviewer-fast.md', 'tester.md', 'repo-scout.md'];

test('legacy agents are preserved by default and the prune hint prints once', () => {
  const config = mk();
  try {
    const agentsDir = path.join(config, 'agents');
    fs.mkdirSync(agentsDir);
    const originals = Object.fromEntries([...legacy, 'personal.md'].map(name => [name, `user ${name}\n`]));
    for (const [name, content] of Object.entries(originals)) fs.writeFileSync(path.join(agentsDir, name), content);

    const result = run(config, ['--profile', 'work']);
    assert.equal(result.status, 0, result.stderr);
    for (const [name, content] of Object.entries(originals)) {
      assert.equal(fs.readFileSync(path.join(agentsDir, name), 'utf8'), content, name);
    }
    const hints = result.stdout.split('\n').filter(line => line.includes('legacy agents present:'));
    assert.equal(hints.length, 1);
    for (const name of legacy) assert.ok(hints[0].includes(name.slice(0, -3)), name);
    assert.match(hints[0], /rerun with --prune-legacy to back them up and remove them/);
    for (const name of Object.keys(originals)) assert.equal(managedAgents(config).includes(name), false, name);
  } finally {
    fs.rmSync(config, {recursive: true, force: true});
  }
});

test('--prune-legacy moves exactly the retired agents to the run backup', () => {
  const config = mk();
  try {
    const agentsDir = path.join(config, 'agents');
    fs.mkdirSync(agentsDir);
    const contents = Object.fromEntries([...legacy, 'personal.md'].map(name => [name, `user ${name}\n`]));
    for (const [name, content] of Object.entries(contents)) fs.writeFileSync(path.join(agentsDir, name), content);

    const result = run(config, ['--profile', 'work', '--prune-legacy']);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.match(/removed legacy agent .* \(backed up\)/g)?.length, 4);
    const stamps = fs.readdirSync(path.join(config, 'stack-backups'));
    assert.equal(stamps.length, 1);
    const saved = path.join(config, 'stack-backups', stamps[0], 'agents');
    assert.deepEqual(fs.readdirSync(saved).sort(), [...legacy].sort());
    for (const name of legacy) {
      assert.equal(fs.readFileSync(path.join(saved, name), 'utf8'), contents[name], name);
      assert.equal(fs.existsSync(path.join(agentsDir, name)), false, name);
      assert.doesNotMatch(result.stdout, new RegExp(`preserved unmanaged agent ${name.replace('.', '\\.')}`));
      assert.equal(managedAgents(config).includes(name), false, name);
    }
    assert.equal(fs.readFileSync(path.join(agentsDir, 'personal.md'), 'utf8'), contents['personal.md']);
    assert.equal(managedAgents(config).includes('personal.md'), false);
    assert.equal(managedAgents(config).length, 15);
  } finally {
    fs.rmSync(config, {recursive: true, force: true});
  }
});

test('--dry-run --prune-legacy prints the prune plan without moving or backing up', () => {
  const config = mk();
  try {
    const agentsDir = path.join(config, 'agents');
    fs.mkdirSync(agentsDir);
    for (const name of [...legacy, 'personal.md']) fs.writeFileSync(path.join(agentsDir, name), `user ${name}\n`);
    const before = snapshot(config);

    const result = run(config, ['--profile', 'work', '--dry-run', '--prune-legacy']);
    assert.equal(result.status, 0, result.stderr);
    for (const name of legacy) {
      assert.match(result.stdout, new RegExp(`DRY RUN: prune legacy agent .*${name.replace('.', '\\.')} -> .*`), name);
      assert.equal(fs.existsSync(path.join(agentsDir, name)), true, name);
    }
    assert.doesNotMatch(result.stdout, /removed legacy agent/);
    assert.deepEqual(snapshot(config), before);
    assert.equal(fs.existsSync(path.join(config, 'stack-backups')), false);
  } finally {
    fs.rmSync(config, {recursive: true, force: true});
  }
});

test('a managed legacy agent survives generic pruning unless --prune-legacy is set', () => {
  const config = mk();
  try {
    const agentsDir = path.join(config, 'agents');
    fs.mkdirSync(agentsDir);
    const agent = path.join(agentsDir, 'tester.md');
    fs.writeFileSync(agent, 'personal tester\n');
    fs.writeFileSync(path.join(config, 'stack-state.json'), JSON.stringify({
      schemaVersion: 1, managedAgents: ['tester.md'], plugins: {},
    }));

    const preserved = run(config, ['--profile', 'work']);
    assert.equal(preserved.status, 0, preserved.stderr);
    assert.equal(fs.readFileSync(agent, 'utf8'), 'personal tester\n');
    assert.match(preserved.stdout, /legacy agents present:.*tester/);
    assert.match(preserved.stdout, /rerun with --prune-legacy/);

    const pruned = run(config, ['--prune-legacy']);
    assert.equal(pruned.status, 0, pruned.stderr);
    assert.match(pruned.stdout, /removed legacy agent tester \(backed up\)/);
    assert.equal(fs.existsSync(agent), false);
    const backups = path.join(config, 'stack-backups');
    const saved = fs.readdirSync(backups, {recursive: true})
      .filter(name => name.endsWith(path.join('agents', 'tester.md')));
    assert.equal(saved.length, 1);
    assert.equal(fs.readFileSync(path.join(backups, saved[0]), 'utf8'), 'personal tester\n');
  } finally {
    fs.rmSync(config, {recursive: true, force: true});
  }
});

test('a legacy-named file that is a current role is never pruned', () => {
  const dir = mk();
  try {
    const repo = path.join(dir, 'repo');
    const config = path.join(dir, 'config');
    fs.mkdirSync(path.join(repo, 'bin', 'lib'), {recursive: true});
    fs.mkdirSync(path.join(repo, 'profiles'));
    for (const file of ['deploy-config.mjs', 'profile.mjs']) {
      fs.copyFileSync(path.join(root, 'bin', file), path.join(repo, 'bin', file));
    }
    for (const file of ['agents.mjs', 'config.mjs', 'jsonc.mjs', 'proc.mjs', 'state.mjs']) {
      fs.copyFileSync(path.join(root, 'bin', 'lib', file), path.join(repo, 'bin', 'lib', file));
    }
    fs.copyFileSync(path.join(root, 'AGENTS.md'), path.join(repo, 'AGENTS.md'));
    fs.cpSync(path.join(root, 'plugins', 'translate-to-english'), path.join(repo, 'plugins', 'translate-to-english'), {recursive: true});
    fs.cpSync(path.join(root, 'myagents'), path.join(repo, 'myagents'), {recursive: true});
    fs.copyFileSync(path.join(root, 'profiles', 'work.json'), path.join(repo, 'profiles', 'work.json'));
    const rolesPath = path.join(repo, 'myagents', 'roles.json');
    const roles = JSON.parse(fs.readFileSync(rolesPath, 'utf8'));
    roles.roles.find(role => role.name === 'analyst').name = 'tester';
    fs.writeFileSync(rolesPath, JSON.stringify(roles));
    const profilePath = path.join(repo, 'profiles', 'work.json');
    const profile = JSON.parse(fs.readFileSync(profilePath, 'utf8'));
    profile.agents.tester = profile.agents.analyst;
    delete profile.agents.analyst;
    fs.writeFileSync(profilePath, JSON.stringify(profile));

    const invoke = args => {
      const clean = {...process.env};
      delete clean.AGENT_STACK_PROFILE;
      return spawnSync(process.execPath, [path.join(repo, 'bin/deploy-config.mjs'), '--config-dir', config, ...args], {
        encoding: 'utf8', env: clean,
      });
    };
    const first = invoke(['--profile', 'work']);
    assert.equal(first.status, 0, first.stderr);
    const agent = path.join(config, 'agents', 'tester.md');
    const generated = fs.readFileSync(agent, 'utf8');
    assert.ok(managedAgents(config).includes('tester.md'));

    const pruned = invoke(['--prune-legacy']);
    assert.equal(pruned.status, 0, pruned.stderr);
    assert.doesNotMatch(pruned.stdout, /prune legacy agent .*tester\.md/);
    assert.doesNotMatch(pruned.stdout, /removed legacy agent tester/);
    assert.equal(fs.readFileSync(agent, 'utf8'), generated);
    assert.ok(managedAgents(config).includes('tester.md'));
    const backupFiles = fs.readdirSync(path.join(config, 'stack-backups'), {recursive: true});
    assert.equal(backupFiles.some(name => name.endsWith(path.join('agents', 'tester.md'))), false);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('unmanaged generated-name collisions fail before any write and list every file', () => {
  const config = mk();
  try {
    const agentsDir = path.join(config, 'agents');
    fs.mkdirSync(agentsDir);
    fs.writeFileSync(path.join(agentsDir, 'analyst.md'), 'personal analyst');
    fs.writeFileSync(path.join(agentsDir, 'planner.md'), 'personal planner');
    const before = snapshot(config);
    const result = run(config, ['--profile', 'work']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /analyst\.md/);
    assert.match(result.stderr, /planner\.md/);
    assert.match(result.stderr, /rerun with --adopt to back up and take ownership/);
    assert.deepEqual(snapshot(config), before);
    assert.equal(fs.existsSync(path.join(config, 'stack-backups')), false);
    assert.equal(fs.existsSync(path.join(config, 'stack-state.json')), false);
  } finally {
    fs.rmSync(config, {recursive: true, force: true});
  }
});

test('--adopt backs up an existing agent and replaces it without permission overrides', () => {
  const config = mk();
  try {
    const agentsDir = path.join(config, 'agents');
    fs.mkdirSync(agentsDir);
    const agent = path.join(agentsDir, 'analyst.md');
    const previous = '---\npermissions:\n- action: "edit"\n  resource: "*"\n  effect: deny\n---\n\nPersonal analyst\n';
    fs.writeFileSync(agent, previous);
    const result = run(config, ['--profile', 'work', '--adopt']);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(/^permissions?:/m.test(fs.readFileSync(agent, 'utf8').split('---\n')[1]), false);
    assert.ok(managedAgents(config).includes('analyst.md'));
    const backups = path.join(config, 'stack-backups');
    const stamp = fs.readdirSync(backups)[0];
    assert.equal(fs.readFileSync(path.join(backups, stamp, 'agents', 'analyst.md'), 'utf8'), previous);
  } finally {
    fs.rmSync(config, {recursive: true, force: true});
  }
});

test('identical unmanaged agent content still refuses without --adopt', () => {
  const reference = mk();
  const config = mk();
  try {
    const deployed = run(reference, ['--profile', 'work']);
    assert.equal(deployed.status, 0, deployed.stderr);
    const content = fs.readFileSync(path.join(reference, 'agents', 'analyst.md'));
    const agentsDir = path.join(config, 'agents');
    fs.mkdirSync(agentsDir);
    const agent = path.join(agentsDir, 'analyst.md');
    fs.writeFileSync(agent, content);
    const result = run(config, ['--profile', 'work']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /analyst\.md/);
    assert.match(result.stderr, /rerun with --adopt/);
    assert.deepEqual(fs.readFileSync(agent), content);
    assert.equal(fs.existsSync(path.join(config, 'stack-state.json')), false);
    assert.equal(fs.existsSync(path.join(config, 'stack-backups')), false);
  } finally {
    fs.rmSync(reference, {recursive: true, force: true});
    fs.rmSync(config, {recursive: true, force: true});
  }
});

test('an unmanaged dangling symlink refuses deployment and remains a symlink', t => {
  const dir = mk();
  try {
    const config = path.join(dir, 'config');
    const agentsDir = path.join(config, 'agents');
    fs.mkdirSync(agentsDir, {recursive: true});
    const agent = path.join(agentsDir, 'analyst.md');
    const missingTarget = path.join(dir, 'missing-target.md');
    try {fs.symlinkSync(missingTarget, agent, 'file');}
    catch (error) {
      if (['EPERM', 'EACCES', 'ENOSYS'].includes(error.code)) return t.skip(`symlink unsupported: ${error.code}`);
      throw error;
    }
    const result = run(config, ['--profile', 'work']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /analyst\.md/);
    assert.match(result.stderr, /rerun with --adopt/);
    assert.equal(fs.lstatSync(agent).isSymbolicLink(), true);
    assert.equal(fs.readlinkSync(agent), missingTarget);
    assert.equal(fs.existsSync(missingTarget), false);
    assert.deepEqual(fs.readdirSync(config), ['agents']);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('--adopt backs up a dangling symlink itself and writes a regular file', t => {
  const dir = mk();
  try {
    const config = path.join(dir, 'config');
    const agentsDir = path.join(config, 'agents');
    fs.mkdirSync(agentsDir, {recursive: true});
    const agent = path.join(agentsDir, 'analyst.md');
    const missingTarget = path.join(dir, 'missing-target.md');
    try {fs.symlinkSync(missingTarget, agent, 'file');}
    catch (error) {
      if (['EPERM', 'EACCES', 'ENOSYS'].includes(error.code)) return t.skip(`symlink unsupported: ${error.code}`);
      throw error;
    }
    const dry = run(config, ['--profile', 'work', '--dry-run', '--adopt']);
    assert.equal(dry.status, 0, dry.stderr);
    assert.equal(fs.lstatSync(agent).isSymbolicLink(), true);
    assert.equal(fs.existsSync(path.join(config, 'stack-backups')), false);

    const result = run(config, ['--profile', 'work', '--adopt']);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.lstatSync(agent).isFile(), true);
    assert.equal(fs.lstatSync(agent).isSymbolicLink(), false);
    assert.ok(managedAgents(config).includes('analyst.md'));
    const backups = path.join(config, 'stack-backups');
    const stamp = fs.readdirSync(backups)[0];
    const saved = path.join(backups, stamp, 'agents', 'analyst.md');
    assert.equal(fs.lstatSync(saved).isSymbolicLink(), true);
    assert.equal(fs.readlinkSync(saved), missingTarget);
    assert.equal(fs.existsSync(missingTarget), false);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('dry-run refuses an unmanaged collision without writing', () => {
  const config = mk();
  try {
    const agentsDir = path.join(config, 'agents');
    fs.mkdirSync(agentsDir);
    fs.writeFileSync(path.join(agentsDir, 'analyst.md'), 'personal analyst');
    const before = snapshot(config);
    const result = run(config, ['--profile', 'work', '--dry-run']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /analyst\.md/);
    assert.match(result.stderr, /rerun with --adopt to back up and take ownership/);
    assert.deepEqual(snapshot(config), before);
    assert.equal(fs.existsSync(path.join(config, 'stack-backups')), false);
  } finally {
    fs.rmSync(config, {recursive: true, force: true});
  }
});

test('agent destinations cannot escape the resolved agents directory', async () => {
  const {resolveAgentDestination} = await import('./deploy-config.mjs');
  const config = mk();
  try {
    const agentsDir = path.join(config, 'agents');
    assert.equal(resolveAgentDestination(agentsDir, 'analyst.md'), path.join(path.resolve(agentsDir), 'analyst.md'));
    for (const file of ['../victim.md', '../../victim.md', path.join(config, 'victim.md')]) {
      assert.throws(() => resolveAgentDestination(agentsDir, file), /outside.*agents directory/, file);
    }
  } finally {
    fs.rmSync(config, {recursive: true, force: true});
  }
});

test('a symlinked agents directory confines resolved writes to its link target', t => {
  const dir = mk();
  try {
    const config = path.join(dir, 'config');
    const outside = path.join(dir, 'outside');
    fs.mkdirSync(config);
    fs.mkdirSync(outside);
    const link = path.join(config, 'agents');
    try {fs.symlinkSync(outside, link, 'dir');}
    catch (error) {
      if (['EPERM', 'EACCES', 'ENOSYS'].includes(error.code)) return t.skip(`symlink unsupported: ${error.code}`);
      throw error;
    }
    const realOutside = fs.realpathSync(outside);
    const dry = run(config, ['--profile', 'work', '--dry-run']);
    assert.equal(dry.status, 0, dry.stderr);
    assert.ok(dry.stdout.includes(`DRY RUN: write ${path.join(realOutside, 'analyst.md')}`), dry.stdout);
    assert.deepEqual(fs.readdirSync(outside), []);

    const result = run(config, ['--profile', 'work']);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.lstatSync(link).isSymbolicLink(), true);
    const names = managedAgents(config);
    assert.equal(names.length, 15);
    assert.deepEqual(fs.readdirSync(outside).sort(), [...names].sort());
    for (const name of names) assert.equal(fs.lstatSync(path.join(outside, name)).isFile(), true, name);
    assert.equal(fs.existsSync(path.join(config, 'victim.md')), false);
    assert.equal(fs.existsSync(path.join(dir, 'victim.md')), false);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('dry-run resolves missing agents ancestors and rejects a parent escape after resolution', async t => {
  const dir = mk();
  try {
    const realConfig = path.join(dir, 'real-config');
    const configLink = path.join(dir, 'config-link');
    fs.mkdirSync(realConfig);
    try {fs.symlinkSync(realConfig, configLink, 'dir');}
    catch (error) {
      if (['EPERM', 'EACCES', 'ENOSYS'].includes(error.code)) return t.skip(`symlink unsupported: ${error.code}`);
      throw error;
    }
    const result = run(configLink, ['--profile', 'work', '--dry-run']);
    assert.equal(result.status, 0, result.stderr);
    const realAgents = path.join(fs.realpathSync(realConfig), 'agents');
    assert.ok(result.stdout.includes(`DRY RUN: write ${path.join(realAgents, 'analyst.md')}`), result.stdout);
    const {resolveAgentDestination} = await import('./deploy-config.mjs');
    assert.throws(() => resolveAgentDestination(realAgents, '../victim.md'), /outside.*agents directory/);
    assert.deepEqual(fs.readdirSync(realConfig), []);
    assert.equal(fs.existsSync(path.join(dir, 'victim.md')), false);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('an unsafe --agents-dir role is rejected before backup, writes or state mutation', () => {
  const dir = mk();
  try {
    const config = path.join(dir, 'config');
    const source = path.join(dir, 'source');
    fs.mkdirSync(config);
    fs.writeFileSync(path.join(config, 'AGENTS.md'), 'personal instructions\n');
    fs.cpSync(path.join(root, 'myagents'), source, {recursive: true});
    const rolesPath = path.join(source, 'roles.json');
    const roles = JSON.parse(fs.readFileSync(rolesPath, 'utf8'));
    roles.roles.find(role => role.name === 'analyst').name = '../victim';
    fs.writeFileSync(rolesPath, JSON.stringify(roles));
    const before = snapshot(config);
    const result = run(config, ['--profile', 'work', '--agents-dir', source]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Invalid role name/);
    assert.deepEqual(snapshot(config), before);
    assert.equal(fs.existsSync(path.join(config, 'stack-state.json')), false);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('uses an alternate generated source and prunes only previously managed agents', () => {
  const config = mk();
  try {
    const agentsDir = path.join(config, 'agents');
    fs.mkdirSync(agentsDir);
    fs.writeFileSync(path.join(agentsDir, 'ghost.md'), 'managed stale');
    fs.writeFileSync(path.join(agentsDir, 'personal.md'), 'user');
    fs.writeFileSync(path.join(config, 'stack-state.json'), JSON.stringify({
      schemaVersion: 1, managedAgents: ['ghost.md'], plugins: {},
    }));
    const source = path.join(config, 'source-agents');
    fs.cpSync(path.join(root, 'myagents'), source, {recursive: true});
    const rolesPath = path.join(source, 'roles.json');
    const roles = JSON.parse(fs.readFileSync(rolesPath, 'utf8'));
    roles.roles.find(role => role.name === 'analyst').description = 'Alternate generated analyst';
    fs.writeFileSync(rolesPath, JSON.stringify(roles));

    const result = run(config, ['--profile', 'work', '--agents-dir', source]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /removed ghost\.md \(backed up\)/);
    assert.doesNotMatch(result.stdout, /removed personal\.md/);
    assert.equal(fs.existsSync(path.join(agentsDir, 'ghost.md')), false);
    assert.equal(fs.readFileSync(path.join(agentsDir, 'personal.md'), 'utf8'), 'user');
    assert.match(fs.readFileSync(path.join(agentsDir, 'analyst.md'), 'utf8'), /Alternate generated analyst/);
    assert.equal(managedAgents(config).includes('ghost.md'), false);
    assert.equal(managedAgents(config).length, 15);
    const backups = path.join(config, 'stack-backups');
    const stamp = fs.readdirSync(backups)[0];
    assert.equal(fs.readFileSync(path.join(backups, stamp, 'agents', 'ghost.md'), 'utf8'), 'managed stale');
    const personalBackups = fs.readdirSync(backups, {recursive: true})
      .filter(name => name.endsWith(`${path.sep}personal.md`) || name === 'personal.md');
    assert.deepEqual(personalBackups, []);
  } finally {
    fs.rmSync(config, {recursive: true, force: true});
  }
});

test('dry-run prints writes, pruning and preservation without changing any bytes', () => {
  const config = mk();
  try {
    const agentsDir = path.join(config, 'agents');
    fs.mkdirSync(agentsDir);
    fs.writeFileSync(path.join(agentsDir, 'ghost.md'), 'managed stale');
    fs.writeFileSync(path.join(agentsDir, 'personal.md'), 'user');
    fs.writeFileSync(path.join(config, 'AGENTS.md'), 'Personal instructions\n');
    fs.writeFileSync(path.join(config, 'stack-state.json'), JSON.stringify({schemaVersion: 1, managedAgents: ['ghost.md'], plugins: {}}));
    const before = snapshot(config);
    const result = run(config, ['--profile', 'work', '--dry-run']);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /DRY RUN:.*write/i);
    assert.match(result.stdout, /DRY RUN:.*prune.*ghost\.md/i);
    assert.match(result.stdout, /preserved unmanaged agent personal\.md/);
    assert.deepEqual(snapshot(config), before);
    assert.equal(fs.existsSync(path.join(config, 'stack-backups')), false);
  } finally {
    fs.rmSync(config, {recursive: true, force: true});
  }
});

test('restore copies the selected backup and untracks restored agents without deleting it', () => {
  const config = mk();
  try {
    const agentsDir = path.join(config, 'agents');
    fs.mkdirSync(agentsDir);
    const agent = path.join(agentsDir, 'analyst.md');
    const original = 'original analyst\ncomplete backup contents\n';
    fs.writeFileSync(agent, original);
    const deployed = run(config, ['--profile', 'work', '--adopt']);
    assert.equal(deployed.status, 0, deployed.stderr);
    assert.notEqual(fs.readFileSync(agent, 'utf8'), original);
    assert.ok(managedAgents(config).includes('analyst.md'));
    const backups = path.join(config, 'stack-backups');
    const stamp = fs.readdirSync(backups)[0];
    assert.ok(stamp);
    fs.writeFileSync(agent, 'corrupted');

    const restored = run(config, ['--restore', stamp]);
    assert.equal(restored.status, 0, restored.stderr);
    assert.match(restored.stdout, /restored.*analyst\.md/i);
    assert.equal(fs.readFileSync(agent, 'utf8'), original);
    assert.equal(managedAgents(config).includes('analyst.md'), false);
    assert.equal(fs.readFileSync(path.join(backups, stamp, 'agents', 'analyst.md'), 'utf8'), original);
    assert.equal(fs.existsSync(path.join(backups, stamp)), true);
    const restoreStamp = fs.readdirSync(backups).find(name => name.startsWith(`${stamp}-restore-`));
    assert.ok(restoreStamp);
    assert.equal(fs.readFileSync(path.join(backups, restoreStamp, 'agents', 'analyst.md'), 'utf8'), 'corrupted');
  } finally {
    fs.rmSync(config, {recursive: true, force: true});
  }
});

test('home profile restore preserves local inbox configuration byte-identically', () => {
  const config = mk();
  try {
    const stamp = '2026-01-01T00-00-00-000Z-home';
    const backup = path.join(config, 'stack-backups', stamp);
    fs.mkdirSync(backup, {recursive: true});
    fs.writeFileSync(path.join(backup, 'stack-profile'), 'home\n');
    fs.writeFileSync(path.join(config, 'stack-profile'), 'work\n');
    fs.writeFileSync(path.join(config, 'stack-state.json'), JSON.stringify({schemaVersion: 1, managedAgents: [], plugins: {}}));
    const inboxConfig = path.join(config, 'work-inbox.json');
    const original = JSON.stringify({schemaVersion: 1, inboxDir: '/work/inbox', backlogCli: '/work/backlog', projects: {}}, null, 2) + '\n';
    fs.writeFileSync(inboxConfig, original);
    const result = run(config, ['--restore', stamp]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.readFileSync(path.join(config, 'stack-profile'), 'utf8'), 'home\n');
    assert.equal(fs.readFileSync(inboxConfig, 'utf8'), original);
  } finally {
    fs.rmSync(config, {recursive: true, force: true});
  }
});

test('restore refuses a missing stamp with exit 1 and no writes', () => {
  const config = mk();
  try {
    const before = snapshot(config);
    const result = run(config, ['--restore', 'not-a-backup']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /backup.*not found/i);
    assert.deepEqual(snapshot(config), before);
  } finally {
    fs.rmSync(config, {recursive: true, force: true});
  }
});

test('restore preflight rejects a non-regular source before any write or journal', t => {
  const dir = mk();
  try {
    const config = path.join(dir, 'config');
    const stamp = '2026-01-01T00-00-00-000Z-test';
    const backupAgents = path.join(config, 'stack-backups', stamp, 'agents');
    const agentsDir = path.join(config, 'agents');
    fs.mkdirSync(backupAgents, {recursive: true});
    fs.mkdirSync(agentsDir, {recursive: true});
    fs.writeFileSync(path.join(agentsDir, 'analyst.md'), 'current analyst');
    fs.writeFileSync(path.join(agentsDir, 'planner.md'), 'current planner');
    fs.writeFileSync(path.join(backupAgents, 'analyst.md'), 'restored analyst');
    const externalSource = path.join(dir, 'external-source.md');
    fs.writeFileSync(externalSource, 'restored planner');
    try {fs.symlinkSync(externalSource, path.join(backupAgents, 'planner.md'), 'file');}
    catch (error) {
      if (['EPERM', 'EACCES', 'ENOSYS'].includes(error.code)) return t.skip(`symlink unsupported: ${error.code}`);
      throw error;
    }
    fs.writeFileSync(path.join(config, 'stack-state.json'), JSON.stringify({
      schemaVersion: 1, managedAgents: ['analyst.md', 'planner.md'], plugins: {},
    }));
    const before = snapshot(config);
    const result = run(config, ['--restore', stamp]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /restore source.*planner\.md/i);
    assert.match(result.stderr, /regular file/i);
    assert.deepEqual(snapshot(config), before);
    assert.equal(fs.existsSync(path.join(config, 'stack-restore.json')), false);
    assert.deepEqual(fs.readdirSync(path.join(config, 'stack-backups')), [stamp]);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('an interrupted restore journal unmanages affected files on the next deploy', async t => {
  const dir = mk();
  try {
    const config = path.join(dir, 'config');
    const stamp = '2026-01-01T00-00-00-000Z-test';
    const backupAgents = path.join(config, 'stack-backups', stamp, 'agents');
    const agentsDir = path.join(config, 'agents');
    fs.mkdirSync(backupAgents, {recursive: true});
    fs.mkdirSync(agentsDir, {recursive: true});
    fs.writeFileSync(path.join(backupAgents, 'ghost.md'), 'restored ghost');
    fs.writeFileSync(path.join(backupAgents, 'old.md'), 'restored old');
    fs.writeFileSync(path.join(agentsDir, 'ghost.md'), 'current ghost');
    fs.writeFileSync(path.join(agentsDir, 'old.md'), 'current old');
    fs.writeFileSync(path.join(config, 'stack-state.json'), JSON.stringify({
      schemaVersion: 1, managedAgents: ['ghost.md', 'old.md'], plugins: {},
    }));

    const {restoreBackup} = await import('./deploy-config.mjs');
    const originalRename = fs.renameSync;
    t.mock.method(fs, 'renameSync', (from, to) => {
      if (path.resolve(to) === path.join(agentsDir, 'old.md')) throw Error('simulated mid-restore failure');
      return originalRename(from, to);
    });
    assert.throws(() => restoreBackup({configDir: config, stamp}), /simulated mid-restore failure/);

    const journal = path.join(config, 'stack-restore.json');
    assert.deepEqual(JSON.parse(fs.readFileSync(journal, 'utf8')), {
      stamp, files: ['agents/ghost.md', 'agents/old.md'],
    });
    assert.equal(fs.readFileSync(path.join(agentsDir, 'ghost.md'), 'utf8'), 'restored ghost');
    assert.equal(fs.readFileSync(path.join(agentsDir, 'old.md'), 'utf8'), 'current old');
    assert.deepEqual(managedAgents(config), ['ghost.md', 'old.md']);

    const beforeDry = snapshot(config);
    const dry = run(config, ['--profile', 'work', '--dry-run']);
    assert.equal(dry.status, 0, dry.stderr);
    assert.ok(`${dry.stdout}${dry.stderr}`.includes('WARN: previous restore was interrupted; affected files are now unmanaged'));
    assert.deepEqual(snapshot(config), beforeDry);
    assert.deepEqual(managedAgents(config), ['ghost.md', 'old.md']);

    const deployed = run(config, ['--profile', 'work']);
    assert.equal(deployed.status, 0, deployed.stderr);
    assert.ok(`${deployed.stdout}${deployed.stderr}`.includes('WARN: previous restore was interrupted; affected files are now unmanaged'));
    assert.match(deployed.stdout, /preserved unmanaged agent ghost\.md/);
    assert.match(deployed.stdout, /preserved unmanaged agent old\.md/);
    assert.equal(fs.readFileSync(path.join(agentsDir, 'ghost.md'), 'utf8'), 'restored ghost');
    assert.equal(fs.readFileSync(path.join(agentsDir, 'old.md'), 'utf8'), 'current old');
    assert.equal(managedAgents(config).includes('ghost.md'), false);
    assert.equal(managedAgents(config).includes('old.md'), false);
    assert.equal(fs.existsSync(journal), false);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('Bash installer validates persisted, environment and flag profiles before installing packages', () => {
  const dir = mk();
  try {
    const fake = path.join(dir, 'fake');
    fs.mkdirSync(fake);
    for (const name of ['npm', 'git', 'opencode']) {
      fs.writeFileSync(path.join(fake, name), '#!/bin/sh\necho invalid-version\n', {mode: 0o755});
    }
    const env = {...process.env, PATH: fake + path.delimiter + process.env.PATH, OPENCODE_CONFIG_DIR: dir};
    delete env.AGENT_STACK_PROFILE;
    const invoke = (args = [], extra = {}) => spawnSync('/bin/bash', [path.join(root, 'bin/install-all.sh'), ...args], {
      encoding: 'utf8', env: {...env, ...extra},
    });
    const missing = invoke();
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /work.*home/);
    assert.equal(invoke(['--profile', 'invalid']).status, 2);
    for (const [args, extra] of [[['--profile', 'work'], {}], [[], {AGENT_STACK_PROFILE: 'home'}]]) {
      const result = invoke(args, extra);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /Stable OpenCode/);
    }
    fs.writeFileSync(path.join(dir, 'stack-profile'), 'home\n');
    assert.match(invoke().stderr, /Stable OpenCode/);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('missing profile files and agent model mappings fail before deployment', () => {
  const dir = mk();
  try {
    const repo = path.join(dir, 'repo');
    const config = path.join(dir, 'config');
    fs.mkdirSync(path.join(repo, 'bin', 'lib'), {recursive: true});
    fs.mkdirSync(path.join(repo, 'profiles'));
    for (const file of ['deploy-config.mjs', 'profile.mjs']) {
      fs.copyFileSync(path.join(root, 'bin', file), path.join(repo, 'bin', file));
    }
    for (const file of ['agents.mjs', 'config.mjs', 'jsonc.mjs', 'proc.mjs', 'state.mjs']) {
      fs.copyFileSync(path.join(root, 'bin', 'lib', file), path.join(repo, 'bin', 'lib', file));
    }
    const invoke = () => spawnSync(process.execPath, [path.join(repo, 'bin/deploy-config.mjs'), '--profile', 'work', '--config-dir', config], {encoding: 'utf8'});
    const missing = invoke();
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /Missing profiles\/work.json/);
    assert.equal(fs.existsSync(config), false);
    fs.writeFileSync(path.join(repo, 'profiles/work.json'), '{"agents":{}}');
    fs.cpSync(path.join(root, 'myagents'), path.join(repo, 'myagents'), {recursive: true});
    const noModel = invoke();
    assert.equal(noModel.status, 1);
    assert.match(noModel.stderr, /agent orchestrator in profile work/);
    assert.equal(fs.existsSync(config), false);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

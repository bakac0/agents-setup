import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {test} from 'node:test';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {preflightWindowsUv, steps} from './install.mjs';
import {configurePythonMcp, updateCliJson} from './lib/config.mjs';
import {loadJsonc} from './lib/jsonc.mjs';
import {captureWindowsPowerShell, download, runScript, windowsPowerShellEnv} from './lib/proc.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const expected = [
  ['prerequisites', 'Check prerequisites'],
  ['profile', 'Resolve profile'],
  ['opencode', 'Check OpenCode'],
  ['playwright', 'Install Playwright CLI'],
  ['ast-grep', 'Install ast-grep'],
  ['plugins', 'Install OpenCode plugins'],
  ['ponytail', 'Configure Ponytail'],
  ['mcp-context7', 'Configure Context7 MCP'],
  ['status-line', 'Install status line'],
  ['agents', 'Deploy agents and configuration'],
  ['skills', 'Install and prune skills'],
  ['python-mcp', 'Install Serena MCP server'],
  ['codex', 'Deploy Codex configuration and plugins'],
  ['plannotator', 'Install Plannotator'],
  ['finalize', 'Refresh and verify OpenCode'],
];

test('steps expose the approved execution order', () => {
  assert.deepEqual(steps.map(({id, title}) => [id, title]), expected);
  assert.ok(steps.every(step => typeof step.run === 'function'));
});

test('downloaded PowerShell installer scripts retain Internet zone provenance', {skip: process.platform !== 'win32'}, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-powershell-download-'));
  try {
    const script = path.join(dir, 'install.ps1');
    t.mock.method(globalThis, 'fetch', async () => new Response('exit 0'));
    await download('https://example.invalid/install.ps1', script);
    assert.equal(fs.readFileSync(`${script}:Zone.Identifier`, 'utf8'), '[ZoneTransfer]\r\nZoneId=3\r\n');
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('PowerShell installer download fails if Internet zone provenance cannot be recorded', {skip: process.platform !== 'win32'}, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-powershell-download-'));
  try {
    const script = path.join(dir, 'install.ps1');
    const write = fs.writeFileSync;
    t.mock.method(globalThis, 'fetch', async () => new Response('exit 0'));
    t.mock.method(fs, 'writeFileSync', (file, ...args) => {
      if (file === `${script}:Zone.Identifier`) throw Error('Streams unsupported');
      return write(file, ...args);
    });
    await assert.rejects(download('https://example.invalid/install.ps1', script), /Could not record Internet zone/);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('Windows PowerShell environment removes module paths without changing execution policy', () => {
  const env = {pSmOdUlEpAtH: 'modules', Path: 'bin', PSExecutionPolicyPreference: 'Restricted'};
  assert.deepEqual(windowsPowerShellEnv(env), {Path: 'bin', PSExecutionPolicyPreference: 'Restricted'});
  assert.equal(env.pSmOdUlEpAtH, 'modules');
});

test('Windows installer scripts can hash files despite an inherited module path', {skip: process.platform !== 'win32'}, t => {
  const defaults = windowsPowerShellEnv();
  const policy = captureWindowsPowerShell('Get-ExecutionPolicy');
  if (!['RemoteSigned', 'Unrestricted', 'Bypass'].includes(policy)) {
    t.skip(`Effective policy (${policy}) does not allow the unsigned local fixture`);
    return;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-powershell-'));
  try {
    const moduleDir = path.join(dir, 'Microsoft.PowerShell.Utility');
    fs.mkdirSync(moduleDir);
    fs.writeFileSync(path.join(moduleDir, 'Microsoft.PowerShell.Utility.psm1'),
      'function Get-FileHash { throw "Inherited module shadows Windows PowerShell Get-FileHash" }');
    const script = path.join(dir, 'install.ps1');
    fs.writeFileSync(script, [
      "$ErrorActionPreference = 'Stop'",
      'if ([Environment]::GetCommandLineArgs() -notcontains "-NonInteractive") { throw "PowerShell host can prompt" }',
      'if ((Get-FileHash -LiteralPath $PSCommandPath -Algorithm SHA256).Hash -notmatch "^[a-f0-9]{64}$") { exit 1 }',
    ].join('\n'));
    assert.equal(runScript(script, [], {env: {...defaults, pSmOdUlEpAtH: dir}}), true);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('Windows uv preflight rejects bootstrapping that policy will block', {skip: process.platform !== 'win32'}, async t => {
  const policy = captureWindowsPowerShell('Get-ExecutionPolicy');
  if (!['Restricted', 'RemoteSigned', 'AllSigned'].includes(policy)) {
    t.skip(`Effective policy (${policy}) permits the test fixture`);
    return;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-uv-preflight-'));
  try {
    const script = path.join(dir, 'uv.ps1');
    const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('exit 0'));
    await assert.rejects(preflightWindowsUv(script), new RegExp(`required uv: PowerShell execution policy ${policy} blocks .*astral-sh\\.uv`));
    assert.equal(fetch.mock.callCount(), policy === 'Restricted' ? 0 : 1);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

async function runFakeSteps(definitions) {
  const {runSteps} = await import('./install.mjs');
  assert.equal(typeof runSteps, 'function', 'runSteps must be exported for isolated loop tests');
  const output = [], warnings = [], errors = [];
  const status = await runSteps(definitions, {logger: {
    log: message => output.push(message),
    warn: message => warnings.push(message),
    error: message => errors.push(message),
  }});
  return {status, output, warnings, errors};
}

test('step loop executes definitions in declared order', async () => {
  const ran = [];
  const definitions = ['first', 'second', 'third'].map(id => ({
    id, title: `${id} title`, run: () => ran.push(id),
  }));
  const result = await runFakeSteps(definitions);
  assert.equal(result.status, 0);
  assert.deepEqual(ran, ['first', 'second', 'third']);
});

test('required step failure stops later steps and reports its position', async () => {
  const ran = [];
  const result = await runFakeSteps([
    {id: 'first', title: 'First work', run: () => ran.push('first')},
    {id: 'required', title: 'Required work', run: () => {ran.push('required'); throw Error('boom');}},
    {id: 'later', title: 'Later work', run: () => ran.push('later')},
  ]);
  assert.equal(result.status, 1);
  assert.deepEqual(ran, ['first', 'required']);
  assert.match(result.errors.join('\n'), /FAILED at \[2\/3\] Required work: boom/);
});

test('optional step failure warns and continues', async () => {
  const ran = [];
  const result = await runFakeSteps([
    {id: 'optional', title: 'Optional work', optional: true, run: () => {ran.push('optional'); throw Error('boom');}},
    {id: 'later', title: 'Later work', run: () => ran.push('later')},
  ]);
  assert.equal(result.status, 0);
  assert.deepEqual(ran, ['optional', 'later']);
  assert.match(result.warnings.join('\n'), /WARNING:.*Optional work.*boom/);
});

test('MCP installer pins the protocol on fresh and repeated Serena installs', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-mcp-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const file = path.join(dir, 'opencode.json');
  const command = ['uv', 'serena', 'start-mcp-server'];
  configurePythonMcp(dir, command);
  const fresh = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(fresh.mcp.servers.serena, {type: 'local', command, protocol: '2026-07-28'});
  assert.equal(fresh.experimental.location_idle_timeout, '5 minutes');
  assert.deepEqual(Object.keys(fresh.mcp.servers), ['serena']);
  const before = fs.readFileSync(file, 'utf8');
  configurePythonMcp(dir, command);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('MCP installer repairs existing default launchers without replacing user settings', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-mcp-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const file = path.join(dir, 'opencode.jsonc');
  const projectmem = {
    type: 'local',
    command: ['uv', 'tool', 'run', '--isolated', '--python', '3.13', '--from', 'projectmem@latest', 'python', '-m', 'projectmem.mcp_server'],
  };
  const existing = {mcp: {servers: {
    serena: {type: 'local', command: ['old-command'], timeout: '10 seconds'},
    projectmem,
    n8n: {type: 'local', command: ['n8n']},
  }}, experimental: {location_idle_timeout: '10 minutes'}};
  fs.writeFileSync(file, '// keep this comment\n' + JSON.stringify(existing, null, 2));
  const command = ['uv', 'serena', 'start-mcp-server'];
  configurePythonMcp(dir, command);
  const source = fs.readFileSync(file, 'utf8');
  assert.match(source, /^\/\/ keep this comment/);
  assert.deepEqual(loadJsonc().parse(source), {mcp: {servers: {
    ...existing.mcp.servers,
    serena: {...existing.mcp.servers.serena, command, protocol: '2026-07-28'},
    projectmem: {...projectmem, protocol: '2026-07-28'},
  }}, experimental: existing.experimental});
});

test('MCP installer does not change a custom or explicitly configured ProjectMem protocol', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-mcp-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const file = path.join(dir, 'opencode.json');
  for (const projectmem of [
    {type: 'local', command: ['custom-launcher']},
    {type: 'local', command: ['uv', '--from', 'projectmem@latest', 'python', '-m', 'projectmem.mcp_server'], protocol: 'legacy'},
  ]) {
    fs.writeFileSync(file, JSON.stringify({mcp: {servers: {projectmem}}}));
    configurePythonMcp(dir, ['uv', 'serena', 'start-mcp-server']);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).mcp.servers.projectmem, projectmem);
  }
});

test('updateCliJson preserves existing mode and uses 0600 for new files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-cli-mode-'));
  try {
    const existingDir = path.join(dir, 'existing');
    const newDir = path.join(dir, 'new');
    fs.mkdirSync(existingDir);
    fs.mkdirSync(newDir);
    const existing = path.join(existingDir, 'cli.json');
    fs.writeFileSync(existing, '{"plugins":[]}\n', {mode: 0o640});
    fs.chmodSync(existing, 0o640);
    updateCliJson(existingDir);
    assert.equal(fs.statSync(existing).mode & 0o777, 0o640);
    updateCliJson(newDir);
    assert.equal(fs.statSync(path.join(newDir, 'cli.json')).mode & 0o777, 0o600);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('prune backs up a managed skill before Vercel removes it', {
  skip: process.platform === 'win32' ? 'requires a POSIX npx stub' : false,
}, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-skill-backup-'));
  try {
    const home = path.join(dir, 'home');
    const configDir = path.join(dir, 'config');
    const fakeBin = path.join(dir, 'bin');
    const skillDir = path.join(home, '.agents', 'skills', 'old-owned-skill');
    fs.mkdirSync(skillDir, {recursive: true});
    fs.mkdirSync(fakeBin);
    fs.mkdirSync(configDir);
    fs.writeFileSync(path.join(skillDir, 'SKILL.md'), 'locally modified skill');
    fs.writeFileSync(path.join(home, '.agents', '.vercel-skillstack.json'), JSON.stringify({schemaVersion: 1, names: ['old-owned-skill']}));
    const manifest = path.join(dir, 'skills.json');
    fs.writeFileSync(manifest, JSON.stringify({schemaVersion: 1, cli: 'skills@1.9.0', scope: 'global', agents: ['opencode', 'codex'], skills: []}));
    const log = path.join(dir, 'calls.log');
    fs.writeFileSync(path.join(fakeBin, 'npx'), `#!/bin/sh\nprintf '%s\\n' "$*" >> "$SKILLS_FAKE_LOG"\nif [ "$3" = remove ]; then command -p rm -rf "$HOME/.agents/skills/$5"; fi\n`, {mode: 0o755});
    const result = spawnSync(process.execPath, [
      path.join(root, 'bin/install-skills.mjs'), '--profile', 'work', '--config-dir', configDir,
      '--manifest', manifest, '--prune',
    ], {
      encoding: 'utf8',
      env: {...process.env, HOME: home, USERPROFILE: home, PATH: fakeBin,
        SKILLS_CLI_TEST_MODE: '1', SKILLS_FAKE_LOG: log, XDG_STATE_HOME: path.join(home, '.local', 'state')},
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.existsSync(skillDir), false);
    const backups = path.join(configDir, 'stack-backups');
    const files = fs.readdirSync(backups, {recursive: true});
    const relative = files.find(name => name.endsWith(path.join('skills', 'old-owned-skill', 'SKILL.md')));
    assert.ok(relative, `missing skill backup in ${backups}`);
    const saved = path.join(backups, relative);
    assert.equal(fs.readFileSync(saved, 'utf8'), 'locally modified skill');
    assert.ok(result.stdout.includes(path.dirname(saved)), result.stdout);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('normalizePlugins deduplicates, retires and preserves comments, options and unrelated config', async () => {
  const {normalizePlugins} = await import('./lib/config.mjs');
  assert.equal(typeof normalizePlugins, 'function');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-plugins-'));
  const jsonc = loadJsonc({configDir: dir});
  try {
    const file = path.join(dir, 'opencode.jsonc');
    const source = `{
  // provider comment survives
  "provider": {"keep": {"model": "model-a"}},
  "plugins": [
    "opencode-plugin-litellm",
    "opencode-plugin-litellm@latest",
    "@plannotator/opencode",
    {"package": "@plannotator/opencode@latest", "options": {"workflow": "plan-agent"}},
    "opencode-subagent-intervene",
    "opencode-subagent-intervene@latest",
    "@dietrichgebert/ponytail@latest",
    "@tarquinen/opencode-dcp@latest",
    "opencode-beads@latest",
    // user plugin comment survives
    "example/user-plugin@custom",
    "superpowers@git+https://github.com/obra/superpowers.git"
  ],
  "mcp": {"servers": {"keep": {"type": "remote"}}},
  "experimental": {"keep": true}
}
`;
    fs.writeFileSync(file, source, {mode: 0o640});
    fs.chmodSync(file, 0o640);
    const messages = [];
    const first = normalizePlugins(dir, 'jsonc-parser', {log: message => messages.push(message)});
    assert.equal(first.changed, true);
    const updated = fs.readFileSync(file, 'utf8');
    const document = jsonc.parse(updated);
    const identities = document.plugins.map(entry => {
      const value = typeof entry === 'string' ? entry : entry.package;
      const at = value.lastIndexOf('@');
      return at > 0 ? value.slice(0, at) : value;
    });
    assert.equal(identities.filter(name => name === 'opencode-plugin-litellm').length, 1);
    assert.equal(identities.filter(name => name === 'opencode-subagent-intervene').length, 1);
    const plannotator = document.plugins.find(entry => typeof entry === 'object' && entry.package.startsWith('@plannotator/opencode'));
    assert.deepEqual(plannotator.options, {workflow: 'plan-agent'});
    assert.ok(document.plugins.includes('@dietrichgebert/ponytail@5.3.3'));
    for (const retired of ['@tarquinen/opencode-dcp', 'opencode-beads']) {
      assert.ok(!identities.includes(retired));
      assert.ok(messages.includes(`removed plugin ${retired}`));
    }
    assert.ok(document.plugins.includes('example/user-plugin@custom'));
    assert.ok(document.plugins.includes('superpowers@git+https://github.com/obra/superpowers.git'));
    assert.deepEqual(document.provider, {keep: {model: 'model-a'}});
    assert.deepEqual(document.mcp, {servers: {keep: {type: 'remote'}}});
    assert.deepEqual(document.experimental, {keep: true});
    assert.ok(updated.includes('// provider comment survives'));
    assert.ok(updated.includes('// user plugin comment survives'));
    assert.equal(fs.statSync(file).mode & 0o777, 0o640);

    const second = normalizePlugins(dir, 'jsonc-parser', {log: message => messages.push(message)});
    assert.equal(second.changed, false);
    assert.equal(fs.readFileSync(file, 'utf8'), updated);
    assert.equal(messages.at(-1), 'plugins already normalized');
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('--with-rtk adds RTK to the otherwise RTK-free plan', () => {
  for (const withRtk of [false, true]) {
    const result = spawnSync(process.execPath, [path.join(root, 'bin/install.mjs'), '--help', ...(withRtk ? ['--with-rtk'] : [])], {encoding: 'utf8'});
    assert.equal(result.status, 0, result.stderr);
    assert.equal(/^\s*\d+\. Install RTK$/m.test(result.stdout), withRtk);
  }
});

test('--with-frontend-tools opts into Modern Web Guidance without Graphify', () => {
  for (const enabled of [false, true]) {
    const result = spawnSync(process.execPath, [path.join(root, 'bin/install.mjs'), '--help', ...(enabled ? ['--with-frontend-tools'] : [])], {encoding: 'utf8'});
    assert.equal(result.status, 0, result.stderr);
    assert.equal(/^\s*\d+\. Install Modern Web Guidance$/m.test(result.stdout), enabled);
    assert.doesNotMatch(result.stdout, /Graphify/i);
    if (!enabled) assert.match(result.stdout, /Modern Web Guidance skipped:.*--with-frontend-tools/);
    assert.match(result.stdout, /ast-grep.*optional.*already present/i);
  }
});

test('Modern Web Guidance prints the manual command and never spawns its interactive installer', {skip: process.platform === 'win32'}, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mwg-install-'));
  try {
    const log = path.join(dir, 'commands.log');
    fs.writeFileSync(path.join(dir, 'npx'), `#!/bin/sh\nprintf '%s\\n' "$*" >> "$INSTALL_TEST_LOG"\n`, {mode: 0o755});
    const script = `const {allSteps} = await import(${JSON.stringify(path.join(root, 'bin/install.mjs'))});
      const step = allSteps.find(step => step.id === 'modern-web-guidance');
      if (!step?.optional) throw Error('Modern Web Guidance must be optional');
      await step.run();`;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8', env: {...process.env, PATH: `${dir}${path.delimiter}${process.env.PATH}`, INSTALL_TEST_LOG: log},
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), 'Modern Web Guidance skipped: its installer is interactive. Run manually: npx --yes modern-web-guidance install');
    assert.equal(fs.existsSync(log), false, 'the interactive installer must not be spawned');
  } finally {fs.rmSync(dir, {recursive: true, force: true});}
});

test('ast-grep installs an exact npm version, skips either executable, and continues after failure', {skip: process.platform === 'win32'}, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ast-grep-install-'));
  try {
    const log = path.join(dir, 'commands.log');
    const npm = path.join(dir, 'npm');
    fs.writeFileSync(npm, '#!/bin/sh\nprintf "%s\\n" "$*" >> "$INSTALL_TEST_LOG"\nexit 17\n', {mode: 0o755});
    const script = `const {steps, runSteps} = await import(${JSON.stringify(path.join(root, 'bin/install.mjs'))});
      const step = steps.find(step => step.id === 'ast-grep');
      if (!step?.optional) throw Error('ast-grep must be optional');
      process.exitCode = await runSteps([step, {title: 'Later step', run() { console.log('later ran'); }}]);`;
    const execute = () => spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8', env: {...process.env, PATH: dir, INSTALL_TEST_LOG: log},
    });
    const failed = execute();
    assert.equal(failed.status, 0, failed.stderr);
    assert.match(failed.stderr, /WARNING:.*ast-grep.*exit code 17.*continuing/);
    assert.match(failed.stdout, /later ran/);
    assert.match(fs.readFileSync(log, 'utf8'), /^install -g @ast-grep\/cli@\d+\.\d+\.\d+\n$/);
    fs.unlinkSync(log);
    for (const name of ['sg', 'ast-grep']) {
      const file = path.join(dir, name);
      fs.writeFileSync(file, '#!/bin/sh\nexit 0\n', {mode: 0o755});
      const skipped = execute();
      assert.equal(skipped.status, 0, skipped.stderr);
      assert.match(skipped.stdout, /ast-grep.*already present/i);
      assert.equal(fs.existsSync(log), false);
      fs.unlinkSync(file);
    }
  } finally {fs.rmSync(dir, {recursive: true, force: true});}
});

test('Ponytail initializes lite once and backs up all stale skills without dry-run writes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pony-install-'));
  try {
    const config = path.join(dir, 'xdg', 'opencode');
    const roots = [path.join(config, 'skills'), path.join(dir, '.config', 'opencode', 'skills'), path.join(dir, '.agents', 'skills'), path.join(dir, '.codex', 'skills')];
    for (const [index, root] of roots.entries()) {
      fs.mkdirSync(path.join(root, 'ponytail'), {recursive: true});
      fs.writeFileSync(path.join(root, 'ponytail', 'SKILL.md'), `personal ${index}`);
    }
    const script = `const {configurePonytail} = await import(${JSON.stringify(pathToFileURL(path.join(root, 'bin/install.mjs')).href)}); configurePonytail({configDir: ${JSON.stringify(config)}, dryRun: process.env.PONYTAIL_TEST_DRY === '1'});`;
    const run = dry => spawnSync(process.execPath, ['--input-type=module', '-e', script], {encoding: 'utf8', env: {...process.env, HOME: dir, USERPROFILE: dir, CODEX_HOME: path.join(dir, '.codex'), XDG_CONFIG_HOME: path.join(dir, 'xdg'), PONYTAIL_TEST_DRY: dry ? '1' : '0'}});
    const preview = run(true);
    assert.equal(preview.status, 0, preview.stderr);
    assert.match(preview.stdout, /DRY RUN:.*write/);
    assert.ok(preview.stdout.includes(path.join(config, '.ponytail-active')));
    assert.equal(fs.existsSync(path.join(dir, '.config', 'ponytail')), false);
    for (const root of roots) assert.ok(fs.existsSync(path.join(root, 'ponytail', 'SKILL.md')));
    const first = run(false);
    assert.equal(first.status, 0, first.stderr);
    const file = path.join(dir, '.config', 'ponytail', 'config.json');
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {defaultMode: 'lite'});
    for (const root of roots) assert.equal(fs.existsSync(path.join(root, 'ponytail')), false);
    const backup = path.join(config, 'stack-backups');
    const saved = fs.readdirSync(backup, {recursive: true}).filter(name => name.endsWith('SKILL.md'));
    assert.equal(saved.length, 4);
    assert.deepEqual(saved.map(name => fs.readFileSync(path.join(backup, name), 'utf8')).sort(), ['personal 0', 'personal 1', 'personal 2', 'personal 3']);
    fs.writeFileSync(file, '{"defaultMode":"full"}\n');
    assert.equal(run(false).status, 0);
    assert.equal(fs.readFileSync(file, 'utf8'), '{"defaultMode":"full"}\n');
  } finally {fs.rmSync(dir, {recursive: true, force: true});}
});

test('resolved plugin list versions merge into deployment state', async () => {
  const {recordPluginVersions} = await import('./lib/config.mjs');
  const state = {schemaVersion: 1, managedAgents: ['personal.md'], plugins: {personal: '1.0.0'}};
  const result = recordPluginVersions(state, 'ID  VERSION  SOURCE\nponytail  5.3.3  @dietrichgebert/ponytail@5.3.3\n-  local  /personal/plugin\n');
  assert.deepEqual(result, {...state, plugins: {personal: '1.0.0', ponytail: '5.3.3'}});
});

test('--dry-run prints mutating commands and only executes read-only OpenCode checks', {skip: process.platform === 'win32'}, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-install-dry-run-'));
  try {
    const fakeBin = path.join(dir, 'bin');
    const config = path.join(dir, 'config');
    const log = path.join(dir, 'commands.log');
    fs.mkdirSync(fakeBin);
    const fake = `#!/bin/sh
name=\${0##*/}
printf '%s %s\\n' "$name" "$*" >> "$INSTALL_TEST_LOG"
if [ "$name" = opencode ] && [ "$1" = --version ]; then echo 2.2.5; fi
`;
    for (const name of ['node', 'npm', 'git', 'opencode', 'curl', 'npx']) {
      fs.writeFileSync(path.join(fakeBin, name), fake, {mode: 0o755});
    }
    for (const enabled of [false, true]) {
      const result = spawnSync(process.execPath, [path.join(root, 'bin/install.mjs'), '--profile', 'work', '--dry-run', ...(enabled ? ['--with-frontend-tools'] : [])], {
        encoding: 'utf8',
        env: {...process.env, PATH: fakeBin, HOME: dir, OPENCODE_CONFIG_DIR: config, INSTALL_TEST_LOG: log},
      });
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.match(result.stdout, /DRY RUN: npm install/);
      assert.match(result.stdout, /DRY RUN:.*write/i);
      assert.match(result.stdout, /DRY RUN: npx /);
      assert.equal(result.stdout.includes('Modern Web Guidance skipped: its installer is interactive. Run manually: npx --yes modern-web-guidance install'), enabled);
      assert.equal(fs.existsSync(config), false);
      const commands = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [];
      assert.ok(commands.every(line => /^opencode (?:--version|models|plugin list|mcp list)$/.test(line)), commands.join('\n'));
      assert.ok(!commands.some(line => line.startsWith('npx ')), commands.join('\n'));
    }
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

const upgradeFixture = dir => {
  const config = path.join(dir, 'config');
  const agentsDir = path.join(config, 'agents');
  const fakeBin = path.join(dir, 'bin');
  fs.mkdirSync(agentsDir, {recursive: true});
  fs.mkdirSync(fakeBin);
  fs.writeFileSync(path.join(fakeBin, 'opencode'), '#!/bin/sh\nif [ "$1" = --version ]; then echo 2.2.5; fi\n', {mode: 0o755});
  const current = JSON.parse(fs.readFileSync(path.join(root, 'myagents/roles.json'), 'utf8')).roles.map(role => `${role.name}.md`);
  const legacy = ['builder-expert.md', 'reviewer-fast.md', 'tester.md', 'repo-scout.md'];
  for (const name of [...current, ...legacy]) fs.writeFileSync(path.join(agentsDir, name), `user content for ${name}\n`);
  return {config, agentsDir, fakeBin, current, legacy};
};

const baseEnv = (dir, fakeBin) => {
  const env = {...process.env, PATH: `${fakeBin}${path.delimiter}${process.env.PATH}`, HOME: dir, AGENT_STACK_PROFILE: 'work'};
  delete env.OPENCODE_CONFIG_DIR;
  return env;
};

test('install upgrade adopts unmanaged agents and prunes retired agents with backups', {skip: process.platform === 'win32'}, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-install-upgrade-'));
  try {
    const {config, agentsDir, fakeBin, current, legacy} = upgradeFixture(dir);
    const script = `const {steps} = await import(${JSON.stringify(path.join(root, 'bin/install.mjs'))});
      await steps.find(step => step.id === 'opencode').run();
      await steps.find(step => step.id === 'agents').run();`;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8', env: {...baseEnv(dir, fakeBin), OPENCODE_CONFIG_DIR: config},
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Adopting existing agent files \(backed up first\) and removing retired agents \(backed up\)\./);
    const names = fs.readdirSync(agentsDir).filter(name => name.endsWith('.md')).sort();
    assert.deepEqual(names, [...current].sort());
    const backups = path.join(config, 'stack-backups');
    const stamps = fs.readdirSync(backups);
    assert.equal(stamps.length, 1);
    for (const name of [...current, ...legacy]) {
      assert.equal(fs.readFileSync(path.join(backups, stamps[0], 'agents', name), 'utf8'), `user content for ${name}\n`, name);
    }
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('install dry-run previews adopt and prune without writing or creating a backup', {skip: process.platform === 'win32'}, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-install-upgrade-dry-'));
  try {
    const {config, agentsDir, fakeBin, current, legacy} = upgradeFixture(dir);
    const before = fs.readdirSync(agentsDir, {recursive: true}).sort();
    const result = spawnSync(process.execPath, [path.join(root, 'bin/install.mjs'), '--profile', 'work', '--dry-run'], {
      encoding: 'utf8', env: {...baseEnv(dir, fakeBin), OPENCODE_CONFIG_DIR: config},
    });
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /Adopting existing agent files \(backed up first\) and removing retired agents \(backed up\)\./);
    for (const name of current) assert.match(result.stdout, new RegExp(`DRY RUN: adopt unmanaged agent ${name.replace('.', '\\.')}`));
    for (const name of legacy) assert.match(result.stdout, new RegExp(`DRY RUN: prune legacy agent .*${name.replace('.', '\\.')}`));
    assert.deepEqual(fs.readdirSync(agentsDir, {recursive: true}).sort(), before);
    for (const name of [...current, ...legacy]) assert.equal(fs.readFileSync(path.join(agentsDir, name), 'utf8'), `user content for ${name}\n`);
    assert.equal(fs.existsSync(path.join(config, 'stack-backups')), false);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('direct deploy-config on an upgraded fixture still refuses without flags', {skip: process.platform === 'win32'}, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-install-strict-'));
  try {
    const {config, agentsDir, current, legacy} = upgradeFixture(dir);
    const before = fs.readdirSync(agentsDir, {recursive: true}).sort();
    const result = spawnSync(process.execPath, [path.join(root, 'bin/deploy-config.mjs'), '--config-dir', config, '--profile', 'work'], {
      encoding: 'utf8', env: baseEnv(dir, path.join(dir, 'bin')),
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /analyst\.md/);
    assert.match(result.stderr, /rerun with --adopt/);
    assert.deepEqual(fs.readdirSync(agentsDir, {recursive: true}).sort(), before);
    for (const name of [...current, ...legacy]) assert.equal(fs.readFileSync(path.join(agentsDir, name), 'utf8'), `user content for ${name}\n`);
    assert.equal(fs.existsSync(path.join(config, 'stack-backups')), false);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('finalize records setup revision and observed versions after plugin resolution', {skip: process.platform === 'win32'}, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-install-state-'));
  try {
    const config = path.join(dir, 'config');
    const fakeBin = path.join(dir, 'bin');
    fs.mkdirSync(config);
    fs.mkdirSync(fakeBin);
    fs.writeFileSync(path.join(config, 'stack-state.json'), JSON.stringify({
      schemaVersion: 1, managedAgents: ['agent.md'], plugins: {personal: '1.0.0'},
    }));
    fs.writeFileSync(path.join(fakeBin, 'opencode'), `#!/bin/sh
if [ "$1" = --version ]; then echo 2.2.5; fi
if [ "$1" = plugin ] && [ "$2" = list ]; then printf 'ID  VERSION  SOURCE\\nponytail  5.3.3  @dietrichgebert/ponytail@5.3.3\\n'; fi
`, {mode: 0o755});
    fs.writeFileSync(path.join(fakeBin, 'curl'), '#!/bin/sh\nexit 0\n', {mode: 0o755});
    const script = `const {steps} = await import(${JSON.stringify(path.join(root, 'bin/install.mjs'))});
      await steps.find(step => step.id === 'opencode').run();
      await steps.find(step => step.id === 'finalize').run();`;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      encoding: 'utf8',
      env: {...process.env, PATH: fakeBin, HOME: dir, OPENCODE_CONFIG_DIR: config, AGENT_STACK_PROFILE: 'work'},
    });
    assert.equal(result.status, 0, result.stderr + result.stdout);
    const recorded = JSON.parse(fs.readFileSync(path.join(config, 'stack-state.json'), 'utf8'));
    assert.equal(recorded.schemaVersion, 1);
    assert.deepEqual(recorded.managedAgents, ['agent.md']);
    assert.equal(recorded.setupRevision, 'unknown');
    assert.deepEqual(recorded.plugins, {personal: '1.0.0', ponytail: '5.3.3'});
    assert.deepEqual(recorded.observedVersions, {
      node: process.versions.node,
      opencode: '2.2.5',
      orca: null,
      plugins: {personal: '1.0.0', ponytail: '5.3.3'},
    });
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('--help prints all default plan entries without executing any command', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-install-help-'));
  try {
    const fakeBin = path.join(dir, 'bin');
    fs.mkdirSync(fakeBin);
    const log = path.join(dir, 'commands.log');
    for (const name of ['npm', 'git', 'opencode', 'curl', 'npx']) {
      fs.writeFileSync(path.join(fakeBin, name), '#!/bin/sh\necho "$0 $*" >> "$INSTALL_TEST_LOG"\n', {mode: 0o755});
    }
    const result = spawnSync(process.execPath, [path.join(root, 'bin/install.mjs'), '--help'], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: fakeBin,
        HOME: dir,
        OPENCODE_CONFIG_DIR: path.join(dir, 'config'),
        INSTALL_TEST_LOG: log,
      },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.existsSync(log), false, 'help must not invoke an external command');
    const planLines = result.stdout.split('\n').filter(line => /^\s*\d+\. /.test(line));
    assert.equal(planLines.length, expected.length, result.stdout);
    for (const [, title] of expected) assert.ok(result.stdout.includes(title), `missing plan title: ${title}`);
    assert.equal(fs.existsSync(path.join(dir, 'config')), false, 'help must not create configuration');
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

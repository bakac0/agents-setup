#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {resolveConfigDir, requiredPlugins, retiredPlugins} from './lib/config.mjs';
import {readState} from './lib/state.mjs';
import {loadJsonc} from './lib/jsonc.mjs';
import {compareModelIdentity} from './lib/model-identity.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
const json = file => JSON.parse(read(file));
const ok = detail => ({status: 'PASS', detail});
const warn = (detail, remediation) => ({status: 'WARN', detail, remediation});
const fail = (detail, remediation) => ({status: 'FAIL', detail, remediation});
const skip = detail => ({status: 'SKIP', detail});
const identity = entry => {
  const value = typeof entry === 'string' ? entry : entry?.package;
  if (typeof value !== 'string') throw Error('Invalid plugin registration');
  const suffix = value.lastIndexOf('@');
  return suffix > 0 ? value.slice(0, suffix) : value;
};
const matches = (pattern, value) => new RegExp(`^${pattern.split('*').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(value);

// repoRoot and home allow isolated filesystem fixtures; no probe writes to either.
export function runDoctor({configDir = resolveConfigDir(), profile, offline = false, withModel = false,
  runner = () => ({status: 1, stdout: ''}), repoRoot = root, home = os.homedir()} = {}) {
  configDir = path.resolve(configDir);
  const results = [];
  const check = (id, fn, remediation = 'Review this check and restore the managed stack configuration.') => {
    try {results.push({id, remediation: '', ...fn()});}
    catch {results.push({id, ...fail('Check could not read or validate its input.', remediation)});}
  };
  const probe = (cmd, args) => {
    try {
      const result = runner(cmd, args);
      return {available: result?.status === 0 && !result.error, text: String(result?.stdout || '').replace(/\x1b\[[0-9;]*m/g, '')};
    } catch {return {available: false, text: ''};}
  };
  const runtime = (id, fn) => check(id, () => offline ? skip('Offline: free runtime probe not run.') : fn());
  const tool = (id, commands, install) => runtime(id, () => {
    for (const command of commands) {
      const result = probe(command, ['--version']);
      if (result.available) return ok(`${command} is available.`);
    }
    return warn(`${id} is not available.`, install);
  });
  const versionCheck = (text, minimum, maximum) => {
    const found = text.match(/\bv?(\d+)\.(\d+)\.(\d+)(-[\w.-]+)?/);
    if (!found || found[4]) return false;
    const version = found.slice(1, 4).map(Number);
    const compare = target => version.reduce((result, n, i) => result || Math.sign(n - target[i]), 0);
    return compare(minimum) >= 0 && (!maximum || compare(maximum) < 0);
  };
  check('node', () => {
    const version = offline ? process.version : probe('node', ['--version']).text;
    return versionCheck(version, [22, 20, 0]) ? ok(`Node ${version.trim()}; requires >=22.20.0.`) :
      fail('Node is missing or below 22.20.0.', 'Install Node.js >=22.20.0.');
  });
  runtime('git', () => probe('git', ['--version']).available ? ok('git is available.') : fail('git is unavailable.', 'Install Git.'));
  runtime('opencode', () => {
    const result = probe('opencode', ['--version']);
    return result.available && versionCheck(result.text, [2, 2, 5], [3, 0, 0]) ? ok(`OpenCode ${result.text.trim()}; requires >=2.2.5 <3.`) :
      fail('OpenCode is missing or outside >=2.2.5 <3.', 'Install OpenCode >=2.2.5 <3.');
  });
  tool('uv', ['uv'], 'brew install uv');
  tool('playwright', ['playwright', 'playwright-cli'], 'npm install -g @playwright/cli');
  tool('ast-grep', ['ast-grep', 'sg'], 'npm install -g @ast-grep/cli');

  let selected, roster, profiles = {};
  check('profile', () => {
    selected = (profile ?? process.env.AGENT_STACK_PROFILE ?? read(path.join(configDir, 'stack-profile'))).trim();
    if (!['work', 'home'].includes(selected)) throw Error('Invalid profile');
    json(path.join(repoRoot, `profiles/${selected}.json`));
    return ok(`Resolved profile: ${selected}.`);
  }, 'Choose --profile work|home and restore the corresponding profiles/<profile>.json.');
  check('profile.deployed', () => {
    const saved = read(path.join(configDir, 'stack-profile')).trim();
    return selected && saved === selected ? ok(`stack-profile matches ${selected}.`) :
      warn(`stack-profile is ${saved}; requested ${selected || 'unresolved'}.`, 'Deploy the requested profile with bin/deploy-config.mjs.');
  });
  check('roles', () => {
    roster = json(path.join(repoRoot, 'myagents/roles.json'));
    if (!Array.isArray(roster.roles) || !roster.roles.length || !roster.permissionSets ||
        roster.roles.some(role => !/^[a-z0-9][a-z0-9-]*$/.test(role.name)) ||
        new Set(roster.roles.map(role => role.name)).size !== roster.roles.length) {
      roster = undefined;
      throw Error('Invalid roster');
    }
    return ok(`${roster.roles.length} roles parsed.`);
  });
  for (const name of ['work', 'home']) check(`profile.${name}.models`, () => {
    const data = json(path.join(repoRoot, `profiles/${name}.json`));
    profiles[name] = data;
    if (!roster) return skip('Roster unavailable.');
    const names = roster.roles.map(role => role.name);
    const missing = names.filter(role => typeof data.agents?.[role]?.model !== 'string' || !data.agents[role].model.trim());
    const extra = Object.keys(data.agents || {}).filter(role => !names.includes(role));
    return missing.length || extra.length ? fail(`Missing models: ${missing.join(', ') || 'none'}; extra keys: ${extra.join(', ') || 'none'}.`,
      `Align profiles/${name}.json agents with myagents/roles.json.`) : ok(`Every role has a model in ${name}; no extra keys.`);
  });
  check('profile.review', () => {
    const agents = profiles[selected]?.agents;
    if (!agents || !roster) return skip('Roster or selected profile unavailable.');
    const builders = roster.roles.filter(role => role.permissions === 'builder');
    if (!builders.length) return skip('No Builder roles in this roster.');
    const pairs = [], unresolved = [];
    for (const {name} of builders) {
      const reviewer = ['reviewer', 'reviewer-independent'].find(candidate =>
        compareModelIdentity(agents[name]?.model, agents[candidate]?.model) === 'different');
      if (reviewer) pairs.push(`${name} -> ${reviewer}`);
      else unresolved.push(name);
    }
    const detail = `Configured cross-model review for ${selected}: ${pairs.join(', ') || 'none'}. Verify actual session models at runtime.`;
    return unresolved.length ? warn(`${detail} Independence unverified for ${unresolved.join(', ')}.`,
      'Check base model identities in the active profile. A new effort setting alone does not change the model.') : ok(detail);
  });
  check('config.symlink', () => {
    const linked = candidate => fs.existsSync(candidate) && fs.lstatSync(candidate).isSymbolicLink();
    return linked(configDir) || linked(path.join(configDir, 'agents')) ?
      warn('config path is a symlink; junction/symlink semantics are unverified', 'verify agent files after deployment on Windows') :
      ok('config path is not a symlink.');
  }, 'verify agent files after deployment on Windows');
  check('agents.deployed', () => {
    if (!roster) return skip('Roster unavailable.');
    const directory = path.join(configDir, 'agents');
    const files = fs.existsSync(directory) ? fs.readdirSync(directory).filter(name => name.endsWith('.md')) : [];
    const expected = roster.roles.map(role => `${role.name}.md`);
    const missing = expected.filter(name => !files.includes(name)), extras = files.filter(name => !expected.includes(name));
    return missing.length || extras.length ? warn(`Expected ${expected.length} agents, found ${files.length}; missing: ${missing.join(', ') || 'none'}; unmanaged extras: ${extras.join(', ') || 'none'}.`,
      'Redeploy managed agents; review unmanaged extras manually.') : ok(`${files.length} deployed agents match the roster.`);
  }, 'Restore <config>/agents from <config>/stack-backups/ or redeploy managed agents.');
  check('agents.models', () => {
    const selectedConfig = profiles[selected];
    if (!roster || !selectedConfig) return skip('Roster or selected profile unavailable.');
    const drift = [];
    for (const role of roster.roles) {
      const expected = selectedConfig.agents?.[role.name]?.model;
      if (typeof expected !== 'string') continue;
      const file = path.join(configDir, 'agents', `${role.name}.md`);
      if (!fs.existsSync(file)) {drift.push(`${role.name}: configured ${expected}; installed model unavailable`); continue;}
      const text = read(file);
      const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] || '';
      const raw = /^model:\s*(.+?)\s*$/m.exec(frontmatter)?.[1];
      let installed;
      if (raw) {
        try {installed = JSON.parse(raw);} catch {installed = raw.replace(/^['"]|['"]$/g, '');}
      }
      if (installed !== expected) drift.push(`${role.name}: configured ${expected}; installed ${installed || 'model missing'}`);
    }
    return drift.length ? warn(`Configured/installed model or variant drift: ${drift.join('; ')}.`,
      'Redeploy the selected profile and review managed agent drift.') : ok(`Installed agent model and variant IDs match the selected ${selected} profile.`);
  });
  const begin = '<!-- agent-stack:begin -->', end = '<!-- agent-stack:end -->';
  const lineCount = text => text.trim() ? text.trimEnd().split(/\r?\n/).length : 0;
  const budget = (text, label) => lineCount(text) > 150 ? warn(`${label} has ${lineCount(text)} lines; budget is 150.`, 'Review and shorten the instructions manually.') : null;
  let sourcePolicy;
  check('instructions.repo', () => {
    const file = path.join(repoRoot, 'AGENTS.md');
    if (!fs.existsSync(file)) return fail('Repository AGENTS.md is missing.', 'Restore the local instruction file.');
    const repositoryPolicy = read(file);
    if (repositoryPolicy.includes(begin) || repositoryPolicy.includes(end)) {
      return fail('Repository AGENTS.md is local source and must not contain agent-stack markers.',
        'Remove the managed marker pair from the repository source; markers belong only in the deployed copy.');
    }
    sourcePolicy = read(path.join(repoRoot, 'myagents/global.md'));
    if (sourcePolicy.includes(begin) || sourcePolicy.includes(end)) {
      return fail('myagents/global.md must not contain agent-stack markers.', 'Remove managed markers from the global instruction source.');
    }
    return budget(repositoryPolicy, 'Repository AGENTS.md') ?? budget(sourcePolicy, 'myagents/global.md') ??
      ok(`Repository AGENTS.md and myagents/global.md are marker-free; ${lineCount(repositoryPolicy)} and ${lineCount(sourcePolicy)}/150 lines.`);
  });
  check('instructions.deployed', () => {
    const file = path.join(configDir, 'AGENTS.md');
    if (!fs.existsSync(file)) {
      return warn('Deployed AGENTS.md is absent; the stack is not deployed yet.',
        `run node bin/install.mjs --profile ${selected || '<profile>'}`);
    }
    const text = read(file);
    const begins = text.split(begin).length - 1, ends = text.split(end).length - 1;
    if (begins !== 1 || ends !== 1 || text.indexOf(begin) >= text.indexOf(end)) {
      return fail(`Deployed AGENTS.md must contain exactly one ordered managed marker pair; found ${begins} begin and ${ends} end markers.`,
        'Restore the deployed block from <config>/stack-backups/ or rerun the installer.');
    }
    const embedded = text.slice(text.indexOf(begin) + begin.length, text.indexOf(end));
    const drift = sourcePolicy !== undefined && embedded.trim() !== sourcePolicy.trim();
    const overBudget = budget(text, 'Deployed AGENTS.md');
    if (overBudget) return overBudget;
    if (drift) return warn('Deployed AGENTS.md managed block differs from myagents/global.md.', 'Redeploy with node bin/install.mjs after reviewing the difference.');
    return ok(`Deployed AGENTS.md has one marker pair${sourcePolicy === undefined ? '' : ' matching myagents/global.md'}.`);
  });
  check('state.agents', () => {
    const file = path.join(configDir, 'stack-state.json');
    if (!fs.existsSync(file)) return warn('No deployment state found.', 'Redeploy to record managed agents; inspect <config>/stack-backups/ first.');
    const raw = json(file), state = readState(configDir);
    if (raw.schemaVersion !== 1 || !Array.isArray(raw.managedAgents) || raw.managedAgents.length !== state.managedAgents.length) throw Error('Invalid state');
    const missing = state.managedAgents.filter(name => !fs.existsSync(path.join(configDir, 'agents', name)));
    return missing.length ? warn(`Missing managed agents: ${missing.join(', ')}.`, `Restore these files from ${path.join(configDir, 'stack-backups')} or redeploy.`) : ok('All recorded managed agents exist.');
  });

  let manifest;
  check('skills.manifest', () => {
    manifest = json(path.join(repoRoot, 'skills.json'));
    if (!Array.isArray(manifest.skills) || manifest.skills.some(item => !item || typeof item.name !== 'string' || typeof item.source !== 'string')) {
      manifest = undefined;
      throw Error('Invalid skills manifest');
    }
    return ok(`${manifest.skills.length} skill entries parsed.`);
  });
  check('skills.state', () => {
    if (!manifest) return skip('Skill manifest unavailable.');
    const file = path.join(home, '.agents/.vercel-skillstack.json');
    if (!fs.existsSync(file)) return warn(`Managed skill state missing; uncovered skills: ${manifest.skills.map(item => item.name).join(', ')}.`,
      'Review ~/.agents/.vercel-skillstack.json and run node bin/install-skills.mjs to synchronize skills.');
    const state = json(file);
    if (!Array.isArray(state.names)) throw Error('Invalid skills state');
    const missing = manifest.skills.filter(item => !state.names.includes(item.name)).map(item => item.name);
    return missing.length ? warn(`Unmanaged manifest skills: ${missing.join(', ')}.`, 'Run node bin/install-skills.mjs for the selected profile after reviewing drift.') : ok('Managed skill state covers every manifest entry.');
  }, 'Review ~/.agents/.vercel-skillstack.json and run node bin/install-skills.mjs to synchronize skills.');
  check('skills.local', () => {
    if (!manifest) return skip('Skill manifest unavailable.');
    const missing = manifest.skills.filter(item => item.source.startsWith('./') &&
      !fs.existsSync(path.resolve(repoRoot, item.source, item.name, 'SKILL.md'))).map(item => item.name);
    return missing.length ? fail(`Missing local skill directories or SKILL.md: ${missing.join(', ')}.`, 'Restore local skill sources before installing skills.') : ok('All local manifest skill sources exist.');
  });

  let configPlugins = [], configValid = false, configs = [];
  check('config', () => {
    const parser = loadJsonc({configDir});
    const files = ['opencode.json', 'opencode.jsonc'].filter(name => fs.existsSync(path.join(configDir, name)));
    if (!files.length) throw Error('No config');
    configs = files.map(name => {
      const errors = [], data = parser.parse(read(path.join(configDir, name)), errors, {allowTrailingComma: true});
      if (errors.length || !data || typeof data !== 'object' || Array.isArray(data) ||
          (data.plugins !== undefined && !Array.isArray(data.plugins))) throw Error('Invalid config');
      return data;
    });
    configPlugins = configs.flatMap(data => data.plugins || []).map(identity);
    configValid = true;
    return ok(`${files.join(', ')} parsed without errors.`);
  }, 'Repair opencode.json(c); restore a backup from <config>/stack-backups/ if needed.');
  let listedPlugins;
  runtime('plugins.runtime', () => {
    const result = probe('opencode', ['plugin', 'list']);
    if (!result.available) return skip('Plugin list unavailable; using configuration registrations.');
    // OpenCode prints ID, VERSION and SOURCE columns; the SOURCE field carries the package identity.
    listedPlugins = result.text.split(/\r?\n/).map(line => line.trim().replace(/^[│├└─┌┐┘┬┴┼•+\s]+/, ''))
      .filter(line => line && !/\bID\b.*\bVERSION\b.*\bSOURCE\b/.test(line))
      .map(line => {
        const value = line.split(/\s+/).at(-1);
        return /^[/.]/.test(value) ? path.basename(value).replace(/\.ts$/, '') : value;
      })
      .filter(value => value && (/^@[^/]+\/[^/]+/.test(value) || /^[\w-]+(?:@[^\s]+)?$/.test(value)))
      .filter(value => !['Plugins', 'plugins', 'Installed', 'Global', 'Local', 'No'].includes(value)).map(identity);
    if (!listedPlugins.length) {
      listedPlugins = undefined;
      return skip('Plugin list format not recognized; using configuration registrations.');
    }
    return ok(`${listedPlugins.length} runtime plugin registrations parsed.`);
  });
  const registrations = () => listedPlugins ?? (configValid ? configPlugins : undefined);
  check('plugins.required', () => {
    const registered = registrations();
    if (!registered) return skip('Plugin registrations unavailable.');
    const missing = requiredPlugins.filter(plugin => !registered.includes(plugin.identity));
    return missing.length ? fail(`Missing required plugins: ${missing.map(p => p.identity).join(', ')}.`,
      'Review the installer plugin step and register the required plugins.') : ok('Every required plugin is registered.');
  });
  check('plugins.duplicates', () => {
    const duplicates = new Set();
    for (const list of [configPlugins, listedPlugins || []]) {
      const seen = new Set();
      for (const name of list) {if (seen.has(name)) duplicates.add(name); seen.add(name);}
    }
    return duplicates.size ? fail(`Duplicate plugin identities: ${[...duplicates].join(', ')}.`, 'Remove duplicate registrations manually after reviewing plugin options.') :
      configValid || listedPlugins ? ok('No duplicate plugin identities.') : skip('Plugin registrations unavailable.');
  });
  check('plugins.retired', () => {
    const found = [...retiredPlugins].filter(name => [...configPlugins, ...(listedPlugins || [])].includes(name));
    return found.length ? warn(`Retired plugins still registered: ${found.join(', ')}.`, 'Remove retired plugin registrations after reviewing the configuration.') :
      configValid || listedPlugins ? ok('No retired plugins registered.') : skip('Plugin registrations unavailable.');
  });
  check('ponytail.registered', () => registrations()?.includes('@dietrichgebert/ponytail') ? ok('Ponytail is registered.') :
    warn('Ponytail registration not found.', 'Register @dietrichgebert/ponytail@5.3.3.'));
  check('ponytail.mode', () => {
    const file = path.join(home, '.config/ponytail/config.json');
    if (!fs.existsSync(file)) return warn('Ponytail config is missing; defaultMode unknown.', 'Review Ponytail setup and create its configuration manually.');
    const mode = json(file).defaultMode;
    return mode === undefined ? warn('Ponytail defaultMode is unset.', 'Set the intended defaultMode in ~/.config/ponytail/config.json.') : ok(`Ponytail defaultMode: ${JSON.stringify(mode)}.`);
  });
  check('translator.config', () => {
    const model = json(path.join(configDir, 'plugins/translate-to-english/config.json')).model;
    if (typeof model !== 'string' || !/^[^/\s]+\/[^/\s]+$/.test(model)) return fail('Translator model must be provider/model.', 'Repair the translator config.json model.');
    const expected = profiles[selected]?.translator?.model;
    if (typeof expected !== 'string' || !expected) return fail(`Selected ${selected || 'unknown'} profile has no translator.model.`, 'Restore the selected profile translator model.');
    if (model !== expected) return fail(`Translator mismatch for selected ${selected} profile: expected ${expected}; actual ${model}.`,
      `Redeploy the ${selected} profile translator configuration.`);
    return ok(`Translator model matches selected ${selected} profile: ${model}.`);
  });
  for (const [id, name] of [['index', 'index.ts'], ['lib', 'lib.mjs']]) check(`translator.${id}`, () =>
    fs.existsSync(path.join(configDir, 'plugins/translate-to-english', name)) ? ok(`Translator ${name} exists.`) :
      fail(`Translator ${name} missing${id === 'lib' ? '; index.ts import would break' : ''}.`, 'Redeploy both translator index.ts and lib.mjs.'));

  let mcp;
  for (const name of ['context7', 'serena']) runtime(`mcp.${name}`, () => {
    mcp ??= probe('opencode', ['mcp', 'list']);
    const present = mcp.available && new RegExp(`(^|[^\\w-])${name}([^\\w-]|$)`, 'm').test(mcp.text);
    return present ? ok(`${name} appears in opencode mcp list.`) : warn(`${name} is absent or MCP listing is unavailable.`, `Run opencode mcp add to configure ${name}.`);
  });
  check('serena.idle', () => configs.some(data => data.experimental?.location_idle_timeout !== undefined) ?
    ok('Serena location_idle_timeout is set.') : warn('Serena idle timeout is unset.', 'Set experimental.location_idle_timeout to "5 minutes" in the OpenCode configuration.'));
  runtime('rtk', () => probe('rtk', ['--version']).available ? warn('RTK is installed but inert on OpenCode V2; use --with-rtk only for Codex.',
    'Use --with-rtk only for Codex.') : ok('RTK not installed.'));

  check('permissions', () => {
    if (!roster) return skip('Roster unavailable.');
    const violations = [];
    if (!roster.roles.some(role => role.name === 'orchestrator')) violations.push('orchestrator missing');
    for (const role of roster.roles) {
      const rules = roster.permissionSets[role.permissions];
      if (!Array.isArray(rules)) {violations.push(`${role.name}: missing permission set`); continue;}
      if (rules.some(rule => ['execute', '*'].includes(rule.action) && rule.effect === 'deny')) violations.push(`${role.name}: execute deny`);
      if (role.name === 'orchestrator') {
        if (rules.some(rule => ['edit', '*'].includes(rule.action) && rule.effect === 'allow')) violations.push('orchestrator: edit allow');
        if (rules.some(rule => ['subagent', '*'].includes(rule.action) && rule.effect === 'allow' && matches(rule.resource, 'orchestrator'))) violations.push('orchestrator: self-dispatch allow');
      }
      if (/^(planner|reviewer)(-|$)/.test(role.name) && !rules.some(rule => rule.action === 'edit' && rule.resource === '*' && rule.effect === 'deny')) {
        violations.push(`${role.name}: edit deny missing`);
      }
    }
    return violations.length ? fail(`Source policy violations: ${violations.join('; ')}; runtime enforcement not verified.`,
      'Restore permission invariants in myagents/roles.json before deployment.') :
      ok('Source policy: all role permission invariants hold; installed permissions are inherited and runtime enforcement is not verified.');
  });
  check('models', () => {
    if (offline || !withModel) return skip(offline ? 'Offline: explicit model check not run.' : 'Requires --with-model; no model calls made.');
    const result = probe('opencode', ['models']);
    if (!result.available) return warn('Model catalog unavailable.', 'Review provider setup and run opencode models.');
    const listed = new Set(result.text.split(/\s+/));
    const selectedConfig = profiles[selected];
    if (!selectedConfig) return warn(`Selected ${selected || 'unknown'} profile is unavailable.`, 'Restore the selected profile configuration.');
    const ids = new Set([...Object.values(selectedConfig.agents || {}).map(agent => agent.model), selectedConfig.translator?.model].filter(Boolean));
    const missing = [...ids].filter(id => !listed.has(id.split('#')[0]));
    return missing.length ? warn(`Unlisted models for selected ${selected} profile: ${missing.join(', ')}. Catalog only; inference not tested.`,
      'Review provider configuration and selected profile model IDs.') :
      ok(`All selected ${selected} profile model IDs appear in opencode models (catalog only; inference not tested).`);
  });
  return results;
}

export function runCli(argv = process.argv.slice(2), {stdout = text => process.stdout.write(text),
  stderr = text => process.stderr.write(text), ...defaults} = {}) {
  const options = {...defaults};
  let asJson = false;
  try {
    for (let i = 0; i < argv.length; i++) {
      const arg = argv[i];
      if (arg === '--help' || arg === '-h') {
        stdout('Usage: node bin/doctor.mjs [--json] [--offline] [--config-dir DIR] [--profile work|home] [--with-model]\nRead-only diagnostics. Default: static checks and free runtime probes; no model calls.\n--offline: static only. --with-model: one model catalog listing; no inference call.\n');
        return 0;
      }
      if (arg === '--json') {asJson = true; continue;}
      if (arg === '--offline') {options.offline = true; continue;}
      if (arg === '--with-model') {options.withModel = true; continue;}
      if (arg === '--config-dir' || arg === '--profile') {
        if (!argv[i + 1] || argv[i + 1].startsWith('-')) throw Error(`${arg} requires a value`);
        options[arg === '--profile' ? 'profile' : 'configDir'] = argv[++i];
        continue;
      }
      throw Error(`Unknown option: ${arg}`);
    }
    const results = runDoctor(options);
    const counts = Object.fromEntries(['PASS', 'WARN', 'FAIL', 'SKIP'].map(status => [status, results.filter(result => result.status === status).length]));
    const summary = `${counts.PASS} passed, ${counts.WARN} warned, ${counts.FAIL} failed, ${counts.SKIP} skipped\n`;
    if (asJson) {stdout(`${JSON.stringify(results, null, 2)}\n`); stderr(summary);}
    else {
      stdout('STATUS  CHECK                     DETAIL\n');
      for (const result of results) stdout(`${result.status.padEnd(8)}${result.id.padEnd(26)}${result.detail}\n${result.remediation ? `        Fix: ${result.remediation}\n` : ''}`);
      stdout(summary);
    }
    return counts.FAIL ? 1 : 0;
  } catch (error) {stderr(`${error.message}\n`); return 1;}
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = runCli(process.argv.slice(2), {runner: (cmd, args) =>
    spawnSync(cmd, args, {encoding: 'utf8', timeout: 15000, maxBuffer: 4 * 1024 * 1024, windowsHide: true})});
}

// Deploy owned configuration from this checkout. Skills use bin/install-skills.mjs.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {resolveProfile} from './profile.mjs';
import {renderAgents} from './lib/agents.mjs';
import {backupDir, resolveConfigDir} from './lib/config.mjs';
import {readState, statePath, writeState} from './lib/state.mjs';
import {loadInboxContext, revokeInboxGenerationUnlocked} from './lib/inbox-config.mjs';
import {withControlLockSync} from './lib/inbox-lock.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const start = '<!-- agent-stack:begin -->';
const end = '<!-- agent-stack:end -->';
const sha = value => createHash('sha256').update(value).digest('hex');
// Exact original policy from the supplied archive. Unrelated global content is preserved.
const oldPolicyHash = '48f739abe84d40828eea6e6995e4e57835f5352a0328b8acff989c39863bff60';
// Retired roles from the 18-agent roster. Preserved by default; moved to the backup only with --prune-legacy.
export const legacyAgentFiles = ['builder-expert', 'reviewer-fast', 'tester', 'repo-scout'].map(name => `${name}.md`);

function realpathWithMissingSegments(directory) {
  const missing = [];
  let current = path.resolve(directory);
  for (;;) {
    try {
      const real = fs.realpathSync(current);
      return path.join(real, ...missing.reverse());
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const parent = path.dirname(current);
      if (parent === current) throw error;
      missing.push(path.basename(current));
      current = parent;
    }
  }
}

export function resolveAgentDestination(agentsDir, filename) {
  const directory = path.resolve(agentsDir);
  const destination = path.resolve(directory, filename);
  const prefix = directory.endsWith(path.sep) ? directory : directory + path.sep;
  if (!destination.startsWith(prefix)) {
    throw Error(`Agent destination is outside the resolved agents directory: ${filename}`);
  }
  return destination;
}

function entryType(file) {
  try {
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink()) return 'symlink';
    if (stat.isFile()) return 'file';
    return 'other';
  } catch (error) {
    if (error.code === 'ENOENT') return 'missing';
    throw error;
  }
}

export function atomicWrite(file, content, mode) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temp, content, {flag: 'wx', mode});
    fs.renameSync(temp, file);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}

function journalAgentNames(files) {
  return new Set(files.filter(relative => relative.endsWith('.md') &&
    (path.dirname(relative) === 'agents' || path.dirname(relative) === '.'))
    .map(relative => path.basename(relative)));
}

function recoverInterruptedRestore(config, dryRun) {
  const journalPath = path.join(config, 'stack-restore.json');
  let source;
  try {
    source = fs.readFileSync(journalPath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return new Set();
    throw error;
  }
  const journal = JSON.parse(source);
  if (!journal || typeof journal !== 'object' || Array.isArray(journal) || typeof journal.stamp !== 'string' ||
      !Array.isArray(journal.files) || journal.files.some(file => typeof file !== 'string')) {
    throw Error(`Invalid restore journal: ${journalPath}`);
  }
  const recovered = journalAgentNames(journal.files);
  console.warn('WARN: previous restore was interrupted; affected files are now unmanaged');
  if (!dryRun) {
    if (recovered.size) {
      const state = readState(config);
      state.managedAgents = state.managedAgents.filter(name => !recovered.has(name));
      writeState(config, state);
    }
    fs.unlinkSync(journalPath);
  }
  return recovered;
}

export function renderStackAgents(profile, sourceDir) {
  const profileConfig = JSON.parse(fs.readFileSync(path.join(root, 'profiles', `${profile}.json`), 'utf8'));
  const source = path.resolve(sourceDir || path.join(root, 'myagents'));
  const roles = JSON.parse(fs.readFileSync(path.join(source, 'roles.json'), 'utf8'));
  const readMarkdown = directory => Object.fromEntries(
    fs.readdirSync(path.join(source, directory)).filter(name => name.endsWith('.md')).sort()
      .map(name => [name, fs.readFileSync(path.join(source, directory, name), 'utf8')]),
  );
  const rendered = renderAgents({
    roles,
    bodies: readMarkdown('body'),
    partials: readMarkdown('partials'),
    models: profileConfig.agents,
    profile,
  });
  return {roles: roles.roles, profileConfig, rendered};
}

function withInboxDeploymentLock(config, profile, operation) {
  if (!fs.existsSync(path.join(config, 'work-inbox.json'))) return operation();
  const context = loadInboxContext({configDir: config, profile});
  return withControlLockSync(context, {}, operation);
}

export function deployConfig(options) {
  const config = realpathWithMissingSegments(path.resolve(options.configDir));
  const profile = options.profile || resolveProfile({configDir: config});
  if (!options.dryRun && profile !== 'work') {
    return withInboxDeploymentLock(config, profile, () => deployConfigUnlocked(options));
  }
  return deployConfigUnlocked(options);
}

function deployConfigUnlocked({configDir, profile, dryRun = false, adopt = false, pruneLegacy = false, agentsDir: sourceAgentsDir}) {
  const config = realpathWithMissingSegments(path.resolve(configDir));
  const recoveredAgents = recoverInterruptedRestore(config, dryRun);
  const selectedProfile = profile || resolveProfile({configDir: config});
  const agentsDir = path.resolve(config, 'agents');
  const {profileConfig, rendered} = renderStackAgents(selectedProfile, sourceAgentsDir);
  if (!dryRun) fs.mkdirSync(agentsDir, {recursive: true});
  const realAgentsDir = realpathWithMissingSegments(agentsDir);
  const agents = Object.entries(rendered).map(([file, content]) => ({
    file, content, target: resolveAgentDestination(realAgentsDir, file),
  }));

  const globalFile = path.join(config, 'AGENTS.md');
  const policy = fs.readFileSync(path.join(root, 'myagents/global.md'), 'utf8').trimEnd();
  let previous = fs.existsSync(globalFile) ? fs.readFileSync(globalFile, 'utf8') : '';
  if (sha(previous) === oldPolicyHash || previous.trim() === policy.trim()) previous = '';
  const block = `${start}\n${policy}\n${end}`;
  let merged;
  if (previous.includes(start) || previous.includes(end)) {
    const a = previous.indexOf(start);
    const b = previous.indexOf(end);
    if (a < 0 || b < a || previous.indexOf(start, a + start.length) >= 0 || previous.indexOf(end, b + end.length) >= 0) {
      throw Error('Malformed managed AGENTS.md markers; review manually');
    }
    merged = previous.slice(0, a) + block + previous.slice(b + end.length);
  } else {
    merged = (previous.trimEnd() ? `${previous.trimEnd()}\n\n` : '') + block + '\n';
    if (previous.trim()) console.warn('Existing unmanaged global instructions preserved; review them for conflicting old workflow rules.');
  }
  const translatorIndex = fs.readFileSync(path.join(root, 'plugins', 'translate-to-english', 'index.ts'));
  const translatorLib = fs.readFileSync(path.join(root, 'plugins', 'translate-to-english', 'lib.mjs'));
  if (typeof profileConfig.translator?.model !== 'string' || !/^[^\s/]+\/[^\s]+$/.test(profileConfig.translator.model)) {
    throw Error(`Missing or invalid translator model in profile ${selectedProfile}`);
  }
  const translatorConfig = JSON.stringify({
    enabled: true, model: profileConfig.translator.model, timeoutMs: 45000, translateAll: false, cachePerSession: true,
  }, null, 2) + '\n';
  const previousState = readState(config);
  previousState.managedAgents = previousState.managedAgents.filter(name => !recoveredAgents.has(name));
  const managed = new Set(previousState.managedAgents);
  const collisions = [];
  for (const agent of agents) {
    agent.entryType = entryType(agent.target);
    if (agent.entryType === 'missing' || managed.has(agent.file)) continue;
    if (!adopt) collisions.push(agent.file);
    else if (dryRun) console.log(`DRY RUN: adopt unmanaged agent ${agent.file}`);
  }
  if (collisions.length) {
    throw Error(`${dryRun ? 'DRY RUN: ' : ''}Unmanaged agent files collide with generated roles: ${collisions.sort().join(', ')}; rerun with --adopt to back up and take ownership`);
  }
  if (!dryRun && selectedProfile !== 'work') revokeInboxGenerationUnlocked(config);
  const backup = backupDir(config);
  if (dryRun) console.log(`DRY RUN: backup directory before any write: ${backup}`);
  else {
    fs.mkdirSync(backup, {recursive: true});
    console.log(`Backup directory created before any write: ${backup}`);
  }

  function write(file, content, {adoptExisting = false} = {}) {
    const type = entryType(file);
    const exists = type !== 'missing';
    if (exists && type === 'file' && !adoptExisting && fs.readFileSync(file).equals(Buffer.from(content))) return;
    let saved;
    if (exists) {
      const relative = path.relative(config, file);
      const name = relative.startsWith('..') || path.isAbsolute(relative)
        ? path.join('external', sha(file).slice(0, 12), path.basename(file))
        : relative;
      saved = path.join(backup, name);
      if (dryRun) console.log(`DRY RUN: backup ${file} -> ${saved}`);
      else {
        fs.mkdirSync(path.dirname(saved), {recursive: true});
        if (adoptExisting || type !== 'file') fs.renameSync(file, saved);
        else fs.writeFileSync(saved, fs.readFileSync(file));
      }
    }
    if (dryRun) {
      console.log(`DRY RUN: write ${file}`);
      return;
    }
    atomicWrite(file, content);
  }

  write(globalFile, merged);
  for (const agent of agents) {
    write(agent.target, agent.content, {adoptExisting: !managed.has(agent.file) && agent.entryType !== 'missing'});
  }

  const current = agents.map(agent => agent.file);
  const currentSet = new Set(current);
  const legacySet = new Set(legacyAgentFiles);
  const removed = [];
  const legacyPresent = [];
  if (fs.existsSync(realAgentsDir)) {
    for (const filename of fs.readdirSync(realAgentsDir).filter(name => name.endsWith('.md')).sort()) {
      if (currentSet.has(filename)) continue;
      const file = path.join(realAgentsDir, filename);
      if (legacySet.has(filename) && pruneLegacy) {
        const saved = path.join(backup, 'agents', filename);
        if (dryRun) console.log(`DRY RUN: prune legacy agent ${file} -> ${saved}`);
        else {
          fs.mkdirSync(path.dirname(saved), {recursive: true});
          fs.renameSync(file, saved);
        }
        removed.push(filename);
        if (!dryRun) console.log(`removed legacy agent ${filename.slice(0, -3)} (backed up)`);
        continue;
      }
      if (legacySet.has(filename)) {
        legacyPresent.push(filename.slice(0, -3));
        if (!managed.has(filename)) console.log(`preserved unmanaged agent ${filename}`);
        continue;
      }
      if (!managed.has(filename)) {
        console.log(`preserved unmanaged agent ${filename}`);
        continue;
      }
      const saved = path.join(backup, 'agents', filename);
      if (dryRun) console.log(`DRY RUN: prune ${file} -> ${saved}`);
      else {
        fs.mkdirSync(path.dirname(saved), {recursive: true});
        fs.renameSync(file, saved);
      }
      removed.push(filename);
      if (!dryRun) console.log(`removed ${filename} (backed up)`);
    }
  }
  if (!pruneLegacy && legacyPresent.length) {
    console.log(`legacy agents present: ${legacyPresent.join(', ')}; rerun with --prune-legacy to back them up and remove them`);
  }

  write(path.join(config, 'stack-profile'), `${selectedProfile}\n`);
  const plugin = path.join(config, 'plugins', 'translate-to-english');
  write(path.join(plugin, 'index.ts'), translatorIndex);
  write(path.join(plugin, 'lib.mjs'), translatorLib);
  write(path.join(plugin, 'config.json'), translatorConfig);
  const nextState = {...previousState, managedAgents: current.sort(), plugins: previousState.plugins};
  if (dryRun) console.log(`DRY RUN: write ${statePath(config)}`);
  else writeState(config, nextState);
  const summary = `profile ${selectedProfile}: ${agents.length} agents; ${removed.length} managed Markdown agents moved to the backup. Policy and translator deployed.`;
  console.log(dryRun ? `DRY RUN: would deploy ${summary}` : `Deployed ${summary}`);
  return {backup, removed};
}

function filesUnder(directory, base = directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, {withFileTypes: true}).flatMap(entry => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? filesUnder(file, base) : [path.relative(base, file)];
  });
}

export function restoreBackup({configDir, stamp, dryRun = false}) {
  const config = path.resolve(configDir);
  const recoveredAgents = recoverInterruptedRestore(config, dryRun);
  const backup = path.join(config, 'stack-backups', stamp);
  if (stamp.includes('/') || stamp.includes('\\') || stamp === '.' || stamp === '..' ||
      !fs.existsSync(backup) || !fs.statSync(backup).isDirectory()) {
    throw Error(`Backup not found: ${backup}`);
  }
  const restored = filesUnder(backup).sort();
  const entries = restored.map(relative => {
    const source = path.join(backup, relative);
    let content;
    try {
      if (entryType(source) !== 'file') throw Error('not a regular file');
      content = fs.readFileSync(source);
    } catch (error) {
      throw Error(`Restore source must exist, be readable and be a regular file: ${source} (${error.message})`);
    }
    return {relative, source, target: path.join(config, relative), content};
  });
  const restoredProfile = entries.find(entry => entry.relative === 'stack-profile')?.content.toString('utf8').trim();
  const publishRestore = () => {
    if (!dryRun && restoredProfile === 'home') revokeInboxGenerationUnlocked(config);
    const journalPath = path.join(config, 'stack-restore.json');
    if (!dryRun) atomicWrite(journalPath, `${JSON.stringify({stamp, files: restored}, null, 2)}\n`);
    const safetyBackup = path.join(config, 'stack-backups', `${stamp}-restore-${process.pid}`);
    for (const {relative, source, target, content} of entries) {
      const exists = fs.existsSync(target);
      const differs = !exists || !fs.readFileSync(target).equals(content);
      const saved = path.join(safetyBackup, relative);
      if (exists && differs) {
        if (dryRun) console.log(`DRY RUN: backup current ${target} -> ${saved}`);
        else {
          fs.mkdirSync(path.dirname(saved), {recursive: true});
          fs.copyFileSync(target, saved);
        }
      }
      if (dryRun) console.log(`DRY RUN: restore ${source} -> ${target}`);
      else {
        if (differs) atomicWrite(target, content);
        console.log(`restored ${relative}`);
      }
    }
    const restoredAgents = new Set(restored.filter(relative => path.dirname(relative) === 'agents' && relative.endsWith('.md'))
      .map(relative => path.basename(relative)));
    const state = readState(config);
    state.managedAgents = state.managedAgents.filter(name => !restoredAgents.has(name) && !recoveredAgents.has(name));
    if (dryRun) console.log(`DRY RUN: write ${statePath(config)}`);
    else {
      writeState(config, state);
      fs.unlinkSync(journalPath);
    }
    return {backup, restored};
  };
  if (!dryRun && restoredProfile === 'home') return withInboxDeploymentLock(config, restoredProfile, publishRestore);
  return publishRestore();
}

function option(args, name, fallback) {
  const index = args.indexOf(name);
  if (index < 0) return fallback;
  if (!args[index + 1] || args[index + 1].startsWith('--')) throw Error(`Missing ${name} value`);
  return args[index + 1];
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--skills')) {
    console.error('The legacy --skills path has been retired. Use bin/install-skills.sh or bin/install-skills.ps1 (Vercel Skills CLI).');
    process.exitCode = 2;
    return;
  }
  const config = path.resolve(option(args, '--config-dir', resolveConfigDir()));
  const dryRun = args.includes('--dry-run');
  const adopt = args.includes('--adopt');
  const pruneLegacy = args.includes('--prune-legacy');
  const restore = option(args, '--restore');
  if (restore !== undefined) {
    restoreBackup({configDir: config, stamp: restore, dryRun});
    return;
  }
  // Retained for CLI compatibility; Vercel owns skill locations.
  option(args, '--skills-dir', path.join(root, 'skills'));
  const sourceAgentsDir = option(args, '--agents-dir', path.join(root, 'myagents'));
  const index = args.indexOf('--profile');
  const flag = index < 0 ? undefined : args[index + 1] || '';
  const noSavedProfile = !process.env.AGENT_STACK_PROFILE && !fs.existsSync(path.join(config, 'stack-profile'));
  const profile = resolveProfile({configDir: config, flag: dryRun && flag === undefined && noSavedProfile ? 'work' : flag});
  deployConfig({configDir: config, profile, dryRun, adopt, pruneLegacy, agentsDir: sourceAgentsDir});
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

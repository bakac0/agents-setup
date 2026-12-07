import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {capture} from './proc.mjs';

const setupRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const managedAgentPattern = /^[a-z0-9][a-z0-9-]*\.md$/;
const defaults = () => ({schemaVersion: 1, managedAgents: [], plugins: {}});

export function statePath(configDir) {
  return path.join(path.resolve(configDir), 'stack-state.json');
}

function validState(state) {
  return Boolean(state) && typeof state === 'object' && !Array.isArray(state) &&
    state.schemaVersion === 1 && Array.isArray(state.managedAgents) &&
    state.managedAgents.every(name => typeof name === 'string' && managedAgentPattern.test(name)) &&
    Boolean(state.plugins) && typeof state.plugins === 'object' && !Array.isArray(state.plugins);
}

function validateState(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state) || state.schemaVersion !== 1 ||
      !Array.isArray(state.managedAgents) || !state.plugins || typeof state.plugins !== 'object' || Array.isArray(state.plugins)) {
    throw Error('Invalid deployment state');
  }
  for (const name of state.managedAgents) {
    if (typeof name !== 'string' || !managedAgentPattern.test(name)) {
      throw Error(`Invalid managedAgents entry: ${String(name)}`);
    }
  }
}

export function readState(configDir) {
  let source;
  try {
    source = fs.readFileSync(statePath(configDir), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return defaults();
    throw error;
  }
  try {
    const state = JSON.parse(source);
    return validState(state) ? state : defaults();
  } catch {
    return defaults();
  }
}

export function writeState(configDir, state) {
  validateState(state);
  const file = statePath(configDir);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, {flag: 'wx', mode: 0o600});
    fs.renameSync(temp, file);
  } finally {
    if (fs.existsSync(temp)) fs.rmSync(temp);
  }
}

export function mergePlugins(state, resolvedVersions) {
  if (!resolvedVersions || typeof resolvedVersions !== 'object' || Array.isArray(resolvedVersions)) {
    throw Error('Invalid resolved plugin versions');
  }
  const merged = {...state, plugins: {...state.plugins, ...resolvedVersions}};
  validateState(merged);
  return merged;
}

function observedVersion(command, args, env) {
  try {
    return capture(command, args, {env, stdoutOnly: true}) || null;
  } catch {
    return null;
  }
}

function observedBacklogVersion(configDir, env) {
  if (!configDir) return null;
  try {
    const config = JSON.parse(fs.readFileSync(path.join(configDir, 'work-inbox.json'), 'utf8').replace(/^\uFEFF/, ''));
    const cli = config.backlogCli;
    if (typeof cli !== 'string' || !path.isAbsolute(cli) || /\.(?:cmd|bat)$/i.test(cli) || /^npx(?:-cli)?(?:\.m?js|\.exe)?$/i.test(path.basename(cli))) return null;
    return /\.m?js$/i.test(cli)
      ? observedVersion(process.execPath, [cli, '--version'], env)
      : observedVersion(cli, ['--version'], env);
  } catch {
    return null;
  }
}

function fallbackRevision(root) {
  try {
    const {version} = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    return typeof version === 'string' && version.trim() ? version.trim() : 'unknown';
  } catch {
    return 'unknown';
  }
}

export function recordReproducibility(state, {setupRoot: root = setupRoot, configDir, env = process.env} = {}) {
  validateState(state);
  const setupRevision = observedVersion('git', ['-C', root, 'describe', '--always', '--dirty'], env) || fallbackRevision(root);
  return {
    ...state,
    setupRevision,
    observedVersions: {
      node: process.versions.node,
      opencode: observedVersion('opencode', ['--version'], env),
      backlog: observedBacklogVersion(configDir, env),
      orca: observedVersion('orca', ['--version'], env),
      plugins: {...state.plugins},
    },
  };
}

import fs from 'node:fs';
import path from 'node:path';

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

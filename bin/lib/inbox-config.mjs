import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {resolveConfigDir} from './config.mjs';
import {resolveProfile} from '../profile.mjs';
import {withControlLockSync} from './inbox-lock.mjs';

const setupRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const secretKey = /token|secret|password|credential|api[_-]?key|private[_-]?key/i;
const cloudParts = new Set(['dropbox', 'onedrive', 'google drive', 'googledrive', 'icloud', 'nextcloud', 'owncloud', 'box sync', 'cloudstation']);

function rejectSecrets(value, location = 'work-inbox.json') {
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    if (secretKey.test(key)) throw Error(`Secret-looking config key ${location}.${key} is forbidden; use the approved environment variables.`);
    rejectSecrets(child, `${location}.${key}`);
  }
}

function inside(child, parent) {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function overlap(left, right) {
  return inside(left, right) || inside(right, left);
}

function realLocation(location) {
  try { return fs.realpathSync(location); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const parent = path.dirname(location);
    if (parent === location) throw error;
    return path.join(realLocation(parent), path.basename(location));
  }
}

function requireString(value, name) {
  if (typeof value !== 'string' || !value.trim()) throw Error(`Invalid work-inbox.json ${name}; expected a non-empty string.`);
  return value.trim();
}

function requireAbsolute(value, name) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) throw Error(`Invalid work-inbox.json ${name}; an absolute path is required.`);
  return path.resolve(value);
}

function validateLocation(config) {
  const inboxDir = realLocation(config.inboxDir);
  if (overlap(inboxDir, realLocation(setupRoot))) throw Error('The inbox directory must not overlap the setup checkout.');
  for (const [alias, project] of Object.entries(config.projects)) {
    if (overlap(inboxDir, realLocation(project))) throw Error(`The inbox directory must not overlap configured project ${alias}.`);
  }
  let current = inboxDir;
  while (true) {
    if (fs.existsSync(path.join(current, '.git'))) throw Error(`The inbox directory must not be inside an ancestor Git checkout: ${current}.`);
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  if (config.confirmOutsideCloudSync !== true) {
    for (const location of [config.inboxDir, inboxDir]) {
      let current = location;
      while (true) {
        if (cloudParts.has(path.basename(current).toLowerCase().trim()) && inside(inboxDir, realLocation(current))) {
          throw Error('The inbox directory is inside a cloud-sync directory; move it outside cloud synchronization or explicitly confirm the location.');
        }
        const parent = path.dirname(current);
        if (parent === current) break;
        current = parent;
      }
    }
  }
}

export function validateInboxConfig(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid work-inbox.json root; expected an object.');
  rejectSecrets(value);
  if (value.schemaVersion !== 1) throw Error('work-inbox.json schemaVersion must be 1.');
  if (typeof value.enabled !== 'boolean') throw Error('work-inbox.json enabled must be a boolean.');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.generation)) {
    throw Error('work-inbox.json generation must be a UUID.');
  }
  value.inboxDir = requireAbsolute(value.inboxDir, 'inboxDir');
  if (!value.workspace || typeof value.workspace !== 'object' || Array.isArray(value.workspace)) throw Error('Invalid workspace object.');
  requireString(value.workspace.id, 'workspace.id');
  if (!Array.isArray(value.workspace.hosts) || !value.workspace.hosts.length) throw Error('workspace.hosts must be a non-empty array.');
  value.workspace.hosts = value.workspace.hosts.map(host => requireString(host, 'workspace.hosts[]').toLowerCase());
  requireString(value.owner, 'owner');
  if (!Array.isArray(value.channels) || !value.channels.every(channel => typeof channel === 'string' && channel)) throw Error('channels must be a string array.');
  requireString(value.emoji, 'emoji');
  value.backlogCli = requireAbsolute(value.backlogCli, 'backlogCli');
  if (/\.(?:cmd|bat)$/i.test(value.backlogCli)) throw Error('A .cmd/.bat Backlog CLI is refused; configure a native executable or .js/.mjs entry point.');
  if (/^npx(?:-cli)?(?:\.m?js|\.exe)?$/i.test(path.basename(value.backlogCli))) throw Error('An npx Backlog CLI is refused; configure the locally provisioned executable directly.');
  if (!value.projects || typeof value.projects !== 'object' || Array.isArray(value.projects)) throw Error('projects must be an object of aliases to absolute paths.');
  for (const [alias, project] of Object.entries(value.projects)) {
    if (!/^[A-Za-z0-9._-]+$/.test(alias)) throw Error(`Invalid project alias ${alias}.`);
    value.projects[alias] = requireAbsolute(project, `projects.${alias}`);
  }
  if (!Array.isArray(value.botSources)) throw Error('botSources must be an array.');
  validateLocation(value);
  return value;
}

export function loadInboxContext({configDir = resolveConfigDir(), profile} = {}) {
  configDir = path.resolve(configDir);
  const selectedProfile = resolveProfile({configDir, flag: profile});
  const configPath = path.join(configDir, 'work-inbox.json');
  let config = null;
  if (fs.existsSync(configPath)) config = validateInboxConfig(JSON.parse(fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, '')));
  const deployedPath = path.join(configDir, 'stack-profile');
  const deployedProfile = fs.existsSync(deployedPath) ? fs.readFileSync(deployedPath, 'utf8').trim() : '';
  return {
    configDir,
    configPath,
    config,
    profile: selectedProfile,
    deployedProfile,
    setupRoot,
    metadataDir: config ? path.join(config.inboxDir, '.agents-setup') : null,
    receiptsDir: config ? path.join(config.inboxDir, '.agents-setup', 'receipts') : null,
  };
}

export function requireInboxConfig(context) {
  if (!context.config) throw Error(`Work inbox is not configured at ${context.configPath}.`);
  return context.config;
}

export function requireWorkProfile(context) {
  if (context.profile !== 'work' || context.deployedProfile !== 'work') {
    throw Error(`Work inbox requires resolved and deployed work profile (resolved ${context.profile || 'none'}, deployed ${context.deployedProfile || 'none'}).`);
  }
}

export function requireEnabled(context) {
  requireInboxConfig(context);
  requireWorkProfile(context);
  if (!context.config.enabled) throw Error('Work inbox is disabled; run inbox enable explicitly to opt in.');
}

function writeConfig(configPath, config) {
  const temp = `${configPath}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(config, null, 2) + '\n', {flag: 'wx', mode: 0o600});
    fs.renameSync(temp, configPath);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}

export function setInboxEnabled(context, enabled) {
  requireInboxConfig(context);
  requireWorkProfile(context);
  return withControlLockSync(context, {}, () => {
    const fresh = loadInboxContext({configDir: context.configDir, profile: context.profile});
    requireInboxConfig(fresh);
    requireWorkProfile(fresh);
    if (fresh.config.inboxDir !== context.config.inboxDir) throw Error('The configured inbox directory changed; retry with fresh configuration.');
    const updated = {...fresh.config, enabled, generation: randomUUID()};
    writeConfig(fresh.configPath, updated);
    context.config = updated;
  });
}

export function revokeInboxGenerationUnlocked(configDir) {
  const configPath = path.join(path.resolve(configDir), 'work-inbox.json');
  if (!fs.existsSync(configPath)) return;
  const current = JSON.parse(fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, ''));
  if (current.enabled === false) return;
  writeConfig(configPath, {...current, enabled: false, generation: randomUUID()});
}

export function revokeInboxGeneration(configDir) {
  const configPath = path.join(path.resolve(configDir), 'work-inbox.json');
  if (!fs.existsSync(configPath)) return;
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, ''));
  if (config.enabled === false) return;
  const context = loadInboxContext({configDir});
  return withControlLockSync(context, {}, () => revokeInboxGenerationUnlocked(configDir));
}

import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {resolveConfigDir} from './config.mjs';
import {resolveProfile} from '../profile.mjs';

const setupRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const cloudParts = new Set(['dropbox', 'onedrive', 'google drive', 'googledrive', 'icloud', 'nextcloud', 'owncloud', 'box sync', 'cloudstation']);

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
  for (const location of [config.inboxDir, inboxDir]) {
    let current = location;
    while (true) {
      if (cloudParts.has(path.basename(current).toLowerCase().trim()) && inside(inboxDir, realLocation(current))) {
        throw Error('The inbox directory is inside a cloud-sync directory; move it outside cloud synchronization.');
      }
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
  }
}

export function validateInboxConfig(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid work-inbox.json root; expected an object.');
  if (value.schemaVersion !== 1) throw Error('work-inbox.json schemaVersion must be 1.');
  value.inboxDir = requireAbsolute(value.inboxDir, 'inboxDir');
  value.backlogCli = requireAbsolute(value.backlogCli, 'backlogCli');
  if (/\.(?:cmd|bat)$/i.test(value.backlogCli)) throw Error('A .cmd/.bat Backlog CLI is refused; configure a native executable or .js/.mjs entry point.');
  if (/^npx(?:-cli)?(?:\.m?js|\.exe)?$/i.test(path.basename(value.backlogCli))) throw Error('An npx Backlog CLI is refused; configure the locally provisioned executable directly.');
  if (!value.projects || typeof value.projects !== 'object' || Array.isArray(value.projects)) throw Error('projects must be an object of aliases to absolute paths.');
  for (const [alias, project] of Object.entries(value.projects)) {
    if (!/^[A-Za-z0-9._-]+$/.test(alias)) throw Error(`Invalid project alias ${alias}.`);
    value.projects[alias] = requireAbsolute(project, `projects.${alias}`);
  }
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

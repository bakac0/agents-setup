import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const fakeBacklog = fileURLToPath(new URL('./fake-backlog.mjs', import.meta.url));
export const inboxCli = fileURLToPath(new URL('../../../bin/inbox.mjs', import.meta.url));

export function makeWorld(t, {profile = 'work', deployedProfile = profile, config = {}} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agents-inbox-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const configDir = path.join(root, 'config');
  const inboxDir = path.join(root, 'Work Inbox');
  const projectDir = path.join(root, 'Product Repository');
  fs.mkdirSync(configDir, {recursive: true});
  fs.mkdirSync(projectDir);
  fs.writeFileSync(path.join(configDir, 'stack-profile'), `${deployedProfile}\n`);
  const value = {
    schemaVersion: 1,
    inboxDir,
    backlogCli: fakeBacklog,
    projects: {app: projectDir},
    ...config,
  };
  fs.writeFileSync(path.join(configDir, 'work-inbox.json'), JSON.stringify(value, null, 2));
  return {root, configDir, inboxDir, projectDir, profile, deployedProfile, config: value};
}

function environment(world, overrides) {
  return {
    ...process.env,
    OPENCODE_CONFIG_DIR: world.configDir,
    AGENT_STACK_PROFILE: world.profile,
    FAKE_BACKLOG_LOG: path.join(world.root, 'backlog-calls.jsonl'),
    FAKE_BACKLOG_VERSION: '',
    FAKE_BACKLOG_BAD_LIST: '',
    ...overrides,
  };
}

export function runInbox(world, args, {env = {}, profile} = {}) {
  return spawnSync(process.execPath, [inboxCli, ...args], {
    cwd: world.root,
    env: environment(world, {...env, ...(profile === undefined ? {} : {AGENT_STACK_PROFILE: profile})}),
    encoding: 'utf8',
    timeout: 15000,
  });
}

export function initInbox(world, options = {}) {
  const result = runInbox(world, ['init', '--inbox-dir', world.inboxDir, '--confirm-work-owned'], options);
  assert.equal(result.status, 0, result.stderr);
  return result;
}

export function createTask(world, title, {description = '', reference} = {}) {
  const args = ['task', 'create', title, '-d', description];
  if (reference !== undefined) args.push('--ref', reference);
  const result = spawnSync(process.execPath, [fakeBacklog, ...args], {
    cwd: world.inboxDir,
    env: environment(world),
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  return result;
}

export function calls(world) {
  const file = path.join(world.root, 'backlog-calls.jsonl');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
}

export function taskFiles(world) {
  function walk(directory) {
    if (!fs.existsSync(directory)) return [];
    return fs.readdirSync(directory, {withFileTypes: true}).flatMap(entry => {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) return walk(file);
      return entry.isFile() && entry.name.endsWith('.md') ? [file] : [];
    });
  }
  return walk(path.join(world.inboxDir, 'backlog'));
}

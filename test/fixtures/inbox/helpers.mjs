import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const fakeBacklog = fileURLToPath(new URL('./fake-backlog.mjs', import.meta.url));
export const inboxCli = fileURLToPath(new URL('../../../bin/inbox.mjs', import.meta.url));
export const canonicalUrl = 'https://company.slack.com/archives/C123/p1765123456789012?thread_ts=1765123000.000100&cid=C123';

export function makeWorld(t, {profile = 'work', deployedProfile = profile, enabled = true, config = {}} = {}) {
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
    enabled,
    generation: '70a0328f-46cd-4c8f-b28f-e7538010d42a',
    inboxDir,
    workspace: {id: 'T123', hosts: ['company.slack.com']},
    owner: 'U123',
    channels: ['C123'],
    emoji: 'inbox_tray',
    backlogCli: fakeBacklog,
    projects: {app: projectDir},
    botSources: [],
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
    AGENT_STACK_SLACK_BOT_TOKEN: '',
    AGENT_STACK_SLACK_APP_TOKEN: '',
    FAKE_BACKLOG_LOG: path.join(world.root, 'backlog-calls.jsonl'),
    FAKE_BACKLOG_VERSION: '',
    FAKE_BACKLOG_BAD_LIST: '',
    FAKE_BACKLOG_FAIL_AFTER_CREATE: '',
    FAKE_BACKLOG_FAIL_BEFORE_CREATE: '',
    FAKE_BACKLOG_CREATE_GATE: '',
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

export async function runInboxAsync(world, args, {env = {}} = {}) {
  const child = spawn(process.execPath, [inboxCli, ...args], {
    cwd: world.root,
    env: environment(world, env),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '', stderr = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const status = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  return {status, stdout, stderr};
}

export function initInbox(world, options = {}) {
  const result = runInbox(world, ['init', '--inbox-dir', world.inboxDir, '--confirm-work-owned'], options);
  assert.equal(result.status, 0, result.stderr);
  return result;
}

export function capture(world, title = 'Review the export request', options = {}) {
  return runInbox(world, ['capture', '--url', canonicalUrl, '--title', title], options);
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

export function receipts(world) {
  const directory = path.join(world.inboxDir, '.agents-setup', 'receipts');
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory).filter(name => name.endsWith('.json')).sort().map(name => ({
    file: path.join(directory, name),
    ...JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8')),
  }));
}

import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const BACKLOG_VERSION = '1.57.4';
// shortcut: Backlog treats the last configured status as terminal, so Dismissed is last and counts as closed; revisit if upstream adds per-status terminal flags.
export const REQUIRED_STATUSES = ['New', 'Accepted', 'Done', 'Dismissed'];
export const INIT_ARGS = Object.freeze([
  'init', 'Work Inbox', '--no-git', '--defaults', '--integration-mode', 'none',
  '--backlog-dir', 'backlog', '--config-location', 'folder',
]);

function sanitized(text) {
  let result = String(text || '');
  for (const name of ['AGENT_STACK_SLACK_BOT_TOKEN', 'AGENT_STACK_SLACK_APP_TOKEN']) {
    const value = process.env[name];
    if (value) result = result.replaceAll(value, '[secret]');
  }
  return result;
}

export function runBacklog(context, args, {cwd = context.config.inboxDir, interactive = false} = {}) {
  const cli = context.config.backlogCli;
  const scripted = /\.(?:js|mjs)$/i.test(cli);
  const command = scripted ? process.execPath : cli;
  const commandArgs = scripted ? [cli, ...args] : args;
  const env = {...process.env};
  delete env.AGENT_STACK_SLACK_BOT_TOKEN;
  delete env.AGENT_STACK_SLACK_APP_TOKEN;
  const result = spawnSync(command, commandArgs, {
    cwd,
    env,
    shell: false,
    windowsHide: true,
    encoding: 'utf8',
    stdio: interactive ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    maxBuffer: 10 * 1024 * 1024,
  });
  if (result.error) throw Error(`Cannot execute Backlog.md: ${sanitized(result.error.message)}`);
  if (result.status !== 0) {
    const detail = sanitized(result.stderr || result.stdout).trim();
    throw Error(`Backlog ${args.slice(0, 2).join(' ')} failed with exit ${result.status ?? 'unknown'}${detail ? `: ${detail}` : '.'}`);
  }
  return {stdout: result.stdout || '', stderr: result.stderr || ''};
}

export function verifyBacklogVersion(context) {
  const {stdout} = runBacklog(context, ['--version'], {cwd: context.configDir});
  const version = stdout.trim();
  if (version !== BACKLOG_VERSION) throw Error(`Backlog.md ${BACKLOG_VERSION} is required; found ${version || 'no version'}.`);
  return version;
}

function parseStatuses(source) {
  const inline = source.match(/^statuses:\s*(\[[^\r\n]+\])/m);
  if (inline) {
    try { return JSON.parse(inline[1]); } catch { throw Error('Cannot parse Backlog statuses in backlog/config.yml.'); }
  }
  const block = source.match(/^statuses:\s*\r?\n((?:[ \t]+-[ \t]+[^\r\n]+\r?\n?)*)/m);
  if (!block) return [];
  return [...block[1].matchAll(/^[ \t]+-[ \t]+(.+)$/gm)].map(match => {
    const value = match[1].trim();
    if (value.startsWith('"')) return JSON.parse(value);
    if (value.startsWith("'")) return value.slice(1, -1).replaceAll("''", "'");
    return value;
  });
}

export function initializeBacklog(context) {
  verifyBacklogVersion(context);
  fs.mkdirSync(context.config.inboxDir, {recursive: true});
  runBacklog(context, [...INIT_ARGS]);
  const configPath = path.join(context.config.inboxDir, 'backlog', 'config.yml');
  if (!fs.existsSync(configPath)) throw Error('Backlog initialization did not create backlog/config.yml.');
  const source = fs.readFileSync(configPath, 'utf8');
  const statusPattern = /^statuses:[ \t]*(?:\[[^\r\n]*\][ \t]*|(?:\r?\n[ \t]+-[ \t]+[^\r\n]+)+)(?=\r?$)/gm;
  const defaultPattern = /^default_status:[ \t]*(?:"(?:To Do|New)"|'(?:To Do|New)'|To Do|New)[ \t]*(?=\r?$)/gm;
  const statusBlocks = [...source.matchAll(statusPattern)];
  const defaults = [...source.matchAll(defaultPattern)];
  let statuses;
  try { statuses = statusBlocks.length === 1 ? parseStatuses(statusBlocks[0][0]) : []; }
  catch { statuses = []; }
  const expected = [JSON.stringify(['To Do', 'In Progress', 'Done']), JSON.stringify(REQUIRED_STATUSES)];
  if (statusBlocks.length !== 1 || defaults.length !== 1 ||
      [...source.matchAll(/^statuses:/gm)].length !== 1 ||
      [...source.matchAll(/^default_status:/gm)].length !== 1 ||
      !expected.includes(JSON.stringify(statuses))) {
    throw Error('Cannot configure inbox statuses: expected the pinned init statuses and default_status shape exactly once in backlog/config.yml.');
  }
  const configured = source.replace(statusPattern, `statuses: ${JSON.stringify(REQUIRED_STATUSES).replaceAll(',', ', ')}`)
    .replace(defaultPattern, 'default_status: "New"');
  if (configured !== source) fs.writeFileSync(configPath, configured);
}

export function listTasks(context) {
  const {stdout} = runBacklog(context, ['task', 'list', '--json']);
  let data;
  try { data = JSON.parse(stdout); } catch { throw Error('Backlog task list did not return valid JSON.'); }
  if (data?.schemaVersion !== 1 || data.kind !== 'task-list' || !Array.isArray(data.tasks)) {
    throw Error('Backlog task list must use schemaVersion 1, kind task-list and a tasks array.');
  }
  for (const task of data.tasks) {
    if (!task || typeof task.id !== 'string' || typeof task.title !== 'string' || typeof task.status !== 'string') {
      throw Error('Backlog task list contains an invalid task record.');
    }
  }
  return data.tasks;
}

export function viewTask(context, taskId) {
  const {stdout} = runBacklog(context, ['task', 'view', taskId, '--json']);
  let data;
  try { data = JSON.parse(stdout); } catch { throw Error('Backlog task view did not return valid JSON.'); }
  if (data?.schemaVersion !== 1 || data.kind !== 'task-view' || data.task?.id !== taskId) {
    throw Error(`Backlog task view returned an incompatible record for ${taskId}.`);
  }
  return data.task;
}

export function createTask(context, {title, description, permalink}) {
  runBacklog(context, ['task', 'create', title, '-d', description, '--ref', permalink]);
}

export function editTask(context, taskId, {title, status, description}) {
  const args = ['task', 'edit', taskId];
  if (title !== undefined) args.push('--title', title);
  if (status !== undefined) args.push('--status', status);
  if (description !== undefined) args.push('-d', description);
  runBacklog(context, args);
}

export function showBoard(context, {interactive = Boolean(process.stdout.isTTY && process.stdin.isTTY)} = {}) {
  if (interactive) return runBacklog(context, ['board'], {interactive: true}).stdout;
  return runBacklog(context, ['task', 'list', '--plain']).stdout;
}

function taskIdentity(source) {
  const frontmatter = source.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!frontmatter) return null;
  const idLine = frontmatter[1].match(/^id:\s*(.+?)\s*$/m)?.[1];
  let id = null;
  if (idLine) {
    try { id = idLine.startsWith('"') ? JSON.parse(idLine) : idLine.replace(/^'(.*)'$/, '$1'); } catch { id = null; }
  }
  if (typeof id !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]*$/.test(id) ||
      !/^title:[ \t]*\S[^\r\n]*$/m.test(frontmatter[1]) || !/^status:[ \t]*\S[^\r\n]*$/m.test(frontmatter[1])) return null;
  const body = source.slice(frontmatter[0].length);
  const referenceBlock = frontmatter[1].match(/^references:[ \t]*\r?\n((?:[ \t]+-[ \t]+[^\r\n]+\r?\n?)*)/m)?.[1] || '';
  const references = [...referenceBlock.matchAll(/^[ \t]+-[ \t]+(.+)$/gm)].flatMap(match => {
    const value = match[1].trim();
    try { return [value.startsWith('"') ? JSON.parse(value) : value.replace(/^'(.*)'$/, '$1').replaceAll("''", "'")]; }
    catch { return []; }
  });
  const inline = frontmatter[1].match(/^references:[ \t]*(\[[^\r\n]*\])[ \t]*$/m);
  if (inline) {
    try {
      const values = JSON.parse(inline[1]);
      if (Array.isArray(values)) references.push(...values.filter(value => typeof value === 'string'));
    } catch { /* Unparseable references cannot confirm a source. */ }
  }
  references.push(...(body.match(/https:\/\/[^\s<>"'\])]+/g) || []));
  return {id, body, references};
}

export function scanSourceMarkers(context) {
  const found = new Map();
  function walk(directory) {
    if (!fs.existsSync(directory)) return;
    for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile() && entry.name.endsWith('.md')) {
        const source = fs.readFileSync(file, 'utf8');
        const task = taskIdentity(source);
        if (!task) continue;
        const {id, body, references} = task;
        for (const match of body.matchAll(/<!-- agents-setup-source:([a-f0-9]{64}) -->/g)) {
          const entries = found.get(match[1]) || [];
          entries.push({id, file, references});
          found.set(match[1], entries);
        }
      }
    }
  }
  walk(path.join(context.config.inboxDir, 'backlog', 'tasks'));
  walk(path.join(context.config.inboxDir, 'backlog', 'archive', 'tasks'));
  return found;
}

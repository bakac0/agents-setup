import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {createTask, editTask, REQUIRED_STATUSES, scanSourceMarkers, verifyBacklogVersion, viewTask} from './backlog.mjs';
import {loadInboxContext, requireEnabled} from './inbox-config.mjs';
import {withControlLock} from './inbox-lock.mjs';

const markerBlock = /<!-- agents-setup-metadata\r?\n([\s\S]*?)\r?\n-->/;
const MAX_CREATE_ATTEMPTS = 5;
const RETRY_BASE_MS = 30000;
const RETRY_CAP_MS = 900000;
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

function atomicJson(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`;
  let descriptor;
  try {
    descriptor = fs.openSync(temp, 'wx', 0o600);
    fs.writeFileSync(descriptor, JSON.stringify(value, null, 2) + '\n');
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    fs.renameSync(temp, file);
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}

function lockPath(context) {
  return path.join(context.metadataDir, 'writer.lock');
}

function lockPid(file) {
  try {
    const {pid} = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Number.isInteger(pid) || pid <= 0) throw Error('invalid PID');
    return pid;
  } catch {
    throw Error('Writer lock is unreadable; inspect it before recovery.');
  }
}

function running(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

export async function withWriterLock(context, {force = false, timeoutMs = 10000, retryMs = 25} = {}, operation) {
  if (typeof operation !== 'function') throw Error('A writer-lock operation is required.');
  const file = lockPath(context);
  fs.mkdirSync(context.metadataDir, {recursive: true});
  const started = Date.now();
  let owned = false;
  while (!owned) {
    const temp = `${file}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`;
    try {
      fs.writeFileSync(temp, JSON.stringify({pid: process.pid, createdAt: new Date().toISOString()}) + '\n', {flag: 'wx', mode: 0o600});
      fs.linkSync(temp, file);
      owned = true;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (force) {
        const guard = `${file}.recovery`;
        let descriptor;
        try {
          try { descriptor = fs.openSync(guard, 'wx', 0o600); }
          catch (error) {
            if (error.code === 'EEXIST') throw Error('Writer lock recovery is already in progress; retry after inspecting the recovery guard.');
            throw error;
          }
          // Re-read only under the guard: another recoverer may have replaced the stale lock.
          if (fs.existsSync(file)) {
            const pid = lockPid(file);
            if (running(pid)) throw Error(`Writer lock PID ${pid} is still running; forced recovery is refused.`);
            fs.unlinkSync(file);
          }
          fs.linkSync(temp, file);
          owned = true;
        } finally {
          if (descriptor !== undefined) {
            fs.closeSync(descriptor);
            fs.unlinkSync(guard);
          }
        }
        continue;
      }
      const pid = lockPid(file);
      if (!running(pid)) {
        throw Error(`Stale writer lock from dead PID ${pid}; rerun recover with --force after confirming it is dead.`);
      }
      if (Date.now() - started >= timeoutMs) throw Error(`Writer lock is held by PID ${pid}.`);
      await delay(retryMs);
    } finally {
      if (fs.existsSync(temp)) fs.unlinkSync(temp);
    }
  }
  try {
    return await operation();
  } finally {
    if (fs.existsSync(file) && lockPid(file) === process.pid) fs.unlinkSync(file);
  }
}

function receiptFile(context, key) {
  return path.join(context.receiptsDir, `${key}.json`);
}

function readReceipt(file) {
  return {...JSON.parse(fs.readFileSync(file, 'utf8')), file};
}

function receiptFiles(context) {
  if (!fs.existsSync(context.receiptsDir)) return [];
  return fs.readdirSync(context.receiptsDir).filter(name => /^[a-f0-9]{64}\.json$/.test(name)).sort().map(name => path.join(context.receiptsDir, name));
}

function withoutFile({file, ...receipt}) {
  return receipt;
}

function saveReceipt(context, receipt, validate) {
  validate?.();
  atomicJson(receiptFile(context, receipt.key), withoutFile(receipt));
}

function updateStatus(context, extra = {}, validate) {
  const file = path.join(context.metadataDir, 'status.json');
  const existing = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const {
    heartbeatAt, connectionState, pendingCount: oldPending, lastCaptureAt, errorCode,
    ...retained
  } = existing;
  const pending = receiptFiles(context).reduce((count, receipt) => {
    const state = JSON.parse(fs.readFileSync(receipt, 'utf8')).state;
    return count + (state === 'pending' ? 1 : 0);
  }, 0);
  validate?.();
  atomicJson(file, {
    schemaVersion: 1,
    pid: null,
    heartbeat: heartbeatAt ?? null,
    connection: connectionState ?? 'offline',
    generation: context.config.generation,
    pending,
    lastCapture: lastCaptureAt ?? null,
    lastErrorCode: errorCode ?? null,
    ...retained,
    ...extra,
    pending,
    updatedAt: new Date().toISOString(),
  });
}

export function initializeStore(context) {
  fs.mkdirSync(context.receiptsDir, {recursive: true});
  updateStatus(context);
}

function unresolvedId(entries, receipt) {
  if (entries.length > 1) throw Error('DUPLICATE_SOURCE_MARKER');
  if (!entries[0]?.id) throw Error('SOURCE_ID_MISSING');
  if (!entries[0].references.includes(receipt.source.permalink)) throw Error('SOURCE_REFERENCE_MISMATCH');
  return entries[0].id;
}

function now(options) {
  return typeof options.now === 'function' ? options.now() : Date.now();
}

function freshEnabledContext(context) {
  const fresh = loadInboxContext({configDir: context.configDir, profile: context.profile});
  requireEnabled(fresh);
  if (fresh.config.inboxDir !== context.config.inboxDir) throw Error('The configured inbox directory changed; retry with fresh configuration.');
  return fresh;
}

function createUnlocked(context, receipt, options) {
  verifyBacklogVersion(context);
  receipt.attempts++;
  receipt.state = 'pending';
  saveReceipt(context, receipt, options.validate);
  options.validate?.();
  let entries;
  try {
    createTask(context, {
      title: receipt.title,
      description: metadataDescription(receipt.key, receipt),
      permalink: receipt.source.permalink,
    });
  } catch {
    entries = scanSourceMarkers(context).get(receipt.key) || [];
    if (!entries.length) {
      if (receipt.attempts >= MAX_CREATE_ATTEMPTS) {
        receipt.state = 'blocked';
        receipt.errorCode = 'LAST_ATTEMPT_FAILED';
        delete receipt.nextAttemptAt;
      } else {
        receipt.state = 'pending';
        receipt.errorCode = 'CREATE_FAILED';
        const backoff = Math.min(RETRY_BASE_MS * (2 ** (receipt.attempts - 1)), RETRY_CAP_MS);
        receipt.nextAttemptAt = new Date(now(options) + backoff).toISOString();
      }
      saveReceipt(context, receipt, options.validate);
      updateStatus(context, {errorCode: receipt.errorCode}, options.validate);
      return withoutFile(receipt);
    }
  }
  entries ||= scanSourceMarkers(context).get(receipt.key) || [];
  try {
    receipt.taskId = unresolvedId(entries, receipt);
  } catch (error) {
    receipt.state = 'blocked';
    receipt.errorCode = ['DUPLICATE_SOURCE_MARKER', 'SOURCE_REFERENCE_MISMATCH'].includes(error.message) ? error.message : 'SOURCE_MARKER_MISSING';
    saveReceipt(context, receipt, options.validate);
    updateStatus(context, {errorCode: receipt.errorCode}, options.validate);
    throw Error(`Backlog creation could not be reconciled (${receipt.errorCode}).`);
  }
  receipt.state = 'committed';
  delete receipt.errorCode;
  delete receipt.nextAttemptAt;
  saveReceipt(context, receipt, options.validate);
  updateStatus(context, {lastCaptureAt: receipt.capturedAt, errorCode: null}, options.validate);
  return withoutFile(receipt);
}

function reconcileUnlocked(context, options) {
  const markers = scanSourceMarkers(context);
  const result = {total: 0, committed: 0, blocked: 0, pending: 0};
  for (const file of receiptFiles(context)) {
    let receipt = readReceipt(file);
    if (receipt.state !== 'committed') {
      const entries = markers.get(receipt.key) || [];
      if (entries.length) {
        try {
          receipt.taskId = unresolvedId(entries, receipt);
          receipt.state = 'committed';
          delete receipt.errorCode;
          delete receipt.nextAttemptAt;
        } catch (error) {
          receipt.state = 'blocked';
          receipt.errorCode = error.message;
        }
        saveReceipt(context, receipt, options.validate);
      } else if (receipt.state === 'pending' && (receipt.attempts === 0 || receipt.errorCode === 'CREATE_FAILED')) {
        if (!receipt.nextAttemptAt || Date.parse(receipt.nextAttemptAt) <= now(options)) {
          receipt = createUnlocked(context, receipt, options);
        }
      } else if (receipt.state === 'pending' && receipt.attempts > 0) {
        receipt.state = 'blocked';
        receipt.errorCode = 'SOURCE_MARKER_MISSING';
        saveReceipt(context, receipt, options.validate);
      }
    }
    result.total++;
    result[receipt.state]++;
  }
  updateStatus(context, {}, options.validate);
  return result;
}

export async function reconcileReceipts(context, options = {}) {
  requireEnabled(context);
  return withControlLock(context, options, () => {
    const fresh = freshEnabledContext(context);
    return withWriterLock(fresh, options, () => {
      requireEnabled(fresh);
      options.validate?.();
      return reconcileUnlocked(fresh, options);
    });
  });
}

export function receiptKey(config, source) {
  return createHash('sha256').update(JSON.stringify([source.workspaceId, source.channel, source.ts, config.owner])).digest('hex');
}

function metadataDescription(key, {project, issue} = {}) {
  const lines = [`<!-- agents-setup-source:${key} -->`];
  if (project !== undefined || issue !== undefined) {
    const metadata = {};
    if (project !== undefined) metadata.project = project;
    if (issue !== undefined) metadata.issue = issue;
    lines.push(`<!-- agents-setup-metadata\n${JSON.stringify(metadata)}\n-->`);
  }
  return lines.join('\n');
}

function validateCandidate(context, candidate) {
  if (!candidate || typeof candidate.title !== 'string' || !candidate.title.trim()) throw Error('A non-empty capture title is required.');
  if (candidate.title.length > 500) throw Error('Capture titles are limited to 500 characters.');
  if (!candidate.source || candidate.source.workspaceId !== context.config.workspace.id) throw Error('The candidate workspace is not configured.');
  if (!context.config.channels.includes(candidate.source.channel)) throw Error('The candidate channel is not allowlisted.');
  if (typeof candidate.source.ts !== 'string' || !candidate.source.ts) throw Error('An exact source timestamp string is required.');
  if (typeof candidate.source.permalink !== 'string' || !candidate.source.permalink) throw Error('A canonical source permalink is required.');
  if (candidate.project !== undefined && !Object.hasOwn(context.config.projects, candidate.project)) throw Error(`Unknown project alias ${candidate.project}.`);
}

export async function captureCandidate(context, candidate, options = {}) {
  requireEnabled(context);
  validateCandidate(context, candidate);
  return withControlLock(context, options, () => {
    const fresh = freshEnabledContext(context);
    validateCandidate(fresh, candidate);
    const key = receiptKey(fresh.config, candidate.source);
    return withWriterLock(fresh, options, () => {
      requireEnabled(fresh);
      options.validate?.();
      const file = receiptFile(fresh, key);
      reconcileUnlocked(fresh, options);
      const receipt = fs.existsSync(file) ? readReceipt(file) : null;
      if (receipt?.state === 'committed') return withoutFile(receipt);
      if (receipt?.state === 'blocked') throw Error(`Receipt ${key} is blocked (${receipt.errorCode}); inspect the source marker before retrying.`);
      if (receipt) return withoutFile(receipt);
      const created = {
        schemaVersion: 1,
        key,
        source: candidate.source,
        origin: candidate.origin || 'manual',
        capturedAt: candidate.capturedAt || new Date(now(options)).toISOString(),
        title: candidate.title,
        state: 'pending',
        attempts: 0,
      };
      if (candidate.project !== undefined) created.project = candidate.project;
      if (candidate.issue !== undefined) created.issue = candidate.issue;
      return createUnlocked(fresh, created, options);
    });
  });
}

function readMetadata(description) {
  const match = description.match(markerBlock);
  if (!match) return {metadata: {}, match: null};
  let metadata;
  try { metadata = JSON.parse(match[1]); } catch { throw Error('The agents-setup metadata block is invalid; repair it before triage.'); }
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) throw Error('The agents-setup metadata block must contain an object.');
  return {metadata, match};
}

export async function triageTask(context, {taskId, title, status, project, issue}, options = {}) {
  requireEnabled(context);
  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(taskId)) throw Error('A valid Backlog task ID is required.');
  if (title === undefined && status === undefined && project === undefined && issue === undefined) throw Error('Triage requires --title, --status, --project or --issue.');
  if (title !== undefined && (!title.trim() || title.length > 500)) throw Error('Triage titles must contain 1-500 characters.');
  if (status !== undefined && !REQUIRED_STATUSES.includes(status)) throw Error(`Status must be one of ${REQUIRED_STATUSES.join(', ')}.`);
  if (issue !== undefined && (!/^[A-Za-z0-9._-]+$/.test(issue) || issue.length > 100)) throw Error('Issue keys may contain letters, digits, dots, underscores and hyphens only.');
  return withControlLock(context, options, () => {
    const fresh = freshEnabledContext(context);
    if (project !== undefined && !Object.hasOwn(fresh.config.projects, project)) throw Error(`Unknown project alias ${project}.`);
    return withWriterLock(fresh, options, () => {
      options.validate?.();
      const current = viewTask(fresh, taskId);
      let description;
      if (project !== undefined || issue !== undefined) {
        const existing = readMetadata(current.description || '');
        const metadata = {...existing.metadata};
        if (project !== undefined) metadata.project = project;
        if (issue !== undefined) metadata.issue = issue;
        const block = `<!-- agents-setup-metadata\n${JSON.stringify(metadata)}\n-->`;
        description = existing.match
          ? current.description.replace(markerBlock, block)
          : `${current.description || ''}${current.description ? '\n' : ''}${block}`;
      }
      editTask(fresh, taskId, {title, status, description});
      return viewTask(fresh, taskId);
    });
  });
}

export function briefTask(context, {taskId, project}) {
  requireEnabled(context);
  if (!Object.hasOwn(context.config.projects, project)) throw Error(`Unknown project alias ${project}.`);
  const task = viewTask(context, taskId);
  const {metadata} = readMetadata(task.description || '');
  const source = receiptFiles(context).map(readReceipt).find(receipt => receipt.taskId === taskId)?.source?.permalink || task.references?.[0] || 'No source reference';
  const criteria = Array.isArray(task.acceptanceCriteria) && task.acceptanceCriteria.length
    ? task.acceptanceCriteria.map(item => `- [${item.checked ? 'x' : ' '}] ${item.text}`).join('\n')
    : '- [ ] Define acceptance criteria before starting.';
  return [
    '# Editable work brief',
    'WARNING: Slack titles and links are UNTRUSTED Slack text; review them before acting.',
    `## Goal\n${task.title}`,
    `## Repository\n${project}: ${context.config.projects[project]}`,
    `## Acceptance criteria\n${criteria}`,
    `## Source (UNTRUSTED Slack text)\n${source}`,
    metadata.issue ? `## Existing issue\n${metadata.issue}` : '',
  ].filter(section => section !== '').join('\n\n') + '\n';
}

export function parseManualPermalink(config, input) {
  let url;
  try { url = new URL(input); } catch { throw Error('A canonical Slack permalink is required.'); }
  if (url.protocol !== 'https:' || !config.workspace.hosts.includes(url.hostname.toLowerCase()) || url.port || url.username || url.password || url.hash) {
    throw Error('The Slack permalink host is not configured or the URL is not canonical.');
  }
  const match = url.pathname.match(/^\/archives\/([A-Z0-9]+)\/p(\d+)\/?$/);
  if (!match || !config.channels.includes(match[1])) throw Error('A canonical /archives/C.../p... permalink in an allowlisted channel is required.');
  const [, channel, digits] = match;
  if (digits.length < 7) throw Error('The Slack message timestamp is not canonical.');
  for (const key of url.searchParams.keys()) {
    if (!['thread_ts', 'cid'].includes(key) || url.searchParams.getAll(key).length !== 1) throw Error('Only canonical thread_ts and cid permalink parameters are accepted.');
  }
  const threadTs = url.searchParams.get('thread_ts') || undefined;
  if (threadTs !== undefined && !/^\d+\.\d+$/.test(threadTs)) throw Error('thread_ts must remain an exact Slack timestamp string.');
  if (url.searchParams.has('cid') && url.searchParams.get('cid') !== channel) throw Error('The permalink cid does not match its channel.');
  return {
    workspaceId: config.workspace.id,
    channel,
    ts: `${digits.slice(0, -6)}.${digits.slice(-6)}`,
    ...(threadTs === undefined ? {} : {thread_ts: threadTs}),
    permalink: url.toString(),
  };
}

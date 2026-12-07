import fs from 'node:fs';
import path from 'node:path';
import {loadInboxContext, requireEnabled} from './inbox-config.mjs';
import {withControlLock} from './inbox-lock.mjs';
import {captureCandidate, parseManualPermalink, receiptKey, withWriterLock} from './inbox-store.mjs';

const transientCodes = new Set(['INTERNAL_ERROR', 'FATAL_ERROR', 'REQUEST_TIMEOUT', 'NETWORK_ERROR', 'SLACK_INVALID_RESPONSE']);

export function sanitizeErrorCode(value, fallback = 'SLACK_ERROR') {
  if (typeof value !== 'string' || !/^[a-z0-9_.-]+$/i.test(value)) return fallback;
  return value.toUpperCase().replace(/[.-]/g, '_').slice(0, 64);
}

export class SlackApiError extends Error {
  constructor(code, {blocked = false, retryAfterMs = 0} = {}) {
    const errorCode = sanitizeErrorCode(code);
    super(errorCode);
    this.name = 'SlackApiError';
    this.code = errorCode;
    this.blocked = blocked;
    this.retryAfterMs = retryAfterMs;
  }
}

function irrelevant() {
  return {ack: true, kind: 'irrelevant'};
}

function baseSource(context, envelope, channel, ts) {
  return {workspaceId: envelope.payload.team_id, channel, ts};
}

function reactionCandidate(context, envelope) {
  const event = envelope.payload?.event;
  if (event?.type !== 'reaction_added' || event.user !== context.config.owner) return null;
  if (event.reaction?.split('::')[0] !== context.config.emoji) return null;
  const item = event.item;
  if (item?.type !== 'message' || !context.config.channels.includes(item.channel) || typeof item.ts !== 'string' || !item.ts) return null;
  return {event, source: baseSource(context, envelope, item.channel, item.ts)};
}

function botCandidate(context, envelope) {
  const event = envelope.payload?.event;
  if (event?.type !== 'message' || event.user === context.config.owner) return null;
  if (event.subtype !== undefined && event.subtype !== 'bot_message') return null;
  if (!context.config.channels.includes(event.channel) || typeof event.ts !== 'string' || !event.ts || typeof event.text !== 'string') return null;
  const source = context.config.botSources.find(candidate => {
    if (candidate.enabled !== true || candidate.format !== 'assignment-v1' || candidate.channel !== event.channel) return false;
    if (!candidate.botId && !candidate.appId) return false;
    if (candidate.botId && candidate.botId !== event.bot_id) return false;
    if (candidate.appId && candidate.appId !== event.app_id) return false;
    return true;
  });
  if (!source) return null;
  const match = event.text.match(/^ASSIGNMENT v1 \| assignee=([^ |\r\n]+) \| issue=([A-Za-z0-9._-]+) \| title=(\S(?:[^\r\n]*\S)?)$/);
  if (!match) return null;
  const [, assignee, issue, title] = match;
  const mapped = source.assigneeMap && Object.hasOwn(source.assigneeMap, assignee) ? source.assigneeMap[assignee] : null;
  if (assignee !== context.config.owner && mapped !== context.config.owner) return null;
  return {
    event,
    source: baseSource(context, envelope, event.channel, event.ts),
    bot: {id: source.id, title, issue},
  };
}

async function readApi(api, method, params) {
  let result;
  try {
    if (!api || typeof api.call !== 'function') throw new SlackApiError('NETWORK_ERROR');
    result = await api.call(method, params);
  } catch (error) {
    if (error instanceof SlackApiError) throw error;
    throw new SlackApiError('NETWORK_ERROR');
  }
  if (!result || result.ok !== true) {
    const code = sanitizeErrorCode(result?.error, 'SLACK_INVALID_RESPONSE');
    const retryAfterMs = Number.isFinite(result?.retry_after) ? Math.max(0, result.retry_after * 1000) : 0;
    throw new SlackApiError(code, {
      blocked: code !== 'RATELIMITED' && code !== 'RATE_LIMITED' && !transientCodes.has(code),
      retryAfterMs,
    });
  }
  return result;
}

function messageTitle(message, source) {
  if (!message || typeof message !== 'object' || message.ts !== source.ts) throw new SlackApiError('MESSAGE_CHANGED', {blocked: true});
  if (typeof message.text !== 'string' || !message.text.trim()) throw new SlackApiError('MESSAGE_NOT_FOUND', {blocked: true});
  return message.text.trim().split(/\r?\n/, 1)[0].trim().slice(0, 500);
}

async function canonicalSource(context, api, source) {
  const result = await readApi(api, 'chat.getPermalink', {channel: source.channel, message_ts: source.ts});
  let parsed;
  try {
    if (typeof result.permalink !== 'string') throw Error('missing permalink');
    parsed = parseManualPermalink(context.config, result.permalink);
  } catch {
    throw new SlackApiError('INVALID_PERMALINK', {blocked: true});
  }
  if (parsed.channel !== source.channel || parsed.ts !== source.ts) throw new SlackApiError('MESSAGE_CHANGED', {blocked: true});
  return parsed;
}

function atomicReceipt(file, receipt) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`;
  let descriptor;
  try {
    descriptor = fs.openSync(temp, 'wx', 0o600);
    fs.writeFileSync(descriptor, JSON.stringify(receipt, null, 2) + '\n');
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    fs.renameSync(temp, file);
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}

export async function recordBlockedCandidate(context, {source, origin, errorCode, capturedAt}, options = {}) {
  requireEnabled(context);
  return withControlLock(context, options, () => {
    const fresh = loadInboxContext({configDir: context.configDir, profile: context.profile});
    requireEnabled(fresh);
    if (fresh.config.inboxDir !== context.config.inboxDir) throw Error('The configured inbox directory changed; retry with fresh configuration.');
    return withWriterLock(fresh, options, () => {
      requireEnabled(fresh);
      options.validate?.();
      const key = receiptKey(fresh.config, source);
      const file = path.join(fresh.receiptsDir, `${key}.json`);
      const existing = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
      if (existing?.state === 'committed' || existing?.state === 'pending') return existing;
      const receipt = {
        schemaVersion: 1,
        key,
        source: existing?.source || source,
        origin: existing?.origin || origin,
        capturedAt: existing?.capturedAt || capturedAt,
        title: existing?.title ?? null,
        state: 'blocked',
        attempts: existing?.attempts || 0,
        errorCode: sanitizeErrorCode(errorCode),
        ...(existing?.project === undefined ? {} : {project: existing.project}),
        ...(existing?.issue === undefined ? {} : {issue: existing.issue}),
      };
      options.validate?.();
      atomicReceipt(file, receipt);
      return receipt;
    });
  });
}

export function classifySlackEnvelope(context, envelope) {
  if (envelope?.type !== 'events_api' || !envelope.payload?.team_id || envelope.payload.team_id !== context.config?.workspace.id) return null;
  const reaction = reactionCandidate(context, envelope);
  const bot = reaction ? null : botCandidate(context, envelope);
  return reaction || bot ? {reaction, bot} : null;
}

export async function processSlackEnvelope(context, envelope, dependencies = {}) {
  const classified = classifySlackEnvelope(context, envelope);
  if (!classified) return irrelevant();
  const {reaction, bot} = classified;
  const capture = dependencies.capture || captureCandidate;
  const block = dependencies.block || recordBlockedCandidate;
  const now = dependencies.now || (() => new Date());
  const origin = reaction ? 'reaction' : `bot:${bot.bot.id}`;
  let candidate;
  try {
    if (reaction) {
      const selected = await readApi(dependencies.api, 'reactions.get', {
        channel: reaction.source.channel,
        timestamp: reaction.source.ts,
        full: true,
      });
      if (selected.channel !== undefined && selected.channel !== reaction.source.channel) throw new SlackApiError('MESSAGE_CHANGED', {blocked: true});
      if (selected.type !== undefined && selected.type !== 'message') throw new SlackApiError('MESSAGE_CHANGED', {blocked: true});
      const title = messageTitle(selected.message, reaction.source);
      const source = await canonicalSource(context, dependencies.api, reaction.source);
      candidate = {title, source, origin, capturedAt: now().toISOString()};
    } else {
      const source = await canonicalSource(context, dependencies.api, bot.source);
      candidate = {title: bot.bot.title, issue: bot.bot.issue, source, origin, capturedAt: now().toISOString()};
    }
  } catch (error) {
    if (!(error instanceof SlackApiError) || !error.blocked) throw error;
    const receipt = await block(context, {
      source: reaction?.source || bot.source,
      origin,
      errorCode: error.code,
      capturedAt: now().toISOString(),
    });
    return {ack: true, kind: receipt.state === 'blocked' ? 'blocked' : 'captured', receipt};
  }
  const receipt = await capture(context, candidate);
  return {ack: true, kind: 'captured', receipt};
}

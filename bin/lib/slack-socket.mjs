import fs from 'node:fs';
import path from 'node:path';
import {loadInboxContext, requireEnabled} from './inbox-config.mjs';
import {captureCandidate, parseManualPermalink, reconcileReceipts} from './inbox-store.mjs';
import {classifySlackEnvelope, processSlackEnvelope, recordBlockedCandidate, sanitizeErrorCode, SlackApiError} from './slack-intake.mjs';

const defaultClock = {
  now: () => Date.now(),
  setTimeout: (...args) => setTimeout(...args),
  clearTimeout: (...args) => clearTimeout(...args),
  setInterval: (...args) => setInterval(...args),
  clearInterval: (...args) => clearInterval(...args),
};

class GateChanged extends Error {
  constructor() {
    super('Work inbox gating changed; listener stopped.');
    this.code = 'GATING_CHANGED';
  }
}

function tokens(env) {
  const missing = ['AGENT_STACK_SLACK_BOT_TOKEN', 'AGENT_STACK_SLACK_APP_TOKEN'].filter(name => !env[name]);
  if (missing.length) throw Error(`Slack listener requires environment tokens: ${missing.join(', ')}.`);
  if (!env.AGENT_STACK_SLACK_BOT_TOKEN.startsWith('xoxb-') || !env.AGENT_STACK_SLACK_APP_TOKEN.startsWith('xapp-')) {
    throw Error('Slack listener requires an xoxb bot token and an xapp app token in the approved environment variables.');
  }
  return {bot: env.AGENT_STACK_SLACK_BOT_TOKEN, app: env.AGENT_STACK_SLACK_APP_TOKEN};
}

function retryAfter(response) {
  const value = Number(response.headers?.get?.('retry-after'));
  return Number.isFinite(value) && value >= 0 ? Math.ceil(value * 1000) : 0;
}

async function request(fetchImpl, method, token, params, signal) {
  let response;
  try {
    response = await fetchImpl(`https://slack.com/api/${method}`, {
      method: 'POST',
      headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/x-www-form-urlencoded'},
      body: new URLSearchParams(Object.entries(params).map(([key, value]) => [key, String(value)])).toString(),
      signal,
    });
  } catch {
    throw new SlackApiError('NETWORK_ERROR');
  }
  if (response.status === 429) throw new SlackApiError('RATE_LIMITED', {retryAfterMs: retryAfter(response)});
  if (!response.ok) {
    const status = Number.isInteger(response.status) ? response.status : 0;
    throw new SlackApiError(`HTTP_${status || 'ERROR'}`, {blocked: status >= 400 && status < 500});
  }
  try {
    return await response.json();
  } catch {
    throw new SlackApiError('SLACK_INVALID_RESPONSE');
  }
}

async function openConnection(fetchImpl, token, signal) {
  const result = await request(fetchImpl, 'apps.connections.open', token, {}, signal);
  if (!result?.ok) {
    const code = sanitizeErrorCode(result?.error, 'SLACK_INVALID_RESPONSE');
    throw new SlackApiError(code, {blocked: code !== 'RATELIMITED' && code !== 'RATE_LIMITED'});
  }
  try {
    const url = new URL(result.url);
    if (url.protocol !== 'wss:' || url.username || url.password) throw Error('invalid socket URL');
    return url.toString();
  } catch {
    throw new SlackApiError('SLACK_INVALID_RESPONSE', {blocked: true});
  }
}

export async function resolveManualSource(context, source, dependencies = {}) {
  requireEnabled(context);
  const env = dependencies.env || process.env;
  const token = env.AGENT_STACK_SLACK_BOT_TOKEN;
  if (!token) throw Error('capture --resolve requires AGENT_STACK_SLACK_BOT_TOKEN.');
  if (typeof token !== 'string' || !token.startsWith('xoxb-')) throw Error('capture --resolve requires an xoxb bot token in AGENT_STACK_SLACK_BOT_TOKEN.');
  const fetchImpl = dependencies.fetch || globalThis.fetch;
  if (typeof fetchImpl !== 'function') throw Error('capture --resolve requires a fetch implementation.');
  const call = async (method, params) => {
    const result = await request(fetchImpl, method, token, params, dependencies.signal);
    if (!result?.ok) throw new SlackApiError(sanitizeErrorCode(result?.error, 'SLACK_INVALID_RESPONSE'), {blocked: true});
    return result;
  };
  const selected = await call('reactions.get', {channel: source.channel, timestamp: source.ts, full: true});
  if ((selected.channel !== undefined && selected.channel !== source.channel) ||
      (selected.type !== undefined && selected.type !== 'message') ||
      !selected.message || selected.message.ts !== source.ts) {
    throw new SlackApiError('MESSAGE_CHANGED', {blocked: true});
  }
  const linked = await call('chat.getPermalink', {channel: source.channel, message_ts: source.ts});
  let canonical;
  try {
    if (typeof linked.permalink !== 'string') throw Error('missing permalink');
    canonical = parseManualPermalink(context.config, linked.permalink);
  } catch {
    throw new SlackApiError('INVALID_PERMALINK', {blocked: true});
  }
  if (canonical.channel !== source.channel || canonical.ts !== source.ts) throw new SlackApiError('MESSAGE_CHANGED', {blocked: true});
  return canonical;
}

function atomicStatus(file, value) {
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

function pendingReceipts(context) {
  if (!fs.existsSync(context.receiptsDir)) return 0;
  return fs.readdirSync(context.receiptsDir).filter(name => /^[a-f0-9]{64}\.json$/).reduce((count, name) => {
    const receipt = JSON.parse(fs.readFileSync(path.join(context.receiptsDir, name), 'utf8'));
    return count + (receipt.state === 'pending' ? 1 : 0);
  }, 0);
}

function statusWriter(context, clock, pid, logger) {
  const file = path.join(context.metadataDir, 'status.json');
  const existing = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  let lastCapture = existing.lastCapture || existing.lastCaptureAt || null;
  return (connection, generation, {errorCode = null, capturedAt} = {}) => {
    if (capturedAt) lastCapture = capturedAt;
    const value = {
      schemaVersion: 1,
      pid,
      heartbeat: new Date(clock.now()).toISOString(),
      connection,
      generation,
      pending: pendingReceipts(context),
      lastCapture,
      lastErrorCode: errorCode,
    };
    atomicStatus(file, value);
    logger(`connection=${connection};generation=${generation};error=${errorCode || 'none'}`);
  };
}

function delay(clock, milliseconds, signal) {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise(resolve => {
    const done = value => {
      signal?.removeEventListener('abort', aborted);
      clock.clearTimeout(timer);
      resolve(value);
    };
    const aborted = () => done(false);
    const timer = clock.setTimeout(() => done(true), milliseconds);
    signal?.addEventListener('abort', aborted, {once: true});
  });
}

export async function runListener(context, dependencies = {}) {
  requireEnabled(context);
  const env = dependencies.env || process.env;
  const credential = tokens(env);
  const fetchImpl = dependencies.fetch || globalThis.fetch;
  if (typeof fetchImpl !== 'function') throw Error('Slack listener requires a fetch implementation.');
  const webSocketFactory = dependencies.webSocketFactory || (url => new globalThis.WebSocket(url));
  const clock = dependencies.clock || defaultClock;
  const logger = dependencies.logger || (() => {});
  const capture = dependencies.capture || captureCandidate;
  const reconcile = dependencies.reconcile || reconcileReceipts;
  const block = dependencies.block || recordBlockedCandidate;
  const signal = dependencies.signal;
  const loadContext = dependencies.loadContext || (() => loadInboxContext({configDir: context.configDir, profile: context.profile}));
  const generation = context.config.generation;
  let activeContext = context;
  let currentSocket = null;
  let stopped = false;
  let connection = 'connecting';
  let lastErrorCode = null;
  let nextDelay = 0;
  let failures = 0;
  let queue = Promise.resolve();
  let recovery = Promise.resolve();
  const writeStatus = statusWriter(context, clock, dependencies.pid || process.pid, logger);

  function refreshGate() {
    let fresh;
    try {
      fresh = loadContext();
      requireEnabled(fresh);
      if (fresh.config.generation !== generation) throw Error('generation changed');
    } catch {
      throw new GateChanged();
    }
    activeContext = fresh;
    return fresh;
  }

  function write(connectionState, {errorCode = lastErrorCode, capturedAt} = {}) {
    connection = connectionState;
    writeStatus(connectionState, activeContext.config.generation, {errorCode, capturedAt});
  }

  function drainDueReceipts() {
    recovery = recovery.then(async () => {
      if (stopped) return;
      try {
        const fresh = refreshGate();
        await reconcile(fresh, {now: () => clock.now(), validate: refreshGate});
        if (!stopped) write(connection);
      } catch (error) {
        if (error instanceof GateChanged) {
          stop();
          return;
        }
        lastErrorCode = 'PERSISTENCE_FAILED';
        try { if (!stopped) write(connection); } catch { stop(); }
      }
    });
    return recovery;
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    currentSocket?.close();
  }

  async function handleEnvelope(socket, envelope) {
    if (stopped) return;
    try {
      refreshGate();
      const outcome = await processSlackEnvelope(activeContext, envelope, {
        api: {call: (method, params) => request(fetchImpl, method, credential.bot, params, signal)},
        capture: (stale, candidate) => capture(refreshGate(), candidate, {validate: refreshGate}),
        block: (stale, value) => block(refreshGate(), value, {validate: refreshGate}),
        now: () => new Date(clock.now()),
      });
      if (stopped) return;
      if (outcome.kind === 'captured') lastErrorCode = null;
      if (outcome.kind === 'blocked') lastErrorCode = outcome.receipt.errorCode;
      write(connection, {capturedAt: outcome.kind === 'captured' ? outcome.receipt?.capturedAt : undefined});
      if (outcome.ack && envelope.envelope_id && socket.readyState !== 3) socket.send(JSON.stringify({envelope_id: envelope.envelope_id}));
    } catch (error) {
      if (error instanceof GateChanged) {
        stop();
        return;
      }
      lastErrorCode = error instanceof SlackApiError ? error.code : 'PERSISTENCE_FAILED';
      if (error instanceof SlackApiError && error.retryAfterMs) nextDelay = Math.max(nextDelay, error.retryAfterMs);
      try { write('reconnecting'); } catch { /* The failed status write also prevents acknowledgement. */ }
      socket.close();
    }
  }

  async function connect(url) {
    let socket;
    try {
      socket = webSocketFactory(url);
    } catch {
      throw new SlackApiError('WEBSOCKET_ERROR');
    }
    currentSocket = socket;
    let closed;
    const session = new Promise(resolve => { closed = resolve; });
    socket.addEventListener('open', () => {
      failures = 0;
      try { write('connected'); } catch { socket.close(); }
    });
    socket.addEventListener('error', () => {
      lastErrorCode = 'WEBSOCKET_ERROR';
      try { write('reconnecting'); } catch { /* Close and retry without upstream diagnostics. */ }
      socket.close();
    });
    socket.addEventListener('close', () => {
      if (currentSocket === socket) currentSocket = null;
      closed();
    });
    socket.addEventListener('message', event => {
      if (stopped) return;
      let envelope;
      try { envelope = JSON.parse(String(event.data)); } catch { return; }
      if (envelope.type === 'disconnect') {
        socket.close();
        return;
      }
      if (!classifySlackEnvelope(activeContext, envelope)) {
        void handleEnvelope(socket, envelope);
        return;
      }
      queue = queue.then(() => handleEnvelope(socket, envelope));
    });
    await session;
    await queue;
  }

  const aborted = () => stop();
  signal?.addEventListener('abort', aborted, {once: true});
  const heartbeat = clock.setInterval(() => {
    if (stopped) return;
    try {
      refreshGate();
      write(connection);
    } catch (error) {
      if (!(error instanceof GateChanged)) lastErrorCode = 'STATUS_WRITE_FAILED';
      stop();
    }
  }, 1000);
  const recoveryTick = clock.setInterval(() => { void drainDueReceipts(); }, 30000);
  let fatal = null;
  try {
    while (!stopped) {
      try {
        refreshGate();
      } catch {
        break;
      }
      void drainDueReceipts();
      try {
        write('connecting', {errorCode: lastErrorCode});
        const url = await openConnection(fetchImpl, credential.app, signal);
        if (stopped) break;
        await connect(url);
        if (!stopped) lastErrorCode = 'WEBSOCKET_CLOSED';
      } catch (error) {
        if (stopped || signal?.aborted) break;
        if (error instanceof GateChanged) break;
        lastErrorCode = error instanceof SlackApiError ? error.code : 'CONNECTION_FAILED';
        if (error instanceof SlackApiError && error.retryAfterMs) nextDelay = Math.max(nextDelay, error.retryAfterMs);
        if (error instanceof SlackApiError && error.blocked) {
          fatal = Error(`Slack connection failed (${lastErrorCode}).`);
          break;
        }
      }
      if (stopped) break;
      const backoff = nextDelay || Math.min(30000, 1000 * (2 ** failures));
      nextDelay = 0;
      failures = Math.min(failures + 1, 5);
      try { write('reconnecting'); } catch { break; }
      if (!await delay(clock, backoff, signal)) break;
    }
  } finally {
    stop();
    clock.clearInterval(heartbeat);
    clock.clearInterval(recoveryTick);
    signal?.removeEventListener('abort', aborted);
    try { write('stopped'); } catch (error) { if (!fatal) fatal = Error('Could not record stopped listener status.'); }
  }
  if (fatal) throw fatal;
  return {state: 'stopped'};
}

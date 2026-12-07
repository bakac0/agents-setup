#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {initializeBacklog, listTasks, showBoard} from './lib/backlog.mjs';
import {
  loadInboxContext,
  requireInboxConfig,
  requireWorkProfile,
  setInboxEnabled,
} from './lib/inbox-config.mjs';
import {
  briefTask,
  captureCandidate,
  initializeStore,
  parseManualPermalink,
  reconcileReceipts,
  triageTask,
} from './lib/inbox-store.mjs';
import {resolveManualSource, runListener} from './lib/slack-socket.mjs';

const usage = `Usage: node bin/inbox.mjs <command> [--profile work|home]

Commands:
  init --inbox-dir ABSOLUTE --confirm-work-owned
  enable | disable | status | list | board | listen
  capture --url URL --title TITLE [--project alias] [--resolve]
  recover [--force]
  triage --task ID [--title TITLE] [--status STATUS] [--project alias] [--issue KEY]
  brief --task ID --project alias
`;

const commandUsage = {
  init: 'init --inbox-dir ABSOLUTE --confirm-work-owned [--profile work]',
  enable: 'enable [--profile work]',
  disable: 'disable [--profile work]',
  status: 'status [--profile work|home]',
  list: 'list [--profile work|home]',
  board: 'board [--profile work|home]',
  listen: 'listen [--profile work]',
  capture: 'capture --url URL --title TITLE [--project alias] [--resolve] [--profile work]',
  recover: 'recover [--force] [--profile work]',
  triage: 'triage --task ID [--title TITLE] [--status STATUS] [--project alias] [--issue KEY] [--profile work]',
  brief: 'brief --task ID --project alias [--profile work]',
};

function options(args) {
  const result = {_: []};
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (argument === '--force') result.force = true;
    else if (argument === '--resolve') result.resolve = true;
    else if (argument === '--confirm-work-owned') result.confirmWorkOwned = true;
    else if (argument.startsWith('--')) {
      const name = argument.slice(2);
      if (!['profile', 'url', 'title', 'project', 'task', 'status', 'issue', 'inbox-dir'].includes(name)) throw Error(`Unknown option ${argument}.\n${usage}`);
      if (index + 1 >= args.length) throw Error(`Option ${argument} requires a value.`);
      result[name === 'inbox-dir' ? 'inboxDir' : name] = args[++index];
    } else result._.push(argument);
  }
  return result;
}

function initialized(context) {
  return fs.existsSync(path.join(context.config.inboxDir, 'backlog', 'config.yml'));
}

function receiptCounts(context) {
  const result = {total: 0, committed: 0, pending: 0, blocked: 0};
  if (!fs.existsSync(context.receiptsDir)) return result;
  for (const name of fs.readdirSync(context.receiptsDir).filter(name => /^[a-f0-9]{64}\.json$/.test(name))) {
    const receipt = JSON.parse(fs.readFileSync(path.join(context.receiptsDir, name), 'utf8'));
    result.total++;
    if (Object.hasOwn(result, receipt.state)) result[receipt.state]++;
  }
  return result;
}

function listenerStatus(context) {
  const file = path.join(context.metadataDir, 'status.json');
  if (!fs.existsSync(file)) return null;
  const value = JSON.parse(fs.readFileSync(file, 'utf8'));
  return Object.fromEntries(['pid', 'heartbeat', 'connection', 'generation', 'pending', 'lastCapture', 'lastErrorCode'].map(key => [key, value[key] ?? null]));
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === '--help' || command === '-h') {
    process.stdout.write(usage);
    return;
  }
  if (commandUsage[command] && rest.some(argument => argument === '--help' || argument === '-h')) {
    process.stdout.write(`Usage: node bin/inbox.mjs ${commandUsage[command]}\n`);
    return;
  }
  const args = options(rest);
  const context = loadInboxContext({profile: args.profile});
  if (args._.length) throw Error(`Unexpected positional arguments: ${args._.join(' ')}`);

  if (command === 'status') {
    const config = requireInboxConfig(context);
    process.stdout.write(JSON.stringify({
      schemaVersion: 1,
      enabled: config.enabled,
      resolvedProfile: context.profile,
      deployedProfile: context.deployedProfile,
      gated: !config.enabled || context.profile !== 'work' || context.deployedProfile !== 'work',
      inboxDir: config.inboxDir,
      initialized: initialized(context),
      listener: listenerStatus(context),
      receipts: receiptCounts(context),
      slackTokens: {
        bot: Boolean(process.env.AGENT_STACK_SLACK_BOT_TOKEN),
        app: Boolean(process.env.AGENT_STACK_SLACK_APP_TOKEN),
      },
    }, null, 2) + '\n');
    return;
  }
  if (command === 'init') {
    const config = requireInboxConfig(context);
    requireWorkProfile(context);
    if (!initialized(context) && (!args.inboxDir || !args.confirmWorkOwned)) {
      throw Error('First init requires --inbox-dir <absolute> and --confirm-work-owned; no default inbox is created automatically.');
    }
    if (args.inboxDir !== undefined) {
      if (!path.isAbsolute(args.inboxDir)) throw Error('--inbox-dir must be an absolute path.');
      if (path.resolve(args.inboxDir) !== config.inboxDir) throw Error('--inbox-dir must match the configured inboxDir; update work-inbox.json deliberately before initializing another directory.');
    }
    initializeBacklog(context);
    initializeStore(context);
    process.stdout.write(`Initialized Work Inbox at ${context.config.inboxDir}.\n`);
    return;
  }
  if (command === 'enable') {
    requireInboxConfig(context);
    requireWorkProfile(context);
    if (!initialized(context)) throw Error('Run inbox init before enable.');
    setInboxEnabled(context, true);
    process.stdout.write('Work inbox enabled.\n');
    return;
  }
  if (command === 'disable') {
    setInboxEnabled(context, false);
    process.stdout.write('Work inbox disabled; backlog data and receipts were retained.\n');
    return;
  }
  if (command === 'list') {
    requireInboxConfig(context);
    process.stdout.write(JSON.stringify({schemaVersion: 1, kind: 'task-list', tasks: listTasks(context)}, null, 2) + '\n');
    return;
  }
  if (command === 'board') {
    requireInboxConfig(context);
    const output = showBoard(context);
    if (output) process.stdout.write(output);
    return;
  }
  if (command === 'listen') {
    const controller = new AbortController();
    const stop = () => controller.abort();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    try {
      await runListener(context, {signal: controller.signal});
    } finally {
      process.removeListener('SIGINT', stop);
      process.removeListener('SIGTERM', stop);
    }
    return;
  }
  if (command === 'capture') {
    if (!args.url || args.title === undefined) throw Error('capture requires --url URL and --title TITLE.');
    requireInboxConfig(context);
    const parsed = parseManualPermalink(context.config, args.url);
    const source = args.resolve ? await resolveManualSource(context, parsed) : parsed;
    const receipt = await captureCandidate(context, {
      title: args.title,
      source,
      origin: 'manual',
      ...(args.project === undefined ? {} : {project: args.project}),
    });
    process.stdout.write(receipt.taskId
      ? `Captured ${receipt.taskId}; receipt ${receipt.key} is ${receipt.state}.\n`
      : `Receipt ${receipt.key} is ${receipt.state}; next attempt ${receipt.nextAttemptAt || 'requires inspection'}.\n`);
    return;
  }
  if (command === 'recover') {
    const result = await reconcileReceipts(context, {force: args.force === true});
    process.stdout.write(JSON.stringify(result) + '\n');
    return;
  }
  if (command === 'triage') {
    if (!args.task) throw Error('triage requires --task ID.');
    const task = await triageTask(context, {
      taskId: args.task,
      title: args.title,
      status: args.status,
      project: args.project,
      issue: args.issue,
    });
    process.stdout.write(`Updated ${task.id}.\n`);
    return;
  }
  if (command === 'brief') {
    if (!args.task || !args.project) throw Error('brief requires --task ID and --project alias.');
    process.stdout.write(briefTask(context, {taskId: args.task, project: args.project}));
    return;
  }
  throw Error(`Unknown inbox command ${command}.\n${usage}`);
}

main().catch(error => {
  process.stderr.write(`inbox: ${error.message}\n`);
  process.exitCode = 1;
});

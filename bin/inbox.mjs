#!/usr/bin/env node
import path from 'node:path';
import {initializeBacklog, listTasks, showBoard} from './lib/backlog.mjs';
import {loadInboxContext, requireInboxConfig, requireWorkProfile} from './lib/inbox-config.mjs';
import {briefTask, triageTask} from './lib/inbox-tasks.mjs';

const usage = `Usage: node bin/inbox.mjs <command> [--profile work]

Commands:
  init --inbox-dir ABSOLUTE --confirm-work-owned [--profile work]
  list [--profile work]
  board [--profile work]
  triage --task ID [--title T] [--status S] [--project alias] [--issue KEY] [--profile work]
  brief --task ID --project alias [--profile work]
`;

const commandUsage = {
  init: 'init --inbox-dir ABSOLUTE --confirm-work-owned [--profile work]',
  list: 'list [--profile work]',
  board: 'board [--profile work]',
  triage: 'triage --task ID [--title T] [--status S] [--project alias] [--issue KEY] [--profile work]',
  brief: 'brief --task ID --project alias [--profile work]',
};

function options(args) {
  const result = {_: []};
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (argument === '--confirm-work-owned') result.confirmWorkOwned = true;
    else if (argument.startsWith('--')) {
      const name = argument.slice(2);
      if (!['profile', 'title', 'project', 'task', 'status', 'issue', 'inbox-dir'].includes(name)) throw Error(`Unknown option ${argument}.\n${usage}`);
      if (index + 1 >= args.length) throw Error(`Option ${argument} requires a value.`);
      result[name === 'inbox-dir' ? 'inboxDir' : name] = args[++index];
    } else result._.push(argument);
  }
  return result;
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
  if (!commandUsage[command]) throw Error(`Unknown inbox command ${command}.\n${usage}`);
  const args = options(rest);
  if (args._.length) throw Error(`Unexpected positional arguments: ${args._.join(' ')}`);
  const context = loadInboxContext({profile: args.profile});

  if (command === 'init') {
    const config = requireInboxConfig(context);
    requireWorkProfile(context);
    if (!args.inboxDir || !args.confirmWorkOwned) {
      throw Error('Init requires --inbox-dir <absolute> and --confirm-work-owned; no default inbox is created automatically.');
    }
    if (!path.isAbsolute(args.inboxDir)) throw Error('--inbox-dir must be an absolute path.');
    if (path.resolve(args.inboxDir) !== config.inboxDir) throw Error('--inbox-dir must match the configured inboxDir; update work-inbox.json deliberately before initializing another directory.');
    initializeBacklog(context);
    process.stdout.write(`Initialized Work Inbox at ${context.config.inboxDir}.\n`);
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
  if (command === 'triage') {
    requireInboxConfig(context);
    if (!args.task) throw Error('triage requires --task ID.');
    const task = triageTask(context, {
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
    requireInboxConfig(context);
    if (!args.task || !args.project) throw Error('brief requires --task ID and --project alias.');
    process.stdout.write(briefTask(context, {taskId: args.task, project: args.project}));
  }
}

main().catch(error => {
  process.stderr.write(`inbox: ${error.message}\n`);
  process.exitCode = 1;
});

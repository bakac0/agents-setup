#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {spawnSync} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {launchArgs, renderSoul, renderTeam, resolveRoutes} from './lib/orca.mjs';
import {piExample} from './lib/orca-pi.mjs';
import {syncSoul} from './lib/orca-sync.mjs';

const usage = `node bin/orca.mjs <command> [options]
  preview --profile home|work [--routes FILE]         Show bot defaults and worker routes
  build   --profile home|work [--routes FILE] --out DIR   Export to a new folder
  sync    --profile home|work [--routes FILE] (--bot NAME | --all)
          [--bots-root DIR] [--adopt] [--apply]      Preview or update existing local bots
  inbox   [--bot NAME] [--json]                      Read local Needs you items, including personal actions

Sync does not create bots or change model settings. Use the launch commands from preview
or select the model in Orca. Inspect manual edits before --adopt. See docs/orca.md.`;

// Linux desktop reserves bare 'orca' for the screen reader. Avoid cmd.exe on Windows.
export function cliName(platform = process.platform) {
  if (platform === 'linux') return 'orca-ide';
  return platform === 'win32' ? 'orca.exe' : 'orca';
}

function runOrca(args) {
  const command = process.env.ORCA_CLI_COMMAND || cliName();
  const result = spawnSync(command, [...args, '--environment', 'local', '--json'],
    {encoding: 'utf8', timeout: 30000, maxBuffer: 8 * 1024 * 1024, windowsHide: true});
  if (result.error) throw Error('Cannot run the local Orca CLI: ' + result.error.message);
  if (result.status !== 0) throw Error('Orca command failed (' + args.slice(0, 3).join(' ') +
    '). Check orca status --json and your local profile.');
  let reply;
  try { reply = JSON.parse(result.stdout); } catch { throw Error('Invalid JSON response from Orca'); }
  if (reply?.ok === false || !reply?.result) throw Error('Orca did not return a successful result');
  return reply.result;
}

function localBots(call, name) {
  const {bots} = call(['bot', 'list']);
  if (!Array.isArray(bots)) throw Error('Unexpected Orca bot roster');
  const local = bots.filter(bot => !bot.server && (name === undefined || bot.name === name));
  if (name !== undefined && local.length !== 1) throw Error('Expected exactly one local bot named ' + name);
  for (const bot of local) {
    if (typeof bot.id !== 'string' || !bot.id || bot.id.startsWith('-') || typeof bot.name !== 'string') {
      throw Error('Invalid bot identity');
    }
  }
  return local;
}

export function inbox(call, name) {
  const rows = new Map();
  for (const bot of localBots(call, name)) {
    const seen = new Set();
    let cursor;
    do {
      const page = call(['bot', 'item', 'list', '--bot', bot.id, '--status', 'needs-you',
        '--limit', '100', ...(cursor ? ['--cursor', cursor] : [])]);
      if (!Array.isArray(page.items)) throw Error('Unexpected Orca items response');
      for (const item of page.items) {
        if (item.status !== 'needs_you' || !Number.isInteger(item.number) || typeof item.title !== 'string') {
          throw Error('Unexpected Orca item. Check the installed version.');
        }
        rows.set(item.number, {bot: bot.name, number: item.number, title: item.title,
          context: item.question?.gist || item.question?.text || '',
          questions: item.question?.decisions?.map(q => q.question) || []});
      }
      cursor = page.nextCursor;
      if (cursor && (typeof cursor !== 'string' || seen.has(cursor))) throw Error('Invalid Orca page cursor');
      seen.add(cursor);
    } while (cursor);
  }
  return [...rows.values()].sort((a, b) => b.number - a.number);
}

function launchCommand(name, launch, platform) {
  const args = launchArgs(launch);
  if (!launch.model) args.push('--model', 'default');
  else if (!launch.effort) args.push('--effort', 'default');
  return [cliName(platform), 'bot', 'set', '--environment', 'local', '--bot', name, ...args].join(' ');
}

const text = {type: 'string'};
const flag = {type: 'boolean'};
const base = {profile: text, routes: text};
const options = {
  preview: base,
  build: {...base, out: text},
  sync: {...base, bot: text, all: flag, 'bots-root': text, adopt: flag, apply: flag},
  inbox: {bot: text, json: flag},
};

export function main(args, call = runOrca, print = console.log) {
  const [command, ...rest] = args;
  if (!command || command === '--help') return print(usage);
  if (!Object.hasOwn(options, command)) throw Error(usage);
  const {values: opts, tokens} = parseArgs({args: rest, options: options[command], tokens: true});
  const seen = new Set();
  for (const token of tokens) {
    if (token.kind !== 'option') continue;
    if (seen.has(token.name)) throw Error('Duplicate flag --' + token.name);
    seen.add(token.name);
    if (token.value === '') throw Error('Empty value for --' + token.name);
  }
  if (command === 'inbox') {
    const rows = inbox(call, opts.bot);
    if (opts.json) return print(JSON.stringify(rows, null, 2));
    if (!rows.length) return print('No local bot items need you.');
    for (const row of rows) {
      const line = ['[' + row.bot + '] #' + row.number + ' ' + row.title, row.context,
        ...row.questions].filter(Boolean).join(' — ');
      print(line.replace(/[\p{Cc}\p{Cf}]/gu, ' '));
    }
    return;
  }

  let overlay;
  if (opts.routes) {
    const source = fs.readFileSync(opts.routes, 'utf8').replace(/^\uFEFF/, '');
    try { overlay = JSON.parse(source); } catch { throw Error('Invalid route file JSON'); }
  }
  const stack = resolveRoutes(opts.profile, overlay);
  const names = Object.keys(stack.launches);
  const setup = platform => names.map(name => launchCommand(name, stack.launches[name], platform));
  if (command === 'preview') {
    print('Local bot defaults for ' + stack.profile + ' (preview only, verify model availability):');
    for (const line of setup()) print(line);
    for (const [project, handle] of Object.entries(stack.targets)) print('TechLead → ' + project + '  ' + handle);
    for (const [name, route] of Object.entries(stack.routes)) print(name + '  ' + launchArgs(route).join(' '));
    return;
  }
  if (command === 'build') {
    if (!opts.out) throw Error('Choose a new directory with --out DIR');
    const files = names.map(name => [name, renderSoul(stack, name)]);
    const dir = path.resolve(opts.out);
    if (dir.split(path.sep).some(part => part.toLowerCase() === 'bots') || fs.existsSync(dir)) {
      throw Error('Use a new export directory outside the Orca bots folder');
    }
    fs.mkdirSync(dir, {mode: 0o700});
    for (const [name, soul] of files) {
      fs.mkdirSync(path.join(dir, name), {mode: 0o700});
      fs.writeFileSync(path.join(dir, name, 'SOUL.md'), soul, {flag: 'wx', mode: 0o600});
    }
    const example = piExample(stack);
    if (example) fs.writeFileSync(path.join(dir, 'pi-models.example.json'), JSON.stringify(example, null, 2) + '\n', {flag: 'wx'});
    fs.writeFileSync(path.join(dir, 'routes.json'), JSON.stringify(stack, null, 2) + '\n', {flag: 'wx'});
    fs.writeFileSync(path.join(dir, 'TEAM.md'), renderTeam(stack), {flag: 'wx'});
    for (const [file, platform] of Object.entries({'launch.txt': process.platform, 'launch-windows.txt': 'win32',
      'launch-macos.txt': 'darwin', 'launch-linux.txt': 'linux'})) {
      fs.writeFileSync(path.join(dir, file), setup(platform).join('\n') + '\n', {flag: 'wx'});
    }
    print('Exported ' + stack.profile + ' to ' + dir + '. No live settings changed.');
    return;
  }
  if (opts.all ? opts.bot || opts.adopt : !names.includes(opts.bot)) {
    throw Error('Select --all or --bot ' + names.join('|') + '. Only --bot supports --adopt.');
  }
  const roster = localBots(call);
  const runner = ['node', fileURLToPath(new URL('./swarm.mjs', import.meta.url)), '--profile', stack.profile];
  if (opts.routes) runner.push('--routes', path.resolve(opts.routes));
  const jobs = (opts.all ? names : [opts.bot]).map(name => {
    const matches = roster.filter(bot => bot.name === name);
    if (matches.length !== 1) throw Error('Expected exactly one local bot named ' + name);
    const [bot] = matches;
    const launch = stack.launches[name];
    print('Check the actual bot model in Orca. Suggested default: ' + launchCommand(name, launch));
    if (bot.agent !== launch.agent) throw Error('Bot agent differs. Match the launch setting or change the routing file.');
    const soul = renderSoul(stack, name, 'Local swarm launcher argv (literal arguments, append --plan FILE)\n\n' +
      JSON.stringify(runner));
    const job = {botsRoot: opts['bots-root'] || path.join(os.homedir(), '.orca', 'bots'),
      id: bot.id, name, soul, adopt: opts.adopt};
    const result = syncSoul(job);
    if (!opts.apply) print(JSON.stringify(result, null, 2));
    return job;
  });
  // Check all files before the first write. Each update rechecks and saves a backup.
  if (opts.apply) for (const job of jobs) print(JSON.stringify(syncSoul({...job, apply: true}), null, 2));

}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}

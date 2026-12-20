#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';

import {resolveCli, launchArgs, profile, team} from './lib/team.mjs';
import {planSync} from './lib/sync.mjs';

const usage = `node setup.mjs home|work [--globals | --bots | --adopt NAME] [--apply]
node setup.mjs home|work [--skill] [--projectmem] [--context7] [--serena] [--apply]
node setup.mjs home|work --offer

Default: offline preview. --apply configures the profile client and existing local bots.
--globals only registers ProjectMem, Context7 and the shared Structural Search skill.
--bots only sets models, SOUL and role skills. --adopt NAME permits replacing that bot's edited SOUL.
Individual tool flags select only those tools. --skill selects Structural Search.
--offer proposes missing bots in a private Orca bot chat.`;

const globals = {projectmem: true, context7: true, skill: true};

const stat = file => fs.lstatSync(file, {throwIfNoEntry: false});

// All executable names and arguments are fixed below. On Windows npm clients may be .cmd shims.
function run(argv) {
  const write = argv[2] === 'add';
  const [cmd, ...args] = process.platform === 'win32'
    ? ['cmd.exe', '/d', '/s', '/c', argv.join(' ')] : argv;
  const r = spawnSync(cmd, args, {encoding: 'utf8', stdio: write ? 'inherit' : 'pipe', windowsHide: true});
  if (r.error || r.status !== 0) throw Error('Command failed: ' + argv.join(' '));
  return r.stdout;
}

function readJSON(data) {
  try { return JSON.parse(data); } catch { throw Error('Invalid MCP JSON. Check your client configuration.'); }
}

function configured(client, home, exec) {
  if (client === 'codex') {
    const list = readJSON(exec(['codex', 'mcp', 'list', '--json']));
    if (!Array.isArray(list) || list.some(server => typeof server?.name !== 'string')) throw Error('Unexpected Codex MCP list');
    return list.map(server => server.name);
  }
  // pi mcp list would start every enabled server. Inspect the user file instead.
  if (!exec(['pi', '--help']).includes('--no-mcp')) throw Error('Pi with built-in MCP support required');
  const dir = process.env.PI_CODING_AGENT_DIR || path.join(home, '.pi', 'agent');
  if (!path.isAbsolute(dir)) throw Error('Use an absolute PI_CODING_AGENT_DIR');
  const file = path.join(dir, 'mcp.json');
  if (!stat(file)) return [];
  if (!stat(file).isFile()) throw Error('Expected a regular Pi mcp.json');
  const config = readJSON(fs.readFileSync(file, 'utf8'));
  const servers = config?.mcpServers;
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) throw Error('Expected Pi mcpServers object');
  return Object.keys(servers);
}

function tools(name, opts, {home, exec, log}) {
  const client = name === 'home' ? 'codex' : 'pi';
  const servers = {
    projectmem: ['--', 'uvx', '--from', 'projectmem==0.3.7', 'pjm-mcp'],
    context7: ['--url', 'https://mcp.context7.com/mcp/oauth'],
    serena: ['--', 'serena', 'start-mcp-server', '--project-from-cwd', '--open-web-dashboard', 'false',
      '--context', client === 'codex' ? 'codex' : 'agent'],
  };
  const names = Object.keys(servers).filter(name => opts[name]);
  const existing = opts.apply && names.length ? configured(client, home, exec) : [];
  const source = new URL('./skills/structural-search/SKILL.md', import.meta.url);
  const parent = path.join(home, '.agents', 'skills');
  const target = path.join(parent, 'structural-search');
  const dirs = [path.dirname(parent), parent];
  if (opts.apply) {
    // Check local prerequisites before the first registration or interactive login.
    if (opts.skill && !stat(target)) {
      fs.accessSync(source, fs.constants.R_OK);
      for (const dir of dirs) {
        const entry = stat(dir);
        if (entry && !entry.isDirectory()) throw Error('Expected a real skill directory: ' + dir);
      }
    }
    if (opts.projectmem && !existing.includes('projectmem')) exec(['uvx', '--version']);
    if (opts.serena && !existing.includes('serena')) exec(['serena', 'start-mcp-server', '--help']);
  }
  for (const name of names) {
    if (existing.includes(name)) { log('Preserved existing MCP: ' + name); continue; }
    const argv = [client, 'mcp', 'add', name, ...servers[name]];
    log((opts.apply ? 'Register: ' : 'Preview: ') + argv.join(' '));
    if (opts.apply) exec(argv);
  }

  if (!opts.skill) return;
  if (stat(target)) return log('Preserved existing skill: ' + target);
  log((opts.apply ? 'Install: ' : 'Preview: ') + target);
  if (!opts.apply) return;
  for (const dir of dirs) {
    if (!stat(dir)) fs.mkdirSync(dir, {mode: 0o700});
    if (!stat(dir).isDirectory()) throw Error('Expected a real skill directory: ' + dir);
  }
  fs.mkdirSync(target, {mode: 0o700});
  fs.copyFileSync(source, path.join(target, 'SKILL.md'), fs.constants.COPYFILE_EXCL);
}

function orca(args) {
  const result = spawnSync(resolveCli(), [...args, '--environment', 'local', '--json'],
    {encoding: 'utf8', timeout: 60000, maxBuffer: 8 * 1024 * 1024, windowsHide: true});
  if (result.error) throw result.error;
  const response = JSON.parse(result.stdout || '{}');
  if (result.status !== 0 || !response.ok || !response.result) {
    throw Error(response.error?.message || 'Check Orca CLI and local agent settings: ' + args.slice(0, 2).join(' '));
  }
  return response.result;
}

export function main(args, {home = os.homedir(), exec = run, call = orca, log = console.log} = {}) {
  if (!args.length || args[0] === '--help') return log(usage);
  const [name, ...rest] = args;
  const flag = {type: 'boolean'};
  const {values: opts, tokens} = parseArgs({args: rest, tokens: true, options: {
    apply: flag, offer: flag, adopt: {type: 'string'}, globals: flag, bots: flag,
    projectmem: flag, context7: flag, serena: flag, skill: flag,
  }});
  const custom = opts.projectmem || opts.context7 || opts.serena || opts.skill;
  const modes = [custom, opts.globals, opts.bots, opts.offer, opts.adopt !== undefined].filter(Boolean);
  if (!['home', 'work'].includes(name) || new Set(tokens.map(t => t.name)).size !== tokens.length ||
      modes.length > 1 || (opts.offer && opts.apply) || opts.adopt === '') {
    throw Error(usage);
  }
  const installGlobals = () => tools(name, {...globals, apply: opts.apply}, {home, exec, log});
  if (custom) return tools(name, opts, {home, exec, log});
  if (opts.globals) return installGlobals();

  const config = profile(name);
  const selected = team(config).filter(bot => !opts.adopt || bot.name === opts.adopt);
  if (!selected.length) throw Error('Unknown bot: ' + opts.adopt);
  if (!opts.apply && !opts.offer) {
    if (!modes.length) installGlobals();
    for (const bot of selected) log(bot.name + ' ' + launchArgs(bot.route).join(' ') + ' · ' + bot.skills.join(', '));
    for (const [role, route] of Object.entries(config.roles)) log('  ' + role + ' ' + launchArgs(route).join(' '));
    log('Создай TechLead в Orca. Вставь следующие две строки в его личный чат:');
    log('Предложи недостающих ботов команды. Выполни один раз с этими аргументами, без изменения других настроек.');
    log(JSON.stringify(['node', fileURLToPath(import.meta.url), name, '--offer']));
    return;
  }

  const {bots} = call(['bot', 'list']);
  if (!Array.isArray(bots)) throw Error('Expected a local Orca bot list');
  const local = bots.filter(b => !b.server);
  const jobs = [];
  const missing = [];
  for (const bot of selected) {
    const matches = local.filter(b => b.name?.toLowerCase() === bot.name.toLowerCase());
    if (!matches.length) {
      missing.push(bot);
      continue;
    }
    const [existing] = matches;
    if (matches.length !== 1 || existing.name !== bot.name || typeof existing.id !== 'string' ||
        !existing.id || existing.id.startsWith('-')) throw Error('Ambiguous or invalid bot: ' + bot.name);
    if (existing.agent !== bot.route.agent) throw Error('Check profile and agent for ' + bot.name);
    if (opts.offer) continue;
    const job = {...bot, id: existing.id, botsRoot: path.join(home, '.orca', 'bots'), adopt: !!opts.adopt};
    jobs.push({...job, apply: planSync(job)});
  }

  if (opts.offer) {
    for (const {name, route, purpose} of missing) {
      const result = call(['bot', 'create', '--offer', '--name', name, '--purpose', purpose, ...launchArgs(route)]);
      if (!result.offered) throw Error(result.message || 'No card for ' + name);
      log('Proposed ' + name + '. Confirm its card in Orca.');
    }
    if (!missing.length) log('All profile bots already exist.');
    return;
  }

  if (missing.length) log('Missing in Orca: ' + missing.map(b => b.name).join(', '));
  if (!jobs.length) throw Error('Create the selected bots in Orca first or use --globals for tools only.');
  if (!modes.length) installGlobals();
  for (const job of jobs) {
    const flags = launchArgs(job.route);
    if (!job.route.effort) flags.push('--effort', 'default');
    const {bot} = call(['bot', 'set', '--bot', job.id, ...flags]);
    if (bot?.id !== job.id) throw Error('Check the model update for ' + job.name);
    log(job.name + ' ' + job.apply());
  }
}

if (import.meta.main ?? (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}

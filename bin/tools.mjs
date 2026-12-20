#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';

const skills = ['structural-search', 'external-research-handoff'];
const usage = 'node bin/tools.mjs --profile home|work [--context7] [--serena] [--skill NAME]... [--apply]\nSkills: ' + skills.join(', ');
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

export function main(args, {home = os.homedir(), exec = run, log = console.log} = {}) {
  const flag = {type: 'boolean'};
  const {values: opts, tokens} = parseArgs({args, tokens: true, options: {
    profile: {type: 'string'}, context7: flag, serena: flag, apply: flag, help: flag,
    skill: {type: 'string', multiple: true, default: []},
  }});
  if (opts.help) return log(usage);
  if (tokens.filter(token => token.name === 'profile').length !== 1 ||
      !['home', 'work'].includes(opts.profile) || opts.skill.some(name => !skills.includes(name))) throw Error(usage);
  const client = opts.profile === 'home' ? 'codex' : 'pi';
  const servers = {
    context7: ['--url', 'https://mcp.context7.com/mcp/oauth'],
    serena: ['--', 'serena', 'start-mcp-server', '--project-from-cwd', '--open-web-dashboard', 'false',
      '--context', client === 'codex' ? 'codex' : 'agent'],
  };
  const names = Object.keys(servers).filter(name => opts[name]);
  if (!names.length && !opts.skill.length) return log('No tools selected.\n' + usage);
  const existing = opts.apply && names.length ? configured(client, home, exec) : [];
  for (const name of names) {
    if (existing.includes(name)) { log('Preserved existing MCP: ' + name); continue; }
    const argv = [client, 'mcp', 'add', name, ...servers[name]];
    log((opts.apply ? 'Register: ' : 'Preview: ') + argv.join(' '));
    if (!opts.apply) continue;
    if (name === 'serena') exec(['serena', 'start-mcp-server', '--help']);
    exec(argv);
  }

  for (const name of new Set(opts.skill)) {
    const source = fileURLToPath(new URL('../myskills/' + name + '/', import.meta.url));
    const parent = path.join(home, '.agents', 'skills');
    const target = path.join(parent, name);
    if (stat(target)) { log('Preserved existing skill: ' + name); continue; }
    log((opts.apply ? 'Install: ' : 'Preview: ') + target);
    if (!opts.apply) continue;
    for (const dir of [path.dirname(parent), parent]) {
      if (!stat(dir)) fs.mkdirSync(dir, {mode: 0o700});
      if (!stat(dir).isDirectory()) throw Error('Expected a real skill directory: ' + dir);
    }
    fs.cpSync(source, target, {recursive: true, force: false, errorOnExist: true});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}

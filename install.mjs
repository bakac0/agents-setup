#!/usr/bin/env node
// Standalone WRK Team installer. No Orca plugin UI.
//
// Writes each role's SOUL.md and skills into the matching Orca bot folder under
// ~/.orca/bots. The work profile runs on the installed OpenCode client, which
// rejects --model at launch, so its routes carry the agent only.
//
//   node install.mjs [work|home] [--dry-run]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {profile, team, resolveCli} from './lib/team.mjs';
import {botFolders} from './lib/sync.mjs';
import {stateRoot} from './main.mjs';

const OPENCODE = 'opencode2';
const exec = promisify(execFile);
const args = process.argv.slice(2);
const name = args.find(arg => !arg.startsWith('-')) ?? 'work';
const dry = args.includes('--dry-run');
if (!['home', 'work'].includes(name)) throw Error('Usage: node install.mjs [work|home] [--dry-run]');

const exe = resolveCli();
const cli = async cmd => JSON.parse((await exec(exe, [...cmd, '--environment', 'local', '--json'],
  {windowsHide: true, maxBuffer: 8 * 1024 * 1024})).stdout);

async function installedAgent() {
  const {result} = await cli(['agent', 'installed']);
  const agents = result?.agents ?? [];
  const pick = agents.find(a => a.id === OPENCODE) || agents.find(a => a.default) || agents[0];
  if (!pick) throw Error('No agent installed. Run: orca agent installed');
  return pick.id;
}

// OpenCode ignores model ids at launch, so every work route keeps only its agent.
// One client cannot supply a second, independent review opinion.
function withClient(config, agent) {
  if (config.name !== 'work') return config;
  const route = () => ({agent});
  const roles = Object.fromEntries(Object.keys(config.roles).map(key => [key, route()]));
  delete roles['reviewer-independent'];
  return {...config, roles,
    bots: Object.fromEntries(Object.keys(config.bots).map(key => [key, route()]))};
}

function sync(bot, folder) {
  const changed = [];
  for (const [file, text] of Object.entries({...bot.files, 'SOUL.md': bot.soul})) {
    const dest = path.join(folder, file);
    if (fs.existsSync(dest) && fs.readFileSync(dest, 'utf8') === text) continue;
    changed.push(file);
    if (dry) continue;
    fs.mkdirSync(path.dirname(dest), {recursive: true});
    if (file === 'SOUL.md' && fs.existsSync(dest)) fs.copyFileSync(dest, dest + '.bak');
    const tmp = dest + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, text, {mode: 0o600});
    fs.renameSync(tmp, dest);
  }
  return changed;
}

const agent = name === 'work' ? await installedAgent() : null;
const config = withClient(profile(name), agent);
const roster = botFolders(path.join(stateRoot(os.homedir()), 'bots'));
const todo = [];

for (const bot of team(config)) {
  const found = roster.filter(row => row.name.toLowerCase() === bot.name.toLowerCase());
  if (found.length !== 1) {
    console.log(`missing  ${bot.name}\n         ${exe} bot create --offer --name ${bot.name} ` +
      `--purpose "${bot.purpose}" --agent ${bot.route.agent} --json`);
    todo.push(bot.name);
    continue;
  }
  const [record] = found;
  const changed = sync(bot, record.folder);
  console.log(`${changed.length ? (dry ? 'todo' : 'sync') : 'ok  '}     ${bot.name}` +
    `${changed.length ? ' — ' + changed.join(', ') : ''}`);
  if (record.agent !== bot.route.agent) {
    if (!dry) {
      await cli(['bot', 'set', '--bot', record.id, '--agent', bot.route.agent]);
      console.log(`agent    ${bot.name} → ${bot.route.agent}`);
    }
    todo.push(bot.name);
  }
}

console.log(dry ? '\nDry run. Nothing written.' : '\nDone.');
if (todo.length) console.log('Needs attention: ' + todo.join(', '));

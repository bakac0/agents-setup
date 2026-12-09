import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {atomicWrite, renderStackAgents} from './deploy-config.mjs';
import {backupDir} from './lib/config.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const agentMarker = '# Managed by agents-setup';
const begin = '<!-- agent-stack:begin -->';
const end = '<!-- agent-stack:end -->';

export const resolveCodexHome = () => path.resolve(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'));

function readFile(file) {
  try {
    if (!fs.lstatSync(file).isFile()) throw Error(`Expected a regular file: ${file}`);
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function agentBody(markdown) {
  return markdown.slice(markdown.indexOf('\n---\n') + '\n---\n'.length).trim();
}

function mergeInstructions(previous, instructions) {
  const block = `${begin}\n${instructions}\n${end}`;
  const start = previous.indexOf(begin);
  const finish = previous.indexOf(end);
  if (start !== -1 || finish !== -1) {
    if (start === -1 || finish < start || previous.lastIndexOf(begin) !== start || previous.lastIndexOf(end) !== finish) {
      throw Error('Malformed managed Codex AGENTS.md markers; review the file before retrying.');
    }
    return previous.slice(0, start) + block + previous.slice(finish + end.length);
  }
  const personal = previous.trimEnd();
  return (personal && personal !== instructions ? personal + '\n\n' : '') + block + '\n';
}

export function deployCodex({codexHome, profile, uv, existingMcp = [], dryRun = false, validateConfig = () => {}}) {
  const {roles, profileConfig, rendered} = renderStackAgents(profile);
  const policy = fs.readFileSync(path.join(root, 'myagents/global.md'), 'utf8').trimEnd();
  const agentDir = path.join(codexHome, 'agents');
  if (fs.existsSync(agentDir) && !fs.lstatSync(agentDir).isDirectory()) throw Error(`Expected a regular directory: ${agentDir}`);
  const changes = [];
  function plan(file, next, previous = readFile(file)) {
    if (next !== previous) changes.push({file, next, previous});
  }

  const globalFile = path.join(codexHome, 'AGENTS.md');
  const instructions = policy + '\n\n' + agentBody(rendered['orchestrator.md']);
  plan(globalFile, mergeInstructions(readFile(globalFile) || '', instructions));
  const active = new Set();
  for (const role of roles) {
    const markdown = rendered[`${role.name}.md`];
    if (role.mode !== 'subagent' || !markdown) continue;
    const filename = `${role.name}.toml`;
    active.add(filename);
    const file = path.join(agentDir, filename);
    const previous = readFile(file);
    const model = /^openai\/([\w.-]+)(?:#([\w-]+))?$/.exec(profileConfig.agents[role.name].model);
    const restrictions = 'Do not spawn subagents.' + (role.permissions === 'builder' ? '' : ' Do not edit project files.');
    const body = [
      `name = ${JSON.stringify(role.name)}`,
      `description = ${JSON.stringify(role.description)}`,
      ...(model ? [`model = ${JSON.stringify(model[1])}`] : []),
      ...(model?.[2] ? [`model_reasoning_effort = ${JSON.stringify(model[2])}`] : []),
      `developer_instructions = ${JSON.stringify(agentBody(markdown) + '\n\n' + restrictions)}`,
      '',
    ].join('\n');
    if (previous !== null && previous !== body && !previous.startsWith(agentMarker + '\n')) {
      throw Error(`Unmanaged Codex agent already exists: ${file}`);
    }
    plan(file, agentMarker + '\n' + body, previous);
  }
  for (const entry of fs.existsSync(agentDir) ? fs.readdirSync(agentDir, {withFileTypes: true}) : []) {
    if (!entry.isFile() || !entry.name.endsWith('.toml') || active.has(entry.name)) continue;
    const file = path.join(agentDir, entry.name);
    const previous = readFile(file);
    if (previous?.startsWith(agentMarker + '\n')) plan(file, null, previous);
  }

  const mcp = [];
  if (!existingMcp.includes('context7')) mcp.push('[mcp_servers.context7]\nurl = "https://mcp.context7.com/mcp"');
  if (!existingMcp.includes('serena')) mcp.push([
    '[mcp_servers.serena]',
    `command = ${JSON.stringify(uv)}`,
    `args = ${JSON.stringify(['tool', 'run', '--isolated', '--python', '3.13', '--from', 'serena-agent@latest', 'serena',
      'start-mcp-server', '--context', 'agent', '--project-from-cwd', '--open-web-dashboard', 'false'])}`,
    'startup_timeout_sec = 45',
  ].join('\n'));
  if (mcp.length) {
    const file = path.join(codexHome, 'config.toml');
    const previous = readFile(file);
    const next = [previous?.trimEnd(), ...mcp].filter(Boolean).join('\n\n') + '\n';
    if (!dryRun) validateConfig(next);
    plan(file, next, previous);
  }
  plan(path.join(codexHome, 'stack-profile'), profile + '\n');

  const backup = backupDir(codexHome);
  for (const {file, next, previous} of changes) {
    if (dryRun) {
      console.log(`DRY RUN: ${next === null ? 'retire' : 'write'} ${file}`);
      continue;
    }
    if (previous !== null) atomicWrite(path.join(backup, path.relative(codexHome, file)), previous, 0o600);
    if (next === null) fs.unlinkSync(file);
    else atomicWrite(file, next, 0o600);
  }
  if (profile === 'work') console.log('Codex Work roles inherit the session model and provider. LiteLLM aliases are configured only for OpenCode.');
  console.log(`Codex profile ${profile}: ${active.size} specialists; ${changes.length} file changes ${dryRun ? 'planned' : 'applied'}.`);
}

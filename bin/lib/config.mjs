import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {loadJsonc} from './jsonc.mjs';
import {mergePlugins} from './state.mjs';

export function resolveConfigDir() {
  const homeConfig = process.platform === 'win32'
    ? path.join(os.homedir(), '.config')
    : process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.resolve(process.env.OPENCODE_CONFIG_DIR || path.join(homeConfig, 'opencode'));
}

export function backupDir(configDir) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  return path.join(configDir, 'stack-backups', `${stamp}-${process.pid}`);
}

export function statusLinePath(configDir) {
  return path.join(configDir, 'cli-packages', 'node_modules', '@rashidrazak', 'opencode-status-line');
}

export function updateCliJson(configDir, {check = false} = {}) {
  const file = path.join(configDir, 'cli.json');
  const pluginPath = statusLinePath(configDir);
  const plugin = '@rashidrazak/opencode-status-line';
  let data = {};
  if (fs.existsSync(file)) data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('Invalid cli.json root');
  if (data.plugins === undefined) data.plugins = [];
  if (!Array.isArray(data.plugins) || data.plugins.some(p => typeof p !== 'string' &&
      (!p || Array.isArray(p) || typeof p.package !== 'string'))) throw Error('Invalid cli.json plugins');
  if (check) return;
  let found = false, changed = false;
  const isStatusLine = p => {
    const name = typeof p === 'string' ? p : p.package;
    return name === plugin || name.startsWith(plugin + '@') || name === pluginPath;
  };
  const configured = data.plugins.filter(p => typeof p === 'object' && isStatusLine(p)).at(-1);
  data.plugins = data.plugins.flatMap(p => {
    if (!isStatusLine(p)) return [p];
    if (found) {changed = true; return [];}
    found = true;
    const selected = configured || p;
    const name = typeof selected === 'string' ? selected : selected.package;
    if (selected === p && name === pluginPath) return [p];
    changed = true;
    return [typeof selected === 'string' ? pluginPath : {...selected, package: pluginPath}];
  });
  if (!found) {data.plugins.push(pluginPath); changed = true;}
  if (!changed) return;
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.tmp`;
  try {
    const mode = fs.existsSync(file) ? fs.statSync(file).mode & 0o777 : 0o600;
    fs.writeFileSync(temp, JSON.stringify(data, null, 2) + '\n', {flag: 'wx', mode});
    fs.renameSync(temp, file);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}

export function configurePythonMcp(configDir, command) {
  const jsonc = loadJsonc({configDir});
  const candidates = ['opencode.json', 'opencode.jsonc'].map(name => path.join(configDir, name));
  const files = candidates.filter(file => fs.existsSync(file));
  const configs = (files.length ? files : candidates.slice(0, 1)).map(file => {
    const source = files.length ? fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '') : '{}\n';
    const errors = [];
    const config = jsonc.parse(source, errors, {allowTrailingComma: true});
    if (errors.length) throw Error(`Cannot parse ${file}: ${JSON.stringify(errors)}`);
    return {file, source, config};
  });
  const mcpPath = ['mcp', 'servers'];
  const protocol = '2026-07-28';
  const serenaEntries = configs.filter(({config}) => config?.mcp?.servers?.serena !== undefined);
  if (serenaEntries.length > 1) throw Error('Ambiguous Serena MCP entries in both global config files');
  const serenaConfig = serenaEntries[0] || configs[0];
  const serena = serenaConfig.config?.mcp?.servers?.serena;
  if (serena !== undefined && serena?.type !== 'local') {
    throw Error(`Expected a local Serena MCP server in ${serenaConfig.file}`);
  }
  const set = (entry, keys, value) => {
    const source = entry.updated ?? entry.source;
    entry.updated = jsonc.applyEdits(source, jsonc.modify(source, keys, value, {
      formattingOptions: {insertSpaces: true, tabSize: 2, eol: source.includes('\r\n') ? '\r\n' : '\n'},
    }));
  };
  if (!serena) {
    set(serenaConfig, [...mcpPath, 'serena'], {type: 'local', command, protocol});
  } else {
    if (!isDeepStrictEqual(serena.command, command)) set(serenaConfig, [...mcpPath, 'serena', 'command'], command);
    if (serena.protocol !== protocol) set(serenaConfig, [...mcpPath, 'serena', 'protocol'], protocol);
  }
  const experimental = serenaConfig.config?.experimental;
  if (experimental !== undefined && (!experimental || typeof experimental !== 'object' || Array.isArray(experimental))) {
    throw Error('Invalid experimental config object');
  }
  if (!configs.some(({config}) => config?.experimental?.location_idle_timeout !== undefined)) {
    set(serenaConfig, ['experimental', 'location_idle_timeout'], '5 minutes');
  }
  const projectmemEntries = configs.filter(({config}) => config?.mcp?.servers?.projectmem !== undefined);
  if (projectmemEntries.length === 1) {
    const [entry] = projectmemEntries;
    const projectmem = entry.config.mcp.servers.projectmem;
    const launch = projectmem?.command;
    // Only migrate the known modern uv launcher; leave custom or explicitly configured servers alone.
    if (projectmem?.type === 'local' && projectmem.protocol === undefined && Array.isArray(launch) &&
        /(^|[\\/])uv(?:\.exe)?$/i.test(launch[0]) &&
        isDeepStrictEqual(launch.slice(-5), ['--from', 'projectmem@latest', 'python', '-m', 'projectmem.mcp_server'])) {
      set(entry, [...mcpPath, 'projectmem', 'protocol'], protocol);
    }
  }
  for (const {file, source, updated} of configs) {
    if (updated === undefined || updated === source) continue;
    const temp = `${file}.${process.pid}.tmp`;
    const mode = files.includes(file) ? fs.statSync(file).mode & 0o777 : 0o600;
    try {
      fs.writeFileSync(temp, updated, {flag: 'wx', mode});
      fs.renameSync(temp, file);
    } finally {
      if (fs.existsSync(temp)) fs.unlinkSync(temp);
    }
  }
  process.stdout.write(`Serena MCP configured in ${serenaConfig.file}.\n`);
}

export const retiredPlugins = new Set(['@tarquinen/opencode-dcp', 'opencode-beads']);
export const requiredPlugins = [
  {identity: '@dietrichgebert/ponytail', source: '@dietrichgebert/ponytail@5.3.3'},
  {identity: 'superpowers', source: 'superpowers@git+https://github.com/obra/superpowers.git'},
  {identity: 'opencode-plugin-litellm', source: 'opencode-plugin-litellm@latest'},
  {identity: '@plannotator/opencode', source: '@plannotator/opencode@latest'},
  {identity: 'opencode-subagent-intervene', source: 'opencode-subagent-intervene@latest'},
];

export const PLUGIN_POLICY = Object.freeze({
  pinned: Object.freeze({'@dietrichgebert/ponytail': '5.3.3'}),
  floating: 'Other required plugins follow their declared latest or Git source; record resolved versions after updates.',
});

export function recordPluginVersions(state, list) {
  const versions = {};
  for (const line of list.split(/\r?\n/)) {
    const [id, version] = line.trim().split(/\s+/);
    if (id && id !== '-' && /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(version)) versions[id] = version;
  }
  return mergePlugins(state, versions);
}

function pluginIdentity(entry) {
  const value = typeof entry === 'string' ? entry : entry?.package;
  if (typeof value !== 'string') throw Error('Invalid plugin entry; expected a string or package object');
  const suffix = value.lastIndexOf('@');
  return suffix > 0 ? value.slice(0, suffix) : value;
}

function readArrayComments(jsonc, source) {
  const array = jsonc.findNodeAtLocation(jsonc.parseTree(source), ['plugins']);
  if (!array?.children) return [];
  const scanner = jsonc.createScanner(source, false);
  const comments = [];
  const end = array.offset + array.length;
  scanner.setPosition(array.offset);
  while (scanner.getPosition() < end) {
    const token = scanner.scan();
    if (token === 17 || scanner.getTokenOffset() >= end) break;
    if (token === 12 || token === 13) {
      const next = array.children.findIndex(child => child.offset > scanner.getTokenOffset());
      comments.push({index: next < 0 ? array.children.length : next, text: scanner.getTokenValue()});
    }
  }
  return comments;
}

function restoreArrayComments(jsonc, source, comments, origins) {
  if (!comments.length) return source;
  const array = jsonc.findNodeAtLocation(jsonc.parseTree(source), ['plugins']);
  if (!array?.children) return source;
  const grouped = new Map();
  for (const comment of comments) {
    let target = origins.indexOf(comment.index);
    if (target < 0) target = origins.findIndex(origin => origin > comment.index);
    if (target < 0) target = 0;
    if (!grouped.has(target)) grouped.set(target, []);
    grouped.get(target).push(comment.text);
  }
  const edits = [...grouped].map(([target, texts]) => {
    const child = array.children[target] || array.children[0];
    const offset = child ? child.offset : array.offset + 1;
    const lineStart = source.lastIndexOf('\n', offset - 1) + 1;
    const leading = child ? source.slice(lineStart, offset) : '';
    const indent = /^[\t ]*$/.test(leading) ? leading : '  ';
    return {offset, length: 0, content: texts.map(text => `${text}\n${indent}`).join('')};
  });
  return jsonc.applyEdits(source, edits);
}

export function normalizePlugins(configDir, jsoncModulePath, {log = console.log} = {}) {
  const jsoncFile = path.join(configDir, 'opencode.jsonc');
  const jsonFile = path.join(configDir, 'opencode.json');
  const file = fs.existsSync(jsoncFile) ? jsoncFile : jsonFile;
  const exists = fs.existsSync(file);
  const source = exists ? fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '') : '{}\n';
  const jsonc = loadJsonc({configDir});
  const errors = [];
  const config = jsonc.parse(source, errors, {allowTrailingComma: true});
  if (errors.length) throw Error(`Cannot parse ${file}: ${JSON.stringify(errors)}`);
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw Error(`Invalid config root in ${file}`);
  const current = config.plugins === undefined ? [] : config.plugins;
  if (!Array.isArray(current)) throw Error(`Invalid plugins array in ${file}`);

  const required = new Map(requiredPlugins.map(plugin => [plugin.identity, plugin]));
  const seen = new Map();
  const normalized = [];
  const origins = [];
  for (const [index, entry] of current.entries()) {
    const identity = pluginIdentity(entry);
    if (retiredPlugins.has(identity)) {
      log(`removed plugin ${identity}`);
      continue;
    }
    if (required.has(identity) && seen.has(identity)) {
      log(`deduplicated plugin ${identity}`);
      const first = seen.get(identity);
      if (typeof normalized[first] === 'string' && typeof entry === 'object' && entry.options !== undefined) {
        const pin = PLUGIN_POLICY.pinned[identity];
        normalized[first] = pin ? {...entry, package: `${identity}@${pin}`} : entry;
      }
      continue;
    }
    if (required.has(identity)) seen.set(identity, normalized.length);
    const pin = PLUGIN_POLICY.pinned[identity];
    normalized.push(pin ? (typeof entry === 'string' ? `${identity}@${pin}` : {...entry, package: `${identity}@${pin}`}) : entry);
    origins.push(index);
  }
  for (const plugin of requiredPlugins) {
    if (!seen.has(plugin.identity)) {
      normalized.push(plugin.source);
      origins.push(-1);
    }
  }

  if (isDeepStrictEqual(current, normalized)) {
    log('plugins already normalized');
    return {changed: false, file, plugins: current};
  }
  const comments = readArrayComments(jsonc, source);
  const edits = jsonc.modify(source, ['plugins'], normalized, {
    formattingOptions: {insertSpaces: true, tabSize: 2, eol: source.includes('\r\n') ? '\r\n' : '\n'},
  });
  // Whole-array edits discard internal comments; restore them beside surviving entries.
  const updated = restoreArrayComments(jsonc, jsonc.applyEdits(source, edits), comments, origins);
  if (updated !== source) {
    fs.mkdirSync(configDir, {recursive: true});
    const temp = `${file}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(temp, updated, {flag: 'wx', mode: exists ? fs.statSync(file).mode & 0o777 : 0o600});
      fs.renameSync(temp, file);
    } finally {
      if (fs.existsSync(temp)) fs.unlinkSync(temp);
    }
  }
  return {changed: true, file, plugins: normalized};
}

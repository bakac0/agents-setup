import {createHash, randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const stat = file => fs.lstatSync(file, {throwIfNoEntry: false});

function read(file) {
  const entry = stat(file);
  if (!entry?.isFile() || entry.nlink !== 1) throw Error(`Expected a regular file without links: ${file}`);
  return fs.readFileSync(file);
}

// Orca allocates a unique folder even if a deleted bot had the same name.
// Never infer a folder from a user-provided name or create a missing home.
export function botFolders(root) {
  if (!stat(root)) return [];
  if (!stat(path.dirname(root))?.isDirectory() || !stat(root).isDirectory()) throw Error('Expected a real Orca bots directory');
  const records = [];
  for (const entry of fs.readdirSync(root, {withFileTypes: true})) {
    if (entry.isSymbolicLink()) throw Error('Unexpected symlink in Orca bots directory');
    if (!entry.isDirectory()) continue;
    const folder = path.join(root, entry.name);
    const file = path.join(folder, 'bot.json');
    if (!stat(file)) continue;
    const source = read(file);
    let bot;
    try {
      bot = JSON.parse(source);
    } catch {
      throw Error(`Invalid Orca bot record: ${file}`);
    }
    if (typeof bot?.name !== 'string' || typeof bot.id !== 'string' || !bot.id || bot.id.startsWith('-')) {
      throw Error('Invalid Orca bot identity: ' + file);
    }
    records.push({name: bot.name, id: bot.id, agent: bot.agent, folder});
  }
  return records;
}

function findSoul(root, id, name, agent) {
  const matches = botFolders(root).filter(record => record.id === id);
  if (matches.length !== 1 || matches[0].name !== name || matches[0].agent !== agent) {
    throw Error('Проверь имя и клиент локального бота ' + name + ' в Orca.');
  }
  return path.join(matches[0].folder, 'SOUL.md');
}

function isStarter(bytes, name, purpose) {
  const text = bytes.toString().replaceAll('\r\n', '\n').trim();
  // Match only the exact card we offered and Orca v1.4.315's unchanged default read-only section.
  const prefix = '# ' + name + '\n\n' + purpose + '\n\n';
  if (purpose && text.startsWith(prefix) &&
      hash(text.slice(prefix.length)) === '8869ef2f6e7acfd8d258f4a9a2cc5831285265b99d38d3ec3d7aa63c6e6023ee') return true;
  return !text || text === `# ${name}` ||
    text === `# ${name}\n\nDescribe ${name} here: what it is for, how it talks, and what it must never do.`;
}

// Check each directory independently, including on Windows junctions. Never recurse
// into the harness-managed .agents or .claude links.
function checkParents(home, relative, create = false) {
  let folder = home;
  for (const part of relative.split('/').slice(0, -1)) {
    folder = path.join(folder, part);
    if (!stat(folder)) {
      if (!create) return;
      fs.mkdirSync(folder, {mode: 0o700});
    }
    if (!stat(folder).isDirectory()) throw Error('Expected a real directory: ' + folder);
  }
}

// Take a read-only snapshot of all managed files before changing models or instructions.
// Keep the original per-path receipt format so existing SOUL upgrades remain safe.
export function planSync({botsRoot, id, name, soul, purpose, files, route}) {
  const root = path.resolve(botsRoot);
  const parent = path.dirname(root);
  if (root === parent || !stat(parent)?.isDirectory()) throw Error('Invalid Orca bots parent');
  const target = findSoul(root, id, name, route.agent);
  const home = path.dirname(target);
  const state = path.join(parent, 'agents-setup-orca');
  const verify = () => {
    if (stat(state) && !stat(state).isDirectory()) throw Error('Unsafe Orca backup directory');
    for (let dir = path.join(fs.realpathSync(parent), path.basename(state)); ; dir = path.dirname(dir)) {
      if (stat(path.join(dir, '.git'))) throw Error('Refusing to store bot backups inside Git');
      if (dir === path.dirname(dir)) break;
    }
  };
  verify();
  const updates = [];
  let review = null;
  for (const [file, text] of Object.entries({...files, 'SOUL.md': soul})) {
    const isSoul = file === 'SOUL.md';
    if (!isSoul && !/^skills\/[a-z0-9-]+\/(?:SKILL\.md|scripts\/(?:swarm\.mjs|routes\.json))$/.test(file)) {
      throw Error('Invalid bot file: ' + file);
    }
    checkParents(home, file);
    const dest = path.join(home, file);
    const before = isSoul || stat(dest) ? read(dest) : null;
    const after = Buffer.from(text);
    if (before?.equals(after)) continue;
    const key = hash(JSON.stringify([id, name, dest]));
    const receipt = path.join(state, key + '.sha256');
    if (before !== null) {
      const owned = stat(receipt) ? read(receipt).toString() === hash(before) :
        isSoul && isStarter(before, name, purpose);
      if (!owned && !isSoul) throw Error('Локальный скилл отличается. Проверь ' + dest);
      // Selection must explicitly refer to the exact edited SOUL seen in the panel.
      if (!owned) review = hash(before);
    }
    updates.push({file, dest, before, after, key, receipt});
  }

  const apply = () => {
    if (findSoul(root, id, name, route.agent) !== target) throw Error('Orca bot changed during sync');
    if (!updates.length) return;
    verify();
    if (!stat(state)) fs.mkdirSync(state, {mode: 0o700});
    const options = {flag: 'wx', mode: 0o600};
    // Update the SOUL last so new instructions always refer to installed skills.
    for (const {file, dest, before, after, key, receipt} of updates) {
      const pending = path.join(state, key + '.pending');
      const next = path.join(state, randomUUID() + '.tmp');
      fs.writeFileSync(pending, hash(after), options);
      try {
        checkParents(home, file, true);
        if (before === null) {
          fs.writeFileSync(dest, after, options);
        } else {
          const backup = path.join(state, randomUUID() + '.bak');
          fs.writeFileSync(backup, before, options);
          fs.writeFileSync(next, after, options);
          if (!read(dest).equals(before)) throw Error('Changed during sync: ' + dest);
          fs.renameSync(next, dest);
        }
        fs.renameSync(pending, receipt);
      } finally {
        fs.rmSync(next, {force: true});
        fs.rmSync(pending, {force: true});
      }
    }
  };
  return {apply, changed: updates.length > 0, review};
}

const skill = '.agents/skills/structural-search/SKILL.md';
export function sharedSkill(home, install = false) {
  checkParents(home, skill, install);
  const target = path.join(home, skill);
  const source = fs.readFileSync(new URL('../skills/structural-search/SKILL.md', import.meta.url), 'utf8');
  if (stat(target)) {
    const text = read(target).toString().replaceAll('\r\n', '\n');
    return text === source.replaceAll('\r\n', '\n') ? 'installed' : 'custom';
  }
  if (!install) return 'missing';
  fs.writeFileSync(target, source, {flag: 'wx', mode: 0o600});
  return 'installed';
}

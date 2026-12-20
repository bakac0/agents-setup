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
function findSoul(root, id, name) {
  if (!stat(root)?.isDirectory()) throw Error('Expected a real Orca bots directory');
  const matches = [];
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
    if (bot?.id !== id) continue;
    if (bot.name !== name) throw Error('Orca bot name does not match its ID');
    matches.push(path.join(folder, 'SOUL.md'));
  }
  if (matches.length !== 1) throw Error('Expected exactly one existing Orca bot with this ID');
  return matches[0];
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

export function syncSoul({botsRoot, id, name, soul, purpose, apply = false, adopt = false}) {
  if (![botsRoot, id, name, soul].every(s => typeof s === 'string' && s.trim())) {
    throw Error('Expected Orca bots root, bot ID, name and nonempty SOUL.md');
  }
  if (typeof apply !== 'boolean' || typeof adopt !== 'boolean') throw Error('Expected boolean apply and adopt');
  const root = path.resolve(botsRoot);
  const parent = path.dirname(root);
  if (root === parent || !stat(parent)?.isDirectory()) throw Error('Invalid Orca bots parent');
  const target = findSoul(root, id, name);
  const before = read(target);
  const after = Buffer.from(soul);
  if (before.equals(after)) return {status: 'unchanged', path: target};

  const state = path.join(parent, 'agents-setup-orca');
  const existing = stat(state);
  if (path.relative(state, root) === '' || (existing && !existing.isDirectory())) {
    throw Error('Unsafe Orca backup directory');
  }
  for (let dir = path.join(fs.realpathSync(parent), path.basename(state)); ; dir = path.dirname(dir)) {
    if (stat(path.join(dir, '.git'))) throw Error('Refusing to store bot backups inside Git');
    if (dir === path.dirname(dir)) break;
  }
  const key = hash(JSON.stringify([id, name, target]));
  const receipt = path.join(state, `${key}.sha256`);
  const safe = stat(receipt) ? read(receipt).toString() === hash(before) : isStarter(before, name, purpose);
  if (!safe && !adopt) {
    throw Error('Review edited ' + target + ' before using --adopt ' + name);
  }
  if (!apply) return {status: 'would-update', path: target};

  if (!existing) fs.mkdirSync(state, {mode: 0o700});
  const backup = path.join(state, `${randomUUID()}.bak`);
  const temp = path.join(state, `${key}.pending`);
  const options = {flag: 'wx', mode: 0o600};
  // Keep staging files outside bot homes. Exclusive creation prevents parallel edits.
  fs.writeFileSync(temp, hash(after), options);
  try {
    fs.writeFileSync(backup, before, options);
    const next = path.join(state, `${randomUUID()}.tmp`);
    fs.writeFileSync(next, after, options);
    try {
      if (findSoul(root, id, name) !== target || !read(target).equals(before)) {
        throw Error('Orca bot changed during sync. Retry after reviewing SOUL.md');
      }
      fs.renameSync(next, target);
    } finally {
      fs.rmSync(next, {force: true});
    }
    fs.renameSync(temp, receipt);
    return {status: 'updated', path: target, backup};
  } catch (error) {
    fs.rmSync(temp, {force: true});
    throw error;
  }
}

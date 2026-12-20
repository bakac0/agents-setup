import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {syncSoul} from './lib/orca-sync.mjs';

const starter = '# Lead\n\nDescribe Lead here: what it is for, how it talks, and what it must never do.\n';
function fixture(t, initial = starter) {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'orca-sync-'));
  t.after(() => fs.rmSync(parent, {recursive: true, force: true}));
  const botsRoot = path.join(parent, 'bots');
  const home = path.join(botsRoot, 'lead-2');
  const target = path.join(home, 'SOUL.md');
  const settings = path.join(home, 'bot.json');
  const backupDir = path.join(parent, 'agents-setup-orca');
  const identity = {id: 'bot-1', name: 'Lead'};
  const args = {...identity, botsRoot, soul: '# Lead\n\nCoordinate work.\n'};
  fs.mkdirSync(home, {recursive: true});
  fs.writeFileSync(settings, JSON.stringify(identity));
  fs.writeFileSync(target, initial);
  fs.writeFileSync(path.join(home, 'MEMORY.md'), 'local');
  return {parent, home, target, settings, backupDir, args};
}

test('syncSoul previews without writes, backs up outside bots and updates only SOUL.md', t => {
  const {parent, home, target, settings, backupDir, args} = fixture(t);
  const before = fs.readFileSync(settings, 'utf8');
  assert.deepEqual(syncSoul(args), {status: 'would-update', path: target});
  assert.deepEqual(fs.readdirSync(parent), ['bots']);
  assert.equal(fs.readFileSync(target, 'utf8'), starter);
  const result = syncSoul({...args, apply: true});
  assert.equal(result.status, 'updated');
  assert.equal(result.path, target);
  assert.equal(path.dirname(result.backup), backupDir);
  assert.equal(fs.readFileSync(result.backup, 'utf8'), starter);
  assert.equal(fs.readFileSync(target, 'utf8'), args.soul);
  assert.equal(fs.readFileSync(settings, 'utf8'), before);
  assert.equal(fs.readFileSync(path.join(home, 'MEMORY.md'), 'utf8'), 'local');
  assert.deepEqual(fs.readdirSync(home).sort(), ['MEMORY.md', 'SOUL.md', 'bot.json']);
  if (process.platform !== 'win32') {
    for (const file of [result.backup, target]) assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  }
  const state = fs.readdirSync(backupDir);
  assert.deepEqual(syncSoul({...args, apply: true}), {status: 'unchanged', path: target});
  assert.deepEqual(fs.readdirSync(backupDir), state);
  const second = syncSoul({...args, soul: 'Revised', apply: true});
  assert.equal(fs.readFileSync(second.backup, 'utf8'), args.soul);
  assert.equal(fs.readFileSync(target, 'utf8'), 'Revised');
});

test('unmanaged contents and manual edits require adoption, even if a receipt exists', t => {
  const {target, args, backupDir} = fixture(t, 'Original custom settings');
  for (const previous of ['Original custom settings', 'Manual edit', '']) {
    fs.writeFileSync(target, previous);
    assert.throws(() => syncSoul({...args, apply: true}), /--adopt/);
    assert.equal(syncSoul({...args, adopt: true}).status, 'would-update');
    assert.equal(fs.readFileSync(target, 'utf8'), previous);
    const {backup} = syncSoul({...args, apply: true, adopt: true});
    assert.equal(fs.readFileSync(backup, 'utf8'), previous);
  }
  assert.equal(fs.readdirSync(backupDir).filter(file => file.endsWith('.bak')).length, 3);
});

test('missing, conflicting or invalid identity never creates or overwrites a bot', t => {
  const {home, target, args, backupDir} = fixture(t, '');
  const sync = overrides => syncSoul({...args, adopt: true, apply: true, ...overrides});
  for (const bad of [{id: ''}, {id: '../lead-2'}, {name: 'Other'}, {soul: ''}, {apply: 'false'}]) {
    assert.throws(() => sync(bad));
  }
  assert.equal(syncSoul(args).status, 'would-update');
  const duplicate = path.join(args.botsRoot, 'duplicate');
  fs.cpSync(home, duplicate, {recursive: true});
  assert.throws(() => sync(), /exactly one/);
  fs.rmSync(duplicate, {recursive: true});
  fs.unlinkSync(target);
  assert.throws(() => sync(), /regular file/);
  assert.equal(fs.existsSync(target), false);
  assert.equal(fs.existsSync(backupDir), false);
});

test('refuses linked files, linked directories and backups inside Git', t => {
  for (const key of ['target', 'settings']) {
    const f = fixture(t);
    fs.linkSync(f[key], path.join(f.parent, 'alias'));
    assert.throws(() => syncSoul({...f.args, apply: true, adopt: true}), /regular file/);
  }
  for (const key of ['home', 'backupDir', 'botsRoot']) {
    const f = fixture(t);
    const dir = f[key] ?? f.args[key];
    const other = path.join(f.parent, 'elsewhere');
    if (key === 'backupDir') fs.mkdirSync(other);
    else fs.renameSync(dir, other);
    fs.symlinkSync(other, dir, 'junction');
    assert.throws(() => syncSoul({...f.args, apply: true, adopt: true}), /symlink|directory/);
  }
  const {parent, args} = fixture(t);
  fs.mkdirSync(path.join(parent, '.git'));
  assert.throws(() => syncSoul({...args, apply: true}), /inside Git/);
});

test('rename failure leaves original and backup intact, with no partial receipt', t => {
  const {args, target, backupDir} = fixture(t);
  t.mock.method(fs, 'renameSync', () => { throw Error('rename failed'); });
  assert.throws(() => syncSoul({...args, apply: true}), /rename failed/);
  assert.equal(fs.readFileSync(target, 'utf8'), starter);
  const entries = fs.readdirSync(backupDir);
  assert.equal(entries.length, 1);
  assert.equal(fs.readFileSync(path.join(backupDir, entries[0]), 'utf8'), starter);
});

test('a concurrent edit invalidates the preview even with adoption', t => {
  const {args, target} = fixture(t);
  const write = fs.writeFileSync;
  t.mock.method(fs, 'writeFileSync', (file, ...rest) => {
    write(file, ...rest);
    if (file.endsWith('.bak')) write(target, 'New edit');
  });
  assert.throws(() => syncSoul({...args, apply: true, adopt: true}), /changed during sync/);
  assert.equal(fs.readFileSync(target, 'utf8'), 'New edit');
});

#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash, randomUUID} from 'node:crypto';

// Only the exact normalized body deployed by the previous main (8c53874).
const known = 'fb29536957e9d86319c6148b127c3d3b113dc08264a4a7bee4417bbeb160eb7f';
const start = '<!-- agent-stack:begin -->';
const end = '<!-- agent-stack:end -->';

export function retire(home, apply = false, expected = known) {
  const file = path.join(home, 'AGENTS.md');
  const stat = fs.lstatSync(file, {throwIfNoEntry: false});
  if (!stat) return {status: 'absent', file};
  if (!stat.isFile() || stat.nlink !== 1 || !fs.lstatSync(home).isDirectory()) throw Error('Unexpected Codex file or link');
  const raw = fs.readFileSync(file);
  const old = raw.toString();
  const i = old.indexOf(start), j = old.indexOf(end);
  if (i < 0 && j < 0) return {status: 'absent', file};
  if (i < 0 || i >= j || old.lastIndexOf(start) !== i || old.lastIndexOf(end) !== j ||
      !Buffer.from(old).equals(raw)) throw Error('Ambiguous legacy block. Review manually.');
  const body = old.slice(i + start.length, j).replaceAll('\r\n', '\n').trim();
  if (createHash('sha256').update(body).digest('hex') !== expected) {
    throw Error('Edited or different legacy block. Review manually. Nothing changed.');
  }
  if (!apply) return {status: 'would-retire', file};
  const backup = file + '.' + randomUUID() + '.bak';
  fs.writeFileSync(backup, raw, {flag: 'wx', mode: 0o600});
  const temp = backup + '.tmp';
  fs.writeFileSync(temp, old.slice(0, i) + old.slice(j + end.length), {flag: 'wx', mode: 0o600});
  try {
    if (!fs.readFileSync(file).equals(raw)) throw Error('File changed. Review and retry.');
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, {force: true});
  }
  return {status: 'retired', file, backup};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  try {
    if (args.length && (args.length !== 1 || args[0] !== '--apply')) throw Error('Usage: node bin/retire-codex.mjs [--apply]');
    console.log(retire(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), args.length === 1));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {test} from 'node:test';
import {fileURLToPath, pathToFileURL} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mk = () => fs.mkdtempSync(path.join(os.tmpdir(), 'agent-jsonc-'));

test('loadJsonc resolves a parser from the reproducible repository dependency', async () => {
  const dir = mk();
  try {
    const {loadJsonc} = await import('./lib/jsonc.mjs');
    const jsonc = loadJsonc({configDir: dir});
    assert.deepEqual(jsonc.parse('{// comment\n"value": 1,}'), {value: 1});
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('loadJsonc names both remediation paths when no module resolves', async () => {
  const dir = mk();
  try {
    const sourceModule = path.join(root, 'bin', 'lib', 'jsonc.mjs');
    assert.ok(fs.existsSync(sourceModule), 'loadJsonc module must exist');
    const isolatedModule = path.join(dir, 'repo', 'bin', 'lib', 'jsonc.mjs');
    fs.mkdirSync(path.dirname(isolatedModule), {recursive: true});
    fs.copyFileSync(sourceModule, isolatedModule);
    const script = `import {loadJsonc} from ${JSON.stringify(pathToFileURL(isolatedModule).href)};\n` +
      'try { loadJsonc({configDir: process.env.OPENCODE_CONFIG_DIR}); }\n' +
      'catch (error) { console.error(error.message); process.exitCode = 1; }';
    const env = {...process.env, HOME: path.join(dir, 'home'), OPENCODE_CONFIG_DIR: path.join(dir, 'config')};
    delete env.NODE_PATH;
    const result = spawnSync(process.execPath, ['--input-type=module', '--eval', script], {encoding: 'utf8', env});
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /npm install/);
    assert.match(result.stderr, /installer/i);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const bin = new URL('./', import.meta.url);
for (const name of fs.readdirSync(bin)) {
  if (!name.endsWith('.mjs')) continue;
  const file = fileURLToPath(new URL(name, bin));
  const result = spawnSync(process.execPath, ['--check', file], {stdio: 'inherit'});
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = 1;
}

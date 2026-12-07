import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const bin = new URL('./', import.meta.url);
for (const dir of [bin, new URL('lib/', bin)]) {
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.mjs')) continue;
    const file = fileURLToPath(new URL(name, dir));
    const result = spawnSync(process.execPath, ['--check', file], {stdio: 'inherit'});
    if (result.error) throw result.error;
    if (result.status !== 0) process.exitCode = 1;
  }
}

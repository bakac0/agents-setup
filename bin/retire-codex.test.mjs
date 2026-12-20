import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import {retire} from './retire-codex.mjs';

test('retirement previews the known block and preserves surrounding instructions and original bytes', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-case-'));
  t.after(() => fs.rmSync(home, {recursive: true, force: true}));
  const file = path.join(home, 'AGENTS.md');
  const old = 'Personal\r\n<!-- agent-stack:begin -->\r\nDemo\r\npolicy\r\n<!-- agent-stack:end -->\r\nKeep.';
  const hash = createHash('sha256').update('Demo\npolicy').digest('hex');
  fs.writeFileSync(file, old);
  assert.equal(retire(home, false, hash).status, 'would-retire');
  assert.throws(() => retire(home, true), /different legacy block/);
  assert.equal(fs.readFileSync(file, 'utf8'), old);
  const result = retire(home, true, hash);
  assert.equal(fs.readFileSync(result.backup, 'utf8'), old);
  assert.equal(fs.readFileSync(file, 'utf8'), 'Personal\r\n\r\nKeep.');
  assert.equal(retire(home, true).status, 'absent');
  fs.writeFileSync(file, old + old);
  assert.throws(() => retire(home, true, hash), /Ambiguous/);
});

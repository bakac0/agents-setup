import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {test} from 'node:test';

test('skill defaults apply once, preserve explicit on, and dry-run writes nothing', async () => {
  const {applySkillPolicy} = await import('./lib/skill-policy.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-policy-'));
  try {
    applySkillPolicy({configDir: dir, dryRun: true});
    assert.deepEqual(fs.readdirSync(dir), []);
    const toggle = name => spawnSync(process.execPath, ['bin/skills-toggle.mjs', 'on', name, '--config-dir', dir], {encoding: 'utf8'});
    const on = toggle('subagent-driven-development');
    assert.equal(on.status, 0, on.stderr);
    applySkillPolicy({configDir: dir});
    const file = path.join(dir, 'skill-toggles.json');
    const first = fs.readFileSync(file, 'utf8');
    const state = JSON.parse(first);
    assert.deepEqual(state.disabled, ['implement-spec']);
    const permissions = JSON.parse(fs.readFileSync(path.join(dir, 'opencode.json'), 'utf8')).permissions;
    assert.deepEqual(permissions, [{action: 'skill', resource: 'implement-spec', effect: 'deny'}]);
    applySkillPolicy({configDir: dir});
    assert.equal(fs.readFileSync(file, 'utf8'), first);
    assert.equal(toggle('implement-spec').status, 0);
    applySkillPolicy({configDir: dir});
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).disabled, []);
  } finally {fs.rmSync(dir, {recursive: true, force: true});}
});

test('fresh policy disables both skills; legacy explicit-on state is untouched', async () => {
  const {applySkillPolicy} = await import('./lib/skill-policy.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-policy-fresh-'));
  try {
    applySkillPolicy({configDir: dir});
    const file = path.join(dir, 'skill-toggles.json');
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).disabled, ['implement-spec', 'subagent-driven-development']);
    fs.writeFileSync(file, '{"disabled":[]}\n');
    applySkillPolicy({configDir: dir});
    assert.equal(fs.readFileSync(file, 'utf8'), '{"disabled":[]}\n');
  } finally {fs.rmSync(dir, {recursive: true, force: true});}
});

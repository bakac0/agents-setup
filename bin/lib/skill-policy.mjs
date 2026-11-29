import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

export const DISABLED_BY_DEFAULT = ['subagent-driven-development', 'implement-spec'];

export function applySkillPolicy({configDir, dryRun = false}) {
  const file = path.join(configDir, 'skill-toggles.json');
  const state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {disabled: [], choices: {}};
  if (!Array.isArray(state.disabled) || state.disabled.some(name => typeof name !== 'string')) throw Error('Invalid skill-toggles.json disabled list');
  // Legacy files recorded only disabled names: absence may represent an explicit on.
  if (state.choices === undefined) return;
  if (!state.choices || typeof state.choices !== 'object' || Array.isArray(state.choices)) throw Error('Invalid skill-toggles.json choices');
  for (const name of DISABLED_BY_DEFAULT) {
    if (Object.hasOwn(state.choices, name) || state.disabled.includes(name)) continue;
    if (dryRun) {console.log(`DRY RUN: skill policy off ${name} (${file})`); continue;}
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('../skills-toggle.mjs', import.meta.url)), 'off', name, '--config-dir', configDir], {encoding: 'utf8'});
    if (result.status !== 0) throw Error(`Skill policy failed: ${result.stderr || result.error?.message || result.status}`);
    process.stdout.write(result.stdout);
  }
}

import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export function loadJsonc({configDir} = {}) {
  const configuredDir = configDir || process.env.OPENCODE_CONFIG_DIR;
  const candidates = [
    path.join(repoRoot, 'node_modules', 'jsonc-parser'),
    configuredDir && path.join(path.resolve(configuredDir), 'cli-packages', 'node_modules', 'jsonc-parser'),
    path.join(os.homedir(), '.config', 'opencode', 'cli-packages', 'node_modules', 'jsonc-parser'),
    'jsonc-parser',
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      return require(candidate);
    } catch (error) {
      if (error.code !== 'MODULE_NOT_FOUND') throw error;
    }
  }
  throw Error(`Cannot resolve jsonc-parser. Run npm install in ${repoRoot} or run the installer once to install it in OpenCode cli-packages.`);
}

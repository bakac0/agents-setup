#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {atomicWrite, deployConfig} from './deploy-config.mjs';
import {deployCodex, resolveCodexHome} from './deploy-codex.mjs';
import {syncSkills} from './install-skills.mjs';
import {resolveProfile} from './profile.mjs';
import {backupDir, normalizePlugins, recordPluginVersions, resolveConfigDir, setSerenaIdleTimeout, updateCliJson} from './lib/config.mjs';
import {readState, recordReproducibility, writeState} from './lib/state.mjs';
import {applySkillPolicy} from './lib/skill-policy.mjs';
import {capture, captureWindowsPowerShell, download as downloadFile, npmCommand, run as runProcess, runScript as runProcessScript, setStepName, which, windowsPowerShellFlags} from './lib/proc.mjs';

const state = {
  configDir: resolveConfigDir(),
  profile: null,
  hasOpenCode: false,
  codex: null,
  codexHome: resolveCodexHome(),
  uv: null,
  uvBootstrapScript: null,
  workDir: null,
  dryRun: false,
};
let profileFlag;

function run(command, args = [], options = {}) {
  if (state.dryRun) {
    console.log(`DRY RUN: ${[command, ...args].join(' ')}`);
    return true;
  }
  return runProcess(command, args, options);
}

function runScript(script, args = [], options = {}) {
  if (state.dryRun) {
    const windows = process.platform === 'win32';
    const command = windows ? 'powershell.exe' : options.posixShell || 'sh';
    const commandArgs = windows ? [...windowsPowerShellFlags, '-File', script, ...args] : [script, ...args];
    console.log(`DRY RUN: ${[command, ...commandArgs].join(' ')}`);
    return true;
  }
  return runProcessScript(script, args, options);
}

async function download(url, destination) {
  if (state.dryRun) {
    console.log(`DRY RUN: download ${url} -> ${destination}`);
    return;
  }
  return downloadFile(url, destination);
}

function opencodeListing(kind) {
  return capture('opencode', [kind, 'list']);
}

function ensureMcp(name, args, {update = false} = {}) {
  if (!update) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const present = new RegExp(`(^|[^a-z0-9_-])${escaped}([^a-z0-9_-]|$)`, 'i').test(opencodeListing('mcp'));
    if (present) {
      console.log(`Preserving existing MCP: ${name}`);
      return;
    }
  }
  run('opencode', ['mcp', 'add', name, '--global', ...args]);
}

function withoutOpenCode() {
  if (state.hasOpenCode) return false;
  console.log('Skipped: OpenCode is not installed.');
  return true;
}

function workDirectory() {
  if (state.dryRun) return path.join(os.tmpdir(), 'agent-install-dry-run');
  if (!state.workDir) state.workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-install-'));
  return state.workDir;
}

const uvFallback = () => path.join(os.homedir(), '.local', 'bin', process.platform === 'win32' ? 'uv.exe' : 'uv');
const findUv = () => which('uv') || which(uvFallback());

async function ensureUv() {
  if (state.uv) return state.uv;
  const installed = findUv();
  if (installed) return state.uv = installed;
  const windows = process.platform === 'win32';
  const script = path.join(workDirectory(), windows ? 'uv.ps1' : 'uv.sh');
  const prepared = state.uvBootstrapScript || (windows && !state.dryRun ? await preflightWindowsUv(script) : null);
  if (!prepared) await download(`https://astral.sh/uv/install.${windows ? 'ps1' : 'sh'}`, script);
  runScript(prepared || script);
  const uv = findUv() || (state.dryRun ? uvFallback() : null);
  if (!uv) throw Error('uv installation failed: executable not found.');
  return state.uv = uv;
}

function codexJson(args, env = process.env) {
  try {
    return JSON.parse(capture(state.codex, [...args, '--json'], {env, stdoutOnly: true}));
  } catch {
    throw Error(`Could not read Codex ${args.join(' ')} JSON output.`);
  }
}

export async function preflightWindowsUv(script) {
  const policy = captureWindowsPowerShell('Get-ExecutionPolicy');
  const blocked = reason => Error(`Cannot bootstrap required uv: ${reason}. Install uv from an approved source (WinGet ID: astral-sh.uv), then rerun.`);
  if (policy === 'Restricted') throw blocked('PowerShell execution policy Restricted blocks scripts');
  if (!['RemoteSigned', 'AllSigned'].includes(policy)) return null;

  await download('https://astral.sh/uv/install.ps1', script);
  const signature = captureWindowsPowerShell('(Get-AuthenticodeSignature -LiteralPath $env:AGENT_INSTALL_UV_SCRIPT).Status',
    {...process.env, AGENT_INSTALL_UV_SCRIPT: script});
  if (signature === 'NotSigned') throw blocked(`PowerShell execution policy ${policy} blocks the unsigned uv installer`);
  return script;
}

export function configurePonytail({configDir = state.configDir, dryRun = state.dryRun, openCode = true, codex = true} = {}) {
  const home = os.homedir();
  const file = path.join(home, '.config', 'ponytail', 'config.json');
  console.log(`Ponytail config: ${file}`);
  console.log(`Ponytail global active mode: ${path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'opencode', '.ponytail-active')} (shared by all agents and sessions)`);
  if (!fs.existsSync(file)) {
    if (dryRun) console.log(`DRY RUN: write ${file} {"defaultMode":"lite"}`);
    else {
      fs.mkdirSync(path.dirname(file), {recursive: true});
      try {fs.writeFileSync(file, '{"defaultMode":"lite"}\n', {flag: 'wx', mode: 0o600});}
      catch (error) {if (error.code !== 'EEXIST') throw error;}
    }
  }
  const roots = [...new Set([path.join(home, '.agents', 'skills'),
    ...(openCode ? [path.join(configDir, 'skills'), path.join(home, '.config', 'opencode', 'skills')] : []),
    ...(codex ? [path.join(resolveCodexHome(), 'skills')] : []),
  ])];
  const backup = path.join(backupDir(openCode ? configDir : resolveCodexHome()), 'skills');
  for (const [index, root] of roots.entries()) {
    const source = path.join(root, 'ponytail');
    try {fs.lstatSync(source);} catch (error) {if (error.code === 'ENOENT') continue; throw error;}
    const target = path.join(backup, String(index), 'ponytail');
    console.log(`${dryRun ? 'DRY RUN: move' : 'Moving'} ${source} -> ${target}`);
    if (!dryRun) {fs.mkdirSync(path.dirname(target), {recursive: true}); fs.renameSync(source, target);}
  }
}

export const allSteps = [
  {
    id: 'prerequisites',
    title: 'Check prerequisites',
    run() {
      for (const command of ['node', npmCommand(), 'git']) {
        if (!which(command)) throw Error(`Missing prerequisite: ${command}`);
      }
      const [major, minor] = process.versions.node.split('.').map(Number);
      if (major < 22 || major === 22 && minor < 20) throw Error('Node.js >=22.20.0 is required.');
      const npmPath = which(npmCommand());
      // WSL must not execute a Windows npm shim through /mnt/c.
      if (npmPath?.startsWith('/mnt/c/')) throw Error('Install Linux Node.js/npm inside WSL, not Windows npm/npx.');
    },
  },
  {
    id: 'profile',
    title: 'Resolve profile',
    run() {
      const openCode = which('opencode');
      const codexHasProfile = state.codex && fs.existsSync(path.join(state.codexHome, 'stack-profile'));
      const configDir = openCode && (!codexHasProfile || fs.existsSync(path.join(state.configDir, 'stack-profile')))
        ? state.configDir : state.codexHome;
      state.profile = resolveProfile({configDir, flag: profileFlag});
      console.log(`Profile: ${state.profile}; config: ${configDir}`);
    },
  },
  {
    id: 'opencode',
    title: 'Check OpenCode',
    async run() {
      state.hasOpenCode = Boolean(which('opencode'));
      if (!state.dryRun) syncSkills({
        configDir: state.hasOpenCode ? state.configDir : state.codexHome, profile: state.profile, action: 'preflight',
        agents: skillClients(),
      });
      if (!state.hasOpenCode) {
        console.log('OpenCode not found; skipping OpenCode configuration.');
        return;
      }
      if (!state.dryRun && process.platform === 'win32' && !findUv()) {
        state.uvBootstrapScript = await preflightWindowsUv(path.join(workDirectory(), 'uv.ps1'));
      }
      const version = capture('opencode', ['--version']);
      const match = /^(?:opencode\s+)?v?2\.(\d+)\.(\d+)\s*$/.exec(version);
      if (!match) throw Error(`Stable OpenCode >=2.2.5 and <3 required; found: ${version}`);
      const minor = Number(match[1]);
      const patch = Number(match[2]);
      if (minor < 2 || minor === 2 && patch < 5) throw Error('Serena idle lifecycle requires OpenCode >=2.2.5.');
      if (process.platform !== 'win32' && !which('curl')) throw Error('curl is required for OpenCode tools.');
      updateCliJson(state.configDir, {check: true});
    },
  },
  {
    id: 'playwright',
    title: 'Install Playwright CLI',
    optional: true,
    run() {
      run(npmCommand(), ['install', '-g', '@playwright/cli@latest']);
    },
  },
  {
    id: 'ast-grep',
    title: 'Install ast-grep',
    optional: true,
    run() {
      if (which('sg') || which('ast-grep')) {
        console.log('ast-grep skipped: sg or ast-grep is already present.');
        return;
      }
      run(npmCommand(), ['install', '-g', '@ast-grep/cli@0.51.3']);
    },
  },
  {
    id: 'modern-web-guidance',
    title: 'Install Modern Web Guidance',
    optional: true,
    run() {
      console.log('Modern Web Guidance skipped: its installer is interactive. Run manually: npx --yes modern-web-guidance install');
    },
  },
  {
    id: 'plugins',
    title: 'Install OpenCode plugins',
    run() {
      if (withoutOpenCode()) return;
      const cliPackages = path.join(state.configDir, 'cli-packages');
      const jsoncModule = path.join(cliPackages, 'node_modules', 'jsonc-parser');
      if (!fs.existsSync(jsoncModule)) {
        run(npmCommand(), ['install', '--prefix', cliPackages, '--no-save', '--package-lock=false', 'jsonc-parser@3.3.1']);
      }
      if (state.dryRun) console.log(`DRY RUN: normalizePlugins ${state.configDir}`);
      else normalizePlugins(state.configDir, jsoncModule);
    },
  },
  {
    id: 'ponytail',
    title: 'Configure Ponytail',
    run() {configurePonytail({openCode: state.hasOpenCode, codex: Boolean(state.codex)});},
  },
  {
    id: 'mcp-context7',
    title: 'Configure Context7 MCP',
    run() {
      if (withoutOpenCode()) return;
      ensureMcp('context7', ['--url', 'https://mcp.context7.com/mcp']);
    },
  },
  {
    id: 'status-line',
    title: 'Install status line',
    run() {
      if (withoutOpenCode()) return;
      run(npmCommand(), [
        'install', '--prefix', path.join(state.configDir, 'cli-packages'), '--no-save', '--package-lock=false',
        '@rashidrazak/opencode-status-line@latest', 'jsonc-parser@3.3.1',
      ]);
      if (state.dryRun) console.log(`DRY RUN: updateCliJson ${state.configDir}`);
      else updateCliJson(state.configDir);
    },
  },
  {
    id: 'agents',
    title: 'Deploy agents and configuration',
    run() {
      if (withoutOpenCode()) return;
      // The installer owns the managed agent set: adopt existing files and retire old roles, both backed up.
      console.log('Adopting existing agent files (backed up first) and removing retired agents (backed up).');
      deployConfig({configDir: state.configDir, profile: state.profile, dryRun: state.dryRun, adopt: true, pruneLegacy: true});
    },
  },
  {
    id: 'skills',
    title: 'Install and prune skills',
    run() {
      syncSkills({configDir: state.hasOpenCode ? state.configDir : state.codexHome, profile: state.profile,
        prune: true, dryRun: state.dryRun, agents: skillClients()});
      if (state.hasOpenCode) applySkillPolicy({configDir: state.configDir, dryRun: state.dryRun});
    },
  },
  {
    id: 'python-mcp',
    title: 'Install Serena MCP server',
    async run() {
      if (withoutOpenCode()) return;
      const uv = await ensureUv();
      const python = ['tool', 'run', '--isolated', '--python', '3.13'];
      // Isolated versioned caches leave running MCP environments and locked executables intact.
      run(uv, ['tool', 'run', '--isolated', '--refresh', '--python', '3.13', '--from', 'serena-agent@latest', 'serena', '--help']);
      ensureMcp('serena', ['--', uv, ...python, '--from', 'serena-agent@latest', 'serena', 'start-mcp-server',
        '--context', 'agent', '--project-from-cwd', '--open-web-dashboard', 'false'], {update: true});
      if (state.dryRun) console.log(`DRY RUN: setSerenaIdleTimeout ${state.configDir}`);
      else setSerenaIdleTimeout(state.configDir, path.join(state.configDir, 'cli-packages', 'node_modules', 'jsonc-parser'));
    },
  },
  {
    id: 'codex',
    title: 'Deploy Codex configuration and plugins',
    async run() {
      if (!state.codex) {
        console.log('Skipped: Codex is not installed.');
        return;
      }
      const hadCodexHome = fs.existsSync(state.codexHome);
      const existingMcp = hadCodexHome ? codexJson(['mcp', 'list']).map(server => server.name) : [];
      const uv = existingMcp.includes('serena') ? state.uv : await ensureUv();
      deployCodex({codexHome: state.codexHome, profile: state.profile, uv, existingMcp, dryRun: state.dryRun,
        validateConfig(config) {
          const validationHome = fs.mkdtempSync(path.join(workDirectory(), 'codex-config-'));
          atomicWrite(path.join(validationHome, 'config.toml'), config, 0o600);
          const servers = codexJson(['mcp', 'list'], {...process.env, CODEX_HOME: validationHome});
          if (!['context7', 'serena'].every(name => servers.some(server => server.name === name))) {
            throw Error('Codex did not read both MCP registrations from the proposed configuration.');
          }
        },
      });
      const {marketplaces} = state.dryRun && !hadCodexHome ? {marketplaces: []} : codexJson(['plugin', 'marketplace', 'list']);
      const marketplace = marketplaces.find(item => item.name === 'ponytail');
      if (!marketplace) run(state.codex, ['plugin', 'marketplace', 'add', 'DietrichGebert/ponytail']);
      else if (marketplace.marketplaceSource?.source !== 'https://github.com/DietrichGebert/ponytail.git') {
        throw Error('Existing Codex marketplace named ponytail has a different source.');
      }
      if (!marketplace || !codexJson(['plugin', 'list', '--marketplace', 'ponytail']).installed.some(plugin => plugin.pluginId === 'ponytail@ponytail')) {
        run(state.codex, ['plugin', 'add', 'ponytail@ponytail']);
      }
      console.log('In Codex, review the Ponytail lifecycle hooks in /hooks to activate them.');
    },
  },
  {
    id: 'plannotator',
    title: 'Install Plannotator',
    optional: true,
    async run() {
      if (withoutOpenCode()) return;
      const windows = process.platform === 'win32';
      const script = path.join(workDirectory(), windows ? 'plannotator.ps1' : 'plannotator.sh');
      const previousMinimal = process.env.PLANNOTATOR_MINIMAL;
      try {
        if (windows) {
          // PLANNOTATOR_MINIMAL also selects binary-only mode on installers with a $Minimal collision.
          process.env.PLANNOTATOR_MINIMAL = '1';
          await download('https://plannotator.ai/install.ps1', script);
          runScript(script, ['-Minimal', '-NonInteractive']);
        } else {
          await download('https://plannotator.ai/install.sh', script);
          runScript(script, ['--minimal'], {posixShell: 'bash'});
        }
      } finally {
        if (previousMinimal === undefined) delete process.env.PLANNOTATOR_MINIMAL;
        else process.env.PLANNOTATOR_MINIMAL = previousMinimal;
      }
    },
  },
  {
    id: 'rtk',
    title: 'Install RTK',
    optional: true,
    async run() {
      if (!state.codex) {
        console.log('Skipped: Codex is not installed.');
        return;
      }
      const windows = process.platform === 'win32';
      if (windows) {
        if (which('winget')) {
          // Explicit winget source avoids msstore; -1978335189 means no newer version is available.
          run('winget', ['install', '--id', 'rtk-ai.rtk', '--exact', '--source', 'winget',
            '--accept-source-agreements', '--accept-package-agreements', '--disable-interactivity'],
          {optional: true, allowedExitCodes: [-1978335189]});
        } else if (which('cargo')) {
          run('cargo', ['install', '--git', 'https://github.com/rtk-ai/rtk', 'rtk', '--locked']);
        } else {
          console.warn('WARNING: RTK skipped: winget and Cargo are unavailable; continuing.');
          return;
        }
      } else if (which('brew')) {
        let installed = true;
        try {capture('brew', ['list', 'rtk']);} catch {installed = false;}
        run('brew', [installed ? 'upgrade' : 'install', 'rtk']);
      } else if (which('cargo')) {
        run('cargo', ['install', '--git', 'https://github.com/rtk-ai/rtk', 'rtk', '--locked']);
      } else {
        const script = path.join(workDirectory(), 'rtk.sh');
        await download('https://raw.githubusercontent.com/rtk-ai/rtk/refs/heads/master/install.sh', script);
        runScript(script);
      }

      let rtk = which('rtk');
      if (windows && !rtk && process.env.LOCALAPPDATA) {
        // A fresh WinGet installation may not have refreshed PATH in this process.
        const candidate = path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', 'rtk.exe');
        if (fs.existsSync(candidate)) rtk = candidate;
      }
      if (!rtk && state.dryRun) rtk = windows ? 'rtk.exe' : 'rtk';
      if (!rtk) {
        console.warn('WARNING: RTK not found; restart the shell, then run rtk init --global --codex.');
        return;
      }
      run(rtk, ['init', '--global', '--codex']);
      run(rtk, ['init', '--show']);
    },
  },
  {
    id: 'finalize',
    title: 'Refresh and verify OpenCode',
    run() {
      if (withoutOpenCode()) return;
      // Activate configured plugins before updating the running background server.
      run('opencode', ['models']);
      run('opencode', ['plugin', 'update']);
      if (state.dryRun) console.log('DRY RUN: opencode plugin list; record resolved plugin versions');
      else {
        const list = opencodeListing('plugin');
        console.log(list);
        const recorded = recordPluginVersions(readState(state.configDir), list);
        writeState(state.configDir, recordReproducibility(recorded, {configDir: state.configDir}));
      }
      run('opencode', ['mcp', 'list']);
      console.log('Installed/updated. Context7 may request browser sign-in on its first lookup.');
      console.log('Verify translator/Ponytail activation on the actual OpenChamber/OpenCode server. Skills were synced and pruned; no Git project initialized.');
    },
  },
];

export const steps = allSteps.filter(step => !['rtk', 'modern-web-guidance'].includes(step.id));

export async function runSteps(definitions, {logger = console} = {}) {
  for (const [index, step] of definitions.entries()) {
    const current = index + 1;
    setStepName(step.title);
    logger.log(`\n[${current}/${definitions.length}] ${step.title}`);
    try {
      await step.run();
    } catch (error) {
      if (step.optional) {
        logger.warn(`WARNING: ${step.title}: ${error.message}; continuing.`);
        continue;
      }
      logger.error(`FAILED at [${current}/${definitions.length}] ${step.title}: ${error.message}`);
      return 1;
    }
  }
  return 0;
}

function printPlan(definitions = steps) {
  console.log('Installation plan:');
  definitions.forEach((step, index) => console.log(`  ${index + 1}. ${step.title}${step.id === 'ast-grep' ? ' (optional; skipped when sg or ast-grep is already present)' : ''}`));
}

function skillClients() {
  return [state.hasOpenCode ? 'opencode' : null, state.codex ? 'codex' : null].filter(Boolean);
}

function parseArgs(args) {
  const options = {dryRun: false, withRtk: false, withFrontendTools: false};
  for (let index = 0; index < args.length; index++) {
    if (args[index] === '--dry-run') {options.dryRun = true; continue;}
    if (args[index] === '--with-rtk') {options.withRtk = true; continue;}
    if (args[index] === '--with-frontend-tools') {options.withFrontendTools = true; continue;}
    if (args[index] === '--help' || args[index] === '-h') {options.help = true; continue;}
    if (args[index] === '--profile' && ['work', 'home'].includes(args[index + 1])) {
      options.profile = args[++index];
      continue;
    }
    throw Error('Usage: node bin/install.mjs [--profile work|home] [--dry-run] [--with-rtk] [--with-frontend-tools]');
  }
  return options;
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
    return;
  }
  const selectedSteps = allSteps.filter(step =>
    (step.id !== 'rtk' || options.withRtk) &&
    (step.id !== 'modern-web-guidance' || options.withFrontendTools));
  if (options.help) {
    console.log('Usage: node bin/install.mjs [--profile work|home] [--dry-run] [--with-rtk] [--with-frontend-tools]\n');
    printPlan(selectedSteps);
    if (!options.withFrontendTools) console.log('Modern Web Guidance skipped: frontend only; use --with-frontend-tools to install.');
    console.log('\n--help prints this dry plan only; no step is executed.');
    return;
  }
  const codex = which('codex');
  state.codex = codex && (/\.(cmd|bat)$/i.test(codex) ? path.basename(codex) : codex);
  if (!state.codex && !which('opencode')) {
    console.log('Neither Codex nor OpenCode is installed; nothing to configure.');
    return;
  }
  profileFlag = options.profile;
  state.dryRun = options.dryRun;
  printPlan(selectedSteps);
  if (!options.withFrontendTools) console.log('Modern Web Guidance skipped: frontend only; use --with-frontend-tools to install.');
  if (!options.withRtk) console.log('RTK skipped: its OpenCode V2 hook is unsupported; use --with-rtk for Codex.');
  try {
    process.exitCode = await runSteps(selectedSteps);
  } finally {
    if (state.workDir) {
      try {fs.rmSync(state.workDir, {recursive: true, force: true});}
      catch (error) {console.warn(`WARNING: Could not remove temporary directory: ${error.message}`);}
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {parseArgs, promisify} from 'node:util';
import {pathToFileURL} from 'node:url';

function isFile(file) {
  try { return fs.statSync(file).isFile(); }
  catch { return false; } // PATH may contain stale or inaccessible entries.
}

// The plugin runs inside Orca. Agent sessions can also supply an explicit launcher.
export function resolveCli(platform = process.platform, env = process.env, exists = isFile) {
  const override = env.ORCA_CLI_COMMAND?.trim();
  const paths = platform === 'win32' ? path.win32 : path.posix;
  const resources = env.ORCA_APP_RESOURCES_PATH;
  if (!override && resources && paths.isAbsolute(resources)) {
    const cli = platform === 'win32' ? 'orca.exe' : platform === 'linux' ? 'orca-ide' : 'orca';
    const bundled = paths.join(resources, 'bin', cli);
    if (exists(bundled)) return bundled;
  }
  // On Linux the executable called "orca" outside the app can be a screen reader.
  if (platform !== 'win32') return override || (platform === 'linux' ? 'orca-ide' : 'orca');

  const {join, dirname, isAbsolute} = path.win32;
  const native = file => {
    if (!exists(file)) return;
    if (path.win32.basename(file).toLowerCase() !== 'orca.exe') return file;
    // The desktop executable has the same name as the CLI on Windows.
    const bundled = join(dirname(file), 'resources', 'bin', 'orca.exe');
    if (exists(bundled)) return bundled;
    if (!exists(join(dirname(file), 'resources', 'app.asar'))) return file;
  };
  if (override && !/^orca(?:\.(?:exe|cmd))?$/i.test(override)) {
    if (!/[\\/]/.test(override)) return override;
    const file = native(override.replace(/([\\/])orca\.cmd$/i, '$1orca.exe'));
    if (file) return file;
    throw Error('Check ORCA_CLI_COMMAND. Point it to the installed resources\\bin\\orca.exe.');
  }

  const dirs = (env.PATH ?? env.Path ?? '').split(';').map(d => d.trim().replace(/^"(.*)"$/, '$1'));
  for (const dir of dirs.filter(isAbsolute)) {
    const file = native(join(dir, 'orca.exe'));
    if (file) return file;
  }
  const local = env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs');
  for (const dir of [local, env.ProgramFiles]) {
    if (!dir || !isAbsolute(dir)) continue;
    const file = join(dir, 'Orca', 'resources', 'bin', 'orca.exe');
    if (exists(file)) return file;
  }
  throw Error('Orca CLI not found. In Settings → General → Command line enable "orca in other terminals", ' +
    'then reopen PowerShell or set ORCA_CLI_COMMAND to the full path of resources\\bin\\orca.exe.');
}

export const builders = ['builder-simple', 'builder-medium', 'builder-hard'];

export function launchArgs({agent, model, effort}) {
  return ['--agent', agent, ...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : [])];
}

const execute = promisify(execFile);
const text = s => typeof s === 'string' && s.trim() && !s.includes('\0');
const fail = message => { throw Error(message); };
const keys = (value, names) => {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !names.includes(key))) fail('Expected only ' + names.join(', '));
};

function scope(paths) {
  if (!Array.isArray(paths)) fail('Declare paths for each worker');
  return paths.map(p => {
    if (!text(p) || p.split('/').some(s => !s || /^\.+$/.test(s) || /[. ]$/.test(s)) ||
        /[\\:*?"<>|\p{Cc}]/u.test(p)) fail('Use literal repo-relative files or directories: ' + p);
    return p.normalize('NFC').toLowerCase();
  });
}

export function prepare(stack, plan) {
  keys(plan, ['item', 'repo', 'base', 'run', 'mode', 'goal', 'checks', 'rubric', 'lanes']);
  const {item, repo, base, run, mode, goal, checks, rubric, lanes} = plan;
  if (!Number.isSafeInteger(item) || item < 1 || !text(repo) || !/^id:[\w.-]+$/.test(repo) ||
      !text(base) || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(base) ||
      (run !== undefined && (!text(run) || !/^[\w][\w.-]*$/.test(run)))) fail('Invalid Item, repo ID, full base SHA or Run');
  if (!text(goal) || !text(checks) || !['split', 'race'].includes(mode) ||
      !Array.isArray(lanes) || lanes.length < 2 || lanes.length > 3) fail('Specify goal, checks and 2–3 split or race workers');
  if (mode === 'race' && (lanes.length !== 2 || !text(rubric))) fail('Race needs two candidates and a rubric');
  const claims = [];
  const names = new Set();
  let writers = 0;
  return lanes.map(lane => {
    keys(lane, ['name', 'role', 'task', 'paths']);
    const {name, role, task, paths} = lane;
    if (!text(name) || !/^[a-z][a-z0-9-]{0,30}$/.test(name) || names.has(name) || !text(task)) {
      fail('Each worker needs a unique short lowercase name and a task');
    }
    names.add(name);
    const writer = builders.includes(role);
    const owned = scope(paths);
    if (!writer && !['tester', 'research'].includes(role)) fail('Invalid swarm role');
    if (writer !== (owned.length > 0) || (writer && ++writers > 2)) fail('Only 1–2 writers may declare writable paths');
    if (mode === 'race') {
      if (!writer || task !== lanes[0].task || JSON.stringify(paths) !== JSON.stringify(lanes[0].paths)) {
        fail('Race needs two builders with identical tasks and paths');
      }
    } else {
      for (const p of owned) {
        if (claims.some(q => q === p || p.startsWith(q + '/') || q.startsWith(p + '/'))) fail('Overlapping writer scopes: ' + p);
      }
      claims.push(...owned);
    }
    const route = stack.roles[role];
    if (!route?.model || !route.agent) fail('Swarm requires explicit worker models');
    if (['opencode', 'opencode2'].includes(route.agent)) fail('This client requires an existing worktree for model selection');
    const branchName = 'bot/' + role + '/' + name;
    const spec = [
      'Leaf worker. Never delegate, launch Orca workers or use native subagents.',
      'Read project instructions. No external actions, push, merge, or changes outside your worktree.',
      'Use Context7 only for public documentation and structural-search for syntax when useful.',
      'Use the owner’s evidence and file checks. Never initialize or change project memory. Never call start_session.',
      'For unchecked files in a memory-enabled project ask the owner before editing. Only if explicitly authorized,',
      'verify current_project(project=root) matches the supplied absolute primary root, then use read-only',
      'precheck_file(file_path=path, project=root) or precheck_files(file_paths=paths, project=root).',
      'On mismatch or error including "projectmem tool error:" stop memory calls. Never use a default or child root.',
      'Return findings, attempts, checks and gaps to the owner. Never change the Item.',
      'Check the initial HEAD equals ' + base + ' before working. Stop and report BLOCKED on mismatch.',
      writer ? 'Write only these paths: ' + JSON.stringify(paths) : 'Read-only. Leave all files unchanged.',
      'Create branch: git checkout -b ' + branchName + '. After each meaningful change run:',
      'git add <files> && git commit -m "<conventional message>" && git push origin ' + branchName,
      'so progress is visible in Git. Do not push secrets or unrelated changes.',
      'Role: ' + role, 'Goal: ' + goal, 'Assignment: ' + task, 'Verification: ' + checks,
      ...(mode === 'race' ? ['Selection rubric: ' + rubric, 'Return comparable measurements and evidence.'] : []),
      'Return PASS, ISSUES or BLOCKED with observed model if known, worktree, branch ' + branchName + ', base and head SHA,',
      'changed and untracked paths, commands, actual outcomes and gaps. Keep the report concise.',
    ].join('\n');
    const args = ['orchestration', 'worker-start', '--environment', 'local', '--item', String(item),
      ...(run ? ['--run', run] : []), '--repo', repo, '--worktree', 'new-child', '--branch', branchName,
      '--base-branch', base, '--task-title', name, ...launchArgs(route), '--json'];
    return {name, args, spec};
  });
}

// Claim this plan once. Keep raw Orca output for recovery, including on partial or ambiguous starts.
export async function launch(jobs, folder, cli, exec = execute) {
  const write = (file, data) => fs.writeFileSync(path.join(folder, file), data, {flag: 'wx', mode: 0o600});
  fs.mkdirSync(folder, {mode: 0o700});
  for (const job of jobs) write(job.name + '.md', job.spec);
  const results = await Promise.allSettled(jobs.map(async ({name, args}) => {
    const file = path.join(folder, name + '.md');
    let stdout, stderr, status = 0;
    try {
      ({stdout, stderr} = await exec(cli, [...args, '--spec-file', file],
        {windowsHide: true, timeout: 180000, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8'}));
    } catch (error) {
      status = error.code || error.signal || 'unknown';
      stdout = error.stdout ?? '';
      stderr = error.stderr ?? error.message;
    }
    write(name + '.out', stdout);
    write(name + '.err', stderr);
    write(name + '.status', String(status));
    let receipt;
    try { receipt = JSON.parse(stdout); } catch { /* Missing receipt is an unknown outcome. */ }
    const result = receipt?.result;
    // A zero exit can mean the agent is still starting. Re-sending would duplicate live work.
    let check = 'reconcile';
    if (status === 0 && receipt?.ok === true && text(result?.dispatchId) && text(result.taskId)) {
      if (result.state === 'ready' && !result.failedStage && !result.error) check = 'inspect-receipt';
      if (result.state === 'starting' || (result.state === 'outcome_unknown' &&
          (result.turnStart === 'unobserved' || result.stage === 'turn_start_unobserved'))) check = 'wait-no-resend';
    }
    return {name, status, check, receipt};
  }));
  return results.map((r, i) => r.status === 'fulfilled' ? r.value :
    {name: jobs[i].name, check: 'reconcile', error: r.reason.message});
}

const json = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));

export async function main(args) {
  const str = {type: 'string'};
  const {values, tokens} = parseArgs({args, tokens: true, options: {
    plan: str, start: {type: 'boolean'},
  }});
  if (!values.plan || new Set(tokens.map(t => t.name)).size !== tokens.length) {
    fail('node skills/swarm/scripts/swarm.mjs --plan FILE [--start]');
  }
  const plan = fs.realpathSync(values.plan);
  // The installer writes only this bot's five eligible routes next to the script.
  const routes = new URL('./routes.json', import.meta.url);
  if (!fs.existsSync(routes)) fail('Apply the TechLead role in WRK Team and run the installed copy from its bot folder');
  const stack = json(routes);
  const definition = json(plan);
  const jobs = prepare(stack, definition);
  if (values.start && /^0+$/.test(definition.base)) fail('Replace the preview base with a verified local commit');
  if (!values.start) return console.log(JSON.stringify(jobs, null, 2));
  const folder = plan + '.receipts';
  if (fs.existsSync(folder)) fail('Plan already attempted. Inspect receipts and worker-list before any recovery.');
  const results = await launch(jobs, folder, resolveCli());
  console.log(JSON.stringify({folder, results}, null, 2));
  if (results.some(r => r.check === 'reconcile')) fail('Check worker-list and each receipt. Never replay the whole wave.');
}

// Node resolves linked entry points before loading the module. Keep a fallback for older Node.
if (import.meta.main ?? (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}

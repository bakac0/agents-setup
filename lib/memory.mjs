import fs from 'node:fs';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const stat = file => fs.lstatSync(file, {throwIfNoEntry: false});
const ordinary = entry => entry?.isFile() && entry.nlink === 1;
const same = (left, right) => path.relative(left, right) === '';
const hooks = ['pre-commit', 'post-commit', 'post-merge'];
const pluginRoot = path.resolve(import.meta.dirname, '..');

// Resolve before changing directories. In particular, never search the selected
// checkout for uvx.exe on Windows or run uvx to populate a status card.
function executable(name, env) {
  for (const dir of (env.PATH || '').split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    const file = path.join(dir, process.platform === 'win32' ? name + '.exe' : name);
    try {
      fs.accessSync(file, fs.constants.X_OK);
      if (fs.statSync(file).isFile()) return file;
    } catch { /* Continue down PATH. */ }
  }
  return null;
}

// Neither the Orca session nor bot credentials belong in the tool environment.
function environment(home, env) {
  const child = {HOME: home, USERPROFILE: home, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0',
    UV_NO_CONFIG: '1', UV_NO_ENV_FILE: '1', PYTHONNOUSERSITE: '1', PYTHONSAFEPATH: '1'};
  for (const key of ['PATH', 'SystemRoot', 'APPDATA', 'LOCALAPPDATA', 'TMP', 'TEMP', 'TMPDIR', 'LANG', 'LC_ALL',
    'SSL_CERT_FILE', 'SSL_CERT_DIR', 'XDG_CACHE_HOME', 'XDG_CONFIG_HOME', 'UV_CACHE_DIR', 'UV_OFFLINE']) {
    if (env[key]) child[key] = env[key];
  }
  return child;
}

function local(repo) {
  // --environment local still lists SSH and runtime-owned registrations.
  return repo && typeof repo.id === 'string' && repo.id.trim() && typeof repo.path === 'string' &&
    path.isAbsolute(repo.path) && !/^[\\/]{2}|[\x00-\x1f]/.test(repo.path) &&
    (repo.kind == null || repo.kind === 'git') && repo.connectionId == null &&
    (repo.executionHostId == null || repo.executionHostId === 'local') && !repo.orcadRetained;
}

function primary(dir, home, root) {
  if (dir !== path.resolve(dir) || dir === path.dirname(dir) || same(dir, home) ||
      !same(dir, fs.realpathSync.native(dir))) return false;
  for (let parent = dir; parent !== path.dirname(parent); parent = path.dirname(parent)) {
    if (same(parent, pluginRoot) || same(parent, path.join(root, 'bots')) ||
        same(parent, path.join(home, '.orca', 'bots')) || /^(agents-setup|\.git|\.projectmem)$/i.test(path.basename(parent)) ||
        (parent !== dir && stat(path.join(parent, '.git'))?.isFile()) ||
        stat(path.join(parent, 'bot.json')) || (stat(path.join(parent, 'orca-plugin.json')) &&
        stat(path.join(parent, 'bots', 'TechLead', 'SOUL.md')))) return false;
  }
  // A linked worktree has a .git file. Never follow it to the common directory.
  const git = path.join(dir, '.git');
  return stat(git)?.isDirectory() && !stat(path.join(git, 'commondir')) &&
    ordinary(stat(path.join(git, 'HEAD'))) && ordinary(stat(path.join(git, 'config')));
}

// Even --no-global registers the project by path under the user's home.
function registrySafe(home) {
  const folder = path.join(home, '.projectmem');
  if (!stat(folder)) return true;
  return stat(folder).isDirectory() && ['projects.json', 'projects.meta.json', 'projects.json.bak'].every(name => {
    const entry = stat(path.join(folder, name));
    return !entry || ordinary(entry);
  });
}

function inspect(repo, home, root, hooksPath) {
  const {id, displayName, path: dir} = repo;
  if (!primary(dir, home, root)) return null;
  const row = {id, name: typeof displayName === 'string' && displayName || path.basename(dir),
    path: dir, status: 'blocked', issue: null, canHooks: false};
  const memory = path.join(dir, '.projectmem');
  const existing = stat(memory);
  if (existing) {
    if (!existing.isDirectory() || !ordinary(stat(path.join(memory, 'config.toml')))) {
      return {...row, issue: 'Проверь существующую .projectmem и config.toml.'};
    }
    return {...row, status: 'initialized'};
  }
  const ignore = stat(path.join(dir, '.gitignore'));
  if (ignore && !ordinary(ignore)) return {...row, issue: 'Проверь .gitignore. Нужен обычный файл без ссылок.'};
  if (!registrySafe(home)) return {...row, issue: 'Проверь ссылки в реестре ~/.projectmem.'};
  const folder = path.join(dir, '.git', 'hooks');
  const canHooks = same(folder, hooksPath) && stat(folder)?.isDirectory() &&
    hooks.every(name => !stat(path.join(folder, name)));
  return {...row, status: 'ready', canHooks: !!canHooks};
}

function registrations(servers) {
  const mcp = {}, pluginMcp = {};
  for (const name of ['projectmem', 'context7']) {
    // Orca keeps existing entries and suffixes conflicting plugin names with -2, -3, ...
    const match = new RegExp('^' + name + '(?:-(?:[2-9]|[1-9][0-9]+))?$');
    const plugin = servers?.find(s => /^(?:bakac0|local)\.wrk-team$/.test(s?.pluginKey) && match.test(s.name));
    pluginMcp[name] = plugin?.name ?? null;
    mcp[name] = servers ? !!plugin || servers.some(s => s?.name === name) : null;
  }
  return {mcp, pluginMcp};
}

export function memoryHandlers({call, home, root, env = process.env, run = promisify(execFile)}) {
  const child = environment(home, env);
  async function inventory(type, field, signal) {
    signal?.throwIfAborted();
    try {
      const result = await call([type, 'list'], signal);
      if (Array.isArray(result?.[field])) return result[field];
    } catch { /* CLI diagnostics can contain unrelated project or session data. */ }
    return null;
  }

  async function roster(signal) {
    const list = await inventory('repo', 'repos', signal);
    if (!list) return null;
    const byId = new Map();
    for (const repo of list) {
      if (repo?.id) byId.set(repo.id, byId.has(repo.id) || !local(repo) ? null : repo);
    }
    return [...byId.values()].filter(Boolean);
  }

  async function project(repo, git, signal) {
    try {
      const dir = repo.path;
      if (!primary(dir, home, root)) return null;
      const args = ['-C', dir, 'rev-parse', '--show-toplevel', '--absolute-git-dir', '--git-common-dir', '--git-path', 'hooks'];
      const {stdout} = await run(git, args, {env: child, signal, timeout: 5000, windowsHide: true});
      const [top, gitDir, common, hooksPath] = stdout.split(/\r?\n/);
      if (!same(top, dir) || !same(gitDir, path.join(dir, '.git')) || !same(path.resolve(dir, common), gitDir)) return null;
      return inspect(repo, home, root, path.resolve(dir, hooksPath));
    } catch { return null; } // A stale or inaccessible registration cannot be initialized.
  }

  let busy = false;
  return {
    'memory.status': async (_, {signal} = {}) => {
      const [list, servers] = await Promise.all([roster(signal), inventory('mcp', 'servers', signal)]);
      const git = executable('git', child);
      const repos = [];
      for (let i = 0; git && i < list?.length; i += 4) {
        signal?.throwIfAborted();
        const batch = await Promise.all(list.slice(i, i + 4).map(repo => project(repo, git, signal)));
        repos.push(...batch.filter(Boolean));
      }
      signal?.throwIfAborted();
      return {repos, uvx: !!executable('uvx', child), ...registrations(servers),
        mcpError: servers ? null : 'Не удалось прочитать список MCP в Orca.',
        repoError: !list ? 'Не удалось прочитать список проектов в Orca.' :
          !git ? 'Для проверки проектов нужен Git в PATH Orca.' : null};
    },
    'memory.init': async (params, {signal} = {}) => {
      const {id, path: dir, hooks: installHooks = false} = params || {};
      if (busy) throw Error('Инициализация ProjectMem уже идёт.');
      if (!id || !dir || typeof installHooks !== 'boolean') throw Error('Проверь выбор проекта и хуков.');
      busy = true;
      try {
        const list = await roster(signal);
        signal?.throwIfAborted();
        const repo = list?.find(r => r.id === id && r.path === dir);
        const git = executable('git', child);
        const row = repo && git && await project(repo, git, signal);
        signal?.throwIfAborted();
        if (row?.status !== 'ready' || (installHooks && !row.canHooks)) {
          throw Error('Проект или хуки недоступны для инициализации. Обнови список и проверь путь.');
        }
        const uvx = executable('uvx', child);
        if (!uvx) throw Error('Установи uv и проверь доступность uvx в Orca.');
        const args = ['--from', 'projectmem==0.3.7', 'pjm', 'init', ...(installHooks ? [] : ['--no-hooks']),
          '--no-global', '--no-watch', '--no-backfill', '--no-claude-md', '--no-mcp-config', '--no-structure',
          '--no-stack-detect'];
        try {
          await run(uvx, args, {cwd: dir, env: child, signal, timeout: 90000, windowsHide: true});
          if (!stat(path.join(dir, '.projectmem'))?.isDirectory() ||
              !ordinary(stat(path.join(dir, '.projectmem', 'config.toml'))) ||
              (installHooks && !hooks.every(name => ordinary(stat(path.join(dir, '.git', 'hooks', name)))))) {
            throw Error();
          }
        } catch {
          signal?.throwIfAborted();
          throw Error('Не удалось подтвердить установку ProjectMem. Проверь uvx, .projectmem и изменения в Git.');
        }
        return {id, path: dir, status: 'initialized', hooks: installHooks};
      } finally { busy = false; }
    },
  };
}

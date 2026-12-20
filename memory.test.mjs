import assert from 'node:assert/strict';
import {execFile, execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {promisify} from 'node:util';
import {memoryHandlers} from './lib/memory.mjs';

function fixture(t) {
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'orca memory ')));
  t.after(() => fs.rmSync(home, {recursive: true, force: true}));
  const root = path.join(home, '.orca-test');
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  const uvx = path.join(bin, process.platform === 'win32' ? 'uvx.exe' : 'uvx');
  fs.writeFileSync(uvx, '', {mode: 0o700});
  const repos = [], servers = [], calls = [], installs = [];
  function add(name) {
    const dir = path.join(home, name);
    execFileSync('git', ['init', '-q', '--template=', dir]);
    fs.mkdirSync(path.join(dir, '.git', 'hooks'), {recursive: true});
    const repo = {id: 'repo-' + repos.length, displayName: name, path: dir};
    repos.push(repo);
    return repo;
  }
  const options = {home, root, env: {...process.env, PATH: bin + path.delimiter + process.env.PATH,
    API_TOKEN: 'sentinel', PROJECTMEM_ROOT: '/unrelated', GIT_DIR: '/unrelated'},
  call(args) {
    calls.push(args);
    return args[0] === 'repo' ? {repos} : {servers};
  },
  async run(exe, args, options) {
    if (args[0] === '-C') return promisify(execFile)(exe, args, options);
    assert.equal(exe, uvx);
    installs.push({args, options});
    const memory = path.join(options.cwd, '.projectmem');
    fs.mkdirSync(memory);
    fs.writeFileSync(path.join(memory, 'config.toml'), '');
    if (!args.includes('--no-hooks')) {
      for (const hook of ['pre-commit', 'post-merge', 'post-commit']) {
        fs.writeFileSync(path.join(options.cwd, '.git', 'hooks', hook), '');
      }
    }
  }};
  const {'memory.status': status, 'memory.init': init} = memoryHandlers(options);
  return {home, root, options, status, init, add, repos, servers, calls, installs};
}

test('only registered local primary checkouts appear, status never starts ProjectMem', async t => {
  const f = fixture(t);
  const project = f.add('Проект');
  Object.assign(project, {kind: 'git', executionHostId: 'local', connectionId: null, ghAccount: 'sentinel'});
  const extra = f.add('remote');
  Object.assign(extra, {connectionId: 'ssh:1'});
  for (const flags of [{executionHostId: 'runtime:s'}, {kind: 'folder'}, {orcadRetained: {}},
    {executionHostId: 'ssh:s'}, {path: '.'}]) {
    f.repos.push({...project, id: 'hidden-' + f.repos.length, ...flags});
  }
  f.add('agents-setup');
  f.add(path.join('.orca-test', 'bots', 'TechLead'));
  f.add(path.join('.orca', 'bots', 'Research'));
  const worktree = path.join(f.home, 'linked');
  fs.mkdirSync(worktree);
  fs.writeFileSync(path.join(worktree, '.git'), 'gitdir: ' + path.join(project.path, '.git', 'worktrees', 'linked'));
  f.repos.push({id: 'worktree', path: worktree});
  f.servers.push({name: 'other', detail: 'sentinel'}, {name: 'projectmem-2', pluginKey: 'bakac0.wrk-team'},
    {name: 'context7', pluginKey: null}, {name: 'context7-2', pluginKey: 'other.plugin'});
  const view = await f.status();
  assert.deepEqual(view.repos, [{id: project.id, path: project.path, name: 'Проект',
    status: 'ready', issue: null, canHooks: true}]);
  assert.deepEqual(view.mcp, {projectmem: true, context7: true});
  assert.deepEqual(view.pluginMcp, {projectmem: 'projectmem-2', context7: null});
  assert.equal(view.uvx, true);
  assert.deepEqual(f.calls, [['repo', 'list'], ['mcp', 'list']]);
  assert.doesNotMatch(JSON.stringify(view), /sentinel/);
  assert.deepEqual(f.installs, []);
  assert.deepEqual(fs.readdirSync(project.path), ['.git']);
  assert.equal(fs.existsSync(path.join(f.home, '.projectmem')), false);
  for (const repo of f.repos.slice(1)) await assert.rejects(f.init(repo));
});

test('recheck ID, path, host and hooks on every request, run only a pinned, bounded init', async t => {
  const f = fixture(t);
  const a = f.add('first'), b = f.add('second');
  const picked = (await f.status()).repos[0];
  await assert.rejects(f.init({...picked, path: b.path}));
  a.executionHostId = 'runtime:changed';
  await assert.rejects(f.init(picked));
  delete a.executionHostId;
  f.repos.push({...a});
  await assert.rejects(f.init(picked));
  f.repos.pop();
  await assert.rejects(f.init({...picked, hooks: 'false'}));
  const hook = path.join(a.path, '.git', 'hooks', 'post-commit');
  fs.writeFileSync(hook, 'custom');
  await assert.rejects(f.init({...picked, hooks: true}));
  assert.equal((await f.status()).repos[0].canHooks, false);
  assert.equal(f.installs.length, 0);
  const pending = f.init(picked);
  await assert.rejects(f.init(b), /уже идёт/);
  assert.deepEqual(await pending, {id: a.id, path: a.path, hooks: false, status: 'initialized'});
  const [{args, options}] = f.installs;
  assert.equal(options.cwd, a.path);
  assert.deepEqual(args, ['--from', 'projectmem==0.3.7', 'pjm', 'init', '--no-hooks', '--no-global',
    '--no-watch', '--no-backfill', '--no-claude-md', '--no-mcp-config', '--no-structure', '--no-stack-detect']);
  assert.equal(options.env.HOME, f.home);
  for (const key of ['API_TOKEN', 'GIT_DIR', 'PROJECTMEM_ROOT']) assert.equal(key in options.env, false);
  assert.equal(fs.readFileSync(hook, 'utf8'), 'custom');
  assert.equal(fs.existsSync(path.join(b.path, '.projectmem')), false);
  assert.equal((await f.status()).repos[0].status, 'initialized');
  await assert.rejects(f.init(picked));
  await f.init({...b, hooks: true});
  assert.equal(f.installs[1].args.includes('--no-hooks'), false);
  assert.equal(f.installs.length, 2);
});

test('reject links, pre-existing memory and nonstandard hook locations', async t => {
  const f = fixture(t);
  const project = f.add('web');
  const other = f.add('target');
  const link = path.join(f.home, 'link');
  fs.symlinkSync(other.path, link, 'junction');
  const alias = {id: 'alias', path: link};
  f.repos.push(alias);
  await assert.rejects(f.init(alias));
  const memory = path.join(project.path, '.projectmem');
  fs.symlinkSync(other.path, memory, 'junction');
  assert.equal((await f.status()).repos[0].status, 'blocked');
  await assert.rejects(f.init(project));
  fs.unlinkSync(memory);
  fs.mkdirSync(memory);
  await assert.rejects(f.init(project));
  fs.rmdirSync(memory);
  const ignore = path.join(project.path, '.gitignore');
  const outside = path.join(f.home, 'outside');
  fs.writeFileSync(outside, 'untouched');
  fs.linkSync(outside, ignore);
  await assert.rejects(f.init(project));
  fs.unlinkSync(ignore);
  execFileSync('git', ['-C', project.path, 'config', 'core.hooksPath', '.husky']);
  assert.equal((await f.status()).repos[0].canHooks, false);
  await assert.rejects(f.init({...project, hooks: true}));
  fs.symlinkSync(other.path, path.join(f.home, '.projectmem'), 'junction');
  await assert.rejects(f.init(project));
  assert.equal(fs.readFileSync(outside, 'utf8'), 'untouched');
  assert.deepEqual(f.installs, []);
});

test('errors and cancellation are isolated, command output stays private', async t => {
  const f = fixture(t);
  const repo = f.add('test');
  const fail = () => { throw Error('sentinel'); };
  const broken = memoryHandlers({...f.options, call: args => args[0] === 'mcp' ? fail() : {repos: [repo]},
    run: (...args) => args[1][0] === '-C' ? f.options.run(...args) : fail()});
  const view = await broken['memory.status']();
  assert.equal(view.repos[0].status, 'ready');
  assert.equal(view.mcp.context7, null);
  assert.doesNotMatch(view.mcpError, /sentinel/);
  await assert.rejects(broken['memory.init'](repo), e => !e.message.includes('sentinel'));
  const unavailable = memoryHandlers({...f.options, env: {}, call: args => args[0] === 'repo' ? fail() : {servers: []}});
  const status = await unavailable['memory.status']();
  assert.equal(status.uvx, false);
  assert.equal(status.mcp.projectmem, false);
  assert.doesNotMatch(status.repoError, /sentinel/);
  await assert.rejects(f.init(repo, {signal: AbortSignal.abort()}), {name: 'AbortError'});
  assert.deepEqual(f.installs, []);
});

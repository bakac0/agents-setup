import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {profile, team, launchArgs, resolveCli} from './lib/team.mjs';
import {botFolders, planSync, globalSkills, installSkills, exportRole} from './lib/sync.mjs';
import {activity} from './lib/activity.mjs';
import {memoryHandlers} from './lib/memory.mjs';
import {fillNewBot} from './lib/windows.mjs';

// Match Orca's profile-state-root. Never fall back to a different profile
// just because the current one has no bots.
export function stateRoot(home, env = process.env, platform = process.platform) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const normal = p.join(home, '.orca');
  const user = env.ORCA_USER_DATA_PATH;
  if (!user) return normal;
  if (!p.isAbsolute(user)) throw Error('Invalid ORCA_USER_DATA_PATH');
  const app = platform === 'win32' ? env.APPDATA || p.join(home, 'AppData', 'Roaming') :
    platform === 'darwin' ? p.join(home, 'Library', 'Application Support') : env.XDG_CONFIG_HOME || p.join(home, '.config');
  const standard = [normal, p.join(app, 'Orca'), p.join(app, 'orca-dev')];
  if (env.XDG_DATA_HOME) standard.push(p.join(env.XDG_DATA_HOME, 'Orca'));
  const same = (a, b) => p.resolve(a).toLowerCase() === p.resolve(b).toLowerCase();
  return standard.some(dir => same(user, dir)) ||
    (same(p.dirname(user), home) && /^\.orca-[a-f0-9]{8}$/i.test(p.basename(user))) ? normal : user;
}

async function cli(args, signal) {
  const exe = resolveCli(process.platform, {
    ...process.env, ORCA_APP_RESOURCES_PATH: process.env.ORCA_APP_RESOURCES_PATH || process.resourcesPath,
  });
  const result = await promisify(execFile)(exe, [...args, '--environment', 'local', '--json'],
    {timeout: 14000, maxBuffer: 8 * 1024 * 1024, windowsHide: true, signal})
    .catch(error => ({stdout: error.stdout, failed: true}));
  let response;
  try { response = JSON.parse(result.stdout); } catch { /* No usable response from the host. */ }
  // The offline skills installer has a different CLI contract from RPC commands.
  if (args[0] === 'skills' && !result.failed && response?.executed && response.summary?.ok) return response.result;
  if (result.failed || !response?.ok || !response.result) {
    // CLI diagnostics may contain account data or absolute paths.
    signal?.throwIfAborted();
    if (args[0] === 'bot' && args[1] === 'set') throw Error('Orca отклонила настройку. Проверь клиента и ID модели бота.');
    if (args[0] === 'skills') throw Error('Не удалось установить общие скиллы. Проверь Orca CLI и доступ к ~/.agents/skills.');
    throw Error('Нет связи с локальной Orca. Проверь CLI и обнови панель.');
  }
  return response.result;
}

function offers(missing) {
  if (!missing.length) return '';
  return [
    'Проверь список локальных ботов. Покажи мне карточки создания только для недостающих ботов.',
    'Выполни команды по одной через CLI текущей Orca. Сохрани имена, purpose и модели без изменений.',
    'Не добавляй шаблоны, доступы или другие параметры. Проверь offered в каждом результате.',
    ...missing.map(({name, purpose, route}) => 'orca bot create --offer --name ' + name +
      ' --purpose "' + purpose + '" ' + launchArgs(route).join(' ') + ' --json'),
  ].join('\n');
}

export function handlers({home = os.homedir(), root = stateRoot(home), call = cli} = {}) {
  const botsRoot = path.join(root, 'bots');
  const stat = file => fs.lstatSync(file, {throwIfNoEntry: false});

  async function inspect(selected, signal) {
    let roster, warning = null;
    try {
      const {bots} = await call(['bot', 'list'], signal);
      if (!Array.isArray(bots)) throw Error('Orca не вернула список ботов.');
      roster = bots.filter(b => !b.server);
    } catch (error) {
      // Deleted bots can leave folders behind. Never auto-select in this mode.
      warning = error.message || 'Не удалось прочитать список ботов.';
      roster = botFolders(botsRoot);
    }
    const name = selected ?? (roster.some(b => b.name === 'TechLead' && b.agent === 'pi') ? 'work' : 'home');
    if (!['home', 'work'].includes(name)) throw Error('Select home or work');
    const folder = path.join(root, 'agents-setup-orca');
    const file = path.join(folder, name + '.local.json');
    if ([root, folder].some(dir => stat(dir) && !stat(dir).isDirectory()) || (stat(file) && !stat(file).isFile())) {
      throw Error('Проверь каталог настроек ' + folder);
    }
    const extra = stat(file) ? JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) : {};
    const config = profile(name, extra);
    const jobs = new Map(), missing = [];
    const bots = team(config).map(bot => {
      const {name, route, skills} = bot;
      const row = {name, route, skills};
      const found = roster.filter(b => b.name?.toLowerCase() === name.toLowerCase());
      if (!found.length) {
        missing.push(bot);
        return {...row, status: 'missing'};
      }
      try {
        const [record] = found;
        const {id, agent} = record;
        if (found.length !== 1 || record.name !== name || typeof id !== 'string' || !id || id.startsWith('-')) {
          throw Error('Проверь регистр имени и дубликаты в Bots.');
        }
        if (agent !== route.agent) throw Error('Клиент бота ' + agent + '. Проверь выбранный профиль.');
        const job = planSync({...bot, botsRoot, id});
        jobs.set(name, {id, route, ...job});
        const status = job.review ? 'edited' : job.changed ? 'ready' : 'installed';
        return {...row, id, folder: warning ? record.folder : null, status, review: job.review};
      } catch (error) {
        return {...row, status: 'blocked', issue: error.message};
      }
    });
    return {jobs, view: {
      profile: name, bots, hasLocalBot: roster.length > 0, prompt: offers(missing), warning,
      windows: process.platform === 'win32',
    }};
  }

  let busy = false;
  return {
    ...memoryHandlers({home, root, call}),
    'activity.list': (_, {signal} = {}) => activity(call, signal),
    'skill.status': () => globalSkills(home),
    'skill.install': ({names}, {signal} = {}) => installSkills(home, names, call, signal),
    'team.status': async (params, {signal} = {}) => (await inspect(params?.profile, signal)).view,
    'team.export': ({profile: key, name}) => {
      // Only package the public role definition. Never resolve local overrides here.
      const role = team(profile(key)).find(bot => bot.name === name);
      if (!role) throw Error('Нет такой роли в профиле.');
      return {folder: exportRole(root, role)};
    },
    'team.fill': async ({profile, name}, {signal} = {}) => {
      if (process.platform !== 'win32') throw Error('Автозаполнение доступно в Windows.');
      if (busy) throw Error('Установка уже идёт.');
      busy = true;
      try {
        const {view} = await inspect(profile, signal);
        if (view.warning || !view.bots.some(bot => bot.name === name && bot.status === 'missing')) {
          throw Error('Проверь список ботов перед созданием.');
        }
        return await fillNewBot({name, call, signal});
      } finally { busy = false; }
    },
    'team.apply': async ({profile, bots, manual, models}, {signal} = {}) => {
      if (busy) throw Error('Установка уже идёт.');
      if (!['home', 'work'].includes(profile) || !Array.isArray(bots) || !bots.length ||
          new Set(bots.map(b => b.name)).size !== bots.length || typeof models !== 'boolean') {
        throw Error('Проверь выбранных ботов.');
      }
      busy = true;
      try {
        const {jobs, view} = await inspect(profile, signal);
        if (manual !== Boolean(view.warning) || (manual && models) ||
            bots.some(b => !jobs.has(b.name) || jobs.get(b.name).id !== b.id ||
              jobs.get(b.name).review !== (b.replace ?? null))) {
          throw Error('Список ботов или доступ изменился. Обнови панель и проверь выбор.');
        }
        const results = [];
        for (const {name} of bots) {
          signal?.throwIfAborted();
          const job = jobs.get(name);
          try {
            if (models) {
              const args = launchArgs(job.route);
              if (!job.route.effort) args.push('--effort', 'default');
              const {bot} = await call(['bot', 'set', '--bot', job.id, ...args], signal);
              if (bot?.id !== job.id || bot.agent !== job.route.agent || bot.launch?.model !== job.route.model ||
                  (bot.launch.options?.effort ?? undefined) !== job.route.effort) {
                throw Error('Orca не подтвердила модель. Проверь настройки бота.');
              }
            }
            job.apply();
            results.push({name, ok: true});
          } catch (error) {
            results.push({name, ok: false, issue: error.message});
          }
        }
        return results;
      } finally { busy = false; }
    },
  };
}

export default function activate(orca) {
  for (const [name, handle] of Object.entries(handlers())) orca.panels.handle(name, handle);
}

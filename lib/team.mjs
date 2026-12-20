import fs from 'node:fs';
import {fileURLToPath} from 'node:url';

// On Linux the executable called "orca" outside the app can be a screen reader.
export const cli = process.env.ORCA_CLI_COMMAND ||
  ({linux: 'orca-ide', win32: 'orca.exe'}[process.platform] ?? 'orca');
export const builders = ['builder-simple', 'builder-medium', 'builder-hard'];
const workers = {
  TechLead: [...builders, 'tester', 'research', 'vision'],
  Product: [], Research: ['research', 'vision'],
  Reviewer: ['reviewer', 'reviewer-independent', 'tester'],
  Architect: ['research'], Ops: [],
};
const json = url => JSON.parse(fs.readFileSync(url, 'utf8').replace(/^\uFEFF/, ''));

export function launchArgs({agent, model, effort}) {
  return ['--agent', agent, '--model', model, ...(effort ? ['--effort', effort] : [])];
}

function fields(data, keys) {
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      Object.keys(data).some(k => !keys.includes(k))) throw Error('Expected only ' + keys.join(', '));
}

export function profile(name, overrides) {
  if (!['home', 'work'].includes(name)) throw Error('Select home or work');
  const source = json(new URL('../profiles/' + name + '.json', import.meta.url));
  const local = new URL('../profiles/' + name + '.local.json', import.meta.url);
  const extra = overrides === undefined ? (fs.existsSync(local) ? json(local) : {}) : overrides;
  fields(extra, ['profile', 'bots', 'roles', 'targets']);
  if (source.profile !== name || (Object.keys(extra).length && extra.profile !== name)) throw Error('Profile mismatch');
  function routes(group, keys) {
    fields(source[group], keys);
    if (group in extra) fields(extra[group], keys);
    const resolved = {...source[group], ...extra[group]};
    for (const key of keys) {
      const entry = resolved[key];
      fields(entry, ['agent', 'model', 'effort']);
      const {agent, model, effort} = entry;
      if (typeof agent !== 'string' || !/^[a-z][a-z0-9-]*$/.test(agent) ||
          typeof model !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:/+-]*$/.test(model) || model === 'default' ||
          (agent === 'codex' && model.includes('/')) || (agent === 'pi' && !/^[^/]+\/.+$/.test(model)) ||
          (effort !== undefined && (typeof effort !== 'string' || !/^[a-z][a-z0-9-]*$/.test(effort)))) {
        throw Error('Invalid route for ' + key);
      }
    }
    return resolved;
  }
  const targets = extra.targets ?? {};
  if (Array.isArray(targets) || typeof targets !== 'object') throw Error('Invalid chat targets');
  for (const [project, handle] of Object.entries(targets)) {
    if (!/^[\w][\w./-]*$/.test(project) || typeof handle !== 'string' ||
        !/^(?:orca_session_id:|run:|term_)[\w][\w.-]*$/.test(handle)) throw Error('Invalid project or chat handle');
  }
  return {
    name, targets,
    bots: routes('bots', Object.keys(workers).filter(bot => name === 'work' || bot !== 'Ops')),
    roles: routes('roles', [...new Set(Object.values(workers).flat())]),
  };
}

export function team(config) {
  const sections = fs.readFileSync(new URL('../bots.md', import.meta.url), 'utf8')
    .replaceAll('\r\n', '\n').split(/^## /m).slice(1);
  const parts = new Map(sections.map(s => [s.split('\n')[0], s.slice(s.indexOf('\n')).trim()]));
  const section = name => {
    if (!parts.get(name) || parts.size !== sections.length) throw Error('Missing or duplicate section in bots.md: ' + name);
    return parts.get(name);
  };
  return Object.entries(config.bots).map(([name, route]) => {
    const role = section(name);
    const body = ['# ' + name, role, section('Shared'), section(config.name === 'home' ? 'Home' : 'Work')];
    if (workers[name].length) {
      body.push(section('Workers'), workers[name].map(key =>
        '- ' + key + ' → ' + launchArgs(config.roles[key]).join(' ')).join('\n'));
    }
    if (name === 'TechLead') {
      const launcher = ['node', fileURLToPath(new URL('./swarm.mjs', import.meta.url)), '--profile', config.name];
      body.push('Local launcher argv (literal arguments)\n' + JSON.stringify(launcher));
      if (Object.keys(config.targets).length) body.push('Use these chats instead of local launches\n' + JSON.stringify(config.targets));
    }
    return {name, route, purpose: role.split('\n')[0], soul: body.join('\n\n') + '\n'};
  });
}

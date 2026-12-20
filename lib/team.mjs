import fs from 'node:fs';
import {builders, launchArgs} from '../bots/TechLead/skills/swarm/scripts/swarm.mjs';
export {resolveCli, launchArgs} from '../bots/TechLead/skills/swarm/scripts/swarm.mjs';

const workers = {
  TechLead: [...builders, 'tester', 'research', 'vision', 'reviewer-independent'],
  Product: [], Research: ['research', 'vision'],
  Reviewer: ['reviewer', 'reviewer-independent', 'tester'],
  Architect: ['research'], Ops: [],
};
const json = url => JSON.parse(fs.readFileSync(url, 'utf8').replace(/^\uFEFF/, ''));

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
  const bots = routes('bots', Object.keys(workers).filter(bot => name === 'work' || bot !== 'Ops'));
  const roles = routes('roles', [...new Set(Object.values(workers).flat())]);
  // A different effort on the same model cannot supply a second model's opinion.
  if (roles['reviewer-independent'].model === bots.Reviewer.model) delete roles['reviewer-independent'];
  return {name, targets, bots, roles};
}

const botFile = path => new URL('../bots/' + path, import.meta.url);
const source = path => fs.readFileSync(botFile(path), 'utf8').replaceAll('\r\n', '\n');

export function team(config) {
  const sections = source('shared.md').split(/^## /m).slice(1);
  const parts = new Map(sections.map(s => [s.split('\n')[0], s.slice(s.indexOf('\n')).trim()]));
  const section = name => {
    if (!parts.get(name) || parts.size !== sections.length) throw Error('Missing or duplicate section in shared.md: ' + name);
    return parts.get(name);
  };
  return Object.entries(config.bots).map(([name, route]) => {
    const role = source(name + '/SOUL.md').trim();
    const [title, purpose] = role.split('\n\n');
    if (title !== '# ' + name || !purpose || purpose.includes('\n')) throw Error('Invalid SOUL for ' + name);
    const body = [role, section('Shared'), section(config.name === 'home' ? 'Home' : 'Work')];
    const assigned = workers[name].filter(key => config.roles[key]);
    if (assigned.length) {
      body.push(section('Workers'), assigned.map(key =>
        '- ' + key + ' → ' + launchArgs(config.roles[key]).join(' ')).join('\n'));
    }

    // Only install skills explicitly referenced by this bot. Never copy a checkout wholesale.
    const skills = [...role.matchAll(/skills\/([a-z0-9-]+)\/SKILL\.md/g)].map(m => m[1]);
    if (!skills.length || new Set(skills).size !== skills.length) throw Error('Missing or duplicate skills for ' + name);
    const files = {};
    for (const skill of skills) {
      const file = 'skills/' + skill + '/SKILL.md';
      const sources = [name, 'shared'].map(dir => dir + '/' + file).filter(path => fs.existsSync(botFile(path)));
      if (sources.length !== 1) throw Error('Expected one source for ' + name + '/' + file);
      const text = source(sources[0]);
      if (!text.startsWith('---\nname: ' + skill + '\ndescription: ') ||
          !/^---\nname: .+\ndescription: [^\n]+\n---\n\n\S/.test(text)) throw Error('Invalid skill metadata in ' + file);
      files[file] = text;
    }
    if (name === 'TechLead') {
      const dir = 'skills/swarm/scripts/';
      const roles = Object.fromEntries([...builders, 'tester', 'research'].map(key => [key, config.roles[key]]));
      files[dir + 'swarm.mjs'] = source(name + '/' + dir + 'swarm.mjs');
      files[dir + 'routes.json'] = JSON.stringify({profile: config.name, roles}, null, 2) + '\n';
      if (Object.keys(config.targets).length) body.push('Use these chats instead of local launches\n' + JSON.stringify(config.targets));
    }
    return {name, route, purpose, skills, files, soul: body.join('\n\n') + '\n'};
  });
}

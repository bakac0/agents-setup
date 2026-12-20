import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {compareModelIdentity} from './model-identity.mjs';

const read = path => fs.readFileSync(fileURLToPath(new URL('../../' + path, import.meta.url)), 'utf8')
  .replaceAll('\r\n', '\n').trim();
const readJson = path => JSON.parse(read(path));
export const builders = ['builder-simple', 'builder-medium', 'builder-hard'];
const teams = {
  TechLead: [...builders, 'tester', 'research', 'vision'],
  Product: [],
  Research: ['research', 'vision'],
  Reviewer: ['reviewer', 'reviewer-independent', 'tester'],
  Architect: ['research'],
  Ops: [],
};

export function botNames(profile) {
  if (!['home', 'work'].includes(profile)) throw Error('Select --profile home or --profile work');
  return Object.keys(teams).filter(name => name !== 'Ops' || profile === 'work');
}

function fields(value, allowed, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !allowed.includes(key))) {
    throw Error('Invalid ' + label + ' (expected only ' + allowed.join(', ') + ')');
  }
}

// Plain CLI tokens only. Never concatenate user-supplied shell fragments into a bot policy.
function checkLaunch(route, label) {
  fields(route, ['agent', 'model', 'effort'], label);
  const {agent, model, effort} = route;
  if (typeof agent !== 'string' || !/^[a-z][a-z0-9-]*$/.test(agent)) throw Error('Invalid agent for ' + label);
  if (model !== undefined) {
    if (typeof model !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._:/+-]*$/.test(model) || model === 'default') {
      throw Error('Invalid model for ' + label);
    }
    if (agent === 'codex' && model.includes('/')) throw Error('Use a native Codex model ID for ' + label);
    if (agent === 'pi' && !/^[^/]+\/.+$/.test(model)) throw Error('Pi expects provider/id for ' + label);
  }
  if (effort !== undefined && (!model || typeof effort !== 'string' || !/^[a-z][a-z0-9-]*$/.test(effort))) {
    throw Error('Invalid effort or missing model for ' + label);
  }
  return {agent, ...(model ? {model} : {}), ...(effort ? {effort} : {})};
}

export function launchArgs(route) {
  const {agent, model, effort} = route;
  return ['--agent', agent, ...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : [])];
}

// A new agent never inherits another agent's model or effort implicitly.
export function resolveRoutes(profile, overlay = {}) {
  const roster = botNames(profile);
  const source = readJson('profiles/' + profile + '.json');
  const names = Object.keys(readJson('myagents/roles.json'));
  if (source.profile !== profile) throw Error('Invalid profile');
  fields(source.roles, names, 'profile roles');
  fields(overlay, ['profile', 'default', 'roles', 'bots', 'targets'], 'route file');
  if (Object.keys(overlay).length && overlay.profile !== profile) throw Error('Route file must match the selected profile');
  const {roles = {}, bots = {}, targets = {}} = overlay;
  if (!targets || typeof targets !== 'object' || Array.isArray(targets)) throw Error('Invalid targets');
  for (const [project, handle] of Object.entries(targets)) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(project) || typeof handle !== 'string' ||
        !/^(?:orca_session_id:|run:|term_)[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(handle)) {
      throw Error('Expected a project key and a single Orca session, run or terminal target');
    }
  }
  fields(roles, names, 'worker overrides');
  fields(source.bots, roster, 'profile bots');
  fields(bots, roster, 'bot overrides');
  const fallback = overlay.default === undefined ? null : checkLaunch(overlay.default, 'default');
  const routes = {};
  for (const name of names) {
    if (!source.roles[name]?.model) throw Error('Missing profile role ' + name);
    const original = checkLaunch(source.roles[name], name);
    routes[name] = Object.hasOwn(roles, name) ? checkLaunch(roles[name], name) : fallback ?? original;
  }
  const launches = {};
  for (const name of roster) {
    if (!source.bots[name]?.model) throw Error('Missing profile bot ' + name);
    for (const role of teams[name]) if (!routes[role]) throw Error('Missing route ' + role);
    const original = checkLaunch(source.bots[name], name);
    launches[name] = Object.hasOwn(bots, name) ? checkLaunch(bots[name], name) : fallback ?? original;
  }
  return {profile, routes, launches, targets};
}

// These are candidates. A gateway alias, an unobserved model or an inherited route
// cannot establish independence at runtime.
export function reviewerFor(routes, builder) {
  const base = routes[builder].model;
  return ['reviewer', 'reviewer-independent'].find(role =>
    compareModelIdentity(base, routes[role].model) === 'different') ?? null;
}

export function renderTeam({profile, launches}) {
  const groups = [
    'Management — Product, TechLead',
    'Architecture — TechLead, Architect, Research',
    'Engineering — TechLead, Reviewer',
    'Discovery — Product, Research',
  ];
  if (profile === 'work') groups.push('Release — TechLead, Reviewer, Ops');
  return ['# Orca · ' + profile, '',
    'Create local bots with these exact names and verify their models. Each folder contains one SOUL.md.', '',
    ...Object.entries(launches).map(([name, route]) => '- ' + name + ' → `' + launchArgs(route).join(' ') + '`'),
    '', 'Start with TechLead. Create one local team group in Orca, set Replies → Lead and choose TechLead.',
    'For all open questions choose Filter items → Everywhere → Needs you only.',
    'Set Settings → Orchestration → Nested worker depth to 1. Check native agent permissions separately.',
    '', '## Optional group chats by topic', '', ...groups.map(g => '- ' + g), ''].join('\n');
}

export function renderSoul(stack, name, runner = '') {
  if (!botNames(stack.profile).includes(name)) throw Error('Unknown bot ' + name);
  const descriptions = readJson('myagents/roles.json');
  const workers = teams[name].map(role =>
    '- ' + role + ' → `' + launchArgs(stack.routes[role]).join(' ') + '`. ' + descriptions[role]);
  const review = name === 'Reviewer' ? ['### Candidates for an additional check when warranted', '',
    ...builders.map(builder => '- ' + builder + ' → ' + (reviewerFor(stack.routes, builder) || 'independence unverified')),
    '', 'Check the observed base models. Aliases, separate sessions and different effort levels do not establish independence.'].join('\n') : '';
  const targets = Object.entries(stack.targets).map(([project, handle]) =>
    '- ' + project + ' → `' + handle + '`');
  const routing = name === 'TechLead' && targets.length ? ['## Existing orchestration chats', '',
    'These take precedence over local launch. Verify scope, send one brief to the assigned coordinator, ' +
    'and collect dispatch IDs and evidence. Never silently launch locally if the target is stale.',
    ...targets].join('\n') : '';
  return ['# ' + name, read('myagents/orca/' + name + '.md'), read('myagents/orca/shared.md'),
    read('myagents/orca/' + stack.profile + '.md'), routing,
    name === 'TechLead' && read('myagents/orca/swarm.md'), name === 'TechLead' && runner,
    workers.length && read('myagents/orca/workers.md'),
    workers.length && '## Direct worker routes (' + stack.profile + ')',
    workers.join('\n'), review].filter(Boolean).join('\n\n') + '\n';
}

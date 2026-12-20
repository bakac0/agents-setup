import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {compareModelIdentity} from './model-identity.mjs';

const read = path => fs.readFileSync(fileURLToPath(new URL('../../' + path, import.meta.url)), 'utf8')
  .replaceAll('\r\n', '\n').trim();
const readJson = path => JSON.parse(read(path));
const evidence = ['research', 'analyst', 'vision', 'vision-second-opinion'];
const operations = ['workflow', 'git-manager'];
const teams = {
  Lead: {primary: 'orchestrator', workers: ['planner', 'builder-simple', 'builder-medium',
    'builder-hard', 'reviewer', 'reviewer-independent', ...evidence, ...operations]},
  Research: {primary: 'research', workers: evidence},
  Ops: {primary: 'workflow', workers: operations},
};
export const botNames = Object.keys(teams);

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
  if (!['home', 'work'].includes(profile)) throw Error('Select --profile home or --profile work');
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
  fields(bots, botNames, 'bot overrides');
  const fallback = overlay.default === undefined ? null : checkLaunch(overlay.default, 'default');
  const routes = {};
  for (const name of names) {
    if (!source.roles[name]?.model) throw Error('Missing profile role ' + name);
    const original = checkLaunch(source.roles[name], name);
    routes[name] = Object.hasOwn(roles, name) ? checkLaunch(roles[name], name) : fallback ?? original;
  }
  const launches = {};
  for (const [name, team] of Object.entries(teams)) {
    for (const role of [team.primary, ...team.workers]) if (!routes[role]) throw Error('Missing route ' + role);
    launches[name] = Object.hasOwn(bots, name) ? checkLaunch(bots[name], name) : routes[team.primary];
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

export function renderSoul(stack, name) {
  if (!botNames.includes(name)) throw Error('Unknown bot ' + name);
  const descriptions = readJson('myagents/roles.json');
  const probe = stack.routes.research;
  const native = stack.profile === 'home' && name === 'Lead' && probe.agent === 'codex' && probe.model && probe.effort
    ? 'Exception for a complex Codex builder only. If a large, independent, read-only investigation can run alongside implementation, ' +
      'the brief may explicitly allow one native Codex subagent, model ' + probe.model + ', effort ' + probe.effort +
      '. It cannot edit, delegate or make decisions. Require a compact result in the parent report. ' +
      'Skip it if availability, model or billing is uncertain, a second Orca worker is already active, or there is a separate research or review assignment.'
    : 'Do not allow nested harness subagents. Keep all delegated work in Orca.';
  const workers = teams[name].workers.map(role =>
    '- ' + role + ' → `' + launchArgs(stack.routes[role]).join(' ') + '`. ' + descriptions[role]);
  const review = name === 'Lead' ? ['### Different-model candidates only when warranted', '',
    ...['builder-simple', 'builder-medium', 'builder-hard'].map(builder =>
      '- ' + builder + ' → ' + (reviewerFor(stack.routes, builder) || 'reviewer (independence unverified)')),
    '', 'Apply the budget rules above first. Check the actual base models before claiming a different model. Effort changes, model aliases and separate sessions alone prove nothing.'].join('\n') : '';
  const targets = Object.entries(stack.targets).map(([project, handle]) =>
    '- ' + project + ' → `' + handle + '`');
  const routing = name === 'Lead' && targets.length ? ['## Existing orchestration chats', '',
    'For the listed project, verify identity and scope, then send the brief to its designated coordinator. ' +
    'Do not start competing workers or fall back silently if a target is stale. Collect a reply with task IDs and evidence.',
    ...targets].join('\n') : '';
  return ['# ' + name, read('myagents/orca/' + name + '.md'),
    read('myagents/orca/shared.md'), read('myagents/orca/' + stack.profile + '.md'), routing, '## Worker routes (' + stack.profile + ')',
    'Pass the exact flags below for fresh workers. The role is part of the English brief, never an agent ID.',
    workers.join('\n'), review, '## Native subagent policy', native].filter(Boolean).join('\n\n') + '\n';
}

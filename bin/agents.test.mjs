import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {renderAgents} from './lib/agents.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const roster = [
  'orchestrator', 'planner', 'planner-hard', 'builder-simple', 'builder-medium',
  'builder-hard', 'builder-worker', 'reviewer', 'reviewer-independent', 'research', 'analyst',
  'vision', 'vision-second-opinion', 'workflow', 'git-manager',
];
const removed = ['builder-expert', 'reviewer-fast', 'tester', 'repo-scout'];
const markdown = directory => Object.fromEntries(
  fs.readdirSync(directory).filter(name => name.endsWith('.md')).sort()
    .map(name => [name, fs.readFileSync(path.join(directory, name), 'utf8')]),
);
function input(profile = 'work') {
  return {
    roles: JSON.parse(fs.readFileSync(path.join(root, 'myagents/roles.json'), 'utf8')),
    bodies: markdown(path.join(root, 'myagents/body')),
    partials: markdown(path.join(root, 'myagents/partials')),
    models: JSON.parse(fs.readFileSync(path.join(root, `profiles/${profile}.json`), 'utf8')).agents,
    profile,
  };
}
function permissionsByRole() {
  const {roles, permissionSets} = input().roles;
  return Object.fromEntries(roles.map(role => [role.name, permissionSets[role.permissions]]));
}
function namePattern(name) {
  return new RegExp(`(^|[^a-z0-9-])${name}([^a-z0-9-]|$)`, 'i');
}

for (const profile of ['work', 'home']) {
  test(`${profile}: rendering is deterministic and emits exactly the 15 profile roles`, () => {
    const first = renderAgents(input(profile));
    const second = renderAgents(input(profile));
    assert.equal(JSON.stringify(first), JSON.stringify(second));
    assert.deepEqual(Object.keys(first).sort(), roster.map(name => `${name}.md`).sort());
    const models = input(profile).models;
    assert.deepEqual(Object.keys(models).sort(), Object.keys(first).map(name => name.slice(0, -3)).sort());
    for (const [filename, content] of Object.entries(first)) {
      const role = filename.slice(0, -3);
      assert.equal(typeof models[role].model, 'string');
      assert.ok(models[role].model.trim());
      assert.ok(content.includes(`model: ${JSON.stringify(models[role].model)}`));
      assert.ok(content.includes('Code Mode:'));
      assert.ok(content.includes('## Internal language'));
      assert.equal(content.includes('## Secrets'), role.startsWith('builder-'));
    }
  });
}

test('roster preserves every surviving step budget and model ID', () => {
  const expectedSteps = {
    planner: 24, 'builder-simple': 20, 'builder-medium': 38,
    'builder-hard': 55, 'builder-worker': 38, reviewer: 27, 'reviewer-independent': 26,
    research: 27, analyst: 40, vision: 18, workflow: 34,
  };
  const expectedModels = {
    work: {
      orchestrator: 'litellm/deepseek-v4.1-flash', planner: 'litellm/claude-opus-5-5',
      'planner-hard': 'litellm/claude-opus-5-5', 'builder-simple': 'litellm/deepseek-v4.1-flash',
      'builder-medium': 'litellm/qwen4-max', 'builder-hard': 'litellm/claude-opus-5-5',
      'builder-worker': 'litellm/qwen4-max',
      reviewer: 'litellm/kimi-k3.1-pro', 'reviewer-independent': 'litellm/kimi-k3.1-pro',
      research: 'litellm/deepseek-v4.1-flash', analyst: 'litellm/qwen4-max',
      vision: 'litellm/gpt-6-luna', 'vision-second-opinion': 'litellm/gemini-4-argon',
      workflow: 'litellm/deepseek-v4.1-flash', 'git-manager': 'litellm/deepseek-v4.1-flash',
    },
    home: {
      orchestrator: 'openai/gpt-6.3-astra#high', planner: 'openai/gpt-6.2-sol#medium',
      'planner-hard': 'openai/gpt-6.3-astra#high', 'builder-simple': 'openai/gpt-6.1-terra#low',
      'builder-medium': 'openai/gpt-6.2-sol#medium', 'builder-hard': 'openai/gpt-6.3-astra#high',
      'builder-worker': 'openai/gpt-6.2-sol#medium',
      reviewer: 'openai/gpt-6.2-sol#high', 'reviewer-independent': 'openai/gpt-6.3-astra#high',
      research: 'openai/gpt-6.2-sol#medium', analyst: 'openai/gpt-6.2-sol#medium',
      vision: 'openai/gpt-6.1-terra#medium', 'vision-second-opinion': 'openai/gpt-6.2-sol#high',
      workflow: 'openai/gpt-6.1-terra#low', 'git-manager': 'openai/gpt-6-luna#medium',
    },
  };
  const roles = input().roles.roles;
  for (const role of roles) assert.equal(role.steps, expectedSteps[role.name], role.name);
  for (const profile of ['work', 'home']) {
    const models = input(profile).models;
    assert.doesNotMatch(renderAgents(input(profile))['orchestrator.md'], /^steps:/m);
    for (const name of roster) assert.equal(models[name].model, expectedModels[profile][name], `${profile}.${name}`);
  }
});

test('stored permission presets preserve their invariants', () => {
  const byRole = permissionsByRole();
  const orchestrator = byRole.orchestrator;
  assert.equal(orchestrator.some(p => p.action === 'subagent' && p.resource === 'orchestrator' && p.effect === 'allow'), false);
  assert.equal(orchestrator.some(p => p.action === 'edit' && p.effect === 'allow'), false);
  const dispatchable = orchestrator.filter(p => p.action === 'subagent' && p.effect === 'allow').map(p => p.resource).sort();
  assert.deepEqual(dispatchable, roster.filter(name => !['orchestrator', 'builder-worker'].includes(name)).sort());
  for (const role of ['planner', 'planner-hard', 'reviewer', 'reviewer-independent']) {
    assert.ok(byRole[role].some(p => p.action === 'edit' && p.effect === 'deny'), role);
  }
  for (const role of ['builder-simple', 'builder-medium', 'builder-hard', 'builder-worker']) {
    assert.equal(byRole[role].some(p => p.action === 'shell' && p.resource === 'git push*' && p.effect === 'allow'), false, role);
    assert.ok(byRole[role].some(p => p.action === 'shell' && p.resource === 'git push*' && p.effect === 'deny'), role);
    assert.ok(byRole[role].some(p => p.action === 'read' && p.resource === '*.env*' && p.effect === 'allow'), role);
  }
  for (const [role, entries] of Object.entries(byRole)) {
    assert.equal(entries.some(p => p.action === 'execute' && p.effect === 'deny'), false, role);
  }
});

test('stored permission presets apply ordered last-match-wins wildcards', async () => {
  const {evaluatePermissions} = await import('./lib/agents.mjs');
  const byRole = permissionsByRole();
  const groups = [
    ['orchestrator', [
      ['edit', 'src/a.ts', 'deny'],
      ['subagent', 'orchestrator', 'deny'],
      ['subagent', 'builder-simple', 'allow'],
      ['read', '.env', 'deny'],
      ['shell', 'git status', 'allow'],
      ['shell', 'git push origin main', 'deny'],
    ]],
    [['builder-simple', 'builder-medium', 'builder-hard', 'builder-worker'], [
      ['edit', 'src/a.ts', 'allow'],
      ['read', '.env', 'allow'],
      ['read', '.env.example', 'allow'],
      ['shell', 'git push origin main', 'deny'],
      ['shell', 'rm -rf /', 'deny'],
      ['shell', 'sudo ls', 'deny'],
      ['shell', 'npm test', 'allow'],
      ['shell', 'node bin/doctor.mjs --offline', 'allow'],
      ['shell', 'node bin/deploy-config.mjs --dry-run', 'allow'],
      ['shell', 'node bin/install.mjs --help --with-rtk', 'allow'],
      ['shell', 'node bin/install.mjs --dry-run --all', 'allow'],
      ['shell', 'node bin/install.mjs --profile work', 'ask'],
      ['subagent', 'reviewer', 'deny'],
      ['execute', '*', 'allow'],
    ]],
    [['reviewer', 'reviewer-independent'], [
      ['edit', 'src/a.ts', 'deny'],
      ['execute', '*', 'allow'],
      ['shell', 'npm test', 'allow'],
      ['shell', 'node bin/doctor.mjs --offline', 'allow'],
      ['shell', 'node bin/deploy-config.mjs --dry-run', 'allow'],
      ['shell', 'node bin/install.mjs --help --with-rtk', 'allow'],
      ['shell', 'node bin/install.mjs --dry-run --all', 'allow'],
      ['shell', 'node bin/test.mjs', 'allow'],
      ['shell', 'node bin/install.mjs --profile work', 'deny'],
      ['shell', 'git push', 'deny'],
    ]],
    [['planner', 'planner-hard'], [
      ['edit', '.projectmem/work/x/plans/p.md', 'deny'],
      ['edit', 'src/a.ts', 'deny'],
      ['shell', 'git push', 'deny'],
    ]],
  ];
  for (const [roleGroup, cases] of groups) {
    for (const role of Array.isArray(roleGroup) ? roleGroup : [roleGroup]) {
      for (const [action, resource, expected] of cases) {
        assert.equal(evaluatePermissions(byRole[role], action, resource), expected,
          `${role}: ${action} ${resource}`);
      }
    }
  }
  for (const [role, entries] of Object.entries(byRole)) {
    assert.equal(evaluatePermissions(entries, 'execute', '*'), 'allow', `${role}: execute`);
  }
});

test('renderer rejects unsafe role names and case-insensitive duplicates', () => {
  for (const name of ['..', 'bad/name', 'Analyst']) {
    const args = input();
    args.roles.roles.find(role => role.name === 'analyst').name = name;
    assert.throws(() => renderAgents(args), /Invalid role name/, name);
  }
  const args = input();
  args.roles.roles.push({...args.roles.roles.find(role => role.name === 'analyst'), name: 'ANALYST'});
  assert.throws(() => renderAgents(args), /Duplicate role ANALYST/);
});

test('repository AGENTS.md is local, marker-free and names only surviving roles', () => {
  const policy = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
  assert.ok(policy.split('\n').length <= 150);
  assert.doesNotMatch(policy, /agent-stack:(?:begin|end)/);
  assert.match(policy, /agents-setup/);
  assert.match(policy, /Do not create `\.projectmem\/`/);
  for (const name of removed) assert.doesNotMatch(policy, namePattern(name), name);
  for (const name of [...roster, ...removed]) {
    if (namePattern(name).test(policy)) assert.ok(roster.includes(name), `unknown role ${name}`);
  }
});

test('direct-question-route permits zero children and keeps repair ownership explicit', () => {
  const orchestrator = renderAgents(input())['orchestrator.md'];
  assert.match(orchestrator, /straightforward questions? directly/i);
  assert.match(orchestrator, /zero (?:child|children|subagents?)/i);
  assert.match(orchestrator, /known (?:fix|bug)[^\n]*one Builder/i);
  assert.match(orchestrator, /failed checks?[^\n]*same Builder/i);
  assert.match(orchestrator, /research(?: or | and )planning[^\n]*concrete question/i);
  assert.match(orchestrator, /debate[^\n]*consequential unresolved decisions?/i);
  assert.match(orchestrator, /coordinator[^\n]*final verification/i);
});

test('builder-worker routing stays supervised and limited to nonoverlapping writers', () => {
  const orchestrator = renderAgents(input())['orchestrator.md'];
  assert.match(orchestrator, /`builder-worker`[^\n]*separate worktrees?/i);
  assert.match(orchestrator, /one worker level/i);
  assert.match(orchestrator, /(?:at most|maximum) two (?:independent |nonoverlapping )?writers/i);
  assert.match(orchestrator, /one owner per overlapping (?:file set|path)/i);
});

test('shared routing and review instructions are provider-neutral', () => {
  const orchestrator = renderAgents(input())['orchestrator.md'].split('---\n')[2];
  const global = fs.readFileSync(path.join(root, 'myagents/global.md'), 'utf8');
  const description = input().roles.roles.find(role => role.name === 'orchestrator').description;
  for (const [source, content] of Object.entries({global, orchestrator, description})) {
    for (const provider of ['Kimi', 'Sol', 'Astra', 'Opus', 'LiteLLM', 'OpenAI']) {
      assert.doesNotMatch(content, new RegExp(`\\b${provider}\\b`, 'i'), `${source}: ${provider}`);
    }
    assert.match(content, /straightforward questions? directly/i, source);
    assert.match(content, /zero (?:child|children|subagents?)/i, source);
  }
  assert.match(orchestrator, /resolve `reviewer` and `reviewer-independent` from the (?:active|local) profile/i);
  assert.match(orchestrator, /independence unverified/i);
});

test('no generated body mentions a removed role', () => {
  for (const [filename, content] of Object.entries(markdown(path.join(root, 'myagents/body')))) {
    for (const name of removed) assert.doesNotMatch(content, namePattern(name), `${filename}: ${name}`);
  }
});

test('renderer rejects malformed roles and profiles with specific errors', () => {
  const cases = [
    ['unknown preset', args => { args.roles.roles[0].permissions = 'missing-preset'; }, /Unknown permission preset missing-preset for role orchestrator/],
    ['missing body', args => { delete args.bodies['analyst.md']; }, /Missing body file analyst.md for role analyst/],
    ['bad steps', args => { args.roles.roles.find(role => role.name === 'planner').steps = 0; }, /Invalid steps for role planner: expected a positive integer/],
    ['missing profile role', args => { delete args.models.vision; }, /Missing or invalid model for agent vision in profile work/],
    ['extra profile role', args => { args.models.extra = {model: 'example/model'}; }, /Extra role extra in profile work/],
    ['duplicate role', args => { args.roles.roles.push({...args.roles.roles[0]}); }, /Duplicate role orchestrator/],
  ];
  for (const [label, mutate, expected] of cases) {
    const args = input();
    mutate(args);
    assert.throws(() => renderAgents(args), expected, label);
  }
});

test('both profiles preserve approval boundaries and require current evidence', () => {
  const policy = fs.readFileSync(path.join(root, 'myagents/global.md'), 'utf8');
  assert.match(policy, /staged, unstaged and\s+untracked inputs/i);
  assert.match(policy, /rerun affected checks/i);
  for (const profile of ['home', 'work']) {
    const agents = renderAgents(input(profile));
    const lead = agents['orchestrator.md'];
    assert.match(lead, /plan-only request.*without implementing/i);
    assert.match(lead, /wait for required approval before dependent edits/i);
    assert.match(lead, /honor prior approval for unchanged scope/i);
    assert.match(lead, /compare both candidates against the actual Builder model/i);
    assert.match(lead, /stop affected calls on quota exhaustion/i);
    assert.match(agents['builder-hard.md'], /before editing, check the tools, access and environment/i);
    assert.match(agents['reviewer.md'], /stale or missing checks as .UNVERIFIED/i);
  }
});

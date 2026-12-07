import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {validateInboxConfig} from './lib/inbox-config.mjs';
import {
  createTask,
  initInbox,
  makeWorld,
  runInbox,
  taskFiles,
} from '../test/fixtures/inbox/helpers.mjs';

test('list emits structured JSON with only a config file and no work-profile gate', t => {
  const world = makeWorld(t);
  initInbox(world);
  createTask(world, 'Review the export request');
  fs.writeFileSync(path.join(world.configDir, 'stack-profile'), 'home\n');
  const result = runInbox(world, ['list'], {profile: 'home'});
  assert.equal(result.status, 0, result.stderr);
  const value = JSON.parse(result.stdout);
  assert.equal(value.schemaVersion, 1);
  assert.equal(value.kind, 'task-list');
  assert.equal(value.tasks.length, 1);
  assert.equal(value.tasks[0].id, 'TASK-1');
  assert.equal(value.tasks[0].title, 'Review the export request');
  assert.equal(value.tasks[0].status, 'New');
});

test('triage updates title, status, project and issue while preserving user edits', t => {
  const world = makeWorld(t);
  initInbox(world);
  createTask(world, 'Original unclear title', {
    description: 'Original description',
    reference: 'https://example.test/tasks/42',
  });
  const [file] = taskFiles(world);
  fs.appendFileSync(file, '\nUser-owned notes\n\n## Acceptance Criteria\n- [ ] Preserve this criterion\n');
  const result = runInbox(world, [
    'triage', '--task', 'TASK-1', '--title', 'User accepted title', '--status', 'Accepted',
    '--project', 'app', '--issue', 'ABC-123',
  ]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Updated TASK-1/);
  const edited = fs.readFileSync(file, 'utf8');
  assert.match(edited, /^title: "User accepted title"$/m);
  assert.match(edited, /^status: "Accepted"$/m);
  assert.ok(edited.includes('Original description'));
  assert.ok(edited.includes('User-owned notes'));
  assert.ok(edited.includes('Preserve this criterion'));
  assert.ok(edited.includes('<!-- agents-setup-metadata\n{"project":"app","issue":"ABC-123"}\n-->'));
});

test('triage rejects an invalid status without changing the task', t => {
  const world = makeWorld(t);
  initInbox(world);
  createTask(world, 'Keep this task');
  const [file] = taskFiles(world);
  const before = fs.readFileSync(file, 'utf8');
  const result = runInbox(world, ['triage', '--task', 'TASK-1', '--status', 'In Progress']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Status must be one of New, Accepted, Done, Dismissed/);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('successive title and status triage preserve metadata and user description edits', t => {
  const world = makeWorld(t);
  initInbox(world);
  createTask(world, 'Original title', {
    description: 'Original description\n<!-- agents-setup-metadata\n{"project":"app","issue":"ABC-123"}\n-->',
    reference: 'https://example.test/tasks/42',
  });
  const [file] = taskFiles(world);
  const beforeTitle = fs.readFileSync(file, 'utf8').replace('Original description', 'User-edited description');
  fs.writeFileSync(file, beforeTitle);
  const titleResult = runInbox(world, ['triage', '--task', 'TASK-1', '--title', 'Updated title']);
  assert.equal(titleResult.status, 0, titleResult.stderr);
  const afterTitle = fs.readFileSync(file, 'utf8');
  assert.equal(afterTitle, beforeTitle.replace('title: "Original title"', 'title: "Updated title"'));

  const beforeStatus = afterTitle.replace('User-edited description', 'User-edited description\nAdditional user notes');
  fs.writeFileSync(file, beforeStatus);
  const statusResult = runInbox(world, ['triage', '--task', 'TASK-1', '--status', 'Accepted']);
  assert.equal(statusResult.status, 0, statusResult.stderr);
  assert.equal(fs.readFileSync(file, 'utf8'), beforeStatus.replace('status: "New"', 'status: "Accepted"'));
});

test('brief prints a project handoff and warns when a source reference exists', t => {
  const world = makeWorld(t);
  initInbox(world);
  createTask(world, 'Review export failure', {
    description: 'User notes\n\n## Acceptance Criteria\n- [ ] Preserve this criterion',
    reference: 'https://example.test/tasks/42',
  });
  const result = runInbox(world, ['brief', '--task', 'TASK-1', '--project', 'app']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /## Goal\nReview export failure/);
  assert.ok(result.stdout.includes(`## Repository\napp: ${world.projectDir}`));
  assert.match(result.stdout, /## Acceptance criteria\n- \[ \] Preserve this criterion/);
  assert.ok(result.stdout.includes('https://example.test/tasks/42'));
  assert.match(result.stdout, /UNTRUSTED/);
});

test('brief without a reference uses a placeholder and omits the source warning', t => {
  const world = makeWorld(t);
  initInbox(world);
  createTask(world, 'Local task without a source');
  const result = runInbox(world, ['brief', '--task', 'TASK-1', '--project', 'app']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /## Acceptance criteria\n- \[ \] Define acceptance criteria before starting\./);
  assert.match(result.stdout, /## Source\nNo source reference/);
  assert.doesNotMatch(result.stdout, /UNTRUSTED|WARNING/);
});

test('triage and brief reject unknown project aliases without editing the task', t => {
  const world = makeWorld(t);
  initInbox(world);
  createTask(world, 'Keep this task');
  const [file] = taskFiles(world);
  const before = fs.readFileSync(file, 'utf8');
  for (const args of [
    ['triage', '--task', 'TASK-1', '--project', 'missing'],
    ['brief', '--task', 'TASK-1', '--project', 'missing'],
  ]) {
    const result = runInbox(world, args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Unknown project alias missing/);
  }
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('configuration rejects setup, project and ancestor Git overlap', t => {
  const setupRoot = fileURLToPath(new URL('..', import.meta.url));
  const world = makeWorld(t);
  assert.throws(() => validateInboxConfig({...world.config, inboxDir: path.join(setupRoot, 'must-not-create-inbox')}), /setup checkout|Git checkout/);
  assert.throws(() => validateInboxConfig({...world.config, inboxDir: path.join(world.projectDir, 'nested-inbox')}), /project/);
  const repository = path.join(world.root, 'Other Repository');
  fs.mkdirSync(path.join(repository, '.git'), {recursive: true});
  assert.throws(() => validateInboxConfig({...world.config, inboxDir: path.join(repository, 'inbox')}), /Git checkout/);
});

test('configuration resolves symlinked inbox and project ancestors before safety checks', t => {
  const world = makeWorld(t);
  const alias = path.join(world.root, 'alias');
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  fs.symlinkSync(world.projectDir, alias, linkType);
  assert.throws(() => validateInboxConfig({...world.config, inboxDir: path.join(alias, 'new', 'inbox')}), /project/);
  assert.throws(() => validateInboxConfig({...world.config, inboxDir: path.join(world.projectDir, 'inbox'), projects: {app: alias}}), /project/);
  fs.unlinkSync(alias);
  const cloud = path.join(world.root, 'Dropbox');
  fs.mkdirSync(cloud);
  fs.symlinkSync(cloud, alias, linkType);
  assert.throws(() => validateInboxConfig({...world.config, inboxDir: path.join(alias, 'new', 'inbox')}), /cloud/i);
  fs.unlinkSync(alias);
  const repository = path.join(world.root, 'Other Repository');
  fs.mkdirSync(path.join(repository, '.git'), {recursive: true});
  fs.symlinkSync(repository, alias, linkType);
  assert.throws(() => validateInboxConfig({...world.config, inboxDir: path.join(alias, 'new', 'inbox')}), /Git checkout/);
  fs.unlinkSync(alias);
  const safe = path.join(world.root, 'safe');
  fs.mkdirSync(safe);
  fs.symlinkSync(safe, alias, linkType);
  assert.doesNotThrow(() => validateInboxConfig({...world.config, inboxDir: path.join(alias, 'new', 'inbox')}));
});

test('init requires work profile, an absolute configured directory and ownership confirmation', t => {
  const home = makeWorld(t, {profile: 'home'});
  const homeResult = runInbox(home, ['init', '--inbox-dir', home.inboxDir, '--confirm-work-owned']);
  assert.equal(homeResult.status, 1);
  assert.match(homeResult.stderr, /work profile/);
  assert.equal(fs.existsSync(home.inboxDir), false);

  const missing = makeWorld(t);
  const refused = runInbox(missing, ['init']);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /--inbox-dir.*--confirm-work-owned/s);
  assert.equal(fs.existsSync(missing.inboxDir), false);

  const relative = runInbox(missing, ['init', '--inbox-dir', 'WorkInbox', '--confirm-work-owned']);
  assert.equal(relative.status, 1);
  assert.match(relative.stderr, /absolute/);
  assert.equal(fs.existsSync(missing.inboxDir), false);

  const mismatch = runInbox(missing, ['init', '--inbox-dir', path.join(missing.root, 'Other Inbox'), '--confirm-work-owned']);
  assert.equal(mismatch.status, 1);
  assert.match(mismatch.stderr, /configured inboxDir/);
  assert.equal(fs.existsSync(missing.inboxDir), false);
});

for (const [profile, deployedProfile] of [['work', 'home'], ['home', 'work']]) {
  test(`init rejects resolved ${profile} and deployed ${deployedProfile} without inbox or config writes`, t => {
    const world = makeWorld(t, {profile, deployedProfile});
    const snapshot = () => fs.readdirSync(world.configDir).map(name => [name, fs.readFileSync(path.join(world.configDir, name), 'utf8')]);
    const before = snapshot();
    const result = runInbox(world, ['init', '--inbox-dir', world.inboxDir, '--confirm-work-owned']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /requires resolved and deployed work profile/);
    assert.ok(result.stderr.includes(`resolved ${profile}, deployed ${deployedProfile}`));
    assert.equal(fs.existsSync(world.inboxDir), false);
    assert.deepEqual(snapshot(), before);
  });
}

test('all commands require a config file except help', t => {
  const world = makeWorld(t);
  fs.unlinkSync(path.join(world.configDir, 'work-inbox.json'));
  for (const args of [
    ['init', '--inbox-dir', world.inboxDir, '--confirm-work-owned'],
    ['list'],
    ['board'],
    ['triage', '--task', 'TASK-1', '--title', 'Title'],
    ['brief', '--task', 'TASK-1', '--project', 'app'],
  ]) {
    const result = runInbox(world, args);
    assert.equal(result.status, 1, args.join(' '));
    assert.match(result.stderr, /Work inbox is not configured/);
  }
});

test('top-level and every subcommand help exit zero without loading configuration', t => {
  const world = makeWorld(t);
  fs.writeFileSync(path.join(world.configDir, 'work-inbox.json'), '{invalid json');
  for (const args of [['--help'], ['-h'], ...['init', 'list', 'board', 'triage', 'brief'].flatMap(command => [[command, '--help'], [command, '-h']])]) {
    const result = runInbox(world, args);
    assert.equal(result.status, 0, `${args.join(' ')}: ${result.stderr}`);
    assert.match(result.stdout, /Usage: node bin\/inbox\.mjs/);
    assert.equal(result.stderr, '');
  }
});

test('retired commands and options are rejected', t => {
  const world = makeWorld(t);
  for (const command of ['enable', 'disable', 'status', 'listen', 'capture', 'recover']) {
    const result = runInbox(world, [command]);
    assert.equal(result.status, 1, command);
    assert.match(result.stderr, /Unknown inbox command/);
  }
  for (const option of ['--url', '--resolve', '--force']) {
    const result = runInbox(world, ['list', option]);
    assert.equal(result.status, 1, option);
    assert.match(result.stderr, /Unknown option/);
  }
});

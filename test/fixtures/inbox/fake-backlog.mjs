#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const cwd = process.cwd();
const args = process.argv.slice(2);
if (process.env.FAKE_BACKLOG_LOG) {
  fs.mkdirSync(path.dirname(process.env.FAKE_BACKLOG_LOG), {recursive: true});
  fs.appendFileSync(process.env.FAKE_BACKLOG_LOG, JSON.stringify({cwd, args}) + '\n');
}

function markdownFiles(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, {withFileTypes: true}).flatMap(entry => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return markdownFiles(file);
    return entry.isFile() && entry.name.endsWith('.md') ? [file] : [];
  });
}

function scalar(value) {
  const trimmed = value.trim();
  if (trimmed.startsWith('"')) return JSON.parse(trimmed);
  if (trimmed.startsWith("'")) return trimmed.slice(1, -1).replaceAll("''", "'");
  return trimmed;
}

function configuration() {
  const source = fs.readFileSync(path.join(cwd, 'backlog', 'config.yml'), 'utf8');
  const inline = source.match(/^statuses: *(\[[^\r\n]+\])/m);
  const block = source.match(/^statuses: *\r?\n((?:  - .+\r?\n?)*)/m)?.[1] || '';
  return {
    statuses: inline ? JSON.parse(inline[1]) : [...block.matchAll(/^  - (.+)$/gm)].map(item => scalar(item[1])),
    defaultStatus: scalar(source.match(/^default_status: *(.+)$/m)?.[1] || ''),
  };
}

function validStatus(value) {
  const {statuses} = configuration();
  const status = statuses.find(item => item.trim().toLowerCase() === value.trim().toLowerCase());
  if (!status) {
    process.stderr.write(`Invalid status: ${value}. Valid statuses: ${statuses.join(', ')}\n`);
    process.exit(1);
  }
  return status;
}

function readTask(file) {
  const source = fs.readFileSync(file, 'utf8');
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) throw Error(`Invalid fake task: ${file}`);
  const frontmatter = match[1];
  const id = frontmatter.match(/^id:\s*(.+)$/m)?.[1];
  if (!id) throw Error(`Fake task has no id: ${file}`);
  const body = source.slice(match[0].length);
  const acceptanceIndex = body.indexOf('\n## Acceptance Criteria');
  const description = (acceptanceIndex < 0 ? body : body.slice(0, acceptanceIndex)).trim();
  const acceptanceText = acceptanceIndex < 0 ? '' : body.slice(acceptanceIndex + 1);
  const acceptanceCriteria = [...acceptanceText.matchAll(/^- \[([ xX])\] (.+)$/gm)].map((item, index) => ({
    index: index + 1,
    text: item[2],
    checked: item[1].toLowerCase() === 'x',
  }));
  const referenceBlock = frontmatter.match(/^references:\r?\n((?:  - .+\r?\n?)*)/m)?.[1] || '';
  const references = [...referenceBlock.matchAll(/^  - (.+)$/gm)].map(item => scalar(item[1]));
  return {
    file,
    id: scalar(id),
    title: scalar(frontmatter.match(/^title:\s*(.+)$/m)?.[1] || ''),
    status: scalar(frontmatter.match(/^status:\s*(.+)$/m)?.[1] || 'New'),
    references,
    description,
    acceptanceText,
    acceptanceCriteria,
  };
}

function tasks() {
  return markdownFiles(path.join(cwd, 'backlog')).map(readTask).sort((a, b) => a.id.localeCompare(b.id));
}

function summary(task) {
  return {
    id: task.id,
    title: task.title,
    status: task.status,
    archived: task.file.split(path.sep).includes('archive'),
    type: null,
    priority: null,
    project: null,
    assignees: [],
    reporter: null,
    labels: [],
    milestone: null,
    parentTaskId: null,
    acceptanceCriteriaCompleted: task.acceptanceCriteria.filter(item => item.checked).length,
    acceptanceCriteriaCount: task.acceptanceCriteria.length,
    dependencies: [],
    references: task.references,
    modifiedFiles: [],
    ordinal: null,
    createdAt: '2026-12-07T00:00:00Z',
    updatedAt: '2026-12-07T00:00:00Z',
    dueDate: null,
    isReady: task.status !== 'Done',
  };
}

function writeTask(task) {
  const frontmatter = [
    '---',
    `id: ${task.id}`,
    `title: ${JSON.stringify(task.title)}`,
    `status: ${JSON.stringify(task.status)}`,
    'references:',
    ...task.references.map(reference => `  - ${JSON.stringify(reference)}`),
    '---',
    '',
  ].join('\n');
  const acceptance = task.acceptanceText ? `\n${task.acceptanceText}` : '';
  fs.mkdirSync(path.dirname(task.file), {recursive: true});
  fs.writeFileSync(task.file, `${frontmatter}${task.description}${acceptance}\n`);
}

if (args.length === 1 && args[0] === '--version') {
  process.stdout.write(`${process.env.FAKE_BACKLOG_VERSION || '1.57.4'}\n`);
} else if (args[0] === 'init') {
  const statuses = (process.env.FAKE_BACKLOG_STATUSES || 'To Do,In Progress,Done').split(',');
  fs.mkdirSync(path.join(cwd, 'backlog', 'tasks'), {recursive: true});
  fs.mkdirSync(path.join(cwd, 'backlog', 'archive'), {recursive: true});
  fs.writeFileSync(path.join(cwd, 'backlog', 'config.yml'), process.env.FAKE_BACKLOG_CONFIG ?? [
    'project_name: Work Inbox',
    'statuses:',
    ...statuses.map(status => `  - ${status}`),
    'default_status: "To Do"',
    'filesystem_only: true',
    '',
  ].join('\n'));
} else if (args[0] === 'task' && args[1] === 'create') {
  const title = args[2];
  const descriptionIndex = args.indexOf('-d');
  const referenceIndex = args.indexOf('--ref');
  const existing = tasks();
  const highest = existing.reduce((value, task) => Math.max(value, Number(task.id.match(/\d+$/)?.[0] || 0)), 0);
  const id = `TASK-${highest + 1}`;
  if (process.env.FAKE_BACKLOG_CREATE_GATE) {
    const gate = process.env.FAKE_BACKLOG_CREATE_GATE;
    fs.mkdirSync(gate, {recursive: true});
    fs.writeFileSync(path.join(gate, 'started'), '');
    const deadline = Date.now() + 10000;
    while (!fs.existsSync(path.join(gate, 'release'))) {
      if (Date.now() >= deadline) throw Error('Timed out waiting for the fake Backlog create gate.');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
  if (process.env.FAKE_BACKLOG_FAIL_BEFORE_CREATE === '1') {
    process.stderr.write('simulated transient failure before task creation\n');
    process.exit(1);
  }
  writeTask({
    file: path.join(cwd, 'backlog', 'tasks', `${id}.md`),
    id,
    title,
    status: validStatus(args.includes('--status') ? args[args.indexOf('--status') + 1] : configuration().defaultStatus),
    references: referenceIndex < 0 ? [] : [args[referenceIndex + 1]],
    description: descriptionIndex < 0 ? '' : args[descriptionIndex + 1],
    acceptanceText: '',
    acceptanceCriteria: [],
  });
  if (process.env.FAKE_BACKLOG_FAIL_AFTER_CREATE === '1') {
    process.stderr.write('simulated crash after task creation\n');
    process.exitCode = 1;
  } else {
    process.stdout.write(`Created task ${id}\n`);
  }
} else if (args[0] === 'task' && args[1] === 'list') {
  const rows = tasks();
  if (args.includes('--json')) {
    if (process.env.FAKE_BACKLOG_BAD_LIST === '1') {
      process.stdout.write('{"schemaVersion":2,"kind":"task-list","tasks":[]}\n');
    } else {
      process.stdout.write(JSON.stringify({schemaVersion: 1, kind: 'task-list', tasks: rows.map(summary)}, null, 2) + '\n');
    }
  } else if (!rows.length) {
    process.stdout.write('No tasks found.\n');
  } else {
    for (const task of rows) process.stdout.write(`  ${task.id} - ${task.title} (${task.status})\n`);
  }
} else if (args[0] === 'task' && args[1] === 'view') {
  const task = tasks().find(item => item.id === args[2]);
  if (!task) {
    process.stderr.write(`Task ${args[2]} not found.\n`);
    process.exitCode = 1;
  } else if (args.includes('--json')) {
    process.stdout.write(JSON.stringify({
      schemaVersion: 1,
      kind: 'task-view',
      task: {
        ...summary(task),
        path: path.relative(cwd, task.file).replaceAll('\\', '/'),
        description: task.description,
        dependencyGraph: {root: task.id, nodes: [], edges: []},
        readiness: {isReady: task.status !== 'Done', reasons: []},
        documentation: [],
        subtasks: [],
        acceptanceCriteria: task.acceptanceCriteria,
        definitionOfDone: [],
        implementationPlan: null,
        implementationNotes: null,
        comments: [],
        finalSummary: null,
      },
    }, null, 2) + '\n');
  } else {
    process.stdout.write(`${task.id} - ${task.title}\n${task.description}\n`);
  }
} else if (args[0] === 'task' && args[1] === 'edit') {
  const task = tasks().find(item => item.id === args[2]);
  if (!task) {
    process.stderr.write(`Task ${args[2]} not found.\n`);
    process.exitCode = 1;
  } else {
    const value = flag => args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
    const title = value('--title');
    const status = value('--status');
    const description = value('-d') ?? value('--description');
    if (title !== undefined) task.title = title;
    if (status !== undefined) task.status = validStatus(status);
    if (description !== undefined) task.description = description;
    writeTask(task);
    process.stdout.write(`Updated task ${task.id}\n`);
  }
} else if (args[0] === 'board') {
  process.stdout.write(`FAKE BOARD ${cwd}\n`);
} else {
  process.stderr.write(`Unsupported fake Backlog arguments: ${JSON.stringify(args)}\n`);
  process.exitCode = 1;
}

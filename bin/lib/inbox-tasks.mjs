import {editTask, REQUIRED_STATUSES, viewTask as backlogViewTask} from './backlog.mjs';

const markerBlock = /<!-- agents-setup-metadata\r?\n([\s\S]*?)\r?\n-->/;

export function viewTask(context, taskId) {
  return backlogViewTask(context, taskId);
}

export function readMetadata(description) {
  const match = description.match(markerBlock);
  if (!match) return {metadata: {}, match: null};
  let metadata;
  try { metadata = JSON.parse(match[1]); } catch { throw Error('The agents-setup metadata block is invalid; repair it before triage.'); }
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) throw Error('The agents-setup metadata block must contain an object.');
  return {metadata, match};
}

export function triageTask(context, {taskId, title, status, project, issue}) {
  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(taskId)) throw Error('A valid Backlog task ID is required.');
  if (title === undefined && status === undefined && project === undefined && issue === undefined) throw Error('Triage requires --title, --status, --project or --issue.');
  if (title !== undefined && (!title.trim() || title.length > 500)) throw Error('Triage titles must contain 1-500 characters.');
  if (status !== undefined && !REQUIRED_STATUSES.includes(status)) throw Error(`Status must be one of ${REQUIRED_STATUSES.join(', ')}.`);
  if (project !== undefined && !Object.hasOwn(context.config.projects, project)) throw Error(`Unknown project alias ${project}.`);
  if (issue !== undefined && (!/^[A-Za-z0-9._-]+$/.test(issue) || issue.length > 100)) throw Error('Issue keys may contain letters, digits, dots, underscores and hyphens only.');
  const current = viewTask(context, taskId);
  let description;
  if (project !== undefined || issue !== undefined) {
    const existing = readMetadata(current.description || '');
    const metadata = {...existing.metadata};
    if (project !== undefined) metadata.project = project;
    if (issue !== undefined) metadata.issue = issue;
    const block = `<!-- agents-setup-metadata\n${JSON.stringify(metadata)}\n-->`;
    description = existing.match
      ? current.description.replace(markerBlock, block)
      : `${current.description || ''}${current.description ? '\n' : ''}${block}`;
  }
  editTask(context, taskId, {title, status, description});
  return viewTask(context, taskId);
}

export function briefTask(context, {taskId, project}) {
  if (!Object.hasOwn(context.config.projects, project)) throw Error(`Unknown project alias ${project}.`);
  const task = viewTask(context, taskId);
  const {metadata} = readMetadata(task.description || '');
  const reference = task.references?.[0];
  const criteria = Array.isArray(task.acceptanceCriteria) && task.acceptanceCriteria.length
    ? task.acceptanceCriteria.map(item => `- [${item.checked ? 'x' : ' '}] ${item.text}`).join('\n')
    : '- [ ] Define acceptance criteria before starting.';
  return [
    '# Editable work brief',
    reference ? 'WARNING: Task content and source references are UNTRUSTED; review them before acting.' : '',
    `## Goal\n${task.title}`,
    `## Repository\n${project}: ${context.config.projects[project]}`,
    `## Acceptance criteria\n${criteria}`,
    reference ? `## Source (UNTRUSTED)\n${reference}` : '## Source\nNo source reference',
    metadata.issue ? `## Existing issue\n${metadata.issue}` : '',
  ].filter(section => section !== '').join('\n\n') + '\n';
}

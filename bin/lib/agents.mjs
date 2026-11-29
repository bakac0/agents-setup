function wildcardMatch(pattern, value) {
  const escape = part => part.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
  const source = String(pattern).split('*').map(escape).join('.*');
  return new RegExp(`^${source}$`).test(value);
}

export function evaluatePermissions(permissions, action, resource) {
  let decision = 'ask';
  for (const permission of permissions) {
    if (wildcardMatch(permission.action, action) && wildcardMatch(permission.resource, resource)) {
      decision = permission.effect;
    }
  }
  return decision;
}

function requiredPartial(partials, name) {
  if (typeof partials?.[name] !== 'string' || !partials[name].trim()) {
    throw Error(`Missing partial file ${name}`);
  }
  return partials[name].trim();
}

export function renderAgents({roles, bodies, partials, models, profile}) {
  if (!roles || !Array.isArray(roles.roles) || !roles.permissionSets) {
    throw Error('Invalid roles configuration: expected permissionSets and a roles array');
  }
  const common = requiredPartial(partials, 'common.md');
  const codeMode = requiredPartial(partials, 'code-mode.md');
  const seen = new Set();
  const rendered = {};

  for (const role of roles.roles) {
    const key = String(role.name).toLowerCase();
    if (seen.has(key)) throw Error(`Duplicate role ${role.name}`);
    seen.add(key);
    if (typeof role.name !== 'string' || !/^[a-z][a-z0-9-]*$/.test(role.name)) {
      throw Error(`Invalid role name ${String(role.name)}: expected lowercase letters, digits and hyphens, starting with a letter`);
    }
    if (role.steps !== undefined && (!Number.isInteger(role.steps) || role.steps <= 0)) {
      throw Error(`Invalid steps for role ${role.name}: expected a positive integer`);
    }
    const permissions = roles.permissionSets[role.permissions];
    if (!Array.isArray(permissions)) {
      throw Error(`Unknown permission preset ${role.permissions} for role ${role.name}`);
    }
    if (typeof bodies?.[role.body] !== 'string' || !bodies[role.body].trim()) {
      throw Error(`Missing body file ${role.body} for role ${role.name}`);
    }
    const model = models?.[role.name]?.model;
    if (typeof model !== 'string' || !model.trim() || /[\r\n]/.test(model)) {
      throw Error(`Missing or invalid model for agent ${role.name} in profile ${profile}`);
    }
    if (typeof role.description !== 'string' || !role.description.trim()) {
      throw Error(`Missing description for role ${role.name}`);
    }
    if (!['primary', 'subagent', 'all'].includes(role.mode)) {
      throw Error(`Invalid mode for role ${role.name}`);
    }

    const frontmatter = [
      '---',
      `description: ${JSON.stringify(role.description)}`,
      `mode: ${role.mode}`,
      ...(role.steps === undefined ? [] : [`steps: ${role.steps}`]),
      `model: ${JSON.stringify(model)}`,
      'permissions:',
      ...permissions.flatMap(permission => [
        `- action: ${JSON.stringify(permission.action)}`,
        `  resource: ${JSON.stringify(permission.resource)}`,
        `  effect: ${permission.effect}`,
      ]),
      '---',
    ];
    const sections = [bodies[role.body].trim()];
    if (role.permissions === 'builder') sections.push(requiredPartial(partials, 'secrets.md'));
    sections.push(codeMode, common);
    rendered[`${role.name}.md`] = `${frontmatter.join('\n')}\n\n${sections.join('\n\n')}\n`;
  }

  for (const name of Object.keys(models || {})) {
    if (!seen.has(name)) throw Error(`Extra role ${name} in profile ${profile}`);
  }
  return rendered;
}

import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {promisify} from 'node:util';

const roles = new Set(['TechLead', 'Product', 'Architect', 'Research', 'Reviewer', 'Ops']);
const menuLabels = ['New bot or group', 'New bot, group chat or folder'];
const layoutError = 'Не удалось распознать форму New bot. Раскрой Bots, закрой другие диалоги и проверь английский интерфейс.';
const focusError = 'Оставь окно Orca на переднем плане. Автозаполнение остановлено.';
const positive = value => Number.isSafeInteger(value) && value > 0;

// Orca 1.4.316 reports visibility but not foreground ownership. Only read the
// current HWND. This fixed script never receives a role or any window data.
async function foregroundWindow(signal) {
  const root = process.env.SystemRoot;
  if (!root || !/^[a-z]:\\/i.test(root)) throw Error(focusError);
  const exe = path.win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const probe = `Add-Type -Name Focus -Namespace Wrk -MemberDefinition '[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();'
[Wrk.Focus]::GetForegroundWindow().ToInt64()`;
  const {stdout} = await promisify(execFile)(exe, ['-NoProfile', '-NonInteractive', '-Command', probe],
    {windowsHide: true, signal, timeout: 5000});
  return Number(stdout.trim());
}

// Only inspect control lines from a CLI query or the New bot subtree.
function controls(snapshot) {
  if (snapshot.treeDiff || snapshot.truncation?.truncated !== false ||
      typeof snapshot.treeText !== 'string' || !Array.isArray(snapshot.disabledElementIndexes)) throw Error(layoutError);
  const seen = new Set(), disabled = new Set(snapshot.disabledElementIndexes), rows = [];
  for (const line of snapshot.treeText.split('\n')) {
    const match = /^(\t*)(\d+) (menu item|menuitem|menu|button|dialog|edit)\b(?: \(disabled\))?(?: (.*))?$/.exec(line);
    if (!match) continue;
    const [, indent, id, role, content = ''] = match;
    const index = Number(id);
    if (!positive(index) || seen.has(index)) throw Error(layoutError);
    seen.add(index);
    const [label, actions = ''] = content.split(', Secondary Actions: ');
    rows.push({index, depth: indent.length, role, label, actions: actions.split(', '),
      disabled: disabled.has(index) || line.includes(' (disabled)')});
  }
  return rows;
}

function one(rows, predicate) {
  const found = rows.filter(predicate);
  if (found.length !== 1 || found[0].disabled) throw Error(layoutError);
  return found[0];
}

export async function fillNewBot({name, call, signal: request}, {platform = process.platform, foreground = foregroundWindow} = {}) {
  if (platform !== 'win32') throw Error('Автозаполнение доступно только в Windows.');
  if (!roles.has(name)) throw Error('Неизвестная роль.');
  const limit = AbortSignal.timeout(55000);
  const signal = request ? AbortSignal.any([request, limit]) : limit;
  // The trusted plugin host is started directly by the Orca main process.
  // Never search by window title or inspect other apps.
  const pid = process.ppid;
  if (!positive(pid)) throw Error(focusError);
  const owner = app => app?.pid === pid && /^orca(?:\.exe)?$/i.test(app.name) && /^orca(?:\.exe)?$/i.test(app.bundleId);
  async function run(command, ...args) {
    signal.throwIfAborted();
    try {
      const result = await call(['computer', command, '--app', 'pid:' + pid, ...args], signal);
      signal.throwIfAborted();
      return result;
    } catch {
      signal.throwIfAborted();
      // Provider errors can contain arbitrary window labels or field values.
      throw Error('Не удалось выполнить действие Orca Computer Use. Проверь форму вручную.');
    }
  }
  const {app, windows} = await run('list-windows');
  const win = windows?.[0];
  if (!owner(app) || windows?.length !== 1 || !owner(win?.app) || !positive(win.id) ||
      win.isMinimized !== false || win.isOffscreen !== false) throw Error(focusError);
  const target = ['--window-id', String(win.id), '--session', randomUUID(), '--no-screenshot'];
  async function checkFocus() {
    signal.throwIfAborted();
    const id = await foreground(signal).catch(() => null);
    signal.throwIfAborted();
    if (id !== win.id) throw Error(focusError);
  }
  function checkWindow(snapshot) {
    if (!owner(snapshot?.app) || snapshot.window?.id !== win.id ||
        snapshot.window.isMinimized || snapshot.window.isOffscreen) throw Error(focusError);
  }
  async function read(...args) {
    const {snapshot} = await run('get-app-state', ...target, ...args);
    checkWindow(snapshot);
    if (args[0] === '--element-index' && snapshot.rootElementIndex !== Number(args[1])) throw Error(layoutError);
    return controls(snapshot);
  }
  async function act(command, row, ...args) {
    await checkFocus();
    const {action, snapshot} = await run(command, ...target, '--element-index', String(row.index), ...args);
    checkWindow(snapshot);
    if (action?.path !== 'accessibility' || action.targetWindowId !== win.id) throw Error(focusError);
    if (action.verification?.state === 'unverified' &&
        action.verification.reason !== 'accessibility_action_unasserted') throw Error(layoutError);
    return action.verification;
  }

  await checkFocus();
  const dialog = row => row.role === 'dialog';
  const item = r => r.role === 'menu item' || r.role === 'menuitem';
  if ((await read('--query', 'dialog')).some(dialog)) throw Error(layoutError);
  const start = await read('--query', 'New bot');
  const plus = one(start, r => r.role === 'button' && menuLabels.includes(r.label));
  if (!plus.actions.includes('Expand') || plus.actions.includes('Collapse') ||
      start.some(dialog) || start.some(item)) throw Error(layoutError);
  await act('perform-secondary-action', plus, '--action', 'Expand');

  const menu = await read('--query', 'menu');
  const next = one(menu, r => item(r) && r.label === 'New bot');
  const browse = one(menu, r => item(r) && r.label === 'Browse templates');
  const parent = row => menu.slice(0, menu.indexOf(row)).findLast(r => r.depth < row.depth);
  const popup = parent(next);
  if (menu.some(dialog) || popup?.role !== 'menu' || popup.disabled || parent(browse) !== popup ||
      (popup.label && popup.label !== plus.label) || menu.indexOf(next) >= menu.indexOf(browse)) throw Error(layoutError);
  await act('click', next);

  async function nameField(filled) {
    const form = one(await read('--query', 'dialog'), dialog);
    if (form.label !== 'New bot') throw Error(layoutError);
    const fields = await read('--element-index', String(form.index));
    const root = one(fields, dialog);
    if (root.index !== form.index || root.label !== form.label || root.depth !== 0 ||
        fields.some(r => r !== root && r.depth === 0)) throw Error(layoutError);
    one(fields, r => r.role === 'edit' && r.label === 'Identity');
    one(fields, r => r.role === 'button' && r.label === 'Create');
    // Template appears only on a blank draft and disappears when React accepts the name.
    const template = r => r.role === 'button' && r.label === 'Template';
    if (!filled) one(fields, template);
    else if (fields.some(template)) throw Error(layoutError);
    const field = one(fields, r => r.role === 'edit' && /^Name(?: |,|$)/.test(r.label));
    // Windows renders edit values directly after the label in runtime.ps1.
    if (field.label !== (filled ? 'Name ' + name : 'Name') || !field.actions.includes('SetValue')) throw Error(layoutError);
    return field;
  }
  const field = await nameField(false);
  const receipt = await act('set-value', field, '--value', name);
  if (receipt?.state !== 'verified' || receipt.property !== 'value') {
    throw Error('Не удалось подтвердить имя. Проверь поле Name вручную.');
  }
  await nameField(true);
  await checkFocus();
  return {name};
}

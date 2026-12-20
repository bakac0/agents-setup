import assert from 'node:assert/strict';
import test from 'node:test';
import {fillNewBot} from './lib/windows.mjs';

// Mock the v1.4.316 Windows CLI. No tests inspect a real window, even on Windows.
function fixture(label = 'New bot, group chat or folder', name = 'TechLead') {
  const app = {name: 'Orca', bundleId: 'Orca', pid: process.ppid};
  const window = {app, id: 871, isMinimized: false, isOffscreen: false};
  const calls = [], controller = new AbortController();
  const readings = [
    'No elements match "dialog".',
    '0 window Orca\n\t4 button New bot\n\t6 button ' + label + ', Secondary Actions: Expand',
    '7 menu ' + label + '\n\t13 menu item New bot\n\t18 menu item Browse templates',
    '\t32 dialog New bot',
    '32 dialog New bot\n\t38 edit Name, Secondary Actions: SetValue\n\t39 edit Identity, Secondary Actions: SetValue\n\t42 button Template\n\t49 button Create',
    '\t59 dialog New bot',
    '59 dialog New bot\n\t76 edit Name ' + name + ', Secondary Actions: SetValue\n\t77 edit Identity, Secondary Actions: SetValue\n\t84 button Create',
  ];
  const options = {platform: 'win32', foreground: async () => 871};
  const state = {app, window, calls, readings, controller, options, change: () => {}};
  let step = 0;
  const call = async (args, signal) => {
    calls.push({args, signal});
    const snapshot = {app, window, disabledElementIndexes: [], truncation: {truncated: false}};
    const verification = args[1] === 'set-value' ? {state: 'verified', property: 'value'} :
      {state: 'unverified', reason: 'accessibility_action_unasserted'};
    const action = {path: 'accessibility', targetWindowId: 871, verification};
    if (args[1] === 'list-windows') return {app, windows: [window]};
    if (args[1] === 'get-app-state') {
      snapshot.treeText = readings[step++];
      if (args.includes('--element-index')) snapshot.rootElementIndex = Number(args.at(-1));
    }
    state.change(args[1], snapshot, action, step);
    return {snapshot, action};
  };
  state.run = () => fillNewBot({name, call, signal: controller.signal}, options);
  state.actions = () => calls.map(c => c.args).filter(args => !['list-windows', 'get-app-state'].includes(args[1]));
  return state;
}

test('Windows uses a fresh session and exact controls, fills Name once and leaves the dialog open', async () => {
  const sessions = new Set();
  for (const [label, name] of [['New bot or group', 'Reviewer'], ['New bot, group chat or folder', 'TechLead']]) {
    const f = fixture(label, name);
    assert.deepEqual(await f.run(), {name});
    const base = ['--app', 'pid:' + process.ppid];
    assert.deepEqual(f.calls[0].args, ['computer', 'list-windows', ...base]);
    const session = f.calls[1].args[7];
    sessions.add(session);
    const target = [...base, '--window-id', '871', '--session', session, '--no-screenshot'];
    for (const {args, signal} of f.calls.slice(1)) {
      assert.equal(signal, f.calls[0].signal);
      assert.deepEqual(args.slice(2, 9), target);
      assert.equal(args.includes('--restore-window'), false);
    }
    assert.deepEqual(f.actions(), [
      ['computer', 'perform-secondary-action', ...target, '--element-index', '6', '--action', 'Expand'],
      ['computer', 'click', ...target, '--element-index', '13'],
      ['computer', 'set-value', ...target, '--element-index', '38', '--value', name],
    ]);
  }
  assert.equal(sessions.size, 2);
});

test('unsupported platforms, unknown roles and cancellation never access the UI', async () => {
  for (const name of ['../TechLead', '--help', 'Reviewer\n', 'constructor', 'techlead', ['Product']]) {
    const f = fixture(undefined, name);
    await assert.rejects(f.run(), /роль/);
    assert.equal(f.calls.length, 0);
  }
  const f = fixture();
  f.options.platform = 'linux';
  await assert.rejects(f.run(), /Windows/);
  f.options.platform = 'win32';
  f.controller.abort();
  await assert.rejects(f.run(), {name: 'AbortError'});
  assert.equal(f.calls.length, 0);
});

test('stops at the first mismatch, including stale, duplicate, disabled and nonempty fields', async () => {
  for (const [count, alter] of [
    [0, f => { f.app.bundleId = 'Other'; }],
    [0, f => { f.window.isMinimized = true; }],
    [0, f => { f.readings[0] = '74 dialog Settings'; }],
    [0, f => { f.readings[1] += '\n8 menu item New bot'; }],
    [0, f => { f.readings[1] += '\n8 button New bot or group, Secondary Actions: Expand'; }],
    [0, f => { f.change = (_, s) => { s.truncation.truncated = true; }; }],
    [0, f => { f.change = (_, s) => { s.disabledElementIndexes = [6]; }; }],
    [1, f => { f.readings[2] += '\n\t17 menu item New bot'; }],
    [1, f => { f.readings[2] = f.readings[2].replace('7 menu', '7 dialog'); }],
    [1, f => { f.readings[2] = f.readings[2].replace('New bot\n', '(disabled) New bot\n'); }],
    [1, f => { f.change = (cmd, s) => { if (cmd !== 'get-app-state') s.window = {id: 872}; }; }],
    [1, f => { f.change = (cmd, s, a) => { a.verification.reason = 'suspected_noop'; }; }],
    [1, f => { f.change = (cmd, s) => { if (cmd !== 'get-app-state') s.app = {...s.app, pid: 0}; }; }],
    [2, f => { f.readings[3] = '32 dialog Import from another app'; }],
    [2, f => { f.readings[4] += '\n\t40 edit Name, Secondary Actions: SetValue'; }],
    [2, f => { f.readings[4] = f.readings[4].replace('Name,', 'Name UserDraft,'); }],
    [2, f => { f.readings[4] = f.readings[4].replace('button Template', 'button Back'); }],
    [2, f => { f.readings[4] = f.readings[4].replace('edit Identity', 'edit Other'); }],
    [2, f => { f.readings[4] = f.readings[4].replace('SetValue', 'Toggle'); }],
    [2, f => { f.readings[4] = f.readings[4].replace('49 button', '38 button'); }],
    [2, f => { f.options.foreground = async () => f.actions().length < 2 ? 871 : 0; }],
    [2, f => { f.change = (_, s, a, step) => { if (step === 5) f.controller.abort(); }; }],
    [3, f => { f.change = (cmd, s, a) => { if (cmd === 'set-value') a.verification = null; }; }],
    [3, f => { f.readings[6] = f.readings[6].replace('TechLead', 'Other'); }],
    [3, f => { f.readings[6] += '\n\t106 button Template'; }],
  ]) {
    const f = fixture();
    alter(f);
    await assert.rejects(f.run(), undefined, String(alter));
    assert.equal(f.actions().length, count, String(alter));
  }
});

test('CLI diagnostic text is never returned to the panel', async () => {
  const f = fixture();
  f.change = () => { throw Error('private data'); };
  await assert.rejects(f.run(), error => /Computer Use/.test(error.message) && !error.message.includes('private data'));
});

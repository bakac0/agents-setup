import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {main} from './tools.mjs';

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tools-test-'));
  const calls = [];
  const lines = [];
  t.after(() => fs.rmSync(home, {recursive: true, force: true}));
  return {home, calls, lines, log: line => lines.push(line), exec: argv => {
    calls.push(argv);
    if (argv[2] === 'list') return '[{"name":"context7","enabled":false}]';
    if (argv[0] === 'pi') return '--no-mcp';
  }};
}

test('nothing runs by default or on an invalid selection', t => {
  const f = fixture(t);
  main(['--profile', 'home', '--context7', '--serena', '--skill', 'structural-search'], f);
  main(['--profile', 'work', '--apply'], f);
  assert.match(f.lines[0], /Preview: codex mcp add context7/);
  for (const extra of [['--profile', 'work'], ['--skill', '../bad'], ['--all']]) {
    assert.throws(() => main(['--profile', 'home', '--apply', '--context7', ...extra], f));
  }
  assert.deepEqual(f.calls, []);
  assert.deepEqual(fs.readdirSync(f.home), []);
});

test('preserves disabled Codex servers and checks Serena before registering it', t => {
  const f = fixture(t);
  const args = ['--profile', 'home', '--context7', '--serena', '--apply'];
  main(args, f);
  assert.deepEqual(f.calls, [
    ['codex', 'mcp', 'list', '--json'],
    ['serena', 'start-mcp-server', '--help'],
    ['codex', 'mcp', 'add', 'serena', '--', 'serena', 'start-mcp-server',
      '--project-from-cwd', '--open-web-dashboard', 'false', '--context', 'codex'],
  ]);
  assert.throws(() => main(args, {...f, exec: () => 'secret-in-invalid-output'}), /^Error: Invalid MCP JSON/);
  assert.throws(() => main(args, {...f, exec: () => '[{}]'}), /Unexpected Codex/);
});

test('Pi uses native MCP without connecting existing servers or printing their credentials', t => {
  const f = fixture(t);
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = f.home;
  t.after(() => {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
  });
  const file = path.join(f.home, 'mcp.json');
  fs.writeFileSync(file, '{"mcpServers":{"serena":{"command":"private-value"}}}');
  const args = ['--profile', 'work', '--serena', '--context7', '--apply'];
  main(args, f);
  assert.deepEqual(f.calls, [
    ['pi', '--help'], ['pi', 'mcp', 'add', 'context7', '--url', 'https://mcp.context7.com/mcp/oauth'],
  ]);
  assert.doesNotMatch(f.lines.join('\n'), /private-value/);
  fs.writeFileSync(file, '{"mcpServers":null}');
  assert.throws(() => main(args, f), /mcpServers object/);
  assert.throws(() => main(args, {...f, exec: () => ''}), /built-in MCP/);
});

test('only selected local skills are installed and edits survive a second run', t => {
  const f = fixture(t);
  const args = ['--profile', 'work', '--skill', 'structural-search', '--apply'];
  const root = path.join(f.home, '.agents', 'skills');
  const file = path.join(root, 'structural-search', 'SKILL.md');
  main(args, f);
  assert.deepEqual(fs.readdirSync(root), ['structural-search']);
  assert.match(fs.readFileSync(file, 'utf8'), /name: structural-search/);
  fs.writeFileSync(file, 'my content');
  main([...args, '--skill', 'external-research-handoff'], f);
  assert.equal(fs.readFileSync(file, 'utf8'), 'my content');
  assert.match(fs.readFileSync(path.join(root, 'external-research-handoff', 'SKILL.md'), 'utf8'), /external-research-handoff/);
  assert.deepEqual(f.calls, []);
});

// Checks a real install on a computer where nobody is signed in. Used by the GitHub tests.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = fileURLToPath(new URL('..', import.meta.url));
for (const dir of ['.agents', '.claude']) assert(existsSync(join(homedir(), dir, 'skills/ai-bridge/SKILL.md')), `${dir} skill link`);
const entry = JSON.parse(readFileSync(join(homedir(), '.claude.json'), 'utf8')).mcpServers['ai-bridge'];
assert(existsSync(entry.command) && existsSync(entry.args[0]), 'Claude entry points at real files');
const toml = readFileSync(join(homedir(), '.codex/config.toml'), 'utf8');
assert.equal(toml.match(/^\[mcp_servers\.ai-bridge\]/gm)?.length, 1, 'one Codex entry');
assert.match(toml, /^tool_timeout_sec = 300/m);
console.log('ok: registered in both apps');

const report = JSON.parse(execFileSync(process.execPath, [join(root, 'dist/cli.js'), 'doctor', '--json'], { encoding: 'utf8' }));
assert.deepEqual(report.needed.map((s) => `${s.kind} ${s.app}`), ['signin chatgpt', 'signin claude'], JSON.stringify(report, null, 2));
assert(report.accounts.every((a) => !a.problem), JSON.stringify(report.accounts));
console.log('ok: both real tools started and report signed out. Found:', report.found.map((f) => f.name).join(', '));

// Start the bridge exactly as each app would, with a short PATH.
for (const [name, visible] of [['codex-mcp-client', 'claude_ask'], ['claude-code', 'chatgpt_call']]) {
  const client = new Client({ name, version: '0' });
  await client.connect(new StdioClientTransport({ command: entry.command, args: entry.args, env: { ...process.env, PATH: '', Path: '' } }));
  const { tools } = await client.listTools();
  assert(tools.some((t) => t.name === visible));
  const ask = await client.callTool({ name: visible, arguments: visible === 'claude_ask' ? { question: 'hello' } : { tool: 'x' } }, undefined, { timeout: 60_000 });
  assert(ask.isError, 'signed out must be an error');
  assert(!/ENOENT|EINVAL|not found on this computer/.test(ask.content[0].text), ask.content[0].text);
  console.log(`ok: from ${name}, ${visible} answered: ${ask.content[0].text.slice(0, 120)}`);
  await client.close();
}
process.exit(0);

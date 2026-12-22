// Live check through the real MCP protocol. Prints sizes and counts, never fetched content.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';

const client = new Client({ name: 'smoke', version: '0' });
await client.connect(new StdioClientTransport({
  command: process.execPath, args: [fileURLToPath(new URL('../dist/server.js', import.meta.url))],
  env: { HOME: process.env.HOME, USER: process.env.USER ?? '', PATH: '/usr/bin:/bin' }, // like a desktop app
}));
const call = async (name, args = {}) => {
  const t = Date.now();
  const r = await client.callTool({ name, arguments: args }, undefined, { timeout: 280_000 });
  return { text: r.content[0].text, err: !!r.isError, ms: Date.now() - t };
};
const viaChatGpt = async () => {
  for (const app of ['Microsoft SharePoint', 'Google Drive', 'Gmail']) {
    const found = await call('chatgpt_find_tools', { query: 'get profile', app });
    if (found.err) throw new Error(found.text);
    if (!found.text.startsWith('[')) continue;
    const p = JSON.parse(found.text).find((t) => t.tool.endsWith('get_profile'));
    if (!p) continue;
    const r = await call('chatgpt_call', { tool: p.tool });
    console.log(`chatgpt_call ${p.tool}: ${r.err ? `FAILED ${r.text}` : 'ok'} ${r.ms}ms, ${r.text.length} chars`);
    return !r.err;
  }
  console.log('chatgpt_call: skipped, no known connector with a profile tool');
  return true;
};
const viaClaude = async (name, question, wantError) => {
  const r = await call('claude_ask', { question });
  console.log(`${name}: ${r.err === wantError ? 'ok' : 'FAILED'} ${r.ms}ms\n  ${r.text.replaceAll('\n', '\n  ')}`);
  return r.err === wantError;
};
// This test client can't show a preview, so a handoff must come back as a draft first.
const viaHandoff = async (to) => {
  const draft = await call('handoff', { to, task: 'What is 17 times 23? Reply with only the number.' });
  const id = /draft "(\w+)"/.exec(draft.text)?.[1];
  const r = id ? await call('handoff_send', { draft: id }) : draft;
  const ok = !!id && !r.err && /\b391\b/.test(r.text);
  console.log(`handoff to ${to}: ${ok ? 'ok' : `FAILED ${r.text}`} ${r.ms}ms`);
  return ok;
};
const checks = await Promise.all([
  viaHandoff('chatgpt'),
  viaHandoff('claude'),
  call('bridge_status').then((r) => (console.log(`bridge_status ${r.ms}ms\n${r.text}`), !r.err)),
  viaChatGpt(),
  call('chatgpt_call', { tool: 'gmail.send_email' }).then((r) => (console.log(`write refused: ${r.err}`), r.err)),
  viaClaude('claude_ask', 'Search Gmail for threads newer than 2 days, page size 3. Reply with only the number of threads returned.', false),
  viaClaude('claude_ask without a connector is an error', 'Reply with only the word hello. Use no tools.', true),
]);
await client.close();
process.exit(checks.every(Boolean) ? 0 : 1);

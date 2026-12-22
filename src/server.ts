#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { ChatGpt } from './chatgpt.js';
import { askClaude } from './claude.js';
import { DEFAULT_CLAUDE_TOOLS, findClaude, findCodex, loadConfig } from './config.js';
import { callerFrom, listAccounts, pickAccount, reachable, type Account } from './accounts.js';
import { detect } from './detect.js';
import { deliver, Handoff, type Ask } from './handoff.js';
import { LocalConnectors, localServers } from './local.js';
import { accountStatus } from './status.js';
import { appOf, findTools, wrapResult } from './tools.js';

const cfg = loadConfig();
const allowed = [...DEFAULT_CLAUDE_TOOLS, ...cfg.extraClaudeTools];
const accounts = listAccounts(cfg);
const caller = () => callerFrom(server.server.getClientVersion()?.name);
const others = () => reachable(accounts, caller());
const clients = new Map<string, ChatGpt>();
const chatgptFor = (a: Account) => {
  const client = clients.get(a.name) ?? new ChatGpt(() => findCodex(cfg), a.env);
  clients.set(a.name, client);
  return client;
};
const chatgpt = (name?: string) => chatgptFor(pickAccount(others(), 'chatgpt', name));
const localList = () => (cfg.localConnectors ? localServers(caller()) : []);
const local = new LocalConnectors(localList, cfg.searchDirs);
const accountArg = z.string().optional().describe('Account name from bridge_status. Omit when there is only one.');
const server = new McpServer({ name: 'ai-bridge', version: '0.1.0' });

const annotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: true };
const reply = async (work: () => Promise<string>) => {
  try {
    return { content: [{ type: 'text' as const, text: await work() }] };
  } catch (e) {
    return { isError: true, content: [{ type: 'text' as const, text: e instanceof Error ? e.message : String(e) }] };
  }
};

server.registerTool(
  'bridge_status',
  { description: 'Says which app you are being called from, and lists the other ChatGPT and Claude accounts on this computer you can pull from: signed in or not, plan, usage and connectors. Also lists every AI tool detected on this computer, including the Gemini browser route, and the local connectors other apps have set up.', annotations },
  () => 
    reply(async () => {
      const pullFrom = await Promise.all(others().map((a) => accountStatus(cfg, a, chatgptFor)));
      const localConnectors = localList().map(({ name, apps }) => ({ connector: name, setUpIn: apps }));
      return JSON.stringify({ callingFrom: caller(), pullFrom, localConnectors, aiToolsOnThisComputer: detect() }, null, 2);
    }),
);

const findTool = server.registerTool(
  'chatgpt_find_tools',
  {
    description:
      "Find read-only tools from the user's ChatGPT connectors (e.g. SharePoint/OneDrive, Teams, Outlook). Returns names and input schemas for chatgpt_call.",
    inputSchema: {
      query: z.string().describe('What you need, e.g. "search files"'),
      app: z.string().optional().describe('Connector name filter, e.g. "SharePoint"'),
      account: accountArg,
    },
    annotations,
  },
  ({ query, app, account }) =>
    reply(async () => {
      const tools = await chatgpt(account).tools();
      const hits = findTools(tools, query, app);
      if (!hits.length) {
        return `No matching read-only tool. Connected in ChatGPT: ${[...new Set(tools.map(appOf))].join(', ')}`;
      }
      return JSON.stringify(
        hits.map((t) => ({ tool: t.name, app: appOf(t), description: t.description?.slice(0, 600), inputSchema: t.inputSchema })),
      );
    }),
);

const callTool = server.registerTool(
  'chatgpt_call',
  {
    description: 'Run one read-only ChatGPT connector tool directly and return its raw data. Get the name and arguments from chatgpt_find_tools.',
    inputSchema: { tool: z.string(), arguments: z.record(z.string(), z.unknown()).default({}), account: accountArg },
    annotations,
  },
  ({ tool, arguments: args, account }) => reply(async () => wrapResult(`ChatGPT connector ${tool}`, await chatgpt(account).call(tool, args))),
);

const askTool = server.registerTool(
  'claude_ask',
  {
    description:
      "Fetch data through the user's Claude connectors (Gmail, Google Drive, Google Calendar, Notion, Google Chat if added). Read-only. Takes about 10-60 seconds. Ask one complete, specific question: it has no memory of this chat.",
    inputSchema: { question: z.string().min(1), account: accountArg },
    annotations,
  },
  ({ question, account }) =>
    reply(async () => {
      const r = await askClaude(findClaude(cfg), cfg.claudeModel, allowed, question, pickAccount(others(), 'claude', account).env);
      const notes = [
        `Tools used: ${r.toolsUsed.join(', ')}`,
        ...(r.blocked.length ? [`Blocked by read-only list: ${r.blocked.join(', ')}`] : []),
      ];
      return wrapResult('Claude connectors', `${r.answer}\n\n${notes.join('\n')}`);
    }),
);

const findLocal = server.registerTool(
  'local_find_tools',
  {
    description:
      'Find read-only tools in a connector that another AI app on this computer has set up (Cursor, VS Code, Windsurf, Gemini CLI, LM Studio, Claude, Codex and others). Get connector names from bridge_status. This starts that connector.',
    inputSchema: {
      connector: z.string().describe('Name from localConnectors in bridge_status'),
      query: z.string().default('').describe('What you need, e.g. "search issues". Empty lists the first tools.'),
    },
    annotations,
  },
  ({ connector, query }) =>
    reply(async () => {
      const tools = await local.tools(connector);
      const hits = findTools(tools, query, connector, 12);
      if (!hits.length) return `"${connector}" has ${tools.length} tools, but labels none of them read-only, so the bridge can't use it.`;
      return JSON.stringify(hits.map((t) => ({ tool: t.name, description: t.description?.slice(0, 600), inputSchema: t.inputSchema })));
    }),
);

const callLocal = server.registerTool(
  'local_call',
  {
    description: 'Run one read-only tool from a local connector and return its raw data. Get the name and arguments from local_find_tools.',
    inputSchema: { connector: z.string(), tool: z.string(), arguments: z.record(z.string(), z.unknown()).default({}) },
    annotations,
  },
  ({ connector, tool, arguments: args }) => reply(async () => wrapResult(`local connector ${connector}`, await local.call(connector, tool, args))),
);

const handoff = new Handoff(deliver({ chatgpt: () => findCodex(cfg), claude: () => findClaude(cfg), claudeModel: cfg.claudeModel }));
const askPerson: Ask = async (message) => {
  if (!server.server.getClientCapabilities()?.elicitation) return 'unseen';
  try {
    const { action } = await server.server.elicitInput({ message, requestedSchema: { type: 'object', properties: {} } }, { timeout: 10 * 60_000 });
    return action === 'accept' ? 'yes' : action === 'decline' ? 'no' : 'unseen';
  } catch {
    return 'unseen';
  }
};
// Not read-only: text leaves this chat, so apps should ask before running these.
const sends = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };

const handoffTool = server.registerTool(
  'handoff',
  {
    description:
      "Hand a task to the user's other AI (ChatGPT or Claude) and get its answer back, e.g. a second opinion, a review or a rewrite. Use when the user asks for the other AI's answer. The user sees the exact text before it is sent. The other AI only answers: it has no tools, files, web or connectors, and can't see this chat, so put everything it needs in background.",
    inputSchema: {
      to: z.enum(['chatgpt', 'claude']),
      task: z.string().min(1).describe('What the other AI should do, complete on its own'),
      background: z.string().optional().describe('Facts, text or code from this chat that the task needs. Leave out anything unrelated or private.'),
      account: accountArg,
    },
    annotations: sends,
  },
  ({ to, task, background, account }) => reply(() => handoff.prepare(pickAccount(others(), to, account), task, background, askPerson)),
);

const sendTool = server.registerTool(
  'handoff_send',
  {
    description: 'Send a draft made by handoff. Only call this after the user has seen the full text and said yes to sending it.',
    inputSchema: { draft: z.string().describe('The draft id that handoff returned') },
    annotations: sends,
  },
  ({ draft }) => reply(() => handoff.sendDraft(draft)),
);

// Hide the tools for the calling app itself, unless it has extra accounts to pull from.
server.server.oninitialized = () => {
  const has = (app: Account['app']) => others().some((a) => a.app === app);
  if (!has('chatgpt')) { findTool.disable(); callTool.disable(); }
  if (!has('claude')) askTool.disable();
  if (!others().length) { handoffTool.disable(); sendTool.disable(); }
  if (!localList().length) { findLocal.disable(); callLocal.disable(); }
};

const stop = () => {
  for (const c of clients.values()) c.close();
  local.close();
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
process.stdin.on('end', stop);
await server.connect(new StdioServerTransport());

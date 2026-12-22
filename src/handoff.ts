import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse as parseToml } from 'smol-toml';
import { z } from 'zod';
import type { Account, App } from './accounts.js';
import { ChatGpt } from './chatgpt.js';
import { answerWithoutTools } from './claude.js';
import type { Program } from './platform.js';
import { wrapResult } from './tools.js';

export const HANDOFF_SYSTEM = `Another AI assistant is handing you a task on behalf of the person you both work for.
Do the task using only the text you are given and what you already know. You have no tools and can't see files, accounts, the web or the earlier chat.
Don't mention account details, such as the person's email address, unless they are in the text.
If something you need is missing, say exactly what. Never invent facts, sources or results.
Reply with the finished answer only: it is passed straight back.`;

const MAX_SENT = 100_000;
const DRAFT_MS = 30 * 60_000;
const LABEL: Record<App, string> = { chatgpt: 'ChatGPT', claude: 'Claude' };

/** Everything in ChatGPT's engine that acts instead of answering. Names differ by version, so only those it lists are set. */
const ACTING = [
  'shell_tool', 'unified_exec', 'apps', 'plugins', 'remote_plugin', 'multi_agent', 'multi_agent_v2', 'browser_use', 'browser_use_external',
  'in_app_browser', 'computer_use', 'image_generation', 'view_image', 'memories', 'goals', 'tool_suggest', 'hooks', 'sleep_tool',
  'code_mode', 'code_mode_host', 'js_repl', 'chronicle', 'workspace_dependencies', 'skill_mcp_dependency_install',
];

export function answerOnlyArgs(featureList: string, servers: string[]): string[] {
  const known = new Set(featureList.split('\n').map((l) => l.trim().split(/\s+/)[0]));
  const odd = servers.find((s) => !/^[\w-]+$/.test(s));
  if (odd) throw new Error(`Nothing was sent. The connector "${odd}" in ChatGPT's settings has a name the bridge can't switch off.`);
  return [
    ...ACTING.filter((f) => known.has(f)).map((f) => `features.${f}=false`),
    ...servers.map((s) => `mcp_servers.${s}.enabled=false`),
    'agents.enabled=false', 'web_search="disabled"', 'project_doc_max_bytes=0',
  ].flatMap((c) => ['-c', c]);
}

const Servers = z.object({ mcp_servers: z.record(z.string(), z.unknown()).default({}) });

/** Every connector named in ChatGPT's settings file. A file that can't be read is an error, not an empty list. */
export const serversIn = (toml: string): string[] => Object.keys(Servers.parse(parseToml(toml)).mcp_servers);

async function askChatGpt(bin: Program, env: Record<string, string>, text: string): Promise<string> {
  const listed = spawnSync(bin.file, [...bin.pre, 'features', 'list'], {
    encoding: 'utf8', timeout: 20_000, windowsHide: true, cwd: tmpdir(), env: { ...process.env, ...env },
  });
  if (listed.status !== 0 || !/^code_mode_host\s/m.test(listed.stdout)) {
    throw new Error("Nothing was sent. This version of ChatGPT's engine can't be limited to answering only. Update the ChatGPT app and try again.");
  }
  const settings = join(env.CODEX_HOME ?? process.env.CODEX_HOME ?? join(homedir(), '.codex'), 'config.toml');
  const servers = existsSync(settings) ? serversIn(readFileSync(settings, 'utf8')) : [];
  const client = new ChatGpt(() => bin, env, { args: answerOnlyArgs(listed.stdout, servers), instructions: HANDOFF_SYSTEM });
  try {
    return await client.ask(text);
  } finally {
    client.close();
  }
}

export interface Programs { chatgpt: () => Program; claude: () => Program; claudeModel: string }

export const deliver = (p: Programs) => async (to: Account, text: string): Promise<string> =>
  to.app === 'chatgpt' ? askChatGpt(p.chatgpt(), to.env, text) : answerWithoutTools(p.claude(), p.claudeModel, HANDOFF_SYSTEM, text, to.env);

/** Shows the person the text and returns their choice. "unseen" means this app could not show it. */
export type Ask = (message: string) => Promise<'yes' | 'no' | 'unseen'>;

export class Handoff {
  private drafts = new Map<string, { to: Account; text: string; at: number }>();

  constructor(private readonly send: (to: Account, text: string) => Promise<string>) {}

  async prepare(to: Account, task: string, background: string | undefined, ask: Ask): Promise<string> {
    const text = background?.trim() ? `Background:\n${background.trim()}\n\nTask:\n${task.trim()}` : task.trim();
    if (!text) throw new Error('Nothing was sent. The task is empty.');
    if (text.length > MAX_SENT) throw new Error(`Nothing was sent. The text is ${text.length} characters and the limit is ${MAX_SENT}. Shorten it.`);
    const choice = await ask(`Send this to ${this.label(to)}?\n\n${text}`);
    if (choice === 'no') throw new Error('Nothing was sent. The person said no.');
    if (choice === 'yes') return this.deliver(to, text);
    const id = randomUUID().slice(0, 8);
    this.drafts.set(id, { to, text, at: Date.now() });
    return `NOT SENT YET. Show the person the text below, word for word, and ask whether to send it to ${this.label(to)}. `
      + `Only after they say yes, call handoff_send with draft "${id}". To change it, call handoff again.\n\n---\n${text}\n---`;
  }

  async sendDraft(id: string): Promise<string> {
    const draft = this.drafts.get(id);
    this.drafts.delete(id); // one approval, one send
    if (!draft || Date.now() - draft.at > DRAFT_MS) throw new Error('Nothing was sent. That draft was already used or has expired. Call handoff again.');
    return this.deliver(draft.to, draft.text);
  }

  private label(to: Account): string {
    return to.name === 'default' ? LABEL[to.app] : `${LABEL[to.app]} (${to.name})`;
  }

  private async deliver(to: Account, text: string): Promise<string> {
    const answer = await this.send(to, text);
    if (!answer.trim()) throw new Error(`${this.label(to)} returned an empty answer.`);
    return wrapResult(`${this.label(to)}, which answered from the text sent to it, without tools or connectors`, answer.trim());
  }
}

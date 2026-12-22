import { homedir } from 'node:os';
import { join } from 'node:path';
import type { AccountEntry, Config } from './config.js';

export type App = AccountEntry['app'];
export interface Account { app: App; name: string; env: Record<string, string> }

export const DEFAULT_ACCOUNT = 'default';
const ROOT = join(homedir(), '.config', 'ai-bridge', 'accounts');

/** Each extra account gets its own folder, so its sign-in never mixes with the desktop app's. */
export const accountHome = (app: App, name: string) => join(ROOT, `${app}-${name}`);

const homeVar = { chatgpt: 'CODEX_HOME', claude: 'CLAUDE_CONFIG_DIR' } as const;

export const makeAccount = (app: App, name: string): Account => ({
  app, name, env: name === DEFAULT_ACCOUNT ? {} : { [homeVar[app]]: accountHome(app, name) },
});

export function listAccounts(cfg: Config): Account[] {
  return [
    makeAccount('chatgpt', DEFAULT_ACCOUNT),
    makeAccount('claude', DEFAULT_ACCOUNT),
    ...cfg.accounts.map((a) => makeAccount(a.app, a.name)),
  ];
}

export type Caller = App | 'gemini' | 'unknown';

/** MCP clients introduce themselves by name when they connect. */
export function callerFrom(clientName = ''): Caller {
  if (/codex|chatgpt|openai/i.test(clientName)) return 'chatgpt';
  if (/claude/i.test(clientName)) return 'claude';
  if (/gemini|antigravity/i.test(clientName)) return 'gemini';
  return 'unknown';
}

/** The calling app already has its own sign-in's connectors, so only the other accounts are worth pulling from. */
export const reachable = (accounts: Account[], caller: Caller) =>
  accounts.filter((a) => !(a.app === caller && a.name === DEFAULT_ACCOUNT));

export function pickAccount(accounts: Account[], app: App, name?: string): Account {
  const mine = accounts.filter((a) => a.app === app);
  if (!name) {
    const only = mine.find((a) => a.name === DEFAULT_ACCOUNT) ?? (mine.length === 1 ? mine[0] : undefined);
    if (only) return only;
    throw new Error(`Choose an account: ${mine.map((a) => a.name).join(', ') || 'none set up'}`);
  }
  const hit = mine.find((a) => a.name === name);
  if (!hit) throw new Error(`No ${app} account named "${name}". Available: ${mine.map((a) => a.name).join(', ')}`);
  return hit;
}

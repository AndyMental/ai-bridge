import type { Account } from './accounts.js';
import type { ChatGpt } from './chatgpt.js';
import { claudeAuth, claudeConnectors } from './claude.js';
import { findClaude, type Config } from './config.js';

export interface AccountStatus {
  app: string; account: string; signedIn: boolean;
  email?: string | null; plan?: string | null; usage?: string; connectors?: Record<string, number | string>; problem?: string;
}

const problem = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function accountStatus(cfg: Config, account: Account, chatgpt: (a: Account) => ChatGpt): Promise<AccountStatus> {
  const base = { app: account.app, account: account.name };
  let who: { email?: string | null; plan?: string | null } | null;
  try {
    who = account.app === 'chatgpt' ? await chatgpt(account).whoami() : await claudeAuth(findClaude(cfg), account.env);
  } catch (e) {
    return { ...base, signedIn: false, problem: problem(e) };
  }
  if (!who) return { ...base, signedIn: false };
  const problems: string[] = [];
  const attempt = <T>(p: Promise<T>) => p.catch((e: unknown) => (problems.push(problem(e)), undefined));
  const [usage, connectors] = await Promise.all([
    account.app === 'chatgpt' ? attempt(chatgpt(account).usage()) : 'not reported by Claude',
    attempt<Record<string, number | string>>(
      account.app === 'chatgpt' ? chatgpt(account).connectors() : claudeConnectors(findClaude(cfg), account.env)),
  ]);
  return { ...base, signedIn: true, ...who, usage, connectors, ...(problems.length ? { problem: problems.join('; ') } : {}) };
}

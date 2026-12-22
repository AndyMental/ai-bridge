import type { App } from './accounts.js';
import type { Found } from './detect.js';
import type { AccountStatus } from './status.js';

export type Step =
  | { kind: 'install'; app: App; text: string }
  | { kind: 'signin'; app: App; account: string; text: string }
  | { kind: 'register'; text: string }
  | { kind: 'reconnect'; app: App; text: string }
  | { kind: 'gemini'; text: string }
  | { kind: 'add'; app: App; text: string };

export const LABEL: Record<App, string> = { chatgpt: 'ChatGPT', claude: 'Claude' };
const DETECTED_AS: Record<App, string> = { chatgpt: 'ChatGPT / Codex', claude: 'Claude Code' };

export interface Machine { installed: Record<App, boolean>; found: Found[]; accounts: AccountStatus[] }

/** Turns what was found on this computer into the steps that apply to it: fixes first, extras last. */
export function planSteps({ installed, found, accounts }: Machine): { fixes: Step[]; extras: Step[] } {
  const apps = ['chatgpt', 'claude'] as const;
  const fixes: Step[] = [];
  const extras: Step[] = [];
  for (const app of apps) {
    if (!installed[app]) fixes.push({ kind: 'install', app, text: `Install ${LABEL[app]}'s command-line tool` });
  }
  for (const a of accounts.filter((x) => !x.signedIn)) {
    const app = a.app as App;
    fixes.push({ kind: 'signin', app, account: a.account, text: `Sign in to ${LABEL[app]} [${a.account}]` });
  }
  const unregistered = apps.filter(
    (app) => installed[app] && !found.find((f) => f.name === DETECTED_AS[app])?.mcpServers.includes('ai-bridge'));
  if (unregistered.length) {
    fixes.push({ kind: 'register', text: `Turn on the bridge in ${unregistered.map((a) => LABEL[a]).join(' and ')}` });
  }
  for (const a of accounts) {
    const broken = Object.entries(a.connectors ?? {}).filter(([, v]) => typeof v === 'string' && v !== 'Connected');
    if (broken.length) {
      extras.push({ kind: 'reconnect', app: a.app as App,
        text: `Fix ${LABEL[a.app as App]} [${a.account}] connectors: ${broken.map(([n, v]) => `${n} (${String(v).toLowerCase()})`).join(', ')}` });
    }
  }
  if (found.some((f) => f.name === 'Gemini website')) extras.push({ kind: 'gemini', text: 'Open Gemini in your browser to check which Google account it uses' });
  for (const app of apps) if (installed[app]) extras.push({ kind: 'add', app, text: `Add another ${LABEL[app]} account, e.g. work` });
  return { fixes, extras };
}

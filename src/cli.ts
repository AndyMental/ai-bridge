#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { z } from 'zod';
import { accountHome, DEFAULT_ACCOUNT, listAccounts, makeAccount, type Account, type App } from './accounts.js';
import { ChatGpt } from './chatgpt.js';
import { AccountEntrySchema, findClaude, findCodex, loadConfig, saveConfig } from './config.js';
import { detect } from './detect.js';
import { openCommand } from './platform.js';
import { LABEL, planSteps, type Machine, type Step } from './plan.js';
import { register } from './register.js';
import { accountStatus } from './status.js';

const APPS = {
  chatgpt: { find: findCodex, login: ['login'], pkg: '@openai/codex', url: 'https://chatgpt.com/download' },
  claude: { find: findClaude, login: ['auth', 'login'], pkg: '@anthropic-ai/claude-code', url: 'https://claude.com/download' },
} as const;

const installed = (app: App) => { try { return APPS[app].find(loadConfig()); } catch { return undefined; } };

async function scan(quiet = false): Promise<Machine> {
  if (!quiet) console.log('Checking this computer...');
  const cfg = loadConfig();
  const clients = new Map<string, ChatGpt>();
  const chatgptFor = (a: Account) => {
    const client = clients.get(a.name) ?? new ChatGpt(() => findCodex(cfg), a.env);
    clients.set(a.name, client);
    return client;
  };
  const has = { chatgpt: !!installed('chatgpt'), claude: !!installed('claude') };
  const accounts = await Promise.all(
    listAccounts(cfg).filter((a) => has[a.app]).map((a) => accountStatus(cfg, a, chatgptFor)));
  for (const c of clients.values()) c.close();
  return { installed: has, found: detect(), accounts };
}

function show({ found, accounts }: Machine): void {
  console.log('\nAI tools found:');
  for (const f of found) {
    console.log(`  • ${f.name} (${f.installed.join(', ')}): ${f.route}`);
    if (f.mcpServers.length) console.log(`      local MCP servers: ${f.mcpServers.join(', ')}`);
  }
  console.log('\nAccounts:');
  for (const r of accounts) {
    const title = `${LABEL[r.app as App]} [${r.account}]`;
    if (!r.signedIn) { console.log(`✘ ${title}: not signed in${r.problem ? ` (${r.problem})` : ''}`); continue; }
    console.log(`✔ ${title}: ${r.email ?? 'signed in'}, plan ${r.plan ?? 'unknown'}, usage ${r.usage ?? 'unknown'}`);
    console.log(`    connectors: ${Object.entries(r.connectors ?? {}).filter(([, v]) => typeof v === 'number' || v === 'Connected').map(([k]) => k).join(', ') || 'none'}`);
    if (r.problem) console.log(`    problem: ${r.problem}`);
  }
  if (!accounts.length) console.log('  none yet');
}

/** One prompt at a time, so sign-in programs get the terminal to themselves. Closed input counts as no. */
async function ask(question: string): Promise<string> {
  if (process.stdin.readableEnded) return 'no';
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await Promise.race([rl.question(question), once(rl, 'close').then(() => 'no')])).trim().toLowerCase();
  } finally {
    rl.close();
  }
}

/** Sign-ins happen in the user's browser; this tool never sees the password. */
function signIn(app: App, account: string): void {
  const env = { ...process.env, ...makeAccount(app, account).env };
  const { file, pre } = APPS[app].find(loadConfig());
  const res = spawnSync(file, [...pre, ...APPS[app].login], { stdio: 'inherit', env });
  if (res.status !== 0) throw new Error('Sign-in did not finish.');
}

function add(appArg?: string, nameArg?: string): void {
  const entry = AccountEntrySchema.parse({ app: appArg, name: nameArg });
  mkdirSync(accountHome(entry.app, entry.name), { recursive: true, mode: 0o700 });
  signIn(entry.app, entry.name);
  const cfg = loadConfig();
  if (!cfg.accounts.some((a) => a.app === entry.app && a.name === entry.name)) {
    saveConfig({ ...cfg, accounts: [...cfg.accounts, entry] });
  }
  console.log(`Added ${entry.app} account "${entry.name}". Restart Claude and ChatGPT to use it.`);
}

/** Runs one step. True means the computer changed and should be checked again. */
async function run(step: Step): Promise<boolean> {
  switch (step.kind) {
    case 'install': {
      const { pkg, url } = APPS[step.app];
      if (!/^y/.test(await ask(`This installs the official npm package ${pkg}. The desktop app is at ${url}. Install the package? [y/N] `))) return false;
      if (spawnSync(`npm install -g ${pkg}`, { stdio: 'inherit', shell: true }).status !== 0) throw new Error('The install did not finish.');
      return true;
    }
    case 'signin': signIn(step.app, step.account); return true;
    case 'register': register(); return true;
    case 'reconnect':
      console.log(`Open ${LABEL[step.app]} > Settings > Connectors and reconnect them there. Then run setup again.`);
      return false;
    case 'gemini':
      if (spawnSync(...openCommand('https://gemini.google.com/app'), { stdio: 'ignore' }).status !== 0) console.log('Open https://gemini.google.com/app in your browser.');
      console.log('Check the account at the bottom left. To use a work account, switch to it there.');
      return false;
    case 'add': add(step.app, await ask('Short name for it, e.g. work: ')); return true;
  }
}

const explain = (e: unknown) =>
  e instanceof z.ZodError ? e.issues.map((i) => i.message).join('; ') : e instanceof Error ? e.message : String(e);

async function setup(): Promise<void> {
  let machine = await scan();
  show(machine);
  const skipped = new Set<string>();
  for (;;) {
    const { fixes, extras } = planSteps(machine);
    // Walk through what is missing without being asked; the menu below is for the rest.
    const next = process.stdin.isTTY ? fixes.find((s) => !skipped.has(s.text)) : undefined;
    if (next) {
      skipped.add(next.text); // each one is offered once, even if it fails
      // Installing asks for itself, and turning the bridge on is what this program is for.
      const go = next.kind === 'install' || next.kind === 'register' || !/^n/.test(await ask(`\n${next.text} now? [Y/n] `));
      console.log(`\n${go ? next.text : 'Skipped'}...`);
      try {
        if (go && (await run(next))) { machine = await scan(); show(machine); }
      } catch (e) {
        console.error(explain(e));
      }
      continue;
    }
    const steps = [...fixes, ...extras];
    console.log(fixes.length ? '\nNeeded on this computer:' : '\n✔ Everything needed is set up.');
    steps.forEach((s, i) => {
      if (i === fixes.length) console.log('Optional:');
      console.log(`  ${i + 1}. ${s.text}`);
    });
    if (!process.stdin.isTTY) return;
    const answer = await ask('Type a number, or press Enter to finish: ');
    if (!answer || answer === 'no') return;
    const step = /^\d+$/.test(answer) ? steps[Number(answer) - 1] : undefined;
    if (!step) { console.log(`Type a number from 1 to ${steps.length}.`); continue; }
    try {
      if (await run(step)) { machine = await scan(); show(machine); }
    } catch (e) {
      console.error(explain(e));
    }
  }
}

const [cmd, ...rest] = process.argv.slice(2);
try {
  if (cmd === 'doctor' && rest[0] === '--json') {
    const machine = await scan(true);
    const { fixes, extras } = planSteps(machine);
    console.log(JSON.stringify({ ready: fixes.length === 0, needed: fixes, optional: extras, ...machine }, null, 2));
  } else if (cmd === 'doctor') show(await scan());
  else if (cmd === 'signin') signIn(AccountEntrySchema.shape.app.parse(rest[0]), DEFAULT_ACCOUNT);
  else if (cmd === 'register') register();
  else if (cmd === 'setup') await setup();
  else if (cmd === 'add') add(rest[0], rest[1]);
  else console.log('Usage: npm run gateway -- doctor [--json] | setup | register | signin <chatgpt|claude> | add <chatgpt|claude> <name>');
} catch (e) {
  console.error(explain(e));
  process.exitCode = 1;
}

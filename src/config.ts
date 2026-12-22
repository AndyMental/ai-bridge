import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { claudeBundled, codexBundled, findOnPath, resolveProgram, thisMachine, type Program } from './platform.js';

const reads = (connector: string, tools: string[]) => tools.map((t) => `mcp__claude_ai_${connector}__${t}`);

/** Claude connectors can't be called directly, so headless Claude gets exactly these read tools and nothing else. */
export const DEFAULT_CLAUDE_TOOLS = [
  ...reads('Gmail', ['search_threads', 'get_thread', 'get_message', 'list_labels', 'list_drafts', 'get_draft']),
  ...reads('Google_Drive', [
    'search_files', 'read_file_content', 'get_file_metadata', 'list_recent_files', 'list_shared_drives',
  ]),
  ...reads('Google_Calendar', ['list_calendars', 'list_events', 'search_events', 'get_event']),
  ...reads('Notion', ['notion-search', 'notion-fetch']),
  // Google's official Chat MCP server, added in Claude as a custom connector named "Chat" or "Google Chat".
  ...['Chat', 'Google_Chat'].flatMap((c) =>
    reads(c, ['search_conversations', 'search_messages', 'list_messages', 'list_memberships'])),
];

export const AccountEntrySchema = z.object({
  app: z.enum(['chatgpt', 'claude']),
  name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,30}$/, 'use lowercase letters, digits and hyphens')
    .refine((n) => n !== 'default', '"default" is the desktop app\'s own sign-in'),
});
export type AccountEntry = z.infer<typeof AccountEntrySchema>;

const ConfigSchema = z
  .object({
    codexBin: z.string().optional(),
    claudeBin: z.string().optional(),
    /** Folders where the installer saw the command-line tools. Apps start the bridge with a shorter PATH. */
    searchDirs: z.array(z.string()).default([]),
    claudeModel: z.string().default('sonnet'),
    /** Extra READ tools headless Claude may use, e.g. "mcp__claude_ai_Slack__search". No wildcards. */
    extraClaudeTools: z
      .array(z.string().regex(/^mcp__[\w-]+__[\w-]+$/, 'must be one exact mcp__server__tool name'))
      .default([]),
    /** Let the bridge use connectors that other apps on this computer have set up. */
    localConnectors: z.boolean().default(true),
    /** Extra sign-ins, added with `npm run gateway -- add`. */
    accounts: z.array(AccountEntrySchema).default([]),
  })
  .strict();
export type Config = z.infer<typeof ConfigSchema>;

export const CONFIG_PATH = join(homedir(), '.config', 'ai-bridge', 'config.json');

export function parseConfig(raw: unknown): Config {
  return ConfigSchema.parse(raw);
}

export function loadConfig(path = CONFIG_PATH): Config {
  return parseConfig(existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {});
}

export function saveConfig(cfg: Config, path = CONFIG_PATH): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(cfg, null, 2)}\n`, { mode: 0o600 });
}

function find(what: string, npmPackage: string, candidates: (string | undefined)[]): Program {
  for (const c of candidates) {
    const program = c ? resolveProgram(c, npmPackage) : undefined;
    if (program) return program;
  }
  throw new Error(`${what} not found on this computer. Install it, or set its path in ${CONFIG_PATH}.`);
}

export const findCodex = (cfg: Config): Program =>
  find('The ChatGPT app or Codex command-line tool', '@openai/codex',
    [cfg.codexBin, ...codexBundled(), ...findOnPath('codex', thisMachine(), cfg.searchDirs)]);

export const findClaude = (cfg: Config): Program =>
  find('The Claude Code command-line tool', '@anthropic-ai/claude-code',
    [cfg.claudeBin, ...findOnPath('claude', thisMachine(), cfg.searchDirs), ...claudeBundled()]);

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { z } from 'zod';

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
    claudeModel: z.string().default('sonnet'),
    /** Extra READ tools headless Claude may use, e.g. "mcp__claude_ai_Slack__search". No wildcards. */
    extraClaudeTools: z
      .array(z.string().regex(/^mcp__[\w-]+__[\w-]+$/, 'must be one exact mcp__server__tool name'))
      .default([]),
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

function firstExisting(candidates: (string | undefined)[], what: string): string {
  const hit = candidates.find((c): c is string => !!c && existsSync(c));
  if (!hit) throw new Error(`${what} not found on this computer. Set its path in ${CONFIG_PATH}.`);
  return hit;
}

// Desktop apps start MCP servers with a minimal PATH, so well-known locations are checked too.
const onPath = (bin: string) => (process.env.PATH ?? '').split(delimiter).filter(Boolean).map((d) => join(d, bin));

export function findCodex(cfg: Config): string {
  const apps = ['/Applications', join(homedir(), 'Applications')];
  return firstExisting(
    [
      cfg.codexBin,
      ...apps.map((a) => join(a, 'ChatGPT.app/Contents/Resources/codex-cli/bin/codex')),
      ...apps.map((a) => join(a, 'Codex.app/Contents/Resources/codex')),
      ...onPath('codex'),
      '/opt/homebrew/bin/codex',
      '/usr/local/bin/codex',
    ],
    'The ChatGPT app (or Codex CLI)',
  );
}

export function findClaude(cfg: Config): string {
  // Claude Desktop keeps its own copy of the CLI, one folder per version.
  const bundled = join(homedir(), 'Library/Application Support/Claude/claude-code');
  const versions = existsSync(bundled)
    ? readdirSync(bundled).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    : [];
  return firstExisting(
    [
      cfg.claudeBin,
      join(homedir(), '.local/bin/claude'),
      ...onPath('claude'),
      '/opt/homebrew/bin/claude',
      '/usr/local/bin/claude',
      ...versions.flatMap((v) => [
        join(bundled, v, 'claude.app/Contents/MacOS/claude'),
        join(bundled, v, 'claude'),
      ]),
    ],
    'The Claude Code CLI',
  );
}

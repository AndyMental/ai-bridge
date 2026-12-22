import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { z } from 'zod';

interface Known { name: string; apps?: string[]; bins?: string[]; configs?: string[]; route: string }

const NOT_YET = 'found, but the bridge cannot pull from it yet';
/** Add a line here to teach the bridge about another AI tool. Config paths are relative to the home folder. */
export const KNOWN: Known[] = [
  { name: 'ChatGPT / Codex', apps: ['ChatGPT', 'Codex'], bins: ['codex'], configs: ['.codex/config.toml'], route: 'direct' },
  { name: 'Claude Code', bins: ['claude'], configs: ['.claude.json'], route: 'direct' },
  { name: 'Claude Desktop', apps: ['Claude'], configs: ['Library/Application Support/Claude/claude_desktop_config.json'], route: 'through Claude Code' },
  { name: 'Gemini app', apps: ['Gemini'], route: NOT_YET },
  { name: 'Gemini CLI', bins: ['gemini'], configs: ['.gemini/settings.json'], route: NOT_YET },
  { name: 'Antigravity', apps: ['Antigravity', 'Antigravity IDE'], bins: ['agy', 'antigravity'], configs: ['.gemini/config/mcp_config.json', '.gemini/antigravity/mcp_config.json'], route: NOT_YET },
  { name: 'Cursor', apps: ['Cursor'], bins: ['cursor-agent'], configs: ['.cursor/mcp.json'], route: NOT_YET },
  { name: 'VS Code', apps: ['Visual Studio Code'], configs: ['Library/Application Support/Code/User/mcp.json'], route: NOT_YET },
  { name: 'Windsurf', apps: ['Windsurf'], configs: ['.codeium/windsurf/mcp_config.json'], route: NOT_YET },
  { name: 'GitHub Copilot CLI', bins: ['copilot'], configs: ['.copilot/mcp-config.json'], route: NOT_YET },
  { name: 'Perplexity', apps: ['Perplexity'], route: NOT_YET },
  { name: 'Ollama', apps: ['Ollama'], bins: ['ollama'], route: NOT_YET },
  { name: 'LM Studio', apps: ['LM Studio'], bins: ['lms'], configs: ['.lmstudio/mcp.json'], route: NOT_YET },
];
const BROWSERS = ['Google Chrome', 'Microsoft Edge', 'Brave Browser', 'Arc'];

export interface Found { name: string; installed: string[]; route: string; mcpServers: string[] }

const JsonConfig = z.object({ mcpServers: z.record(z.string(), z.unknown()).optional(), servers: z.record(z.string(), z.unknown()).optional() });

/** Server names only: these files can hold keys, so nothing else is read out of them. */
export function serverNames(path: string, text: string): string[] {
  if (path.endsWith('.toml')) {
    return [...new Set([...text.matchAll(/^\[mcp_servers\.(?:"([^"]+)"|([\w-]+))/gm)].map((m) => m[1] ?? m[2] ?? ''))];
  }
  try {
    const cfg = JsonConfig.parse(JSON.parse(text));
    return Object.keys(cfg.mcpServers ?? cfg.servers ?? {});
  } catch {
    return [];
  }
}

export function detect(home = homedir(), path = process.env.PATH ?? '', appRoots = ['/Applications', join(home, 'Applications')]): Found[] {
  const binDirs = [...new Set([...path.split(delimiter).filter(Boolean), join(home, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin'])];
  const apps = (names: string[]) => names.filter((n) => appRoots.some((r) => existsSync(join(r, `${n}.app`))));
  const found = KNOWN.flatMap((k): Found[] => {
    const installed = [
      ...apps(k.apps ?? []).map((n) => `${n}.app`),
      ...(k.bins ?? []).filter((b) => binDirs.some((d) => existsSync(join(d, b)))).map((b) => `${b} command`),
    ];
    if (!installed.length) return [];
    const mcpServers = (k.configs ?? []).map((c) => join(home, c)).filter((c) => existsSync(c))
      .flatMap((c) => serverNames(c, readFileSync(c, 'utf8')));
    return [{ name: k.name, installed, route: k.route, mcpServers: [...new Set(mcpServers)] }];
  });
  const browsers = apps(BROWSERS);
  if (browsers.length) {
    found.push({ name: 'Gemini website', installed: browsers.map((b) => `${b}.app`), mcpServers: [],
      route: 'through your signed-in browser; the sign-in is checked when it is used' });
  }
  return found;
}

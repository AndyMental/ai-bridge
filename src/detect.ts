import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { z } from 'zod';
import { appData, claudeDesktopDirs, findOnPath, installedApps, thisMachine, type Machine } from './platform.js';

interface Known { name: string; apps?: string[]; bins?: string[]; configs?: string[]; route: string }

const NOT_YET = 'found, but the bridge cannot pull from it yet';
const ITS_CONNECTORS = 'its own connectors, through local_find_tools';
/** Add a line here to teach the bridge about another AI tool. Config paths are relative to the home folder; {appdata} is
 * where desktop apps keep settings on each system. */
export const KNOWN: Known[] = [
  { name: 'ChatGPT / Codex', apps: ['ChatGPT', 'Codex'], bins: ['codex'], configs: ['.codex/config.toml'], route: 'direct' },
  { name: 'Claude Code', bins: ['claude'], configs: ['.claude.json'], route: 'direct' },
  { name: 'Claude Desktop', apps: ['Claude'], configs: ['{claude}/claude_desktop_config.json'], route: 'through Claude Code' },
  { name: 'Gemini app', apps: ['Gemini'], route: NOT_YET },
  { name: 'Gemini CLI', bins: ['gemini'], configs: ['.gemini/settings.json'], route: ITS_CONNECTORS },
  { name: 'Antigravity', apps: ['Antigravity', 'Antigravity IDE'], bins: ['agy', 'antigravity'], configs: ['.gemini/config/mcp_config.json', '.gemini/antigravity/mcp_config.json'], route: ITS_CONNECTORS },
  { name: 'Cursor', apps: ['Cursor'], bins: ['cursor-agent'], configs: ['.cursor/mcp.json'], route: ITS_CONNECTORS },
  { name: 'VS Code', apps: ['Visual Studio Code'], configs: ['{appdata}/Code/User/mcp.json'], route: ITS_CONNECTORS },
  { name: 'Windsurf', apps: ['Windsurf'], configs: ['.codeium/windsurf/mcp_config.json'], route: ITS_CONNECTORS },
  { name: 'GitHub Copilot CLI', bins: ['copilot'], configs: ['.copilot/mcp-config.json'], route: ITS_CONNECTORS },
  { name: 'Perplexity', apps: ['Perplexity'], route: NOT_YET },
  { name: 'Ollama', apps: ['Ollama'], bins: ['ollama'], route: NOT_YET },
  { name: 'LM Studio', apps: ['LM Studio'], bins: ['lms'], configs: ['.lmstudio/mcp.json'], route: ITS_CONNECTORS },
];
const BROWSERS = ['Google Chrome', 'Microsoft Edge', 'Brave Browser', 'Brave', 'Arc', 'Chromium', 'Chromium Web Browser'];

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

/** Every known app's settings files, whether or not they exist. */
export const configFiles = (m = thisMachine()): { app: string; path: string }[] =>
  KNOWN.flatMap((k) => (k.configs ?? []).flatMap((c) => configPaths(c, m)).map((path) => ({ app: k.name, path })));

function configPaths(c: string, m: Machine): string[] {
  if (c.startsWith('{claude}')) return claudeDesktopDirs(m).map((d) => join(d, basename(c)));
  return [c.startsWith('{appdata}') ? join(appData(m), c.slice(10)) : join(m.home, c)];
}

export function detect(m = thisMachine(), appRoots?: string[]): Found[] {
  const present = new Set(installedApps(m, appRoots));
  const apps = (names: string[]) => names.filter((n) => present.has(n)).map((n) => `${n} app`);
  const found = KNOWN.flatMap((k): Found[] => {
    const installed = [...apps(k.apps ?? []), ...(k.bins ?? []).filter((b) => findOnPath(b, m).length).map((b) => `${b} command`)];
    if (!installed.length) return [];
    const mcpServers = (k.configs ?? []).flatMap((c) => configPaths(c, m)).filter((c) => existsSync(c))
      .flatMap((c) => serverNames(c, readFileSync(c, 'utf8')));
    return [{ name: k.name, installed, route: k.route, mcpServers: [...new Set(mcpServers)] }];
  });
  const browsers = apps(BROWSERS);
  if (browsers.length) {
    found.push({ name: 'Gemini website', installed: browsers, mcpServers: [],
      route: 'through your signed-in browser; the sign-in is checked when it is used' });
  }
  return found;
}

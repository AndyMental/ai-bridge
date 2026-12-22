import { existsSync, readFileSync } from 'node:fs';
import { delimiter, dirname } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { parse as parseToml } from 'smol-toml';
import { z } from 'zod';
import type { Caller } from './accounts.js';
import { configFiles } from './detect.js';
import { binDirs, thisMachine } from './platform.js';
import { ConnectorToolSchema, isReadOnly, type ConnectorTool } from './tools.js';

const IDLE_MS = 5 * 60_000;
const START_MS = 60_000;
const CALL_MS = 90_000;

const Strings = z.record(z.string(), z.string());
const Entry = z.object({
  command: z.string().optional(), args: z.array(z.string()).optional(), env: Strings.optional(), cwd: z.string().optional(),
  url: z.string().optional(), serverUrl: z.string().optional(), httpUrl: z.string().optional(),
  headers: Strings.optional(), http_headers: Strings.optional(),
  disabled: z.boolean().optional(), enabled: z.boolean().optional(),
});
const File = z.object({
  mcpServers: z.record(z.string(), z.unknown()).optional(),
  servers: z.record(z.string(), z.unknown()).optional(),
  mcp_servers: z.record(z.string(), z.unknown()).optional(),
});

export type Launch =
  | { kind: 'program'; command: string; args: string[]; env: Record<string, string>; cwd?: string }
  | { kind: 'web'; url: string; headers: Record<string, string> };
/** `launch` can hold keys. Never print it or return it to an app. */
export interface LocalServer { name: string; apps: string[]; launch: Launch }

/** Connectors in one app's settings file. Skips this bridge, switched-off entries and anything it can't start. */
export function parseServers(path: string, text: string): { name: string; launch: Launch }[] {
  let raw: unknown;
  try { raw = path.endsWith('.toml') ? parseToml(text) : JSON.parse(text); } catch { return []; }
  const file = File.safeParse(raw);
  if (!file.success) return [];
  const all = file.data.mcpServers ?? file.data.servers ?? file.data.mcp_servers ?? {};
  return Object.entries(all).flatMap(([name, value]): { name: string; launch: Launch }[] => {
    const e = Entry.safeParse(value);
    if (!e.success || name === 'ai-bridge' || CONTROL_SERVERS.test(name) || e.data.disabled || e.data.enabled === false) return [];
    // Values like ${input:key} are filled in by the other app, which the bridge can't do.
    if (/\$\{[^}]+\}/.test(JSON.stringify(value))) return [];
    const { command, args = [], env = {}, cwd } = e.data;
    if (command) return [{ name, launch: { kind: 'program' as const, command, args, env, ...(cwd ? { cwd } : {}) } }];
    const url = e.data.url ?? e.data.serverUrl ?? e.data.httpUrl;
    if (!url || !/^https?:\/\//.test(url)) return [];
    return [{ name, launch: { kind: 'web' as const, url, headers: e.data.headers ?? e.data.http_headers ?? {} } }];
  });
}

/** One entry per connector. Two apps that use one name for different things get "name@app". */
export function mergeServers(files: { app: string; path: string; text: string }[]): LocalServer[] {
  const merged: LocalServer[] = [];
  for (const { app, path, text } of files) {
    for (const { name, launch } of parseServers(path, text)) {
      const same = merged.find((s) => s.name === name);
      if (!same) merged.push({ name, apps: [app], launch });
      else if (JSON.stringify(same.launch) === JSON.stringify(launch)) { if (!same.apps.includes(app)) same.apps.push(app); }
      else merged.push({ name: `${name}@${app}`, apps: [app], launch });
    }
  }
  return merged;
}

const ownApp: Record<Caller, RegExp> = { chatgpt: /^ChatGPT/, claude: /^Claude/, gemini: /^(Gemini|Antigravity)/, unknown: /^$/ };

/** Connectors the calling app doesn't already have. */
export function localServers(caller: Caller, files = configFiles().filter((f) => existsSync(f.path)).map((f) => ({ ...f, text: readFileSync(f.path, 'utf8') }))): LocalServer[] {
  return mergeServers(files).filter((s) => !s.apps.some((a) => ownApp[caller].test(a)));
}

/** Tools that drive this computer or run code. Some label themselves read-only, so the label isn't enough. */
const CONTROL_SERVERS = /^(node_repl|computer-use|playwright.*|puppeteer.*|chrome-devtools.*|desktop-commander)$/i;
const CODE_NAME = /(^|[_.\-/])(js|javascript|python|bash|shell|terminal|eval|evaluate|repl|exec|run_?code|run_?command|execute_?code|execute_?command)($|[_.\-/])/i;
const CODE_INPUT = /^(code|script|command|cmd|shell|javascript|python|expression)$/i;

export function runsCode(t: ConnectorTool): boolean {
  const schema = z.object({ properties: z.record(z.string(), z.unknown()).optional() }).safeParse(t.inputSchema);
  const inputs = schema.success ? Object.keys(schema.data.properties ?? {}) : [];
  return CODE_NAME.test(t.name) || inputs.some((i) => CODE_INPUT.test(i));
}

interface Open { client: Client; tools: ConnectorTool[]; idle?: NodeJS.Timeout }

/** Runs connectors that other apps have set up on this computer. Starts one only when it is asked for by name. */
export class LocalConnectors {
  private open = new Map<string, Promise<Open>>();

  constructor(private readonly servers: () => LocalServer[], private readonly searchDirs: string[] = []) {}

  async tools(name: string): Promise<ConnectorTool[]> {
    return (await this.connect(name)).tools;
  }

  async call(name: string, tool: string, args: Record<string, unknown>): Promise<string> {
    const { client, tools } = await this.connect(name);
    const hit = tools.find((t) => t.name === tool);
    if (!hit) throw new Error(`"${name}" has no tool named "${tool}". Use local_find_tools first.`);
    if (!isReadOnly(hit)) throw new Error(`"${tool}" is not labelled read-only, so the bridge won't run it.`);
    const res = await client.callTool({ name: tool, arguments: args }, undefined, { timeout: CALL_MS });
    const parts = z.array(z.object({ type: z.string(), text: z.string().optional() }).passthrough()).default([]).parse(res.content);
    const text = parts.map((p) => (p.type === 'text' ? p.text ?? '' : `[${p.type} content omitted]`)).join('\n')
      || JSON.stringify(res.structuredContent ?? null);
    if (res.isError) throw new Error(`${name} returned an error: ${text.slice(0, 2000)}`);
    return text;
  }

  close(): void {
    for (const [name, p] of this.open) this.drop(name, p);
  }

  private async connect(name: string): Promise<Open> {
    const server = this.servers().find((s) => s.name === name);
    if (!server) throw new Error(`No connector named "${name}". Available: ${this.servers().map((s) => s.name).join(', ') || 'none'}`);
    let p = this.open.get(name);
    if (!p) {
      p = this.start(server);
      this.open.set(name, p);
      p.catch(() => this.open.delete(name));
    }
    const current = p;
    const conn = await current;
    clearTimeout(conn.idle);
    conn.idle = setTimeout(() => this.drop(name, current), IDLE_MS);
    conn.idle.unref();
    return conn;
  }

  private drop(name: string, p: Promise<Open>): void {
    if (this.open.get(name) === p) this.open.delete(name);
    p.then((c) => { clearTimeout(c.idle); return c.client.close(); }).catch(() => undefined);
  }

  private async start({ name, apps, launch }: LocalServer): Promise<Open> {
    const client = new Client({ name: 'ai-bridge', version: '0.1.0' });
    try {
      await client.connect(this.transport(launch), { timeout: START_MS });
      const tools: ConnectorTool[] = [];
      let cursor: string | undefined;
      do {
        const page = await client.listTools(cursor ? { cursor } : {}, { timeout: START_MS });
        tools.push(...page.tools.map((t) => ({ ...ConnectorToolSchema.parse(t), _meta: { connector_name: name } }))
          .filter((t) => !runsCode(t)));
        cursor = page.nextCursor;
      } while (cursor);
      client.onclose = () => this.open.delete(name);
      return { client, tools };
    } catch {
      // The original error can quote the command line or web address, which may hold keys.
      await client.close().catch(() => undefined);
      throw new Error(`Could not start "${name}", which is set up in ${apps.join(' and ')}. Check that it works there. ${
        launch.kind === 'web' ? 'If it needs a sign-in, only that app can use it for now.' : 'Its program may be missing or need a setting.'}`);
    }
  }

  private transport(launch: Launch) {
    if (launch.kind === 'web') return new StreamableHTTPClientTransport(new URL(launch.url), { requestInit: { headers: launch.headers } });
    const inherited = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined && e[0].toUpperCase() !== 'PATH'));
    const path = [...new Set([...binDirs(thisMachine()), ...this.searchDirs, dirname(process.execPath)])].join(delimiter);
    return new StdioClientTransport({
      command: launch.command, args: launch.args, env: { ...inherited, PATH: path, ...launch.env }, stderr: 'ignore', ...(launch.cwd ? { cwd: launch.cwd } : {}),
    });
  }
}

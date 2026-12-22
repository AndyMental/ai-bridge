import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { tmpdir } from 'node:os';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import type { Program } from './platform.js';
import { appOf, ConnectorToolSchema, isReadOnly, type ConnectorTool } from './tools.js';

const APPS = 'codex_apps';
const IDLE_MS = 5 * 60_000;
const CATALOG_MS = 5 * 60_000;

const Message = z.object({
  id: z.union([z.number(), z.string()]).nullish(),
  method: z.string().nullish(),
  result: z.unknown(),
  error: z.object({ message: z.string() }).passthrough().nullish(),
});
const Status = z.object({
  data: z.array(
    z.object({ name: z.string(), tools: z.record(z.string(), z.unknown()), toolsError: z.string().nullish() }).passthrough(),
  ),
});
const Thread = z.object({ thread: z.object({ id: z.string() }).passthrough() }).passthrough();
const CallResult = z.object({
  content: z.array(z.unknown()).default([]),
  structuredContent: z.unknown(),
  isError: z.boolean().nullish(),
});
const AccountRead = z.object({
  account: z.object({ email: z.string().nullish(), planType: z.string().nullish() }).passthrough().nullish(),
});
const Window = z.object({ usedPercent: z.number(), windowDurationMins: z.number().nullish(), resetsAt: z.number().nullish() }).nullish();
const Limits = z.object({ rateLimits: z.object({ primary: Window, secondary: Window }).passthrough() });

export function describeUsage(raw: unknown): string {
  const { primary, secondary } = Limits.parse(raw).rateLimits;
  const parts = [primary, secondary].flatMap((w) => {
    if (!w) return [];
    const span = w.windowDurationMins ? ` of the ${Math.round(w.windowDurationMins / 60)}h limit` : '';
    const reset = w.resetsAt ? `, resets ${new Date(w.resetsAt * 1000).toISOString().slice(0, 16)}Z` : '';
    return [`${w.usedPercent}% used${span}${reset}`];
  });
  return parts.join('; ') || 'no limit reported';
}

const TextPart = z.object({ type: z.literal('text'), text: z.string() });

interface Pending { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }

/** Talks to the app-server that ships inside the ChatGPT desktop app, reusing its sign-in. */
export class ChatGpt {
  private child?: ChildProcessWithoutNullStreams;
  private ready?: Promise<string>;
  private pending = new Map<number, Pending>();
  private nextId = 0;
  private idle?: NodeJS.Timeout;
  private catalog?: { at: number; tools: ConnectorTool[] };

  constructor(private readonly bin: () => Program, private readonly env: Record<string, string> = {}) {}

  async tools(): Promise<ConnectorTool[]> {
    if (this.catalog && Date.now() - this.catalog.at < CATALOG_MS) return this.catalog.tools;
    await this.connect();
    const res = Status.parse(
      await this.request('mcpServerStatus/list', { serverName: APPS, limit: 10, detail: 'toolsAndAuthOnly' }),
    );
    const server = res.data.find((s) => s.name === APPS);
    if (!server) throw new Error('ChatGPT returned no connectors. Open the ChatGPT app and check you are signed in.');
    if (server.toolsError) throw new Error(`ChatGPT could not list its connectors: ${server.toolsError}`);
    const tools = Object.values(server.tools).map((t) => ConnectorToolSchema.parse(t));
    if (tools.length) this.catalog = { at: Date.now(), tools };
    return tools;
  }

  /** Null when nobody is signed in. */
  async whoami(): Promise<{ email?: string | null; plan?: string | null } | null> {
    await this.connect();
    const { account } = AccountRead.parse(await this.request('account/read', { refreshToken: false }));
    return account ? { email: account.email, plan: account.planType } : null;
  }

  async usage(): Promise<string> {
    await this.connect();
    return describeUsage(await this.request('account/rateLimits/read', {}));
  }

  async connectors(): Promise<Record<string, number>> {
    const counts: Record<string, number> = {};
    for (const t of (await this.tools()).filter(isReadOnly)) counts[appOf(t)] = (counts[appOf(t)] ?? 0) + 1;
    return counts;
  }

  async call(name: string, args: Record<string, unknown>): Promise<string> {
    const tool = (await this.tools()).find((t) => t.name === name);
    if (!tool) throw new Error(`No ChatGPT connector tool named "${name}". Use chatgpt_find_tools first.`);
    if (!isReadOnly(tool)) throw new Error(`"${name}" can change data. This bridge is read-only.`);
    const threadId = await this.connect();
    const res = CallResult.parse(
      await this.request('mcpServer/tool/call', { threadId, server: APPS, tool: name, arguments: args }),
    );
    const parts = res.content.map((c) => {
      const text = TextPart.safeParse(c);
      if (text.success) return text.data.text;
      const type = z.object({ type: z.string() }).safeParse(c);
      return `[${type.success ? type.data.type : 'unknown'} content omitted]`;
    });
    const text = parts.join('\n') || JSON.stringify(res.structuredContent ?? null);
    if (res.isError) throw new Error(`ChatGPT connector error: ${text.slice(0, 2000)}`);
    return text;
  }

  close(): void {
    clearTimeout(this.idle);
    const child = this.child;
    this.reset(new Error('ChatGPT connection closed'));
    child?.kill();
  }

  private connect(): Promise<string> {
    this.ready ??= this.start().catch((e: unknown) => {
      this.close();
      throw e;
    });
    return this.ready;
  }

  private async start(): Promise<string> {
    const { file, pre } = this.bin();
    const child = spawn(file, [...pre, 'app-server'], { stdio: 'pipe', windowsHide: true, cwd: tmpdir(), env: { ...process.env, ...this.env } });
    this.child = child;
    const died = (e: Error) => {
      if (this.child === child) this.reset(e);
    };
    child.on('error', died);
    child.on('exit', (code) => died(new Error(`ChatGPT app-server exited (code ${code})`)));
    child.stdin.on('error', died);
    child.stderr.resume();
    createInterface({ input: child.stdout }).on('line', (line) => this.onLine(line));

    await this.request('initialize', {
      clientInfo: { name: 'ai-bridge', version: '0.1.0' },
      capabilities: { experimentalApi: true },
    });
    this.write({ method: 'initialized' });
    const { thread } = Thread.parse(
      await this.request('thread/start', {
        ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never', cwd: tmpdir(),
      }),
    );
    return thread.id;
  }

  private onLine(line: string): void {
    let json: unknown;
    try { json = JSON.parse(line); } catch { return; }
    const msg = Message.safeParse(json);
    if (!msg.success || msg.data.id == null) return;
    const { id, method, result, error } = msg.data;
    if (method) {
      // A request from the server (approval, extra input): nobody is here to answer, so decline.
      this.write({ id, error: { code: -32601, message: 'ai-bridge is non-interactive' } });
      return;
    }
    const p = this.pending.get(Number(id));
    if (!p) return;
    this.pending.delete(Number(id));
    clearTimeout(p.timer);
    if (error) p.reject(new Error(`ChatGPT: ${error.message}`));
    else p.resolve(result);
  }

  private request(method: string, params: unknown, timeoutMs = 90_000): Promise<unknown> {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => (this.pending.size ? undefined : this.close()), IDLE_MS);
    this.idle.unref();
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`ChatGPT did not answer ${method} within ${timeoutMs / 1000}s`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.write({ id, method, params });
    });
  }

  private write(msg: unknown): void {
    this.child?.stdin.write(`${JSON.stringify(msg)}\n`);
  }

  private reset(err: Error): void {
    this.child = undefined;
    this.ready = undefined;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }
}

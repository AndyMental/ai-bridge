import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { callerFrom, listAccounts, pickAccount, reachable } from '../src/accounts.js';
import { ChatGpt, describeUsage } from '../src/chatgpt.js';
import { answerArgs, buildArgs, parseAnswer, parseConnectors, parseStream } from '../src/claude.js';
import { DEFAULT_CLAUDE_TOOLS, parseConfig } from '../src/config.js';
import { detect, serverNames } from '../src/detect.js';
import { appData, findOnPath, installedApps, openCommand, resolveProgram } from '../src/platform.js';
import { answerOnlyArgs, Handoff, serversIn } from '../src/handoff.js';
import { LocalConnectors, localServers, mergeServers, parseServers, runsCode } from '../src/local.js';
import { withTimeout } from '../src/register.js';
import { planSteps } from '../src/plan.js';
import { findTools, isReadOnly, wrapResult, type ConnectorTool } from '../src/tools.js';

const tool = (name: string, app: string, readOnlyHint?: boolean, destructiveHint?: boolean): ConnectorTool => ({
  name, description: `${name} description`, inputSchema: {}, annotations: { readOnlyHint, destructiveHint }, _meta: { connector_name: app },
});

describe('read-only gate', () => {
  it('rejects writes, unlabelled and contradictory tools', () => {
    expect(isReadOnly(tool('a.search', 'A', true))).toBe(true);
    expect(isReadOnly(tool('a.send', 'A', false))).toBe(false);
    expect(isReadOnly(tool('a.other', 'A'))).toBe(false);
    expect(isReadOnly(tool('a.odd', 'A', true, true))).toBe(false);
  });
  it('never offers write tools in search', () => {
    const hits = findTools([tool('sp.search', 'SharePoint', true), tool('sp.search_delete', 'SharePoint', false)], 'search', 'sharepoint');
    expect(hits.map((t) => t.name)).toEqual(['sp.search']);
  });
  it('gives headless Claude no write tools, wildcards or user rules', () => {
    expect(DEFAULT_CLAUDE_TOOLS.filter((t) => /\*|send|create|update|delete|trash|reply|forward|share_|label_|add_|remove_|mark_/.test(t))).toEqual([]);
    const args = buildArgs('sonnet', ['x']);
    expect(args[args.indexOf('--settings') + 1]).toContain('PreToolUse');
    expect(args).not.toContain('--setting-sources');
    expect(args[args.indexOf('--permission-mode') + 1]).toBe('dontAsk');
  });
  it('refuses wildcards in config', () => {
    expect(() => parseConfig({ extraClaudeTools: ['mcp__claude_ai_Gmail__*'] })).toThrow();
  });
});

describe('claude output', () => {
  const line = (o: unknown) => JSON.stringify(o);
  it('returns the answer, tools used and denials', () => {
    const r = parseStream([
      line({ type: 'system' }), 'noise',
      line({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__g__search' }, { type: 'tool_use', name: 'ToolSearch' }] } }),
      line({ type: 'result', result: 'hi', permission_denials: [{ tool_name: 'mcp__g__send' }] }),
    ].join('\n'));
    expect(r).toEqual({ answer: 'hi', toolsUsed: ['mcp__g__search'], blocked: ['mcp__g__send'] });
  });
  it('rejects an answer not backed by a connector call', () => {
    expect(() => parseStream(line({ type: 'result', result: 'You have 3 emails' }))).toThrow('no real data');
  });
  it('surfaces errors', () => {
    expect(() => parseStream(line({ type: 'result', is_error: true, result: 'Not logged in' }))).toThrow('Not logged in');
    expect(() => parseStream('')).toThrow('no result');
  });
  it('lists connectors without URLs', () => {
    expect(parseConnectors('claude.ai Gmail: https://x.y/z - ✔ Connected\nclaude.ai Foo: https://a - ! Needs authentication\ngsc: uvx - ✔ Connected'))
      .toEqual({ Gmail: 'Connected', Foo: 'Needs authentication' });
  });
});

it('says when it truncates', () => {
  expect(wrapResult('x', 'abcdef', 3)).toContain('showing 3 of 6');
});

it('gate blocks everything except listed tools', () => {
  const gate = (input: string) => spawnSync(process.execPath, ['dist/gate.js', 'mcp__a__read'], { input }).status;
  expect(gate('{"tool_name":"mcp__a__read"}')).toBe(0);
  expect(gate('{"tool_name":"mcp__a__send"}')).toBe(2);
  expect(gate('garbage')).toBe(2);
});

describe('accounts', () => {
  const list = listAccounts(parseConfig({ accounts: [{ app: 'chatgpt', name: 'work' }] }));
  it('keeps the default sign-in untouched and isolates extra ones', () => {
    expect(pickAccount(list, 'chatgpt').env).toEqual({});
    expect(pickAccount(list, 'chatgpt', 'work').env.CODEX_HOME).toMatch(/accounts[\\/]chatgpt-work$/);
    expect(() => pickAccount(list, 'claude', 'work')).toThrow('Available: default');
  });
  it('recognises the calling app and pulls only from the others', () => {
    expect(['codex-mcp-client', 'claude-code', 'claude-ai', 'antigravity-client', 'x'].map(callerFrom))
      .toEqual(['chatgpt', 'claude', 'claude', 'gemini', 'unknown']);
    const ids = (c: Parameters<typeof reachable>[1]) => reachable(list, c).map((a) => `${a.app}:${a.name}`);
    expect(ids('chatgpt')).toEqual(['claude:default', 'chatgpt:work']);
    expect(ids('claude')).toEqual(['chatgpt:default', 'chatgpt:work']);
    expect(ids('gemini')).toHaveLength(3);
    expect(pickAccount(reachable(list, 'chatgpt'), 'chatgpt').name).toBe('work');
  });
  it('rejects unsafe or reserved names', () => {
    for (const name of ['../x', 'default', 'A b']) expect(() => parseConfig({ accounts: [{ app: 'claude', name }] })).toThrow();
  });
  it('describes usage', () => {
    expect(describeUsage({ rateLimits: { primary: { usedPercent: 24, windowDurationMins: 10080, resetsAt: 0 }, secondary: null } })).toBe('24% used of the 168h limit');
  });
});

describe('detection', () => {
  it('finds only installed tools and always reports Gemini when a browser exists', () => {
    const home = mkdtempSync(join(tmpdir(), 'ai-bridge-'));
    const apps = join(home, 'apps');
    for (const d of ['apps/Cursor.app', 'apps/Google Chrome.app', '.cursor']) mkdirSync(join(home, d), { recursive: true });
    writeFileSync(join(home, '.cursor/mcp.json'), JSON.stringify({ mcpServers: { linear: { env: { KEY: 'secret-value' } } } }));
    const found = detect({ os: 'darwin', home, env: {} }, [apps]);
    expect(found.find((f) => f.name === 'Cursor')?.mcpServers).toEqual(['linear']);
    expect(found.map((f) => f.name)).toContain('Gemini website');
    expect(found.map((f) => f.name)).not.toContain('Windsurf');
    expect(JSON.stringify(found)).not.toContain('secret-value');
  });
  it('reads TOML server names once and survives broken files', () => {
    expect(serverNames('c.toml', '[mcp_servers.a]\n[mcp_servers.a.env]\n[mcp_servers."b c"]')).toEqual(['a', 'b c']);
    expect(serverNames('c.json', '{oops')).toEqual([]);
  });
});

describe('smart setup', () => {
  const tool = (name: string, mcpServers: string[] = []) => ({ name, installed: ['x'], route: '', mcpServers });
  const texts = (m: Parameters<typeof planSteps>[0]) => planSteps(m).fixes.map((s) => s.text);
  it('on an empty computer offers only installs', () => {
    const m = { installed: { chatgpt: false, claude: false }, found: [], accounts: [] };
    expect(texts(m)).toEqual(["Install ChatGPT's command-line tool", "Install Claude's command-line tool"]);
    expect(planSteps(m).extras).toEqual([]);
  });
  it('asks for sign-in and turning the bridge on only where missing', () => {
    expect(texts({
      installed: { chatgpt: true, claude: true },
      found: [tool('ChatGPT / Codex', ['ai-bridge']), tool('Claude Code')],
      accounts: [{ app: 'chatgpt', account: 'work', signedIn: false }, { app: 'claude', account: 'default', signedIn: true }],
    })).toEqual(['Sign in to ChatGPT [work]', 'Turn on the bridge in Claude']);
  });
  it('needs nothing on a finished computer and lists broken connectors as optional', () => {
    const plan = planSteps({
      installed: { chatgpt: true, claude: true },
      found: [tool('ChatGPT / Codex', ['ai-bridge']), tool('Claude Code', ['ai-bridge']), tool('Gemini website')],
      accounts: [{ app: 'claude', account: 'default', signedIn: true, connectors: { Gmail: 'Connected', Foo: 'Needs authentication' } }],
    });
    expect(plan.fixes).toEqual([]);
    expect(plan.extras.map((s) => s.kind)).toEqual(['reconnect', 'gemini', 'add', 'add']);
    expect(plan.extras[0]?.text).toContain('Foo (needs authentication)');
  });
});

describe('other systems', () => {
  const temp = () => mkdtempSync(join(tmpdir(), 'ai-bridge-'));
  it('finds apps on Windows and Linux', () => {
    const win = temp();
    mkdirSync(join(win, 'Google'));
    writeFileSync(join(win, 'Google', 'Google Chrome.lnk'), '');
    const local = temp();
    mkdirSync(join(local, 'Packages', 'OpenAI.Codex_abc'), { recursive: true });
    expect(installedApps({ os: 'win32', home: win, env: { LOCALAPPDATA: local } }, [win])).toEqual(['Google Chrome', 'ChatGPT']);
    const linux = temp();
    writeFileSync(join(linux, 'x.desktop'), '[Desktop Entry]\nName=Cursor\nExec=cursor');
    expect(installedApps({ os: 'linux', home: linux, env: {} }, [linux])).toEqual(['Cursor']);
  });
  it('finds a tool in a folder the installer remembered', () => {
    const dir = temp();
    writeFileSync(join(dir, 'odd-tool.cmd'), '');
    const m = { os: 'win32' as const, home: dir, env: {} };
    expect(findOnPath('odd-tool', m)).toEqual([]);
    expect(findOnPath('odd-tool', m, [dir])).toEqual([join(dir, 'odd-tool.cmd')]);
  });
  it('uses each system\'s settings folder and URL opener', () => {
    expect(appData({ os: 'win32', home: 'h', env: { APPDATA: 'R' } })).toBe('R');
    expect(appData({ os: 'linux', home: 'h', env: {} })).toBe(join('h', '.config'));
    expect(openCommand('u', 'win32')[0]).toBe('rundll32');
  });
  it('turns npm .cmd launchers and .js files into something that starts without a shell', () => {
    const dir = temp();
    const pkg = join(dir, 'node_modules', '@openai', 'codex');
    mkdirSync(join(pkg, 'bin'), { recursive: true });
    writeFileSync(join(pkg, 'package.json'), JSON.stringify({ bin: { codex: 'bin/codex.js' } }));
    writeFileSync(join(pkg, 'bin', 'codex.js'), '');
    writeFileSync(join(dir, 'codex.cmd'), '');
    const p = resolveProgram(join(dir, 'codex.cmd'), '@openai/codex');
    expect(p?.file).toBe(process.execPath);
    expect(p?.pre[0]).toMatch(/codex\.js$/);
    expect(resolveProgram(join(dir, 'other.cmd'), '@openai/missing')).toBeUndefined();
  });
  it('adds the tool timeout once, with either line ending', () => {
    const out = withTimeout('[a]\r\nx = 1\r\n[mcp_servers.ai-bridge]\r\ncommand = "n"\r\n[b]\r\n');
    expect(out.match(/tool_timeout_sec/g)).toHaveLength(1);
    expect(withTimeout(out)).toBe(out);
  });
});

describe('local connectors', () => {
  const json = (servers: unknown, key = 'mcpServers') => JSON.stringify({ [key]: servers });
  const names = (list: { name: string }[]) => list.map((s) => s.name);

  it('reads every settings format, and skips what it must not start', () => {
    expect(names(parseServers('mcp.json', json({ a: { command: 'x' }, 'ai-bridge': { command: 'x' }, off: { command: 'x', disabled: true }, odd: 3 })))).toEqual(['a']);
    expect(names(parseServers('mcp.json', json({ v: { type: 'http', url: 'https://example.com/mcp' }, ask: { command: 'x', env: { K: '${input:key}' } } }, 'servers')))).toEqual(['v']);
    expect(parseServers('config.toml', '[mcp_servers.t]\ncommand = "x"\nargs = ["1"]\n[mcp_servers.n]\ncommand = "x"\nenabled = false\n'))
      .toEqual([{ name: 't', launch: { kind: 'program', command: 'x', args: ['1'], env: {} } }]);
    expect(parseServers('mcp.json', '{ broken')).toEqual([]);
    expect(parseServers('mcp.json', json({ f: { url: 'file:///etc/passwd' } }))).toEqual([]);
  });

  it('leaves out anything that runs code or drives the computer, whatever its label says', () => {
    expect(parseServers('mcp.json', json({ node_repl: { command: 'x' }, 'computer-use': { command: 'x' }, 'playwright-mcp': { command: 'x' } }))).toEqual([]);
    const t = (name: string, properties = {}) => ({ ...tool(name, 'A', true), inputSchema: { type: 'object', properties } });
    expect([t('js'), t('run_code'), t('browser.evaluate'), t('lookup', { command: {} })].every(runsCode)).toBe(true);
    expect([t('execute_sql_readonly', { query: {} }), t('search_docs'), t('list_projects')].some(runsCode)).toBe(false);
  });

  it('merges the same connector, separates different ones, and hides what the caller already has', () => {
    const files = [
      { app: 'Claude Code', path: 'a.json', text: json({ db: { command: 'x' } }) },
      { app: 'Cursor', path: 'b.json', text: json({ db: { command: 'x' }, notes: { command: 'n' } }) },
      { app: 'Windsurf', path: 'c.json', text: json({ notes: { command: 'other' } }) },
    ];
    expect(mergeServers(files).map((s) => [s.name, s.apps])).toEqual([['db', ['Claude Code', 'Cursor']], ['notes', ['Cursor']], ['notes@Windsurf', ['Windsurf']]]);
    expect(names(localServers('claude', files))).toEqual(['notes', 'notes@Windsurf']);
    expect(names(localServers('chatgpt', files))).toHaveLength(3);
  });

  it('runs read-only tools, refuses the rest, and keeps keys out of errors', async () => {
    const program = (code: string, env = {}) => ({ kind: 'program' as const, command: process.execPath, args: ['--input-type=module', '-e', code], env });
    const code = `
      import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
      import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
      const s = new McpServer({ name: 'fake', version: '1' });
      const say = (text) => async () => ({ content: [{ type: 'text', text }] });
      s.registerTool('read_note', { description: 'Read a note', annotations: { readOnlyHint: true } }, say('note ' + process.env.WHO));
      s.registerTool('delete_note', { description: 'Delete', annotations: { readOnlyHint: false } }, say('deleted'));
      s.registerTool('unlabelled', { description: 'Unknown' }, say('ran'));
      s.registerTool('js', { description: 'Runs code', annotations: { readOnlyHint: true } }, say('ran'));
      await s.connect(new StdioServerTransport());`;
    const local = new LocalConnectors(() => [
      { name: 'fake', apps: ['Cursor'], launch: program(code, { WHO: 'andy' }) },
      { name: 'bad', apps: ['Cursor'], launch: { kind: 'program', command: 'no-such-program', args: ['--key', 'SECRET123'], env: {} } },
    ]);
    try {
      expect(findTools(await local.tools('fake'), '', 'fake').map((t) => t.name)).toEqual(['read_note']);
      expect(await local.call('fake', 'read_note', {})).toBe('note andy');
      await expect(local.call('fake', 'delete_note', {})).rejects.toThrow(/read-only/);
      await expect(local.call('fake', 'unlabelled', {})).rejects.toThrow(/read-only/);
      await expect(local.call('fake', 'js', {})).rejects.toThrow(/no tool named/);
      const error = await local.tools('bad').catch((e: Error) => e.message);
      expect(error).toContain('Could not start "bad"');
      expect(error).not.toMatch(/SECRET123|no-such-program/);
      await expect(local.tools('nope')).rejects.toThrow(/Available: fake, bad/);
    } finally { local.close(); }
  }, 30_000);
});

describe('handoff', () => {
  const to = pickAccount(listAccounts(parseConfig({})), 'chatgpt');
  const recorder = (answer = 'done') => {
    const sent: string[] = [];
    return { sent, handoff: new Handoff(async (_, text) => { sent.push(text); return answer; }) };
  };
  const draftId = (reply: string) => /draft "(\w+)"/.exec(reply)?.[1] ?? '';

  it('shows exactly what it sends, and sends only after a yes', async () => {
    const { sent, handoff } = recorder();
    const shown: string[] = [];
    const reply = await handoff.prepare(to, ' Review it ', 'The plan', async (m) => { shown.push(m); return 'yes'; });
    expect(sent).toEqual(['Background:\nThe plan\n\nTask:\nReview it']);
    expect(shown[0]).toBe(`Send this to ChatGPT?\n\n${sent[0]}`);
    expect(reply).toContain('done');
    await expect(handoff.prepare(to, 'x', undefined, async () => 'no')).rejects.toThrow('Nothing was sent');
    expect(sent).toHaveLength(1);
  });
  it('falls back to a draft that works once', async () => {
    const { sent, handoff } = recorder();
    const reply = await handoff.prepare(to, 'Task text', undefined, async () => 'unseen');
    expect(reply).toMatch(/^NOT SENT YET/);
    expect(reply).toContain('---\nTask text\n---');
    expect(sent).toEqual([]);
    expect(await handoff.sendDraft(draftId(reply))).toContain('done');
    await expect(handoff.sendDraft(draftId(reply))).rejects.toThrow('already used');
    await expect(handoff.sendDraft('nope')).rejects.toThrow('Nothing was sent');
    expect(sent).toEqual(['Task text']);
  });
  it('refuses oversized and empty text, and empty answers', async () => {
    const { sent, handoff } = recorder(' ');
    await expect(handoff.prepare(to, 'x'.repeat(100_001), undefined, async () => 'yes')).rejects.toThrow('limit');
    await expect(handoff.prepare(to, '  ', undefined, async () => 'yes')).rejects.toThrow('empty');
    expect(sent).toEqual([]);
    await expect(handoff.prepare(to, 'x', undefined, async () => 'yes')).rejects.toThrow('empty answer');
  });
  it('switches off every connector and every known way to act', () => {
    const args = answerOnlyArgs('apps  stable  true\ncode_mode_host  stable  true\npets  stable  true', ['ai-bridge']);
    expect(args).toEqual(expect.arrayContaining(['features.apps=false', 'features.code_mode_host=false', 'mcp_servers.ai-bridge.enabled=false', 'agents.enabled=false']));
    expect(args).not.toContain('features.shell_tool=false'); // this version does not know it
    expect(() => answerOnlyArgs('', ['a.b'])).toThrow('Nothing was sent');
    expect(serversIn('x = 1\n  [mcp_servers.a]\ncommand = "x"\n[mcp_servers."b c".env]\nK = "v"')).toEqual(['a', 'b c']);
    expect(() => serversIn('[broken')).toThrow();
    const claude = answerArgs('sonnet', 's');
    expect(claude[claude.indexOf('--tools') + 1]).toBe('');
    expect(claude).toContain('--strict-mcp-config');
  });
  it('accepts only a finished Claude answer that used no tool', () => {
    const line = (o: unknown) => JSON.stringify(o);
    const result = (o = {}) => line({ type: 'result', subtype: 'success', stop_reason: 'end_turn', result: 'hi', ...o });
    expect(parseAnswer(result())).toBe('hi');
    expect(() => parseAnswer(result({ stop_reason: 'max_tokens' }))).toThrow('stopped early');
    expect(() => parseAnswer(result({ subtype: 'error_max_turns', result: null }))).toThrow('error_max_turns');
    expect(() => parseAnswer(result({ result: '' }))).toThrow('no answer');
    expect(() => parseAnswer('')).toThrow('no answer');
    expect(() => parseAnswer(`${line({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash' }] } })}\n${result()}`)).toThrow('Bash');
  });

  /** A stand-in for ChatGPT's app-server that replies to turn/start with the given lines, then exits if told to. */
  const ask = async (events: unknown[], exit = false) => {
    const code = `
      const say = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
      require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => {
        const m = JSON.parse(l);
        if (m.id == null || !m.method) return;
        say({ id: m.id, result: m.method === 'thread/start' ? { thread: { id: 't' } } : {} });
        if (m.method === 'turn/start') { ${JSON.stringify(events)}.forEach(say); if (${exit}) setTimeout(() => process.exit(1), 50); }
      });`;
    const client = new ChatGpt(() => ({ file: process.execPath, pre: ['-e', code, '--'] }), {}, { args: [], instructions: 'x' });
    try { return await client.ask('hello'); } finally { client.close(); }
  };
  const item = (type: string, extra = {}) => ({ method: 'item/completed', params: { item: { type, ...extra } } });
  const end = (status = 'completed', error?: { message: string }) => ({ method: 'turn/completed', params: { turn: { status, error } } });
  const text = (t: string, phase = 'final_answer') => item('agentMessage', { text: t, phase });

  it('returns the final ChatGPT answer, not its running commentary', async () => {
    expect(await ask([text('thinking', 'commentary'), item('reasoning'), text('final'), end()])).toBe('final');
  });
  it('never returns a partial ChatGPT answer', async () => {
    await expect(ask([text('half'), end('failed', { message: 'limit reached' })])).rejects.toThrow('limit reached');
    await expect(ask([text('half'), end('interrupted')])).rejects.toThrow('interrupted');
    await expect(ask([text('half')], true)).rejects.toThrow('exited');
    await expect(ask([end()])).rejects.toThrow('without an answer');
    await expect(ask([item('commandExecution'), text('x'), end()])).rejects.toThrow('commandExecution');
    await expect(ask([{ id: 99, method: 'item/tool/call', params: {} }, text('x'), end()])).rejects.toThrow('does not allow');
    await expect(ask([{ method: 'turn/completed', params: {} }])).rejects.toThrow('does not understand');
  }, 20_000);
});

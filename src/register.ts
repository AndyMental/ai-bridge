import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findClaude, findCodex, loadConfig, saveConfig } from './config.js';
import { findOnPath, type Program } from './platform.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SERVER = join(ROOT, 'dist', 'server.js');
const HEADER = /^\[mcp_servers\.ai-bridge\]\r?\n/m;

/** claude_ask can take longer than Codex's default tool timeout. */
export function withTimeout(toml: string): string {
  const head = HEADER.exec(toml);
  if (!head) throw new Error('the ai-bridge entry is missing from config.toml');
  const at = head.index + head[0].length;
  const body = toml.slice(at).split(/^\[/m)[0] ?? '';
  return /^tool_timeout_sec/m.test(body) ? toml : `${toml.slice(0, at)}tool_timeout_sec = 300\n${toml.slice(at)}`;
}

function linkSkill(): void {
  for (const dir of [join(homedir(), '.agents', 'skills'), join(homedir(), '.claude', 'skills')]) {
    const link = join(dir, 'ai-bridge');
    mkdirSync(dir, { recursive: true });
    const old = lstatSync(link, { throwIfNoEntry: false });
    if (old && !old.isSymbolicLink()) { console.log(`Skipped ${link}: a real folder is already there.`); continue; }
    if (old) unlinkSync(link);
    // A junction needs no administrator rights on Windows; other systems make a normal link.
    symlinkSync(join(ROOT, 'skill', 'ai-bridge'), link, 'junction');
  }
}

const attempt = (find: () => Program) => { try { return find(); } catch { return undefined; } };

function must(p: Program, args: string[], what: string): void {
  const r = spawnSync(p.file, [...p.pre, ...args], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`${what} failed: ${(r.error?.message ?? r.stderr ?? '').slice(-500)}`);
}

/** Turns the bridge on in every supported app found on this computer. Safe to repeat. */
export function register(): void {
  const saved = loadConfig();
  const seen = ['codex', 'claude'].flatMap((n) => findOnPath(n)).map((f) => dirname(f));
  const cfg = { ...saved, searchDirs: [...new Set([...seen, ...saved.searchDirs])].filter((d) => existsSync(d)) };
  saveConfig(cfg);
  linkSkill();
  const claude = attempt(() => findClaude(cfg));
  if (claude) {
    spawnSync(claude.file, [...claude.pre, 'mcp', 'remove', '-s', 'user', 'ai-bridge'], { stdio: 'ignore', windowsHide: true });
    must(claude, ['mcp', 'add', '-s', 'user', 'ai-bridge', '--', process.execPath, SERVER], 'Turning the bridge on in Claude');
    console.log('✔ Turned on in Claude Code');
  }
  const codex = attempt(() => findCodex(cfg));
  if (codex) {
    const file = join(process.env.CODEX_HOME ?? join(homedir(), '.codex'), 'config.toml');
    mkdirSync(dirname(file), { recursive: true });
    // Keep one copy from before the bridge was ever added.
    if (existsSync(file) && !HEADER.test(readFileSync(file, 'utf8'))) copyFileSync(file, `${file}.before-ai-bridge`);
    must(codex, ['mcp', 'add', 'ai-bridge', '--', process.execPath, SERVER], 'Turning the bridge on in ChatGPT/Codex');
    writeFileSync(file, withTimeout(readFileSync(file, 'utf8')));
    console.log('✔ Turned on in ChatGPT/Codex');
  }
}

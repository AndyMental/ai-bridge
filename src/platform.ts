import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, join } from 'node:path';
import { z } from 'zod';

export interface Machine { os: NodeJS.Platform; home: string; env: NodeJS.ProcessEnv }
export const thisMachine = (): Machine => ({ os: process.platform, home: homedir(), env: process.env });

/** How to start a program without a shell: the file to run, and arguments that must come first. */
export interface Program { file: string; pre: string[] }

const list = (dir: string): string[] => { try { return readdirSync(dir); } catch { return []; } };
const localAppData = (m: Machine) => m.env.LOCALAPPDATA ?? join(m.home, 'AppData', 'Local');

/** Where desktop apps keep their settings. */
export function appData(m: Machine): string {
  if (m.os === 'darwin') return join(m.home, 'Library', 'Application Support');
  if (m.os === 'win32') return m.env.APPDATA ?? join(m.home, 'AppData', 'Roaming');
  return m.env.XDG_CONFIG_HOME ?? join(m.home, '.config');
}

/** Claude Desktop's folder. The Windows Store version keeps a redirected copy of it. */
export function claudeDesktopDirs(m: Machine): string[] {
  const dirs = [join(appData(m), 'Claude')];
  if (m.os === 'win32') {
    const packages = join(localAppData(m), 'Packages');
    dirs.push(...list(packages).filter((p) => p.startsWith('Claude_')).map((p) => join(packages, p, 'LocalCache', 'Roaming', 'Claude')));
  }
  return dirs;
}

/** Desktop apps start MCP servers with a short PATH, so the usual install folders are searched too. */
export function binDirs(m: Machine): string[] {
  const usual = m.os === 'win32'
    ? [join(m.home, '.local', 'bin'), join(appData(m), 'npm')]
    : [join(m.home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/home/linuxbrew/.linuxbrew/bin', join(m.home, '.npm-global', 'bin')];
  const path = (m.env.PATH ?? m.env.Path ?? '').split(delimiter).filter(Boolean);
  return [...new Set([...path, ...usual, dirname(process.execPath)])];
}

export function findOnPath(name: string, m = thisMachine(), extraDirs: string[] = []): string[] {
  const names = m.os === 'win32' ? [`${name}.exe`, `${name}.cmd`] : [name];
  return [...binDirs(m), ...extraDirs].flatMap((d) => names.map((n) => join(d, n))).filter((f) => existsSync(f));
}

export function claudeBundled(m = thisMachine()): string[] {
  return claudeDesktopDirs(m).flatMap((d) => {
    const root = join(d, 'claude-code');
    return list(root)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .flatMap((v) => ['claude.app/Contents/MacOS/claude', 'claude', 'claude.exe'].map((f) => join(root, v, f)))
      .filter((f) => existsSync(f));
  });
}

export function codexBundled(m = thisMachine()): string[] {
  if (m.os === 'darwin') {
    return ['/Applications', join(m.home, 'Applications')].flatMap((a) => [
      join(a, 'ChatGPT.app/Contents/Resources/codex-cli/bin/codex'),
      join(a, 'Codex.app/Contents/Resources/codex'),
    ]).filter((f) => existsSync(f));
  }
  if (m.os !== 'win32') return [];
  // The copy inside the Store package can't be run from outside; the app may unpack one here.
  const root = join(localAppData(m), 'OpenAI', 'Codex', 'bin');
  return ['.', ...list(root)].map((v) => join(root, v, 'codex.exe')).filter((f) => existsSync(f));
}

const Pkg = z.object({ bin: z.union([z.string(), z.record(z.string(), z.string())]) });

/** Node can't start .cmd files without a shell, and .js files need Node, which may not be on PATH. */
export function resolveProgram(file: string, npmPackage: string): Program | undefined {
  if (/\.cmd$/i.test(file)) {
    const dir = join(dirname(file), 'node_modules', ...npmPackage.split('/'));
    try {
      const { bin } = Pkg.parse(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')));
      const entry = typeof bin === 'string' ? bin : bin[basename(file).replace(/\.cmd$/i, '')];
      return entry ? resolveProgram(join(dir, entry), npmPackage) : undefined;
    } catch {
      return undefined;
    }
  }
  if (!existsSync(file)) return undefined;
  return /\.[cm]?js$/.test(realpathSync(file)) ? { file: process.execPath, pre: [realpathSync(file)] } : { file, pre: [] };
}

/** Names of installed desktop apps, as the person sees them. */
export function installedApps(m: Machine, roots?: string[]): string[] {
  if (m.os === 'darwin') {
    return (roots ?? ['/Applications', join(m.home, 'Applications')]).flatMap(list)
      .filter((f) => f.endsWith('.app')).map((f) => f.slice(0, -4));
  }
  if (m.os === 'win32') {
    const menus = roots ?? [m.env.ProgramData ?? 'C:\\ProgramData', appData(m)].map((d) => join(d, 'Microsoft', 'Windows', 'Start Menu', 'Programs'));
    const links = menus.flatMap((d) => [d, ...list(d).map((s) => join(d, s))]).flatMap(list)
      .filter((f) => f.endsWith('.lnk')).map((f) => f.slice(0, -4));
    // Store apps have no shortcut file, only a package folder.
    const store = list(join(localAppData(m), 'Packages')).flatMap((p) =>
      /^OpenAI\.(ChatGPT|Codex)/.test(p) ? ['ChatGPT'] : p.startsWith('Claude_') ? ['Claude'] : []);
    return [...links, ...store];
  }
  const dirs = roots ?? ['/usr/share/applications', '/usr/local/share/applications', join(m.home, '.local/share/applications'),
    '/var/lib/snapd/desktop/applications', '/var/lib/flatpak/exports/share/applications'];
  return dirs.flatMap((d) => list(d).filter((f) => f.endsWith('.desktop')).flatMap((f) => {
    try { return /^Name=(.+)$/m.exec(readFileSync(join(d, f), 'utf8'))?.[1]?.trim() ?? []; } catch { return []; }
  }));
}

export function openCommand(url: string, os = process.platform): [string, string[]] {
  if (os === 'darwin') return ['open', [url]];
  if (os === 'win32') return ['rundll32', ['url.dll,FileProtocolHandler', url]];
  return ['xdg-open', [url]];
}

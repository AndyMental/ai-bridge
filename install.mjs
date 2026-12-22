// The installer for every system: node install.mjs [--register-only]
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (Number(process.versions.node.split('.')[0]) < 20) {
  console.error('Node.js 20 or later is needed: https://nodejs.org');
  process.exit(1);
}
const cwd = fileURLToPath(new URL('.', import.meta.url));
const run = (command, args, shell = false) => {
  const r = spawnSync(command, args, { cwd, stdio: 'inherit', shell });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
console.log('Building the bridge...');
run('npm ci --silent', [], true); // npm is a .cmd file on Windows, which needs a shell
run('npm run --silent build', [], true);
run(process.execPath, ['dist/cli.js', 'register']);
if (!process.argv.includes('--register-only')) run(process.execPath, ['dist/cli.js', 'setup']);
console.log('Done. Restart Claude and ChatGPT so they load the bridge.');

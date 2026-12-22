#!/bin/bash
# One command: builds ai-bridge, turns it on in the AI apps it finds, then checks this computer and
# walks through whatever is missing. Safe to re-run. --register-only skips the check.
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$PWD"

node_ok() { command -v node >/dev/null && node -e 'process.exit(+process.versions.node.split(".")[0] >= 20 ? 0 : 1)'; }
if ! node_ok; then
  # Node may be installed but missing from this shell's PATH.
  for dir in /opt/homebrew/bin /usr/local/bin "$HOME"/.nvm/versions/node/*/bin "$HOME/.volta/bin"; do
    if [ -x "$dir/node" ]; then OLD="$PATH"; PATH="$dir:$PATH"; hash -r; node_ok && break; PATH="$OLD"; hash -r; fi
  done
fi
if ! node_ok && command -v brew >/dev/null && [ -t 0 ]; then
  read -r -p "Node.js 20 or later is needed. Install it with Homebrew? [y/N] " yes
  case "$yes" in [yY]*) brew install node; hash -r ;; esac
fi
node_ok || { echo "Install Node.js 20 or later from https://nodejs.org, then run this again."; exit 1; }
NODE="$(command -v node)"
echo "Building the bridge..."
npm ci --silent
npm run --silent build

eval "$("$NODE" --input-type=module -e '
import { findClaude, findCodex, loadConfig } from "./dist/config.js";
const c = loadConfig();
for (const [k, f] of [["CLAUDE", findClaude], ["CODEX", findCodex]]) {
  let p = ""; try { p = f(c); } catch {}
  console.log(`${k}=\x27${p.replaceAll("\x27", "\x27\\\x27\x27")}\x27`);
}')"

mkdir -p "$HOME/.agents/skills" "$HOME/.claude/skills"
for link in "$HOME/.agents/skills/ai-bridge" "$HOME/.claude/skills/ai-bridge"; do
  if [ -e "$link" ] && [ ! -L "$link" ]; then echo "Skipped $link: a real folder is already there."; continue; fi
  ln -sfn "$ROOT/skill/ai-bridge" "$link"
done

if [ -n "$CLAUDE" ]; then
  "$CLAUDE" mcp remove -s user ai-bridge >/dev/null 2>&1 || true
  "$CLAUDE" mcp add -s user ai-bridge -- "$NODE" "$ROOT/dist/server.js"
else echo "Claude Code CLI not found: skipped."; fi

if [ -n "$CODEX" ]; then
  CFG="${CODEX_HOME:-$HOME/.codex}/config.toml"
  # Keep one copy from before the bridge was ever added.
  if [ -f "$CFG" ] && ! grep -q "^\[mcp_servers.ai-bridge\]" "$CFG"; then cp -p "$CFG" "$CFG.before-ai-bridge"; fi
  "$CODEX" mcp add ai-bridge -- "$NODE" "$ROOT/dist/server.js"
  # claude_ask can take longer than the default tool timeout.
  "$NODE" -e '
    const fs = require("fs"), f = process.argv[1], s = fs.readFileSync(f, "utf8"), h = "[mcp_servers.ai-bridge]\n";
    const i = s.indexOf(h); if (i < 0) throw new Error("ai-bridge entry not found in " + f);
    const rest = s.slice(i + h.length), end = rest.search(/^\[/m), body = end < 0 ? rest : rest.slice(0, end);
    if (!/^tool_timeout_sec/m.test(body)) fs.writeFileSync(f, s.slice(0, i) + h + "tool_timeout_sec = 300\n" + rest);
  ' "$CFG"
else echo "ChatGPT app / Codex CLI not found: skipped."; fi
if [ "${1:-}" != "--register-only" ]; then "$NODE" dist/cli.js setup; fi
echo "Done. Restart Claude and ChatGPT so they load the bridge."

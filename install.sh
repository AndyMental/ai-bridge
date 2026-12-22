#!/bin/bash
# macOS and Linux: finds Node.js, then runs install.mjs. Safe to re-run.
set -euo pipefail
cd "$(dirname "$0")"

node_ok() { command -v node >/dev/null && node -e 'process.exit(+process.versions.node.split(".")[0] >= 20 ? 0 : 1)'; }
if ! node_ok; then
  # Node may be installed but missing from this shell's PATH.
  for dir in /opt/homebrew/bin /usr/local/bin /home/linuxbrew/.linuxbrew/bin "$HOME"/.nvm/versions/node/*/bin "$HOME/.volta/bin"; do
    if [ -x "$dir/node" ]; then OLD="$PATH"; PATH="$dir:$PATH"; hash -r; node_ok && break; PATH="$OLD"; hash -r; fi
  done
fi
if ! node_ok && command -v brew >/dev/null && [ -t 0 ]; then
  read -r -p "Node.js 20 or later is needed. Install it with Homebrew? [y/N] " yes
  case "$yes" in [yY]*) brew install node; hash -r ;; esac
fi
node_ok || { echo "Install Node.js 20 or later from https://nodejs.org, then run this again."; exit 1; }
exec node install.mjs "$@"

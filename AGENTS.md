# AI Bridge: guide for AI assistants

You are probably here because someone asked you to set this up. Follow "Set it up". If you are changing the code, see "Work on the code".

## What it does

ai-bridge lets the AI app a person is using read data through connectors that only another of their AI apps has. Example: Claude reads OneDrive through ChatGPT. It is a local MCP server (`dist/server.js`, started by each app over stdio) plus a skill (`skill/ai-bridge/SKILL.md`).

| From | Pulls from | How |
|---|---|---|
| Any MCP app | ChatGPT's connectors | The ChatGPT desktop app's own `app-server`; no model runs |
| Any MCP app | Claude's connectors | `claude -p` in the background, limited to a list of read tools |
| Any MCP app | Connectors in other apps' settings files (Cursor, VS Code, Windsurf and others) | Started directly by the bridge; only tools labelled read-only |
| An assistant with browser tools | Gemini | gemini.google.com in the person's signed-in browser |

It can also hand a task to the other AI (`handoff`, then `handoff_send` where the app can't show a preview) and bring the answer back. The receiving AI has no tools.

## Set it up

### 1. Check the requirements

- macOS, Windows or Linux. In WSL, install on the side where the person's AI apps run; the two sides do not share settings.
- Node.js 20 or later, and git.
- An account with both ChatGPT and Claude, and ideally both desktop apps. The setup can install a missing command-line tool. Gemini is optional and only needs a browser.
- The connectors must already be connected inside ChatGPT or Claude. The bridge does not connect them.

You must be running on the person's own computer. If you are in a cloud sandbox or a chat with no shell, give them the commands to run in their terminal instead. `~` means their home folder (`%USERPROFILE%` on Windows).

### 2. Tell the person before you start

- The bridge can start connectors their other AI apps have set up, using the keys saved there. `"localConnectors": false` in `~/.config/ai-bridge/config.json` turns this off.
- Data fetched through the bridge is sent to the AI they are asking from. For work data, they should check that their company allows it.
- The installer adds an `ai-bridge` entry to `~/.claude.json` and `~/.codex/config.toml`, and links the skill into `~/.claude/skills` and `~/.agents/skills`.

### 3. Install

Clone it somewhere permanent, because the apps run it from that folder:

    git clone https://github.com/AndyMental/ai-bridge.git ~/ai-bridge
    cd ~/ai-bridge
    ./install.sh                                            # macOS, Linux
    powershell -ExecutionPolicy Bypass -File install.ps1    # Windows

Both only find Node.js and then run `node install.mjs`, which does the work on every system.

Without an interactive terminal the installer never waits for an answer: it builds, turns the bridge on in the apps already installed, prints what it found and exits. In a terminal it asks the person about each missing step.

### 4. Finish what is missing

    npm run --silent gateway -- doctor --json

`ready: true` means nothing more is needed. Otherwise handle the items in `needed` one at a time, in any order, by their `kind`. Each also has `text`, a plain description to show the person, and most have `app` (`chatgpt` or `claude`). If you meet a `kind` that is not listed here, show its `text` and ask. Run the check again after each one:

| `kind` | Do this |
|---|---|
| `install` | Ask the person and wait for a yes; if you cannot ask, skip it and report it. Then `npm install -g @openai/codex` (chatgpt) or `npm install -g @anthropic-ai/claude-code` (claude), and `npm run gateway -- register` |
| `signin` | If `account` is `default`: `npm run gateway -- signin <app>`. Otherwise: `npm run gateway -- add <app> <account>` |
| `register` | `npm run gateway -- register` |

`optional` items are suggestions. Offer them; do not run them unasked:

- `reconnect`: the person reconnects the named connector in that app's Settings > Connectors.
- `add`: a second account, e.g. `npm run gateway -- add chatgpt work`.
- `gemini`: they open gemini.google.com and check which account is signed in.

**Sign-in is always done by the person.** The command opens their browser. Tell them which account to choose and wait. If it needs a code pasted back, have them run the command in their own terminal. Never ask for, type or read a password, code or token.

### 5. Restart and check

The person restarts Claude and ChatGPT (quit fully, then reopen). This ends your session if you run inside one of them, so say what comes next first. Nothing is lost: a new session can run `doctor --json` to see the current state. Then:

1. Call the `bridge_status` tool. `callingFrom` should name the current app and `pullFrom` should list the others.
2. Try one real request, e.g. "Use the bridge to list my recent OneDrive files".

`npm run smoke` checks from the command line. It makes a small read-only Gmail query through Claude and prints only a count, and hands one sum to each AI. It prints one line per check. If only the `claude_ask:` line says FAILED and `bridge_status` shows no Gmail under Claude, the bridge itself is fine.

## Fix common problems

| Problem | Fix |
|---|---|
| Windows: ChatGPT is installed but `install` still lists it | Expected. The copy inside the Store app can't be started from outside, so install the Codex command-line tool |
| "This version of ChatGPT's engine can't be limited" | Update the ChatGPT app or the Codex command-line tool. The handoff refuses to run if it can't switch ChatGPT's tools off |
| Bridge tools do not appear | Quit and reopen the app. Check `ai-bridge` is under that tool's `mcpServers` in `doctor --json` |
| It stopped after the folder was moved or Node was upgraded | Run the installer again; the entries hold full paths |
| "No matching read-only tool" for an app | The message lists what is connected. Either the person connects the missing one in ChatGPT's settings (OneDrive is part of SharePoint there), or another account holds it: check `bridge_status`, and offer `add` |
| "Claude did not use any connector" | Connect it in Claude, or name the source in the question. For connectors other than Gmail, Drive, Calendar, Notion and Google Chat, add their read tools to `extraClaudeTools` (see README) |
| "Could not start" a local connector | Check it works in the app it came from. If it needs a browser sign-in, the bridge can't use it yet |
| A local connector "labels none of them read-only" | Working as intended. See ROADMAP.md |
| Claude is "not signed in" though the desktop app works | The command-line tool has its own sign-in: `npm run gateway -- signin claude` |
| "can change data. This bridge is read-only" | Working as intended. Give the person a draft instead |
| ChatGPT route breaks after an app update | It uses an experimental OpenAI interface. Run `git pull` and the installer again, then open an issue if it persists |

Never work around the read-only checks, copy sign-in tokens between accounts, or switch accounts to get past usage limits.

## Remove it

    claude mcp remove -s user ai-bridge
    codex mcp remove ai-bridge
    rm ~/.claude/skills/ai-bridge ~/.agents/skills/ai-bridge    # macOS, Linux

On Windows, remove the two skill links with `cmd /c rmdir "%USERPROFILE%\.claude\skills\ai-bridge"` and the same under `.agents`. That deletes only the link.

If `codex` is not found on macOS, use `/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex`. Extra accounts and settings are in `~/.config/ai-bridge`; that folder holds sign-ins, so ask before deleting it. Then the cloned folder can go.

## Work on the code

- When testing the installer, set `CODEX_HOME` and `CLAUDE_CONFIG_DIR` to temporary folders. The skill links are always made in the real home folder, so re-run it from the real clone afterwards.
- `npm run build`, `npm test`, `npm run smoke` (live, read-only). Tests need a build first.
- `src/server.ts` tools · `src/chatgpt.ts` app-server client · `src/claude.ts` headless Claude · `src/local.ts` connectors from other apps' settings files · `src/handoff.ts` handing a task over, with everything but answering switched off · `src/gate.ts` hook that blocks unlisted tools · `src/platform.ts` everything that differs per system · `src/register.ts` turning the bridge on · `src/detect.ts` known AI tools · `src/plan.ts` setup steps · `src/cli.ts` commands.
- `site/` is the website (plain HTML, light mode only, no build on Vercel). Its 3D scenes are built from `site-src/scene.js` into `site/scene.js`: `cd site-src && npm install && npm run build`, then commit both. Pushing to `main` puts it live. Vercel settings stay in the ignored `.vercel` folder; never commit them or any token.
- To recognise another AI tool, add a line to `KNOWN` in `src/detect.ts`.
- ROADMAP.md says what comes next. Update it, and the roadmap on the site, when something ships.
- A handoff must stay answer-only on the receiving side, show its text before sending, and return an error for anything unfinished.
- Keep it read-only, never print fetched content in tests, and return an error rather than an answer that no connector backed.
- TypeScript strict, zod at every boundary. Commits: `type(scope): description`.

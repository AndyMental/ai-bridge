# AI Bridge

[Website](https://use-ai-bridge.vercel.app) | [History](https://use-ai-bridge.vercel.app/#history) | [Roadmap](ROADMAP.md) | [Contributing](CONTRIBUTING.md)

A local MCP server and skill that let Claude and ChatGPT read data through each other's connectors, and hand work to each other, with no copy-paste.

| You are in | You need | Route |
|---|---|---|
| Claude | OneDrive/SharePoint, or anything connected in ChatGPT | ChatGPT desktop app's built-in app-server, called directly (no model) |
| ChatGPT (Codex/Work mode) | Gmail, Drive, Calendar, Notion, or Google Chat once added | Headless Claude, limited to a list of read tools |
| Any app | A connector set up in Cursor, VS Code, Windsurf, Gemini CLI, Antigravity, Copilot CLI, LM Studio, Claude or Codex | Started directly from that app's settings file (no model) |
| Either | Google Chat | Gemini in your own browser, or Google's Chat MCP server added to Claude (below) |

It reuses the sign-ins of the installed apps. The bridge itself never sees a password and opens no network port.

## Why this exists

- **Each AI app sees only part of your data.** Files may be connected in ChatGPT, mail and Drive in Claude, and team chat in Gemini. None of them can use what another one has.
- **You become the wire.** Without a bridge, you write a prompt for one app, run it in another and paste the result back.
- **Many people pay for several AI accounts.** A connector set up in one of them should be useful from the others.
- **Pasted answers carry no proof.** While building this, Claude ran without its Gmail connector and made up a search, three emails and a count. So the bridge returns an error when Claude used no connector, instead of passing on its text.

## Have your AI set it up

Paste this into Claude Code, Codex or any assistant that can run commands on your computer:

> Set up https://github.com/AndyMental/ai-bridge on this computer for me. Read AGENTS.md in the repo first and follow it. Ask me before installing anything else, and tell me when I need to sign in.

## Install it yourself

Works on macOS, Windows and Linux. Needs Node 20+, and ChatGPT and Claude accounts, ideally with both desktop apps installed. Gemini is optional. The data sources you want must already be connected inside those apps.

    git clone https://github.com/AndyMental/ai-bridge.git
    cd ai-bridge

Then on macOS or Linux:

    ./install.sh

On Windows, in PowerShell:

    powershell -ExecutionPolicy Bypass -File install.ps1

That is the only command. It finds Node, detects the AI tools on the computer, turns the bridge on in the ones it supports, and walks through anything missing, such as a sign-in. Keep the folder: the apps run the bridge from it. To update, run `git pull` and the installer again. Restart both apps afterwards, then ask normally, or say "use the bridge". `npm run smoke` runs a live check.

For the Claude Desktop **chat** tab, add this under `mcpServers` in Claude Desktop's config file (Settings > Developer > Edit Config):

    "ai-bridge": { "command": "/full/path/to/node", "args": ["/full/path/to/ai-bridge/dist/server.js"] }

## Hand work to the other AI

Say "hand this to ChatGPT and bring back the answer", or the same with Claude. Your assistant writes up the task and the background it needs, and the answer comes back into the same chat.

- **You see the text first.** If your app can show a prompt from the bridge, nothing goes until you accept it. If it can't, your assistant is told to show you the full text and wait for your yes.
- **The other AI only answers.** Its tools, connectors, files and web access are switched off, and it can't see your chat.
- **No half answers.** If the other AI stops early or tries to use a tool, you get an error.

A handoff uses the other account's plan. It works between ChatGPT and Claude, not with Gemini yet.

## Accounts

    npm run gateway -- setup                 # the installer's check, any time: scans the computer, then offers only the steps it needs
    npm run gateway -- add chatgpt work      # add one account; you sign in yourself in the browser
    npm run gateway -- signin chatgpt        # sign in to the main ChatGPT or Claude account
    npm run gateway -- doctor                # sign-ins, plans, usage and connectors (--json for scripts)

`setup` and `doctor` also detect the AI apps, command-line tools and local MCP servers on the computer. The list is in `src/detect.ts`; add a line to recognise another tool.

Each extra account gets its own folder in `~/.config/ai-bridge/accounts`, so it never mixes with the desktop app's sign-in. The command-line tools keep their own sign-in tokens there or in the system's keychain. In the browser window, pick the right account before approving.

The bridge recognises which app called it and offers only the other accounts. Accounts are chosen by where the data lives, not rotated to get past usage limits.

## Google Chat

**Browser route:** the skill has the assistant ask Gemini in your own signed-in browser. No setup, but it is slower and depends on Gemini's page.

**Direct route:** Google's official Chat MCP server, added to Claude:

1. In Google Cloud, use [Quick setup for personal use](https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=web&isAgent=true) with your work account. Enable the Chat API and Chat MCP API. Create a Web application client with "Use this client for an AI-powered agent" ticked and the redirect URI `https://claude.ai/api/mcp/auth_callback`.
2. In Claude: Settings > Connectors > Add custom connector. Name `Google Chat`, URL `https://chatmcp.googleapis.com/mcp/v1`, and the client ID and secret under Advanced settings.

The read tools for that name are already on the list. A Workspace admin may have to approve the client. Details: [Google's guide](https://developers.google.com/workspace/chat/api/guides/configure-mcp-server).

## Connectors from your other apps

`bridge_status` lists the connectors your other AI apps have in their settings files. Ask for one by name and the bridge starts it, the same way that app would.

- It uses the keys saved in that app's settings, but never shows them. Nothing starts until you ask for it.
- Only tools the connector labels read-only will run. Tools that run code or control the computer are left out, even if labelled read-only. The label is the connector's own claim, so only use connectors you trust.
- Connectors that need a browser sign-in, or that label nothing, don't work yet. See the [roadmap](ROADMAP.md).
- To turn this off, set `"localConnectors": false` in the settings below.

## Windows and Linux notes

- **Windows:** programs outside the ChatGPT Store app can't start the copy of Codex inside it. The installer offers the official Codex command-line tool instead, which shares the same `.codex` folder.
- **WSL:** counts as a separate Linux computer. Install the bridge on the side where your AI apps run.
- Every change is tested on GitHub's Windows, Linux and macOS computers, signed out. Signed-in use has been tested on macOS only.

## Limits

- Read-only towards your connected apps. ChatGPT and local connector tools must be labelled read-only by their connector. Claude is held to an exact list by a hook.
- Fetched data is sent to the AI you are asking from. Check that this is allowed for work data.
- Uses ChatGPT's `app-server`, which OpenAI marks experimental, so an app update can break it. `npm run smoke` shows it.
- `claude_ask` uses your Claude plan's usage. `chatgpt_call` and `local_call` run no model. `handoff` uses the plan of the AI you hand the task to.

## Settings (optional)

`~/.config/ai-bridge/config.json`:

    { "claudeModel": "sonnet", "extraClaudeTools": ["mcp__claude_ai_Slack__slack_search_public"] }

Only add tools that read. `codexBin` and `claudeBin` override the detected paths.

## Remove it

The steps are in [AGENTS.md](AGENTS.md#remove-it), along with fixes for common problems.

## Similar projects

- [connectonion](https://github.com/openonion/connectonion): its `co mcp` command calls ChatGPT/Codex connectors the same way. It does not cover Claude's connectors.
- [pal-mcp-server](https://github.com/BeehiveInnovations/pal-mcp-server): its `clink` tool lets one AI command-line tool ask another.
- [gemini-web-mcp](https://github.com/sjeon87/gemini-web-mcp): an MCP server and browser extension for the Gemini web app.

Not affiliated with OpenAI, Anthropic or Google. [MIT license](LICENSE).

---

© 2026 Anand Padia · A personal project, published via PAM Global Systems, LLC · [Terms](https://anandpadia.in/terms) · [Privacy](https://anandpadia.in/privacy)

# ai-bridge

A local MCP server and skill that let Claude and ChatGPT read data through each other's connectors, with no copy-paste.

| You are in | You need | Route |
|---|---|---|
| Claude | OneDrive/SharePoint, or anything connected in ChatGPT | ChatGPT desktop app's built-in app-server, called directly (no model) |
| ChatGPT (Codex/Work mode) | Gmail, Drive, Calendar, Notion, or Google Chat once added | Headless Claude, limited to a list of read tools |
| Either | Google Chat | Gemini in your own browser, or Google's Chat MCP server added to Claude (below) |

It reuses the sign-ins of the installed apps. The bridge itself never sees a password and opens no network port.

## Have your AI set it up

Paste this into Claude Code, Codex or any assistant that can run commands on your Mac:

> Set up https://github.com/AndyMental/ai-bridge on this Mac for me. Read AGENTS.md in the repo first and follow it. Ask me before installing anything else, and tell me when I need to sign in.

## Install it yourself

Needs macOS, Node 20+, and ChatGPT and Claude accounts, ideally with both desktop apps installed. Gemini is optional. The data sources you want must already be connected inside those apps.

    git clone https://github.com/AndyMental/ai-bridge.git
    cd ai-bridge
    ./install.sh

That is the only command. It finds Node, detects the AI tools on the computer, turns the bridge on in the ones it supports, and walks through anything missing, such as a sign-in. Keep the folder: the apps run the bridge from it. To update, run `git pull` and `./install.sh` again. Restart both apps afterwards, then ask normally, or say "use the bridge". `npm run smoke` runs a live check.

For the Claude Desktop **chat** tab, add this under `mcpServers` in `~/Library/Application Support/Claude/claude_desktop_config.json`:

    "ai-bridge": { "command": "/full/path/to/node", "args": ["/full/path/to/ai-bridge/dist/server.js"] }

## Accounts

    npm run gateway -- setup                 # the installer's check, any time: scans the computer, then offers only the steps it needs
    npm run gateway -- add chatgpt work      # add one account; you sign in yourself in the browser
    npm run gateway -- signin chatgpt        # sign in to the main ChatGPT or Claude account
    npm run gateway -- doctor                # sign-ins, plans, usage and connectors (--json for scripts)

`setup` and `doctor` also detect the AI apps, command-line tools and local MCP servers on the computer. The list is in `src/detect.ts`; add a line to recognise another tool.

Each extra account gets its own folder in `~/.config/ai-bridge/accounts`, so it never mixes with the desktop app's sign-in. The command-line tools keep their own sign-in tokens there or in the macOS keychain. In the browser window, pick the right account before approving.

The bridge recognises which app called it and offers only the other accounts. Accounts are chosen by where the data lives, not rotated to get past usage limits.

## Google Chat

**Browser route:** the skill has the assistant ask Gemini in your own signed-in browser. No setup, but it is slower and depends on Gemini's page.

**Direct route:** Google's official Chat MCP server, added to Claude:

1. In Google Cloud, use [Quick setup for personal use](https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=web&isAgent=true) with your work account. Enable the Chat API and Chat MCP API. Create a Web application client with "Use this client for an AI-powered agent" ticked and the redirect URI `https://claude.ai/api/mcp/auth_callback`.
2. In Claude: Settings > Connectors > Add custom connector. Name `Google Chat`, URL `https://chatmcp.googleapis.com/mcp/v1`, and the client ID and secret under Advanced settings.

The read tools for that name are already on the list. A Workspace admin may have to approve the client. Details: [Google's guide](https://developers.google.com/workspace/chat/api/guides/configure-mcp-server).

## Limits

- Read-only. ChatGPT tools must be labelled read-only by their connector. Claude is held to an exact list by a hook.
- Fetched data is sent to the AI you are asking from. Check that this is allowed for work data.
- Uses ChatGPT's `app-server`, which OpenAI marks experimental, so an app update can break it. `npm run smoke` shows it.
- `claude_ask` uses your Claude plan's usage. `chatgpt_call` runs no model.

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

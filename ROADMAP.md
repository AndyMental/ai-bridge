# Roadmap

The goal: whichever AI app you ask from, it can read through any connector you have set up in any other AI app. Always read-only.

The next step is to make the bridge two-way: one AI hands work to another and gets the answer back, with no copying, pasting or prompt writing by you.

## Working now

- **ChatGPT's connectors**, through the ChatGPT desktop app.
- **Claude's connectors**, through Claude Code.
- **Gemini**, through your signed-in browser.
- **Connectors saved in other apps' settings files.** The bridge looks in Cursor, VS Code, Windsurf, Gemini CLI, Antigravity, GitHub Copilot CLI, LM Studio, Claude and Codex. Tested on one Mac: a real read through a Cursor connector, and connecting to ones from Antigravity, Claude and Codex. The other apps' files are read the same way but nobody has tried them yet.

## Next

1. **Two-way handoff.** Today one AI can read another's connectors. With this, you could say "hand this to ChatGPT and bring back the answer", from either side. What it has to do:
   - Carry the question and the background it needs, so you never write a prompt for the other app.
   - Show you what will be sent before it goes.
   - Bring the answer back into the chat you started from.
   - Return a clear error if something did not arrive, never a partial answer that looks complete.
   - Stay read-only towards your connected apps: the other AI can answer, but it can't send, edit or delete anything.
2. **Connectors that need a sign-in.** Some web connectors keep their sign-in inside the app that added them. The bridge needs its own sign-in for those, done by you in the browser.
3. **Connectors with no read-only labels.** Many never say which of their tools only read, so the bridge refuses all of them. You should be able to approve exact tool names yourself, as you already can for Claude.
4. **Project-level connectors.** Only each app's main settings file is read today, not the ones kept inside a project folder.

## Being checked

- **Perplexity.** It has connectors and a developer API that can use them. Open question: can an app on your computer use the ones you already connected?
- **Microsoft Copilot, Mistral and other assistants.** Not researched yet.
- **Gemini without a browser.** The Gemini app has no local interface that we know of.
- **Cursor and GitHub Copilot's own agents.** Both can run from the command line, but reading their settings files is faster and uses no model.

Ollama runs models and has no connectors of its own, so there is nothing to read from it.

## Help

Pick anything above and [open an issue](https://github.com/AndyMental/ai-bridge/issues/new) first. See [CONTRIBUTING.md](CONTRIBUTING.md).

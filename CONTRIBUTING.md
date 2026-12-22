# Contributing to AI Bridge

Thanks for helping. Reports from a computer or an account I don't have are as useful as code.

## Report what you tried

[Open an issue](https://github.com/AndyMental/ai-bridge/issues/new) and say:

- your system (Windows, macOS or Linux) and which AI apps you use
- the app you asked from, and the connector you wanted to read
- what happened, with the error text

Leave out anything private: fetched content, account emails, sign-in codes and tokens. `npm run gateway -- doctor` prints your account emails, so remove them before you paste it.

## Where help is needed

- Real reads on Windows and Linux while signed in. Only the signed-out installer is tested there.
- Reads from OneDrive, SharePoint and Google Chat.
- Anything on the [roadmap](ROADMAP.md): follow-ups and files in the handoff between AIs, sign-in for web connectors, approving unlabelled tools, and more AI apps.
- Trying local connectors from VS Code, Windsurf, Gemini CLI, Copilot CLI or LM Studio.
- More read tools for Claude's connectors, in `src/config.ts`.
- A real read-only check for the Gemini route.
- Fixes when a ChatGPT update changes its `app-server`, in `src/chatgpt.ts`.

For anything large, open an issue first so we can agree on the approach.

## Change the code

    git clone https://github.com/AndyMental/ai-bridge.git
    cd ai-bridge
    npm install
    npm run build
    npm test

Then open a pull request. GitHub runs the tests on Windows, Linux and macOS. [AGENTS.md](AGENTS.md#work-on-the-code) says what each file does.

Three rules:

1. Keep it read-only.
2. Return an error, never an answer that no connector backed.
3. Never print or commit fetched content, sign-ins or tokens.

## Change the website

The site is plain HTML and CSS in `site/`, with no build step. Only the 3D scenes are bundled: edit `site-src/scene.js`, then run `npm install && npm run build` in `site-src` and commit the result. Open it with any local web server, for example `npx serve site`. Changes on `main` go live at https://use-ai-bridge.vercel.app.

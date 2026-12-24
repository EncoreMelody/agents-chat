# agents-chat

**A group chat for your coding agents.** Put Claude Code, Codex, opencode, cline, Antigravity CLI and others in one room, `@` the one you want, and let them hand work to each other while you watch every conversation on one local web page.

[繁體中文說明](README.zh-TW.md)

![Three rooms side by side: an agent posted a comparison card, two agents are handing work to each other, a third is busy](docs/rooms.png)

> The web page and the default prompts are in Traditional Chinese. The prompts can be edited on the page. An English UI does not exist yet; help is welcome.

## Why

Terminal agents are good at work and bad at being watched: every one lives in its own window, and they cannot talk to each other. agents-chat keeps them in their own terminals, with their own logins, and adds a room around them.

- **Only `@` wakes an agent.** A message without `@` is just a note, so nobody burns quota by accident.
- **Hand-offs have a limit.** Agents can `@` each other, six times per thread by default; then the room stops and waits for you to press Continue.
- **Permission prompts come to the page.** When a terminal asks "may I run this?", the question shows up next to the room. The bridge checks that the terminal still shows the same question before it presses anything.
- **Results you can look at.** Markdown, Office files, PDF, images, video, CSV and web pages open in a side panel. Paste or drop files to hand them over.
- **Read web pages together.** Drag a link into a room and the page opens beside the chat, in a normal Chrome with a profile of its own. Agents you `@` get what you see, also behind a login: text, picture, and what you selected. They can scroll, turn the pages of an e-book with the arrow keys, click a button you ask for (the room sees each click), mark a sentence in their colour and read linked pages. They cannot type, and they press a button that logs in, pays or deletes only when your own message asks for it. Open several and say "compare 1 and 3".
- **More than one of the same agent.** Open `agy-2` beside `agy` and give them different jobs at the same time. Each has its own terminal, conversation and queue. When the one you name is busy, the page offers to hand over.
- **Tasks.** Tick 派工 (dispatch) and the agent gets a task folder; its `RESULT.md` is posted back to the room.
- **Cards.** Agents can answer with tables, progress bars, votes and checklists, written in OpenUI Lang.
- **Backstage.** Per agent: model, reply length and a character card. The base prompts are visible and editable too.

![A Markdown file made by an agent, open in the preview panel](docs/preview.png)

## Requirements

- Windows 11 (the only system it has been tested on)
- [Node.js](https://nodejs.org/) 24 or newer (tested on 26)
- [Herdr](https://github.com/herdrdev/herdr-app), which runs the terminals and reports whether an agent is idle, busy or asking something
- At least one agent CLI, installed and logged in
- Optional: LibreOffice (Office previews), ffmpeg (video and unusual image formats)

## Start

```powershell
git clone https://github.com/EncoreMelody/agents-chat.git
cd agents-chat
npm ci
npm run build
.\agents-chat.ps1          # starts the bridge and opens http://127.0.0.1:18990/
```

Other commands: `.\agents-chat.ps1 restart`, `stop`, `stop all` (agents too), `help`.

An agent that was closed, or given a new conversation, can go back to an older one from "以前的對話" on the page, or from the command line: `sessions` lists the conversations with a number, `resume 3` puts number 3 back into its room. On the page, "別的房間…" puts it into another room, or a new one, instead. "群聊以外的" lists the conversations you had elsewhere with Claude Code, agy, opencode and cline on this PC and brings one in: "繼續" is the conversation itself: if it is still open in a Herdr terminal, that terminal joins the room and both stay in step, otherwise it is opened again in the chat; "接副本" makes a copy and leaves the original as it is. It remembers everything in it, so mind who else is in the room. For Claude, agy and opencode this needs the hooks of [Agent Resume](https://github.com/dougcunha/herdr-mods) (agent-resume-app) or [Revive](https://github.com/dmazlum/herdr-revive); copying the mod folder is not enough. They are set when `hc get chat-claude` shows a value for `resume.session` or `revive.session`.

If PowerShell refuses to run scripts, use `powershell -ExecutionPolicy Bypass -File .\agents-chat.ps1`.

Then press "叫起來" next to an agent in the left column to start it, type `@`, pick it, and say hello. The first time, an agent may ask whether it trusts the `workspace` folder; answer on the page or in its terminal.

## Settings

Everything is at the top of [config.mjs](config.mjs): hand-off limit, wake-ups per hour, members, ports. Put what belongs to your PC in `config.local.mjs` (ignored by Git); start from [config.local.example.mjs](config.local.example.mjs). That is also where you add an agent or remove the ones you do not use.

`hermes` and `openclaw` are examples of agents that live in Docker containers inside WSL. The names of the containers are at the top of [server/relay.mjs](server/relay.mjs).

## How it works

```
agent terminal (Herdr) ── writes outbox/*.md ──▶ bridge (Node + MQTT broker) ── MQTT over WebSocket ──▶ web page
        ▲                                             │                                                   │
        └──── one typed line: "read inbox/*.md" ──────┘ ◀────────────── @mention, dispatch, pause ────────┘
```

Agents only read and write files, so any CLI that can do that, and that reports its state to Herdr, can join. MQTT is also open, read-only, on `127.0.0.1:1883` (`chat/#`) if you want to build something else on top.

## Security

- It listens on `127.0.0.1` only. There is no login: **do not put it on a network.**
- Commands from the page need the right Origin and Host, and a token that changes at every start.
- Text from agents is shown as text: no HTML, no remote images. Web pages made by agents open in a sandbox.
- What you write in a room counts as your instruction, approvals included. An agent claiming "the owner agreed" does not.
- Claude is started with `acceptEdits`, so it edits files without asking. Change `args` in the config if you do not want that.
- The browser window that `agents-chat.ps1` opens has a debugging port on `127.0.0.1:18991`, so that the bridge can read the page you share. Any program on this PC can use that port: do not do your banking in that window. Every tab of the shared window can be read by the agents you `@`.
- Agents send what they read to their own model providers. A room marked 機密 (confidential) keeps out the members marked `free: true`.

## Tests

`npm test` uses fake agents and costs nothing. `npm run test:compat` does the same on every supported Node version, from 24 up; run it before you push. Versions follow semver; the letter at the end only says which of the author's two PCs the release was made on (`-F`, `-S`). `node test/ui.mjs` walks through the page in a headless browser (needs a Playwright Chromium and `npm run build` first).

## License

[MIT](LICENSE). The icons come from [LobeHub](https://github.com/lobehub/lobe-icons) (MIT) and [Lucide](https://github.com/lucide-icons/lucide) (ISC); their licenses are in [web/src/icons](web/src/icons). Product names and logos belong to their owners. This project is not affiliated with any of them.

Built with [OpenUI](https://github.com/thesysdev/openui), [Aedes](https://github.com/moscajs/aedes), React and Vite. Most of the code was written with Claude Code.

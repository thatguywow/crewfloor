<div align="center">

# Crewfloor

**A live office for your coding agents.**

See who is working, who needs you, and who is editing the same file, all on one floor.

[**Try the live demo**](https://thatguywow.github.io/crewfloor/) · [**Read the full guide**](docs/GUIDE.md) · [Install](#install) · [Contribute](CONTRIBUTING.md)

[![Checks](https://github.com/thatguywow/crewfloor/actions/workflows/checks.yml/badge.svg)](https://github.com/thatguywow/crewfloor/actions/workflows/checks.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-4de1ff.svg)](LICENSE)
![Windows](https://img.shields.io/badge/Windows-PowerShell%205.1-2f6fd0.svg)

![Crewfloor: agents at their desks, an approval being answered, and the Mission, Night and Studio themes](screenshots/crewfloor.gif)

*Recorded in demo mode. All names and tasks are simulated.*

</div>

Running several Claude Code or Codex sessions means hunting through terminals to find the one that stopped to ask you something. Crewfloor reads those sessions on your Windows PC and shows each one as a person in an office. Use it with **Claude Code, Codex or both**. One provider is enough.

## What you get

- **See who needs you.** One small icon per person shows what they are doing. Words appear only when someone needs an approval, has a question or is stuck.
- **Answer from one place.** Approve or deny a request with the diff in front of you, send a message to a running session, or stop it.
- **Know who is who.** Every agent gets a name it keeps. Its chat title or job sits underneath, and helpers point to the lead they work for.
- **Catch collisions early.** Crewfloor flags two agents that recently asked to edit the same file.
- **Start work safely.** Hire an agent into a project, or into its own Git worktree, with an optional time limit.
- **Check work for free.** Local helpers look for merge markers and syntax errors without using any model tokens.
- **Get a second opinion.** Ask a separate read-only reviewer to look at the changes with fresh eyes.
- **Let two providers work together, if you want.** Connect Claude Code and Codex in a project, say who leads, and they pass tasks and reviews to each other. This is optional. OpenCode 2 can join as a third agent, and one of the three can lead the other two. This is new and has not been used with a real model yet.

Everything runs on your PC. Crewfloor listens only on `127.0.0.1` and sends its data nowhere. Agents you start or message use your own provider account as usual.

## A look around

| Mission control | Night library |
| :---: | :---: |
| ![Mission theme](screenshots/mission.png) | ![Night theme](screenshots/night.png) |
| **Daylight studio** | **One agent up close** |
| ![Studio theme](screenshots/studio.png) | ![An agent selected, with its actions](screenshots/agent.png) |

<details>
<summary><b>What every icon means</b></summary>

![The help window with all status icons](screenshots/status-icons.png)

</details>

## Install

You need Windows and at least one of Claude Code or Codex. There is nothing to build.

1. [Download the ZIP](https://github.com/thatguywow/crewfloor/archive/refs/heads/main.zip) and extract it.
2. Double-click **Install.cmd**.
3. Open **Setup** in Crewfloor. It checks your PC and names the next step.

Or paste this into a coding assistant with terminal access on your PC:

> Set up https://github.com/thatguywow/crewfloor on this PC. Read AGENTS.md, explain the local changes, run the installer, verify /health and open the dashboard. Leave startup at sign-in off.

**What it changes.** It copies the app to `%LOCALAPPDATA%\AgentOffice`, adds a Start menu shortcut, and adds hooks to your Claude Code and Codex settings. Your other hooks are kept and a backup is saved. Codex asks you to review its hooks before they run. [See the details](docs/GUIDE.md#what-it-changes-on-install) or [how to uninstall](docs/GUIDE.md#uninstall).

**Only want the two agents to talk to each other?** Use the [connection plugin](plugin/README.md). It works without the app.

**Just looking?** Use the [live demo](https://thatguywow.github.io/crewfloor/), or [run it without installing](docs/GUIDE.md#explore-without-installing).

## Good to know

- Crewfloor shows evidence, not guesses. If it cannot tell what an agent is doing, it says so. [What Quiet means](docs/GUIDE.md#status-icons)
- Desktop and terminal sessions both appear. Starting new agents from Crewfloor needs the provider's command-line version.
- Node.js 24 is optional. Only project notes and connecting two providers need it.
- Cost figures are rough estimates, not your bill. [What the numbers mean](docs/GUIDE.md#what-the-numbers-mean)
- It is young software. Waking an idle Claude Code session was confirmed in a real session. Waking Codex and starting an agent automatically have been tested with stand-ins only.

**[Read the full guide](docs/GUIDE.md)** for every feature, limit and setting.

## Contribute

Ideas, bug reports and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md), look at the [roadmap](ROADMAP.md), or [open an issue](https://github.com/thatguywow/crewfloor/issues). If Crewfloor helps you, a star makes it easier for others to find.

## License

[MIT](LICENSE). Use it, change it and share it, for work or for fun.

Crewfloor is an independent project. It is not affiliated with or endorsed by Anthropic or OpenAI.

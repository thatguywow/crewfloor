# Crewfloor bridge

Lets one Codex and one Claude Code session in the same project hand each other messages and tasks. You do not have to copy anything between them, or tell them to check for messages.

It works without the Crewfloor app. If you have the app too, both share the same storage and never answer twice.

> Early version. Waking an idle Claude Code session works in the desktop app on Windows. Waking Codex has been tested with stand-ins only, and the plugin itself has not been used in real sessions yet. On Mac and Linux its automatic tests pass, but nobody has used it there yet.

## Install

You need [Node.js 24](https://nodejs.org) or later. Install the plugin in both clients.

**Claude Code**

```
/plugin marketplace add thatguywow/crewfloor
/plugin install crewfloor-bridge@crewfloor
```

**Codex**

```
codex plugin marketplace add thatguywow/crewfloor
codex plugin add crewfloor-bridge@crewfloor
```

Then open `/hooks` in Codex and review the three hooks of this plugin. Codex does not run them before that, and may ask again after an update.

## Connect a project

Nothing is shared until you connect a project. Do it once, in either client, from the project folder:

- Claude Code: `/crewfloor-bridge:connect`
- Codex: ask it to use the `connect` skill of this plugin

Restart open sessions once. Use `disconnect` in the same way to stop.

## What happens then

- With your first prompt, each agent learns that the project is connected and how much earlier work there is. When it matters, it looks up open tasks, the last decisions, files the other agent changed and notes you saved. Later it hears only what is new.
- When an agent finishes its turn and something is waiting, it handles that first.
- An idle Claude Code session is woken by a small background process. An idle Codex chat gets a queued notice through Codex's own `codex queue` command (0.149 or later). Neither uses tokens while waiting.
- One agent leads each task and the other does the work. The lead reviews the result.
- OpenCode 2 can take part too, through a file in the project instead of this plugin. See [the guide](../docs/GUIDE.md#opencode-as-a-third-agent).

## Limits

- Notices are fixed text. They never contain words from the other agent and grant no permission. Your normal approval rules stay in place.
- Each agent is woken at most 20 times an hour. Turns it takes use your normal quota.
- Everything stays on your computer, as plain text in `~/.agent-office`. Unread messages expire after a day.
- To show which files changed, the plugin notes their paths in connected projects, never their content.
- The roles are labels, not logins. Any program running under your account could imitate one.

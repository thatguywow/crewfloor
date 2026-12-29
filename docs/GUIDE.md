# Crewfloor guide

The full breakdown of what Crewfloor does, how it decides what to show, and where its limits are. For a short overview, go back to the [README](../README.md), or try the [live demo](https://thatguywow.github.io/crewfloor/).

**Contents**

- [Quick start](#quick-start)
- [What is happening in the office?](#what-is-happening-in-the-office)
- [Plan work with Director](#plan-work-with-director)
- [Automatic checks and project history](#automatic-checks-and-project-history)
- [Explore without installing](#explore-without-installing)
- [Try a real task locally](#try-a-real-task-locally)
- [Low-usage tasks and verification](#low-usage-tasks-and-verification)
- [Working in the office](#working-in-the-office)
- [Review and handoff](#review-and-handoff)
- [Screen sharing and handoffs](#screen-sharing-and-handoffs)
- [Agent bridge](#agent-bridge)
- [Shared project memory](#shared-project-memory)
- [Run controls](#run-controls)
- [Connection checks and tray](#connection-checks-and-tray)
- [Approval behavior](#approval-behavior)
- [What the numbers mean](#what-the-numbers-mean)
- [What it changes on install](#what-it-changes-on-install)
- [Troubleshooting setup](#troubleshooting-setup)
- [Endpoints](#endpoints)
- [Interface layout](#interface-layout)
- [Development checks](#development-checks)
- [Uninstall](#uninstall)

## Quick start

**Windows · PowerShell 5.1 · Browser** · Use it with Claude Code, Codex or both. Node.js 24 is optional: only project notes, connecting the two providers and the development tests need it. Git is optional for diffs and isolated hiring.

### Ask a coding assistant

Paste this into an assistant with terminal access on **your Windows PC**.

> Set up https://github.com/thatguywow/crewfloor on this PC. Read AGENTS.md, explain the local changes, run the installer, verify /health and open the dashboard. Leave startup at sign-in off.

A chat with only web access can explain the steps. Installation requires access to the target PC and permission to run local commands.

### Install yourself

1. [Download the ZIP](https://github.com/thatguywow/crewfloor/archive/refs/heads/main.zip), extract it, and review [what changes](#what-it-changes-on-install). Double-click **Install.cmd**.
2. Use the tab opened by the installer, or choose **Crewfloor** from the Start menu.
3. Open **Setup**. It checks this PC and names the next step. One provider is enough. Connecting Codex and Claude Code is optional.
4. Try [demo mode](http://127.0.0.1:8787/#demo) or start a local coding session. Press **D** to switch modes. Codex asks you to review the installed hooks before they run. **Alerts** is optional.

Prefer a preview without installing hooks? [Run from the checkout](#explore-without-installing).

### What you can do

- **Find a blocker.** Select an agent who needs help, inspect its pending request and review the proposed diff.
- **Coordinate a team.** Compare overlapping file requests, draft a handoff, or give each worker a Git worktree. Review suggests a quick fresh-eyes check for active overlaps or failed local checks. A provider review requires a manual launch.
- **Verify locally.** Scout checks merge markers, Lint checks PowerShell and JSON, Relay tests the hook, and Lens checks the viewport. These four helpers use no model tokens.
- **Track messages.** A lead’s card shows the latest batch as queued, picked up by the hook, or expired. Pickup confirms the hook read it. The model may still have work to do. Uncollected batches expire 30 minutes after the last addition and are discarded on the next pickup or send.

## What is happening in the office?

The connection badge opens **Review → Connection details**. Activity and command delivery are independent.

### Names and roles

Every agent gets a short crew name, such as Ada or Linus, and keeps it across restarts. Under the name is what the agent is about: the chat title for a main agent, or the job it was given for a helper. Cards always show it. On the floor, point at a person to see it, or switch **Labels** to Full. A star and a **Lead** tag mark a main agent. An arrow marks a helper that works for one. The colour shows the provider, orange for Claude Code and green for Codex, and its name appears when you point at the dot. The pencil sets your own name for an agent. Leave it blank to go back to the crew name. The office remembers your label choice. Full labels go back to names only on a floor with more than ten people.

### Status icons

| Group | Status | Meaning |
| --- | --- | --- |
| Needs you | Needs approval | Waiting for you to approve or deny a request |
| | Has a question | Waiting for your answer |
| | Stuck | Three failed steps in a row |
| Working | Writing, running, reading, searching, thinking, delegating | What the latest step is |
| Listening | Listening | Waiting for the other provider through the optional bridge |
| Finished | Finished, stopped, failed | How the last turn ended |
| Quiet | Quiet | No sign of activity for three minutes, and no sign that the turn ended |

**What Quiet means.** Crewfloor reads local session files. After three minutes with nothing new it stops guessing. The agent may be running a long command, waiting in its own window, or closed. It stays on the floor, but you cannot send it orders until it shows activity again, and no alert is sent. After 30 minutes without activity it leaves the floor. A finished main agent stays for four hours, at most eight of them, so you do not miss its result. So does one with a question for you. Use **Dismiss** to clear one earlier. An agent that is waiting for the other provider shows Listening instead.

An agent that needs you shows its last steps on its card. **Decide** opens its request at the top of the panel.

The **?** window lists every icon.

### How the office knows

- **Working** means the latest turn is active or recent transcript events indicate work. **Quiet** means the signal is stale or inconclusive. The office stops inferring activity after three minutes without new evidence. A quiet session cannot be resumed as if it had finished.
- **Finished** follows a terminal event such as completion or interruption. The agent card describes the outcome. **Needs help** covers approval requests and errors. The office excludes internal Codex guardian reviews from the roster and keeps named project subagents visible.
- **Codex desktop** opens `state_5.sqlite` and `thread_history_1.sqlite` read-only under the Codex home. Alongside names, roles, statuses, types and timestamps, the adapter queries only paths from `fileChange` items. Message bodies and patch contents stay out of the query. Transcripts still supply available task, tool and usage data. If the desktop schema changes or the adapter is unavailable, the office falls back to transcripts.
- **Projects → File ownership** shows which agents recently edited each file. Quiet and finished agents remain visible as history. Edits made through shell commands may be missing, so check the diff before assigning overlapping work.
- **No hook** means the office has no recent hook signal for this session. In the interactive Codex CLI, enter `/hooks`, inspect the Crewfloor commands, and trust only the ones you recognize. Restart open sessions. After a tool call, check for a session signal under **Live**. See the [Codex hook trust guide](https://developers.openai.com/codex/hooks/).

## Plan work with Director

Select **Director**, choose a folder and describe the task. The local keyword matcher recommends a helper or a specialist. Override it with **Assign to**. Frontend, Testing, Architecture, Documentation and General prepare editable lightweight briefs. Inspect the folder, permissions and draft before launching. Creating a draft uses no model tokens.

1. Run a local check or select **Add to queue**. Use **Wait for** to hold a task until a previous task is manually accepted.
2. Under **Review**, open a result and use **Track task** to follow a finding. **Draft fix** prepares a separate brief. **Verify again** repeats the assigned check. The helper does not apply the fix.
3. Check what the new report covered before using **Accept manually**. A local recheck lists earlier findings that cleared when their files remained in scope and no findings remain in those files. Director requires a complete, clean full check for Scout and Lint tasks. It rechecks the source inventory at acceptance and blocks stale results. Use **Verify again** if files changed.

The live Director queue is saved on this PC in `~/.agent-office/workflow.json` with task text, project paths, dependencies and manual acceptance. Avoid secrets in task descriptions. Up to 120 tasks can be retained. Use **Remove** to delete a task. Demo tasks and Lens reports stay in the current tab. Detailed helper reports are retained for the running server only. If a link expires, use **Verify again**. No queued task launches a provider automatically.

## Automatic checks and project history

In **Helpers**, choose a project and turn on **Check after each turn**. The office saves this choice per folder. After an observed turn succeeds, Scout checks changed source files for conflict markers and Lint checks changed PowerShell and JSON files for syntax errors. Unchanged turns skip both jobs. A missing baseline triggers full checks. Neither helper uses model tokens or runs project scripts.

Open **Projects → Change coverage → Inspect** to review changed, removed and unsupported paths. Choose **Draft test plan** to prepare an editable brief or **Run full local checks** for a broader scan.

The office compares file sizes and modification times. Edits preserving both can go unnoticed. Inventory limits and excluded paths can leave gaps. Completions within four seconds share a check. The office ignores historical completions, interruptions and failures, and can miss turns that start and finish between observations.

Automatic checks keep running in the tray while the server is on. Turning the option off cancels pending automatic starts for that folder. An already-running check can finish. Results are marked **Automatic** in Review.

Open **Activity → Timeline** for the last 200 events across projects. Filter by folder or open a report while available. The saved timeline includes folders, timestamps, short session identifiers, roles, transitions and counts. Prompts, commands, full reports and task text stay out of timeline events. **Clear history** clears the saved timeline across projects. **Session actions** shows the existing in-memory feed, which may contain command and message excerpts.

## Explore without installing

Run the following command from the project directory.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File office.ps1
```

Open [the demo](http://127.0.0.1:8787/#demo) for simulated approvals, agents, hiring and project rooms, or use the automatically opened tab to inspect recent local sessions. With `-NoBrowser`, run the same command again without that flag to open a connected tab. A live page can receive permission requests if the hooks are already installed. Press **D** to switch modes. The preview does not install hooks or create a Startup shortcut.

## Try a real task locally

Open **Helpers**, pick your project, and select **Run selected checks**. These are fixed local PowerShell workers. They use zero model tokens and don't launch the project's scripts or test commands. In demo mode their results are simulated.

| Helper | What it checks |
| --- | --- |
| Scout | Looks for leftover merge conflict markers in common source and documentation files. |
| Lint | Parses PowerShell and JSON with Windows PowerShell. Other languages need separate tests. |
| Relay | Passes a unique message through the Office PostToolUse hook in an isolated temporary mailbox. Check **Live → Connection details** for an actual provider signal. |
| Lens | Inspects the current office viewport for clipping, overlapping controls and labels, mismatched canvas resolution and blank rendering. Pixels stay in the tab. It does not inspect other applications. |

Click a robot or open **Review** to see a report. **Recheck** reruns that role in the same folder and compares finding counts when the previous result is still available. Reports are kept in the running server's recent launch list. Each role appears once per folder for 30 minutes from launch or while active. A clean result covers only the specific check and the scanned files.

Source checks examine up to 3,000 entries, 500 files, 512 KiB per file and 16 MiB of text. The filters skip dependencies, common build folders, reparse points, most dotfiles and common secret filenames. The filters cannot identify every sensitive file. Use trusted local projects. A partial result indicates a scan limit or inaccessible files.

## Low-usage tasks and verification

- **+ Hire → Lightweight task** asks for a small change, targeted verification and a short answer. **Ask overseer → Quick review** requests at most three relevant files, three findings and 160 words. Both use low effort and verbosity for Codex. Provider calls can send project data and use quota. These options set no hard cost limit. Normal hire permissions still apply.
- Review reports and source checks track Git HEAD when available, file sizes and modification times before and after the run. The report flags up to eight changed paths. This can miss changes outside the scan, edits undone during a run or same-size writes with preserved timestamps.
- Use **Recheck** on an overseer report to reopen its settings with the original criteria for the same session. Confirm the provider and launch manually. Use an isolated worktree for attribution when agents share a project.

## Working in the office

- Press **F** to expand the office or exit full screen. **Native HD** follows display density up to about 16 megapixels and 8,192 pixels per side. **Eco** limits the scene to 1× and about 30 fps. **Retro** keeps the original blocky rendering. Labels stay sharp across modes. The browser remembers the setting.

- Choose **Mission**, **Night** or **Studio** for the orbital deck, rainy city library or daylight greenhouse. Drag to pan, scroll to zoom, press **0** to reset and **?** for shortcuts.
- Pick a room in the floor selector or **Projects**. Rooms group sessions by folder across providers. Up to 12 workers share a floor. Larger teams split across numbered floors with separate labs for local robots, 12 seats each. Select a roster card to jump to its floor. Approvals stay visible across all floors.
- **Shared edit** flags matching file paths in edit requests of the last hour from active agents in one folder, if one of them touches the file in its current turn. It can miss shell edits and older changes. Use **Git Diff** for staged and unstaged tracked changes, plus short status for untracked files. Patches are capped at 16,000 characters.
- Click an agent to open its folder, start a new terminal, rename it, or steer a hooked lead. **Broadcast** defaults to the current room when one is selected. Review the audience before sending.
- **+ Hire** optionally creates a sibling Git worktree on a unique `office/` branch from committed HEAD. Select the repository root. Uncommitted files and local environment files stay behind. The branch and folder remain after dismissal or launch failure. Review them with `git worktree list`.
- **Shifts** keeps up to 60 handoff snapshots across projects in this browser tab, including recent steps and edit requests. An idle snapshot can reflect inactivity. It does not certify completion. Reloading or switching modes clears the snapshots. Review copied text for private information.
- **Activity** shows recent decisions and orders. **Alerts** enables chimes and optional desktop notifications.

## Review and handoff

Open **Review** for idle sessions, tool errors, overlaps, launches and reports across projects. Marking work reviewed acknowledges that transcript revision in this tab. The item returns on new activity. **Compare edits** shows recent requests against a shared path, each agent's task, branch and last step. **Draft pause** prepares an editable message for a hooked lead. Review it before sending.

**Ask overseer** launches a separate review of the target's current folder. Choose the provider independently of the worker. In a shared checkout the review can cover changes from multiple agents. Use isolated worktrees when attribution matters.

- **Fresh eyes** passes your criteria without the worker's task, transcript or edit history. Applicable provider and project instructions may still be visible.
- **Informed** also supplies the task, five recent steps and recent edit paths. Check these for sensitive information before starting a review.
- Both ask for concrete defects, file and line evidence, impact and a regression check. The reviewer can report no supported defects. A review does not run tests, certify completion or authorize fixes. Select **Read report** to inspect it. **Draft follow-up** prepares up to 6,000 characters for an active hooked lead.
- Codex uses a fresh ephemeral session with read-only shell access, web search disabled, no saved-memory reads and no subagents requested. Claude uses restricted mode with Read, Glob and Grep, without session persistence. These controls depend on CLI support. Review only trusted projects and provider configurations. No automatic retry with broader permissions occurs.

The inbox tracks child processes and matches worker transcript IDs when available. An exit code of zero means the process exited normally. Check the result yourself. Error hints use predefined messages to avoid exposing raw logs. Launches and reports are kept in server memory, up to 30 recent completed entries alongside active jobs. Report display is capped at 64 KiB. Restarting clears in-memory history, stops timed launches and detaches unlimited launches. Temporary prompt and output files under `~/.agent-office` are normally removed after exit. An interrupted server can leave files behind.

## Screen sharing and handoffs

Choose **Privacy** before sharing the Crewfloor tab. Only the animated floor and the reveal button stay visible. This tab mutes new notifications and remembers the mode on refresh when session storage is available. The office keeps polling. Other tabs, existing notifications, the tray, browser tools and files on disk are outside this mode. Share just the tab and stop sharing before selecting **Reveal details**.

Select an agent and choose **Hand off**. Add the next step and check the suggested task, branch and recent filenames for sensitive details. Replace the unverified checks line with known results. Prepare a message to another reachable lead in the same folder, or choose a new hire and select a provider and model. Review the draft before sending or launching. The original agent continues running.

**Save for later** keeps the brief as a local task in **Review**. Reopen or remove it there. This is plain text in the local workflow file. Demo briefs stay in the tab. No transcript is automatically attached.

## Agent bridge

The bridge is optional. Skip it if you use one provider, or use both separately.

The bridge gives both leads the same inbox as MCP tools and adds shared tasks. Tell one agent what you want and who should lead. The lead delegates, the other agent does the work, and the lead reviews it. You do not copy messages between chats.

> Work with Claude Code on this through Crewfloor. You lead and review. Give the implementation to Claude Code.

**Set it up once per project.** This needs Node 24.

1. Open **Setup** and choose your project. If no agent has run there yet, add its folder first.
2. Choose **Connect**. You can also do this under **Projects → Bridge**.
3. Restart open sessions in that folder. Your provider may ask once whether to allow the `crewfloor` server.

That is all. The agents are now ready for each other, without a task or instructions from you. Each one listens once you have written to it in this folder. Ask any of them to involve another in its own chat. If you prefer to start from the dashboard, open **Projects → Bridge**, choose who leads and press **Start**. With a goal, the work starts at once. Without one, the agents only learn who leads, each with your next message to it.

After you connect a project, Setup shows what is left and confirms a step only when it has evidence. Starting Codex or Claude Code in the project counts, because each contacts the bridge when it opens. If you have several projects, choose one in Setup to check its connection. Settings alone never count as a working connection. Connecting is your permission for both agents to coordinate in that folder, so you do not repeat it in each chat. Nobody has to acknowledge messages, and it works the same whichever agent you talk to. The Bridge panel shows who is listening.

Connect adds one entry to `.mcp.json`, `.codex/config.toml` and `.claude/settings.local.json` in the project. If you choose OpenCode, it adds the file `.opencode/plugins/crewfloor.js`. For Codex, the entry also allows a call to this server to stay open for 30 minutes. It keeps your other entries, saves a backup of an existing file and keeps new files out of Git on this PC. It never edits user-wide provider settings, trust or approval rules. Codex loads project settings only for a trusted project. **Disconnect** removes the entries. To add or remove a single agent, tick or untick it in the Bridge panel. This takes effect at once. If you edited an entry, Crewfloor leaves it alone and tells you which one. A worktree counts as a separate project. Without the dashboard, run `node bridge.cjs connect` or `disconnect` in the project folder. To choose the agents, name them, as in `connect claude opencode`. In other projects, use the installed script at `%LOCALAPPDATA%\AgentOffice\bridge.cjs`.

A working session with Crewfloor hooks gets one short notice when something new is waiting for it, and reads it at the latest when its turn ends. The notice says that it is automatic and never includes text from the other agent. Sessions without hooks see waiting work the next time they use the bridge.

**Working back and forth.** After an agent hands work over, it uses a `wait` tool and stays open until the other agent answers. Waiting uses no model tokens. Each wait lasts up to 25 minutes and can be repeated. An agent stops after eight waits in a row with no answer. The Bridge panel shows who is listening and when each provider last used the bridge. After five minutes without a response you can remind an active hooked lead, once for each handoff. This queues a short automatic notice that expires after five minutes. It starts no run and never keeps a turn open.

**Reading by itself.** With the first prompt of a session in a connected project, the agent learns that it is connected. With later prompts it hears only what is new, once. This also needs the Crewfloor hooks. A project that is not connected gets nothing.

**Knowing what happened before.** A new session does not start blind. With its first prompt, the agent hears in numbers what earlier work there is, such as open tasks, files the other agent changed in the last four hours and notes you saved. If your request builds on that, it calls `catch_up` and gets the details:

- open tasks and who has to act
- the last three approved tasks, with result, review and the commit they were approved on
- files each agent changed recently, the last five commit titles and uncommitted changes in Git
- the titles of your saved notes, which it can open one at a time with `read_note`

An agent can read your notes but never save, change or delete one. If you ask for a fresh, independent review, it is told to skip all of this. To show changed files, the Crewfloor hook notes their paths in connected projects, never their content. Files changed by a shell command are not noted, but show as uncommitted changes. These records are removed after three days.

**Listening by itself.** You do not have to tell an agent to listen. The two apps allow different things, so it works differently in each:

| | When its turn ends | While it is idle |
| --- | --- | --- |
| Claude Code | Handles what is waiting, or stops | A small background process listens without using tokens and wakes the session when something arrives. A message from the dashboard wakes it too |
| Codex | Handles what is waiting, or stops | Crewfloor queues a short notice with Codex's own `codex queue` command (Codex 0.149 or later). An open chat picks it up within seconds, without using tokens before that |

Crewfloor relies on a wake-up only after it has seen one work on your PC. Until then, and with older Codex versions, Codex goes back to listening during shared work. A chat that is closed gets the notice when you open it again. After you press Stop or Esc in Codex, Crewfloor leaves that chat alone until you write in it. At most one unread notice waits per chat.

Both use your normal quota for the turns they take. Shared work means an open task, a task that changed in the last hour, or messages in both directions. A single note is not enough. Choose in the Codex row under **Projects → Bridge** whether Codex listens during shared work, whenever another agent is around, or never. With **Never** it is not woken either. While an older Codex listens it may not see what you type until the wait ends, so press **Stop** in Codex first. If you press Stop in either agent, it is not continued.

An automatic notice counts what is waiting. It never contains text from the other agent and grants no permission. To stop endless exchanges, Crewfloor wakes or continues each agent for new items at most 20 times an hour, and sends Codex back to listening at most 12 times an hour. Only sessions you opened yourself take part. The background process ends when you close the session, after eight hours, or when you disconnect. If you connected a project with version 2.8 or earlier, choose **Update this project** there once.

**What each status means**

| Status | Evidence |
| --- | --- |
| Planning | You gave a goal to two helpers. The lead has not handed out this part yet |
| Not delivered yet | No client of that role has fetched it |
| Delivered | A client fetched the text. Recorded automatically. It does not show that a model understood or agreed |
| In progress | The worker called `accept_task` |
| Ready for review | The worker called `submit_task` |
| Approved | The lead called `review_task` |

Each task has one lead and one worker. The lead can hand over the role, or you can switch it under **Projects → Bridge**. Every change needs the revision last read, so two sessions cannot both accept one task. A task can be returned four times before the agents must ask you.

**Starting an agent that is not open.** This part needs the provider's standalone CLI. To let Crewfloor start the next provider, choose **Approve runs** on a task and set the number of runs, the minutes for each run and a Claude spending cap. Crewfloor then starts one provider at a time in that folder, only when the task waits for it, and once per turn. If an open session is listening, it gets the turn and nothing is started. An approval ends when its runs are used, after any failure or stopped run, when you turn the bridge off, or after 24 hours. Each project is limited to 12 runs in 24 hours. Codex has no spending option here, so only time and run limits apply to it.

If you choose to continue the latest session, a finished one is resumed. An open one with hooks gets a message and nothing is started.

Unattended runs keep the normal launch permissions. If your provider would ask before using the bridge tools, an unattended run cannot answer and ends without progress. Whether to allow those tools in your provider settings is your decision.

**Limits.** Tasks, reviews and waiting were used in both directions between the Claude Code and Codex desktop apps on one PC. Waking an idle Claude Code session was confirmed once in the desktop app (2.1.358), within two seconds. Waking an idle Codex chat, continuing Codex at the end of a turn, runs that Crewfloor starts by itself, sign-in and unattended tool permission were tested with stand-ins only. The role is a label, and any program running under your account could imitate it or edit the store. Text from the other agent is marked as unverified and grants no permission. Data is plain text in `~/.agent-office/bridge.sqlite`. Closed tasks are removed 30 days later, when the next task is created.

### OpenCode as a third agent

You can connect any two of Codex, Claude Code and OpenCode, or all three. Tick OpenCode under **Projects → Bridge** and choose **Connect**, then restart OpenCode in that folder. It needs OpenCode 2 (`@opencode/cli`). Version 1 cannot load the file.

- OpenCode gets the same tools, hears what is waiting with your first prompt, and is woken while it is idle. After Esc or an error it is left alone until you write in it.
- With three agents, every task and message names the one it is for. The third agent does not see it. If a name is missing, the sending agent is asked to choose.
- The first time you add OpenCode anywhere, the task store changes to a new format. Your tasks are kept. An agent session that still runs an earlier Crewfloor version is then refused until you restart it. You cannot go back to that earlier version with the same store.
- You cannot remove an agent that still has an open task.
- When OpenCode has been used on the PC, **Setup** offers **Choose agents**, so you can pick it before the first connection. Untick an agent and it leaves the list.

**One agent leads the other two.** With all three connected, the list has choices such as "Claude Code leads, Codex and OpenCode work". Write the whole goal once. The lead gets it first, splits it with `assign_task` and gives each helper its own part. Until then the task shows **Planning** and the helpers see nothing. Each part is then accepted, submitted and reviewed like any other task. All agents work in the same folder, so the lead is told to give each one its own files or to hand out the parts one after another. Crewfloor does not enforce that. If the lead stops before it has handed out anything, it is reminded once. You can cancel a part at any time.

**Not there yet.** OpenCode sessions do not appear on the office floor, Crewfloor cannot start OpenCode by itself, and there are no approvals or messages from the dashboard for it. The connection follows the interface published for OpenCode 2.6.7 and was tested with that real version on Windows: connecting, waking, handing over, reviewing, and leading both others. The model was a scripted stand-in on the same PC, and scripts played the other agents. A real model, OpenCode's own terminal window, Mac and Linux are not tested yet. OpenCode marks one of the functions it uses as experimental, so an update may change it.

### The connection as a plugin

The connection also exists as a plugin that works without the Crewfloor app. It has the same tools, reads and wakes in the same way, and shares the same storage. It writes no files into your project. It needs Node.js 24. See [its own page](../plugin/README.md).

You can use both. It stays silent in sessions that the Crewfloor hooks already report. In a project that Crewfloor connected, Claude Code shows only one set of the tools. Codex shows both, and either one works.

### Local models

The connection joins agents, whatever model runs behind them. OpenCode with a local model, Codex with `codex --oss`, or Claude Code pointed at a local server should therefore work without extra setup. This is not tested yet.

## Shared project memory

Use **Projects → Memory → New note** to save a decision, checkpoint, verification result, blocker or short note. Give it a searchable title and a source label. A label records your attribution. Verify claims against current files and test results. Notes belong to the full Windows project folder. Another checkout, nested folder or worktree has separate notes.

- **Continue a task** by opening a note and choosing **Draft handoff**. Add the next step, check the text and choose the recipient. You can also use **Hand off → Add from project memory** to preview a note and append it to an existing brief.
- **Save progress** with **Hand off → Create checkpoint**. Review the title, context, attribution and lifetime, then select **Save note**. A checkpoint is reusable context. **Save for later** keeps a separate task in Review.
- **Stay in control** by selecting what to share. Crewfloor never automatically adds the notes to provider prompts, approval hooks or overseer reviews. The dashboard fetches titles and metadata on demand, then reads only the selected entry. Demo mode has no memory access.
- **Manage retention** by editing or deleting a note. Choose 7, 30 or 90 days, or keep it until deletion. Expired notes disappear from queries and are purged on the next successful write to that project. Copies in drafts, queued tasks or provider history have separate lifetimes. If another tab changes a note first, reopen it to reconcile edits.

The optional store uses Node 24 with built-in SQLite. It is created at `~/.agent-office/memory.sqlite` on first save, outside the repository and separate from provider files. It holds up to 60 current notes per project, with 1,200 characters per note. The database is local plain text. Anyone who can access that Windows account or a paired dashboard can potentially read it. Keep secrets out. Folder scoping prevents accidental mixing and does not enforce filesystem permissions. The same folder can change branches, so include the commit when recording evidence.

A coding assistant working in this checkout can read selected context when asked. Run `node --no-warnings memory.cjs list` for current-folder titles and IDs. Then run `node --no-warnings memory.cjs read NOTE_ID` with the selected ID. In another project, invoke the installed script by absolute path **from that project's folder**. No API credentials, cloud sync or automatic transcript import are involved.

## Run controls

**Hire** and **Review** offer an optional timer from 5 minutes to 4 hours. The default is unlimited. Under **Review → Launches & reports**, **Stop run** asks for confirmation before stopping that run and its child processes. Only new hires and reviews started by this server are eligible. External sessions, resumed sessions and local helpers have no stop button.

A timed run stops if the server exits. Closing a browser tab leaves the server running. The server checks deadlines every few seconds and allows a short grace period before forcing a stop. A stop can interrupt a write. Check the working tree afterwards. Earlier changes and usage remain.

**Git Diff** loads in the background. Two previews can run at once. Each has a 10-second deadline and shows up to 16,000 characters of staged and unstaged changes combined. Closing the preview dismisses it. Results expire from server memory after one minute.

## Connection checks and tray

Hooks are optional for viewing work, checking a folder or running automatic verification. Trust allows a local PowerShell script to receive tool details with your user permissions. Review the script and command before granting trust. In the Codex desktop app, look for **Settings → Hooks** or **Review hooks** if available. In the interactive CLI, use `/hooks`.

**Review → Connection details** also shows whether each CLI can be launched and where it was found. A CLI on the PATH this server inherited can disappear after a restart. One on your saved PATH is found without a restart. Claude Desktop alone cannot be launched from Crewfloor. Sign-in stays "not checked" until a launch works or is rejected, because Crewfloor does not read provider credentials.

| Event | Office behavior |
| --- | --- |
| UserPromptSubmit | Records the new turn and clears the previous session pass. |
| PreToolUse | Can stop a dismissed lead before its next tool. It cannot undo completed work. |
| PostToolUse | Delivers queued messages after a tool call. |
| Stop | Can pass a pending message back to the agent at turn end. |
| Interrupt (Claude) | Clears a lead session pass when the client reports an interruption. |
| PermissionRequest | Can show supported approval requests in the office. If the office declines to decide, the client retains control. |

Hooks do not automatically enable session passes or project rules. An instruction delivered through a hook can cause a model to perform more work and use tokens.

Click the connection badge to see CLI detection, configured hook events and observed signals. The first two do not establish that the client trusts and executes hooks. For Codex use `/hooks` to check trust. Restart existing client sessions after installing hooks. After a server restart, open a fresh tab from Start or the tray.

**Desktop detected · standalone CLI not found** means Crewfloor can see Claude Desktop files. Desktop sessions can still report activity. Hiring requires a separate Claude Code CLI. Crewfloor checks its current PATH, standard install folders and then local folders on the saved Windows PATH, so it can discover a new installation while running. A found CLI does not confirm sign-in. If the result differs between launches, check the PATH of the account and app that started Crewfloor.

**Connecting a browser.** The launcher opens a one-time link valid for 90 seconds. The browser removes the pairing code from its address bar and keeps the resulting control token in tab session storage. A plain visit to the local address shows connection instructions. Do not share launch links. This limits access from anonymous local HTTP clients. Processes with control of your Windows account or browser may still access your data.

**Config opens in the wrong editor?** Select **Live → Connection details** and use the provider's **Open in Notepad** button. It opens the local settings file without changing the default editor. Avoid posting settings files or screenshots containing secrets.

**Scope.** The dashboard observes local sessions. Cloud-only sessions and some hosted tool events may be absent. Claude hires use `acceptEdits`, so file edits may proceed without a separate prompt. Consider a worktree. The Claude reviewer can inspect current files but cannot request Git diffs. Bash approval rules do not match PowerShell commands.

The installer enables the Windows tray. For a temporary preview, add `-Tray` to the launch command. Double-click to open the office, or right-click to open, restart or quit. A red badge counts pending Office requests. The tooltip shows the oldest wait. Tray mode keeps the dashboard hook available in the background, even while the open tab is in demo mode. With no tray and no live dashboard, requests fall back to the original client.

## Approval behavior

For Claude, a terminal approval can remain pending while another call to the same tool completes. Crewfloor matches tool IDs when available. When [PermissionRequest omits the ID](https://code.claude.com/docs/en/hooks#permissionrequest-input), it compares a SHA-256 fingerprint of the tool name and normalized input for the waiting indicator. No command text is stored in this marker. Identical inputs without IDs are indistinguishable after the request returns to the terminal. The approval queue uses distinct random IDs for decisions.

The approval queue covers every room. **Next** cycles requests and **A** focuses Approve. Press Enter to confirm. Each decision belongs to one request ID. The hook waits up to 90 seconds while the tray or a live page is active. If both go away, the request returns to the original client. Review truncated changes there.

**Session pass** is available on an active lead after it reports a v2.2 hook event. Choose one or more exact commands for this transcript and folder. The pass is cleared on a Stop or new prompt hook and expires after 15, 30 or 60 minutes even if the hook never fires. It affects future requests and can be revoked in the agent panel or under **Rules**. Project rules apply separately to all agents in the matched directory. A session pass never disables a broader project rule.

Rules are disabled by default. You can enable an exact Bash command for a trusted working directory. Available commands are `git status`, `git diff --stat` and `git log -1 --oneline`. Check the repository and Git configuration before enabling a rule. The hook can apply rules while the page is closed. Test runners can execute repository code and remain manual. Legacy regex rules are inactive with the new hook. The first save backs up an existing rules file to `rules.json.bak` if that backup is absent.

Keep the dashboard and hook versions together. A preview of the new server does not upgrade previously installed hooks. Older hooks use a different request format and can still honor old rules.

## What the numbers mean

The parser reads recent transcript data. Tool counts, steps and file lists can be partial. Token labels reflect the latest reported usage. The context bar appears when a window size is available. The context bar estimates occupancy from the latest reported token count. The selected Codex agent also shows cumulative session tokens and the primary and secondary account limits when available and unexpired. These snapshots may lag the provider.

**Projects → Set alert** compares a threshold with increases in observed Codex session totals, including cached input. The first reading sets a baseline. Missing intervals, counter resets and Claude usage can leave gaps. This visual warning clears on reload or demo switch. It does not enforce a quota.

Dollar figures are illustrative estimates from fixed model-family assumptions in `estCost`. Codex session totals are used when available, with cached input separated from uncached input. Claude figures use the latest reported message and separate cache creation from reads. Project estimates sum these scopes. They do not measure actual subscription charges or daily spend.

## What it changes on install
- Copies the app to `%LOCALAPPDATA%\AgentOffice`
- Adds Crewfloor hooks to `~/.claude/settings.json` and `~/.codex/hooks.json` (preserving existing hooks, including sibling hooks in the same group, and keeping a `.before-agent-office` backup)
- Creates a **Crewfloor** Start menu shortcut. New installations start manually. Updates preserve an existing login shortcut. To change it, run `powershell -NoProfile -ExecutionPolicy Bypass -File install.ps1 -StartAtLogin` or use `-NoStartup` from the extracted folder. The tray and background checks require a running server.

State and persistent metadata (remembered projects, nicknames, server log) live in `~/.agent-office`. It listens on loopback only (`http://127.0.0.1:8787`, or `$env:AGENT_OFFICE_PORT`) and does not send dashboard data to a remote service. Launching or steering a provider CLI can send code and prompts to that provider and use your account quota.

## Troubleshooting setup

Open **Setup** and choose **Check again**. A step marked **?** could not be confirmed.

- **Node.js was installed after Crewfloor started.** Crewfloor finds it by itself. Reopen Codex and Claude Code so that they can find it too. Setup also warns if an older Node.js comes first on your PATH, because the two apps would use that one.
- **Codex or Claude Code was installed later.** Setup notices it after its first session. Choose **Set up hooks** if you want live activity, messages and approvals. Nothing is changed until you do.
- **Hooks are set up but there is no signal since the settings last changed.** Restart the session. In Codex, review the hooks first. Tasks and messages between agents work without hooks.
- **An agent does not react to shared work.** Look under **Projects → Bridge**. An idle Codex can be woken from version 0.149 while its chat is open in the app or terminal. If nothing happens within a minute, send it any message once. An idle Claude Code session listens only after it has finished one turn since you connected the project. Codex also needs the Crewfloor hooks to go on at the end of a turn.
- **Connect refuses to change a file.** Someone edited the Crewfloor entry, or another server uses that name. Fix or remove that entry, then connect again.

### Set up the connection by hand

Open **Projects → Bridge → Set up by hand instead**, or run `node bridge.cjs setup codex` and `node bridge.cjs setup claude` in the project folder. Put the Codex text in `.codex/config.toml` and the Claude Code text in `.mcp.json`, both inside the project. Do not put it in your user-wide Codex settings, because the entry belongs to one folder.

### Inbox commands without the bridge

For one Codex lead and one Claude Code lead working under the same Windows account in the same folder, the optional inbox lets them exchange short progress reports without copying chat messages. Each needs terminal access and Node 24. A Claude desktop session that can run Node can use this even when Crewfloor cannot find the separate Claude CLI.

Give **both** agents the same permission in their own chats. Choose a single task or specify a project and how long permission lasts. For example:

> Coordinate directly with the other lead for this task using the local Crewfloor inbox. Read AGENTS.md first. Check at the start, before touching shared files, and before finishing. Exchange only project findings, ownership and test results. Acknowledge what you read. Do not start new sessions or wait in a loop.

An earlier prompt in one chat cannot change the other chat's permissions. If a lead already finished, ask it to check the inbox when you next resume it. A queued update does not wake a session.

In this checkout, these PowerShell examples use the **calling** role. In other folders, use the absolute path to the installed script at `%LOCALAPPDATA%\AgentOffice\peer.cjs` while keeping the project as the working directory.

```powershell
# Codex sends one update to Claude
$OutputEncoding = [Text.UTF8Encoding]::new($false)
'Hook fix ready for review. Please run the isolated fixture.' | node --no-warnings peer.cjs codex post

# Claude checks and explicitly acknowledges the chosen ID
node --no-warnings peer.cjs claude inbox
node --no-warnings peer.cjs claude ack MESSAGE_ID

# Codex checks delivery or cancels an outstanding update
node --no-warnings peer.cjs codex sent
node --no-warnings peer.cjs codex cancel OTHER_PENDING_ID
```

The same commands work in reverse. An inbox read returns the oldest eight pending messages. Acknowledgement records a deliberate action by the named role. It does not prove a model understood the update or completed the work. Neither role receives an automatic prompt or wakes up when idle. Messages cannot approve tools or run commands. Use separate worktrees when editing the same files concurrently.

Inbox data is plain text in `~/.agent-office/peer.sqlite`, separate from saved project memory. Roles are self-declared labels. Any process with access to the profile could impersonate either role. Never share credentials, transcripts or private client data. Use one lead per role per folder. Each direction allows 20 pending messages of up to 1,200 characters. Pending messages expire after 24 hours. Acknowledging or cancelling clears their bodies. Expired bodies and metadata over seven days old are purged on the next successful write.

## Endpoints
- `GET /` — Crewfloor page without credentials
- `POST /connect` — Exchanges a launcher-issued `X-Office-Pair` code once
- `GET /state` — Requires the page's `X-Office-Token` header. Returns live agents, remembered projects, activity, integration status, launch records and reports
- `GET /health` — Server version, uptime, CLI status
- `POST /cmd` — Token-protected actions (`allow`, `deny`, `msg`, `hire`, `resume`, `broadcast`, `rename`, `fire`, `dismiss`, `saveRules`, `viewHookConfig`, `openFolder`, `openTerminal`, `gitDiff`, `sessionPass`, `review`, `localCheck`, `workflow`, `memory`, `diffResult`, `cancelLaunch`, `bridge`, `setup`, `addFolder`, `removeFolder`, `repairHooks`)

## Interface layout

Edit markup in `index.html` and styling in `ui/styles.css`. Browser scripts in `ui/` run in page order and share a scope. The scene and input files handle the floor and camera. API, panels and render handle commands, forms and dashboard updates. Memory handles project notes and the handoff picker. Status holds the icons and wording for every agent state. Bridge handles the connection, shared tasks and run approvals. Setup shows first-run checks and adds folders. Demo and start provide fixture data and startup. When adding an asset, update both the page and `ui-assets.ps1`. The installer and server use that list. No bundler is required.

## Development checks

```powershell
node tests/office.test.cjs
node tests/desktop.test.cjs
node --no-warnings tests/memory.test.cjs
node --no-warnings tests/peer.test.cjs
node --no-warnings tests/bridge.test.cjs
node --no-warnings tests/bridge-context.test.cjs
node --no-warnings tests/bridge-turn.test.cjs
node --no-warnings tests/bridge-wake.test.cjs
node --no-warnings tests/opencode.test.cjs
node --no-warnings tests/plugin.test.cjs
node tests/setup.test.cjs
powershell -NoProfile -ExecutionPolicy Bypass -File tests/claude-interop.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tests/memory.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tests/bridge.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tests/turn-end.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tests/setup.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tests/status.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tests/launches.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tests/git-jobs.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tests/verification.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tests/review.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tests/transport.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tests/smoke.ps1
```

The JavaScript checks verify native sizing, worker state and deduplication, simulate traffic across all desks and exercise the diff, usage and shared-edit helpers. The Windows checks run the three helpers, verify a failing fixture followed by a clean recheck, and test low-effort arguments with a fake provider. They use temporary transcripts, settings, hook requests and a local Git repository. The test suite needs Git on PATH. The workflow in `.github/workflows/checks.yml` runs both on Windows, and the connection tests also on Linux and macOS.

The `plugin` folder carries copies of the connection files, so it can work alone. After you change one of them, run `node build-plugin.cjs`. A test fails when a copy differs.

See [the roadmap](../ROADMAP.md) for suggested follow-up work.

## Uninstall
```powershell
powershell -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\AgentOffice\install.ps1" -Uninstall
```

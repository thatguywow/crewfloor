# Crewfloor

**See who’s coding, who’s waiting, and where two agents might collide.**

Crewfloor turns local Codex and Claude Code sessions into a live isometric office on Windows. Open a project room, inspect an approval, or ask for a fresh review without hunting through terminal tabs.

[Quick start](#quick-start) · [How hooks work](#connection-checks-and-tray) · [Usage](#what-the-numbers-mean) · [Uninstall](#uninstall)

![Mission control in Crewfloor, with agents working across eight desks](screenshots/mission.png)

| Night · Rainy library | Studio · Daylight greenhouse |
| :---: | :---: |
| ![Night office](screenshots/night.png) | ![Studio office](screenshots/studio.png) |

*Captured from the demo floor. All names and tasks are simulated.*

## Quick start

**Windows · PowerShell 5.1 · Browser** · Git is optional for diffs and isolated hiring. The optional Codex desktop adapter and development tests use Node.js 24.

### Ask a coding assistant

Paste this into an assistant with terminal access on **your Windows PC**.

> Set up https://github.com/thatguywow/crewfloor on this PC. Read AGENTS.md, explain the local changes, run the installer, verify /health and open the dashboard. Leave startup at sign-in off.

A chat with only web access can explain the steps. Installation requires access to the target PC and permission to run local commands.

### Install yourself

1. [Download the ZIP](https://github.com/thatguywow/crewfloor/archive/refs/heads/main.zip), extract it, and review [what changes](#what-it-changes-on-install). Double-click **Install.cmd**.
2. Use the tab opened by the installer, or choose **Crewfloor** from the Start menu. Check the [health endpoint](http://127.0.0.1:8787/health) for `"ok":true`.
3. Try [demo mode](http://127.0.0.1:8787/#demo) or start a local coding session. Press **D** to switch modes. For steering and approval events, review the installed hooks in your client. In Codex use `/hooks`, then restart open sessions. **Alerts** is optional.

Prefer a preview without installing hooks? [Run from the checkout](#explore-without-installing).

### What you can do

- **Find a blocker.** Select an agent who needs help, inspect its pending request and review the proposed diff.
- **Coordinate a team.** Compare overlapping file requests, draft a handoff, or give each worker a Git worktree. Review suggests a quick fresh-eyes check for active overlaps or failed local checks. A provider review requires a manual launch.
- **Verify locally.** Scout checks merge markers, Lint checks PowerShell and JSON, Relay tests the hook, and Lens checks the viewport. These four helpers use no model tokens.
- **Track messages.** A lead’s card shows the latest batch as queued, picked up by the hook, or expired. Pickup confirms the hook read it. The model may still have work to do. Uncollected batches expire 30 minutes after the last addition and are discarded on the next pickup or send.

## What is happening in the office?

The connection badge opens **Review → Connection details**. Activity and command delivery are independent.

- **Working** means the latest turn is active or recent transcript events indicate work. **Quiet** means the signal is stale or inconclusive. The office stops inferring activity after three minutes without new evidence. A quiet session cannot be resumed as if it had finished.
- **Finished** follows a terminal event such as completion or interruption. The agent card describes the outcome. **Needs help** covers approval requests and errors. The office excludes internal Codex guardian reviews from the roster and keeps named project subagents visible.
- **Codex desktop** opens `state_5.sqlite` and `thread_history_1.sqlite` read-only under the Codex home. Alongside names, roles, statuses, types and timestamps, the adapter queries only paths from `fileChange` items. Message bodies and patch contents stay out of the query. Transcripts still supply available task, tool and usage data. If the desktop schema changes or the adapter is unavailable, the office falls back to transcripts.
- **Projects → File ownership** shows which agents recently edited each file. Quiet and finished agents remain visible as history. Edits made through shell commands may be missing, so check the diff before assigning overlapping work.
- **No hook** means the office has no recent hook signal for this session. In the interactive Codex CLI, enter `/hooks`, inspect the Crewfloor commands, and trust only the ones you recognize. Restart open sessions. After a tool call, check for a session signal under **Live**. See the [Codex hook trust guide](https://developers.openai.com/codex/hooks/).
- Agent names follow the available provider nickname or thread name, with a stable session suffix when unnamed. The pencil sets an office-only alias. Clear it to follow the provider again. Long labels are shortened on the floor.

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
- **Shared edit** flags matching file paths in recent edit requests from active agents in one folder. It can miss shell edits and older changes. Use **Git Diff** for staged and unstaged tracked changes, plus short status for untracked files. Patches are capped at 16,000 characters.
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

## Local agent inbox

For one Codex lead and one Claude Code lead working under the same Windows account in the same folder, the optional inbox lets them exchange short progress reports without copying chat messages. Each needs terminal access and Node 24. A Claude desktop session that can run Node can use this even when Crewfloor cannot find the separate Claude CLI.

To authorize coordination, tell **both** agents once for the task:

> Coordinate directly with the other lead for this task using the local Crewfloor inbox. Read AGENTS.md first. Check at the start, before touching shared files, and before finishing. Exchange only project findings, ownership and test results. Acknowledge what you read. Do not start new sessions or wait in a loop.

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

| Event | Office behavior |
| --- | --- |
| UserPromptSubmit | Records the new turn and clears the previous session pass. |
| PreToolUse | Can stop a dismissed lead before its next tool. It cannot undo completed work. |
| PostToolUse | Delivers queued messages after a tool call. |
| Stop | Can pass a pending message back to the agent at turn end. |
| Interrupt (Claude) | Clears a lead session pass when the client reports an interruption. |
| PermissionRequest | Can show supported approval requests in the office. If the office declines to decide, the client retains control. |

Hooks do not automatically enable session passes or project rules. An instruction delivered through a hook can cause a model to perform more work and use tokens.

Click the connection badge to see CLI detection, configured hook events and observed signals. The first two do not establish that the client trusts and executes hooks. If the CLI is missing, verify its installation and PATH in the account running Crewfloor. For Codex use `/hooks` to check trust. Restart existing client sessions after installing hooks. After a server restart, open a fresh tab from Start or the tray.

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

## Endpoints
- `GET /` — Crewfloor page without credentials
- `POST /connect` — Exchanges a launcher-issued `X-Office-Pair` code once
- `GET /state` — Requires the page's `X-Office-Token` header. Returns live agents, remembered projects, activity, integration status, launch records and reports
- `GET /health` — Server version, uptime, CLI status
- `POST /cmd` — Token-protected actions (`allow`, `deny`, `msg`, `hire`, `resume`, `broadcast`, `rename`, `fire`, `dismiss`, `saveRules`, `viewHookConfig`, `openFolder`, `openTerminal`, `gitDiff`, `sessionPass`, `review`, `localCheck`, `workflow`, `memory`, `diffResult`, `cancelLaunch`)

## Interface layout

Edit markup in `index.html` and styling in `ui/styles.css`. Browser scripts in `ui/` run in page order and share a scope. The scene and input files handle the floor and camera. API, panels and render handle commands, forms and dashboard updates. Memory handles project notes and the handoff picker. Demo and start provide fixture data and startup. When adding an asset, update both the page and `ui-assets.ps1`. The installer and server use that list. No bundler is required.

## Development checks

```powershell
node tests/office.test.cjs
node tests/desktop.test.cjs
node --no-warnings tests/memory.test.cjs
node --no-warnings tests/peer.test.cjs
powershell -NoProfile -ExecutionPolicy Bypass -File tests/claude-interop.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tests/memory.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tests/launches.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tests/git-jobs.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tests/verification.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tests/review.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tests/transport.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tests/smoke.ps1
```

The JavaScript checks verify native sizing, worker state and deduplication, simulate traffic across all desks and exercise the diff, usage and shared-edit helpers. The Windows checks run the three helpers, verify a failing fixture followed by a clean recheck, and test low-effort arguments with a fake provider. They use temporary transcripts, settings, hook requests and a local Git repository. The test suite needs Git on PATH. The workflow in `.github/workflows/checks.yml` runs both on Windows.

See [the roadmap](ROADMAP.md) for suggested follow-up work.

## Uninstall
```powershell
powershell -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\AgentOffice\install.ps1" -Uninstall
```

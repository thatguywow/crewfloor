# Crewfloor next steps

## Continuity and integration

- Validate project memory and handoffs in both directions with independent CLI sessions. Record which results came from fixtures. Agents in a connected project can look up saved notes with `catch_up`. Keep notes out of fresh-eyes reviews.
- Confirm with real sessions that Codex wakes from `codex queue` when idle, busy, interrupted and in the background. So far this was tested with stand-ins. Claude Code was woken by its background hook in a real desktop session on 2026-12-28. Its terminal version is still open.
- Start several agents at once, each in its own worktree.
- Try the connection plugin in real sessions of both clients, then decide whether it gets its own repository.
- Use OpenCode as a third agent with a real model, in its own terminal window, and on Mac and Linux. So far the real program (2.6.7) ran on Windows with a scripted local model. After that, show its sessions on the office floor.
- Let one agent lead the other two with real models on all sides. The hand-out was tested with the real OpenCode and scripted helpers.
- Bring the dashboard to Mac and Linux by moving its server from PowerShell to Node one part at a time, each compared with the current one. The connection between agents already has no Windows parts.
- Before a stable release, exercise upgrade and rollback with an existing workflow, hooks, tray shortcut and database. Keep the prior stable release available.

## First priority

1. **Improve verification evidence.** Director can track individual findings, prepare a fix brief and rerun local checks. Add links from a finding to a specific failing and passing project test, with separate human sign-off.
2. **Catch timestamp-preserving edits.** Director compares the source inventory again at acceptance. Add optional content fingerprints for the files actually checked, including after a Git checkout.
3. **Message receipts.** Show queued, picked up by hook, expired and cancelled states. Only show acknowledgement when the agent provides it. Store timestamps and random IDs, never the message itself.
4. **Exercise live integrations.** Test two real sessions of each supported CLI in a disposable repository. Check hook payload versions, parallel requests, expired approvals, delivery of orders, resume and shutdown. Record the client versions with the results.

## Next experiments

- **Cross-resolution visual QA.** Extend Lens beyond the current office view with repeatable viewport checks and locally saved, redacted comparisons.
- **Ownership handoffs.** Let one agent propose a short-lived claim on a file and let a second agent request a handoff. Keep claims separate from observed edits. Expire claims when a turn ends.
- **Verification gaps.** Offer an opt-in project profile listing the test commands an owner has vetted. Preview exact commands and ask before execution. Show the difference between marker checks, syntax checks and tests.
- **Read-only review by exception.** Suggest a small fresh-eyes review when a shared path also has a failed check. Show the exact paths, scope and estimated input before a user launches it.
- **Project budgets.** Show cumulative observed token deltas with coverage gaps. Let users set warnings per project and offer a local check first.

- **Usage history.** Track provider-specific cumulative deltas across polls, deduplicate Claude message IDs, handle counter resets and model changes, then add a daily wall chart with editable rates. Mark gaps instead of inferring spend from the latest context size.
- **Quiet hours.** Mute notification sounds on a local schedule while keeping tray counts and deadlines visible.
- **Longer shift history.** Offer opt-in local retention with an expiry, a clear-history action and a metadata-only default. Avoid storing commands, prompts and diff bodies by default.
- **Room customization.** Let users move plants, rugs and desk groups. Validate routes from the entrance to every seat before accepting a layout.
- **WSL discovery.** Start with read-only, explicitly selected distributions and home folders. Label Windows and Linux paths separately. Verify hook delivery before presenting controls.
- **Release packaging.** Test the real download on a clean Windows PC and publish checksummed releases. Keep the listener on loopback. Review authentication and transport separately before considering remote approvals.

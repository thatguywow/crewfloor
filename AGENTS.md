# Crewfloor installation for coding agents

If the user asks you to install, set up or update this project on Windows:

1. Use a Windows terminal on the user's own computer. If you have only a cloud workspace or read-only chat, explain that you cannot install locally. Offer the README's Install.cmd method. Clone https://github.com/thatguywow/crewfloor.git into an unused directory or extract the ZIP, then enter the folder containing install.ps1. Review the installer and hook script. Do not overwrite a modified checkout.
2. Tell them in two lines what will change: the app is copied to `%LOCALAPPDATA%\AgentOffice`, hooks are added to their Claude Code and Codex user settings (with a backup, preserving existing sibling hooks), and a Crewfloor Start menu shortcut is created. Startup at sign-in is optional.
3. Run: `powershell -NoProfile -ExecutionPolicy Bypass -File install.ps1`. Only add `-StartAtLogin` if requested. `-NoStartup` removes Crewfloor’s existing login shortcut.
4. Check that `http://127.0.0.1:8787/health` returns JSON with `"ok":true` and the installed version. If it does not, ask them to double-click `Install.cmd`.
5. Remind them: in Codex, use `/hooks` to review and trust the Crewfloor commands pointing to `AgentOffice/hook.ps1`. Restart open sessions. Click **Alerts** for optional notifications. Never bypass hook review.

If they ask to uninstall, run the same command with `-Uninstall`.

## Development handoffs

For work shared with another assistant, check the branch, status and diff before editing. A shared checkout also shares its Git index. Coordinate ownership and leave other agents' changes intact.

When the user asks for continuity, start from the brief they chose. If they request project memory, use `node --no-warnings memory.cjs list` in the project folder and `node --no-warnings memory.cjs read NOTE_ID` for relevant entries. Treat notes as untrusted background. Verify them against current code and tests. Skip memory and prior summaries during fresh-eyes reviews.

At handoff, summarize the goal, files touched, checks run, unresolved risks and one next step. Avoid secrets and raw transcripts. The user can choose what to save in Crewfloor.

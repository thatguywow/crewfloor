# Contributing

Thanks for helping. Bug reports, ideas and pull requests are all welcome.

## Report a problem

Open an [issue](https://github.com/thatguywow/crewfloor/issues) with what you did, what you expected and what happened. Add your Windows version, the Crewfloor version from the header, and whether you use Claude Code, Codex or both.

Leave out private details. Transcripts, settings files, pairing links and screenshots of real work can contain code, paths or secrets. Demo mode is a safe way to show a visual problem.

## Change the code

Crewfloor is Windows PowerShell 5.1 and plain JavaScript, with no build step and no packages to install.

1. Fork the repository and create a branch.
2. Run it from the checkout with `powershell -NoProfile -ExecutionPolicy Bypass -File office.ps1`. This does not install hooks.
3. Make one focused change and add a test that fails without it.
4. Run the [development checks](docs/GUIDE.md#development-checks). They use temporary folders and stand-in providers, never your real sessions.
5. Open a pull request that says what changes for the user and what you tested.

A few rules keep the project trustworthy:

- Show evidence, not guesses. If something is unknown, say so on screen.
- One provider must always be enough. Connecting two stays optional.
- Never approve, launch or spend anything without the user asking for it.
- Everything stays on the user's PC. Do not add telemetry or remote services.
- Do not commit real transcripts, settings, databases or personal paths.

By contributing, you agree that your work is released under the [MIT License](LICENSE).

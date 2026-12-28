---
name: disconnect
description: Stop sharing between Codex and Claude Code in this project. Use only when the user asks for it.
disable-model-invocation: true
---

The user wants to stop the connection between Codex and Claude Code in the project that is open now.

The script is `server/bridge.cjs` in the folder of this plugin, two folders above this file. Find its full path, stay in the project folder, and run:

```
node --no-warnings "<plugin folder>/server/bridge.cjs" off
```

It prints `"enabled":false` when it worked. Tell the user that messages and tasks stay on this computer and are no longer shared.

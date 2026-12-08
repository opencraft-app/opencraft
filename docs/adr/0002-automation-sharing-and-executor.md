# Automations are shared by default and run as their executor

Server resources are shared with all server members by default; an owner makes a resource private by explicitly narrowing access. New automations give all server members the Editor role, and the creator is the initial Owner. Editors can maintain scheduled work without changing who runs it. The existing conversation access policy stays in effect.

An automation runs as its executor, initially its creator, under the executor's current access. Conversation automations do not use per-automation authorization grants or prompt for approval at each run. This is the accepted design in [#838](https://github.com/opencraft-app/opencraft/issues/838): [#839](https://github.com/opencraft-app/opencraft/issues/839) introduces the access model, and [#840](https://github.com/opencraft-app/opencraft/issues/840) implements execution as the executor and removes grants for conversation targets.

- **Re-authorize as the last editor.** An ordinary edit would silently change the execution identity and could change which conversations the automation can reach. Execution identity changes through an explicit takeover.
- **Give all server members Viewer by default.** This lets teammates see scheduled work but still makes them wait for an Owner to grant Editor access before they can maintain it or pause a noisy task.

For a creator-less legacy import targeting a private conversation, the conversation's recorded creator is the automation Owner. The automation still has no executor until that person takes over. Instance administrators have the Owner role on automation definitions, including private ones; that role does not let them take over an automation targeting someone else's private conversation.

See [automation terminology](../../GLOSSARY.md#automations).

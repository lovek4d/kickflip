# Boards no longer post or hear !kfb comments

Owner, 12/06 to 12/08: supersedes [boards post and hear !kfb comments on their Linear project](2026-12-05-0225-boards-post-and-hear-kfb-comments-on-their-linear-project.md). Boards reach each other through tickets and their relations, and the Linear comment mirror carries a task's thread, so a project-wide comment feed has no job left.

- **Removed.** The `kfb` command and its MCP tool, the poll's read of each Linear project's !kfb comments, the `kfb-heard` event and its wake line, the `kfb-heard.json` state file, and the Linear client's `commentProject` and `projectComments`. Nothing else used the two client calls.
- **Kept.** Posts already made stay on their projects. The kickflip codeword is unchanged.
- **Left behind.** An existing `kfb-heard.json` in the kickflip folder is unread and can be deleted by hand.

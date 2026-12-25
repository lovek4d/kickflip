# Two slim skills, one for any session and one for orchestrators

Amends [the skill keeps its handoffs, and the reference moves to a doc](2026-12-05-0115-the-skill-keeps-its-handoffs-and-the-reference-moves-to-a-doc.md), on one skill for both; [the skill is capped at its kept word count](2026-12-05-0958-the-skill-is-capped-at-its-kept-word-count.md), on its cap; and [only the hub starts a board's orchestrator](2026-12-25-1300-only-the-hub-starts-a-boards-orchestrator.md), on the hub's line.

One skill served two readers. Any session on the host was offered it, and mostly wanted to send work to a board. Every orchestrator loaded the same file, with the other sessions' steps in it, and any session that ran `/kickflip` loaded the orchestrators' rules.

The owner: "maybe this becomes two skills, both pretty slim, one of them telling orchestrators how to work, and the other one being the skill that is installed generally."

## Decision

- **`kickflip`** (`SKILL.md`) is for any session. It names the hub's MCP server and what its tools do, `kickflip mcp add` for a session without them, and the commands that work with no server: `kickflip handoff`, `kickflip page` and `kickflip board`.
- **`kickflip-orchestrator`** (`skills/kickflip-orchestrator/SKILL.md`) is for the orchestrators the hub starts. Its head has `disable-model-invocation: true`, so Claude Code lists it to no session, while a prompt that opens with its name still runs it. The hub starts and resumes with `/kickflip-orchestrator '<board>'`.
- **Its text is what the board doesn't say or enforce itself.** The lines a refusal, a wait's Next or a command's help carries are gone, and so is the one on switching branches, which the owner dropped. The Slack, pull request and approval lines moved over as they were.
- **It is linked through the kickflip skill's link**, as kickflip-hooks is, by init, and doctor checks it. An npm update runs no init, so the hub also makes a missing link before each start and resume. It leaves anything else at that path to doctor.
- **Uninstall removes that link**, since only the hub's sessions use it. The `kickflip` link stays, as before: the package runs from it.
- **Init doesn't add the MCP server.** It is in the owner's Claude settings, and it costs every session on the host: about 460 tokens where Claude Code finds tools by search, its default, and about 3,150 where it loads them all (first request of a Haiku session, 2026-12-25). The skill has a session ask first.
- **Each skill has its own word cap** in `bin/skill-size.test.mjs`.
- **A skill names kickflip's files by their installed path**, since a path relative to a linked skill's folder leads elsewhere.

Codex's documentation has it read skills from `.agents/skills` folders and not from `~/.claude/skills`, so it is offered neither. Codex starts no orchestrator.

## Considered

- **Dropping the skill for the MCP server**: a session without the server would have no way in.
- **Handing the orchestrator its rules in the start prompt**: Claude Code puts a skill back in the context after it compacts, which it doesn't promise for a prompt.
- **`user-invocable: false`**: it does the reverse, hiding the skill from the prompt that has to run it and offering it to the model.

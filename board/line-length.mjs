// [A message between agents shows its summary, and a status line's length is asked for, not enforced](../docs/adr/2026-12-24-1230-a-message-between-agents-shows-its-summary-and-a-lines-length-is-asked-for.md)
// The one length of a status line whose words an agent writes, not counting the line's fixed lead ("Builder asked: ").
// The help and the briefs of every such line ask for it in these words. A longer one is taken and shown whole.
export const LINE_LENGTH = 100;
export const LINE_WORDS = `${LINE_LENGTH} characters or fewer`;
// The summary flag of a message to another agent, as a wait or a brief names it on a command.
export const SUMMARY_FLAG = `--summary "<${LINE_WORDS}>"`;

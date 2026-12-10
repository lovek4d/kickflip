// The pieces each MCP tool's input schema is written from (mcp-tools.mjs TOOLS): its fields' types and the tool itself.
export const KEY = { type: 'string', description: 'the task, <file>/<id> (hub/T-12)' };
export const AGENT = { type: 'string', description: 'the agent the record is for: main (the default) or a helper\'s name' };
export const TEXT = (description) => ({ type: 'string', description });
export const FLAG = (description) => ({ type: 'boolean', description });
export const LIST = (description) => ({ type: 'array', items: { type: 'string' }, description });
export const MINUTES = { type: 'integer', description: 'minutes before the wait gives up (9 by default): call again while it says still waiting' };
export const PATH = (description) => ({ type: 'string', description: `${description}; an absolute path` });
// docs/adr/2026-12-08-0634-agents-pass-each-pr-issue-or-ticket-as-a-ref-object.md
export const REF = LIST('each PR, issue or Linear ticket the words name, as JSON: {"type":"pr"|"issue"|"linear","project":"owner/repo"|"ENG","id":12}; the words write {ref1}, {ref2} … where each goes, in this order, and a bare #12 is refused');

// command: its words; description; args: its positionals' input names, in order; properties: every input; required;
// read: whether it only reads (readOnlyHint); defaults: the inputs a call that leaves them out gets.
export const tool = (command, description, { args = [], properties = {}, required = args, read = false, defaults = {} } = {}) => ({
  command, description, args, read, defaults,
  input: { type: 'object', properties, required, additionalProperties: false },
});

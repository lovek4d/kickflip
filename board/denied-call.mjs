// A denied call, whole: a Bash command as written, a board MCP tool as its command's words, its task and its flags, or
// any other tool with its input.
const MCP_TOOL = 'mcp__kickflip__';
export function deniedCall(tool, input) {
  if (tool === 'Bash') return String(input?.command ?? '');
  if (!String(tool).startsWith(MCP_TOOL)) return `${tool}\n${JSON.stringify(input, null, 2)}`;
  const { key, ...rest } = input ?? {};
  const flags = Object.entries(rest).map(([k, v]) => (v === true ? `--${k}` : `--${k} ${JSON.stringify(v)}`));
  return [tool.slice(MCP_TOOL.length).replaceAll('_', ' '), ...(key ? [key] : []), ...flags].join(' ');
}

// [Agents call the board through its server's MCP endpoint](../docs/adr/2026-12-05-1030-agents-call-the-board-through-its-servers-mcp-endpoint.md)
// How the board's words to an agent name a command: its MCP tool and fields for an agent with the board's tools, the
// shell command for one without (run-log.mjs ADAPTERS tools). Both are made from the command's record, so words that
// name a command the role has no tool for, a field the command doesn't take, or a call short of a field it needs throw.
import { boardCli, MCP_TOOLS } from '../shared/board-cli.mjs';
import { adapterOf } from '../shared/run-log.mjs';
import { COMMANDS } from './commands.mjs';
import { ROLES, TOOLS } from './mcp-tools.mjs';

// The names and fields, with no whole call, in a line for the build of a record of kind: news, or a refusal.
export const buildersCommands = (kind) => commandsFor({ role: 'builder', tools: adapterOf(kind).tools });

const toolName = (command) => command.replace(/[ -]/g, '_');

// A value as a shell command writes it: a text quoted, as is any value with a space, and JSON in single quotes.
/** @param {Partial<import('./command-record.mjs').Arg>} field @param {string} value */
function shellValue(field, value) {
  if (value.includes('"')) return `'${value}'`;
  return field.shown || field.rest || /\s/.test(value) ? `"${value}"` : value;
}

// route: the board's, for call's shell command. role: the agent's (mcp-tools.mjs ROLES). tools: whether it has the
// board's tools. Each command is named by its words (builder done), and its input by its tool's fields.
/** @param {{route?: string, role: string, tools?: boolean}} agent */
export function commandsFor({ route, role, tools = true }) {
  const toolOf = (command) => {
    const name = toolName(command);
    if (!ROLES[role].includes(name)) throw new Error(`the ${role} role has no tool for "${command}"`);
    return TOOLS[name];
  };
  const fieldOf = (command, name) => {
    if (!Object.hasOwn(toolOf(command).input.properties, name)) throw new Error(`${command} takes no ${name}`);
    const { args = [], flags = {} } = COMMANDS[command];
    return args.find((arg) => arg.tool !== false && arg.name === name) ?? flags[name];
  };
  const shellFlag = (command, name, value) => (value === undefined || value === true ? `--${name}` : `--${name} ${shellValue(fieldOf(command, name), value)}`);
  const toolValue = (command, name, value) => (fieldOf(command, name).list ? [value] : value);
  return {
    // Whether the agent reads each command's tool description, which says its fields, what it prints and what it refuses.
    tools,
    // The command for a line that says when to run it: by its tool's name, or whole for the shell, which describes nothing.
    use(command, input) {
      return tools ? `\`${this.named(command)}\`` : this.call(command, input);
    },
    // The command run with input ({<field>: its value, true for a switch}, an undefined one left out), in backticks.
    call(command, input = {}) {
      const { args, input: { required } } = toolOf(command);
      const given = Object.entries(input).filter(([, value]) => value !== undefined);
      for (const [name] of given) fieldOf(command, name);
      const missing = required.filter((name) => input[name] === undefined);
      if (missing.length) throw new Error(`${command} needs ${missing.join(', ')}`);
      if (tools) return `\`${[`${MCP_TOOLS}__${toolName(command)}`, ...(given.length ? [JSON.stringify(Object.fromEntries(given.map(([name, value]) => [name, toolValue(command, name, value)])))] : [])].join(' ')}\``;
      const positional = args.filter((name) => input[name] !== undefined).map((name) => shellValue(fieldOf(command, name), input[name]));
      const flags = given.filter(([name]) => !args.includes(name)).map(([name, value]) => shellFlag(command, name, value));
      // turn's positional is a command of its own, which goes last, after --, as mcp.mjs argvOf puts it.
      const words = command === 'turn' ? [...flags, '--', ...positional] : [...positional, ...flags];
      return `\`${[boardCli(route), command, ...words].join(' ')}\``;
    },
    // The command by name alone, in a sentence about it.
    named(command) {
      toolOf(command);
      return tools ? toolName(command) : command;
    },
    // One of the command's fields, with the value to give it when there is one.
    flag(command, name, value) {
      fieldOf(command, name);
      if (!tools) return shellFlag(command, name, value);
      return value === undefined ? `\`${name}\`` : `\`${JSON.stringify(name)}:${JSON.stringify(toolValue(command, name, value))}\``;
    },
  };
}

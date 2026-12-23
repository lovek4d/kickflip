// The MCP tool of a board command, made from its record (command-record.mjs): its arguments and flags are the inputs,
// under their own names, each typed by its kind.
const DESCRIBED = {
  text: ({ says }) => ({ type: 'string', description: says }),
  path: ({ says }) => ({ type: 'string', description: `${says}; an absolute path` }),
  switch: ({ says }) => ({ type: 'boolean', description: says }),
  minutes: ({ says }) => ({ type: 'integer', description: says }),
};
/** @param {import('./command-record.mjs').Field} field */
const inputOf = (field) => {
  const { description, type } = DESCRIBED[field.kind](field);
  return field.list ? { type: 'array', items: { type }, description } : { type, ...(field.oneOf ? { enum: field.oneOf } : {}), description };
};

// → {command: its words, description, read: whether it only reads, args: its positionals' input names, in order, paths:
// the inputs that are files or folders, defaults: the inputs a call that leaves them out gets, input: its schema}
/** @param {string} name @param {import('./command-record.mjs').Command} command */
export function toolOf(name, { says, helpHas, args = [], flags = {}, read = false }) {
  const given = args.filter((arg) => arg.tool !== false);
  const fields = Object.entries(flags).filter(([, field]) => field.kind !== 'retired');
  return {
    command: name, read, args: given.map((arg) => arg.name),
    description: helpHas ? `${says} kickflip board --site <route> ${name} --help has ${helpHas}.` : says,
    paths: fields.filter(([, field]) => field.kind === 'path').map(([flag]) => flag),
    defaults: Object.fromEntries(fields.filter(([, field]) => field.toolDefault !== undefined).map(([flag, field]) => [flag, field.toolDefault])),
    input: {
      type: 'object',
      properties: Object.fromEntries([...given.map((arg) => [arg.name, inputOf(arg)]), ...fields.map(([flag, field]) => [flag, inputOf(field)])]),
      required: [...given.filter((arg) => !arg.optional).map((arg) => arg.name), ...fields.filter(([, field]) => field.required).map(([flag]) => flag)],
      additionalProperties: false,
    },
  };
}

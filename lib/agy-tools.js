// What the Antigravity CLI (`agy`) and Gemini do with botdot's tool definitions (ADR 353). Every run-scoped tool is the one the other engines
// have; only the way it is told to the model differs:
//   - `shape` makes a definition one Gemini accepts. Gemini refuses a request whose tool has an array without a typed `items`, an empty
//     `enum`, an `enum` of numbers or booleans (or null), or a `type` that is a list: `GenerateContentRequest.tools[i].function_declarations[j]
//     .parameters…`. The refusal ends the whole turn and names no tool, so no definition leaves here with one of them.
//   - `plan` divides the tools between those `agy` declares to the model itself (eager) and those the model is told of in botdot's own
//     instructions and calls through `call_mcp_tool` (lazy). `agy` keeps the schemas of the tools of an MCP server in a budget of about 20,000
//     tokens (measured with 1.5.29: 109 tools, 65,000 characters of definitions, fit; the 18 biggest of 124 were dropped, and no other
//     way to call them was left). A bot's tools are far more than that, so botdot chooses what is declared and cannot lose a tool.

// Characters of definitions (`JSON.stringify` of name, description and schema) botdot lets `agy` declare, with room to spare under what it fits.
const EAGER_CHARS = 40_000;

const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const list = (value) => (Array.isArray(value) ? value : []);

// One schema node, and what is under it, as Gemini takes it. The tool still checks its arguments against its own schema, not this one.
function shapeSchema(node) {
  if (Array.isArray(node)) return node.map(shapeSchema);
  if (!isObject(node)) return node;
  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === 'properties' && isObject(value)) out.properties = Object.fromEntries(Object.entries(value).map(([name, child]) => [name, shapeSchema(child)]));
    else if (key === 'items') out.items = shapeSchema(value);
    else if (key === 'anyOf' || key === 'oneOf' || key === 'allOf') out[key] = list(value).map(shapeSchema);
    else out[key] = value;
  }
  // A type that is a list (["string", "null"]): the one type, nullable when null was one of them.
  if (Array.isArray(out.type)) {
    const types = out.type.filter((type) => type !== 'null');
    if (types.length !== out.type.length) out.nullable = true;
    out.type = types.length === 1 || !types.includes('string') ? types[0] || 'string' : 'string';
  }
  if (Array.isArray(out.enum)) {
    const values = out.enum.filter((value) => value !== null);
    if (values.length !== out.enum.length) out.nullable = true;
    if (values.length && values.every((value) => typeof value === 'string')) out.enum = values;
    else {
      // Numbers or booleans in an enum: Gemini wants strings. The values stay in the description, and the tool checks what it is given.
      delete out.enum;
      if (values.length) out.description = [out.description, `One of: ${values.map(String).join(', ')}.`].filter(Boolean).join(' ');
    }
    if (out.enum && out.type !== undefined && out.type !== 'string') out.type = 'string';
  }
  if (out.type === 'array' || out.items !== undefined) {
    const items = out.items;
    if (!isObject(items) || typeof items.type !== 'string') out.items = { type: 'string' };
    if (out.type === undefined) out.type = 'array';
  }
  if (Array.isArray(out.required) && !out.required.length) delete out.required;
  return out;
}

// A tool as `agy` is told of it.
const shape = (tools) => list(tools).map(({ name, description, inputSchema }) => ({ name, description: description || name, inputSchema: shapeSchema(inputSchema || { type: 'object', properties: {} }) }));

// What is still wrong with a (shaped) schema for Gemini: [{ path, problem }], none when it is acceptable.
function problems(schema, path = 'parameters') {
  const found = [];
  const walk = (node, at) => {
    if (Array.isArray(node)) return node.forEach((child, i) => walk(child, `${at}[${i}]`));
    if (!isObject(node)) return;
    const array = node.type === 'array' || (Array.isArray(node.type) && node.type.includes('array'));
    if (array && !(isObject(node.items) && typeof node.items.type === 'string')) found.push({ path: at, problem: 'an array whose items have no type' });
    if (Array.isArray(node.type)) found.push({ path: at, problem: 'a type that is a list' });
    if ('enum' in node) {
      if (!Array.isArray(node.enum) || !node.enum.length) found.push({ path: at, problem: 'an empty enum' });
      else if (node.enum.some((value) => typeof value !== 'string')) found.push({ path: at, problem: 'an enum that is not all text' });
    }
    if (Array.isArray(node.required) && !node.required.length) found.push({ path: at, problem: 'an empty list of required properties' });
    for (const [key, value] of Object.entries(node)) {
      if (key === 'properties' && isObject(value)) for (const [name, child] of Object.entries(value)) walk(child, `${at}.${name}`);
      else if (key === 'items' || key === 'anyOf' || key === 'oneOf' || key === 'allOf') walk(value, `${at}.${key}`);
    }
  };
  walk(schema, path);
  return found;
}

const size = (tool) => JSON.stringify(tool).length;

// The tools of a run, { server: [definition] } (already shaped), as `agy` is to have them: which ones it declares itself (`eager`: the
// smallest first, as many as fit EAGER_CHARS), and the instructions that tell the model of the rest (`doc`). `refused` names a tool whose
// schema is still not one Gemini accepts: it is left out, never offered half.
function plan(servers, { budget = EAGER_CHARS } = {}) {
  const all = Object.entries(servers).flatMap(([server, tools]) => tools.map((tool) => ({ server, tool, size: size(tool) })));
  const refused = [];
  const ok = all.filter(({ server, tool }) => {
    const bad = problems(tool.inputSchema);
    if (bad.length) refused.push({ tool: `${server}/${tool.name}`, problems: bad });
    return !bad.length;
  });
  const eager = new Set();
  let used = 0;
  for (const entry of [...ok].sort((a, b) => a.size - b.size)) {
    if (used + entry.size > budget) break;
    used += entry.size;
    eager.add(`${entry.server}/${entry.tool.name}`);
  }
  const lazy = ok.filter(({ server, tool }) => !eager.has(`${server}/${tool.name}`));
  const doc = lazy.length
    ? ['More tools of botdot are not in your function list. Call one with call_mcp_tool: ServerName and ToolName as below, and Arguments an object that matches its schema. They are as real as the others, and a call that needs the owner\'s OK waits for it as the others do.',
      ...lazy.map(({ server, tool }) => `- ServerName ${JSON.stringify(server)}, ToolName ${JSON.stringify(tool.name)}: ${tool.description}\n  Arguments schema: ${JSON.stringify(tool.inputSchema)}`)].join('\n')
    : '';
  return { eager, lazy: lazy.map(({ server, tool }) => `${server}/${tool.name}`), refused, doc, offered: new Map(ok.map(({ server, tool }) => [`${server}/${tool.name}`, tool])) };
}

module.exports = { EAGER_CHARS, shapeSchema, shape, problems, plan };

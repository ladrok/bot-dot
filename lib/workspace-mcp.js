// The workspace and skills botdot has selected for this run. The engine's native tools stay disabled.
const fs = require('./principal-fs');
const path = require('node:path');
const { TextDecoder } = require('node:util');
const files = require('./workspace-files');
const { respond } = require('./mcp-rpc');
const { checkArgs } = require('./mcp-server');

const MAX_TEXT_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MIME = new Map([['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.webp', 'image/webp'], ['.gif', 'image/gif']]);
const text = (value) => [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }];
const string = { type: 'string' };

function read(root, rel, offset = 0, image = false) {
  const mimeType = image && MIME.get(path.extname(rel).toLowerCase());
  const file = fs.readSmallSync(path.join(root, rel), mimeType ? MAX_IMAGE_BYTES : MAX_TEXT_BYTES, root);
  if (!file) throw new Error('No readable file at that path.');
  if (file.data === undefined) throw new Error('That file is too large to read here.');
  if (mimeType) return [{ type: 'image', data: file.data, mimeType }];
  let content;
  try { content = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(file.data, 'base64')); }
  catch { throw new Error('Read a text file, a readable copy of an attachment, or a supported image.'); }
  if (content.includes('\0')) throw new Error('That file is not text.');
  const end = offset + 40_000;
  return text(content.slice(offset, end) + (content.length > end ? `\n[More text at offset ${end}]` : ''));
}

function create({ cwd, attachments, canRead, canReadAttachments = false, canReadUploads = false, canWrite, skills, command }, { signal } = {}) {
  const offered = new Map();
  const add = (name, description, properties, required, run) => {
    offered.set(name, { name, description, inputSchema: { type: 'object', properties, required }, run });
  };
  if (canRead) add('list_files', 'List a folder in your workspace.', { path: string }, [], ({ path: rel }) => text(files.list(cwd, rel)));
  if (canRead || canReadUploads || canReadAttachments || attachments?.size) add('read_file', 'Read a workspace file you have access to. Use the readable copy of an attachment when there is one. Text is read in chunks of up to 40,000 characters.', {
    path: string, offset: { type: 'integer', minimum: 0 },
  }, ['path'], ({ path: name, offset }) => {
    const rel = files.relOf(name);
    if (!Number.isSafeInteger(offset ?? 0) || offset < 0) throw new Error('Give a non-negative text offset.');
    if (!rel || !(canRead || (canReadUploads && rel.startsWith('uploads/')) || attachments?.has(rel))) throw new Error('That file is outside the scope of this turn.');
    return read(cwd, rel, offset, true);
  });
  if (canWrite) add('write_file', 'Write UTF-8 text to a file in your workspace. Makes missing folders. Use attach_file to send the result to the owner.', { path: string, text: string }, ['path', 'text'],
    ({ path: rel, text: body }) => text({ path: files.writeText(cwd, rel, body, MAX_TEXT_BYTES) }));
  if (skills?.size) add('read_skill', 'Read a granted skill by its listed name. Pass a relative file path to read one of its text resources.', { name: string, path: string }, ['name'], ({ name, path: rel = 'SKILL.md' }) => {
    const root = skills.get(name);
    if (!root) throw new Error('That skill is unavailable in this run.');
    return read(root, files.relOf(rel));
  });
  if (command) add('run_command', 'Run a command in the bot’s workspace on the botdot server, where its installed tools are available. For the account’s computer use run_shell instead.', {
    command: string, description: string,
  }, ['command', 'description'], async ({ command: script }) => text(await command(script, signal)));

  async function handle({ id, method, params }) {
    if (method === 'initialize') return respond({ id, result: { protocolVersion: params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'workspace', version: '0.1.0' } } });
    if (method === 'ping') return respond({ id, result: {} });
    if (method === 'tools/list') return respond({ id, result: { tools: [...offered.values()].map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) } });
    if (method !== 'tools/call') return respond({ id, error: { code: -32601, message: `Method not found: ${method}` } });
    const tool = offered.get(params?.name);
    if (!tool) return respond({ id, error: { code: -32602, message: 'Unknown workspace tool.' } });
    try {
      signal?.throwIfAborted();
      const args = params.arguments || {};
      const wrong = checkArgs(tool.inputSchema, args);
      if (wrong) throw new Error(wrong);
      return respond({ id, result: { content: await tool.run(args) } });
    } catch (e) {
      return respond({ id, result: { content: text(`Error: ${e.message}`), isError: true } });
    }
  }

  return { handle, tools: [...offered.keys()] };
}

module.exports = { create };

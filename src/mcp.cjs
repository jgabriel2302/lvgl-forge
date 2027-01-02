#!/usr/bin/env node
'use strict';
// MCP stdio, legacy session protocol (2024-11-05 through 2025-11-25).
// No file access or execution via tools: inputs and outputs are in-memory.
const readline = require('node:readline');
const { compile, preview } = require('./compiler.cjs');
const names = ['lvgl_validate', 'lvgl_compile', 'lvgl_preview'];
const descriptions = [
  'Validate Forge HTML, JSX or TSX and list required fonts/actions',
  'Return generated LVGL 9.1 ui.c and ui.h',
  'Return approximate HTML preview with declarative click interactions',
];
const tools = names.map((name, i) => ({
  name,
  description: descriptions[i],
  inputSchema: {
    type: 'object',
    properties: {
      modular: { type: 'boolean' },
      hardware: { type: 'object' },
      format: { type: 'string', enum: ['html', 'jsx', 'tsx'] },
      html: { type: 'string', maxLength: 200000 },
      modules: { type: 'object', additionalProperties: { type: 'string', maxLength: 800000 } },
    },
    required: ['html'],
    additionalProperties: false,
  },
}));
const supported = ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'];
function handle(req) {
  const { id, method, params = {} } = req;
  if (req.jsonrpc !== '2.0' || typeof method !== 'string')
    return { jsonrpc: '2.0', id: id ?? null, error: { code: -32600, message: 'Invalid Request' } };
  if (id === undefined) return null;
  let result;
  if (method === 'initialize')
    result = {
      protocolVersion: supported.includes(params.protocolVersion)
        ? params.protocolVersion
        : '2025-11-25',
      capabilities: { tools: {} },
      serverInfo: { name: 'device-forge', version: require('../package.json').version },
    };
  else if (method === 'ping') result = {};
  else if (method === 'tools/list') result = { tools };
  else if (method === 'tools/call') {
    if (!names.includes(params.name))
      return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Unknown tool' } };
    try {
      const a = params.arguments;
      if (
        !a ||
        typeof a.html !== 'string' ||
        Object.keys(a).some(
          (k) => !['html', 'modules', 'format', 'modular', 'hardware'].includes(k),
        )
      )
        throw Error('Expected html and optional modules');
      const modules = a.modules === undefined ? {} : a.modules;
      if (
        !modules ||
        typeof modules !== 'object' ||
        Array.isArray(modules) ||
        Object.values(modules).some((v) => typeof v !== 'string')
      )
        throw Error('Expected a map of module names to source strings');
      const format = a.format ?? 'html';
      if (!['html', 'jsx', 'tsx'].includes(format)) throw Error('Invalid format');
      if (a.modular !== undefined && typeof a.modular !== 'boolean')
        throw Error('Expected boolean modular');
      const r = compile(
        a.html,
        (name) => (Object.hasOwn(modules, name) ? modules[name] : undefined),
        'index.' + format,
        { modular: a.modular, hardware: a.hardware },
      );
      const data =
        params.name === 'lvgl_compile'
          ? {
              modules: r.modules,
              header: r.header,
              code: r.code,
              fonts: r.fonts,
              actions: r.actions,
            }
          : params.name === 'lvgl_preview'
            ? { html: preview(r.root) }
            : { valid: true, fonts: r.fonts, actions: r.actions };
      result = { content: [{ type: 'text', text: JSON.stringify(data) }], isError: false };
    } catch (e) {
      result = { content: [{ type: 'text', text: e.message }], isError: true };
    }
  } else return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } };
  return { jsonrpc: '2.0', id, result };
}
if (require.main === module)
  readline.createInterface({ input: process.stdin, crlfDelay: Infinity }).on('line', (line) => {
    let res;
    try {
      res = handle(JSON.parse(line));
    } catch {
      res = { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } };
    }
    if (res) process.stdout.write(JSON.stringify(res) + '\n');
  });
module.exports = { handle };

#!/usr/bin/env node
// Backed MCP server: a fact gate any agent can call before it sends, posts or files anything.
// Zero dependencies. MCP over stdio (newline-delimited JSON-RPC 2.0).
//   claude mcp add backed -- node /path/to/backed/mcp/server.mjs
import { readFileSync, statSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { check, verifyReceipt, extractFacts, ENGINE } from '../src/backed.js';

const SOURCE_SCHEMA = {
  type: 'array', minItems: 1,
  description: 'The documents the draft must agree with. Give text, or a local file path.',
  items: { type: 'object', properties: {
    id: { type: 'string', description: 'Short id, e.g. "quote-Q-2291"' },
    title: { type: 'string' },
    text: { type: 'string', description: 'Full text of the source' },
    path: { type: 'string', description: 'Local text file to read instead of text' },
    superseded: { type: 'boolean', description: 'True for an old revision: it can show the draft is out of date, but never backs it' },
  } },
};

const TOOLS = [
  {
    name: 'check_draft',
    title: 'Check a draft against its sources',
    description: 'Call this BEFORE you send, post or file any text you wrote from documents. It finds every price, amount, date, time, ' +
      'percentage, count, reference code, phone, email, link and name in the draft and looks for each one in the sources. ' +
      'Verdict PASS means every fact is backed by a quoted source line or worked out from source figures. HOLD means at least one fact is contradicted by a source, ' +
      'is in no source, is only stated about something else, is one the sources disagree on, or is a weekday that does not match its date: fix those facts and call again. Never send on HOLD. ' +
      'PASS covers only the values listed; claims made in plain words are not checked. ' +
      'Deterministic: no model decides what is true. Returns a receipt a person can re-check with verify_receipt.',
    inputSchema: { type: 'object', required: ['draft', 'sources'], properties: {
      draft: { type: 'string', description: 'The exact text you intend to send' },
      sources: SOURCE_SCHEMA,
      year: { type: 'integer', description: 'Year to assume for dates written without one (default: the year most used in the sources)' },
      names: { type: 'boolean', description: 'Also check personal and place names (default true)' },
    } },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'verify_receipt',
    title: 'Verify a Backed receipt',
    description: 'Re-runs the check on the same draft and sources and confirms the receipt was not altered and the sources did not change since.',
    inputSchema: { type: 'object', required: ['receipt', 'draft', 'sources'], properties: {
      receipt: { type: 'object', description: 'The receipt object returned by check_draft' },
      draft: { type: 'string' }, sources: SOURCE_SCHEMA, year: { type: 'integer' },
    } },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'extract_facts',
    title: 'List the checkable facts in a text',
    description: 'Lists every value Backed would check in a text (type, exact text, position). Useful to see what a draft commits you to.',
    inputSchema: { type: 'object', required: ['text'], properties: { text: { type: 'string' } } },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
];

function loadSources(sources) {
  if (!Array.isArray(sources) || !sources.length) throw new Error('sources must be a non-empty array');
  return sources.map((s, i) => {
    if (typeof s.text === 'string') return s;
    if (typeof s.path === 'string') {
      if (statSync(s.path).size > 4 << 20) throw new Error(`${s.path} is over 4 MB`);
      return { id: s.id ?? s.path, title: s.title ?? s.path, text: readFileSync(s.path, 'utf8'), superseded: s.superseded === true };
    }
    throw new Error(`source ${i + 1} has neither text nor path`);
  });
}

function render(report) {
  const lines = [report.summary, ''];
  for (const f of report.facts) {
    const mark = { backed: 'OK  ', contradicted: 'NO  ', conflicting: 'NO  ', ambiguous: '??  ', unbacked: '??  ', inconsistent: '!!  ' }[f.status];
    const why = f.status === 'backed' ? `"${f.evidence.quote}" (${f.evidence.sourceTitle})` : f.note + (f.conflict ? ` Source line: "${f.conflict.quote}"` : '');
    lines.push(`${mark}${f.type} "${f.text}": ${why}`);
  }
  for (const c of report.claims || []) {
    if (c.status === 'backed') continue;
    lines.push(`${c.status === 'contradicted' ? 'NO  ' : '??  '}sentence "${c.text}": ${c.note}`);
  }
  lines.push('', `Outcome ${report.outcome}. Receipt ${report.receipt.digest} (${report.receipt.engine})`);
  return lines.join('\n');
}

async function callTool(name, args = {}) {
  if (name === 'check_draft') {
    const report = await check(args.draft, loadSources(args.sources), { year: args.year, names: args.names });
    return { content: [{ type: 'text', text: render(report) }], structuredContent: report, isError: false };
  }
  if (name === 'verify_receipt') {
    const v = await verifyReceipt(args.receipt, args.draft, loadSources(args.sources), { year: args.year });
    return { content: [{ type: 'text', text: (v.ok ? 'VALID: ' : 'INVALID: ') + v.reason }], structuredContent: v, isError: false };
  }
  if (name === 'extract_facts') {
    const facts = extractFacts(String(args.text ?? '')).map(({ type, text, start, end }) => ({ type, text, start, end }));
    return { content: [{ type: 'text', text: facts.map((f) => `${f.type}: ${f.text}`).join('\n') || 'No checkable facts.' }], structuredContent: { facts }, isError: false };
  }
  throw Object.assign(new Error(`Unknown tool: ${name}`), { code: -32602 });
}

const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');
const rl = createInterface({ input: process.stdin });
rl.on('line', async (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
  const { id, method, params } = msg;
  if (id === undefined) return; // notifications need no answer
  try {
    let result;
    if (method === 'initialize') {
      result = { protocolVersion: params?.protocolVersion || '2025-06-18', capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'backed', title: 'Backed: fact gate for agents', version: ENGINE.split('@')[1] },
        instructions: 'Before sending any text you wrote from documents, call check_draft with the exact text and its sources. Send only on PASS.' };
    } else if (method === 'ping') result = {};
    else if (method === 'tools/list') result = { tools: TOOLS };
    else if (method === 'tools/call') {
      try { result = await callTool(params?.name, params?.arguments); }
      catch (e) { if (e.code === -32602) throw e; result = { content: [{ type: 'text', text: 'Error: ' + e.message }], isError: true }; }
    } else throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
    send({ jsonrpc: '2.0', id, result });
  } catch (e) {
    send({ jsonrpc: '2.0', id, error: { code: e.code || -32603, message: e.message } });
  }
});

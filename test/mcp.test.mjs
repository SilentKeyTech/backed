import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sources, badDraft, fixedDraft } from '../examples/supplier-case.mjs';

const SERVER = fileURLToPath(new URL('../mcp/server.mjs', import.meta.url));

function client() {
  const p = spawn(process.execPath, [SERVER], { stdio: ['pipe', 'pipe', 'inherit'] });
  const waiting = new Map();
  let buf = '';
  p.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const msg = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
      waiting.get(msg.id)?.(msg); waiting.delete(msg.id);
    }
  });
  let n = 0;
  const rpc = (method, params) => new Promise((res) => { const id = ++n; waiting.set(id, res); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  return { rpc, close: () => p.kill() };
}

test('MCP: initialize, list tools, hold the bad draft, pass the fixed one, verify the receipt', async () => {
  const c = client();
  try {
    const init = await c.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
    assert.equal(init.result.serverInfo.name, 'backed');
    const { result: { tools } } = await c.rpc('tools/list', {});
    assert.deepEqual(tools.map((t) => t.name), ['check_draft', 'verify_receipt', 'extract_facts']);

    const bad = await c.rpc('tools/call', { name: 'check_draft', arguments: { draft: badDraft, sources } });
    assert.equal(bad.result.structuredContent.verdict, 'HOLD');
    assert.match(bad.result.content[0].text, /^HOLD/);
    assert.match(bad.result.content[0].text, /SAR 9,240/);

    const good = await c.rpc('tools/call', { name: 'check_draft', arguments: { draft: fixedDraft, sources } });
    assert.equal(good.result.structuredContent.verdict, 'PASS');

    const v = await c.rpc('tools/call', { name: 'verify_receipt', arguments: { receipt: good.result.structuredContent.receipt, draft: fixedDraft, sources } });
    assert.match(v.result.content[0].text, /^VALID/);

    const err = await c.rpc('tools/call', { name: 'check_draft', arguments: { draft: 'x', sources: [] } });
    assert.equal(err.result.isError, true);
    const unknown = await c.rpc('tools/call', { name: 'nope', arguments: {} });
    assert.equal(unknown.error.code, -32602);
  } finally { c.close(); }
});

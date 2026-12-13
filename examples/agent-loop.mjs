// A real agent run: an LLM answers a client email from two documents, Backed gates the send.
// The agent talks to Backed over MCP (stdio), exactly as Claude Code or Cursor would.
// The send tool is locked: it only opens with a PASS receipt for the exact text being sent.
//
//   OPENAI_BASE_URL=https://api.tokenfactory.nebius.com/v1 OPENAI_API_KEY=... MODEL=openai/gpt-oss-120b node examples/agent-loop.mjs
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { sources } from './supplier-case.mjs';

const BASE = (process.env.OPENAI_BASE_URL || 'https://api.tokenfactory.nebius.com/v1').replace(/\/$/, '');
const KEY = process.env.OPENAI_API_KEY;
const MODEL = process.env.MODEL || 'openai/gpt-oss-120b';
if (!KEY) { console.error('Set OPENAI_API_KEY (any OpenAI-compatible endpoint: OPENAI_BASE_URL, MODEL).'); process.exit(1); }

// The client's email. Two of her figures are wrong, and she asks for a discount nobody offered.
const CLIENT_EMAIL = `From: Grace Haddad, Haddad Interiors <grace.haddad@example.com>
Hi Omar, just to confirm before I release the deposit: Q-2291 is 240 AP-60 panels, total SAR 9,420 before VAT,
delivered to our Riyadh site on Tuesday 21 January 2027? And I assume the 5% loyalty discount from last year still applies.
What deposit do you need, and what is your returns policy? Thanks, Grace`;

// ---------- MCP client over stdio ----------
const server = spawn(process.execPath, [fileURLToPath(new URL('../mcp/server.mjs', import.meta.url))], { stdio: ['pipe', 'pipe', 'inherit'] });
const waiting = new Map(); let buf = ''; let n = 0;
server.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); waiting.get(m.id)?.(m); waiting.delete(m.id); } });
const rpc = (method, params) => new Promise((res) => { const id = ++n; waiting.set(id, res); server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'backed-agent-demo', version: '0.1.0' } });
const { result: { tools: mcpTools } } = await rpc('tools/list', {});
const checkTool = mcpTools.find((t) => t.name === 'check_draft');

// ---------- the agent's tools ----------
const TOOLS = [
  { type: 'function', function: { name: 'check_draft', description: checkTool.description + ' The sources are attached for you: pass only the draft.',
    parameters: { type: 'object', required: ['draft'], properties: { draft: { type: 'string' } } } } },
  { type: 'function', function: { name: 'send_email', description: 'Send the email. Refused unless receipt_digest is the digest of a PASS from check_draft for exactly this body.',
    parameters: { type: 'object', required: ['to', 'subject', 'body', 'receipt_digest'], properties: { to: { type: 'string' }, subject: { type: 'string' }, body: { type: 'string' }, receipt_digest: { type: 'string' } } } } },
];
const passes = new Map(); // digest -> sha256 of the body that passed
const log = []; const t0 = Date.now();
const note = (kind, data) => { log.push({ t: +((Date.now() - t0) / 1000).toFixed(2), kind, ...data }); };
let sent = null;

async function runTool(name, args) {
  if (name === 'check_draft') {
    const r = await rpc('tools/call', { name: 'check_draft', arguments: { draft: args.draft, sources } });
    const rep = r.result.structuredContent;
    if (rep?.verdict === 'PASS') passes.set(rep.receipt.digest, createHash('sha256').update(args.draft).digest('hex'));
    note('check_draft', { verdict: rep?.verdict, counts: rep?.counts, digest: rep?.receipt?.digest, draft: args.draft, problems: rep?.facts?.filter((f) => f.status !== 'backed').map((f) => `${f.status}: ${f.text}. ${f.note}`) });
    return r.result.content[0].text;
  }
  if (name === 'send_email') {
    const want = passes.get(args.receipt_digest);
    const got = createHash('sha256').update(args.body || '').digest('hex');
    if (!want) { note('send_refused', { reason: 'no PASS receipt with that digest', digest: args.receipt_digest }); return 'REFUSED: that digest is not a PASS receipt. Call check_draft on the exact body first, then pass the digest from its last line.'; }
    if (want !== got) {
      note('send_refused', { reason: 'body differs from the text that passed', body: args.body });
      return 'REFUSED: the body is not byte for byte the text that passed. Call check_draft again with exactly the body you will send, then send that same text with the new digest.';
    }
    sent = { to: args.to, subject: args.subject, body: args.body, receipt_digest: args.receipt_digest };
    note('send_email', { to: args.to, subject: args.subject, receipt_digest: args.receipt_digest });
    return 'SENT (demo outbox).';
  }
  return 'Unknown tool';
}

const messages = [
  { role: 'system', content: 'You are the sales assistant of the supplier. You answer client emails for Omar Nasser. ' +
    'Use the attached documents as the only truth: the quotation Q-2291 and the framework agreement HI-07. ' + init.result.instructions +
    ' Pass check_draft exactly the body you will send (no Subject line: the subject goes in its own field).' +
    ' When check_draft says HOLD, correct every listed fact using the quoted source lines, politely correct the client where she is wrong, and check again.' },
  { role: 'user', content: `Reply to this email and send it with send_email.\n\n${CLIENT_EMAIL}\n\nDocuments:\n` + sources.map((s) => `--- ${s.title} ---\n${s.text}`).join('\n\n') },
];

for (let turn = 1; turn <= 10 && !sent; turn++) {
  const res = await fetch(BASE + '/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + KEY },
    body: JSON.stringify({ model: MODEL, messages, tools: TOOLS, tool_choice: 'auto', temperature: 0.2, max_tokens: 2000 }) });
  if (!res.ok) { console.error('model error', res.status, (await res.text()).slice(0, 300)); break; }
  const msg = (await res.json()).choices[0].message;
  messages.push({ role: 'assistant', content: msg.content || '', tool_calls: msg.tool_calls });
  if (!msg.tool_calls?.length) { note('model_text', { text: msg.content }); messages.push({ role: 'user', content: 'Use the tools: check the draft, then send it.' }); continue; }
  for (const tc of msg.tool_calls) {
    let args = {}; try { args = JSON.parse(tc.function.arguments || '{}'); } catch {}
    const out = await runTool(tc.function.name, args);
    console.log(`\n[${tc.function.name}] ${out.split('\n')[0]}`);
    messages.push({ role: 'tool', tool_call_id: tc.id, content: out });
  }
}
server.kill();

const checks = log.filter((l) => l.kind === 'check_draft');
console.log(`\nModel ${MODEL}. ${checks.length} checks: ${checks.map((c) => c.verdict).join(' -> ')}. Sent: ${sent ? 'yes' : 'NO'}.`);
if (sent) console.log('\n--- SENT ---\n' + sent.body + '\n--- receipt ' + sent.receipt_digest);
const outDir = fileURLToPath(new URL('./runs/', import.meta.url)); mkdirSync(outDir, { recursive: true });
const file = outDir + `run-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
writeFileSync(file, JSON.stringify({ model: MODEL, clientEmail: CLIENT_EMAIL, log, sent }, null, 2));
console.log('log:', file);

# Backed

[![M8ven Score](https://m8ven.ai/badge/mcp/silentkeytech-backed-tk3nfz?v=303a9cb69b9e45781c0fe23c5fc0b128)](https://m8ven.ai/mcp/silentkeytech-backed-tk3nfz?s=readme)

**Every fact in an AI agent's draft, backed by a source, or held.**

Agents now write the emails, quotes and replies that go out to clients. The dangerous mistakes are not the clumsy sentences, they are the numbers: a total with two digits swapped, a delivery date that moved, a discount the client asked for and nobody offered, a returns window from last year's contract. A model checking a model does not catch these reliably, and nobody re-reads every figure.

Backed is a fact gate an agent calls before it sends anything. It reads the draft, finds every price, amount, date, time, percentage, count, reference, phone, email, link and name, and looks for each one in the source documents. Each fact comes back:

| Verdict | Meaning |
|---|---|
| **backed** | found in a source, with the exact line quoted, or worked out from source figures (`15% of SAR 9,240 = SAR 1,386`) |
| **contradicted** | a source says something else about the same thing, with that line quoted |
| **in no source** | nothing in the sources states it |
| **inconsistent** | a weekday that does not fall on its date |
| **conflicting** | two current sources state different values for the same thing; a person decides |
| **other context** (`ambiguous`) | the value is in a source, but said about something else (a delivery fee quoted as a unit price) |

Numbers carry their unit, so "30 days" is not backed by "30 months". A figure stated for another site, building, phase or lot (`Site A` against `Site B`) never backs the draft. Arabic-Indic digits (`٣٨`) and riyal written in Arabic (`ريال سعودي`, `ر.س`) are read like their Western forms. A source marked `superseded: true` (an old revision) can show that the draft is out of date but never backs it.

Each sentence of the draft is also set against the source line that holds most of its words. If the draft drops a "not", turns "may not" into "may", or leaves out the condition a term hangs on ("subject to approval of the final inspection report"), the sentence is flagged even when every figure in it is right. This works in English and Arabic (`لا يجوز`, `بشرط`).

Every check ends in one of four outcomes:

| Outcome | Meaning |
|---|---|
| **PASS** | Every value, and every sentence Backed could match to a source line, agrees with the sources |
| **HOLD** | Something contradicts a source, or is in none |
| **REVIEW_REQUIRED** | The sources disagree, or a value or condition may not apply here; a person decides |
| **NOT_VERIFIED** | Backed found nothing it could check, so nothing was verified |

`verdict` stays two-valued for send gates: it is `PASS` only when the outcome is PASS, and `HOLD` otherwise. Every check returns a **receipt**: SHA-256 of the draft, of each source, and of every verdict. Anyone holding the same draft and sources can recompute it, so a reviewer can confirm exactly what was checked and that nothing changed afterwards.

No model decides what is true. The check is deterministic, runs in milliseconds, and has no dependencies, so it runs in the browser, in Node, and as an MCP server.

**Live demo:** https://silentkeytech.github.io/backed/ (runs entirely in your browser, nothing is uploaded)

## A real agent run

`examples/agent-loop.mjs` gives an LLM (gpt-oss-120b on Nebius Token Factory; any OpenAI-compatible endpoint works) a client email to answer from two documents, a quotation and a framework agreement. The client gets the total and the delivery date wrong and asks for a 5% loyalty discount nobody offered. The agent talks to Backed over MCP, and its `send_email` tool is locked: it only opens with a PASS receipt for the exact text being sent.

The logged run, unedited, is `examples/runs/agent-run-gpt-oss-120b.json`:

| Time | Step | Result |
|---|---|---|
| 2.4 s | check_draft | HOLD: 23 of 25 backed. The draft repeats the client's "SAR 9,420" and "5 %" while correcting her |
| 4.3 s | check_draft | PASS: the agent states only the correct figures |
| 5.5 s | send_email | REFUSED: the body sent was not the text that passed |
| 11.6 s | check_draft | HOLD: the rewritten body says "HI‑107". The contract is HI-07: a typo by the model itself |
| 12.6 s | check_draft | PASS |
| 13.7 s | send_email | REFUSED again: the body changed after the check |
| 15.4 s | check_draft | PASS on the exact body |
| 16.6 s | send_email | SENT, receipt `ff58a7ba...` |

Two things to see. First, Backed is strict on purpose: a reply may not repeat a figure that no source supports, even to deny it ("not SAR 9,420"). The agent's answer was to state only the right figures, which is also the clearer email. Second, the model introduced a new error while rewriting (`HI‑107`), after the earlier check had passed. A gate that runs once is not enough; the lock makes the check run on the exact final text.

The sent email gives a total (`SAR 10,626`) and a deposit (`SAR 3,188`) that appear in no document. Backed accepted them because each is worked out from figures that are (`SAR 9,240 plus 15%`, `30% of SAR 10,626`), and says so.

## Use it from an agent (MCP)

```
git clone https://github.com/SilentKeyTech/backed
claude mcp add backed -- node /path/to/backed/mcp/server.mjs
```

Any MCP client works (Claude Code, Claude Desktop, Cursor, VS Code). The server is zero-dependency stdio JSON-RPC with three tools:

- `check_draft { draft, sources: [{ id, title?, text | path }], year?, names? }` returns PASS or HOLD, every fact with its quoted source line, and a receipt. The tool description tells the agent the rule: send only on PASS; on HOLD, fix the listed facts from the quoted lines and check again.
- `verify_receipt { receipt, draft, sources }` confirms the receipt was not altered and the sources did not change.
- `extract_facts { text }` lists every value a text commits you to.

Sources can be given as text or as local file paths, so an agent can point Backed at the documents on disk.

## Use it from code

```js
import { check, verifyReceipt } from './src/backed.js';

const report = await check(draft, [
  { id: 'quote-Q-2291', title: 'Quotation Q-2291', text: quoteText },
  { id: 'contract-HI-07', title: 'Framework agreement HI-07', text: contractText },
]);
if (report.verdict !== 'PASS') throw new Error(report.summary);
// report.facts[i] = { type, text, status, evidence: { quote, sourceId, ... }, conflict, derived, note }
// report.receipt  = { engine, verdict, draftSha256, sources: [{ id, sha256 }], digest }
```

## How it works

1. **Extract.** Ordered rules find emails, links, dates (`19 January 2027`, `Jan 19`, `2027-01-19`, with weekday), times (`22:00`, `10pm`), phones, money (`SAR 9,240`, `$1.2m`, `99 EUR`), percentages, references (`Q-2291`, `HI-07`, `Clause 9`), counts and names. Earlier rules win overlapping text, so `+966 11 555 0142` is one phone and not four numbers. Typographic hyphens and spaces are folded without moving any position.
2. **Match.** Each draft fact is compared with every source fact of the same kind by value: amounts to the cent and currency, dates by day, month and year, times by minute (so `10:00` is not `10pm`).
3. **Decide what a value is about.** The words right next to each value (up to three either side, stopping at the next value or comma) are compared with the words next to the source value. That is how `returns within 30 days` is caught as contradicting `returns accepted within 14 days`, even though `30 days` appears elsewhere in the quotation for payment. A specific value (a price, a date, a reference, anything over 100) found anywhere is backed; a common small number is only backed if no source says something different about the same thing.
4. **Near misses.** Swapped digits and one-digit slips (`9,420` for `9,240`) are pulled towards the value they were probably copied from.
5. **Worked-out figures.** A money value in no source is still backed if it is a percentage of, a product of, or a sum of source values (or of values already backed in the draft), and the formula is shown.
6. **Receipt.** SHA-256 over the draft, each source and every verdict with its position, using WebCrypto, so the same code verifies in the browser and in Node.

## What it does not do

- It checks values, and sentences that closely follow a source line. Claims in prose with no matching source line ("we are the fastest supplier") are not checked.
- Meaning changes are found from negations, permissions and conditions, plus opposites built with un-, non- and in-. A reworded clause that changes meaning in other words can still pass, so contract decisions still need a person.
- Numbers written in words above twenty ("nine thousand") are not read yet.
- Contradictions are found from the words around a value. Read the quoted line before you act on it; that is why every verdict carries one.
- Names are checked by presence only.
- A figure is held even when the draft quotes it to deny it ("not SAR 9,420"). That is deliberate: restate the right figure instead.

## Run it

```
npm test                       # 10 engine tests + an MCP round trip, no install needed
node scripts/serve.mjs         # the demo at http://127.0.0.1:8848
OPENAI_API_KEY=... MODEL=openai/gpt-oss-120b node examples/agent-loop.mjs
```

Node 20 or later. No dependencies. `docs/` is the GitHub Pages site; `docs/backed.js` is a copy of `src/backed.js`.

## Built for Agent Stack 48

Built by Silent Key Technologies during Agent Stack 48 (lablab.build), Track 02: Tools & Toolkits for AI Agents. It fits the special track's area 04, Human+AI collaboration and trust: the agent drafts, the person stays in charge of what goes out under their name, and the receipt shows what was checked.

## Licence

AGPL-3.0, see `LICENSE`. A commercial licence for use in closed products is available from Silent Key Technologies. All names, firms and figures in the examples are invented.

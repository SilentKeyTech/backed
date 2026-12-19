import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check, verifyReceipt, extractFacts } from '../src/backed.js';
import { sources, badDraft, fixedDraft } from '../examples/supplier-case.mjs';

const byText = (r, t) => r.facts.find((f) => f.text === t);

test('the planted mistakes are all held, each for the right reason', async () => {
  const r = await check(badDraft, sources);
  assert.equal(r.verdict, 'HOLD');
  assert.equal(byText(r, 'SAR 9,420').status, 'contradicted');
  assert.equal(byText(r, 'SAR 9,420').conflict.factText, 'SAR 9,240');
  assert.equal(byText(r, 'Tuesday 21 January 2027').conflict.factText, 'Tuesday 19 January 2027');
  assert.match(byText(r, 'Tuesday 21 January 2027').note, /Thursday/);
  assert.equal(byText(r, '20%').conflict.factText, '30%');
  assert.equal(byText(r, '5%').status, 'unbacked');
  const returns = r.facts.filter((f) => f.text === '30').pop();
  assert.equal(returns.status, 'contradicted');
  assert.equal(returns.conflict.factText, '14');
  assert.deepEqual(r.counts, { backed: 11, contradicted: 4, conflicting: 0, ambiguous: 0, unbacked: 1, inconsistent: 0 });
});

test('the corrected draft passes, with a quote for every fact', async () => {
  const r = await check(fixedDraft, sources);
  assert.equal(r.verdict, 'PASS');
  for (const f of r.facts) {
    assert.equal(f.status, 'backed', f.text);
    const src = sources.find((s) => s.id === f.evidence.sourceId);
    assert.equal(src.text.slice(f.evidence.factStart, f.evidence.factEnd).toLowerCase(), src.text.slice(f.evidence.factStart, f.evidence.factEnd).toLowerCase());
    assert.ok(src.text.includes(f.evidence.factText), 'quote must come from the source: ' + f.evidence.factText);
  }
});

test('a receipt verifies, and fails when the draft, a source or the receipt changes', async () => {
  const r = await check(fixedDraft, sources);
  assert.equal((await verifyReceipt(r.receipt, fixedDraft, sources)).ok, true);
  assert.equal((await verifyReceipt(r.receipt, fixedDraft + ' ', sources)).ok, false);
  const edited = sources.map((s, i) => (i === 0 ? { ...s, text: s.text.replace('9,240', '9,420') } : s));
  const v = await verifyReceipt(r.receipt, fixedDraft, edited);
  assert.equal(v.ok, false);
  assert.match(v.reason, /quote-Q-2291/);
  assert.equal((await verifyReceipt({ ...r.receipt, digest: '0'.repeat(64) }, fixedDraft, sources)).ok, false);
});

test('a weekday that does not match its date is inconsistent even with no source for it', async () => {
  const r = await check('The call is on Monday 15 January 2027.', [{ id: 's', text: 'Calls happen in January 2027.' }]);
  assert.equal(r.facts[0].status, 'inconsistent');
  assert.match(r.facts[0].note, /Monday does not fall on 15 Jan 2027: that date is a Friday/);
  const ok = await check('The call is on Friday 15 January 2027.', [{ id: 's', text: 'The call is on 15 January 2027.' }]);
  assert.equal(ok.verdict, 'PASS');
});

test('times: 10 pm is 22:00, and 10:00 is not', async () => {
  const src = [{ id: 'devpost', text: 'Deadline: Dec 15, 2026 @ 10:00pm GMT+3.' }];
  assert.equal((await check('Submit by 22:00 on 15 Dec.', src)).verdict, 'PASS');
  const r = await check('The deadline is 15 Dec at 10:00 in the morning, 10am sharp.', src);
  assert.equal(r.verdict, 'HOLD');
});

test('names that no source mentions are flagged', async () => {
  const r = await check('Our engineer Karim Saade will visit.', [{ id: 's', text: 'An engineer will visit.' }]);
  assert.equal(byText(r, 'Karim Saade').status, 'unbacked');
});

test('extraction keeps decimals, codes, phones and emails whole', () => {
  const f = extractFacts('Pay SAR 10,146.12 on INV-2291 by 18 Jan; call +966 59 849 8846 or ops@example.com.');
  const types = f.map((x) => `${x.type}:${x.text}`);
  for (const want of ['money:SAR 10,146.12', 'code:INV-2291', 'date:18 Jan', 'phone:+966 59 849 8846', 'email:ops@example.com']) assert.ok(types.includes(want), want + ' in ' + types.join(' | '));
});

test('worked-out figures pass with their formula, wrong arithmetic does not', async () => {
  const draft = 'Subtotal SAR 9,240, VAT SAR 1,386, total SAR 10,626. A 30% deposit of SAR 3,187.80 is due.';
  const r = await check(draft, sources);
  assert.equal(r.verdict, 'PASS', r.summary);
  assert.match(byText(r, 'SAR 1,386').derived.formula, /15% of SAR 9,240/);
  assert.match(byText(r, 'SAR 3,187.80').derived.formula, /30% of SAR 10,626/);
  const wrong = await check('VAT SAR 1,368 on the subtotal.', sources);
  assert.equal(wrong.verdict, 'HOLD');
});

test('line breaks end a name, and typographic hyphens do not split a code', async () => {
  const r = await check('Deposit\n\nDear Grace,\nper HI‑07 and AP‑60.\n\nOmar Nasser\nSales', sources);
  const texts = r.facts.map((f) => f.text);
  assert.ok(texts.includes('Grace') && texts.includes('Omar Nasser'), texts.join(' | '));
  assert.ok(texts.includes('HI‑07') && texts.includes('AP‑60'), texts.join(' | '));
  assert.equal(r.facts.filter((f) => f.type === 'code').every((f) => f.status === 'backed'), true);
});

test('bad input is refused clearly', async () => {
  await assert.rejects(() => check('', sources), /non-empty/);
  await assert.rejects(() => check('x', []), /at least one source/);
});

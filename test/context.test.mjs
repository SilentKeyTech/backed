// Adversarial cases for SKT-004: a value that appears in a source is not proof
// that the draft's claim about it is true. Each case records whether Backed
// passes or holds, so false holds are visible as well as false passes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../src/backed.js';

const quote = {
  id: 'quote',
  title: 'Quotation Q-118',
  text: 'Quotation Q-118 for Najd Build. Unit price SAR 38.50 for 240 steel brackets. Delivery fee SAR 500. Late delivery penalty SAR 750 per day. Delivery on 19 January 2027. Payment due 30 days after invoice. Warranty 12 months.',
};
const fact = (r, t) => r.facts.find((f) => f.text === t);

test('a price that belongs to another line item is held, not backed', async () => {
  const r = await check('The unit price is SAR 500 per bracket.', [quote]);
  assert.equal(r.verdict, 'HOLD');
  assert.notEqual(fact(r, 'SAR 500').status, 'backed');
});

test('the right price for the right item passes', async () => {
  const r = await check('The unit price is SAR 38.50 per bracket, and the delivery fee is SAR 500.', [quote]);
  assert.equal(r.verdict, 'PASS', r.summary);
});

test('a number said about something else in the source is held', async () => {
  const r = await check('The warranty is 30 days.', [quote]);
  assert.equal(r.verdict, 'HOLD', r.summary);
});

test('a date taken from another event is held', async () => {
  const src = { id: 'c', text: 'Invoice dated 19 January 2027. Delivery on 2 February 2027.' };
  const r = await check('Delivery on 19 January 2027.', [src]);
  assert.equal(r.verdict, 'HOLD', r.summary);
  assert.equal(fact(r, '19 January 2027').conflict?.factText, '2 February 2027');
});

test('wrong currency is not backed by the same figure in another currency', async () => {
  const r = await check('The delivery fee is USD 500.', [quote]);
  assert.equal(r.verdict, 'HOLD');
});

test('a value from a superseded revision cannot back the draft', async () => {
  const rev1 = { id: 'rev1', title: 'Quotation Rev 1', text: 'Unit price SAR 41.00 per bracket.', superseded: true };
  const rev2 = { id: 'rev2', title: 'Quotation Rev 2', text: 'Unit price SAR 38.50 per bracket.' };
  const old = await check('The unit price is SAR 41.00.', [rev1, rev2]);
  assert.equal(old.verdict, 'HOLD');
  assert.equal(fact(old, 'SAR 41.00').status, 'contradicted');
  assert.match(fact(old, 'SAR 41.00').note, /superseded/);
  const cur = await check('The unit price is SAR 38.50.', [rev1, rev2]);
  assert.equal(cur.verdict, 'PASS', cur.summary);
});

test('worked-out arithmetic from source figures still passes, and says it was worked out', async () => {
  const r = await check('240 brackets at SAR 38.50 come to SAR 9,240.', [quote]);
  assert.equal(r.verdict, 'PASS', r.summary);
  assert.match(fact(r, 'SAR 9,240').note, /Worked out/);
});

test('two sources that disagree about the same thing are held', async () => {
  const a = { id: 'a', text: 'Delivery fee SAR 500.' };
  const b = { id: 'b', text: 'Delivery fee SAR 650.' };
  const r = await check('The delivery fee is SAR 500.', [a, b]);
  assert.equal(r.verdict, 'HOLD', r.summary);
  assert.equal(fact(r, 'SAR 500').status, 'conflicting');
});

test('a draft with no checkable fact is NOT_VERIFIED and does not open a send gate', async () => {
  const r = await check('We look forward to working with you.', [quote]);
  assert.equal(r.facts.length, 0);
  assert.equal(r.outcome, 'NOT_VERIFIED');
  assert.equal(r.verdict, 'HOLD');
  assert.equal(r.coverage.facts, 0);
  assert.match(r.summary, /nothing in it was verified/i);
});

test('a draft changed after PASS no longer matches its receipt', async () => {
  const { verifyReceipt } = await import('../src/backed.js');
  const draft = 'The delivery fee is SAR 500.';
  const r = await check(draft, [quote]);
  assert.equal(r.verdict, 'PASS');
  assert.equal((await verifyReceipt(r.receipt, draft.replace('500', '5000'), [quote])).ok, false);
});

// Wave 3 review cases: a value can be right while the claim around it is wrong.
// Each case is a contracting situation where a PASS would authorise a bad decision.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../src/backed.js';

const sites = { id: 'boq', title: 'Delivery schedule', text: 'Site A delivery fee: SAR 500. Site B delivery fee: SAR 650.' };

test('the right fee for the right site passes', async () => {
  const r = await check('The delivery fee for Site B is SAR 650.', [sites]);
  assert.equal(r.outcome, 'PASS', r.summary);
  assert.equal(r.verdict, 'PASS');
});

test('a fee taken from another site is held', async () => {
  const r = await check('The delivery fee for Site B is SAR 500.', [sites]);
  assert.equal(r.verdict, 'HOLD', r.summary);
  const f = r.facts.find((x) => x.text === 'SAR 500');
  assert.equal(f.status, 'contradicted', f.note);
  assert.equal(f.conflict.factText, 'SAR 650');
});

test('a wrong Arabic price in Western digits is held', async () => {
  const r = await check('سعر الوحدة 500 ريال سعودي.', [{ id: 'ar', text: 'سعر الوحدة 38 ريال سعودي.' }]);
  assert.equal(r.verdict, 'HOLD', r.summary);
});

test('a wrong Arabic price in Arabic-Indic digits is held', async () => {
  const r = await check('سعر الوحدة ٥٠٠ ريال سعودي.', [{ id: 'ar', text: 'سعر الوحدة ٣٨ ريال سعودي.' }]);
  assert.equal(r.verdict, 'HOLD', r.summary);
  assert.ok(r.facts.length > 0, 'Arabic-Indic digits must be read as numbers');
  assert.equal(r.facts[0].type, 'money');
  assert.equal(r.facts[0].value.amount, 500);
});

test('the right Arabic price passes in either digit set', async () => {
  const src = { id: 'ar', text: 'سعر الوحدة ٣٨ ريال سعودي.' };
  assert.equal((await check('سعر الوحدة ٣٨ ريال سعودي.', [src])).outcome, 'PASS');
  assert.equal((await check('سعر الوحدة 38 ريال سعودي.', [src])).outcome, 'PASS');
});

test('a statement that negates the source is held', async () => {
  const src = { id: 'q', text: 'The price of SAR 12,400 includes VAT and delivery to site.' };
  const r = await check('The price of SAR 12,400 does not include VAT and delivery to site.', [src]);
  assert.equal(r.verdict, 'HOLD', r.summary);
  assert.equal(r.outcome, 'HOLD');
  assert.ok(r.claims.some((c) => c.status === 'contradicted'), JSON.stringify(r.claims));
});

test('a dropped payment condition needs review', async () => {
  const src = { id: 'c', text: 'Payment of SAR 10,000 is due within 30 days, subject to approval of the final inspection report.' };
  const r = await check('Payment of SAR 10,000 is due within 30 days.', [src]);
  assert.equal(r.verdict, 'HOLD', r.summary);
  assert.equal(r.outcome, 'REVIEW_REQUIRED');
  assert.ok(r.claims.some((c) => c.status === 'ambiguous' && /subject to/i.test(c.note)), JSON.stringify(r.claims));
});

test('the same payment term with its condition passes', async () => {
  const src = { id: 'c', text: 'Payment of SAR 10,000 is due within 30 days, subject to approval of the final inspection report.' };
  const r = await check('Payment of SAR 10,000 is due within 30 days, subject to approval of the final inspection report.', [src]);
  assert.equal(r.outcome, 'PASS', r.summary);
});

test('a reversed permission with no numbers in it is held', async () => {
  const src = { id: 'c', text: 'The contractor may not subcontract any part of the works without written consent.' };
  const r = await check('The contractor may subcontract any part of the works without written consent.', [src]);
  assert.equal(r.verdict, 'HOLD', r.summary);
  assert.ok(r.claims.some((c) => c.status === 'contradicted'));
});

test('a reversed permission in Arabic is held', async () => {
  const src = { id: 'c', text: 'لا يجوز للمقاول التعاقد من الباطن على أي جزء من الأعمال.' };
  const r = await check('يجوز للمقاول التعاقد من الباطن على أي جزء من الأعمال.', [src]);
  assert.equal(r.verdict, 'HOLD', r.summary);
});

test('a draft with nothing Backed can check is NOT_VERIFIED, never PASS', async () => {
  const r = await check('We look forward to working with you on this project.', [sites]);
  assert.equal(r.outcome, 'NOT_VERIFIED');
  assert.equal(r.verdict, 'HOLD');
  assert.match(r.summary, /^NOT VERIFIED/);
});

test('a plain sentence the source states word for word counts as checked', async () => {
  const src = { id: 'c', text: 'The contractor may not subcontract any part of the works without written consent.' };
  const r = await check('The contractor may not subcontract any part of the works without written consent.', [src]);
  assert.equal(r.outcome, 'PASS', r.summary);
});

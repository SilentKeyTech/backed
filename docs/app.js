import { check } from './backed.js';
import { sources as exSources, badDraft, fixedDraft } from './example.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const LABEL = { backed: 'backed', contradicted: 'contradicted', conflicting: 'sources disagree', ambiguous: 'other context', unbacked: 'in no source', inconsistent: 'inconsistent' };
let state = { sources: [], report: null, sel: null };

function renderSources() {
  $('#sources').innerHTML = state.sources.map((s, i) => `
    <div class="src" data-i="${i}" id="src-${i}">
      <div class="src-h"><span class="id">${esc(s.id)}</span><input value="${esc(s.title || '')}" data-f="title" aria-label="Source title">
        <button class="ghost small" data-rm="${i}" title="Remove this source">Remove</button></div>
      <textarea rows="6" data-f="text" spellcheck="false" aria-label="Source text">${esc(s.text)}</textarea>
    </div>`).join('') || '<p class="hint">No sources yet. Add one, or load an example.</p>';
}

$('#sources').addEventListener('input', (e) => {
  const box = e.target.closest('.src'); if (!box) return;
  state.sources[+box.dataset.i][e.target.dataset.f] = e.target.value;
  schedule();
});
$('#sources').addEventListener('click', (e) => {
  if (e.target.dataset.rm === undefined) return;
  state.sources.splice(+e.target.dataset.rm, 1); renderSources(); schedule();
});
$('#addSrc').addEventListener('click', () => {
  const n = state.sources.length + 1;
  state.sources.push({ id: `source-${n}`, title: `Source ${n}`, text: '' }); renderSources();
  document.querySelector(`#src-${n - 1} textarea`).focus();
});
$('#draft').addEventListener('input', () => schedule());

document.querySelectorAll('[data-ex]').forEach((b) => b.addEventListener('click', () => load(b.dataset.ex)));
function load(which) {
  if (which === 'clear') { state.sources = [{ id: 'source-1', title: 'Source 1', text: '' }]; $('#draft').value = ''; }
  else { state.sources = exSources.map((s) => ({ ...s })); $('#draft').value = which === 'bad' ? badDraft : fixedDraft; }
  state.sel = null; renderSources(); run();
}

let timer;
function schedule() { clearTimeout(timer); timer = setTimeout(run, 250); }

async function run() {
  const draft = $('#draft').value;
  const srcs = state.sources.filter((s) => s.text.trim());
  if (!draft.trim() || !srcs.length) { idle(); return; }
  state.report = await check(draft, srcs);
  if (state.sel && !state.report.facts.find((f) => f.id === state.sel)) state.sel = null;
  if (!state.sel) state.sel = (state.report.facts.find((f) => f.status !== 'backed') || state.report.facts[0])?.id;
  paint();
}

function idle() {
  state.report = null;
  $('#verdict').className = 'verdict idle';
  $('#verdict').innerHTML = '<span class="v-word">Waiting</span><span class="v-line">Give a draft and at least one source.</span>';
  for (const k of ['nOk', 'nNo', 'nUn', 'nIn']) $('#' + k).textContent = '0';
  $('#marked').innerHTML = esc($('#draft').value); $('#detail').hidden = true; $('#list').innerHTML = '';
  $('#digest').textContent = 'none yet'; $('#receiptJson').textContent = '';
}

function paint() {
  const r = state.report, c = r.counts, total = r.facts.length;
  const v = $('#verdict');
  v.className = 'verdict ' + (r.verdict === 'PASS' ? 'pass' : 'hold');
  const turned = (r.claims || []).filter((x) => x.status !== 'backed').length;
  v.innerHTML = r.outcome === 'PASS'
    ? `<span class="v-word">PASS</span><span class="v-line">All ${total} facts are backed by a source line. Safe to send.</span>`
    : r.outcome === 'NOT_VERIFIED'
      ? `<span class="v-word">NOT VERIFIED</span><span class="v-line">Nothing in this draft could be checked against the sources. A person has to read it.</span>`
      : `<span class="v-word">${r.outcome === 'REVIEW_REQUIRED' ? 'REVIEW' : 'HOLD'}</span><span class="v-line">${total - c.backed} of ${total} facts are not backed${turned ? `, and ${turned} sentence${turned > 1 ? 's change' : ' changes'} what the source says` : ''}. ${r.outcome === 'REVIEW_REQUIRED' ? 'A person has to confirm them' : 'The agent must fix them'} before anything is sent.</span>`;
  $('#nOk').textContent = c.backed; $('#nNo').textContent = c.contradicted + (c.conflicting || 0); $('#nUn').textContent = c.unbacked + (c.ambiguous || 0); $('#nIn').textContent = c.inconsistent;

  const draft = $('#draft').value;
  let html = '', at = 0;
  for (const f of r.facts) {
    html += esc(draft.slice(at, f.start)) + `<mark class="${f.status}${f.id === state.sel ? ' sel' : ''}" data-id="${f.id}" title="${LABEL[f.status]}">${esc(draft.slice(f.start, f.end))}</mark>`;
    at = f.end;
  }
  $('#marked').innerHTML = html + esc(draft.slice(at));

  const sel = r.facts.find((f) => f.id === state.sel);
  $('#detail').hidden = !sel;
  if (sel) $('#detail').innerHTML = detail(sel);

  const bad = r.facts.filter((f) => f.status !== 'backed');
  $('#list').innerHTML = bad.length
    ? `<h3>To fix before sending (${bad.length})</h3>` + bad.map((f) => `<div class="row" data-id="${f.id}"><span class="pill ${f.status}">${LABEL[f.status]}</span><span class="rt">${esc(f.text)}</span><div class="rn">${esc(f.note || '')}</div></div>`).join('')
    : `<h3>Nothing to fix</h3><p class="rn">Every value in the draft was found in a source. Click any value above to see the line that backs it.</p>`;

  $('#digest').textContent = r.receipt.digest;
  $('#receiptJson').textContent = JSON.stringify(r.receipt, null, 2);
}

function quote(q) {
  const s = q.quote, i = s.indexOf(q.factText);
  return i < 0 ? esc(s) : esc(s.slice(0, i)) + '<em>' + esc(q.factText) + '</em>' + esc(s.slice(i + q.factText.length));
}
function detail(f) {
  const src = (q) => `<div class="from">From <a data-src="${esc(q.sourceId)}">${esc(q.sourceTitle)}</a></div>`;
  let h = `<h3><span class="pill ${f.status}">${LABEL[f.status]}</span>${esc(f.type)}: <code>${esc(f.text)}</code></h3>`;
  if (f.evidence) h += `<blockquote>${quote(f.evidence)}</blockquote>${src(f.evidence)}`;
  if (f.conflict) h += `<blockquote>${quote(f.conflict)}</blockquote>${src(f.conflict)}`;
  if (f.note) h += `<p class="note">${esc(f.note)}</p>`;
  return h;
}

document.addEventListener('click', (e) => {
  const m = e.target.closest('mark[data-id], .row[data-id]');
  if (m && state.report) { state.sel = m.dataset.id; paint(); if (m.classList.contains('row')) $('#detail').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); return; }
  const a = e.target.closest('a[data-src]');
  if (a) {
    const i = state.sources.findIndex((s) => s.id === a.dataset.src);
    const box = document.getElementById('src-' + i);
    if (box) { box.scrollIntoView({ behavior: 'smooth', block: 'center' }); box.classList.remove('flash'); void box.offsetWidth; box.classList.add('flash'); }
  }
});
$('#copyReceipt').addEventListener('click', async () => {
  if (!state.report) return;
  await navigator.clipboard.writeText(JSON.stringify(state.report.receipt, null, 2));
  $('#copyReceipt').textContent = 'Copied'; setTimeout(() => ($('#copyReceipt').textContent = 'Copy receipt'), 1500);
});

load(new URLSearchParams(location.search).get('ex') || 'bad');

// ---------- the logged agent run ----------
fetch('agent-run.json').then((r) => r.json()).then((run) => {
  $('#runModel').textContent = run.model;
  $('#clientEmail').textContent = run.clientEmail;
  $('#steps').innerHTML = run.log.filter((l) => l.kind !== 'model_text').map((l) => {
    let cls, k, d, more = '';
    if (l.kind === 'check_draft') {
      const total = Object.values(l.counts).reduce((a, b) => a + b, 0);
      cls = l.verdict === 'PASS' ? 'pass' : 'hold'; k = 'check_draft ' + l.verdict;
      d = l.verdict === 'PASS' ? `All ${total} facts backed.` : `${l.counts.backed} of ${total} backed. ` + l.problems.map((p) => esc(p)).join(' ');
      more = `<details><summary>The draft checked</summary><pre>${esc(l.draft)}</pre></details>`;
    } else if (l.kind === 'send_refused') { cls = 'refused'; k = 'send_email REFUSED'; d = esc(l.reason) + '. The lock only opens for the exact text that passed.'; }
    else { cls = 'sent'; k = 'send_email SENT'; d = `To ${esc(l.to)}, receipt <code>${esc(l.receipt_digest.slice(0, 16))}...</code>`; more = `<details><summary>The email sent</summary><pre>${esc(run.sent.body)}</pre></details>`; }
    return `<li class="${cls}"><span class="t">${l.t.toFixed(1)} s</span><span class="k">${k}</span><div class="d">${d}${more}</div></li>`;
  }).join('');
}).catch(() => { document.getElementById('run').hidden = true; });

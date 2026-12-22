// Backed: every fact in an agent's draft, backed by a source, or held.
// Deterministic. No model decides what is true. Runs in the browser and in Node 20+.
// Silent Key Technologies, Agent Stack 48 (11 to 13 Dec 2026).

export const ENGINE = 'backed@0.2.0';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_RE = '(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DAY_RE = '(Sun(?:day)?|Mon(?:day)?|Tue(?:s(?:day)?)?|Wed(?:nesday)?|Thu(?:rs(?:day)?)?|Fri(?:day)?|Sat(?:urday)?)';
const CUR_SYM = { $: 'USD', '€': 'EUR', '£': 'GBP' };
// Saudi riyal written in Arabic: ريال, ريالات, ريال سعودي, ر.س
const AR_SAR = '\u0631\u064a\u0627\u0644(?:\u0627\u062a)?(?:\\s?\u0633\u0639\u0648\u062f\u064a)?|\u0631\\.\\s?\u0633\\.?';
const CUR_CODES = 'USD|EUR|GBP|SAR|AED|QAR|KWD|BHD|OMR|EGP|JOD|LBP|CHF|CAD|AUD|INR|TRY';
const AMOUNT = '(\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)(?:\\s?(k|m|bn|thousand|million|billion)\\b)?';
const NUM_WORDS = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30,
  forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100 };
const STOP = new Set(('a an the and or but if then than that this these those of to in on at by for from with without as is are was were be been being ' +
  'it its we our us you your they their them he she his her i me my will would can could should may might must shall do does did done ' +
  'have has had not no yes all any each every per via into onto over under about after before until up down out off so such also just only ' +
  'please dear hi hello thanks thank regards best kind sincerely here there what which who whom whose when where why how ' +
  'within between around approximately more less least most').split(/\s+/));
const NAME_STOP = new Set(('I The A An And Or But If Then This That These Those We Our Us You Your They Their He She His Her It Its My Me ' +
  'Dear Hi Hello Thanks Thank Regards Best Kind Sincerely Please Yes No Ok Okay Note Subject Re Fwd Total Subtotal Price Order Invoice Quote ' +
  'Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March April May June July August September October November December ' +
  'Mon Tue Tues Wed Thu Thurs Fri Sat Sun Jan Feb Mar Apr Jun Jul Aug Sep Sept Oct Nov Dec AM PM').split(/\s+/));

const OPENERS = new Set(('Under According As Per For With In On At By From To Regarding Following Further Also After Before Since During Upon ' +
  'Once When While Unless Until Given Based Attached Enclosed Please Kindly Note Our Your Their Its This That These Those Every Each All Both ' +
  'Deposit Payment Delivery Returns Details Confirmation Summary Terms Item Quantity Unit Balance Clause Section').split(/\s+/));

// ---------- text helpers ----------
function sentences(text) {
  const out = [];
  const re = /[^.!?\n]+(?:[.!?](?=[\w@-])[^.!?\n]*)*[.!?]?/g; // keeps "10,146.12", "v0.1" and "a.b@c.com" inside one sentence
  let m;
  while ((m = re.exec(text))) {
    const raw = m[0];
    if (!raw.trim()) continue;
    const lead = raw.length - raw.trimStart().length;
    out.push({ start: m.index + lead, end: m.index + raw.trimEnd().length, text: raw.trim() });
  }
  return out;
}
const sentenceAt = (sents, pos) => sents.find((s) => pos >= s.start && pos < s.end) || { start: pos, end: pos, text: '' };
const words = (s) => (s.toLowerCase().match(/[a-zÀ-ɏ؀-ۿ][a-zÀ-ɏ؀-ۿ'-]+/g) || []).filter((w) => w.length > 2 && !STOP.has(w));
// Units say what a number counts. They are compared, not scored as context: "30 days" and "30 months" differ.
const UNITS = new Set(['day', 'week', 'month', 'year', 'hour', 'minute', 'working']);
function stem(w) { return w.replace(/'s$/, '').replace(/(ies)$/, 'y').replace(/(es|s)$/, '').replace(/(ing|ed)$/, ''); }

function toAmount(num, suffix) {
  let v = Number(num.replace(/,/g, ''));
  const s = (suffix || '').toLowerCase();
  if (s === 'k' || s === 'thousand') v *= 1e3;
  else if (s === 'm' || s === 'million') v *= 1e6;
  else if (s === 'bn' || s === 'billion') v *= 1e9;
  return v;
}
const monthIdx = (m) => MONTHS.indexOf(m.slice(0, 3).toLowerCase());

// ---------- fact extraction ----------
// Each rule: [type, regex, (match) => value | null]. Earlier rules win overlapping spans.
const RULES = [
  ['email', /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g, (m) => ({ norm: m[0].toLowerCase() })],
  ['url', /\bhttps?:\/\/[^\s<>"')\]]+|\b(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|org|net|io|ai|app|dev|sa|lb|tech|build|club)(?:\/[^\s<>"')\]]*)?/gi,
    (m) => ({ norm: m[0].replace(/[.,;:!?]+$/, '').replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '').toLowerCase() })],
  ['date', /\b(\d{4})-(\d{2})-(\d{2})\b/g, (m) => ({ y: +m[1], mo: +m[2] - 1, d: +m[3] })],
  ['date', new RegExp(`(?:${DAY_RE},?\\s+)?\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_RE}\\.?(?:,?\\s+(\\d{4}))?\\b`, 'gi'),
    (m) => ({ wd: m[1] ? dayIdx(m[1]) : null, d: +m[2], mo: monthIdx(m[3]), y: m[4] ? +m[4] : null })],
  ['date', new RegExp(`(?:${DAY_RE},?\\s+)?\\b${MONTH_RE}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4}))?`, 'gi'),
    (m) => ({ wd: m[1] ? dayIdx(m[1]) : null, mo: monthIdx(m[2]), d: +m[3], y: m[4] ? +m[4] : null })],
  ['time', /\b(\d{1,2}):(\d{2})\s*(a\.?m\.?|p\.?m\.?)?(?![\w:])/gi, (m) => time(+m[1], +m[2], m[3])],
  ['time', /\b(\d{1,2})\s*(a\.?m\.?|p\.?m\.?)(?!\w)/gi, (m) => time(+m[1], 0, m[2])],
  ['phone', /(?:\+|\b00)\d[\d\s().-]{6,}\d\b|\b0\d{2,3}[\s-]?\d{3}[\s-]?\d{3,4}\b/g, (m) => {
    const digits = m[0].replace(/\D/g, '').replace(/^00/, '');
    return digits.length >= 8 ? { norm: digits } : null;
  }],
  ['money', new RegExp(`([$€£]|\\b(?:${CUR_CODES})\\b)\\s?${AMOUNT}`, 'g'),
    (m) => ({ cur: CUR_SYM[m[1]] || m[1], amount: toAmount(m[2], m[3]) })],
  ['money', new RegExp(`\\b${AMOUNT}\\s?(${CUR_CODES}|dollars|euros|riyals)\\b`, 'gi'),
    (m) => ({ cur: ({ dollars: 'USD', euros: 'EUR', riyals: 'SAR' })[m[3].toLowerCase()] || m[3].toUpperCase(), amount: toAmount(m[1], m[2]) })],
  ['money', new RegExp(`\\b${AMOUNT}\\s?(?:${AR_SAR})`, 'g'), (m) => ({ cur: 'SAR', amount: toAmount(m[1], m[2]) })],
  ['money', new RegExp(`(?:${AR_SAR})\\s?${AMOUNT}`, 'g'), (m) => ({ cur: 'SAR', amount: toAmount(m[1], m[2]) })],
  ['percent', /\b(\d+(?:\.\d+)?)\s?(?:%|\u066a|percent\b|per cent\b)/gi, (m) => ({ amount: Number(m[1]) })],
  ['code', /\b(?:Clause|Section|Article|Item|Schedule|Annex|Appendix|Page|Para(?:graph)?|Rule|Step|Match|Track)\s+\d+[a-z]?(?:\.\d+)*\b/gi,
    (m) => ({ norm: m[0].toLowerCase().replace(/\s+/g, ' ') })],
  ['code', /\b(?=[A-Z0-9/-]*\d)(?=[A-Z0-9/-]*[A-Z])[A-Z][A-Z0-9]*(?:[-/][A-Z0-9]+)+\b|\b[A-Z]{2,}\d{3,}\b/g, (m) => ({ norm: m[0].toUpperCase() })],
  ['number', /\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b|\b\d+(?:\.\d+)?\b/g, (m) => ({ amount: Number(m[0].replace(/,/g, '')) })],
  ['number', new RegExp(`\\b(${Object.keys(NUM_WORDS).join('|')})\\b`, 'gi'), (m) => ({ amount: NUM_WORDS[m[1].toLowerCase()], word: true })],
];
function dayIdx(s) { return DAYS.findIndex((d) => d.startsWith(s.toLowerCase().slice(0, 3))); }
function time(h, mi, ap) {
  if (h > 24 || mi > 59) return null;
  const a = (ap || '').toLowerCase().replace(/\./g, '');
  if (a === 'pm' && h < 12) h += 12;
  if (a === 'am' && h === 12) h = 0;
  return { min: h * 60 + mi, ampm: !!a };
}

function extractNames(text, taken) {
  const out = [];
  const re = /\b([A-Z][a-zà-ÿ'’]+(?: (?:(?:bin|bint|al|el|de|da|van|von|der|la|ibn) )?[A-Z][a-zà-ÿ'’-]+){0,3})\b/g;
  const sents = sentences(text);
  // headings and subject lines are Title Case by convention, not names
  const skip = [];
  let lm; const lineRe = /^.*$/gm;
  while ((lm = lineRe.exec(text))) {
    const line = lm[0], w = line.trim().split(/\s+/).filter(Boolean);
    if (!lm[0].length) { lineRe.lastIndex++; continue; }
    const caps = w.filter((x) => /^[A-Z]/.test(x)).length;
    if (/^\s*(subject|re|fwd?)\s*:/i.test(line) || (w.length <= 7 && !/[.!?,]\s*$/.test(line) && caps >= Math.ceil(w.length * 0.6) && w.length > 1 && !/^[A-Z][a-z]+ [A-Z][a-z]+$/.test(line.trim())))
      skip.push([lm.index, lm.index + line.length]);
  }
  let m;
  while ((m = re.exec(text))) {
    let s = m.index, str = m[1];
    if (overlaps(skip, s, s + str.length)) continue;
    // drop leading stop words: "Dear Grace Haddad" -> "Grace Haddad"
    const parts = str.split(/\s+/);
    const sent0 = sentenceAt(sents, s);
    const atStart = s === sent0.start || /^[\s"'(\[-]*$/.test(text.slice(sent0.start, s));
    // "Under Framework Agreement", "According Clause": a common sentence opener is grammar, not part of a name
    if (atStart && parts.length > 1 && OPENERS.has(parts[0])) { s += parts[0].length + 1; parts.shift(); }
    while (parts.length && NAME_STOP.has(parts[0])) { s += parts[0].length + 1; parts.shift(); while (text[s] === ' ') s++; }
    while (parts.length && NAME_STOP.has(parts[parts.length - 1])) parts.pop();
    if (!parts.length) continue;
    str = text.slice(s, s + parts.join(' ').length);
    if (str.split(/\s+/).length !== parts.length) str = parts.join(' ');
    const e = s + str.length;
    if (overlaps(taken, s, e)) continue;
    // a single capitalised word at the start of a sentence is usually just grammar
    const sent = sentenceAt(sents, s);
    if (parts.length === 1 && (s === sent.start || /^[\s"'(\[-]*$/.test(text.slice(sent.start, s)))) {
      const elsewhere = new RegExp(`[a-z,;]\\s+${escapeRe(str)}\\b`).test(text);
      if (!elsewhere) continue;
    }
    if (parts.length === 1 && str.length < 3) continue;
    out.push({ type: 'name', text: str, start: s, end: e, value: { norm: str.toLowerCase() } });
  }
  return out;
}
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const overlaps = (taken, s, e) => taken.some(([a, b]) => s < b && e > a);

// Same length in, same length out, so every position still points into the original text.
// Arabic-Indic digits (U+0660-0669, U+06F0-06F9) and the Arabic decimal and thousands marks read as 0-9, '.' and ','.
const fold = (t) => foldMarks(t).replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x660))
  .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x6f0)).replace(/\u066b/g, '.').replace(/\u066c/g, ',');
const foldMarks = (t) => t.replace(/[‐-―−]/g, '-').replace(/[    ]/g, ' ').replace(/[‘’]/g, "'");

export function extractFacts(original, opts = {}) {
  const text = fold(original);
  const facts = [];
  const taken = [];
  for (const [type, re, fn] of RULES) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      if (m[0].length === 0) { re.lastIndex++; continue; }
      const s = m.index, e = s + m[0].replace(/[.,;:!?]+$/, '').length;
      if (overlaps(taken, s, e)) continue;
      const value = fn(m);
      if (!value) continue;
      if (type === 'date' && (value.mo < 0 || value.d < 1 || value.d > 31)) continue;
      if (type === 'number' && value.word && opts.skipNumberWords) continue;
      facts.push({ type, text: text.slice(s, e), start: s, end: e, value });
      taken.push([s, e]);
    }
  }
  if (opts.names !== false) facts.push(...extractNames(text, taken));
  facts.sort((a, b) => a.start - b.start);
  const sents = sentences(text);
  facts.forEach((f, k) => {
    const sent = sentenceAt(sents, f.start);
    f.sentence = sent;
    // the words right next to a value, stopping at the next value or the next comma, colon or bracket
    const prevEnd = k > 0 ? facts[k - 1].end : 0, nextStart = k < facts.length - 1 ? facts[k + 1].start : text.length;
    let b = text.slice(Math.max(sent.start, prevEnd, f.start - 50), f.start), a = text.slice(f.end, Math.min(sent.end, nextStart, f.end + 50));
    b = b.slice(Math.max(b.lastIndexOf(','), b.lastIndexOf(';'), b.lastIndexOf(':'), b.lastIndexOf('(')) + 1);
    const cut = a.search(/[,;:)]/); if (cut >= 0) a = a.slice(0, cut);
    const before = words(b).slice(-3);
    const after = words(a).slice(0, 3);
    f.unit = after.length && UNITS.has(stem(after[0])) ? stem(after[0] === 'working' && after[1] ? after[1] : after[0]) : null;
    f.near = new Set([...before, ...after].map(stem).filter((w) => !UNITS.has(w)));
    f.context = new Set(words(sent.text.slice(0, f.start - sent.start) + ' ' + sent.text.slice(f.end - sent.start)).map(stem));
    f.quals = qualifiers(sent.text);
    f.text = original.slice(f.start, f.end);
    f.sentence = { ...sent, text: original.slice(sent.start, sent.end) };
  });
  return facts;
}

// ---------- qualifiers: which site, building, phase or lot a sentence is about ----------
// "Site A delivery fee: SAR 500" and "Site B delivery fee: SAR 650" share every word but the label,
// and the label is what decides which figure applies. Labels are compared, not scored as context.
const QUAL_KINDS = new Set(['site', 'building', 'block', 'phase', 'zone', 'lot', 'plot', 'tower', 'villa', 'area', 'location',
  'package', 'floor', 'level', 'warehouse', 'branch', 'stage', 'option', 'alternative', 'wing', 'gate', 'line', 'parcel', 'region']);
const AR_QUAL_KINDS = { '\u0627\u0644\u0645\u0648\u0642\u0639': 'site', '\u0645\u0648\u0642\u0639': 'site', '\u0627\u0644\u0645\u0628\u0646\u0649': 'building',
  '\u0645\u0628\u0646\u0649': 'building', '\u0627\u0644\u0645\u0631\u062d\u0644\u0629': 'phase', '\u0645\u0631\u062d\u0644\u0629': 'phase',
  '\u0627\u0644\u0645\u0646\u0637\u0642\u0629': 'zone', '\u0627\u0644\u0628\u0631\u062c': 'tower', '\u0627\u0644\u0641\u064a\u0644\u0627': 'villa' };
function qualifiers(text) {
  const q = new Map();
  const t = fold(text);
  let m; const re = /\b([A-Za-z]+)\s+([A-Z]{1,2}|\d{1,3}[A-Z]?)(?![\w.,:\/-]*\d)\b/g;
  while ((m = re.exec(t))) {
    const kind = m[1].toLowerCase();
    if (QUAL_KINDS.has(kind) && !q.has(kind)) q.set(kind, m[2].toUpperCase());
  }
  const ar = /(\S+)\s+([\u0621-\u064a]|\d{1,3})(?=[\s.,:\u060c]|$)/g;
  while ((m = ar.exec(t))) {
    const kind = AR_QUAL_KINDS[m[1]];
    if (kind && !q.has(kind)) q.set(kind, m[2]);
  }
  return q;
}
// Both sentences name the same kind of place with a different label: Site A against Site B.
const clash = (a, b) => [...a.quals].some(([k, v]) => b.quals.has(k) && b.quals.get(k) !== v);
const agree = (a, b) => [...a.quals].some(([k, v]) => b.quals.get(k) === v);

// ---------- matching ----------
const NUMERIC = new Set(['money', 'percent', 'number']);
function same(a, b) {
  const va = a.value, vb = b.value;
  switch (a.type) {
    case 'money':
      if (b.type === 'money') return Math.abs(va.amount - vb.amount) < 0.005 && (!va.cur || !vb.cur || va.cur === vb.cur);
      return false;
    case 'percent': return b.type === 'percent' && Math.abs(va.amount - vb.amount) < 1e-9;
    case 'number': return NUMERIC.has(b.type) && Math.abs(va.amount - vb.amount) < 1e-9 && !(a.unit && b.unit && a.unit !== b.unit);
    case 'date': return b.type === 'date' && va.d === vb.d && va.mo === vb.mo && (va.y == null || vb.y == null || va.y === vb.y);
    case 'time':
      if (b.type !== 'time') return false;
      if (va.min === vb.min) return true;
      // "10:00" with no am/pm is backed by "10:00 pm" only if the source also gives no 24 h reading
      return !va.ampm && va.min < 12 * 60 && va.min + 12 * 60 === vb.min && vb.ampm;
    case 'name': return false; // names are matched by text search, below
    default: return a.type === b.type && va.norm === vb.norm;
  }
}
// Which values can contradict each other: only the same kind (a price is never contradicted by a count).
const comparable = (a, b) => a.type === b.type && !['name', 'url', 'email'].includes(a.type);

// How strongly two facts talk about the same thing: words right next to the value count most.
function score(df, sf) {
  let s = 0;
  for (const w of df.near) s += sf.near.has(w) ? 3 : sf.context.has(w) ? 1 : 0;
  for (const w of sf.near) if (!df.near.has(w) && df.context.has(w)) s += 1;
  return s;
}
// A near miss: same kind of value, digits swapped or one digit off (9,420 for 9,240; 2027 for 2026).
function nearMiss(df, sf) {
  if (df.type !== sf.type || !NUMERIC.has(df.type)) return false;
  if (df.type === 'money' && df.value.cur && sf.value.cur && df.value.cur !== sf.value.cur) return false;
  const a = String(df.value.amount), b = String(sf.value.amount);
  if (a.length < 3 || a.length !== b.length) return false;
  if ([...a].sort().join() === [...b].sort().join()) return true;
  let diff = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff++;
  return diff === 1;
}
function quoteOf(src, f) {
  let { start, end, text } = f.sentence;
  if (text.length > 260) {
    start = Math.max(start, f.start - 120); end = Math.min(end, f.end + 120);
    text = (start > f.sentence.start ? '... ' : '') + src.text.slice(start, end).trim() + (end < f.sentence.end ? ' ...' : '');
  }
  return { sourceId: src.id, sourceTitle: src.title || src.id, quote: text, start, end, factStart: f.start, factEnd: f.end, factText: f.text };
}

function weekdayCheck(f, year) {
  const v = f.value;
  if (f.type !== 'date' || v.wd == null) return null;
  const y = v.y ?? year;
  if (!y) return null;
  const real = new Date(Date.UTC(y, v.mo, v.d)).getUTCDay();
  if (real === v.wd) return null;
  return `${DAYS[v.wd][0].toUpperCase() + DAYS[v.wd].slice(1)} does not fall on ${v.d} ${MONTHS[v.mo][0].toUpperCase() + MONTHS[v.mo].slice(1)} ${y}: that date is a ${DAYS[real][0].toUpperCase() + DAYS[real].slice(1)}`;
}

// ---------- worked-out values: 240 x SAR 38.50 = SAR 9,240; 15% of SAR 9,240 = SAR 1,386 ----------
const fmt = (f) => f.text.trim();
function derive(df, pool) {
  const t = df.value.amount;
  if (!(t >= 10)) return null;
  const hit = (x) => Math.abs(x - t) < 0.005 || (Number.isInteger(t) && !Number.isInteger(x) && Math.abs(x - t) < 0.5);
  const cur = (a) => (df.type === 'money' && a.type === 'money' && df.value.cur && a.value.cur && a.value.cur !== df.value.cur) ? false : true;
  const pct = pool.filter((p) => p.f.type === 'percent'), vals = pool.filter((p) => p.f.type !== 'percent' && cur(p.f));
  for (const a of vals) for (const p of pct) {
    const x = a.f.value.amount, q = p.f.value.amount / 100;
    if (hit(x * q)) return { formula: `${fmt(p.f)} of ${fmt(a.f)} = ${fmt(df)}`, from: [a, p] };
    if (hit(x * (1 + q))) return { formula: `${fmt(a.f)} plus ${fmt(p.f)} = ${fmt(df)}`, from: [a, p] };
    if (hit(x * (1 - q))) return { formula: `${fmt(a.f)} less ${fmt(p.f)} = ${fmt(df)}`, from: [a, p] };
  }
  for (let i = 0; i < vals.length; i++) for (let j = 0; j < vals.length; j++) {
    if (i === j) continue;
    const a = vals[i], b = vals[j], x = a.f.value.amount, y = b.f.value.amount;
    if (j > i && a.f.type !== b.f.type && hit(x * y)) return { formula: `${fmt(a.f)} x ${fmt(b.f)} = ${fmt(df)}`, from: [a, b] };
    if (j > i && a.f.type === b.f.type && a.f.type === 'money' && hit(x + y)) return { formula: `${fmt(a.f)} + ${fmt(b.f)} = ${fmt(df)}`, from: [a, b] };
    if (a.f.type === b.f.type && a.f.type === 'money' && x > y && hit(x - y)) return { formula: `${fmt(a.f)} - ${fmt(b.f)} = ${fmt(df)}`, from: [a, b] };
  }
  return null;
}

// ---------- claims in plain words: negation, permission and conditions ----------
// A sentence can carry only correct figures and still say the opposite of its source ("does not include VAT"),
// reverse a permission ("may" for "may not") or drop the condition a payment hangs on ("subject to approval").
// Each draft sentence is set against the source sentence that contains most of its words. Where one is found,
// the words that flip or limit meaning are compared. Where none is found, the sentence is left unchecked.
const AR = (s) => `(?:^|[\\s\\u060c,.:;(])(?:${s})(?=$|[\\s\\u060c,.:;)])`;
const BOUND_RE = /\b(?:no|not)\s+(?:later|earlier|more|less|fewer|greater|sooner)\s+than\b|\bnot\s+exceeding\b|\bnot\s+to\s+exceed\b/gi;
const NEGATIONS = [
  ['not', /\bnot\b|n't\b|\bcannot\b/gi],
  ['no', /\bno\b|\bnone\b|\bneither\b|\bnor\b|\bnever\b/gi],
  ['without', /\bwithout\b/gi],
  ['excludes', /\bexclud(?:e|es|ed|ing)\b|\bexclusive of\b/gi],
  ['prohibited', /\bprohibit(?:s|ed)?\b|\bforbid(?:s|den)?\b/gi],
  ['لا', new RegExp(AR('\u0648?\u0644\u0627|\u0648?\u0644\u064a\u0633|\u0648?\u0644\u064a\u0633\u062a|\u0648?\u0644\u0646|\u0648?\u0644\u0645'), 'g')],
  ['غير', new RegExp(AR('\u063a\u064a\u0631'), 'g')],
  ['بدون', new RegExp(AR('\u0628\u062f\u0648\u0646|\u062f\u0648\u0646'), 'g')],
  ['ممنوع', new RegExp(AR('\u064a\u062d\u0638\u0631|\u064a\u0645\u0646\u0639|\u0645\u0645\u0646\u0648\u0639|\u064a\u064f\u062d\u0638\u0631'), 'g')],
];
const MODALS = [
  ['permitted', /\bmay\b|\bcan\b|\bpermitted\b|\ballowed\b|\bentitled\b|\boptional\b/gi],
  ['required', /\bmust\b|\bshall\b|\brequired\b|\bobliged\b|\bobligated\b|\bmandatory\b/gi],
  ['يجوز', new RegExp(AR('\u064a\u062c\u0648\u0632|\u064a\u062d\u0642|\u064a\u0645\u0643\u0646'), 'g')],
  ['يجب', new RegExp(AR('\u064a\u062c\u0628|\u064a\u0644\u062a\u0632\u0645|\u0645\u0644\u0632\u0645'), 'g')],
];
const CONDITIONS = [
  ['subject to', /\bsubject to\b/gi], ['provided that', /\bprovid(?:ed|ing) that\b/gi],
  ['on condition', /\bon (?:the )?condition\b|\bconditional (?:on|upon)\b/gi], ['only if', /\bonly if\b|\bonly when\b/gi],
  ['unless', /\bunless\b/gi], ['only', /\bonly\b/gi], ['if', /\bif\b/gi], ['upon', /\bupon\b/gi], ['except', /\bexcept\b|\bexcepting\b/gi],
  ['after approval', /\bafter (?:the )?(?:written )?(?:approval|acceptance|consent|sign-?off)\b/gi],
  ['بشرط', new RegExp(AR('\u0628\u0634\u0631\u0637|\u0634\u0631\u064a\u0637\u0629|\u0639\u0644\u0649 \u0623\u0646'), 'g')],
  ['في حال', new RegExp(AR('\u0641\u064a \u062d\u0627\u0644|\u0625\u0630\u0627|\u0627\u0630\u0627'), 'g')],
  ['ما لم', new RegExp(AR('\u0645\u0627 \u0644\u0645'), 'g')],
  ['باستثناء', new RegExp(AR('\u0628\u0627\u0633\u062a\u062b\u0646\u0627\u0621|\u0639\u062f\u0627'), 'g')],
];
// Words that only flip or limit meaning are left out when sentences are compared for topic.
const MARKER_WORDS = new Set(['without', 'exclude', 'exclud', 'excludes', 'prohibit', 'prohibited', 'forbid', 'forbidden', 'permitted',
  'allowed', 'entitled', 'optional', 'required', 'obliged', 'obligated', 'mandatory', 'subject', 'provided', 'providing', 'condition',
  'conditional', 'unless', 'except', 'excepting', 'cannot', 'none', 'neither', 'nor', 'never',
  '\u0644\u064a\u0633', '\u0644\u064a\u0633\u062a', '\u063a\u064a\u0631', '\u0628\u062f\u0648\u0646', '\u062f\u0648\u0646', '\u064a\u062d\u0638\u0631', '\u064a\u0645\u0646\u0639', '\u0645\u0645\u0646\u0648\u0639',
  '\u064a\u062c\u0648\u0632', '\u064a\u062d\u0642', '\u064a\u0645\u0643\u0646', '\u064a\u062c\u0628', '\u064a\u0644\u062a\u0632\u0645', '\u0645\u0644\u0632\u0645', '\u0628\u0634\u0631\u0637', '\u0634\u0631\u064a\u0637\u0629',
  '\u0628\u0627\u0633\u062a\u062b\u0646\u0627\u0621', '\u0639\u062f\u0627', '\u0625\u0630\u0627', '\u0627\u0630\u0627', '\u0648\u0644\u0627', '\u0648\u0644\u064a\u0633']);
const topic = (t) => new Set(words(t).map(stem).filter((w) => !MARKER_WORDS.has(w)));
function markers(text, list) {
  const t = fold(text).replace(BOUND_RE, ' ');
  const out = [];
  for (const [name, re] of list) { re.lastIndex = 0; const n = (t.match(re) || []).length; for (let i = 0; i < n; i++) out.push(name); }
  return out.sort();
}
const diff = (a, b) => { const left = [...b]; return a.filter((x) => { const i = left.indexOf(x); if (i >= 0) { left.splice(i, 1); return false; } return true; }); };
function clauseAround(text, marker) {
  const re = CONDITIONS.find(([n]) => n === marker)[1]; re.lastIndex = 0;
  const m = re.exec(fold(text));
  if (!m) return marker;
  return text.slice(m.index).split(/[.;\n]/)[0].replace(/[\s,\u060c]+$/, '').trim();
}

function checkClaims(draft, srcs) {
  const out = [];
  const srcSents = srcs.filter((s) => !s.superseded).flatMap((src) => sentences(src.text).map((sent) => ({ src, sent, topic: topic(sent.text) })));
  for (const ds of sentences(draft)) {
    const dt = topic(ds.text);
    if (dt.size < 3) continue;
    let best = null;
    for (const c of srcSents) {
      let common = 0; for (const w of dt) if (c.topic.has(w)) common++;
      const contain = common / dt.size, jac = common / (dt.size + c.topic.size - common);
      if (!best || contain > best.contain || (contain === best.contain && jac > best.jac)) best = { ...c, contain, jac };
    }
    if (!best || best.contain < 0.75) continue;
    const ev = { sourceId: best.src.id, sourceTitle: best.src.title || best.src.id, quote: best.sent.text, start: best.sent.start, end: best.sent.end };
    const r = { id: `c${out.length + 1}`, type: 'claim', text: ds.text, start: ds.start, end: ds.end, status: 'backed', evidence: ev, note: null };
    const nd = markers(ds.text, NEGATIONS), ns = markers(best.sent.text, NEGATIONS);
    const md = markers(ds.text, MODALS), ms = markers(best.sent.text, MODALS);
    const cd = markers(ds.text, CONDITIONS), cs = markers(best.sent.text, CONDITIONS);
    const st = topic(best.sent.text);
    const flipped = [...dt].filter((w) => !st.has(w) && [...st].some((x) => x === 'un' + w || x === 'non' + w || x === 'in' + w || w === 'un' + x || w === 'non' + x || w === 'in' + x));
    if (flipped.length) { nd.push(...flipped.map((w) => 'word:' + w)); ns.push(...flipped.map(() => 'word:opposite')); }
    const negGone = diff(ns, nd).filter((x) => x !== 'word:opposite'), negAdded = diff(nd, ns);
    const condGone = diff(cs, cd);
    const modalChanged = md.length && ms.length && diff(ms, md).length && diff(md, ms).length;
    if (negGone.length || negAdded.length) {
      r.status = 'contradicted';
      r.note = negGone.length
        ? `The source says "${negGone.join('", "')}" here and the draft drops it, which reverses the meaning. Source line: "${best.sent.text}"`
        : `The draft says "${negAdded.map((x) => x.replace(/^word:/, '')).join('", "')}", which turns round what the source line says. Source line: "${best.sent.text}"`;
    } else if (modalChanged) {
      r.status = 'contradicted';
      r.note = `The source says "${ms.join('", "')}" where the draft says "${md.join('", "')}". Source line: "${best.sent.text}"`;
    } else if (condGone.length) {
      r.status = 'ambiguous';
      r.note = `The source attaches a condition the draft leaves out: "${clauseAround(best.sent.text, condGone[0])}". Confirm it still applies.`;
    }
    out.push(r);
  }
  return out;
}

// ---------- the check ----------
/**
 * check(draft, sources, opts) -> report
 * draft: string. sources: [{ id, title?, text, superseded? }]. opts: { year?, names?: boolean, minScore?: number, strictContext?: boolean }
 *
 * A source marked superseded (an old revision) can show that the draft is out of
 * date, but can never back it. With strictContext (the default), a price, count,
 * percentage or date that a source states only about something else is held as
 * "ambiguous" rather than backed.
 */
export async function check(draft, sources, opts = {}) {
  if (typeof draft !== 'string' || !draft.trim()) throw new Error('draft must be a non-empty string');
  if (!Array.isArray(sources) || !sources.length) throw new Error('give at least one source: [{ id, text }]');
  const srcs = sources.map((s, i) => ({ id: String(s.id ?? `source-${i + 1}`), title: s.title, text: String(s.text ?? ''), superseded: s.superseded === true }));
  const minScore = opts.minScore ?? 4;
  const strict = opts.strictContext !== false;
  const draftFacts = extractFacts(draft, opts);
  const srcFacts = srcs.map((s) => ({ src: s, facts: extractFacts(s.text, { ...opts, names: false }) }));
  const years = srcFacts.flatMap((x) => x.facts.filter((f) => f.type === 'date' && f.value.y).map((f) => f.value.y));
  const year = opts.year ?? (years.length ? mode(years) : null);

  // values a worked-out figure may be built from: every number in the sources, then every draft value already backed
  const pool = srcFacts.filter(({ src }) => !src.superseded).flatMap(({ src, facts }) => facts.filter((f) => NUMERIC.has(f.type)).map((f) => ({ f, src, quote: quoteOf(src, f) })));
  const results = draftFacts.map((df, i) => {
    const r = { id: `f${i + 1}`, type: df.type, text: df.text, start: df.start, end: df.end, value: plain(df.value), status: 'unbacked', evidence: null, conflict: null, note: null };
    const wd = weekdayCheck(df, year);
    if (df.type === 'name') {
      for (const { src } of srcFacts) {
        if (src.superseded) continue;
        const at = src.text.toLowerCase().indexOf(df.value.norm);
        if (at >= 0 && wordBounded(src.text, at, df.value.norm.length)) {
          const sents = sentences(src.text);
          r.status = 'backed';
          r.evidence = quoteOf(src, { start: at, end: at + df.text.length, text: src.text.substr(at, df.text.length), sentence: sentenceAt(sents, at) });
          break;
        }
      }
      if (r.status !== 'backed') r.note = 'This name does not appear in any source.';
      return r;
    }
    // 1. the same value in a source, in the context that agrees best; an old revision only counts as a warning
    let best = null, rival = null, stale = null, worked = null, elsewhere = null;
    for (const { src, facts } of srcFacts) for (const sf of facts) {
      if (same(df, sf) && clash(df, sf)) {
        // the same value, but stated for another site, building or phase
        if (!src.superseded && (!elsewhere || score(df, sf) > elsewhere.sc)) elsewhere = { src, sf, sc: score(df, sf) };
      } else if (same(df, sf)) {
        const sc = score(df, sf);
        if (src.superseded) { if (!stale || sc > stale.sc) stale = { src, sf, sc }; }
        else if (!best || sc > best.sc) best = { src, sf, sc };
      } else if (comparable(df, sf) && !src.superseded && !clash(df, sf) && !draftFacts.some((o) => o !== df && same(o, sf) && o.sentence.start === df.sentence.start && score(o, sf) > score(df, sf))) {
        // (a source value the same draft sentence also states, like "0.5% per day, capped at 10%", is accounted for and cannot contradict)
        // 2. a different value of the same kind, said about the same thing (and the same site, if one is named)
        const raw = score(df, sf) + (agree(df, sf) ? minScore : 0);
        const sc = raw + (nearMiss(df, sf) ? 5 : 0);
        if (!rival || sc > rival.sc) rival = { src, sf, sc, raw };
      }
    }
    const rivalCounts = rival && rival.sc >= minScore;
    // A specific value (a price, a date, a reference, 240 or 38.5) found in a source is backed.
    // A common small number (30, 5%) is only backed if no source says something else about the same thing.
    const specific = !['number', 'percent'].includes(df.type) || df.value.amount >= 100 || !Number.isInteger(df.value.amount);
    // The source states the value, but none of the words around it match the draft's.
    const offContext = best && best.sc === 0 && df.near.size > 0 && best.sf.near.size > 0;
    const highRisk = strict && ['money', 'percent', 'number', 'date'].includes(df.type);
    const name = (x) => x.src.title || x.src.id;
    if (best && rivalCounts && rival.raw >= minScore && rival.raw >= best.sc && rival.src.id !== best.src.id && best.sc >= minScore) {
      // 3. two current sources say different things about the same thing: a person has to decide
      r.status = 'conflicting';
      r.evidence = quoteOf(best.src, best.sf);
      r.conflict = quoteOf(rival.src, rival.sf);
      r.note = `The sources disagree: ${name(best)} says "${best.sf.text}", ${name(rival)} says "${rival.sf.text}".`;
    } else if (best && (specific || !(rivalCounts && rival.sc >= best.sc + 3)) && !(highRisk && rivalCounts && rival.sc >= best.sc + 3) && !(highRisk && offContext)) {
      r.status = 'backed';
      r.evidence = quoteOf(best.src, best.sf);
      if (best.sc === 0 && (df.type === 'number' || df.type === 'percent')) r.note = 'The value is in a source, but in a different context. Read the quote.';
    } else if (rivalCounts) {
      r.status = 'contradicted';
      r.conflict = quoteOf(rival.src, rival.sf);
      r.note = `The draft says "${df.text}". ${name(rival)} says "${rival.sf.text}".` +
        (best ? ` "${df.text}" appears in ${name(best)}, but about something else.` : '') +
        (elsewhere && !best ? ` "${df.text}" is the figure for ${labelOf(elsewhere.sf)}, not ${labelOf(df)}.` : '') +
        (stale && !best ? ` "${df.text}" is only in ${name(stale)}, which is superseded.` : '');
    } else if (best && highRisk && offContext && (df.type === 'money' || df.type === 'number') && (worked = derive(df, pool))) {
      const d = worked;
      r.status = 'backed';
      r.derived = { formula: d.formula, from: d.from.map((x) => x.quote) };
      r.evidence = d.from[0].quote;
      r.note = `Worked out: ${d.formula}. Arithmetic on source figures, not a statement in a source.`;
    } else if (best && highRisk && offContext) {
      // 4. the value is in a source, but said about something else, and nothing says what the right value is
      r.status = 'ambiguous';
      r.evidence = quoteOf(best.src, best.sf);
      if (rival && rival.sc > best.sc) r.conflict = quoteOf(rival.src, rival.sf);
      r.note = `"${df.text}" is in ${name(best)}, but about something else. Read the quote and confirm it applies here.`;
    } else {
      const d = (df.type === 'money' || df.type === 'number') ? derive(df, pool) : null;
      if (d) {
        r.status = 'backed';
        r.derived = { formula: d.formula, from: d.from.map((x) => x.quote) };
        r.evidence = d.from[0].quote;
        r.note = `Worked out: ${d.formula}. Arithmetic on source figures, not a statement in a source.`;
      } else if (elsewhere) {
        r.status = 'ambiguous';
        r.conflict = quoteOf(elsewhere.src, elsewhere.sf);
        r.note = `"${df.text}" is in ${name(elsewhere)}, but for ${labelOf(elsewhere.sf)}, not ${labelOf(df)}. Confirm which one applies.`;
      } else if (stale) {
        r.note = `"${df.text}" is only in ${name(stale)}, which is superseded.`;
        r.conflict = quoteOf(stale.src, stale.sf);
      } else r.note = 'Nothing in the sources states this.';
    }
    if (r.status === 'backed' && NUMERIC.has(df.type) && df.type !== 'percent') {
      pool.push({ f: df, src: { id: 'draft', title: 'this draft' }, quote: r.evidence });
    }
    if (wd) {
      if (r.status === 'contradicted') r.note += ` Also: ${wd}.`;
      else { r.status = 'inconsistent'; r.note = wd + '.'; }
    }
    return r;
  });

  const counts = { backed: 0, contradicted: 0, conflicting: 0, ambiguous: 0, unbacked: 0, inconsistent: 0 };
  for (const r of results) counts[r.status]++;
  const claims = checkClaims(draft, srcs);
  const claimCounts = { backed: 0, contradicted: 0, ambiguous: 0 };
  for (const c of claims) claimCounts[c.status]++;
  // Four outcomes. PASS: every value and every matched sentence agrees with its source. HOLD: something contradicts
  // a source, or is in none. REVIEW_REQUIRED: a person has to decide which source or condition applies.
  // NOT_VERIFIED: Backed found nothing it could check, so nothing was verified.
  const outcome = counts.contradicted || counts.unbacked || counts.inconsistent || claimCounts.contradicted ? 'HOLD'
    : counts.conflicting || counts.ambiguous || claimCounts.ambiguous ? 'REVIEW_REQUIRED'
      : !results.length && !claims.length ? 'NOT_VERIFIED' : 'PASS';
  // verdict stays two-valued for send gates: only PASS opens them.
  const verdict = outcome === 'PASS' ? 'PASS' : 'HOLD';
  const receipt = await makeReceipt(draft, srcs, results, verdict, outcome, claims);
  // What the check covered: only the values Backed can extract. Claims in plain words are not checked.
  const coverage = { facts: results.length, byType: results.reduce((o, r) => ((o[r.type] = (o[r.type] || 0) + 1), o), {}), derived: results.filter((r) => r.derived).length };
  coverage.claims = claims.length;
  return { verdict, outcome, counts, claimCounts, coverage, facts: results, claims, receipt, summary: summarise(outcome, counts, results, claims) };
}

function labelOf(f) { return [...f.quals].map(([k, v]) => `${k} ${v}`).join(', ') || 'another item'; }

function wordBounded(text, at, len) {
  const b = text[at - 1], a = text[at + len];
  return !(b && /\w/.test(b)) && !(a && /\w/.test(a));
}
function mode(a) { const c = {}; let best = a[0]; for (const x of a) { c[x] = (c[x] || 0) + 1; if (c[x] > c[best]) best = x; } return best; }
function plain(v) { const o = {}; for (const [k, x] of Object.entries(v)) if (x !== null && x !== undefined) o[k] = x; return o; }

function summarise(outcome, c, results, claims) {
  const total = results.length;
  const plain = claims.length ? ` ${claims.length} plain-word sentence${claims.length > 1 ? 's' : ''} matched to a source line and agree${claims.length > 1 ? '' : 's'} with it.` : '';
  if (outcome === 'NOT_VERIFIED') return 'NOT VERIFIED: Backed found no price, date, number, reference or name in this draft, and no sentence it could match to a source line. Nothing in it was verified, so a person has to read it.';
  if (outcome === 'PASS' && total === 0) return `PASS: no values to check.${plain} Other claims in plain words are outside what Backed checks.`;
  if (outcome === 'PASS') return `PASS: all ${total} facts in the draft are backed by a source.${plain} Other claims in plain words are outside what Backed checks.`;
  const bad = [...results.filter((r) => r.status !== 'backed'), ...claims.filter((r) => r.status !== 'backed')];
  const lines = bad.slice(0, 8).map((r) => `- ${r.status.toUpperCase()}: "${r.text}". ${r.note || ''}`.trim());
  const extra = (c.conflicting ? `, ${c.conflicting} where the sources disagree` : '') + (c.ambiguous ? `, ${c.ambiguous} found only in another context` : '');
  const head = outcome === 'REVIEW_REQUIRED' ? 'REVIEW REQUIRED' : 'HOLD';
  const claimLine = claims.some((r) => r.status !== 'backed') ? `, ${claims.filter((r) => r.status !== 'backed').length} sentence${claims.filter((r) => r.status !== 'backed').length > 1 ? 's' : ''} that change what the source says` : '';
  return `${head}: ${c.backed} of ${total} facts backed, ${c.contradicted} contradicted, ${c.unbacked} not in any source, ${c.inconsistent} inconsistent${extra}${claimLine}. ${head === 'HOLD' ? 'Fix these before sending' : 'A person has to confirm these before sending'}:\n${lines.join('\n')}${bad.length > 8 ? `\n- and ${bad.length - 8} more` : ''}`;
}

// ---------- receipt: anyone holding the same draft and sources can recompute it ----------
async function sha256(s) {
  const buf = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function canonical(draftSha, srcHashes, results, verdict, outcome, claims) {
  return JSON.stringify({ engine: ENGINE, draft: draftSha, sources: srcHashes, verdict, outcome,
    facts: results.map((r) => [r.type, r.start, r.end, r.status, r.evidence ? [r.evidence.sourceId, r.evidence.factStart] : r.conflict ? ['!' + r.conflict.sourceId, r.conflict.factStart] : null]),
    claims: claims.map((r) => [r.start, r.end, r.status, r.evidence.sourceId, r.evidence.start]) });
}
async function makeReceipt(draft, srcs, results, verdict, outcome, claims) {
  const draftSha = await sha256(draft);
  const srcHashes = await Promise.all(srcs.map(async (s) => ({ id: s.id, sha256: await sha256(s.text), ...(s.superseded ? { superseded: true } : {}) })));
  const digest = await sha256(canonical(draftSha, srcHashes, results, verdict, outcome, claims));
  return { engine: ENGINE, verdict, outcome, draftSha256: draftSha, sources: srcHashes, digest };
}

/** verifyReceipt(receipt, draft, sources) -> { ok, reason } : re-runs the check and compares. */
export async function verifyReceipt(receipt, draft, sources, opts = {}) {
  if (!receipt || !receipt.digest) return { ok: false, reason: 'No receipt digest given.' };
  if (receipt.engine !== ENGINE) return { ok: false, reason: `Receipt is from ${receipt.engine}; this is ${ENGINE}.` };
  const again = await check(draft, sources, opts);
  if (again.receipt.draftSha256 !== receipt.draftSha256) return { ok: false, reason: 'The draft is not the one this receipt was issued for.' };
  const changed = receipt.sources.filter((s, i) => again.receipt.sources[i]?.sha256 !== s.sha256).map((s) => s.id);
  if (changed.length) return { ok: false, reason: `These sources changed since the receipt: ${changed.join(', ')}.` };
  if (again.receipt.digest !== receipt.digest) return { ok: false, reason: 'Same inputs, different result: the receipt was altered.' };
  return { ok: true, reason: `Receipt matches: ${again.outcome}, ${again.facts.length} facts.`, verdict: again.verdict, outcome: again.outcome };
}

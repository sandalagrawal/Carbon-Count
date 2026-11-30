import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { ai } from './firebase.js';
import { pdfToText } from './pdfText.js';
import { cleanText, checkLine } from './clean.js';
import { makeModels, makeCloudReaders, extractBill, extractBillInCloud } from './extract.js';
import { redactBill } from './redact.js';
import { emissionsFor } from './factors.js';
import { monthKey } from './dates.js';
import { makeCloudModel, writeVerifiedReport, writeIdeas, reviewMonths } from './cloud.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

const $ = (id) => document.getElementById(id);
const models = makeModels(ai);
const cloudModel = makeCloudModel(ai);
const cloudReaders = makeCloudReaders(ai); // fallback only: redacted text, with consent
const bills = []; // { name, text, status: 'ready'|'reading'|'done'|'error', result, error }
let deviceReady = false;
// On-device AI is used when available, unless the demo switch simulates a device without it.
const onDevice = () => deviceReady && !$('simulate').checked;
let summary = null; // latest totals, used for the allocation and the cloud payload

// Taxes, totals and charges are not purchased items
const NOT_ITEMS = /\b(gst|cgst|sgst|igst|vat|tax|total|sub-?total|round(ing)? off|discount)\b/i;
const LABEL = { electricity_bill: 'Electricity', invoice: 'Invoice' };
const fmt = (n) => Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const r2 = (n) => Math.round(n * 100) / 100;

// ---------- On-device model availability ----------
let availability = 'checking';
async function checkDevice() {
  availability = 'LanguageModel' in self
    ? await LanguageModel.availability({
        expectedInputs: [{ type: 'text', languages: ['en'] }],
        expectedOutputs: [{ type: 'text', languages: ['en'] }],
      })
    : 'unavailable';
  deviceReady = availability !== 'unavailable';
  renderDeviceStatus();
}

function renderDeviceStatus() {
  const status = $('device-status');
  const text = onDevice()
    ? {
        available: '🔒 On-device AI is ready. Your bills will be read on this computer.',
        downloadable: '🔒 On-device AI is available. Chrome downloads it once, the first time you read a bill.',
        downloading: '🔒 On-device AI is downloading in Chrome…',
      }[availability]
    : deviceReady
      ? '☁️ Demo mode: acting as a device without on-device AI. Bills will be redacted before any cloud reading.'
      : "☁️ This browser can't run on-device AI (it needs desktop Chrome on a capable computer). Bills will be redacted on this device before any cloud reading.";
  status.textContent = text;
  status.className = 'device-status' + (onDevice() ? '' : ' warn');
  // The promise in the top bar must match the mode: without on-device AI, redacted text can go to the cloud.
  $('pill').textContent = onDevice() ? '🔒 Your bills never leave this device' : '🔒 Bills are redacted before anything leaves this device';
  updateButton();
}

$('simulate').addEventListener('change', () => {
  $('redact-panel').hidden = true;
  renderDeviceStatus();
});

// ---------- 1. Add bills: read each PDF's text on the device ----------
async function addFiles(files) {
  for (const file of files) {
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) continue;
    const text = cleanText(await pdfToText(pdfjsLib, await file.arrayBuffer()));
    bills.push(text
      ? { name: file.name, text, status: 'ready' }
      : { name: file.name, text, status: 'error', error: 'No text found. This looks like a scanned image; use the PDF from your provider\'s website.' });
  }
  $('redact-panel').hidden = true;
  renderAll();
}

$('files').addEventListener('change', async (e) => {
  await addFiles(e.target.files);
  e.target.value = ''; // allow adding more files later
});
const drop = $('drop');
for (const ev of ['dragenter', 'dragover']) drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); });
for (const ev of ['dragleave', 'drop']) drop.addEventListener(ev, () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => { e.preventDefault(); addFiles(e.dataTransfer.files); });

$('clear').addEventListener('click', () => {
  bills.length = 0;
  $('redact-panel').hidden = true;
  $('r-out').hidden = true;
  $('ideas-text').replaceChildren();
  $('ideas-meta').textContent = '';
  renderAll();
});

// ---------- 2. Read the bills ----------
// With on-device AI: Gemini Nano reads each raw bill, one at a time (ONLY_ON_DEVICE).
// Without it: show the redacted text first; the cloud reads it only after the user agrees.
$('read').addEventListener('click', async () => {
  if (!onDevice()) return showRedactPanel();
  const btn = $('read');
  btn.disabled = true;
  for (const bill of bills.filter((b) => b.status === 'ready')) {
    bill.status = 'reading';
    renderBills();
    try {
      bill.result = await extractBill(models, bill.text, (p) => {
        btn.textContent = `Downloading on-device model… ${Math.round(p * 100)}%`;
      });
      bill.status = 'done';
    } catch (err) {
      console.error(err);
      bill.status = 'error';
      bill.error = err.message;
    }
    renderAll();
  }
  updateButton();
});

function showRedactPanel() {
  const ready = bills.filter((b) => b.status === 'ready');
  for (const b of ready) b.redacted = redactBill(b.text);
  $('redact-list').replaceChildren(
    ...ready.map((b) =>
      el('details', {}, [
        el('summary', { textContent: `${b.name} · ${b.redacted.count} detail${b.redacted.count === 1 ? '' : 's'} removed` }),
        el('pre', { textContent: b.redacted.text }),
      ])
    )
  );
  $('consent').checked = false;
  $('send-cloud').disabled = true;
  $('redact-panel').hidden = false;
  $('redact-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

$('consent').addEventListener('change', (e) => ($('send-cloud').disabled = !e.target.checked));

$('send-cloud').addEventListener('click', async () => {
  const btn = $('send-cloud');
  btn.disabled = true;
  $('consent').disabled = true;
  for (const bill of bills.filter((b) => b.status === 'ready' && b.redacted)) {
    bill.status = 'reading-cloud';
    renderBills();
    try {
      bill.result = await extractBillInCloud(cloudReaders, bill.text, bill.redacted.text);
      bill.status = 'done';
    } catch (err) {
      console.error(err);
      bill.status = 'error';
      bill.error = err.message;
    }
    renderAll();
  }
  $('consent').disabled = false;
  $('redact-panel').hidden = true;
});

function updateButton() {
  const pending = bills.filter((b) => b.status === 'ready').length;
  const btn = $('read');
  btn.disabled = pending === 0 || availability === 'checking';
  const s = pending > 1 ? 's' : '';
  btn.textContent = onDevice()
    ? pending ? `🔒 Read ${pending} bill${s} on this device` : 'Read bills on this device'
    : pending ? `Review ${pending} redacted bill${s} before cloud reading` : 'Review redacted bills';
  $('clear').hidden = bills.length === 0;
}

// ---------- Checks and confirmations ----------
const fuelItems = (r) => r.items.filter((i) => i.is_fuel_or_energy && !NOT_ITEMS.test(i.name) && i.unit !== '%');
// 'confirmed' = the user confirmed a flagged value; flagged lines are NOT counted until confirmed.
const checkOf = (i) => (i.confirmed ? 'confirmed' : i.check || checkLine(i));
const CHECK = { ok: '✅', flag: '⏳ confirm', na: '–', confirmed: '✔ confirmed' };

// The bill's own numbers suggest a fix: amount ÷ rate for invoices, meter readings for electricity.
function suggestionFor(item) {
  if (item.suggestion) return item.suggestion;
  if (item.rate > 0 && item.amount > 0) {
    return { quantity: Math.round((item.amount / item.rate) * 1000) / 1000, why: `₹${fmt(item.amount)} ÷ ₹${fmt(item.rate)} per ${item.unit}` };
  }
  return null;
}

function confirmItem(item, quantity) {
  item.quantity = quantity;
  item.confirmed = true;
  renderAll();
}

// ---------- Rendering ----------
function el(tag, props = {}, children = []) {
  const e = Object.assign(document.createElement(tag), props); // textContent only, never innerHTML
  e.append(...children);
  return e;
}

function row(cells, cls) {
  return el('tr', { className: cls || '' }, cells.map((v) => el('td', { textContent: v })));
}

function renderAll() {
  renderBills();
  renderSummary();
  updateButton();
}

function renderBills() {
  $('bills-table').hidden = bills.length === 0;
  $('bills').replaceChildren(
    ...bills.map((b) => {
      const r = b.result;
      const waiting = r ? r.items.filter((i) => checkOf(i) === 'flag').length : 0;
      const secs = r ? (r.ms / 1000).toFixed(1) : '?';
      const status = {
        ready: 'Waiting',
        reading: '🔒 Reading on this device…',
        'reading-cloud': '☁️ Reading redacted text in the cloud…',
        done: r && r.redacted ? `☁️ Cloud, redacted · ${secs} s` : `🔒 On device · ${secs} s`,
        error: `❌ ${b.error}`,
      }[b.status];
      return row(
        [
          b.name,
          r ? LABEL[r.type] : '–',
          r ? monthKey(r.date) : '–',
          r ? fuelItems(r).length : '–',
          r ? (waiting ? `⏳ ${waiting} to confirm` : '✅') : '–',
          status,
        ],
        waiting ? 'flag' : ''
      );
    })
  );
}

function renderSummary() {
  const lines = [];
  for (const b of bills.filter((x) => x.status === 'done')) {
    for (const item of fuelItems(b.result)) {
      lines.push({ bill: b.name, month: monthKey(b.result.date), item, em: emissionsFor(item, b.text) });
    }
  }
  const counted = (l) => l.em.kgCO2 != null && checkOf(l.item) !== 'flag';
  const pending = lines.filter((l) => l.em.kgCO2 != null && checkOf(l.item) === 'flag');
  const excluded = lines.filter((l) => l.em.error);

  const months = {};
  let s1 = 0, s2 = 0;
  for (const l of lines.filter(counted)) {
    const m = (months[l.month] ??= { s1: 0, s2: 0 });
    if (l.em.factor.scope === 1) { m.s1 += l.em.kgCO2; s1 += l.em.kgCO2; }
    else { m.s2 += l.em.kgCO2; s2 += l.em.kgCO2; }
  }
  const t = (kg) => (kg / 1000).toFixed(2);

  $('t-s1').textContent = t(s1);
  $('t-s2').textContent = t(s2);
  $('t-all').textContent = t(s1 + s2);
  $('months').replaceChildren(
    ...Object.keys(months).sort().map((k) => row([k, t(months[k].s1), t(months[k].s2), t(months[k].s1 + months[k].s2)]))
  );
  $('lines').replaceChildren(
    ...lines.map((l) => {
      const c = checkOf(l.item);
      const kg = l.em.kgCO2 != null ? Math.round(l.em.kgCO2).toLocaleString('en-IN') : '–';
      return row(
        [
          l.bill,
          // Show the fuel type in brackets only when the bill's own name doesn't already say it
          l.em.factor && !l.em.error && l.item.name.toLowerCase() !== l.em.factor.label.toLowerCase()
            ? `${l.item.name} (${l.em.factor.label})`
            : l.item.name,
          `${l.item.quantity} ${l.item.unit}`,
          l.em.factor ? `Scope ${l.em.factor.scope}` : '–',
          c === 'flag' ? `${kg} (not counted)` : kg,
          l.em.error ? '✖ excluded' : CHECK[c],
        ],
        c === 'flag' || l.em.error ? 'flag' : ''
      );
    })
  );

  // Lines waiting for the user: show the suggested fix from the bill's own numbers.
  $('pending').hidden = pending.length === 0;
  $('pending-list').replaceChildren(
    ...pending.map((l) => {
      const s = suggestionFor(l.item);
      const keep = el('button', { className: 'secondary', textContent: `Keep ${l.item.quantity} ${l.item.unit}` });
      keep.onclick = () => confirmItem(l.item, l.item.quantity);
      const kids = [el('p', { textContent: `${l.bill}: ${l.item.name} was read as ${l.item.quantity} ${l.item.unit}, but the bill's numbers don't add up.` })];
      if (s) {
        const use = el('button', { textContent: `Use ${fmt(s.quantity)} ${l.item.unit}` });
        use.onclick = () => confirmItem(l.item, s.quantity);
        kids.push(el('p', { className: 'note', textContent: `Suggested from ${s.why} = ${fmt(s.quantity)} ${l.item.unit}.` }), use);
      }
      kids.push(keep);
      return el('div', { className: 'pending-item' }, kids);
    })
  );
  $('issues').replaceChildren(
    ...excluded.map((l) => el('li', { textContent: `${l.bill}: ${l.item.name}: ${l.em.error}` }))
  );
  $('summary').hidden = lines.length === 0;

  const covered = Object.keys(months).filter((k) => k !== 'unknown').sort();
  $('a-period').textContent = covered.length
    ? `Your bills cover ${covered.length} month${covered.length > 1 ? 's' : ''}: ${covered[0]} to ${covered[covered.length - 1]}. Enter production for the same period.`
    : '';
  $('allocation').hidden = lines.length === 0;
  summary = { lines, counted: lines.filter(counted), pending, excluded, months, s1, s2, covered, billsDone: bills.filter((x) => x.status === 'done').length };
  renderAllocation();
}

// ---------- 3. Buyer's share: allocate by physical output (values the supplier types in) ----------
function allocation() {
  if (!summary) return null;
  const prod = parseFloat($('prod-qty').value);
  const supplied = parseFloat($('buyer-qty').value);
  if (!(prod > 0 && supplied > 0 && supplied <= prod)) return null;
  const totalKg = summary.s1 + summary.s2;
  return {
    method: 'physical output',
    total_production: prod,
    unit: $('prod-unit').value.trim() || 'unit',
    buyer: $('buyer-name').value.trim() || 'The buyer',
    quantity_supplied: supplied,
    share_percent: r2((supplied / prod) * 100),
    intensity_kg_co2_per_unit: r2(totalKg / prod),
    allocated_t_co2: r2(((totalKg / prod) * supplied) / 1000),
  };
}

function renderAllocation() {
  const prod = parseFloat($('prod-qty').value);
  const supplied = parseFloat($('buyer-qty').value);
  const unit = $('prod-unit').value.trim() || 'unit';
  $('a-intensity-label').textContent = `kg CO₂ per ${unit} produced`;
  $('a-buyer-label').textContent = `t CO₂ allocated to ${$('buyer-name').value.trim() || 'this buyer'}`;
  $('a-warning').textContent = supplied > prod ? '⚠️ Quantity supplied to the buyer cannot be more than total production.' : '';
  const a = allocation();
  $('a-intensity').textContent = prod > 0 && summary ? fmt((summary.s1 + summary.s2) / prod) : '–';
  $('a-share').textContent = a ? `${fmt(a.share_percent)}%` : '–';
  $('a-buyer').textContent = a ? fmt(a.allocated_t_co2) : '–';
  renderPayload();
}

for (const id of ['prod-qty', 'prod-unit', 'buyer-name', 'buyer-qty']) $(id).addEventListener('input', renderAllocation);

// ---------- 4. Buyer report ----------
// The cloud only receives this aggregated payload: no bill text, no supplier or vendor names,
// no prices, no account numbers.
function buildCloudPayload() {
  if (!summary || summary.lines.length === 0) return null;
  const { counted, pending, excluded, months, s1, s2, covered, billsDone } = summary;
  const byMonth = Object.keys(months)
    .filter((k) => k !== 'unknown')
    .sort()
    .map((k) => ({ month: k, scope1_t: r2(months[k].s1 / 1000), scope2_t: r2(months[k].s2 / 1000) }));
  const bySource = {};
  for (const l of counted) {
    const f = l.em.factor;
    const s = (bySource[f.key] ??= { source: f.label, scope: f.scope, quantity: 0, unit: f.base, t_co2: 0, factor: f.source });
    s.quantity += l.em.baseQty;
    s.t_co2 += l.em.kgCO2 / 1000;
  }
  const { missing, spikes } = reviewMonths(byMonth);
  // Each issue carries the words the report must contain, so code can check Gemini mentioned it.
  const openIssues = [
    ...counted
      .filter((l) => l.item.confirmed)
      .map((l) => ({
        text: `${l.em.factor.label}: 1 value was checked and confirmed by the supplier (the bill's numbers did not add up at first).`,
        mustMention: [[l.em.factor.label], ['confirm', 'verified', 'checked']],
      })),
    ...pending.map((l) => ({
      text: `${l.em.factor.label}: 1 line awaiting the supplier's confirmation, not included in the totals.`,
      mustMention: [[l.em.factor.label], ['await', 'pending', 'not included', 'unconfirmed']],
    })),
    ...excluded.map((l) => ({
      text: `1 line excluded: marked as fuel but measured in ${l.item.unit}, so most likely a part, not fuel.`,
      mustMention: [['exclud', 'not counted', 'left out', 'omitted']],
    })),
  ];
  return {
    reporting_period: covered.length ? `${covered[0]} to ${covered[covered.length - 1]}` : 'unknown',
    bills_processed: billsDone,
    reading: {
      on_device: bills.filter((b) => b.status === 'done' && !b.result.redacted).length,
      in_cloud_after_redaction_on_device: bills.filter((b) => b.status === 'done' && b.result.redacted).length,
    },
    totals_t_co2: { scope1: r2(s1 / 1000), scope2: r2(s2 / 1000), total: r2((s1 + s2) / 1000) },
    by_month: byMonth,
    by_source: Object.values(bySource)
      .sort((a, b) => b.t_co2 - a.t_co2)
      .map((s) => ({ ...s, quantity: r2(s.quantity), t_co2: r2(s.t_co2) })),
    missing_months: missing,
    spikes,
    open_issues: openIssues,
    allocation: allocation(),
  };
}

function renderPayload() {
  const payload = buildCloudPayload();
  $('report').hidden = !payload;
  $('ideas').hidden = !payload;
  if (payload) $('r-payload').textContent = JSON.stringify(forDisplay(payload), null, 2);
}

// Show the payload without the internal checking keywords.
const forDisplay = (p) => ({ ...p, open_issues: p.open_issues.map((i) => i.text) });

// Renders plain-text model output as headings, paragraphs and lists (textContent only, never HTML).
const HEADINGS = ['HEADLINE', 'SUMMARY', 'DATA REVIEW', 'METHOD'];
function renderText(container, text) {
  const out = [];
  let list = null;
  let nextIsHeadline = false;
  for (const raw of text.split('\n')) {
    let line = raw.trim().replace(/^[#*]+\s*/, '').replace(/\*\*/g, '');
    if (!line) { list = null; continue; }
    // Headings, either on their own line ("SUMMARY") or inline ("SUMMARY: The supplier…")
    const m = line.match(/^(HEADLINE|SUMMARY|DATA REVIEW|METHOD)\s*:?\s*(.*)$/i);
    if (m && HEADINGS.includes(m[1].toUpperCase())) {
      list = null;
      const h = m[1].toUpperCase();
      if (h !== 'HEADLINE') out.push(el('h3', { textContent: h.charAt(0) + h.slice(1).toLowerCase() }));
      if (!m[2]) { nextIsHeadline = h === 'HEADLINE'; continue; }
      line = m[2];
      if (h === 'HEADLINE') { out.push(el('p', { textContent: line, className: 'headline' })); continue; }
    }
    if (/^[-•]\s+/.test(line)) {
      if (!list) { list = el('ul'); out.push(list); }
      list.append(el('li', { textContent: line.replace(/^[-•]\s+/, '') }));
      continue;
    }
    list = null;
    out.push(el('p', { textContent: line, className: nextIsHeadline ? 'headline' : '' }));
    nextIsHeadline = false;
  }
  container.replaceChildren(...out);
}

$('write').addEventListener('click', async () => {
  const payload = buildCloudPayload();
  if (!payload) return;
  const btn = $('write');
  btn.disabled = true;
  btn.textContent = '☁️ Writing…';
  $('r-out').hidden = false;
  $('r-text').replaceChildren();
  $('r-check').textContent = '';
  $('r-check').className = 'check';
  try {
    const r = await writeVerifiedReport(cloudModel, payload, (msg) => ($('r-meta').textContent = msg));
    renderText($('r-text'), r.text);
    $('r-meta').textContent =
      (r.source === 'in_cloud' ? '☁️ Written in the cloud by Gemini' : '🔒 Written on this device (cloud unavailable)') +
      ` in ${(r.ms / 1000).toFixed(1)} s, from totals only` + (r.attempts > 1 ? ' · rewritten once after code checks' : '');
    const c = r.check;
    if (c.ok) {
      $('r-check').textContent = `✓ Verified by code: all ${c.numbersChecked} figures match your data · ${c.issues ? `all ${c.issues} issue${c.issues > 1 ? 's' : ''} covered` : 'no open issues'}`;
      $('r-check').className = 'check ok';
    } else {
      const parts = [];
      if (c.badNumbers.length) parts.push(`figures not in your data: ${c.badNumbers.join(', ')}`);
      if (c.missingIssues.length) parts.push(`issues not mentioned: ${c.missingIssues.join('; ')}`);
      $('r-check').textContent = `⚠️ Code check failed (${parts.join(' · ')}). Do not send this report as is.`;
      $('r-check').className = 'check bad';
    }
  } catch (err) {
    console.error(err);
    $('r-meta').textContent = `❌ Could not write the report: ${err.message}`;
  } finally {
    btn.disabled = false;
    btn.textContent = '☁️ Write buyer report';
  }
});

// Copy the report as plain text, or save it as a PDF (the browser's print dialog, report only).
function reportAsText() {
  const parts = [...$('r-text').children].map((n) =>
    n.tagName === 'UL' ? [...n.children].map((li) => `- ${li.textContent}`).join('\n') : n.textContent
  );
  return [
    ...parts,
    '',
    $('r-check').textContent,
    `Prepared with Carbon Count on ${new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}.`,
  ].join('\n\n').replace(/\n{3,}/g, '\n\n');
}

$('copy-report').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(reportAsText());
    $('copy-done').textContent = '✓ Copied. Paste it into an email to your buyer.';
  } catch {
    $('copy-done').textContent = 'Could not copy automatically. Select the text and copy it.';
  }
});

$('pdf-report').addEventListener('click', () => {
  document.body.classList.add('printing-report');
  window.print(); // choose "Save as PDF" in the print dialog
  document.body.classList.remove('printing-report');
});

// ---------- 5. Ideas to cut emissions (private to the supplier, never in the buyer report) ----------
$('ideas-btn').addEventListener('click', async () => {
  const payload = buildCloudPayload();
  if (!payload) return;
  const btn = $('ideas-btn');
  btn.disabled = true;
  btn.textContent = '☁️ Thinking…';
  try {
    const r = await writeIdeas(cloudModel, payload);
    renderText($('ideas-text'), r.text);
    $('ideas-text').querySelector('.headline')?.classList.remove('headline');
    $('ideas-meta').textContent =
      (r.source === 'in_cloud' ? '☁️ Suggested by Gemini in the cloud' : '🔒 Suggested on this device') +
      ` in ${(r.ms / 1000).toFixed(1)} s, from your totals by source. Ideas only: check costs and feasibility before acting.`;
  } catch (err) {
    console.error(err);
    $('ideas-meta').textContent = `❌ Could not get ideas: ${err.message}`;
  } finally {
    btn.disabled = false;
    btn.textContent = '☁️ Suggest ways to cut emissions';
  }
});

checkDevice();

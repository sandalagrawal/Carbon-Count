import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { ai } from './firebase.js';
import { pdfToText } from './pdfText.js';
import { cleanText, checkLine } from './clean.js';
import { makeModels, extractBill } from './extract.js';
import { emissionsFor } from './factors.js';
import { monthKey } from './dates.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

const $ = (id) => document.getElementById(id);
const models = makeModels(ai);
const bills = []; // { name, text, status: 'ready'|'reading'|'done'|'error', result, error }
let deviceReady = false;
let totalKg = 0; // Scope 1 + 2, used for the buyer allocation

// Taxes, totals and charges are not purchased items
const NOT_ITEMS = /\b(gst|cgst|sgst|igst|vat|tax|total|sub-?total|round(ing)? off|discount)\b/i;
const LABEL = { electricity_bill: 'Electricity', invoice: 'Invoice' };

// Is Gemini Nano usable here? Raw bills are only ever read on-device.
async function checkDevice() {
  const status = $('device-status');
  if (!('LanguageModel' in self)) {
    status.textContent = '☁️ On-device AI is not available in this browser. (Private fallback coming next.)';
    return;
  }
  const a = await LanguageModel.availability({
    expectedInputs: [{ type: 'text', languages: ['en'] }],
    expectedOutputs: [{ type: 'text', languages: ['en'] }],
  });
  deviceReady = a !== 'unavailable';
  status.textContent = {
    available: '🔒 On-device AI ready. Bills are read on this device.',
    downloadable: '🔒 On-device AI available. It downloads once, on first use.',
    downloading: '🔒 On-device AI is downloading…',
    unavailable: '☁️ This device cannot run on-device AI. (Private fallback coming next.)',
  }[a];
  updateButton();
}

// 1. Add bills: read each PDF's text on the device.
$('files').addEventListener('change', async (e) => {
  for (const file of e.target.files) {
    const text = cleanText(await pdfToText(pdfjsLib, await file.arrayBuffer()));
    bills.push(text
      ? { name: file.name, text, status: 'ready' }
      : { name: file.name, text, status: 'error', error: 'No text found (scanned PDF?)' });
  }
  e.target.value = ''; // allow adding more files later
  renderBills();
  updateButton();
});

// 2. Read every pending bill with Gemini Nano, one at a time.
$('read').addEventListener('click', async () => {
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
    renderBills();
    renderSummary();
  }
  updateButton();
});

function updateButton() {
  const pending = bills.filter((b) => b.status === 'ready').length;
  $('read').disabled = !deviceReady || pending === 0;
  $('read').textContent = pending ? `🔒 Read ${pending} bill${pending > 1 ? 's' : ''} on this device` : 'Read bills on this device';
}

const fuelItems = (r) => r.items.filter((i) => i.is_fuel_or_energy && !NOT_ITEMS.test(i.name) && i.unit !== '%');
const checkOf = (i) => i.check || checkLine(i);
const CHECK = { ok: '✅', flag: '⚠️ confirm', na: '–' };

function row(cells, cls) {
  const tr = document.createElement('tr');
  if (cls) tr.className = cls;
  for (const v of cells) {
    const td = document.createElement('td');
    td.textContent = v; // textContent, never innerHTML: bill text is untrusted
    tr.appendChild(td);
  }
  return tr;
}

function renderBills() {
  $('bills-table').hidden = bills.length === 0;
  $('bills').replaceChildren(
    ...bills.map((b) => {
      const r = b.result;
      const flags = r ? r.items.filter((i) => checkOf(i) === 'flag').length : 0;
      const status = {
        ready: 'Waiting',
        reading: '🔒 Reading on device…',
        done: `🔒 Read on device in ${r ? (r.ms / 1000).toFixed(1) : '?'} s`,
        error: `❌ ${b.error}`,
      }[b.status];
      return row(
        [
          b.name,
          r ? LABEL[r.type] : '–',
          r ? monthKey(r.date) : '–',
          r ? fuelItems(r).length : '–',
          r ? (flags ? `⚠️ ${flags} to confirm` : '✅') : '–',
          status,
        ],
        flags ? 'flag' : ''
      );
    })
  );
}

function renderSummary() {
  const lines = [];
  const issues = [];
  for (const b of bills.filter((x) => x.status === 'done')) {
    for (const item of fuelItems(b.result)) {
      const em = emissionsFor(item);
      if (em.error) issues.push(`${b.name}: ${item.name}: ${em.error}`);
      if (checkOf(item) === 'flag') issues.push(`${b.name}: ${item.name}: numbers don't add up. Please confirm against the bill.`);
      lines.push({ bill: b.name, month: monthKey(b.result.date), item, em });
    }
  }

  const months = {};
  let s1 = 0, s2 = 0;
  for (const l of lines.filter((x) => x.em.kgCO2 != null)) {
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
    ...lines.map((l) =>
      row(
        [
          l.bill,
          l.em.factor && !l.em.error ? `${l.item.name} (${l.em.factor.label})` : l.item.name,
          `${l.item.quantity} ${l.item.unit}`,
          l.em.factor ? `Scope ${l.em.factor.scope}` : '–',
          l.em.kgCO2 != null ? Math.round(l.em.kgCO2).toLocaleString('en-IN') : '–',
          CHECK[checkOf(l.item)],
        ],
        checkOf(l.item) === 'flag' || l.em.error ? 'flag' : ''
      )
    )
  );
  $('issues').replaceChildren(...issues.map((s) => Object.assign(document.createElement('li'), { textContent: s })));
    $('summary').hidden = lines.length === 0;

  totalKg = s1 + s2;
  const covered = Object.keys(months).filter((k) => k !== 'unknown').sort();
  $('a-period').textContent = covered.length
    ? `Your bills cover ${covered.length} month${covered.length > 1 ? 's' : ''}: ${covered[0]} to ${covered[covered.length - 1]}. Enter production for the same period.`
    : '';
  $('allocation').hidden = lines.length === 0;
  renderAllocation();
}

// 3. Buyer's share: allocate total emissions by physical output (values the supplier types in).
function renderAllocation() {
  const prod = parseFloat($('prod-qty').value);
  const supplied = parseFloat($('buyer-qty').value);
  const unit = $('prod-unit').value.trim() || 'unit';
  const buyer = $('buyer-name').value.trim() || 'this buyer';
  const fmt = (n) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  $('a-intensity-label').textContent = `kg CO₂ per ${unit} produced`;
  $('a-buyer-label').textContent = `t CO₂ allocated to ${buyer}`;
  $('a-warning').textContent = '';
  for (const id of ['a-intensity', 'a-share', 'a-buyer']) $(id).textContent = '–';
  if (!(prod > 0)) return;
  const intensity = totalKg / prod;
  $('a-intensity').textContent = fmt(intensity);
  if (!(supplied > 0)) return;
  if (supplied > prod) {
    $('a-warning').textContent = '⚠️ Quantity supplied to the buyer cannot be more than total production.';
    return;
  }
  $('a-share').textContent = `${fmt((supplied / prod) * 100)}%`;
  $('a-buyer').textContent = fmt((intensity * supplied) / 1000);
}

for (const id of ['prod-qty', 'prod-unit', 'buyer-name', 'buyer-qty']) $(id).addEventListener('input', renderAllocation);


checkDevice();
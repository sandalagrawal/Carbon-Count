// Dates are read by code, not by the model: deterministic and reliable.
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MON = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const monthNum = (m) => MONTHS.indexOf(m.slice(0, 3).toLowerCase()) + 1;
const iso = (y, m, d) =>
  y > 1999 && y < 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31
    ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    : null;

// Finds the first valid date in a piece of text. Indian order: DD/MM/YYYY.
// Tries every candidate, so an invalid match (like invoice no. "26-27/1187") doesn't stop the search.
const PATTERNS = [
  [new RegExp(`\\b(\\d{1,2})[-\\s./]${MON}[-\\s.,/]+(\\d{4})\\b`, 'gi'), (m) => iso(+m[3], monthNum(m[2]), +m[1])], // 09-Oct-2026
  [/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/g, (m) => iso(+m[3], +m[2], +m[1])], // 12/10/2026, 01-10-2026
  [/\b(\d{4})-(\d{2})-(\d{2})\b/g, (m) => iso(+m[1], +m[2], +m[3])], // 2026-10-12
  [new RegExp(`\\b${MON}[-\\s.,/']+(\\d{4})\\b`, 'gi'), (m) => iso(+m[2], monthNum(m[1]), 1)], // Sep-2026, October 2026
];

export function findDate(s) {
  if (!s) return null;
  for (const [re, toIso] of PATTERNS) {
    for (const m of String(s).matchAll(re)) {
      const d = toIso(m);
      if (d) return d;
    }
  }
  return null;
}

// Electricity: the billing period matters (not the bill date). Invoices: the invoice date.
// Try the model's period first, then lines labelled with the right words, then the whole text.
export function billDate(text, modelPeriod, type) {
  const labels =
    type === 'electricity_bill'
      ? /\b(billing period|bill month|billing month|period|month|reading date)\b/i
      : /\b(invoice date|bill date|date|dated)\b/i;
  const fromModel = type === 'electricity_bill' ? findDate(modelPeriod) : null;
  if (fromModel) return fromModel;
  for (const line of text.split('\n').filter((l) => labels.test(l))) {
    const d = findDate(line);
    if (d) return d;
  }
  return findDate(text);
}

export const monthKey = (isoDate) => (isoDate ? isoDate.slice(0, 7) : 'unknown');
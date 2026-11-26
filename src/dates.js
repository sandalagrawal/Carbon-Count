// Dates are read by code, not by the model: deterministic and reliable.
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MON = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const monthNum = (m) => MONTHS.indexOf(m.slice(0, 3).toLowerCase()) + 1;
const iso = (y, m, d) =>
  y > 1999 && y < 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31
    ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    : null;

// Finds the first date in a piece of text. Indian order: DD/MM/YYYY.
export function findDate(s) {
  if (!s) return null;
  let m = s.match(new RegExp(`\\b(\\d{1,2})[-\\s]${MON}[-\\s,]+(\\d{4})\\b`, 'i')); // 09-Oct-2026
  if (m) return iso(+m[3], monthNum(m[2]), +m[1]);
  m = s.match(/\b(\d{1,2})[/.](\d{1,2})[/.](\d{4})\b/); // 12/10/2026
  if (m) return iso(+m[3], +m[2], +m[1]);
  m = s.match(/\b(\d{4})-(\d{2})-(\d{2})\b/); // 2026-10-12
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(new RegExp(`\\b${MON}[-\\s,]+(\\d{4})\\b`, 'i')); // Sep-2026
  if (m) return iso(+m[2], monthNum(m[1]), 1);
  return null;
}

// Electricity: the model's billing period is reliable. Invoices: prefer a line labelled as a date.
export function billDate(text, modelPeriod, type) {
  if (type === 'electricity_bill') return findDate(modelPeriod) || findDate(text);
  const labelled = text.split('\n').filter((l) => /\b(invoice date|bill date|date|dated)\b/i.test(l));
  for (const line of labelled) {
    const d = findDate(line);
    if (d) return d;
  }
  return findDate(text);
}

export const monthKey = (isoDate) => (isoDate ? isoDate.slice(0, 7) : 'unknown');
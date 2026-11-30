// Fallback path for devices without on-device AI.
// Before a bill can be sent to the cloud, code removes identities on the device:
// names, addresses, tax IDs, account and consumer numbers, phone numbers, emails, vehicle numbers.
// Quantities, units, rates and dates stay, so the bill can still be read and checked.
// The user sees the redacted text and must agree before anything is sent.

const TAG = (what) => `[${what} removed]`;

// Identifiers that follow a recognisable pattern.
const PATTERNS = [
  [/\b\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]\b/g, 'GSTIN'],                // GSTIN
  [/\b[A-Z]{4}0[A-Z0-9]{6}\b/g, 'IFSC'],                                       // IFSC
  [/\b[A-Z]{5}\d{4}[A-Z]\b/g, 'PAN'],                                          // PAN
  [/[\w.+-]+@[\w-]+\.[\w.]+/g, 'email'],                                       // email
  [/(?:\+91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/g, 'phone'],                      // Indian mobile
  [/\b[A-Z]{2}[\s-]?\d{1,2}[\s-]?[A-Z]{1,3}[\s-]?\d{1,4}\b/g, 'vehicle no.'],  // vehicle registration
  [/\b\d{9,18}\b/g, 'number'],                                                  // long account-like numbers
  [/\b[A-Z]{2,}[\/-][\w\/-]*\d[\w\/-]*/g, 'reference no.'],                    // invoice/LR refs like SKF/26-27/1187
  [/\b[A-Z]{1,4}-?\d{5,}\b/g, 'meter/ID no.'],                                  // meter and ID numbers like MTR88301
];

// Labels whose value is personal or identifying: everything after the label on that line is removed.
const LABELLED = /^(.*?\b(?:consumer name|customer name|customer|consumer|name|bill to|buyer|sold to|ship to|delivery to|deliver to|delivery address|address|consignor|consignee|party|a\/c|account(?: no\.?)?|acct|consumer no\.?|service connection no\.?|connection no\.?|ca no\.?|meter no\.?|meter sl\.?|vehicle(?: no\.?)?|tanker(?: no\.?)?|receipt no\.?|invoice no\.?|bill no\.?|lr(?: no\.?)?|ht consumer no\.?|bank|gstin|pan|tel|phone|mobile|email)\b\s*[:.\-]?\s*)(.+)$/i;

// A line that looks like a business name (a seller or supplier header).
const BUSINESS = /\b(pvt|private|ltd|limited|llp|agency|agencies|traders|enterprises|industries|supplies|distributors|corporation|company|co\.|station|petroleum|fuels|lubricants|gas agency|power|electricity supply|discom)\b/i;
// Lines that carry the data we need are never treated as a business name.
const DATA_LINE = /\b(kwh|kvah|units?|litre|liter|ltr|\bl\b|kl|kg|nos|qty|quantity|rate|amount|hsd|diesel|petrol|lpg|cng|png|coal|furnace|reading|period|month|date|total|tax|gst|cgst|sgst|igst|charges?)\b/i;

export function redactBill(text) {
  let count = 0;
  const lines = text.split('\n').map((line) => {
    let out = line;
    const labelled = out.match(LABELLED);
    if (BUSINESS.test(out) && !DATA_LINE.test(out)) {
      out = TAG('business name'); // checked first: a header line can also contain a label like GSTIN
      count++;
    } else if (labelled && labelled[2].trim()) {
      out = labelled[1] + TAG('detail');
      count++;
    }
    for (const [re, what] of PATTERNS) {
      out = out.replace(re, () => {
        count++;
        return TAG(what);
      });
    }
    return out;
  });
  return { text: lines.join('\n'), count };
}

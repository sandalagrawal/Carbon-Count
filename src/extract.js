// Raw bills are read ONLY on the device. ONLY_ON_DEVICE never falls back to the cloud.
// On devices without on-device AI, a bill can be read in the cloud ONLY after code redacts it
// and the user agrees (see redact.js). Same prompts, same schemas, same checks either way.
// Code detects the bill type; each type gets a small, focused prompt (small models do best with narrow tasks).
import { getGenerativeModel, InferenceMode } from 'firebase/ai';
import { billDate } from './dates.js';

const COMMON = `Numbers contain no commas. Codes (HSN/SAC, meter, account, invoice and vehicle numbers) are never quantities. Use 0 if a value is not printed.`;

const INVOICE_SYSTEM = `You read Indian purchase invoices and list the goods bought, for carbon accounting.
- Line items are goods or services purchased. Taxes (GST, VAT, duty), totals, subtotals, discounts and round-off are NOT line items.
- Copy each item name exactly as written on the bill, including any size, grade or specification.
- is_fuel_or_energy is true only for fuels that are burned: diesel/HSD, petrol, LPG, CNG, PNG, coal, furnace oil, biomass. Lubricants, machine oils, coolant, chemicals, spare parts and services are false.
- ${COMMON}
Examples from other invoices:
"LPG Commercial Cylinder 19kg, Qty 4, Rate 1750, Amount 7000" -> quantity 4, unit "cylinder", is_fuel_or_energy true.
"Brake pads, Qty 2, Rate 900, Amount 1800" -> quantity 2, unit "pcs", is_fuel_or_energy false.`;

const ELECTRICITY_SYSTEM = `You read Indian electricity bills for carbon accounting. Find the electricity consumed in this billing period.
- units_kwh is the billed kWh for this period. Not kVAh, not maximum demand, not previous months.
- previous_reading and current_reading are the kWh meter readings. multiplier is the MF; use 1 if not printed.
- ${COMMON}`;

const INVOICE_SCHEMA = {
  type: 'object',
  properties: {
    period: { type: 'string' },
    line_items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          quantity: { type: 'number' },
          unit: { type: 'string' },
          rate: { type: 'number' },
          amount: { type: 'number' },
          is_fuel_or_energy: { type: 'boolean' },
        },
        required: ['name', 'quantity', 'unit', 'rate', 'amount', 'is_fuel_or_energy'],
      },
    },
  },
  required: ['period', 'line_items'],
};

const ELECTRICITY_SCHEMA = {
  type: 'object',
  properties: {
    period: { type: 'string' },
    units_kwh: { type: 'number' },
    previous_reading: { type: 'number' },
    current_reading: { type: 'number' },
    multiplier: { type: 'number' },
  },
  required: ['period', 'units_kwh', 'previous_reading', 'current_reading', 'multiplier'],
};

const lang = [{ type: 'text', languages: ['en'] }];
const deviceModel = (ai, system, schema) =>
  getGenerativeModel(ai, {
    mode: InferenceMode.ONLY_ON_DEVICE,
    onDeviceParams: {
      createOptions: {
        initialPrompts: [{ role: 'system', content: [{ type: 'text', value: system }] }],
        expectedInputs: lang,
        expectedOutputs: lang,
      },
      promptOptions: { responseConstraint: schema },
    },
  });

export function makeModels(ai) {
  return {
    electricity_bill: deviceModel(ai, ELECTRICITY_SYSTEM, ELECTRICITY_SCHEMA),
    invoice: deviceModel(ai, INVOICE_SYSTEM, INVOICE_SCHEMA),
  };
}

// Fallback readers: ONLY_IN_CLOUD, used only for redacted text the user agreed to send.
const cloudReader = (ai, system, schema) =>
  getGenerativeModel(ai, {
    mode: InferenceMode.ONLY_IN_CLOUD,
    inCloudParams: {
      model: 'gemini-3.5-flash-lite',
      systemInstruction: system,
      generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema },
    },
  });

export function makeCloudReaders(ai) {
  return {
    electricity_bill: cloudReader(ai, ELECTRICITY_SYSTEM, ELECTRICITY_SCHEMA),
    invoice: cloudReader(ai, INVOICE_SYSTEM, INVOICE_SCHEMA),
  };
}

// Deterministic bill-type detection: no AI needed for this.
export function detectType(text) {
  const signals = [/\bkwh\b/i, /\bmeter\b/i, /billing period/i, /units consumed/i, /tariff/i, /\bkvah?\b/i];
  return signals.filter((r) => r.test(text)).length >= 2 ? 'electricity_bill' : 'invoice';
}

export async function extractBill(models, text, onProgress) {
  const type = detectType(text);
  const model = models[type];
  await model.initializeDeviceModel(onProgress); // must follow a user click
  const t0 = performance.now();
  const result = await model.generateContent('Extract the data from this bill.\n\n' + text);
  return finish(type, text, result, Math.round(performance.now() - t0));
}

// Fallback: the cloud reads the REDACTED text. Type and date still come from the original text, on the device.
export async function extractBillInCloud(readers, originalText, redactedText) {
  const type = detectType(originalText);
  const t0 = performance.now();
  const result = await readers[type].generateContent('Extract the data from this bill.\n\n' + redactedText);
  return { ...finish(type, originalText, result, Math.round(performance.now() - t0)), redacted: true };
}

function finish(type, text, result, ms) {
  const data = JSON.parse(result.response.text().replace(/^```(json)?|```$/gm, '').trim());
  const source = result.response.inferenceSource;
  const date = billDate(text, data.period, type); // dates are read by code

  if (type === 'electricity_bill') {
    // Code check: (current - previous) x multiplier must equal the billed kWh.
    const { previous_reading: p, current_reading: c, multiplier: m, units_kwh: u } = data;
    const fromMeter = p > 0 && c > p ? (c - p) * (m || 1) : null;
    const check = fromMeter == null ? 'na' : Math.abs(fromMeter - u) <= 1 ? 'ok' : 'flag';
    const suggestion = check === 'flag'
      ? { quantity: fromMeter, why: `meter readings (${c} − ${p}) × ${m || 1}` }
      : null;
    return {
      type, date, source, ms,
      items: [{ name: 'Grid electricity', quantity: u, unit: 'kWh', rate: 0, amount: 0, is_fuel_or_energy: true, check, suggestion }],
    };
  }
  return { type, date, source, ms, items: data.line_items };
}

// Emission factors (kg CO2 per base unit). Emissions are computed by code, never by the model.
// Grid electricity: CEA CO2 Baseline Database v21.0 (Nov 2025), FY2024-25 weighted average 0.710 tCO2/MWh.
//   Update GRID_KG_PER_KWH when you adopt a newer CEA version.
// Fuels: IPCC 2006 Guidelines, Vol. 2 Ch. 1, default CO2 emission factor (Table 1.4) x default NCV (Table 1.2).
//   CO2 only (CH4/N2O excluded). Litre conversions use typical densities (assumption, stated per fuel).
export const GRID_KG_PER_KWH = 0.710;

const ipcc = (kgPerTJ, tjPerGg) => (kgPerTJ * tjPerGg) / 1e6; // kg CO2 per kg of fuel

export const FACTORS = [
  { key: 'electricity', label: 'Grid electricity', scope: 2, match: /electric|grid|\bkwh\b/i,
    base: 'kWh', kgPerBase: GRID_KG_PER_KWH, source: 'CEA CO2 Baseline Database v21.0, FY2024-25' },
  { key: 'furnace_oil', label: 'Furnace oil', scope: 1, match: /furnace oil|\bfo\b|residual fuel/i,
    base: 'L', kgPerBase: ipcc(77400, 40.4) * 0.96, source: 'IPCC 2006 residual fuel oil; density 0.96 kg/L' },
  { key: 'diesel', label: 'Diesel', scope: 1, match: /diesel|\bhsd\b|high speed/i,
    base: 'L', kgPerBase: ipcc(74100, 43.0) * 0.832, source: 'IPCC 2006 gas/diesel oil; density 0.832 kg/L' },
  { key: 'petrol', label: 'Petrol', scope: 1, match: /petrol|gasoline|motor spirit/i,
    base: 'L', kgPerBase: ipcc(69300, 44.3) * 0.745, source: 'IPCC 2006 motor gasoline; density 0.745 kg/L' },
  { key: 'lpg', label: 'LPG', scope: 1, match: /\blpg\b|liquefied petroleum/i,
    base: 'kg', kgPerBase: ipcc(63100, 47.3), source: 'IPCC 2006 LPG' },
  { key: 'cng', label: 'CNG', scope: 1, match: /\bcng\b|compressed natural gas/i,
    base: 'kg', kgPerBase: ipcc(56100, 48.0), source: 'IPCC 2006 natural gas' },
];

const UNITS = {
  L: { l: 1, ltr: 1, ltrs: 1, lit: 1, litre: 1, litres: 1, liter: 1, liters: 1, kl: 1000, kilolitre: 1000, kiloliter: 1000 },
  kg: { kg: 1, kgs: 1, mt: 1000, t: 1000, tonne: 1000, tonnes: 1000 },
  kWh: { kwh: 1, units: 1, unit: 1, mwh: 1000 },
};

// Converts a line item to the factor's base unit. Cylinders use the size in the name ("19 Kg").
function toBase(item, f) {
  const u = String(item.unit || '').toLowerCase().replace(/[^a-z]/g, '');
  const mult = UNITS[f.base][u];
  if (mult) return item.quantity * mult;
  if (f.base === 'kg') {
    const size = String(item.name).match(/(\d+(?:\.\d+)?)\s*kg/i);
    if (size) return item.quantity * parseFloat(size[1]);
  }
  return null;
}

// Returns { factor, baseQty, kgCO2 } or { error } for one fuel/energy line.
export function emissionsFor(item) {
  const f = FACTORS.find((x) => x.match.test(item.name) || (x.key === 'electricity' && /kwh/i.test(item.unit)));
  if (!f) return { error: 'No emission factor for this fuel' };
  const baseQty = toBase(item, f);
  if (baseQty == null) return { factor: f, error: `marked as fuel, but measured in "${item.unit}", which isn't a fuel unit. Probably not fuel (for example, a part). Left out of the totals; please confirm.` };
  return { factor: f, baseQty, kgCO2: baseQty * f.kgPerBase };
}
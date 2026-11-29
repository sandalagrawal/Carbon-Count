// Step 2 of the routing design: the cloud only ever sees aggregated numbers.
// PREFER_IN_CLOUD uses Gemini in the cloud, and falls back to Nano on the device when offline.
// Gemini writes the buyer report; code verifies every number and every open issue before it is shown.
import { getGenerativeModel, InferenceMode } from 'firebase/ai';

const lang = [{ type: 'text', languages: ['en'] }];

export const makeCloudModel = (ai) =>
    getGenerativeModel(ai, {
        mode: InferenceMode.PREFER_IN_CLOUD,
        inCloudParams: { model: 'gemini-3.5-flash-lite' },// available on the free tier; code verifies its output
        onDeviceParams: { createOptions: { expectedInputs: lang, expectedOutputs: lang } },
    });

// ---------- Buyer report (shared with the buyer) ----------
const REPORT_INSTRUCTIONS = `You write a short carbon report that a small Indian supplier will send to its buyer's sustainability team.
Use ONLY the JSON data below.
Structure, with these four headings exactly, each on its own line:
HEADLINE
SUMMARY
DATA REVIEW
METHOD
- HEADLINE: one sentence. If "allocation" exists, lead with the buyer's share (allocated t CO2, quantity supplied, share of output). Otherwise give the total footprint.
- SUMMARY: one paragraph of 60 to 100 words in natural sentences: total footprint and its scope split, the reporting period, what drives most of it, and the intensity per unit if given.
- DATA REVIEW: one "- " line for EVERY item in "missing_months", "spikes" and "open_issues", saying what it means for the buyer. If all three are empty, one line saying all bills passed the automated checks and no months are missing.
- METHOD: "- " lines: bills were read on the supplier's device and not shared; emissions = quantity x emission factor, calculated by code; each factor source in "by_source"; the allocation method if given.
Rules:
- Copy numbers exactly as they appear in the data. Never calculate, convert or estimate a new number.
- Plain text only. No markdown symbols such as # or *. No greeting or sign-off. Under 300 words.`;

export async function writeBuyerReport(model, payload, feedback = '') {
    const t0 = performance.now();
    const fix = feedback ? `\n\nYour previous draft had problems. Fix them:\n${feedback}` : '';
    const data = { ...payload, open_issues: payload.open_issues.map((i) => i.text) }; // the model sees plain sentences
    const result = await model.generateContent(
        `${REPORT_INSTRUCTIONS}${fix}\n\nDATA (JSON):\n${JSON.stringify(data, null, 2)}`
    );
    return { text: result.response.text().trim(), source: result.response.inferenceSource, ms: Math.round(performance.now() - t0) };
}

// ---------- Code verification of Gemini's report ----------
// 1. Every number in the report must come from the data (rounding allowed, no new numbers).
// 2. Every open issue, missing month and spike must be mentioned.
const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

function allowedNumbers(payload) {
    const nums = new Set([0, 1, 2, 3]); // small counts, "Scope 1/2", "CO2"
    const walk = (v) => {
        if (typeof v === 'number') nums.add(v);
        else if (typeof v === 'string') for (const m of v.matchAll(/\d+(?:\.\d+)?/g)) nums.add(parseFloat(m[0]));
        else if (v && typeof v === 'object') Object.values(v).forEach(walk);
    };
    walk(payload);
    return [...nums];
}

function numberMatches(text, allowed) {
    const decimals = (text.split('.')[1] || '').length;
    const x = parseFloat(text);
    return allowed.some((a) => Math.abs(Number(a.toFixed(decimals)) - x) < 1e-9);
}

export function mustMention(payload) {
    const items = [];
    for (const m of payload.missing_months) {
        items.push({ label: `missing month ${m}`, groups: [[m, MONTH_NAMES[+m.slice(5, 7) - 1]]] });
    }
    for (const s of payload.spikes) {
        items.push({ label: `spike in ${s.month}`, groups: [[s.month, MONTH_NAMES[+s.month.slice(5, 7) - 1]]] });
    }
    for (const i of payload.open_issues) items.push({ label: i.text, groups: i.mustMention });
    return items;
}

export function verifyReport(text, payload) {
    const allowed = allowedNumbers(payload);
    const found = [...text.replace(/CO2|CO₂/g, 'CO').matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((m) => m[0].replace(/,/g, ''));
    const badNumbers = [...new Set(found.filter((n) => !numberMatches(n, allowed)))];
    const lower = text.toLowerCase();
    const issues = mustMention(payload);
    // An issue counts as mentioned when every keyword group has at least one match (e.g. "petrol" AND "confirm").
    const mentioned = (i) => i.groups.every((g) => g.some((k) => k && lower.includes(String(k).toLowerCase())));
    const missingIssues = issues.filter((i) => !mentioned(i)).map((i) => i.label);
    // 3. No "all clear" claims when there are open issues.
    const falseClaims = issues.length && /all (\d+ )?bills passed|no (open )?issues|data (looks|is) complete/i.test(text)
        ? ['claims the data is all clear, but there are open issues'] : [];
    return {
        ok: badNumbers.length === 0 && missingIssues.length === 0 && falseClaims.length === 0,
        numbersChecked: found.length, badNumbers, issues: issues.length, missingIssues, falseClaims,
    };

}

// Write, verify, and if needed rewrite once with the exact problems listed.
export async function writeVerifiedReport(model, payload, onStatus = () => { }) {
    onStatus('☁️ Gemini is writing the report…');
    let draft = await writeBuyerReport(model, payload);
    let check = verifyReport(draft.text, payload);
    let attempts = 1;
    if (!check.ok) {
        onStatus('🔎 Code found problems in the draft. Asking Gemini to fix them…');
        const feedback = [
            ...check.badNumbers.map((n) => `- The number ${n} is not in the data. Use only numbers from the data.`),
            ...check.missingIssues.map((i) => `- You did not mention: ${i}`),
            ...check.falseClaims.map(() => `- Do not say all bills passed or the data is complete: there are open issues. List them instead.`),
        ].join('\n');
        const second = await writeBuyerReport(model, payload, feedback);
        draft = { ...second, ms: draft.ms + second.ms };
        check = verifyReport(draft.text, payload);
        attempts = 2;
    }
    return { ...draft, check, attempts };
}

// ---------- Ideas to reduce emissions (private to the supplier) ----------
const IDEAS_INSTRUCTIONS = `You advise a small Indian manufacturer on cutting its carbon footprint and energy costs.
Using ONLY the JSON data below, suggest 3 practical actions, starting with the largest source in "by_source".
For each action write one "- " line: the action, the source it targets and its share of emissions written like "65% of emissions" (use "share_percent" exactly as given), and one specific practical reason it suits this factory (cost, reliability, availability in India). Vary the wording; do not repeat the same phrase in each line.
Typical options: rooftop solar or green power purchase for grid electricity, switching furnace oil or diesel boilers to PNG, reducing DG set use, efficient motors, compressed-air leak fixes.
Rules:
- Do not invent savings figures. If you mention typical savings, say "typically" and keep it qualitative.
- Plain text, "- " lines only, no markdown symbols, no introduction or sign-off. Under 120 words.`;

export async function writeIdeas(model, payload) {
    const t0 = performance.now();
    // Shares are calculated by code, not by the model.
    const total = payload.totals_t_co2.total || 1;
    const by_source = payload.by_source.map((s) => ({ ...s, share_percent: Math.round((s.t_co2 / total) * 1000) / 10 }));
    const data = { reporting_period: payload.reporting_period, totals_t_co2: payload.totals_t_co2, by_source };
    const result = await model.generateContent(`${IDEAS_INSTRUCTIONS}\n\nDATA (JSON):\n${JSON.stringify(data, null, 2)}`);
    return { text: result.response.text().trim(), source: result.response.inferenceSource, ms: Math.round(performance.now() - t0) };
}

// ---------- Deterministic data review, done in code ----------
// Months missing between the first and last month, and months whose total is more than 1.5x the median.
export function reviewMonths(byMonth) {
    const keys = byMonth.map((m) => m.month).sort();
    const missing = [];
    if (keys.length > 1) {
        let [y, m] = keys[0].split('-').map(Number);
        const last = keys[keys.length - 1];
        for (; ;) {
            const k = `${y}-${String(m).padStart(2, '0')}`;
            if (k >= last) break;
            if (!keys.includes(k)) missing.push(k);
            m++;
            if (m > 12) { m = 1; y++; }
        }
    }
    const spikes = [];
    if (byMonth.length >= 3) {
        const totals = byMonth.map((x) => x.scope1_t + x.scope2_t).sort((a, b) => a - b);
        const median = totals[Math.floor(totals.length / 2)];
        for (const x of byMonth) {
            const t = x.scope1_t + x.scope2_t;
            if (median > 0 && t > 1.5 * median) spikes.push({ month: x.month, total_t: t, median_t: median });
        }
    }
    return { missing, spikes };
}
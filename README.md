# Carbon Count

**Your carbon footprint, from your own bills, privately.**

Big customers are asking their suppliers for emissions data. Carbon Count lets a small supplier turn its electricity bills and fuel invoices into Scope 1 and Scope 2 emissions, checked against the bills, and a verified report for its buyer, without sharing the bills.

Live app: **https://carbon-slip.web.app** (desktop Chrome recommended; any browser works through the private fallback)

Built for the Firebase **#BuildHybridAI** hackathon with **Firebase AI Logic hybrid inference** on the Web (Chrome) platform.

---

## The problem

Large companies must report the emissions in their supply chain (their **Scope 3**). To do that, they ask suppliers for data. For a supplier, that data is their **Scope 1** (fuel burned on site: diesel generators, LPG, furnace-oil boilers) and **Scope 2** (electricity bought from the grid).

Small suppliers struggle with this request:
- They have no sustainability team and can't afford consultants.
- The raw material is sensitive. Bills and invoices reveal prices, volumes and business relationships, which suppliers don't want to hand to a powerful customer or an unknown platform.

## What Carbon Count does

1. **Add bills** (PDF): electricity bills and fuel invoices.
2. **Read them on your device**: Gemini Nano, built into Chrome, extracts kWh and fuel quantities. Raw bills never leave the computer.
3. **Calculate and check in code**: emissions use published factors; every line is checked against the bill (quantity × rate = amount, meter readings × multiplier = kWh). Anything that doesn't add up waits for the user to confirm, with a fix suggested from the bill's own numbers.
4. **Allocate to a buyer**: emissions per unit produced, and the share for what that buyer bought.
5. **Write the buyer report in the cloud**: Gemini writes the report from **aggregated totals only**. Code then verifies every number and every open issue before the report is shown, and asks Gemini to rewrite if anything is wrong.
6. **Private ideas to cut emissions**: Gemini suggests practical actions for the supplier, never included in the buyer report.

## How hybrid inference is used

Every step is routed by **what the data is and what the user was promised**, not only by whether a model exists.

| Step | Data | Runs where | Mode | Why |
|---|---|---|---|---|
| Read each bill | Raw bill text | 🔒 Gemini Nano on the device | `ONLY_ON_DEVICE` | Private, free and fast for many repetitive reads; never falls back silently |
| Read a bill on a device **without** Nano | Bill text **redacted on the device**, sent only after the user reviews it and consents | ☁️ Gemini in the cloud | `ONLY_IN_CLOUD` | The app works on every browser without breaking the privacy promise |
| Dates, checks, emissions, allocation, gaps and spikes | Numbers | ⚙️ Plain code | – | Exact and deterministic |
| Buyer report | Aggregated totals only | ☁️ Gemini in the cloud | `PREFER_IN_CLOUD` | Better writing; falls back to Nano when offline |
| Verify the report | Report text vs. data | ⚙️ Plain code | – | Every figure must come from the data; every open issue must be mentioned; no false "all clear" claims |
| Ideas to cut emissions | Totals by source | ☁️ Gemini in the cloud | `PREFER_IN_CLOUD` | Needs a larger model; private to the supplier |

Each result in the UI shows where it ran (from the SDK's `inferenceSource`), and the page shows **exactly** what will be sent to the cloud before it is sent.

### Design principle: AI for language, code for facts

- Gemini Nano reads messy bills and decides what counts as fuel.
- Code does every calculation, reads dates, checks numbers and verifies the cloud model's report.
- Gemini in the cloud writes for humans: the buyer report and the improvement ideas.

## Firebase products used

- **Firebase AI Logic**: hybrid inference (Gemini Nano in Chrome + Gemini Developer API), structured output via JSON schemas.
- **App Check** with reCAPTCHA Enterprise (debug token for local development).
- **Firebase Hosting** for the live app.

## Emission factors

- Grid electricity: **CEA CO₂ Baseline Database v21.0, FY2024-25 weighted average, 0.710 tCO₂/MWh** (Central Electricity Authority, India). Change `GRID_KG_PER_KWH` in `src/factors.js` to adopt a newer version.
- Fuels (diesel, petrol, LPG, furnace oil, CNG): **IPCC 2006 Guidelines**, default CO₂ emission factors × default net calorific values. CO₂ only. Litre conversions use typical densities, stated in the code.
- Allocation: by physical output (total Scope 1 + 2 ÷ total production × quantity supplied).

## Run it locally

Requirements: Node.js 20+, desktop Chrome with on-device AI (Gemini Nano) available, a Firebase project with AI Logic (Gemini Developer API) and App Check enabled.

```bash
git clone https://github.com/sandalagrawal/Carbon-Count.git
cd Carbon-Count
npm install
```

1. Put your Firebase web config and reCAPTCHA Enterprise site key in `src/firebase.js`.
2. `npm run dev` and open the local URL in Chrome.
3. The console prints an App Check debug token. Add it in Firebase console → App Check → Apps → Manage debug tokens.
4. Try the sample bills in `test-pdfs/` (all fictional).

Deploy: `npm run build` then `firebase deploy --only hosting`.

To see the fallback on a device that does have Nano, tick **"Demo: simulate a device without on-device AI"**.

## Project structure

```
src/
  main.js      UI and flow: upload, reading, confirmations, totals, allocation, report, ideas
  extract.js   On-device reading (ONLY_ON_DEVICE) and the redacted cloud fallback (ONLY_IN_CLOUD)
  redact.js    On-device redaction of names, IDs, account and reference numbers before any cloud reading
  cloud.js     Buyer report (PREFER_IN_CLOUD), code verification and rewrite loop, ideas
  factors.js   Emission factors and unit conversion
  dates.js     Date reading by code
  clean.js     Number clean-up and quantity × rate = amount check
  pdfText.js   PDF text extraction in the browser (pdf.js)
  firebase.js  Firebase, App Check and AI Logic setup
```

## Testing

- 8 fictional bills with deliberate traps (kVAh vs kWh, meter multipliers, time-of-day slots, engine oil vs diesel, a "Diesel Engine Fuel Filter" that isn't fuel, kilolitres, a two-page invoice).
- 6 of them were written as a held-out set that the prompts were never tuned on. On-device extraction got every item right; the code checks catch the occasional misread.
- Redaction was tested on all 8 bills: no names, tax IDs, account, consumer or reference numbers reached the cloud payload.
- Real-world check: a real BESCOM (Bengaluru) electricity bill was read correctly on-device: 149 kWh, ignoring the 147-unit subsidy line, the 133.97 average and the meter readings. A scanned bill was correctly rejected with a clear message.

## Limitations

- Text-based PDFs only. Scanned images need OCR (planned).
- Allocation by physical output only; revenue-based allocation is planned.
- Fuel factors are CO₂ only (no CH₄/N₂O).
- Redaction is rule-based, so the user reviews the redacted text before anything is sent.

## License

Apache License 2.0
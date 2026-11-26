# Held-out test bills: answer key

All fictional. Run every bill before changing any prompt. Fix only failures that repeat across bills.

| File | Expected type | Expected result | Trap |
|---|---|---|---|
| h1_electricity_table_layout | Electricity | **1,230 kWh**, Sep-2026, ✅ (45210 − 43980, no MF so MF = 1) | Readings in a table; wording "Net Consumption"; no MF printed; "last year 1,105 units" |
| h2_electricity_ht_tod | Electricity | **52,400 kWh**, 01–30 Sep 2026, ✅ ((19290 − 18766) × 100) | kVAh 55,800 and RkVAh 18,100 nearby; ToD slots that sum to 52,400 |
| h3_lpg_invoice | Invoice | LPG Commercial Cylinder 19 Kg: **6 Nos**, fuel = Yes ✅. Delivery and regulator: No ✅ | Taxes, round-off and total must not appear as rows |
| h4_petrol_receipt | Invoice | PETROL: **25.50 L**, rate 103.44, amount 2,637.72, fuel = Yes ✅ | Not a table, just key-value lines; "Nozzle No 3" is not a quantity |
| h5_hardware_no_fuel | Invoice | 5 items, **all fuel = No**, all ✅ | "Diesel Engine Fuel Filter" contains "diesel" but is a part; "Cutting Oil" is not fuel |
| h6_furnace_oil_2page | Invoice | Furnace Oil: **8 KL**, rate 52,300, amount 4,18,400, fuel = Yes ✅. Tanker freight: No | Unit is KL, not litres; total and GST on page 2 must not appear as rows |

## Score sheet

| File | Correct? | What went wrong | Time (s) |
|---|---|---|---|
| h1 | | | |
| h2 | | | |
| h3 | | | |
| h4 | | | |
| h5 | | | |
| h6 | | | |

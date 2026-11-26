// Deterministic clean-up and checks. No AI here: numbers are handled by code.

// Removes thousands/lakh separators so the model never has to interpret commas:
// "1,09, 680.00" -> "109680.00", "1,200" -> "1200". Also drops OCR junk like " = ".
export function cleanText(text) {
  return text
    .replace(/(\d),\s?(?=\d)/g, '$1')
    .replace(/\s=\s/g, ' ')
    .replace(/[ \t]+/g, ' ');
}

// Every invoice line should satisfy quantity x rate = amount.
// Returns 'ok', 'flag' (mismatch, user must confirm) or 'na' (not checkable).
export function checkLine(item) {
  const { quantity, rate, amount } = item;
  if (!(quantity > 0 && rate > 0 && amount > 0)) return 'na';
  const expected = quantity * rate;
  // Real invoices differ only by paise of rounding, so allow at most Rs 1.
  return Math.abs(expected - amount) <= 1 ? 'ok' : 'flag';
}

// Reads the text layer of a PDF entirely in the browser (nothing is uploaded).
// pdfjsLib is passed in so the same code runs in the browser and in Node tests.

export async function pdfToText(pdfjsLib, data) {
  const pdf = await pdfjsLib.getDocument({ data }).promise;
  const lines = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    let line = '';
    for (const item of content.items) {
      line += item.str;
      if (item.hasEOL) {
        if (line.trim()) lines.push(line.trim());
        line = '';
      }
    }
    if (line.trim()) lines.push(line.trim());
  }
  return lines.join('\n');
}

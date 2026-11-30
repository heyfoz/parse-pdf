/**
 * Rebuild readable lines from pdf.js text items.
 * Items carry no line breaks, so we infer them from baseline jumps and insert
 * spaces where there is a horizontal gap the PDF encoded as positioning.
 */
function textFromContent(content) {
  const lines = [];
  let line = '';
  let lastX = null, lastY = null, lastW = 0;

  // Dropping empty flushes matters: a baseline jump and pdf.js's own hasEOL
  // marker both fire at a line end, and pushing twice doubles every newline.
  const flush = () => {
    if (line.trim()) lines.push(line.replace(/\s+$/, ''));
    line = '';
    lastX = null;
  };

  for (const item of content.items) {
    if (typeof item.str !== 'string') continue;
    const x = item.transform[4];
    const y = item.transform[5];
    const size = item.height || 10;

    if (lastY !== null) {
      const drop = Math.abs(y - lastY);
      if (drop > size * 0.5) {
        const paragraph = drop > size * 1.8;   // a wider gap is a real break
        flush();
        if (paragraph && lines.length && lines[lines.length - 1] !== '') lines.push('');
      }
    }

    if (lastX !== null) {
      const gap = x - (lastX + lastW);
      if (gap > size * 0.18 && !line.endsWith(' ') && !item.str.startsWith(' ')) line += ' ';
    }

    line += item.str;
    lastX = x; lastY = y; lastW = item.width || 0;

    if (item.hasEOL) flush();
  }
  if (line.trim()) lines.push(line.replace(/\s+$/, ''));

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export async function readPageText(page) {
  const embedded = textFromContent(await page.getTextContent());
  return {
    number: page.pageNumber,
    text: embedded,
    embedded,
    ocrText: '',
    source: embedded ? 'embedded' : 'empty',
    confidence: -1,
  };
}

export function hasSparseText(record) {
  return (record.embedded.match(/[\p{L}\p{N}]/gu) || []).length < 24;
}

export async function needsPageOcr(page, record, mode, ops) {
  if (mode === 'off') return false;
  if (mode === 'force' || !record.embedded) return true;
  if (!hasSparseText(record)) return false;
  // A page number over a scanned image needs OCR. A short digital code alone doesn't.
  const graphics = new Set([
    ops.paintImageXObject, ops.paintInlineImageXObject, ops.paintImageXObjectRepeat,
    ops.paintImageMaskXObject, ops.paintImageMaskXObjectRepeat, ops.paintImageMaskXObjectGroup,
    ops.paintInlineImageXObjectGroup, ops.constructPath, ops.shadingFill,
  ]);
  const operators = await page.getOperatorList();
  return operators.fnArray.some(op => graphics.has(op));
}

export function applyPageOcr(record, result, mode) {
  record.ocrText = result.text.trim();
  record.confidence = result.confidence ?? -1;
  if (!record.ocrText) return;
  record.source = record.embedded ? 'embedded+ocr' : 'ocr';
  if (!record.embedded || mode === 'force') record.text = record.ocrText;
}

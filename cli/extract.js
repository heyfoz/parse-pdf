import { readFile } from 'node:fs/promises';
import { basename, dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyPageOcr, needsPageOcr, readPageText } from '../browser/page-text.js';

export class CliError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function* selectedPages(selection, total) {
  if (selection === undefined) {
    for (let n = 1; n <= total; n++) yield n;
    return;
  }
  const ranges = selection.split(',').map(part => {
    const match = /^(\d+)(?:-(\d+))?$/.exec(part.trim());
    if (!match) throw new CliError('INVALID_PAGES', 'Use 1-based pages or ranges, e.g. 2,4-7.');
    const first = Number(match[1]);
    const last = Number(match[2] ?? match[1]);
    if (first < 1 || last < first || last > total) {
      throw new CliError('INVALID_PAGES', `Select pages between 1 and ${total} in ascending ranges.`);
    }
    return [first, last];
  });
  ranges.sort(([a], [b]) => a - b);
  let previous = 0;
  for (const [first, last] of ranges) {
    for (let n = Math.max(first, previous + 1); n <= last; n++) yield n;
    previous = Math.max(previous, last);
  }
}

async function openOcr() {
  const { createWorker } = await import('tesseract.js');
  const { default: english } = await import('@tesseract.js-data/eng');
  return createWorker('eng', 1, { langPath: english.langPath, cacheMethod: 'none' });
}

async function recognizePage(page, worker) {
  const { createCanvas } = await import('@napi-rs/canvas');
  const { width, height } = page.getViewport({ scale: 1 });
  // Render at 300 DPI when possible, bounding the raster size for oversized sheets.
  const scale = Math.min(300 / 72, Math.sqrt(12_000_000 / (width * height)),
    8192 / Math.max(width, height));
  const viewport = page.getViewport({ scale });
  const canvas = createCanvas(Math.max(1, Math.ceil(viewport.width)), Math.max(1, Math.ceil(viewport.height)));
  await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
  const result = await worker.recognize(canvas.toBuffer('image/png'));
  return result.data;
}

function jsonPage(record) {
  const page = { number: record.number, source: record.source, text: record.text };
  if (record.confidence >= 0) page.ocrConfidence = record.confidence;
  // Keep both readings when a sparse text layer and the OCR disagree.
  if (record.ocrText && record.ocrText !== record.text) page.ocrText = record.ocrText;
  if (record.embedded && record.embedded !== record.text) page.embeddedText = record.embedded;
  return page;
}

export async function extract(file, { pages, ocr, password }) {
  let data;
  try {
    data = new Uint8Array(await readFile(file));
  } catch {
    throw new CliError('FILE_ERROR', `Could not read ${file}.`);
  }
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const root = dirname(fileURLToPath(import.meta.resolve('pdfjs-dist/package.json')));
  const task = pdfjs.getDocument({
    data, password, isEvalSupported: false, verbosity: pdfjs.VerbosityLevel.ERRORS,
    cMapUrl: join(root, 'cmaps') + sep, cMapPacked: true,
    standardFontDataUrl: join(root, 'standard_fonts') + sep,
  });
  let worker;
  try {
    const pdf = await task.promise;
    const result = { schemaVersion: 1, document: basename(file), pageCount: pdf.numPages, pages: [], warnings: [] };
    for (const n of selectedPages(pages, pdf.numPages)) {
      const page = await pdf.getPage(n);
      try {
        const record = await readPageText(page);
        if (await needsPageOcr(page, record, ocr, pdfjs.OPS)) {
          try {
            worker ??= await openOcr();
            applyPageOcr(record, await recognizePage(page, worker), ocr);
          } catch {
            throw new CliError('OCR_FAILED', `Could not recognize page ${n}.`);
          }
        }
        if (record.source === 'empty') {
          result.warnings.push({ page: n, code: ocr === 'off' ? 'NO_EMBEDDED_TEXT' : 'NO_TEXT_FOUND' });
        }
        result.pages.push(jsonPage(record));
      } finally {
        page.cleanup();
      }
    }
    return result;
  } catch (error) {
    if (error instanceof CliError) throw error;
    if (error.name === 'PasswordException') {
      if (error.code === pdfjs.PasswordResponses.INCORRECT_PASSWORD) {
        throw new CliError('INCORRECT_PASSWORD', 'The opening password was rejected.');
      }
      throw new CliError('PASSWORD_REQUIRED', 'Supply the opening password with --password-stdin.');
    }
    throw new CliError('INVALID_PDF', 'Could not read the PDF or its selected pages.');
  } finally {
    await worker?.terminate();
    await task.destroy();
  }
}

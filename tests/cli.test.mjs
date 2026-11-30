import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import pdfLib from '../browser/vendor/pdf-lib.min.js';
import { qpdfFixture } from './encrypted-fixture.mjs';

const bin = fileURLToPath(new URL('../bin/parse-pdf.js', import.meta.url));
let dir;
let mixed;
let locked;
let many;

// Apply the same network restriction to the CLI and its OCR worker thread.
const offline = 'data:text/javascript,' + encodeURIComponent(`
  import net from 'node:net';
  function offline() { throw new Error('Network disabled for this test'); }
  net.Socket.prototype.connect = offline;
  globalThis.fetch = offline;
`);

function cli(args, input) {
  const result = spawnSync(process.execPath, ['--import', offline, bin, ...args], {
    cwd: dir, encoding: 'utf8', timeout: 30000, input: input ?? '',
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null, result.stderr);
  return { status: result.status, json: JSON.parse(result.stdout), stderr: result.stderr };
}

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'parse-pdf-test-'));
  const doc = await pdfLib.PDFDocument.create();
  doc.addPage([420, 140]).drawText('ZX-417', { x: 15, y: 60 });
  doc.addPage([420, 140]);
  // Generate the same scan even on runners without system fonts.
  const font = fileURLToPath(import.meta.resolve('pdfjs-dist/standard_fonts/LiberationSans-Bold.ttf'));
  assert.ok(GlobalFonts.registerFromPath(font, 'ScanFixture'));
  const canvas = createCanvas(840, 280);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, 840, 280);
  ctx.fillStyle = 'black';
  ctx.font = '64px ScanFixture';
  ctx.fillText('BLUE RIVER', 80, 155);
  assert.ok(ctx.getImageData(80, 80, 600, 90).data.some(channel => channel === 0), 'scan contains ink');
  const image = await doc.embedPng(canvas.toBuffer('image/png'));
  const scan = doc.addPage([420, 140]);
  scan.drawImage(image, { x: 0, y: 0, width: 420, height: 140 });
  const overlay = doc.addPage([420, 140]);
  overlay.drawImage(image, { x: 0, y: 0, width: 420, height: 140 });
  overlay.drawText('ID 17', { x: 16, y: 12, size: 10 });
  const bytes = await doc.save();
  mixed = join(dir, 'mixed.pdf');
  await writeFile(mixed, bytes);
  locked = join(dir, 'locked.pdf');
  await writeFile(locked, await qpdfFixture(bytes, 'sample-password'));
  const longDoc = await pdfLib.PDFDocument.create();
  for (let i = 1; i <= 100; i++) {
    longDoc.addPage().drawText(`The confirmation for this delivery is PACKAGE-${i}.`, { x: 15, y: 60 });
  }
  many = join(dir, 'many.pdf');
  await writeFile(many, await longDoc.save());
});

after(async () => { if (dir) await rm(dir, { recursive: true, force: true }); });

test('agent extracts a short code, blank page, and a real scan with original citations offline', () => {
  const { status, json, stderr } = cli(['extract', mixed, '--pages', '3,1-2,2', '--format', 'json']);
  assert.equal(status, 0, stderr);
  assert.equal(json.schemaVersion, 1);
  assert.equal(json.document, 'mixed.pdf');
  assert.equal(json.pageCount, 4);
  const [short, blank, scan] = json.pages;
  assert.equal(json.pages.length, 3);
  assert.deepEqual(short, { number: 1, source: 'embedded', text: 'ZX-417' });
  assert.equal(blank.number, 2);
  assert.equal(blank.source, 'empty');
  assert.equal(blank.text, '');
  assert.deepEqual(json.warnings, [{ page: 2, code: 'NO_TEXT_FOUND' }]);
  assert.equal(scan.number, 3);
  assert.equal(scan.source, 'ocr');
  assert.match(scan.text, /BLUE RIVER/i);
  assert.ok(scan.ocrConfidence >= 0 && scan.ocrConfidence <= 100);
});

test('sparse embedded text over a scan exposes both readings', () => {
  const { status, json } = cli(['extract', mixed, '--pages', '4']);
  assert.equal(status, 0);
  const [page] = json.pages;
  assert.equal(page.source, 'embedded+ocr');
  assert.equal(page.text, 'ID 17');
  assert.match(page.ocrText, /BLUE RIVER/i);
});

test('forced OCR on a mixed page prefers the scan and preserves the original layer', () => {
  const { status, json } = cli(['extract', mixed, '--pages', '4', '--ocr', 'force']);
  assert.equal(status, 0);
  const [page] = json.pages;
  assert.equal(page.source, 'embedded+ocr');
  assert.match(page.text, /BLUE RIVER/i);
  assert.equal(page.embeddedText, 'ID 17');
});

test('selected text pages keep their original number and avoid OCR', () => {
  const { status, json } = cli(['extract', many, '--pages', '7']);
  assert.equal(status, 0);
  assert.equal(json.pageCount, 100);
  assert.deepEqual(json.pages, [{ number: 7, source: 'embedded', text: 'The confirmation for this delivery is PACKAGE-7.' }]);
  assert.deepEqual(json.warnings, []);
});

test('disabling OCR marks a scan as lacking embedded text', () => {
  const { status, json } = cli(['extract', mixed, '--pages', '3', '--ocr', 'off']);
  assert.equal(status, 0);
  assert.deepEqual(json.pages, [{ number: 3, source: 'empty', text: '' }]);
  assert.deepEqual(json.warnings, [{ page: 3, code: 'NO_EMBEDDED_TEXT' }]);
});

test('rejects bad selections and files with a single JSON error and nonzero exit', async () => {
  const damaged = join(dir, 'damaged.pdf');
  await writeFile(damaged, 'this is not a PDF');
  for (const [args, code] of [
    [['extract', mixed, '--pages', '1,5'], 'INVALID_PAGES'],
    [['extract', mixed, '--pages', '3-2'], 'INVALID_PAGES'],
    [['extract', mixed, '--pages', 'foo'], 'INVALID_PAGES'],
    [['extract', mixed, '--format', 'foo'], 'INVALID_ARGUMENT'],
    [['extract', join(dir, 'absent.pdf')], 'FILE_ERROR'],
    [['extract', damaged], 'INVALID_PDF'],
  ]) {
    const { status, json } = cli(args);
    assert.equal(status, 1);
    assert.equal(json.error.code, code);
    assert.equal(json.pages, undefined);
  }
});

test('locked documents fail without prompting and accept a password on stdin', () => {
  const args = ['extract', locked, '--pages', '1'];
  for (const [options, input, code] of [
    [[], '', 'PASSWORD_REQUIRED'],
    [['--password-stdin'], 'wrong-secret\n', 'INCORRECT_PASSWORD'],
  ]) {
    const { status, json, stderr } = cli([...args, ...options], input);
    assert.equal(status, 1);
    assert.equal(json.error.code, code);
    assert.doesNotMatch(JSON.stringify(json) + stderr, /wrong-secret/);
  }
  const { status, json } = cli([...args, '--password-stdin'], 'sample-password\r\n');
  assert.equal(status, 0);
  assert.equal(json.pages[0].text, 'ZX-417');
});

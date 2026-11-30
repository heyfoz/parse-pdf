# parse-pdf

**Merge PDFs, preserve filled forms, extract text and images, and recognize scanned text with OCR. Use the browser app or extract page-cited JSON locally from the command line.**

[Open the app](https://heyfoz.github.io/parse-pdf/) · [Source](https://github.com/heyfoz/parse-pdf)

PDF contents and opening passwords are processed on your device. There is no
upload endpoint, account, API key, or backend service.

## What it does

- Combine multiple PDFs in the order you choose, then preview or download the result.
- Keep original page text, images, dimensions and rotation.
- Preserve standard AcroForm field values and widget appearances. Duplicate root
  field names are renamed so values from different files remain independent.
- Open encrypted PDFs locally with QPDF WebAssembly. Files that require an opening
  password prompt for it; the combined download is not password protected.
- Extract embedded text and images. OCR scanned pages and text inside images.
- Export transcripts as Word, Markdown, plain text, or a ZIP with extracted assets.

## Browser app

1. [Open parse-pdf](https://heyfoz.github.io/parse-pdf/).
2. Add your PDFs and use the arrow buttons to arrange their order.
3. Choose **Merge into PDF**, or configure OCR and choose **Extract**.
4. Download the result. All source files remain unchanged.

For a local copy, no build or dependency installation is needed:

```bash
git clone https://github.com/heyfoz/parse-pdf.git
cd parse-pdf
python3 browser/serve.py
```

This starts a standard-library static file server on localhost and opens the app.
The server serves application assets; it does not receive your document contents.
ES modules and workers require HTTP, so opening `index.html` with `file://` is not supported.

## CLI for agents

Install the versioned CLI with Node.js 22.13 or newer:

```bash
npm install --global https://github.com/heyfoz/parse-pdf/releases/download/v1.1.0/parse-pdf-web-1.1.0.tgz
parse-pdf extract invoice.pdf --pages 7-8 --format json
```

From a source checkout, run `npm ci` and use `node bin/parse-pdf.js` in place of
`parse-pdf`. Use `parse-pdf --help` to list the options. The CLI extracts page
text, including English page OCR. The browser also offers merging, image exports,
and additional OCR languages.

**Agent workflow.** Request the pages you need with `--pages 2,4-7`. Omit it to
read the entire document. Read stdout as one JSON object and check the exit code.
Cite the document name and original 1-based page number. For example, extracting
page 7 of a nine-page delivery slip might return:

```json
{"schemaVersion":1,"document":"slip.pdf","pageCount":9,"pages":[{"number":7,"source":"embedded","text":"ZX-417"}],"warnings":[]}
```

- Pages appear once in document order. `pageCount` counts the entire PDF.
- `--ocr auto` starts the English OCR worker on demand for pages with no embedded
  text or little text over graphics. `--ocr off` reads just the text layer.
  Use `--ocr force` to read the full rendered page, including figures on text-heavy pages.
- `source` is `embedded`, `ocr`, `embedded+ocr`, or `empty`. For mixed pages,
  `text` prefers embedded text in auto mode and recognized text in force mode.
  Read `ocrText` or `embeddedText` when present for a differing second reading.
  `ocrConfidence` is Tesseract's score from 0 to 100 when available.
- Empty pages have an empty string and a page-numbered warning. With OCR off,
  `NO_EMBEDDED_TEXT` means a retry with OCR may recover the page.
- Failure exits with status 1 and a JSON `error` with a `code` and `message`.
  Codes include `INVALID_ARGUMENT`, `INVALID_PAGES`, `FILE_ERROR`, `INVALID_PDF`,
  `PASSWORD_REQUIRED`, `INCORRECT_PASSWORD`, `OCR_FAILED`, and `EXTRACTION_FAILED`.
  For a locked document, supply its opening password on a pipe with
  `--password-stdin`. The command does not prompt interactively.
- Installation downloads dependencies. Extraction, rendering, and English OCR
  use local files, including the English model installed with the CLI.

## Privacy and network access

In the browser, merging uses the included pdf-lib and QPDF assets. It does not need a third-party
processing service. Extraction and OCR load PDF.js, Tesseract.js, OCR language data,
and JSZip when needed. Those providers receive normal asset requests, not the PDFs
or passwords. GitHub Pages also receives normal website requests. The app adds no
analytics or document telemetry.

Passwords are used in browser memory. The unlocking worker is terminated after
use, and the password input is cleared. Reloading the page clears the file queue
and generated result. Browser downloads remain on your computer.

## Known limits

- **Digital signatures:** signed pages keep their appearance, but the original
  signatures cannot validate a newly merged file. Keep the original signed PDFs
  for verification. The app displays a notice when it encounters a signature field.
- **XFA forms:** export a standard PDF first. Standard AcroForm fields are supported.
- **Document-level features:** bookmarks, attachments, and application-specific
  form scripts are not combined. This is a page-merging and extraction tool.
- **Large documents:** available memory and OCR speed depend on the device.
- **OCR quality:** language, scan quality and layout affect the result; review
  extracted text before relying on it.

## Development

The agent CLI and test suite use Node.js 22.13 or newer:

```bash
npm ci
npm test
```

Tests cover page ordering, dimensions, rotation, field values, duplicate field names,
font resources, widget/page references, link destinations, signed-field appearances,
malformed files, cancellation, encrypted inputs and incorrect-password retries.
CLI tests run the executable with synthetic text, scans, blank pages, and encrypted
PDFs. They check citations, OCR, page filtering, and error handling with network
access disabled in the extraction process.

The browser code is in `browser/`. `merge.js` coordinates merging, `copy-pages.js`
preserves form structure, and `qpdf-worker.js` unlocks encrypted input in a dedicated
worker. `app.js` handles the interface and extraction pipeline.

## GitHub Pages deployment

The [Pages workflow](.github/workflows/pages.yml) runs tests before deploying the
contents of `browser/`. Enable GitHub Pages with **GitHub Actions** as its source.
All local assets use relative paths, including the WASM worker, so deployment works
under a repository subpath. No build server or application backend stays running.

## License

The application's own source is [MIT licensed](LICENSE). Bundled and downloaded
libraries retain their upstream licenses; see [third-party notices](THIRD_PARTY_NOTICES.md).

Built by [Forrest Moulin](https://forrestmoulin.com).

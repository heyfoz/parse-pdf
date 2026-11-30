#!/usr/bin/env node
import { parseArgs } from 'node:util';
import pkg from '../package.json' with { type: 'json' };
import { CliError, extract } from '../cli/extract.js';

const help = `Usage: parse-pdf extract <file.pdf> [options]

  --pages 2,4-7      Extract original 1-based pages (default: all).
  --ocr auto|off|force
                     Auto recognizes scans and sparse text over graphics (default).
  --format json      Emit one JSON result on stdout (default).
  --password-stdin   Read the opening password from piped stdin.
  --help             Show this help.
  --version          Print the installed version.

A failure writes a JSON error to stdout and exits nonzero.
`;

// Reserve stdout for the protocol, including when PDF.js emits diagnostics.
console.log = console.error;
console.info = console.error;

async function run(args) {
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, options: {
      pages: { type: 'string' }, format: { type: 'string', default: 'json' },
      ocr: { type: 'string', default: 'auto' }, 'password-stdin': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' }, version: { type: 'boolean' },
    } });
  } catch (error) {
    throw new CliError('INVALID_ARGUMENT', error.message);
  }
  const { values, positionals } = parsed;
  if (values.version) return process.stdout.write(pkg.version + '\n');
  if (values.help) return process.stdout.write(help);
  if (positionals.length !== 2 || positionals[0] !== 'extract') {
    throw new CliError('INVALID_ARGUMENT', 'Expected extract <file.pdf>. See --help.');
  }
  if (values.format !== 'json' || !['off', 'auto', 'force'].includes(values.ocr)) {
    throw new CliError('INVALID_ARGUMENT', 'Use --format json and --ocr auto, off, or force.');
  }
  let password;
  if (values['password-stdin']) {
    if (process.stdin.isTTY) throw new CliError('INVALID_ARGUMENT', 'Pipe the opening password on stdin.');
    process.stdin.setEncoding('utf8');
    password = '';
    for await (const chunk of process.stdin) password += chunk;
    password = password.replace(/\r?\n$/, '');
  }
  const result = await extract(positionals[1], { pages: values.pages, ocr: values.ocr, password });
  process.stdout.write(JSON.stringify(result) + '\n');
}

try {
  await run(process.argv.slice(2));
} catch (error) {
  const code = error instanceof CliError ? error.code : 'EXTRACTION_FAILED';
  const message = error instanceof CliError ? error.message : 'Unable to run the extraction engine.';
  process.stdout.write(JSON.stringify({ schemaVersion: 1, error: { code, message } }) + '\n');
  process.exitCode = 1;
}

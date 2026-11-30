import assert from 'node:assert/strict';
import createQpdf from '../browser/vendor/qpdf/qpdf.js';

export async function qpdfFixture(bytes, password) {
  const module = await createQpdf({noInitialRun: true, noFSInit: true});
  module.FS.init(() => null, () => {}, () => {});
  module.FS.writeFile('/input.pdf', bytes);
  try {
    const status = module.callMain(['/input.pdf', '--encrypt', password, 'test-owner', '256', '--', '/output.pdf']);
    assert.equal(status, 0);
    return module.FS.readFile('/output.pdf').slice();
  } finally {
    for (const name of ['/input.pdf', '/output.pdf']) {
      try { module.FS.unlink(name); } catch { /* no output on failure */ }
    }
    process.exitCode = 0;
  }
}

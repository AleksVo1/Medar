'use strict';
const {readFileSync,statSync,writeFileSync} = require('node:fs');
const {fromPreview} = require('../server/medar-prom-staging');
const [preview,output,...extra] = process.argv.slice(2);
if (!preview || !output || extra.length) {
  console.error('Usage: node scripts/prepare-prom-staging.cjs <redacted-preview.json> <private-output.json>');
  process.exitCode=1;
} else {
  try {
    const stat = statSync(preview);
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw new Error('size');
    const payload = fromPreview(JSON.parse(readFileSync(preview,'utf8')));
    writeFileSync(output,JSON.stringify(payload),{mode:0o600,flag:'wx'});
    console.log(JSON.stringify({state:'draft',productCount:payload.products.length,categoryCount:payload.categories.length}));
  } catch {
    console.error('Invalid preview, size limit, or private output already exists.');
    process.exitCode=1;
  }
}

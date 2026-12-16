/* 在真实 Chromium 内核（Edge）中验证浏览器端压缩引擎 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { chromium } = require('playwright-core');
const { PDFDocument, PDFName, PDFRawStream, PDFRef, PDFArray } = require('pdf-lib');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ROOT = path.resolve(__dirname, '..');

async function textOfPdf(buf) {
  const doc = await PDFDocument.load(buf);
  const page = doc.getPage(0);
  const contents = page.node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray() : [contents];
  let raw = Buffer.alloc(0);
  for (const s of streams) {
    let obj = s;
    while (obj instanceof PDFRef) obj = doc.context.lookup(obj);
    if (!obj || typeof obj.getContents !== 'function') continue;
    let bytes = Buffer.from(obj.getContents());
    const filter = obj.dict.lookup(PDFName.of('Filter'));
    if (filter && filter.asString && filter.asString().replace(/^\//, '') === 'FlateDecode') {
      try { bytes = zlib.inflateSync(bytes); } catch (e) {}
    }
    raw = Buffer.concat([raw, bytes]);
  }
  const contentText = raw.toString('latin1');
  let decoded = contentText;
  const hexMatch = contentText.match(/<([0-9A-Fa-f]{8,})>\s*Tj/);
  if (hexMatch) {
    let ascii = '';
    const h = hexMatch[1];
    for (let i = 0; i + 1 < h.length; i += 2) ascii += String.fromCharCode(parseInt(h.slice(i, i + 2), 16));
    decoded += ascii;
  }
  return { pageCount: doc.getPageCount(), hasTextLayer: decoded.includes('Searchable text layer') };
}

(async () => {
  const input = fs.readFileSync(path.join(ROOT, 'tools/test-sample.pdf'));
  const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--no-sandbox', '--disable-gpu'] });
  const page = await browser.newPage();
  await page.goto('about:blank');
  await page.addScriptTag({ path: path.join(ROOT, 'vendor/pdf-lib.min.js') });
  await page.addScriptTag({ path: path.join(ROOT, 'src/compressor.js') });

  const result = await page.evaluate(async (b64) => {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const out = await window.PDFCompressor.compressPDF(bytes, { preset: 'balanced' });
    let s = '';
    const u8 = out.data;
    for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192));
    return { stats: out.stats, b64: btoa(s) };
  }, input.toString('base64'));

  await browser.close();

  const output = Buffer.from(result.b64, 'base64');
  const verify = await textOfPdf(output);
  const ratio = (1 - output.length / input.length) * 100;

  console.log('--- stats ---');
  console.log(JSON.stringify(result.stats, null, 2));
  console.log('--- verify ---');
  console.log(JSON.stringify(verify));
  console.log('input:', input.length, 'output:', output.length, 'reduced:', ratio.toFixed(1) + '%');
  fs.writeFileSync(path.join(ROOT, 'tools/test-output.pdf'), output);

  if (result.stats.imagesReplaced < 1) throw new Error('没有图像被成功压缩');
  if (verify.pageCount !== 3) throw new Error('页数不一致');
  if (!verify.hasTextLayer) throw new Error('文字层丢失');
  if (ratio <= 20) throw new Error('压缩率不足 20%');
  console.log('PASS');
})().catch(e => { console.error('FAIL:', e.message); process.exit(1); });

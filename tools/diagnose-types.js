/* 诊断 v2：构造 DCT / Flate / 原生文字 / 混合 / 大文字型 PDF，验证新引擎各路径 */
const fs = require('fs');
const path = require('path');
const jpeg = require('jpeg-js');
const zlib = require('zlib');
const { chromium } = require('playwright-core');
const { PDFDocument, StandardFonts, PDFName, PDFRawStream, PDFRef } = require('pdf-lib');

const ROOT = path.resolve(__dirname, '..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

function jpegData(w, h, seed) {
  const data = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, n = (x * 7 + y * 13 + seed) % 251;
    data[i] = Math.min(255, (x * 255 / w + n * .3) | 0);
    data[i + 1] = Math.min(255, (y * 255 / h + n * .4) | 0);
    data[i + 2] = n; data[i + 3] = 255;
  }
  return jpeg.encode({ data, width: w, height: h }, 92).data;
}

function flateImageData(w, h, seed) {
  // 平滑图像（模拟真实扫描/截图），而非高频随机噪声
  const rgb = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 3;
    rgb[i] = Math.min(255, (x / w * 255 + seed) % 256);
    rgb[i + 1] = Math.min(255, (y / h * 255 + seed) % 256);
    rgb[i + 2] = 160;
  }
  return zlib.deflateSync(rgb);
}

(async () => {
  const jpg = jpegData(2200, 3000, 5);
  const flate = flateImageData(1400, 1900, 9);
  const samples = {};

  // A: 图片型 JPEG
  {
    const doc = await PDFDocument.create();
    const img = await doc.embedJpg(jpg);
    for (let i = 0; i < 2; i++) {
      const p = doc.addPage([595, 842]);
      p.drawImage(img, { x: 0, y: 0, width: 595, height: 842 });
    }
    samples['A_图片型JPEG'] = Buffer.from(await doc.save());
  }

  // B: 原生文字 PDF（小）
  {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (let i = 0; i < 8; i++) {
      const p = doc.addPage([595, 842]);
      for (let j = 0; j < 45; j++) p.drawText(`Native text page ${i + 1} line ${j + 1} the quick brown fox 0123456789`, { x: 40, y: 800 - j * 17, size: 10, font });
    }
    samples['B_原生文字小'] = Buffer.from(await doc.save());
  }

  // B2: 大体积文字型（模拟 100KB+ 原生 PDF，触发渲染兜底）
  {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (let i = 0; i < 60; i++) {
      const p = doc.addPage([595, 842]);
      for (let j = 0; j < 60; j++) p.drawText(`Dense native text page ${i + 1} line ${j + 1} ABCDEFGHIJKLMNOPQRSTUVWXYZ 0123456789 the quick brown fox jumps over`, { x: 30, y: 810 - j * 13, size: 9, font });
    }
    samples['B2_原生文字大'] = Buffer.from(await doc.save());
  }

  // C: FlateDecode 原始像素图像（不带 predictor）
  {
    const doc = await PDFDocument.create();
    const dict = doc.context.obj({
      Type: 'XObject', Subtype: 'Image', Width: 1400, Height: 1900,
      ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'FlateDecode'
    });
    const stream = PDFRawStream.of(dict, flate);
    const ref = doc.context.register(stream);
    for (let i = 0; i < 2; i++) {
      const p = doc.addPage([595, 842]);
      p.node.setXObject(PDFName.of('Im0'), ref);
      const content = doc.context.formXObject([]);
      // 直接写内容流
      p.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream('q 595 0 0 842 0 0 cm /Im0 Do Q')));
    }
    samples['C_Flate图像'] = Buffer.from(await doc.save());
  }

  // D: 图文混合
  {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const img = await doc.embedJpg(jpg);
    for (let i = 0; i < 3; i++) {
      const p = doc.addPage([595, 842]);
      p.drawImage(img, { x: 0, y: 0, width: 595, height: 500 });
      for (let j = 0; j < 10; j++) p.drawText(`Mixed ${i}-${j}`, { x: 40, y: 450 - j * 18, size: 11, font });
    }
    samples['D_图文混合'] = Buffer.from(await doc.save());
  }

  const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--no-sandbox'] });
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on('console', m => { if (m.type() === 'error') console.log('  [浏览器错误]', m.text().slice(0, 150)); });
  await page.goto('http://127.0.0.1:8765/', { waitUntil: 'domcontentloaded' });

  console.log('新引擎对各类 PDF 的处理结果：');
  for (const [name, buf] of Object.entries(samples)) {
    fs.writeFileSync(path.join(ROOT, 'tools', 'diag-' + name + '.pdf'), buf);
    const result = await page.evaluate(async (b64) => {
      const bin = atob(b64); const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const out = await window.PDFCompressor.compressPDF(bytes, { preset: 'balanced' });
      let s = ''; const u8 = out.data;
      for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192));
      return { stats: out.stats, b64: btoa(s) };
    }, buf.toString('base64'));
    const outBuf = Buffer.from(result.b64, 'base64');
    const cut = (1 - outBuf.length / buf.length) * 100;
    console.log(`  ${name}: ${(buf.length / 1024).toFixed(0)}KB -> ${(outBuf.length / 1024).toFixed(0)}KB (${cut.toFixed(1)}%↓) mode=${result.stats.mode} imgFound=${result.stats.imagesFound} replaced=${result.stats.imagesReplaced}${result.stats.rasterError ? ' rasterErr=' + result.stats.rasterError : ''}`);
    fs.writeFileSync(path.join(ROOT, 'tools', 'diag-' + name + '-out.pdf'), outBuf);
    // 验证输出 PDF 可加载且页数正常
    try { const d = await PDFDocument.load(outBuf); console.log(`    输出页数: ${d.getPageCount()}`); }
    catch (e) { console.log('    [错误] 输出 PDF 无法加载:', e.message); }
  }
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });

/* 端到端验证：界面上传 -> 压缩 -> 下载 -> 断网重载 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');
const { PDFDocument } = require('pdf-lib');

const ROOT = path.resolve(__dirname, '..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL = 'http://127.0.0.1:8765/index.html';

process.on('unhandledRejection', function (e) {
  if (e && (e.name === 'TargetClosedError' || /Target page.*closed/.test(String(e)))) return;
  console.error('unhandledRejection:', e);
});

(async () => {
  const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));

  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.evaluate(() => navigator.serviceWorker && navigator.serviceWorker.ready.catch(() => {}));

  await page.setInputFiles('#fileInput', path.join(ROOT, 'tools/test-sample.pdf'));
  await page.locator('.status.done').first().waitFor({ timeout: 90000 });
  const summary = await page.locator('.item .sizes').first().innerText();
  console.log('UI result:', summary.replace(/\n/g, ' | '));

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('.item button').first().click()
  ]);
  const out = path.join(ROOT, 'tools/ui-output.pdf');
  await download.saveAs(out);
  console.log('download:', download.suggestedFilename(), fs.statSync(out).size, 'bytes');

  const doc = await PDFDocument.load(fs.readFileSync(out));
  console.log('downloaded PDF pages:', doc.getPageCount());
  if (doc.getPageCount() !== 3) throw new Error('下载文件页数异常');

  await page.screenshot({ path: path.join(ROOT, 'tools/ui-screenshot.png'), fullPage: true });

  // 断网后重载：Service Worker 应命中缓存
  await ctx.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  const title = await page.title();
  const hasDrop = await page.locator('#drop').isVisible();
  console.log('offline reload:', title, 'drop visible:', hasDrop);

  await browser.close().catch(function () {});
  if (errors.length) { console.error('page errors:', errors); throw new Error('页面脚本报错'); }
  if (!hasDrop) throw new Error('离线重载后界面不可用');
  console.log('UI PASS');
})().catch(e => { console.error('UI FAIL:', e.message); process.exit(1); });

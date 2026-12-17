/* 生成 README 用的界面截图：初始态 + 含处理结果的完整态 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL = 'http://127.0.0.1:8767/index.html';
const OUT = path.join(ROOT, 'docs');
const SAMPLE = 'C:/Users/Administrator/WorkBuddy/2026-12-16-13-54-16/pdf-compress-offline/tools/diag-D_图文混合.pdf';
const SAMPLE2 = 'C:/Users/Administrator/WorkBuddy/2026-12-16-13-54-16/pdf-compress-offline/tools/diag-B2_原生文字大.pdf';

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ['--no-sandbox'] });
  const ctx = await browser.newContext({ viewport: { width: 1120, height: 900 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();

  await page.goto(URL, { waitUntil: 'networkidle' });
  // 关掉 service worker 干扰，确保截到稳定态
  await page.evaluate(() => document.fonts.ready);

  // ① 初始态
  await page.screenshot({ path: path.join(OUT, 'ui-empty.png'), fullPage: true });
  console.log('saved: docs/ui-empty.png');

  // ② 加两个文件，等压缩完成，截完整态
  await page.setInputFiles('#fileInput', [SAMPLE, SAMPLE2]);
  await page.locator('.status.done').nth(1).waitFor({ timeout: 120000 });
  // 让进度条与文案都渲染稳定
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(OUT, 'ui-results.png'), fullPage: true });
  console.log('saved: docs/ui-results.png');
  console.log('queue text:', (await page.locator('#queue').innerText()).replace(/\n/g, ' | ').slice(0, 400));

  await ctx.close();
  await browser.close();
})().catch(e => { console.error('CAPTURE FAILED:', e.message); process.exit(1); });

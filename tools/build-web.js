/* 生成三端共用的 dist 发布目录（纯静态，无任何网络依赖） */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const FILES = ['index.html', 'manifest.webmanifest', 'sw.js', 'icon.svg'];
const DIRS = ['src', 'vendor'];

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });
FILES.forEach(f => fs.copyFileSync(path.join(ROOT, f), path.join(DIST, f)));
DIRS.forEach(d => fs.cpSync(path.join(ROOT, d), path.join(DIST, d), { recursive: true }));

// 额外运行时：Capacitor（安卓原生保存）、pdf.js（页面渲染兜底）
const EXTRA = [
  ['@capacitor/core/dist/capacitor.js', 'vendor/capacitor.js'],
  ['pdfjs-dist/build/pdf.min.js', 'vendor/pdf.min.js'],
  ['pdfjs-dist/build/pdf.worker.min.js', 'vendor/pdf.worker.min.js']
];
EXTRA.forEach(([src, dst]) => {
  const p = path.join(ROOT, 'node_modules', src);
  if (fs.existsSync(p)) fs.copyFileSync(p, path.join(DIST, dst));
});

const size = fs.readdirSync(DIST, { withFileTypes: true })
  .reduce((n, e) => n + fs.statSync(path.join(DIST, e.name)).size, 0);
console.log('dist ready:', DIST, `(${size} bytes top-level)`);

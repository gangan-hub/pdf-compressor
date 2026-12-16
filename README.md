# PDF 压缩工坊（源码仓库）

一套代码交付 **网页 PWA / Windows 桌面 / 安卓** 三端的本地 PDF 压缩工具。文件全程留在设备内，不上传、不联网。

## 这个仓库和桌面版有什么区别？

| | 本 Git 工程（源码） | 桌面版 exe |
| --- | --- | --- |
| 形态 | 源代码 + 构建脚本，约 3 MB | 打包好的可执行程序，约 110 MB |
| 使用门槛 | 需要 Node.js 环境（`npm install`）；网页版也可直接双击 `index.html` 用 | 双击即用，无需任何环境 |
| 可否修改 | 可改代码、加功能、二次开发 | 不可改，固定功能 |
| 可否版本管理 | 可 `git commit/push`，多人协作、回溯历史 | 二进制文件，不适合 Git 管理 |
| 部署方式 | `npm run serve` 起服务后安装为 PWA；或构建三端 | 拷贝 exe 到电脑即可 |
| 适用对象 | 开发者、需要定制/集成/CI 的场景 | 终端用户，拿到就能用 |

简单说：**桌面版是"成品"，这个仓库是"能复现成品的图纸"**。两者功能同源，改了这个仓库的代码，重新构建才能让桌面版更新。

## 快速开始

### 网页版（无需构建）

直接双击 `index.html` 即可使用（完全离线）。

或起本地服务以便安装到桌面/主屏：

```bash
npm install
npm run serve          # http://127.0.0.1:8765
```

### Windows 桌面版

```bash
npm install
npm run desktop        # 开发模式启动窗口
npm run dist:win       # 打包安装包，输出到 release/
```

网络受限（无法访问 GitHub）时用国内镜像：

```bash
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ \
ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/ \
npm run dist:win
```

### 安卓版

```bash
npm install
npm run android:add    # 首次生成 android/ 工程
npm run android:sync   # 后续同步网页资源改动
```

用 Android Studio 打开 `android/`，配置 Android SDK 后编译 APK。安卓端压缩结果通过 Capacitor 文件插件保存到「文档」目录并调起系统分享。

## 压缩能力

三条路径自动选择：

1. **JPEG 图像（DCTDecode）** — Canvas 重采样重编码，保留文字层
2. **原始像素图像（FlateDecode）** — 解码后重编码，保留文字层
3. **页面渲染兜底** — 上述收益不足或勾选「深度优化」时，用 pdf.js 把页面渲染成图片重建，覆盖 JPX/CCITT/纯矢量页；仅当确实变小时采用

| 档位 | 最长边 | JPEG 质量 | 适用场景 |
| --- | --- | --- | --- |
| 保持清晰 | 3000 px | 0.86 | 正式文档、文字为主 |
| 智能均衡（推荐） | 2100 px | 0.74 | 大多数场景 |
| 极限压缩 | 1400 px | 0.58 | 扫描件、拍照生成的大图 PDF |

## 验证结果

```
图片型 JPEG   4785KB →  828KB (82.7%↓)  保文字层
Flate 图像     158KB →   32KB (79.8%↓)  保文字层
图文混合      4786KB →  829KB (82.7%↓)  保文字层
JPEG 混合样   8.28MB → 1.56MB (81.1%↓)  文字层完整、页数不变
纯文字 PDF     91KB →    91KB (  0%↓)  转图片反而涨到 247KB，智能放弃
断网重载后界面与功能正常（Service Worker 缓存命中）
```

复现命令：

```bash
node tools/diagnose-types.js   # 全类型压缩诊断
node tools/test-compress.js    # 核心引擎验证
node tools/test-ui.js          # 上传→压缩→下载→断网全流程
```

`test-ui.js` 依赖本机 Edge 浏览器（路径写死在脚本中，按需修改）与 `npm run serve` 正在运行。

## 目录结构

```
index.html              应用主界面（可直接双击运行）
src/compressor.js       压缩引擎：三类图像识别、解码、重编码、页面渲染兜底
src/app.js              界面交互、批量队列、下载
vendor/                 本地化依赖（pdf-lib / pdf.js / capacitor），无 CDN
manifest.webmanifest    PWA 配置
sw.js                   离线缓存
electron/main.js        Windows 桌面壳
capacitor.config.json   安卓壳配置
release/*.exe           Windows 安装包与便携版（Git LFS 管理，v2 引擎）
tools/                  构建脚本与端到端测试
```

## 下载 Windows exe（Git LFS）

`release/` 下两个 exe 超过 GitHub 100MB 单文件限制，用 **Git LFS** 存储。仓库里只有小指针文件，直接网页下载会得到一个 134 字节的文本。正确获取方式：

```bash
git lfs install
git clone https://github.com/gangan-hub/pdf-compressor.git
cd pdf-compressor          # clone 时 LFS 会自动拉取真实 exe（约 235MB）
```

若 clone 后 exe 仍是 134 字节指针，手动补拉：`git lfs pull`。这两个 exe 已内置 v2 引擎（支持 JPEG / FlateDecode / 页面渲染兜底），双击即用。

## 已知限制

- 加密 PDF 需先解密；pdf-lib 不支持直接处理加密文档
- 1/2/4/16 bit 图像、Indexed 色彩空间走页面渲染兜底（文字会转图片）
- 纯文字/矢量 PDF 本身已高度压缩，保文字层时体积下降有限；勾选「深度优化」会尝试转图片，但仅在确实变小时采用
- 本仓库不含 node_modules、dist、release、APK 等产物，按需用 npm scripts 生成

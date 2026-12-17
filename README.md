# PDF 压缩工坊

一个**完全离线、本地处理**的 PDF 压缩工具。文件始终留在你的设备里，不上传、不联网、不经过任何服务器。一套代码同时交付 **网页 PWA / Windows 桌面 / 安卓** 三个版本。

---

## 项目描述

### 解决什么问题

扫描件、拍照生成的 PDF 动辄几十 MB，发邮件、传微信、上传系统都很麻烦。市面上多数在线压缩工具要把文件上传到服务器——隐私 documents 有外泄风险，没网时还用不了。

本项目把压缩引擎完整搬到本地：浏览器内用 JavaScript 解码 PDF、处理内嵌图像、重新打包输出。整个过程在网络断开的情况下也能完成，敏感文件不出设备。

### 核心能力

- **全类型覆盖**：不只处理 JPEG，还支持 FlateDecode 原始像素图像，以及 JPX/CCITT/纯矢量页的页面渲染兜底——图片型扫描件、原生文字 PDF、图文混合文档都能压缩
- **保文字层**：优先只替换内嵌图像，文字层、矢量图形、书签、超链接原样保留，压缩后仍可选中/搜索
- **智能取舍**：若某种处理让文件反而变大，自动放弃该路径，绝不"越压越大"
- **批量处理**：一次拖入多个 PDF，排队压缩，逐个或打包下载
- **三端同源**：网页、桌面、安卓共用同一套压缩引擎，功能一致

### 压缩原理（三条路径自动选择）

1. **JPEG 图像（DCTDecode）** — Canvas 重采样重编码，保留文字层，收益最高
2. **原始像素图像（FlateDecode）** — 解码后重编码，保留文字层
3. **页面渲染兜底** — 上述收益不足、图像为 JPX/CCITT/Indexed，或勾选「深度优化」时，用 pdf.js 把页面渲染成图片重建；仅当确实变小时采用

| 档位 | 最长边 | JPEG 质量 | 适用场景 |
| --- | --- | --- | --- |
| 保持清晰 | 3000 px | 0.86 | 正式文档、文字为主 |
| 智能均衡（推荐） | 2100 px | 0.74 | 大多数场景 |
| 极限压缩 | 1400 px | 0.58 | 扫描件、拍照生成的大图 PDF |

### 技术栈

| 层 | 技术 | 作用 |
| --- | --- | --- |
| 核心引擎 | pdf-lib + pdf.js | PDF 解析、对象替换、页面渲染 |
| 图像处理 | Canvas API | 图像降采样与 JPEG 重编码 |
| 网页端 | 原生 HTML/CSS/JS + Service Worker | PWA，可安装、离线可用 |
| Windows 端 | Electron + electron-builder | 桌面壳，打包为安装包/便携版 |
| 安卓端 | Capacitor + Filesystem/Share 插件 | WebView 壳，原生保存与系统分享 |

无 CDN 依赖：`vendor/` 里放的是本地化的 pdf-lib、pdf.js、worker 与 Capacitor 运行时，断网也能加载。

---

## 界面说明

打开后从上到下分为四块，响应式布局，手机和电脑都能用。

### 界面实拍

**初始状态**（未添加文件）：

![PDF 压缩工坊初始界面](docs/ui-empty.png)

**压缩完成后**（队列展示压缩率、处理模式、下载按钮）：

![PDF 压缩工坊压缩结果界面](docs/ui-results.png)

截图说明：上图为真实运行界面。队列里第一个文件 4.67 MB → 829.4 KB（↓83%，保文字层，替换 1/1 张图像）；第二个是纯文字 PDF，转图反而变大，引擎智能放弃，体积保持不变。

### ① 顶部标题栏

- **PDF 图标 + 标题 + 副标题**：标明"本地离线处理 · 文件不会上传到任何服务器"
- **「● 离线可用」绿色徽章**：Service Worker 就绪后显示，表示即使断网也能运行（窄屏自动隐藏）

### ② 压缩强度卡片

- **三档强度按钮**：点选切换，选中项高亮（紫色边框 + 浅紫底）
  - `保持清晰`：轻微压缩，画质优先
  - `智能均衡`：默认推荐，体积画质兼顾
  - `极限压缩`：体积优先，适合扫描件
- **「深度优化」复选框**：勾选后强制走页面渲染路径，体积可能更小但文字会变成图片不可选中；引擎仅在确实变小时才采用，否则自动回退

### ③ 文件上传卡片

- **拖拽区**：把 PDF 拖进来即可添加，或点击打开文件选择器；支持一次选多个
- **清空列表**：清空队列（处理中不可点）
- **继续添加**：追加文件，不清空已有队列
- **下载全部**：所有文件压缩完成后可点，批量下载结果

### ④ 处理队列卡片

每个文件一行，按添加顺序排队处理，状态实时刷新：

| 状态 | 显示 | 附带信息 | 可用操作 |
| --- | --- | --- | --- |
| 排队中 / 读取中 | 灰色文字 | 原始大小 | — |
| 压缩中 | 紫色 `压缩中 N%` | 进度条实时增长 | — |
| ✓ 完成 | 绿色 | 原始大小（划线）→ 压缩后大小、`↓N%`、处理模式、替换图像数、所用档位 | 下载压缩版 |
| 失败 | 红色 | 错误原因 | 重试 |

- **处理模式**：`保文字层`（图像替换）或 `页面重建（文字转图片）`（渲染兜底）
- 空队列时显示提示"还没有文件，先添加几个 PDF 试试"

### 页脚

```
完全离线运行，可安装到桌面或手机主屏 · 支持带文字层的 PDF（压缩后仍可选中/搜索）
已加密的 PDF 需要先解密再处理
```

---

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

打包产出两个文件：

| 文件 | 类型 | 说明 |
| --- | --- | --- |
| `PDF压缩工坊 1.0.0.exe` | 便携版 | 双击即用，不写注册表，可放 U 盘 |
| `PDF压缩工坊 Setup 1.0.0.exe` | 安装包 | 安装向导，可选目录、建桌面快捷方式、正常卸载 |

### 安卓版

```bash
npm install
npm run android:add    # 首次生成 android/ 工程
npm run android:sync   # 后续同步网页资源改动
```

用 Android Studio 打开 `android/`，配置 Android SDK 后编译 APK。安卓端压缩结果通过 Capacitor 文件插件保存到「文档」目录并调起系统分享。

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
src/app.js              界面交互、批量队列、进度显示、下载
vendor/                 本地化依赖（pdf-lib / pdf.js / capacitor），无 CDN
manifest.webmanifest    PWA 配置
sw.js                   离线缓存
icon.svg                应用图标
electron/main.js        Windows 桌面壳
capacitor.config.json   安卓壳配置
android/                Capacitor 安卓工程
release/*.exe           Windows 安装包与便携版（Git LFS 管理，v2 引擎）
tools/                  构建脚本与端到端测试
docs/ui-*.png           README 中的界面实拍截图
README.md               本文档
```

界面截图可用 `node tools/capture-screenshots.js` 重新生成（需先 `npm run serve` 起服务，脚本依赖本机 Edge）。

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
- 本仓库不含 node_modules、dist、APK 等产物，按需用 npm scripts 生成；`release/*.exe` 通过 Git LFS 单独管理

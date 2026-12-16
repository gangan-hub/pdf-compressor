"""用本地 Electron 运行时组装免安装 Windows 便携版（无需 NSIS 下载）"""
import json
import os
import shutil
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ZIP = os.path.join(ROOT, "tools", "electron.zip")
OUT = os.path.join(ROOT, "release", "portable")
APP = os.path.join(OUT, "resources", "app")

if not os.path.exists(ZIP):
    raise SystemExit("缺少 tools/electron.zip，请先下载 Electron 运行时")

if os.path.exists(OUT):
    shutil.rmtree(OUT)
os.makedirs(OUT)

with zipfile.ZipFile(ZIP) as z:
    bad = z.testzip()
    if bad:
        raise SystemExit("Electron 压缩包损坏：" + bad)
    z.extractall(OUT)

os.makedirs(os.path.join(APP, "electron"), exist_ok=True)
shutil.copytree(os.path.join(ROOT, "dist"), os.path.join(APP, "dist"))
shutil.copy(os.path.join(ROOT, "electron", "main.js"), os.path.join(APP, "electron", "main.js"))
with open(os.path.join(APP, "package.json"), "w", encoding="utf-8") as f:
    json.dump({"name": "pdf-compress-workshop", "version": "1.0.0", "main": "electron/main.js"},
              f, ensure_ascii=False, indent=2)

electron_exe = os.path.join(OUT, "electron.exe")
if os.path.exists(electron_exe):
    os.rename(electron_exe, os.path.join(OUT, "PDF压缩工坊.exe"))

default_app = os.path.join(OUT, "resources", "default_app.asar")
if os.path.exists(default_app):
    os.remove(default_app)

print("portable ready:", OUT)
print("exe:", os.path.join(OUT, "PDF压缩工坊.exe"))

/* Electron 主进程：加载本地 dist，禁用外部导航，所有处理留在本地 */
const { app, BrowserWindow } = require('electron');
const path = require('path');

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 840,
    minWidth: 760,
    minHeight: 620,
    title: 'PDF 压缩工坊',
    backgroundColor: '#f5f7fb',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true
    }
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));

  // 不允许打开外部页面
  mainWindow.webContents.setWindowOpenHandler(function () { return { action: 'deny' }; });
  mainWindow.webContents.on('will-navigate', function (event, url) {
    if (!url.startsWith('file://')) event.preventDefault();
  });
}

app.whenReady().then(createWindow);
app.on('window-all-closed', function () { app.quit(); });
app.on('activate', function () {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

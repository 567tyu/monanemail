/**
 * monanemail 桌面版主进程
 * - 自动启动内置 Python 后端（若本机有 Python），否则尝试连接远程服务器
 * - 提供本地/远程服务器切换
 * - 系统托盘、单实例、离线提示
 */
const { app, BrowserWindow, Menu, Tray, dialog, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');

const isMac = process.platform === 'darwin';
let mainWindow = null;
let tray = null;
let backendProc = null;
let serverPort = 3000;
let remoteUrl = null; // 远程服务器地址（可选）

const USER_DATA = app.getPath('userData');
const CFG_PATH = path.join(USER_DATA, 'config.json');

function loadCfg() {
  try { return JSON.parse(fs.readFileSync(CFG_PATH, 'utf8')); } catch { return {}; }
}
function saveCfg(c) {
  try { fs.mkdirSync(USER_DATA, { recursive: true }); fs.writeFileSync(CFG_PATH, JSON.stringify(c, null, 2)); } catch {}
}

function resourcePath(rel) {
  // 开发态从项目根，打包态从 resources
  const base = app.isPackaged ? path.join(process.resourcesPath, 'app') : __dirname;
  return path.join(base, rel);
}

/** 找一个可用的 Python 解释器 */
function findPython() {
  const candidates = ['python3', 'python', 'py'];
  for (const c of candidates) {
    try {
      const r = require('child_process').spawnSync(c, ['--version'], { encoding: 'utf8', timeout: 3000 });
      if (r.status === 0) return c;
    } catch {}
  }
  return null;
}

/** 启动内置后端：优先用打包进去的 Python 环境，否则用系统 Python */
function startBackend() {
  const cfg = loadCfg();
  if (cfg.remoteUrl) { remoteUrl = cfg.remoteUrl; return; }

  const py = findPython();
  if (!py) { return; } // 没有 Python，回退到远程/网页提示

  const serverPy = resourcePath(path.join('backend', 'server.py'));
  if (!fs.existsSync(serverPy)) return;

  const env = Object.assign({}, process.env, {
    FORCE_LIGHT: '1',
    PORT: String(serverPort),
    PYTHONUNBUFFERED: '1',
  });

  // 依赖自举：首次启动检查 fastapi/uvicorn/httpx，缺则自动安装（国内镜像优先）
  const check = require('child_process').spawnSync(py,
    ['-c', 'import fastapi,uvicorn,httpx'], { encoding: 'utf8', timeout: 8000 });
  if (check.status !== 0) {
    try {
      require('child_process').execFileSync(py,
        ['-m', 'pip', 'install', '-q', 'fastapi', 'uvicorn', 'httpx',
         '-i', 'https://pypi.tuna.tsinghua.edu.cn/simple'],
        { env, timeout: 180000, stdio: 'ignore' });
    } catch (e) {
      try {
        require('child_process').execFileSync(py,
          ['-m', 'pip', 'install', '-q', 'fastapi', 'uvicorn', 'httpx'],
          { env, timeout: 180000, stdio: 'ignore' });
      } catch (e2) {}
    }
  }

  backendProc = spawn(py, [serverPy, '--port', String(serverPort), '--no-browser'], {
    cwd: resourcePath('backend'),
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  backendProc.stdout.on('data', () => {});
  backendProc.stderr.on('data', () => {});
}

function appUrl() {
  if (remoteUrl) return remoteUrl.replace(/\/$/, '');
  return `http://127.0.0.1:${serverPort}`;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200, height: 820, minWidth: 860, minHeight: 600,
    title: 'monanemail · 无限临时邮箱',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      spellcheck: false,
    },
    show: false,
  });
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.loadURL(appUrl());

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('close', (e) => {
    if (!app.isQuitting) { e.preventDefault(); mainWindow.hide(); }
  });
}

function buildMenu() {
  const tpl = [
    ...(isMac ? [{ label: app.name, submenu: [
      { label: '关于', role: 'about' }, { type: 'separator' },
      { label: '退出', click: quitApp },
    ] }] : []),
    { label: '服务器', submenu: [
      { label: '使用本机内置服务', click: () => switchServer(null) },
      { label: '连接远程服务器…', click: askRemote },
      { type: 'separator' },
      { label: '重新加载', accelerator: 'CmdOrCtrl+R', click: () => mainWindow && mainWindow.reload() },
    ] },
    { label: '视图', submenu: [
      { label: '放大', accelerator: 'CmdOrCtrl+Plus', click: zoom(1) },
      { label: '缩小', accelerator: 'CmdOrCtrl+-', click: zoom(-1) },
      { label: '实际大小', accelerator: 'CmdOrCtrl+0', click: () => mainWindow && mainWindow.webContents.setZoomLevel(0) },
      { type: 'separator' },
      { label: '开发者工具', accelerator: 'F12', click: () => mainWindow && mainWindow.webContents.toggleDevTools() },
    ] },
    { label: '帮助', submenu: [
      { label: '访问官网', click: () => shell.openExternal('https://github.com/567tyu/monanemail') },
    ] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(tpl));
}

function zoom(delta) {
  return () => {
    if (!mainWindow) return;
    let z = mainWindow.webContents.getZoomLevel() + delta;
    mainWindow.webContents.setZoomLevel(Math.max(-3, Math.min(5, z)));
  };
}

function askRemote() {
  // Electron 无内置输入框，用一个小窗口加载输入页
  const w = new BrowserWindow({
    width: 480, height: 260, parent: mainWindow, modal: true,
    resizable: false, title: '连接远程服务器',
    webPreferences: { nodeIntegration: true, contextIsolation: false },
  });
  const html = `<!doctype html><meta charset="utf-8"><style>
    body{font-family:system-ui,-apple-system,'Microsoft YaHei',sans-serif;padding:24px;color:#0f172a}
    h3{margin:0 0 6px} p{color:#64748b;font-size:13px;margin:0 0 18px}
    input{width:100%;box-sizing:border-box;padding:12px 14px;border:1px solid #cbd5e1;border-radius:10px;font-size:14px}
    .row{margin-top:20px;display:flex;gap:10px;justify-content:flex-end}
    button{padding:10px 20px;border-radius:10px;border:1px solid #cbd5e1;background:#fff;font-size:14px;cursor:pointer}
    button.primary{background:#4f46e5;color:#fff;border-color:#4f46e5}
  </style>
  <h3>连接远程服务器</h3>
  <p>输入 monanemail 服务器地址（含 http://），留空则使用本机内置服务</p>
  <input id="u" placeholder="http://192.168.1.10:3000" value="${remoteUrl || ''}" />
  <div class="row"><button onclick="window.close()">取消</button>
  <button class="primary" onclick="ok()">连接</button></div>
  <script>
    const {ipcRenderer}=require('electron');
    function ok(){ ipcRenderer.send('set-remote', document.getElementById('u').value.trim()); window.close(); }
  </script>`;
  w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
}

ipcMain.on('set-remote', (e, url) => switchServer(url));

function switchServer(url) {
  const cfg = loadCfg();
  cfg.remoteUrl = url || undefined;
  saveCfg(cfg);
  remoteUrl = url;
  if (mainWindow) mainWindow.loadURL(appUrl());
}

function createTray() {
  try {
    tray = new Tray(path.join(__dirname, 'assets', 'icon.png'));
    tray.setToolTip('monanemail');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: '显示窗口', click: () => mainWindow && mainWindow.show() },
      { label: '退出', click: quitApp },
    ]));
    tray.on('double-click', () => mainWindow && mainWindow.show());
  } catch {}
}

function quitApp() {
  app.isQuitting = true;
  if (backendProc) { try { backendProc.kill(); } catch {} }
  app.quit();
}

ipcMain.handle('get-url', () => appUrl());

app.whenReady().then(() => {
  startBackend();
  buildMenu();
  createWindow();
  createTray();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', (e) => { if (!isMac) quitApp(); });
app.on('before-quit', () => { app.isQuitting = true; if (backendProc) { try { backendProc.kill(); } catch {} } });

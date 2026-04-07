const { app, BrowserWindow, Tray, Menu, ipcMain, clipboard, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { exec } = require('child_process');
const { uIOhook, UiohookKey } = require('uiohook-napi');

let tray = null;
let mainWindow = null;
let isRecording = false;

// Create VBScript for Key Injection
const vbsPath = path.join(app.getPath('userData'), 'ctrl-v.vbs');
if (!fs.existsSync(vbsPath)) {
  fs.writeFileSync(vbsPath, 'Set WshShell = WScript.CreateObject("WScript.Shell")\nWshShell.SendKeys "^v"');
}

function loadConfig() {
  const configPath = path.join(__dirname, '..', 'config.json');
  try {
    return JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch (err) {
    console.error("Failed to load config:", err);
    return {};
  }
}

function createTray() {
  // Using a simple native image for tray if icon missing. 
  // In production, an actual .ico or .png should be provided.
  tray = new Tray(path.join(__dirname, '..', '..', 'oplo_square.png'));
  const contextMenu = Menu.buildFromTemplate([
    { label: 'Settings & Balance', click: () => mainWindow.show() },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() }
  ]);
  tray.setToolTip('VocalFlow Windows');
  tray.setContextMenu(contextMenu);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 600,
    height: 600,
    show: false, // Runs silently in background
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      // Needed to ask for microphone permissions automatically
      backgroundThrottling: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'index.html'));

  // Auto-approve microphone permission
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    if (permission === 'media') {
      callback(true);
    } else {
      callback(false);
    }
  });

  mainWindow.on('close', (event) => {
    if (!app.isQuiting) {
      event.preventDefault();
      mainWindow.hide();
    }
    return false;
  });
}

function setupGlobalHotkeys() {
  const config = loadConfig();
  
  let lastToggleTime = 0;

  uIOhook.on('keydown', (e) => {
    if (e.keycode === 56 || e.keycode === 3640) {
      const now = Date.now();
      // Ignore simulated system auto-repeats that happen extremely fast
      if (now - lastToggleTime < 500) return;
      lastToggleTime = now;

      if (!isRecording) {
        isRecording = true;
        mainWindow.webContents.send('hotkey-start-record');
      } else {
        isRecording = false;
        mainWindow.webContents.send('hotkey-stop-record');
      }
    }
  });

  uIOhook.start();
}

app.whenReady().then(() => {
  createWindow();
  createTray();
  setupGlobalHotkeys();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  app.isQuiting = true;
});

// IPC: Inject text into active window
ipcMain.on('inject-text', (event, text) => {
  if (!text || text.trim() === '') return;
  
  // Save current clipboard text (optional, but good practice)
  const oldText = clipboard.readText();
  
  // Write the dictated text with an extra space or exactly as is
  clipboard.writeText(text);

  // Trigger paste
  exec(`cscript //nologo "${vbsPath}"`, (err) => {
    if (err) console.error("Injection failed", err);
    // Restore clipboard after a small delay? 
    // It's tricky because the paste might not be synchronous. 
    // For now we just leave it in the clipboard.
  });
});

// IPC: Get config for renderer
ipcMain.handle('get-config', () => {
  return loadConfig();
});

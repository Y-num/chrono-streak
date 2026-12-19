'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { app, BrowserWindow, Menu, shell } = require('electron');

app.setName('CHRONO STREAK');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

function resolveEntryHtml() {
  const candidates = [
    path.join(__dirname, 'index.html'),
    path.join(__dirname, '..', 'dist', 'full', 'index.html'),
    path.join(__dirname, '..', 'index.html'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return candidates[0];
}

function resolveWindowIcon() {
  const candidates = [
    path.join(__dirname, 'assets', 'icons', 'icon-512.png'),
    path.join(__dirname, '..', 'assets', 'icons', 'icon-512.png'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

function createMainWindow() {
  Menu.setApplicationMenu(null);

  const win = new BrowserWindow({
    width: 520,
    height: 880,
    minWidth: 375,
    minHeight: 660,
    backgroundColor: '#140f0c',
    title: 'CHRONO STREAK',
    icon: resolveWindowIcon(),
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: false,
    },
  });

  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') {
      event.preventDefault();
      win.setFullScreen(!win.isFullScreen());
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  win.loadFile(resolveEntryHtml());
}

app.whenReady().then(() => {
  createMainWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

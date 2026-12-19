'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { app, BrowserWindow, Menu, shell } = require('electron');

function resolveEntryHtml() {
  const distHtml = path.join(__dirname, '..', 'dist', 'full', 'index.html');
  if (fs.existsSync(distHtml)) return distHtml;
  return path.join(__dirname, '..', 'index.html');
}

function createMainWindow() {
  Menu.setApplicationMenu(null);

  const win = new BrowserWindow({
    width: 480,
    height: 860,
    minWidth: 375,
    minHeight: 660,
    backgroundColor: '#140f0c',
    title: 'CHRONO STREAK',
    icon: path.join(__dirname, '..', 'assets', 'icons', 'icon-512.png'),
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: false,
    },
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

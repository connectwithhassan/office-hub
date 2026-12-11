const { app, BrowserWindow, shell, session } = require('electron');
const path = require('path');

function createWindow() {
  // Automatically allow Microphone, Camera & Screen Share permissions for Calls inside Desktop App
  session.defaultSession.setPermissionRequestHandler((_, permission, callback) => {
    if (['media', 'display-capture', 'notifications'].includes(permission)) {
      return callback(true);
    }
    callback(false);
  });

  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 920,
    minHeight: 620,
    title: 'OfficeHub',
    autoHideMenuBar: true,
    backgroundColor: '#0b141a',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  const startUrl = process.env.ELECTRON_START_URL;
  if (startUrl) {
    win.loadURL(startUrl);
  } else {
    win.loadFile(path.join(__dirname, 'dist', 'index.html'));
  }

  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

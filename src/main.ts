import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  IpcMainEvent,
  Menu,
  OpenDialogOptions,
  shell,
} from 'electron';
import fs from 'node:fs';

import { errorMessage } from './errors';
import type { PickFileResult, PickSDCardResult } from './types';

process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.exit(0);
}

const sendPickSDCardResult = (event: IpcMainEvent, result: PickSDCardResult): void => {
  event.sender.send('pickSDCard-task-finished', result);
};

const sendPickFileResult = (event: IpcMainEvent, result: PickFileResult): void => {
  event.sender.send('pickFile-task-finished', result);
};

const showOpenDialog = (options: OpenDialogOptions) => {
  const parent = BrowserWindow.getFocusedWindow();
  return parent ? dialog.showOpenDialog(parent, options) : dialog.showOpenDialog(options);
};

const createWindow = (): BrowserWindow => {
  const mainWindow = new BrowserWindow({
    width: 620,
    height: 540,
    title: 'Super Pads',
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#FFF',
    frame: process.platform === 'darwin',
    resizable: false,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      nodeIntegrationInWorker: true,
      devTools: false,
    },
  });

  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(Menu.buildFromTemplate([]));
  } else {
    mainWindow.removeMenu();
  }

  mainWindow.loadFile('index.html');
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url).catch((error) => console.error(error));
    return { action: 'deny' };
  });

  return mainWindow;
};

app.whenReady().then(createWindow).catch((error) => {
  console.error(error);
  app.exit(1);
});

app.on('window-all-closed', () => {
  app.quit();
});

ipcMain.on('pickSDCard', async (event) => {
  try {
    const { filePaths } = await showOpenDialog({
      title: 'Select SD Card',
      properties: ['openDirectory', 'createDirectory', 'dontAddToRecent'],
    });
    const [root] = filePaths;
    if (!root) {
      sendPickSDCardResult(event, { root: '', valid: false });
      return;
    }

    sendPickSDCardResult(event, {
      root,
      valid: fs.readdirSync(root).includes('ROLAND'),
    });
  } catch (error) {
    sendPickSDCardResult(event, { root: '', valid: false, error: errorMessage(error) });
  }
});

ipcMain.on('pickFile', async (event) => {
  try {
    const { filePaths } = await showOpenDialog({
      title: 'Select File to Convert',
      properties: ['openFile', 'createDirectory', 'dontAddToRecent'],
    });
    const [file] = filePaths;
    sendPickFileResult(event, { file });
  } catch (error) {
    sendPickFileResult(event, { error: errorMessage(error) });
  }
});

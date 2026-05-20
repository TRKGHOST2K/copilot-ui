const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

let mainWindow;
let ptyProcess;

const notesFile = path.join(app.getPath('userData'), 'notes.json');

function loadConfig() {
  try {
    const configPath = path.join(__dirname, 'config.json');
    if (fs.existsSync(configPath)) {
      return JSON.parse(fs.readFileSync(configPath, 'utf8'));
    }
  } catch (e) {}
  return {};
}

const config = loadConfig();
const terminalCwd = config.terminalCwd || os.homedir();
const autoRunCommand = config.autoRunCommand || null;

function loadNotes() {
  try {
    if (fs.existsSync(notesFile)) {
      return JSON.parse(fs.readFileSync(notesFile, 'utf8'));
    }
  } catch (e) {}
  return [{ id: 1, title: 'Note 1', content: '' }];
}

function saveNotes(notes) {
  try {
    fs.writeFileSync(notesFile, JSON.stringify(notes, null, 2), 'utf8');
  } catch (e) {}
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
    },
    title: 'Copilot Chat',
    backgroundColor: '#1e1e1e',
    icon: path.join(__dirname, 'icon.png'),
  });

  mainWindow.loadFile('index.html');
  mainWindow.setMenuBarVisibility(false);

  // Spawn shell with node-pty
  const pty = require('node-pty');
  const shell = os.platform() === 'win32' ? 'powershell.exe' : (process.env.SHELL || 'bash');

  ptyProcess = pty.spawn(shell, [], {
    name: 'xterm-256color',
    cols: 80,
    rows: 24,
    cwd: terminalCwd,
    env: Object.assign({}, process.env, { TERM: 'xterm-256color' }),
  });

  // Auto-run command once the shell prompt appears
  let startupDone = false;
  ptyProcess.on('data', (data) => {
    if (!startupDone && autoRunCommand && data.includes('>')) {
      startupDone = true;
      ptyProcess.write(autoRunCommand + '\r');
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('terminal-data', data);
    }
  });

  ptyProcess.on('exit', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('terminal-exit');
    }
  });

  ipcMain.on('terminal-input', (_event, data) => {
    if (ptyProcess) ptyProcess.write(data);
  });

  ipcMain.on('terminal-resize', (_event, { cols, rows }) => {
    if (ptyProcess) ptyProcess.resize(cols, rows);
  });

  // Notes persistence
  ipcMain.handle('notes-load', () => loadNotes());
  ipcMain.on('notes-save', (_event, notes) => saveNotes(notes));

  // Sessions list
  ipcMain.handle('sessions-load', async () => {
    try {
      const dbPath = path.join(os.homedir(), '.copilot', 'session-store.db');
      if (!fs.existsSync(dbPath)) return [];
      const initSqlJs = require('sql.js');
      const SQL = await initSqlJs({
        locateFile: file => path.join(__dirname, 'node_modules', 'sql.js', 'dist', file),
      });
      const buf = fs.readFileSync(dbPath);
      const db = new SQL.Database(buf);
      const result = db.exec(
        "SELECT id, summary, created_at FROM sessions ORDER BY created_at DESC LIMIT 100"
      );
      db.close();
      if (!result.length) return [];
      return result[0].values.map(([id, summary, created_at]) => ({ id, summary, created_at }));
    } catch (e) {
      return [];
    }
  });

  mainWindow.on('closed', () => {
    if (ptyProcess) { try { ptyProcess.kill(); } catch (e) {} }
    mainWindow = null;
  });
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());

import { app, BrowserWindow, ipcMain, shell } from 'electron';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Dev only: ZINGER_PROFILE=name runs a second copy with its own saved settings and a "(name)" window
 * title, so a test copy never touches the copy you are playing on.
 */
const PROFILE = process.env.ZINGER_PROFILE?.replace(/[^\w-]/g, '') || '';
if (PROFILE) app.setPath('userData', join(app.getPath('userData'), `profile-${PROFILE}`));
const TITLE = PROFILE ? `Zinger Ring (${PROFILE})` : 'Zinger Ring';

/** Minimal .env reader: apps/host/.env in dev, <userData>/zinger.env when packaged. */
function loadEnv(): Record<string, string> {
  const files = [join(app.getPath('userData'), 'zinger.env'), join(process.cwd(), '.env'), join(__dirname, '../../.env')];
  const env: Record<string, string> = {};
  for (const f of files) {
    if (!existsSync(f)) continue;
    for (const line of readFileSync(f, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && !(m[1] in env)) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
  return env;
}

const env = { ...loadEnv(), ...process.env };
// `--bots 6` (or ZINGER_BOTS=6) fills the lobby with bot players for solo play-testing.
const botsArg = process.argv.findIndex((a) => a === '--bots' || a.startsWith('--bots='));
const botsValue = botsArg < 0 ? undefined : process.argv[botsArg].split('=')[1] ?? process.argv[botsArg + 1];
const config = {
  serverUrl: env.ZINGER_SERVER_URL ?? 'http://localhost:3001',
  hostToken: env.ZINGER_HOST_TOKEN ?? '',
  bots: Math.max(0, Math.min(10, Number(botsValue ?? env.ZINGER_BOTS ?? 0) || 0)),
};

function createWindow() {
  const win = new BrowserWindow({
    width: 1600,
    height: 900,
    minWidth: 960,
    minHeight: 540,
    backgroundColor: '#1b1430',
    title: TITLE,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.mjs'),
      contextIsolation: true,
      sandbox: false,
      // The MC and music must start without anyone clicking first.
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  if (PROFILE) win.on('page-title-updated', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else win.loadFile(join(__dirname, '../renderer/index.html'));
}

ipcMain.handle('config:get', () => config);

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});
app.on('window-all-closed', () => process.platform !== 'darwin' && app.quit());

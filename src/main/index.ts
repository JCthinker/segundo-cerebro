import { app, BrowserWindow, globalShortcut, ipcMain, nativeTheme, screen, shell } from 'electron'
import { join } from 'node:path'
import { isEmpty, openDb } from './db'
import { seedDemo } from './seed'
import { moveOldNewsToList } from './novedades'
import { getSettings, moveToMorningOnly, updateSettings } from './settings'
import { setKeepAwake } from './keep-awake'
import { registerIpc } from './ipc'
import { startScheduler } from './scheduler'
import { readPendingNotes } from './note-extract'
import { enabledConnectorNames } from './agent/connectors'
import { agentEnv } from './agent/client'
import { registerCaptureShortcut } from './shortcut'
import { hideVoiceWindow, isVoiceWindow, setUpVoiceWindow, voiceShortcutPressed } from './voice-window'
import { startUpdater } from './updater'
import { startClaudeLink } from './claude-link'
import { connectClaudeDesktop } from './claude-desktop'
import { setUpBrowser } from './browser'

const here = import.meta.dirname

// Carpeta de datos alternativa (útil para probar sin tocar tus datos reales).
if (process.env.CEREBRO_DATA_DIR) app.setPath('userData', process.env.CEREBRO_DATA_DIR)
let main: BrowserWindow | null = null
let captureWin: BrowserWindow | null = null
let quitting = false

function load(win: BrowserWindow, hash = ''): void {
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) void win.loadURL(`${devUrl}${hash ? '#' + hash : ''}`)
  else void win.loadFile(join(here, '../renderer/index.html'), { hash })
}

const webPreferences = {
  preload: join(here, '../preload/index.mjs'),
  sandbox: false,
  contextIsolation: true,
  nodeIntegration: false
}

// La ventana principal lleva el navegador de la app (pestañas con <webview>).
const mainPreferences = { ...webPreferences, webviewTag: true }

function createMain(): void {
  main = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 960,
    minHeight: 600,
    show: false,
    title: 'Segundo cerebro',
    titleBarStyle: process.platform === 'darwin' ? 'hidden' : 'default',
    // Los botones de la ventana, centrados en la barra del menú de arriba.
    trafficLightPosition: { x: 16, y: 15 },
    backgroundColor: '#18181a',
    webPreferences: mainPreferences
  })
  main.once('ready-to-show', () => main?.show())
  main.on('closed', () => {
    main = null
    // Cerrar la ventana también cierra la nota. Si la app se está cerrando, se lee al volver a abrirla.
    if (!quitting) readPendingNotes()
  })
  main.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  load(main)
}

function toggleCapture(): void {
  if (captureWin && !captureWin.isDestroyed()) {
    if (captureWin.isVisible()) captureWin.hide()
    else {
      captureWin.show()
      captureWin.focus()
    }
    return
  }
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  captureWin = new BrowserWindow({
    width: 600,
    height: 220,
    x: Math.round(workArea.x + (workArea.width - 600) / 2),
    y: Math.round(workArea.y + workArea.height * 0.22),
    frame: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    transparent: process.platform === 'darwin',
    vibrancy: process.platform === 'darwin' ? 'popover' : undefined,
    webPreferences
  })
  captureWin.once('ready-to-show', () => {
    captureWin?.show()
    captureWin?.focus()
  })
  captureWin.on('blur', () => captureWin?.hide())
  load(captureWin, 'capture')
}

app.whenReady().then(() => {
  // La app es siempre oscura: ventanas y menús del sistema, también.
  nativeTheme.themeSource = 'dark'
  app.setName('Segundo cerebro')
  openDb(join(app.getPath('userData'), 'cerebro.db'))
  // Prueba local con datos de ejemplo: no lee tus calendarios, Jira ni novedades reales.
  const demo = !!process.env.CEREBRO_DEMO
  if (demo && isEmpty()) {
    seedDemo()
    updateSettings({ onboarded: true, briefHour: -1 })
  }
  moveOldNewsToList()
  moveToMorningOnly()
  setKeepAwake(getSettings().keepAwake)
  registerIpc()
  setUpBrowser(() => main)
  createMain()
  registerCaptureShortcut(toggleCapture)
  setUpVoiceWindow(load, webPreferences)
  // Solo para probar: abre la ventanita de notas de voz al arrancar, sin pulsar el atajo.
  if (demo && process.env.CEREBRO_VOZ_ABRIR) setTimeout(voiceShortcutPressed, 2500)
  if (!demo) startScheduler()
  readPendingNotes()
  startUpdater()
  startClaudeLink()
  connectClaudeDesktop()
  // Busca ya las conexiones de claude.ai para que la primera pregunta no tenga que esperar.
  setTimeout(() => {
    try {
      void enabledConnectorNames(agentEnv()).catch(() => undefined)
    } catch {
      // Sin API key o sin sesión: se buscarán cuando haga falta.
    }
  }, 3000)

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().filter((w) => w !== captureWin && !isVoiceWindow(w)).length === 0) createMain()
  })
})

app.on('before-quit', () => (quitting = true))
app.on('will-quit', () => globalShortcut.unregisterAll())
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

// La ventana de captura pide cerrarse a sí misma.
ipcMain.on('capture-close', () => captureWin?.hide())
// La ventanita de notas de voz, igual.
ipcMain.on('voice-close', () => hideVoiceWindow())

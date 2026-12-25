import { app, BrowserWindow, globalShortcut, screen, type WebPreferences } from 'electron'
import { DEFAULT_VOICE_SHORTCUT } from '@shared/voice-notes'
import * as db from './db'

/**
 * Ventanita de notas de voz. Se abre con un atajo desde cualquier app, toma el foco para que
 * Quick write (el dictado de Claude) escriba en ella, y al cerrarla vuelves a donde estabas.
 * Es una ventana normal a propósito: en una ventana «flotante especial» Quick write no deja dictar.
 */

const WIDTH = 560
const HEIGHT = 260

let win: BrowserWindow | null = null
let load: ((w: BrowserWindow, hash: string) => void) | null = null
let prefs: WebPreferences = {}
/** Si Segundo Cerebro ya estaba delante al abrir la ventanita: entonces no se esconde al cerrarla. */
let appWasActive = false
let registered: string | null = null

export function setUpVoiceWindow(loader: (w: BrowserWindow, hash: string) => void, webPreferences: WebPreferences): void {
  load = loader
  prefs = webPreferences
  const r = setVoiceShortcut(savedShortcut())
  // Si el guardado ya no se puede usar (otra app lo ha cogido), se prueba el inicial.
  if (!r.ok && savedShortcut() !== DEFAULT_VOICE_SHORTCUT) setVoiceShortcut(DEFAULT_VOICE_SHORTCUT, false)
}

export const isVoiceWindow = (w: BrowserWindow | null | undefined): boolean => !!w && w === win

function place(w: BrowserWindow): void {
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  w.setBounds({
    x: Math.round(workArea.x + (workArea.width - WIDTH) / 2),
    y: Math.round(workArea.y + workArea.height * 0.22),
    width: WIDTH,
    height: HEIGHT
  })
}

function create(): BrowserWindow {
  // Para que el sistema, y con él Quick write, vea el campo de texto.
  app.setAccessibilitySupportEnabled(true)
  const w = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    show: false,
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    title: 'Nota de voz',
    backgroundColor: '#1f1f22',
    webPreferences: prefs
  })
  w.setAlwaysOnTop(true, 'screen-saver')
  // También encima de las apps a pantalla completa.
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  // Cerrarla de verdad (Cmd+W) solo la esconde: así no se pierde lo escrito.
  w.on('close', (e) => {
    if (quitting) return
    e.preventDefault()
    hideVoiceWindow()
  })
  w.on('closed', () => (win = null))
  load?.(w, 'voz')
  return w
}

let quitting = false
app.on('before-quit', () => (quitting = true))

function reveal(w: BrowserWindow): void {
  place(w)
  w.show()
  app.focus({ steal: true })
  w.focus()
  w.webContents.send('event', 'voice-shown')
}

/** Abre la ventanita, o le dice que se ha vuelto a pulsar el atajo (ella decide si guarda o solo toma el foco). */
export function voiceShortcutPressed(): void {
  if (win && !win.isDestroyed() && win.isVisible()) {
    focusWin(win)
    win.webContents.send('event', 'voice-shortcut')
    return
  }
  appWasActive = BrowserWindow.getAllWindows().some((w) => w.isFocused())
  if (!win || win.isDestroyed()) {
    win = create()
    const w = win
    w.once('ready-to-show', () => reveal(w))
  } else reveal(win)
}

function focusWin(w: BrowserWindow): void {
  app.focus({ steal: true })
  w.focus()
}

/** Esconde la ventanita y devuelve el foco a la app en la que estabas. */
export function hideVoiceWindow(): void {
  if (!win || win.isDestroyed() || !win.isVisible()) return
  win.hide()
  if (process.platform === 'darwin' && !appWasActive) app.hide()
}

// ---------- atajo ----------

const KEY = 'voiceShortcut'

/** El atajo guardado ('' = desactivado). */
export function savedShortcut(): string {
  return db.getSetting(KEY) ?? DEFAULT_VOICE_SHORTCUT
}

export function voiceShortcut(): string | null {
  return registered
}

/**
 * Cambia el atajo. Si el nuevo no se puede usar, se queda el de antes y se explica por qué.
 * '' lo desactiva.
 */
export function setVoiceShortcut(acc: string, save = true): { ok: true; shortcut: string | null } | { ok: false; error: string; shortcut: string | null } {
  const before = registered
  if (acc === before) {
    if (save) db.setSetting(KEY, acc)
    return { ok: true, shortcut: registered }
  }
  if (before) globalShortcut.unregister(before)
  if (!acc) {
    registered = null
    if (save) db.setSetting(KEY, '')
    return { ok: true, shortcut: null }
  }
  let ok = false
  let taken = false
  try {
    taken = globalShortcut.isRegistered(acc)
    ok = !taken && globalShortcut.register(acc, voiceShortcutPressed)
  } catch {
    ok = false
  }
  if (!ok) {
    // Se vuelve al de antes.
    if (before) {
      try {
        globalShortcut.register(before, voiceShortcutPressed)
      } catch {
        registered = null
      }
    }
    return {
      ok: false,
      shortcut: registered,
      error: taken
        ? 'Esa combinación ya la usa Segundo Cerebro para otra cosa. Prueba otra.'
        : 'No se puede usar esa combinación: seguramente la usa otra app o el sistema. Prueba otra.'
    }
  }
  registered = acc
  if (save) db.setSetting(KEY, acc)
  return { ok: true, shortcut: acc }
}

/** Mientras eliges un atajo nuevo en Ajustes, el actual no abre la ventanita. */
export function pauseVoiceShortcut(on: boolean): void {
  if (!registered) return
  if (on) globalShortcut.unregister(registered)
  else if (!globalShortcut.isRegistered(registered)) {
    try {
      globalShortcut.register(registered, voiceShortcutPressed)
    } catch {
      // se queda sin atajo hasta reiniciar o elegir otro
    }
  }
}

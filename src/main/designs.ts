import { app, BrowserWindow, shell } from 'electron'
import { watch, type FSWatcher } from 'node:fs'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { asPage, designFileName, isHtmlPath, linkAction } from '@shared/designs'

/**
 * La ventana de diseños: lo que Claude dibuja (bocetos, maquetas, prototipos) se abre aquí.
 * Una ventana por diseño; si Claude cambia el archivo, la ventana se actualiza sola.
 */

const open = new Map<string, { win: BrowserWindow; watcher: FSWatcher | null }>()

/** Donde se guardan los diseños que dibuja Claude. */
export const designsFolder = () => join(app.getPath('userData'), 'disenos')

/** Dónde queda el diseño: con HTML nuevo, en la carpeta de diseños (por su título, o en el mismo archivo si ya era de ahí); sin él, el archivo que se indica. */
export function designPathFor(a: { title: string; html?: string; file?: string }): string {
  if (!a.html?.trim()) return (a.file ?? '').replace(/^~(?=\/)/, homedir())
  const same = a.file && isHtmlPath(a.file) && dirname(a.file) === designsFolder()
  return join(designsFolder(), same ? basename(a.file!) : designFileName(a.title))
}

/** Guarda el diseño (si viene el HTML) y lo abre. Devuelve la ruta del archivo. */
export async function showDesign(a: { title: string; html?: string; file?: string }): Promise<string> {
  const path = designPathFor(a)
  if (a.html?.trim()) {
    await mkdir(designsFolder(), { recursive: true })
    await writeFile(path, asPage(a.html, a.title), 'utf8')
  } else if (a.file) {
    if (!isHtmlPath(path)) throw new Error('El diseño tiene que ser una página web (.html).')
    if (!(await stat(path).catch(() => null))?.isFile()) throw new Error('Ese archivo no existe.')
  } else throw new Error('Falta el diseño: manda el HTML o la ruta del archivo.')
  openWindow(path, a.title)
  return path
}

/** Abre (o trae delante y recarga) la ventana de un diseño ya guardado. */
export function openWindow(path: string, title = basename(path).replace(/\.html?$/i, '')): void {
  const known = open.get(path)
  if (known && !known.win.isDestroyed()) {
    known.win.setTitle(`Diseño · ${title}`)
    known.win.webContents.reloadIgnoringCache()
    known.win.show()
    known.win.focus()
    return
  }
  const win = new BrowserWindow({
    width: 1200,
    height: 820,
    minWidth: 360,
    minHeight: 400,
    title: `Diseño · ${title}`,
    backgroundColor: '#ffffff',
    // El diseño es una página cualquiera: sin acceso a la app ni a tu ordenador.
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true }
  })
  const folder = dirname(path)
  win.on('page-title-updated', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (linkAction(url, folder) === 'browser') void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    const what = linkAction(url, folder)
    if (what === 'stay') return
    e.preventDefault()
    if (what === 'browser') void shell.openExternal(url)
  })

  // Si Claude retoca el archivo, se ve al momento.
  let timer: NodeJS.Timeout | null = null
  let watcher: FSWatcher | null = null
  try {
    watcher = watch(folder, (_ev, name) => {
      if (name && name !== basename(path)) return
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => !win.isDestroyed() && win.webContents.reloadIgnoringCache(), 250)
    })
  } catch {
    watcher = null
  }
  open.set(path, { win, watcher })
  win.on('closed', () => {
    watcher?.close()
    if (timer) clearTimeout(timer)
    open.delete(path)
  })
  void win.loadFile(path)
}

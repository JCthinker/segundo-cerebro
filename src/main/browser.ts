import { app, shell, type BrowserWindow } from 'electron'
import { isWebUrl } from '@shared/browser'

/**
 * El navegador de la app (las pestañas de la pantalla «Navegador»): las páginas web se cargan
 * aisladas, sin acceso a la app ni a tu ordenador, y lo que una web abre en ventana nueva
 * sale como pestaña nueva.
 */
export function setUpBrowser(mainWindow: () => BrowserWindow | null): void {
  app.on('web-contents-created', (_e, contents) => {
    // Solo la ventana principal puede poner pestañas, y siempre aisladas.
    contents.on('will-attach-webview', (ev, prefs, params) => {
      if (!isWebUrl(params.src) && params.src !== 'about:blank') return ev.preventDefault()
      delete prefs.preload
      prefs.nodeIntegration = false
      prefs.nodeIntegrationInSubFrames = false
      prefs.contextIsolation = true
      prefs.sandbox = true
      prefs.webSecurity = true
      params.partition = 'persist:navegador'
    })
    if (contents.getType() !== 'webview') return
    contents.setWindowOpenHandler(({ url }) => {
      const main = mainWindow()
      if (isWebUrl(url) && main && !main.isDestroyed()) main.webContents.send('event', 'browser-open', url)
      else if (isWebUrl(url)) void shell.openExternal(url)
      return { action: 'deny' }
    })
    // Una página no puede llevarte a otra cosa que no sea una web (programas, archivos…).
    contents.on('will-navigate', (ev, url) => {
      if (!isWebUrl(url)) ev.preventDefault()
    })
  })
}

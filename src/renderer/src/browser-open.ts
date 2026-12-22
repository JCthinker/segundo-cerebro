/**
 * Abrir una web en el navegador de la app desde cualquier sitio (un enlace del chat, una nota…).
 * La ventana principal pone quién la abre; en otras ventanas (la captura rápida) no hay navegador
 * y el enlace se abre en tu navegador de siempre.
 */
let opener: ((url: string) => void) | null = null

export function setBrowserOpener(fn: ((url: string) => void) | null): void {
  opener = fn
}

/** Abre la web en una pestaña del navegador de la app. Devuelve false si aquí no hay navegador. */
export function openInBrowser(url: string): boolean {
  if (!opener || !/^https?:\/\//i.test(url)) return false
  opener(url)
  return true
}

/**
 * El navegador de la app: lo que escribes en la barra de direcciones y cómo se llama cada pestaña.
 * Aquí, solo la lógica; la pantalla está en renderer/pages/Browser.tsx.
 */

export const HOME_URL = 'https://www.google.com'

/** Lo que se puede abrir en una pestaña: solo páginas web. */
export const isWebUrl = (url: string) => /^https?:\/\//i.test(url.trim())

/**
 * Lo escrito en la barra, como dirección: «finletic.com» → https://finletic.com,
 * «localhost:3000» → http://localhost:3000 y cualquier otra cosa se busca en Google.
 */
export function toUrl(input: string): string | null {
  const s = input.trim()
  if (!s) return null
  if (isWebUrl(s)) return s
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?([/?#]|$)/i.test(s)) return `http://${s}`
  if (!/\s/.test(s) && /^[\w-]+(\.[\w-]+)*\.[a-z]{2,}(:\d+)?([/?#].*)?$/i.test(s)) return `https://${s}`
  return `https://www.google.com/search?q=${encodeURIComponent(s)}`
}

/** El nombre de la pestaña: el título de la página o, mientras no lo tiene, su dirección. */
export function tabLabel(title: string, url: string): string {
  if (title.trim()) return title.trim()
  try {
    const u = new URL(url)
    return u.hostname.replace(/^www\./, '') || 'Pestaña nueva'
  } catch {
    return 'Pestaña nueva'
  }
}

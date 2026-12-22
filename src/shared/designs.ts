/**
 * Diseños: bocetos, maquetas y prototipos que Claude dibuja como una página web y que se ven
 * en una ventana de la app. Aquí, solo la lógica; las ventanas viven en main/designs.ts.
 */

/** Nombre de archivo a partir del título: «Pantalla de pagos v2» → «pantalla-de-pagos-v2.html». */
export function designFileName(title: string): string {
  const slug = title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '')
  return `${slug || 'diseno'}.html`
}

/** ¿Es una página web (lo que se abre en la ventana de diseños)? */
export const isHtmlPath = (path: string) => /\.html?$/i.test(path)

/** ¿Está este archivo dentro de la carpeta de diseños? */
export function insideFolder(path: string, folder: string): boolean {
  const dir = folder.replace(/\/+$/, '') + '/'
  return path.startsWith(dir) && !path.slice(dir.length).split('/').includes('..')
}

/** Lo que Claude manda, como página completa: si solo es un trozo de HTML, lo envuelve. */
export function asPage(html: string, title: string): string {
  const body = html.trim()
  if (/^<!doctype html/i.test(body) || /^<html[\s>]/i.test(body)) return body
  const safeTitle = title.replace(/[<>&"]/g, '')
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${safeTitle}</title>
</head>
<body>
${body}
</body>
</html>`
}

/**
 * Qué hace la ventana al pinchar un enlace del diseño: otra pantalla del prototipo (una página de
 * la carpeta de diseños) se queda en la ventana; una web va a tu navegador; lo demás, nada.
 */
export function linkAction(target: string, folder: string): 'stay' | 'browser' | 'block' {
  if (/^https?:\/\//i.test(target)) return 'browser'
  if (!target.startsWith('file://')) return 'block'
  let path: string
  try {
    path = decodeURIComponent(target.slice('file://'.length).split(/[?#]/)[0])
  } catch {
    return 'block'
  }
  return isHtmlPath(path) && insideFolder(path, folder) ? 'stay' : 'block'
}

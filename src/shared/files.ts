import type { RunLogEntry } from './types'

/**
 * Archivos en el chat: los que Claude crea o menciona se enseñan como tarjetas que se abren con un clic.
 */

/** Si un enlace o un trozo de texto es la ruta de un archivo de tu Mac, la ruta; si no, null. */
export function localPath(s: string | undefined | null): string | null {
  if (!s) return null
  let p = s.trim()
  if (p.startsWith('file://')) {
    try {
      p = decodeURIComponent(p.slice('file://'.length))
    } catch {
      return null
    }
  }
  if (p.startsWith('<') && p.endsWith('>')) p = p.slice(1, -1)
  if (!/^(\/|~\/)/.test(p) || p.includes('\n') || p.length > 1024) return null
  // «/» solo, o rutas raras como «//algo», no son archivos.
  if (p === '/' || p.startsWith('//')) return null
  return p
}

/** El nombre del archivo: «/Users/ana/informe.xlsx» → «informe.xlsx». */
export function fileName(path: string): string {
  return path.replace(/\/+$/, '').split('/').pop() || path
}

const IMAGE = /\.(png|jpe?g|gif|webp|svg|bmp|heic)$/i
export const isImagePath = (path: string) => IMAGE.test(path)

/**
 * Lo que no se abre directamente con un clic porque ejecutaría algo (apps, instaladores, órdenes):
 * esos solo se enseñan en el Finder.
 */
const RUNNABLE = /\.(app|command|sh|bash|zsh|tool|pkg|mpkg|dmg|exe|scpt|applescript|workflow|terminal|jar|py|rb|pl|js|mjs|cjs)$/i
export const opensSafely = (path: string) => !RUNNABLE.test(path.replace(/\/+$/, ''))

/** Herramientas de Claude que crean o cambian un archivo, y dónde dicen la ruta. */
const WRITERS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])

/** La ruta del archivo que crea o cambia este paso de Claude, si lo hace. */
/** La herramienta con la que Claude te enseña un diseño (su paso guarda en «file» dónde quedó). */
export const DESIGN_TOOL = 'mcp__cerebro__show_design'

export function writtenFile(e: RunLogEntry): string | null {
  if (e.type !== 'tool' || !e.toolName) return null
  if (e.toolName === DESIGN_TOOL) {
    const file = (e.input as { file?: unknown } | undefined)?.file
    return typeof file === 'string' ? localPath(file) : null
  }
  if (!WRITERS.has(e.toolName)) return null
  const input = e.input as { file_path?: unknown; notebook_path?: unknown } | undefined
  const p = typeof input?.file_path === 'string' ? input.file_path : typeof input?.notebook_path === 'string' ? input.notebook_path : null
  return localPath(p)
}

import { fileName, localPath } from './files'

/**
 * Archivos adjuntos en el chat: cualquier archivo de tu Mac (PDF, Excel, Word, imágenes…).
 * No se copian: Claude recibe dónde están y los usa como necesite (leerlos, subirlos a Jira, mandarlos por Slack…).
 */

export const MAX_CHAT_FILES = 10

/** Las rutas válidas, sin repetir y como mucho MAX_CHAT_FILES. */
export function cleanFiles(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const r of raw) {
    const p = typeof r === 'string' ? localPath(r) : null
    if (p && !out.includes(p)) out.push(p)
  }
  return out.slice(0, MAX_CHAT_FILES)
}

/** Lo que se le añade al mensaje para que Claude sepa qué archivos le has adjuntado. Vacío si no hay ninguno. */
export function attachmentsNote(paths: string[]): string {
  if (!paths.length) return ''
  return `\n\n[Archivos que te ha adjuntado (están en su Mac; léelos o úsalos tal cual, p. ej. para subirlos a Jira o mandarlos por Slack, si te lo pide):\n${paths.map((p) => `- ${p}`).join('\n')}]`
}

/** Cómo se resume en el historial: «[adjuntos: informe.pdf, datos.xlsx]». */
export function attachmentsLabel(paths: string[]): string {
  return paths.length ? ` [adjuntos: ${paths.map(fileName).join(', ')}]` : ''
}

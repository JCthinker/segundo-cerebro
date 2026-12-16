import type { Item, SourceType } from './types'

/** Motivo con el que se quitan las tareas que «Revisar y repartir» sustituye: no las has rechazado tú. */
export const REPLACED_BY_REVIEW = 'Repartido al revisar la nota'

/**
 * Lo que Claude sacó de la nota, separado: lo que falta por aceptar o rechazar (a la vista, con botones),
 * lo ya aceptado y lo rechazado, que se queda en la nota para poder recuperarlo cuando sea.
 * Lo recién rechazado sigue en su sitio, entre lo pendiente, hasta salir de la nota.
 */
export function splitDetected(
  items: Item[],
  noteId: string,
  justRejected: string[] = []
): { toReview: Item[]; accepted: Item[]; rejected: Item[] } {
  const mine = items.filter((i) => i.sourceRef === noteId && !(i.status === 'dismissed' && i.dismissReason === REPLACED_BY_REVIEW))
  const toReview = mine.filter((i) => (i.status === 'dismissed' ? justRejected.includes(i.id) : !!i.needsReview && i.status !== 'done'))
  const others = mine.filter((i) => !toReview.includes(i))
  return { toReview, accepted: others.filter((i) => i.status !== 'dismissed'), rejected: others.filter((i) => i.status === 'dismissed') }
}

/** Texto de la línea plegada de la nota: «3 aceptadas · 1 rechazada». */
export function decidedLabel(accepted: number, rejected: number): string {
  const part = (n: number, word: string): string | null => (n ? `${n} ${word}${n === 1 ? '' : 's'}` : null)
  return [part(accepted, 'aceptada'), part(rejected, 'rechazada')].filter(Boolean).join(' · ')
}

/**
 * De dónde sale una tarea detectada. Lo de una nota siempre apunta a la nota, aunque el texto mencione
 * un ticket o un enlace: si no, la sugerencia no aparecería dentro de ella.
 */
export function detectedRef(sourceType: SourceType, sourceRef: string | null, found: string | null | undefined): string | null {
  return sourceType === 'note' && sourceRef ? sourceRef : found || sourceRef
}

/** Texto de la pregunta que se hace siempre antes de borrar una nota. */
export function deleteNoteQuestion(title: string, inside: number): string {
  const name = title.trim() ? `«${title.trim()}»` : 'esta nota sin título'
  const children =
    inside > 0 ? ` También se borrarán ${inside === 1 ? 'la nota' : `las ${inside} notas`} que tiene dentro.` : ''
  return `¿Borrar ${name}?${children} No se puede deshacer.`
}

/** Lo que se dice si se intenta analizar una nota que no se deja leer a la IA. */
export const PRIVATE_NOTE = 'Esta nota es privada: la IA no puede leerla. Activa «La IA puede leerla» arriba si quieres que lo haga.'

/** Al guardar cambios, la nota queda pendiente de que Claude la lea cuando se cierre. */
export function addPendingNote(pending: string[], id: string): string[] {
  return pending.includes(id) ? pending : [...pending, id]
}

/** Tras leerla deja de estar pendiente, salvo que se haya vuelto a editar mientras Claude la leía. */
export function settlePendingNote(pending: string[], id: string, readVersion: string, currentVersion: string | null): string[] {
  return currentVersion !== null && currentVersion !== readVersion ? pending : pending.filter((p) => p !== id)
}

import { addPendingNote, PRIVATE_NOTE, settlePendingNote } from '@shared/notes'
import { textForAi } from '@shared/mentions'
import * as db from './db'
import { dataChanged } from './events'
import { friendlyError, markAiFailure, markAiOk } from './agent/client'
import { extractToInbox } from './agent/extract'

/**
 * Claude lee cada nota una sola vez, al cerrarla (no mientras se escribe). Las editadas que aún no ha
 * leído quedan apuntadas: si se cierra la app o falla, se leen al volver a abrirla.
 */
const PENDING = 'notes.pending'

function pendingNotes(): string[] {
  try {
    const a = JSON.parse(db.getSetting(PENDING) ?? '[]')
    return Array.isArray(a) ? a.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}

export function noteEdited(id: string): void {
  db.setSetting(PENDING, JSON.stringify(addPendingNote(pendingNotes(), id)))
}

/** Lee la nota ahora mismo, esté pendiente o no («Analizar ahora»). */
export async function extractNote(id: string): Promise<number> {
  const note = db.getNote(id)
  if (note && !note.aiReadable) throw new Error(PRIVATE_NOTE)
  let n = 0
  if (note) {
    try {
      n = await extractToInbox({ text: `${note.title}\n\n${textForAi(note, db.getNote)}`, sourceType: 'note', sourceRef: note.id, label: `nota «${note.title || 'sin título'}»` })
      markAiOk()
    } catch (e) {
      markAiFailure(e)
      throw new Error(friendlyError(e))
    }
    db.markNoteExtracted(id)
    dataChanged('items')
  }
  db.setSetting(PENDING, JSON.stringify(settlePendingNote(pendingNotes(), id, note?.updatedAt ?? '', db.getNote(id)?.updatedAt ?? null)))
  return n
}

/** Una detrás de otra: si la misma nota se cierra dos veces seguidas, la segunda ya no está pendiente y no gasta. */
let queue: Promise<void> = Promise.resolve()

export function noteClosed(id: string): void {
  queue = queue.then(async () => {
    // Las privadas no se leen; siguen pendientes por si vuelves a dejar que la IA las lea.
    if (pendingNotes().includes(id) && db.getNote(id)?.aiReadable !== false) await extractNote(id).catch(() => undefined)
  })
}

/** Al cerrar la ventana y al abrir la app: lo que quedó editado y sin leer. */
export function readPendingNotes(): void {
  for (const id of pendingNotes()) noteClosed(id)
}

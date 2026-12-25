import { cleanVoiceText, voiceNoteTitle } from '@shared/voice-notes'
import type { Note } from '@shared/types'
import * as db from './db'
import { dataChanged } from './events'
import { noteClosed, noteEdited } from './note-extract'

/** Borrador de la ventanita de notas de voz: se guarda mientras escribes y se borra al guardar bien la nota. */
export const VOICE_DRAFT = 'voice.draft'

/**
 * Guarda lo dictado como nota de voz y borra el borrador. Si no es privada, Claude la lee enseguida,
 * igual que una nota normal al cerrarla. Si algo falla, el borrador sigue ahí.
 */
export function saveVoiceNote(text: string, privada: boolean): Note {
  const clean = cleanVoiceText(text)
  if (!clean) throw new Error('No hay nada que guardar.')
  const note = db.createVoiceNote(clean, voiceNoteTitle(new Date()), !privada)
  db.setSetting(VOICE_DRAFT, null)
  dataChanged('notes')
  if (note.aiReadable) {
    noteEdited(note.id)
    noteClosed(note.id)
  }
  return note
}

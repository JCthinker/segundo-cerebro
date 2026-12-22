import { mentionOptions, type MentionOption } from './mentions'

/**
 * Notas mencionadas con @ en el chat. En el mensaje se ven como «@Título»; aparte se guarda qué nota es,
 * y a Claude se le da su id para que la lea en el momento (con lo que ponga entonces).
 */
export interface ChatNote {
  id: string
  title: string
}

export const MAX_CHAT_NOTES = 10
const MAX_QUERY = 60

const cleanTitle = (title: string) => title.replace(/\s+/g, ' ').trim() || 'Sin título'
export const chatNote = (n: { id: string; title: string }): ChatNote => ({ id: n.id, title: cleanTitle(n.title) })

export type ChatPart = { text: string; note?: ChatNote }

const isWord = (c: string | undefined) => !!c && /[\p{L}\p{N}_]/u.test(c)

/** Parte el mensaje en texto suelto y menciones. Entre títulos parecidos («Plan», «Plan Q1») gana el más largo. */
export function splitChatNotes(text: string, notes: ChatNote[]): ChatPart[] {
  const byLength = [...notes].sort((a, b) => b.title.length - a.title.length)
  const used = new Set<string>()
  const out: ChatPart[] = []
  let from = 0
  let i = 0
  while (i < text.length) {
    const fits =
      text[i] === '@' && !isWord(text[i - 1]) ? byLength.filter((n) => text.startsWith(n.title, i + 1) && !isWord(text[i + 1 + n.title.length])) : []
    if (!fits.length) {
      i++
      continue
    }
    // Dos notas con el mismo título: cada mención va a una, en el orden en que se eligieron.
    const note = fits.find((n) => n.title === fits[0].title && !used.has(n.id)) ?? fits[0]
    used.add(note.id)
    if (i > from) out.push({ text: text.slice(from, i) })
    const end = i + 1 + note.title.length
    out.push({ text: text.slice(i, end), note })
    from = i = end
  }
  if (from < text.length) out.push({ text: text.slice(from) })
  return out
}

/** De las notas elegidas, las que siguen escritas en el mensaje (si borras la mención, ya no cuenta). */
export function notesInText(text: string, picked: ChatNote[]): ChatNote[] {
  const found = splitChatNotes(text, picked).flatMap((p) => (p.note ? [p.note] : []))
  return found.filter((n, i) => found.findIndex((x) => x.id === n.id) === i).slice(0, MAX_CHAT_NOTES)
}

/** Lo que se está escribiendo tras una @, o null si el cursor no está en una mención a medias. */
export function noteQuery(text: string, caret: number, picked: ChatNote[]): { from: number; query: string } | null {
  const from = text.lastIndexOf('@', caret - 1)
  if (caret < 1 || from < 0) return null
  // «ana@empresa.com» no es una mención.
  if (from > 0 && !/[\s([«"'¿¡]/.test(text[from - 1])) return null
  const query = text.slice(from + 1, caret)
  if (query.length > MAX_QUERY || query.includes('\n')) return null
  // Ya elegida: lo que se escribe detrás es el resto del mensaje.
  let at = 0
  for (const p of splitChatNotes(text, picked)) {
    if (p.note && at === from) return null
    at += p.text.length
  }
  return { from, query }
}

/** Las notas que se ofrecen al escribir @. Las privadas no salen: Claude no puede leerlas. */
export function noteOptions(query: string, notes: { id: string; title: string; aiReadable: boolean }[], today: string): MentionOption[] {
  return mentionOptions(
    query,
    notes.filter((n) => n.aiReadable),
    '',
    today
  ).filter((o) => o.kind === 'note')
}

/** Las notas mencionadas que existen y que Claude puede leer, sin repetir. */
export function cleanChatNotes(raw: unknown, getNote: (id: string) => { aiReadable: boolean } | null): ChatNote[] {
  if (!Array.isArray(raw)) return []
  const out: ChatNote[] = []
  for (const r of raw as Partial<ChatNote>[]) {
    if (typeof r?.id !== 'string' || typeof r.title !== 'string' || out.some((n) => n.id === r.id)) continue
    if (getNote(r.id)?.aiReadable) out.push(chatNote({ id: r.id, title: r.title }))
  }
  return out.slice(0, MAX_CHAT_NOTES)
}

/** Lo que se le añade al mensaje para que Claude sepa qué notas son. Vacío si no hay ninguna. */
export function chatNotesNote(notes: ChatNote[]): string {
  if (!notes.length) return ''
  return `\n\n[Notas suyas que menciona con @ (léelas con cerebro get_note antes de contestar):\n${notes.map((n) => `- «${n.title}» (id ${n.id})`).join('\n')}]`
}

import { toDay } from './dates'

/** Qué tipo de nota es: las de siempre o las dictadas desde la ventanita de notas de voz. */
export type NoteKind = 'normal' | 'voz'

/** Desde dónde se guardó una nota de voz. Hay sitio para el móvil más adelante. */
export type VoiceOrigin = 'escritorio' | 'movil'

/** Id de la entrada fija «Notas de voz» en la lista de Notas. */
export const VOICE_NOTES_ID = 'voz'

/** Atajo inicial para abrir la ventanita de notas de voz. */
export const DEFAULT_VOICE_SHORTCUT = 'Control+Alt+Command+N'

/**
 * Cuánto hay que esperar tras la última entrada de texto para que `Enter` guarde.
 * Si el dictado mete un salto de párrafo pulsando Enter, llega pegado al texto y no guarda la nota a medias.
 */
export const ENTER_QUIET_MS = 700

/** Si `Enter` debe guardar ahora: hay texto y no acaba de entrar nada. */
export function enterSaves(text: string, lastChangeAt: number, now: number): boolean {
  return !!text.trim() && now - lastChangeAt >= ENTER_QUIET_MS
}

/** Texto para comparar sin mayúsculas ni tildes: «Reunión» y «reunion» son lo mismo. */
export function normalizeText(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Título que se pone solo a una nota de voz: «Nota de voz · 25 dic, 10:32». */
export function voiceNoteTitle(at: Date): string {
  const day = at.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }).replace('.', '')
  const time = at.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })
  return `Nota de voz · ${day}, ${time}`
}

/** El texto dictado, sin espacios ni líneas vacías sobrantes al principio y al final. */
export function cleanVoiceText(text: string): string {
  return text.replace(/\r\n?/g, '\n').trim()
}

type VoiceLike = { plain: string; createdAt: string }

/** Las que tienen todas las palabras buscadas, sin mirar mayúsculas ni tildes. */
export function matchesQuery(note: VoiceLike, query: string): boolean {
  const words = normalizeText(query).split(' ').filter(Boolean)
  if (!words.length) return true
  const text = normalizeText(note.plain)
  return words.every((w) => text.includes(w))
}

export interface VoiceFilter {
  texto?: string
  /** Día inicial, YYYY-MM-DD (incluido). */
  desde?: string
  /** Día final, YYYY-MM-DD (incluido). */
  hasta?: string
  limite?: number
}

/** Busca notas de voz por texto y por días (todo opcional). Las más recientes primero. */
export function filterVoiceNotes<T extends VoiceLike>(notes: T[], f: VoiceFilter = {}): T[] {
  const limit = Math.max(1, Math.min(Math.floor(f.limite ?? 20), 100))
  return notes
    .filter((n) => {
      const day = toDay(new Date(n.createdAt))
      if (f.desde && day < f.desde) return false
      if (f.hasta && day > f.hasta) return false
      return matchesQuery(n, f.texto ?? '')
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit)
}

/** Agrupa por día (hora local), de más reciente a más antiguo. */
export function groupByDay<T extends { createdAt: string }>(notes: T[]): { day: string; notes: T[] }[] {
  const sorted = [...notes].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const groups: { day: string; notes: T[] }[] = []
  for (const n of sorted) {
    const day = toDay(new Date(n.createdAt))
    const last = groups[groups.length - 1]
    if (last?.day === day) last.notes.push(n)
    else groups.push({ day, notes: [n] })
  }
  return groups
}

/** Nombre del día en la lista: «Hoy», «Ayer» o «lunes, 22 de diciembre». */
export function dayHeading(day: string, today: string, yesterday: string): string {
  if (day === today) return 'Hoy'
  if (day === yesterday) return 'Ayer'
  const [y, m, d] = day.split('-').map(Number)
  const date = new Date(y, m - 1, d)
  const opts: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long' }
  if (String(y) !== today.slice(0, 4)) opts.year = 'numeric'
  const s = date.toLocaleDateString('es-ES', opts)
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** Borrador de la ventanita: lo que había escrito, guardado mientras cambia. */
export interface VoiceDraft {
  text: string
  privada: boolean
  at: string
}

export function parseDraft(v: string | null | undefined): VoiceDraft | null {
  try {
    const d = JSON.parse(v ?? 'null')
    if (!d || typeof d.text !== 'string' || !d.text.trim()) return null
    return { text: d.text, privada: !!d.privada, at: typeof d.at === 'string' ? d.at : new Date().toISOString() }
  } catch {
    return null
  }
}

/** Atajo de Electron («Control+Alt+Command+N») en símbolos de Mac: «⌃⌥⌘N». */
export function shortcutSymbols(acc: string | null): string | null {
  if (!acc) return null
  const map: Record<string, string> = {
    Control: '⌃', Ctrl: '⌃', Alt: '⌥', Option: '⌥', Shift: '⇧', Command: '⌘', Cmd: '⌘', CommandOrControl: '⌘', Meta: '⌘',
    Space: 'Espacio', Return: '↩', Enter: '↩', Escape: 'Esc', Up: '↑', Down: '↓', Left: '←', Right: '→', Backspace: '⌫', Delete: '⌦', Tab: '⇥'
  }
  return acc
    .split('+')
    .map((p) => map[p] ?? p)
    .join('')
}

const MOD_ORDER = ['Control', 'Alt', 'Shift', 'Command'] as const

/**
 * Atajo a partir de una tecla pulsada en Ajustes. Devuelve null mientras solo haya modificadores,
 * o si falta alguno: un atajo global necesita al menos Ctrl, Opción o Cmd para no chocar al escribir.
 */
export function shortcutFromKey(e: { key: string; code: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }): string | null {
  const key = keyName(e.code, e.key)
  if (!key) return null
  const mods: string[] = []
  if (e.ctrlKey) mods.push('Control')
  if (e.altKey) mods.push('Alt')
  if (e.shiftKey) mods.push('Shift')
  if (e.metaKey) mods.push('Command')
  if (!mods.some((m) => m !== 'Shift')) return null
  return [...MOD_ORDER.filter((m) => mods.includes(m)), key].join('+')
}

/** Nombre de la tecla para Electron, por su posición (con Opción pulsada, `key` da símbolos raros). */
function keyName(code: string, key: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3)
  if (/^Digit[0-9]$/.test(code)) return code.slice(5)
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code
  const named: Record<string, string> = {
    Space: 'Space', Enter: 'Return', Tab: 'Tab', Backspace: 'Backspace', Delete: 'Delete',
    ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
    Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Backquote: '`'
  }
  if (named[code]) return named[code]
  if (['Control', 'Alt', 'Shift', 'Meta', 'CapsLock', 'Fn', 'Escape'].includes(key)) return null
  return null
}

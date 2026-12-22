import { addDays, diffDays, formatDayLong, parseDay, toDay } from './dates'

/** Menciones con @ dentro de una nota: una fecha (id = YYYY-MM-DD), otra nota (id = la nota) o un ticket de Jira (id = ROAD-12). */
export type MentionKind = 'date' | 'note' | 'jira'

/** Un ticket de Jira que se puede mencionar. */
export interface MentionTicket {
  key: string
  title: string
  /** Ya terminado: sale detrás de los demás. */
  done?: boolean
}

/** Una opción del menú que sale al escribir @. */
export interface MentionOption {
  kind: MentionKind
  id: string
  label: string
  /** Texto gris a la derecha. */
  hint?: string
  /** Al ponerla se abre el calendario para elegir el día. */
  pick?: boolean
}

const UNTITLED = 'Sin título'
export const PRIVATE_MENTION = 'una nota privada'

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado']
const NAMED: [string, number][] = [
  ['hoy', 0],
  ['manana', 1],
  ['pasado manana', 2],
  ['ayer', -1]
]

/** Día real, o null si no existe (31 de febrero). Sin año: el de ahora, o el que viene si ya pasó hace tiempo. */
function makeDay(d: number, m: number, y: number | null, today: string): string | null {
  const year = y ?? parseDay(today).getFullYear()
  const date = new Date(year, m - 1, d)
  if (date.getMonth() !== m - 1 || date.getDate() !== d) return null
  const day = toDay(date)
  return y === null && diffDays(today, day) < -60 ? makeDay(d, m, year + 1, today) : day
}

/** Los días que encajan con lo escrito: «hoy», «viernes», «en 3 días», «22 dic», «22/12»… */
export function parseDateQuery(query: string, today: string): string[] {
  const q = norm(query).replace(/^(?:el )?(?:(?:este|proximo) )?(?=\S)/, '')
  if (!q) return []
  const out: string[] = []
  for (const [word, n] of NAMED) if (word.startsWith(q)) out.push(addDays(today, n))
  if (q.length >= 2)
    WEEKDAYS.forEach((w, i) => {
      if (w.startsWith(q)) out.push(addDays(today, (i - parseDay(today).getDay() + 7) % 7 || 7))
    })
  const inN = /^en (\d{1,3}) (dias?|semanas?)$/.exec(q)
  if (inN) out.push(addDays(today, Number(inN[1]) * (inN[2].startsWith('s') ? 7 : 1)))
  const num = /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}|\d{2}))?$/.exec(q)
  const long = /^(\d{1,2}) (?:de )?([a-z]{3,})(?: (?:de )?(\d{4}))?$/.exec(q)
  const month = num ? Number(num[2]) : long ? MONTHS.findIndex((m) => m.startsWith(long[2])) + 1 : 0
  const hit = num ?? long
  if (hit && month) {
    const y = hit[3] ? Number(hit[3]) + (hit[3].length === 2 ? 2000 : 0) : null
    const day = makeDay(Number(hit[1]), month, y, today)
    if (day) out.push(day)
  }
  return [...new Set(out)]
}

/** Cómo se ve la fecha en la nota: «Hoy», «Mañana», «mar, 22 dic» (con el año si no es este). */
export function dateMentionLabel(day: string, today: string): string {
  const n = diffDays(today, day)
  if (n === 0) return 'Hoy'
  if (n === 1) return 'Mañana'
  if (n === -1) return 'Ayer'
  const d = parseDay(day)
  const sameYear = d.getFullYear() === parseDay(today).getFullYear()
  return d.toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })
}

/** Cómo queda la mención en el texto que se busca y que lee Claude. Las fechas, completas: «hoy» dejaría de ser cierto mañana. */
export function mentionText(kind: MentionKind, id: string, label: string): string {
  if (kind === 'date') return `${formatDayLong(id)} de ${parseDay(id).getFullYear()}`
  if (kind === 'jira') return label ? `${id} ${label}` : id
  return `@${label || UNTITLED}`
}

/** Lo que se ofrece al escribir @: primero fechas, después notas y tickets de Jira. */
export function mentionOptions(
  query: string,
  notes: { id: string; title: string }[],
  currentId: string,
  today: string,
  tickets: MentionTicket[] = []
): MentionOption[] {
  const q = norm(query)
  // «@ algo» (espacio justo después) no es una mención.
  if (/^\s/.test(query)) return []
  const days = q ? parseDateQuery(q, today).slice(0, 3) : [today, addDays(today, 1)]
  const dates: MentionOption[] = days.map((day) => {
    const label = dateMentionLabel(day, today)
    return { kind: 'date', id: day, label: label[0].toUpperCase() + label.slice(1), hint: formatDayLong(day) }
  })
  if (!q || 'elegir fecha'.startsWith(q) || 'fecha'.startsWith(q)) dates.push({ kind: 'date', id: today, label: 'Elegir fecha…', pick: true })
  const words = q.split(' ').filter(Boolean)
  const found = notes
    .filter((n) => n.id !== currentId)
    .map((n) => ({ n, t: norm(n.title || UNTITLED) }))
    .filter(({ t }) => words.every((w) => t.includes(w)))
  const starts = (t: string) => (q && t.startsWith(q) ? 0 : 1)
  found.sort((a, b) => starts(a.t) - starts(b.t))
  const jira = tickets
    .map((t) => ({ t, k: norm(t.key), text: norm(`${t.key} ${t.title}`) }))
    .filter(({ text }) => words.every((w) => text.includes(w)))
    // Primero el ticket cuya clave es justo lo escrito, luego los que empiezan así, y los terminados al final.
    .map((x) => ({ ...x, rank: (x.k === q ? 0 : x.k.startsWith(q) || x.text.startsWith(q) ? 1 : 2) + (x.t.done ? 3 : 0) }))
    .sort((a, b) => a.rank - b.rank)
    .slice(0, q ? 6 : 3)
    .map(({ t }): MentionOption => ({ kind: 'jira', id: t.key, label: t.title, hint: t.key }))
  return [...dates, ...found.slice(0, 6).map(({ n }): MentionOption => ({ kind: 'note', id: n.id, label: n.title || UNTITLED })), ...jira]
}

/** Notas mencionadas en el contenido guardado de una nota. */
export function mentionedNotes(contentJson: string): { id: string; label: string }[] {
  const out: { id: string; label: string }[] = []
  const walk = (n: { type?: string; attrs?: Record<string, unknown>; content?: unknown[] } | null) => {
    if (!n || typeof n !== 'object') return
    if (n.type === 'mention' && n.attrs?.kind === 'note') out.push({ id: String(n.attrs.id), label: String(n.attrs.label ?? '') })
    if (Array.isArray(n.content)) n.content.forEach((c) => walk(c as Parameters<typeof walk>[0]))
  }
  try {
    walk(JSON.parse(contentJson))
  } catch {
    /* nota vacía o de texto suelto: no hay menciones */
  }
  return out
}

/**
 * El texto de una nota tal como puede verlo la IA: si menciona una nota privada (o que ya no existe),
 * no aparece su título. Úsalo siempre que el texto vaya a la IA.
 */
export function textForAi(
  note: { plain: string; contentJson: string },
  getNote: (id: string) => { aiReadable: boolean } | null
): string {
  return mentionedNotes(note.contentJson)
    .filter((m) => !getNote(m.id)?.aiReadable)
    .map((m) => mentionText('note', m.id, m.label))
    .sort((a, b) => b.length - a.length)
    .reduce((text, title) => text.replaceAll(title, PRIVATE_MENTION), note.plain)
}

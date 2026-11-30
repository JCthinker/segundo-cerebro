import type { ActionRun } from './types'
import { formatRelative, toDay } from './dates'

export interface PastChat {
  id: string
  title: string
  /** «hoy 10:42», «ayer 18:05», «lunes 24, 09:10»… */
  when: string
  /** Cuántos mensajes le escribiste. */
  messages: number
}

const hhmm = (d: Date) => d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })

function whenLabel(iso: string, now: Date): string {
  const d = new Date(iso)
  const day = toDay(d)
  const rel = formatRelative(toDay(now), day)
  if (rel === 'hoy' || rel === 'ayer') return `${rel} ${hhmm(d)}`
  return `${d.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'short' })}, ${hhmm(d)}`
}

/** Las conversaciones de verdad con Claude (no los planes sin lanzar ni las vacías), de la más reciente a la más antigua. */
export function pastChats(runs: ActionRun[], now = new Date()): PastChat[] {
  return runs
    .filter((r) => r.status !== 'planned' && r.log.some((e) => e.type === 'user' || e.type === 'text' || e.type === 'result'))
    .map((r) => ({
      id: r.id,
      title: r.goal,
      at: r.log.at(-1)?.at ?? r.createdAt,
      messages: r.log.filter((e) => e.type === 'user').length
    }))
    .sort((a, b) => b.at.localeCompare(a.at))
    .map(({ at, ...c }) => ({ ...c, when: whenLabel(at, now) }))
}

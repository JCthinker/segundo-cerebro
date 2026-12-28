/**
 * Orden a mano de las tareas del dashboard. Se guarda una sola lista de claves (tareas y avisos)
 * y cada bloque (Hoy, Mañana…) se ordena según ella: lo que ya colocaste va en tu orden y
 * lo nuevo entra detrás, en el orden de siempre.
 */
import { reorderIds } from './notes'

/** Clave de un aviso del flujo de producto, para no confundirla con la de una tarea. */
export const flowOrderKey = (key: string): string => `flow:${key}`

export function applyOrder<T>(list: T[], keyOf: (t: T) => string, saved: string[]): T[] {
  if (!saved.length) return list
  const pos = new Map(saved.map((k, i) => [k, i]))
  return list
    .map((t, i) => ({ t, i, p: pos.get(keyOf(t)) }))
    .sort((a, b) => {
      if (a.p !== undefined && b.p !== undefined) return a.p - b.p
      if (a.p !== undefined) return -1
      if (b.p !== undefined) return 1
      return a.i - b.i
    })
    .map((x) => x.t)
}

/**
 * Lista nueva para guardar al soltar `drag` antes o después de `target`.
 * `shown` son todas las claves del dashboard en el orden en que se ven, bloque a bloque.
 */
export function moveInOrder(shown: string[], drag: string, target: string, place: 'before' | 'after'): string[] {
  if (drag === target) return shown
  return reorderIds(shown, drag, target, place)
}

/**
 * Lo que cambia en una tarea al soltarla en otro bloque: la fecha de ese día (null en «Sin fecha»).
 * Si tenía días de preparación se quitan, para que salga justo en el día donde la has dejado.
 */
export function moveToDay(item: { prepDays: number }, due: string | null): { dueDate: string | null; prepDays?: number } {
  return item.prepDays > 0 ? { dueDate: due, prepDays: 0 } : { dueDate: due }
}

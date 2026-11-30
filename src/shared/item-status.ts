import type { Item, ItemStatus } from './types'

/** Lo que pasa cuando el usuario le pide a Claude descartar algo sin dar motivo. */
export const DEFAULT_DISMISS_REASON = 'Descartada en la conversación con Claude'

/**
 * Cambios que Claude pide sobre una tarea, listos para guardar.
 * Al descartar siempre queda un motivo: de ahí aprende qué no volver a proponer.
 */
export function itemPatchFromClaude(a: {
  status?: ItemStatus
  reason?: string
  dueDate?: string | null
  title?: string
}): Partial<Item> {
  const patch: Partial<Item> = {}
  if (a.status !== undefined) patch.status = a.status
  if (a.dueDate !== undefined) patch.dueDate = a.dueDate
  if (a.title !== undefined && a.title.trim()) patch.title = a.title.trim()
  if (a.status === 'dismissed') patch.dismissReason = a.reason?.trim() || DEFAULT_DISMISS_REASON
  return patch
}

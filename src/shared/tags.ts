/**
 * Etiqueta de cada tarea: «Producto» si tiene que ver con Jira (ROAD, FP) y «JC» si es algo tuyo.
 */
import type { Item, ItemTag } from './types'

export const TAG_LABEL: Record<ItemTag, string> = { producto: 'Producto', jc: 'JC' }

const JIRA_KEY = /\b(ROAD|FP)-\d+\b/

/** La que le pusiste tú; si no, se deduce: menciona Jira o viene de Jira → Producto; si no → JC. */
export function itemTag(item: Pick<Item, 'title' | 'context' | 'sourceRef' | 'sourceTool'> & { tag?: ItemTag | null }): ItemTag {
  if (item.tag) return item.tag
  if (/jira/i.test(item.sourceTool ?? '')) return 'producto'
  if ([item.title, item.sourceRef, item.context].some((t) => t && JIRA_KEY.test(t))) return 'producto'
  if (/atlassian\.net/i.test(item.sourceRef ?? '')) return 'producto'
  return 'jc'
}

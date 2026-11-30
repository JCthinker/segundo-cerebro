/**
 * Novedades: lo nuevo de tus herramientas (Slack, correo, Drive, Jira…) que Claude ha leído
 * y clasificado, a la espera de que digas qué hacer con ello.
 */

/** Qué propone Claude: añadirlo a algo que ya existe, crear un encargo, llevarlo a producto o nada. */
export type NewsAction = 'add' | 'encargo' | 'product' | 'noise'

export interface NewsTarget {
  /** 'item': una tarea o encargo tuyo; 'road': una iniciativa de Jira ROAD. */
  kind: 'item' | 'road'
  id: string
  title: string
}

export interface NewsEntry {
  id: string
  at: string
  /** Enlace o identificador del mensaje, para no volver a leerlo. */
  ref: string
  tool: string
  from: string | null
  /** Qué ha pasado, en una frase. */
  summary: string
  action: NewsAction
  /** Para «add»: dónde añadirlo. */
  target: NewsTarget | null
  /** Para «encargo» o «product»: el título propuesto. */
  title: string | null
  why: string
  /** Contexto para entenderlo: qué se ha dicho, quién lo pide y por qué te afecta. */
  context?: string | null
  /** Lo que dice el original, copiado tal cual (un trozo corto). */
  quote?: string | null
}

/** Pregunta a Claude cuando una novedad no se entiende con lo que hay. */
export function explainNewsPrompt(n: NewsEntry): string {
  const bits = [
    `Explícame esta novedad de ${n.tool}${n.from ? ` (de ${n.from})` : ''}: «${n.summary}».`,
    n.context ? `Lo que sé: ${n.context}` : null,
    n.quote ? `El original dice: «${n.quote}».` : null,
    `Origen: ${n.ref}.`,
    'Lee el original (solo lectura) y cuéntame en pocas frases qué ha pasado, qué se espera de mí y por qué importa. No escribas ni envíes nada.'
  ]
  return bits.filter(Boolean).join(' ')
}

export const NEWS_ACTION_LABEL: Record<NewsAction, string> = {
  add: 'Añadir a',
  encargo: 'Nuevo encargo',
  product: 'Para producto',
  noise: 'Sin importancia'
}

/** Recuerda lo ya leído (los más recientes primero), sin crecer sin límite. */
export function rememberSeen(seen: string[], refs: string[], max = 600): string[] {
  const fresh = refs.map((r) => r.trim()).filter((r) => r && !seen.includes(r))
  return [...fresh, ...seen].slice(0, max)
}

/** Lo que entra en la bandeja: sin ruido, sin repetidos y sin lo ya visto. */
export function acceptNews(incoming: NewsEntry[], pending: NewsEntry[], seen: string[]): NewsEntry[] {
  const known = new Set([...seen, ...pending.map((p) => p.ref)])
  const out: NewsEntry[] = []
  for (const n of incoming) {
    if (n.action === 'noise' || !n.ref || known.has(n.ref)) continue
    known.add(n.ref)
    out.push(n)
  }
  return out
}


/** Lo que entra en tu lista a partir de un mensaje leído. */
export interface NewsTaskDraft {
  kind: 'task' | 'promise'
  title: string
  context: string
  /** Para el contexto que va a Jira: el ticket ROAD donde añadirlo (se puede cambiar desde la tarea). */
  targetKey: string | null
  tag: 'producto' | null
}

/**
 * Cada mensaje leído se convierte en una tarea de tu lista, sin pasar por un buzón:
 * - alguien te pide algo → tarea tuya;
 * - contexto para un ticket ROAD → tarea «Añadir contexto», con el ticket propuesto;
 * - idea que no encaja en ninguna iniciativa → tarea «Proponer iniciativa nueva»;
 * - contexto para una tarea tuya → se le añade a esa tarea directamente (appendTo);
 * - ruido → nada.
 */
export function newsToTask(n: NewsEntry): { draft: NewsTaskDraft } | { appendTo: string } | null {
  const about = [n.summary, n.context].filter(Boolean).join('\n\n')
  if (n.action === 'noise') return null
  if (n.action === 'add' && n.target?.kind === 'item') return { appendTo: n.target.id }
  if (n.action === 'add' && n.target?.kind === 'road')
    return { draft: { kind: 'task', title: `Añadir contexto: ${n.summary}`, context: about, targetKey: n.target.id, tag: 'producto' } }
  if (n.action === 'product')
    return {
      draft: {
        kind: 'task',
        title: `Proponer iniciativa nueva en ROAD: ${n.title ?? n.summary}`,
        context: `${withFrom(about, n.from)}\n\nMira si encaja en alguna iniciativa que ya exista; si no, prepara cómo crearla en Backlog (problema y KPI).`,
        targetKey: null,
        tag: 'producto'
      }
    }
  return { draft: { kind: 'promise', title: n.title ?? n.summary, context: withFrom(about, n.from), targetKey: null, tag: null } }
}

/** Quién lo pidió va en el propio contexto de la tarea. */
function withFrom(about: string, from: string | null): string {
  return from ? `De ${from}. ${about}` : about
}

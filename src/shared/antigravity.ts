/** Antigravity (Google): sus modelos se pueden elegir para leer y decidir. Aquí, solo la lógica; se ejecuta en main/agent/antigravity.ts. */
const PREFIX = 'agy:'

export interface AntigravityStatus {
  installed: boolean
  models: { id: string; label: string }[]
  /** Por qué no se pudo usar la última vez (ese trabajo lo hizo Claude). */
  error: string | null
}

/** El modelo de Antigravity que hay detrás de una opción de Ajustes («agy:gemini-…»), o null si es de Claude. */
export function antigravityModel(id: string | null | undefined): string | null {
  if (!id?.startsWith(PREFIX)) return null
  const slug = id.slice(PREFIX.length)
  return /^[a-z0-9][\w.-]*$/i.test(slug) ? slug : null
}

/** Lee la lista de «agy models»: en cada línea, el identificador y su nombre separados por espacios. */
export function parseModels(out: string): AntigravityStatus['models'] {
  const models: AntigravityStatus['models'] = []
  for (const line of out.split('\n')) {
    const m = /^\s*([a-z0-9][\w.-]*-[\w.-]*)(?:\s{2,}|\t+)(\S.*?)\s*$/i.exec(line)
    if (m) models.push({ id: PREFIX + m[1], label: m[2] })
  }
  return models
}

/** Saca la respuesta de «agy --output-format json». Lanza un error si falló o si no trae lo que se pidió. */
export function parseAnswer(out: string, schema?: Record<string, unknown>): { text: string; structured: unknown } {
  const line = out.trim().split('\n').reverse().find((l) => l.trim().startsWith('{'))
  let r: { status?: string; response?: string; error?: unknown; structured_output?: unknown }
  try {
    r = JSON.parse(line ?? '')
  } catch {
    throw new Error('Antigravity no devolvió una respuesta.')
  }
  if (r.status !== 'SUCCESS') throw new Error(typeof r.error === 'string' ? r.error : `Antigravity terminó con estado ${r.status ?? 'desconocido'}`)
  if (schema) {
    const s = r.structured_output
    const required = Array.isArray(schema.required) ? (schema.required as string[]) : []
    const props = (schema.properties ?? {}) as Record<string, { type?: unknown }>
    const ok =
      !!s &&
      typeof s === 'object' &&
      required.every((k) => k in s && (props[k]?.type !== 'array' || Array.isArray((s as Record<string, unknown>)[k])))
    if (!ok) throw new Error('Antigravity no devolvió el formato esperado.')
  }
  return { text: r.response ?? '', structured: r.structured_output ?? null }
}

/** Traduce los fallos habituales a algo comprensible. */
export function antigravityError(m: string): string {
  if (/ENOENT/.test(m)) return 'Antigravity no está instalado en este Mac.'
  if (/authenticat|not logged|sign in|login|401/i.test(m)) return 'Antigravity no tiene la sesión iniciada. Abre una terminal, ejecuta «agy» y entra con tu cuenta de Google.'
  if (/quota|rate limit|429|exhausted/i.test(m)) return 'Has llegado al límite de uso de Antigravity.'
  if (/unknown model|invalid model|model .*not found|available models/i.test(m)) return 'Ese modelo ya no está en Antigravity. Elige otro.'
  if (/ETIMEDOUT|timed? ?out/i.test(m)) return 'Antigravity tardó demasiado en responder.'
  return m.length > 200 ? m.slice(0, 200) + '…' : m
}

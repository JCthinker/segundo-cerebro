// Decide qué hacer cuando se pega algo en una nota.

/** Lado más largo (en píxeles) con el que se guardan las imágenes pegadas. */
export const MAX_IMAGE_SIDE = 1600

/**
 * ¿Hay que pegar el contenido como imagen?
 * Sí cuando el portapapeles trae una imagen y no trae texto. Si trae texto
 * (por ejemplo, al copiar celdas de Excel, que también ponen una foto de la
 * tabla), se pega el texto o la tabla en vez de la foto.
 */
export function shouldPasteAsImage(types: { mime: string }[], plainText: string): boolean {
  const hasImage = types.some((t) => t.mime.startsWith('image/'))
  return hasImage && plainText.trim() === ''
}

/** Tamaño final de la imagen para que su lado más largo no pase de `max`. */
export function fitSize(width: number, height: number, max = MAX_IMAGE_SIDE): { width: number; height: number } {
  const longest = Math.max(width, height)
  if (longest <= max || longest === 0) return { width, height }
  const k = max / longest
  return { width: Math.round(width * k), height: Math.round(height * k) }
}

// ---------- imágenes en la conversación con Claude ----------

/** Cuántas imágenes se pueden pegar en un mismo mensaje. */
export const MAX_CHAT_IMAGES = 6

const CLAUDE_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const
type ClaudeImageType = (typeof CLAUDE_IMAGE_TYPES)[number]

export type MessageBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: ClaudeImageType; data: string } }

/** Convierte una imagen «data:image/…;base64,…» en el formato que entiende Claude. Null si no es válida. */
export function imageBlock(dataUrl: string): MessageBlock | null {
  const m = /^data:(image\/[a-z+]+);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl)
  if (!m || !(CLAUDE_IMAGE_TYPES as readonly string[]).includes(m[1])) return null
  return { type: 'image', source: { type: 'base64', media_type: m[1] as ClaudeImageType, data: m[2] } }
}

/** El mensaje para Claude: primero las imágenes (como mucho MAX_CHAT_IMAGES) y luego el texto. Sin imágenes, solo el texto. */
export function messageContent(text: string, images: string[] = []): string | MessageBlock[] {
  const blocks = images
    .slice(0, MAX_CHAT_IMAGES)
    .map(imageBlock)
    .filter((b): b is MessageBlock => b !== null)
  if (!blocks.length) return text
  return [...blocks, { type: 'text', text }]
}

/** Las imágenes válidas para guardar en la conversación. */
export function cleanImages(images: unknown): string[] {
  return Array.isArray(images) ? images.filter((i): i is string => typeof i === 'string' && imageBlock(i) !== null).slice(0, MAX_CHAT_IMAGES) : []
}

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

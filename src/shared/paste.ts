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

// ---------- CSV pegado como texto ----------

const CSV_DELIMITERS = ['\t', ';', ','] as const

/** Parte el texto en filas y celdas con el separador dado, respetando las comillas. */
function splitCsv(text: string, sep: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"'
        i++
      } else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"' && cell === '') quoted = true
    else if (c === sep) {
      row.push(cell)
      cell = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += c
  }
  row.push(cell)
  rows.push(row)
  return rows.filter((r) => r.some((c) => c.trim() !== ''))
}

/**
 * Si el texto pegado es un CSV (separado por comas, punto y coma o tabuladores),
 * devuelve sus filas para pegarlo como tabla. Null si parece texto normal:
 * hace falta al menos dos filas y que todas tengan el mismo número de columnas (2 o más).
 */
export function parseCsv(text: string): string[][] | null {
  const clean = text.replace(/^﻿/, '').trim()
  if (!clean.includes('\n') && !clean.includes('\r')) return null
  for (const sep of CSV_DELIMITERS) {
    const rows = splitCsv(clean, sep)
    if (rows.length < 2) continue
    const cols = rows[0].length
    if (cols < 2 || !rows.every((r) => r.length === cols)) continue
    return rows.map((r) => r.map((c) => c.trim()))
  }
  return null
}

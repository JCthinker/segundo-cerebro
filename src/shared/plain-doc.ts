/** Documento TipTap mínimo a partir de texto plano (un párrafo por línea). */
export function textToDoc(text: string): string {
  return JSON.stringify({
    type: 'doc',
    content: text.split('\n').map((line) => (line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' }))
  })
}

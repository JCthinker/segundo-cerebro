import { describe, expect, it } from 'vitest'
import { attachmentsLabel, attachmentsNote, cleanFiles, MAX_CHAT_FILES } from '../src/shared/attachments'

describe('archivos adjuntos en el chat', () => {
  it('acepta cualquier tipo de archivo de tu Mac', () => {
    expect(cleanFiles(['/Users/ana/informe.pdf', '/Users/ana/datos.xlsx', '~/notas.docx'])).toEqual(['/Users/ana/informe.pdf', '/Users/ana/datos.xlsx', '~/notas.docx'])
  })
  it('descarta lo que no es una ruta y no repite', () => {
    expect(cleanFiles(['/a.pdf', '/a.pdf', 'hola', 42, null, 'https://x.com/a.pdf'])).toEqual(['/a.pdf'])
    expect(cleanFiles(undefined)).toEqual([])
    expect(cleanFiles('/a.pdf')).toEqual([])
  })
  it('como mucho MAX_CHAT_FILES', () => {
    expect(cleanFiles(Array.from({ length: 20 }, (_, i) => `/f${i}.txt`))).toHaveLength(MAX_CHAT_FILES)
  })
  it('a Claude le dice dónde están los archivos', () => {
    expect(attachmentsNote([])).toBe('')
    const note = attachmentsNote(['/Users/ana/informe.pdf'])
    expect(note).toContain('- /Users/ana/informe.pdf')
    expect(note).toContain('Jira')
  })
  it('en el historial se ven por su nombre', () => {
    expect(attachmentsLabel(['/Users/ana/informe.pdf', '/b/datos.xlsx'])).toBe(' [adjuntos: informe.pdf, datos.xlsx]')
    expect(attachmentsLabel([])).toBe('')
  })
})

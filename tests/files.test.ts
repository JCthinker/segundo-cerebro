import { describe, expect, it } from 'vitest'
import { fileName, isImagePath, localPath, opensSafely, writtenFile } from '../src/shared/files'
import type { RunLogEntry } from '../src/shared/types'

const tool = (toolName: string, input: unknown): RunLogEntry => ({ at: '2026-11-30T10:00:00Z', type: 'tool', text: toolName, toolName, input })

describe('localPath', () => {
  it('reconoce rutas de tu Mac', () => {
    expect(localPath('/Users/ana/informe.xlsx')).toBe('/Users/ana/informe.xlsx')
    expect(localPath('~/Desktop/nota.md')).toBe('~/Desktop/nota.md')
    expect(localPath('file:///Users/ana/Mi%20informe.pdf')).toBe('/Users/ana/Mi informe.pdf')
    expect(localPath('</Users/ana/a b.txt>')).toBe('/Users/ana/a b.txt')
  })
  it('no confunde enlaces web ni texto normal con archivos', () => {
    expect(localPath('https://example.com/a.pdf')).toBeNull()
    expect(localPath('informe.xlsx')).toBeNull()
    expect(localPath('/')).toBeNull()
    expect(localPath('//cdn.example.com/x.png')).toBeNull()
    expect(localPath('/a\n/b')).toBeNull()
    expect(localPath(undefined)).toBeNull()
  })
})

describe('archivos', () => {
  it('saca el nombre y sabe si es imagen', () => {
    expect(fileName('/Users/ana/informe.xlsx')).toBe('informe.xlsx')
    expect(fileName('/Users/ana/carpeta/')).toBe('carpeta')
    expect(isImagePath('/a/foto.PNG')).toBe(true)
    expect(isImagePath('/a/informe.pdf')).toBe(false)
  })
  it('no abre directamente lo que ejecutaría algo', () => {
    expect(opensSafely('/a/informe.pdf')).toBe(true)
    expect(opensSafely('/a/script.sh')).toBe(false)
    expect(opensSafely('/Applications/Algo.app/')).toBe(false)
  })
  it('detecta los archivos que Claude crea o cambia', () => {
    expect(writtenFile(tool('Write', { file_path: '/Users/ana/resumen.md', content: 'x' }))).toBe('/Users/ana/resumen.md')
    expect(writtenFile(tool('Edit', { file_path: '/Users/ana/a.txt' }))).toBe('/Users/ana/a.txt')
    expect(writtenFile(tool('NotebookEdit', { notebook_path: '/Users/ana/n.ipynb' }))).toBe('/Users/ana/n.ipynb')
    expect(writtenFile(tool('Read', { file_path: '/Users/ana/a.txt' }))).toBeNull()
    expect(writtenFile({ ...tool('Write', { file_path: '/a.txt' }), type: 'denied' })).toBeNull()
  })
})

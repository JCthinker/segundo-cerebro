import { describe, expect, it } from 'vitest'
import { asPage, designFileName, insideFolder, isHtmlPath, linkAction } from '../src/shared/designs'
import { DESIGN_TOOL, writtenFile } from '../src/shared/files'

const folder = '/Users/ana/Library/Application Support/segundo-cerebro/disenos'

describe('diseños', () => {
  it('nombra el archivo por su título', () => {
    expect(designFileName('Pantalla de pagos v2')).toBe('pantalla-de-pagos-v2.html')
    expect(designFileName('Propuesta: alta de clientes (móvil)')).toBe('propuesta-alta-de-clientes-movil.html')
    expect(designFileName('¿¡!?')).toBe('diseno.html')
    expect(designFileName('a'.repeat(100))).toBe('a'.repeat(60) + '.html')
  })

  it('reconoce páginas web y la carpeta de diseños', () => {
    expect(isHtmlPath('/a/b.html')).toBe(true)
    expect(isHtmlPath('/a/b.HTM')).toBe(true)
    expect(isHtmlPath('/a/b.pdf')).toBe(false)
    expect(insideFolder(`${folder}/pagos.html`, folder)).toBe(true)
    expect(insideFolder(`${folder}/../secreto.html`, folder)).toBe(false)
    expect(insideFolder('/Users/ana/otra.html', folder)).toBe(false)
  })

  it('envuelve un trozo de HTML en una página completa y deja intacta una página entera', () => {
    const page = asPage('<h1>Hola</h1>', 'Pagos <v2>')
    expect(page).toMatch(/^<!DOCTYPE html>/)
    expect(page).toContain('<h1>Hola</h1>')
    expect(page).toContain('<title>Pagos v2</title>')
    expect(page).toContain('charset="utf-8"')
    const full = '<!doctype html><html><body>x</body></html>'
    expect(asPage(full, 'x')).toBe(full)
    expect(asPage('<html lang="es"><body>x</body></html>', 'x')).toBe('<html lang="es"><body>x</body></html>')
  })

  it('las webs van al navegador, otras pantallas del prototipo se quedan y lo demás se bloquea', () => {
    expect(linkAction('https://finletic.com', folder)).toBe('browser')
    expect(linkAction(`file://${encodeURI(folder)}/paso-2.html#arriba`, folder)).toBe('stay')
    expect(linkAction('file:///etc/passwd', folder)).toBe('block')
    expect(linkAction(`file://${encodeURI(folder)}/script.sh`, folder)).toBe('block')
    expect(linkAction('javascript:alert(1)', folder)).toBe('block')
  })

  it('en el chat, el paso del diseño sale como tarjeta del archivo', () => {
    const e = { at: '2026-12-22T10:00:00Z', type: 'tool' as const, text: DESIGN_TOOL, toolName: DESIGN_TOOL, input: { title: 'Pagos', file: `${folder}/pagos.html` } }
    expect(writtenFile(e)).toBe(`${folder}/pagos.html`)
    expect(writtenFile({ ...e, input: { title: 'Pagos' } })).toBeNull()
  })
})

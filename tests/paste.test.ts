import { describe, expect, it } from 'vitest'
import { fitSize, shouldPasteAsImage } from '../src/shared/paste'

describe('pegar en notas', () => {
  it('una captura de pantalla se pega como imagen', () => {
    expect(shouldPasteAsImage([{ mime: 'image/png' }], '')).toBe(true)
  })
  it('celdas de Excel (texto + foto) se pegan como tabla, no como foto', () => {
    expect(shouldPasteAsImage([{ mime: 'image/png' }], 'a\tb\n1\t2')).toBe(false)
  })
  it('sin imagen no hay nada que pegar como imagen', () => {
    expect(shouldPasteAsImage([], '')).toBe(false)
    expect(shouldPasteAsImage([{ mime: 'text/plain' }], '')).toBe(false)
  })
  it('las imágenes grandes se reducen manteniendo la proporción', () => {
    expect(fitSize(3200, 1600)).toEqual({ width: 1600, height: 800 })
    expect(fitSize(1000, 4000)).toEqual({ width: 400, height: 1600 })
    expect(fitSize(800, 600)).toEqual({ width: 800, height: 600 })
  })
})

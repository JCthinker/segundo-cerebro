import { describe, expect, it } from 'vitest'
import { cleanImages, fitSize, imageBlock, MAX_CHAT_IMAGES, messageContent, parseCsv, shouldPasteAsImage } from '../src/shared/paste'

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

describe('imágenes para Claude', () => {
  const png = 'data:image/png;base64,iVBORw0KGgo='
  const webp = 'data:image/webp;base64,UklGRg=='
  it('sin imágenes, el mensaje es solo el texto', () => {
    expect(messageContent('hola')).toBe('hola')
    expect(messageContent('hola', [])).toBe('hola')
  })
  it('con imágenes, van primero y luego el texto', () => {
    expect(messageContent('¿qué es esto?', [png, webp])).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } },
      { type: 'image', source: { type: 'base64', media_type: 'image/webp', data: 'UklGRg==' } },
      { type: 'text', text: '¿qué es esto?' }
    ])
  })
  it('ignora lo que no es una imagen que Claude entienda', () => {
    expect(imageBlock('data:image/tiff;base64,AAAA')).toBeNull()
    expect(imageBlock('https://ejemplo.com/foto.png')).toBeNull()
    expect(cleanImages([png, 'basura', 3, webp])).toEqual([png, webp])
    expect(cleanImages('nada')).toEqual([])
  })
  it('no deja mandar más de la cuenta', () => {
    expect(cleanImages(Array(MAX_CHAT_IMAGES + 3).fill(png))).toHaveLength(MAX_CHAT_IMAGES)
  })
})

describe('pegar un CSV en una nota', () => {
  it('un CSV con comas se convierte en filas y celdas', () => {
    expect(parseCsv('nombre,edad\nAna,30\nLuis,25')).toEqual([
      ['nombre', 'edad'],
      ['Ana', '30'],
      ['Luis', '25']
    ])
  })
  it('acepta punto y coma (Excel en español) y tabuladores', () => {
    expect(parseCsv('a;b\n1,5;2')).toEqual([['a', 'b'], ['1,5', '2']])
    expect(parseCsv('a\tb\r\n1\t2\r\n')).toEqual([['a', 'b'], ['1', '2']])
  })
  it('respeta las comillas: comas y saltos de línea dentro de una celda', () => {
    expect(parseCsv('tarea,nota\n"Llamar, urgente","dice ""hola""\ny adiós"')).toEqual([
      ['tarea', 'nota'],
      ['Llamar, urgente', 'dice "hola"\ny adiós']
    ])
  })
  it('el texto normal no se convierte en tabla', () => {
    expect(parseCsv('una sola línea, con coma')).toBeNull()
    expect(parseCsv('Hola, qué tal\nTodo bien')).toBeNull()
    expect(parseCsv('párrafo uno\n\npárrafo dos')).toBeNull()
  })
})

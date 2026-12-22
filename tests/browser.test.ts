import { describe, expect, it } from 'vitest'
import { isWebUrl, tabLabel, toUrl } from '../src/shared/browser'

describe('navegador', () => {
  it('convierte lo escrito en la barra en una dirección', () => {
    expect(toUrl('https://finletic.com/precios')).toBe('https://finletic.com/precios')
    expect(toUrl('finletic.com')).toBe('https://finletic.com')
    expect(toUrl('app.finletic.com/login?x=1')).toBe('https://app.finletic.com/login?x=1')
    expect(toUrl('localhost:3000')).toBe('http://localhost:3000')
    expect(toUrl('127.0.0.1:8080/admin')).toBe('http://127.0.0.1:8080/admin')
  })

  it('lo que no es una dirección lo busca en Google', () => {
    expect(toUrl('tipos de interés hipoteca')).toBe('https://www.google.com/search?q=tipos%20de%20inter%C3%A9s%20hipoteca')
    expect(toUrl('hola')).toBe('https://www.google.com/search?q=hola')
    expect(toUrl('javascript:alert(1)')).toBe('https://www.google.com/search?q=javascript%3Aalert(1)')
    expect(toUrl('   ')).toBeNull()
  })

  it('solo abre páginas web', () => {
    expect(isWebUrl('https://a.com')).toBe(true)
    expect(isWebUrl('http://localhost:3000')).toBe(true)
    expect(isWebUrl('file:///etc/passwd')).toBe(false)
    expect(isWebUrl('javascript:alert(1)')).toBe(false)
  })

  it('nombra la pestaña por su título o, si aún no lo tiene, por la web', () => {
    expect(tabLabel('Finletic · Precios', 'https://finletic.com')).toBe('Finletic · Precios')
    expect(tabLabel('', 'https://www.google.com/search?q=x')).toBe('google.com')
    expect(tabLabel('  ', 'no es una dirección')).toBe('Pestaña nueva')
  })
})

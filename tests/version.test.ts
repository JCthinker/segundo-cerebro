import { describe, expect, it } from 'vitest'
import { beforeInstall, isNewer, sameVersion } from '../src/shared/version'

describe('isNewer', () => {
  it('compara números, no texto', () => {
    expect(isNewer('0.1.10', '0.1.9')).toBe(true)
    expect(isNewer('v0.2.0', '0.1.9')).toBe(true)
    expect(isNewer('0.1.9', '0.1.9')).toBe(false)
    expect(isNewer('0.1.8', '0.1.9')).toBe(false)
  })
  it('sameVersion ignora la «v» de delante', () => {
    expect(sameVersion('v1.2.0', '1.2.0')).toBe(true)
    expect(sameVersion('1.2.1', '1.2.0')).toBe(false)
  })
})

describe('beforeInstall: antes de instalar se mira cuál es la última', () => {
  it('si la descargada sigue siendo la última, se instala', () => {
    expect(beforeInstall('1.2.0', '1.2.0', '1.1.5')).toBe('install')
  })
  it('si ha salido otra más nueva, se baja esa en vez de la descargada', () => {
    expect(beforeInstall('1.2.1', '1.2.0', '1.1.5')).toBe('download')
  })
  it('si la descargada se retiró y la última es otra más nueva que la tuya, se baja la última', () => {
    expect(beforeInstall('1.1.6', '1.2.0', '1.1.5')).toBe('download')
  })
  it('nunca instala una versión igual o más vieja que la que tienes', () => {
    expect(beforeInstall('1.1.5', '1.2.0', '1.2.0')).toBe('drop')
    expect(beforeInstall('1.1.5', '1.1.5', '1.2.0')).toBe('drop')
    expect(beforeInstall('1.2.0', null, '1.2.0')).toBe('drop')
  })
  it('si no se puede saber cuál es la última, espera y no instala', () => {
    expect(beforeInstall(null, '1.2.0', '1.1.5')).toBe('wait')
  })
  it('sin nada descargado y con una más nueva, se baja', () => {
    expect(beforeInstall('1.2.0', null, '1.1.5')).toBe('download')
  })
})

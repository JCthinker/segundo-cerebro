import { beforeEach, describe, expect, it, vi } from 'vitest'

const { start, stop } = vi.hoisted(() => ({ start: vi.fn(() => 0), stop: vi.fn() }))
vi.mock('electron', () => ({ powerSaveBlocker: { start, stop } }))

import { setKeepAwake } from '../src/main/keep-awake'

describe('mantener el ordenador despierto', () => {
  beforeEach(() => {
    setKeepAwake(false)
    vi.clearAllMocks()
  })

  it('se activa una sola vez aunque se pida varias, y deja apagar la pantalla', () => {
    setKeepAwake(true)
    setKeepAwake(true)
    expect(start).toHaveBeenCalledTimes(1)
    expect(start).toHaveBeenCalledWith('prevent-app-suspension')
  })

  it('al quitarlo, el ordenador vuelve a dormirse como siempre', () => {
    setKeepAwake(true)
    setKeepAwake(false)
    setKeepAwake(false)
    expect(stop).toHaveBeenCalledTimes(1)
    expect(stop).toHaveBeenCalledWith(0)
  })
})

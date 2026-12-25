import { describe, expect, it } from 'vitest'
import { APP_GUIDE, LINK_GUIDE } from '../src/shared/app-guide'

describe('guía de la app para Claude', () => {
  it('explica los dos tipos de tarea del dashboard y con qué herramienta se tocan', () => {
    for (const t of ['list_flow', 'hide_flow', 'list_items', 'update_item']) expect(APP_GUIDE).toContain(t)
    for (const t of ['listar_avisos', 'quitar_aviso', 'listar_tareas', 'descartar_tarea', 'buscar_notas_voz', 'ver_nota_voz']) expect(LINK_GUIDE).toContain(t)
  })
})

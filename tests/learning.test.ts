import { describe, expect, it, vi } from 'vitest'

// La memoria de correcciones se guarda en ajustes: los simulamos en memoria.
const store = new Map<string, string>()
vi.mock('../src/main/db', () => ({
  getSetting: (k: string) => store.get(k) ?? null,
  setSetting: (k: string, v: string | null) => (v === null ? store.delete(k) : store.set(k, v))
}))

const { learn, lessonsForPrompt, forgetLesson, listLessons, hideFlow, hiddenFlow, lessonsSinceSuggest, markSuggested } = await import('../src/main/learning')

describe('lo que Claude aprende', () => {
  it('apunta correcciones y las pasa al prompt, la más reciente primero', () => {
    learn('flujo', 'primera')
    learn('novedades', 'segunda')
    learn('flujo', '   ')
    expect(listLessons()).toHaveLength(2)
    expect(lessonsForPrompt().split('\n')[0]).toMatch(/novedades\) segunda$/)
  })

  it('se puede olvidar una corrección', () => {
    const before = listLessons().length
    forgetLesson(listLessons()[0].at)
    expect(listLessons().length).toBeLessThan(before)
  })

  it('cuenta las correcciones nuevas desde la última propuesta de reglas', () => {
    markSuggested()
    expect(lessonsSinceSuggest()).toBe(0)
  })

  it('«No hace falta» oculta para siempre en esa fase y lo apunta', () => {
    const before = listLessons().length
    hideFlow('tasks:ROAD-1', 'notNeeded', 'Crear las tareas', undefined, 'Ready to dev')
    expect(hiddenFlow()).toEqual({ 'tasks:ROAD-1': 'siempre|Ready to dev' })
    expect(listLessons().length).toBe(before + 1)
  })

  it('si Claude lo quita con un motivo, el motivo queda aprendido', () => {
    hideFlow('ai:revisar-okr', 'notNeeded', 'Revisar los OKR', 'eso lo lleva dirección')
    expect(listLessons().at(-1)!.text).toBe('Dijo que no hacía falta: «Revisar los OKR». Motivo: eso lo lleva dirección')
    // Las propuestas de Claude no se repiten igual: con dos semanas basta.
    expect(hiddenFlow()['ai:revisar-okr']).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})

describe('«Ahora no» repetido', () => {
  it('lo apunta a la segunda vez, no a la primera', () => {
    const before = listLessons().length
    hideFlow('epic:ROAD-2', 'later', 'Crear la épica')
    expect(listLessons().length).toBe(before)
    hideFlow('epic:ROAD-2', 'later', 'Crear la épica')
    expect(listLessons().at(-1)!.text).toMatch(/aplazado 2 veces/)
  })
})

import { describe, expect, it } from 'vitest'
import { answersText, parseQuestions, questionAnswers } from '@shared/questions'

const input = {
  questions: [
    { question: '¿En qué formato?', header: 'Formato', options: [{ label: 'PDF', description: 'Para imprimir' }, { label: 'Word', description: 'Para editar' }] },
    { question: '¿A quién se lo mando?', header: 'Para', multiSelect: true, options: [{ label: 'Ana', description: '' }, { label: 'Luis', description: '' }] }
  ]
}

describe('preguntas de Claude', () => {
  it('lee las preguntas y sus opciones', () => {
    const qs = parseQuestions(input)
    expect(qs).toHaveLength(2)
    expect(qs[0].options.map((o) => o.label)).toEqual(['PDF', 'Word'])
    expect(qs[1].multiSelect).toBe(true)
  })
  it('ignora lo que no viene bien formado', () => {
    expect(parseQuestions(null)).toEqual([])
    expect(parseQuestions({ questions: 'x' })).toEqual([])
    expect(parseQuestions({ questions: [{ header: 'sin pregunta' }, { question: '¿Sí?', options: [null, { label: 'Vale' }] }] })).toEqual([
      { question: '¿Sí?', header: '', multiSelect: false, options: [{ label: 'Vale', description: '' }] }
    ])
  })
  it('junta lo elegido y lo escrito por ti', () => {
    const qs = parseQuestions(input)
    expect(questionAnswers(qs, [{ chosen: ['PDF'], other: '' }, { chosen: ['Ana', 'Luis'], other: ' y a Marta ' }])).toEqual({
      '¿En qué formato?': 'PDF',
      '¿A quién se lo mando?': 'Ana, Luis, y a Marta'
    })
  })
  it('no da respuesta si falta contestar alguna', () => {
    const qs = parseQuestions(input)
    expect(questionAnswers(qs, [{ chosen: ['PDF'], other: '' }])).toBeNull()
    expect(questionAnswers([], [])).toBeNull()
  })
  it('lo resume para el historial', () => {
    expect(answersText({ '¿Formato?': 'PDF' })).toBe('PDF')
    expect(answersText({ '¿Formato?': 'PDF', '¿Para?': 'Ana' })).toBe('¿Formato? → PDF\n¿Para? → Ana')
  })
})

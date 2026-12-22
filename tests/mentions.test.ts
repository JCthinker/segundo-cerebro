import { describe, expect, it } from 'vitest'
import { dateMentionLabel, mentionOptions, mentionText, parseDateQuery, textForAi } from '../src/shared/mentions'

const today = '2026-12-16' // miércoles

describe('fechas con @', () => {
  it('entiende cómo se escribe una fecha normalmente', () => {
    expect(parseDateQuery('hoy', today)).toEqual(['2026-12-16'])
    expect(parseDateQuery('mañana', today)).toEqual(['2026-12-17'])
    expect(parseDateQuery('viernes', today)).toEqual(['2026-12-18'])
    expect(parseDateQuery('el próximo miércoles', today)).toEqual(['2026-12-23'])
    expect(parseDateQuery('en 3 días', today)).toEqual(['2026-12-19'])
    expect(parseDateQuery('en 2 semanas', today)).toEqual(['2026-12-30'])
    expect(parseDateQuery('22/12', today)).toEqual(['2026-12-22'])
    expect(parseDateQuery('22 de diciembre', today)).toEqual(['2026-12-22'])
    expect(parseDateQuery('3 mar 2028', today)).toEqual(['2028-03-03'])
  })
  it('sin año: lo reciente es de este año y lo lejano, del que viene', () => {
    expect(parseDateQuery('3 dic', today)).toEqual(['2026-12-03'])
    expect(parseDateQuery('10/3', today)).toEqual(['2027-03-10'])
  })
  it('no inventa fechas', () => {
    expect(parseDateQuery('31/2', today)).toEqual([])
    expect(parseDateQuery('grooming', today)).toEqual([])
    expect(parseDateQuery('', today)).toEqual([])
  })
  it('se ve relativa, pero el texto guardado lleva la fecha completa', () => {
    expect(dateMentionLabel(today, today)).toBe('Hoy')
    expect(dateMentionLabel('2027-01-08', today)).toContain('2027')
    expect(mentionText('date', today, '')).toBe('miércoles, 16 de diciembre de 2026')
  })
})

describe('menú de la @', () => {
  const notes = [
    { id: 'a', title: 'Notas del Grooming' },
    { id: 'b', title: 'Grooming 12' },
    { id: 'c', title: 'Evaluación de Marta' },
    { id: 'd', title: '' }
  ]
  it('sin escribir nada ofrece fechas y notas, menos la que está abierta', () => {
    const o = mentionOptions('', notes, 'a', today)
    expect(o.map((x) => x.label)).toEqual(['Hoy', 'Mañana', 'Elegir fecha…', 'Grooming 12', 'Evaluación de Marta', 'Sin título'])
  })
  it('busca notas sin fijarse en tildes, primero las que empiezan así', () => {
    expect(mentionOptions('groom', notes, 'x', today).map((x) => x.id)).toEqual(['b', 'a'])
    expect(mentionOptions('evaluacion mar', notes, 'x', today).map((x) => x.id)).toEqual(['c'])
  })
  it('se quita si sigues escribiendo otra cosa', () => {
    expect(mentionOptions('Pablo me dijo que', notes, 'x', today)).toEqual([])
    expect(mentionOptions(' ', notes, 'x', today)).toEqual([])
  })
})

describe('tickets de Jira con @', () => {
  const tickets = [
    { key: 'ROAD-12', title: 'Pagos con Bizum' },
    { key: 'ROAD-120', title: 'Onboarding nuevo', done: true },
    { key: 'FP-7', title: 'Pantalla de pagos' }
  ]
  const jira = (q: string) => mentionOptions(q, [], 'x', today, tickets).filter((o) => o.kind === 'jira').map((o) => o.id)
  it('busca por clave o por título, sin fijarse en tildes ni mayúsculas', () => {
    expect(jira('road-12')).toEqual(['ROAD-12', 'ROAD-120'])
    expect(jira('fp')).toEqual(['FP-7'])
    expect(jira('pagos')).toEqual(['ROAD-12', 'FP-7'])
  })
  it('los terminados van al final', () => {
    expect(jira('road')).toEqual(['ROAD-12', 'ROAD-120'])
    expect(jira('')).toEqual(['ROAD-12', 'FP-7', 'ROAD-120'])
  })
  it('en el texto queda la clave y el título, para que se encuentre al buscar', () => {
    expect(mentionText('jira', 'ROAD-12', 'Pagos con Bizum')).toBe('ROAD-12 Pagos con Bizum')
  })
})

describe('menciones a notas privadas', () => {
  const m = (id: string, label: string) => ({ type: 'mention', attrs: { kind: 'note', id, label } })
  const note = {
    plain: 'Ver @Sueldo y @Grooming',
    contentJson: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [m('priv', 'Sueldo'), m('pub', 'Grooming')] }] })
  }
  it('la IA no ve el título de la privada, y sí el de la otra', () => {
    expect(textForAi(note, (id) => ({ aiReadable: id === 'pub' }))).toBe('Ver una nota privada y @Grooming')
  })
  it('una nota sin menciones se queda igual', () => {
    expect(textForAi({ plain: 'hola @Sueldo', contentJson: '' }, () => null)).toBe('hola @Sueldo')
  })
})

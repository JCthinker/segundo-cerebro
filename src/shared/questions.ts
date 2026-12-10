/**
 * Cuando Claude te pregunta algo con opciones (la herramienta «AskUserQuestion»), la app lo enseña
 * como una pregunta en el chat y le devuelve lo que eliges.
 */

export const QUESTION_TOOL = 'AskUserQuestion'

export interface QuestionOption {
  label: string
  description: string
}

export interface Question {
  question: string
  header: string
  options: QuestionOption[]
  multiSelect: boolean
}

const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** Lee las preguntas que manda Claude, sin fiarse de que vengan bien formadas. */
export function parseQuestions(input: unknown): Question[] {
  const list = input && typeof input === 'object' ? (input as { questions?: unknown }).questions : null
  if (!Array.isArray(list)) return []
  return list
    .filter((q): q is Record<string, unknown> => !!q && typeof q === 'object' && !!str((q as Record<string, unknown>).question))
    .map((q) => ({
      question: str(q.question),
      header: str(q.header),
      multiSelect: q.multiSelect === true,
      options: (Array.isArray(q.options) ? q.options : [])
        .filter((o): o is Record<string, unknown> => !!o && typeof o === 'object' && !!str((o as Record<string, unknown>).label))
        .map((o) => ({ label: str(o.label), description: str(o.description) }))
    }))
}

/** Lo que has contestado a una pregunta: las opciones marcadas y, si quieres, algo escrito por ti. */
export interface QuestionPick {
  chosen: string[]
  other: string
}

/** Respuesta por pregunta, como la espera Claude: «pregunta» → «opción» (varias, separadas por comas). */
export function questionAnswers(questions: Question[], picks: QuestionPick[]): Record<string, string> | null {
  const out: Record<string, string> = {}
  for (const [i, q] of questions.entries()) {
    const p = picks[i] ?? { chosen: [], other: '' }
    const parts = [...p.chosen.filter((c) => q.options.some((o) => o.label === c)), ...(p.other.trim() ? [p.other.trim()] : [])]
    if (!parts.length) return null
    out[q.question] = parts.join(', ')
  }
  return questions.length ? out : null
}

/** Para el historial de la conversación: «¿Qué formato? → PDF». */
export function answersText(answers: Record<string, string>): string {
  const entries = Object.entries(answers)
  return entries.length === 1 ? entries[0][1] : entries.map(([q, a]) => `${q} → ${a}`).join('\n')
}

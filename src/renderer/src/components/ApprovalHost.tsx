import { useState } from 'react'
import type { ApprovalRequest } from '@shared/types'
import { isReadOnlyTool, shortToolName } from '@shared/permissions'
import { parseQuestions, questionAnswers, QUESTION_TOOL, type QuestionPick } from '@shared/questions'
import { call, useEvent } from '../api'
import { Button, Icon, Pill } from './ui'

/** Tareas cuya ventana de «Pedir algo» está abierta: sus aprobaciones se piden allí, no aquí. */
export const inlineApprovalRuns = new Set<string>()

const VERBS: [RegExp, string][] = [
  [/send|post|reply|forward/, 'Enviar'],
  [/draft/, 'Crear un borrador'],
  [/create|add|new/, 'Crear'],
  [/update|edit|set|move|transition|assign/, 'Cambiar'],
  [/comment/, 'Comentar'],
  [/delete|remove|trash/, 'Borrar'],
  [/invite|share/, 'Compartir'],
  [/schedule/, 'Programar'],
  [/archive|close/, 'Archivar']
]

const NOUNS: [RegExp, string][] = [
  [/message|chat/, 'un mensaje'],
  [/mail|email|thread/, 'un correo'],
  [/issue|ticket/, 'un ticket'],
  [/event|meeting/, 'un evento'],
  [/comment/, 'un comentario'],
  [/page|doc|file/, 'un documento'],
  [/task/, 'una tarea']
]

/** Herramientas de Claude Code que cambian algo en tu ordenador, dichas en llano. */
const COMPUTER: Record<string, string> = {
  Bash: 'Ejecutar una orden',
  Write: 'Crear o reescribir un archivo',
  Edit: 'Editar un archivo',
  MultiEdit: 'Editar un archivo',
  NotebookEdit: 'Editar un cuaderno',
  KillShell: 'Parar una orden',
  KillBash: 'Parar una orden'
}

/** «send_message» → «Enviar un mensaje». */
export function toolAction(toolName: string): { verb: string; read: boolean } {
  if (COMPUTER[toolName]) return { verb: COMPUTER[toolName], read: false }
  const short = shortToolName(toolName).toLowerCase()
  const verb = VERBS.find(([re]) => re.test(short))?.[1]
  const noun = NOUNS.find(([re]) => re.test(short))?.[1]
  if (!verb) return { verb: short.replace(/_/g, ' '), read: isReadOnlyTool(toolName) }
  return { verb: verb === 'Crear un borrador' ? verb : `${verb}${noun ? ' ' + noun : ''}`, read: isReadOnlyTool(toolName) }
}

const FIELD: Record<string, string> = {
  to: 'Para', recipient: 'Para', recipients: 'Para', cc: 'Copia', bcc: 'Copia oculta',
  subject: 'Asunto', title: 'Título', summary: 'Resumen',
  body: 'Texto', text: 'Texto', message: 'Mensaje', content: 'Contenido', description: 'Descripción',
  command: 'Orden', file_path: 'Archivo', path: 'Ruta', old_string: 'Texto actual', new_string: 'Texto nuevo',
  channel: 'Canal', channel_id: 'Canal', thread_ts: 'Hilo', project: 'Proyecto', issue: 'Ticket', issueKey: 'Ticket'
}

/** Muestra lo que va a hacer, campo a campo y con nombres en español cuando se conocen. */
export function ToolInput({ input }: { input: unknown }) {
  if (!input || typeof input !== 'object') return null
  const entries = Object.entries(input as Record<string, unknown>).filter(([, v]) => v !== null && v !== undefined && v !== '')
  if (!entries.length) return null
  return (
    <dl className="mt-2 space-y-1.5 rounded-lg bg-hover p-3 text-[12.5px]">
      {entries.map(([k, v]) => (
        <div key={k}>
          <dt className="text-faint">{FIELD[k] ?? k.replace(/_/g, ' ')}</dt>
          <dd className="whitespace-pre-wrap break-words">{typeof v === 'string' ? v : JSON.stringify(v, null, 2)}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Cuando Claude te pregunta algo con opciones: eliges (o escribes otra cosa) y se lo manda. */
export function QuestionCard({ request, onDone }: { request: ApprovalRequest; onDone?: () => void }) {
  const questions = parseQuestions(request.input)
  const [picks, setPicks] = useState<QuestionPick[]>(() => questions.map(() => ({ chosen: [], other: '' })))
  const answers = questionAnswers(questions, picks)
  const set = (i: number, p: QuestionPick) => setPicks((cur) => cur.map((x, j) => (j === i ? p : x)))
  const reply = (a: Record<string, string> | null) => {
    void call('approvals.answer', request.id, !!a, false, a ?? undefined)
    onDone?.()
  }
  // Una sola pregunta de una sola opción: basta con pulsarla.
  const oneClick = questions.length === 1 && !questions[0].multiSelect
  return (
    <div className="mb-3 rounded-xl border border-clay/40 bg-clay/5 p-4">
      <div className="mb-2 flex items-center gap-2 text-[12.5px] font-medium text-clay">
        <Icon name="sparkles" className="h-3.5 w-3.5" /> Claude te pregunta
      </div>
      <div className="max-h-[45vh] space-y-4 overflow-y-auto">
        {questions.map((q, i) => {
          const p = picks[i]
          return (
            <div key={i}>
              <div className="text-[14px] font-medium">{q.question}</div>
              {q.multiSelect ? <p className="text-[12px] text-faint">Puedes elegir varias.</p> : null}
              <div className="mt-2 space-y-1.5">
                {q.options.map((o) => {
                  const on = p.chosen.includes(o.label)
                  return (
                    <button
                      key={o.label}
                      onClick={() => {
                        if (oneClick) return reply(questionAnswers(questions, [{ chosen: [o.label], other: '' }]))
                        set(i, { ...p, chosen: q.multiSelect ? (on ? p.chosen.filter((c) => c !== o.label) : [...p.chosen, o.label]) : on ? [] : [o.label] })
                      }}
                      className={`block w-full rounded-lg border px-3 py-2 text-left ${on ? 'border-clay bg-clay/10' : 'border-line bg-raised hover:border-clay/60 hover:bg-hover'}`}
                    >
                      <div className="flex items-center gap-2 text-[13.5px] font-medium">
                        {q.multiSelect ? <input type="checkbox" readOnly checked={on} className="pointer-events-none" /> : null}
                        {o.label}
                      </div>
                      {o.description ? <div className="text-[12.5px] text-muted">{o.description}</div> : null}
                    </button>
                  )
                })}
                <input
                  className="w-full rounded-lg border border-line bg-raised px-3 py-2 text-[13px] outline-none focus:border-clay/60"
                  placeholder="Otra respuesta…"
                  value={p.other}
                  onChange={(e) => set(i, { chosen: q.multiSelect ? p.chosen : [], other: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && answers) reply(answers)
                  }}
                />
              </div>
            </div>
          )
        })}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        <Button variant="ghost" onClick={() => reply(null)} title="Claude te dejará la pregunta escrita y le contestas en el chat">
          Prefiero escribirle
        </Button>
        {oneClick && !picks[0].other.trim() ? null : (
          <Button variant="primary" disabled={!answers} onClick={() => reply(answers)}>
            <Icon name="arrow" /> Responder
          </Button>
        )}
      </div>
    </div>
  )
}

/** Tarjeta de aprobación para lo que Claude quiere hacer fuera de la ventana de «Pedir algo» (p. ej. al preguntar). */
export function ApprovalHost() {
  const [queue, setQueue] = useState<ApprovalRequest[]>([])
  useEvent<ApprovalRequest>('approval-request', (r) => setQueue((q) => [...q, r]))
  useEvent<string>('approval-closed', (id) => setQueue((q) => q.filter((r) => r.id !== id)))

  const answer = (id: string, ok: boolean) => {
    void call('approvals.answer', id, ok)
    setQueue((q) => q.filter((r) => r.id !== id))
  }

  const visible = queue.filter((r) => !inlineApprovalRuns.has(r.runId))
  if (!visible.length) return null
  const r = visible[0]
  if (r.toolName === QUESTION_TOOL)
    return (
      <div className="fixed right-5 bottom-5 z-50 w-[420px] rounded-2xl border border-line-strong bg-raised p-3 shadow-2xl">
        <QuestionCard key={r.id} request={r} onDone={() => setQueue((q) => q.filter((x) => x.id !== r.id))} />
      </div>
    )
  return (
    <div className="fixed right-5 bottom-5 z-50 w-[420px] rounded-2xl border border-line-strong bg-raised p-4 shadow-2xl">
      <div className="flex items-center gap-2">
        <Icon name="sparkles" className="text-clay" />
        <span className="font-medium">
          ¿{toolAction(r.toolName).verb} en {r.serverName ?? 'Claude'}?
        </span>
        <Pill tone="warning" className="ml-auto">
          Espera tu OK
        </Pill>
      </div>
      <p className="mt-1 text-[12.5px] text-muted">No pasa nada hasta que lo apruebes.</p>
      <div className="max-h-[40vh] overflow-y-auto">
        <ToolInput input={r.input} />
      </div>
      <div className="mt-3 flex items-center gap-2">
        {visible.length > 1 ? <span className="text-[12px] text-faint">{visible.length - 1} más después</span> : null}
        <div className="ml-auto flex gap-2">
          <Button variant="ghost" onClick={() => answer(r.id, false)}>
            No
          </Button>
          <Button variant="primary" onClick={() => answer(r.id, true)}>
            <Icon name="check" /> Sí, hazlo
          </Button>
        </div>
      </div>
    </div>
  )
}

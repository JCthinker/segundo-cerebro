import type { CanUseTool } from '@anthropic-ai/claude-agent-sdk'
import { randomUUID } from 'node:crypto'
import { decideToolMode, isComputerTool, parsePermissions, serverLabel, serverOf, shortToolName } from '@shared/permissions'
import type { ApprovalRequest, RunLogEntry } from '@shared/types'
import { answersText, parseQuestions, QUESTION_TOOL } from '@shared/questions'
import * as db from '../db'
import { emit } from '../events'

type Answer = { approved: boolean; always: boolean; answers?: Record<string, string> }
const pending = new Map<string, { req: ApprovalRequest; resolve: (a: Answer) => void }>()

/**
 * always = «Sí, y no vuelvas a preguntarme esto en esta conversación».
 * answers = lo que contestas cuando Claude te hace una pregunta con opciones.
 */
export function answerApproval(id: string, approved: boolean, always = false, answers?: Record<string, string>): void {
  const p = pending.get(id)
  if (p) {
    pending.delete(id)
    p.resolve({ approved, always: approved && always, answers: approved ? answers : undefined })
  }
}

export function pendingApprovals(): string[] {
  return [...pending.keys()]
}

/** Lo que una conversación tiene pendiente de ti: por si el chat se abre después de que Claude preguntara. */
export function pendingForRun(runId: string): ApprovalRequest[] {
  return [...pending.values()].filter((p) => p.req.runId === runId).map((p) => p.req)
}

function waitForYou(req: ApprovalRequest, signal: AbortSignal): Promise<Answer> {
  return new Promise<Answer>((resolve) => {
    pending.set(req.id, { req, resolve })
    signal.addEventListener('abort', () => answerApproval(req.id, false), { once: true })
    emit('approval-request', req)
  }).finally(() => emit('approval-closed', req.id))
}

/**
 * Cada llamada a herramienta pasa por aquí. Se decide con los permisos de Mi flujo:
 * automático → se ejecuta; requiere OK → tarjeta de aprobación; borrador → no se ejecuta y
 * Claude debe dejar el contenido redactado; prohibido → no se ejecuta.
 */
export function makeGate(
  runId: string,
  opts: { draftsOnly: boolean | (() => boolean); log: (e: RunLogEntry) => void }
): CanUseTool {
  const rules = parsePermissions(db.getWorkflow().markdown)
  /** Lo que ya has dicho «sí, siempre» en esta conversación. */
  const always = new Set<string>()
  return async (toolName, input, { signal }) => {
    // Una pregunta de Claude: siempre te llega (también en «Solo borradores») y le devolvemos lo que elijas.
    if (toolName === QUESTION_TOOL) {
      const questions = parseQuestions(input)
      const req: ApprovalRequest = { id: randomUUID(), runId, toolName, serverName: null, input }
      const { answers } = await waitForYou(req, signal)
      if (!answers) {
        return {
          behavior: 'deny',
          message: 'El usuario prefiere contestarte escribiendo. Termina tu turno con la pregunta escrita en tu mensaje y espera su respuesta.'
        }
      }
      opts.log({ at: new Date().toISOString(), type: 'text', text: questions.map((q) => q.question).join('\n') })
      opts.log({ at: new Date().toISOString(), type: 'user', text: answersText(answers) })
      return { behavior: 'allow', updatedInput: { ...input, answers } }
    }
    const draftsOnly = typeof opts.draftsOnly === 'function' ? opts.draftsOnly() : opts.draftsOnly
    const { mode, reason } = decideToolMode(toolName, rules, { draftsOnly })
    const at = new Date().toISOString()
    const server = serverOf(toolName)
    const where = server ? serverLabel(server) : isComputerTool(toolName) ? 'tu ordenador' : 'Claude'
    const label = `${where} · ${shortToolName(toolName)}`

    if (mode === 'auto') return { behavior: 'allow', updatedInput: input }
    if (mode === 'ask' && always.has(toolName)) {
      opts.log({ at, type: 'approved', text: `${label}: aprobado (siempre en esta conversación)`, toolName, input })
      return { behavior: 'allow', updatedInput: input }
    }

    if (mode === 'deny') {
      opts.log({ at, type: 'denied', text: `${label}: prohibido (${reason})`, toolName, input })
      return { behavior: 'deny', message: `El usuario no permite esta acción (${reason}). No la intentes de otra forma; explica qué habría hecho falta.` }
    }

    if (mode === 'draft') {
      opts.log({ at, type: 'draft', text: `${label}: borrador preparado (${reason})`, toolName, input })
      return {
        behavior: 'deny',
        message:
          'Modo borrador: esta acción NO se ha ejecutado. Sigue con el resto y, en tu respuesta final, incluye el borrador completo (destinatario, asunto y texto, o los campos que correspondan) para que el usuario lo envíe.'
      }
    }

    // mode === 'ask'
    const req: ApprovalRequest = { id: randomUUID(), runId, toolName, serverName: where === 'Claude' ? null : where, input }
    const answer = await waitForYou(req, signal)
    if (answer.always) always.add(toolName)
    if (answer.approved) {
      opts.log({ at: new Date().toISOString(), type: 'approved', text: `${label}: aprobado`, toolName, input })
      return { behavior: 'allow', updatedInput: input }
    }
    opts.log({ at: new Date().toISOString(), type: 'denied', text: `${label}: rechazado por ti`, toolName, input, byUser: true })
    return { behavior: 'deny', message: 'El usuario ha rechazado esta acción. No la repitas; termina con lo demás y deja el contenido como borrador en tu respuesta.' }
  }
}

/** Registro de lo que gasta Claude cada vez que la app lo usa, para ver qué consume más. */

export interface UsageAmounts {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  /** Coste aproximado en dólares (lo que costaría con API key; con cuenta de Claude es orientativo). */
  cost: number
}

export interface UsageEntry extends UsageAmounts {
  at: string
  /** Para qué se usó: «Resumen del día», «Jira», «Chat»… */
  task: string
  model: string
}

export interface UsageRow {
  task: string
  times: number
  tokens: number
  cost: number
}

export interface UsageSummary {
  today: UsageRow[]
  week: UsageRow[]
  todayTotal: UsageRow
  weekTotal: UsageRow
}

type ModelUsage = { inputTokens?: number; outputTokens?: number; cacheReadInputTokens?: number; cacheCreationInputTokens?: number; costUSD?: number }

/** Lo que dice Claude al terminar (modelUsage y total_cost_usd), en una sola cuenta. */
export function amountsFromResult(msg: { modelUsage?: Record<string, ModelUsage>; total_cost_usd?: number }): UsageAmounts & { model: string } {
  const sum: UsageAmounts = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 }
  let model = ''
  let top = -1
  for (const [name, u] of Object.entries(msg.modelUsage ?? {})) {
    sum.input += u.inputTokens ?? 0
    sum.output += u.outputTokens ?? 0
    sum.cacheRead += u.cacheReadInputTokens ?? 0
    sum.cacheWrite += u.cacheCreationInputTokens ?? 0
    const weight = u.costUSD ?? (u.inputTokens ?? 0) + (u.outputTokens ?? 0)
    if (weight > top) {
      top = weight
      model = name
    }
  }
  sum.cost = msg.total_cost_usd ?? 0
  return { ...sum, model }
}

/**
 * En el chat, Claude da cada vez el total acumulado de la conversación: lo gastado en este mensaje
 * es la diferencia con el anterior. Si el total baja (la conversación se reinició), cuenta todo.
 */
export function usageSince(prev: UsageAmounts | null, now: UsageAmounts): UsageAmounts {
  if (!prev || now.cost < prev.cost || now.input < prev.input) return { ...now }
  return {
    input: now.input - prev.input,
    output: now.output - prev.output,
    cacheRead: now.cacheRead - prev.cacheRead,
    cacheWrite: now.cacheWrite - prev.cacheWrite,
    cost: Math.max(0, now.cost - prev.cost)
  }
}

export const totalTokens = (u: UsageAmounts) => u.input + u.output + u.cacheRead + u.cacheWrite

function rows(entries: UsageEntry[]): { rows: UsageRow[]; total: UsageRow } {
  const by = new Map<string, UsageRow>()
  const total: UsageRow = { task: 'Total', times: 0, tokens: 0, cost: 0 }
  for (const e of entries) {
    const r = by.get(e.task) ?? { task: e.task, times: 0, tokens: 0, cost: 0 }
    r.times++
    r.tokens += totalTokens(e)
    r.cost += e.cost
    by.set(e.task, r)
    total.times++
    total.tokens += totalTokens(e)
    total.cost += e.cost
  }
  return { rows: [...by.values()].sort((a, b) => b.cost - a.cost || b.tokens - a.tokens), total }
}

/** Lo de hoy y lo de los últimos 7 días (hoy incluido), de lo que más gasta a lo que menos. */
export function summarizeUsage(entries: UsageEntry[], now: Date): UsageSummary {
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const startWeek = startToday - 6 * 24 * 60 * 60_000
  const t = rows(entries.filter((e) => Date.parse(e.at) >= startToday))
  const w = rows(entries.filter((e) => Date.parse(e.at) >= startWeek))
  return { today: t.rows, week: w.rows, todayTotal: t.total, weekTotal: w.total }
}

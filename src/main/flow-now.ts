import { toDay } from '@shared/dates'
import { flowSignals, mergeFlow, type FlowAction } from '@shared/flow'
import * as db from './db'
import { dayRange } from './agent/brief'
import { addDays } from '@shared/dates'
import { getSnapshot } from './jira'
import { hiddenFlow, hideFlow } from './learning'
import { currentMeasures } from './measure'

export function measuresForFlow() {
  return currentMeasures().map((m) => ({ key: m.key, title: m.title, url: m.url, kpi: m.plan.kpi, due: m.due }))
}

/** Los avisos del flujo de producto tal y como se ven ahora en el dashboard. */
export function currentFlow(): FlowAction[] {
  const date = toDay(new Date())
  const events = db.listEvents(dayRange(date).from, dayRange(addDays(date, 6)).to)
  return mergeFlow(flowSignals(getSnapshot(), events, new Date(), measuresForFlow()), db.getBrief(date)?.flow, hiddenFlow(), date)
}

/** Oculta un aviso que está ahora en el dashboard. Devuelve su título, o null si no está. */
export function hideCurrentFlow(key: string, how: 'later' | 'notNeeded' | 'done', reason?: string): string | null {
  const f = currentFlow().find((x) => x.key === key)
  if (!f) return null
  hideFlow(f.key, how, f.title, reason)
  return f.title
}

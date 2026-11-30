import { toDay } from '@shared/dates'
import { flowSignals, mergeFlow, pruneHidden, type FlowAction } from '@shared/flow'
import * as db from './db'
import { dayRange } from './agent/brief'
import { addDays } from '@shared/dates'
import { getSnapshot } from './jira'
import { hiddenFlow, hideFlow, setHiddenFlow } from './learning'
import { currentMeasures } from './measure'

export function measuresForFlow() {
  return currentMeasures().map((m) => ({ key: m.key, title: m.title, url: m.url, kpi: m.plan.kpi, due: m.due }))
}

/** Los avisos del flujo de producto tal y como se ven ahora en el dashboard. */
export function currentFlow(): FlowAction[] {
  const date = toDay(new Date())
  const events = db.listEvents(dayRange(date).from, dayRange(addDays(date, 6)).to)
  const snap = getSnapshot()
  const signals = flowSignals(snap, events, new Date(), measuresForFlow())
  let hidden = hiddenFlow()
  // Sin copia de Jira no se sabe si algo se arregló: no se limpia nada.
  if (snap) {
    const pruned = pruneHidden(hidden, signals, date)
    if (Object.keys(pruned).length !== Object.keys(hidden).length) setHiddenFlow(pruned)
    hidden = pruned
  }
  return mergeFlow(signals, db.getBrief(date)?.flow, hidden, date)
}

/** Oculta un aviso que está ahora en el dashboard. Devuelve su título, o null si no está. */
export function hideCurrentFlow(key: string, how: 'later' | 'notNeeded' | 'done', reason?: string): string | null {
  const f = currentFlow().find((x) => x.key === key)
  if (!f) return null
  hideFlow(f.key, how, f.title, reason, f.state)
  return f.title
}
